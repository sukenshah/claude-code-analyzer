#!/usr/bin/env node
// Generates a fully SYNTHETIC ~/.claude tree for demos and screenshots.
// Deterministic (seeded PRNG) apart from timestamps, which are anchored to "now" so the data always
// looks like the last 30 days. Nothing here is copied from a real Claude Code installation.
//
//   node scripts/demo/generate.mjs [outDir]      (default: <repo>/.demo/claude)
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = process.argv[2] ?? join(ROOT, ".demo", "claude");
rmSync(OUT, { recursive: true, force: true });
const NOW = Date.now();
const DAY = 86400_000;
const VERSION = "2.1.40";
const HOME = "/Users/demo";

// ── PRNG ─────────────────────────────────────────────────────────────────────
let seed = 20260101;
function rnd() {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const chance = (p) => rnd() < p;
const hex = (n) => Array.from({ length: n }, () => "0123456789abcdef"[int(0, 15)]).join("");
const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-${pick(["8", "9", "a", "b"])}${hex(3)}-${hex(12)}`;
const iso = (ms) => new Date(ms).toISOString();
const weighted = (pairs) => {
  const total = pairs.reduce((a, [, w]) => a + w, 0);
  let r = rnd() * total;
  for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; }
  return pairs[pairs.length - 1][0];
};

// ── Pricing (mirrors packages/analyzer/src/cost.ts: [input, output, cacheRead] per M tokens) ──
const RATES = {
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
  "claude-fable-5-2": [8, 40, 0.2],
};
function costOf(model, u) {
  const [i, o, r] = RATES[model];
  const prompt = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
  const k = model === "claude-haiku-5-5" && prompt > 100_000 ? 5 : 1;
  const w5 = u.cache_creation.ephemeral_5m_input_tokens, w1 = u.cache_creation.ephemeral_1h_input_tokens;
  return k * ((u.input_tokens * i + u.output_tokens * o + u.cache_read_input_tokens * r + w5 * i * 1.25 + w1 * i * 2) / 1e6);
}

// ── Output helpers ───────────────────────────────────────────────────────────
function write(rel, content) {
  const p = join(OUT, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
}
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const keyOf = (cwd) => cwd.replace(/[^a-zA-Z0-9]/g, "-");

// ── Project catalogue (all names are generic) ────────────────────────────────
const PROJECTS = [
  {
    name: "acme-web", branches: ["main", "feature/checkout-redesign", "fix/cart-totals", "feature/search-filters"],
    files: ["src/components/Cart.tsx", "src/components/ProductGrid.tsx", "src/pages/checkout.tsx", "src/hooks/useOrders.ts", "src/lib/api.ts", "src/styles/theme.css"],
    prompts: ["Add pagination to the orders page", "Fix the cart total rounding bug", "Refactor ProductGrid to use virtualized rows", "Add a loading skeleton to the checkout page", "Write unit tests for useOrders", "Make the header responsive on mobile", "Add dark mode toggle to the settings page", "Debounce the search input and cache results", "Migrate the date helpers to date-fns"],
  },
  {
    name: "payments-api", branches: ["main", "feature/refunds", "fix/idempotency-keys"],
    files: ["src/routes/orders.ts", "src/routes/refunds.ts", "src/services/billing.ts", "src/middleware/auth.ts", "migrations/0042_add_refunds.sql", "test/billing.test.ts"],
    prompts: ["Add pagination to the orders endpoint", "Implement idempotency keys for charge requests", "Add a refunds endpoint with partial refunds", "Investigate the flaky billing test", "Add rate limiting middleware", "Write a migration for the refunds table", "Return structured errors from the auth middleware"],
  },
  {
    name: "ml-pipeline", branches: ["main", "experiment/lr-schedule", "feature/feature-store"],
    files: ["pipeline/train.py", "pipeline/features.py", "pipeline/evaluate.py", "configs/baseline.yaml", "tests/test_features.py"],
    prompts: ["Add early stopping to the training loop", "Cache feature computation between runs", "Plot the validation curves after each epoch", "Fix the NaN loss on the second epoch", "Parametrize the config for learning rate schedules", "Add a unit test for the feature encoder"],
  },
  {
    name: "docs-site", branches: ["main", "docs/api-reference", "docs/getting-started"],
    files: ["docs/getting-started.md", "docs/api/orders.md", "docs/guides/deploy.md", "site/config.js"],
    prompts: ["Write a getting-started guide", "Document the orders API with examples", "Fix broken links in the deploy guide", "Add a search page to the docs site", "Generate an architecture overview diagram page"],
  },
].map((p) => ({ ...p, pool: [...p.files.filter((f) => !f.endsWith("Cart.tsx")), ...Array.from({ length: 26 }, (_, k) => `${p.files[1].split("/").slice(0, -1).join("/")}/${pick(["order", "user", "cart", "invoice", "report", "job", "feature", "auth", "cache", "batch"])}-${k}.${p.files[1].split(".").pop()}`)], cwd: `${HOME}/git/${p.name}`, key: keyOf(`${HOME}/git/${p.name}`) }));

const FAKE_TITLES = {
  "acme-web": ["Orders pagination", "Cart total rounding fix", "Checkout skeleton and tests", "Responsive header", "Search debounce and cache"],
  "payments-api": ["Orders endpoint pagination", "Idempotency keys", "Refunds endpoint", "Flaky billing test"],
  "ml-pipeline": ["Early stopping", "Feature cache", "Fix NaN loss"],
  "docs-site": ["Getting-started guide", "Orders API docs", "Deploy guide links"],
};

const SNIPPETS = ["const total = items.reduce((s, i) => s + i.price * i.qty, 0);", "if (!res.ok) throw new ApiError(res.status);", "export const PAGE_SIZE = 25;", "return rows.slice(offset, offset + limit);", "logger.info('request completed', { id });", "await cache.set(key, value, { ttl: 300 });", "const [page, setPage] = useState(1);", "assert result.shape[0] == expected", "# TODO: tune this threshold"];
const BASH = [["npm test", "Tests: 42 passed, 42 total"], ["git status --short", " M src/lib/api.ts"], ["npm run lint", "Checked 118 files. No problems found."], ["git diff --stat", " 3 files changed, 41 insertions(+), 9 deletions(-)"], ["pytest -q", "18 passed in 2.31s"], ["npm run build", "Build completed in 14.2s"], ["ls src", "components  hooks  lib  pages"]];
const BOILER = "Project conventions: use TypeScript strict mode, prefer small pure functions, write tests next to the code they cover, keep commits focused, and never commit secrets or generated files. ";

// ── Session plan: 25 sessions across the last 30 days ────────────────────────
const N = 25;
const planned = [];
const PROJ_ORDER = [0, 1, 0, 2, 3, 0, 1, 2, 0, 3, 1, 0, 2, 0, 1, 3, 2, 0, 1, 0, 3, 1, 2, 0, 1];
for (let i = 0; i < N - 1; i++) {
  let daysAgo, dow;
  do { daysAgo = Math.floor(29.5 * Math.pow(rnd(), 1.25)) + (i % 7 === 0 ? 0 : 1); dow = new Date(NOW - daysAgo * DAY).getUTCDay(); }
  while ((dow === 0 || dow === 6) && !chance(0.12));
  const hour = weighted([[9, 5], [10, 9], [11, 9], [12, 3], [13, 6], [14, 9], [15, 9], [16, 7], [17, 4], [18, 2], [8, 2], [20, 2], [21, 1], [7, 1]]);
  const dd = new Date(NOW - daysAgo * DAY);
  const day0 = Date.UTC(dd.getUTCFullYear(), dd.getUTCMonth(), dd.getUTCDate());
  let start = day0 + hour * 3600_000 + int(0, 59) * 60_000;
  if (start > NOW - 7 * 3600_000) start -= DAY; // keep finished sessions comfortably in the past
  planned.push({ start });
}
planned.sort((a, b) => a.start - b.start);
planned.push({ start: NOW - 38 * 60_000, live: true });
const sessions = planned.map((p, i) => {
  const proj = PROJECTS[PROJ_ORDER[i]];
  return { ...p, i, proj, id: uuid(), model: weighted([["claude-opus-5-5", 4], ["claude-sonnet-5-5", 4], ["claude-haiku-5-5", 1], ["claude-fable-5-2", 1.3]]) };
});
// Feature flags by chronological index (acme-web index 5/8 etc. are guaranteed by PROJ_ORDER above).
const acmeIdx = sessions.filter((s) => s.proj.name === "acme-web").map((s) => s.i);
const THRASH = acmeIdx[2];
const FEAT = {
  compactAuto: new Set([3, 12, 17]), compactManual: new Set([8, 17, 21]), compactIdle: new Set([8, 21]),
  limit: new Set([5, 13, 20]), apiError: new Set([9]), skills: new Set([2, 4, 7, 10, 14, 18, 22, 24]),
  artifacts: new Set([4, 15]), bg: new Set([6, 11, 19]), sched: new Set([11]), subagents: new Set([1, 3, 6, 8, 11, 12, 14, 17, 19, 21, 23, 24]),
  resume: new Set([8]), crash: new Set([13]), switchModel: new Set([6, 16]), fallbackModel: new Set([10]), away: new Set([2, 8, 11, 17, 21]), mismatchAgent: new Set([12]),
};

const history = [];
const dayAgg = new Map(); // date -> { tokens by model, messages, sessions, tools }
const allSessionInfo = [];
let totalCost = 0, totalTurns = 0;

// ── Session generator ────────────────────────────────────────────────────────
function genSession(S) {
  const { proj } = S;
  const cwd = proj.cwd;
  const lines = [];
  const subFiles = [];
  let t = S.start;
  let parent = null;
  let uniq = 0;
  const branch = pick(proj.branches);
  const sid = S.id;
  let model = S.model;
  let ctx = int(18_000, 30_000);
  const h1 = chance(0.5) ? 0.9 : chance(0.5) ? 0.35 : 0.05;
  let mode = "default";
  const fileVersion = new Map();
  const seg = { start: t - 4000, cost: 0, byModel: {}, api: 0, tool: 0, added: 0, removed: 0 };
  const segments = [];
  const sessionCostByModel = {};
  let turnCount = 0, toolCount = 0, errCount = 0, linesAdded = 0, linesRemoved = 0, filesModified = new Set();
  let pendingDropReq = null;
  let forceRebuild = false;

  const base = (extra) => ({ parentUuid: parent, isSidechain: false, userType: "external", cwd, sessionId: sid, version: VERSION, gitBranch: branch, ...extra });
  const emit = (row) => { lines.push(row); };
  const uid = () => { const u = uuid(); return u; };

  function addCost(m, usage, c, sub) {
    seg.cost += c; seg.api += int(2000, 9000);
    const b = seg.byModel[m] ?? (seg.byModel[m] = { costUSD: 0, inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
    b.costUSD += c; b.inputTokens += usage.input_tokens; b.outputTokens += usage.output_tokens;
    b.cacheReadInputTokens += usage.cache_read_input_tokens; b.cacheCreationInputTokens += usage.cache_creation_input_tokens;
    sessionCostByModel[m] = (sessionCostByModel[m] ?? 0) + c;
    totalCost += c; totalTurns++; turnCount++;
    const d = iso(t).slice(0, 10);
    const a = dayAgg.get(d) ?? { tok: {}, msgs: 0, sess: new Set(), tools: 0 };
    a.tok[m] = (a.tok[m] ?? 0) + usage.input_tokens + usage.output_tokens; a.msgs++; a.sess.add(sid); dayAgg.set(d, a);
  }

  function flushCost(drift) {
    if (seg.cost === 0) return;
    const f = 1 + drift;
    const mu = {};
    for (const [m, b] of Object.entries(seg.byModel)) mu[m] = { ...b, costUSD: +(b.costUSD * f).toFixed(6) };
    emit({
      type: "cost-state", startTime: seg.start, totalCostUSD: +(seg.cost * f).toFixed(6), totalAPIDuration: seg.api, totalToolDuration: seg.tool,
      totalDuration: t - seg.start, totalLinesAdded: seg.added, totalLinesRemoved: seg.removed, modelUsage: mu,
    });
    segments.push(seg.cost);
    seg.start = t + 3000; seg.cost = 0; seg.byModel = {}; seg.api = 0; seg.tool = 0; seg.added = 0; seg.removed = 0;
  }

  function makeUsage(m, { first = false, rebuild = false, extraOut = 0, think = false } = {}) {
    const fresh = first ? ctx : rebuild ? ctx : int(300, 4500);
    const cacheRead = first || rebuild ? 0 : ctx;
    const out = int(150, 1800) + extraOut;
    const w1 = Math.round(fresh * (first ? 0.8 : h1));
    const usage = {
      input_tokens: int(2, 60), output_tokens: out, cache_creation_input_tokens: fresh, cache_read_input_tokens: cacheRead,
      cache_creation: { ephemeral_5m_input_tokens: fresh - w1, ephemeral_1h_input_tokens: w1 },
    };
    if (think) usage.output_tokens_details = { thinking_tokens: Math.round(out * (0.3 + rnd() * 0.45)) };
    ctx += fresh + out;
    return usage;
  }

  // One assistant API response (one JSONL line per content block, all sharing message.id + usage).
  function assistant(blocks, opts = {}) {
    const m = opts.model ?? model;
    const think = opts.think ?? chance(0.55);
    const isFirst = turnCount === 0;
    const rebuild = forceRebuild || (!isFirst && turnCount > 6 && chance(0.04));
    forceRebuild = false;
    const usage = makeUsage(m, { first: isFirst, rebuild, think, extraOut: opts.extraOut ?? 0 });
    const msgId = `msg_${hex(20)}`, reqId = `req_${hex(20)}`;
    const effort = pick(["low", "medium", "high", "high", "max"]);
    const reqM = S.fallback && chance(0.6) ? "claude-opus-5-5" : m;
    emit({
      type: "api-request", timestamp: iso(t), querySource: opts.src ?? "repl_main_thread", shapeHash: S.shapeHash,
      params: { model: reqM, max_tokens: 32000, betas: ["context-management-2025", "interleaved-thinking"], thinking: { type: think ? "adaptive" : "disabled" }, output_config: { effort }, context_management: { edits: chance(0.3) ? [{ type: "clear_tool_uses" }] : [] } },
    });
    if (rebuild && chance(0.6)) {
      emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "thinking_drop", requestId: reqId, model: m, querySource: "repl_main_thread", newlyDropped: { reason: pick(["client_change", "stale_thinking"]), reasonCounts: { client_change: 2 }, blockCount: int(2, 9), turnCount: int(1, 5) }, thinkingBlocksSent: int(3, 14), clientChange: { kinds: [pick(["system_prompt", "tools", "history_edit"])] } } }));
    }
    const diagnostics = rebuild ? { cache_miss_reason: { type: pick(["tools_changed", "system_changed", "ttl_expired"]), cache_missed_input_tokens: usage.cache_creation_input_tokens } } : undefined;
    const all = [];
    if (think) all.push({ type: "thinking", thinking: "", signature: hex(16) });
    all.push(...blocks);
    const c = costOf(m, usage);
    for (const b of all) {
      const u = uid();
      const row = { type: "assistant", uuid: u, ...base({}), timestamp: iso(t), requestId: reqId, effort, message: { id: msgId, type: "message", role: "assistant", model: m, content: [b], usage, ...(diagnostics ? { diagnostics } : {}) } };
      if (b.type === "thinking") row.thinkingDurationMs = int(1200, 9000);
      if (b.type === "tool_use") row.toolInputStreamMs = int(200, 3500);
      emit(row);
      parent = u;
    }
    addCost(m, usage, c);
    t += int(2500, 22000);
    return { usage, cost: c };
  }

  function userRow(extra) {
    const u = uid();
    emit({ type: "user", uuid: u, ...base({}), timestamp: iso(t), ...extra });
    parent = u;
    return u;
  }

  function toolResult(toolId, name, { error = false, text, extraRow = {} } = {}) {
    const exec = name === "Bash" ? int(1500, 28000) : int(120, 1800);
    t += exec; seg.tool += exec;
    toolCount++; if (error) errCount++;
    const approved = chance(0.55) ? { decision: "accept", source: "config" } : chance(0.8) ? { decision: "accept", source: "user" } : undefined;
    userRow({ message: { role: "user", content: [{ type: "tool_result", tool_use_id: toolId, content: text ?? "ok", ...(error ? { is_error: true } : {}) }] }, ...(approved ? { permissionDecision: approved } : {}), ...extraRow });
    t += int(300, 1500);
  }

  function snapshot(path) {
    const rel = path.replace(cwd + "/", "");
    const v = (fileVersion.get(rel) ?? 0) + 1;
    fileVersion.set(rel, v);
    emit({ type: "file-history-snapshot", messageId: uuid(), isSnapshotUpdate: true, snapshot: { messageId: uuid(), timestamp: iso(t), trackedFileBackups: { [rel]: { backupFileName: `${hex(16)}@v${v}`, version: v, backupTime: iso(t) } } } });
  }

  // Files the user will edit by hand before the next prompt (edited_text_file attachments).
  const touchUps = [];
  function editStep(promptId, forced) {
    const path = forced?.path ?? `${cwd}/${pick(proj.pool)}`;
    const toolId = `toolu_${hex(20)}`;
    const isWrite = !forced && chance(0.25);
    const old = forced?.old ?? `${pick(SNIPPETS)} // v${uniq++}`, nw = forced?.nw ?? `${pick(SNIPPETS)} // v${uniq++}`;
    const input = isWrite ? { file_path: path, content: `${nw}\n` } : { file_path: path, old_string: old, new_string: nw };
    const name = isWrite ? "Write" : "Edit";
    assistant([{ type: "tool_use", id: toolId, name, input }]);
    const fail = !forced && chance(0.05);
    toolResult(toolId, name, { error: fail, text: fail ? "String to replace not found in file." : `The file ${path} has been updated successfully.` });
    if (!fail) {
      const add = int(2, 38), rem = int(0, 14);
      seg.added += add; seg.removed += rem; linesAdded += add; linesRemoved += rem; filesModified.add(path);
      snapshot(path);
      if (S.i % 3 === 0 && !forced && chance(0.35)) touchUps.push({ path, shell: chance(0.6) });
    }
  }

  function simpleTool(name, input, resultText, extra = {}) {
    const toolId = `toolu_${hex(20)}`;
    assistant([{ type: "tool_use", id: toolId, name, input }]);
    toolResult(toolId, name, { text: resultText, ...extra });
  }

  function subagentRun(promptId, spec) {
    const agentId = `agent-${hex(16)}`;
    const toolId = `toolu_${hex(20)}`;
    assistant([{ type: "tool_use", id: toolId, name: "Agent", input: { description: spec.description, subagent_type: spec.type, prompt: `${spec.description}. Report findings briefly.` } }]);
    const sl = [];
    let st = t;
    let sctx = int(8000, 14000);
    const srow = (row) => sl.push({ isSidechain: true, agentId, cwd, sessionId: sid, version: VERSION, gitBranch: branch, userType: "external", ...row });
    const su = uuid();
    srow({ type: "user", uuid: su, parentUuid: null, timestamp: iso(st), promptId, message: { role: "user", content: `${spec.description}. Report findings briefly.` } });
    let sp = su;
    const steps = int(3, 6);
    for (let k = 0; k < steps; k++) {
      const last = k === steps - 1;
      const fresh = int(400, 3000), out = int(120, 900);
      const usage = { input_tokens: int(2, 30), output_tokens: out, cache_creation_input_tokens: k === 0 ? sctx : fresh, cache_read_input_tokens: k === 0 ? 0 : sctx, cache_creation: { ephemeral_5m_input_tokens: k === 0 ? sctx : fresh, ephemeral_1h_input_tokens: 0 } };
      sctx += fresh + out;
      const msgId = `msg_${hex(20)}`;
      const tid = `toolu_${hex(20)}`;
      const content = last ? [{ type: "text", text: "Summary of findings is above." }] : [{ type: "tool_use", id: tid, name: pick(["Read", "Grep", "Grep", "Bash"]), input: { file_path: `${cwd}/${pick(proj.files)}`, pattern: "TODO" } }];
      const au = uuid();
      srow({ type: "assistant", uuid: au, parentUuid: sp, timestamp: iso(st), requestId: `req_${hex(20)}`, message: { id: msgId, type: "message", role: "assistant", model: spec.actual, content, usage } });
      sp = au;
      addCostSub(spec.actual, usage, st);
      st += int(1500, 9000);
      if (!last) {
        const tu = uuid();
        srow({ type: "user", uuid: tu, parentUuid: sp, timestamp: iso(st), promptId, message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: "match found" }] } });
        sp = tu; st += int(200, 900);
      }
    }
    const dir = `projects/${proj.key}/${sid}/subagents`;
    subFiles.push([`${dir}/${agentId}.jsonl`, jsonl(sl)]);
    subFiles.push([`${dir}/${agentId}.meta.json`, JSON.stringify({ agentType: spec.type, isBuiltIn: spec.type !== "code-reviewer", description: spec.description, toolUseId: toolId, spawnDepth: 1, requestShape: "task", requestNonInteractive: false, ...(spec.requested ? { model: spec.requested } : {}), ...(spec.finished === false ? {} : { finished: true }) }, null, 2) + "\n"]);
    t = st + 500;
    toolResult(toolId, "Agent", { text: "Subagent completed." });
  }
  function addCostSub(m, usage, ts) {
    const save = t; t = ts; addCost(m, usage, costOf(m, usage), true); t = save;
  }

  // ── Session preamble ──
  S.shapeHash = hex(12);
  S.fallback = FEAT.fallbackModel.has(S.i);
  emit({ type: "api-request-shape", shapeHash: S.shapeHash, shape: { system: [{ type: "text", text: BOILER.repeat(18) }], tools: ["Read", "Edit", "Write", "Bash", "Grep", "Glob", "Agent"].map((n) => ({ name: n, description: `${n} tool. ${BOILER}`, input_schema: { type: "object", properties: { path: { type: "string" } } } })) } });
  emit({ type: "api-request-route", provider: "anthropic", credential: S.i % 9 === 4 ? "api_key" : "oauth" });
  const title = pick(FAKE_TITLES[proj.name]);
  emit({ type: "ai-title", sessionId: sid, aiTitle: title });
  if (S.i % 6 === 1) emit({ type: "custom-title", sessionId: sid, customTitle: `${proj.name}: ${title.toLowerCase()}` });
  emit({ type: "permission-mode", permissionMode: "default", sessionId: sid });
  const claudeMdChars = { "acme-web": 5200, "payments-api": 7400, "ml-pipeline": 3100, "docs-site": 1800 }[proj.name];
  emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "instructions", reason: "session_start", files: [
    { path: `${HOME}/.claude/CLAUDE.md`, type: "User", content: BOILER.repeat(6) },
    { path: `${cwd}/CLAUDE.md`, type: "Project", content: BOILER.repeat(Math.round(claudeMdChars / BOILER.length)) },
    { path: `${HOME}/.claude/projects/${proj.key}/memory/MEMORY.md`, type: "AutoMem", content: "- [Test conventions](test-conventions.md) - how tests are run\n".repeat(4) },
  ] } }));
  if (S.i % 3 === 0) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "nested_memory", path: `${cwd}/${proj.files[0].split("/").slice(0, -1).join("/")}/CLAUDE.md`, content: { content: BOILER.repeat(5) } } }));
  const skillNames = ["code-review", "simplify", "feature-dev:feature-dev", "usage-report", "engineering:testing-strategy", "loop", "schedule", "init", "security-review", "update-config", "claude-api", "run"];
  emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "skill_listing", isInitial: true, skillCount: skillNames.length, names: skillNames, content: skillNames.map((n) => `- ${n}: ${BOILER}`).join("\n") } }));
  if (S.i % 5 === 0) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "deferred_tools_delta", addedNames: ["mcp__claude-artifacts__publish_version", "mcp__usage-analyzer__get_usage_summary"] } }));
  // Context tax sources: tool/agent listings, MCP server instructions and hook-injected context (sizes matter, text is filler).
  emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "deferred_tools_delta", addedNames: ["WebFetch", "WebSearch"], addedLines: Array.from({ length: 40 }, (_, k) => `Tool${k}: ${BOILER}`), removedNames: [] } }));
  emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "agent_listing_delta", isInitial: true, addedTypes: ["Explore", "general-purpose", "code-reviewer"], addedLines: Array.from({ length: 12 }, (_, k) => `- agent${k}: ${BOILER}`) } }));
  emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "mcp_instructions_delta", addedNames: ["claude-artifacts", "usage-analyzer"], addedBlocks: [BOILER.repeat(9), BOILER.repeat(4)] } }));
  if (S.i % 3 !== 1) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "hook_additional_context", hookName: "SessionStart", hookEvent: "SessionStart", hookKinds: ["OfficialPluginHookText superpowers@claude-plugins-official"], content: [BOILER.repeat(14)] } }));
  if (S.i % 4 === 0) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "command_permissions" } }));
  if (FEAT.skills.has(S.i) && S.i % 2 === 0) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "invoked_skills", skills: [{ name: pick(["feature-dev:feature-dev", "engineering:testing-strategy"]) }] } }));
  for (let k = 0; k < int(1, 3); k++) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "hook_success", hookEvent: "SessionStart", durationMs: int(40, 400), exitCode: 0 } }));

  // ── Prompts ──
  const nPrompts = S.live ? 4 : FEAT.compactAuto.has(S.i) || FEAT.compactManual.has(S.i) ? int(9, 12) : int(4, 8);
  const texts = [...proj.prompts].sort(() => rnd() - 0.5);
  const driftPlan = FEAT.crash.has(S.i) ? 0.02 : weighted([[0, 3], [0.012, 3], [-0.018, 2], [0.034, 2], [-0.04, 1], [0.052, 1]]);
  const forcedEdits = S.i === THRASH ? [
    [{ path: `${cwd}/src/components/Cart.tsx`, old: "const total = subtotal + shipping;", nw: "const total = round2(subtotal + shipping);" }],
    [{ path: `${cwd}/src/components/Cart.tsx`, old: "const total = round2(subtotal + shipping);", nw: "const total = subtotal + shipping;" }, { path: `${cwd}/src/components/Cart.tsx`, old: "const total = subtotal + shipping;", nw: "const total = Math.round((subtotal + shipping) * 100) / 100;" }],
    [{ path: `${cwd}/src/components/Cart.tsx`, old: "const total = Math.round((subtotal + shipping) * 100) / 100;", nw: "const total = subtotal + shipping;" }, { path: `${cwd}/src/components/Cart.tsx`, old: "const total = subtotal + shipping;", nw: "const total = round2(subtotal + shipping);" }],
  ] : [];

  for (let p = 0; p < nPrompts; p++) {
    const promptId = uuid();
    let text = texts[p % texts.length];
    let origin = "human";
    const wantSched = FEAT.sched.has(S.i) && p === nPrompts - 1;
    const wantNotif = FEAT.bg.has(S.i) && p === 2;
    if (wantSched) { origin = "scheduled"; text = "Run the weekly dependency audit and summarize outdated packages"; }
    if (wantNotif) { origin = "task_notification"; text = "<task-notification><task-id>b7e2c1d90</task-id><status>completed</status><summary>Background command finished</summary></task-notification>"; }
    if (p > 0 && FEAT.away.has(S.i) && p === 3) {
      t += int(40, 180) * 60_000;
      emit({ type: "system", subtype: "away_summary", timestamp: iso(t), sessionId: sid, content: `Recap: working on ${title.toLowerCase()}. Last step was running the tests; next up is addressing review comments.` });
    }
    if (FEAT.switchModel.has(S.i) && p === Math.floor(nPrompts / 2)) model = model === "claude-opus-5-5" ? "claude-sonnet-5-5" : "claude-opus-5-5";
    if (S.i % 5 === 2 && p === 2) mode = "acceptEdits"; else if (S.i % 5 === 3 && p === 1) mode = "plan"; else if (S.i % 5 === 3 && p === 3) mode = "default";
    if (S.i % 7 === 4 && p === 2) { mode = "auto"; emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "auto_mode" } })); }
    if (wantSched) emit({ type: "system", subtype: "scheduled_task_fire", timestamp: iso(t), sessionId: sid, cron: "0 9 * * 1", taskId: "job-weekly-audit", promptId });
    if (wantNotif) {
      emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "task_status", taskId: "b7e2c1d90", taskType: "local_bash", status: "completed", description: "npm run build -- --watch" } }));
    }
    if (p > 0 && chance(0.35)) emit({ type: "queue-operation", operation: "enqueue", timestamp: iso(t), sessionId: sid, content: pick(["also update the changelog", "and run the linter after"]) });
    if (p > 0 && chance(0.2)) emit({ type: "queue-operation", operation: "remove", reason: "absorbed_mid_turn", timestamp: iso(t), sessionId: sid });
    if (origin === "human" && S.i % 8 === 6 && p === 1) origin = "peer";

    const promptStart = t;
    // Changes to files Claude touched: most are Claude's own shell commands (sed -i / prettier), the rest genuine outside edits.
    for (const tp of touchUps.splice(0)) {
      if (tp.shell) {
        const bid = `toolu_${hex(20)}`;
        assistant([{ type: "tool_use", id: bid, name: "Bash", input: { command: `npx prettier --write ${tp.path}` } }]);
        toolResult(bid, "Bash", { text: "formatted 1 file" });
      } else t += int(200_000, 900_000); // you typed it a few minutes later: no Claude shell command within 120 s
      emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "edited_text_file", filename: tp.path, snippet: "(edited)", rereadEntry: { timestamp: t, contentHash: hex(16), contentLength: int(200, 4000) } } }));
    }
    if (S.i % 2 === 0 && origin === "human") emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "hook_additional_context", hookName: "UserPromptSubmit", hookEvent: "UserPromptSubmit", hookKinds: ["PluginHookText memory-guard@acme-plugins"], content: [BOILER.repeat(3)] } }));
    userRow({ promptId, origin, permissionMode: mode, entrypoint: "cli", message: { role: "user", content: text } });
    if (origin === "human" || origin === "peer") history.push({ display: text, pastedContents: {}, timestamp: t, project: cwd, ...(chance(0.7) ? { sessionId: sid } : {}) });
    t += int(600, 3000);

    // Background shell start (once per bg session) in prompt 0/1.
    if (FEAT.bg.has(S.i) && p === 1) {
      const toolId = `toolu_${hex(20)}`;
      assistant([{ type: "tool_use", id: toolId, name: "Bash", input: { command: "npm run build -- --watch", run_in_background: true } }]);
      toolResult(toolId, "Bash", { text: "Started background task b7e2c1d90" });
      emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "task_status", taskId: "b7e2c1d90", taskType: "local_bash", status: "running", description: "npm run build -- --watch" } }));
      emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "task_status", taskId: `a${hex(8)}`, taskType: "local_agent", status: S.i === 11 ? "failed" : "running", description: "Explore: search for deprecated API usage" } }));
    }
    if (FEAT.skills.has(S.i) && p === 1) {
      const sk = pick(["code-review", "simplify", "feature-dev:feature-dev", "engineering:testing-strategy", "usage-report"]);
      simpleTool("Skill", { skill: sk }, `Launching skill: ${sk}`);
    }
    if (FEAT.artifacts.has(S.i) && p === 1) {
      const slug = uuid(), shortId = hex(10);
      const toolId = `toolu_${hex(20)}`;
      assistant([{ type: "tool_use", id: toolId, name: "mcp__claude-artifacts__publish_version", input: { title: `${proj.name} weekly report`, content: `<!DOCTYPE html><html><head><title>${proj.name} weekly report</title><style>body{font-family:sans-serif}</style></head><body><h1>Report</h1><p>Spend for ${proj.name} this week: cache hit rate improved, subagent cost fell &amp; compaction count stayed flat.</p><ul><li>Dashboard refresh</li><li>Cost reconciliation notes</li></ul><script>window.__demo = true;</script></body></html>` } }]);
      toolResult(toolId, "mcp__claude-artifacts__publish_version", { text: JSON.stringify({ slug, version: "v1", url: `https://artifacts.example.com/artifact/${shortId}` }) });
      const t2 = `toolu_${hex(20)}`;
      assistant([{ type: "tool_use", id: t2, name: "mcp__claude-artifacts__edit_version", input: { slug, base_version: "v1", edits: [{ old_text: "Report", new_text: "Weekly report" }, { old_text: "Dashboard refresh", new_text: "Dashboard refresh and anomaly review" }] } }]);
      toolResult(t2, "mcp__claude-artifacts__edit_version", { text: JSON.stringify({ slug, version: "v2", url: `https://artifacts.example.com/artifact/${shortId}` }) });
      // publish_files pointing at real files on disk (under the demo dir), so artifact search can index their text.
      const slug2 = uuid(), shortId2 = hex(10), t3 = `toolu_${hex(20)}`;
      const siteDir = join(dirname(OUT), "artifact-files", `${proj.name}-${S.i}`);
      write(join("..", "artifact-files", `${proj.name}-${S.i}`, "index.html"), `<!DOCTYPE html><html><body><h1>${proj.name} cost explorer</h1><p>Interactive breakdown of cache reads, subagent share and idle compactions.</p><script>console.log("demo")</script></body></html>`);
      write(join("..", "artifact-files", `${proj.name}-${S.i}`, "notes.md"), `# ${proj.name} notes\n\nFollow up on thinking-drop rebuilds and the unused skill listing.\n`);
      assistant([{ type: "tool_use", id: t3, name: "mcp__claude-artifacts__publish_files", input: { slug: slug2, mode: "replace", files: [{ as: "index.html", path: join(siteDir, "index.html") }, { as: "notes.md", path: join(siteDir, "notes.md") }] } }]);
      toolResult(t3, "mcp__claude-artifacts__publish_files", { text: JSON.stringify({ slug: slug2, version: "v1", url: `https://artifacts.example.com/artifact/${shortId2}` }) });
    }
    if (FEAT.subagents.has(S.i) && p === 0 || (FEAT.subagents.has(S.i) && p === 3 && chance(0.6))) {
      const mism = FEAT.mismatchAgent.has(S.i) && p === 0;
      const kinds = [
        { type: "Explore", description: "Find all usages of the pagination helper", requested: "haiku", actual: "claude-haiku-5-5" },
        { type: "general-purpose", description: "Investigate failing test output", requested: "sonnet", actual: "claude-sonnet-5-5" },
        { type: "code-reviewer", description: "Review the staged diff for bugs", requested: "inherit", actual: model },
      ];
      const spec = mism ? { type: "Explore", description: "Map the checkout module dependencies", requested: "haiku", actual: "claude-sonnet-5-5" }
        : S.i === 14 ? { type: "general-purpose", description: "Summarize the open TODOs", actual: "claude-sonnet-5-5", finished: false } : pick(kinds);
      subagentRun(promptId, spec);
    }
    if (S.i === 7 && p === 1) {
      const toolId = `toolu_${hex(20)}`;
      assistant([{ type: "tool_use", id: toolId, name: "Bash", input: { command: "npm run e2e" } }]);
      toolResult(toolId, "Bash", { text: "Command timed out", error: true, extraRow: { toolUseResult: { stdout: "", stderr: "", timedOutAfterMs: 120000 } } });
    }
    if (S.i === 12 && p === 2) {
      const toolId = `toolu_${hex(20)}`;
      assistant([{ type: "tool_use", id: toolId, name: "Bash", input: { command: "npm test -- --verbose" } }]);
      toolResult(toolId, "Bash", { text: "Output too large; saved to file", extraRow: { toolUseResult: { stdout: "...", stderr: "", persistedOutputPath: `${HOME}/.claude/tool-results/${hex(8)}.txt` } } });
    }
    if (S.i === 16 && p === 2) {
      const rejId = `toolu_${hex(20)}`;
      assistant([{ type: "tool_use", id: rejId, name: "Bash", input: { command: "rm -rf build" } }]);
      userRow({ toolDenialKind: "user_rejected", permissionDecision: { decision: "reject", source: "user" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: rejId, content: "The user doesn't want to proceed with this tool use.", is_error: true }] } });
      errCount++;
    }

    const forced = forcedEdits[p] ?? [];
    for (const fe of forced) editStep(promptId, fe);
    const steps = int(2, 5);
    for (let k = 0; k < steps; k++) {
      const r = rnd();
      if (r < 0.26) editStep(promptId);
      else if (r < 0.6) simpleTool("Read", { file_path: `${cwd}/${pick(proj.files)}` }, "1\timport x from 'y';\n2\t// ...");
      else if (r < 0.78) simpleTool("Grep", { pattern: pick(["TODO", "fetchOrders", "useState", "def train"]), path: cwd }, "src/lib/api.ts:12: match");
      else {
        const [cmd, out] = pick(BASH);
        const failing = chance(0.08);
        simpleTool("Bash", { command: cmd, description: "Run command" }, failing ? "Exit code 1\n1 test failed" : out, { error: failing, extraRow: { toolUseResult: { stdout: failing ? "" : out, stderr: failing ? "1 test failed" : "" } } });
      }
      if (chance(0.3)) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: chance(0.1) ? "hook_non_blocking_error" : "hook_success", hookEvent: "PostToolUse", durationMs: int(30, 900), exitCode: 0 } }));
    }

    // Context-limit / API error notices
    if (FEAT.limit.has(S.i) && p === nPrompts - 1) {
      emit({ type: "assistant", uuid: uid(), ...base({}), timestamp: iso(t), isApiErrorMessage: true, message: { id: `msg_${hex(12)}`, model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "You've hit your session limit - resets 5pm" }], usage: { input_tokens: 0, output_tokens: 0 } } });
      t += 2000;
    }
    if (FEAT.apiError.has(S.i) && p === 2) {
      emit({ type: "assistant", uuid: uid(), ...base({}), timestamp: iso(t), isApiErrorMessage: true, message: { id: `msg_${hex(12)}`, model: "<synthetic>", role: "assistant", content: [{ type: "text", text: "API Error: Connection reset" }], usage: { input_tokens: 0, output_tokens: 0 } } });
      t += 2000;
    }

    // Compactions after specific prompts
    const compactHere = p === Math.floor(nPrompts / 2) + (S.i === 17 ? 0 : 1);
    const doAuto = FEAT.compactAuto.has(S.i) && compactHere, doManual = FEAT.compactManual.has(S.i) && (S.i === 17 ? p === nPrompts - 2 : compactHere);
    for (const trigger of [doAuto && "auto", doManual && "manual"]) {
      if (!trigger) continue;
      ctx = Math.max(ctx, int(140_000, 185_000));
      const pre = ctx, post = int(9000, 16000);
      emit({ type: "system", subtype: "compact_boundary", timestamp: iso(t), sessionId: sid, ...base({}), content: "Conversation compacted", compactMetadata: { trigger, preTokens: pre, postTokens: post, durationMs: int(6000, 30000) } });
      t += 15000; parent = null;
      emit(base({ type: "user", uuid: uid(), timestamp: iso(t), isCompactSummary: true, message: { role: "user", content: "This session is being continued from a previous conversation. Summary: ..." } }));
      if (FEAT.compactIdle.has(S.i) && trigger === "manual") emit({ type: "system", subtype: "informational", timestamp: iso(t), sessionId: sid, content: "Compacted while idle to save context" });
      for (let f = 0; f < int(1, 4); f++) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "file", content: { file: { content: BOILER.repeat(int(3, 12)) } } } }));
      if (chance(0.5)) emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "compact_file_reference" } }));
      emit(base({ type: "attachment", timestamp: iso(t), attachment: { type: "instructions", reason: "compaction", files: [{ path: `${cwd}/CLAUDE.md`, type: "Project", content: BOILER.repeat(Math.round(claudeMdChars / BOILER.length)) }] } }));
      ctx = post; forceRebuild = true;
      // Next assistant turn rebuilds the cache from scratch.
      t += 4000;
    }

    // Final answer
    assistant([{ type: "text", text: "Done. I made the changes and the checks pass." }]);
    emit({ type: "system", subtype: "turn_duration", timestamp: iso(t), sessionId: sid, durationMs: t - promptStart });
    if (chance(0.5)) emit({ type: "system", subtype: "stop_hook_summary", timestamp: iso(t), sessionId: sid, hookCount: 1, hookErrors: chance(0.1) ? ["exit 1"] : [] });
    t += S.live ? int(8_000, 30_000) : int(30_000, 25 * 60_000);

    if (FEAT.resume.has(S.i) && p === Math.floor(nPrompts / 2)) {
      flushCost(driftPlan);
      t += 3 * 3600_000; // resumed later
      seg.start = t - 2000;
    }
    if (FEAT.crash.has(S.i) && p === nPrompts - 3) { flushCost(driftPlan); S.crashed = true; }
  }
  if (!S.crashed) flushCost(driftPlan);

  const endT = t;
  write(`projects/${proj.key}/${sid}.jsonl`, jsonl(lines));
  for (const [rel, c] of subFiles) write(rel, c);
  const spent = Object.values(sessionCostByModel).reduce((a, b) => a + b, 0);
  return { sid, proj, start: S.start, end: endT, turnCount, toolCount, errCount, linesAdded, linesRemoved, files: filesModified.size, cost: spent, title, i: S.i };
}

