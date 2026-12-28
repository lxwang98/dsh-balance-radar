# 余额雷达（Balance Radar）

[English](./README.md) · **简体中文**

**当前版本：[v0.2.0 — 今日已用用量](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.2.0)** · [更新日志](./CHANGELOG.md)

余额雷达是一个 DeepSeek Harness（DSH）插件：在侧边栏、账户行的正上方，持续显示当前所选模型的账户余额或订阅额度。

- **DeepSeek**：通过 DSH 官方账户服务显示账户余额（以及赠送/授权余额），并显示**今日已用金额**、token 数和请求数。
- **ChatGPT / Codex 订阅**：显示剩余会话额度和每周额度，并在接口返回时显示套餐、代码审查额度/点数余额。
- **Claude 订阅**：显示会话、每周及按模型划分的额度，并在接口返回时显示用量消费、额外用量信息。
- **OpenCode Go**：显示滚动、每周和每月额度窗口。
- 其他供应商：明确显示“无余额来源”，不会根据模型名称瞎猜。

当 DSH 页面可见时，卡片每 **10 秒**自动刷新；页面重新获得焦点或重新可见时也会刷新；点击卡片里的 **刷新** 可立即重新请求。临时连接失败时会保留上次成功读数并标记 **重连中**，每 **3 秒**重试，也会在下一次常规轮询或手动刷新时恢复。登录状态以 DSH 自身管理的凭据为准；除了当前模型对应的供应商自己的用量接口，不会把数据发往任何第三方服务器。

## 环境要求

- DeepSeek Harness **0.3.0-rc.5**（已实测），运行 Web / 桌面界面。
- 运行测试和本地开发需要 Node.js ≥ 20；插件本身**没有任何 npm 运行时依赖**，无需构建。
- DeepSeek 账号/API Key，或 ChatGPT（Codex）、Claude、OpenCode Go 的 OAuth 登录/凭据。

## 安装

