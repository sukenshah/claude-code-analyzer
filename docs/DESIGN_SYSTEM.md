# Design system: Ledger

The UI follows direction A "Ledger" (roadmap 4.2/4.3): light by default with a dark override, a grouped left
sidebar, KPI cards up top, then a 12-column grid of cards. This file is the contract for migrating pages.

- Tokens: `next-app/app/globals.css` (top of file)
- Components: `next-app/components/ui/` (import from `@/components/ui`)
- Hooks: `next-app/hooks/useFilters.ts`, `useRefresh.ts`, `useProjects.ts`, `useSessions.ts`
- Reference implementation: `next-app/components/Overview.tsx`

## Rules

1. **No hex, rgb or named colours in components.** Use `var(--token)`. Charts too (SVG: set colours via
   `style={{ fill: "var(--m1)" }}` or a CSS module class; presentation attributes do not resolve `var()` everywhere).
2. **One CSS module per component** (`Foo.tsx` + `Foo.module.css`). Do not add classes to `globals.css`; it holds
   tokens, resets and the few legacy rules still used by `LongTermHistory` and `ConfigBanner` (marked in the file).
3. **Numbers are tabular** (`font-variant-numeric: tabular-nums`) and right-aligned in tables (`numeric` column).
4. **Minimum text size is 12px** (`--fs-xs`). No 9–11px labels. Body 14px.
5. **Spacing and radius from tokens** (`--sp-*`, `--radius*`), not ad-hoc px where a token fits.
6. **Hour/weekday data is a Heatmap**, never two bar charts.
7. **Every data card handles loading, empty and error**: `Skeleton` while loading, `EmptyState` when empty or failed.
8. Inline `style` only for data-driven values (bar widths, grid spans), never for colour or typography.
9. Use a page header subtitle or card meta for caveats ("UTC", "all time", "n=3"); show small samples honestly.

## Tokens

Light values are the default on `:root`; `[data-theme="dark"]` overrides the colour tokens.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | #F6F7F9 | #0E1116 | page background |
| `--surface` | #FFFFFF | #161A21 | cards, sidebar |
| `--surface2` | #F3F4F6 | #1E232B | tracks, hover rows, neutral badges |
| `--border` | #E5E7EB | #2A303A | 1px borders, dividers |
| `--text` | #111827 | #E6E8EB | primary text, values |
| `--text2` | #374151 | #C4C9D1 | secondary text, nav items, labels in rows |
| `--muted` | #6B7280 | #9AA3AF | captions, meta, KPI labels |
| `--accent` | #1D4ED8 | #60A5FA | links, active nav/tab, primary button |
| `--accent-soft` | #EFF4FF | #172236 | active backgrounds, sparkline area |
| `--accent-2` | #93C5FD | #1E3A5F | secondary accent fills |
| `--on-accent` | #FFFFFF | #0E1116 | text on `--accent` |
| `--warn` / `--warn-soft` | #B45309 / #FFFBEB | #FBBF24 / #2A2212 | drift, thresholds crossed |
| `--bad` / `--bad-soft` | #B91C1C / #FEF2F2 | #F87171 / #2A1515 | limit hits, failures |
| `--good` / `--good-soft` | #166534 / #DCFCE7 | #4ADE80 / #12261A | live/busy, success |

