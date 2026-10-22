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

## 本地优先数据与扫描设置

以下字段位于 `skin.json`，修改后 `/reload` 生效；不影响原生 Skills、会话和信任控制。

启动不阻塞下载数据。harness 按实际工具需求先读本地，检查时效和覆盖，再请求 API 补齐并保存。持久数据目录由 `src/config.ts` 解析，默认是 `~/.skin/agent/market-data/`，随 `SKIN_AGENT_DIR` 变化；跨 session、重启和升级保留。安装包不携带预制行情或用户数据。纯计算和技能读取仍在本地完成，第三方扩展及 MCP 不被接管。

| 字段 | 默认值 | 含义 |
| --- | ---: | --- |
| `dataDiskMiB` | 2048 | 持久数据磁盘预算，包含写入临时副本 |
| `dataCacheMiB` | 64 | 分片解码后的热点内存预算 |
| `bulkResponseMiB` | 96 | 全量和批量报价的解压后实际响应字节上限 |
| `bulkTimeoutMs` | 90000 | 全量报价下载独立超时；普通及批量请求仍使用 `timeoutMs` |
| `scanQuoteSource` | `catalog_batches` | 底层查询模式；持久数据模式统一复用本地完整目录并批量补价 |
| `scanCacheMiB` | 64 | 常驻引用描述信息的保守计量预算；不再累计保存全集指标 |
| `scanDiskMiB` | 256 | 本轮 session 同目录临时缓存文件的独立总容量预算 |
| `scanConcurrency` | 3 | 历史批次并发数，仍受共享 `concurrency` 与请求间隔约束 |
| `scanProcessMemoryMiB` | 768 | 进程 RSS 保护及解析准入阈值，不是操作系统强制内存上界 |
| `scanSnapshotTtlSeconds` | 900 | 扫描快照有效期，另受下一 UTC 日边界限制 |
| `scanStepTimeoutMs` | 120000 | 单次扫描或恢复的工作时间预算 |
| `scanBatchSize` | 500 | 每批历史查询商品数，范围 1—500；超时或响应超限时自动拆小 |

报价分页快照最长保留 300 秒。全量报价按商品流式解析，避免同时保存完整响应文本和完整平台对象；普通及批量历史响应继续受 `maxResponseMiB` 限制，整体 JSON 解析前预留响应字节数八倍的处理空间。批次处理与最终排名仍使用临时工作内存，并检查 RSS，磁盘缓存不表示进程内存为零。

基础数据使用带版本的 gzip 分片、文件锁和原子替换；报价按商品保存平台观测，历史按平台、粒度和 UTC 年份保存。每批成功数据即时写入，后续查询及扫描共用。原始 HTTP 响应、凭证和用户持仓不作为共享行情归档。关闭 session 只清理热点内存及 `.skin-market-*` 临时展示结果，不删除持久观测。

临时展示结果独立过期。持久数据达到预算时优先清理可重取的非保护缓存，报价、目录、国内历史及仍在保留范围内的历史受到保护；不足以释放空间时明确提示，不静默丢弃受保护观测。API 新数据可返回，但写盘失败时 UI 会提示未能持久化，旧文件不被破坏。数据更新、拆批与恢复由 harness 管理，不交给 Agent。

| 数据 | 更新及保留规则 |
| --- | --- |
| 目录、资料 | 24 小时复核；完整目录的分页全部验证后才提交目录版本 |
| 报价、变体 | 默认 5 分钟复核；研究可用性另按平台来源时间判断 |
| 日历史 | 只补请求区间缺口；近 3 个完整 UTC 日按 `historyTtlSeconds` 复核，较早区间每 7 日复核 |
| 小时、10 分钟历史 | 粒度独立，按区间补齐和复核 |
| Steam 深度、服务健康 | 分别 30 秒、15 秒 |
| 网页搜索、正文 | 分别 15 分钟、1 小时，保留获取时间、来源和不可信内容标记 |

Steam、Skinport、CSFloat 保留最近 365 日已经获取的历史；BUFF、悠悠有品保留已获取的全部历史。较长历史可以查询，但普通平台超出保留范围的部分不会长期保存。请求成功但无数据、请求失败和尚未查询分别处理；不会补造历史，也不会把缓存命中的获取时间改为现在。刷新失败后的旧报价仅供参考，不能直接用于可靠的即时估值。

可设置扫描默认条件，调用参数可覆盖相应字段：

```json
{
  "scanDefaults": {
    "windows": [7, 30, 90],
    "filters": {
      "minCoverage": 0.95,
      "maxGapDays": 2,
      "maxSpreadPercent": 5,
      "minSellOrders": 1,
      "minBuyOrders": 1,
      "minSteamDailyVolume": 1
    },
    "weights": { "trend": 35, "drawdown": 20, "volatility": 20, "spread": 15, "liquidity": 10 }
  }
}
```

窗口必须是三个递增的 3—365 日周期。权重非负且总和大于零，程序会归一化；覆盖率与订单数量的有效性检查独立于最低流动性门槛。调整门槛为零可研究有效零订单商品，但不会将缺失字段当作零。可选条件还包括 `minPrice`、`maxPrice`、`minChangePercent`、`maxChangePercent`、`maxVolatilityPercent`、`maxDrawdownPercent`；价格条件使用目标平台当前报价币种，涨跌幅和风险指标使用 USD 历史。

新鲜度沿用 `staleMinutes` 的逐平台配置，包含本地再次读取、扫描和组合估值。获取成功、覆盖完整与基础研究可用性分别判断。
