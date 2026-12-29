import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  ALERT_RETRY_MS,
  ALIYUN_SMS_ENDPOINT,
  PUSHPLUS_ENDPOINT,
  SMS_SETTINGS_REF,
  alertTemplateParams,
  buildAliyunSmsRequest,
  buildPushPlusMessage,
  createAlertService,
  findLowBalances,
  maskPhone,
  normalizePhone,
  normalizeStoredConfig,
  normalizeThreshold,
  observedCashBalances,
  signAliyunRpc,
} from '../lib/alerts.js'

const NOW = 1_800_000_000_000
const PHONE = '13800138000'
const CREDENTIALS = {
  accessKeyId: 'test-access-key-id',
  accessKeySecret: 'test-access-key-secret',
  signName: '余额雷达',
  templateCode: 'SMS_TEST_001',
}

function snapshot(amount, currency = 'CNY', kind = 'deepseek', status = 'ok') {
  return { status, kind, balances: [{ currency, amount }] }
}

function memoryCredentials() {
  const refs = new Map()
  return {
    async resolve(ref) {
      if (!refs.has(ref)) return undefined
      // This is the real DSH credentials contract: { value, source }.
      return { value: refs.get(ref), source: 'stored' }
    },
    async set(ref, value) {
      refs.set(ref, value)
    },
    peek(ref) {
      return refs.get(ref)
    },
  }
}

function reply(code = 'OK', status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return JSON.stringify({ Code: code, RequestId: 'test-request-id' })
    },
  }
}

function pushReply(payload = { code: 200, msg: '请求成功', data: 'push-test-id' }, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return JSON.stringify(payload)
    },
  }
}

async function fixture(t, { fetchImpl, now = () => NOW } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsh-balance-alerts-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const credentials = memoryCredentials()
  const stateFile = path.join(directory, 'alerts-state.json')
  const service = createAlertService({
    credentials,
    stateFile,
    now,
    timeoutMs: 500,
    fetchImpl,
  })
  return { directory, credentials, stateFile, service }
}

async function configure(service, extra = {}) {
  const result = await service.saveSettings({ phone: PHONE, ...CREDENTIALS, ...extra })
  assert.equal(result.ok, true)
  assert.equal(result.alerts.ready, true)
  return result.alerts
}

test('phone, threshold and balance helpers canonicalise without floating-point surprises', () => {
  assert.equal(normalizePhone('+86 138-0013-8000'), PHONE)
  assert.equal(normalizePhone('008613800138000'), PHONE)
  assert.equal(normalizePhone('8613800138000'), PHONE)
  assert.equal(normalizePhone('12800138000'), null)
  assert.equal(maskPhone(PHONE), '138******00')
  assert.equal(normalizeThreshold(5), '5.00')
  assert.equal(normalizeThreshold(' 4.9 '), '4.90')
  for (const bad of ['0', '-1', '5.999', 'abc', '1000001', null, {}]) {
    assert.equal(normalizeThreshold(bad), null, String(bad))
  }

  assert.deepEqual(observedCashBalances(snapshot('9.99')), [{ currency: 'CNY', amount: '9.99', numeric: 9.99 }])
  assert.equal(findLowBalances(snapshot('4.99'), '5.00')[0].amount, '4.99')
  assert.deepEqual(findLowBalances(snapshot('5.00'), '5.00'), [])
  assert.deepEqual(findLowBalances(snapshot('0.01', 'CNY', 'deepseek', 'error'), '5.00'), [])
  const mixed = {
    status: 'ok',
    kind: 'deepseek',
    balances: [
      { currency: 'cny', amount: '9.00' },
      { currency: 'CNY', amount: '4.50' },
      { currency: 'USD', amount: '4.00' },
      { currency: 'CNY', amount: 'not-a-number' },
    ],
  }
  assert.deepEqual(observedCashBalances(mixed), [
    { currency: 'CNY', amount: '4.50', numeric: 4.5 },
    { currency: 'USD', amount: '4.00', numeric: 4 },
  ])
  assert.deepEqual(findLowBalances(mixed, '5').map((item) => item.currency), ['CNY', 'USD'])
  assert.deepEqual(alertTemplateParams({ kind: 'deepseek', amount: '4.5', currency: 'CNY', threshold: '5.00' }), {
    provider: 'DeepSeek', balance: '4.50', currency: 'CNY', threshold: '5.00',
  })
})

