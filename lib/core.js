/**
 * Pure provider classification and response normalisation for Balance Radar.
 *
 * This file deliberately has no imports so it can be exercised with Node's
 * built-in test runner without the DeepSeek Harness runtime.
 */

export const DEEPSEEK_API_BALANCE_URL = 'https://api.deepseek.com/user/balance'
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/backend-api/wham/usage'
export const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'
export const OPENCODE_USAGE_URL = 'https://opencode.ai/zen/go/v1/usage'

export const CLAUDE_CLI_VERSION = '2.1.280'

/** @typedef {'deepseek' | 'chatgpt' | 'claude' | 'opencode-go' | 'unsupported'} BalanceKind */

/**
 * Map a provider route id (as reported by the selected model) to the billing
 * source that can describe it. Do not guess from arbitrary third-party model
 * names: a Claude model served by an unrelated router has its own billing.
 *
 * @param {unknown} provider
 * @returns {BalanceKind}
 */
export function classifyProvider(provider) {
  const id = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  if (!id) return 'unsupported'
  if (/^opencode(?:[-_.]|$)/.test(id)) return 'opencode-go'
  if (/^deepseek(?:[-_.]|$)/.test(id)) return 'deepseek'
  if (/^(?:openai(?:[-_.](?:codex|chatgpt|subscription))?|chatgpt|codex)(?:[-_.]|$)/.test(id)) {
    return 'chatgpt'
  }
  if (/^(?:anthropic|claude)(?:[-_.](?:subscription|oauth|code|max))?$/.test(id)) return 'claude'
  return 'unsupported'
}

/** @param {unknown} value */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value @param {number} min @param {number} max */
function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

/**
 * Keep a validated decimal string exactly as the provider sent it. Balances
 * are money, so they never travel through floating point in this module.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizeMoney(value) {
  let text
  if (typeof value === 'number' && Number.isFinite(value)) text = String(value)
  else if (typeof value === 'string') text = value.trim().replace(/,/g, '')
  else return null
  if (!text || text.length > 48 || !/^-?\d+(?:\.\d+)?$/.test(text)) return null
  return Number.isFinite(Number(text)) ? text : null
}

/** @param {unknown} value @returns {string | null} */
export function normalizeCurrency(value) {
  if (typeof value !== 'string') return null
  const currency = value.trim().toUpperCase()
  return /^[A-Z]{3}$/.test(currency) ? currency : null
}

/**
 * @param {unknown} wallets
 * @param {'balance' | 'bonus'} role
 */
export function normalizeWallets(wallets, role = 'balance') {
  if (!Array.isArray(wallets)) return []
  const out = []
  for (const wallet of wallets) {
    if (!isRecord(wallet)) continue
    const currency = normalizeCurrency(wallet.currency)
    const amount = normalizeMoney(wallet.balance)
    if (!currency || amount === null) continue
    out.push({ currency, amount, role })
  }
  return out
}

/**
 * Convert the DeepSeek Platform `/user/balance` document.
 *
 * @param {unknown} payload
 * @returns {{ status: 'ok', balances: Array<{currency:string,amount:string,role:'balance'}>, bonusBalances: Array<{currency:string,amount:string,role:'bonus'}>, accountAvailable: boolean } | { status: 'error', errorCode: string }}
 */
export function normalizeDeepSeekApiBalance(payload) {
  const root = isRecord(payload) ? payload : null
  const infos = root && Array.isArray(root.balance_infos) ? root.balance_infos : []
  const balances = []
  const bonusBalances = []
  for (const raw of infos) {
    const info = isRecord(raw) ? raw : null
    if (!info) continue
    const currency = normalizeCurrency(info.currency)
    const total = normalizeMoney(info.total_balance)
    if (!currency || total === null) continue
    balances.push({ currency, amount: total, role: 'balance' })
    const granted = normalizeMoney(info.granted_balance)
    if (granted !== null) bonusBalances.push({ currency, amount: granted, role: 'bonus' })
  }
  if (!balances.length) return { status: 'error', errorCode: 'invalid_response' }
  return { status: 'ok', balances, bonusBalances, accountAvailable: root.is_available !== false }
}

