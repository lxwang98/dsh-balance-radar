# 更新日志 / Changelog

本项目采用[语义化版本](https://semver.org/lang/zh-CN/)。GitHub 上的正式版本见 [Releases](https://github.com/lxwang98/dsh-balance-radar/releases)。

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

### v0.1.0 — 2026-12-25

First public release of Balance Radar: an adaptive DSH sidebar dock and details popover for DeepSeek balance, ChatGPT / Codex subscription quota and credits, Claude subscription limits and spend, and OpenCode Go usage windows. Includes authenticated host-side credential handling, zh/en UI and documentation, an MIT license, and 39 passing offline tests. DeepSeek was verified live on DSH 0.3.0-rc.5 desktop; ChatGPT, Claude and OpenCode Go use private subscription endpoints and were verified against fixtures only.
