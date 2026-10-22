# MCP

保留 stdio、HTTP、OAuth、资源读取和 `/mcp` 管理。配置放在 `~/.skin/agent/mcp.json`，可信项目也可使用 `.skin/mcp.json`。

```json
{
  "mcpServers": {
    "market-research": {
      "url": "https://example.com/mcp",
      "headers": { "Authorization": "Bearer ${MARKET_RESEARCH_TOKEN}" },
      "exposure": "deferred"
    }
  }
}
```

这是配置结构示例，请替换为实际服务。stdio 服务使用 `command`、`args` 和可选 `env`；相对工作目录按当前会话目录解析。

| exposure | 行为 |
| --- | --- |
| `deferred`（默认） | 用 `tool_search` 发现并加载所需工具 |
| `direct` | 直接向模型声明工具 |
| `hidden` | 保留注册，但不可调用 |

`toolExposure` 可按工具名称或 `*` 模式覆盖；`enabled: false` 保留配置但不连接。旧 `codemode`、`codemode-deferred` 暴露值读取时转换为 `deferred`，不再启用代码沙箱。

工具名称为 `mcp__服务名__工具名`。资源工具为 `list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`。

会话内 `/mcp` 可登录、重连、启停和调整暴露方式；修改配置后 `/reload`。CLI 用 `skin mcp --help` 查看添加、检查与授权命令。HTTP 服务要求 OAuth 时在 `/mcp` 中登录；凭证保存在全局配置目录。

第三方服务会收到调用参数并执行其声明的能力，请按需要配置。移除内置编程工具不限制用户主动连接的第三方服务。
