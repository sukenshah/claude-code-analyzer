import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { parseFile } from "../src/parser.js";
import { mergeMeta } from "../src/aggregator.js";
import { buildBackgroundAnalytics, readScheduledJobs, resolveJobsDir, mergeBackgroundTasks, recordScheduledFire, mergeScheduledFires, MAX_SCHEDULED_FIRES } from "../src/background.js";
import type { ScanEntry, SessionRecord, TurnRecord, ScheduledFireMeta } from "../src/types.js";

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "bg-test-")); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

let n = 0;
async function parse(lines: unknown[]) {
  const filePath = join(dir, `f${n++}.jsonl`);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId: "sess", projectKey: "proj", filePath, isSubagent: false, agentId: null };
  return parseFile(entry);
}
const ts = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const task = (s: number, taskId: string, taskType: string, status: string, description = "secret cmd") => ({
  type: "attachment", uuid: `t${s}${taskId}`, timestamp: ts(s), attachment: { type: "task_status", taskId, taskType, status, description },
});
const fire = (s: number, extra: object = {}) => ({ type: "system", subtype: "scheduled_task_fire", uuid: `f${s}`, timestamp: ts(s), ...extra });

describe("parser", () => {
  test("task_status folds into tasks with duration and latest status", async () => {
    const { meta } = await parse([
      task(0, "a", "local_bash", "running", "x".repeat(300)),
      task(10, "a", "local_bash", "completed"),
      task(5, "b", "local_agent", "running"),
      task(8, "b", "local_agent", "failed"),
      task(20, "c", "local_bash", "running"),
    ]);
    const t = Object.fromEntries(meta.backgroundTasks!.map((x) => [x.id, x]));
    expect(t.a).toMatchObject({ kind: "shell", status: "completed", durationMs: 10000 });
    expect(t.a.description!.length).toBeLessThanOrEqual(120);
    expect(t.b).toMatchObject({ kind: "agent", status: "failed", durationMs: 3000 });
    expect(t.c.status).toBe("running");
    expect(t.c.durationMs).toBeUndefined();
  });

  test("task first seen finished has no duration; session_cron_carry defs are deduped", async () => {
    const { meta } = await parse([
      task(3, "x", "local_agent", "completed"),
      { type: "attachment", uuid: "c1", timestamp: ts(1), attachment: { type: "session_cron_carry", tasks: [{ id: "j1", cron: "*/5 * * * *", prompt: "p", createdAt: 1700000000000, recurring: true }, { id: "bad" }] } },
      { type: "attachment", uuid: "c2", timestamp: ts(2), attachment: { type: "session_cron_carry", tasks: [{ id: "j1", cron: "* * * * *", recurring: false }] } },
    ]);
    expect(meta.backgroundTasks![0]).toMatchObject({ status: "completed" });
    expect(meta.backgroundTasks![0].durationMs).toBeUndefined();
    expect(meta.cronTasks).toEqual([{ id: "j1", cron: "*/5 * * * *", recurring: true, createdAt: new Date(1700000000000).toISOString() }]);
  });

  test("scheduled_task_fire records are captured", async () => {
    const { meta } = await parse([fire(1, { taskId: "job1", cron: "*/5 * * * *", promptId: "p1" }), fire(2)]);
    expect(meta.scheduledFires).toEqual([{ ts: ts(1), schedule: "*/5 * * * *", taskId: "job1", promptId: "p1" }, { ts: ts(2) }]);
  });

  test("no records gives empty lists", async () => {
    const { meta } = await parse([{ type: "user", uuid: "u", timestamp: ts(0), message: { role: "user", content: "hi" } }]);
    expect(meta.backgroundTasks).toEqual([]);
    expect(meta.scheduledFires).toEqual([]);
  });
});

describe("merge", () => {
  test("dedupes by id keeping the terminal status", () => {
    const m = mergeBackgroundTasks(
      [{ id: "a", kind: "shell", status: "running", startTs: ts(0) }],
      [{ id: "a", kind: "shell", status: "completed", startTs: ts(2), endTs: ts(9) }, { id: "z", kind: "agent", status: "running" }],
    );
    expect(m).toHaveLength(2);
    expect(m.find((x) => x.id === "a")).toMatchObject({ status: "completed", startTs: ts(0), durationMs: 9000 });
    const m2 = mergeBackgroundTasks([{ id: "a", kind: "shell", status: "completed", startTs: ts(0), endTs: ts(5) }], [{ id: "a", kind: "shell", status: "running", startTs: ts(0) }]);
    expect(m2[0].status).toBe("completed");
  });
  test("mergeMeta carries both lists", async () => {
    const a = (await parse([task(0, "a", "local_bash", "running"), fire(1)])).meta;
    const b = (await parse([task(4, "a", "local_bash", "completed"), fire(3)])).meta;
    const m = mergeMeta(a, b);
    expect(m.backgroundTasks).toHaveLength(1);
    expect(m.backgroundTasks![0]).toMatchObject({ status: "completed", durationMs: 4000 });
    expect(m.scheduledFires!.map((f) => f.ts)).toEqual([ts(1), ts(3)]);
  });
});

