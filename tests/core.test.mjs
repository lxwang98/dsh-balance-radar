import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accountIdFromJwt,
  categoryForSeconds,
  classifyProvider,
  deepSeekUsageDay,
  isClaudeOAuthAccessToken,
  looksLikeApiKey,
  normalizeChatGptUsage,
  normalizeClaudeUsage,
  normalizeCurrency,
  normalizeDeepSeekApiBalance,
  normalizeDeepSeekDailyUsage,
  normalizeMoney,
  normalizeOpenCodeUsage,
  normalizeWallets,
  readClaudeVaultAccess,
  readOAuthGrant,
  sumDecimalStrings,
  summarizeClaudeSpend,
  toResetIso,
} from '../lib/core.js'

test('classifyProvider maps supported routes but not arbitrary model names', () => {
  assert.equal(classifyProvider('deepseek-official'), 'deepseek')
  assert.equal(classifyProvider('DeepSeek'), 'deepseek')
  assert.equal(classifyProvider('deepseek_v3'), 'deepseek')
  assert.equal(classifyProvider('openai-codex'), 'chatgpt')
  assert.equal(classifyProvider('openai'), 'chatgpt')
  assert.equal(classifyProvider('chatgpt'), 'chatgpt')
  assert.equal(classifyProvider('codex'), 'chatgpt')
  assert.equal(classifyProvider('anthropic'), 'claude')
  assert.equal(classifyProvider('claude'), 'claude')
  assert.equal(classifyProvider('opencode-go'), 'opencode-go')
  assert.equal(classifyProvider('opencode'), 'opencode-go')
  assert.equal(classifyProvider('openrouter'), 'unsupported')
  assert.equal(classifyProvider('claude-via-openrouter'), 'unsupported')
  assert.equal(classifyProvider(''), 'unsupported')
  assert.equal(classifyProvider(null), 'unsupported')
})

test('money and currency helpers validate without losing decimal precision', () => {
  assert.equal(normalizeMoney(' 1,234.5600 '), '1234.5600')
  assert.equal(normalizeMoney(12.3), '12.3')
  assert.equal(normalizeMoney(''), null)
  assert.equal(normalizeMoney('NaN'), null)
  assert.equal(normalizeMoney('1e3'), null)
  assert.equal(normalizeMoney(Infinity), null)
  assert.equal(normalizeCurrency(' cny '), 'CNY')
  assert.equal(normalizeCurrency('US'), null)
  assert.equal(normalizeCurrency(840), null)
})

test('normalizeWallets keeps valid balances and skips malformed rows', () => {
  assert.deepEqual(normalizeWallets([
    { currency: 'cny', balance: '10.50' },
    { currency: 'USD', balance: '2.4990' },
    { currency: 'USD', balance: 'not-a-number' },
    null,
    { balance: '1.00' },
  ]), [
    { currency: 'CNY', amount: '10.50', role: 'balance' },
    { currency: 'USD', amount: '2.4990', role: 'balance' },
  ])
  assert.deepEqual(normalizeWallets('nope'), [])
})

test('DeepSeek API balance normalizes total and granted balances', () => {
  const result = normalizeDeepSeekApiBalance({
    is_available: true,
    balance_infos: [
      { currency: 'CNY', total_balance: '110.50', granted_balance: '10.00', topped_up_balance: '100.50' },
      { currency: 'USD', total_balance: '1.00', granted_balance: '0.00' },
    ],
  })
  assert.deepEqual(result, {
    status: 'ok',
    accountAvailable: true,
    balances: [
      { currency: 'CNY', amount: '110.50', role: 'balance' },
      { currency: 'USD', amount: '1.00', role: 'balance' },
    ],
    bonusBalances: [
      { currency: 'CNY', amount: '10.00', role: 'bonus' },
      { currency: 'USD', amount: '0.00', role: 'bonus' },
    ],
  })
  assert.equal(normalizeDeepSeekApiBalance({ is_available: false, balance_infos: result.balances.map((item) => ({
    currency: item.currency,
    total_balance: item.amount,
  })) }).accountAvailable, false)
  assert.deepEqual(normalizeDeepSeekApiBalance({ balance_infos: 'bad' }), { status: 'error', errorCode: 'invalid_response' })
})

