# skin-agent

面向 CS2 饰品的终端对话助手，启动命令为 `skin`。

**本项目基于 [Pi Agent](https://github.com/earendil-works/pi) 二次开发**，保留其终端交互、多模型接入、流式输出、原生会话与上下文压缩，增加饰品行情、网页取证和组合分析。上游固定版本与名称资源来源见 [UPSTREAM.json](UPSTREAM.json)，许可证见 [LICENSE](LICENSE)。

本仓库用于私有开发，不发布到 npm。`docs/` 和历史参考材料留在本地，不纳入 GitHub 提交；本 README 包含从源码安装所需的说明。

## 能做什么

- 中文名、英文名或俗称匹配完整饰品身份，优先展示已核验的中文名。
- 查询 BUFF、悠悠、Steam、Skinport、CSFloat 的报价、历史、特殊阶段/模板及 Steam 盘口，具体能力按数据源区分。
- 计算涨跌、均值偏离、区间位置、波动、回撤和数据覆盖；比较最多 10 件商品。
- 按数量和单位成本分析固定持仓：成本基准、买价估值、毛盈亏、扣出售费盈亏、组合历史回撤。
- 用 DeepSeek `search`、`fetch` 核验官方更新、社区讨论、比赛、选手表现、转会及重大消息。
- 根据证据给出买入、等待、持有或卖出的倾向。流程灵活，默认简洁，不规定固定评分、仓位或回答模板。

支持独立 CS2 新闻、赛事、选手及 skin 自身的使用和配置帮助；通用编程、写作等无关任务会按提示词简短拒绝。模型遵循程度仍取决于实际供应商，不以提示词代替程序级安全隔离。

## 安装与启动

主要验证环境为 Windows、PowerShell、Node.js **22.19+** 和 npm，建议使用 Windows Terminal。先安装 Git 和 GitHub CLI，并用有权限的账户登录私有仓库。

```powershell
gh repo clone Sw0rdddd/skin-agent
cd skin-agent
npm ci --ignore-scripts
npm run hydrate:model-data
npm run build:offline
powershell -NoProfile -File scripts/install-skin.ps1 -SkipBuild
skin
```

`hydrate:model-data` 下载上游模型目录数据，不调用付费对话模型；构建后即可本地使用。安装脚本检查命令冲突，安装本地打包产物并验证新 PowerShell 进程，不执行 npm 发布。

已安装后的源码更新：

```powershell
npm ci --ignore-scripts
npm run hydrate:model-data
npm run build:offline
powershell -NoProfile -File scripts/install-skin.ps1 -SkipBuild
skin --continue
```

更新后退出旧进程再启动。无需全局安装时，构建后可在项目目录运行 `npm start`。

## 模型和联网密钥

进入程序后用 `/login` 配置模型授权，再用 `/model` 选择模型。支持供应商环境变量，例如 `DEEPSEEK_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 和 `OPENROUTER_API_KEY`。

自定义兼容端点可在 `~/.skin/agent/models.json` 配置供应商、`baseUrl`、`api` 和模型列表；字段沿用 Pi 原生模型配置。密钥优先放环境变量，不放版本库。

联网搜索独立于对话模型。在程序中单独输入：

```text
/deepseek-api
```

随后在星号隐藏输入框中填入 DeepSeek API Key，Enter 保存，Esc 取消。不要把密钥直接跟在命令后。`/deepseek-api remove` 删除保存的联网密钥。

联网密钥优先级：独立保存值 → `DEEPSEEK_SEARCH_API_KEY` → `DEEPSEEK_API_KEY`。模型授权不被联网密钥覆盖。实际查询按 DeepSeek 账户规则计费，保存密钥不产生验证请求。

## 使用示例

```text
查 AK 红线久经，只看悠悠
综合分析 AK-47 | 传承（崭新出厂），看当前报价和近90天走势
比较梦魇箱和千瓦箱最近90天走势
查近期官方更新，分析对这些饰品可能的影响，并给出来源
我有梦魇箱20个，单位总成本10元，按悠悠买价分析组合盈亏和近90天回撤
```

名称存在磨损或特殊版本歧义时，需要确认候选。单纯查现价通常不搜索新闻；事件问题通常联网核验，趋势和买卖建议按相关性选择外部信息。官方原文优先，第三方报道、社区观点和传闻明确区分。

组合输入需要每项的完整商品、数量、单位总购入成本、成本币种和估值平台。当前估值默认使用买价，缺买价时不拿卖价替代。支持同一商品的多笔成本，按数量加权计算成本基准；不同币种及 Steam 钱包/现金分别汇总，不生成虚假的跨币种总盈亏。

组合历史是“当前数量始终不变”的假设回溯，使用各商品共同覆盖的每日 USD 价格相加后计算回撤，不平均单品回撤，不补齐缺失观测。它不是账户实际买卖记录、已实现盈亏或历史买价清仓收益；缺口可能低估实际波动和损失。

## 手续费口径

以下规则于 **2026-10-21** 从官方来源核对；最新成交页、账户优惠和新公告优先。工具的净值是估计值，默认不扣提现、税费和滑点，也不保证有足够买单承接全部数量。

| 平台 | 出售/市场费用 | 提现及来源 |
| --- | --- | --- |
| BUFF | 2026-04-14 公告将出售费从 2.5% 降为 **1.5%** | 提现另收 1%，旧余额可能有抵扣券；[官方公告](https://buff.163.com/s/news-detail_share.html?article_type=1&from_app=0&article_id=87397&comment_type=211) |
| 悠悠 | 公开收费页列明饰品交易费 **0%** | 提现 1%，最低 2 元，按元向上取整；[收费标准](https://h5.youpin898.com/pc/chargeStandard.html) |
| Steam | 平台费 **5%**、CS2 游戏费 **10%**，基于卖家所得计算，受最低收费和钱包取整影响 | 余额不可提现；[官方 FAQ](https://help.steampowered.com/en/faqs/view/61f0-72b7-9a18-c70b) |

Steam 含费报价不能简单乘 85% 得到卖家净收入；工具按 USD 最小单位估计，实际钱包币种及结算可能有差异。`analyze_portfolio.sellFeeRates` 可覆盖实际出售费率，例如 `0.015` 表示毛出售金额的 1.5%；显式 Steam 覆盖值也按该约定计算。

## 常用命令与交互

| 命令 | 用途 |
| --- | --- |
| `/login`、`/model` | 配置授权、切换模型 |
| `/new`、`/resume`、`/session` | 新建、恢复、查看会话 |
| `/tree`、`/fork` | 浏览分支、创建会话分支 |
| `/compact` | 压缩当前上下文 |
| `/skin-settings` | 查看行情设置与配置路径 |
| `/deepseek-api` | 配置独立联网密钥 |
| `skin --continue` | 继续最近会话 |
| `skin --no-session` | 临时会话，不保存原生会话文件 |
| `skin --help` | 查看 CLI 参数 |

Esc 中断；Ctrl+C 清空输入，连续按可退出。工具结果默认折叠，点击或 Ctrl+O 展开。Ctrl+V 通常由终端粘贴；Alt+V 可让程序读取剪贴板。工具状态及快捷键使用英文，行情明细使用中文，内部提示词、描述和协议统一英文。

## 配置和数据

配置、密钥、模型与会话位于 `~/.skin/agent/`，不读取原 Pi 配置。安装时会从旧 `~/.cs/agent/` 复制迁移到新目录，原目录保留；已有新目录不会被旧目录覆盖。旧行情配置和联网凭证标识会在目标目录迁移。

可用 `SKIN_AGENT_DIR`、`SKIN_AGENT_SESSION_DIR` 覆盖配置或会话位置。行情设置文件为 `skin.json`，例如：

```json
{
  "defaultMarkets": ["buff", "youpin", "steam"],
  "historyDays": 90,
  "cacheMiB": 256,
  "concurrency": 5,
  "requestIntervalMs": 250,
  "timeoutMs": 30000,
  "searchResultLimit": 5,
  "webContentChars": 12000
}
```

未填写的字段用默认值，修改后 `/reload`。每轮工具及 HTTP 请求不设次数上限；保留并发、间隔、超时、有限重试与 429 冷却控制。

完整行情只在内存缓存，按占用淘汰，不溢写磁盘；报价最多复用 5 分钟，历史最多 30 分钟。原生会话仍会保存对话、必要工具摘要、持仓参数和有限来源片段。退出后缓存消失，恢复会话需要明细时按原参数重查。仓库排除个人配置、环境文件、会话、构建目录和安装包。

## Skills、MCP 与扩展

保留常规 Agent 配置：`~/.skin/agent/skills/`、`extensions/`、`prompts/`，以及 `mcp.json`。可信项目也可使用 `.skin/` 下的配置。

- `skin --skill <路径>` 临时加载技能；用 `load_skill` 读取已配置技能及其目录内的文本资料，支持 `/skill:名称` 显式调用。
- `/mcp` 管理服务；默认用 `tool_search` 按需发现工具，也可配置 `exposure: "direct"`。保留 stdio、HTTP、OAuth 和资源读取。
- `skin config` 管理包资源；保留 `skin install`、`skin remove`、`skin list`、`--extension`、`--prompt-template` 和 `/reload`。
- 项目配置沿用信任机制；内置业务工具不阻止用户配置的 MCP 或扩展工具。

详细示例见 [Agent 配置文档](packages/skin-agent/docs/index.md)。移除内置编程工具不会限制用户主动安装的第三方服务能力。

## 工具和源码

16 个业务工具：

- 名称与资料：`translate_item_name`、`search_items`、`get_item_profile`。
- 行情：`get_current_quotes`、`get_price_history`、`get_market_overview`、`get_variant_quotes`、`get_steam_orderbook`。
- 分析与展示：`analyze_market_data`、`compare_items`、`analyze_portfolio`、`get_data_details`、`get_source_status`、`render_result`。
- 网页证据：`search`、`fetch`。

业务代码和系统提示词位于 `packages/skin-agent/src/skin/`，其中 `prompt.ts` 管领域原则，`tools.ts` 管工具描述，`fees.ts` 管费用参考，`portfolio.ts` 管组合计算。六个工作区保留运行时基础依赖。内置 shell、文件读写、编辑、目录搜索工具与代码沙箱已删除；保留 Skills、MCP、扩展和提示词模板配置。用户配置的第三方工具按其声明提供能力。

```powershell
npm run check
npm run test:skin
npm run test:scripts
npm run build:offline
npm run package:skin
npm run test:package
```

业务测试使用模拟模型和注入 HTTP 数据，不调用真实付费 API。现有验证包括 64 项业务与配置测试、69 项 MCP/工具发现测试、20 项脚本测试。`test:package` 在隔离目录验证安装包的扩展、技能、模板与本地 MCP 加载，并确认 RPC 不能执行 shell。离线测试不能替代真实供应商的模型行为和网页可读性验收。

`npm run names:update` 更新静态名称资源，`npm run smoke:online` 低频核对公开行情接口；两者需要联网。不要为普通代码检查运行所有工作区测试，部分上游测试会在检测到凭证时访问真实 API。