for (const S of sessions) {
  const info = genSession(S);
  allSessionInfo.push(info);
  if (info.end > NOW - 15_000) console.warn(`warning: session ${info.i} ends in the future by ${Math.round((info.end - NOW) / 60000)} min`);
}

// ── history.jsonl ────────────────────────────────────────────────────────────
history.push({ display: "/usage-report", pastedContents: {}, timestamp: NOW - 2 * DAY, project: PROJECTS[0].cwd });
history.push({ display: "/clear", pastedContents: {}, timestamp: NOW - 5 * DAY, project: PROJECTS[1].cwd });
history.sort((a, b) => a.timestamp - b.timestamp);
write("history.jsonl", jsonl(history));

// ── sessions registry ────────────────────────────────────────────────────────
const live = sessions[N - 1];
write("sessions/1.json", { pid: 1, sessionId: live.id, cwd: live.proj.cwd, startedAt: live.start, updatedAt: NOW - 20_000, statusUpdatedAt: NOW - 20_000, status: "busy", kind: "interactive", entrypoint: "cli", version: VERSION });
const ended = allSessionInfo[allSessionInfo.length - 3];
write("sessions/999991.json", { pid: 999991, sessionId: ended.sid, cwd: ended.proj.cwd, startedAt: ended.start, updatedAt: ended.end, statusUpdatedAt: ended.end, status: "idle", kind: "interactive", entrypoint: "cli", version: VERSION });

