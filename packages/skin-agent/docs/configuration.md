# Agent 配置

全局目录为 `~/.skin/agent/`，项目目录为 `.skin/`。可通过 `SKIN_AGENT_DIR` 覆盖全局目录。

| 文件或目录 | 用途 |
| --- | --- |
| `settings.json` | 模型默认值、Skills、扩展、模板、主题、重试和压缩 |
| `models.json` | 兼容模型端点和模型定义 |
| `mcp.json` | MCP 服务；项目文件仅在信任项目后生效 |
| `skin.json` | 请求节流、默认市场和证据内存等业务设置 |
| `steam-accounts.json` | 用户明确保存的 Steam 账号别名与 SteamID64，不含库存、行情或登录凭证 |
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

## 按问题直接查询 API

每次新的行情、历史、动态资料、网页搜索与正文查询都会调用对应 API，不读取或写入持久行情缓存，不在请求失败后返回旧数据。程序不预下载全集、不遍历全市场、不提供全市场扫描。用户指定饰品、候选列表或具体检索条件后，工具只获取回答问题所需的数据。

以下字段位于 `skin.json`，修改后 `/reload` 生效：

| 字段 | 默认值 | 含义 |
| --- | ---: | --- |
| `defaultMarkets` | `buff,youpin,steam` | 默认查询平台 |
| `historyDays` | 90 | 默认历史范围，完整 UTC 日结束于昨天 |
| `concurrency` | 5 | 共享请求并发数 |
| `requestIntervalMs` | 250 | 请求启动最小间隔 |
| `timeoutMs` | 30000 | 单次 HTTP 请求超时 |
| `maxRetries` | 1 | 可重试故障的额外重试次数 |
| `maxResponseMiB` | 16 | 解压后实际响应字节上限 |
| `quoteBatchSize` | 20 | 指定商品列表的报价分批大小，范围 1—500 |
| `processMemoryMiB` | 768 | 批量解析的 RSS 准入保护，不是操作系统内存硬上限 |
| `cacheMiB` | 256 | 当前会话原始证据引用的有界内存预算，不作为新查询缓存 |
| `evidenceTtlSeconds` | 1800 | 内存证据引用有效期，范围 1—3600 秒 |
| `staleMinutes` | 按平台配置 | 按来源时间检查报价新鲜度，与本次获取时间分开 |

`get_bulk_quotes` 必须传入明确的 `items`，最多 500 件；`offset`、`limit` 只获取该列表的当前页，默认每页 20 件、最多 100 件。再次请求同一页也会调用 API，不保留分页快照。商品身份仍需保留磨损、StatTrak、纪念品、阶段和种子等约束。

`get_data_details` 和指标重算可以引用本轮已经取得的内存证据，不会把原始观测冒充新行情。引用过期或进程结束后，需要提供原查询重新获取。凭证、配置、原生会话记录和静态名称资源照常保留；不创建 `market-data` 目录。

程序仍合并同时进行的等价请求，并遵守取消、HTTP 429、Retry-After 和超时保护。历史接口连续两次超时后，在本进程暂停新的历史远端请求 60 秒；不会返回旧数据替代。静态名称解析、纯计算和技能读取不需要调用行情 API。

旧的持久缓存、扫描和报价缓存 TTL 设置已退役，读取旧配置时忽略，不会恢复相应行为。第三方扩展和 MCP 保留其独立能力与配置。

## Steam 公开库存与账号记忆

可直接告诉 Agent：“记住这个 SteamID，叫主号”“查看主号库存”“列出记住的 Steam 账号”“忘记小号”。输入支持 SteamID64，或 `https://steamcommunity.com/profiles/<SteamID64>/` 及对应数字库存链接。首版不解析 `/id/` 自定义主页，不登录，不读取私密库存。