1. 克隆本仓库（或从[最新 Release](https://github.com/lxwang98/dsh-balance-radar/releases/latest) 下载压缩包），保持目录完整。
2. 在 DSH 打开 **插件** → 插件管理器中的 bundle 本地安装，选择本目录：

   ```text
   <path-to>\dsh-balance-radar
   ```

   对使用 DSH 内置插件管理器的 Agent，等价操作是 `plugin_manager install_bundle`，目标为本目录。
3. 若 DSH 提示，启用该 bundle。它会把 `balance-radar` 加入 profile patch，并提供名为 `balance-radar` 的客户端侧栏操作。
4. 侧边栏左下角、账户行上方出现 **余额雷达 / Balance Radar** 卡片。点击展开详情，点 × 或按 `Esc` 关闭；点 **刷新 / Refresh** 强制重新请求。

卸载/停用：在同一个插件管理器中停用或移除 `dsh-balance-radar` bundle 即可。

## 数据来源与配置

不需要另建配置文件。余额雷达会读取 DSH 已管理的凭据，并根据**当前会话所选模型的供应商**（新会话尚无选择时使用 DSH 默认模型）决定来源。

### DeepSeek

1. 优先使用 DSH 官方 **DeepSeek 账户服务**（`deepseekAccount.getBalance`），也就是左下角已登录的同一个账号，返回普通余额与赠送钱包。
2. 如果官方账户服务不可用或没有返回余额，则使用 `DEEPSEEK_API_KEY` 凭据读取 DeepSeek 开放平台的 `GET https://api.deepseek.com/user/balance`。卡片显示总余额，并将赠送余额单列。
3. **今日已用**是余额之外的独立读数。登录 DSH 官方 DeepSeek 账号后，宿主会用该账号自己的登录态读取 DeepSeek Platform 的用量汇总：今天的本地 00:00 到现在（按浏览器时区）所花的金额，并附上 token 数与请求数。侧边栏卡片显示金额，详情浮层同时给出金额、币种、token 数、请求数与统计口径。
   - 今日用量接口是供 Platform 页面使用的非公开接口，本插件每次只发送登录态与所需客户端信息，不把 DeepSeek API Key 发送给它；返回的 API Key 名称、模型明细等身份信息不会进入浏览器，只保留汇总数字。
   - 仅配置 API Key、未登录官方账号时，今日已用显示“—”，并提示登录官方账号；不影响余额。今日用量请求失败或超时也只会让该项暂时不可用，不会隐藏正常的余额。
   - 金额按平台返回的当日估算/消费值原样汇总（保留十进制精度），**仅供参考，以 DeepSeek 官方账单为准**。这不是官方公开的账单 API，接口结构可能调整。

### ChatGPT / Codex

供应商路由为 `openai-codex`、`openai`、`chatgpt`、`codex` 等时，读取 ChatGPT 用量响应：

```text
GET https://chatgpt.com/backend-api/wham/usage
```

凭据查找顺序：

1. DSH 的 pi-ai OAuth 授权记录 `llm-pi-ai/openai-codex`（在 DSH 中登录 ChatGPT/Codex 订阅账号时生成）。账号 ID 从授权信息或登录 JWT 中读取。
2. 凭据引用 `OPENAI_CODEX_ACCESS_TOKEN`；若 JWT 中读不到账号 ID，还可配置 `OPENAI_CODEX_ACCOUNT_ID`。

显示接口返回的套餐、剩余 5 小时/会话及每周窗口、月度消费上限或代码审查窗口（如有），以及接口返回的**点数余额（credits）**。即使接口只返回 credits 而没有窗口，也能显示点数余额。

**这里不接受 OpenAI API Key**：按量 API Key 无法读取 ChatGPT 订阅用量，请使用订阅账号的 OAuth 登录/授权。

### Claude

供应商路由为 `anthropic`、`claude`、`claude-subscription`、`claude-oauth`、`claude-code`、`claude-max` 时，读取：

```text
GET https://api.anthropic.com/api/oauth/usage
```

凭据查找顺序：

1. DSH 的 pi-ai OAuth 授权记录 `llm-pi-ai/anthropic`（访问令牌须为 Claude OAuth 令牌，形如 `sk-ant-oat…`）。
2. `CLAUDE_SUBSCRIPTION_ACCOUNTS` 凭据引用指向的 JSON 账号库中 `activeId` 对应的账号（兼容 `dsh-claude-subscription` 插件；只读，不修改）。
3. 凭据引用 `ANTHROPIC_OAUTH_TOKEN`，其次 `CLAUDE_CODE_OAUTH_TOKEN`。

解析器同时支持 Claude 当前的 `limits` 结构（`session`、`weekly_all`、`weekly_scoped`、按模型范围）和旧版 `five_hour` / `seven_day*` 字段。展示剩余额度，以及接口返回的消费/额外用量金额。

**Anthropic API Key 不会被误当成订阅登录**：按量 API Key 的账单无法从这个 OAuth 用量接口读取。

### OpenCode Go

供应商路由以 `opencode` 开头时，读取：

```text
GET https://opencode.ai/zen/go/v1/usage
```

优先读取 `OPENCODE_GO_API_KEY`，其次兼容旧的 `OPENCODE_API_KEY`。接口返回的 `rolling`、`weekly`、`monthly` 是**已用**百分比，界面统一换算为**剩余**百分比。OpenCode Go 是独立订阅，因此只在所选模型属于 OpenCode 路由时显示。

## “实时”的含义

- 页面可见时，侧边栏卡片每 **10 秒**请求一次本地 DSH 接口；页面重新聚焦/可见时也会刷新。
- 如果因网络变化（例如 VPN 连接、重连或切换线路）导致轮询失败，上次成功读数会继续显示，并带有 **重连中** 标记；每 **3 秒**重试一次，点 **刷新** 可立即接管。登录过期、权限不足等错误不会被当作临时网络故障，而会直接替换旧读数并显示真实错误。
- 切换会话后会自动识别新模型所属供应商；同一会话内切换供应商会在下一次轮询时生效。
- 宿主侧缓存：DeepSeek **8 秒**，其他供应商 **30 秒**。点 **刷新** 传入 `force=1` 绕过缓存；同一供应商的并发请求会合并。
- 小卡片显示主要结果：有现金余额时显示余额；只有额度时显示最主要的额度窗口；始终显示供应商和实时/过期状态。DeepSeek 卡片另外显示今日已用并附在无障碍摘要中。点击后展开所有窗口、余额、今日用量、套餐、credits、消费、更新时间及刷新按钮。
- 只有成功取得数据时才标记“实时 / Live”。临时传输失败时保留上次结果并显示 **重连中 / Reconnecting**；供应商返回错误时会明确显示简短原因，点击可看详细提示。

## 网络变化与 VPN

余额雷达没有任何针对特定 VPN 品牌的逻辑。VPN 是网络路径发生变化的一种常见情况，因此宿主端网络层面向“网络路径变化后自动恢复”设计：

- 始终先走 DSH 原有的 `fetch`。若失败或超时，宿主端会再用一条全新的直连连接和已启用的代理候选重试。刚刚成功的路线会被记住，让下一次轮询保持快速；后续一旦再次失败，会清除偏好，并在下一轮重新尝试完整路线列表。
- Windows 上只读取当前用户的 Internet Settings，并且仅在 **`ProxyEnable` 开启时**使用 `ProxyServer`。这避开了 VPN 客户端退出后常见的“`ProxyEnable` 已关闭但 `ProxyServer` 仍残留”的情况。会遵守 `ProxyOverride` 与 `NO_PROXY` 的绕过规则，支持 HTTP/HTTPS 和 SOCKS5 代理端点。
- 当普通路径失败时，也会考虑 `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` 及其小写形式。本地 DSH 接口本身绝不经过代理；只有发往当前供应商 HTTPS 接口的请求会被重试。
- 所有重试与首次尝试共用 **15 秒**的宿主预算。一条慢路线不能耗尽全部时间，健康的后备路线仍有时间返回。供应商请求仍保持 `redirect: 'error'`。
- 代理能力复用 DSH 自带的 `undici`，不新增运行时依赖或安装步骤。如果该自带网络库不可用，原有 DSH `fetch` 路径仍照常工作。

## 隐私与安全

- **凭据不会进入浏览器。** 令牌读取、请求供应商、令牌哈希都在宿主端（`index.js` + `lib/service.js`）；客户端只能拿到脱敏快照：供应商/模型标签、额度数、金额（若有）、今日汇总数字、时间戳和简短的错误码。今日用量登录态只会发给 DeepSeek 官方 Platform 的用量接口，且请求同样禁止跨源重定向。
- 本地接口是 `GET /_dsh/balance-radar/api/snapshot`，挂在 DSH 需要登录的 Web 服务上，`auth: 'required'`，响应带 `Cache-Control: no-store`，不是额外开放的公共端口。
- 发往供应商的请求使用 `redirect: 'error'`，避免重定向把 Bearer 令牌带到其他源。错误只保留紧凑代码（如 `auth_expired`、`rate_limited`、`invalid_response`），不包含响应正文或凭据；宿主侧只把令牌的短单向哈希用作缓存键。
- 网络回退只读取 Windows 的代理配置及上述代理相关环境变量；不会枚举 VPN 账号、读取 VPN 日志或发送遥测。系统/环境配置的代理 URL 只会作为代理地址使用，其中的代理认证信息不会出现在日志或浏览器响应中。
- 每次读取都会重新解析凭据引用，所以轮换 API Key 或重新登录无需改插件。
- 没有统计、远程下发逻辑或额外第三方服务。

## 兼容性与局限

- DeepSeek 账户余额走 DSH 自带账户服务，已在 DSH 0.3.0-rc.5 的桌面界面中**实际显示验证**。可选 DeepSeek API Key 回退路径按公开的 `/user/balance` 格式实现。
- **DeepSeek 今日已用**来自官方 Platform 的登录态用量汇总接口（`/api/v0/usage/by_api_key/amount` 与 `/cost`），并非公开账单 API；只对同一个官方账号的登录态生效，按量 API Key 单独使用时不会去查询其他账号的今日消费。该接口可能随后端版本变化，页面展示仅供个人参考，以官方账单为准。
- **ChatGPT 用量和 Claude 订阅用量属于非官方/私有接口**，并非稳定的公开 API，响应结构可能变化。宿主端支持上列结构；遇到未知格式会报“响应格式无法识别”而不是崩溃。使用这些接口可能适用各自供应商的服务条款；本插件只是个人便利展示，不是官方账单。
- 插件**不会自行刷新 OAuth**。访问令牌过期时，请在 DSH（或生成该凭据的插件）中重新登录后点刷新；401/403 会显示为登录过期或无权限。
- ChatGPT、Claude 只展示**订阅**额度，不展示按量 API Key 的用量。只有当接口确实返回金额时，才会显示“余额”：DeepSeek 钱包/credits、ChatGPT 的 `credits`、Claude 的 spend 金额。显示“—”表示该接口没有返回现金余额字段。
- OpenCode Go 被视为独立供应商：OpenCode 上名字叫 Claude 的模型，展示的是 OpenCode Go 的额度，而不是拿去查某个无关的 Claude 账号。
- 侧边栏展开时显示完整卡片；折叠窄栏时显示紧凑的雷达/警告图标，完整结果放在 tooltip 中，点击仍有同样的详情浮层。

## 验证状态

- **实测通过：** 已作为本地 bundle 安装并启用；DSH 桌面窗口的侧边栏实际显示出 DeepSeek 官方账户快照并随余额变化实时刷新，点击可见完整详情浮层（已通过 UX 审查）。在 v0.1.1 中、VPN 保持连接时手动刷新，实际遇到一次临时超时：旧余额继续显示并标记“正在重连”，随后的自动重试恢复“实时”并更新到新余额。另使用 DSH 自带的 Electron/undici 运行时和本地测试服务器验证了回退传输路径。v0.2.0 在本机 DSH 桌面窗口中实测：侧边栏卡片同时显示实时余额与“今日已用”，详情浮层显示当日金额、token 数、请求数及本地日界线说明；同一时刻直接查询官方账户用量接口并用插件汇总逻辑计算，结果与界面一致。
- **自动化离线测试：** **67/67 通过**。覆盖供应商分类；DeepSeek API / ChatGPT / Claude / OpenCode Go 的响应规范化；DeepSeek 今日用量的本地日界线、夏令时边界与跨日缓存隔离、精确十进制金额汇总、真实响应结构、隐私字段剥离、API Key 隔离与独立失败降级；会话模型选择优先级；凭据查找优先级（含 OAuth 授权记录和 Claude 账号库）；缓存、强制刷新、并发合并；HTTP 错误映射；密钥脱敏；manifest / 客户端加载冒烟；自适应主题 token 与额度优先显示逻辑；今日用量格式化及“—”降级；宿主路由的元数据清洗；Windows/环境代理配置解析、绕过规则、共享请求时限、代理/直连回退选择、官方账户请求超时边界、临时错误恢复与旧读数保留。测试全部使用代表性样例和模拟传输，不访问真实网络。
- **本机尚未实际验证：** ChatGPT、Claude、OpenCode Go 的订阅接口，因为本 DSH profile 没有这三类订阅账号的有效登录。它们已实现并有样例测试；实际可用性取决于供应商是否继续提供这些接口。

## 开发

```bash
# Node.js 20+，无需安装依赖
npm test          # node:test 单元/冒烟测试
npm run check     # 所有 JavaScript 入口的语法检查
```

目录：

| 文件 | 用途 |
| --- | --- |
| `index.js` | 宿主插件入口及需要鉴权的本地路由 |
| `lib/core.js` | 纯函数：供应商分类、响应规范化 |
| `lib/service.js` | 宿主端凭据查找、供应商请求、缓存、错误映射 |
| `lib/network.js` | 带统一时限的出站传输：系统/环境代理发现与全新连接回退 |
| `client.js` | DSH `window.__ModuleLoader__` 浏览器模块及侧边栏界面 |
| `locale/{en,zh}.json` | bundle 显示标题、描述 |
| `cordis.patch.yml` | bundle 挂载 patch |
| `icon.svg` | bundle 图标 |
| `tests/*.test.mjs` | 离线 Node 测试（含 `tests/network.test.mjs`） |

## 许可证

[MIT](./LICENSE) © 2026 lxwang98

仓库：<https://github.com/lxwang98/dsh-balance-radar>