test('Aliyun SendSms request is signed over canonical sorted parameters', () => {
  const built = buildAliyunSmsRequest({
    ...CREDENTIALS,
    phone: PHONE,
    templateParam: { provider: 'DeepSeek', balance: '4.50', currency: 'CNY', threshold: '5.00' },
    timestamp: '2026-12-29T10:00:00Z',
    nonce: 'fixed-test-nonce',
  })
  const url = new URL(built.url)
  assert.equal(url.origin + url.pathname, 'https://dysmsapi.aliyuncs.com/')
  assert.equal(url.searchParams.get('Action'), 'SendSms')
  assert.equal(url.searchParams.get('PhoneNumbers'), PHONE)
  assert.equal(url.searchParams.get('TemplateCode'), 'SMS_TEST_001')
  assert.equal(url.searchParams.get('SignatureMethod'), 'HMAC-SHA1')
  assert.equal(url.searchParams.get('SignatureVersion'), '1.0')
  assert.equal(url.searchParams.get('Signature'), built.signature)
  assert.match(built.signature, /^[A-Za-z0-9+/]+=*$/)
  const params = Object.fromEntries([...url.searchParams].filter(([key]) => key !== 'Signature'))
  assert.equal(signAliyunRpc('GET', params, CREDENTIALS.accessKeySecret), built.signature)
  assert.deepEqual(JSON.parse(url.searchParams.get('TemplateParam')), {
    provider: 'DeepSeek', balance: '4.50', currency: 'CNY', threshold: '5.00',
  })
  assert.equal(built.url.includes(CREDENTIALS.accessKeySecret), false)
  const altered = signAliyunRpc('GET', { ...params, PhoneNumbers: '13900139000' }, CREDENTIALS.accessKeySecret)
  assert.notEqual(altered, built.signature)
})

test('SMS settings are validated, stored in the credential reference and only exposed in masked form', async (t) => {
  const { service, credentials } = await fixture(t)
  const initial = await service.getStatus()
  assert.equal(initial.configured, false)
  assert.equal(initial.ready, false)
  assert.equal(initial.enabled, false)
  assert.equal(initial.threshold, '5.00')
  assert.equal(initial.phoneMasked, null)
  assert.deepEqual(initial.missing, ['phone', 'accessKeyId', 'accessKeySecret', 'signName', 'templateCode'])
  assert.deepEqual(await service.saveSettings({ phone: '123' }), { ok: false, errorCode: 'invalid_phone' })
  assert.deepEqual(await service.saveSettings({ phone: PHONE, threshold: '0' }), { ok: false, errorCode: 'invalid_threshold' })
  assert.deepEqual(await service.saveSettings({ phone: PHONE, accessKeyId: 'x'.repeat(129) }), { ok: false, errorCode: 'invalid_field' })

  let result = await service.saveSettings({ phone: '+86 138-0013-8000', threshold: '5' })
  assert.equal(result.ok, true)
  assert.equal(result.alerts.configured, true)
  assert.equal(result.alerts.phoneMasked, '138******00')
  assert.equal(result.alerts.ready, false)
  assert.equal(result.alerts.enabled, true)
  assert.deepEqual(result.alerts.missing, ['accessKeyId', 'accessKeySecret', 'signName', 'templateCode'])
  assert.equal(JSON.stringify(result.alerts).includes(PHONE), false)
  let stored = JSON.parse(credentials.peek(SMS_SETTINGS_REF))
  assert.equal(stored.phone, PHONE)
  assert.equal(stored.threshold, '5.00')
  assert.equal((await service.readConfig()).phone, PHONE)

  result = await service.saveSettings(CREDENTIALS)
  assert.equal(result.ok, true)
  assert.equal(result.alerts.ready, true)
  assert.deepEqual(result.alerts.missing, [])
  assert.equal(result.alerts.phoneMasked, '138******00')
  assert.equal(JSON.stringify(result.alerts).includes('test-access-key-secret'), false)
  stored = JSON.parse(credentials.peek(SMS_SETTINGS_REF))
  assert.equal(stored.accessKeyId, CREDENTIALS.accessKeyId)
  assert.equal(stored.accessKeySecret, CREDENTIALS.accessKeySecret)
  assert.equal(stored.signName, CREDENTIALS.signName)

  result = await service.saveSettings({ threshold: '8', accessKeyId: '' })
  assert.equal(result.alerts.ready, true)
  assert.equal(result.alerts.threshold, '8.00')
  assert.equal(JSON.parse(credentials.peek(SMS_SETTINGS_REF)).accessKeySecret, CREDENTIALS.accessKeySecret)

  result = await service.saveSettings({ enabled: false })
  assert.equal(result.alerts.enabled, false)
  assert.equal(result.alerts.ready, false)
  assert.deepEqual(await service.sendTest(), { ok: false, errorCode: 'disabled' })
})

