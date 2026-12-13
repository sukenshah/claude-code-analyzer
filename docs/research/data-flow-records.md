# Research: `data-flow-records` (roadmap 5.4)

Aggregate findings only. No log content is reproduced. Method: key-path/type/count scan of all `~/.claude/projects/**/*.jsonl` (scripts were throwaway).

## Verdict

Recommend **not building a feature now**. The records are an undocumented, partial, sparse provenance log. Most of what is useful (tool-call counts, MCP server usage, artifact reads/writes, SendMessage) is already derivable from existing tool_use parsing. Re-check after more sessions on newer versions exist. At most, add a tiny parser for a "tool trust/provenance" footnote (see candidates).

## Occurrence

- 7,417 `data-flow-records` lines and 9 `data-flow-incomplete`, in only 3 main sessions (plus ~36 subagent files each; 507 lines carry `agentId`). Only sessions run on Claude Code >= 2.1.328 have them (seen versions 2.1.328, .336, .337, .346; first emitted ~2026-11-19). Every main session on those versions has them; older sessions have none.
- Lines are written outside the turn stream: no `timestamp`, `uuid` or `parentUuid`. Order in file is the only time signal.
- Per line: 0 records (284 lines), 1 (6,517), 2 (555), up to 3 (28); snapshots up to ~1,750.

## Schema (v = 1 on all lines)

Top level: `type`, `v:int`, `sessionId:str` (always the owning session), optional `agentId:str` (subagent files), `records[]`, optional `snapshot:bool` (only ever `true`, 24 lines).

`records[]` elements are heterogeneous; observed key sets (count):

| Keys | Count | Reading |
|---|---|---|
| `tool_name`, `tool_use_id` | 16,105 | one per tool call |
| `listed[]`, `mark_sent_by`, `response_id` | 5,776 | per API response: list of prior response ids + a session id |
| `listed[]`, `response_id` | 902 | same, no sender |
| `mark_sent_by`, `response_id` | 585 | |
| `response_id` only | 91 | |
| `tool_name`, `tool_use_id`, `touched{kind,action,id}` | 638 | tool call that read/wrote a tracked object |
| `mcp_tool_name`, `server{id,type,transport?}`, `tool_name`, `tool_use_id` | 428 | MCP call |
| `no_message:bool`, `tool_name`, `tool_use_id` | 360 | flag on tool call (always true when present) |
| `event_id`, `tool_name` [, `touched`] [, `plugin_id`] [, `no_message`] | ~480 | non-tool events (hooks, plugin content) |
| `tool_name`, `tool_use_id`, `web[][]:int` | 48 | web tool; `web` is a single int pair (range/size-like) |
| `event_id`, `source{type,id:null}` | 1 | `source.type` = `unknown` |

Enums (all small, code-like):
- `touched.kind`: `artifact` (463), `session` (424), `memory` (46). `touched.action`: `write` (626), `read` (307). `touched.id` is a UUID (session/artifact) or a path-like string (memory, 46); null for 211.
  - session+write is always `SendMessage` (a message sent to a peer session id); artifact read = `Artifact`/`read_file`/`list_files`/`create_from_type`; artifact write = `publish_files`/`create_from_type`.
- `server.type`: `anthropic` (236, first-party connectors like artifacts/chrome) vs `client_configured` (192, user-configured stdio MCP). `server.id` is a UUID.
- `plugin_id`: `<plugin>@<marketplace>` (e.g. official plugins) or the literal `third_party`/long ids.
- `tool_name`: 37 distinct (Bash 11.8K, Agent 1.7K, Read 1.0K, SendMessage 0.8K, ...) including pseudo-tools: `PluginHookText`, `OfficialPluginHookText`, `HookText`, `PluginContentLoad`, `RemoteControlLinked`, `RemoteControlInput`, `unreadable-tools-used-before-summary`, `refused.call`.
- ID shapes: `tool_use_id` = `toolu_...` (30 chars), `response_id`/`listed[]` = `msg_...` (28), `event_id` = `event_<uuid>` (42). `mark_sent_by` is always one of the 3 session ids (own session in all 6,368 cases).

