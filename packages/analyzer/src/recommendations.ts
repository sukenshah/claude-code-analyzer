import { calculateCost, estimateCacheMissCost } from "./cost.js";
import { buildCompactionQuality, buildEfficiencyInsights } from "./analytics.js";
import { buildContextTax } from "./context-tax.js";
import { buildSkillAnalytics } from "./skills.js";
import type { SubagentInfo } from "./subagents.js";
import type { SessionRecord } from "./types.js";

export type RecommendationCategory = "model" | "context" | "cache" | "compaction" | "skills" | "workflow";
export type RecommendationConfidence = "high" | "medium" | "low";

export interface RecommendationEvidence { label: string; value: number; unit: "usd" | "tokens" | "count" | "pct" }

export interface Recommendation {
  id: string;
  title: string;
  /** One short sentence: the action and the headline number. */
  summary: string;
  /** What to do and the assumption behind the estimate. */
  detail: string;
  category: RecommendationCategory;
  /** Upper-bound USD per 30 days, extrapolated from the analysed window. Rules can overlap (one invalidation or rebuild can feed several), so do not sum these. */
  estMonthlySavings: number;
  confidence: RecommendationConfidence;
  evidence: RecommendationEvidence[];
  /** UI page (and tab) where the underlying numbers live. */
  href: string;
}

export interface RecommendationOpts {
  /** Length of the requested window in days. The effective window is min(days, max(MIN_WINDOW_DAYS, span of the turns)); without it, max(MIN_WINDOW_DAYS, span). */
  days?: number;
  /** Subagent metadata (agent types). Without it the subagent-model rule cannot tell routine agents apart and is skipped. */
  subagents?: SubagentInfo[];
  /** Drop recommendations saving less than this per month. Default MIN_MONTHLY_SAVINGS. */
  minSavings?: number;
  /** Keep only the top N. */
  limit?: number;
}

export const MIN_WINDOW_DAYS = 7;
export const MIN_MONTHLY_SAVINGS = 0.5;
export const CLAUDE_MD_TRIM = 0.3;
export const HOOK_TRIM = 0.5;
export const IDLE_COMPACT_AVOIDABLE = 0.5;
export const CACHE_AVOIDABLE = 0.5;
export const LONG_SESSION_TOKENS = 200_000;
export const LONG_SESSION_AVOIDABLE = 0.5;
export const SUBAGENT_TARGET_MODEL = "claude-sonnet-5-5";
const ROUTINE_AGENTS = new Set(["general-purpose", "explore"]);
const DAY_MS = 86_400_000;

const usd = (n: number) => `$${n.toFixed(2)}`;
const norm = (s: string) => s.replace(/[^a-zA-Z0-9]/g, "_");

/**
 * Ranked, dollar-quantified actions derived from the existing analytics builders. `sessions` should already be
 * scoped (see clipSessions). Savings are extrapolated from the window to 30 days; every rule states its assumption.
 */