test('a low balance sends once, recovers above the threshold and can alert again', async (t) => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return reply()
  }
  const { service, stateFile, credentials } = await fixture(t, { fetchImpl })
  await configure(service)

  let result = await service.observe(snapshot('4.99'))
  assert.deepEqual(result, { observed: true, delivered: true })
  assert.equal(calls.length, 1)
  const url = new URL(calls[0].url)
  assert.equal(url.searchParams.get('PhoneNumbers'), PHONE)
  assert.equal(JSON.parse(url.searchParams.get('TemplateParam')).balance, '4.99')
  assert.equal(url.searchParams.get('TemplateParam').includes(PHONE), false)

  let status = await service.getStatus()
  assert.deepEqual(status.lastDelivery, {
    at: NOW, ok: true, reason: 'alert', kind: 'deepseek', currency: 'CNY', amount: '4.99',
  })
  const savedState = await readFile(stateFile, 'utf8')
  for (const secret of [PHONE, CREDENTIALS.accessKeyId, CREDENTIALS.accessKeySecret]) {
    assert.equal(savedState.includes(secret), false)
  }
  assert.equal(credentials.peek(SMS_SETTINGS_REF).includes(PHONE), true)
  assert.equal(JSON.stringify(status).includes(PHONE), false)
  assert.equal(JSON.stringify(status).includes(CREDENTIALS.accessKeySecret), false)

  result = await service.observe(snapshot('4.00'))
  assert.equal(result.delivered, false, 'still below threshold must not send another SMS')
  assert.equal(calls.length, 1)

  result = await service.observe(snapshot('5.00'))
  assert.equal(result.delivered, false, 'equal to the threshold is not below it and clears the crossing')
  assert.equal(calls.length, 1)
  result = await service.observe(snapshot('4.98'))
  assert.equal(result.delivered, true)
  assert.equal(calls.length, 2)

  await configure(service, { threshold: '3.00' })
  result = await service.observe(snapshot('4.99'))
  assert.equal(result.delivered, false)
  assert.equal(calls.length, 2)
})

test('a rejected Aliyun call records a sanitised error and waits before retrying', async (t) => {
  let now = NOW
  let attempt = 0
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    attempt += 1
    return attempt === 1 ? reply('isv.BUSINESS_LIMIT_CONTROL') : reply()
  }
  const { service } = await fixture(t, { fetchImpl, now: () => now })
  await configure(service)

  let result = await service.observe(snapshot('3.20'))
  assert.equal(result.delivered, false)
  assert.equal(calls.length, 1)
  let status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, false)
  assert.equal(status.lastDelivery.errorCode, 'aliyun_isv.BUSINESS_LIMIT_CONTROL')
  assert.equal(status.lastDelivery.amount, '3.20')

  now += ALERT_RETRY_MS - 1
  result = await service.observe(snapshot('3.10'))
  assert.equal(result.delivered, false)
  assert.equal(calls.length, 1, 'retry is throttled')
  now += 2
  result = await service.observe(snapshot('3.10'))
  assert.equal(result.delivered, true)
  assert.equal(calls.length, 2)
  status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, true)
  assert.equal(status.lastDelivery.errorCode, undefined)
  result = await service.observe(snapshot('3.10'))
  assert.equal(result.delivered, false)
  assert.equal(calls.length, 2)
})

