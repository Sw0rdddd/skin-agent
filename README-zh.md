# skin-agent

**面向 CS2 饰品市场的终端智能助手，立足实时多源证据。**

![version](https://img.shields.io/badge/version-0.1.0-3b82f6?style=flat-square)
![node](https://img.shields.io/badge/Node-%3E%3D22.19-4c8cbf?style=flat-square)
![interface](https://img.shields.io/badge/interface-CLI%20%2F%20TUI-5b6b82?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-4f5b66?style=flat-square)

[English](README.md) · **简体中文** · [配置文档](packages/skin-agent/docs/index.md) · [内置技能](packages/skin-agent/docs/skills.md) · [配置说明](packages/skin-agent/docs/configuration.md)

`skin-agent`（命令行入口：`skin`）是基于 [Pi Agent](https://github.com/earendil-works/pi) 二次开发的 CS2 饰品市场终端对话助手。保留其终端交互、多模型接入、流式输出、原生会话、上下文压缩以及 Skills / MCP / 扩展体系，移除内置代码执行与文件编辑沙箱，专注饰品行情查询、Steam 公开库存、多品比较、持仓组合分析与联网取证。

> 本项目目前从源码构建使用，不发布到 npm。主要验证环境为 **Windows + PowerShell + Node.js 22.19+**；macOS / Linux 可在源码目录构建后通过 `npm start` 运行（本地打包校验当前面向 Windows）。

## ✨ 核心能力

- **饰品身份解析**：支持中文名、英文名与俗称检索，结合本地静态名称索引匹配完整 `market_hash_name`（保留磨损、StatTrak、纪念品、阶段与种子约束），优先展示已核验的中文名。
- **多平台行情与历史**：查询 BUFF、悠悠（YouPin）、Steam、Skinport、CSFloat 的实时报价、批量列表报价、历史价格走势（日/小时/10分钟 UTC 分桶）、多普勒阶段 / 图案种子 / 渐变（Fade）变体报价及 Steam 买卖盘口。
- **Steam 公开库存与账号别名**：支持按 SteamID64、数字主页链接或已保存别名分页读取公开 CS2 库存（含磨损等级、精确浮点字符串、图案种子、贴纸摘要与检视链接元数据），跨会话管理本地账号别名，无需登录。
- **多品比较与持仓组合**：计算涨跌幅、均值偏离、区间分位、波动率与回撤；支持 2–10 件商品横向比较；按正买价估值、估算扣出售费净值并计算固定持仓历史回撤。
- **内置按需分析 Skills**：内置 6 个英文领域技能（`item-selection`、`variant-evaluation`、`market-analysis`、`event-research`、`trade-decision`、`portfolio-analysis`），由 Agent 按问题复杂度按需加载。
- **联网事实核验**：通过 DeepSeek `search` / `fetch` 核验官方更新、赛事、选手转会与社区讨论，明确区分官方来源、报道与传闻。

程序同时支持 CS2 赛事新闻与 `skin` 自身的使用/配置问答；通用编程、写作等无关任务会按系统提示词简短拒绝。

## 🚀 安装与启动

前置要求：Git、Node.js **22.19+** 与 npm（Windows 推荐使用 Windows Terminal）。

### Windows 全局安装

```powershell
git clone https://github.com/Sw0rdddd/skin-agent.git
cd skin-agent
npm ci --ignore-scripts
npm run hydrate:model-data
npm run build:offline
powershell -NoProfile -File scripts/install-skin.ps1 -SkipBuild
skin
```

- `npm run hydrate:model-data` 仅下载上游模型目录元数据，不调用付费模型接口。
- `scripts/install-skin.ps1` 会检查 `skin` 命令冲突、完成本地打包与全局安装，并在新 PowerShell 进程中验证 `skin --version`。

### 源码更新

```powershell
git pull
npm ci --ignore-scripts
npm run hydrate:model-data
npm run build:offline
powershell -NoProfile -File scripts/install-skin.ps1 -SkipBuild
skin --continue
```

更新前请退出旧的 `skin` 进程。无需全局安装时（或在 macOS / Linux 使用时），构建完成后可直接在仓库根目录运行：

```bash
npm start
```

## 🔑 模型与联网密钥

### 对话模型

启动 `skin` 后运行 `/login` 配置模型授权，再用 `/model` 切换模型。也支持常见供应商环境变量，例如 `DEEPSEEK_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`OPENROUTER_API_KEY`。

自定义 OpenAI / Anthropic 兼容端点可在 `~/.skin/agent/models.json` 中配置，字段沿用 Pi 原生格式，详见 [模型配置文档](packages/skin-agent/docs/models.md)。

### 联网搜索密钥

联网检索（`search` / `fetch`）独立于对话模型。在交互终端中单独输入：

```text
/deepseek-api
```

随后在星号隐藏输入框中填写 DeepSeek API Key，按 Enter 保存、Esc 取消（不要将密钥直接跟在命令后）。使用 `/deepseek-api remove` 可删除已保存的联网密钥。

密钥读取优先级：`~/.skin/agent/auth.json` 独立保存值 → `DEEPSEEK_SEARCH_API_KEY` → `DEEPSEEK_API_KEY`。保存操作不会触发远程校验请求；实际联网调用按 DeepSeek 账户规则计费。

## 💬 使用示例

```text
查 AK 红线久经，只看悠悠
综合分析 AK-47 | 传承（崭新出厂），看当前报价和近90天走势
比较梦魇箱和千瓦箱最近90天走势
记住这个 SteamID 76561198000000000，叫主号，并查看主号库存
查近期官方更新，分析对这些饰品可能的影响，并给出来源
我有梦魇箱20个，单位总成本10元，按悠悠买价分析组合盈亏和近90天回撤
```

### 口径与边界说明

- **数据直连与证据引用**：每次新的行情、历史、动态资料、库存与网页查询都会直接请求对应 API，不落盘行情数据库，也不在请求失败时用旧缓存替代。本轮原始证据仅保存在有界内存中用于详情分页与指标重算（默认有效期 1800 秒），进程退出后即释放。
- **平台与币种隔离**：各平台报价、币种、来源时间（`sourceTime`）、获取时间（`fetchedAt`）与 UTC 历史日桶严格分开，不用当日汇率反推历史人民币价格，不将 Steam 钱包余额与现金混算。
- **持仓组合口径**：当前估值默认按正买价计算，缺买价时不以卖价替代；组合历史为“固定当前数量”的每日 USD 假设回溯，仅统计各商品共同覆盖区间，不填补缺失观测，也不等同于真实账户收益曲线。
- **Steam 库存口径**：每次仅拉取公开库存单页（`appid=730`、`contextid=2`），不支持 `/id/` 自定义链接、不登录、不访问私密库存，不含购入成本，也不对特殊磨损或贴纸组合做独立估价。

### 手续费参考

以下规则于 **2026-10-21** 核对自公开官方页面，实际以平台最新公告及成交页为准。组合净值估算默认不含提现费、税费与滑点：

| 平台 | 出售 / 市场费用 | 提现与来源 |
| --- | --- | --- |
| BUFF | 出售费 **1.5%**（2026-04-14 公告由 2.5% 下调） | 提现另收 1%；[官方公告](https://buff.163.com/s/news-detail_share.html?article_type=1&from_app=0&article_id=87397&comment_type=211) |
| 悠悠 | 饰品交易费 **0%** | 提现 1%，最低 2 元，按元向上取整；[收费标准](https://h5.youpin898.com/pc/chargeStandard.html) |
| Steam | 平台费 **5%** + CS2 游戏费 **10%**（基于卖家所得计算，受最低收费与取整影响） | 余额不可提现；[官方 FAQ](https://help.steampowered.com/en/faqs/view/61f0-72b7-9a18-c70b) |

调用 `analyze_portfolio` 时可通过 `sellFeeRates` 传入小数费率覆盖默认值（例如 `0.015` 表示按毛出售金额计 1.5%）。

## ⌨️ 常用命令与快捷键

| 命令 / 快捷键 | 用途 |
| --- | --- |
| `/login`、`/model` | 配置模型授权、切换模型 |
| `/new`、`/resume`、`/session` | 新建、恢复、查看会话 |
| `/tree`、`/fork`、`/compact` | 浏览会话分支、创建分支、压缩上下文 |
| `/skin-settings` | 查看当前行情节流与内存配置 |
| `/deepseek-api` | 配置或移除独立联网搜索密钥 |
| `/skill:<名称>` | 显式调用指定技能（如 `/skill:event-research`） |
| `/mcp`、`/reload` | 管理 MCP 服务、重载配置与资源 |
| `skin --continue` / `--no-session` | 继续最近会话 / 启动临时会话（不落盘） |
| `Esc` / `Ctrl+C` / `Ctrl+O` | 中断生成 / 清空输入（连按退出）/ 展开或折叠工具结果 |

## ⚙️ 配置与扩展

配置、凭证与会话默认保存在 `~/.skin/agent/`（不会读取原 Pi 配置），可通过 `SKIN_AGENT_DIR` 与 `SKIN_AGENT_SESSION_DIR` 覆盖路径。项目级配置目录为 `.skin/`，沿用 Pi 信任机制。

常见配置文件：

- `settings.json`：模型默认值、Skills、扩展、模板、主题与压缩设置
- `models.json`：自定义模型供应商与端点
- `mcp.json`：MCP 服务配置（默认按需 `tool_search`，支持 stdio / HTTP / OAuth）
- `skin.json`：行情查询节流、默认平台与内存证据预算（修改后 `/reload` 生效）
- `steam-accounts.json`：用户明确保存的 Steam 账号别名与 SteamID64 映射

`skin.json` 示例（未填写字段使用默认值）：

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

完整配置、Skills、MCP、扩展与提示词模板指南见 [Agent 配置文档](packages/skin-agent/docs/index.md)。

## 🧰 业务工具与源码结构

核心业务代码位于 `packages/skin-agent/src/skin/`，内置 **17 个领域工具**：

- **身份与资料**：`search_items`、`get_item_profile`
- **行情与盘口**：`get_current_quotes`、`get_bulk_quotes`、`get_price_history`、`get_market_overview`、`get_variant_quotes`、`get_steam_orderbook`
- **分析与诊断**：`analyze_market_data`、`compare_items`、`analyze_portfolio`、`get_data_details`、`get_source_status`
- **Steam 公开库存**：`manage_steam_accounts`、`get_steam_inventory`
- **网页取证**：`search`、`fetch`

六个工作区包（`telemetry`、`tui`、`mcp`、`ai`、`agent`、`skin-agent`）共同构成运行时基础。内置 Skills 位于 `packages/skin-agent/resources/skills/`。

## 🧪 开发与验证

```powershell
npm run check          # 格式、固定依赖、运行时依赖、导入路径、入口图、install-lock 与 TypeScript 检查
npm run test:skin      # 业务工具、会话、组合、数据质量、配置与 Steam 库存测试
npm run test:scripts   # 维护脚本测试
npm run build:offline  # 离线构建全部工作区并准备静态资源
npm run package:skin   # 生成本地分发包（.artifacts/skin）
npm run test:package   # 在隔离目录验证打包产物的扩展、技能、模板、MCP 与 RPC 边界
```

- 离线测试均使用模拟模型与注入 HTTP 夹具，不触发真实付费接口；离线测试不代表真实模型行为或线上接口实时可用性。
- `npm run names:update` 用于更新静态中英文饰品名称索引，`npm run smoke:online` 用于低频核对公开行情接口，两者均需要联网。
- 请勿在常规检查中直接运行全部工作区测试，部分上游测试会在检测到环境变量凭证时访问真实 API。

## 🛡️ 安全、数据源与免责声明

- **本地运行边界**：`skin` 以当前操作系统用户权限在本地运行，本身不是安全沙箱。内置编程与文件编辑工具已移除，但用户自行安装的第三方扩展或 MCP 服务仍按其声明拥有对应能力，请仅加载可信代码与依赖。
- **凭证与隐私保护**：API 密钥（`auth.json`、`mcp-auth.json`）、本地会话记录（`sessions/`）和 `steam-accounts.json` 均保存在用户配置目录，请勿提交到版本库或在公开 Issue 中贴出完整会话、密钥或个人持仓。
- **第三方数据源**：实时行情与历史数据依赖 [OpenSkin API](https://api.openskin.dev)，公开库存依赖 Steam 社区接口，联网检索依赖 DeepSeek API。接口可用性、限流策略及数据精度取决于对应上游服务。
- **免责声明**：本项目为独立开源工具，与 Valve、Steam、BUFF、悠悠有品、CSFloat、Skinport、OpenSkin 及 DeepSeek 无官方隶属关系。所有行情整理与分析结论仅供参考，不构成任何投资或交易建议。

## 📄 致谢与开源协议

- 运行时基础来自 [Pi Agent](https://github.com/earendil-works/pi)（MIT License）。
- 静态饰品名称数据来自 [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API)（MIT License）。
- 上游固定提交与来源信息记录于 [UPSTREAM.json](UPSTREAM.json)，许可证见 [LICENSE](LICENSE)。
