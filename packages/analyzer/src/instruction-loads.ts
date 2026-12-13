import { homedir } from "os";
import { basename, dirname, relative } from "path";
import type { ProjectRecord, InstructionLoad } from "./types.js";

export interface InstructionFileRow {
  path: string;
  basename: string;
  // Directory relative to the project root ("." for root); "~/..." style when outside it.
  relDir: string;
  kind: InstructionLoad["kind"];
  scope: InstructionLoad["scope"];
  sessions: number;
  loads: number;
  nestedLoads: number;
  subagentLoads: number;
  avgTokens: number;
  maxTokens: number;
}

export interface ProjectInstructionLoads {
  projectKey: string;
  projectName: string;
  totalSessions: number;
  sessionsWithLoads: number;
  files: InstructionFileRow[];
  // Main-thread tokens actually loaded per session (largest load of each distinct path, every kind), averaged over sessions with logs.
  avgSessionTokens: number;
  // Same, restricted to CLAUDE.md-kind files: the figure comparable to the disk estimate.
  avgSessionClaudeMdTokens: number;
  // Tokens re-injected per session beyond the first load of each path (compaction / session_start reloads), averaged over sessions with logs. Not included in the figures above.
  avgSessionReinjectedTokens: number;
  avgSessionClaudeMdReinjectedTokens: number;
  // Disk estimate (sum of CLAUDE.md files under the project) kept as fallback and for comparison.
  estimatedTokens: number;
  // avgSessionClaudeMdTokens - estimatedTokens; null when no logged loads.
  deltaTokens: number | null;
  deltaPct: number | null;
  hasLogs: boolean;
}

export interface InstructionLoadAnalytics {
  projects: ProjectInstructionLoads[];
  totals: {
    sessionsWithLoads: number;
    totalSessions: number;
    byKind: Record<string, number>;
    byScope: Record<string, number>;
    byTrigger: Record<string, number>;
  };
}

function displayDir(path: string, projectPath: string): string {
  const dir = dirname(path);
  const rel = projectPath ? relative(projectPath, dir) : "..";
  if (rel === "") return ".";
  if (!rel.startsWith("..")) return rel;
  const home = homedir();
  return dir.startsWith(home) ? "~" + dir.slice(home.length) : dir;
}

export function buildInstructionLoadAnalytics(projects: Iterable<ProjectRecord>): InstructionLoadAnalytics {
  const out: ProjectInstructionLoads[] = [];
  const totals: InstructionLoadAnalytics["totals"] = { sessionsWithLoads: 0, totalSessions: 0, byKind: {}, byScope: {}, byTrigger: {} };

  for (const project of projects) {
    const byPath = new Map<string, { row: InstructionFileRow; sessionSet: Set<string>; tokSum: number; tokN: number }>();
    let sessionsWithLoads = 0, tokSum = 0, mdSum = 0, reSum = 0, mdReSum = 0;

    for (const session of project.sessions) {
      totals.totalSessions++;
      const loads = session.meta.instructionLoads ?? [];
      if (loads.length === 0) continue;
      sessionsWithLoads++;
      // Per-session total: main thread only. Loads are deduped on (path, trigger), so the same file reloaded on
      // compaction/resume appears several times: "actual" takes the largest load per path; the rest is re-injection.
      const mainByPath = new Map<string, { kind: InstructionLoad["kind"]; max: number; sum: number }>();
      for (const l of loads) {
        totals.byKind[l.kind] = (totals.byKind[l.kind] ?? 0) + l.count;
        totals.byScope[l.scope] = (totals.byScope[l.scope] ?? 0) + l.count;
        totals.byTrigger[l.trigger] = (totals.byTrigger[l.trigger] ?? 0) + l.count;
        if (!l.isSubagent) {
          const m = mainByPath.get(l.path) ?? { kind: l.kind, max: 0, sum: 0 };
          m.max = Math.max(m.max, l.tokens); m.sum += l.tokens;
          mainByPath.set(l.path, m);
        }
        let e = byPath.get(l.path);
        if (!e) {
          e = {
            row: {
              path: l.path, basename: basename(l.path), relDir: displayDir(l.path, project.projectPath), kind: l.kind, scope: l.scope,
              sessions: 0, loads: 0, nestedLoads: 0, subagentLoads: 0, avgTokens: 0, maxTokens: 0,
            },
            sessionSet: new Set(), tokSum: 0, tokN: 0,
          };
          byPath.set(l.path, e);
        }
        e.sessionSet.add(session.sessionId);
        e.row.loads += l.count;
        if (l.trigger === "nested") e.row.nestedLoads += l.count;
        if (l.isSubagent) e.row.subagentLoads += l.count;
        e.row.maxTokens = Math.max(e.row.maxTokens, l.tokens);
        e.tokSum += l.tokens; e.tokN++;
        // A path loaded as both initial and nested is reported under its most specific scope.
        if (l.scope === "nested") e.row.scope = "nested";
      }
      for (const m of mainByPath.values()) {
        tokSum += m.max; reSum += m.sum - m.max;
        if (m.kind === "CLAUDE.md") { mdSum += m.max; mdReSum += m.sum - m.max; }
      }
    }

    totals.sessionsWithLoads += sessionsWithLoads;
    const files = [...byPath.values()].map((e) => {
      e.row.sessions = e.sessionSet.size;
      e.row.avgTokens = e.tokN ? Math.round(e.tokSum / e.tokN) : 0;
      return e.row;
    }).sort((a, b) => b.sessions - a.sessions || b.avgTokens - a.avgTokens);

    const avgSessionClaudeMdTokens = sessionsWithLoads ? Math.round(mdSum / sessionsWithLoads) : 0;
    const estimatedTokens = project.claudeMd.totalEstimatedTokens;
    const delta = sessionsWithLoads ? avgSessionClaudeMdTokens - estimatedTokens : null;
    out.push({
      projectKey: project.projectKey, projectName: project.projectName,
      totalSessions: project.sessions.length, sessionsWithLoads, files,
      avgSessionTokens: sessionsWithLoads ? Math.round(tokSum / sessionsWithLoads) : 0,
      avgSessionClaudeMdTokens, estimatedTokens,
      avgSessionReinjectedTokens: sessionsWithLoads ? Math.round(reSum / sessionsWithLoads) : 0,
      avgSessionClaudeMdReinjectedTokens: sessionsWithLoads ? Math.round(mdReSum / sessionsWithLoads) : 0,
      deltaTokens: delta,
      deltaPct: delta !== null && estimatedTokens > 0 ? (delta / estimatedTokens) * 100 : null,
      hasLogs: sessionsWithLoads > 0,
    });
  }

  out.sort((a, b) => b.avgSessionTokens - a.avgSessionTokens);
  return { projects: out, totals };
}
