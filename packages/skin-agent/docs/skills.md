# Skills

## 内置分析技能

程序默认提供以下四个英文技能，随安装包分发，无需复制到用户目录：

| 名称 | 适用问题 | 主要内容 |
| --- | --- | --- |
| `market-analysis` | 走势、历史变化、跨平台和多商品比较 | 证据选择、数据质量、指标含义、变体与深度限制 |
| `event-research` | 更新、赛事、选手、战队、平台政策及市场解释 | 具体参考网址、来源核查、分析方向、时间线、作用机制与替代解释 |
| `trade-decision` | 是否买入、等待、持有、减仓或卖出 | 使用目的、期限、成本、退出流动性、条件情景；包含按需读取的费率资料 |
| `portfolio-analysis` | 持仓估值、组合风险和调仓 | 用户输入、数量加权估值、币种与结算分组、历史回溯边界 |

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
