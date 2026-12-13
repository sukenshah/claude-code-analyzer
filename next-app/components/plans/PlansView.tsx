import { readdirSync, statSync, readFileSync } from "fs";
import { join } from "path";
import { homedir } from "os";
import Link from "next/link";
import { renderMarkdown } from "@/lib/markdown";
import { PageHeader, Card, EmptyState } from "@/components/ui";
import prose from "./Prose.module.css";
import s from "./PlansView.module.css";

interface PlanFile { name: string; size: number; mtime: Date }

const PLANS_DIR = join(homedir(), ".claude", "plans");

function listPlans(): PlanFile[] {
  try {
    return readdirSync(PLANS_DIR)
      .filter((f) => f.endsWith(".md"))
      .map((name) => {
        const st = statSync(join(PLANS_DIR, name));
        return { name, size: st.size, mtime: st.mtime };
      })
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());
  } catch { return []; }
}

const fmtDay = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;

/** Count markdown task-list items (`- [ ]` / `- [x]`) outside code fences. */
function taskProgress(raw: string): { done: number; total: number } {
  let done = 0, total = 0, fence = false;
  for (const line of raw.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const m = /^\s*[-*+]\s+\[([ xX])\]\s/.exec(line);
    if (m) { total++; if (m[1] !== " ") done++; }
  }
  return { done, total };
}

/** Two-pane plans view (server component): list on the left, rendered plan on the right. */
export function PlansView({ selected }: { selected?: string }) {
  const plans = listPlans();
  const safe = selected ? decodeURIComponent(selected).replace(/[^a-zA-Z0-9._-]/g, "") : undefined;
  const current = safe ? plans.find((p) => p.name === safe) : undefined;

  let html = "";
  let progress = { done: 0, total: 0 };
  if (safe) {
    try {
      const raw = readFileSync(join(PLANS_DIR, safe), "utf-8");
      html = renderMarkdown(raw);
      progress = taskProgress(raw);
    } catch { html = ""; }
  }
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <>
      <PageHeader title="Plans" subtitle={`Plan files written by Claude Code · ${plans.length} plan${plans.length === 1 ? "" : "s"}, newest first`} range={false} projectFilter={false} />
      <div className={s.layout}>
        <Card flush title="All plans" meta="~/.claude/plans" aria-label="Plan list">
          {plans.length === 0 ? (
            <EmptyState compact title="No plans yet">Plans appear here when Claude Code writes to ~/.claude/plans/.</EmptyState>
          ) : (
            <nav className={s.list} aria-label="Plans">
              {plans.map((p) => (
                <Link key={p.name} href={`/plans/${encodeURIComponent(p.name)}`} className={[s.item, p.name === safe && s.itemOn].filter(Boolean).join(" ")} aria-current={p.name === safe ? "page" : undefined}>
                  <div className={s.itemTitle}>{p.name.replace(/\.md$/, "")}</div>
                  <div className={s.itemMeta}><span>{fmtDay(p.mtime)}</span><span>·</span><span>{kb(p.size)}</span></div>
                </Link>
              ))}
            </nav>
          )}
        </Card>
        <div className={s.detail}>
          {!safe ? (
            <Card><EmptyState title="Select a plan">Pick a plan on the left to read it here.</EmptyState></Card>
          ) : !html ? (
            <Card><EmptyState error title="Plan not found">{safe} is not in ~/.claude/plans/.</EmptyState></Card>
          ) : (
            <>
              <Card>
                <div className={s.detailHead}>
                  <div>
                    <h2 className={s.planTitle}>{safe.replace(/\.md$/, "")}</h2>
                    {current && <div className={s.metaRow}><code>{safe}</code><span>Updated {fmtDay(current.mtime)}</span><span>·</span><span>{kb(current.size)}</span></div>}
                  </div>
                </div>
                {progress.total > 0 && (
                  <div className={s.progress}>
                    <span>{progress.done} / {progress.total} steps checked</span>
                    <div className={s.track} role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} aria-label="Plan checklist progress">
                      <div className={s.fill} style={{ width: `${pct}%` }} />
                    </div>
                    <span>{pct}%</span>
                  </div>
                )}
              </Card>
              <Card><article className={prose.prose} dangerouslySetInnerHTML={{ __html: html }} /></Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}
