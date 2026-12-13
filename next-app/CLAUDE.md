# next-app

Next.js (app router) UI + API routes, port 3737. Reads the analyzer in-process; no separate backend. Follow `docs/DESIGN_SYSTEM.md` ("Ledger") — read it before touching UI.

## UI rules
- Tokens only: colours/spacing come from `var(--token)` defined at the top of `app/globals.css`; no hex/rgb in components (charts too). Don't add classes to `globals.css`.
- One CSS module per component (`Foo.tsx` + `Foo.module.css`). Reusable primitives live in `components/ui` and are imported from `@/components/ui` (`PageHeader`, `Tabs`/`useActiveTab`, `KpiRow`/`KpiCard`, `Card`/`Grid`, `DataTable`, `EmptyState`, `Callout`, ...).
- Page template: `PageHeader` (+ range/project controls) -> `Tabs` -> `KpiRow` -> `Card` grid. Reference: `components/Overview.tsx`. Pages in `app/*/page.tsx` stay thin and render a component (e.g. `components/insights/SpendReport`).
- Sidebar groups are `NAV_GROUPS` in `components/ui/AppShell.tsx`; new pages must be added there.

## URL and data conventions
- State lives in the URL: `?tab=` (active tab), `days`, `project`. Read via `useFilters()` and build links with `withFilters(path, query)` (`hooks/useFilters.ts`) so filters carry across pages.
- Fetch with `useApi<T>(url)` (`hooks/useRefresh.ts`); it refetches when `useRefreshKey()` changes. Call `notifyRefreshed()` after anything that rescans. Efficiency-derived pages share `components/insights/useEfficiency.ts`.
- Other hooks: `useProjects`, `useSessions`, `usePlan`. Formatting helpers (`fmtCost`, `fmtTokens`) are in `lib/api.ts`.
- Always `encodeURIComponent` ids/keys put into hrefs or fetch URLs.

## Scan singleton
`lib/server/cache.ts` holds one scan state on `globalThis` (single in-flight promise shared by data APIs, refresh and `/api/scan-status`). The first-run `ScanSplash` polls `/api/scan-status` for `getScanProgress()`. Don't start independent `analyze()` calls from routes; go through this module.

## Security (never weaken)
- `proxy.ts` (Next 16's renamed middleware) rejects non-loopback `Host` headers on every route (DNS rebinding) and cross-site `Sec-Fetch-Site`/`Origin` on `/api/*`. Keep new routes behind it; don't widen `LOCAL_HOSTS`.
- Any markdown -> HTML goes through `renderMarkdown` (`lib/markdown.ts`, server-side, sanitised with DOMPurify); render with `Prose`. Never `dangerouslySetInnerHTML` raw strings.
- External links go through `safeHref` (`lib/url.ts`; allows http(s) only).
- Plans and memory routes read private files: keep path handling confined to their directories.

## Demo and builds
`npm run demo` (root) starts the app on :3738 with synthetic data, isolated cache, and `NEXT_DIST_DIR` set so it doesn't clobber the dev `.next`. Unit tests: `npx vitest run next-app/test` from the repo root. Don't commit `tsconfig.tsbuildinfo`.
