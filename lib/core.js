/**
 * Pure provider classification and response normalisation for Balance Radar.
 *
 * This file deliberately has no imports so it can be exercised with Node's
 * built-in test runner without the DeepSeek Harness runtime.
 */

export const DEEPSEEK_API_BALANCE_URL = 'https://api.deepseek.com/user/balance'
export const DEEPSEEK_USAGE_BASE_URL = 'https://platform.deepseek.com/api/v0/usage'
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

/**
 * Format an instant as a numeric civil-date key (UTC midnight of that local
 * calendar date) using the supplied timezone-aware formatter.
 */
function localDateKeyFromFormatter(ms, formatter) {
  let year
  let month
  let day
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type === 'year') year = Number(part.value)
    else if (part.type === 'month') month = Number(part.value)
    else if (part.type === 'day') day = Number(part.value)
  }
  return Date.UTC(year, month - 1, day)
}

/**
 * Find the first Unix second whose calendar date in the formatter's timezone
 * is at least `dateKey`. Searching instants instead of adding 24 hours is
 * deliberately DST-safe: local days can be 23 or 25 hours long.
 */
function startOfLocalDateSec(dateKey, formatter) {
  let low = Math.floor((dateKey - 48 * 3_600_000) / 1000)
  let high = Math.ceil((dateKey + 48 * 3_600_000) / 1000)
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (localDateKeyFromFormatter(mid * 1000, formatter) >= dateKey) high = mid
    else low = mid + 1
  }
  return low
}

/**
 * Convert an offset-from-UTC (seconds east of Greenwich, as reported by the
 * browser), the browser's IANA timezone when available, and a wall-clock
 * instant into the UTC boundaries of that local day. DeepSeek's usage
 * endpoints take Unix-second bounds; an IANA timezone makes those bounds
 * correct on daylight-saving transition days as well as ordinary days.
 *
 * @param {number} nowMs
 * @param {number} timezoneOffsetSeconds
 * @param {string} [timeZone]
 */
export function deepSeekUsageDay(nowMs, timezoneOffsetSeconds, timeZone) {
  const rawOffset = Number.isFinite(timezoneOffsetSeconds) ? Math.trunc(timezoneOffsetSeconds) : 0
  const offset = clamp(rawOffset, -86400, 86400)
  if (typeof timeZone === 'string' && timeZone.trim()) {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timeZone.trim(),
        calendar: 'gregory',
        numberingSystem: 'latn',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
      const today = localDateKeyFromFormatter(nowMs, formatter)
      if (Number.isFinite(today)) {
        const startSec = startOfLocalDateSec(today, formatter)
        const endSec = startOfLocalDateSec(today + 86_400_000, formatter)
        if (Number.isFinite(startSec) && Number.isFinite(endSec) && endSec > startSec) {
          return {
            startSec,
            endSec,
            date: new Date(today).toISOString().slice(0, 10),
            timezoneOffsetSeconds: offset,
          }
        }
      }
    } catch {
      // Unknown/unsupported IANA zones fall back to the numeric offset.
    }
  }
  const localMidnight = Math.floor((nowMs + offset * 1000) / 86_400_000) * 86_400_000
  const startSec = Math.floor((localMidnight - offset * 1000) / 1000)
  return {
    startSec,
    endSec: startSec + 86_400,
    // `localMidnight` is the UTC instant of local midnight. Add the offset
    // back before formatting so the reported date is the user's local date,
    // not the UTC date on the previous evening for positive-offset zones.
    date: new Date(nowMs + offset * 1000).toISOString().slice(0, 10),
    timezoneOffsetSeconds: offset,
  }
}

/** @param {unknown} value */
function deepSeekUsageBizData(value) {
  if (!isRecord(value) || value.code !== 0) return null
  const outer = value.data
  if (!isRecord(outer) || outer.biz_code !== 0 || !isRecord(outer.biz_data)) return null
  return outer.biz_data
}

/**
 * Add decimal strings exactly. Money should not be rounded before the UI
 * decides how many fractional digits to display.
 *
 * @param {unknown[]} values
 * @returns {string | null}
 */
