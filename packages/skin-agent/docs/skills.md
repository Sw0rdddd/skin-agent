# Skills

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
