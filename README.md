# Balance Radar

**English** · [简体中文](./README.zh.md)

**Current release: [v0.3.0 — Low-balance SMS alerts](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.3.0)** · [Changelog](./CHANGELOG.md)

Balance Radar is a DeepSeek Harness (DSH) plugin that keeps the selected model's balance and subscription quota visible in the sidebar, directly above the account row.

- **DeepSeek** → shows the account balance (plus any bonus/granted balance) returned by the official DSH account service, together with **today's spend**, token count and request count.
- **ChatGPT / Codex subscription** → shows the remaining session and weekly quota, plan, code-review quota/credits when returned by the usage endpoint.
- **Claude subscription** → shows the session and weekly limits, any model-scoped limits, and usage-based spend/extra-usage information when returned.
- **OpenCode Go** → shows monthly, weekly and rolling quota windows.
- **Low-balance SMS alerts** → optionally texts a mainland-China phone number through your own Aliyun SMS account when a returned cash balance falls below your threshold (default 5.00).
- Any other provider → shows an explicit “No balance source” state rather than guessing from the model name.

The dock refreshes every 10 seconds while the DSH page is visible, when the page regains focus, and on demand via **Refresh**. A transient connectivity failure keeps the last good reading marked **Reconnecting**, retries every 3 seconds, and also recovers on the next normal poll or manual refresh. The signed-in DSH account stays the source of truth. Only the selected provider's own usage endpoint is queried, plus Aliyun's SMS gateway when you have explicitly configured SMS alerts.

## Requirements

- DeepSeek Harness **0.4.0-rc.1** (tested with v0.3.0; v0.2.0 was tested on 0.3.0-rc.5).
- Node.js ≥ 20 for tests and local development. The plugin itself has **no npm dependencies** and no build step.
- A DeepSeek account/API key, or an OAuth sign-in/credential for ChatGPT (Codex), Claude, or OpenCode Go.
- For SMS alerts only: a mainland-China 11-digit mobile number and your own Aliyun SMS service, including an approved sign name, approved template and a least-privilege AccessKey.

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