// ── stats-cache.json (older days than the JSONL window + overlap) ────────────
const dailyActivity = [], dailyModelTokens = [];
let totalSess = 0, totalMsgs = 0;
for (let d = 150; d >= 0; d--) {
  const date = new Date(NOW - d * DAY).toISOString().slice(0, 10);
  const dow = new Date(NOW - d * DAY).getUTCDay();
  const agg = dayAgg.get(date);
  if (d <= 30) {
    if (!agg) continue;
    dailyActivity.push({ date, messageCount: agg.msgs, sessionCount: agg.sess.size, toolCallCount: Math.round(agg.msgs * 0.6) });
    dailyModelTokens.push({ date, tokensByModel: Object.fromEntries(Object.entries(agg.tok).map(([m, n]) => [m, Math.round(n * 1.05)])) });
    totalSess += agg.sess.size; totalMsgs += agg.msgs;
    continue;
  }
  if ((dow === 0 || dow === 6) && !chance(0.1)) continue;
  if (chance(0.18)) continue;
  const sess = int(1, 4), msgs = int(40, 320);
  dailyActivity.push({ date, messageCount: msgs, sessionCount: sess, toolCallCount: Math.round(msgs * 0.55) });
  dailyModelTokens.push({ date, tokensByModel: { "claude-opus-5-5": int(60_000, 900_000), "claude-sonnet-5-5": int(40_000, 700_000), ...(chance(0.4) ? { "claude-haiku-5-5": int(10_000, 200_000) } : {}) } });
  totalSess += sess; totalMsgs += msgs;
}
write("stats-cache.json", { version: 2, lastComputedDate: new Date(NOW - DAY).toISOString().slice(0, 10), firstSessionDate: dailyActivity[0].date, totalSessions: totalSess, totalMessages: totalMsgs, dailyActivity, dailyModelTokens });

