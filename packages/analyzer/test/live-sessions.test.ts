import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readLiveSessions } from "../src/live-sessions.js";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "live-test-"));
  writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: "s-alive", startedAt: 1000, updatedAt: 5000, status: "busy", kind: "interactive", entrypoint: "cli", version: "1", cwd: "/a/b.c" }));
  writeFileSync(join(dir, "999999999.json"), JSON.stringify({ pid: 999999999, sessionId: "s-dead", startedAt: 500, status: "idle" }));
  writeFileSync(join(dir, "123.json"), "not json");
  writeFileSync(join(dir, "124.json"), JSON.stringify({ pid: 124 })); // no sessionId
  writeFileSync(join(dir, "x.key"), "ignored");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("readLiveSessions", () => {
  test("reads entries, flags liveness, skips malformed/non-json files", () => {
    const r = readLiveSessions(dir, { now: 6000 }); // fixture timestamps are near epoch
    expect(r.map((e) => e.sessionId)).toEqual(["s-alive", "s-dead"]);
    expect(r[0]).toMatchObject({ alive: true, status: "busy", cwdKey: "-a-b-c", updatedAt: 5000 });
    expect(r[1]).toMatchObject({ alive: false, updatedAt: 0, startedAt: 500 });
  });
  test("missing dir yields empty", () => {
    expect(readLiveSessions(join(dir, "nope"))).toEqual([]);
  });
  test("re-parses when file changes", () => {
    writeFileSync(join(dir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: "s-alive", status: "idle", updatedAt: 9000 }));
    expect(readLiveSessions(dir).find((e) => e.sessionId === "s-alive")?.status).toBe("idle");
  });
});
