# skin-agent

**Terminal market intelligence for CS2 items. Grounded in live evidence.**

![version](https://img.shields.io/badge/version-0.1.0-3b82f6?style=flat-square)
![node](https://img.shields.io/badge/Node-%3E%3D22.19-4c8cbf?style=flat-square)
![interface](https://img.shields.io/badge/interface-CLI%20%2F%20TUI-5b6b82?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-4f5b66?style=flat-square)

**English** · [简体中文](README-zh.md) · [Docs](packages/skin-agent/docs/index.md) · [Skills](packages/skin-agent/docs/skills.md) · [Configuration](packages/skin-agent/docs/configuration.md)

`skin-agent` (CLI command: `skin`) is a terminal conversational assistant for the Counter-Strike 2 item market, derived from [Pi Agent](https://github.com/earendil-works/pi). It preserves Pi's terminal UX, multi-provider models, streaming, native sessions, compaction, and Skills / MCP / extension ecosystem, while removing built-in shell, code-execution, and file-editing tools to focus on CS2 pricing, public Steam inventories, comparisons, portfolio analysis, and web fact-checking.

> Built and installed from source (not published to npm). Primarily verified on **Windows + PowerShell + Node.js 22.19+**; macOS and Linux can build from source and run via `npm start` (local packaging currently checks Windows native helpers).

## ✨ Capabilities

- **Deterministic Item Identity**: Resolves Chinese names, English names, and common aliases via a local static index into exact `market_hash_name` keys (preserving wear, StatTrak, Souvenir, phase, and paint-seed constraints).
- **Multi-Market Quotes & History**: Queries live quotes, bounded bulk lists, price history (daily / hourly / 10-minute UTC buckets), Doppler phase / pattern seed / Fade variants, and Steam orderbooks across BUFF, YouPin, Steam, Skinport, and CSFloat.
- **Public Steam Inventory & Aliases**: Fetches public CS2 inventory pages (`appid=730`, `contextid=2`) by SteamID64, numeric profile URL, or saved alias—preserving exterior, exact float strings, paint seeds, sticker summaries, and inspect link metadata without login.
- **Comparisons & Portfolio Analysis**: Computes returns, mean deviation, range position, volatility, and drawdowns; compares 2–10 items side by side; values fixed holdings by positive bids, estimates after-fee proceeds, and backtests hypothetical fixed-quantity USD drawdowns.
- **On-Demand Analysis Skills**: Ships 6 built-in English domain skills (`item-selection`, `variant-evaluation`, `market-analysis`, `event-research`, `trade-decision`, `portfolio-analysis`) loaded on demand according to the question.
- **Web Fact-Checking**: Uses DeepSeek `search` and `fetch` to verify CS2 updates, tournaments, roster moves, and community claims, keeping official sources, reporting, and rumors distinct.

In-scope topics also include CS2 news/esports and `skin` usage or configuration help; unrelated coding or general writing requests are briefly declined by the system prompt.

## 🚀 Installation & Quick Start

Prerequisites: Git, Node.js **22.19+**, and npm (Windows Terminal recommended on Windows).

### Windows Global Install

```powershell
git clone https://github.com/Sw0rdddd/skin-agent.git
cd skin-agent
npm ci --ignore-scripts
npm run hydrate:model-data
npm run build:offline
powershell -NoProfile -File scripts/install-skin.ps1 -SkipBuild
skin
```

- `npm run hydrate:model-data` fetches upstream model catalog metadata only and makes no paid LLM calls.
- `scripts/install-skin.ps1` checks for `skin` command conflicts, packages and installs the local build globally, and verifies `skin --version` in a fresh PowerShell process.

### Updating from Source

```powershell
git pull
npm ci --ignore-scripts
npm run hydrate:model-data
npm run build:offline
powershell -NoProfile -File scripts/install-skin.ps1 -SkipBuild
skin --continue
```

Exit any running `skin` process before updating. To run without global installation (or on macOS / Linux), build the workspace and start directly from the repository root:

```bash
npm start
```

## 🔑 Models & Search Credentials

### Chat Models

Run `/login` inside `skin` to configure model credentials, then `/model` to switch models. Standard provider environment variables such as `DEEPSEEK_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, and `OPENROUTER_API_KEY` are also supported.

Custom OpenAI- or Anthropic-compatible endpoints can be configured in `~/.skin/agent/models.json` using Pi's native schema (see [Models Documentation](packages/skin-agent/docs/models.md)).

### DeepSeek Web Search Key

Web retrieval (`search` / `fetch`) is configured separately from chat models. Inside the interactive terminal, run:

```text
/deepseek-api
```

Enter your DeepSeek API key in the masked prompt (`Enter` to save, `Esc` to cancel; do not pass keys as command arguments). Run `/deepseek-api remove` to delete the stored key.

Resolution order: stored key in `~/.skin/agent/auth.json` → `DEEPSEEK_SEARCH_API_KEY` → `DEEPSEEK_API_KEY`. Saving a key performs no network check; live queries are billed under your DeepSeek account.

## 💬 Example Prompts

```text
Check AK-47 | Redline (Field-Tested) quotes on YouPin only
Analyze AK-47 | Inheritance (Factory New) with current quotes and 90-day history
Compare Nightmare Case and Kilowatt Case over the last 90 days
Save SteamID 76561198000000000 as main and inspect its CS2 inventory
Check recent official CS2 updates and assess potential market impact with sources
I hold 20 Nightmare Cases at 10 CNY unit cost; analyze portfolio PnL and 90-day drawdown on YouPin bids
```

### Data & Accounting Boundaries

- **Direct API Queries & Bounded Memory**: Every new market, history, profile, inventory, and web query hits the live API directly—no persistent market database is written, and failed requests never fall back to stale cache. Raw evidence stays in bounded process memory for detail paging and indicator recomputation only (default TTL: 1800s) and is discarded on exit.
- **Strict Separation**: Platforms, currencies, `sourceTime`, `fetchedAt`, and UTC daily history buckets remain strictly separate. Historical CNY is never reconstructed with today's FX rate, and Steam wallet funds are never merged with cash.
- **Portfolio Semantics**: Current valuation uses positive bids without substituting asks. Portfolio history is a hypothetical fixed-quantity daily USD series over the common covered window—missing observations are never interpolated.
- **Steam Inventory Scope**: Fetches one public page at a time (`appid=730`, `contextid=2`). Custom `/id/` URLs, private inventories, login cookies, acquisition costs, and independent float/sticker appraisals are not supported.

### Fee Reference

Verified against official public pages on **2026-10-21** (defer to live checkout pages and newer announcements). Net portfolio estimates exclude withdrawal fees, taxes, and slippage:

| Platform | Selling / Market Fee | Withdrawal & Source |
| --- | --- | --- |
| BUFF | **1.5%** selling fee (reduced from 2.5% per 2026-04-14 notice) | 1% withdrawal fee; [Official Notice](https://buff.163.com/s/news-detail_share.html?article_type=1&from_app=0&article_id=87397&comment_type=211) |
| YouPin | **0%** item trading fee | 1% withdrawal (min 2 CNY, rounded up); [Fee Schedule](https://h5.youpin898.com/pc/chargeStandard.html) |
| Steam | **5%** Steam fee + **10%** CS2 fee (computed on seller proceeds with min fees & rounding) | Non-withdrawable wallet balance; [Steam FAQ](https://help.steampowered.com/en/faqs/view/61f0-72b7-9a18-c70b) |

Pass `sellFeeRates` to `analyze_portfolio` as decimal fractions of gross proceeds (e.g. `0.015` for 1.5%) to override defaults.

## ⌨️ Commands & Shortcuts

| Command / Key | Purpose |
| --- | --- |
| `/login`, `/model` | Configure model credentials and switch models |
| `/new`, `/resume`, `/session` | Start, resume, or inspect sessions |
| `/tree`, `/fork`, `/compact` | Navigate branches, fork a session, compact context |
| `/skin-settings` | Show active market-query limits and config path |
| `/deepseek-api` | Set or remove the standalone web search API key |
| `/skill:<name>` | Explicitly invoke a skill (e.g. `/skill:event-research`) |
| `/mcp`, `/reload` | Manage MCP servers, reload config and resources |
| `skin --continue` / `--no-session` | Resume latest session / run ephemeral session |
| `Esc` / `Ctrl+C` / `Ctrl+O` | Abort generation / clear input (press twice to exit) / toggle tool output |

## ⚙️ Configuration & Extensions

Global configuration, credentials, and sessions live under `~/.skin/agent/` (isolated from Pi's `~/.pi/`), overridable via `SKIN_AGENT_DIR` and `SKIN_AGENT_SESSION_DIR`. Project-level `.skin/` configuration follows Pi's trust controls.

Key files:

- `settings.json` — model defaults, skills, extensions, prompt templates, themes, and compaction
- `models.json` — custom compatible model providers and definitions
- `mcp.json` — MCP servers (`tool_search` on-demand discovery by default; stdio / HTTP / OAuth supported)
- `skin.json` — default markets, throttling, and in-memory evidence budget (`/reload` to apply)
- `steam-accounts.json` — user-saved Steam alias-to-SteamID64 mappings

Example `skin.json` (omitted fields fall back to defaults):

```json
{
  "defaultMarkets": ["buff", "youpin", "steam"],
  "historyDays": 90,
  "cacheMiB": 256,
  "evidenceTtlSeconds": 1800,
  "concurrency": 5,
  "requestIntervalMs": 250,
  "timeoutMs": 30000,
  "searchResultLimit": 5,
  "webContentChars": 12000
}
```

For full guides on configuration, Skills, MCP, extensions, and prompt templates, see the [Agent Configuration Docs](packages/skin-agent/docs/index.md) (in Chinese).

## 🧰 Domain Tools & Architecture

Domain logic lives in `packages/skin-agent/src/skin/` with **17 built-in tools**:

- **Identity & Metadata**: `search_items`, `get_item_profile`
- **Market Data & Depth**: `get_current_quotes`, `get_bulk_quotes`, `get_price_history`, `get_market_overview`, `get_variant_quotes`, `get_steam_orderbook`
- **Analysis & Diagnostics**: `analyze_market_data`, `compare_items`, `analyze_portfolio`, `get_data_details`, `get_source_status`
- **Public Steam Inventory**: `manage_steam_accounts`, `get_steam_inventory`
- **Web Evidence**: `search`, `fetch`

Six workspace packages (`telemetry`, `tui`, `mcp`, `ai`, `agent`, `skin-agent`) provide the runtime foundation. Built-in skills live in `packages/skin-agent/resources/skills/`.

## 🧪 Development & Verification

```powershell
npm run check          # Format, pinned deps, runtime deps, imports, entry graphs, install-lock, tsc
npm run test:skin      # Business tools, sessions, portfolio, data quality, config & Steam tests
npm run test:scripts   # Maintained script tests
npm run build:offline  # Offline build of all workspaces and static assets
npm run package:skin   # Build local distribution bundle (.artifacts/skin)
npm run test:package   # Verify packaged extensions, skills, templates, MCP & RPC boundaries
```

- Offline tests use faux providers and injected HTTP fixtures without calling paid APIs; they do not substitute for live model or API verification.
- `npm run names:update` refreshes the static bilingual item name index and `npm run smoke:online` runs a lightweight live market check (both require network access).
- Avoid running all workspace tests during routine checks, as some upstream tests access live APIs when credentials are present in the environment.

## 🛡️ Security, Data Sources & Disclaimer

- **Execution Boundary**: `skin` runs locally with your OS user permissions and is not a security sandbox. Built-in coding and file tools are removed, but user-installed extensions or MCP servers retain their declared capabilities—only load trusted code and dependencies.
- **Credentials & Privacy**: API keys (`auth.json`, `mcp-auth.json`), native sessions (`sessions/`), and `steam-accounts.json` are stored in your local profile directory. Never commit them or paste raw credentials, full logs, or personal holdings into public issues.
- **Third-Party Data Sources**: Live quotes and history depend on the [OpenSkin API](https://api.openskin.dev), public inventories depend on Steam Community endpoints, and web search/fetch depends on the DeepSeek API. Availability, rate limits, and data accuracy depend on upstream providers.
- **Disclaimer**: This is an independent open-source project not affiliated with Valve, Steam, BUFF, YouPin, CSFloat, Skinport, OpenSkin, or DeepSeek. Market data and analysis outputs are for informational purposes only and do not constitute investment or trading advice.

## 📄 Attribution & License

- Derived from [Pi Agent](https://github.com/earendil-works/pi) (MIT License).
- Static CS2 item names sourced from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT License).
- Pinned upstream revisions are recorded in [UPSTREAM.json](UPSTREAM.json); see [LICENSE](LICENSE) for full license terms.