`manage_steam_accounts` 提供 `list`、`save`、`remove` 操作。只有明确要求记住、删除或替换时才修改资料；普通库存查询不会自动记住账号。别名去除首尾空白，英文大小写不敏感，其余精确匹配；同名不同 SteamID 默认报冲突，明确要求替换后才允许 `replace: true`。同一 SteamID 可以保存多个别名；别名不能是纯数字或 URL，避免与账号输入混淆。列表按 `offset`、`limit` 分页，默认 50 条、最多 100 条。

账号资料位于当前 `SKIN_AGENT_DIR` 对应的 `steam-accounts.json`，默认 `~/.skin/agent/steam-accounts.json`。跨会话、跨项目使用同一配置目录时共享，每次读取会重新读文件；并发写入加锁并通过临时文件替换，不覆盖其他账号。文件损坏时报告错误，不自动清空。该文件只保存别名、SteamID64、创建及更新时间；不属于行情缓存，也不证明 Steam 昵称、账号归属或库存公开状态。不要提交含个人账号映射的配置文件。

`get_steam_inventory` 的 `account` 可传已保存别名、SteamID64 或数字主页链接，`limit` 默认 50、范围 1—100；继续查询时传返回的 `nextCursor`。每次只向 Steam 请求一页，固定 CS2 的 `appid=730`、`contextid=2`，不自动下载全部库存或查询全部饰品价格。返回资产 ID、数量、市场键、可交易／可上架状态、抓取时间及分页信息；ID 和数量以字符串保留，避免整数精度丢失。

每个资产还返回 `details`，直接解析同一次 Steam 响应，不逐件追加请求：

| 字段 | 含义与边界 |
| --- | --- |
| `displayName`、`itemType`、`weapon`、`rarity`、`collection` | Steam 提供的名称、类型及标签；缺失为 `null` |
| `exterior` | 标签或描述中的磨损等级，例如 `Field-Tested`；不代表精确磨损值 |
| `floatValue` | 按资产 ID 关联的磨损属性，保留 Steam 原始十进制字符串精度；缺失或不合法为 `null`，不会从磨损等级推算 |
| `paintSeed` | Steam 提供的图案种子；不由此自动判定阶段、图案等级或溢价 |
| `stickers` | 描述中的贴纸名称及摘要，保留重复名称；旧格式只有摘要时不按逗号强拆名称。`not_reported` 只表示描述未报告，不能证明没有贴纸 |
| `inspectLink` | 上游属性或已替换资产占位符的检视链接，仅返回，不打开、不调用外部检视服务 |
| `sources`、`reasonCodes` | 记录磨损值、种子、检视链接来源，以及属性重复、无效或贴纸摘要不完整等限制 |

贴纸名称或描述顺序不代表槽位、枪身位置、旋转、刮损程度或可回收溢价。工具不解码检视证书，也不估算贴纸组合价格。可选属性缺失不会让可用的基础库存页整体失败；基础 `dataQuality` 与 `details.reasonCodes` 应分别阅读。详细字段仍只在本轮响应和必要会话证据中使用，不持久化库存。

本页读取成功不等于完整库存已取得。Steam 报告的总数可能包含不可见资产；后续页与前页之间库存也可能变化。工具区分确认空库存、无可见资产、描述缺失、明确私密、拒绝访问、限流和请求失败。401／403 只能说明访问被拒绝，不能单凭状态码确认私密或空库存。

Steam 请求与行情服务分开，串行发送且启动间隔至少 1 秒，也遵守更长的 `requestIntervalMs`；沿用 `timeoutMs`、`maxRetries`、`maxResponseMiB` 和进程内存保护。429 不自动重试，按 `Retry-After` 冷却，缺失时冷却 60 秒；冷却不会暂停 OpenSkin 或 DeepSeek。库存不写磁盘、不形成历史缓存；新的查询仍请求 Steam。

库存没有购买成本、当前市场估值或特殊单件估值。用户关注某些资产时，再按完整身份调用已有行情工具；可交易状态不保证当前能够成交。分析成本与盈亏需要用户提供实际成本，不会填入虚构成本；阶段、种子、具体浮点和贴纸溢价也不能由普通市场键推断。
