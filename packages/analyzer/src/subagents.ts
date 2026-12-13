import { readFileSync } from "fs";
import { getProjectName } from "./scanner.js";
import type { ScanEntry, TurnRecord } from "./types.js";

/** Contents of agent-<id>.meta.json, written by Claude Code next to each subagent transcript. All fields optional. */
export interface SubagentMetaFile {
  agentType?: string;
  isBuiltIn?: boolean;
  description?: string;
  toolUseId?: string;
  spawnDepth?: number;
  requestShape?: string;
  requestNonInteractive?: boolean;
  model?: string;
  pickedEffortModel?: string;
  finished?: boolean;
}

export interface SubagentInfo {
  sessionId: string;
  projectKey: string;
  projectName: string;
  agentId: string;
  agentType: string;
  description: string | null;
  requestedModel: string | null;
  pickedEffortModel: string | null;
  requestShape: string | null;
  isBuiltIn: boolean | null;
  finished: boolean | null;
  actualModels: string[];
  turns: number;
  cost: number;
  tokens: number;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  modelMismatch: boolean;
}

/** Read the sibling .meta.json of a subagent .jsonl. Returns null if missing, unreadable or not a JSON object. */
export function readSubagentMeta(jsonlPath: string): SubagentMetaFile | null {
  try {
    const raw = JSON.parse(readFileSync(jsonlPath.replace(/\.jsonl$/, ".meta.json"), "utf-8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as SubagentMetaFile) : null;
  } catch {
    return null;
  }
}

/** True when a concrete model was requested (alias or full id) and none of the models actually used contain it. */
export function isModelMismatch(requested: string | null, actualModels: string[]): boolean {
  if (!requested) return false;
  const r = requested.toLowerCase();
  if (r === "inherit") return false;
  if (actualModels.length === 0) return false;
  return !actualModels.some((m) => m.toLowerCase().includes(r));
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

export function buildSubagentInfos(
  entries: ScanEntry[],
  turns: TurnRecord[],
  readMeta: (jsonlPath: string) => SubagentMetaFile | null = readSubagentMeta,
): SubagentInfo[] {
  const byAgent = new Map<string, TurnRecord[]>();
  for (const t of turns) {
    if (!t.isSubagent || !t.agentId) continue;
    const k = `${t.sessionId}\u0000${t.agentId}`;
    const arr = byAgent.get(k);
    if (arr) arr.push(t); else byAgent.set(k, [t]);
  }

  const infos: SubagentInfo[] = [];
  for (const e of entries) {
    if (!e.isSubagent || !e.agentId) continue;
    const meta = readMeta(e.filePath);
    const ts = byAgent.get(`${e.sessionId}\u0000${e.agentId}`) ?? [];
    const models = new Set<string>();
    let cost = 0, tokens = 0, first: string | null = null, last: string | null = null;
    for (const t of ts) {
      if (t.model && t.model !== "<synthetic>") models.add(t.model);
      cost += t.cost.totalCost;
      tokens += t.usage.input_tokens + t.usage.output_tokens + t.usage.cache_creation_input_tokens + t.usage.cache_read_input_tokens;
      if (t.timestamp) {
        if (first === null || t.timestamp < first) first = t.timestamp;
        if (last === null || t.timestamp > last) last = t.timestamp;
      }
    }
    const requestedModel = str(meta?.model);
    const actualModels = [...models].sort();
    infos.push({
      sessionId: e.sessionId,
      projectKey: e.projectKey,
      projectName: getProjectName(e.projectKey),
      agentId: e.agentId,
      agentType: str(meta?.agentType) ?? "unknown",
      description: str(meta?.description),
      requestedModel,
      pickedEffortModel: str(meta?.pickedEffortModel),
      requestShape: str(meta?.requestShape),
      isBuiltIn: bool(meta?.isBuiltIn),
      finished: bool(meta?.finished),
      actualModels,
      turns: ts.length,
      cost,
      tokens,
      firstTimestamp: first,
      lastTimestamp: last,
      modelMismatch: isModelMismatch(requestedModel, actualModels),
    });
  }
  return infos;
}

export interface SubagentAnalytics {
  total: number;
  totalCost: number;
  byAgentType: Array<{ agentType: string; count: number; cost: number; avgCost: number }>;
  byRequestedModel: Array<{ requestedModel: string; count: number; cost: number; actualModels: Record<string, number> }>;
  mismatches: { count: number; cost: number };
  /** Agents whose meta has no `finished: true` flag. Absent = unknown (older version or never finished), not "failed". */
  noFinishedFlag: { count: number; cost: number };
  byShape: Record<string, number>;
  pickedEffortModel: Record<string, number>;
  topAgents: SubagentInfo[];
}

export function buildSubagentAnalytics(
  infos: SubagentInfo[],
  opts: { days?: number; project?: string } = {},
): SubagentAnalytics {
  let cutoff: string | null = null;
  if (opts.days && opts.days > 0) {
    cutoff = new Date(Date.now() - opts.days * 86400_000).toISOString().slice(0, 10);
  }
  const proj = opts.project?.toLowerCase();
  const list = infos.filter((i) =>
    (!cutoff || (i.lastTimestamp !== null && i.lastTimestamp.slice(0, 10) >= cutoff)) &&
    (!proj || i.projectKey.toLowerCase().includes(proj) || i.projectName.toLowerCase().includes(proj)));

  const types = new Map<string, { count: number; cost: number }>();
  const models = new Map<string, { count: number; cost: number; actualModels: Record<string, number> }>();
  const byShape: Record<string, number> = {};
  const picked: Record<string, number> = {};
  const mismatches = { count: 0, cost: 0 };
  const noFinishedFlag = { count: 0, cost: 0 };
  let totalCost = 0;

  for (const i of list) {
    totalCost += i.cost;
    const t = types.get(i.agentType) ?? { count: 0, cost: 0 };
    t.count++; t.cost += i.cost; types.set(i.agentType, t);

    const rm = i.requestedModel ?? "(none)";
    const m = models.get(rm) ?? { count: 0, cost: 0, actualModels: {} };
    m.count++; m.cost += i.cost;
    for (const a of i.actualModels) m.actualModels[a] = (m.actualModels[a] ?? 0) + 1;
    models.set(rm, m);

    const shape = i.requestShape ?? "(none)";
    byShape[shape] = (byShape[shape] ?? 0) + 1;
    if (i.pickedEffortModel) picked[i.pickedEffortModel] = (picked[i.pickedEffortModel] ?? 0) + 1;
    if (i.modelMismatch) { mismatches.count++; mismatches.cost += i.cost; }
    if (i.finished !== true) { noFinishedFlag.count++; noFinishedFlag.cost += i.cost; }
  }

  return {
    total: list.length,
    totalCost,
    byAgentType: [...types].map(([agentType, v]) => ({ agentType, ...v, avgCost: v.count ? v.cost / v.count : 0 }))
      .sort((a, b) => b.cost - a.cost),
    byRequestedModel: [...models].map(([requestedModel, v]) => ({ requestedModel, ...v }))
      .sort((a, b) => b.cost - a.cost),
    mismatches,
    noFinishedFlag,
    byShape,
    pickedEffortModel: picked,
    topAgents: [...list].sort((a, b) => b.cost - a.cost).slice(0, 15),
  };
}
