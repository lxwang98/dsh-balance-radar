# 余额雷达（Balance Radar）

[English](./README.md) · **简体中文**

**当前版本：[v0.4.1 — 修复提醒设置保存与测试发送](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.4.1)** · [更新日志](./CHANGELOG.md)

余额雷达是一个 DeepSeek Harness（DSH）插件：在侧边栏、账户行的正上方，持续显示当前所选模型的账户余额或订阅额度。

- **DeepSeek**：通过 DSH 官方账户服务显示账户余额（以及赠送/授权余额），并显示**今日已用金额**、token 数和请求数。
- **ChatGPT / Codex 订阅**：显示剩余会话额度和每周额度，并在接口返回时显示套餐、代码审查额度/点数余额。
- **Claude 订阅**：显示会话、每周及按模型划分的额度，并在接口返回时显示用量消费、额外用量信息。
- **OpenCode Go**：显示滚动、每周和每月额度窗口。
- **低余额提醒**：可选功能。余额低于阈值（默认 5.00）时，可通过你自己的邮箱 SMTP 发邮件（如 QQ 邮箱或高校邮箱），也可通过阿里云短信发短信，或通过 PushPlus 推送到微信或 QQ；三种方式可单独或同时启用。
- 其他供应商：明确显示“无余额来源”，不会根据模型名称瞎猜。

当 DSH 页面可见时，卡片每 **10 秒**自动刷新；页面重新获得焦点或重新可见时也会刷新；点击卡片里的 **刷新** 可立即重新请求。临时连接失败时会保留上次成功读数并标记 **重连中**，每 **3 秒**重试，也会在下一次常规轮询或手动刷新时恢复。登录状态以 DSH 自身管理的凭据为准；除了当前模型对应的供应商自己的用量接口，以及你明确启用提醒后的邮箱 SMTP 服务器、阿里云短信网关或 PushPlus 推送网关，不会把数据发往其他第三方服务器。

## 环境要求

- DeepSeek Harness **0.4.0-rc.1**（v0.4.0 与 v0.3.0 已在 0.4.0-rc.1 实测；v0.2.0 曾在 0.3.0-rc.5 实测）。
- 运行测试和本地开发需要 Node.js ≥ 20；插件本身**没有任何 npm 运行时依赖**，无需构建。
- DeepSeek 账号/API Key，或 ChatGPT（Codex）、Claude、OpenCode Go 的 OAuth 登录/凭据。
- 仅阿里云短信提醒需要：中国大陆 11 位手机号，以及你自己的阿里云短信服务（包括审核通过的短信签名、模板和一个最小权限 AccessKey）。
- 仅 PushPlus 微信 / QQ 推送需要：你自己的 PushPlus token，以及已在 PushPlus 绑定/登录的微信或 QQ 接收通道；不需要阿里云凭据。
- 仅邮箱提醒需要：一个接收提醒的邮箱、一个已开启 SMTP 的发件邮箱及其 SMTP 凭证。QQ 邮箱需填写授权码（不是 QQ 登录密码）；高校邮箱的主机、端口、加密方式和密码/授权码以学校邮箱服务说明为准。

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

不需要另建配置文件。余额雷达会读取 DSH 已管理的凭据，并根据**当前会话所选模型的供应商**（新会话尚无选择时使用 DSH 默认模型）决定来源。可选的低余额提醒设置由插件对话框输入，并保存到 DSH 凭据库。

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

## 低余额邮件、短信与微信 / QQ 推送提醒

低余额提醒是可选功能，提供三种互相独立的通道：

- **邮箱提醒**：通过你自己的邮箱 SMTP 服务器直接发邮件，可使用 QQ 邮箱或开通了 SMTP 的高校邮箱。
- **阿里云短信**：使用你自己的阿里云短信账号，向中国大陆手机号发送短信。
- **PushPlus 推送**：使用你自己的 PushPlus token，推送到微信或 QQ。

