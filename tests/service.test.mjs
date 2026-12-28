import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHATGPT_USAGE_URL,
  CLAUDE_USAGE_URL,
  DEEPSEEK_API_BALANCE_URL,
  DEEPSEEK_USAGE_BASE_URL,
  OPENCODE_USAGE_URL,
} from '../lib/core.js'
import {
  DEFAULT_CACHE_TTL_MS,
  createBalanceService,
  parseClientMeta,
  resolveSelection,
  sanitizeClientMeta,
} from '../lib/service.js'

const NOW = 1_800_000_000_000

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function credentials({ refs = {}, records = {} } = {}) {
  return {
    refs,
    records,
    async resolve(ref) {
      if (refs[ref] === undefined) return undefined
      return { value: refs[ref], source: 'test' }
    },
    async readRecord(key) {
      return records[key]
    },
  }
}

function defaultSelection(provider = 'deepseek-official', model = 'deepseek-flash') {
  return { currentSelection: () => ({ provider, model }) }
}

function baseOptions(overrides = {}) {
  return {
    now: () => NOW,
    credentials: credentials(),
    agentDefaultModel: defaultSelection(),
    fetchImpl: async () => {
      throw new Error('unexpected fetch')
    },
    ...overrides,
  }
}

function jwtWithAccount(accountId) {
  return [
    Buffer.from('{}').toString('base64url'),
    Buffer.from(JSON.stringify({
      'https://api.openai.com/auth': { chatgpt_account_id: accountId },
    })).toString('base64url'),
    'signature',
  ].join('.')
}

test('sanitizeClientMeta keeps only bounded official account metadata fields', () => {
  assert.deepEqual(sanitizeClientMeta({
    version: ' 0.3.0-rc.5 ',
    locale: 'zh-CN',
    timezoneOffsetSeconds: 999999,
    token: 'must-not-pass',
  }), {
    version: '0.3.0-rc.5',
    locale: 'zh-CN',
    timezoneOffsetSeconds: 86400,
  })
  const fallback = sanitizeClientMeta(null, () => 0)
  assert.equal(fallback.version, '0.0.0')
  assert.equal(fallback.locale, 'en')
  assert.ok(fallback.timezoneOffsetSeconds >= -86400 && fallback.timezoneOffsetSeconds <= 86400)
  assert.deepEqual(sanitizeClientMeta({ version: 42, locale: null, timezoneOffsetSeconds: 'bad' }, () => 0), fallback)
})

test('parseClientMeta rejects oversized, invalid and array JSON', () => {
  assert.deepEqual(parseClientMeta('{"version":"v","locale":"zh-CN"}'), { version: 'v', locale: 'zh-CN' })
  assert.deepEqual(parseClientMeta('[]'), {})
  assert.deepEqual(parseClientMeta('{nope'), {})
  assert.deepEqual(parseClientMeta(null), {})
  assert.deepEqual(parseClientMeta(' '.repeat(2049)), {})
})

test('resolveSelection prefers session context, then session header, then default', () => {
  const sessions = {
    get(id) {
      if (id === 'context') {
        return {
          requestContext: () => ({ provider: 'openai-codex', model: 'gpt-5.4' }),
          requestHeader: () => ({ config: { provider: 'anthropic', model: 'claude-sonnet' } }),
        }
      }
      if (id === 'header') return { requestHeader: () => ({ config: { provider: 'anthropic', model: 'claude-sonnet' } }) }
      if (id === 'throws') {
        return {
          requestContext() { throw new Error('not ready') },
          requestHeader() { throw new Error('not ready') },
        }
      }
      return undefined
    },
  }
  const defaultModel = defaultSelection()
  assert.deepEqual(resolveSelection(sessions, defaultModel, 'context'), {
    sessionId: 'context', provider: 'openai-codex', model: 'gpt-5.4', source: 'session',
  })
  assert.deepEqual(resolveSelection(sessions, defaultModel, 'header'), {
    sessionId: 'header', provider: 'anthropic', model: 'claude-sonnet', source: 'session-header',
  })
  assert.deepEqual(resolveSelection(sessions, defaultModel, 'throws'), {
    sessionId: 'throws', provider: 'deepseek-official', model: 'deepseek-flash', source: 'default',
  })
  assert.deepEqual(resolveSelection(sessions, defaultModel, 'missing'), {
    sessionId: 'missing', provider: 'deepseek-official', model: 'deepseek-flash', source: 'default',
  })
  assert.deepEqual(resolveSelection(undefined, defaultModel, undefined), {
    sessionId: null, provider: 'deepseek-official', model: 'deepseek-flash', source: 'default',
  })
})