test('reset timestamps accept Unix seconds, milliseconds and ISO strings', () => {
  assert.equal(toResetIso(1735689600), '2025-01-01T00:00:00.000Z')
  assert.equal(toResetIso(1735689600000), '2025-01-01T00:00:00.000Z')
  assert.equal(toResetIso('2025-01-01T08:00:00+08:00'), '2025-01-01T00:00:00.000Z')
  assert.equal(toResetIso('not a date'), null)
  assert.equal(toResetIso(0), null)
  assert.equal(categoryForSeconds(18000), 'five_hour')
  assert.equal(categoryForSeconds(604800), 'weekly')
  assert.equal(categoryForSeconds(2628000), 'monthly')
  assert.equal(categoryForSeconds(42), 'other')
})

test('ChatGPT usage exposes quota windows, credits and the plan', () => {
  const now = 1_800_000_000_000
  const result = normalizeChatGptUsage({
    plan_type: 'plus',
    rate_limit: {
      primary_window: { used_percent: 25, limit_window_seconds: 18000, reset_after_seconds: 600 },
      secondary_window: { used_percent: 60, limit_window_seconds: 604800, reset_at: 1760000000 },
    },
    spend_control: {
      individual_limit: { remaining_percent: 80, reset_at: 1760000000, limit_window_seconds: 2628000 },
    },
    code_review_rate_limit: {
      primary_window: { used_percent: 10, limit_window_seconds: 18000, reset_at: 1760000000 },
    },
    credits: { has_credits: true, unlimited: false, balance: '12.50' },
  }, now)
  assert.equal(result.status, 'ok')
  assert.equal(result.plan, 'plus')
  assert.equal(result.partial, undefined)
  assert.equal(result.windows.length, 4)
  assert.deepEqual(result.windows[0], {
    id: 'rate-primary',
    category: 'five_hour',
    usedPercent: 25,
    remainingPercent: 75,
    resetsAt: new Date(now + 600_000).toISOString(),
    windowSeconds: 18000,
    source: 'rate_limit',
  })
  assert.equal(result.windows[1].category, 'weekly')
  assert.equal(result.windows[1].resetsAt, '2025-10-09T08:53:20.000Z')
  assert.equal(result.windows[2].id, 'spend-monthly')
  assert.equal(result.windows[2].category, 'spend')
  assert.equal(result.windows[2].remainingPercent, 80)
  assert.equal(result.windows[2].usedPercent, 20)
  assert.equal(result.windows[3].category, 'code_review')
  assert.deepEqual(result.credits, { hasCredits: true, unlimited: false, balance: '12.50' })
  assert.deepEqual(result.balances, [{ currency: 'USD', amount: '12.50', role: 'credit' }])
})

test('ChatGPT credits-only payloads are valid optional partial data', () => {
  const result = normalizeChatGptUsage({ credits: { has_credits: false, unlimited: false, balance: null } })
  assert.equal(result.status, 'ok')
  assert.equal(result.partial, true)
  assert.deepEqual(result.windows, [])
  assert.deepEqual(result.balances, [])
  assert.deepEqual(result.credits, { hasCredits: false, unlimited: false, balance: null })
  assert.deepEqual(normalizeChatGptUsage({ rate_limit: {}, credits: {} }), { status: 'ok', plan: null, windows: [], balances: [], bonusBalances: [], credits: { hasCredits: false, unlimited: false, balance: null }, partial: true })
  assert.deepEqual(normalizeChatGptUsage(null), { status: 'error', errorCode: 'invalid_response' })
  assert.deepEqual(normalizeChatGptUsage({ rate_limit: {} }), { status: 'error', errorCode: 'invalid_response' })
})