test('a test SMS uses the saved configuration and reports a safe delivery status', async (t) => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(url)
    return reply()
  }
  const { service } = await fixture(t, { fetchImpl })
  assert.deepEqual(await service.sendTest(), { ok: false, errorCode: 'config_incomplete' })
  assert.equal(calls.length, 0)
  await configure(service)
  const result = await service.sendTest()
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  const url = new URL(calls[0])
  assert.equal(JSON.parse(url.searchParams.get('TemplateParam')).provider, '余额雷达')
  assert.equal(result.alerts.lastDelivery.reason, 'test')
  assert.equal(result.alerts.lastDelivery.ok, true)
  assert.equal(JSON.stringify(result.alerts).includes(PHONE), false)

  const missingCredentials = createAlertService({ stateFile: path.join(os.tmpdir(), 'unused-balance-radar-test.json') })
  assert.equal((await missingCredentials.getStatus()).configured, false)
  assert.deepEqual(await missingCredentials.saveSettings({ phone: PHONE }), { ok: false, errorCode: 'unavailable' })
  assert.equal(normalizeStoredConfig('not an object'), null)
})

test('PushPlus-only settings are validated, stored safely and can be tested without Aliyun credentials', async (t) => {
  const token = 'a'.repeat(32)
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return pushReply()
  }
  const { service, credentials } = await fixture(t, { fetchImpl })

  assert.deepEqual(await service.saveSettings({ pushEnabled: true, pushplusToken: 'not valid!' }), { ok: false, errorCode: 'invalid_field' })
  assert.deepEqual(await service.saveSettings({ pushEnabled: true, pushplusToken: token, pushChannel: 'telegram' }), { ok: false, errorCode: 'invalid_field' })

  let result = await service.saveSettings({
    pushEnabled: true, pushplusToken: token, pushChannel: 'wechat', threshold: '5',
  })
  assert.equal(result.ok, true)
  assert.equal(result.alerts.configured, true)
  assert.equal(result.alerts.enabled, true)
  assert.equal(result.alerts.ready, true)
  assert.equal(result.alerts.smsReady, false)
  assert.equal(result.alerts.phoneMasked, null)
  assert.deepEqual(result.alerts.push, { enabled: true, configured: true, ready: true, channel: 'wechat', missing: [] })
  assert.equal(JSON.stringify(result.alerts).includes(token), false)
  const stored = JSON.parse(credentials.peek(SMS_SETTINGS_REF))
  assert.equal(stored.pushplusToken, token)
  assert.equal(stored.pushEnabled, true)
  assert.equal(stored.phone, '')

  assert.deepEqual(await service.sendTest(), { ok: false, errorCode: 'config_incomplete' })
  assert.deepEqual(await service.sendTest('telegram'), { ok: false, errorCode: 'invalid_request' })
  assert.equal(calls.length, 0)
  result = await service.sendTest('pushplus')
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, PUSHPLUS_ENDPOINT)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json')
  const payload = JSON.parse(calls[0].init.body)
  assert.deepEqual(payload, {
    token,
    title: '余额雷达 · 测试推送',
    content: '这是一条来自余额雷达的测试消息。如果你在微信或 QQ 收到它，说明推送配置成功。',
    channel: 'wechat',
    template: 'txt',
  })
  assert.deepEqual(result.alerts.lastDelivery, { at: NOW, ok: true, reason: 'test', channel: 'wechat' })
  assert.equal(JSON.stringify(result.alerts).includes(token), false)
})

