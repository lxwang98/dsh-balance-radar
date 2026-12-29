import test from 'node:test'
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { ALERTS_API_PATH, API_PATH, apply, inject, name } from '../index.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(ROOT, relativePath), 'utf8'))
}

// DSH hands raw handler routes Node's IncomingMessage/ServerResponse rather
// than Fetch Request/Response. Keep this fake minimal but faithful enough to
// exercise the actual POST body and response paths used by the desktop host.
async function invokeAlertHandler(route, { method = 'GET', body = '', headers = {} } = {}) {
  assert.equal(typeof route?.handler, 'function')
  const request = new EventEmitter()
  request.method = method
  request.headers = headers
  let finish
  const finished = new Promise((resolve) => { finish = resolve })
  const chunks = []
  const response = {
    statusCode: 200,
    headers: {},
    writableEnded: false,
    destroyed: false,
    writeHead(status, responseHeaders = {}) {
      this.statusCode = status
      this.headers = { ...responseHeaders }
      return this
    },
    end(chunk) {
      if (this.writableEnded) return
      this.writableEnded = true
      if (chunk !== undefined) chunks.push(Buffer.from(chunk))
      finish()
    },
  }
  const running = Promise.resolve(route.handler(request, response))
  queueMicrotask(() => {
    if (method !== 'GET' && method !== 'HEAD') {
      if (body.length) request.emit('data', Buffer.from(body))
    }
    request.emit('end')
  })
  await running
  await finished
  const text = Buffer.concat(chunks).toString('utf8')
  return {
    status: response.statusCode,
    headers: response.headers,
    text,
    body: text ? JSON.parse(text) : null,
  }
}

test('bundle manifest has a loadable host, client, patch, icon, locales and docs', async () => {
  const pkg = await readJson('package.json')
  assert.equal(pkg.name, 'dsh-balance-radar')
  assert.equal(pkg.version, '0.4.1')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, 'index.js')
  assert.equal(pkg.exports['.'], './index.js')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.ok(Array.isArray(pkg.dsh.client.inject))
  assert.equal(pkg.license, 'MIT')
  assert.match(pkg.repository.url, /^https:\/\/github\.com\/lxwang98\/dsh-balance-radar\.git$/)
  for (const relativePath of [
    pkg.main,
    pkg.dsh.bundle.patch,
    pkg.exports['./client'],
    pkg.exports['./icon'],
    'locale/en.json',
    'locale/zh.json',
    'README.md',
    'README.zh.md',
    'LICENSE',
    'lib/core.js',
    'lib/service.js',
    'lib/network.js',
    'lib/alerts.js',
  ]) {
    await access(path.join(ROOT, relativePath))
  }
})

test('bundle patch and localized metadata are consistent', async () => {
  const pkg = await readJson('package.json')
  const patch = await readFile(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /^\s*-\s*insert:/m)
  assert.match(patch, /id:\s*balance-radar\b/)
  assert.match(patch, /name:\s*dsh-balance-radar\b/)
  const en = await readJson('locale/en.json')
  const zh = await readJson('locale/zh.json')
  assert.equal(en.meta.title, 'Balance Radar')
  assert.equal(zh.meta.title, '余额雷达')
  assert.equal(typeof en.meta.description, 'string')
  assert.equal(typeof zh.meta.description, 'string')
  assert.ok(en.meta.description.length > 60 && en.meta.description.length < 600)
  assert.ok(zh.meta.description.length > 30 && zh.meta.description.length < 600)
  assert.match(en.meta.description, /DeepSeek/)
  assert.match(en.meta.description, /ChatGPT/)
  assert.match(en.meta.description, /Claude/)
  assert.match(zh.meta.description, /DeepSeek/)
  assert.match(zh.meta.description, /ChatGPT/)
  assert.match(zh.meta.description, /Claude/)
  assert.equal(pkg.description.length > 20, true)
})

