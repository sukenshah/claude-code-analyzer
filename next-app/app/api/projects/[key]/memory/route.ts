import { NextRequest, NextResponse } from "next/server";
import { join } from "path";
import { renderMarkdown } from "@/lib/markdown";
import { readProjectMemory, resolveClaudeProjectsDir } from "@claude-analyzer/analyzer";
import type { ProjectMemory } from "@/lib/types";

const EMPTY: ProjectMemory = {
  exists: false, indexes: [], memories: [], byType: {}, totalTokens: 0,
  issues: { deadLinks: [], orphans: [], brokenIndexEntries: [] },
};

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string }> }
) {
  try {
    const { key } = await params;
    // Keys are directory names under ~/.claude/projects; refuse anything that could escape it.
    if (!key || key.includes("/") || key.includes("..")) {
      return NextResponse.json({ error: "Invalid project key" }, { status: 400 });
    }
    const projectsDir = resolveClaudeProjectsDir();
    if (!projectsDir) return NextResponse.json(EMPTY);

    const report = readProjectMemory(join(projectsDir, key));
    const body: ProjectMemory = {
      ...report,
      indexes: report.indexes.map(({ content, ...i }) => ({ ...i, contentHtml: renderMarkdown(content) })),
      memories: report.memories.map(({ body, ...m }) => ({ ...m, bodyHtml: renderMarkdown(body) })),
    };
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
