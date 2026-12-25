# 更新日志 / Changelog

本项目采用[语义化版本](https://semver.org/lang/zh-CN/)。GitHub 上的正式版本见 [Releases](https://github.com/lxwang98/dsh-balance-radar/releases)。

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

### v0.1.1 — 2026-12-25

Networking resilience update. Balance Radar no longer stays stuck on “connection failed” after connecting to a VPN or changing networks. If DSH's normal fetch fails, a budgeted transport retries over a fresh direct connection, the enabled Windows system proxy, or environment-configured HTTP/HTTPS/SOCKS5 proxies. It remembers the working route for the next poll, ignores disabled/stale proxy settings, and honors proxy bypass rules. Transient failures keep the last good reading marked **Reconnecting**, retry every 3 seconds and recover on the next poll or refresh; auth or schema errors replace stale data immediately. DeepSeek's official account read is time-bounded with an API-key fallback, and provider errors are not cached. Test suite expanded from 39 to **55 passing tests**; no runtime dependency was added. The bundled Electron/undici runtime was verified with local routing smoke tests. In the real DSH 0.3.0-rc.5 desktop UI with a VPN connected, a manual refresh hit a transient timeout, kept the last balance in Reconnecting state, and then recovered to a fresh Live reading after automatic retry.

### v0.1.0 — 2026-12-25

First public release of Balance Radar: an adaptive DSH sidebar dock and details popover for DeepSeek balance, ChatGPT / Codex subscription quota and credits, Claude subscription limits and spend, and OpenCode Go usage windows. Includes authenticated host-side credential handling, zh/en UI and documentation, an MIT license, and 39 passing offline tests. DeepSeek was verified live on DSH 0.3.0-rc.5 desktop; ChatGPT, Claude and OpenCode Go use private subscription endpoints and were verified against fixtures only.
