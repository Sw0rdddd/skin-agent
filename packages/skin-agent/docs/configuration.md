# Agent 配置

全局目录为 `~/.skin/agent/`，项目目录为 `.skin/`。可通过 `SKIN_AGENT_DIR` 覆盖全局目录。

| 文件或目录 | 用途 |
| --- | --- |
| `settings.json` | 模型默认值、Skills、扩展、模板、主题、重试和压缩 |
| `models.json` | 兼容模型端点和模型定义 |
| `mcp.json` | MCP 服务；项目文件仅在信任项目后生效 |
| `skin.json` | 行情缓存、请求节流和默认市场等业务设置 |
| `skills/` | 技能说明及配套文本资源 |
| `extensions/` | 用户扩展 |
| `prompts/` | Markdown 提示词模板 |
| `themes/` | 主题 |
| `sessions/` | 原生会话记录 |

`auth.json`、`mcp-auth.json` 等凭证文件不应提交到仓库。

`settings.json` 可引用额外路径：

```json
{
  "skills": ["./skills/market-review"],
  "extensions": ["./extensions/market-helper.ts"],
  "prompts": ["./prompts"],
  "compaction": { "enabled": true }
}
```

相对路径按所属配置或资源位置解析。修改后运行 `/reload`。`skin config` 可交互启停包资源；`--skill`、`--extension`、`--prompt-template` 可临时指定路径。

项目级代码和配置沿用 Pi 的信任机制；`--approve` 信任当前项目，`--no-approve` 忽略需信任的项目配置。域内回答原则仍由 skin 的系统提示词提供。
