import { test, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

const root = mkdtempSync(join(tmpdir(), "scan-progress-"));
process.env.CLAUDE_DATA_DIR = join(root, "projects");
process.env.CLAUDE_ANALYZER_CACHE_DIR = join(root, "cache");

function line(i: number): string {
  return JSON.stringify({
    type: "assistant", uuid: `u${i}`, sessionId: "s", timestamp: "2024-01-01T10:00:00.000Z",
    message: { id: `m${i}`, model: "claude-sonnet-4-6", usage: { input_tokens: 10, output_tokens: 5 }, content: [{ type: "text", text: "hi" }] },
  });
}

beforeAll(() => {
  for (const [proj, n] of [["-Users-x-git-alpha", 2], ["-Users-x-git-beta", 1]] as const) {
    mkdirSync(join(root, "projects", proj), { recursive: true });
    for (let i = 0; i < n; i++) writeFileSync(join(root, "projects", proj, `sess-${i}.jsonl`), line(i) + "\n");
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("progress goes idle -> done with correct counts, warm rescan counts cached files", async () => {
  const { analyze, getScanProgress } = await import("../src/index.js");
  expect(getScanProgress().phase).toBe("idle");
  const r = await analyze();
  const p = getScanProgress();
  expect(p.phase).toBe("done");
  expect(p.total).toBe(3);
  expect(p.done).toBe(3);
  expect(p.parsed).toBe(r.newFilesScanned);
  expect(p.parsed).toBe(3);
  expect(p.startedAt).not.toBeNull();
  expect(p.finishedAt).toBeGreaterThanOrEqual(p.startedAt!);
  expect(p.currentProject).toBeNull();

  await analyze();
  const w = getScanProgress();
  expect(w.phase).toBe("done");
  expect(w.done).toBe(3);
  expect(w.parsed).toBe(0);
});