// ── usage-data: facets + session-meta ────────────────────────────────────────
const OUTCOMES = ["fully_achieved", "fully_achieved", "mostly_achieved", "partially_achieved", "mostly_achieved", "not_achieved"];
const FRICTION = [{}, { wrong_approach: 1 }, {}, { tool_error: 2, slow_response: 1 }, { misunderstood_request: 1 }, { context_limit: 1, tool_error: 1 }];
const done = allSessionInfo.filter((s) => s.i !== N - 1);
const scored = [1, 4, 7, 11, 15, 19].map((k) => done[Math.min(k, done.length - 1)]);
scored.forEach((s, k) => {
  write(`usage-data/facets/${s.sid}.json`, {
    session_id: s.sid, underlying_goal: s.title, goal_categories: { [pick(["feature_work", "bug_fix", "refactor", "documentation"])]: 1 }, outcome: OUTCOMES[k],
    user_satisfaction_counts: { [pick(["satisfied", "happy", "neutral"])]: int(1, 3) }, claude_helpfulness: pick(["very_helpful", "helpful", "helpful", "somewhat_helpful"]),
    session_type: pick(["single_task", "iterative_refinement", "exploration"]), friction_counts: FRICTION[k],
    friction_detail: Object.keys(FRICTION[k]).length ? "A command failed once and the approach needed adjusting before the change landed." : "",
    primary_success: pick(["multi_file_changes", "correct_code_edits", "good_debugging"]), brief_summary: `${s.title}.`,
  });
});
[...scored, ...done.filter((s) => !scored.includes(s)).slice(0, 6)].forEach((s) => {
  write(`usage-data/session-meta/${s.sid}.json`, {
    session_id: s.sid, project_path: s.proj.cwd, start_time: iso(s.start), duration_minutes: Math.max(5, Math.round((s.end - s.start) / 60000)),
    user_message_count: int(4, 14), assistant_message_count: s.turnCount, tool_counts: { Edit: int(3, 15), Read: int(4, 20), Bash: int(2, 10), Grep: int(1, 8) },
    languages: s.proj.name === "ml-pipeline" ? { Python: 6 } : s.proj.name === "docs-site" ? { Markdown: 5 } : { TypeScript: 7, CSS: 1 },
    git_commits: int(0, 3), git_pushes: int(0, 1), files_modified: Math.max(1, s.files), lines_added: s.linesAdded, lines_removed: s.linesRemoved,
    tool_errors: s.errCount, user_interruptions: int(0, 2), first_prompt: s.title, uses_task_agent: chance(0.5), uses_mcp: chance(0.3), uses_web_search: chance(0.15), uses_web_fetch: chance(0.1),
  });
});

