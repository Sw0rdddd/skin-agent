# Skills

## 内置分析技能

程序默认提供以下五个英文技能，随安装包分发，无需复制到用户目录：

| 名称 | 适用问题 | 主要内容 |
| --- | --- | --- |
| `market-analysis` | 走势、历史变化、跨平台和多商品比较 | 证据选择、数据质量、指标含义、变体与深度限制 |
| `event-research` | 更新、赛事、选手、战队、平台政策及市场解释 | 具体参考网址、来源核查、分析方向、时间线、作用机制与替代解释 |
| `trade-decision` | 是否买入、等待、持有、减仓或卖出 | 使用目的、期限、成本、退出流动性、条件情景；包含按需读取的费率资料 |
| `portfolio-analysis` | 持仓估值、组合风险和调仓 | 用户输入、数量加权估值、币种与结算分组、历史回溯边界 |
| `opportunity-screening` | 全市场发现值得进一步研究的商品 | 程序批量过滤、跨周期指标、可解释排名、检查点与恢复；不是上涨概率预测 |

系统提示词只向模型展示名称、短描述和位置。模型按任务调用 `load_skill` 获取正文，必要时再读取引用资料；复杂问题可以组合多个技能。简单查价、名称解析和计算无需加载分析技能。工作流允许按问题调整，不是固定步骤或回答模板，也不提供经过验证的价格预测模型。

```json
{ "name": "event-research" }
```

```json
{ "name": "trade-decision", "file": "references/fees.md" }
```

上述内容是 Agent 的工具参数；用户可直接输入 `/skill:event-research 问题内容` 显式调用。正文加载后可以保留在原生会话上下文中，不会每轮自动卸载。按需加载指正文按需进入模型上下文，资源发现阶段仍会读取技能文件以解析元数据。

内置技能优先级最低，配置的同名用户、可信项目或包技能可以覆盖它，并保留冲突诊断。可在 `settings.json` 使用现有过滤规则，例如 `"skills": ["!event-research"]`；`--no-skills` 关闭自动发现，包括内置技能，显式 `--skill` 路径仍遵循原有规则。`/reload` 会更新技能和覆盖内容。不可信项目不能借助项目技能或设置覆盖内置内容。

工具说明、Skill 正文及程序生成的结果标签和表格采用英文；最终回答沿用用户语言。中文商品名、中文查询别名和网页原文保留。系统提示词始终限制业务范围，无关的编程、通用写作等请求会被简短拒绝；技能不能扩大该范围。

## 市场发现与恢复

`scan_market` 在程序内扫描 OpenSkin 跟踪全集，先检查报价、币种、新鲜度、价差和流动性门槛，再批量获取历史；Agent 只接收少量候选。默认使用配置中的第一个市场，国内平台使用原生 CNY，其他市场使用 USD，默认返回 10 件、最多 50 件。支持指定商品列表，或者直接扫描跟踪全集。

```json
{ "market": "buff", "filters": { "minPrice": 50, "maxPrice": 1000 }, "limit": 10 }
```

Agent 只传入商品、平台、时间范围和筛选条件。harness 自动判断本地数据是否足够、补齐过期或缺失部分并保存成功进度；模型不管理 TTL、刷新、批次拆分和扫描恢复。

只有 `status: completed` 且 `rankingFinal: true` 才是声明范围的最终排名。`partial`、`cancelled` 只提供已处理子集的暂定排名。取消或 API 失败不清除已持久化的观测，后续相同需求复用成功部分。目录、报价、历史未完成检查时不能声称全市场最终排名。

默认窗口为 7/30/90 个完整 UTC 日，结束于昨天；基准为各窗口开始前一日。95% 覆盖要求至少 7/29/86 个有效日，不按四舍五入的百分比判断。缺失历史不补零、不前向填充；波动率只计算窗口内连续相邻日收益，回撤在缺口处重置峰值。

趋势、回撤、波动、价差、流动性的默认权重分别为 35/20/20/15/10。输出列出有效配置、原始指标、百分位贡献、评估时刻、排除原因和风险。同一数据、参数、算法版本及评估时刻可复算，分数只能解释当前合格集合中的研究优先级。国内订单数量是报价流动性代理，零是有效低流动性观测，缺失或口径未知则为证据不可用。Steam 日成交量只代表 Steam 活跃度。

`get_bulk_quotes` 为指定商品列表或跟踪全集获取报价，默认只展示 20 件、最多 100 件；以 `snapshotRef`、`offset`、`limit` 翻页，引用读取时重新检查报价时效。批量报价不隐式解释种子或阶段。`search_items` 合并原名称解析工具：默认 `mode: local` 无联网地解析身份，`mode: online` 显式搜索英文目录。`render_result` 已移至展示层，不再占用模型工具调用。

`requestStatus`、`dataQuality`、`decisionUsable` 分别表示执行状态、数据完整性和基础研究可用性。`decisionUsable` 不表示投资价值或保证成交；过期、未知时间、交叉报价和关键价格缺失不会计入组合主要当前估值。历史分析仍可独立保留。当前版本不提供历史回测或策略收益验证。

运行时采用跨 session 的本地优先数据层，从用户首次使用开始按实际工具需求构建。同步策略和容量设置见[配置文档](configuration.md)，不放入分析 Skill。Skill 保留证据解释、分析方向和结论边界。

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