test('DeepSeek uses the official account balance without any other network call', async () => {
  let seenClientMeta
  let fetchCalls = 0
  const service = createBalanceService(baseOptions({
    getDeepSeekAccount: () => ({
      async getBalance(clientMeta) {
        seenClientMeta = clientMeta
        return {
          status: 'ready',
          value: [{ currency: 'CNY', balance: '99.22' }],
          bonusWallets: [{ currency: 'CNY', balance: '0.00' }],
        }
      },
    }),
    fetchImpl: async () => {
      fetchCalls += 1
    },
  }))
  const snapshot = await service.readSnapshot({
    sessionId: 's1',
    clientMeta: { version: ' 0.3.0 ', locale: 'zh-CN', timezoneOffsetSeconds: 999999, Authorization: 'drop me' },
  })
  assert.equal(fetchCalls, 0)
  assert.deepEqual(seenClientMeta, { version: '0.3.0', locale: 'zh-CN', timezoneOffsetSeconds: 86400 })
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.kind, 'deepseek')
  assert.equal(snapshot.provider, 'deepseek-official')
  assert.deepEqual(snapshot.balances, [{ currency: 'CNY', amount: '99.22', role: 'balance' }])
  assert.deepEqual(snapshot.bonusBalances, [{ currency: 'CNY', amount: '0.00', role: 'bonus' }])
  assert.deepEqual(snapshot.windows, [])
  assert.equal(snapshot.credits, null)
  assert.equal(snapshot.spend, null)
  assert.equal(snapshot.todayUsage.status, 'unavailable')
  assert.equal(snapshot.todayUsage.errorCode, 'no_credentials')
  assert.equal(snapshot.schemaVersion, 1)
})

test('DeepSeek falls back to the API key balance endpoint when the official account fails', async () => {
  const calls = []
  const apiKey = 'sk-deepseek-test-secret'
  const creds = credentials({ refs: { DEEPSEEK_API_KEY: apiKey } })
  const service = createBalanceService(baseOptions({
    credentials: creds,
    getDeepSeekAccount: () => ({ getBalance: async () => ({ status: 'failed' }) }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return json({
        is_available: false,
        balance_infos: [
          { currency: 'CNY', total_balance: '15.75', granted_balance: '0.50' },
          { currency: 'USD', total_balance: '2.00', granted_balance: '0.00' },
        ],
      })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, DEEPSEEK_API_BALANCE_URL)
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${apiKey}`)
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.kind, 'deepseek')
  assert.equal(snapshot.accountAvailable, false)
  assert.deepEqual(snapshot.balances, [
    { currency: 'CNY', amount: '15.75', role: 'balance' },
    { currency: 'USD', amount: '2.00', role: 'balance' },
  ])
  assert.deepEqual(snapshot.bonusBalances, [
    { currency: 'CNY', amount: '0.50', role: 'bonus' },
    { currency: 'USD', amount: '0.00', role: 'bonus' },
  ])
  assert.equal(JSON.stringify(snapshot).includes(apiKey), false)
})

test('DeepSeek reports unavailable sources without leaking fallback failures', async () => {
  const noService = createBalanceService(baseOptions())
  const missing = await noService.readSnapshot({})
  assert.equal(missing.status, 'unavailable')
  assert.equal(missing.errorCode, 'service_unavailable')

  const officialFailed = createBalanceService(baseOptions({
    getDeepSeekAccount: () => ({ getBalance: async () => ({ status: 'failed' }) }),
  }))
  const failed = await officialFailed.readSnapshot({})
  assert.equal(failed.status, 'error')
  assert.equal(failed.errorCode, 'provider_unavailable')
})

test('provider data is cached per kind and auth signature, and force bypasses it', async () => {
  let calls = 0
  let now = NOW
  const creds = credentials({ refs: { DEEPSEEK_API_KEY: 'sk-first' } })
  const service = createBalanceService(baseOptions({
    credentials: creds,
    now: () => now,
    fetchImpl: async () => {
      calls += 1
      return json({ balance_infos: [{ currency: 'CNY', total_balance: String(calls) }] })
    },
  }))
  await service.readSnapshot({})
  now += 1_000
  await service.readSnapshot({})
  assert.equal(calls, 1)
  now += DEFAULT_CACHE_TTL_MS.deepseek
  await service.readSnapshot({})
  assert.equal(calls, 2)
  await service.readSnapshot({ force: true })
  assert.equal(calls, 3)

  creds.refs.DEEPSEEK_API_KEY = 'sk-second'
  await service.readSnapshot({})
  assert.equal(calls, 4)
})

test('concurrent reads with the same auth share one provider request', async () => {
  let calls = 0
  let release
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { DEEPSEEK_API_KEY: 'sk-concurrent' } }),
    fetchImpl: () => {
      calls += 1
      return new Promise((resolve) => {
        release = () => resolve(json({ balance_infos: [{ currency: 'CNY', total_balance: '5.00' }] }))
      })
    },
  }))
  const first = service.readSnapshot({})
  const second = service.readSnapshot({})
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 1)
  release()
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.status, 'ok')
  assert.equal(b.status, 'ok')
  assert.equal(a.balances[0].amount, '5.00')
  assert.equal(b.balances[0].amount, '5.00')
})

test('ChatGPT OAuth grant supplies usage headers and credits/quota result', async () => {
  const token = jwtWithAccount('acct_from_jwt')
  const reads = []
  const calls = []
  const creds = credentials({
    records: {
      'llm-pi-ai/openai-codex': {
        kind: 'grant',
        payload: { type: 'oauth', access: token, refresh: 'refresh-secret', expires: NOW + 3_600_000 },
      },
    },
  })
  const service = createBalanceService(baseOptions({
    credentials: creds,
    agentDefaultModel: defaultSelection('openai-codex', 'gpt-5.4'),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return json({
        plan_type: 'plus',
        rate_limit: {
          primary_window: { used_percent: 30, limit_window_seconds: 18000, reset_at: 1760000000 },
          secondary_window: { used_percent: 60, limit_window_seconds: 604800, reset_at: 1760000000 },
        },
        credits: { has_credits: true, unlimited: false, balance: '12.50' },
      })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, CHATGPT_USAGE_URL)
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${token}`)
  assert.equal(calls[0].init.headers['ChatGPT-Account-Id'], 'acct_from_jwt')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.kind, 'chatgpt')
  assert.equal(snapshot.plan, 'plus')
  assert.equal(snapshot.windows.length, 2)
  assert.equal(snapshot.windows[0].remainingPercent, 70)
  assert.equal(snapshot.windows[1].remainingPercent, 40)
  assert.deepEqual(snapshot.credits, { hasCredits: true, unlimited: false, balance: '12.50' })
  assert.equal(snapshot.spend, null)
  assert.equal(JSON.stringify(snapshot).includes(token), false)
  assert.equal(JSON.stringify(snapshot).includes('refresh-secret'), false)
})

test('ChatGPT access token credential fallback requires no OAuth record', async () => {
  const token = jwtWithAccount('acct_env_token')
  const calls = []
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { OPENAI_CODEX_ACCESS_TOKEN: token } }),
    agentDefaultModel: defaultSelection('openai-codex', 'gpt-5.4'),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return json({ credits: { has_credits: false, unlimited: false, balance: null } })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.partial, true)
  assert.equal(snapshot.credits.hasCredits, false)
  assert.equal(calls[0].init.headers['ChatGPT-Account-Id'], 'acct_env_token')
})

