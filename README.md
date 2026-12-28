# Balance Radar

**English** · [简体中文](./README.zh.md)

**Current release: [v0.2.0 — Today's usage](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.2.0)** · [Changelog](./CHANGELOG.md)

Balance Radar is a DeepSeek Harness (DSH) plugin that keeps the selected model's balance and subscription quota visible in the sidebar, directly above the account row.

- **DeepSeek** → shows the account balance (plus any bonus/granted balance) returned by the official DSH account service, together with **today's spend**, token count and request count.
- **ChatGPT / Codex subscription** → shows the remaining session and weekly quota, plan, code-review quota/credits when returned by the usage endpoint.
- **Claude subscription** → shows the session and weekly limits, any model-scoped limits, and usage-based spend/extra-usage information when returned.
- **OpenCode Go** → shows monthly, weekly and rolling quota windows.
- Any other provider → shows an explicit “No balance source” state rather than guessing from the model name.

The dock refreshes every 10 seconds while the DSH page is visible, when the page regains focus, and on demand via **Refresh**. A transient connectivity failure keeps the last good reading marked **Reconnecting**, retries every 3 seconds, and also recovers on the next normal poll or manual refresh. The signed-in DSH account stays the source of truth; nothing is sent to any third-party server other than the selected provider's own usage endpoint.

## Requirements

- DeepSeek Harness **0.3.0-rc.5** (tested) on the web/desktop UI.
- Node.js ≥ 20 for tests and local development. The plugin itself has **no npm dependencies** and no build step.
- A DeepSeek account/API key, or an OAuth sign-in/credential for ChatGPT (Codex), Claude, or OpenCode Go.

## Install

1. Clone this repository (or download the [latest release archive](https://github.com/lxwang98/dsh-balance-radar/releases/latest)) and keep the folder intact.
2. In DSH, open **Plugins** → the plugin manager's bundle installation, and install this folder as a **local bundle**:

   ```text
   <path-to>\dsh-balance-radar
   ```

   For an agent using DSH's built-in plugin manager, the equivalent operation is `plugin_manager install_bundle` targeting this folder.
3. Enable the bundle if your DSH profile asks you to. The bundle adds the `balance-radar` entry to the profile patch and the client-side `balance-radar` sidebar action.
4. The **余额雷达 / Balance Radar** card appears above the account row at the bottom-left of the sidebar. Click it to open the details, close it with the × button or `Esc`, and use **刷新 / Refresh** to force a fresh request.

To remove it, disable/uninstall the `dsh-balance-radar` bundle in the same plugin manager.

## Data sources and configuration

No plugin-specific config file is needed. Balance Radar reads the credentials already managed by DSH and chooses the source from the provider of the **currently selected session model** (falling back to DSH's default model for a new conversation).

### DeepSeek

1. The preferred source is the official **DSH DeepSeek account service** (`deepseekAccount.getBalance`), i.e. the same signed-in account shown at the bottom-left. It returns the normal balance and bonus wallets.
2. If that account is unavailable or returns no balance, the plugin falls back to DeepSeek Platform's `GET https://api.deepseek.com/user/balance` using the `DEEPSEEK_API_KEY` credential ref. The card marks the total as “余额 / Balance” and shows granted balance as a bonus.
3. **Today's usage** is a separate reading alongside the balance. When an official DeepSeek account is signed in through DSH, the host uses that account's own session to read DeepSeek Platform's usage summary: the amount spent from local 00:00 today until now (in the browser's timezone), plus token and request counts. The sidebar card shows the amount; the details popover also shows currency, tokens, requests and the measurement period.
   - This is an unofficial Platform usage endpoint, not a public billing API. The plugin sends only the account session and required client metadata to it, never the DeepSeek API key; API-key names, model details and other identifying fields returned by the endpoint are discarded before the summary reaches the browser.
   - With only an API key and no official DSH account sign-in, the card shows “—” for today's usage and explains that sign-in is needed; the balance is unaffected. A failed or timed-out usage request likewise degrades only this supplementary reading and never hides a valid balance.
   - Costs are summed from the returned decimal values without intermediate rounding. They are **for reference only; DeepSeek's official bill prevails**. The private endpoint may change without notice.

### ChatGPT / Codex

Provider routes such as `openai-codex`, `openai`, `chatgpt` and `codex` use ChatGPT's usage response from:

```text
GET https://chatgpt.com/backend-api/wham/usage
```

Credentials are looked up in this order:

1. DSH's pi-ai OAuth grant record `llm-pi-ai/openai-codex` (created by signing in to a ChatGPT/Codex subscription account in DSH). The account id is read from the signed-in grant/JWT.
2. Credential ref `OPENAI_CODEX_ACCESS_TOKEN` (and optional `OPENAI_CODEX_ACCOUNT_ID` when the JWT does not expose one).

The result shows the returned plan, remaining 5-hour/session and weekly windows, a monthly spend cap or code-review window when present, and any **credits balance** object returned by the endpoint. If the response only carries credits, the card still shows the credit balance.

An OpenAI **API key is not accepted here**: it cannot read ChatGPT subscription usage. Use an OAuth sign-in/grant for the subscription account.

### Claude

Provider routes `anthropic`, `claude`, `claude-subscription`, `claude-oauth`, `claude-code` and `claude-max` use:

```text
GET https://api.anthropic.com/api/oauth/usage
```

Credentials are looked up in this order:

1. DSH's pi-ai OAuth grant record `llm-pi-ai/anthropic` (when the access token is a Claude OAuth token, `sk-ant-oat…`).
2. The active account in the JSON vault referenced by `CLAUDE_SUBSCRIPTION_ACCOUNTS` (compatible with the `dsh-claude-subscription` plugin's vault; accounts are read from that credential ref, never modified).
3. Credential refs `ANTHROPIC_OAUTH_TOKEN`, then `CLAUDE_CODE_OAUTH_TOKEN`.

The parser accepts both Claude's current `limits` schema (`session`, `weekly_all`, `weekly_scoped`, model scopes) and the legacy `five_hour` / `seven_day*` fields. It displays remaining quota and any monetary usage/spend and extra-usage figures returned by the endpoint.

An Anthropic **API key is intentionally not treated as a subscription login**. API-key billing cannot be read from this OAuth usage endpoint.

### OpenCode Go

Provider routes starting with `opencode` use:

```text
GET https://opencode.ai/zen/go/v1/usage
```

The key is read from `OPENCODE_GO_API_KEY`, falling back to the historical `OPENCODE_API_KEY`. The response's `rolling`, `weekly` and `monthly` consumed percentages are shown as **remaining** percentages. OpenCode Go is a separate subscription, so it is shown only when the selected model's provider is an OpenCode route.

## What “real-time” means

- The sidebar dock polls the local DSH route every **10 seconds** while the page is visible; it also refreshes on focus/visibility changes.
- If a poll fails because the network changes (for example a VPN connects, reconnects, or switches route), the last good reading stays visible with a **Reconnecting** indicator and a retry runs every **3 seconds**. A manual **Refresh** takes over immediately. Expired logins and permission errors are not treated as transient and replace the old reading with the actual error.
- A new session's selected provider is picked up automatically. A provider switch inside an existing session is picked up at the next poll.
- Host-side caching reduces provider calls: **8 seconds** for DeepSeek and **30 seconds** for the other providers. **Refresh** bypasses the cache (`force=1`); if another browser tab has just fetched the same provider, the host coalesces concurrent calls.
- The tiny card shows the main result (balance, or the top quota windows when there is no cash balance; in all cases the current provider and a live/stale indicator). DeepSeek also shows today's spend on the card and in its accessible summary. Click it for all returned windows, balances, today's usage, plan, credits, spend, timestamps and a refresh button.
- The card is labelled “实时 / Live” only for a successfully retrieved snapshot. A transient transport error leaves the last result visible with **重连中 / Reconnecting**; a provider error is shown explicitly with a short reason and a detailed hint on click.

## Network changes and VPNs

Balance Radar has no VPN-vendor-specific logic. A VPN is one reason the network path can change, so the host transport is designed to recover from any network-path change:

- The normal DSH `fetch` is always tried first. If it fails or times out, the host retries with a fresh direct connection and then with any enabled proxy candidates. It remembers the route that just worked so the next poll is fast again; a later failure clears that preference and tries the full route list again on the following poll.
- On Windows, the host reads the current-user Internet Settings and uses `ProxyServer` **only when `ProxyEnable` is on**. This avoids a common VPN artifact: a stale `ProxyServer` value left behind after the VPN client disconnects. `ProxyOverride` and `NO_PROXY` bypass rules are respected. HTTP/HTTPS and SOCKS5 proxy endpoints are supported.
- `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` (and their lowercase forms) are also considered when the normal path fails. The local DSH API itself is never sent through a proxy; only requests to the selected provider's HTTPS endpoint are retried.
- Every retry shares the same **15-second** host budget with the first attempt. A slow route cannot consume the entire budget, so a healthy fallback still has time to answer. Provider requests still use `redirect: 'error'`.
- Proxy-capable fallback reuses the `undici` package bundled with DSH; no separate dependency or installation step is added. If that bundled transport is unavailable, the normal DSH fetch path still works as before.

## Privacy and security

- **Credentials never reach the browser.** Token reading, provider requests and token hashing happen in the host half (`index.js` + `lib/service.js`). The client only receives a sanitised snapshot containing provider/model labels, quota numbers, balances (when returned), aggregate daily-usage numbers, timestamps and compact error codes. The DeepSeek account session used for daily usage is sent only to the official DeepSeek Platform usage API, with cross-origin redirects rejected.
- The local API is `GET /_dsh/balance-radar/api/snapshot` with `auth: 'required'` on DSH's authenticated web server. It is not a public HTTP server and returns `Cache-Control: no-store`.
- Provider requests set `redirect: 'error'` so a redirect cannot forward a bearer token to another origin. Errors keep only compact codes (for example `auth_expired`, `rate_limited`, `invalid_response`), never response bodies or credentials. Tokens are used only as short one-way cache-key hashes on the host.
- The network fallback only reads Windows proxy configuration and the proxy-related environment variables above. It does not enumerate VPN accounts, read VPN logs, or send telemetry. A proxy URL from system/environment configuration is used as the proxy endpoint; credentials embedded in a proxy URL are not logged or returned to the browser.
- Credential refs are resolved on every read, so rotating a key (or signing in again) is picked up without editing the plugin.
- No analytics, remote logic, or additional third-party service is used.

## Compatibility and limitations

- DeepSeek's account balance path is DSH's built-in account service and was verified live in DSH 0.3.0-rc.5. The optional DeepSeek API-key fallback follows the public DeepSeek `/user/balance` format.
- **DeepSeek's today's spend** comes from Platform's authenticated usage summaries (`/api/v0/usage/by_api_key/amount` and `/cost`). Those are private endpoints rather than a documented billing API; the reading is only available for the signed-in official account, may change with the backend, and is for reference only. An API key alone does not grant access to that account's usage.
- **ChatGPT usage and Claude subscription usage are unofficial/private endpoints**, not stable public APIs. Their response shapes may change. The host supports the schemas listed above and reports “unrecognized response” instead of crashing. Use of these endpoints may be subject to each provider's terms; this is a personal convenience display, not an official billing statement.
- The plugin does not refresh OAuth grants itself. If an access token has expired, sign in again in DSH (or refresh the credential in its owner plugin) and press **Refresh**. A 401/403 is reported as an expired login or missing permission.
- Only **subscription** quota is shown for ChatGPT and Claude. Pay-as-you-go API key usage is not shown. Cash balance is shown only when the provider actually returns it: DeepSeek wallets/credits, ChatGPT `credits`, or the Claude spend figure. “—” means the endpoint returned no cash-balance field.
- OpenCode Go's plugin route is considered a separate provider; a model named “Claude” served by OpenCode is reported as OpenCode Go's quota rather than queried through an unrelated Claude account.
- The sidebar must be expanded for the full card. In the collapsed rail it becomes a compact radar/alert icon with the full result in its tooltip; clicking it opens the same details popover.

## Verification status

- **Live:** installed and enabled as a local DSH bundle; the sidebar dock rendered real DeepSeek official-account snapshots, updated live as the balance changed, and its details popover opened in the DSH desktop window (UX review pass). In v0.1.1, with a VPN connected, a manual refresh hit a transient timeout: the last balance stayed visible as **Reconnecting**, then an automatic retry returned to **Live** with a newer balance. The fallback transport was also exercised against local test servers using DSH's bundled Electron/undici runtime. In v0.2.0 the installed DSH desktop plugin was observed showing today's spend beside the live balance; its popover showed today's amount, token and request counts, and the local-day note. A direct request to the official-account usage API at the same time, normalised by the plugin's own aggregation code, matched the displayed figures.
- **Automated offline tests:** **67/67 passing**. Coverage includes provider classification, normalisation for DeepSeek API/ChatGPT/Claude/OpenCode Go, DeepSeek daily-usage local-day boundaries and DST transitions, cross-midnight cache isolation, exact decimal cost summation, real response shape, privacy-field stripping, API-key isolation and independent failure degradation, selection precedence, credential lookup precedence (including OAuth grant and Claude vault), cache/force/concurrency behaviour, HTTP error mapping, secret redaction, manifest/client-loader smoke tests, adaptive theme-token checks, quota-first display logic, daily-usage formatting and em-dash degradation, host route sanitisation, Windows/environment proxy parsing, proxy-bypass rules, shared request deadlines, proxy/direct fallback selection, bounded official-account requests, transient-error recovery and stale-reading retention. Tests use representative fixtures and fake transports; they never perform a real network request.
- **Not live-verified in this profile:** ChatGPT, Claude and OpenCode Go subscription endpoints, because this DSH profile has no active login for those subscription services. They are implemented and covered by fixture tests; results depend on the provider continuing to serve these endpoints.

## Development

```bash
# Node.js 20+; no install step is required
npm test          # node:test unit/smoke tests
npm run check     # syntax check all JavaScript entry points
```

Layout:

| File | Purpose |
| --- | --- |
| `index.js` | Host plugin entry and authenticated local route |
| `lib/core.js` | Pure provider classification and response normalisation |
| `lib/service.js` | Host credential lookup, provider requests, caching, error mapping |
| `lib/network.js` | Budgeted outbound transport with system/environment proxy discovery and fresh-connection fallback |
| `client.js` | DSH `window.__ModuleLoader__` browser bundle and sidebar UI |
| `locale/{en,zh}.json` | Bundle display metadata |
| `cordis.patch.yml` | Bundle mount patch |
| `icon.svg` | Bundle icon |
| `tests/*.test.mjs` | Offline Node tests (including `tests/network.test.mjs`) |

## License

[MIT](./LICENSE) © 2026 lxwang98

Repository: <https://github.com/lxwang98/dsh-balance-radar>
