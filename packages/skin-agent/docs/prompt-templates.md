# 提示词模板

保留 Markdown 模板和参数展开。全局路径为 `~/.skin/agent/prompts/`，项目路径为 `.skin/prompts/`；可用 `settings.json` 的 `prompts` 字段或 `--prompt-template <路径>` 指定额外模板。

例如 `review.md`：

```markdown
---
description: Review a CS2 item with market evidence and relevant catalysts
---
Review $ARGUMENTS using current quotes, relevant history and verified news when useful.
```

在会话中输入 `/review AK-47 红线 久经沙场`。模板还支持 `$1`、`$2` 等位置参数。修改后 `/reload`，`--no-prompt-templates` 关闭自动发现。

模板展开为用户请求，不替换领域系统提示词。`--append-system-prompt` 可增加配置说明；skin 的领域原则仍保留。
