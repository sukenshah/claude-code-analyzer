import Database from "better-sqlite3";
import { mkdirSync, statSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import type { TurnRecord, SessionMeta } from "./types.js";
import type { ArtifactTextRow } from "./artifact-text.js";
import { calculateCost } from "./cost.js";
import { emptyMeta, emptyLatency, emptySkills } from "./parser.js";
import { emptyApiRequests } from "./api-requests.js";

const DB_DIR = process.env.CLAUDE_ANALYZER_CACHE_DIR || join(homedir(), ".claude-analyzer");
const DB_PATH = join(DB_DIR, "cache.db");

// Bump when parsing or pricing changes so stale cached rows are dropped and files re-parsed.
// v6: latency (thinking / tool-input streaming / derived tool execution) in session meta.
// v7: latency split into main / subagent parts; tool-exec wall-clock union (toolExecWallMs).
// v5: thinkingDrops (thinking_drop attachments joined to cache-rebuild turns) in session meta.
// v4: reportedCost (cost-state) in session meta.
// v3: promptId/origin/toolUseCount/effort turn fields, queue/permission/bash meta.
// v2: message.id dedup, new pricing table, new turn/meta fields.
// v8: reportedCost.windows (per-segment coverage, so a crashed process's tail is not drift).
// v9: timeline (recaps, titles, prompts, compactions) in session meta.
// v10: skills (invocations, listing overhead) in session meta.
// v11: instructionLoads (CLAUDE.md / nested memory injections) in session meta.
// v12: artifacts (publish/edit tracking, prompt ids) in session meta.
// v13: backgroundTasks, scheduledFires, cronTasks in session meta.
// v14: scheduledFireCount (exact, fires list keeps newest 500) and ArtifactMeta.promptsTruncated.
// v15: compaction quality (CompactEvent idle/reattached*), permissionTimeline, commandPermissionEvents.
// v16: fileChurn (per-file edits/snapshots/reverts) and apiRequests (api-request* aggregates) in session meta.
// v17: fileChurn paths keyed by absolute path then relativised to the first cwd; CompactEvent isSubagent/agentId; compaction re-attach window closes at next user prompt; permissionTimeline main thread only.
// v18: reportedCost.unknownModelCost (cost-state hasUnknownModelCost: Claude Code used a fallback price).
// v19: reportedCost.windows per process: a resumed process that restores a flushed cost-state (same startTime) covers only its own turns; unflushed processes in between are unreported, not drift.
// v20: contextInjections (hook / tool-listing / MCP-instruction / agent-listing sizes) in session meta.
// v21: humanEdits (edited_text_file paths/times) and FileChurnEntry.editTs in session meta.
// v22: contextInjections stored as per-(kind,name,event,agent) aggregates with epoch-second timestamps (no 600 cap, deferred_tools_record dropped); humanEdits split into shellCount (Claude's own Bash) vs outsideCount.
// v24: artifact_text gains source/file/file_mtime (published files indexed from disk).
// v23: artifact_text (+ FTS5 index artifact_text_fts) alongside the per-file cache: searchable artifact text, replaced per source file.
const SCHEMA_VERSION = 24;

let db: Database.Database | null = null;

function getDb(): Database.Database {
  if (db) return db;
  mkdirSync(DB_DIR, { recursive: true });
  db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const currentVersion = db.pragma("user_version", { simple: true }) as number;
  if (currentVersion !== SCHEMA_VERSION) {
    db.exec("DROP TABLE IF EXISTS turns; DROP TABLE IF EXISTS parsed_files; DROP TABLE IF EXISTS artifact_text_fts; DROP TABLE IF EXISTS artifact_text;");
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS artifact_text (
      id          INTEGER PRIMARY KEY,
      source_file TEXT NOT NULL,
      session_id  TEXT,
      slug        TEXT NOT NULL,
      url         TEXT,
      version     TEXT,
      ts          TEXT,
      prompt_id   TEXT,
      kind        TEXT NOT NULL,
      field       TEXT NOT NULL,
      text        TEXT NOT NULL,
      source      TEXT,
      file        TEXT,
      file_mtime  TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_artifact_text_file ON artifact_text(source_file);
    CREATE VIRTUAL TABLE IF NOT EXISTS artifact_text_fts USING fts5(text, content='artifact_text', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS artifact_text_ai AFTER INSERT ON artifact_text BEGIN
      INSERT INTO artifact_text_fts(rowid, text) VALUES (new.id, new.text);
    END;
    CREATE TRIGGER IF NOT EXISTS artifact_text_ad AFTER DELETE ON artifact_text BEGIN
      INSERT INTO artifact_text_fts(artifact_text_fts, rowid, text) VALUES ('delete', old.id, old.text);
    END;

    CREATE TABLE IF NOT EXISTS parsed_files (
      path        TEXT PRIMARY KEY,
      mtime       INTEGER NOT NULL,
      size        INTEGER NOT NULL,
      parsed_at   INTEGER NOT NULL,
      session_id  TEXT,
      project_key TEXT,
      is_subagent INTEGER DEFAULT 0,
      agent_id    TEXT,
      meta_json   TEXT
    );

    CREATE TABLE IF NOT EXISTS turns (
      uuid               TEXT PRIMARY KEY,
      session_id         TEXT NOT NULL,
      project_key        TEXT NOT NULL,
      parent_uuid        TEXT,
      timestamp          TEXT NOT NULL,
      model              TEXT NOT NULL,
      input_tokens       INTEGER DEFAULT 0,
      output_tokens      INTEGER DEFAULT 0,
      cache_write_tokens INTEGER DEFAULT 0,
      cache_read_tokens  INTEGER DEFAULT 0,
      cache_miss_tokens  INTEGER DEFAULT 0,
      cache_miss_reason  TEXT,
      ephemeral_5m       INTEGER DEFAULT 0,
      ephemeral_1h       INTEGER DEFAULT 0,
      is_subagent        INTEGER DEFAULT 0,
      agent_id           TEXT,
      source_file        TEXT NOT NULL,
      message_id         TEXT,
      thinking_tokens    INTEGER DEFAULT 0,
      prompt_id          TEXT,
      prompt_origin      TEXT,
      tool_use_count     INTEGER DEFAULT 0,
      effort             TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_turns_session   ON turns(session_id);
    CREATE INDEX IF NOT EXISTS idx_turns_project   ON turns(project_key);
    CREATE INDEX IF NOT EXISTS idx_turns_timestamp ON turns(timestamp);
    CREATE INDEX IF NOT EXISTS idx_turns_file      ON turns(source_file);
  `);

  // Migrate: add columns to existing DBs that predate these changes
  for (const ddl of [
    "ALTER TABLE parsed_files ADD COLUMN meta_json TEXT",
    "ALTER TABLE turns ADD COLUMN cache_miss_tokens INTEGER DEFAULT 0",
    "ALTER TABLE turns ADD COLUMN cache_miss_reason TEXT",
    "ALTER TABLE turns ADD COLUMN ephemeral_5m INTEGER DEFAULT 0",
    "ALTER TABLE turns ADD COLUMN ephemeral_1h INTEGER DEFAULT 0",
    "ALTER TABLE turns ADD COLUMN message_id TEXT",
    "ALTER TABLE turns ADD COLUMN thinking_tokens INTEGER DEFAULT 0",
    "ALTER TABLE turns ADD COLUMN prompt_id TEXT",
    "ALTER TABLE turns ADD COLUMN prompt_origin TEXT",
    "ALTER TABLE turns ADD COLUMN tool_use_count INTEGER DEFAULT 0",
    "ALTER TABLE turns ADD COLUMN effort TEXT",
  ]) {
    try { db.exec(ddl); } catch { /* already exists */ }
  }

  return db;
}

export function isFileCached(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  const stat = statSync(filePath);
  const row = getDb()
    .prepare("SELECT mtime, size FROM parsed_files WHERE path = ?")
    .get(filePath) as { mtime: number; size: number } | undefined;
  if (!row) return false;
  return row.mtime === Math.floor(stat.mtimeMs) && row.size === stat.size;
}

export function saveTurns(
  filePath: string,
  sessionId: string,
  projectKey: string,
  isSubagent: boolean,
  agentId: string | null,
  turns: TurnRecord[],
  meta: SessionMeta,
  artifactTexts: ArtifactTextRow[] = [],
): void {
  const stat = statSync(filePath);
  const d = getDb();
  const insertFile = d.prepare(`
    INSERT OR REPLACE INTO parsed_files (path, mtime, size, parsed_at, session_id, project_key, is_subagent, agent_id, meta_json)
    VALUES (@path, @mtime, @size, @parsed_at, @session_id, @project_key, @is_subagent, @agent_id, @meta_json)
  `);
  const insertTurn = d.prepare(`
    INSERT OR REPLACE INTO turns
      (uuid, session_id, project_key, parent_uuid, timestamp, model,
       input_tokens, output_tokens, cache_write_tokens, cache_read_tokens,
       cache_miss_tokens, cache_miss_reason, ephemeral_5m, ephemeral_1h,
       is_subagent, agent_id, source_file, message_id, thinking_tokens,
       prompt_id, prompt_origin, tool_use_count, effort)
    VALUES
      (@uuid, @session_id, @project_key, @parent_uuid, @timestamp, @model,
       @input_tokens, @output_tokens, @cache_write_tokens, @cache_read_tokens,
       @cache_miss_tokens, @cache_miss_reason, @ephemeral_5m, @ephemeral_1h,
       @is_subagent, @agent_id, @source_file, @message_id, @thinking_tokens,
       @prompt_id, @prompt_origin, @tool_use_count, @effort)
  `);

  const insertText = d.prepare(`
    INSERT INTO artifact_text (source_file, session_id, slug, url, version, ts, prompt_id, kind, field, text, source, file, file_mtime)
    VALUES (@source_file, @session_id, @slug, @url, @version, @ts, @prompt_id, @kind, @field, @text, @source, @file, @file_mtime)
  `);

  d.transaction(() => {
    // Rows of a re-parsed file are replaced wholesale (the delete trigger keeps the FTS index in step).
    // Disk-sourced rows whose file can no longer be read (deleted since) are kept: the index outlives the files.
    const oldDisk = d.prepare("SELECT * FROM artifact_text WHERE source_file = ? AND source = 'disk'").all(filePath) as ArtifactTextDbRow[];
    d.prepare("DELETE FROM artifact_text WHERE source_file = ?").run(filePath);
    const rowKey = (slug: string, version: string | null | undefined, file: string | null | undefined, ts: string | null | undefined) => `${slug}\0${version ?? ""}\0${file ?? ""}\0${ts ?? ""}`;
    const fresh = new Set(artifactTexts.filter((r) => r.source === "disk").map((r) => rowKey(r.slug, r.version, r.file, r.ts)));
    for (const r of artifactTexts) {
      insertText.run({
        source_file: filePath, session_id: sessionId, slug: r.slug, url: r.url ?? null, version: r.version ?? null,
        ts: r.ts, prompt_id: r.promptId, kind: r.kind, field: r.field, text: r.text,
        source: r.source ?? null, file: r.file ?? null, file_mtime: r.mtime ?? null,
      });
    }
    for (const o of oldDisk) {
      if (fresh.has(rowKey(o.slug, o.version, o.file, o.ts))) continue;
      insertText.run({ source_file: filePath, session_id: o.session_id, slug: o.slug, url: o.url, version: o.version, ts: o.ts, prompt_id: o.prompt_id, kind: o.kind, field: o.field, text: o.text, source: o.source, file: o.file, file_mtime: o.file_mtime });
    }
    insertFile.run({
      path: filePath,
      mtime: Math.floor(stat.mtimeMs),
      size: stat.size,
      parsed_at: Date.now(),
      session_id: sessionId,
      project_key: projectKey,
      is_subagent: isSubagent ? 1 : 0,
      agent_id: agentId,
      meta_json: JSON.stringify(meta),
    });
    for (const turn of turns) {
      insertTurn.run({
        uuid: turn.uuid,
        session_id: turn.sessionId,
        project_key: turn.projectKey,
        parent_uuid: turn.parentUuid,
        timestamp: turn.timestamp,
        model: turn.model,
        input_tokens: turn.usage.input_tokens,
        output_tokens: turn.usage.output_tokens,
        cache_write_tokens: turn.usage.cache_creation_input_tokens,
        cache_read_tokens: turn.usage.cache_read_input_tokens,
        cache_miss_tokens: turn.cacheMissTokens,
        cache_miss_reason: turn.cacheMissReason,
        ephemeral_5m: turn.ephemeral5mTokens,
        ephemeral_1h: turn.ephemeral1hTokens,
        is_subagent: turn.isSubagent ? 1 : 0,
        agent_id: turn.agentId,
        source_file: turn.sourceFile,
        message_id: turn.messageId,
        thinking_tokens: turn.thinkingTokens,
        prompt_id: turn.promptId ?? null,
        prompt_origin: turn.promptOrigin ?? null,
        tool_use_count: turn.toolUseCount ?? 0,
        effort: turn.effort ?? null,
      });
    }
  })();
}

export function loadCachedTurns(filePath: string): TurnRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM turns WHERE source_file = ? ORDER BY timestamp ASC")
    .all(filePath) as Array<{
      uuid: string; session_id: string; project_key: string; parent_uuid: string | null;
      timestamp: string; model: string; input_tokens: number; output_tokens: number;
      cache_write_tokens: number; cache_read_tokens: number;
      cache_miss_tokens: number | null; cache_miss_reason: string | null;
      ephemeral_5m: number | null; ephemeral_1h: number | null;
      is_subagent: number; agent_id: string | null; source_file: string;
      message_id: string | null; thinking_tokens: number | null;
      prompt_id: string | null; prompt_origin: string | null; tool_use_count: number | null; effort: string | null;
    }>;

  return rows.map((r) => {
    const usage = {
      input_tokens: r.input_tokens,
      output_tokens: r.output_tokens,
      cache_creation_input_tokens: r.cache_write_tokens,
      cache_read_input_tokens: r.cache_read_tokens,
    };
    return {
      uuid: r.uuid,
      sessionId: r.session_id,
      projectKey: r.project_key,
      parentUuid: r.parent_uuid,
      timestamp: r.timestamp,
      model: r.model,
      usage,
      cost: calculateCost(usage, r.model, {
        ephemeral5m: r.ephemeral_5m ?? 0,
        ephemeral1h: r.ephemeral_1h ?? 0,
      }),
      isSubagent: r.is_subagent === 1,
      agentId: r.agent_id,
      sourceFile: r.source_file,
      cacheMissTokens: r.cache_miss_tokens ?? 0,
      cacheMissReason: r.cache_miss_reason ?? null,
      ephemeral5mTokens: r.ephemeral_5m ?? 0,
      ephemeral1hTokens: r.ephemeral_1h ?? 0,
      messageId: r.message_id ?? null,
      thinkingTokens: r.thinking_tokens ?? 0,
      promptId: r.prompt_id ?? null,
      promptOrigin: r.prompt_origin ?? null,
      toolUseCount: r.tool_use_count ?? 0,
      effort: r.effort ?? null,
    };
  });
}

export function loadCachedMeta(filePath: string): SessionMeta {
  const row = getDb()
    .prepare("SELECT meta_json FROM parsed_files WHERE path = ?")
    .get(filePath) as { meta_json: string | null } | undefined;
  if (!row?.meta_json) return emptyMeta();
  try {
    const parsed = JSON.parse(row.meta_json) as SessionMeta;
    parsed.limitHitCount = parsed.limitHitCount ?? 0;
    parsed.mcpToolCalls = parsed.mcpToolCalls ?? {};
    parsed.hookInvocations = parsed.hookInvocations ?? 0;
    parsed.hookErrors = parsed.hookErrors ?? 0;
    parsed.hookDurationMs = parsed.hookDurationMs ?? 0;
    parsed.queuedMessages = parsed.queuedMessages ?? 0;
    parsed.queuedSystemMessages = parsed.queuedSystemMessages ?? 0;
    parsed.queueAbsorbedMidTurn = parsed.queueAbsorbedMidTurn ?? 0;
    parsed.permissionDecisions = parsed.permissionDecisions ?? {};
    parsed.bashTimeouts = parsed.bashTimeouts ?? 0;
    parsed.bashLargeOutputs = parsed.bashLargeOutputs ?? 0;
    parsed.apiErrorCount = parsed.apiErrorCount ?? 0;
    parsed.turnDurationsMs = parsed.turnDurationsMs ?? [];
    parsed.toolCalls = parsed.toolCalls ?? {};
    parsed.toolErrors = parsed.toolErrors ?? {};
    parsed.permissionDenials = parsed.permissionDenials ?? {};
    parsed.reportedCost = parsed.reportedCost ? { ...parsed.reportedCost, windows: parsed.reportedCost.windows ?? [] } : null;
    parsed.thinkingDrops = parsed.thinkingDrops ?? [];
    parsed.timeline = parsed.timeline ?? [];
    parsed.skills = parsed.skills ?? emptySkills();
    parsed.instructionLoads = parsed.instructionLoads ?? [];
    parsed.artifacts = parsed.artifacts ?? [];
    parsed.backgroundTasks = parsed.backgroundTasks ?? [];
    parsed.scheduledFires = parsed.scheduledFires ?? [];
    parsed.scheduledFireCount = parsed.scheduledFireCount ?? parsed.scheduledFires.length;
    parsed.cronTasks = parsed.cronTasks ?? [];
    parsed.permissionTimeline = parsed.permissionTimeline ?? [];
    parsed.commandPermissionEvents = parsed.commandPermissionEvents ?? 0;
    parsed.fileChurn = parsed.fileChurn ?? [];
    parsed.apiRequests = parsed.apiRequests ?? emptyApiRequests();
    parsed.contextInjections = parsed.contextInjections ?? [];
    parsed.humanEdits = parsed.humanEdits ?? [];
    // Pre-v7 meta had a flat latency object; drop it rather than misattribute it.
    parsed.latency = parsed.latency?.main && parsed.latency?.subagent ? parsed.latency : emptyLatency();
    return parsed;
  } catch { return emptyMeta(); }
}

export function clearCache(): void {
  const d = getDb();
  d.exec("DELETE FROM turns; DELETE FROM parsed_files; DELETE FROM artifact_text;");
}

export interface ArtifactTextDbRow {
  id: number; source_file: string; session_id: string | null; slug: string; url: string | null; version: string | null;
  ts: string | null; prompt_id: string | null; kind: string; field: string; text: string;
  source: string | null; file: string | null; file_mtime: string | null;
}

/** FTS5 matches ordered by bm25 (lower = better). `match` must be a valid FTS5 expression. */
export function ftsArtifactText(match: string, field: string | null, limit: number): Array<ArtifactTextDbRow & { rank: number }> {
  return getDb().prepare(`
    SELECT t.*, bm25(artifact_text_fts) AS rank FROM artifact_text_fts
    JOIN artifact_text t ON t.id = artifact_text_fts.rowid
    WHERE artifact_text_fts MATCH @match AND (@field IS NULL OR t.field = @field)
    ORDER BY rank LIMIT @limit
  `).all({ match, field, limit }) as Array<ArtifactTextDbRow & { rank: number }>;
}

/** Stream stored artifact text rows (optionally one field), for scans the FTS index cannot answer (regex, punctuation). */
export function iterArtifactText(field: string | null): IterableIterator<ArtifactTextDbRow> {
  return getDb().prepare("SELECT * FROM artifact_text WHERE (@field IS NULL OR field = @field)").iterate({ field }) as IterableIterator<ArtifactTextDbRow>;
}

/** Rows of one kind/field metadata only (no text), used for per-artifact kind/version/content coverage. */
export function artifactTextMeta(): Array<Omit<ArtifactTextDbRow, "text"> & { len: number; title: string | null }> {
  return getDb().prepare("SELECT id, source_file, session_id, slug, url, version, ts, prompt_id, kind, field, length(text) AS len, source, file, file_mtime, CASE WHEN field = 'title' THEN text END AS title FROM artifact_text").all() as Array<Omit<ArtifactTextDbRow, "text"> & { len: number; title: string | null }>;
}

export function closeDb(): void {
  db?.close();
  db = null;
}
