import { test, describe, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, utimesSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { ScanEntry, SessionRecord } from "../src/types.js";

const root = mkdtempSync(join(tmpdir(), "artifact-search-"));
process.env.CLAUDE_ANALYZER_CACHE_DIR = join(root, "cache");

type Parser = typeof import("../src/parser.js");
type Cache = typeof import("../src/cache.js");
type Search = typeof import("../src/artifact-search.js");
type Text = typeof import("../src/artifact-text.js");
let parser: Parser, cache: Cache, search: Search, text: Text;
beforeAll(async () => {
  parser = await import("../src/parser.js");
  cache = await import("../src/cache.js");
  search = await import("../src/artifact-search.js");
  text = await import("../src/artifact-text.js");
});
afterAll(() => { cache.closeDb(); rmSync(root, { recursive: true, force: true }); });

const usage = { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const userLine = (promptId: string, ts: string, content = "hi") => ({ type: "user", uuid: `u-${promptId}`, promptId, timestamp: ts, message: { role: "user", content } });
const toolUse = (id: string, name: string, input: unknown, ts: string) => ({
  type: "assistant", uuid: `a-${id}`, timestamp: ts,
  message: { id: `m-${id}`, model: "claude-sonnet-5-5", usage, content: [{ type: "tool_use", id, name, input }] },
});
const result = (id: string, text: string, ts: string) => ({
  type: "user", uuid: `r-${id}`, timestamp: ts,
  message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }] },
});
const A1 = "aaaaaaaa-0000-0000-0000-000000000001";
const A2 = "bbbbbbbb-0000-0000-0000-000000000002";
const A3 = "cccccccc-0000-0000-0000-000000000003";
const res = (slug: string, version: string) => JSON.stringify({ slug, version, url: `https://claude.ai/artifact/${slug.slice(0, 8)}` });
const HTML = `<!DOCTYPE html><html><head><title>Quarterly</title><style>.x{color:red}</style><script>var secret=1</script></head><body><h1>Revenue &amp; Growth</h1><p>The zebra metric rose&nbsp;sharply.</p><!-- hidden --></body></html>`;

