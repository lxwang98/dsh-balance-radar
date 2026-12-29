# Balance Radar

**English** · [简体中文](./README.zh.md)

**Current release: [v0.4.1 — Fix alert settings save and test delivery](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.4.1)** · [Changelog](./CHANGELOG.md)

Balance Radar is a DeepSeek Harness (DSH) plugin that keeps the selected model's balance and subscription quota visible in the sidebar, directly above the account row.

- **DeepSeek** → shows the account balance (plus any bonus/granted balance) returned by the official DSH account service, together with **today's spend**, token count and request count.
- **ChatGPT / Codex subscription** → shows the remaining session and weekly quota, plan, code-review quota/credits when returned by the usage endpoint.
- **Claude subscription** → shows the session and weekly limits, any model-scoped limits, and usage-based spend/extra-usage information when returned.
- **OpenCode Go** → shows monthly, weekly and rolling quota windows.
- **Low-balance alerts** → when a returned cash balance falls below your threshold (default 5.00), optionally sends an email directly through your own SMTP mailbox, texts a mainland-China phone number through your own Aliyun SMS account, or pushes to WeChat or QQ through PushPlus. Any one, two, or all three channels can be enabled.
- Any other provider → shows an explicit “No balance source” state rather than guessing from the model name.

The dock refreshes every 10 seconds while the DSH page is visible, when the page regains focus, and on demand via **Refresh**. A transient connectivity failure keeps the last good reading marked **Reconnecting**, retries every 3 seconds, and also recovers on the next normal poll or manual refresh. The signed-in DSH account stays the source of truth. Only the selected provider's own usage endpoint is queried, plus the SMTP server, Aliyun SMS gateway, or PushPlus endpoint when you have explicitly enabled the matching alert channel.

## Requirements

- DeepSeek Harness **0.4.0-rc.1** (tested with v0.4.0; v0.2.0 was tested on 0.3.0-rc.5).
- Node.js ≥ 20 for tests and local development. The plugin itself has **no npm dependencies** and no build step.
- A DeepSeek account/API key, or an OAuth sign-in/credential for ChatGPT (Codex), Claude, or OpenCode Go.
- For email alerts only: your own email account and SMTP access. QQ Mail uses `smtp.qq.com`, usually port 465 with SSL/TLS and an **authorization code** generated in QQ Mail settings (not your QQ login password). A university or organization mailbox can supply its own SMTP host, port, encryption mode, username and password or app-specific password; check your school's email help for SMTP availability and restrictions.
- For Aliyun SMS alerts only: a mainland-China 11-digit mobile number and your own Aliyun SMS service, including an approved sign name, approved template and a least-privilege AccessKey.
- For PushPlus WeChat / QQ alerts only: your own PushPlus token and a WeChat or QQ receiving channel bound/signed in through PushPlus. No Aliyun credentials are needed.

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

