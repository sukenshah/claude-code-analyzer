import { analyze } from "@claude-analyzer/analyzer";
import type { AnalysisResult } from "@claude-analyzer/analyzer";

interface ScanState {
  result: AnalysisResult | null;
  /** The single in-flight scan; every caller (data APIs, scan-status, refresh) awaits this same promise. */
  inflight: Promise<AnalysisResult> | null;
  error: string | null;
  failedAt: number;
}

// globalThis so every route bundle (and dev-mode module reloads) shares one state, hence one scan at a time.
const KEY = Symbol.for("claude-analyzer.scan-state");
function st(): ScanState {
  const g = globalThis as { [KEY]?: ScanState };
  return (g[KEY] ??= { result: null, inflight: null, error: null, failedAt: 0 });
}

/** Retry delay after a failed background scan (so polling does not rescan in a tight loop). */
const RETRY_MS = 5000;

export function ensureLoaded(force = false): Promise<AnalysisResult> {
  const s = st();
  if (s.result && !force) return Promise.resolve(s.result);
  // Join the scan already running instead of starting a duplicate (a forced refresh joins it too).
  if (s.inflight) return s.inflight;
  s.error = null;
  const p = analyze(force)
    .then((r) => { s.result = r; return r; })
    .catch((e) => { s.error = String(e); s.failedAt = Date.now(); throw e; })
    .finally(() => { s.inflight = null; });
  s.inflight = p;
  return p;
}

/** Kick off the first scan in the background if nothing is loaded or running. Never blocks. */
export function startBackgroundScan(): void {
  const s = st();
  if (s.result || s.inflight) return;
  if (s.error && Date.now() - s.failedAt < RETRY_MS) return;
  ensureLoaded().catch(() => { /* surfaced through scanState().error */ });
}

export function scanState(): { loaded: boolean; scanning: boolean; error: string | null } {
  const s = st();
  return { loaded: s.result !== null, scanning: s.inflight !== null, error: s.error };
}

/** Drop the in-memory result so the next call rescans (tests / forced rebuilds). */
export function invalidateCache() {
  st().result = null;
}
