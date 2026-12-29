import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  ALERT_RETRY_MS,
  SMS_SETTINGS_REF,
  alertTemplateParams,
  buildAliyunSmsRequest,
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