// ── jobs ─────────────────────────────────────────────────────────────────────
[["job-weekly-audit", "weekly-dependency-audit", "0 9 * * 1", "idle", true], ["job-nightly-report", "nightly-cost-report", "0 2 * * *", "idle", true], ["job-cleanup", "stale-branch-cleanup", "0 6 * * 5", "paused", false]].forEach(([id, name, cron, state, enabled], k) => {
  write(`jobs/${id}/state.json`, { name, schedule: cron, state, enabled, backend: "cloud", createdAt: iso(NOW - (40 + k * 9) * DAY), updatedAt: iso(NOW - (k + 1) * DAY), sessionId: sessions[3 + k].id });
  write(`jobs/${id}/timeline.jsonl`, jsonl(Array.from({ length: 5 + k }, (_, j) => ({ at: iso(NOW - (j + k + 1) * 7 * DAY), event: "fired" }))));
});

// ── plans ────────────────────────────────────────────────────────────────────
write("plans/add-orders-pagination.md", `# Add pagination to the orders endpoint\n\n## Context\nThe orders endpoint returns every row, which is slow for large accounts.\n\n## Steps\n- [x] Add \`limit\` and \`cursor\` query parameters\n- [x] Update the SQL query to use keyset pagination\n- [x] Return \`nextCursor\` in the response body\n- [ ] Update the web client to request pages lazily\n- [ ] Add integration tests for the last page edge case\n\n## Verification\nRun \`npm test\` and load the orders page with 10k rows.\n`);
write("plans/refunds-endpoint.md", `# Refunds endpoint\n\n## Approach\nPartial refunds are stored as negative ledger entries linked to the original charge.\n\n| Step | Owner | Status |\n|------|-------|--------|\n| Schema migration | backend | done |\n| Route + validation | backend | in progress |\n\n## Tasks\n- [x] Write migration \`0042_add_refunds.sql\`\n- [ ] Implement \`POST /refunds\`\n- [ ] Idempotency keys for refund requests\n- [ ] Document the endpoint\n`);
write("plans/training-loop-early-stopping.md", `# Early stopping for the training loop\n\n1. Track validation loss each epoch.\n2. Stop when it has not improved for \`patience\` epochs.\n3. Restore the best checkpoint.\n\n\`\`\`python\nif val_loss < best:\n    best, wait = val_loss, 0\nelse:\n    wait += 1\n\`\`\`\n\n- [x] Add config options\n- [x] Implement the stopping rule\n- [ ] Plot validation curves\n`);