test('ChatGPT without a login is unavailable and never sends a request', async () => {
  const service = createBalanceService(baseOptions({
    agentDefaultModel: defaultSelection('openai-codex', 'gpt-5.4'),
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(snapshot.status, 'unavailable')
  assert.equal(snapshot.errorCode, 'no_credentials')
  assert.equal(snapshot.kind, 'chatgpt')
  assert.equal(snapshot.windows.length, 0)
})

test('Claude OAuth grant sends subscription headers and normalizes windows and spend', async () => {
  const access = 'sk-ant-oat01-test-secret'
  const calls = []
  const service = createBalanceService(baseOptions({
    credentials: credentials({
      records: {
        'llm-pi-ai/anthropic': {
          kind: 'grant',
          payload: { type: 'oauth', access, refresh: 'refresh-secret', expires: NOW + 3_600_000 },
        },
      },
    }),
    agentDefaultModel: defaultSelection('anthropic', 'claude-sonnet-4-5'),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return json({
        limits: [
          { kind: 'session', percent: 40, resets_at: '2026-12-26T03:00:00+08:00' },
          { kind: 'weekly_all', percent: 70, resets_at: '2027-01-01T12:00:00Z' },
        ],
        spend: {
          enabled: true,
          used: { amount_minor: 1234, exponent: 2, currency: 'USD' },
          limit: { amount_minor: 5000, exponent: 2, currency: 'USD' },
          percent: 30,
        },
      })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, CLAUDE_USAGE_URL)
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${access}`)
  assert.equal(calls[0].init.headers['User-Agent'], 'claude-cli/2.1.280 (external, cli)')
  assert.equal(calls[0].init.headers['x-app'], 'cli')
  assert.equal(calls[0].init.headers['anthropic-beta'], 'claude-code-20250219,oauth-2025-04-20')
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.kind, 'claude')
  assert.equal(snapshot.provider, 'anthropic')
  assert.equal(snapshot.windows.length, 2)
  assert.equal(snapshot.windows[0].remainingPercent, 60)
  assert.equal(snapshot.windows[1].remainingPercent, 30)
  assert.deepEqual(snapshot.spend, { enabled: true, used: 12.34, currency: 'USD', limit: 50, utilization: 30 })
  assert.deepEqual(snapshot.balances, [])
  assert.equal(JSON.stringify(snapshot).includes(access), false)
  assert.equal(JSON.stringify(snapshot).includes('refresh-secret'), false)
})

test('Claude vault fallback reads only the active subscription account', async () => {
  const activeAccess = 'sk-ant-oat02-vault-b'
  const vault = {
    version: 1,
    activeId: 'b',
    accounts: [
      { id: 'a', credential: { type: 'oauth', access: 'sk-ant-oat02-vault-a' } },
      { id: 'b', credential: { type: 'oauth', access: activeAccess } },
    ],
  }
  const calls = []
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { CLAUDE_SUBSCRIPTION_ACCOUNTS: JSON.stringify(vault) } }),
    agentDefaultModel: defaultSelection('claude', 'claude-sonnet-4-5'),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return json({ five_hour: { utilization: 10, resets_at: '2027-01-01T12:00:00Z' } })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(snapshot.status, 'ok')
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${activeAccess}`)
  assert.equal(snapshot.windows[0].remainingPercent, 90)
  assert.equal(JSON.stringify(snapshot).includes(activeAccess), false)
})

test('An Anthropic API key is not mistaken for a subscription OAuth token', async () => {
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { ANTHROPIC_OAUTH_TOKEN: 'sk-ant-api03-not-subscription', ANTHROPIC_API_KEY: 'sk-ant-api03-api-key' } }),
    agentDefaultModel: defaultSelection('claude', 'claude-sonnet-4-5'),
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(snapshot.status, 'unavailable')
  assert.equal(snapshot.errorCode, 'no_credentials')
})

test('OpenCode Go accepts its dedicated key with the historical OPENCODE_API_KEY fallback', async () => {
  const calls = []
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { OPENCODE_API_KEY: 'oc-go-test-secret' } }),
    agentDefaultModel: defaultSelection('opencode-go', 'gpt-5.4'),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      return json({
        usage: {
          rolling: { status: 'ok', percent: 25, resets_at: '2026-12-25T20:00:00Z' },
          weekly: { status: 'ok', percent: 40, resets_at: '2026-12-31T00:00:00Z' },
          monthly: { status: 'ok', percent: 50, resets_at: '2027-01-01T00:00:00Z' },
        },
      })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, OPENCODE_USAGE_URL)
  assert.equal(calls[0].init.headers.Authorization, 'Bearer oc-go-test-secret')
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.kind, 'opencode-go')
  assert.equal(snapshot.windows.length, 3)
  assert.equal(snapshot.partial, undefined)
  assert.deepEqual(snapshot.windows.map((window) => window.remainingPercent), [75, 60, 50])
  assert.equal(JSON.stringify(snapshot).includes('oc-go-test-secret'), false)
})

