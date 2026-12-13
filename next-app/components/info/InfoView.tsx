import { readFileSync } from "fs";
import { join } from "path";
import { renderMarkdown } from "@/lib/markdown";
import { PageHeader, Card, tableStyles as t } from "@/components/ui";
import prose from "@/components/plans/Prose.module.css";
import { Glossary, type GlossaryTerm } from "./Glossary";
import s from "./InfoView.module.css";

const ROOT = join(process.cwd(), "..");
const read = (f: string) => { try { return readFileSync(join(ROOT, f), "utf-8"); } catch { return ""; } };

const SOURCES: Array<[string, string]> = [
  ["~/.claude/projects/*/*.jsonl", "Sessions, turns, prompts, cost"],
  ["~/.claude/history.jsonl", "Prompt history search"],
  ["~/.claude/stats-cache.json", "Long-term daily history"],
  ["~/.claude/sessions/<pid>.json", "Live sessions registry"],
  ["~/.claude/usage-data/facets/", "Session quality, friction"],
  ["~/.claude/jobs/*/state.json", "Scheduled jobs"],
  ["~/.claude/projects/*/memory/*.md", "Auto-memory overview"],
  ["~/.claude/plans/*.md", "Plans"],
];

const GROUPS: Array<[string, string[]]> = [
  ["Spend", ["get_usage_summary", "get_project_breakdown", "get_spend_trend", "get_model_breakdown", "get_cost_reconciliation"]],
  ["Sessions", ["get_session_list", "get_session_detail", "get_active_sessions", "get_session_quality"]],
  ["Context & Memory", ["get_compaction_stats", "get_context_limit_stats", "get_memory_overview"]],
  ["Agents & Automation", ["get_subagent_analytics", "get_skill_analytics", "get_background_tasks"]],
  ["Time & Activity", ["get_efficiency_insights", "get_long_term_history", "get_api_request_stats"]],
  ["Quality & Output", ["get_productivity_roi", "get_code_churn", "get_artifact_analytics"]],
  ["Find & maintenance", ["search_prompt_history", "refresh_cache"]],
];

function parseTools(md: string): string[] {
  const sec = md.split(/^### Available MCP tools\s*$/m)[1]?.split(/^#{1,3} /m)[0] ?? "";
  return [...sec.matchAll(/^- `([a-z_]+)`/gm)].map((m) => m[1]!);
}

function parseGlossary(md: string): GlossaryTerm[] {
  const sec = md.split(/^## Glossary\s*$/m)[1]?.split(/^## /m)[0] ?? "";
  const out: GlossaryTerm[] = [];
  for (const line of sec.split("\n")) {
    const m = /^- \*\*(.+?)\*\*:\s*(.+)$/.exec(line);
    if (m) out.push({ term: m[1]!, text: m[2]!.replace(/[`*]/g, ""), html: renderMarkdown(m[2]!) });
  }
  return out.sort((a, b) => a.term.localeCompare(b.term));
}

export function InfoView() {
  const claudeMd = read("CLAUDE.md");
  const readme = read("README.md");
  const tools = parseTools(claudeMd);
  const known = new Set(GROUPS.flatMap(([, g]) => g));
  const groups = GROUPS.map(([name, g]) => [name, g.filter((x) => !tools.length || tools.includes(x))] as const);
  const extra = tools.filter((x) => !known.has(x));
  const terms = parseGlossary(claudeMd);

  return (
    <>
      <PageHeader title="About & help" subtitle="How the app works, where data comes from, and the MCP tools it exposes" range={false} projectFilter={false} />
      <div className={s.stack}>
        <Card title="What this app does">
          <p className={s.lede}>
            Claude Code Usage Analyzer reads the session logs Claude Code already writes on your machine and turns them into token, cost and quality views per session, per prompt and per project. Nothing leaves your computer: logs are parsed into a local SQLite cache (<code className={s.code}>~/.claude-analyzer/cache.db</code>), and only files whose mtime or size changed are re-read on refresh.
          </p>
        </Card>
        <Card title="Data sources" subtitle="Read-only. Paths are read from your home directory." flush>
          <div className={s.tableWrap}>
            <table className={t.table}>
              <thead><tr><th scope="col">Source path</th><th scope="col">Feeds</th></tr></thead>
              <tbody>{SOURCES.map(([p, f]) => <tr key={p}><td><code className={s.code}>{p}</code></td><td className={s.src}>{f}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
        <Card title="MCP server" subtitle={<>Registered as <code className={s.code}>usage-analyzer</code> over stdio · {tools.length || "23"} tools, grouped by the page they feed.</>}>
          <div className={s.groups}>
            {[...groups, ...(extra.length ? [["Other", extra] as const] : [])].map(([name, g]) => g.length > 0 && (
              <div key={name}>
                <div className={s.groupName}>{name}</div>
                <div className={s.chips}>{g.map((x) => <span key={x} className={s.chip}>{x}</span>)}</div>
              </div>
            ))}
          </div>
        </Card>
        <Card title="Glossary" subtitle="Terms used across the app, from the project CLAUDE.md.">
          {terms.length ? <Glossary terms={terms} /> : <p className={s.note}>No glossary found in CLAUDE.md.</p>}
        </Card>
        <Card title="README">
          <div className={`${prose.prose} ${s.reading}`} dangerouslySetInnerHTML={{ __html: readme ? renderMarkdown(readme) : "<p>README not found.</p>" }} />
        </Card>
      </div>
    </>
  );
}