test('Claude limits schema, spend summary and scoped windows normalize', () => {
  const now = 1_800_000_000_000
  const result = normalizeClaudeUsage({
    limits: [
      { kind: 'session', percent: 40, resets_at: '2026-12-26T03:00:00+08:00' },
      { kind: 'weekly_all', percent: 70, resets_at: '2027-01-01T12:00:00Z' },
      { kind: 'weekly_scoped', percent: 12.5, scope: { model: { display_name: 'Claude Opus 4' } }, resets_at: '2027-01-01T12:00:00Z' },
      { kind: 'future_kind', percent: 50, resets_at: '2027-01-01T12:00:00Z' },
      { kind: 'bad', percent: -1 },
      null,
    ],
    spend: {
      enabled: true,
      used: { amount_minor: 1234, exponent: 2, currency: 'usd' },
      limit: { amount_minor: 5000, exponent: 2, currency: 'USD' },
      percent: 30,
    },
  }, now)
  assert.equal(result.status, 'ok')
  assert.equal(result.plan, null)
  assert.equal(result.partial, undefined)
  assert.equal(result.windows.length, 4)
  assert.deepEqual(result.windows[0], {
    id: 'claude-limit-0',
    category: 'five_hour',
    usedPercent: 40,
    remainingPercent: 60,
    resetsAt: '2026-12-25T19:00:00.000Z',
    rawKind: 'session',
  })
  assert.equal(result.windows[1].category, 'weekly')
  assert.equal(result.windows[2].category, 'weekly')
  assert.equal(result.windows[2].scope, 'Claude Opus 4')
  assert.equal(result.windows[2].remainingPercent, 87.5)
  assert.equal(result.windows[3].category, 'other')
  assert.equal(result.windows[3].rawKind, 'future_kind')
  assert.deepEqual(result.spend, { enabled: true, used: 12.34, currency: 'USD', limit: 50, utilization: 30 })
  assert.deepEqual(result.balances, [])
})

test('Claude legacy windows and extra usage remain readable', () => {
  const legacy = normalizeClaudeUsage({
    five_hour: { utilization: 25, resets_at: '2026-12-26T03:00:00+08:00' },
    seven_day_opus: { utilization: 50.5, resets_at: '2027-01-01T12:00:00Z' },
    ignored_marker: 'nope',
  })
  assert.equal(legacy.status, 'ok')
  assert.equal(legacy.windows.length, 2)
  assert.deepEqual(legacy.windows[0], {
    id: 'claude-legacy-0',
    category: 'five_hour',
    usedPercent: 25,
    remainingPercent: 75,
    resetsAt: '2026-12-25T19:00:00.000Z',
    rawKind: 'five_hour',
  })
  assert.equal(legacy.windows[1].category, 'weekly')
  assert.equal(legacy.windows[1].remainingPercent, 49.5)
  assert.deepEqual(normalizeClaudeUsage({ extra_usage: { is_enabled: true, utilization: 12.5 } }), {
    status: 'ok', plan: null, windows: [], balances: [], bonusBalances: [], spend: { enabled: true, utilization: 12.5 }, partial: true,
  })
  assert.deepEqual(normalizeClaudeUsage({ extra_usage: { is_enabled: false } }), {
    status: 'ok', plan: null, windows: [], balances: [], bonusBalances: [], spend: { enabled: false }, partial: true,
  })
  assert.deepEqual(normalizeClaudeUsage({}), { status: 'error', errorCode: 'invalid_response' })
  assert.deepEqual(summarizeClaudeSpend({}), null)
})

test('Claude spend with mismatched currencies omits the limit', () => {
  const spend = summarizeClaudeSpend({ spend: {
    enabled: false,
    used: { amount_minor: 100, exponent: 2, currency: 'USD' },
    limit: { amount_minor: 100, exponent: 2, currency: 'EUR' },
  } })
  assert.deepEqual(spend, { enabled: false, used: 1, currency: 'USD' })
})