No plugin-specific config file is needed. Balance Radar reads the credentials already managed by DSH and chooses the source from the provider of the **currently selected session model** (falling back to DSH's default model for a new conversation). Optional SMS alert settings are entered in the plugin dialog and saved in DSH's credential store.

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

## Low-balance SMS alerts

The alert integration is optional and off by default in the sense that it cannot send anything until you configure your own Aliyun credentials. After upgrading, the first successful balance snapshot opens the SMS setup dialog while no phone number is configured. Closing it is allowed; the same dialog can always be reopened from **设置 / Set up** on the alert row in the balance details popover.

### What to enter

1. **Phone number**: an 11-digit mainland-China mobile number. Spaces, hyphens, `+86` or `0086` prefixes are accepted and normalised. The normalised number is stored on the host; only a masked form such as `138******00` is returned to the browser.
2. **Aliyun SMS settings**:
   - **AccessKey ID / AccessKey Secret** for a RAM user that is allowed to call the SMS `SendSms` action. Prefer a dedicated least-privilege RAM user over your Alibaba Cloud root account.
   - **SMS sign name** (`SignName`) that has been approved in Aliyun SMS.
   - **Template code** (`TemplateCode`, for example `SMS_…`) for an approved notification template.
3. **Threshold** (default `5.00`): an alert is sent when a returned cash balance is **strictly below** this number. The default is intended for the CNY DeepSeek wallet. For other currencies the amount is compared directly without exchange-rate conversion, so adjust the threshold if appropriate. Equal to the threshold is not an alert.
4. Leave **Enable SMS alerts** checked, save, and optionally press **发送测试短信 / Send test SMS**. A test sends the same template with `provider=余额雷达`, `balance=4.99`, `currency=CNY` and the configured threshold.

The template must accept these four variables: `${provider}`, `${balance}`, `${currency}`, `${threshold}`. Example: `【余额雷达】${provider} 余额 ${balance} ${currency}，已低于提醒阈值 ${threshold}。请及时充值。` Actual availability and variable rules depend on the template approved by Aliyun. The signature/template must be approved before real delivery will work.

### Delivery rules

- The host checks the same balance snapshot that the card displays. It checks immediately after a snapshot or settings change and has a 60-second background check while DSH is running. If DSH is closed, no checks run.
- An SMS is sent once for a low-balance episode. While the balance remains below the threshold, later polls do not resend. It is re-armed only after the balance recovers to **at least** the threshold and then drops below it again. Changing the phone number or threshold resets the tracking for the new configuration.
- If an SMS attempt fails (network, timeout or an Aliyun error such as `isv.BUSINESS_LIMIT_CONTROL`), the failure is recorded with a sanitised error code and the same episode is retried after **10 minutes**.
- SMS delivery uses the same VPN-aware outbound transport as balance reads and shares its timeout/route recovery. Alerts are supplementary: a failed SMS never hides the balance reading.
- To stop alerts entirely, open the dialog, clear **Enable SMS alerts**, and save. Disabling the bundle also stops the checks.

### Privacy and storage

- The phone number, AccessKey ID/Secret, sign name, template code, threshold and enabled flag are kept in DSH's credential store under `BALANCE_RADAR_SMS_CONFIG`; the secret and number are never returned to the browser after saving. The dialog shows only the masked number and whether each secret is already saved.
- The alert tracking file stores only a short one-way hash of the recipient, currency/threshold state and sanitised delivery status — no phone number, AccessKey or message body. On Windows it is normally `%USERPROFILE%\.dsh\balance-radar\alerts-<profile>.json` (or under `DSH_HOME` when set).
- A real alert sends the configured phone number and the template values (`provider`, `balance`, `currency`, `threshold`) to `https://dysmsapi.aliyuncs.com/` using Aliyun's HMAC-SHA1 RPC signature. No telemetry is added, and no other third party is contacted for SMS.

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

- **Credentials never reach the browser.** Token reading, provider requests and token hashing happen in the host half (`index.js` + `lib/service.js` + `lib/alerts.js`). The client only receives a sanitised snapshot containing provider/model labels, quota numbers, balances (when returned), aggregate daily-usage numbers, timestamps, compact error codes and masked SMS status. The DeepSeek account session used for daily usage is sent only to the official DeepSeek Platform usage API, with cross-origin redirects rejected.
- The local API is `GET /_dsh/balance-radar/api/snapshot` with `auth: 'required'` on DSH's authenticated web server. It is not a public HTTP server and returns `Cache-Control: no-store`.
- Provider requests set `redirect: 'error'` so a redirect cannot forward a bearer token to another origin. Errors keep only compact codes (for example `auth_expired`, `rate_limited`, `invalid_response`), never response bodies or credentials. Tokens are used only as short one-way cache-key hashes on the host.
- The network fallback only reads Windows proxy configuration and the proxy-related environment variables above. It does not enumerate VPN accounts, read VPN logs, or send telemetry. A proxy URL from system/environment configuration is used as the proxy endpoint; credentials embedded in a proxy URL are not logged or returned to the browser.
- Credential refs are resolved on every read, so rotating a key (or signing in again) is picked up without editing the plugin.
- No analytics or remote logic is used. Third-party network destinations are limited to the selected balance provider and, only when you enable SMS alerts, Aliyun's SMS endpoint.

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
- **Automated offline tests:** **73/73 passing**. Coverage includes all earlier provider and network tests, plus SMS phone/threshold canonicalisation and balance selection, Aliyun HMAC-SHA1 request signing, credential-store validation and masking, one-time below-threshold delivery and recovery, 10-minute failure retry behaviour, and test-SMS error handling. Tests use representative fixtures, a fake Aliyun gateway and fake transports; they never perform a real network request or send a real SMS.
- **Not live-verified in this profile:** ChatGPT, Claude and OpenCode Go subscription endpoints, because this DSH profile has no active login for those subscription services. Real SMS delivery is also not live-verified here because no approved Aliyun SMS account/signature/template was supplied; the signed request and all state transitions are covered with mocks. Actual carrier delivery depends on your Aliyun SMS service and template approval. The local setup dialog, masked status and plugin reload were checked in the real DSH desktop UI.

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
| `lib/alerts.js` | Low-balance SMS settings, Aliyun request signing, alert state and delivery |
| `client.js` | DSH `window.__ModuleLoader__` browser bundle and sidebar UI |
| `locale/{en,zh}.json` | Bundle display metadata |
| `cordis.patch.yml` | Bundle mount patch |
| `icon.svg` | Bundle icon |
| `tests/*.test.mjs` | Offline Node tests (including `tests/network.test.mjs`) |

## License

[MIT](./LICENSE) © 2026 lxwang98

Repository: <https://github.com/lxwang98/dsh-balance-radar>