/** @param {unknown} raw @param {number} nowMs */
export function toResetIso(raw, nowMs = Date.now()) {
  if (typeof raw === 'string' && raw.trim()) {
    const ms = Date.parse(raw)
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null
  }
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null
  // Unix seconds from upstream. Very large numbers are already milliseconds.
  const ms = raw > 1e12 ? raw : raw * 1000
  const date = new Date(ms)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

/** @param {unknown} window */
function resetAtFromWindow(window, nowMs) {
  if (!isRecord(window)) return null
  if (typeof window.reset_after_seconds === 'number' && Number.isFinite(window.reset_after_seconds) && window.reset_after_seconds > 0) {
    return new Date(nowMs + Math.round(window.reset_after_seconds * 1000)).toISOString()
  }
  return toResetIso(window.resets_at ?? window.resetsAt ?? window.reset_at, nowMs)
}

/** @param {unknown} seconds @returns {'five_hour'|'weekly'|'monthly'|'other'} */
export function categoryForSeconds(seconds) {
  if (seconds === 18000) return 'five_hour'
  if (seconds === 604800) return 'weekly'
  if (seconds === 2628000) return 'monthly'
  return 'other'
}

/**
 * Parse the ChatGPT / Codex subscription usage response.
 *
 * @param {unknown} payload
 * @param {number} nowMs
 */
export function normalizeChatGptUsage(payload, nowMs = Date.now()) {
  const root = isRecord(payload) ? payload : null
  if (!root) return { status: 'error', errorCode: 'invalid_response' }
  const plan = typeof root.plan_type === 'string' && root.plan_type.trim()
    ? root.plan_type.trim().slice(0, 64)
    : null
  /** @type {Array<any>} */
  const windows = []
  const seen = new Set()

  function addWindow(id, category, window, source, remainingField) {
    if (!isRecord(window) || seen.has(id)) return
    let usedPercent
    let remainingPercent
    if (remainingField) {
      if (typeof window[remainingField] !== 'number' || !Number.isFinite(window[remainingField])) return
      remainingPercent = clamp(window[remainingField], 0, 100)
      usedPercent = 100 - remainingPercent
    } else {
      if (typeof window.used_percent !== 'number' || !Number.isFinite(window.used_percent)) return
      usedPercent = clamp(window.used_percent, 0, 100)
      remainingPercent = 100 - usedPercent
    }
    const seconds = Number.isFinite(window.limit_window_seconds) ? window.limit_window_seconds : undefined
    seen.add(id)
    windows.push({
      id,
      category,
      usedPercent,
      remainingPercent,
      resetsAt: resetAtFromWindow(window, nowMs),
      ...(seconds === undefined ? {} : { windowSeconds: seconds }),
      source,
      ...(typeof window.scope?.model?.display_name === 'string' && window.scope.model.display_name.trim()
        ? { scope: window.scope.model.display_name.trim().slice(0, 256) }
        : {}),
    })
  }

  const rate = isRecord(root.rate_limit) ? root.rate_limit : null
  for (const [id, rawWindow] of [
    ['rate-primary', rate?.primary_window],
    ['rate-secondary', rate?.secondary_window],
  ]) {
    if (!isRecord(rawWindow)) continue
    const seconds = rawWindow.limit_window_seconds
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) continue
    addWindow(id, categoryForSeconds(seconds), rawWindow, 'rate_limit')
  }

  if (rate && isRecord(rate.primary_window) === false && isRecord(rate.secondary_window) === false) {
    // Some responses expose a single flat window; leave it for the known
    // spend/code-review fields below rather than guessing its duration.
  }

  const spend = isRecord(root.spend_control) ? root.spend_control : null
  if (spend) addWindow('spend-monthly', 'spend', spend.individual_limit, 'spend_control', 'remaining_percent')
  const review = isRecord(root.code_review_rate_limit) ? root.code_review_rate_limit : null
  if (review) addWindow('code-review', 'code_review', review.primary_window, 'code_review_rate_limit')

  let credits = null
  const rawCredits = isRecord(root.credits) ? root.credits : null
  if (rawCredits) {
    const balance = normalizeMoney(rawCredits.balance)
    credits = {
      hasCredits: rawCredits.has_credits === true,
      unlimited: rawCredits.unlimited === true,
      balance,
    }
  }
  const balances = credits?.balance !== null && credits?.balance !== undefined
    ? [{ currency: 'USD', amount: credits.balance, role: 'credit' }]
    : []

  if (!windows.length && !credits) return { status: 'error', errorCode: 'invalid_response' }
  return {
    status: 'ok',
    plan,
    windows,
    balances,
    bonusBalances: [],
    credits,
    ...(windows.length === 0 && credits ? { partial: true } : {}),
  }
}