function loadClientBundle(source) {
  let captured
  const window = {
    __ModuleLoader__: {
      load(spec) {
        assert.equal(captured, undefined, 'client must register exactly one module')
        captured = spec
      },
    },
    localStorage: { getItem: () => null },
    setInterval: () => 1,
    clearInterval: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    innerWidth: 1200,
    innerHeight: 800,
  }
  const created = []
  const document = {
    head: { appendChild: (element) => created.push(element) },
    body: {},
    createElement: (tag) => ({
      tag,
      textContent: '',
      attributes: {},
      setAttribute(name, value) { this.attributes[name] = value },
      remove() { this.removed = true },
    }),
    documentElement: { lang: 'zh-CN' },
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const sandbox = {
    window,
    document,
    navigator: { language: 'zh-CN' },
    console,
    URLSearchParams,
    AbortController,
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  return { captured, window, document, created }
}

async function getClientLoaded() {
  return loadClientBundle(await readFile(path.join(ROOT, 'client.js'), 'utf8'))
}

async function getClientExports() {
  const { captured } = await getClientLoaded()
  const React = {
    createElement: () => null,
    Fragment: 'Fragment',
    useState: () => [],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: () => ({}),
    useCallback: (fn) => fn,
  }
  const ReactDOM = { createPortal: () => null }
  return captured.factory((id) => {
    if (id === 'react') return React
    if (id === 'react-dom') return ReactDOM
    throw new Error(`unexpected client module: ${id}`)
  })
}

test('client registers the declared module and contributes an additive sidebar footer action', async () => {
  const pkg = await readJson('package.json')
  const { captured, created } = await getClientLoaded()
  assert.ok(captured)
  assert.equal(captured.id, pkg.name)
  assert.equal(typeof captured.factory, 'function')
  const React = {
    createElement: () => null,
    Fragment: 'Fragment',
    useState: () => [],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: () => ({}),
    useCallback: (fn) => fn,
  }
  const ReactDOM = { createPortal: () => null }
  const exports = captured.factory((id) => {
    if (id === 'react') return React
    if (id === 'react-dom') return ReactDOM
    throw new Error(`unexpected client module: ${id}`)
  })
  assert.deepEqual(Array.from(exports.inject), ['slots', 'locale'])
  assert.equal(typeof exports.apply, 'function')

  const registered = []
  const injected = []
  const locales = []
  const effects = []
  const ctx = {
    effect(fn, label) {
      effects.push(label)
      const dispose = fn()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    locale: {
      register(namespace, dictionaries) {
        locales.push({ namespace, dictionaries })
        return () => {}
      },
    },
    slots: {
      inject(slotName, callback) {
        injected.push(slotName)
        return callback()
      },
      register(descriptor, component) {
        registered.push({ descriptor, component })
        return () => {}
      },
    },
  }
  exports.apply(ctx)
  assert.deepEqual(injected, ['sidebar.footer.action'])
  assert.equal(registered.length, 1)
  // Normalise the cross-realm object created by the VM so prototype identity
  // does not make a structurally equal descriptor fail.
  assert.deepEqual(JSON.parse(JSON.stringify(registered[0].descriptor)), {
    name: 'sidebar.footer.action',
    id: 'balance-radar',
    order: 10,
    label: '余额雷达',
    locale: 'balanceRadar',
  })
  assert.equal(typeof registered[0].component, 'function')
  assert.equal(registered[0].component.displayName, 'BalanceRadarAction')
  assert.equal(created.length, 1)
  assert.equal(created[0].tag, 'style')
  assert.equal(created[0].attributes['data-dsh-balance-radar'], '')
  assert.ok(created[0].textContent.includes('.br-card'))

  assert.equal(locales.length, 1)
  assert.equal(locales[0].namespace, 'balanceRadar')
  const { zh, en } = locales[0].dictionaries
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  assert.equal(zh.title, '余额雷达')
  assert.equal(en.title, 'Balance Radar')
  for (const key of ['live', 'stale', 'loading', 'firstLoadHint', 'refresh', 'refreshing', 'updatedAt', 'balance', 'quota', 'bonus', 'errNoCredentials', 'hintDeepSeek', 'hintChatGpt', 'hintClaude']) {
    assert.equal(typeof zh[key], 'string', `missing zh.${key}`)
    assert.equal(typeof en[key], 'string', `missing en.${key}`)
    assert.ok(zh[key].length > 0 && en[key].length > 0)
  }
  assert.ok(Object.keys(zh).length > 50)
})

test('client styles use only the public adaptive theme tokens', async () => {
  const source = await readFile(path.join(ROOT, 'client.js'), 'utf8')
  const marker = 'const STYLE = `'
  const start = source.indexOf(marker)
  const end = source.indexOf('\n`\n', start)
  assert.ok(start > 0 && end > start)
  const style = source.slice(start + marker.length, end)
  const exposed = new Set([
    '--dsw-alias-bg-base',
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-overlay',
    '--dsw-alias-border-l1',
    '--dsw-alias-border-l2',
    '--dsw-alias-brand-primary',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-secondary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-state-idle-primary',
    '--dsw-alias-state-success-primary',
    '--dsw-alias-state-warn-primary',
  ])
  const used = new Set(style.match(/--dsw-[a-z0-9-]+/g) || [])
  for (const token of used) assert.ok(exposed.has(token), `uses unavailable theme token ${token}`)
  assert.doesNotMatch(style, /var\(--dsw-[^,)]+,/, 'theme variables must not carry fixed-colour fallbacks')
  assert.doesNotMatch(style, /#[0-9a-f]{3,8}\b|rgba?\(/i, 'STYLE must not contain literal colours')
  assert.match(style, /\.br-pop\{[^\n]*background:var\(--dsw-alias-bg-overlay\)/, 'popover uses the elevated overlay surface')
  assert.match(style, /\.br-pop\{[^\n]*--br-sub:var\(--dsw-alias-label-primary\)/, 'popover text stays AA on the overlay in both themes')
})

test('quota-only accounts lead with quota and expose no live label while loading or stale', async () => {
  const client = await getClientExports()
  const { hasRealBalance, hasQuotaFirst, headerStatusKey, summaryAria } = client.__test
  const quota = [{ id: 'five-hour', category: 'five_hour', usedPercent: 20, remainingPercent: 80 }]

  assert.equal(hasRealBalance({ kind: 'deepseek', balances: [{ amount: '10', currency: 'CNY' }] }), true)
  assert.equal(hasRealBalance({ kind: 'openai-codex', balances: [] }), false)
  assert.equal(hasRealBalance({ kind: 'chatgpt', balances: [], credits: { hasCredits: false, unlimited: false, balance: null } }), false)
  assert.equal(hasRealBalance({ kind: 'chatgpt', balances: [], credits: { unlimited: true, balance: null } }), true)
  assert.equal(hasRealBalance({ kind: 'chatgpt', balances: [], credits: { unlimited: false, balance: '4.5' } }), true)
  assert.equal(hasRealBalance({ kind: 'chatgpt', balances: [], credits: { unlimited: false, balance: undefined } }), false)

  assert.equal(hasQuotaFirst({ kind: 'claude', balances: [], windows: quota }), true)
  assert.equal(hasQuotaFirst({ kind: 'chatgpt', balances: [], windows: quota, credits: { hasCredits: false, unlimited: false, balance: null } }), true)
  assert.equal(hasQuotaFirst({ kind: 'chatgpt', balances: [], windows: quota, credits: { hasCredits: true, unlimited: false, balance: '4.5' } }), false)
  assert.equal(hasQuotaFirst({ kind: 'deepseek', balances: [{ amount: '10', currency: 'CNY' }], windows: [] }), false)

  const ok = { status: 'ok', kind: 'claude', balances: [], windows: quota }
  assert.equal(headerStatusKey({ snapshot: null, loading: true, refreshing: true, error: null }), 'loading')
  assert.equal(headerStatusKey({ snapshot: ok, loading: false, refreshing: false, error: null }), 'live')
  assert.equal(headerStatusKey({ snapshot: ok, loading: false, refreshing: true, error: null }), 'refreshing')
  assert.equal(headerStatusKey({ snapshot: ok, loading: false, refreshing: false, error: 'network' }), 'stale')
  assert.equal(headerStatusKey({ snapshot: { status: 'error', errorCode: 'no_credentials' }, loading: false, refreshing: false, error: null }), 'temporarilyUnavailable')

  const aria = summaryAria(ok, { error: null }, (key) => key, 'en')
  assert.match(aria, /claude/i)
  assert.match(aria, /remaining/)
  assert.equal(aria.includes('—'), false)
  assert.equal(aria.includes('balance'), false)
})

test('DeepSeek today usage formats successful totals and degrades without claiming zero', async () => {
  const client = await getClientExports()
  const { todayUsageText, todayUsageMeta, summaryAria } = client.__test
  const t = (key, values) => key === 'todayUsageMeta' ? values.tokens + ' / ' + values.requests : key
  const usage = { status: 'ok', amount: '2.22059172', currency: 'CNY', tokens: 59208444, requests: 182 }
  const deepseek = {
    status: 'ok', kind: 'deepseek', balances: [{ amount: '97.69', currency: 'CNY' }], windows: [], todayUsage: usage,
  }

  assert.match(todayUsageText(deepseek, t, 'en'), /2\.22/)
  assert.match(todayUsageText({ todayUsage: { ...usage, amount: '0', currency: 'CNY' } }, t, 'en'), /0\.00/)
  assert.equal(todayUsageText({ ...deepseek, todayUsage: { status: 'error', errorCode: 'timeout' } }, t, 'en'), '—')
  assert.equal(todayUsageText({ ...deepseek, todayUsage: { status: 'unavailable', errorCode: 'no_credentials' } }, t, 'en'), '—')
  assert.equal(todayUsageText({ ...deepseek, todayUsage: null }, t, 'en'), '—')

  const meta = todayUsageMeta(usage, t, 'en')
  assert.match(meta, /59\.2M/)
  assert.match(meta, /182/)
  assert.equal(todayUsageMeta({ ...usage, status: 'error' }, t, 'en'), '')

  assert.match(summaryAria(deepseek, { error: null }, t, 'en'), /todaySpend.*2\.22/)
  assert.match(summaryAria({ ...deepseek, todayUsage: { status: 'error' } }, { error: null }, t, 'en'), /todaySpend —/)
  const claude = { status: 'ok', kind: 'claude', balances: [], windows: [{ category: 'five_hour', remainingPercent: 80 }] }
  assert.equal(summaryAria(claude, { error: null }, t, 'en').includes('todaySpend'), false)
})

test('client alert helpers describe PushPlus-only, combined, incomplete and rejected delivery states', async () => {
  const client = await getClientExports()
  const { smsMissingText, smsSummaryText, smsDeliveryText, smsErrorText, nextSmtpEncryptionState } = client.__test
  const t = (key, values) => values ? key + JSON.stringify(values) : key
  const push = (channel = 'wechat') => ({ enabled: true, configured: true, ready: true, channel, missing: [] })
  const alerts = (extra = {}) => ({
    configured: true, enabled: true, ready: true, smsReady: true, threshold: '5.00',
    phoneMasked: '138****0001', missing: [], push: null, lastDelivery: null, ...extra,
  })

  assert.equal(smsSummaryText(null, t, 'zh-CN'), 'smsNotLoaded')
  assert.equal(smsSummaryText({ configured: false }, t, 'zh-CN'), 'smsNotSet')
  assert.equal(smsSummaryText(alerts({ enabled: false }), t, 'zh-CN'), 'smsOff')
  assert.match(smsSummaryText(alerts(), t, 'zh-CN'), /^smsReady/)
  const pushOnly = smsSummaryText(alerts({
    smsReady: false, ready: true, push: push('wechat'), missing: ['phone'],
  }), t, 'zh-CN')
  assert.match(pushOnly, /^alertsReady/)
  assert.match(pushOnly, /pushWechatSummary/)
  assert.equal(pushOnly.includes('smsChannelSummary'), false)
  const combined = smsSummaryText(alerts({ push: push('qq') }), t, 'zh-CN')
  assert.match(combined, /alertsReady/)
  assert.match(combined, /smsChannelSummary/)
  assert.match(combined, /pushQqSummary/)
  const incomplete = smsSummaryText(alerts({
    ready: false, smsReady: false, phoneMasked: null, missing: ['phone'], push: { ...push(), ready: false, missing: ['pushplusToken'] },
  }), t, 'zh-CN')
  assert.match(incomplete, /^smsIncomplete/)
  assert.match(smsMissingText({
    enabled: true, missing: ['phone'], push: { enabled: true, missing: ['pushplusToken'] },
  }, t), /smsMissingPhone.*smsPushToken/)
  const smsDisabled = alerts({
    ready: false,
    smsReady: false,
    missing: ['phone'],
    sms: { enabled: false, configured: true, ready: false },
    push: { ...push(), enabled: false, ready: false, missing: ['pushplusToken'] },
  })
  assert.equal(smsMissingText(smsDisabled, t), '')
  assert.equal(smsSummaryText(smsDisabled, t, 'zh-CN'), 'smsNoChannels')

  const okPush = smsDeliveryText(alerts({
    lastDelivery: { at: 1800000000000, ok: true, errorCode: undefined, channel: 'wechat' },
  }), t, 'zh-CN')
  assert.match(okPush, /^pushLastOk/)
  assert.match(okPush, /pushWechatSummary/)
  const failedPush = smsDeliveryText(alerts({
    lastDelivery: { at: 1800000000000, ok: false, errorCode: 'pushplus_903', channel: 'qq' },
  }), t, 'zh-CN')
  assert.match(failedPush, /^pushLastFailed/)
  assert.match(failedPush, /pushQqSummary/)
  assert.match(failedPush, /pushplus_903/)
  assert.match(smsDeliveryText(alerts({
    lastDelivery: { at: 1800000000000, ok: false, errorCode: 'aliyun_10' },
  }), t, 'zh-CN'), /^smsLastFailed/)
  assert.equal(smsErrorText({ errorCode: 'invalid_request' }, t), 'invalidRequestMissingRecipient')
  assert.match(smsErrorText({ errorCode: 'pushplus_903' }, t), /pushProviderRejected.*903/)
  assert.match(smsErrorText({ errorCode: 'timeout' }, t), /^smsTimeout/)
  assert.equal(smsErrorText({ errorCode: 'smtp_protocol' }, t), 'emailProtocolError')
  assert.equal(smsErrorText({ errorCode: 'smtp_rejected' }, t), 'emailMessageRejected')
  assert.equal(nextSmtpEncryptionState({ smtpEncryption: 'ssl', smtpPort: '465' }, 'starttls').smtpPort, '587')
  assert.equal(nextSmtpEncryptionState({ smtpEncryption: 'starttls', smtpPort: '587' }, 'ssl').smtpPort, '465')
  assert.equal(nextSmtpEncryptionState({ smtpEncryption: 'ssl', smtpPort: '2525' }, 'starttls').smtpPort, '2525')
})

test('transient refresh failures keep the last good reading; auth and schema errors do not', async () => {
  const client = await getClientExports()
  const { applySnapshotResult, isRetryableSnapshot } = client.__test
  const previousSnapshot = {
    status: 'ok',
    kind: 'deepseek',
    provider: 'deepseek-official',
    selection: { model: 'deepseek-flash' },
    balances: [{ amount: '10.00', currency: 'CNY' }],
  }
  const previous = {
    sessionKey: 'session-1',
    snapshot: previousSnapshot,
    loading: false,
    refreshing: false,
    error: null,
  }
  const errorSnapshot = (errorCode, extra = {}) => ({
    status: 'error',
    errorCode,
    kind: 'deepseek',
    provider: 'deepseek-official',
    selection: { model: 'deepseek-flash' },
    ...extra,
  })

  for (const errorCode of ['network', 'timeout', 'provider_unavailable', 'service_unavailable', 'backend', 'internal_error']) {
    const incoming = errorSnapshot(errorCode)
    assert.equal(isRetryableSnapshot(incoming), true, errorCode)
    const next = applySnapshotResult(previous, 'session-1', incoming)
    assert.equal(next.snapshot, previousSnapshot, `keeps last reading for ${errorCode}`)
    assert.equal(next.error, errorCode)
    assert.equal(next.refreshing, false)
  }
  assert.equal(isRetryableSnapshot(errorSnapshot('http_error', { httpStatus: 503 })), true)
  assert.equal(isRetryableSnapshot(errorSnapshot('http_error', { httpStatus: 404 })), false)
  for (const errorCode of ['auth_expired', 'forbidden', 'rate_limited', 'invalid_response', 'no_credentials', 'provider_unsupported']) {
    const incoming = errorSnapshot(errorCode)
    assert.equal(isRetryableSnapshot(incoming), false, errorCode)
    const next = applySnapshotResult(previous, 'session-1', incoming)
    assert.notEqual(next.snapshot, previousSnapshot, `replaces last reading for ${errorCode}`)
    assert.equal(next.snapshot.status, 'error')
    assert.equal(next.error, null)
  }

  const switched = applySnapshotResult(previous, 'session-1', {
    ...errorSnapshot('network'),
    selection: { model: 'deepseek-v4-pro' },
  })
  assert.equal(switched.snapshot.status, 'error', 'a different model must not show the previous model balance')
  const otherSession = applySnapshotResult(previous, 'session-2', errorSnapshot('network'))
  assert.equal(otherSession.snapshot.status, 'error', 'a different session must not reuse the old balance')

  const fresh = { status: 'ok', kind: 'deepseek', provider: 'deepseek-official', selection: { model: 'deepseek-flash' }, balances: [] }
  const recovered = applySnapshotResult({ ...previous, error: 'network' }, 'session-1', fresh)
  assert.equal(recovered.snapshot, fresh)
  assert.equal(recovered.error, null)
})

test('local host route mounts on webServer with required auth and returns sanitized snapshots', async () => {
  const pkg = await readJson('package.json')
  assert.equal(name, pkg.name)
  assert.deepEqual(inject, ['webServer', 'credentials', 'sessions', 'agentDefaultModel'])
  assert.equal(API_PATH, '/_dsh/balance-radar/api/snapshot')

  const routes = []
  const observedClientMeta = []
  const credentialStore = new Map()
  const services = {
    credentials: {
      async resolve(ref) {
        return credentialStore.has(ref) ? { value: credentialStore.get(ref), source: 'stored' } : undefined
      },
      async set(ref, value) { credentialStore.set(ref, value) },
      async readRecord() { return undefined },
    },
    sessions: { get() { return undefined } },
    agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek-official', model: 'deepseek-flash' }) },
    deepseekAccount: {
      async getBalance(clientMeta) {
        observedClientMeta.push(clientMeta)
        return {
          status: 'ready',
          value: [{ currency: 'CNY', balance: '99.22' }],
          bonusWallets: [{ currency: 'CNY', balance: '0.00' }],
        }
      },
    },
  }
  const warnings = []
  const ctx = {
    get(serviceName) { return services[serviceName] },
    webServer: {
      register(route) {
        routes.push(route)
        return () => { route.disposed = true }
      },
    },
    logger: { warn: (...args) => warnings.push(args) },
    effect(fn) { return fn() },
  }
  apply(ctx)
  assert.equal(routes.length, 2)
  const snapshotRoute = routes.find((route) => route.path === API_PATH)
  const alertsRoute = routes.find((route) => route.path === ALERTS_API_PATH)
  assert.ok(snapshotRoute)
  assert.ok(alertsRoute)
  for (const route of routes) {
    assert.equal(route.kind, 'exact')
    assert.equal(route.auth, 'required')
  }
  assert.equal(typeof snapshotRoute.resource, 'function')
  assert.equal(typeof alertsRoute.handler, 'function')
  assert.equal(alertsRoute.resource, undefined, 'alerts must use a raw handler because DSH resource routes reject POST')

  const meta = encodeURIComponent(JSON.stringify({
    version: '0.3.0-rc.5',
    locale: 'zh-CN',
    timezoneOffsetSeconds: 28800,
    authorization: 'must be discarded',
  }))
  const response = await snapshotRoute.resource(new Request(`http://127.0.0.1:26869${API_PATH}?sessionId=s1&meta=${meta}`))
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /application\/json/)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  const body = await response.json()
  assert.equal(body.status, 'ok')
  assert.equal(body.kind, 'deepseek')
  assert.equal(body.provider, 'deepseek-official')
  assert.equal(body.selection.sessionId, 's1')
  assert.equal(body.selection.source, 'default')
  assert.equal(body.balances[0].amount, '99.22')
  assert.equal(body.windows.length, 0)
  assert.equal(body.alerts.configured, false)
  assert.equal(body.alerts.ready, false)
  assert.equal(body.alerts.phoneMasked, null)
  assert.ok(body.alerts.missing.includes('phone'))
  assert.deepEqual(body.alerts.push, {
    enabled: false, configured: false, ready: false, channel: 'wechat', missing: ['pushplusToken'],
  })
  assert.deepEqual(observedClientMeta, [{ version: '0.3.0-rc.5', locale: 'zh-CN', timezoneOffsetSeconds: 28800 }])
  assert.equal(JSON.stringify(body).includes('must be discarded'), false)
  assert.equal(warnings.length, 0)

  const alertsResponse = await invokeAlertHandler(alertsRoute)
  assert.equal(alertsResponse.status, 200)
  assert.equal(alertsResponse.headers['cache-control'], 'no-store')
  assert.equal(alertsResponse.body.configured, false)

  // Regression: v0.4.0 used a resource route for these POSTs. DSH rejects
  // non-GET/HEAD resource requests with an empty 405 before plugin code runs,
  // which the browser previously surfaced as the generic "backend" error.
  const invalidJson = await invokeAlertHandler(alertsRoute, { method: 'POST', body: '{' })
  assert.equal(invalidJson.status, 400)
  assert.deepEqual(invalidJson.body, { ok: false, errorCode: 'invalid_request' })
  const badMethod = await invokeAlertHandler(alertsRoute, { method: 'PUT', body: '{}' })
  assert.equal(badMethod.status, 405)
  assert.equal(badMethod.headers.allow, 'GET, HEAD, POST')
  assert.deepEqual(badMethod.body, { ok: false, errorCode: 'method_not_allowed' })
  const oversized = await invokeAlertHandler(alertsRoute, { method: 'POST', body: 'x'.repeat(32_769) })
  assert.equal(oversized.status, 413)
  assert.deepEqual(oversized.body, { ok: false, errorCode: 'payload_too_large' })
  const invalidAction = await invokeAlertHandler(alertsRoute, { method: 'POST', body: JSON.stringify({ action: 'other' }) })
  assert.equal(invalidAction.status, 400)
  assert.deepEqual(invalidAction.body, { ok: false, errorCode: 'invalid_request' })

  // A valid save must pass through the actual Node handler, persist through
  // the credentials mock, and return a sanitised status to the browser.
  const smtpSecret = 'authorization-code-for-test'
  const saveResponse = await invokeAlertHandler(alertsRoute, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      action: 'save',
      settings: {
        emailEnabled: true,
        emailTo: 'doctoral.student@qq.com',
        smtpHost: 'smtp.qq.com',
        smtpPort: 465,
        smtpEncryption: 'ssl',
        smtpUser: 'Sender@qq.com',
        smtpPassword: smtpSecret,
      },
    }),
  })
  assert.equal(saveResponse.status, 200)
  assert.equal(saveResponse.body.ok, true)
  assert.equal(saveResponse.body.alerts.email.ready, true)
  assert.equal(saveResponse.text.includes(smtpSecret), false)
  assert.equal(saveResponse.headers['cache-control'], 'no-store')
  const alertsAfterSave = await invokeAlertHandler(alertsRoute)
  assert.equal(alertsAfterSave.body.email.ready, true)
  assert.equal(alertsAfterSave.body.email.configured, true)
  assert.equal(alertsAfterSave.body.email.addressMasked, 'doc***@qq.com')
})