test('Unsupported routes and missing selections are explicit and skip credential reads', async () => {
  let resolved = 0
  const creds = credentials()
  creds.resolve = async () => { resolved += 1; return undefined }
  const unsupported = createBalanceService(baseOptions({
    credentials: creds,
    agentDefaultModel: defaultSelection('openrouter', 'claude-sonnet-4-5'),
  }))
  const snapshot = await unsupported.readSnapshot({})
  assert.equal(snapshot.status, 'unsupported')
  assert.equal(snapshot.errorCode, 'unsupported_provider')
  assert.equal(snapshot.kind, null)
  assert.equal(snapshot.provider, 'openrouter')
  assert.equal(resolved, 0)
  assert.deepEqual(snapshot.windows, [])
  assert.deepEqual(snapshot.balances, [])

  const none = createBalanceService(baseOptions({ agentDefaultModel: { currentSelection: () => null } }))
  const empty = await none.readSnapshot({})
  assert.equal(empty.status, 'unsupported')
  assert.equal(empty.errorCode, 'no_active_provider')
  assert.equal(empty.selection.source, 'none')
})

test('upstream HTTP statuses become compact, secret-free error snapshots', async () => {
  const cases = new Map([
    [401, 'auth_expired'],
    [403, 'forbidden'],
    [429, 'rate_limited'],
    [500, 'http_error'],
  ])
  for (const [status, errorCode] of cases) {
    const secret = `sk-error-${status}`
    const service = createBalanceService(baseOptions({
      credentials: credentials({ refs: { DEEPSEEK_API_KEY: secret } }),
      fetchImpl: async () => new Response('upstream body must not leak', { status }),
    }))
    const snapshot = await service.readSnapshot({})
    assert.equal(snapshot.status, 'error')
    assert.equal(snapshot.errorCode, errorCode)
    assert.equal(snapshot.httpStatus, status)
    assert.equal(snapshot.kind, 'deepseek')
    assert.equal(JSON.stringify(snapshot).includes(secret), false)
    assert.equal(JSON.stringify(snapshot).includes('upstream body'), false)
  }
})

