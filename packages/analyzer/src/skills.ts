import { CHARS_PER_TOKEN } from "./claude-md.js";
import { getModelPricing } from "./cost.js";
import { skillPlugin } from "./parser.js";
import type { SessionRecord } from "./types.js";

export interface SkillRow {
  skill: string;
  plugin: string;
  invocations: number;
  toolInvocations: number;
  sessions: number;
  prompts: number;
  // Cost of the prompts that invoked the skill (each prompt once, incl. subagent turns). A prompt that
  // invoked several skills counts fully toward each, so skill costs overlap and must not be summed.
  cost: number;
  avgCostPerInvocation: number;
  avgCostPerPrompt: number;
  // Sessions in scope whose listing included this skill (0 when no listing names were recorded).
  listedSessions: number;
}

export interface SkillPluginRow {
  plugin: string;
  invocations: number;
  skillsInvoked: number;
  skillsListed: number;
  sessions: number;
  prompts: number;
  // Distinct prompts across the plugin's skills, so no double counting within a plugin.
  cost: number;
  avgCostPerInvocation: number;
  // Estimated listing tokens the plugin's listed skills occupy: skillsListed x avg tokens per listed skill.
  estListingTokens: number;
}

export interface UnusedSkillRow {
  skill: string;
  plugin: string;
  listedSessions: number;
}

export interface SkillListingOverhead {
  sessionsWithListing: number;
  // Tokens of the largest listing per session (chars / CHARS_PER_TOKEN), averaged over sessions with a listing.
  avgListingTokens: number;
  avgSkillsListed: number;
  avgTokensPerSkill: number;
  // Listings injected per session (initial + deltas, main + subagent files).
  avgListingsPerSession: number;
  totalListingTokens: number;
  // Estimate: per session, listing tokens x (cache-write 5m once + cache-read on each later turn), priced at the session's most-used model.
  estCost: number;
  avgEstCostPerSession: number;
}

export interface SkillAnalytics {
  sessionsInScope: number;
  sessionsWithInvocations: number;
  totalInvocations: number;
  skills: SkillRow[];
  plugins: SkillPluginRow[];
  listing: SkillListingOverhead;
  neverInvoked: UnusedSkillRow[];
}

/**
 * Skill and plugin ROI. Invocations come from Skill tool calls plus invoked_skills attachments; the attachment is a
 * cumulative snapshot, so it counts as one invocation per (session, skill) and only when no Skill tool call for that
 * skill exists in the session (e.g. slash-command invocations). Prompt cost sums turn costs by promptId within a session.
 */