三种通道可以单独使用，也可以同时启用。没有保存相应凭据并打开总开关之前不会发送任何通知。首次成功取得余额快照时，如果三种通道都还没配置，页面会自动打开提醒设置对话框；可以直接关闭，之后仍可在余额详情浮层的提醒行点击 **设置 / Set up** 重新打开。只配置邮箱时不需要手机号、阿里云或 PushPlus 凭据。

### 邮箱提醒（QQ 邮箱 / 高校邮箱）

1. 在对话框的 **推荐免费方式：邮箱直发（QQ 邮箱 / 高校邮箱）** 区域填写：
   - **收件邮箱**：接收提醒的地址，可以是自己的 QQ 邮箱、学校邮箱或其他可收信的邮箱。
   - **SMTP 服务器**：QQ 邮箱填 `smtp.qq.com`；高校邮箱请填学校邮箱服务说明中的外发 SMTP 主机（常见形式如 `smtp.<学校域名>`，各校并不相同）。
   - **SMTP 端口 / 加密方式**：QQ 邮箱常用 `465` + `SSL/TLS`；若学校要求 STARTTLS，则选 `STARTTLS` 并填写学校指定端口（常见为 `587`）。端口、加密方式必须与学校要求一致。
   - **发件邮箱（SMTP 用户名）**：完整的发件邮箱地址。
   - **SMTP 授权码 / 密码**：QQ 邮箱填 **QQ 邮箱授权码**，不是 QQ 登录密码。先在 QQ 邮箱网页的设置中开启 SMTP 服务并生成授权码。高校邮箱填学校提供的 SMTP 密码或授权码；启用二次验证的学校可能需要“应用专用密码”。学校若不允许第三方客户端使用 SMTP，或网络封锁了外发 SMTP 端口，则该校邮箱无法作为发件服务器。
2. 勾选 **启用邮箱提醒**（总开关也要打开），保存后可点 **发送测试邮件 / Send test email**。测试邮件主题为“余额雷达 · 测试邮件”，与真实提醒使用同一套 SMTP 配置。企微/其他自建 SMTP 主机也可用，只要支持标准 SMTP 并可验证 TLS 证书即可。

邮箱提醒会用 TLS 校验服务器证书，支持 **SSL/TLS 直连** 或 **STARTTLS 升级**，使用 SMTP AUTH（PLAIN/LOGIN）登录后把 UTF-8 纯文本邮件直接交给你的发件邮箱 SMTP 服务器。邮件主题和正文都包含供应商、余额、币种和阈值。邮箱提醒直接连接你配置的 SMTP 主机，不经过短信/PushPlus 的 HTTP 出站代理层。

### 阿里云短信

1. **手机号**：11 位中国大陆手机号。可带空格、连字符、`+86` 或 `0086` 前缀，宿主会统一成 11 位。完整号码只保存在宿主凭据库，浏览器只会拿到 `138******00` 这样的脱敏形式。
2. **阿里云短信配置**：
   - **AccessKey ID / AccessKey Secret**：建议单独创建只拥有短信 `SendSms` 权限的 RAM 用户，不要使用阿里云主账号的根 AccessKey。
   - **短信签名**（`SignName`）：必须在阿里云短信服务中审核通过。
   - **模板代码**（`TemplateCode`，如 `SMS_…`）：审核通过的短信通知模板。
3. 勾选 **启用低余额提醒（总开关）**，填好阿里云短信配置并保存，之后可点 **发送测试短信 / Send test SMS**。测试会用同一模板发送 `provider=余额雷达`、`balance=4.99`、`currency=CNY` 和你当前的阈值。

短信模板需要支持四个变量：`${provider}`、`${balance}`、`${currency}`、`${threshold}`。示例：`【余额雷达】${provider} 余额 ${balance} ${currency}，已低于提醒阈值 ${threshold}。请及时充值。` 实际能否发送、变量格式是否可用，取决于阿里云审核通过的签名和模板。必须先在阿里云完成审核。

### PushPlus 微信 / QQ 推送