test('invalid JSON, network failures and timeouts use distinct error codes', async () => {
  const cases = [
    [async () => new Response('not json', { status: 200 }), 'invalid_response'],
    [async () => { throw new TypeError('getaddrinfo failed') }, 'network'],
    [async () => { const error = new Error('timed out'); error.name = 'TimeoutError'; throw error }, 'timeout'],
  ]
  for (const [fetchImpl, errorCode] of cases) {
    const service = createBalanceService(baseOptions({
      credentials: credentials({ refs: { DEEPSEEK_API_KEY: 'sk-transport-test' } }),
      fetchImpl,
    }))
    const snapshot = await service.readSnapshot({})
    assert.equal(snapshot.status, 'error')
    assert.equal(snapshot.errorCode, errorCode)
    assert.equal(snapshot.httpStatus, undefined)
    assert.equal(JSON.stringify(snapshot).includes('sk-transport-test'), false)
  }
})

test('all non-secret snapshot fields are always present for the browser', async () => {
  const service = createBalanceService(baseOptions({
    agentDefaultModel: defaultSelection('openai-codex', 'gpt-5.4'),
  }))
  const snapshot = await service.readSnapshot({})
  for (const key of ['schemaVersion', 'provider', 'kind', 'plan', 'windows', 'balances', 'bonusBalances', 'credits', 'spend', 'todayUsage', 'errorCode', 'fetchedAt']) {
    assert.ok(Object.hasOwn(snapshot, key), `missing snapshot key: ${key}`)
  }
  assert.equal(snapshot.todayUsage, null)
  assert.equal(snapshot.status, 'unavailable')
  assert.equal(snapshot.fetchedAt, NOW)
})

test('transient provider errors are never cached and the next poll can recover immediately', async () => {
  let calls = 0
  let failing = true
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { DEEPSEEK_API_KEY: 'sk-transient-test' } }),
    fetchImpl: async () => {
      calls += 1
      if (failing) throw new TypeError('fetch failed while VPN reconnects')
      return json({ balance_infos: [{ currency: 'CNY', total_balance: '42.00' }] })
    },
  }))
  const failed = await service.readSnapshot({})
  assert.equal(failed.status, 'error')
  assert.equal(failed.errorCode, 'network')
  assert.equal(calls, 1)

  failing = false
  const recovered = await service.readSnapshot({})
  assert.equal(recovered.status, 'ok')
  assert.equal(recovered.balances[0].amount, '42.00')
  assert.equal(calls, 2, 'the failed result was not served from cache')

  await service.readSnapshot({})
  assert.equal(calls, 2, 'the successful result still uses the normal short cache')
})

test('a hung official DeepSeek balance call is cut short so the API-key path can still answer', async () => {
  let fallbackCalls = 0
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { DEEPSEEK_API_KEY: 'sk-fallback-budget' } }),
    timeoutMs: 1_000,
    officialTimeoutMs: 25,
    getDeepSeekAccount: () => ({ getBalance: () => new Promise(() => {}) }),
    fetchImpl: async () => {
      fallbackCalls += 1
      return json({ balance_infos: [{ currency: 'CNY', total_balance: '7.25' }] })
    },
  }))
  const started = Date.now()
  const snapshot = await service.readSnapshot({})
  const elapsed = Date.now() - started
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.balances[0].amount, '7.25')
  assert.equal(fallbackCalls, 1)
  assert.ok(elapsed >= 15 && elapsed < 500, `official timeout should be short, got ${elapsed}ms`)
})

test('a hung official account without a fallback reports timeout instead of waiting for the whole poll', async () => {
  const service = createBalanceService(baseOptions({
    officialTimeoutMs: 20,
    getDeepSeekAccount: () => ({ getBalance: () => new Promise(() => {}) }),
  }))
  const started = Date.now()
  const snapshot = await service.readSnapshot({})
  assert.equal(snapshot.status, 'error')
  assert.equal(snapshot.errorCode, 'timeout')
  assert.ok(Date.now() - started < 500)
})

