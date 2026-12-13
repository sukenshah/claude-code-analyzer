import { CHARS_PER_TOKEN } from "./claude-md.js";
import { getModelPricing } from "./cost.js";
import { filterSessions, promptCostsBySession } from "./prompt-cost.js";
import { occurrencesOf } from "./injections.js";
import type { ContextInjectionKind, SessionRecord } from "./types.js";

export type ContextTaxKind = ContextInjectionKind | "skills" | "instructions";

export interface ContextTaxSource {
  key: string;
  kind: ContextTaxKind;
  // Hook plugin / MCP server / listing name / instruction file kind.
  name: string;
  // Hook event, else "".
  event: string;
  injections: number;
  sessions: number;
  tokens: number;
  cost: number;
  // Share of the total context tax cost.
  share: number;
  avgTokensPerInjection: number;
}

export interface ContextTaxKindRow { kind: ContextTaxKind; injections: number; tokens: number; cost: number; share: number }

export interface ContextTaxSession {
  sessionId: string;
  projectName: string;
  title: string | null;
  prompts: number;
  turns: number;
  tokens: number;
  cost: number;
  sessionCost: number;
  // cost / sessionCost
  share: number;
  topSource: string | null;
}

export interface ContextTax {
  sessionsInScope: number;
  sessionsWithTax: number;
  prompts: number;
  totalTokens: number;
  totalCost: number;
  // Total spend of the sessions in scope, and the tax as a fraction of it.
  spend: number;
  share: number;
  tokensPerPrompt: number;
  costPerPrompt: number;
  byKind: ContextTaxKindRow[];
  sources: ContextTaxSource[];
  sessions: ContextTaxSession[];
  topSource: ContextTaxSource | null;
}

/** Index of the first element > x in a sorted number array. */
function upperBound(a: number[], x: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; }
  return lo;
}

/**
 * Context tax: tokens Claude Code injects besides the user prompt, and what they cost. Every injection is priced like
 * the skill listing: a cache write (5m rate) when it lands plus a cache read on each later turn of the same thread
 * (main thread, or the one subagent it was injected into), at the rate of the first later turn's model (else the
 * session's most-used model). One-time injections (tool/MCP/agent listings, SessionStart hooks, CLAUDE.md) simply occur
 * once; per-prompt ones (UserPromptSubmit hooks) occur on every prompt, each priced separately. Not modelled: cache
 * expiry rebuilds and compaction dropping earlier injections. Skill listings are injections like the rest (priced per
 * thread, since subagent files write their own). An instruction load repeated N times in one thread (`count`) is priced
 * as N cache writes plus the reads on later turns (the simple "re-sent each time" model); instruction loads cover the
 * main thread only.
 */