test('PushPlus low-balance messages are plain text, sent once, and re-arm after recovery', async (t) => {
  const token = 'push-token_1234567890-abcdef'
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return pushReply()
  }
  const { service, stateFile, credentials } = await fixture(t, { fetchImpl })
  const configured = await service.saveSettings({ pushEnabled: true, pushplusToken: token, pushChannel: 'qq' })
  assert.equal(configured.ok, true)

  let result = await service.observe(snapshot('4.99'))
  assert.deepEqual(result, { observed: true, delivered: true })
  assert.equal(calls.length, 1)
  const payload = JSON.parse(calls[0].init.body)
  assert.equal(payload.channel, 'qq')
  assert.equal(payload.template, 'txt')
  assert.match(payload.title, /DeepSeek/)
  assert.match(payload.title, /CNY 4\.99/)
  assert.match(payload.title, /CNY 5\.00/)
  assert.match(payload.content, /低于你设置的提醒阈值/)
  assert.equal(calls[0].init.body.includes(token), true, 'token is sent only in the HTTPS request body')

  let status = await service.getStatus()
  assert.deepEqual(status.lastDelivery, {
    at: NOW, ok: true, reason: 'alert', kind: 'deepseek', currency: 'CNY', amount: '4.99', channel: 'qq',
  })
  assert.equal(JSON.stringify(status).includes(token), false)
  const savedState = await readFile(stateFile, 'utf8')
  assert.equal(savedState.includes(token), false)
  assert.equal(savedState.includes('|pushplus'), true)
  assert.equal(savedState.includes('13800138000'), false)

  result = await service.observe(snapshot('4.00'))
  assert.equal(result.delivered, false)
  assert.equal(calls.length, 1, 'the same low crossing is not pushed twice')
  result = await service.observe(snapshot('5.00'))
  assert.equal(result.delivered, false)
  result = await service.observe(snapshot('4.98'))
  assert.equal(result.delivered, true)
  assert.equal(calls.length, 2)
})

test('PushPlus API errors are sanitised and retry waits before a fresh attempt', async (t) => {
  let now = NOW
  let attempt = 0
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    attempt += 1
    return attempt === 1
      ? pushReply({ code: 903, data: '无效的用户token', msg: '用户令牌不正确' })
      : pushReply()
  }
  const { service } = await fixture(t, { fetchImpl, now: () => now })
  await service.saveSettings({ pushEnabled: true, pushplusToken: 'valid-token' })

  let result = await service.observe(snapshot('3.20'))
  assert.equal(result.delivered, false)
  assert.equal(calls.length, 1)
  let status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, false)
  assert.equal(status.lastDelivery.errorCode, 'pushplus_903')
  assert.equal(status.lastDelivery.channel, 'wechat')
  assert.equal(status.lastDelivery.amount, '3.20')
  assert.equal(JSON.stringify(status).includes('用户令牌不正确'), false)

  now += ALERT_RETRY_MS - 1
  await service.observe(snapshot('3.10'))
  assert.equal(calls.length, 1, 'retry is throttled')
  now += 2
  result = await service.observe(snapshot('3.10'))
  assert.equal(result.delivered, true)
  assert.equal(calls.length, 2)
  status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, true)
  assert.equal(status.lastDelivery.errorCode, undefined)
  await service.observe(snapshot('3.10'))
  assert.equal(calls.length, 2)
})

test('SMS and PushPlus can both fire for one low balance and keep independent crossing state', async (t) => {
  const token = 'dual-channel-token'
  const calls = []
  let pushAttempt = 0
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (String(url).startsWith(PUSHPLUS_ENDPOINT)) {
      pushAttempt += 1
      return pushAttempt === 1 ? pushReply({ code: 903, msg: '用户令牌不正确' }) : pushReply()
    }
    return reply()
  }
  let now = NOW
  const { service } = await fixture(t, { fetchImpl, now: () => now })
  const result = await service.saveSettings({
    phone: PHONE, ...CREDENTIALS, pushEnabled: true, pushplusToken: token, pushChannel: 'wechat',
  })
  assert.equal(result.ok, true)
  assert.equal(result.alerts.ready, true)
  assert.equal(result.alerts.smsReady, true)
  assert.equal(result.alerts.push.ready, true)
  assert.equal(result.alerts.provider, 'pushplus')

  const first = await service.observe(snapshot('2.50'))
  assert.equal(first.delivered, true, 'SMS succeeded even though PushPlus failed')
  assert.equal(calls.length, 2)
  assert.equal(calls.filter((call) => call.url.startsWith(ALIYUN_SMS_ENDPOINT)).length, 1)
  assert.equal(calls.filter((call) => call.url === PUSHPLUS_ENDPOINT).length, 1)
  let status = await service.getStatus()
  assert.equal(status.lastDelivery.channel, 'wechat')
  assert.equal(status.lastDelivery.errorCode, 'pushplus_903')

  await service.observe(snapshot('2.50'))
  assert.equal(calls.length, 2, 'neither channel is retried before its own retry window')
  now += ALERT_RETRY_MS + 1
  const second = await service.observe(snapshot('2.50'))
  assert.equal(second.delivered, true)
  assert.equal(calls.length, 3, 'only the failed PushPlus channel retries; SMS remains deduplicated')
  assert.equal(calls[2].url, PUSHPLUS_ENDPOINT)
  status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, true)
  assert.equal(status.lastDelivery.channel, 'wechat')
})