No plugin-specific config file is needed. Balance Radar reads the credentials already managed by DSH and chooses the source from the provider of the **currently selected session model** (falling back to DSH's default model for a new conversation). Optional low-balance alert settings are entered in the plugin dialog and saved in DSH's credential store.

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

## Low-balance email, SMS and WeChat / QQ push alerts

Low-balance alerts are optional and offer three independent channels:

- **Email (direct SMTP)** sends a free alert through your own mailbox. It works with QQ Mail and university or organization SMTP mailboxes; no paid SMS or PushPlus account is required.
- **Aliyun SMS** sends a text message to a mainland-China mobile number through your own Aliyun SMS account.
- **PushPlus** sends a WeChat or QQ push through your own PushPlus token.

Use any one, two, or all three. Nothing is sent until the matching credentials are saved and the master switch is on. After upgrading, the first successful balance snapshot opens the alert setup dialog when none of the three channels is configured. Closing it is allowed; the same dialog can always be reopened from **设置 / Set up** on the alert row in the balance details popover. Email alone needs no phone number or Aliyun credentials.

### Email: QQ Mail or a university mailbox

1. **Email address**: the address that should receive low-balance reminders. Only a masked form is returned to the browser after saving.
2. **SMTP server settings**:
   - **QQ Mail:** host `smtp.qq.com`, encryption **SSL/TLS**, port **465** (the default when that mode is chosen). Enable SMTP in QQ Mail's web settings and use the generated **authorization code** as the password. Your regular QQ login password will not work.
   - **University or organization mailbox:** enter the SMTP host, port, encryption mode and credentials documented by your school's email service. Many use port **587** with **STARTTLS**; some require an app-specific password, allow SMTP only from the campus network, or do not permit SMTP at all. The plugin does not guess these rules.
   - **Sender/username:** usually your complete email address. The envelope From and message From use the configured address; the dialog does not offer a separate display-name or arbitrary From field.
   - Switching encryption between SSL/TLS and STARTTLS automatically changes the port between 465 and 587 only while the port is still that encryption mode's untouched default. A custom port is preserved.
3. Turn on the **master low-balance alert switch**, enable **email alerts**, fill the fields, save, and optionally press **Send test email**. The test message is plain text in UTF-8 and says that it comes from Balance Radar. A real reminder contains the provider, balance, currency and threshold, without an HTML body.
4. SMTP runs directly over TLS. Implicit SSL/TLS (typically 465) and STARTTLS upgrade (typically 587) are supported; the server certificate is verified and there is **no plaintext fallback**. Authentication uses the configured mailbox password or authorization code. Errors are reduced to sanitised codes such as connection failure, certificate/TLS failure, authentication failure, rejected recipient or timeout, never the server's raw response or credentials.

### Aliyun SMS

1. **Phone number**: an 11-digit mainland-China mobile number. Spaces, hyphens, `+86` or `0086` prefixes are accepted and normalised. The normalised number is stored on the host; only a masked form such as `138******00` is returned to the browser.
2. **Aliyun SMS settings**:
   - **AccessKey ID / AccessKey Secret** for a RAM user that is allowed to call the SMS `SendSms` action. Prefer a dedicated least-privilege RAM user over your Alibaba Cloud root account.
   - **SMS sign name** (`SignName`) that has been approved in Aliyun SMS.
   - **Template code** (`TemplateCode`, for example `SMS_…`) for an approved notification template.
3. Turn on the **master low-balance alert switch**, fill the Aliyun SMS fields, save, and optionally press **Send test SMS**. A test sends the same template with `provider=余额雷达`, `balance=4.99`, `currency=CNY` and the configured threshold.

The template must accept these four variables: `${provider}`, `${balance}`, `${currency}`, `${threshold}`. Example: `【余额雷达】${provider} 余额 ${balance} ${currency}，已低于提醒阈值 ${threshold}。请及时充值。` Actual availability and variable rules depend on the template approved by Aliyun. The signature/template must be approved before real delivery will work.

### PushPlus WeChat / QQ push

1. Follow the instructions at [PushPlus](https://www.pushplus.plus/) to register/sign in, obtain your own **token**, and bind the WeChat or QQ channel that should receive messages. WeChat messages arrive through the PushPlus official account; for QQ, follow PushPlus's instructions to add its QQ bot and complete the binding.
2. Turn on the **master low-balance alert switch**, enable **WeChat / QQ push**, choose **WeChat** or **QQ**, paste the token and save. The token stays in the host credential store; the input is cleared after saving and the UI only says that one is saved — the full token is never echoed back.
3. Optionally press **Send test push**. The test message says it comes from Balance Radar and checks only the PushPlus channel. A real low-balance push includes the provider, balance, currency and threshold. The body is plain text and the title carries the provider, balance and threshold too, because some QQ plans display only the title.

PushPlus is a third-party service you choose to use. Account requirements, free allowances, rate limits and plan display rules are set by PushPlus. A successful API response means PushPlus accepted the request; it does not guarantee display on the device. Neither a test push nor a real alert can succeed without a valid token and a bound receiving channel.

### Threshold and delivery rules

- **Threshold** (default `5.00`): an alert is sent when a returned cash balance is **strictly below** this number. The default is intended for the CNY DeepSeek wallet. For other currencies the amount is compared directly without exchange-rate conversion, so adjust the threshold if appropriate. Equal to the threshold is not an alert.
- The host checks the same balance snapshot that the card displays. It checks immediately after a snapshot or settings change and has a 60-second background check while DSH is running. If DSH is closed, no checks run.
- For each provider, currency and active channel, one low-balance episode alerts once. While the balance remains below the threshold, later polls do not resend. It is re-armed only after the balance recovers to **at least** the threshold and then drops below it again. With multiple channels enabled, each notifies on the same crossing; each has its own deduplication and retry state, and failure in one does not block the others.
- Changing the phone number or threshold resets all alert tracking. Changing email settings or the email enabled state resets only email tracking; changing the PushPlus token, channel or enabled state resets only PushPlus tracking. Aliyun SMS tracking is left untouched in each case.
- If an attempt fails (network, timeout, SMTP error, or an Aliyun / PushPlus error), the failure is recorded with a sanitised code and the same episode is retried after **10 minutes**. Examples are `smtp_auth`, `aliyun_isv.BUSINESS_LIMIT_CONTROL` and `pushplus_903`; raw provider or SMTP error text is not exposed to the browser.
- Aliyun SMS and PushPlus use the same VPN-aware outbound transport as balance reads and share its timeout/route recovery. Email connects directly to the SMTP server you chose with a bounded timeout. Alerts are supplementary: a failed notification never hides or changes the balance reading.
- To stop alerts entirely, open the dialog, clear the master low-balance alert switch, and save. Disabling the bundle also stops the checks.

### Privacy and storage

- The email address, SMTP host/port/encryption/username/password, phone number, Aliyun AccessKey ID/Secret, sign name, template code, PushPlus token, push channel, threshold and enable switches are kept in DSH's credential store under `BALANCE_RADAR_SMS_CONFIG`. SMTP passwords, authorization codes, full email addresses, phone numbers and tokens are never returned to the browser after saving. The dialog shows only masked recipient details and whether each secret is already saved.
- The alert tracking file stores only short one-way hashes of recipients, currency/threshold state and sanitised delivery status — no email address, phone number, AccessKey, SMTP password, PushPlus token or message body. On Windows it is normally `%USERPROFILE%\.dsh\balance-radar\alerts-<profile>.json` (or under `DSH_HOME` when set).
- A real email connects to your configured SMTP server and sends the provider, balance, currency and threshold in the message. No third-party mail API is used. A real SMS sends the configured phone number and template values (`provider`, `balance`, `currency`, `threshold`) to `https://dysmsapi.aliyuncs.com/` using Aliyun's HMAC-SHA1 RPC signature. When PushPlus is enabled, its token, title, plain-text content, selected channel and template type are sent by HTTPS POST to `https://www.pushplus.plus/send`. No telemetry is added, and no other third party is contacted for alerts.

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

- **Credentials never reach the browser.** Token reading, provider requests and token hashing happen in the host half (`index.js` + `lib/service.js` + `lib/alerts.js`). The client only receives a sanitised snapshot containing provider/model labels, quota numbers, balances (when returned), aggregate daily-usage numbers, timestamps, compact error codes and masked alert status. The DeepSeek account session used for daily usage is sent only to the official DeepSeek Platform usage API, with cross-origin redirects rejected.
- The local API is `GET /_dsh/balance-radar/api/snapshot` with `auth: 'required'` on DSH's authenticated web server. It is not a public HTTP server and returns `Cache-Control: no-store`.
- Provider requests set `redirect: 'error'` so a redirect cannot forward a bearer token to another origin. Errors keep only compact codes (for example `auth_expired`, `rate_limited`, `invalid_response`), never response bodies or credentials. Tokens are used only as short one-way cache-key hashes on the host.
- The network fallback only reads Windows proxy configuration and the proxy-related environment variables above. It does not enumerate VPN accounts, read VPN logs, or send telemetry. A proxy URL from system/environment configuration is used as the proxy endpoint; credentials embedded in a proxy URL are not logged or returned to the browser.
- Credential refs are resolved on every read, so rotating a key (or signing in again) is picked up without editing the plugin.
- No analytics or remote logic is used. Network destinations are limited to the selected balance provider and, only when you enable the corresponding alert channel, your configured SMTP server, Aliyun's SMS endpoint or PushPlus's HTTPS send endpoint.

## Compatibility and limitations

- DeepSeek's account balance path is DSH's built-in account service and was verified live in DSH (0.3.0-rc.5 through 0.4.0-rc.1). The optional DeepSeek API-key fallback follows the public DeepSeek `/user/balance` format.
- **DeepSeek's today's spend** comes from Platform's authenticated usage summaries (`/api/v0/usage/by_api_key/amount` and `/cost`). Those are private endpoints rather than a documented billing API; the reading is only available for the signed-in official account, may change with the backend, and is for reference only. An API key alone does not grant access to that account's usage.
- **ChatGPT usage and Claude subscription usage are unofficial/private endpoints**, not stable public APIs. Their response shapes may change. The host supports the schemas listed above and reports “unrecognized response” instead of crashing. Use of these endpoints may be subject to each provider's terms; this is a personal convenience display, not an official billing statement.
- The plugin does not refresh OAuth grants itself. If an access token has expired, sign in again in DSH (or refresh the credential in its owner plugin) and press **Refresh**. A 401/403 is reported as an expired login or missing permission.
- Only **subscription** quota is shown for ChatGPT and Claude. Pay-as-you-go API key usage is not shown. Cash balance is shown only when the provider actually returns it: DeepSeek wallets/credits, ChatGPT `credits`, or the Claude spend figure. “—” means the endpoint returned no cash-balance field.
- OpenCode Go's plugin route is considered a separate provider; a model named “Claude” served by OpenCode is reported as OpenCode Go's quota rather than queried through an unrelated Claude account.
- The sidebar must be expanded for the full card. In the collapsed rail it becomes a compact radar/alert icon with the full result in its tooltip; clicking it opens the same details popover.

## Verification status

- **Live:** installed and enabled as a local DSH bundle; the sidebar dock rendered real DeepSeek official-account snapshots, updated live as the balance changed, and its details popover opened in the DSH desktop window. In v0.1.1, with a VPN connected, a manual refresh hit a transient timeout: the last balance stayed visible as **Reconnecting**, then an automatic retry returned to **Live** with a newer balance. The fallback transport was also exercised against local test servers using DSH's bundled Electron/undici runtime. In v0.2.0 the installed DSH desktop plugin was observed showing today's spend beside the live balance; its popover showed today's amount, token and request counts, and the local-day note. A direct request to the official-account usage API at the same time, normalised by the plugin's own aggregation code, matched the displayed figures. The v0.3.0 and v0.4.0 builds were reloaded on DSH 0.4.0-rc.1 and the card, details popover and alert settings dialog were checked in the real desktop UI. The v0.4.0 dialog showed the email (QQ Mail / university mailbox), Aliyun SMS and PushPlus WeChat/QQ controls together and the unconfigured state. Email, SMS and PushPlus request handling are covered by offline tests; this automated verification did not send a real email, SMS or push. **v0.4.1** fixes save/test buttons returning `backend`: DSH resource routes accept only GET/HEAD and answered POST with an empty 405. The alerts endpoint now uses a standard HTTP handler; tests exercise the real Node request/response path for GET status, a valid save, invalid JSON, oversized bodies and invalid methods, and the repaired dialog was checked in local DSH 0.4.0-rc.1.
- **Automated offline tests:** **93/93 passing**. Coverage includes all earlier provider and network tests, plus SMS phone/threshold canonicalisation and balance selection, SMTP address/port/password validation, RFC 5322 UTF-8 MIME encoding, implicit TLS with AUTH PLAIN, STARTTLS with AUTH LOGIN, self-signed certificate rejection, SMTP authentication/recipient/timeout/raw-socket error classification, Aliyun HMAC-SHA1 request signing, credential-store validation and masking for email, Aliyun and PushPlus, one-time below-threshold delivery and recovery, 10-minute failure retry behaviour, independent deduplication and retry for all three channels, test-message handling, and plain-text formatting. Tests use representative fixtures, a local self-signed test SMTP server, fake gateways and fake transports; they never connect to a real mail service or send a real email, SMS or push.
- **Not live-verified in this profile:** ChatGPT, Claude and OpenCode Go subscription endpoints, because this DSH profile has no active login for those subscription services. Real email, SMS and PushPlus delivery were not exercised by the automated checks; actual delivery depends on your own SMTP, Aliyun SMS and PushPlus accounts, mailbox settings, approved templates and bound channels. Request structures, TLS/AUTH, error handling and state transitions are covered offline. The local setup dialog, masked status and plugin reload were checked in the real DSH desktop UI.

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
| `lib/alerts.js` | Low-balance alert settings and state across email, Aliyun SMS and PushPlus |
| `lib/smtp.js` | Dependency-free SMTP email transport: implicit SSL/TLS, STARTTLS, AUTH and MIME |
| `client.js` | DSH `window.__ModuleLoader__` browser bundle and sidebar UI |
| `locale/{en,zh}.json` | Bundle display metadata |
| `cordis.patch.yml` | Bundle mount patch |
| `icon.svg` | Bundle icon |
| `tests/*.test.mjs` | Offline Node tests (including `tests/network.test.mjs`) |

## License

[MIT](./LICENSE) © 2026 lxwang98

Repository: <https://github.com/lxwang98/dsh-balance-radar>