export function buildRecommendations(sessions: Iterable<SessionRecord>, opts: RecommendationOpts = {}): Recommendation[] {
  const list = [...sessions];
  if (list.length === 0) return [];
  const turns = list.flatMap((s) => s.turns);
  let lo = Infinity, hi = -Infinity;
  for (const t of turns) { const ms = Date.parse(t.timestamp); if (ms < lo) lo = ms; if (ms > hi) hi = ms; }
  let windowDays = Math.max(MIN_WINDOW_DAYS, Number.isFinite(lo) ? (hi - lo) / DAY_MS : 0);
  if (opts.days && opts.days > 0) windowDays = Math.min(opts.days, windowDays);
  const k = 30 / windowDays;
  const win = `${Math.round(windowDays)}-day window`;
  const out: Recommendation[] = [];
  const push = (r: Omit<Recommendation, "estMonthlySavings"> & { savings: number }) => {
    const { savings, ...rest } = r;
    out.push({ ...rest, estMonthlySavings: savings * k });
  };

  // 1. Routine subagents on a cheaper model.
  if (opts.subagents?.length) {
    const type = new Map<string, string>();
    for (const i of opts.subagents) type.set(`${i.sessionId}\0${i.agentId}`, i.agentType);
    let cost = 0, repriced = 0, n = 0;
    const agents = new Set<string>();
    for (const t of turns) {
      if (!t.isSubagent || !t.agentId || !t.model.includes("opus")) continue;
      const ty = type.get(`${t.sessionId}\0${t.agentId}`);
      if (!ty || !ROUTINE_AGENTS.has(ty.toLowerCase())) continue;
      cost += t.cost.totalCost; repriced += calculateCost(t.usage, SUBAGENT_TARGET_MODEL, { ephemeral5m: t.ephemeral5mTokens, ephemeral1h: t.ephemeral1hTokens }).totalCost; n++;
      agents.add(`${t.sessionId}\0${t.agentId}`);
    }
    if (cost - repriced > 0) {
      push({
        id: "subagent-model", summary: `${agents.size} routine subagents ran on Opus (${usd(cost)}); Sonnet would cost ${usd(repriced)}`, category: "model", confidence: "medium", href: "/agents",
        title: "Run routine subagents on Sonnet instead of Opus",
        detail: `${agents.size} general-purpose/Explore subagents ran ${n} turns on Opus (${usd(cost)}); the same tokens priced on Sonnet cost ${usd(repriced)} over the ${win}. Assumes Sonnet handles these search/lookup tasks with similar token use; set \`model: sonnet\` on those agents.`,
        evidence: [{ label: "Opus subagent cost", value: cost, unit: "usd" }, { label: "Repriced on Sonnet", value: repriced, unit: "usd" }, { label: "Agents", value: agents.size, unit: "count" }],
        savings: cost - repriced,
      });
    }
  }

  const tax = buildContextTax(list);
  const skills = buildSkillAnalytics(list);

  // 2. Skill listing: skills listed in every session but never invoked.
  if (skills.neverInvoked.length > 0 && skills.listing.avgSkillsListed > 0 && skills.listing.estCost > 0) {
    const share = Math.min(1, skills.neverInvoked.length / skills.listing.avgSkillsListed);
    push({
      id: "skills-unused", summary: `Skill list costs ${usd(skills.listing.estCost)}; ${(share * 100).toFixed(0)}% of listed skills never used`, category: "skills", confidence: "medium", href: "/spend?tab=skills",
      title: `Disable ${skills.neverInvoked.length} skills that are listed but never used`,
      detail: `The skill list costs ${usd(skills.listing.estCost)} in the ${win}; ${(share * 100).toFixed(0)}% of listed skills were never invoked. Assumes listing cost scales with skill count and that the unused skills are not needed (disable or uninstall their plugins).`,
      evidence: [{ label: "Listing cost", value: skills.listing.estCost, unit: "usd" }, { label: "Never invoked", value: skills.neverInvoked.length, unit: "count" }, { label: "Unused share", value: share * 100, unit: "pct" }],
      savings: skills.listing.estCost * share,
    });
  }

  // 3. MCP servers whose tools were never called.
  const called = new Set<string>();
  for (const s of list) for (const name of Object.keys(s.meta.toolCalls ?? {})) {
    const m = /^mcp__(.+?)__/.exec(name);
    if (m) called.add(norm(m[1]!));
  }
  const idle = tax.sources.filter((x) => x.kind === "mcp" && !called.has(norm(x.name)) && x.cost > 0);
  if (idle.length > 0) {
    const cost = idle.reduce((a, x) => a + x.cost, 0);
    const sess = Math.max(...idle.map((x) => x.sessions));
    push({
      id: "mcp-unused", summary: `${idle.length} MCP server${idle.length === 1 ? "" : "s"} injected ${usd(cost)} but no tool was called`, category: "context", confidence: sess >= 5 ? "high" : "medium", href: "/context?tab=tax",
      title: `Remove ${idle.length} MCP server${idle.length === 1 ? "" : "s"} whose tools were never called`,
      detail: `Their instructions/tool listings were injected into context (${usd(cost)} in the ${win}) but none of their tools ran. Assumes removing or scoping them per project drops the injected text entirely.`,
      evidence: [{ label: "Injected cost", value: cost, unit: "usd" }, { label: "Servers", value: idle.length, unit: "count" }, { label: "Sessions", value: sess, unit: "count" }],
      savings: cost,
    });
  }

  // 4. Heavy per-prompt hook injections.
  const hooks = tax.sources.filter((x) => x.kind === "hook" && x.injections >= 10 && x.avgTokensPerInjection >= 300).slice(0, 3);
  if (hooks.length > 0) {
    const cost = hooks.reduce((a, x) => a + x.cost, 0);
    const tokens = hooks.reduce((a, x) => a + x.tokens, 0);
    push({
      id: "hook-injections", summary: `${hooks.length} hook${hooks.length === 1 ? "" : "s"} injected ${Math.round(tokens / 1000)}K tokens (${usd(cost)})`, category: "context", confidence: "low", href: "/context?tab=tax",
      title: `Trim heavy hook injections (${hooks.map((x) => x.name).join(", ")})`,
      detail: `These hooks injected ~${Math.round(tokens / 1000)}K tokens (${usd(cost)} in the ${win}), averaging ${Math.round(Math.min(...hooks.map((x) => x.avgTokensPerInjection)))}+ tokens each time. Assumes ${HOOK_TRIM * 100}% of that text can be cut or fired less often.`,
      evidence: [{ label: "Hook cost", value: cost, unit: "usd" }, { label: "Tokens injected", value: tokens, unit: "tokens" }, { label: "Injections", value: hooks.reduce((a, x) => a + x.injections, 0), unit: "count" }],
      savings: cost * HOOK_TRIM,
    });
  }

  // 5. CLAUDE.md size.
  const md = tax.sources.filter((x) => x.kind === "instructions" && (x.name === "CLAUDE.md" || x.name === "CLAUDE.local.md"));
  const mdCost = md.reduce((a, x) => a + x.cost, 0);
  if (mdCost > 0) {
    const tokens = md.reduce((a, x) => a + x.tokens, 0);
    push({
      id: "claude-md-size", summary: `CLAUDE.md loads cost ${usd(mdCost)} in context`, category: "context", confidence: "medium", href: "/context?tab=tax",
      title: "Trim CLAUDE.md files",
      detail: `CLAUDE.md content loaded ${Math.round(tokens / 1000)}K tokens into context, costing ${usd(mdCost)} (cache write plus a read each later turn) in the ${win}. Assumes trimming ${CLAUDE_MD_TRIM * 100}% (move rarely needed detail into on-demand docs).`,
      evidence: [{ label: "CLAUDE.md cost", value: mdCost, unit: "usd" }, { label: "Tokens loaded", value: tokens, unit: "tokens" }],
      savings: mdCost * CLAUDE_MD_TRIM,
    });
  }

  // 6. Idle compactions.
  const cq = buildCompactionQuality(list);
  const idleRebuild = cq.idle.avgRebuildCost * cq.idle.count;
  if (cq.idle.count > 0 && idleRebuild > 0) {
    push({
      id: "idle-compactions", summary: `${cq.idle.count} compactions fired while idle, rebuilding the cache for ${usd(idleRebuild)}`, category: "compaction", confidence: "low", href: "/context?tab=compaction",
      title: "Clear or compact deliberately before breaks",
      detail: `${cq.idle.count} compactions fired while you were away; the next turn rebuilt the cache for ${usd(idleRebuild)} in the ${win}. Assumes ${IDLE_COMPACT_AVOIDABLE * 100}% is avoidable by running /clear (or a short /compact) before stepping away from finished work.`,
      evidence: [{ label: "Idle compactions", value: cq.idle.count, unit: "count" }, { label: "Rebuild cost", value: idleRebuild, unit: "usd" }, { label: "Avg rebuild", value: cq.idle.avgRebuildCost, unit: "usd" }],
      savings: idleRebuild * IDLE_COMPACT_AVOIDABLE,
    });
  }

  const eff = buildEfficiencyInsights(turns, list);

  // 7. Cache-miss waste by top reason. Turns already explained by a thinking drop (rule 8) or the first rebuild after a
  // compaction (rule 6) are excluded so one invalidation is not counted by several rules.
  const explained = new Set<string>();
  for (const s of list) {
    for (const d of s.meta.thinkingDrops ?? []) if (d.turnUuid) explained.add(d.turnUuid);
    if (s.meta.compactEvents.length === 0) continue;
    const sorted = [...s.turns].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    for (const ev of s.meta.compactEvents) {
      const first = sorted.find((t) => t.timestamp > ev.timestamp && (ev.isSubagent ? t.isSubagent && t.agentId === ev.agentId : !t.isSubagent));
      if (first) explained.add(first.uuid);
    }
  }
  const byReason = new Map<string, { tokens: number; estCost: number }>();
  let missTotal = 0, missTurns = 0;
  for (const t of turns) {
    if (t.cacheMissTokens <= 0 || explained.has(t.uuid)) continue;
    const c = estimateCacheMissCost(t.cacheMissTokens, t.model);
    const reason = t.cacheMissReason ?? "unknown";
    const r = byReason.get(reason) ?? { tokens: 0, estCost: 0 };
    r.tokens += t.cacheMissTokens; r.estCost += c; byReason.set(reason, r);
    missTotal += c; missTurns++;
  }
  const topEntry = [...byReason.entries()].sort((a, b) => b[1].tokens - a[1].tokens)[0];
  const top = topEntry ? { reason: topEntry[0], ...topEntry[1] } : undefined;
  if (top && top.estCost > 0) {
    push({
      id: "cache-miss", summary: `${usd(top.estCost)} re-billed at cache-write rate (${top.reason})`, category: "cache", confidence: /chang/i.test(top.reason) ? "medium" : "low", href: "/spend?tab=cache",
      title: `Avoid cache invalidation: ${top.reason}`,
      detail: `${Math.round(top.tokens / 1000)}K tokens were re-billed at the cache-write rate instead of cache-read (${usd(top.estCost)} of ${usd(missTotal)} total waste in the ${win}, excluding turns already counted under thinking drops and post-compaction rebuilds). Assumes ${CACHE_AVOIDABLE * 100}% is avoidable by keeping tools, system prompt and history stable mid-session.`,
      evidence: [{ label: "Waste (top reason)", value: top.estCost, unit: "usd" }, { label: "Tokens", value: top.tokens, unit: "tokens" }, { label: "Turns affected", value: missTurns, unit: "count" }],
      savings: top.estCost * CACHE_AVOIDABLE,
    });
  }

  // 8. Thinking drops.
  const td = eff.thinkingDrops;
  const topKind = [...td.byChangeKind].sort((a, b) => b.estWasteCost - a.estWasteCost)[0];
  if (topKind && topKind.estWasteCost > 0) {
    push({
      id: "thinking-drops", summary: `${topKind.events} thinking drops forced ${usd(topKind.estWasteCost)} of cache rebuilds`, category: "cache", confidence: "low", href: "/spend?tab=cache",
      title: `Stop request-prefix changes that drop thinking (${topKind.kind})`,
      detail: `${topKind.events} thinking drops forced a cache rebuild of ${Math.round(topKind.cacheWriteTokens / 1000)}K tokens (${usd(topKind.estWasteCost)} of ${usd(td.estWasteCost)} in the ${win}). Assumes ${CACHE_AVOIDABLE * 100}% is avoidable by not editing history, tools or the system prompt mid-session.`,
      evidence: [{ label: "Waste (top kind)", value: topKind.estWasteCost, unit: "usd" }, { label: "Drops", value: topKind.events, unit: "count" }, { label: "Rebuilt tokens", value: topKind.cacheWriteTokens, unit: "tokens" }],
      savings: topKind.estWasteCost * CACHE_AVOIDABLE,
    });
  }

  // 9. Long sessions: per-turn cost growth past LONG_SESSION_TOKENS.
  const buckets = eff.context.buckets;
  const longB = buckets.filter((b) => b.minTokens >= LONG_SESSION_TOKENS && b.turns > 0);
  const ref = [...buckets].reverse().find((b) => b.maxTokens !== null && b.maxTokens <= LONG_SESSION_TOKENS && b.turns > 0);
  if (longB.length > 0 && ref) {
    const excess = longB.reduce((a, b) => a + Math.max(0, b.avgCostPerTurn - ref.avgCostPerTurn) * b.turns, 0);
    const turnsN = longB.reduce((a, b) => a + b.turns, 0);
    if (excess > 0) {
      push({
        id: "long-sessions", summary: `${turnsN} turns ran past ${LONG_SESSION_TOKENS / 1000}K context, ${usd(excess)} over typical`, category: "workflow", confidence: "low", href: "/spend?tab=cache",
        title: `Start a new session before context passes ${LONG_SESSION_TOKENS / 1000}K tokens`,
        detail: `${turnsN} turns ran with ${LONG_SESSION_TOKENS / 1000}K+ tokens of context, costing ${usd(excess)} more than the ${usd(ref.avgCostPerTurn)}/turn typical below it in the ${win}. Assumes ${LONG_SESSION_AVOIDABLE * 100}% of that excess is avoidable with /clear or a fresh session at natural breakpoints.`,
        evidence: [{ label: "Excess cost", value: excess, unit: "usd" }, { label: "Turns over limit", value: turnsN, unit: "count" }, { label: "Cost/turn below", value: ref.avgCostPerTurn, unit: "usd" }],
        savings: excess * LONG_SESSION_AVOIDABLE,
      });
    }
  }

  const min = opts.minSavings ?? MIN_MONTHLY_SAVINGS;
  const ranked = out.filter((r) => r.estMonthlySavings >= min).sort((a, b) => b.estMonthlySavings - a.estMonthlySavings);
  return opts.limit ? ranked.slice(0, opts.limit) : ranked;
}