describe("readScheduledJobs", () => {
  test("reads states, tolerates junk, honours env", () => {
    const jobs = join(dir, "jobs");
    mkdirSync(join(jobs, "j1"), { recursive: true });
    mkdirSync(join(jobs, "j2"), { recursive: true });
    mkdirSync(join(jobs, "empty"), { recursive: true });
    writeFileSync(join(jobs, "pins.json"), "[]");
    writeFileSync(join(jobs, "j1", "state.json"), JSON.stringify({ state: "running", name: "nightly", schedule: "0 3 * * *", updatedAt: ts(50), sessionId: "s-j1", backend: "daemon" }));
    writeFileSync(join(jobs, "j1", "timeline.jsonl"), `{"at":"${ts(1)}"}\n{"at":"${ts(2)}"}\nnot json\n`);
    writeFileSync(join(jobs, "j2", "state.json"), JSON.stringify({ state: "paused" }));
    const list = readScheduledJobs(jobs);
    expect(list.map((j) => j.id).sort()).toEqual(["j1", "j2"]);
    const j1 = list.find((j) => j.id === "j1")!;
    expect(j1).toMatchObject({ name: "nightly", schedule: "0 3 * * *", enabled: true, lastRun: ts(50), timelineEntries: 3 });
    expect(list.find((j) => j.id === "j2")).toMatchObject({ name: "j2", enabled: false });
    process.env.CLAUDE_JOBS_DIR = jobs;
    expect(resolveJobsDir()).toBe(jobs);
    expect(readScheduledJobs()).toHaveLength(2);
    delete process.env.CLAUDE_JOBS_DIR;
    expect(readScheduledJobs(join(dir, "nope"))).toEqual([]);
  });
});

function turn(promptId: string, origin: string | null, cost: number): TurnRecord {
  return { promptId, promptOrigin: origin, cost: { totalCost: cost } } as unknown as TurnRecord;
}
function session(id: string, over: Partial<SessionRecord["meta"]>, turns: TurnRecord[], totalCost = 0): SessionRecord {
  return { sessionId: id, projectKey: "proj", projectName: "proj", firstTimestamp: ts(0), lastTimestamp: new Date().toISOString(), turns, totalCost, meta: over } as unknown as SessionRecord;
}

describe("buildBackgroundAnalytics", () => {
  test("rolls up tasks, origin cost and jobs", () => {
    const s1 = session("s1", {
      backgroundTasks: [
        { id: "a", kind: "shell", status: "completed", durationMs: 1000 },
        { id: "b", kind: "shell", status: "failed", durationMs: 3000 },
        { id: "c", kind: "agent", status: "completed", durationMs: 2000 },
        { id: "d", kind: "agent", status: "running" },
      ],
      scheduledFires: [{ ts: ts(1), taskId: "j1", promptId: "ps" }, { ts: ts(2), taskId: "ghost" }],
    }, [turn("pn", "task_notification", 0.5), turn("pn", null, 0.25), turn("ps", "scheduled", 2), turn("ph", "human", 9)]);
    const jobs = [{ id: "j1", name: "nightly", enabled: true, state: "running", sessionId: "s-j1", timelineEntries: 0, lastRun: ts(9) }];
    const j1s = session("s-j1", {}, [], 4);
    s1.meta.cronTasks = [{ id: "ghost", cron: "0 * * * *", recurring: false }, { id: "idle", cron: "1 1 * * *" }];
    const r = buildBackgroundAnalytics([s1, j1s], { jobs });
    expect(r.totalTasks).toBe(4);
    expect(r.sessionsWithTasks).toBe(1);
    expect(r.byStatus).toEqual({ completed: 2, failed: 1, running: 1 });
    expect(r.successRate).toBeCloseTo(2 / 3);
    expect(r.byKind.find((k) => k.kind === "shell")).toMatchObject({ count: 2, completed: 1, failed: 1, medianMs: 3000 });
    expect(r.duration).toMatchObject({ count: 3, medianMs: 2000, p90Ms: 3000, totalMs: 6000 });
    expect(r.taskNotificationPrompts).toMatchObject({ prompts: 1, cost: 0.75 });
    expect(r.scheduledPrompts).toMatchObject({ prompts: 1, cost: 2 });
    expect(r.totalFires).toBe(2);
    const j = r.jobs.find((x) => x.key === "j1")!;
    expect(j).toMatchObject({ fires: 1, cost: 4, inJobsDir: true });
    expect(r.jobs.find((x) => x.key === "ghost")).toMatchObject({ fires: 1, inJobsDir: false, schedule: "0 * * * *", recurring: false });
    expect(r.jobs.find((x) => x.key === "idle")).toMatchObject({ fires: 0, schedule: "1 1 * * *" });
  });

  test("empty input", () => {
    const r = buildBackgroundAnalytics([], { jobs: [] });
    expect(r).toMatchObject({ totalTasks: 0, successRate: null, totalFires: 0, jobs: [], tasks: [] });
  });
});

describe("scheduled fire cap", () => {
  test("keeps the newest fires so lastFire advances; merge keeps newest", () => {
    const fires: ScheduledFireMeta[] = [];
    for (let i = 0; i < MAX_SCHEDULED_FIRES + 10; i++) recordScheduledFire(fires, { taskId: "t" }, `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`);
    expect(fires.length).toBe(MAX_SCHEDULED_FIRES);
    expect(fires[fires.length - 1].ts).toBe("2026-01-01T00:08:29.000Z");
    const merged = mergeScheduledFires(fires, [{ ts: "2026-02-01T00:00:00.000Z" }]);
    expect(merged.length).toBe(MAX_SCHEDULED_FIRES);
    expect(merged[merged.length - 1].ts).toBe("2026-02-01T00:00:00.000Z");
  });
});