test('OpenCode Go usage maps consumed percentage to remaining quota', () => {
  const result = normalizeOpenCodeUsage({
    usage: {
      rolling: { status: 'ok', percent: 25, reset_at: 1760000000 },
      weekly: { status: 'rate-limited', percent: 10, reset_at: 1760000000 },
      monthly: { status: 'ok', percent: 50, resets_at: '2025-10-09T08:53:20.000Z' },
    },
  })
  assert.equal(result.status, 'ok')
  assert.equal(result.partial, true)
  assert.deepEqual(result.windows, [
    {
      id: 'rolling', category: 'five_hour', usedPercent: 25, remainingPercent: 75,
      resetsAt: '2025-10-09T08:53:20.000Z', source: 'rolling',
    },
    {
      id: 'monthly', category: 'monthly', usedPercent: 50, remainingPercent: 50,
      resetsAt: '2025-10-09T08:53:20.000Z', source: 'monthly',
    },
  ])
  assert.deepEqual(normalizeOpenCodeUsage({ usage: {} }), { status: 'error', errorCode: 'invalid_response' })
  assert.deepEqual(normalizeOpenCodeUsage({ usage: { rolling: { status: 'ok', percent: 120 } } }).windows[0].remainingPercent, 0)
})

test('ChatGPT JWT claim extraction is defensive and requires three parts', () => {
  const token = [
    Buffer.from('{}').toString('base64url'),
    Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'acct_123' } })).toString('base64url'),
    'signature',
  ].join('.')
  assert.equal(accountIdFromJwt(token), 'acct_123')
  assert.equal(accountIdFromJwt('not-a-jwt'), undefined)
  assert.equal(accountIdFromJwt(null), undefined)
  assert.equal(accountIdFromJwt('a.b.c'), undefined)
})

test('OAuth helpers only accept real OAuth shapes', () => {
  assert.equal(isClaudeOAuthAccessToken('sk-ant-oat01-abc'), true)
  assert.equal(isClaudeOAuthAccessToken('sk-ant-api03-abc'), false)
  assert.equal(looksLikeApiKey(' sk-test '), true)
  assert.equal(looksLikeApiKey('two words'), false)
  assert.deepEqual(readOAuthGrant({ type: 'oauth', access: ' token ', refresh: 'r', expires: 1, accountId: ' acct ' }), {
    token: 'token', accountId: 'acct',
  })
  assert.equal(readOAuthGrant({ type: 'api-key', access: 'token' }), null)
  assert.equal(readOAuthGrant({ type: 'oauth', access: '' }), null)
})

test('Claude account vault chooses the active account and never a malformed one', () => {
  const vault = {
    version: 1,
    activeId: 'b',
    accounts: [
      { id: 'a', credential: { type: 'oauth', access: 'sk-ant-oat01-a' } },
      { id: 'b', credential: { type: 'oauth', access: 'sk-ant-oat01-b' } },
    ],
  }
  assert.deepEqual(readClaudeVaultAccess(vault), { token: 'sk-ant-oat01-b', accountId: 'b' })
  assert.deepEqual(readClaudeVaultAccess(JSON.stringify({ ...vault, activeId: undefined })), { token: 'sk-ant-oat01-a', accountId: 'a' })
  assert.equal(readClaudeVaultAccess({ ...vault, activeId: 'missing' }), null)
  assert.equal(readClaudeVaultAccess('{nope'), null)
  assert.equal(readClaudeVaultAccess({ accounts: [{ id: 'x', credential: { access: 'not-oauth' } }] }), null)
})

