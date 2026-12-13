import { NextRequest, NextResponse } from "next/server";
import { buildEfficiencyReport } from "@/lib/server/efficiency";
import { scopeFromRequest } from "@/lib/server/scope";

export async function GET(request: NextRequest) {
  try {
    const report = await buildEfficiencyReport(scopeFromRequest(request));
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
