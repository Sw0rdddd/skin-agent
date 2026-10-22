# Skills

## 内置分析技能

程序默认提供以下六个英文技能，随安装包分发，无需复制到用户目录：

| 名称 | 适用问题 | 主要内容 |
| --- | --- | --- |
| `item-selection` | 预算多少买什么、指定候选怎么选、自用与收藏如何取舍 | 需求约束、定向候选、预算核验、证据比较和替代选择 |
| `variant-evaluation` | 磨损、StatTrak／Souvenir、阶段、图案等版本差异与溢价 | 身份核验、可比报价、溢价依据、特殊版本退出证据和单件估值边界 |
| `market-analysis` | 走势、历史变化、跨平台和多商品比较、异常涨跌排查 | 证据选择、数据质量、指标含义、报价异常与真实变化的区分 |
| `event-research` | 更新、赛事、选手、战队、平台政策、传闻及供给变化 | 参考网址、来源核查、辟谣与修订、供给机制、时间线和替代解释 |
| `trade-decision` | 是否买入、等待、持有、减仓或卖出，如何退出或复盘 | 量化证据、费用、买入方式取舍、资金期限、退出条件和持有逻辑 |
| `portfolio-analysis` | 持仓估值、组合风险、调仓及资金需求 | 数量加权估值、币种与结算分组、集中敞口、条件性减仓顺序和历史回溯边界 |

系统提示词只向模型展示名称、短描述和位置。模型按任务调用 `load_skill` 获取正文，必要时再读取引用资料；复杂问题可以组合多个技能。简单查价、名称解析和计算无需加载分析技能。工作流允许按问题调整，不是固定步骤或回答模板，也不提供经过验证的价格预测模型。

```json
{ "name": "event-research" }
```

```json
{ "name": "trade-decision", "file": "references/fees.md" }
```

专题资料按问题读取，不会随主文件全部加载：

| Skill | 引用文件 | 何时读取 |
| --- | --- | --- |
| `item-selection` | `references/comparison-modes.md` | 区分自用、收藏、投资或替换现有饰品的比较依据 |
| `variant-evaluation` | `references/evidence-boundaries.md` | 涉及具体浮点、贴纸、图片、稀有图案或无法确认归属的 Bid |
| `event-research` | `references/supply-and-rumors.md` | 核验传闻、绝版、掉落、销售变化和稀缺性论据 |
| `trade-decision` | `references/entry-exit-review.md` | 比较买入方式、讨论资金期限、退出方案或复盘持有逻辑 |
| `trade-decision` | `references/fees.md` | 解释费率、净回款及现金与 Steam 结算差异 |

上述内容是 Agent 的工具参数；用户可直接输入 `/skill:event-research 问题内容` 显式调用。正文加载后可以保留在原生会话上下文中，不会每轮自动卸载。按需加载指正文按需进入模型上下文，资源发现阶段仍会读取技能文件以解析元数据。

内置技能优先级最低，配置的同名用户、可信项目或包技能可以覆盖它，并保留冲突诊断。可在 `settings.json` 使用现有过滤规则，例如 `"skills": ["!event-research"]`；`--no-skills` 关闭自动发现，包括内置技能，显式 `--skill` 路径仍遵循原有规则。`/reload` 会更新技能和覆盖内容。不可信项目不能借助项目技能或设置覆盖内置内容。

工具说明、Skill 正文及程序生成的结果标签和表格采用英文；最终回答沿用用户语言。中文商品名、中文查询别名和网页原文保留。系统提示词始终限制业务范围，无关的编程、通用写作等请求会被简短拒绝；技能不能扩大该范围。

## 按用户问题选择证据

Agent 根据用户指定的饰品、预算、品类或事件问题寻找相关候选，再定向查询报价与历史。宽泛的行情问题可以结合公开来源回答概况，不会自动遍历全市场或预下载数据。

涉及 Steam 库存时，先用 `get_steam_inventory` 按用户给定的 SteamID64、数字主页或已保存别名读取公开库存的一页，再由相关 Skill 分析用户关注的资产。账号别名通过 `manage_steam_accounts` 明确保存或删除，可以跨会话使用；库存不会因此持久化，也不会自动对全部资产查行情。单页不是完整持仓；未知购买成本、不可见资产和特殊版本证据缺口仍需保留。

`search_items` 默认使用静态名称资源解析身份，`mode: online` 按明确的英文条件搜索目录。`get_bulk_quotes` 必须传入具体商品列表，按 `offset`、`limit` 请求该列表的一页；不支持全集模式。工具不推断缺失的磨损、特殊版本、阶段或种子。

例如“2000 元自用刀怎么选”可先由 `item-selection` 确定预算和偏好，再定向检索候选、核验报价并比较取舍；只有影响选择时才深入历史或投资分析。候选顺序只反映本次已研究范围及用户偏好，不代表全市场排名或未来上涨概率。

“这个阶段值得加价吗”由 `variant-evaluation` 核实身份、对照同平台同币种的可比版本，区分挂单溢价和可回收溢价。库存工具会保留 Steam 提供的磨损等级、精确磨损字符串、种子及贴纸名称／摘要，并注明属性来源和缺口；贴纸位置与刮损程度不能由名称推断。现有工具不提供完整的特殊单件成交账本、可靠的逐浮点或贴纸组合估值模型，也不打开或解码 inspect 链接；上游报告及用户提供的信息均与独立检视结论分开。

工作流可以组合，例如异常涨跌排查后核验相关传闻，再评估是否卖出；不会强制为每个问题加载全部技能。没有历史、报价陈旧、币种不一致或退出证据缺失时，保留可支持的部分判断并指出具体缺口，不填补数据或承诺成交。

新的动态数据查询直接调用 API；本轮原始证据仅在有界内存中用于详情和计算，不形成持久行情数据集。数据质量、平台与币种、来源时间、退出流动性等限制继续适用。`decisionUsable` 只代表基础研究条件，不代表投资价值或保证成交。

## 自定义技能

保留技能发现、按描述选择、显式 `/skill:名称` 调用和重新加载。全局目录是 `~/.skin/agent/skills/`，项目目录是 `.skin/skills/`；也支持 `settings.json` 的 `skills` 列表与 `skin --skill <路径>`。

```text
market-review/
  SKILL.md
  references/
    signals.md
```

`SKILL.md` 示例：

```markdown
---
name: market-review
description: Review CS2 item catalysts and exit liquidity when evaluating a holding.
---

Read references/signals.md, collect relevant evidence, and distinguish observations from assumptions.
```

Agent 用 `load_skill` 按名称读取技能，用可选 `file` 参数读取技能目录内的引用资料。单个文件限 128 KiB，要求 UTF-8 文本；禁止越界路径、指向目录外的链接和二进制内容。工具不执行脚本。

`disable-model-invocation: true` 可隐藏自动发现提示，仍可由用户显式调用。`--no-skills` 关闭自动发现；`/reload` 更新技能列表。

需要可执行集成时，通过用户配置的扩展或 MCP 提供。技能中的编程指令不会恢复已移除的内置编程工具。
