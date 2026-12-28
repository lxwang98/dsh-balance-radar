import { createHash } from 'node:crypto'
import {
  CLAUDE_CLI_VERSION,
  CLAUDE_USAGE_URL,
  CHATGPT_USAGE_URL,
  DEEPSEEK_API_BALANCE_URL,
  DEEPSEEK_USAGE_BASE_URL,
  OPENCODE_USAGE_URL,
  accountIdFromJwt,
  classifyProvider,
  deepSeekUsageDay,
  isClaudeOAuthAccessToken,
  isRecord,
  normalizeChatGptUsage,
  normalizeClaudeUsage,
  normalizeDeepSeekApiBalance,
  normalizeDeepSeekDailyUsage,
  normalizeOpenCodeUsage,
  normalizeWallets,
  readClaudeVaultAccess,
  readOAuthGrant,
} from './core.js'

export const SCHEMA_VERSION = 1
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_OFFICIAL_TIMEOUT_MS = 5_000
export const DEFAULT_CACHE_TTL_MS = Object.freeze({
  deepseek: 8_000,
  chatgpt: 30_000,
  claude: 30_000,
  'opencode-go': 30_000,
})

const OPENAI_GRANT_RECORD = 'llm-pi-ai/openai-codex'
const CLAUDE_GRANT_RECORD = 'llm-pi-ai/anthropic'
const CLAUDE_ACCOUNT_VAULT_REF = 'CLAUDE_SUBSCRIPTION_ACCOUNTS'
const DEEPSEEK_PLATFORM_GRANT_RECORD = 'deepseek-account-platform/default'

function compactCode(error) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout'
    return 'network'
  }
  return 'network'
}

function remainingMs(deadlineAt) {
  return Math.max(0, deadlineAt - Date.now())
}

function withTimeout(promise, ms) {
  let timer
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error('balance request timed out')
      error.name = 'TimeoutError'
      reject(error)
    }, Math.max(1, ms))
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function shortHash(token) {
  return createHash('sha256').update(token).digest('hex').slice(0, 16)
}

/**
 * Accept only the client metadata fields the official DeepSeek account
 * service uses. The browser supplies these on every request.
 *
 * @param {unknown} input
 * @param {() => number} now
 */
export function sanitizeClientMeta(input, now = Date.now) {
  const raw = isRecord(input) ? input : {}
  const version = typeof raw.version === 'string' && raw.version.trim()
    ? raw.version.trim().slice(0, 64)
    : '0.0.0'
  const locale = typeof raw.locale === 'string' && raw.locale.trim()
    ? raw.locale.trim().slice(0, 64)
    : 'en'
  const timeZone = typeof raw.timeZone === 'string' && raw.timeZone.trim()
    ? raw.timeZone.trim().slice(0, 64)
    : ''
  let timezoneOffsetSeconds = typeof raw.timezoneOffsetSeconds === 'number' && Number.isFinite(raw.timezoneOffsetSeconds)
    ? Math.round(raw.timezoneOffsetSeconds)
    : -new Date(now()).getTimezoneOffset() * 60
  timezoneOffsetSeconds = Math.max(-86400, Math.min(86400, timezoneOffsetSeconds))
  return { version, locale, timezoneOffsetSeconds, ...(timeZone ? { timeZone } : {}) }
}

/**
 * Parse an optional URL-encoded JSON blob. Client-supplied metadata is
 * untrusted input; the sanitiser above bounds every field.
 *
 * @param {string | null | undefined} text
 */
