import type { SessionRecord, ArtifactMeta } from "./types.js";
import { filterSessions, promptCostsBySession } from "./prompt-cost.js";
import { foldArtifact } from "./parser.js";

export interface ArtifactSessionRow {
  sessionId: string;
  projectKey: string;
  projectName: string;
  versions: number;
  prompts: number;
  cost: number;
}

export interface ArtifactRow {
  slug: string;
  title?: string;
  url?: string;
  firstTs: string;
  lastTs: string;
  sessions: number;
  // Successful publish/edit/create calls across sessions.
  versions: number;
  actions: Record<string, number>;
  // Distinct (session, prompt) pairs that touched the artifact.
  prompts: number;
  // True when a session hit the per-artifact prompt cap, so `prompts`/`cost` may be understated.
  promptsTruncated: boolean;
  // Cost of those prompts (all turns incl. subagents, each prompt once). Prompts touching several artifacts count
  // fully toward each, so per-artifact costs overlap; use `totalCost` for the de-duplicated sum.
  cost: number;
  costPerVersion: number;
  bySession: ArtifactSessionRow[];
}

export interface ArtifactAnalytics {
  sessionsInScope: number;
  sessionsWithArtifacts: number;
  totalArtifacts: number;
  totalVersions: number;
  // Distinct prompts across all artifacts, each counted once.
  totalPrompts: number;
  totalCost: number;
  // Any artifact hit the prompt cap: costs may be understated.
  anyPromptsTruncated: boolean;
  artifacts: ArtifactRow[];
}

/**
 * Artifact tracking: per artifact, the sessions that touched it, versions published, and the cost of the prompts that did
 * (turn costs summed by promptId within a session, as in skill analytics). Sessions' per-artifact entries merge by slug,
 * or by URL when one session knew only the short URL id and another the UUID slug.
 */
export function buildArtifactAnalytics(
  sessions: Iterable<SessionRecord>,
  opts: { days?: number; project?: string; projectKey?: string; limit?: number } = {},
): ArtifactAnalytics {
  const list = filterSessions(sessions, opts);

  interface Agg { meta: ArtifactMeta; prompts: Map<string, number>; bySession: Map<string, ArtifactSessionRow>; }
  const aggs: Agg[] = [];
  const allPrompts = new Map<string, number>();
  let sessionsWithArtifacts = 0;

  for (const s of list) {
    const arts = s.meta.artifacts ?? [];
    if (arts.length === 0) continue;
    sessionsWithArtifacts++;
    const promptCost = promptCostsBySession(s);
    for (const a of arts) {
      let g = aggs.find((x) => x.meta.slug === a.slug || (!!x.meta.url && x.meta.url === a.url));
      if (!g) {
        g = { meta: { slug: a.slug, firstTs: a.firstTs, lastTs: a.lastTs, versions: 0, actions: {}, promptIds: [] }, prompts: new Map(), bySession: new Map() };
        aggs.push(g);
      }
      foldArtifact(g.meta, { ...a, promptIds: [] });
      if (a.promptsTruncated) g.meta.promptsTruncated = true;
      let sPrompts = 0, sCost = 0;
      for (const pid of a.promptIds) {
        const c = promptCost.get(pid);
        if (c === undefined) continue;
        const key = `${s.sessionId}\u0000${pid}`;
        if (!g.prompts.has(key)) { g.prompts.set(key, c); sPrompts++; sCost += c; }
        allPrompts.set(key, c);
      }
      const row = g.bySession.get(s.sessionId) ?? { sessionId: s.sessionId, projectKey: s.projectKey, projectName: s.projectName, versions: 0, prompts: 0, cost: 0 };
      row.versions += a.versions; row.prompts += sPrompts; row.cost += sCost;
      g.bySession.set(s.sessionId, row);
    }
  }

  const sum = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
  let artifacts: ArtifactRow[] = aggs.map((g) => {
    const cost = sum(g.prompts), m = g.meta;
    return {
      slug: m.slug, title: m.title, url: m.url, firstTs: m.firstTs, lastTs: m.lastTs, sessions: g.bySession.size,
      versions: m.versions, actions: m.actions, prompts: g.prompts.size, promptsTruncated: !!m.promptsTruncated, cost,
      costPerVersion: m.versions ? cost / m.versions : 0,
      bySession: [...g.bySession.values()].sort((x, y) => y.cost - x.cost),
    };
  }).sort((x, y) => y.cost - x.cost || y.versions - x.versions);
  const totalArtifacts = artifacts.length;
  const totalVersions = artifacts.reduce((a, r) => a + r.versions, 0);
  if (opts.limit && opts.limit > 0) artifacts = artifacts.slice(0, opts.limit);

  return {
    sessionsInScope: list.length, sessionsWithArtifacts, totalArtifacts, totalVersions,
    totalPrompts: allPrompts.size, totalCost: sum(allPrompts),
    anyPromptsTruncated: aggs.some((g) => g.meta.promptsTruncated), artifacts,
  };
}
