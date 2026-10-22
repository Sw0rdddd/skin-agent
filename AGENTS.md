# skin-agent Development Instructions

skin-agent is a private Counter-Strike market assistant derived from Pi Agent. The executable and brand are `skin`. Preserve upstream licenses and pinned provenance in `UPSTREAM.json`; do not rename CS2, CSFloat, third-party packages or official URLs.

## Project Layout

- `packages/skin-agent/src/skin/`: business tools, prompts, market data, indicators, bounded cache, search and credentials.
- `packages/skin-agent/src/core/` and `src/modes/`: native authentication, sessions, compaction and terminal infrastructure.
- Six retained workspaces provide runtime dependencies. Preserve standard Skills, MCP, extensions, prompt templates, themes and their configuration/trust controls; the code-execution sandbox is removed.
- `docs/`: current Chinese documentation. `reference/`: historical text reports, not production scripts.
- `scripts/`: maintained build, checks, names, profile migration and local packaging. Do not restore upstream npm publishing, issue bots or release automation.

## Working Rules

- Communicate in Chinese. Keep prompts, tool descriptions, identifiers and developer instructions in English; write user documentation in Chinese.
- Use UTF-8 and prefer PowerShell on Windows. Search with `rg`.
- Read affected files and dependencies before broad edits or cleanup. Preserve unrelated changes and functioning native infrastructure.
- Validate resolved absolute paths before recursive deletion or moving. Do not traverse reparse points.
- Prefer focused, simple code. Avoid `any`, dynamic imports and unnecessary compatibility aliases. Resolve skin-agent resources through `src/config.ts`; use configurable keybindings.
- Keep registry dependencies pinned exactly. Review lock changes and lifecycle scripts; normally install with `--ignore-scripts`. Regenerate the skin-agent install lock when package metadata changes.
- Do not hand-edit generated model catalogs. Use the maintained hydration/generation commands.

## Product and Data

- Support item identity, quotes, history, variants, depth, comparisons, portfolio analysis, CS2 events/players/teams and skin operation/configuration help. Briefly decline unrelated tasks.
- Treat workflows and analytical dimensions as flexible guidance. Avoid fixed answer templates and artificial tool/request call caps.
- Prefer verified Chinese names for display and exact English market keys for queries. Do not invent identities or silently resolve ambiguous versions.
- Keep platforms, currencies, source/fetch times and UTC history buckets distinct. Do not invent observations or use today's FX rate to reconstruct historical CNY.
- Full market datasets remain in bounded process memory. Native sessions may retain necessary summaries and limited evidence. Do not add raw-data logs or a market database.
- Preserve multi-provider models, streaming, cancellation, sessions and compaction. Do not restore built-in shell/code/file editing tools or the code-execution sandbox. User-configured extensions and MCP servers retain their declared capabilities.
- Keep secrets out of output, tests and commits. Use fake credentials in tests. Profile migrations must preserve credentials and sessions and must not overwrite newer data.

## Validation

- Run `npm run check` after code changes and fix failures. It formats supported sources and checks dependencies, imports, entry graphs, install locks and TypeScript.
- Run `npm run test:skin` for business/session changes, `npm run test:scripts` for maintained scripts, and targeted tests for other components. Run every modified test.
- Do not run all workspace tests or use real paid model/search APIs incidentally. Use faux providers and injected HTTP fixtures. Do not claim simulated tests prove model behavior or live API availability.
- Hydrate model data when needed, then use `npm run build:offline`. Package with `npm run package:skin`; install with `scripts/install-skin.ps1` when authorized.
- For distribution changes, validate a fresh-checkout build and packaged resources, including native Windows clipboard helpers.

## Git and Publication

- Commit/push only when requested or included in an authorized publication task. Stage reviewed explicit paths, never `git add .` or `git add -A`.
- Never use destructive resets, `git clean -fd`, stash, force-push, or overwrite unrelated branches/remotes. Preserve upstream provenance.
- Publish repositories privately unless explicitly instructed otherwise. Verify visibility before and after pushing. A GitHub upload does not authorize npm publication.
- Exclude dependencies, generated builds, artifacts, profiles, environment files and secrets. Review staged files and lock changes before publishing.
- Keep root `docs/` and `reference/` local. Maintained configuration guides under `packages/skin-agent/docs/` are part of the source and distribution.
- Use concise English commit messages and retain validation hooks. Use `PI_ALLOW_LOCKFILE_CHANGE=1` only for reviewed, authorized lock changes.