export function parseClientMeta(text) {
  if (!text || text.length > 2048) return {}
  try {
    const value = JSON.parse(text)
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

/**
 * Read the model currently bound to a session. Host selections live on
 * Sessions; a new conversation falls back to the agent default.
 *
 * @param {{ get: (key: string) => any } | undefined} sessions
 * @param {any} agentDefaultModel
 * @param {string | null | undefined} sessionId
 */
export function resolveSelection(sessions, agentDefaultModel, sessionId) {
  const id = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim().slice(0, 200) : null
  /** @param {any} raw @param {'session'|'default'} source */
  function make(raw, source) {
    if (!isRecord(raw)) return null
    const config = raw.config ?? raw
    const provider = typeof config?.provider === 'string' && config.provider.trim() ? config.provider.trim() : null
    if (!provider) return null
    const model = typeof config?.model === 'string' && config.model.trim() ? config.model.trim() : null
    return { sessionId: id, provider, model, source }
  }

  if (id && sessions && typeof sessions.get === 'function') {
    let session
    try {
      session = sessions.get(id)
    } catch {
      session = null
    }
    if (session) {
      try {
        const picked = make(session.requestContext?.(), 'session')
        if (picked) return picked
      } catch {
        // The session may have a header but not yet a materialised context.
      }
      try {
        const picked = make(session.requestHeader?.()?.config, 'session-header')
        if (picked) return picked
      } catch {
        // Fall through to the agent default.
      }
    }
  }

  try {
    const picked = make(agentDefaultModel?.currentSelection?.(), 'default')
    if (picked) return picked
  } catch {
    // No default selection is available.
  }
  return { sessionId: id, provider: null, model: null, source: 'none' }
}

/**
 * Create the host-side balance snapshot service.
 *
 * Every dependency is injected so the service can be tested without the DSH
 * runtime; in the real plugin they simply point at the live Cordis services.
 */
export function createBalanceService(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args))
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS
  const officialTimeoutMs = Number.isFinite(options.officialTimeoutMs)
    ? Math.max(1, options.officialTimeoutMs)
    : Math.min(DEFAULT_OFFICIAL_TIMEOUT_MS, timeoutMs)
  const outbound = options.outbound && typeof options.outbound.request === 'function'
    ? options.outbound
    : null
  const cacheTtls = isRecord(options.cacheTtlMs)
    ? { ...DEFAULT_CACHE_TTL_MS, ...options.cacheTtlMs }
    : typeof options.cacheTtlMs === 'number'
      ? { deepseek: options.cacheTtlMs, chatgpt: options.cacheTtlMs, claude: options.cacheTtlMs, 'opencode-go': options.cacheTtlMs }
      : DEFAULT_CACHE_TTL_MS
  const sessions = options.sessions
  const agentDefaultModel = options.agentDefaultModel
  const credentials = options.credentials
  const getDeepSeekAccount = typeof options.getDeepSeekAccount === 'function'
    ? options.getDeepSeekAccount
    : () => options.deepSeekAccount

  /** @type {Map<string, {expiresAt:number, value:any}>} */
  const cache = new Map()
  /** @type {Map<string, Promise<any>>} */
  const inflight = new Map()

  async function resolveRef(ref) {
    if (!credentials || typeof credentials.resolve !== 'function') return ''
    try {
      const hit = await credentials.resolve(ref)
      return typeof hit?.value === 'string' ? hit.value.trim() : ''
    } catch {
      return ''
    }
  }

  async function readGrant(recordKey) {
    if (!credentials || typeof credentials.readRecord !== 'function') return null
    try {
      const record = await credentials.readRecord(recordKey)
      if (isRecord(record) && record.kind === 'grant') return readOAuthGrant(record.payload)
    } catch {
      // A missing / unavailable record behaves like no sign-in.
    }
    return null
  }

  async function resolveOpenAiAuth() {
    const grant = await readGrant(OPENAI_GRANT_RECORD)
    if (grant) {
      const accountId = grant.accountId
        ?? accountIdFromJwt(grant.token)
        ?? (await resolveRef('OPENAI_CODEX_ACCOUNT_ID'))
      return { token: grant.token, accountId: accountId || undefined }
    }
    const token = await resolveRef('OPENAI_CODEX_ACCESS_TOKEN')
    if (!token) return null
    const accountId = accountIdFromJwt(token) ?? (await resolveRef('OPENAI_CODEX_ACCOUNT_ID'))
    return { token, accountId: accountId || undefined }
  }

  async function resolveClaudeAuth() {
    const grant = await readGrant(CLAUDE_GRANT_RECORD)
    if (grant && isClaudeOAuthAccessToken(grant.token)) {
      return { token: grant.token, source: 'grant' }
    }

    const vaultRaw = await resolveRef(CLAUDE_ACCOUNT_VAULT_REF)
    if (vaultRaw) {
      const vault = readClaudeVaultAccess(vaultRaw)
      if (vault) return { token: vault.token, source: 'vault' }
    }

    for (const ref of ['ANTHROPIC_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) {
      const token = await resolveRef(ref)
      if (isClaudeOAuthAccessToken(token)) return { token, source: 'credential-ref' }
    }
    return null
  }

  async function resolveOpenCodeAuth() {
    for (const ref of ['OPENCODE_GO_API_KEY', 'OPENCODE_API_KEY']) {
      const token = await resolveRef(ref)
      if (token) return { token }
    }
    return null
  }

  async function resolveDeepSeekPlatformToken() {
    if (!credentials || typeof credentials.readRecord !== 'function') return ''
    try {
      const record = await credentials.readRecord(DEEPSEEK_PLATFORM_GRANT_RECORD)
      if (!isRecord(record) || record.kind !== 'grant' || !isRecord(record.payload)) return ''
      const token = record.payload.token
      return typeof token === 'string' && token.trim() && token.length <= 16_384 ? token.trim() : ''
    } catch {
      return ''
    }
  }

  async function resolveAuth(kind) {
    if (kind === 'deepseek') {
      const apiKey = await resolveRef('DEEPSEEK_API_KEY')
      const platformToken = await resolveDeepSeekPlatformToken()
      return {
        apiKey,
        platformToken,
        signature: `official:${apiKey ? shortHash(apiKey) : 'none'}:${platformToken ? shortHash(platformToken) : 'none'}`,
      }
    }
    if (kind === 'chatgpt') {
      const auth = await resolveOpenAiAuth()
      return auth ? { ...auth, signature: shortHash(auth.token) } : { signature: 'none' }
    }
    if (kind === 'claude') {
      const auth = await resolveClaudeAuth()
      return auth ? { ...auth, signature: shortHash(auth.token) } : { signature: 'none' }
    }
    if (kind === 'opencode-go') {
      const auth = await resolveOpenCodeAuth()
      return auth ? { ...auth, signature: shortHash(auth.token) } : { signature: 'none' }
    }
    return { signature: 'none' }
  }

  /**
   * Request JSON without ever putting a credential in an error object.
   *
   * @param {string} url
   * @param {Record<string, string>} headers
   */
  async function requestJson(url, headers, budgetMs = timeoutMs) {
    const budget = Math.max(1, Number.isFinite(budgetMs) ? budgetMs : timeoutMs)
    let status
    let text
    if (outbound) {
      const result = await outbound.request(url, {
        method: 'GET',
        headers: { Accept: 'application/json', ...headers },
        redirect: 'error',
      }, budget)
      if (!result.ok) return { ok: false, errorCode: result.errorCode }
      status = result.status
      text = result.text
    } else {
      try {
        const response = await fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json', ...headers },
          redirect: 'error',
          signal: AbortSignal.timeout(budget),
        })
        status = response.status
        text = await response.text()
      } catch (error) {
        return { ok: false, errorCode: compactCode(error) }
      }
    }
    if (status < 200 || status >= 300) {
      let errorCode = 'http_error'
      if (status === 401) errorCode = 'auth_expired'
      else if (status === 403) errorCode = 'forbidden'
      else if (status === 429) errorCode = 'rate_limited'
      return { ok: false, errorCode, httpStatus: status }
    }
    try {
      return { ok: true, payload: JSON.parse(text) }
    } catch {
      return { ok: false, errorCode: 'invalid_response' }
    }
  }

  function errorResult(errorCode, httpStatus) {
    return {
      status: 'error',
      errorCode,
      ...(httpStatus === undefined ? {} : { httpStatus }),
      fetchedAt: now(),
    }
  }

  function unavailableResult(errorCode = 'no_credentials') {
    return { status: 'unavailable', errorCode, fetchedAt: now() }
  }

  function okResult(data) {
    return { ...data, fetchedAt: now() }
  }

  async function loadDeepSeekBalance(auth, clientMeta, deadlineAt) {
    let officialReached = false
    let officialFailed = false
    let officialTimedOut = false
    const account = getDeepSeekAccount()
    if (account && typeof account.getBalance === 'function') {
      try {
        const call = Promise.resolve().then(() => account.getBalance(sanitizeClientMeta(clientMeta, now)))
        const limit = Math.max(1, Math.min(officialTimeoutMs, remainingMs(deadlineAt)))
        const balance = await withTimeout(call, limit)
        officialReached = true
        if (balance?.status === 'ready') {
          const balances = normalizeWallets(balance.value, 'balance')
          const bonusBalances = normalizeWallets(balance.bonusWallets, 'bonus')
          if (balances.length || bonusBalances.length) {
            return {
              usedOfficial: true,
              result: okResult({
                status: 'ok',
                errorCode: null,
                plan: null,
                windows: [],
                balances,
                bonusBalances,
                credits: null,
                spend: null,
              }),
            }
          }
          officialFailed = true
        } else if (balance?.status === 'failed') {
          officialFailed = true
        }
      } catch (error) {
        officialReached = true
        officialFailed = true
        if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) officialTimedOut = true
      }
    }

    if (auth.apiKey) {
      const response = await requestJson(
        DEEPSEEK_API_BALANCE_URL,
        { Authorization: `Bearer ${auth.apiKey}` },
        Math.max(1, remainingMs(deadlineAt)),
      )
      if (!response.ok) return { usedOfficial: false, result: errorResult(response.errorCode, response.httpStatus) }
      const normalized = normalizeDeepSeekApiBalance(response.payload)
      if (normalized.status !== 'ok') return { usedOfficial: false, result: errorResult(normalized.errorCode) }
      return {
        usedOfficial: false,
        result: okResult({
          ...normalized,
          errorCode: null,
          plan: null,
          windows: [],
          credits: null,
          spend: null,
        }),
      }
    }

    if (officialTimedOut) return { usedOfficial: false, result: errorResult('timeout') }
    if (officialFailed) return { usedOfficial: false, result: errorResult('provider_unavailable') }
    if (!officialReached) return { usedOfficial: false, result: unavailableResult('service_unavailable') }
    return { usedOfficial: false, result: unavailableResult('no_credentials') }
  }

  /**
   * Today's Platform usage is supplementary to the balance. It is fetched
   * only when the official DSH account grant is available, and never with the
   * API key: the internal Platform usage route authenticates with the account
   * session token through `x-dsh-auth-token`.
   */
  async function loadDeepSeekTodayUsage(auth, clientMeta, deadlineAt) {
    if (!auth.platformToken) return unavailableResult('no_credentials')
    try {
      const meta = sanitizeClientMeta(clientMeta, now)
      const day = deepSeekUsageDay(now(), meta.timezoneOffsetSeconds, meta.timeZone)
      const query = new URLSearchParams({
        start: String(day.startSec),
        end: String(day.endSec),
        tz: String(day.timezoneOffsetSeconds),
      })
      const headers = {
        'x-dsh-auth-token': auth.platformToken,
        'x-client-platform': 'desktop-win',
        'x-client-bundle-id': '',
        'x-client-version': meta.version,
        'x-client-locale': meta.locale.replace(/-/g, '_'),
        'x-client-timezone-offset': String(day.timezoneOffsetSeconds),
      }
      const budget = Math.max(1, remainingMs(deadlineAt))
      const [amountResponse, costResponse] = await Promise.all([
        requestJson(`${DEEPSEEK_USAGE_BASE_URL}/by_api_key/amount?${query}`, headers, budget),
        requestJson(`${DEEPSEEK_USAGE_BASE_URL}/by_api_key/cost?${query}`, headers, budget),
      ])
      if (!amountResponse.ok) return errorResult(amountResponse.errorCode, amountResponse.httpStatus)
      if (!costResponse.ok) return errorResult(costResponse.errorCode, costResponse.httpStatus)
      const normalized = normalizeDeepSeekDailyUsage(amountResponse.payload, costResponse.payload, {
        ...day,
        fallbackCurrency: 'CNY',
      })
      if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
      return okResult(normalized)
    } catch (error) {
      return errorResult(compactCode(error))
    }
  }

  async function loadDeepSeek(auth, clientMeta, deadlineAt) {
    const balance = await loadDeepSeekBalance(auth, clientMeta, deadlineAt)
    if (!balance.usedOfficial) {
      // API-key balance and the official account's usage belong to different
      // account scopes. Never combine them into one snapshot. Keep the login
      // hint when there is no official account sign-in at all.
      return {
        ...balance.result,
        todayUsage: balance.result.status === 'ok'
          ? unavailableResult(auth.platformToken ? 'service_unavailable' : 'no_credentials')
          : null,
      }
    }
    const todayUsage = await loadDeepSeekTodayUsage(auth, clientMeta, deadlineAt)
    return { ...balance.result, todayUsage }
  }

  async function loadChatGpt(auth, deadlineAt) {
    if (!auth.token) return unavailableResult('no_credentials')
    const headers = { Authorization: `Bearer ${auth.token}` }
    if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId
    const response = await requestJson(CHATGPT_USAGE_URL, headers, Math.max(1, remainingMs(deadlineAt)))
    if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
    const normalized = normalizeChatGptUsage(response.payload, now())
    if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
    return okResult({ ...normalized, errorCode: null })
  }

  async function loadClaude(auth, deadlineAt) {
    if (!auth.token) return unavailableResult('no_credentials')
    const response = await requestJson(
      CLAUDE_USAGE_URL,
      {
        Authorization: `Bearer ${auth.token}`,
        'User-Agent': `claude-cli/${CLAUDE_CLI_VERSION} (external, cli)`,
        'x-app': 'cli',
        'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20',
      },
      Math.max(1, remainingMs(deadlineAt)),
    )
    if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
    const normalized = normalizeClaudeUsage(response.payload, now())
    if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
    return okResult({ ...normalized, errorCode: null })
  }

  async function loadOpenCode(auth, deadlineAt) {
    if (!auth.token) return unavailableResult('no_credentials')
    const response = await requestJson(
      OPENCODE_USAGE_URL,
      { Authorization: `Bearer ${auth.token}` },
      Math.max(1, remainingMs(deadlineAt)),
    )
    if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
    const normalized = normalizeOpenCodeUsage(response.payload, now())
    if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
    return okResult({ ...normalized, errorCode: null })
  }

  async function load(kind, auth, clientMeta, deadlineAt) {
    if (kind === 'deepseek') return loadDeepSeek(auth, clientMeta, deadlineAt)
    if (kind === 'chatgpt') return loadChatGpt(auth, deadlineAt)
    if (kind === 'claude') return loadClaude(auth, deadlineAt)
    if (kind === 'opencode-go') return loadOpenCode(auth, deadlineAt)
    return { status: 'unsupported', errorCode: 'unsupported_provider', fetchedAt: now() }
  }

  async function providerData(kind, auth, clientMeta, force) {
    // The same provider credentials can serve several browser timezones and
    // the "today" window changes at local midnight. Scope DeepSeek snapshots
    // by the computed day and offset so midnight or a timezone change never
    // reuses a stale day's totals (or shares them across different zones).
    const meta = sanitizeClientMeta(clientMeta, now)
    const day = kind === 'deepseek'
      ? deepSeekUsageDay(now(), meta.timezoneOffsetSeconds, meta.timeZone)
      : null
    const cacheKey = day
      ? `${kind}:${auth.signature}:${day.startSec}:${day.endSec}:${day.timezoneOffsetSeconds}`
      : `${kind}:${auth.signature}`
    const cached = cache.get(cacheKey)
    if (!force && cached && cached.expiresAt > now()) return cached.value

    const pending = inflight.get(cacheKey)
    if (pending && !force) return pending

    const work = (async () => {
      const value = await load(kind, auth, clientMeta, Date.now() + timeoutMs)
      // A transient failure must never become a sticky cached error. The next
      // poll after a VPN reconnect should be free to try again immediately.
      if (value.status !== 'error') cache.set(cacheKey, { expiresAt: now() + cacheTtls[kind], value })
      return value
    })()
    inflight.set(cacheKey, work)
    try {
      return await work
    } finally {
      if (inflight.get(cacheKey) === work) inflight.delete(cacheKey)
    }
  }

  /**
   * @param {{ sessionId?: string | null, clientMeta?: unknown, force?: boolean }} input
   */
  async function readSnapshot(input = {}) {
    const selection = resolveSelection(sessions, agentDefaultModel, input.sessionId)
    const kind = classifyProvider(selection.provider)
    const base = {
      schemaVersion: SCHEMA_VERSION,
      provider: selection.provider,
      kind: kind === 'unsupported' ? null : kind,
      plan: null,
      windows: [],
      balances: [],
      bonusBalances: [],
      credits: null,
      spend: null,
      todayUsage: null,
      errorCode: null,
    }
    if (kind === 'unsupported') {
      return {
        ...base,
        selection,
        status: 'unsupported',
        errorCode: selection.provider ? 'unsupported_provider' : 'no_active_provider',
        fetchedAt: now(),
      }
    }

    const auth = await resolveAuth(kind)
    const data = await providerData(kind, auth, input.clientMeta, input.force === true)
    return { ...base, ...data, selection }
  }

  function clearCache() {
    cache.clear()
    inflight.clear()
  }

  return { readSnapshot, clearCache }
}
