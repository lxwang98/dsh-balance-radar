# 更新日志 / Changelog

本项目采用[语义化版本](https://semver.org/lang/zh-CN/)。GitHub 上的正式版本见 [Releases](https://github.com/lxwang98/dsh-balance-radar/releases)。

## [v0.4.1](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.4.1) — 2026-12-29

### 修复

- 修复低余额提醒设置对话框所有保存、测试按钮都显示“通知请求失败：backend”的问题。v0.4.0 将提醒设置接口注册为 DSH resource 路由，而 DSH 0.4.0-rc.1 对 resource 路由只允许 `GET` / `HEAD`，会在调用插件代码前直接返回空响应的 HTTP 405；客户端解析空响应时只能显示通用 `backend` 错误。该错误不是 SMTP 邮箱或授权码配置错误。
- 提醒设置接口改为标准 Node HTTP handler，直接处理 JSON POST，保留同源登录鉴权、`Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`，并限制请求体为 32 KiB。余额快照的只读 resource 路由不变。
- 自动化离线测试增至 **93 项**：新增回归测试覆盖 Node handler 的 GET 状态、合法保存并返回脱敏邮箱状态、非法 JSON、非法方法和超限请求体。修复后已重新加载本机 DSH 0.4.0-rc.1 插件并通过设置窗口检查。
- 说明：v0.4.0 未成功保存你在设置对话框中填写的邮箱或凭据，也未通过“发送测试邮件”发出邮件；本版本修复后可重新填写并点击“保存设置”“发送测试邮件”。其余邮件、短信和 PushPlus 发送模块没有变更。

## [v0.4.0](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.4.0) — 2026-12-29

### 新增

- **无需短信套餐的邮箱提醒**：新增通过使用者自己的 SMTP 邮箱直接发送低余额邮件，支持 QQ 邮箱（`smtp.qq.com`，常用 465 + SSL/TLS，使用授权码而非 QQ 登录密码）和高校／单位邮箱（自定义 SMTP 主机、端口与加密方式）。支持隐式 SSL/TLS 与 STARTTLS，始终验证服务器证书，不提供明文回退。
- **PushPlus 微信 / QQ 低余额推送**：在原有阿里云短信和邮箱之外，可以选择使用 PushPlus；三种渠道可单独启用，也可同时启用。PushPlus 只需填写 token、选择微信或 QQ 渠道，无需手机号或阿里云短信凭证。
- 设置对话框新增邮箱地址、SMTP 主机、端口、加密方式、发件用户名、授权码或密码，以及 PushPlus 开关、渠道、token 和两种渠道各自的“发送测试”按钮。切换 SSL/TLS 与 STARTTLS 时，若端口仍是上一方式的默认值，会自动在 465 与 587 之间切换。邮箱提醒只显示脱敏地址；SMTP 密码、授权码与 PushPlus token 保存后不回显。
- 邮件包含供应商、余额、币种和阈值，使用 UTF-8 MIME 编码，不发送 HTML；PushPlus 正文为纯文本，标题同时包含关键金额。测试邮件、测试推送和真实低余额提醒共用已保存的配置。
- 每个供应商、币种和渠道分别记录“跌破阈值”状态与 10 分钟失败重试。多个渠道同时启用时，一个失败不会阻止其他渠道；修改某类配置只重置该渠道的状态。余额读取仍不受通知失败影响。
- 邮箱、短信与 PushPlus 配置保存在 DSH 凭据库的 `BALANCE_RADAR_SMS_CONFIG` 中，提醒状态文件只保存接收者短哈希和脱敏的发送结果，不保存邮箱地址、SMTP 密码、手机号、AccessKey、PushPlus token 或通知正文。

### 验证

- 自动化离线测试由 73 项增至 **93 项，全部通过**；新增 SMTP 地址与端口校验、UTF-8 MIME 编码、隐式 TLS + AUTH PLAIN、STARTTLS + AUTH LOGIN、自签证书拒绝、认证与收件人错误、超时、原始连接错误的分类，以及邮箱通道的脱敏、测试邮件、只提醒一次、回升重置、失败重试、与短信和 PushPlus 并行独立发送、配置重置等用例。SMTP 测试连接只访问本机自签证书模拟服务器；全部测试不发出真实邮件、短信或推送。
- 在本机 DSH **0.4.0-rc.1** 桌面界面重新加载后，确认余额卡片、今日已用和低余额提醒设置界面可用，设置对话框含 QQ 邮箱／高校邮箱、阿里云短信与 PushPlus 微信／QQ 三组控件，未配置时显示未设置状态。真实邮件、短信和 PushPlus 送达未实测：本机没有使用者提供的可用 SMTP、阿里云或 PushPlus 凭据；实际送达取决于使用者自己的账号与配置。

### 已知限制

- QQ 邮箱需在邮箱网页设置中开启 SMTP 并取得授权码，不是 QQ 登录密码。高校邮箱的 SMTP 主机、端口、加密方式和密码规则以学校邮箱服务说明为准；部分学校要求校内网络、应用专用密码或禁止第三方 SMTP。
- 邮箱发送直接连接你配置的 SMTP 服务器，使用独立的有界超时，不走短信和 PushPlus 所用的 HTTP 代理回退层。PushPlus 是可选第三方服务；其账号、实名、免费额度、频率限制、渠道绑定与展示规则由 PushPlus 决定。接口返回成功只代表请求被接受，不代表设备一定展示。
- 阈值仍按返回余额的数值比较，不做汇率换算；DSH 关闭后不会继续检查。阿里云短信的签名、模板和手机号限制不变。

## [v0.3.0](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.3.0) — 2026-12-29

### 新增

- **可选低余额短信提醒**：在余额详情浮层中新增短信提醒状态与设置入口；升级后首次取得余额快照时，如果尚未填写手机号，会自动弹出首次设置对话框。默认阈值为 `5.00`，余额严格低于阈值时触发。
- 短信通过**使用者自己的阿里云短信服务**发送：设置对话框可填写中国大陆 11 位手机号、阿里云 AccessKey ID/Secret、已审核的短信签名、模板代码、阈值和启用开关，并支持“发送测试短信”。
- 同一轮“跌破阈值”只提醒一次，余额回升到不低于阈值后重新布防；发送失败（网络、超时或阿里云错误）只保存脱敏错误码，并在 10 分钟后重试。
- 宿主每 60 秒独立检查一次，余额快照或设置变化后也会立即检查；发送复用 VPN/网络变化自适应的出站层。新增带鉴权的 `/_dsh/balance-radar/api/alerts` 本地接口，余额快照带脱敏的 `alerts` 状态。
- 短信设置保存在 DSH 凭据库（`BALANCE_RADAR_SMS_CONFIG`），浏览器只收到掩码手机号（如 `138******00`）和配置是否完整；提醒状态文件只含接收者短哈希和脱敏状态，不保存手机号、AccessKey、Secret 或短信正文。

### 验证

- 自动化离线测试增至 **73 项，全部通过**；新增手机号/阈值校验、阿里云 HMAC-SHA1 请求签名、凭据库保存与脱敏、只提醒一次/回升重置、失败退避及测试短信用例。使用模拟阿里云网关，不访问真实网络。
- 在本机 DSH 桌面界面重新加载后，检查首次设置对话框、脱敏状态和插件可用性。真实短信发送未实测：本机没有可用的阿里云签名、审核模板和 AccessKey；实际送达取决于使用者自己的阿里云短信服务。

### 已知限制

- 仅支持中国大陆 11 位手机号；短信费用与配额由使用者的阿里云账号承担。必须先开通阿里云短信服务并审核通过签名和模板，模板需支持 `${provider}`、`${balance}`、`${currency}`、`${threshold}` 四个变量。
- 阈值按返回余额的数值比较，不做汇率换算；DSH 关闭后不会继续检查。

## [v0.2.0](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.2.0) — 2026-12-28

### 新增

- DeepSeek 侧边栏卡片在余额和赠送余额之外新增 **今日已用**；详情浮层同时显示今日金额、币种、token 数、请求数和“本地时间今日 00:00 起统计”的口径说明。
- 今日用量由宿主端使用 DSH 已登录的官方 DeepSeek 账号登录态读取 Platform 用量汇总；不会把 API Key 或登录态交给浏览器，只返回脱敏后的汇总数字。API Key 名称、模型明细和其他身份字段不会出现在快照中。
- 日界线按浏览器本地时区计算，并按 IANA 时区处理夏令时切换日（23/25 小时）；金额直接汇总接口返回的十进制费用字符串（用 BigInt 精确相加，不经过浮点数舍入），token 与请求数分别汇总模型序列和函数序列。
- 今日用量是独立补充项：未登录官方账号时显示“—”并提示登录，请求失败或超时也只弱化该项提示，不隐藏正常余额；成功返回零消费时如实显示零，不误显示为“—”。
- 今日用量请求复用 v0.1.1 的 VPN/网络变化自适应出站层与共享预算；ChatGPT、Claude、OpenCode Go 的额度和余额逻辑保持不变。

### 验证

- 自动化离线测试由 55 项增至 **67 项，全部通过**；新增今日用量的本地日界线、夏令时边界、跨日缓存隔离、精确十进制汇总、真实响应结构、隐私剥离、API Key 隔离、失败降级和界面格式化/无障碍摘要用例。
- 在本机 DSH 官方 DeepSeek 账号上请求实际用量接口并用真实响应验证汇总结果；在 DSH 桌面界面中确认侧边栏卡片与详情浮层显示今日已用金额及 token/请求数。

### 已知限制

- 今日用量来自并非官方公开账单 API 的 Platform 用量接口，可能与服务端版本变化；金额仅供参考，以官方账单为准。
- 仅使用按量 API Key、未登录官方账号时，余额仍可显示，但今日用量不可用。

## [v0.1.1](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.1.1) — 2026-12-25

### 修复

- 解决连接 VPN 或网络路径变化后，余额卡片可能显示“连接失败”并持续不可用的问题。没有针对某个 VPN 品牌写死逻辑。
- 新增统一的出站网络层：DSH 原有 `fetch` 失败后，按预算自动改用全新直连、Windows 已启用系统代理或环境代理；记住刚刚成功的路线，下次失败再重新探测全部路线。支持 HTTP/HTTPS 与 SOCKS5 代理，遵守 `ProxyOverride` / `NO_PROXY`，并忽略 `ProxyEnable=0` 时的残留 `ProxyServer`。
- 临时连接失败时保留上次成功读数并标记 **重连中**，每 3 秒自动重试，同时保留 10 秒常规轮询与页面回到前台时的刷新。认证、权限或响应格式错误不会被误当成临时网络故障。
- 官方 DeepSeek 账户读取使用有界超时，仍然优先走官方余额；必要时可由 API Key 路径在剩余预算内接管。全部供应商请求共享 15 秒时限，错误结果不缓存。
- 保持紧凑的网络错误码（如 `network`、`timeout`），继续避免将响应正文、密钥或完整异常对象暴露到浏览器。

### 验证

- 自动化测试由 39 项增至 **55 项，全部通过**；新增 Windows 代理配置解析、绕过规则、环境代理、SOCKS5 调度、共享预算、官方账户超时、错误不缓存与旧读数保留等回归用例。
- 使用 DSH 自带的 Electron/undici 运行时验证了代理调度器可创建，并在本地测试服务器上实测了“默认连接失败 → 系统/环境代理或全新直连回退”的完整路径。
- 在 DSH 0.3.0-rc.5 桌面端、VPN 已连接的实际界面中手动刷新：遇到一次 `timeout` 时旧余额继续显示并转为“正在重连”，自动重试后恢复“实时”并刷新到最新余额。

## [v0.1.0](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.1.0) — 2026-12-25

余额雷达首个公开版本。

### 新增

- DSH 侧边栏账户行上方的余额雷达卡片：每 10 秒刷新，页面重新可见或聚焦时刷新，也可手动强制刷新。
- 点击卡片展开详情：各钱包/赠送余额、各额度窗口、套餐、credits、消费信息、更新时间和状态提示。
- **DeepSeek**：优先读取 DSH 官方账户服务；支持 `DEEPSEEK_API_KEY` 回退。
- **ChatGPT / Codex 订阅**：会话、每周、代码审查额度，以及接口返回的 credits / 消费上限。
- **Claude 订阅**：会话、每周、按模型额度，以及接口返回的 spend / extra usage。
- **OpenCode Go**：滚动、每周、每月额度窗口。
- 自适应 DSH 明暗主题；侧边栏展开时显示完整卡片，折叠时显示紧凑雷达图标。
- 宿主端凭据隔离：令牌不进入浏览器；本地接口需要 DSH 登录态；错误快照不含响应正文或密钥。
- 中英文界面、中英文文档与 MIT 许可证。

### 验证

- 在 DSH **0.3.0-rc.5** 桌面端作为本地 bundle 安装启用，实际读取并显示 DeepSeek 官方账户余额；卡片与详情浮层已通过界面检查。
- 离线测试 **39/39 通过**，覆盖供应商分类、响应规范化、凭据查找、缓存、并发合并、错误映射、脱敏、主题 token 和客户端冒烟测试。
- ChatGPT、Claude、OpenCode Go 的私有订阅接口使用样例数据测试；本机没有对应登录凭据，未做真实账号联网验证。

### 已知限制

- ChatGPT 和 Claude 的订阅用量接口为非官方私有接口，可能随时变化；不支持按量 API Key 的账单查询。
- 不自动刷新 OAuth 令牌；令牌失效后需在 DSH 或对应插件中重新登录。

## English

### v0.4.1 — 2026-12-29

Fixes the `通知请求失败：backend` error shown by every save and test button in the low-balance alert dialog. v0.4.0 mounted its alert settings endpoint as a DSH resource route, but DSH 0.4.0-rc.1 permits only `GET` / `HEAD` on resource routes and returned an empty HTTP 405 before plugin code ran. The client then produced the generic `backend` code when it could not parse the reply. This was not an SMTP credential or mail-server error. The alert endpoint now uses a standard Node HTTP handler for JSON POST requests, with the existing same-origin login authentication, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and a 32 KiB body limit. The read-only snapshot resource is unchanged. The offline suite remains at **93 passing tests** with new regression coverage for handler GET status, a valid save with masked response, invalid JSON, invalid method and oversized body. The fixed build was reloaded and checked in DSH 0.4.0-rc.1. v0.4.0 did not save the email settings entered in the dialog or send a test email; after updating, save the settings and use the test buttons again. No mail, SMS or PushPlus delivery module changed in this release.

### v0.4.0 — 2026-12-29

Low-balance alerts now offer a free email option alongside Aliyun SMS and PushPlus WeChat / QQ delivery. The email channel sends directly through the user's own SMTP server: QQ Mail (`smtp.qq.com`, usually port 465 with SSL/TLS and an authorization code rather than the QQ login password) or a university mailbox with its own host, port and encryption setting. It supports implicit SSL/TLS and STARTTLS, verifies TLS certificates and has no plaintext fallback. The dialog offers separate email, SMS and PushPlus controls and test buttons; switching encryption between SSL/TLS and STARTTLS automatically moves an untouched default port between 465 and 587. Email addresses are masked and SMTP passwords, authorization codes and PushPlus tokens are never echoed back. Messages are UTF-8 plain-text MIME containing the provider, balance, currency and threshold. PushPlus posts plain text over HTTPS and repeats the key amounts in the title. Each provider, currency and channel tracks its own below-threshold episode and 10-minute retry, so failures and settings changes remain independent. Settings live in DSH's credential store and the state file stores only a short recipient hash and sanitised delivery status, never credentials, addresses or message bodies. The offline suite grew from 73 to **93 passing tests** and covers SMTP helpers, MIME, implicit TLS with AUTH PLAIN, STARTTLS with AUTH LOGIN, certificate rejection, server rejection, timeouts, raw socket error classification, email credential masking, test mail, one-time/re-arm delivery, retries and independent email/SMS/PushPlus dispatch. SMTP tests use a local self-signed test server; no real email, SMS or push is sent. The updated plugin was reloaded and its balance, card, details and alert settings dialog checked in DSH 0.4.0-rc.1. Real mail, SMS and PushPlus delivery were not live-tested because no usable SMTP, Aliyun or PushPlus credentials were supplied; delivery depends on the user's own accounts and settings.

### v0.3.0 — 2026-12-29

Optional low-balance SMS alerts. The balance details popover now has an alert status row and settings dialog; on the first successful snapshot with no phone configured, the setup dialog opens automatically. The default threshold is 5.00 and an alert fires only when a returned cash balance is strictly below it. Messages are sent through the user's own Aliyun SMS service using an 11-digit mainland-China mobile number, AccessKey ID/Secret, an approved sign name, an approved template that supports `${provider}`, `${balance}`, `${currency}` and `${threshold}`, a threshold and an enable switch. The dialog also offers a test SMS. Each below-threshold episode alerts once and must recover to at least the threshold before re-arming; failed attempts wait 10 minutes before retrying. The host checks immediately after a snapshot or settings change and every 60 seconds while DSH is running, reuses the VPN-aware outbound transport, and mounts a new authenticated alerts endpoint. Settings live in DSH's credential store; the browser receives only a masked phone number and completion/status fields. The alert state file stores only a short recipient hash and sanitised delivery state, never a phone number, access key, secret or message body. The offline suite now has **73 passing tests**, adding phone/threshold canonicalisation, Aliyun HMAC-SHA1 request signing, credential validation and masking, one-time delivery/re-arm behaviour, failure backoff and test-SMS handling against a fake gateway. The setup dialog, reload and masked status were checked in the real DSH desktop UI. Real SMS delivery was not live-tested because no approved Aliyun signature, template and AccessKey were available here; delivery depends on the user's own Aliyun account. Only mainland-China numbers are accepted, the threshold compares numbers without FX conversion, and checks stop when DSH is closed.

### v0.2.0 — 2026-12-28

Today's usage update. The DeepSeek sidebar card now also shows **today's spend** alongside its balance and bonus wallets; the popover adds the amount, currency, token count, request count and a note that the period starts at 00:00 local time. The host reads Platform usage summaries with DSH's existing official DeepSeek sign-in, never sends the API key to that endpoint and exposes only stripped aggregate numbers to the browser. Local-day boundaries use the browser's IANA timezone, including 23/25-hour daylight-saving transition days; costs are summed exactly from decimal strings without floating-point rounding, and request/token totals cover both model and function series. Usage is supplementary: missing sign-in or a failed/time-out request only mutes that row, while a successfully returned zero renders as zero; a valid balance is never hidden. The requests reuse the v0.1.1 VPN/network-resilient transport and shared budget; ChatGPT, Claude and OpenCode Go balance/quota behaviour is unchanged. The offline suite grew from 55 to **67 passing tests** (local-day boundaries and DST transitions, cross-midnight cache isolation, exact decimals, real response shape, privacy stripping, API-key isolation, independent failure handling, UI formatting and accessible summary). The live response and desktop dock/popover were also verified with the official DeepSeek account on this machine. Today's usage uses an unofficial Platform usage endpoint for reference only; the official bill prevails, and an API key alone cannot access today's usage without the official account sign-in.

### v0.1.1 — 2026-12-25

Networking resilience update. Balance Radar no longer stays stuck on “connection failed” after connecting to a VPN or changing networks. If DSH's normal fetch fails, a budgeted transport retries over a fresh direct connection, the enabled Windows system proxy, or environment-configured HTTP/HTTPS/SOCKS5 proxies. It remembers the working route for the next poll, ignores disabled/stale proxy settings, and honors proxy bypass rules. Transient failures keep the last good reading marked **Reconnecting**, retry every 3 seconds and recover on the next poll or refresh; auth or schema errors replace stale data immediately. DeepSeek's official account read is time-bounded with an API-key fallback, and provider errors are not cached. Test suite expanded from 39 to **55 passing tests**; no runtime dependency was added. The bundled Electron/undici runtime was verified with local routing smoke tests. In the real DSH 0.3.0-rc.5 desktop UI with a VPN connected, a manual refresh hit a transient timeout, kept the last balance in Reconnecting state, and then recovered to a fresh Live reading after automatic retry.

### v0.1.0 — 2026-12-25

First public release of Balance Radar: an adaptive DSH sidebar dock and details popover for DeepSeek balance, ChatGPT / Codex subscription quota and credits, Claude subscription limits and spend, and OpenCode Go usage windows. Includes authenticated host-side credential handling, zh/en UI and documentation, an MIT license, and 39 passing offline tests. DeepSeek was verified live on DSH 0.3.0-rc.5 desktop; ChatGPT, Claude and OpenCode Go use private subscription endpoints and were verified against fixtures only.