export function buildContextTax(sessions: Iterable<SessionRecord>, opts: { days?: number; project?: string; limit?: number } = {}): ContextTax {
  const list = filterSessions(sessions, opts);
  const srcMap = new Map<string, ContextTaxSource & { sess: Set<string> }>();
  const kindMap = new Map<ContextTaxKind, ContextTaxKindRow>();
  const rows: ContextTaxSession[] = [];
  let totalTokens = 0, totalCost = 0, spend = 0, prompts = 0;

  for (const s of list) {
    spend += s.totalCost;
    const pc = promptCostsBySession(s);
    prompts += pc.size;
    // Sorted turn timestamps per thread.
    const threads = new Map<string, Array<{ t: number; model: string }>>();
    const modelCount = new Map<string, number>();
    for (const t of s.turns) {
      const k = t.isSubagent ? `a:${t.agentId ?? ""}` : "main";
      let arr = threads.get(k); if (!arr) { arr = []; threads.set(k, arr); }
      arr.push({ t: Date.parse(t.timestamp), model: t.model });
      modelCount.set(t.model, (modelCount.get(t.model) ?? 0) + 1);
    }
    for (const arr of threads.values()) arr.sort((a, b) => a.t - b.t);
    const times = new Map<string, number[]>();
    for (const [k, arr] of threads) times.set(k, arr.map((x) => x.t));
    const topModel = [...modelCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!topModel) continue;

    let sTokens = 0, sCost = 0;
    const perSource = new Map<string, number>();
    const add = (kind: ContextTaxKind, name: string, event: string, tokens: number, cost: number, n = 1) => {
      if (tokens <= 0) return;
      const key = `${kind}\0${name}\0${event}`;
      let r = srcMap.get(key);
      if (!r) { r = { key, kind, name, event, injections: 0, sessions: 0, tokens: 0, cost: 0, share: 0, avgTokensPerInjection: 0, sess: new Set() }; srcMap.set(key, r); }
      r.injections += n; r.tokens += tokens; r.cost += cost; r.sess.add(s.sessionId);
      const kr = kindMap.get(kind) ?? { kind, injections: 0, tokens: 0, cost: 0, share: 0 };
      kr.injections += n; kr.tokens += tokens; kr.cost += cost; kindMap.set(kind, kr);
      sTokens += tokens; sCost += cost;
      perSource.set(`${kind}:${name}${event ? ` (${event})` : ""}`, (perSource.get(`${kind}:${name}${event ? ` (${event})` : ""}`) ?? 0) + cost);
    };
    // Price `tokens` injected at `ts` into a thread, `writes` times written.
    // Compaction boundaries per thread: a compaction replaces the context, so an injection is no longer read after it
    // (if Claude Code re-sent it, that is a separate injection record).
    const bounds = new Map<string, number[]>();
    for (const ev of s.meta.compactEvents ?? []) {
      const k = ev.isSubagent ? `a:${ev.agentId ?? ""}` : "main";
      const ms = Date.parse(ev.timestamp);
      if (!Number.isFinite(ms)) continue;
      let b = bounds.get(k); if (!b) { b = []; bounds.set(k, b); }
      b.push(ms);
    }
    for (const b of bounds.values()) b.sort((x, y) => x - y);
    const price = (thread: string, ts: string, tokens: number, writes = 1, bounded = true) => {
      const arr = threads.get(thread), tm = times.get(thread);
      const at = Date.parse(ts);
      let later = 0, model = topModel;
      if (arr && tm && Number.isFinite(at)) {
        const i = upperBound(tm, at);
        let end = arr.length;
        const nextB = bounded ? bounds.get(thread)?.find((b) => b > at) : undefined;
        if (nextB !== undefined) end = Math.max(i, upperBound(tm, nextB));
        later = end - i;
        model = arr[i]?.model ?? model;
      } else if (arr) later = arr.length;
      const p = getModelPricing(model);
      return (tokens / 1e6) * (p.cacheWrite5m * writes + p.cacheRead * later);
    };

    for (const inj of s.meta.contextInjections ?? []) {
      const thread = inj.agentId ? `a:${inj.agentId}` : "main";
      let tokens = 0, cost = 0;
      for (const o of occurrencesOf(inj)) {
        const tk = o.chars / CHARS_PER_TOKEN;
        tokens += tk; cost += price(thread, new Date(o.tsSec * 1000).toISOString(), tk);
      }
      add(inj.kind, inj.name, inj.event, tokens, cost, inj.count);
    }
    for (const il of s.meta.instructionLoads ?? []) {
      if (il.isSubagent) continue;
      add("instructions", il.kind, il.trigger, il.tokens * il.count, price("main", il.ts, il.tokens, il.count, false), il.count);
    }
    if (sTokens <= 0) continue;
    totalTokens += sTokens; totalCost += sCost;
    const top = [...perSource.entries()].sort((a, b) => b[1] - a[1])[0];
    rows.push({
      sessionId: s.sessionId, projectName: s.projectName, title: s.meta.aiTitle ?? null, prompts: pc.size, turns: s.turns.length,
      tokens: sTokens, cost: sCost, sessionCost: s.totalCost, share: s.totalCost > 0 ? sCost / s.totalCost : 0, topSource: top?.[0] ?? null,
    });
  }

  const sources = [...srcMap.values()].map(({ sess, ...r }) => ({
    ...r, sessions: sess.size, share: totalCost > 0 ? r.cost / totalCost : 0, avgTokensPerInjection: r.injections ? r.tokens / r.injections : 0,
  })).sort((a, b) => b.cost - a.cost);
  const byKind = [...kindMap.values()].map((k) => ({ ...k, share: totalCost > 0 ? k.cost / totalCost : 0 })).sort((a, b) => b.cost - a.cost);
  rows.sort((a, b) => b.cost - a.cost);
  return {
    sessionsInScope: list.length, sessionsWithTax: rows.length, prompts, totalTokens, totalCost, spend,
    share: spend > 0 ? totalCost / spend : 0,
    tokensPerPrompt: prompts ? totalTokens / prompts : 0,
    costPerPrompt: prompts ? totalCost / prompts : 0,
    byKind, sources, sessions: opts.limit ? rows.slice(0, opts.limit) : rows, topSource: sources[0] ?? null,
  };
}