test('DeepSeek usage day uses local midnight and exposes the correct date', () => {
  const now = 1_800_000_000_000
  assert.deepEqual(deepSeekUsageDay(now, 28800), {
    startSec: 1799942400,
    endSec: 1800028800,
    date: '2027-01-15',
    timezoneOffsetSeconds: 28800,
  })
  // UTC+14 has already entered the next local day while UTC is still Jan 15.
  assert.deepEqual(deepSeekUsageDay(now + 4 * 3600_000, 50400), {
    startSec: 1800007200,
    endSec: 1800093600,
    date: '2027-01-16',
    timezoneOffsetSeconds: 50400,
  })
  assert.deepEqual(deepSeekUsageDay(now, -18000), {
    startSec: 1799989200,
    endSec: 1800075600,
    date: '2027-01-15',
    timezoneOffsetSeconds: -18000,
  })
  // Missing or absurd offsets must not produce NaN/out-of-range API queries.
  assert.equal(deepSeekUsageDay(now, 'bad').timezoneOffsetSeconds, 0)
  assert.equal(deepSeekUsageDay(now, 999999).timezoneOffsetSeconds, 86400)
})

test('DeepSeek usage day follows DST boundaries when an IANA timezone is available', () => {
  // US spring forward: 23-hour local day (05:00Z to 04:00Z next day).
  assert.deepEqual(deepSeekUsageDay(Date.UTC(2027, 2, 14, 16), -14400, 'America/New_York'), {
    startSec: 1805000400,
    endSec: 1805083200,
    date: '2027-03-14',
    timezoneOffsetSeconds: -14400,
  })
  // US fall back: 25-hour local day.
  assert.deepEqual(deepSeekUsageDay(Date.UTC(2027, 10, 7, 16), -18000, 'America/New_York'), {
    startSec: 1825560000,
    endSec: 1825650000,
    date: '2027-11-07',
    timezoneOffsetSeconds: -18000,
  })
  // Sydney enters DST overnight, and Kolkata has a half-hour offset.
  assert.deepEqual(deepSeekUsageDay(Date.UTC(2027, 9, 3, 2), 39600, 'Australia/Sydney'), {
    startSec: 1822485600,
    endSec: 1822568400,
    date: '2027-10-03',
    timezoneOffsetSeconds: 39600,
  })
  assert.deepEqual(deepSeekUsageDay(Date.UTC(2027, 0, 15, 16), 19800, 'Asia/Kolkata'), {
    startSec: 1799951400,
    endSec: 1800037800,
    date: '2027-01-15',
    timezoneOffsetSeconds: 19800,
  })
  const now = 1_800_000_000_000
  assert.deepEqual(deepSeekUsageDay(now, 28800, 'Not/AZone'), deepSeekUsageDay(now, 28800))
})

test('DeepSeek cost totals are summed as exact decimals', () => {
  assert.equal(sumDecimalStrings(['0.10', '0.2', '1.000000015']), '1.300000015')
  assert.equal(sumDecimalStrings(['0', '0.00', '0.000']), '0')
  assert.equal(sumDecimalStrings(['5']), '5')
  assert.equal(sumDecimalStrings(['0.005']), '0.005')
  assert.equal(sumDecimalStrings([]), '0')
  assert.equal(sumDecimalStrings(['1', 'bad']), null)
})

