# Contributing

Thanks for helping improve Claude Code Usage Analyzer.

## Setup

```bash
npm install
npm run build   # analyzer -> mcp -> next-app
npm run dev     # app on http://localhost:3737, reads ~/.claude/projects (read-only)
npm run demo    # synthetic data, isolated cache, http://localhost:3738
```

Prefer `npm run demo` while developing UI so you never depend on (or leak) real logs.

## Tests

```bash
npm test -w packages/analyzer   # builds, then vitest run --coverage
npm test -w packages/mcp
npx vitest run next-app/test    # from the repo root
```

## Repo layout

| Path | What lives there |
| --- | --- |
| `packages/analyzer/` | JSONL parser, SQLite cache, analytics builders |
| `packages/mcp/` | MCP server (stdio, 26 tools) |
| `next-app/` | Next.js API routes and React UI |
| `scripts/demo/` | Synthetic data generator for `npm run demo` |
| `docs/` | Roadmap, design system, glossary, UX audit |

Each package has its own `CLAUDE.md` with conventions. Put computation in the analyzer package; keep the MCP and UI layers thin.

## Adding an MCP tool

Follow the checklist in [packages/mcp/CLAUDE.md](packages/mcp/CLAUDE.md): builder in the analyzer, registration in `packages/mcp/src/tools.ts`, a test in `packages/mcp/test/tools.test.ts`, and updates to the tool list in `CLAUDE.md` and `README.md`.

## UI and design

Use the Ledger design system: tokens in `next-app/app/globals.css`, components in `next-app/components/ui`, rules in [docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md). Avoid hardcoded colors and sizes.

## Privacy rule

Never commit real user data: no session logs, prompt text, project names, paths, emails, cache databases or account ids. Screenshots must come from `npm run demo`. Parsers must tolerate missing fields, since Claude Code log formats are undocumented and change between versions.

## Pull requests

- Keep PRs small and focused; describe the problem and how you checked it.
- Add or update tests for analyzer and MCP changes.
- Make sure the tests above pass.
- Do not commit build artifacts such as `next-app/tsconfig.tsbuildinfo`.
- For larger features, open an issue first. Roadmap and status live in [docs/ROADMAP.md](docs/ROADMAP.md).
