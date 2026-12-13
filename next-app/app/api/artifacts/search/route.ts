import { NextRequest, NextResponse } from "next/server";
import { searchArtifacts, ARTIFACT_SEARCH_FIELDS } from "@claude-analyzer/analyzer";
import type { ArtifactKindFilter, ArtifactSearchField } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";
import { scopeFromRequest } from "@/lib/server/scope";

const KINDS = new Set<string>(["publish", "edit", "files", "create"]);

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams;
    const q = sp.get("q") ?? "";
    const limit = Math.min(Number(sp.get("limit") ?? 50) || 50, 200);
    const fields = (sp.get("fields") ?? "").split(",").filter((f): f is ArtifactSearchField => (ARTIFACT_SEARCH_FIELDS as readonly string[]).includes(f));
    const kind = sp.get("kind") ?? "";
    const scope = scopeFromRequest(req);
    const result = await ensureLoaded();
    // regex length cap, nested-quantifier reject and the scan time budget are enforced inside searchArtifacts.
    const r = searchArtifacts({
      q, regex: sp.get("regex") === "1" || sp.get("regex") === "true", days: scope.days, projectKey: scope.projectKey,
      fields: fields.length ? fields : undefined, kind: KINDS.has(kind) ? (kind as ArtifactKindFilter) : undefined,
      hasContent: sp.get("hasContent") === "1", limit, sessions: result.sessions.values(),
    });
    if (r.error) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