test('Aliyun SMS can be switched off independently and re-armed without touching PushPlus', async (t) => {
  const token = 'channel-toggle-token'
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return String(url) === PUSHPLUS_ENDPOINT ? pushReply() : reply()
  }
  const { service, credentials } = await fixture(t, { fetchImpl })
  let saved = await service.saveSettings({
    phone: PHONE, ...CREDENTIALS, pushEnabled: true, pushplusToken: token, smsEnabled: true,
  })
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.alerts.sms, { enabled: true, configured: true, ready: true })
  assert.equal(saved.alerts.smsReady, true)

  saved = await service.saveSettings({ smsEnabled: false })
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.alerts.sms, { enabled: false, configured: true, ready: false })
  assert.equal(saved.alerts.smsReady, false)
  assert.equal(saved.alerts.push.ready, true)
  assert.equal(saved.alerts.ready, true)
  assert.equal(JSON.parse(credentials.peek(SMS_SETTINGS_REF)).smsEnabled, false)

  await service.observe(snapshot('4.10'))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, PUSHPLUS_ENDPOINT)
  assert.deepEqual(await service.sendTest('aliyun'), { ok: false, errorCode: 'config_incomplete' })

  saved = await service.saveSettings({ smsEnabled: true })
  assert.equal(saved.ok, true)
  assert.equal(saved.alerts.smsReady, true)
  await service.observe(snapshot('4.10'))
  assert.equal(calls.filter((call) => call.url.startsWith(ALIYUN_SMS_ENDPOINT)).length, 1)
  assert.equal(calls.filter((call) => call.url === PUSHPLUS_ENDPOINT).length, 1,
    'the already-alerted PushPlus channel keeps its own deduplication state')
})

test('legacy SMS configs default to enabled and a newly supplied PushPlus token defaults to active', async (t) => {
  const legacy = normalizeStoredConfig({ phone: PHONE, ...CREDENTIALS, enabled: true })
  assert.equal(legacy.smsEnabled, true)
  assert.equal(normalizeStoredConfig({ ...legacy, smsEnabled: false }).smsEnabled, false)
  const { service } = await fixture(t, { fetchImpl: async () => pushReply() })
  const saved = await service.saveSettings({ pushplusToken: 'fresh-token', threshold: '5' })
  assert.equal(saved.ok, true)
  assert.equal(saved.alerts.push.enabled, true)
  assert.equal(saved.alerts.push.ready, true)
  assert.equal(saved.alerts.sms.ready, false)
})

test('PushPlus request failures and message formatting degrade safely', async (t) => {
  const params = { provider: 'DeepSeek', currency: 'CNY', balance: '4.50', threshold: '5.00' }
  const message = buildPushPlusMessage(params)
  assert.match(message.title, /DeepSeek/)
  assert.match(message.content, /4\.50/)
  assert.ok(message.title.length < 128)
  assert.match(buildPushPlusMessage(params, 'test').title, /测试推送/)

  const fetchImpl = async () => pushReply({ code: 500, msg: '服务端错误' }, 500)
  const { service } = await fixture(t, { fetchImpl })
  await service.saveSettings({ pushEnabled: true, pushplusToken: 'valid-token' })
  await service.observe(snapshot('4.50'))
  let status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, false)
  assert.equal(status.lastDelivery.errorCode, 'pushplus_500')

  const throwing = createAlertService({
    credentials: memoryCredentials(),
    stateFile: path.join(os.tmpdir(), 'unused-balance-radar-push.json'),
    fetchImpl: async () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }) },
  })
  await throwing.saveSettings({ pushEnabled: true, pushplusToken: 'valid-token' })
  assert.equal((await throwing.sendTest('pushplus')).errorCode, 'timeout')
})
