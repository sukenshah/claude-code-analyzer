import type { SessionRecord } from "./types.js";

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
  artifacts: ArtifactRow[];
}

/**
 * Artifact tracking: per artifact, the sessions that touched it, versions published, and the cost of the prompts that did
 * (turn costs summed by promptId within a session, as in skill analytics). Sessions' per-artifact entries merge by slug,
 * or by URL when one session knew only the short URL id and another the UUID slug.
 */
export function buildArtifactAnalytics(
  sessions: Iterable<SessionRecord>,
  opts: { days?: number; project?: string; limit?: number } = {},
): ArtifactAnalytics {
  let cutoff: string | null = null;
  if (opts.days && opts.days > 0) cutoff = new Date(Date.now() - opts.days * 86400_000).toISOString().slice(0, 10);
  const proj = opts.project?.toLowerCase();
  const list = [...sessions].filter((s) =>
    (!cutoff || s.lastTimestamp.slice(0, 10) >= cutoff) &&
    (!proj || s.projectKey.toLowerCase().includes(proj) || s.projectName.toLowerCase().includes(proj)));

  interface Agg {
    slug: string; title?: string; url?: string; firstTs: string; lastTs: string; versions: number;
    actions: Record<string, number>; prompts: Map<string, number>; bySession: Map<string, ArtifactSessionRow>;
  }
  const aggs: Agg[] = [];
  const allPrompts = new Map<string, number>();
  let sessionsWithArtifacts = 0;

  for (const s of list) {
    const arts = s.meta.artifacts ?? [];
    if (arts.length === 0) continue;
    sessionsWithArtifacts++;
    const promptCost = new Map<string, number>();
    for (const t of s.turns) if (t.promptId) promptCost.set(t.promptId, (promptCost.get(t.promptId) ?? 0) + t.cost.totalCost);
    for (const a of arts) {
      let g = aggs.find((x) => x.slug === a.slug || (!!x.url && x.url === a.url));
      if (!g) {
        g = { slug: a.slug, title: a.title, url: a.url, firstTs: a.firstTs, lastTs: a.lastTs, versions: 0, actions: {}, prompts: new Map(), bySession: new Map() };
        aggs.push(g);
      }
      if (/^[0-9a-f]{8}-/.test(a.slug)) g.slug = a.slug;
      g.title = a.title ?? g.title; g.url = a.url ?? g.url;
      if (a.firstTs && (!g.firstTs || a.firstTs < g.firstTs)) g.firstTs = a.firstTs;
      if (a.lastTs > g.lastTs) g.lastTs = a.lastTs;
      g.versions += a.versions;
      for (const [k, v] of Object.entries(a.actions)) g.actions[k] = (g.actions[k] ?? 0) + v;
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
    const cost = sum(g.prompts);
    return {
      slug: g.slug, title: g.title, url: g.url, firstTs: g.firstTs, lastTs: g.lastTs, sessions: g.bySession.size,
      versions: g.versions, actions: g.actions, prompts: g.prompts.size, cost, costPerVersion: g.versions ? cost / g.versions : 0,
      bySession: [...g.bySession.values()].sort((x, y) => y.cost - x.cost),
    };
  }).sort((x, y) => y.cost - x.cost || y.versions - x.versions);
  const totalArtifacts = artifacts.length;
  const totalVersions = artifacts.reduce((a, r) => a + r.versions, 0);
  if (opts.limit && opts.limit > 0) artifacts = artifacts.slice(0, opts.limit);

  return {
    sessionsInScope: list.length, sessionsWithArtifacts, totalArtifacts, totalVersions,
    totalPrompts: allPrompts.size, totalCost: sum(allPrompts), artifacts,
  };
}