test('provider requests go through the injected outbound transport with the remaining budget', async () => {
  const calls = []
  const outbound = {
    async request(url, init, budgetMs) {
      calls.push({ url, init, budgetMs })
      return {
        ok: true,
        status: 200,
        text: JSON.stringify({ balance_infos: [{ currency: 'CNY', total_balance: '12.34' }] }),
      }
    },
  }
  let fetchCalls = 0
  const service = createBalanceService(baseOptions({
    credentials: credentials({ refs: { DEEPSEEK_API_KEY: 'sk-outbound-test' } }),
    getDeepSeekAccount: () => ({ getBalance: async () => ({ status: 'failed' }) }),
    fetchImpl: async () => { fetchCalls += 1; throw new Error('direct fetch must not be used') },
    outbound,
    timeoutMs: 800,
  }))
  const snapshot = await service.readSnapshot({ force: true })
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.balances[0].amount, '12.34')
  assert.equal(fetchCalls, 0)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, DEEPSEEK_API_BALANCE_URL)
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(calls[0].init.headers.Accept, 'application/json')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-outbound-test')
  assert.ok(calls[0].budgetMs > 0 && calls[0].budgetMs <= 800)
  assert.equal(JSON.stringify(snapshot).includes('sk-outbound-test'), false)
})

test("DeepSeek official login reads today's usage alongside balance with privacy-safe headers", async () => {
  const platformToken = 'dsh-platform-session-XYZZY'
  const apiKey = 'sk-deepseek-private-ABCDEF'
  const start = 1799942400
  const end = 1800028800
  const calls = []
  const creds = credentials({
    refs: { DEEPSEEK_API_KEY: apiKey },
    records: {
      'deepseek-account-platform/default': {
        kind: 'grant',
        payload: { version: 1, token: platformToken, issuer: 'https://platform.deepseek.com' },
      },
    },
  })
  const service = createBalanceService(baseOptions({
    credentials: creds,
    getDeepSeekAccount: () => ({
      async getBalance() {
        return {
          status: 'ready',
          value: [{ currency: 'CNY', balance: '97.50' }],
          bonusWallets: [{ currency: 'CNY', balance: '0.00' }],
        }
      },
    }),
    fetchImpl: async (url, init) => {
      calls.push({ url, init })
      if (url.includes('/by_api_key/amount?')) {
        return json({
          code: 0,
          msg: '',
          data: {
            biz_code: 0,
            biz_msg: '',
            biz_data: {
              start, end, bucket: '1d',
              series: [{
                api_key: { id: 'do-not-return-this-id', name: 'private-key-name' },
                buckets: [{ time: start, usage: { RESPONSE_TOKEN: 12_846_336, REQUEST: 75, PROMPT_CACHE_HIT_TOKEN: 0 } }],
              }],
              function_series: [],
            },
          },
        })
      }
      return json({
        code: 0,
        msg: '',
        data: {
          biz_code: 0,
          biz_msg: '',
          biz_data: {
            start, end,
            data: [{ currency: 'CNY', series: [{ buckets: [{ time: start, cost: '1.55861256' }] }], function_series: [] }],
          },
        },
      })
    },
  }))
  const clientMeta = { version: '0.3.0-rc.5', locale: 'zh-CN', timezoneOffsetSeconds: 28800 }
  const snapshot = await service.readSnapshot({ sessionId: 's1', clientMeta })
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.kind, 'deepseek')
  assert.deepEqual(snapshot.balances, [{ currency: 'CNY', amount: '97.50', role: 'balance' }])
  assert.deepEqual(snapshot.todayUsage, {
    status: 'ok',
    date: '2027-01-15',
    timezoneOffsetSeconds: 28800,
    currency: 'CNY',
    amount: '1.55861256',
    tokens: 12_846_336,
    requests: 75,
    fetchedAt: NOW,
  })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.map((call) => new URL(call.url).pathname).sort(), [
    '/api/v0/usage/by_api_key/amount',
    '/api/v0/usage/by_api_key/cost',
  ])
  for (const call of calls) {
    const url = new URL(call.url)
    assert.equal(url.searchParams.get('start'), String(start))
    assert.equal(url.searchParams.get('end'), String(end))
    assert.equal(url.searchParams.get('tz'), '28800')
    assert.equal(call.init.headers['x-dsh-auth-token'], platformToken)
    assert.equal(call.init.headers['x-client-platform'], 'desktop-win')
    assert.equal(call.init.headers['x-client-bundle-id'], '')
    assert.equal(call.init.headers['x-client-version'], '0.3.0-rc.5')
    assert.equal(call.init.headers['x-client-locale'], 'zh_CN')
    assert.equal(call.init.headers['x-client-timezone-offset'], '28800')
    assert.equal(call.init.headers.Authorization, undefined, 'API key must not be sent to the Platform usage API')
  }
  for (const call of calls) assert.ok(call.url.startsWith(DEEPSEEK_USAGE_BASE_URL + '/by_api_key/'))
  const serialized = JSON.stringify(snapshot)
  assert.equal(serialized.includes(platformToken), false)
  assert.equal(serialized.includes(apiKey), false)
  assert.equal(serialized.includes('do-not-return-this-id'), false)
  assert.equal(serialized.includes('private-key-name'), false)

  await service.readSnapshot({ sessionId: 's1', clientMeta })
  assert.equal(calls.length, 2, 'today usage participates in the normal short snapshot cache')
  await service.readSnapshot({ sessionId: 's1', clientMeta, force: true })
  assert.equal(calls.length, 4, 'force refreshes usage and balance together')
})