/**
 * Parse Claude subscription usage in both the current `limits` schema and
 * the legacy top-level-window schema.
 *
 * @param {unknown} payload
 * @param {number} nowMs
 */
export function normalizeClaudeUsage(payload, nowMs = Date.now()) {
  const root = isRecord(payload) ? payload : null
  if (!root) return { status: 'error', errorCode: 'invalid_response' }
  /** @type {Array<any>} */
  const windows = []

  /** @param {unknown} value */
  function isoReset(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null
    return new Date(Date.parse(value)).toISOString()
  }

  if (Array.isArray(root.limits)) {
    let index = 0
    for (const entry of root.limits) {
      if (!isRecord(entry) || typeof entry.percent !== 'number' || !Number.isFinite(entry.percent) || entry.percent < 0) {
        index += 1
        continue
      }
      const category = entry.kind === 'session'
        ? 'five_hour'
        : ['weekly_all', 'weekly_scoped'].includes(entry.kind) ? 'weekly' : 'other'
      const scope = entry.scope?.model?.display_name
      windows.push({
        id: `claude-limit-${index}`,
        category,
        usedPercent: clamp(entry.percent, 0, 100),
        remainingPercent: clamp(100 - entry.percent, 0, 100),
        resetsAt: isoReset(entry.resets_at),
        rawKind: typeof entry.kind === 'string' ? entry.kind.slice(0, 64) : undefined,
        ...(typeof scope === 'string' && scope.length > 0 && scope.length <= 256 ? { scope } : {}),
      })
      index += 1
    }
  }

  if (!windows.length) {
    let index = 0
    for (const [key, value] of Object.entries(root)) {
      if (['spend', 'extra_usage', 'limits', 'pace'].includes(key) || !isRecord(value)) continue
      const used = value.utilization ?? value.used ?? value.usage
      if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) continue
      const category = key === 'five_hour' ? 'five_hour' : /^seven_day(?:_|$)/.test(key) ? 'weekly' : 'other'
      windows.push({
        id: `claude-legacy-${index}`,
        category,
        usedPercent: clamp(used, 0, 100),
        remainingPercent: clamp(100 - used, 0, 100),
        resetsAt: isoReset(value.resets_at ?? value.resetsAt ?? value.reset_at),
        rawKind: key.slice(0, 64),
      })
      index += 1
    }
  }

  const spend = summarizeClaudeSpend(root)
  if (!windows.length && !spend) return { status: 'error', errorCode: 'invalid_response' }
  return {
    status: 'ok',
    plan: null,
    windows,
    balances: [],
    bonusBalances: [],
    spend,
    ...(windows.length === 0 ? { partial: true } : {}),
  }
}

/** @param {unknown} value */
function claudeMoney(value) {
  if (!isRecord(value)) return undefined
  if (typeof value.amount_minor !== 'number' || !Number.isFinite(value.amount_minor)) return undefined
  if (!Number.isInteger(value.exponent) || value.exponent < 0 || value.exponent > 8) return undefined
  const currency = normalizeCurrency(value.currency)
  if (!currency) return undefined
  return { amount: value.amount_minor / 10 ** value.exponent, currency }
}

/** @param {Record<string, any>} payload */
export function summarizeClaudeSpend(payload) {
  const input = payload?.spend
  if (isRecord(input)) {
    const used = claudeMoney(input.used)
    const limit = claudeMoney(input.limit)
    const sameCurrency = !used || !limit || used.currency === limit.currency
    return {
      enabled: input.enabled === true,
      ...(used ? { used: used.amount, currency: used.currency } : {}),
      ...(limit && sameCurrency ? { limit: limit.amount, currency: limit.currency } : {}),
      ...(typeof input.percent === 'number' && Number.isFinite(input.percent) && input.percent >= 0
        ? { utilization: clamp(input.percent, 0, 100) }
        : {}),
    }
  }
  const extra = payload?.extra_usage
  if (isRecord(extra) && typeof extra.is_enabled === 'boolean') {
    return {
      enabled: extra.is_enabled,
      ...(typeof extra.utilization === 'number' && Number.isFinite(extra.utilization) && extra.utilization >= 0
        ? { utilization: clamp(extra.utilization, 0, 100) }
        : {}),
    }
  }
  return null
}