test('DeepSeek daily usage aggregates model series and strips identifying data', () => {
  const day = deepSeekUsageDay(1_800_000_000_000, 28800)
  const amountPayload = {
    code: 0,
    msg: '',
    data: {
      biz_code: 0,
      biz_msg: '',
      biz_data: {
        start: day.startSec,
        end: day.endSec,
        bucket: '1d',
        models: ['deepseek-flash'],
        series: [
          {
            api_key: { id: 'key-secret-id', name: 'do-not-return-me' },
            model: 'deepseek-flash',
            buckets: [{
              time: day.startSec,
              usage: {
                RESPONSE_TOKEN: 30,
                REQUEST: 2,
                PROMPT_CACHE_HIT_TOKEN: 10,
                PROMPT_CACHE_MISS_TOKEN: 20,
              },
            }],
          },
          {
            model: 'deepseek-reasoner',
            buckets: [{ time: day.startSec + 3600, usage: { REQUEST: 3, RESPONSE_TOKEN: 4 } }],
          },
        ],
        functions: [],
        function_series: [{ buckets: [{ usage: { REQUEST: 1, RESPONSE_TOKEN: 5 } }] }],
      },
    },
  }
  const costPayload = {
    code: 0,
    msg: '',
    data: {
      biz_code: 0,
      biz_msg: '',
      biz_data: {
        start: day.startSec,
        end: day.endSec,
        data: [
          { currency: 'USD', series: [{ buckets: [{ time: day.startSec, cost: '0.00' }] }], function_series: [] },
          {
            currency: 'CNY',
            series: [
              { buckets: [{ time: day.startSec, cost: '0.15000001' }] },
              { buckets: [{ time: day.startSec + 3600, cost: '0.2' }] },
            ],
            function_series: [{ buckets: [{ time: day.startSec + 7200, cost: '0.30' }] }],
          },
        ],
      },
    },
  }
  const normalized = normalizeDeepSeekDailyUsage(amountPayload, costPayload, { ...day, fallbackCurrency: 'USD' })
  assert.deepEqual(normalized, {
    status: 'ok',
    date: '2027-01-15',
    timezoneOffsetSeconds: 28800,
    currency: 'CNY',
    amount: '0.65000001',
    tokens: 69,
    requests: 6,
  })
  const serialized = JSON.stringify(normalized)
  assert.equal(serialized.includes('key-secret-id'), false)
  assert.equal(serialized.includes('do-not-return-me'), false)
  assert.equal(serialized.includes('deepseek-reasoner'), false)
})

test('DeepSeek daily usage accepts a valid all-zero day and rejects inconsistent payloads', () => {
  const now = 1_800_000_000_000
  const day = deepSeekUsageDay(now, 28800)
  const withBiz = (bizData) => ({ code: 0, data: { biz_code: 0, biz_data: bizData } })
  const amount = withBiz({
    start: day.startSec,
    end: day.endSec,
    series: [{ buckets: [{ time: day.startSec, usage: { RESPONSE_TOKEN: 0, REQUEST: 0 } }] }],
    function_series: [],
  })
  const cost = withBiz({
    start: day.startSec,
    end: day.endSec,
    data: [{ currency: 'CNY', series: [{ buckets: [{ time: day.startSec, cost: '0.00' }] }], function_series: [] }],
  })
  assert.deepEqual(normalizeDeepSeekDailyUsage(amount, cost, day), {
    status: 'ok', date: '2027-01-15', timezoneOffsetSeconds: 28800,
    currency: 'CNY', amount: '0', tokens: 0, requests: 0,
  })
  const invalid = { status: 'error', errorCode: 'invalid_response' }
  assert.deepEqual(normalizeDeepSeekDailyUsage(null, cost, day), invalid)
  assert.deepEqual(normalizeDeepSeekDailyUsage(amount, {}, day), invalid)
  assert.deepEqual(normalizeDeepSeekDailyUsage(amount, cost, { ...day, startSec: 1 }), invalid)
  const badToken = structuredClone(amount)
  badToken.data.biz_data.series[0].buckets[0].usage.RESPONSE_TOKEN = -1
  assert.deepEqual(normalizeDeepSeekDailyUsage(badToken, cost, day), invalid)
  const fractionalToken = structuredClone(amount)
  fractionalToken.data.biz_data.series[0].buckets[0].usage.RESPONSE_TOKEN = 1.5
  assert.deepEqual(normalizeDeepSeekDailyUsage(fractionalToken, cost, day), invalid)
  const fractionalRequest = structuredClone(amount)
  fractionalRequest.data.biz_data.series[0].buckets[0].usage.REQUEST = '0.5'
  assert.deepEqual(normalizeDeepSeekDailyUsage(fractionalRequest, cost, day), invalid)
  const badCost = structuredClone(cost)
  badCost.data.biz_data.data[0].series[0].buckets[0].cost = 'NaN'
  assert.deepEqual(normalizeDeepSeekDailyUsage(amount, badCost, day), invalid)
})