let n = 0;
async function parseAndSave(lines: unknown[], file: string, sessionId = "sess1", projectKey = "proj-a") {
  const filePath = join(root, file);
  writeFileSync(filePath, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const entry: ScanEntry = { sessionId, projectKey, filePath, isSubagent: false, agentId: null };
  const parsed = await parser.parseFile(entry);
  cache.saveTurns(filePath, sessionId, projectKey, false, null, parsed.turns, parsed.meta, parsed.artifactTexts);
  return { ...parsed, filePath };
}

const session = (id: string, projectKey: string, meta: unknown, cost: Array<[string, number]>): SessionRecord => ({
  sessionId: id, projectKey, projectName: projectKey, firstTimestamp: "2026-01-01T00:00:00.000Z", lastTimestamp: new Date().toISOString(),
  turns: cost.map(([promptId, c], i) => ({ uuid: `t${i}`, promptId, cost: { totalCost: c } })), meta, totalCost: 0, totals: {}, hasSubagents: false, subagentCount: 0,
}) as unknown as SessionRecord;

describe("htmlToText", () => {
  test("drops script/style/comments, decodes entities, collapses whitespace", () => {
    const t = text.htmlToText(HTML);
    expect(t).toContain("Revenue & Growth");
    expect(t).toContain("The zebra metric rose sharply.");
    expect(t).not.toMatch(/secret|color:red|hidden|<|&amp;/);
    expect(text.htmlToText("<p>a</p>\n\n<p>  b\t&#65;&#x42;&bogus;</p>")).toBe("a b AB&bogus;");
  });
  test("caps output", () => {
    expect(text.htmlToText("<p>" + "x".repeat(500) + "</p>", 100)).toHaveLength(100);
  });
});

describe("artifactTextPieces", () => {
  test("per tool type", () => {
    expect(text.artifactTextPieces("mcp__claude-artifacts__publish_version", { title: "T", content: "<b>Hi</b>" })).toEqual([
      { kind: "publish", field: "title", text: "T" }, { kind: "publish", field: "content", text: "Hi" }]);
    expect(text.artifactTextPieces("mcp__claude-artifacts__edit_version", { edits: [{ old_text: "OLD", new_text: "new one" }, { new_text: "two" }] })).toEqual([
      { kind: "edit", field: "content", text: "new one\ntwo" }]);
    expect(text.artifactTextPieces("mcp__claude-artifacts__publish_files", { files: [{ as: "index.html", path: "/x/y" }, { as: "a.css" }] })).toEqual([
      { kind: "files", field: "content", text: "index.html\na.css" }]);
    expect(text.artifactTextPieces("mcp__claude-artifacts__create_from_type", { slug: "type", title: "Doc" })).toEqual([{ kind: "create", field: "title", text: "Doc" }]);
    expect(text.artifactTextPieces("mcp__claude-artifacts__guide", { topic: "x" })).toEqual([]);
  });
});

describe("index and search", () => {
  let s1: SessionRecord, s2: SessionRecord;
  beforeAll(async () => {
    const p1 = await parseAndSave([
      userLine("p1", "2026-01-01T00:00:00.000Z", "Build the quarterly zebra report"),
      toolUse("t1", "mcp__claude-artifacts__publish_version", { title: "Quarterly Report", content: HTML }, "2026-01-01T00:00:01.000Z"),
      result("t1", res(A1, "v1"), "2026-01-01T00:00:02.000Z"),
      userLine("p2", "2026-01-01T00:05:00.000Z", "Add a giraffe section"),
      toolUse("t2", "mcp__claude-artifacts__edit_version", { slug: A1, base_version: "v1", edits: [{ old_text: "zebra", new_text: "giraffe appendix" }] }, "2026-01-01T00:05:01.000Z"),
      result("t2", res(A1, "v2"), "2026-01-01T00:05:02.000Z"),
      toolUse("t3", "mcp__claude-artifacts__publish_files", { slug: A2, files: [{ as: "index.html", path: "/tmp/i.html" }, { as: "dashboard.js", path: "/tmp/d.js" }] }, "2026-01-01T00:06:00.000Z"),
      result("t3", res(A2, "v1"), "2026-01-01T00:06:01.000Z"),
    ], "f-main.jsonl");
    s1 = session("sess1", "proj-a", { ...p1.meta, aiTitle: "Quarterly planning" }, [["p1", 2], ["p2", 1]]);
    const p2 = await parseAndSave([
      userLine("q1", "2026-01-02T00:00:00.000Z", "Make a zebra doc"),
      toolUse("t9", "mcp__claude-artifacts__create_from_type", { slug: "some-type", title: "Zebra Notes" }, "2026-01-02T00:00:01.000Z"),
      result("t9", res(A3, "v1"), "2026-01-02T00:00:02.000Z"),
    ], "f-other.jsonl", "sess2", "proj-b");
    s2 = session("sess2", "proj-b", p2.meta, [["q1", 5]]);
  });

  test("parser rows: publish text, edit new_text, file names only", () => {
    const rows = cache.artifactTextMeta();
    const by = (slug: string) => rows.filter((r) => r.slug === slug).map((r) => `${r.kind}:${r.field}:${r.version}`).sort();
    expect(by(A1)).toEqual(["edit:content:v2", "publish:content:v1", "publish:title:v1"]);
    expect(by(A2)).toEqual(["files:content:v1"]);
    expect(by(A3)).toEqual(["create:title:v1"]);
  });

  test("empty q lists all artifacts newest first with coverage", () => {
    const r = search.searchArtifacts({ q: "", sessions: [s1, s2] });
    expect(r.total).toBe(3);
    expect(r.hits[0]!.slug).toBe(A3);
    expect(r.hits.find((h) => h.slug === A1)).toMatchObject({ versions: 2, hasContent: true, title: "Quarterly Report", cost: 3 });
    expect(r.withContent).toBe(1);
    expect(r.mostRevised[0]!.slug).toBe(A1);
    expect(r.mostExpensive[0]!.slug).toBe(A3);
  });

  test("content match gives snippet with version and highlight range", () => {
    const r = search.searchArtifacts({ q: "zebra metric", fields: ["content"], sessions: [s1, s2] });
    expect(r.hits.map((h) => h.slug)).toEqual([A1]);
    const sn = r.hits[0]!.snippets[0]!;
    expect(sn).toMatchObject({ field: "content", version: "v1", kind: "publish" });
    const [a, e] = sn.ranges[0]!;
    expect(sn.text.slice(a, e).toLowerCase()).toBe("zebra");
    // edit text is searchable and carries its own version
    const g = search.searchArtifacts({ q: "giraffe", fields: ["content"], sessions: [s1, s2] });
    expect(g.hits[0]!.snippets[0]).toMatchObject({ version: "v2", kind: "edit" });
    // file names are searchable, file contents are not
    expect(search.searchArtifacts({ q: "dashboard", fields: ["content"], sessions: [s1, s2] }).hits[0]!.slug).toBe(A2);
    expect(search.searchArtifacts({ q: "secret", sessions: [s1, s2] }).total).toBe(0);
  });

  test("title match outranks content/prompt matches", () => {
    const r = search.searchArtifacts({ q: "zebra", sessions: [s1, s2] });
    expect(r.hits.map((h) => h.slug)).toEqual([A3, A1]);
    expect(r.hits[0]!.snippets[0]!.field).toBe("title");
    expect(r.hits[1]!.snippets.map((s) => s.field)).toEqual(expect.arrayContaining(["content", "prompt"]));
  });

  test("fields restrict where matching happens; meta covers slug, project, session title", () => {
    expect(search.searchArtifacts({ q: "zebra", fields: ["prompts"], sessions: [s1, s2] }).hits.map((h) => h.slug).sort()).toEqual([A1, A3].sort());
    expect(search.searchArtifacts({ q: "zebra", fields: ["title"], sessions: [s1, s2] }).hits.map((h) => h.slug)).toEqual([A3]);
    expect(search.searchArtifacts({ q: "planning", fields: ["meta"], sessions: [s1, s2] }).hits[0]!.snippets[0]!.field).toBe("session");
    expect(search.searchArtifacts({ q: A2.slice(0, 8), fields: ["meta"], sessions: [s1, s2] }).hits[0]!.slug).toBe(A2);
    expect(search.searchArtifacts({ q: "proj-b", fields: ["meta"], sessions: [s1, s2] }).hits.map((h) => h.slug)).toEqual([A3]);
  });

  test("filters: project, kind, hasContent, days", () => {
    expect(search.searchArtifacts({ q: "", projectKey: "proj-b", sessions: [s1, s2] }).hits.map((h) => h.slug)).toEqual([A3]);
    expect(search.searchArtifacts({ q: "", kind: "files", sessions: [s1, s2] }).hits.map((h) => h.slug)).toEqual([A2]);
    expect(search.searchArtifacts({ q: "", kind: "edit", sessions: [s1, s2] }).hits.map((h) => h.slug)).toEqual([A1]);
    expect(search.searchArtifacts({ q: "", hasContent: true, sessions: [s1, s2] }).hits.map((h) => h.slug)).toEqual([A1]);
    const old = session("old", "proj-a", s1.meta, []);
    old.lastTimestamp = "2020-01-01T00:00:00.000Z";
    expect(search.searchArtifacts({ q: "", days: 30, sessions: [old] }).total).toBe(0);
  });

  test("regex search and guard", () => {
    const r = search.searchArtifacts({ q: "gira+ffe\\s+app", regex: true, fields: ["content"], sessions: [s1, s2] });
    expect(r.hits.map((h) => h.slug)).toEqual([A1]);
    expect(search.searchArtifacts({ q: "x".repeat(201), regex: true, sessions: [s1] }).error).toMatch(/too long/);
    expect(search.searchArtifacts({ q: "(a+)+b", regex: true, sessions: [s1] }).error).toMatch(/nested quantifiers/);
    expect(search.searchArtifacts({ q: "(", regex: true, sessions: [s1] }).error).toMatch(/Invalid regex/);
  });

  test("re-parsing a file replaces its rows and the FTS index", async () => {
    expect(search.searchArtifacts({ q: "giraffe", fields: ["content"], sessions: [s1] }).total).toBe(1);
    await parseAndSave([
      userLine("p1", "2026-01-01T00:00:00.000Z"),
      toolUse("t1", "mcp__claude-artifacts__publish_version", { title: "Quarterly Report", content: "<p>only walrus now</p>" }, "2026-01-01T00:00:01.000Z"),
      result("t1", res(A1, "v1"), "2026-01-01T00:00:02.000Z"),
    ], "f-main.jsonl");
    expect(search.searchArtifacts({ q: "giraffe", fields: ["content"], sessions: [s1] }).total).toBe(0);
    expect(search.searchArtifacts({ q: "zebra metric", fields: ["content"], sessions: [s1] }).total).toBe(0);
    expect(search.searchArtifacts({ q: "walrus", fields: ["content"], sessions: [s1] }).total).toBe(1);
    const ids = cache.artifactTextMeta().filter((r) => r.source_file.endsWith("f-main.jsonl"));
    expect(ids.map((r) => r.kind + r.field).sort()).toEqual(["publishcontent", "publishtitle"]);
  });
});

describe("published files indexed from disk", () => {
  const D1 = "dddddddd-0000-0000-0000-000000000001";
  test("exists / missing / too large / binary ext / symlink / relative / NUL", async () => {
    const pub = join(root, "pub");
    const { mkdirSync } = await import("fs");
    mkdirSync(pub, { recursive: true });
    writeFileSync(join(pub, "index.html"), "<html><head><style>.a{}</style></head><body><h1>Narwhal dashboard</h1><script>var hidden=1</script></body></html>");
    writeFileSync(join(pub, "notes.md"), "# Notes\n\nplankton   census");
    writeFileSync(join(pub, "big.txt"), "x".repeat(600 * 1024));
    writeFileSync(join(pub, "logo.png"), "pelican-in-png");
    writeFileSync(join(pub, "bin.txt"), "abc\0def");
    writeFileSync(join(pub, "target.txt"), "secret-symlink-target");
    symlinkSync(join(pub, "target.txt"), join(pub, "link.txt"));
    const files = ["index.html", "notes.md", "big.txt", "logo.png", "bin.txt", "link.txt", "gone.html"].map((n) => ({ as: n, path: join(pub, n) }));
    files.push({ as: "rel.md", path: "relative/rel.md" });
    const p = await parseAndSave([
      userLine("d1", "2026-01-01T00:00:00.000Z"),
      toolUse("d", "mcp__claude-artifacts__publish_files", { slug: D1, files }, "2026-01-01T00:00:01.000Z"),
      result("d", res(D1, "v1"), "2026-01-01T00:00:02.000Z"),
    ], "f-disk.jsonl", "sessD", "proj-d");
    const disk = p.artifactTexts.filter((r) => r.source === "disk");
    expect(disk.map((r) => r.file).sort()).toEqual(["index.html", "notes.md"]);
    const html = disk.find((r) => r.file === "index.html")!;
    expect(html.text).toBe("Narwhal dashboard");
    expect(html.mtime).toMatch(/^\d{4}-/);
    expect(disk.find((r) => r.file === "notes.md")!.text).toBe("# Notes plankton census");
    // file names are still indexed
    expect(p.artifactTexts.filter((r) => !r.source)[0]!.text).toContain("gone.html");

    const sD = session("sessD", "proj-d", p.meta, [["d1", 1]]);
    const hit = search.searchArtifacts({ q: "narwhal", fields: ["content"], sessions: [sD] });
    expect(hit.hits[0]!.hasContent).toBe(true);
    expect(hit.hits[0]!.snippets[0]).toMatchObject({ file: "index.html", disk: { newer: true } });
    for (const q of ["hidden", "secret-symlink-target", "pelican"]) expect(search.searchArtifacts({ q, sessions: [sD] }).total).toBe(0);

    // mtime older than the publish: not "newer"
    utimesSync(join(pub, "index.html"), new Date("2025-01-01"), new Date("2025-01-01"));
    await parseAndSave([
      userLine("d1", "2026-01-01T00:00:00.000Z"),
      toolUse("d", "mcp__claude-artifacts__publish_files", { slug: D1, files }, "2026-01-01T00:00:01.000Z"),
      result("d", res(D1, "v1"), "2026-01-01T00:00:02.000Z"),
    ], "f-disk.jsonl", "sessD", "proj-d");
    expect(search.searchArtifacts({ q: "narwhal", fields: ["content"], sessions: [sD] }).hits[0]!.snippets[0]!.disk!.newer).toBe(false);

    // deleting the file and re-parsing keeps the previously indexed text
    rmSync(join(pub, "index.html"));
    await parseAndSave([
      userLine("d1", "2026-01-01T00:00:00.000Z"),
      toolUse("d", "mcp__claude-artifacts__publish_files", { slug: D1, files }, "2026-01-01T00:00:01.000Z"),
      result("d", res(D1, "v1"), "2026-01-01T00:00:02.000Z"),
    ], "f-disk.jsonl", "sessD", "proj-d");
    expect(search.searchArtifacts({ q: "narwhal", fields: ["content"], sessions: [sD] }).total).toBe(1);
  });

  test("CLAUDE_ANALYZER_ARTIFACT_DISK=0 disables disk reads", async () => {
    const f = join(root, "pub", "notes.md");
    process.env.CLAUDE_ANALYZER_ARTIFACT_DISK = "0";
    try {
      const p = await parseAndSave([
        toolUse("e", "mcp__claude-artifacts__publish_files", { slug: "eeeeeeee-0000-0000-0000-000000000009", files: [{ as: "notes.md", path: f }] }, "2026-01-01T00:00:01.000Z"),
        result("e", res("eeeeeeee-0000-0000-0000-000000000009", "v1"), "2026-01-01T00:00:02.000Z"),
      ], "f-off.jsonl", "sessE", "proj-e");
      expect(p.artifactTexts.some((r) => r.source === "disk")).toBe(false);
    } finally { delete process.env.CLAUDE_ANALYZER_ARTIFACT_DISK; }
  });
});

describe("htmlToText hardening (code scanning #7, #10)", () => {
  test("stays fast on many unterminated comments, scripts and lone '<'", () => {
    for (const bad of ["<!--".repeat(100_000), "<script".repeat(60_000), "<head".repeat(60_000), "<".repeat(400_000), "<a" + "-".repeat(400_000)]) {
      const t0 = Date.now();
      text.htmlToText(bad);
      expect(Date.now() - t0).toBeLessThan(500);
    }
  });
  test("keeps head title, drops scripts/comments, block tags become spaces", () => {
    expect(text.htmlToText("<html><head><title>T</title><style>x{}</style></head><body><p>a</p><p>b</p><!-- c --><script>d</script>e<b>f</b></body>")).toBe("T a b ef");
    expect(text.htmlToText("x <!-- open comment hides rest")).toBe("x");
    expect(text.htmlToText("x <script>alert(1)")).toBe("x");
    expect(text.htmlToText("1 < 2 and 3")).toBe("1 < 2 and 3");
    expect(text.htmlToText("<scripts>keep</scripts>")).toBe("keep");
  });
});

describe("promptSearchText hardening (code scanning #11)", () => {
  test("linear on many unclosed tags", () => {
    const t0 = Date.now();
    search.promptSearchText("<agent-message>" + "<a".repeat(200_000));
    expect(Date.now() - t0).toBeLessThan(500);
    expect(search.promptSearchText("<agent-message from=\"x\">hi <b>there</b> 1 < 2</agent-message>")).toBe("Agent message — hi there 1 < 2");
  });
});
