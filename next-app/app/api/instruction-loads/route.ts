import { NextResponse } from "next/server";
import { buildInstructionLoadAnalytics } from "@claude-analyzer/analyzer";
import { ensureLoaded } from "@/lib/server/cache";

export async function GET() {
  try {
    const result = await ensureLoaded();
    return NextResponse.json(buildInstructionLoadAnalytics(result.projects.values()));
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
