import { NextRequest, NextResponse } from "next/server";
import { buildCostReconciliation } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";

export async function GET(request: NextRequest) {
  try {
    const raw = Number(request.nextUrl.searchParams.get("threshold"));
    const driftThresholdPct = Number.isFinite(raw) && raw > 0 ? raw : 5;
    const result = await ensureLoaded();
    return NextResponse.json(buildCostReconciliation(result.sessions.values(), { driftThresholdPct }));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