**Heat ramp** (sequential, zero → most): `--h0 --h1 --h2 --h3 --h4`
(light #F3F4F6 #DBEAFE #93C5FD #3B82F6 #1D4ED8; dark #1B2028 #1E3A5F #1D4ED8 #3B82F6 #93C5FD).
`--h0` is reserved for zero.

**Categorical (models)**: `--m1` opus, `--m2` sonnet, `--m3` fable, `--m4` haiku, `--m5` other/unknown.
Use `modelColor(modelId)` from `ShareBar` rather than picking by hand. For non-model categories use m1..m5 in order.

**Type**: font `--font` (Inter via `next/font`, exposed as `--font-inter`, falls back to system-ui), `--mono`.
Scale: `--fs-xs` 12 (labels, captions), `--fs-sm` 13 (secondary, KPI sub), `--fs-md` 14 (body, tables),
`--fs-lg` 15 (card h2), `--fs-xl` 22 (page h1), `--fs-kpi` 28 (KPI value).
Weights `--fw-regular` 400, `--fw-medium` 500, `--fw-semibold` 600, `--fw-bold` 700.

**Spacing**: `--sp-1` 4, `--sp-2` 8, `--sp-3` 12, `--sp-4` 16 (grid gap), `--sp-5` 20 (card padding), `--sp-6` 24, `--sp-8` 32.

**Radius**: `--radius-sm` 6, `--radius` 8 (controls), `--radius-lg` 10 (cards), `--radius-pill` 999.

**Legacy aliases** (old pages only, do not use in new code): `--bg2`→surface, `--bg3`→surface2,
`--text1`→text, `--text-muted`→muted, `--green`→good, `--red`→bad, `--orange`/`--yellow`→warn, `--purple`→m3.
Note `--text2` keeps its name but is now the darker secondary text, not the old muted grey.

**Theme**: `<html data-theme="light|dark">`, persisted in `localStorage["claude-theme"]`, applied before paint by
the inline script in `app/layout.tsx`. `ThemeToggle` (in the sidebar) is the only writer.

## Page template

```
AppShell (root layout: sidebar + <main>)        ← already applied to every route
└── PageHeader  title · subtitle · [range] [project] [refresh]
    Tabs        (only if the page has sections; ?tab=)
    KpiRow      3–4 KpiCards answering "what should I look at first"
    Grid        12 columns, 16px gap
      Card span=8 …   Stack span=4 → Card, Card
    Card (full width tables)
```

```tsx
"use client";
import { PageHeader, Tabs, useActiveTab, KpiRow, KpiCard, Grid, Card, Skeleton, EmptyState, type TabDef } from "@/components/ui";
import { useFilters, withFilters } from "@/hooks/useFilters";
import { useApi } from "@/hooks/useRefresh";

const TABS: TabDef[] = [{ id: "overview", label: "Overview" }, { id: "cache", label: "Cache economics" }];

export default function SpendPage() {
  const f = useFilters();
  const tab = useActiveTab(TABS);
  const { data, error } = useApi<MyReport>(withFilters("/api/efficiency", f.query));
  return (
    <>
      <PageHeader title="Spend" subtitle="Where the money goes" />
      <Tabs tabs={TABS} aria-label="Spend sections" />
      {tab === "overview" && (
        <>
          <KpiRow>
            <KpiCard label="Total spend" value={data ? fmt(data.total) : <Skeleton width={120} height={30} />} sub="last 30 days" />
          </KpiRow>
          <Grid>
            <Card span={8} title="By model" meta="of $1,117">…</Card>
            <Card span={4} title="Top prompts">
              {error ? <EmptyState error title="Could not load">{error}</EmptyState> : …}
            </Card>
          </Grid>
        </>
      )}
    </>
  );
}
```

Pages are client components when they use the hooks. The root layout wraps pages in `<Suspense>`, which
`useSearchParams` (used by `useFilters`, `Tabs`) requires. Do not wrap pages in the legacy `.page` div.

## Components (`@/components/ui`)

### ScanSplash / ScanSpinner
`AppShell` mounts `ScanSplash`, which polls `/api/scan-status` until the first scan is ready (full-screen, fades out, then `notifyRefreshed`). `ScanSpinner` is the inline glyph + verb used by `RefreshControl` during a manual re-scan.

### AppShell
Applied once in `app/layout.tsx` via `ClientLayout`; pages never render it. Sidebar groups are `NAV_GROUPS` in
`AppShell.tsx` (Overview, Sessions; Analyse: Spend `/spend`, Context & Memory `/context`, Agents & Automation `/agents`,
Time & Activity `/time`, Quality & Output `/quality`; Find: Prompt history `/history`, Artifacts `/artifacts`, Plans `/plans`, Claude insights
`/insights`; Projects with cost from `/api/projects`; About & help `/info`; theme toggle). Active state comes from the
pathname; `also` lists extra prefixes (e.g. `/session/` marks Sessions). Add a route there when you add a page.

### PageHeader
`title`, `subtitle?`, `actions?` (extra controls placed first), `range = true`, `projectFilter = true`, `refresh = true`.
Turn off `range`/`projectFilter` when the page's data ignores them. Also exported: `RangeControl`, `ProjectSelect`.

### RefreshControl
"scanned N min ago" + Refresh (POST `/api/refresh`, then `notifyRefreshed()`), with a popover for the pricing plan
(`usePlan`, localStorage `claude-plan`) and auto-refresh interval (localStorage `claude-auto-refresh`). Rendered by PageHeader.

### Tabs / useActiveTab
`<Tabs tabs={[{ id, label, count? }]} param="tab" />` renders an underline strip of links that set `?tab=<id>` and keep
other params. `useActiveTab(tabs)` returns the active id (first tab when missing/unknown). Render panels yourself.

### Card, Grid, Stack, CardDivider
`Card`: `title?`, `subtitle?`, `meta?` (right side of the header: muted text, link or control), `span?` (1–12 inside `Grid`),
`flush?` (no padding), `as?`. `Grid`: 12 columns, collapses to one column under 1000px. `Stack span={4}`: several cards in
one grid column. `CardDivider`: rule between sections inside a card.

### KpiCard, KpiRow
`KpiCard`: `label`, `value` (pre-formatted string or a Skeleton), `sub?`, `tone?: "neutral" | "ok" | "warn" | "bad"`
(colours the value), `href?` (card becomes a link to the detail page), `title?`. `KpiRow` is an auto-fit row (min 200px).

```tsx
<KpiCard label="Context pressure" value="16 hits" tone="bad" sub="58 compactions · 43 idle" href="/context?tab=limits" />
```

### ShareBar, modelColor
`rows: { label, value, color?, key? }[]`, `total?` (default sum), `format?`, `showPct = true`. Label · bar · "value · pct".
`modelColor("claude-opus-5-5")` → `var(--m1)`.

### Heatmap, heatStep
`values[weekday 0=Sun..6=Sat][hour 0..23]` (the analyzer's `hourWeekday` layout), displayed Mon..Sun with hour ticks
00/06/12/18/23 and a less→more legend. `format?` for the value, `describe?(weekday, hour)` for extra title text,
`label` (accessible name), `note?` (footnote, e.g. "UTC"). Each cell has a title/aria-label with its value. Steps: 0 only
for zero, then quartiles of the max (`heatStep`).

### TrendSpark
`values: number[]`, `height = 64`, `label` (accessible), `captions?: [start, middle, end]`. Area sparkline in accent colours.

### DataTable, tableStyles
`columns: { key, header, numeric?, strong?, truncate?, width?, render(row, i) }[]`, `rows`, `rowKey`, `empty?`, `caption?`.
Numeric columns are right-aligned tabular. For hand-written tables use `tableStyles.table`, `.num`, `.strong`, `.muted`, `.truncate`.

### Badge
`tone?: "neutral" | "accent" | "good" | "warn" | "bad"`, `mono?` (ids, models, branches), `dot?` (status dot), `outline?`.

### EmptyState
`title`, children (why it's empty / how to fill it), `action?`, `compact?` (inside small cards), `error?` (alert styling).

### Skeleton
`width?`, `height?`, `lines?` (stacked text lines), `radius?`. Pulses; static under reduced motion.

### Prose
`<Prose html={renderMarkdown(md)} as="article" className? />` styles rendered markdown/HTML (plans, README, memory bodies):
headings, lists, code, tables, quotes. `html` must already be sanitised (`renderMarkdown`). Do not import `Prose.module.css` directly.

### SearchInput
`<SearchInput value onChange(value) placeholder? aria-label? className? />`: 36px search field with token colours and an accent focus ring.
Layout (margin-left:auto, width:100%) goes on `className` from the caller's module.

### Callout
`<Callout tone="info" | "warn" | "bad" | "good" title?>…</Callout>`: tinted note with a left rule (tips, small-sample banners).

### Segmented, ThemeToggle
`Segmented<V>`: `options: { value, label, ariaLabel? }[]`, `value`, `onChange`, `aria-label`, `size?: "md" | "small"`
(radio-group semantics). Used by the range control, auto-refresh and theme toggle.

## Hooks

- `useFilters()` → `{ days, project, setDays, setProject, query }`. URL params `days` (7, 30, absent = all) and `project`
  (project key). `withFilters("/api/x", query)` appends them. APIs that accept them today: `/api/efficiency`, `/api/skills`
  (analyzer `filterSessions` semantics: sessions whose last activity is in range, whole-session cost). Others ignore them;
  if a page cannot honour a filter, hide that control (`range={false}`) or say so in a subtitle.
- `useApi<T>(url)` → `{ data, error, loading }`; refetches on URL change and after a refresh. Keeps old data while reloading.
- `useRefreshKey()` → counter to put in custom fetch effects; `notifyRefreshed()` bumps it.
- `useProjects()` → shared, cached `/api/projects` list.
- `useAllSessions({ days, project })` → every session (from the per-project APIs), newest first; `promptCount(session)`.

## Migration checklist (per page)

1. Create/replace the route page; render `PageHeader` (+ `Tabs` if the mockup has them). Drop `Breadcrumb` and `.page`.
2. Rebuild cards with `Card`/`KpiCard`/`DataTable`/`ShareBar`/`Heatmap`; move styles into a CSS module beside the component.
3. Replace legacy variables (`--bg2`, `--green`, …) and any hex with tokens; check the page in both themes.
4. Loading → `Skeleton`, empty/error → `EmptyState`.
5. Wire `useFilters` where the API supports it; otherwise hide the control.
6. Update `NAV_GROUPS` if the route is new; keep old routes working (redirects live in `next.config.ts`).