export function buildSkillAnalytics(
  sessions: Iterable<SessionRecord>,
  opts: { days?: number; project?: string } = {},
): SkillAnalytics {
  let cutoff: string | null = null;
  if (opts.days && opts.days > 0) cutoff = new Date(Date.now() - opts.days * 86400_000).toISOString().slice(0, 10);
  const proj = opts.project?.toLowerCase();
  const list = [...sessions].filter((s) =>
    (!cutoff || s.lastTimestamp.slice(0, 10) >= cutoff) &&
    (!proj || s.projectKey.toLowerCase().includes(proj) || s.projectName.toLowerCase().includes(proj)));

  interface Agg { invocations: number; tool: number; sessions: Set<string>; prompts: Map<string, number>; }
  const bySkill = new Map<string, Agg>();
  const listedBySkill = new Map<string, number>();
  let sessionsWithInvocations = 0, totalInvocations = 0;
  let lSessions = 0, lTokens = 0, lSkills = 0, lEvents = 0, lTotalTokens = 0, lCost = 0;

  for (const s of list) {
    const promptCost = new Map<string, number>();
    const modelTurns = new Map<string, number>();
    for (const t of s.turns) {
      if (t.promptId) promptCost.set(t.promptId, (promptCost.get(t.promptId) ?? 0) + t.cost.totalCost);
      modelTurns.set(t.model, (modelTurns.get(t.model) ?? 0) + 1);
    }
    const sk = s.meta.skills;
    if (sk) {
      const toolSkills = new Set(sk.invocations.filter((i) => i.source === "tool").map((i) => i.skill));
      const attachSeen = new Set<string>();
      let any = false;
      for (const inv of sk.invocations) {
        if (inv.source === "attachment") {
          if (toolSkills.has(inv.skill) || attachSeen.has(inv.skill)) continue;
          attachSeen.add(inv.skill);
        }
        any = true; totalInvocations++;
        const a = bySkill.get(inv.skill) ?? { invocations: 0, tool: 0, sessions: new Set<string>(), prompts: new Map<string, number>() };
        a.invocations++; if (inv.source === "tool") a.tool++;
        a.sessions.add(s.sessionId);
        if (inv.promptId && promptCost.has(inv.promptId)) a.prompts.set(`${s.sessionId}\u0000${inv.promptId}`, promptCost.get(inv.promptId)!);
        bySkill.set(inv.skill, a);
      }
      if (any) sessionsWithInvocations++;

      const l = sk.listing;
      if (l.events > 0) {
        lSessions++;
        const tokens = l.maxChars / CHARS_PER_TOKEN;
        lTokens += tokens; lSkills += l.maxSkillCount; lEvents += l.events; lTotalTokens += l.chars / CHARS_PER_TOKEN;
        for (const n of l.names) listedBySkill.set(n, (listedBySkill.get(n) ?? 0) + 1);
        const model = [...modelTurns.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
        if (model && s.turns.length > 0) {
          const p = getModelPricing(model);
          lCost += (tokens / 1e6) * (p.cacheWrite5m + p.cacheRead * (s.turns.length - 1));
        }
      }
    }
  }

  const avgTokensPerSkill = lSkills > 0 ? lTokens / lSkills : 0;
  const costOf = (m: Map<string, number>) => [...m.values()].reduce((a, c) => a + c, 0);
  const skills: SkillRow[] = [...bySkill.entries()].map(([skill, a]) => {
    const cost = costOf(a.prompts);
    return {
      skill, plugin: skillPlugin(skill), invocations: a.invocations, toolInvocations: a.tool, sessions: a.sessions.size,
      prompts: a.prompts.size, cost, avgCostPerInvocation: a.invocations ? cost / a.invocations : 0,
      avgCostPerPrompt: a.prompts.size ? cost / a.prompts.size : 0, listedSessions: listedBySkill.get(skill) ?? 0,
    };
  }).sort((x, y) => y.invocations - x.invocations || y.cost - x.cost);

  const pluginNames = new Set<string>([...skills.map((r) => r.plugin), ...[...listedBySkill.keys()].map(skillPlugin)]);
  const plugins: SkillPluginRow[] = [...pluginNames].map((plugin) => {
    const rows = skills.filter((r) => r.plugin === plugin);
    const prompts = new Map<string, number>(), sess = new Set<string>();
    for (const r of rows) {
      const a = bySkill.get(r.skill)!;
      for (const [k, v] of a.prompts) prompts.set(k, v);
      for (const id of a.sessions) sess.add(id);
    }
    const invocations = rows.reduce((a, r) => a + r.invocations, 0);
    const skillsListed = [...listedBySkill.keys()].filter((n) => skillPlugin(n) === plugin).length;
    const cost = costOf(prompts);
    return {
      plugin, invocations, skillsInvoked: rows.length, skillsListed, sessions: sess.size, prompts: prompts.size, cost,
      avgCostPerInvocation: invocations ? cost / invocations : 0, estListingTokens: Math.round(skillsListed * avgTokensPerSkill),
    };
  }).sort((x, y) => y.invocations - x.invocations || y.estListingTokens - x.estListingTokens);

  const invoked = new Set(bySkill.keys());
  const neverInvoked: UnusedSkillRow[] = [...listedBySkill.entries()]
    .filter(([n]) => !invoked.has(n))
    .map(([skill, listedSessions]) => ({ skill, plugin: skillPlugin(skill), listedSessions }))
    .sort((x, y) => y.listedSessions - x.listedSessions || x.skill.localeCompare(y.skill));

  return {
    sessionsInScope: list.length, sessionsWithInvocations, totalInvocations, skills, plugins, neverInvoked,
    listing: {
      sessionsWithListing: lSessions,
      avgListingTokens: lSessions ? lTokens / lSessions : 0,
      avgSkillsListed: lSessions ? lSkills / lSessions : 0,
      avgTokensPerSkill,
      avgListingsPerSession: lSessions ? lEvents / lSessions : 0,
      totalListingTokens: lTotalTokens,
      estCost: lCost,
      avgEstCostPerSession: lSessions ? lCost / lSessions : 0,
    },
  };
}
