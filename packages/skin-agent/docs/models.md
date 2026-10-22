# 模型配置

用 `/login` 登录供应商，用 `/model` 选择模型。支持环境变量及 Pi 原生的多供应商、流式输出、思考级别和 OAuth。

自定义兼容端点在 `~/.skin/agent/models.json` 中配置，例如：

```json
{
  "providers": {
    "custom": {
      "baseUrl": "https://example.com/v1",
      "api": "openai-completions",
      "apiKey": "CUSTOM_MODEL_API_KEY",
      "models": [
        { "id": "model-id", "name": "Custom model", "contextWindow": 131072, "maxTokens": 8192 }
      ]
    }
  }
}
```

替换实际端点和模型，密钥放环境变量。完整字段见 [模型配置参考](models-configuration.md)；供应商支持哪些模型以其实际接口为准。`skin --list-models` 查看可用模型，修改后 `/reload`。

联网搜索密钥独立，用 `/deepseek-api` 配置，不覆盖模型授权。
