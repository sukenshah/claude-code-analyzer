import { NextResponse } from "next/server";
import { getScanProgress } from "@claude-analyzer/analyzer";
import { scanState, startBackgroundScan } from "@/lib/server/cache";

export const dynamic = "force-dynamic";

/**
 * Cheap poll endpoint: scan progress plus `ready` (data loaded and no scan running). The first call after a
 * server start kicks the scan off in the background and returns immediately; it never awaits the scan.
 */
export function GET() {
  startBackgroundScan();
  const { loaded, scanning, error } = scanState();
  return NextResponse.json({ ...getScanProgress(), ready: loaded && !scanning, loaded, scanning, error });
}