## Join keys

- `tool_use_id` -> assistant `tool_use` block id: 100% of the 2,467 unique ids match a tool_use in the logs.
- `response_id` -> assistant `message.id`: matches only partially in-file, and the matching assistant line comes AFTER the data-flow line (written just before the response is logged). 4,776 do not match anything in the same file (likely messages not persisted, e.g. dedup/sidechain, or other file).
- `listed[]` -> `msg_` ids; 35% appear as assistant messages in the same file. Never contains the record's own `response_id`.
- `touched.id` (session) -> peer sessionIds; artifact UUIDs line up with artifact tracking.
- `event_id` has no counterpart `uuid` in the transcript (478/478 unmatched).

## `snapshot: true`

Cumulative checkpoint: each snapshot contains every `tool_use_id` seen in earlier records of that file (0 missing, 14.5K overlap, 2.2K new) i.e. a full state dump (likely at compaction/resume), whereas non-snapshot lines are deltas. Consumers must dedupe by `tool_use_id`, or ignore snapshot lines entirely (41 duplicate ids even among deltas).

## `data-flow-incomplete`

9 lines, keys `type`, `v`, `sessionId`, `codes[]` (ints seen: 1, 16, 20; one line missing `codes`). Interpreted as "tracking was lossy at this point" (dropped records / state not restorable). Codes 16 and 20 appear mostly in the 2 newest sessions and subagent files, once adjacent to a queue-operation/api-request-route line. Not decodable without Claude Code source.

## Coverage

Of tool calls made in these sessions after ~2026-11-22, about 30-70% have a record (Bash ~29%, Read ~17%, Agent ~93%; Grep/Edit/Monitor mostly absent). So records are NOT a complete tool-call ledger and cannot replace tool_use parsing.

## Semantics (inferred, unverified)

Looks like a data provenance / information-flow ledger, plausibly for a prompt-injection / exfiltration guard: it tracks which tool outputs and "marks" (sender session ids, per response) are in context and which tool calls touch cross-boundary sinks (peer sessions via SendMessage, published artifacts, memory writes, third-party MCP servers, plugin hook text, web). `mark_sent_by`/`listed` = marks carried into a response. Nothing is logged about volumes, tokens, cost, or latency.

## Candidate insights

| # | Insight | Value | Shows | Cost |
|---|---|---|---|---|
| 1 | External-sink map: SendMessage targets, artifact writes, memory writes per session | Low | "what left the session" counts | Low, but already derivable from tool_use (artifacts + SendMessage already parsed) |
| 2 | MCP trust split: calls and cost by `anthropic` vs `client_configured` server | Low-Med | share of spend through first-party vs user MCPs | Low; need join to prompt cost; server name already known from tool name |
| 3 | Plugin/hook text injection: count of `PluginHookText`/`PluginContentLoad` events by plugin_id | Low-Med | which plugins inject content into context (complements skill overhead) | Low-Med |
| 4 | Cross-session message provenance (`mark_sent_by`, peer SendMessage) | Low | multi-agent chatter volume | Med; semantics unclear |
| 5 | Data-flow tracking gaps (`data-flow-incomplete` rate) | Low | tracker health only | Low, no user value |
| 6 | Cost attributed to prompts that touched tracked sinks | Med (speculative) | $ of work that wrote artifacts/memory/peers | Med; partially duplicates artifact analytics |

## Risks

- Undocumented, versioned (`v:1`) internal format; semantics inferred. Likely to change or be gated by feature flag.
- Only 3 sessions of data; no basis to validate distributions.
- Partial coverage; snapshot + delta duplication needs dedupe.
- Privacy: records carry session ids, artifact ids, memory paths and plugin ids. Keep any parser to counts/categories and never store ids or paths in the cache.
- No cost/token signal at all, so nothing here moves the analyzer's core metrics.

## Recommendation

Mark 5.4 done as "explored, no build". Revisit if Claude Code documents the format or a user asks for a security/provenance view. If ever built, do insight 3 (plugin/hook injection by `plugin_id`) as an extension of skill analytics, deduping by `tool_use_id`/`event_id` and ignoring snapshots.