1. 按 [PushPlus 官网](https://www.pushplus.plus/) 的指引注册/登录，获取自己的 **token**，并绑定要接收消息的微信或 QQ 通道。微信通道通过 PushPlus 微信公众号接收；QQ 通道需按 PushPlus 的指引添加其 QQ 机器人并完成绑定。
2. 勾选 **启用低余额提醒（总开关）**，在设置对话框的 **PushPlus 推送** 区域勾选启用，选择 **微信** 或 **QQ**，粘贴 token 后保存。token 只保存在宿主凭据库；保存后输入框会清空，界面仅显示“已保存，留空保持不变”，不会回显完整 token。
3. 保存后可点 **发送测试推送 / Send test push**。测试消息固定为“这是一条来自余额雷达的测试消息……”，只验证 PushPlus 通道；真实低余额消息会包含供应商、余额、币种和阈值。推送正文为纯文本，标题也带有供应商、余额和阈值，因部分 QQ 套餐只展示标题。

PushPlus 是使用者自行选择的第三方推送服务，其账号要求、免费额度、频率限制与套餐展示规则以官网为准；接口返回成功表示 PushPlus 已接受请求，不保证终端一定显示。未获得 token 或未绑定接收通道时，测试推送和真实提醒都不会成功。

### 提醒阈值与发送规则

- **提醒阈值**（默认 `5.00`）：当返回的现金余额**严格低于**此数值时提醒。默认值按 DeepSeek 人民币钱包的“5 块”设定；其它币种按数值直接比较，不做汇率换算，必要时请调整阈值。余额等于阈值不会提醒。
- 宿主使用卡片同一份余额快照进行检查：每次取得快照或修改设置后立即检查；DSH 运行期间另有每 60 秒一次的后台检查。关闭 DSH 后不会运行。
- 对每个供应商、币种和有效通道，同一次“跌破阈值”只提醒一次；持续低于阈值时不会反复发。余额回升到**不低于**阈值后再次跌破才会重新提醒。同时启用多种通道时，同一次跌破会分别发给邮箱、短信和 PushPlus，各通道分别去重、分别重试，一路失败不会阻止其他路。
- 修改手机号、阈值或重新打开总开关会重置全部提醒跟踪；修改邮箱 SMTP 配置只重置邮箱通道，修改 PushPlus token、通道或启用状态只重置 PushPlus 通道，修改阿里云配置只重置短信通道，互不影响。
- 如果发送失败（网络、超时、SMTP 拒绝或阿里云 / PushPlus 返回错误），宿主只记录脱敏错误码，并在 **10 分钟**后重试同一轮提醒。错误码如 `smtp_auth`、`smtp_recipient`、`smtp_tls`、`aliyun_isv.BUSINESS_LIMIT_CONTROL`、`pushplus_903`；不会将供应商的完整错误文本发送给浏览器。
- 短信与 PushPlus 发送复用余额查询的 VPN/网络自适应出站层与超时预算；邮件发送使用 Node 内置 TLS 直接连接你配置的 SMTP 主机，单次有界超时。提醒只是补充：发送失败不会隐藏或改变余额读数。
- 要完全停用提醒：在对话框中取消 **启用低余额提醒（总开关）** 并保存；停用整个 bundle 也会停止检查。

### 隐私与存储

- 手机号、阿里云 AccessKey ID/Secret、短信签名、模板代码、PushPlus token、推送通道、邮箱地址、SMTP 主机/端口/用户名/密码或授权码、阈值与启用开关保存在 DSH 凭据库引用 `BALANCE_RADAR_SMS_CONFIG` 中。保存后完整号码、邮箱、密码和 token 不会再返回浏览器，对话框只显示脱敏手机号/邮箱和“已保存，留空保持不变”。
- 提醒状态文件只保存接收者的短单向哈希、币种/阈值状态及脱敏的发送结果，不含手机号、邮箱地址、AccessKey、SMTP 密码、PushPlus token 或通知正文。Windows 上通常位于 `%USERPROFILE%\.dsh\balance-radar\alerts-<profile>.json`（设置了 `DSH_HOME` 时位于其下）。
- 真正发送邮件时，收件地址、邮件主题与纯文本正文会通过 TLS 连接发送到你配置的 SMTP 服务器。真正发送短信时，配置的手机号和模板变量（`provider`、`balance`、`currency`、`threshold`）会按阿里云短信的 HMAC-SHA1 RPC 规则签名并发送到 `https://dysmsapi.aliyuncs.com/`。启用 PushPlus 时，token、标题、纯文本内容、所选通道和模板类型会通过 HTTPS POST 发送到 `https://www.pushplus.plus/send`。没有新增遥测，也不会为提醒联系其他第三方。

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

- **凭据不会进入浏览器。** 令牌读取、请求供应商、令牌哈希都在宿主端（`index.js` + `lib/service.js` + `lib/alerts.js` + `lib/smtp.js`）；客户端只能拿到脱敏快照：供应商/模型标签、额度数、金额（若有）、今日汇总数字、时间戳、简短错误码和脱敏提醒状态。今日用量登录态只会发给 DeepSeek 官方 Platform 的用量接口，且请求同样禁止跨源重定向。
- 本地接口是 `GET /_dsh/balance-radar/api/snapshot`，挂在 DSH 需要登录的 Web 服务上，`auth: 'required'`，响应带 `Cache-Control: no-store`，不是额外开放的公共端口。
- 发往供应商的请求使用 `redirect: 'error'`，避免重定向把 Bearer 令牌带到其他源。错误只保留紧凑代码（如 `auth_expired`、`rate_limited`、`invalid_response`），不包含响应正文或凭据；宿主侧只把令牌的短单向哈希用作缓存键。
- 网络回退只读取 Windows 的代理配置及上述代理相关环境变量；不会枚举 VPN 账号、读取 VPN 日志或发送遥测。系统/环境配置的代理 URL 只会作为代理地址使用，其中的代理认证信息不会出现在日志或浏览器响应中。
- 每次读取都会重新解析凭据引用，所以轮换 API Key 或重新登录无需改插件。
- 没有统计或远程下发逻辑。第三方网络目标仅限当前余额供应商；只有你启用并配置相应提醒通道后，才会通过 TLS 向你配置的 SMTP 服务器发送邮件，向阿里云短信接口发送手机号和模板变量，或向 PushPlus 接口发送 token、标题与通知正文。邮箱服务商及 PushPlus 的账号与消息处理受其自身服务条款和隐私政策约束。

## 兼容性与局限

- DeepSeek 账户余额走 DSH 自带账户服务，已在 DSH 0.3.0-rc.5 至 0.4.0-rc.1 的桌面界面中**实际显示验证**。可选 DeepSeek API Key 回退路径按公开的 `/user/balance` 格式实现。
- **DeepSeek 今日已用**来自官方 Platform 的登录态用量汇总接口（`/api/v0/usage/by_api_key/amount` 与 `/cost`），并非公开账单 API；只对同一个官方账号的登录态生效，按量 API Key 单独使用时不会去查询其他账号的今日消费。该接口可能随后端版本变化，页面展示仅供个人参考，以官方账单为准。
- **ChatGPT 用量和 Claude 订阅用量属于非官方/私有接口**，并非稳定的公开 API，响应结构可能变化。宿主端支持上列结构；遇到未知格式会报“响应格式无法识别”而不是崩溃。使用这些接口可能适用各自供应商的服务条款；本插件只是个人便利展示，不是官方账单。
- 插件**不会自行刷新 OAuth**。访问令牌过期时，请在 DSH（或生成该凭据的插件）中重新登录后点刷新；401/403 会显示为登录过期或无权限。
- ChatGPT、Claude 只展示**订阅**额度，不展示按量 API Key 的用量。只有当接口确实返回金额时，才会显示“余额”：DeepSeek 钱包/credits、ChatGPT 的 `credits`、Claude 的 spend 金额。显示“—”表示该接口没有返回现金余额字段。
- OpenCode Go 被视为独立供应商：OpenCode 上名字叫 Claude 的模型，展示的是 OpenCode Go 的额度，而不是拿去查某个无关的 Claude 账号。
- 侧边栏展开时显示完整卡片；折叠窄栏时显示紧凑的雷达/警告图标，完整结果放在 tooltip 中，点击仍有同样的详情浮层。
- 邮箱提醒要求发件邮箱服务商允许 SMTP 外发并支持 TLS 证书验证；高校邮箱可能要求校内网络/学校 VPN、应用专用密码，或禁止第三方 SMTP，具体以学校网络与邮箱服务说明为准。QQ 邮箱使用授权码而不是 QQ 登录密码。邮箱发送不支持未加密的明文 SMTP，也不经过系统 HTTP 代理自动回退。

## 验证状态

- **实测通过：** 已作为本地 bundle 安装并启用；DSH 桌面窗口的侧边栏实际显示出 DeepSeek 官方账户快照并随余额变化实时刷新，点击可见完整详情浮层。在 v0.1.1 中、VPN 保持连接时手动刷新，实际遇到一次临时超时：旧余额继续显示并标记“正在重连”，随后的自动重试恢复“实时”并更新到新余额。另使用 DSH 自带的 Electron/undici 运行时和本地测试服务器验证了回退传输路径。v0.2.0 在本机 DSH 桌面窗口中实测：侧边栏卡片同时显示实时余额与“今日已用”，详情浮层显示当日金额、token 数、请求数及本地日界线说明；同一时刻直接查询官方账户用量接口并用插件汇总逻辑计算，结果与界面一致。v0.3.0 和 v0.4.0 已在 DSH 0.4.0-rc.1 重新加载，实际检查了侧边栏卡片、详情浮层和低余额提醒设置对话框。v0.4.0 的对话框还显示了 QQ 邮箱 / 高校邮箱的 SMTP 配置区域；PushPlus、邮箱及阿里云配置的发送由离线模拟测试覆盖，本次自动化验证没有发出真实推送、邮件或短信。**v0.4.1** 修复了 DSH 资源路由不接受 POST 导致保存与测试按钮显示 `backend` 的问题：提醒设置接口改为标准 HTTP handler，并用模拟 Node 请求/响应验证了 GET 状态、合法保存、非法 JSON、超限请求及非法方法；本地 DSH 0.4.0-rc.1 重载后通过实际设置窗口验证。
- **自动化离线测试：** **93/93 通过**。覆盖此前全部供应商与网络测试，并包含手机号/阈值规范化、阿里云 HMAC-SHA1 请求签名、邮箱地址与 SMTP 参数校验、SMTP MIME 编码、SSL/TLS 与 STARTTLS、AUTH、超时、TLS 证书验证失败、原始套接字错误分类、凭据库脱敏、低于阈值只提醒一次及回升重置、失败后 10 分钟重试、多通道独立去重与重试、测试消息和客户端提醒状态文案。SMTP 使用本地自签测试证书与模拟服务器，其余使用模拟网关和模拟传输；不访问真实网络，也不会发出真实邮件、短信或推送。
- **本机尚未实际验证：** ChatGPT、Claude、OpenCode Go 的订阅接口，因为本 DSH profile 没有这三类订阅账号的有效登录。本次自动化验证没有发出真实短信、邮件或 PushPlus 推送；实际送达取决于使用者自己的阿里云、PushPlus 或 SMTP 邮箱账号及配置。请求结构、签名、TLS 与错误处理由模拟测试覆盖。本机 DSH 桌面界面的设置对话框、脱敏状态及插件重新加载已经检查。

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
| `lib/alerts.js` | 低余额邮箱、短信与 PushPlus 推送设置、签名、提醒状态与分渠道发送 |
| `lib/smtp.js` | 零依赖 SMTP 邮件客户端：SSL/TLS 或 STARTTLS、证书验证、AUTH、MIME |
| `client.js` | DSH `window.__ModuleLoader__` 浏览器模块及侧边栏界面 |
| `locale/{en,zh}.json` | bundle 显示标题、描述 |
| `cordis.patch.yml` | bundle 挂载 patch |
| `icon.svg` | bundle 图标 |
| `tests/*.test.mjs` | 离线 Node 测试（含 `tests/network.test.mjs`） |

## 许可证

[MIT](./LICENSE) © 2026 lxwang98

仓库：<https://github.com/lxwang98/dsh-balance-radar>
