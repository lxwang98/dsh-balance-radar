import { createHash } from 'node:crypto'
import {
  CLAUDE_CLI_VERSION,
  CLAUDE_USAGE_URL,
  CHATGPT_USAGE_URL,
  DEEPSEEK_API_BALANCE_URL,
  OPENCODE_USAGE_URL,
  accountIdFromJwt,
  classifyProvider,
  isClaudeOAuthAccessToken,
  isRecord,
  normalizeChatGptUsage,
  normalizeClaudeUsage,
  normalizeDeepSeekApiBalance,
  normalizeOpenCodeUsage,
  normalizeWallets,
  readClaudeVaultAccess,
  readOAuthGrant,
} from './core.js'

export const SCHEMA_VERSION = 1
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_CACHE_TTL_MS = Object.freeze({
  deepseek: 8_000,
  chatgpt: 30_000,
  claude: 30_000,
  'opencode-go': 30_000,
})

const OPENAI_GRANT_RECORD = 'llm-pi-ai/openai-codex'
const CLAUDE_GRANT_RECORD = 'llm-pi-ai/anthropic'
const CLAUDE_ACCOUNT_VAULT_REF = 'CLAUDE_SUBSCRIPTION_ACCOUNTS'

function compactCode(error) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout'
    return 'network'
  }
  return 'network'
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
  let timezoneOffsetSeconds = typeof raw.timezoneOffsetSeconds === 'number' && Number.isFinite(raw.timezoneOffsetSeconds)
    ? Math.round(raw.timezoneOffsetSeconds)
    : -new Date(now()).getTimezoneOffset() * 60
  timezoneOffsetSeconds = Math.max(-86400, Math.min(86400, timezoneOffsetSeconds))
  return { version, locale, timezoneOffsetSeconds }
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

  async function resolveAuth(kind) {
    if (kind === 'deepseek') {
      const apiKey = await resolveRef('DEEPSEEK_API_KEY')
      return { apiKey, signature: `official:${apiKey ? shortHash(apiKey) : 'none'}` }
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
  async function requestJson(url, headers) {
    let response
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json', ...headers },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      return { ok: false, errorCode: compactCode(error) }
    }

    let text
    try {
      text = await response.text()
    } catch (error) {
      return { ok: false, errorCode: compactCode(error) }
    }
    if (!response.ok) {
      let errorCode = 'http_error'
      if (response.status === 401) errorCode = 'auth_expired'
      else if (response.status === 403) errorCode = 'forbidden'
      else if (response.status === 429) errorCode = 'rate_limited'
      return { ok: false, errorCode, httpStatus: response.status }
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

  async function loadDeepSeek(auth, clientMeta) {
    let officialReached = false
    let officialFailed = false
    const account = getDeepSeekAccount()
    if (account && typeof account.getBalance === 'function') {
      try {
        const balance = await account.getBalance(sanitizeClientMeta(clientMeta, now))
        officialReached = true
        if (balance?.status === 'ready') {
          const balances = normalizeWallets(balance.value, 'balance')
          const bonusBalances = normalizeWallets(balance.bonusWallets, 'bonus')
          if (balances.length || bonusBalances.length) {
            return okResult({
              status: 'ok',
              errorCode: null,
              plan: null,
              windows: [],
              balances,
              bonusBalances,
              credits: null,
              spend: null,
            })
          }
          officialFailed = true
        } else if (balance?.status === 'failed') {
          officialFailed = true
        }
      } catch {
        officialReached = true
        officialFailed = true
      }
    }

    if (auth.apiKey) {
      const response = await requestJson(DEEPSEEK_API_BALANCE_URL, { Authorization: `Bearer ${auth.apiKey}` })
      if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
      const normalized = normalizeDeepSeekApiBalance(response.payload)
      if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
      return okResult({
        ...normalized,
        errorCode: null,
        plan: null,
        windows: [],
        credits: null,
        spend: null,
      })
    }

    if (officialFailed) return errorResult('provider_unavailable')
    if (!officialReached) return unavailableResult('service_unavailable')
    return unavailableResult('no_credentials')
  }

  async function loadChatGpt(auth) {
    if (!auth.token) return unavailableResult('no_credentials')
    const headers = { Authorization: `Bearer ${auth.token}` }
    if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId
    const response = await requestJson(CHATGPT_USAGE_URL, headers)
    if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
    const normalized = normalizeChatGptUsage(response.payload, now())
    if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
    return okResult({ ...normalized, errorCode: null })
  }

  async function loadClaude(auth) {
    if (!auth.token) return unavailableResult('no_credentials')
    const response = await requestJson(CLAUDE_USAGE_URL, {
      Authorization: `Bearer ${auth.token}`,
      'User-Agent': `claude-cli/${CLAUDE_CLI_VERSION} (external, cli)`,
      'x-app': 'cli',
      'anthropic-beta': 'claude-code-20250219,oauth-2025-04-20',
    })
    if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
    const normalized = normalizeClaudeUsage(response.payload, now())
    if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
    return okResult({ ...normalized, errorCode: null })
  }

  async function loadOpenCode(auth) {
    if (!auth.token) return unavailableResult('no_credentials')
    const response = await requestJson(OPENCODE_USAGE_URL, { Authorization: `Bearer ${auth.token}` })
    if (!response.ok) return errorResult(response.errorCode, response.httpStatus)
    const normalized = normalizeOpenCodeUsage(response.payload, now())
    if (normalized.status !== 'ok') return errorResult(normalized.errorCode)
    return okResult({ ...normalized, errorCode: null })
  }

  async function load(kind, auth, clientMeta) {
    if (kind === 'deepseek') return loadDeepSeek(auth, clientMeta)
    if (kind === 'chatgpt') return loadChatGpt(auth)
    if (kind === 'claude') return loadClaude(auth)
    if (kind === 'opencode-go') return loadOpenCode(auth)
    return { status: 'unsupported', errorCode: 'unsupported_provider', fetchedAt: now() }
  }

  async function providerData(kind, auth, clientMeta, force) {
    const cacheKey = `${kind}:${auth.signature}`
    const cached = cache.get(cacheKey)
    if (!force && cached && cached.expiresAt > now()) return cached.value

    const pending = inflight.get(cacheKey)
    if (pending && !force) return pending

    const work = (async () => {
      const value = await load(kind, auth, clientMeta)
      cache.set(cacheKey, { expiresAt: now() + cacheTtls[kind], value })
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
