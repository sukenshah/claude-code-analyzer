export type ScanPhase = "idle" | "discovering" | "parsing" | "aggregating" | "done";

export interface ScanProgress {
  phase: ScanPhase;
  /** Files to read/parse (cached ones count: they are loaded from SQLite). 0 until discovery ends. */
  total: number;
  /** Files finished so far. */
  done: number;
  /** Project name of the file being processed. */
  currentProject: string | null;
  /** ms epoch the current/last scan started; null before the first scan. */
  startedAt: number | null;
  /** ms epoch the last scan finished; null while running. */
  finishedAt: number | null;
  /** Files that were actually parsed (not served from the cache). */
  parsed: number;
}

// Shared via globalThis so Next route bundles that load this module separately still see one object.
const KEY = Symbol.for("claude-analyzer.scan-progress");
type G = { [KEY]?: ScanProgress };

function state(): ScanProgress {
  const g = globalThis as G;
  return (g[KEY] ??= { phase: "idle", total: 0, done: 0, currentProject: null, startedAt: null, finishedAt: null, parsed: 0 });
}

/** Snapshot of the current scan progress (cheap; safe to poll). */
export function getScanProgress(): ScanProgress {
  return { ...state() };
}

export function beginScan(): void {
  Object.assign(state(), { phase: "discovering", total: 0, done: 0, currentProject: null, startedAt: Date.now(), finishedAt: null, parsed: 0 } satisfies ScanProgress);
}

export function setScanProgress(patch: Partial<ScanProgress>): void {
  Object.assign(state(), patch);
}

export function endScan(): void {
  Object.assign(state(), { phase: "done", currentProject: null, finishedAt: Date.now() } satisfies Partial<ScanProgress>);
}

/** Scan aborted by an error: do not leave the phase stuck mid-scan. */
export function failScan(): void {
  Object.assign(state(), { phase: "idle", currentProject: null, finishedAt: Date.now() } satisfies Partial<ScanProgress>);
}
