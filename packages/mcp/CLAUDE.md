# packages/mcp

stdio MCP server `usage-analyzer` (`src/index.ts` creates the `McpServer` and calls `registerTools`). All 23 tools are registered in `src/tools.ts` inside `registerTools(server)` and read data via `@claude-analyzer/analyzer`.

## Tool definition pattern
Each tool is a `server.registerTool("get_xxx", { description, inputSchema: { ...zod fields with .describe() } }, async (args) => ...)` block. Handlers call `getResult()` (cached analysis; `refresh_cache` forces a rescan), filter by project / `days` (`cutoffDate`), and return a single `{ content: [{ type: "text", text }] }` string.

## Adding a tool
1. Put the computation in `packages/analyzer/src` (builder function exported from `index.ts`), not in the MCP layer.
2. Register it in `src/tools.ts` with a clear `description` that says what it answers and its params; reuse the `project`/`days` param style of existing tools.
3. Add a case to `test/tools.test.ts`.
4. Add the tool to the list in the root `CLAUDE.md` (and the tool count in the architecture block) and to README.md.
5. `npm run build:mcp`, then reconnect with `/mcp` in Claude Code; a running server will not see the new tool until reloaded.

## Output conventions
- Plain text/markdown, compact: headline totals first, then ranked tables or bullet lists, truncated to a top-N.
- Costs as `$x.xx` and tokens abbreviated (K/M), using the helpers at the top of `tools.ts` (`fmtTokens`, `fmtPct`, `distroLines`); keep units consistent across tools.
- Never dump raw prompt or file content; show ids, titles and truncated snippets only.

## Tests
`npm test -w packages/mcp` (builds then `vitest run --coverage`).
