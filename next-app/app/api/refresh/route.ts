import { NextResponse } from "next/server";
import { ensureLoaded } from "@/lib/server/cache";

export async function POST() {
  try {
    const result = await ensureLoaded(true);
    return NextResponse.json({
      scannedAt: Date.now(),
      newFilesScanned: result.newFilesScanned,
      projectCount: result.summary.projectCount,
      sessionCount: result.summary.sessionCount,
    });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
