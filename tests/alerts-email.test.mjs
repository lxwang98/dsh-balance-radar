import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  ALERT_RETRY_MS,
  EMAIL_FIELDS,
  PUSHPLUS_ENDPOINT,
  SMS_SETTINGS_REF,
  buildEmailMessage,
  createAlertService,
  missingEmailFields,
  normalizeStoredConfig,
} from '../lib/alerts.js'

const NOW = 1_800_000_000_000
const EMAIL = {
  emailTo: 'doctoral.student@qq.com',
  smtpHost: 'smtp.qq.com',
  smtpPort: 465,
  smtpEncryption: 'ssl',
  smtpUser: 'Sender@QQ.COM',
  smtpPassword: 'authorization-code-for-test',
}

function snapshot(amount, currency = 'CNY', kind = 'deepseek', status = 'ok') {
  return { status, kind, balances: [{ currency, amount }] }
}

function memoryCredentials() {
  const refs = new Map()
  return {
    async resolve(ref) {
      if (!refs.has(ref)) return undefined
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

function pushReply() {
  return {
    status: 200,
    ok: true,
    async text() {
      return JSON.stringify({ code: 200, msg: '请求成功', data: 'push-test-id' })
    },
  }
}

async function fixture(t, { sendEmail, fetchImpl, now = () => NOW } = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'dsh-balance-email-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const credentials = memoryCredentials()
  const service = createAlertService({
    credentials,
    stateFile: path.join(directory, 'alerts-state.json'),
    now,
    timeoutMs: 5000,
    fetchImpl,
    sendEmail,
  })
  return { directory, credentials, service }
}

test('email settings are validated, stored privately, and exposed only as masked status', async (t) => {
  const sent = []
  const { service, credentials } = await fixture(t, {
    sendEmail: async (options) => { sent.push(options); return { ok: true } },
  })
  let result = await service.saveSettings(EMAIL)
  assert.equal(result.ok, true)
  assert.equal(result.alerts.ready, true)
  assert.equal(result.alerts.provider, 'email')
  assert.equal(result.alerts.emailReady, true)
  assert.equal(result.alerts.configured, true)
  assert.equal(result.alerts.sms.ready, false)
  assert.equal(result.alerts.push.ready, false)
  assert.deepEqual(result.alerts.email, {
    enabled: true,
    configured: true,
    ready: true,
    addressMasked: 'doc***@qq.com',
    userMasked: 'Sen***@qq.com',
    host: 'smtp.qq.com',
    port: 465,
    encryption: 'ssl',
    missing: [],
  })
  const publicJson = JSON.stringify(result.alerts)
  assert.equal(publicJson.includes('doctoral.student@qq.com'), false)
  assert.equal(publicJson.includes('Sender@qq.com'), false)
  assert.equal(publicJson.includes('authorization-code-for-test'), false)
  const stored = JSON.parse(credentials.peek(SMS_SETTINGS_REF))
  assert.equal(stored.smtpUser, 'Sender@qq.com')
  assert.equal(stored.smtpPassword, 'authorization-code-for-test')
  assert.equal(stored.emailEnabled, true)

  // Redacted status is not proof of a successful delivery.
  assert.equal(sent.length, 0)
  assert.equal(result.alerts.lastDelivery, null)

  result = await service.saveSettings({ emailEnabled: false })
  assert.equal(result.ok, true)
  assert.equal(result.alerts.email.enabled, false)
  assert.equal(result.alerts.email.ready, false)
  assert.equal(result.alerts.email.configured, true)
  assert.equal(result.alerts.configured, true, 'saved email config must keep the setup dialog from reopening')
  assert.equal(result.alerts.ready, false)
  assert.deepEqual(await service.sendTest('email'), { ok: false, errorCode: 'config_incomplete' })
  assert.equal(sent.length, 0)
})

test('SMTP email requires every connection field and accepts large university-style settings', async (t) => {
  const { service } = await fixture(t, { sendEmail: async () => ({ ok: true }) })
  let result = await service.saveSettings({ emailEnabled: true, emailTo: EMAIL.emailTo, smtpHost: EMAIL.smtpHost })
  assert.deepEqual(result, { ok: false, errorCode: 'config_incomplete' })

  result = await service.saveSettings({ emailEnabled: true, ...EMAIL, emailTo: 'not-an-email' })
  assert.deepEqual(result, { ok: false, errorCode: 'invalid_field' })

  result = await service.saveSettings(EMAIL)
  assert.equal(result.ok, true)
  result = await service.saveSettings({ smtpHost: '', smtpPassword: '' })
  assert.equal(result.ok, true, 'blank edits preserve the saved SMTP fields')
  assert.equal(result.alerts.email.ready, true)
  assert.equal(result.alerts.email.host, 'smtp.qq.com')
  assert.equal(missingEmailFields(JSON.parse(JSON.stringify({ ...EMAIL, smtpUser: '' }))).includes('smtpUser'), true)
  assert.deepEqual(EMAIL_FIELDS, ['emailTo', 'smtpHost', 'smtpUser', 'smtpPassword'])

  const parsed = normalizeStoredConfig({ ...EMAIL, smtpPort: '587', smtpEncryption: 'starttls', emailEnabled: true })
  assert.equal(parsed.smtpPort, 587)
  assert.equal(parsed.smtpEncryption, 'starttls')
  assert.equal(parsed.smtpUser, 'Sender@qq.com')
  assert.equal(normalizeStoredConfig({ ...EMAIL, smtpEncryption: 'none' }), null)
})

test('email-only alerts send once per low crossing, use CNY defaults and re-arm after recovery', async (t) => {
  const sent = []
  let now = NOW
  const { service, directory } = await fixture(t, {
    now: () => now,
    sendEmail: async (options) => { sent.push(options); return { ok: true } },
  })
  assert.equal((await service.saveSettings(EMAIL)).ok, true)

  let result = await service.observe(snapshot('4.99'))
  assert.deepEqual(result, { observed: true, delivered: true })
  assert.equal(sent.length, 1)
  assert.equal(sent[0].host, 'smtp.qq.com')
  assert.equal(sent[0].port, 465)
  assert.equal(sent[0].encryption, 'ssl')
  assert.equal(sent[0].user, 'Sender@qq.com')
  assert.equal(sent[0].password, 'authorization-code-for-test')
  assert.equal(sent[0].from, 'Sender@qq.com')
  assert.equal(sent[0].to, 'doctoral.student@qq.com')
  assert.match(sent[0].subject, /DeepSeek/)
  assert.match(sent[0].subject, /CNY 4\.99/)
  assert.match(sent[0].subject, /CNY 5\.00/)
  assert.match(sent[0].text, /低于你设置的提醒阈值/)
  assert.equal(sent[0].timeoutMs, 5000)
  let status = await service.getStatus()
  assert.deepEqual(status.lastDelivery, {
    at: NOW, ok: true, reason: 'alert', kind: 'deepseek', currency: 'CNY', amount: '4.99', channel: 'email',
  })
  assert.equal(JSON.stringify(status).includes('authorization-code-for-test'), false)

  result = await service.observe(snapshot('4.00'))
  assert.equal(result.delivered, false)
  assert.equal(sent.length, 1, 'the same low crossing must not resend')
  result = await service.observe(snapshot('5.00'))
  assert.equal(result.delivered, false)
  result = await service.observe(snapshot('4.98'))
  assert.equal(result.delivered, true)
  assert.equal(sent.length, 2, 'recovery re-arms the email alert')
  assert.ok(directory)
})

test('failed email delivery is sanitised, retried after the window, and sends a test email through the same config', async (t) => {
  let now = NOW
  let attempts = 0
  const sent = []
  const { service } = await fixture(t, {
    now: () => now,
    sendEmail: async (options) => {
      sent.push(options)
      attempts += 1
      return attempts === 1 ? { ok: false, errorCode: 'smtp_auth' } : { ok: true }
    },
  })
  assert.equal((await service.saveSettings(EMAIL)).ok, true)

  let result = await service.observe(snapshot('3.20'))
  assert.equal(result.delivered, false)
  assert.equal(sent.length, 1)
  let status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, false)
  assert.equal(status.lastDelivery.channel, 'email')
  assert.equal(status.lastDelivery.errorCode, 'smtp_auth')
  assert.equal(status.lastDelivery.amount, '3.20')

  now += ALERT_RETRY_MS - 1
  await service.observe(snapshot('3.10'))
  assert.equal(sent.length, 1, 'email retry is throttled per channel')
  now += 2
  result = await service.observe(snapshot('3.10'))
  assert.equal(result.delivered, true)
  assert.equal(sent.length, 2)
  status = await service.getStatus()
  assert.equal(status.lastDelivery.ok, true)
  assert.equal(status.lastDelivery.errorCode, undefined)

  result = await service.sendTest('email')
  assert.equal(result.ok, true)
  assert.equal(result.alerts.lastDelivery.reason, 'test')
  assert.equal(result.alerts.lastDelivery.channel, 'email')
  assert.match(sent.at(-1).subject, /测试邮件/)
  assert.match(sent.at(-1).text, /收到此邮件/)
  assert.equal(JSON.stringify(result).includes('authorization-code-for-test'), false)
})

test('email, PushPlus and SMS dispatch independently; disabling email leaves PushPlus working', async (t) => {
  const sent = []
  let pushCalls = 0
  const fetchImpl = async (url) => {
    assert.equal(url, PUSHPLUS_ENDPOINT)
    pushCalls += 1
    return pushReply()
  }
  const { service, credentials } = await fixture(t, {
    sendEmail: async (options) => { sent.push(options); return { ok: true } },
    fetchImpl,
  })
  let saved = await service.saveSettings({
    ...EMAIL,
    phone: '13800138000',
    accessKeyId: 'test-access-key-id',
    accessKeySecret: 'test-access-key-secret',
    signName: '余额雷达',
    templateCode: 'SMS_TEST_001',
    pushEnabled: true,
    pushplusToken: 'valid-token',
    pushChannel: 'wechat',
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.alerts.email.ready, true)
  assert.equal(saved.alerts.smsReady, true)
  assert.equal(saved.alerts.push.ready, true)
  assert.equal(saved.alerts.provider, 'email')
  assert.equal(saved.alerts.emailReady, true)

  const first = await service.observe(snapshot('2.50'))
  assert.equal(first.delivered, true)
  assert.equal(sent.length, 1)
  assert.equal(pushCalls, 1)
  assert.equal(JSON.parse(credentials.peek(SMS_SETTINGS_REF)).smtpPassword, 'authorization-code-for-test')
  let status = await service.getStatus()
  assert.equal(status.email.ready, true)
  assert.equal(status.email.addressMasked, 'doc***@qq.com')
  assert.equal(status.email.userMasked, 'Sen***@qq.com')

  saved = await service.saveSettings({ emailEnabled: false, smsEnabled: false })
  assert.equal(saved.ok, true)
  assert.equal(saved.alerts.email.ready, false)
  assert.equal(saved.alerts.sms.ready, false)
  assert.equal(saved.alerts.push.ready, true)
  assert.equal(saved.alerts.provider, 'pushplus')
  await service.observe(snapshot('2.40'))
  assert.equal(sent.length, 1, 'a disabled email channel must not send')
  assert.equal(pushCalls, 1, 'PushPlus keeps its own already-alerted crossing state')
})

test('email message builders cover low-balance and test text without HTML', () => {
  const alert = buildEmailMessage({
    provider: 'Claude', currency: 'USD', balance: '4.50', threshold: '5.00',
  })
  assert.match(alert.subject, /Claude.*USD 4\.50.*USD 5\.00/)
  assert.match(alert.text, /4\.50/)
  assert.equal(alert.text.includes('<'), false)
  const sample = buildEmailMessage({ provider: '余额雷达', currency: 'CNY', balance: '4.99', threshold: '5.00' }, 'test')
  assert.match(sample.subject, /测试邮件/)
  assert.match(sample.text, /收到此邮件/)
})
