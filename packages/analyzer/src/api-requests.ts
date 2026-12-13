import type { ApiRequestMeta, SessionRecord } from "./types.js";
import { filterSessions } from "./prompt-cost.js";

export function emptyApiRequests(): ApiRequestMeta {
  return {
    count: 0, byModel: {}, byQuerySource: {}, byEffort: {}, byThinking: {}, byBeta: {}, routes: {}, routeCount: 0, withContextEdits: 0,
    maxTokensSum: 0, maxTokensMax: 0, shapedRequests: 0, distinctShapes: 0, toolCountSum: 0, toolCountMax: 0, toolCharsSum: 0, toolCharsMax: 0,
    systemCharsSum: 0, systemCharsMax: 0, mismatches: {}, compared: 0,
  };
}

const MAX_KEYS = 40;
export function bump(m: Record<string, number>, k: string, n = 1): void {
  if (k in m || Object.keys(m).length < MAX_KEYS) m[k] = (m[k] ?? 0) + n;
}

function addMaps(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const src of [a, b]) for (const [k, v] of Object.entries(src ?? {})) bump(out, k, v);
  return out;
}

export function mergeApiRequests(a: ApiRequestMeta = emptyApiRequests(), b: ApiRequestMeta = emptyApiRequests()): ApiRequestMeta {
  return {
    count: a.count + b.count,
    byModel: addMaps(a.byModel, b.byModel), byQuerySource: addMaps(a.byQuerySource, b.byQuerySource), byEffort: addMaps(a.byEffort, b.byEffort),
    byThinking: addMaps(a.byThinking, b.byThinking), byBeta: addMaps(a.byBeta, b.byBeta), routes: addMaps(a.routes, b.routes),
    routeCount: a.routeCount + b.routeCount, withContextEdits: a.withContextEdits + b.withContextEdits,
    maxTokensSum: a.maxTokensSum + b.maxTokensSum, maxTokensMax: Math.max(a.maxTokensMax, b.maxTokensMax),
    shapedRequests: a.shapedRequests + b.shapedRequests,
    // Shape hashes repeat across files of one session; the sum is an upper bound.
    distinctShapes: a.distinctShapes + b.distinctShapes,
    toolCountSum: a.toolCountSum + b.toolCountSum, toolCountMax: Math.max(a.toolCountMax, b.toolCountMax),
    toolCharsSum: a.toolCharsSum + b.toolCharsSum, toolCharsMax: Math.max(a.toolCharsMax, b.toolCharsMax),
    systemCharsSum: a.systemCharsSum + b.systemCharsSum, systemCharsMax: Math.max(a.systemCharsMax, b.systemCharsMax),
    mismatches: addMaps(a.mismatches, b.mismatches), compared: a.compared + b.compared,
  };
}

/** True when `actual` (response model id) is a different model from `requested` (params.model). Aliases/suffixes tolerated. */
export function modelDiffers(requested: string, actual: string): boolean {
  const norm = (m: string) => {
    let x = m.toLowerCase();
    const b = x.lastIndexOf("[");
    if (b !== -1 && x.endsWith("]")) x = x.slice(0, b); // context tag, e.g. "[1m]"
    return x.replace(/-\d{8}$/, "");
  };
  const r = norm(requested), a = norm(actual);
  return !(r === a || a.startsWith(r) || r.startsWith(a));
}

export interface ApiRequestStats {
  sessionsWithRequests: number;
  requests: number;
  routeRecords: number;
  byModel: Array<{ model: string; requests: number }>;
  byQuerySource: Array<{ source: string; requests: number }>;
  byEffort: Array<{ effort: string; requests: number }>;
  byThinking: Array<{ mode: string; requests: number }>;
  byBeta: Array<{ beta: string; requests: number }>;
  routes: Array<{ route: string; records: number }>;
  withContextEdits: number;
  avgMaxTokens: number;
  maxMaxTokens: number;
  shapedRequests: number;
  avgToolCount: number;
  maxToolCount: number;
  avgToolChars: number;
  maxToolChars: number;
  avgSystemChars: number;
  maxSystemChars: number;
  compared: number;
  mismatchCount: number;
  mismatches: Array<{ pair: string; requests: number }>;
}

const sorted = (m: Record<string, number>) => Object.entries(m).sort((a, b) => b[1] - a[1]);

export function buildApiRequestStats(sessions: Iterable<SessionRecord>, opts: { days?: number; project?: string } = {}): ApiRequestStats {
  let t = emptyApiRequests(), sessionsWithRequests = 0;
  for (const s of filterSessions(sessions, opts)) {
    const r = s.meta.apiRequests;
    if (!r || r.count === 0) continue;
    sessionsWithRequests++;
    t = mergeApiRequests(t, r);
  }
  const div = (n: number, d: number) => (d > 0 ? Math.round(n / d) : 0);
  const mm = sorted(t.mismatches);
  return {
    sessionsWithRequests, requests: t.count, routeRecords: t.routeCount,
    byModel: sorted(t.byModel).map(([model, requests]) => ({ model, requests })),
    byQuerySource: sorted(t.byQuerySource).map(([source, requests]) => ({ source, requests })),
    byEffort: sorted(t.byEffort).map(([effort, requests]) => ({ effort, requests })),
    byThinking: sorted(t.byThinking).map(([mode, requests]) => ({ mode, requests })),
    byBeta: sorted(t.byBeta).map(([beta, requests]) => ({ beta, requests })),
    routes: sorted(t.routes).map(([route, records]) => ({ route, records })),
    withContextEdits: t.withContextEdits, avgMaxTokens: div(t.maxTokensSum, t.count), maxMaxTokens: t.maxTokensMax,
    shapedRequests: t.shapedRequests,
    avgToolCount: div(t.toolCountSum, t.shapedRequests), maxToolCount: t.toolCountMax,
    avgToolChars: div(t.toolCharsSum, t.shapedRequests), maxToolChars: t.toolCharsMax,
    avgSystemChars: div(t.systemCharsSum, t.shapedRequests), maxSystemChars: t.systemCharsMax,
    compared: t.compared, mismatchCount: mm.reduce((a, [, n]) => a + n, 0),
    mismatches: mm.map(([pair, requests]) => ({ pair, requests })),
  };
}
