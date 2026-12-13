import { test, describe, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { readProjectMemory, parseFrontmatter } from "../src/memory.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "memory-test-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

function write(rel: string, content: string) {
  const p = join(dir, rel);
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, content);
}

describe("parseFrontmatter", () => {
  test("nested metadata block", () => {
    const { data, body } = parseFrontmatter([
      "---", "name: a-b", "description: Does a thing: really", "metadata: ",
      "  node_type: memory", "  type: feedback", "  originSessionId: s-1", "  modified: 2026-09-09T02:32:38.640Z",
      "---", "", "Body [[x]]",
    ].join("\n"));
    expect(data).toEqual({
      name: "a-b", description: "Does a thing: really",
      metadata: { node_type: "memory", type: "feedback", originSessionId: "s-1", modified: "2026-09-09T02:32:38.640Z" },
    });
    expect(body.trim()).toBe("Body [[x]]");
  });

  test("no frontmatter", () => {
    expect(parseFrontmatter("just text")).toEqual({ data: {}, body: "just text" });
  });
});

describe("readProjectMemory", () => {
  test("missing memory dir", () => {
    expect(readProjectMemory(dir).exists).toBe(false);
  });

  test("memories, types, links, index entries and issues", () => {
    write("memory/alpha.md", "---\nname: alpha\ndescription: A\nmetadata:\n  type: feedback\n  originSessionId: sess-1\n---\nSee [[beta]] and [[ghost]] and [[beta]].\n");
    write("memory/beta.md", "---\nname: Beta Title\ndescription: B\ntype: project\n---\nBack to [[alpha]].\n");
    write("memory/orphan.md", "no frontmatter here");
    write("memory/MEMORY.md", "# Memory Index\n\n- [Alpha](alpha.md) — hook a\n- [Missing](missing.md) — gone\n- [Hero](src/Hero.jsx) — code link, not a memory\n");
    write("MEMORY.md", "- [Beta](memory/beta.md) — hook b\n");

    const r = readProjectMemory(dir);
    expect(r.exists).toBe(true);
    expect(r.memories.map((m) => m.slug)).toEqual(["alpha", "beta", "orphan"]);

    const alpha = r.memories.find((m) => m.slug === "alpha")!;
    expect(alpha.type).toBe("feedback");
    expect(alpha.originSessionId).toBe("sess-1");
    expect(alpha.links).toEqual(["beta", "ghost"]);
    expect(alpha.deadLinks).toEqual(["ghost"]);
    expect(alpha.linkedFrom).toEqual(["beta"]);
    expect(alpha.inIndex).toBe(true);

    const beta = r.memories.find((m) => m.slug === "beta")!;
    expect(beta.name).toBe("Beta Title");
    expect(beta.type).toBe("project");
    expect(beta.linkedFrom).toEqual(["alpha"]);
    expect(beta.inIndex).toBe(true);

    const orphan = r.memories.find((m) => m.slug === "orphan")!;
    expect(orphan.name).toBe("orphan");
    expect(orphan.type).toBeNull();
    expect(orphan.inIndex).toBe(false);

    expect(r.byType).toEqual({ feedback: 1, project: 1, untyped: 1 });
    expect(r.indexes.map((i) => i.relativePath)).toEqual(["MEMORY.md", "memory/MEMORY.md"]);
    const inner = r.indexes.find((i) => i.relativePath === "memory/MEMORY.md")!;
    expect(inner.entries).toEqual([
      { title: "Alpha", target: "alpha.md", hook: "hook a", resolved: "alpha" },
      { title: "Missing", target: "missing.md", hook: "gone", resolved: null },
    ]);
    expect(inner.estimatedTokens).toBeGreaterThan(0);

    expect(r.issues.deadLinks).toEqual([{ from: "alpha", target: "ghost" }]);
    expect(r.issues.orphans).toEqual(["orphan"]);
    expect(r.issues.brokenIndexEntries).toEqual([{ index: "memory/MEMORY.md", target: "missing.md" }]);
  });
});

describe("parseFrontmatter prototype safety (code scanning #6)", () => {
  test("ignores __proto__ / constructor / prototype keys", () => {
    const { data } = parseFrontmatter(["---", "__proto__:", "  polluted: yes", "constructor: x", "name: ok", "meta:", "  prototype: y", "  type: user", "---", "body"].join("\n"));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(data.name).toBe("ok");
    expect(data.meta).toEqual({ type: "user" });
    expect(Object.keys(data)).toEqual(["name", "meta"]);
  });
});