// ── memory ───────────────────────────────────────────────────────────────────
const MEM = {
  "acme-web": [["test-conventions", "Test conventions", "feedback", "Run unit tests with npm test before committing; prefer component tests over snapshots."], ["design-tokens", "Design tokens", "reference", "Colors and spacing live in src/styles/theme.css; see [[test-conventions]] for visual checks."], ["checkout-redesign", "Checkout redesign", "project", "The checkout redesign ships behind a feature flag until the end of the month."]],
  "payments-api": [["money-handling", "Money handling", "feedback", "Always store amounts as integer minor units, never floats."], ["on-call-notes", "On-call notes", "reference", "Billing alerts page the backend rotation; runbook is in the docs site. See [[missing-runbook]]."], ["owner-profile", "Team context", "user", "Works mainly on backend services; prefers concise explanations."]],
  "ml-pipeline": [["experiment-tracking", "Experiment tracking", "reference", "Runs are logged under the baseline experiment name with the config hash."], ["data-snapshots", "Data snapshots", "project", "Training uses the monthly snapshot; do not refresh mid-experiment."]],
  "docs-site": [["style-guide", "Docs style guide", "feedback", "Use second person, short sentences, and a runnable example per page."]],
};
for (const p of PROJECTS) {
  const mems = MEM[p.name];
  mems.forEach(([slug, name, type, body], k) => write(`projects/${p.key}/memory/${slug}.md`, `---\nname: ${name}\ndescription: ${body.slice(0, 70)}\ntype: ${type}\n---\n\n${body}\n`));
  // Index lists all but the last memory for projects with 3+ entries (the last stays unindexed).
  const indexed = mems.length >= 3 ? mems.slice(0, -1) : mems;
  write(`projects/${p.key}/memory/MEMORY.md`, indexed.map(([slug, name, , body]) => `- [${name}](${slug}.md) - ${body.slice(0, 60)}`).join("\n") + "\n");
}

// ── file-history (tiny backups, for the thrash session) ──────────────────────
for (const s of allSessionInfo.filter((x) => x.i === THRASH || x.i === 2 || x.i === 10)) {
  for (let v = 1; v <= 3; v++) write(`file-history/${s.sid}/${hex(16)}@v${v}`, `// backup ${v}\n`);
}

console.log(`demo data written to ${OUT}`);
console.log(`  sessions: ${sessions.length}, turns: ${totalTurns}, computed cost: $${totalCost.toFixed(2)}`);