/**
 * Parse OpenCode Go's usage endpoint. `percent` is consumed quota; DSH's
 * Balance Radar consistently renders "remaining".
 *
 * @param {unknown} payload
 * @param {number} nowMs
 */
export function normalizeOpenCodeUsage(payload, nowMs = Date.now()) {
  const root = isRecord(payload) ? payload : null
  const usage = root && isRecord(root.usage) ? root.usage : null
  if (!usage) return { status: 'error', errorCode: 'invalid_response' }
  const windows = []
  for (const [source, id, category] of [
    ['rolling', 'rolling', 'five_hour'],
    ['weekly', 'weekly', 'weekly'],
    ['monthly', 'monthly', 'monthly'],
  ]) {
    const window = usage[source]
    if (!isRecord(window) || (window.status !== undefined && window.status !== 'ok')) continue
    if (typeof window.percent !== 'number' || !Number.isFinite(window.percent)) continue
    const usedPercent = clamp(window.percent, 0, 100)
    windows.push({
      id,
      category,
      usedPercent,
      remainingPercent: 100 - usedPercent,
      resetsAt: resetAtFromWindow(window, nowMs),
      source,
    })
  }
  if (!windows.length) return { status: 'error', errorCode: 'invalid_response' }
  return {
    status: 'ok',
    plan: null,
    windows,
    balances: [],
    bonusBalances: [],
    ...(windows.length < 3 ? { partial: true } : {}),
  }
}

/**
 * Read the account id embedded in a ChatGPT access JWT. This is only a claim
 * lookup for the header the official endpoint expects; the token is not sent
 * anywhere by this helper and its signature is never trusted for identity.
 *
 * @param {unknown} token
 * @returns {string | undefined}
 */
export function accountIdFromJwt(token) {
  if (typeof token !== 'string') return undefined
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return undefined
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    const auth = payload?.['https://api.openai.com/auth']
    const value = auth?.chatgpt_account_id
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value.trim()) ? value.trim() : undefined
  } catch {
    return undefined
  }
}

/** @param {unknown} token */
export function isClaudeOAuthAccessToken(token) {
  return typeof token === 'string' && /^sk-ant-oat\d*-/.test(token)
}

/** @param {unknown} value */
export function looksLikeApiKey(value) {
  return typeof value === 'string' && value.trim().length > 0 && !/\s/.test(value.trim())
}

/**
 * Pull the active account's OAuth access token (read-only) from the account
 * vault used by dsh-claude-subscription.
 *
 * @param {unknown} raw
 * @returns {{token: string, accountId?: string} | null}
 */
export function readClaudeVaultAccess(raw) {
  try {
    const vault = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!isRecord(vault) || !Array.isArray(vault.accounts) || vault.accounts.length === 0) return null
    const account = vault.activeId !== undefined
      ? vault.accounts.find((entry) => isRecord(entry) && entry.id === vault.activeId)
      : vault.accounts[0]
    const access = account?.credential?.access
    if (!isClaudeOAuthAccessToken(access)) return null
    return { token: access, ...(typeof account.id === 'string' ? { accountId: account.id } : {}) }
  } catch {
    return null
  }
}

/**
 * Pull an OAuth grant credential from the pi-ai grant payload.
 *
 * @param {unknown} payload
 * @returns {{token:string, accountId?:string} | null}
 */
export function readOAuthGrant(payload) {
  if (!isRecord(payload) || payload.type !== 'oauth') return null
  const token = payload.access
  if (typeof token !== 'string' || !token.trim()) return null
  return {
    token: token.trim(),
    ...(typeof payload.accountId === 'string' && payload.accountId.trim() ? { accountId: payload.accountId.trim() } : {}),
  }
}
