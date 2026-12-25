import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accountIdFromJwt,
  categoryForSeconds,
  classifyProvider,
  isClaudeOAuthAccessToken,
  looksLikeApiKey,
  normalizeChatGptUsage,
  normalizeClaudeUsage,
  normalizeCurrency,
  normalizeDeepSeekApiBalance,
  normalizeMoney,
  normalizeOpenCodeUsage,
  normalizeWallets,
  readClaudeVaultAccess,
  readOAuthGrant,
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