export function sumDecimalStrings(values) {
  let scale = 0
  const parts = []
  for (const value of values) {
    const text = normalizeMoney(value)
    if (text === null) return null
    const digits = text.replace(/^-/, '')
    const dot = digits.indexOf('.')
    const whole = dot < 0 ? digits : digits.slice(0, dot)
    const fraction = dot < 0 ? '' : digits.slice(dot + 1)
    scale = Math.max(scale, fraction.length)
    parts.push({ negative: text.startsWith('-'), whole, fraction })
  }
  let total = 0n
  for (const part of parts) {
    const magnitude = BigInt(part.whole + part.fraction.padEnd(scale, '0'))
    total += part.negative ? -magnitude : magnitude
  }
  const negative = total < 0n
  const unsigned = (negative ? -total : total).toString()
  if (scale === 0) return (negative ? '-' : '') + unsigned
  const padded = unsigned.padStart(scale + 1, '0')
  const whole = padded.slice(0, -scale)
  const fraction = padded.slice(-scale).replace(/0+$/, '')
  return (negative ? '-' : '') + whole + (fraction ? '.' + fraction : '')
}

/**
 * Normalise the current UTC day's totals from two DeepSeek Platform
 * `/by_api_key` responses. Only aggregate token counts and costs leave this
 * function; API-key identities, names and request metadata are discarded.
 *
 * @param {unknown} amountPayload `/usage/by_api_key/amount` response
 * @param {unknown} costPayload `/usage/by_api_key/cost` response
 * @param {{ startSec:number, endSec:number, date:string, timezoneOffsetSeconds:number, fallbackCurrency?:string }} day
 * @returns {{ status:'ok', date:string, timezoneOffsetSeconds:number, currency:string, amount:string, tokens:number, requests:number } | { status:'error', errorCode:'invalid_response' }}
 */
export function normalizeDeepSeekDailyUsage(amountPayload, costPayload, day) {
  const invalid = { status: 'error', errorCode: 'invalid_response' }
  const amountBiz = deepSeekUsageBizData(amountPayload)
  const costBiz = deepSeekUsageBizData(costPayload)
  if (!amountBiz || !costBiz) return invalid
  if (Number(amountBiz.start) !== day.startSec || Number(amountBiz.end) !== day.endSec) return invalid
  if (Number(costBiz.start) !== day.startSec || Number(costBiz.end) !== day.endSec) return invalid
  if (!Array.isArray(amountBiz.series) || !Array.isArray(costBiz.data)) return invalid

  let tokens = 0
  let requests = 0
  const amountSeries = [
    ...amountBiz.series,
    ...(Array.isArray(amountBiz.function_series) ? amountBiz.function_series : []),
  ]
  for (const series of amountSeries) {
    if (!isRecord(series) || !Array.isArray(series.buckets)) continue
    for (const bucket of series.buckets) {
      if (!isRecord(bucket) || !isRecord(bucket.usage)) continue
      for (const [kind, raw] of Object.entries(bucket.usage)) {
        const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
        if (!Number.isSafeInteger(value) || value < 0) return invalid
        if (kind === 'REQUEST') requests += value
        else tokens += value
      }
    }
  }
  if (!Number.isSafeInteger(tokens) || !Number.isSafeInteger(requests)) {
    return invalid
  }

  const costs = new Map()
  for (const block of costBiz.data) {
    if (!isRecord(block)) continue
    const currency = normalizeCurrency(block.currency)
    if (!currency) continue
    const costSeries = [
      ...(Array.isArray(block.series) ? block.series : []),
      ...(Array.isArray(block.function_series) ? block.function_series : []),
    ]
    const values = []
    for (const series of costSeries) {
      if (!isRecord(series) || !Array.isArray(series.buckets)) continue
      for (const bucket of series.buckets) {
        if (!isRecord(bucket) || bucket.cost === undefined || bucket.cost === null || bucket.cost === '') continue
        if (normalizeMoney(bucket.cost) === null) return invalid
        values.push(bucket.cost)
      }
    }
    const total = sumDecimalStrings(values)
    if (total === null) return invalid
    const previous = costs.get(currency)
    costs.set(currency, previous === undefined ? total : sumDecimalStrings([previous, total]))
  }

  const nonZero = [...costs.entries()].find(([, amount]) => /[1-9]/.test(amount))
  const [currency, amount] = nonZero
    ?? [...costs.entries()][0]
    ?? [normalizeCurrency(day.fallbackCurrency) || 'CNY', '0']
  return {
    status: 'ok',
    date: day.date,
    timezoneOffsetSeconds: day.timezoneOffsetSeconds,
    currency,
    amount,
    tokens,
    requests,
  }
}
