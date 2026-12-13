import type { ContextInjection, ContextInjectionKind } from "./types.js";

/** Max distinct (kind, name, event, agentId) rows kept per session, and max timestamps kept per row (counts/chars keep summing past it). */
export const MAX_INJECTION_ROWS = 5000;
export const MAX_INJECTION_TS = 20000;

export interface InjectionOccurrence { kind: ContextInjectionKind; name: string; event: string; agentId: string | null; tsSec: number; chars: number }

const keyOf = (i: Pick<ContextInjection, "kind" | "name" | "event" | "agentId">) => `${i.kind}\0${i.name}\0${i.event}\0${i.agentId ?? ""}`;

/** Per-occurrence view of an aggregate: ts (epoch s) and chars. Occurrences beyond the stored timestamps reuse the last one with the average size of the rest. */
export function occurrencesOf(i: ContextInjection): Array<{ tsSec: number; chars: number }> {
  const out: Array<{ tsSec: number; chars: number }> = [];
  let used = 0;
  for (let k = 0; k < i.ts.length; k++) { const c = i.charsEach?.[k] ?? i.chars / Math.max(1, i.count); out.push({ tsSec: i.ts[k]!, chars: c }); used += c; }
  const extra = i.count - i.ts.length;
  if (extra > 0) {
    const each = Math.max(0, (i.chars - used) / extra);
    const at = i.ts[i.ts.length - 1] ?? 0;
    for (let k = 0; k < extra; k++) out.push({ tsSec: at, chars: each });
  }
  return out;
}

/** Build the compact aggregate from occurrences (sorted by time). */
function fromOccurrences(base: Pick<ContextInjection, "kind" | "name" | "event" | "agentId">, occ: Array<{ tsSec: number; chars: number }>): ContextInjection {
  occ.sort((a, b) => a.tsSec - b.tsSec);
  const kept = occ.slice(0, MAX_INJECTION_TS);
  const chars = occ.reduce((n, o) => n + o.chars, 0);
  const same = kept.every((o) => o.chars === kept[0]!.chars) && occ.length === kept.length;
  return { kind: base.kind, name: base.name, event: base.event, agentId: base.agentId, count: occ.length, chars, ts: kept.map((o) => o.tsSec), ...(same ? {} : { charsEach: kept.map((o) => o.chars) }) };
}

/** Group occurrences into aggregates per (kind, name, event, agentId). */
export function aggregateInjections(occ: Iterable<InjectionOccurrence>): ContextInjection[] {
  const g = new Map<string, { base: InjectionOccurrence; occ: Array<{ tsSec: number; chars: number }> }>();
  for (const o of occ) {
    const k = keyOf(o);
    let e = g.get(k);
    if (!e) { if (g.size >= MAX_INJECTION_ROWS) continue; e = { base: o, occ: [] }; g.set(k, e); }
    e.occ.push({ tsSec: o.tsSec, chars: o.chars });
  }
  return [...g.values()].map((e) => fromOccurrences(e.base, e.occ));
}

/** Merge two aggregate lists (e.g. main + subagent files): same key rows combine, nothing is dropped. */
export function mergeInjections(a: ContextInjection[] = [], b: ContextInjection[] = []): ContextInjection[] {
  const g = new Map<string, { base: ContextInjection; occ: Array<{ tsSec: number; chars: number }> }>();
  for (const i of [...a, ...b]) {
    const k = keyOf(i);
    let e = g.get(k);
    if (!e) { if (g.size >= MAX_INJECTION_ROWS) continue; e = { base: i, occ: [] }; g.set(k, e); }
    e.occ.push(...occurrencesOf(i));
  }
  return [...g.values()].map((e) => fromOccurrences(e.base, e.occ));
}

/** Keep only occurrences at or after cutoffMs (rows with none left are dropped). */
export function clipInjections(list: ContextInjection[], cutoffMs: number): ContextInjection[] {
  const out: ContextInjection[] = [];
  for (const i of list) {
    const occ = occurrencesOf(i).filter((o) => o.tsSec * 1000 >= cutoffMs);
    if (occ.length > 0) out.push(fromOccurrences(i, occ));
  }
  return out;
}
