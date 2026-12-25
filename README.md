# Balance Radar

**English** · [简体中文](./README.zh.md)

**Current release: [v0.1.0 — first public release](https://github.com/lxwang98/dsh-balance-radar/releases/tag/v0.1.0)** · [Changelog](./CHANGELOG.md)

Balance Radar is a DeepSeek Harness (DSH) plugin that keeps the selected model's balance and subscription quota visible in the sidebar, directly above the account row.

- **DeepSeek** → shows the account balance (plus any bonus/granted balance) returned by the official DSH account service.
- **ChatGPT / Codex subscription** → shows the remaining session and weekly quota, plan, code-review quota/credits when returned by the usage endpoint.
- **Claude subscription** → shows the session and weekly limits, any model-scoped limits, and usage-based spend/extra-usage information when returned.
- **OpenCode Go** → shows monthly, weekly and rolling quota windows.
- Any other provider → shows an explicit “No balance source” state rather than guessing from the model name.

The dock refreshes every 10 seconds while the DSH page is visible, when the page regains focus, and on demand via **Refresh**. The signed-in DSH account stays the source of truth; nothing is sent to any third-party server other than the selected provider's own usage endpoint.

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
- A new session's selected provider is picked up automatically. A provider switch inside an existing session is picked up at the next poll.
- Host-side caching reduces provider calls: **8 seconds** for DeepSeek and **30 seconds** for the other providers. **Refresh** bypasses the cache (`force=1`); if another browser tab has just fetched the same provider, the host coalesces concurrent calls.
- The tiny card shows the main result (balance, or the top quota windows when there is no cash balance; in all cases the current provider and a live/stale indicator). Click it for all returned windows, balances, plan, credits, spend, timestamps and a refresh button.
- The card is labelled “实时 / Live” for a successfully retrieved snapshot. A transport error leaves the last result visible where possible with a stale indicator; a provider error is shown explicitly with a short reason and a detailed hint on click.

## Privacy and security

- **Credentials never reach the browser.** Token reading, provider requests and token hashing happen in the host half (`index.js` + `lib/service.js`). The client only receives a sanitised snapshot containing provider/model labels, quota numbers, balances (when returned), timestamps and compact error codes.
- The local API is `GET /_dsh/balance-radar/api/snapshot` with `auth: 'required'` on DSH's authenticated web server. It is not a public HTTP server and returns `Cache-Control: no-store`.
- Provider requests set `redirect: 'error'` so a redirect cannot forward a bearer token to another origin. Errors keep only compact codes (for example `auth_expired`, `rate_limited`, `invalid_response`), never response bodies or credentials. Tokens are used only as short one-way cache-key hashes on the host.
- Credential refs are resolved on every read, so rotating a key (or signing in again) is picked up without editing the plugin.
- No analytics, remote logic, or additional third-party service is used.

## Compatibility and limitations

- DeepSeek's account balance path is DSH's built-in account service and was verified live in DSH 0.3.0-rc.5. The optional DeepSeek API-key fallback follows the public DeepSeek `/user/balance` format.
- **ChatGPT usage and Claude subscription usage are unofficial/private endpoints**, not stable public APIs. Their response shapes may change. The host supports the schemas listed above and reports “unrecognized response” instead of crashing. Use of these endpoints may be subject to each provider's terms; this is a personal convenience display, not an official billing statement.
- The plugin does not refresh OAuth grants itself. If an access token has expired, sign in again in DSH (or refresh the credential in its owner plugin) and press **Refresh**. A 401/403 is reported as an expired login or missing permission.
- Only **subscription** quota is shown for ChatGPT and Claude. Pay-as-you-go API key usage is not shown. Cash balance is shown only when the provider actually returns it: DeepSeek wallets/credits, ChatGPT `credits`, or the Claude spend figure. “—” means the endpoint returned no cash-balance field.
- OpenCode Go's plugin route is considered a separate provider; a model named “Claude” served by OpenCode is reported as OpenCode Go's quota rather than queried through an unrelated Claude account.
- The sidebar must be expanded for the full card. In the collapsed rail it becomes a compact radar/alert icon with the full result in its tooltip; clicking it opens the same details popover.

## Verification status

- **Live:** installed and enabled as a local DSH bundle; the sidebar dock rendered real DeepSeek official-account snapshots, updated live as the balance changed, and its details popover opened in the DSH desktop window (UX review pass).
- **Automated offline tests:** **39/39 passing**. Coverage includes provider classification, normalisation for DeepSeek API/ChatGPT/Claude/OpenCode Go, selection precedence, credential lookup precedence (including OAuth grant and Claude vault), cache/force/concurrency behaviour, HTTP error mapping, secret redaction, manifest/client-loader smoke tests, adaptive theme-token checks, quota-first display logic, and host route sanitisation. Tests use representative fixtures and never perform a network request.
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
| `client.js` | DSH `window.__ModuleLoader__` browser bundle and sidebar UI |
| `locale/{en,zh}.json` | Bundle display metadata |
| `cordis.patch.yml` | Bundle mount patch |
| `icon.svg` | Bundle icon |
| `tests/*.test.mjs` | Offline Node tests |

## License

[MIT](./LICENSE) © 2026 lxwang98

Repository: <https://github.com/lxwang98/dsh-balance-radar>
