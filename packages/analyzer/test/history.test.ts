import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readPromptHistory, searchPrompts, encodeProjectKey } from "../src/history.js";
import type { SessionRecord } from "../src/types.js";

let dir: string, file: string;
const T0 = Date.parse("2025-03-01T10:00:00.000Z");
const NOW = Date.parse("2025-03-10T00:00:00.000Z");

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "history-test-"));
  file = join(dir, "history.jsonl");
  const lines = [
    { display: "Fix the Login bug", pastedContents: {}, timestamp: T0, project: "/Users/a/git/app", sessionId: "s-known" },
    { display: "add search (beta) feature", pastedContents: {}, timestamp: T0 + 60_000, project: "/Users/a/git/app" },
    { display: "write docs", pastedContents: {}, timestamp: T0 - 5 * 86400_000, project: "/Users/a/git/other" },
    { display: "unlinked login thing", pastedContents: {}, timestamp: T0 + 3600_000 * 5, project: "/Users/a/git/app" },
  ].map((l) => JSON.stringify(l));
  writeFileSync(file, [...lines, "not json", "", JSON.stringify({ display: 5 })].join("\n"));
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

function session(): SessionRecord {
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    sessionId: "s-time", projectKey: encodeProjectKey("/Users/a/git/app"), projectName: "app",
    firstTimestamp: iso(T0 - 1000), lastTimestamp: iso(T0 + 600_000),
    turns: [{ promptId: "p2", cost: { totalCost: 0.5 } }, { promptId: "p2", cost: { totalCost: 0.25 } }, { promptId: "p1", cost: { totalCost: 1 } }],
    meta: { timeline: [
      { ts: iso(T0 + 59_000), kind: "prompt", promptId: "p2" },
      { ts: iso(T0 + 1000), kind: "prompt", promptId: "p1" },
    ] },
  } as unknown as SessionRecord;
}

describe("history", () => {
  test("parses valid lines and skips malformed", () => {
    const h = readPromptHistory(file);
    expect(h).toHaveLength(4);
    expect(h[0].projectKey).toBe("-Users-a-git-app");
    expect(h[0].sessionId).toBe("s-known");
    expect(h[1].sessionId).toBeUndefined();
  });

  test("missing file yields empty", () => {
    expect(readPromptHistory(join(dir, "nope.jsonl"))).toEqual([]);
  });

  test("honors CLAUDE_HISTORY_FILE", () => {
    process.env.CLAUDE_HISTORY_FILE = file;
    try { expect(searchPrompts("login").total).toBe(2); } finally { delete process.env.CLAUDE_HISTORY_FILE; }
  });

  test("case-insensitive substring with ranges, newest first, literal special chars", () => {
    const r = searchPrompts("LOGIN", {}, readPromptHistory(file));
    expect(r.total).toBe(2);
    expect(r.hits[0].text).toBe("unlinked login thing");
    expect(r.hits[1].matchRanges).toEqual([[8, 13]]);
    expect(searchPrompts("(beta)", {}, readPromptHistory(file)).total).toBe(1);
  });

  test("regex mode and invalid regex", () => {
    const h = readPromptHistory(file);
    expect(searchPrompts("^fix .* bug$", { regex: true }, h).total).toBe(1);
    const bad = searchPrompts("(", { regex: true }, h);
    expect(bad.error).toMatch(/Invalid regex/);
    expect(bad.hits).toEqual([]);
  });

  test("project, days and limit filters", () => {
    const h = readPromptHistory(file);
    expect(searchPrompts("", { project: "other" }, h).total).toBe(1);
    expect(searchPrompts("", { days: 7, now: NOW }, h).total).toBe(0);
    expect(searchPrompts("", { days: 30, now: NOW }, h).total).toBe(4);
    const r = searchPrompts("", { limit: 2 }, h);
    expect(r.hits).toHaveLength(2);
    expect(r.total).toBe(4);
  });

  test("links to session and prompt cost by project + time", () => {
    const r = searchPrompts("", {}, readPromptHistory(file).concat([]) ) ;
    expect(r.hits.every((x) => x.sessionId === undefined || x.sessionId === "s-known")).toBe(true);
    const linked = searchPrompts("", { sessions: [session()] }, readPromptHistory(file));
    const by = (t: string) => linked.hits.find((x) => x.text.startsWith(t))!;
    expect(by("add search").sessionId).toBe("s-time");
    expect(by("add search").promptId).toBe("p2");
    expect(by("add search").promptCost).toBeCloseTo(0.75);
    expect(by("Fix").sessionId).toBe("s-known"); // explicit id kept even if session unknown
    expect(by("unlinked").sessionId).toBeUndefined();
    expect(by("write docs").sessionId).toBeUndefined();
  });
});

describe("regex guards", () => {
  const entries = [{ ts: 1, project: "/p", projectKey: "-p", text: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!" }];
  test("rejects nested quantifiers and over-long patterns", () => {
    expect(searchPrompts("(a+)+$", { regex: true }, entries).error).toMatch(/nested quantifiers/);
    expect(searchPrompts("(.*)*x", { regex: true }, entries).error).toBeTruthy();
    expect(searchPrompts("a".repeat(201), { regex: true }, entries).error).toMatch(/too long/);
    expect(searchPrompts("a+", { regex: true }, entries).total).toBe(1);
  });
  test("literal mode is not subject to regex guards", () => {
    expect(searchPrompts("(a+)+$", {}, entries).error).toBeUndefined();
  });
  test("time budget returns partial results with truncated flag", () => {
    const r = searchPrompts("a", { regex: true, budgetMs: -1 }, entries);
    expect(r.truncated).toBe(true);
    expect(r.hits).toEqual([]);
  });
});