test("DeepSeek usage failures stay inside todayUsage and never hide a valid balance", async () => {
  const platformToken = 'dsh-platform-session-secret'
  const start = 1799942400
  const end = 1800028800
  const creds = credentials({
    records: {
      'deepseek-account-platform/default': { kind: 'grant', payload: { version: 1, token: platformToken } },
    },
  })
  const service = createBalanceService(baseOptions({
    credentials: creds,
    getDeepSeekAccount: () => ({
      async getBalance() {
        return { status: 'ready', value: [{ currency: 'CNY', balance: '88.00' }], bonusWallets: [] }
      },
    }),
    fetchImpl: async (url) => {
      if (url.includes('/by_api_key/amount?')) {
        return json({ code: 0, data: { biz_code: 0, biz_data: { start, end, series: [], function_series: [] } } })
      }
      return json({ message: 'temporarily unavailable' }, 503)
    },
  }))
  const snapshot = await service.readSnapshot({
    clientMeta: { version: '0.3.0-rc.5', locale: 'zh-CN', timezoneOffsetSeconds: 28800 },
  })
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.balances[0].amount, '88.00')
  assert.deepEqual(snapshot.todayUsage, {
    status: 'error', errorCode: 'http_error', httpStatus: 503, fetchedAt: NOW,
  })
  assert.equal(snapshot.errorCode, null)
  assert.equal(JSON.stringify(snapshot).includes(platformToken), false)

  const invalidService = createBalanceService(baseOptions({
    credentials: creds,
    getDeepSeekAccount: () => ({
      async getBalance() {
        return { status: 'ready', value: [{ currency: 'CNY', balance: '66.00' }], bonusWallets: [] }
      },
    }),
    fetchImpl: async (url) => json({ code: 0, data: { biz_code: 0, biz_data: {
      start: 1, end: 2, series: [], function_series: [], data: [],
    } } }),
  }))
  const invalid = await invalidService.readSnapshot({
    clientMeta: { version: '0.3.0-rc.5', locale: 'zh-CN', timezoneOffsetSeconds: 28800 },
  })
  assert.equal(invalid.status, 'ok')
  assert.equal(invalid.balances[0].amount, '66.00')
  assert.equal(invalid.todayUsage.status, 'error')
  assert.equal(invalid.todayUsage.errorCode, 'invalid_response')
})

test('sanitizeClientMeta keeps only a bounded optional IANA timezone hint', () => {
  assert.deepEqual(sanitizeClientMeta({
    version: ' 0.2.0 ',
    locale: 'zh-CN',
    timezoneOffsetSeconds: 28800,
    timeZone: '  Asia/Shanghai  ',
  }, () => NOW), {
    version: '0.2.0',
    locale: 'zh-CN',
    timezoneOffsetSeconds: 28800,
    timeZone: 'Asia/Shanghai',
  })
  assert.equal('timeZone' in sanitizeClientMeta({ timeZone: 42 }, () => NOW), false)
  assert.equal('timeZone' in sanitizeClientMeta({ timeZone: '   ' }, () => NOW), false)
  assert.equal(sanitizeClientMeta({ timeZone: 'x'.repeat(100) }, () => NOW).timeZone.length, 64)
})

test('DeepSeek official usage requests DST-aware local-day bounds from the browser timezone', async () => {
  const dayNow = Date.UTC(2026, 2, 8, 16)
  const start = 1772946000
  const end = 1773028800
  const calls = []
  const service = createBalanceService(baseOptions({
    now: () => dayNow,
    credentials: credentials({
      records: {
        'deepseek-account-platform/default': { kind: 'grant', payload: { version: 1, token: 'dsh-dst-secret' } },
      },
    }),
    getDeepSeekAccount: () => ({
      async getBalance() {
        return { status: 'ready', value: [{ currency: 'CNY', balance: '50.00' }], bonusWallets: [] }
      },
    }),
    fetchImpl: async (url) => {
      const parsed = new URL(url)
      calls.push(parsed)
      if (parsed.pathname.endsWith('/amount')) {
        return json({ code: 0, data: { biz_code: 0, biz_data: { start, end, series: [], function_series: [] } } })
      }
      return json({ code: 0, data: { biz_code: 0, biz_data: { start, end, data: [] } } })
    },
  }))
  const snapshot = await service.readSnapshot({
    clientMeta: {
      version: '0.2.0', locale: 'en-US', timezoneOffsetSeconds: -14400, timeZone: 'America/New_York',
    },
  })
  assert.equal(snapshot.status, 'ok')
  assert.deepEqual(snapshot.todayUsage, {
    status: 'ok', date: '2026-03-08', timezoneOffsetSeconds: -14400,
    currency: 'CNY', amount: '0', tokens: 0, requests: 0, fetchedAt: dayNow,
  })
  assert.equal(calls.length, 2)
  for (const url of calls) {
    assert.equal(url.searchParams.get('start'), String(start))
    assert.equal(url.searchParams.get('end'), String(end))
    assert.equal(url.searchParams.get('tz'), '-14400')
  }
})

test('DeepSeek API-key fallback balance is never combined with official-account usage', async () => {
  const apiKey = 'sk-fallback-private-ABCDEF'
  const platformToken = 'dsh-official-unused-XYZZY'
  const urls = []
  const service = createBalanceService(baseOptions({
    credentials: credentials({
      refs: { DEEPSEEK_API_KEY: apiKey },
      records: {
        'deepseek-account-platform/default': { kind: 'grant', payload: { version: 1, token: platformToken } },
      },
    }),
    getDeepSeekAccount: () => ({ getBalance: async () => ({ status: 'failed' }) }),
    fetchImpl: async (url) => {
      urls.push(url)
      return json({ balance_infos: [{ currency: 'CNY', total_balance: '12.34' }] })
    },
  }))
  const snapshot = await service.readSnapshot({})
  assert.equal(snapshot.status, 'ok')
  assert.equal(snapshot.balances[0].amount, '12.34')
  assert.equal(snapshot.todayUsage.status, 'unavailable')
  assert.equal(snapshot.todayUsage.errorCode, 'service_unavailable')
  assert.deepEqual(urls, [DEEPSEEK_API_BALANCE_URL])
  assert.equal(JSON.stringify(snapshot).includes(apiKey), false)
  assert.equal(JSON.stringify(snapshot).includes(platformToken), false)
})

test('DeepSeek snapshot cache is scoped to the local day across midnight', async () => {
  let current = NOW
  const calls = []
  const service = createBalanceService(baseOptions({
    now: () => current,
    cacheTtlMs: 24 * 60 * 60 * 1000,
    credentials: credentials({
      records: {
        'deepseek-account-platform/default': { kind: 'grant', payload: { version: 1, token: 'dsh-midnight-secret' } },
      },
    }),
    getDeepSeekAccount: () => ({
      async getBalance() {
        return { status: 'ready', value: [{ currency: 'CNY', balance: '50.00' }], bonusWallets: [] }
      },
    }),
    fetchImpl: async (url) => {
      const parsed = new URL(url)
      calls.push(parsed)
      const start = Number(parsed.searchParams.get('start'))
      const end = Number(parsed.searchParams.get('end'))
      if (parsed.pathname.endsWith('/amount')) {
        return json({ code: 0, data: { biz_code: 0, biz_data: { start, end, series: [], function_series: [] } } })
      }
      return json({
        code: 0,
        data: {
          biz_code: 0,
          biz_data: {
            start, end,
            data: [{ currency: 'CNY', series: [{ buckets: [{ time: start, cost: '0.10' }] }], function_series: [] }],
          },
        },
      })
    },
  }))
  const clientMeta = {
    version: '0.2.0', locale: 'zh-CN', timezoneOffsetSeconds: 28800, timeZone: 'Asia/Shanghai',
  }
  const first = await service.readSnapshot({ clientMeta })
  assert.equal(first.todayUsage.status, 'ok')
  assert.equal(first.todayUsage.date, '2027-01-15')
  assert.equal(calls.length, 2)
  const cached = await service.readSnapshot({ clientMeta })
  assert.equal(cached.fetchedAt, first.fetchedAt)
  assert.equal(calls.length, 2)

  // 2027-01-15 16:00 UTC is exactly 2027-01-16 00:00 in Shanghai.
  current += 8 * 60 * 60 * 1000
  const nextDay = await service.readSnapshot({ clientMeta })
  assert.equal(nextDay.status, 'ok')
  assert.equal(nextDay.todayUsage.status, 'ok')
  assert.equal(nextDay.todayUsage.date, '2027-01-16')
  assert.equal(nextDay.todayUsage.amount, '0.1')
  assert.equal(nextDay.todayUsage.fetchedAt, current)
  assert.equal(calls.length, 4)
  for (const url of calls.slice(2)) {
    assert.equal(url.searchParams.get('start'), '1800028800')
    assert.equal(url.searchParams.get('end'), '1800115200')
    assert.equal(url.searchParams.get('tz'), '28800')
  }
})
