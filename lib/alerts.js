/**
 * Low-balance SMS and WeChat / QQ push alerts.
 *
 * Settings (including the Aliyun AccessKey secret, the phone number and the
 * PushPlus token) are kept in DSH's credential store. Only masked, sanitised
 * status is returned to the browser. The delivery state file contains no
 * phone number or secret; it only stores a short hash of the recipient
 * together with crossing state, so a low balance does not create a stream of
 * repeated notifications.
 */

import { createHash, createHmac, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  maskEmailAddress,
  normalizeEmailAddress,
  normalizeSmtpEncryption,
  normalizeSmtpHost,
  normalizeSmtpPassword,
  normalizeSmtpPort,
  normalizeSmtpUser,
  sendSmtpMail,
} from './smtp.js'

export const ALERT_SCHEMA_VERSION = 1
export const SMS_SETTINGS_REF = 'BALANCE_RADAR_SMS_CONFIG'
export const ALIYUN_SMS_ENDPOINT = 'https://dysmsapi.aliyuncs.com/'
export const PUSHPLUS_ENDPOINT = 'https://www.pushplus.plus/send'
export const PUSHPLUS_CHANNELS = ['wechat', 'qq']
export const DEFAULT_ALERT_THRESHOLD = '5.00'
export const DEFAULT_ALERT_MONITOR_MS = 60_000
export const ALERT_RETRY_MS = 10 * 60_000
export const SMS_TIMEOUT_MS = 12_000
export const EMAIL_FIELDS = ['emailTo', 'smtpHost', 'smtpUser', 'smtpPassword']

const CONFIG_FIELDS = ['accessKeyId', 'accessKeySecret', 'signName', 'templateCode']
const ALERT_FIELDS = ['phone', ...CONFIG_FIELDS]
const FIELD_LIMITS = {
  accessKeyId: 128,
  accessKeySecret: 256,
  signName: 64,
  templateCode: 64,
  pushplusToken: 128,
}
const PUSHPLUS_TOKEN_RE = /^[A-Za-z0-9._~-]+$/

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizePhone(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  let text = String(value).trim().replace(/[\s\-()]/g, '')
  if (text.startsWith('00')) text = '+' + text.slice(2)
  if (text.startsWith('+86')) text = text.slice(3)
  else if (text.startsWith('86') && text.length === 13) text = text.slice(2)
  return /^1[3-9]\d{9}$/.test(text) ? text : null
}

export function maskPhone(phone) {
  const normalized = normalizePhone(phone)
  if (!normalized) return null
  return normalized.slice(0, 3) + '******' + normalized.slice(-2)
}

/** Return a canonical two-decimal string, or null if the value is unsafe. */
export function normalizeThreshold(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).trim()
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(text)) return null
  const numeric = Number(text)
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 1_000_000) return null
  return text.includes('.') ? text.split('.')[0] + '.' + (text.split('.')[1] || '').padEnd(2, '0').slice(0, 2) : text + '.00'
}

function cleanField(name, value) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  let text = String(value).trim()
  if (name === 'accessKeySecret') text = String(value)
  if (text.length > FIELD_LIMITS[name]) return null
  return text
}

function cleanPushPlusToken(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return ''
  const text = String(value).trim()
  if (!text) return ''
  if (text.length > FIELD_LIMITS.pushplusToken || !PUSHPLUS_TOKEN_RE.test(text)) return null
  return text
}

/** Normalise an already-stored object. Returns null if it isn't one of ours. */
export function normalizeStoredConfig(value) {
  if (!isRecord(value)) return null
  let phone = ''
  if (value.phone !== undefined && value.phone !== null && value.phone !== '') {
    phone = normalizePhone(value.phone)
    if (!phone) return null
  }
  const threshold = normalizeThreshold(value.threshold ?? DEFAULT_ALERT_THRESHOLD)
  if (!threshold) return null
  let pushplusToken = ''
  if (value.pushplusToken !== undefined && value.pushplusToken !== null && value.pushplusToken !== '') {
    pushplusToken = cleanPushPlusToken(value.pushplusToken)
    if (pushplusToken === null) return null
  }
  const pushChannel = value.pushChannel === undefined || value.pushChannel === null || value.pushChannel === ''
    ? 'wechat'
    : value.pushChannel
  if (!PUSHPLUS_CHANNELS.includes(pushChannel)) return null
  const config = {
    version: ALERT_SCHEMA_VERSION,
    phone,
    threshold,
    enabled: value.enabled !== false,
    smsEnabled: value.smsEnabled !== false,
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
  }
  for (const field of CONFIG_FIELDS) {
    const cleaned = cleanField(field, value[field] ?? '')
    if (cleaned === null) return null
    config[field] = cleaned
  }
  config.pushEnabled = value.pushEnabled === true
  config.pushplusToken = pushplusToken
  config.pushChannel = pushChannel
  let emailTo = ''
  if (value.emailTo !== undefined && value.emailTo !== null && value.emailTo !== '') {
    emailTo = normalizeEmailAddress(value.emailTo)
    if (!emailTo) return null
  }
  let smtpHost = ''
  if (value.smtpHost !== undefined && value.smtpHost !== null && value.smtpHost !== '') {
    smtpHost = normalizeSmtpHost(value.smtpHost)
    if (!smtpHost) return null
  }
  let smtpPort = 465
  if (value.smtpPort !== undefined && value.smtpPort !== null && value.smtpPort !== '') {
    smtpPort = normalizeSmtpPort(value.smtpPort)
    if (!smtpPort) return null
  }
  let smtpEncryption = 'ssl'
  if (value.smtpEncryption !== undefined && value.smtpEncryption !== null && value.smtpEncryption !== '') {
    smtpEncryption = normalizeSmtpEncryption(value.smtpEncryption)
    if (!smtpEncryption) return null
  }
  let smtpUser = ''
  if (value.smtpUser !== undefined && value.smtpUser !== null && value.smtpUser !== '') {
    smtpUser = normalizeSmtpUser(value.smtpUser)
    if (!smtpUser) return null
  }
  let smtpPassword = ''
  if (value.smtpPassword !== undefined && value.smtpPassword !== null && value.smtpPassword !== '') {
    smtpPassword = normalizeSmtpPassword(value.smtpPassword)
    if (smtpPassword === null) return null
  }
  config.emailEnabled = value.emailEnabled === true
  config.emailTo = emailTo
  config.smtpHost = smtpHost
  config.smtpPort = smtpPort
  config.smtpEncryption = smtpEncryption
  config.smtpUser = smtpUser
  config.smtpPassword = smtpPassword
  return config
}

export function missingAlertFields(config) {
  if (!isRecord(config)) return [...ALERT_FIELDS]
  const missing = []
  if (!normalizePhone(config.phone)) missing.push('phone')
  for (const field of CONFIG_FIELDS) {
    if (typeof config[field] !== 'string' || !config[field]) missing.push(field)
  }
  if (!normalizeThreshold(config.threshold)) missing.push('threshold')
  return missing
}

export function missingPushFields(config) {
  if (!isRecord(config)) return ['pushplusToken']
  return config.pushplusToken ? [] : ['pushplusToken']
}

export function missingEmailFields(config) {
  if (!isRecord(config)) return [...EMAIL_FIELDS]
  const missing = []
  if (!normalizeEmailAddress(config.emailTo)) missing.push('emailTo')
  if (!normalizeSmtpHost(config.smtpHost)) missing.push('smtpHost')
  if (!normalizeSmtpUser(config.smtpUser)) missing.push('smtpUser')
  if (!normalizeSmtpPassword(config.smtpPassword)) missing.push('smtpPassword')
  return missing
}

function phoneHash(phone) {
  return createHash('sha256').update(String(phone)).digest('hex').slice(0, 16)
}

/** All numeric cash balances in one snapshot, grouped by currency (minimum wins). */
export function observedCashBalances(snapshot) {
  if (!snapshot || snapshot.status !== 'ok' || typeof snapshot.kind !== 'string') return []
  const grouped = new Map()
  for (const balance of Array.isArray(snapshot.balances) ? snapshot.balances : []) {
    if (!isRecord(balance) || typeof balance.currency !== 'string' || !balance.currency.trim()) continue
    const raw = typeof balance.amount === 'number' ? String(balance.amount) : (typeof balance.amount === 'string' ? balance.amount.trim() : '')
    if (!raw) continue
    const numeric = Number(raw)
    if (!Number.isFinite(numeric)) continue
    const currency = balance.currency.trim().toUpperCase().slice(0, 12)
    const previous = grouped.get(currency)
    if (!previous || numeric < previous.numeric) grouped.set(currency, { currency, amount: raw, numeric })
  }
  return [...grouped.values()]
}

export function findLowBalances(snapshot, threshold) {
  const limit = Number(normalizeThreshold(threshold) || threshold)
  if (!Number.isFinite(limit) || limit <= 0 || typeof snapshot?.kind !== 'string') return []
  return observedCashBalances(snapshot)
    .filter((balance) => balance.numeric < limit)
    .map((balance) => ({
      ...balance,
      kind: snapshot.kind,
      threshold: limit,
    }))
}

const PROVIDER_NAMES = {
  deepseek: 'DeepSeek',
  chatgpt: 'ChatGPT',
  claude: 'Claude',
  'opencode-go': 'OpenCode Go',
}

export function alertTemplateParams(alert) {
  return {
    provider: PROVIDER_NAMES[alert.kind] || String(alert.kind || 'AI'),
    balance: Number(alert.amount).toFixed(2),
    currency: alert.currency,
    threshold: Number(alert.threshold).toFixed(2),
  }
}

/**
 * Build a plain-text PushPlus message for a real low-balance alert or the
 * test button. We send `template: txt`; QQ shows only a title in some plans,
 * so the title itself also carries the provider, balance and threshold.
 */
export function buildPushPlusMessage(params, reason = 'alert') {
  if (reason === 'test') {
    return {
      title: '余额雷达 · 测试推送',
      content: '这是一条来自余额雷达的测试消息。如果你在微信或 QQ 收到它，说明推送配置成功。',
    }
  }
  return {
    title: `余额雷达提醒：${params.provider} 余额 ${params.currency} ${params.balance}，低于 ${params.currency} ${params.threshold}`,
    content: `余额雷达提醒：${params.provider} 当前余额为 ${params.currency} ${params.balance}，低于你设置的提醒阈值 ${params.currency} ${params.threshold}。请及时处理。`,
  }
}

/**
 * Build a short email for a real low-balance crossing or the test button.
 * Email gives us enough room to put both the amount and the threshold in the
 * subject and the body, which also makes phone previews useful.
 */
export function buildEmailMessage(params, reason = 'alert') {
  if (reason === 'test') {
    return {
      subject: '余额雷达 · 测试邮件',
      text: '这是一封来自余额雷达的测试邮件。收到此邮件，说明你的低余额邮箱提醒配置成功。\n\n此邮件由余额雷达通过你设置的邮箱自动发送。',
    }
  }
  return {
    subject: `余额雷达提醒：${params.provider} 余额 ${params.currency} ${params.balance}，低于 ${params.currency} ${params.threshold}`,
    text: `余额雷达提醒：${params.provider} 当前余额为 ${params.currency} ${params.balance}，低于你设置的提醒阈值 ${params.currency} ${params.threshold}。请及时处理。\n\n此邮件由余额雷达通过你设置的邮箱自动发送，请勿直接回复。`,
  }
}

function percentEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase())
}

export function signAliyunRpc(method, params, accessKeySecret) {
  const canonical = Object.keys(params).sort().map((key) => percentEncode(key) + '=' + percentEncode(params[key])).join('&')
  const stringToSign = method.toUpperCase() + '&' + percentEncode('/') + '&' + percentEncode(canonical)
  return createHmac('sha1', accessKeySecret + '&').update(stringToSign).digest('base64')
}

/**
 * Build a signed Aliyun Dysmsapi SendSms GET request.
 * See the RPC signature rules for the percent-encoding and HMAC-SHA1 steps.
 */
export function buildAliyunSmsRequest(input) {
  const timestamp = input.timestamp || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const nonce = input.nonce || randomUUID()
  const templateParam = JSON.stringify(input.templateParam || {})
  const params = {
    AccessKeyId: input.accessKeyId,
    Action: 'SendSms',
    Format: 'JSON',
    PhoneNumbers: input.phone,
    RegionId: 'cn-hangzhou',
    SignName: input.signName,
    SignatureMethod: 'HMAC-SHA1',
    SignatureNonce: nonce,
    SignatureVersion: '1.0',
    TemplateCode: input.templateCode,
    TemplateParam: templateParam,
    Timestamp: timestamp,
    Version: '2017-05-25',
  }
  const signature = signAliyunRpc('GET', params, input.accessKeySecret)
  const canonical = Object.keys(params).sort().map((key) => percentEncode(key) + '=' + percentEncode(params[key])).join('&')
  return {
    url: ALIYUN_SMS_ENDPOINT + '?' + canonical + '&Signature=' + percentEncode(signature),
    timestamp,
    nonce,
    signature,
  }
}

function safeErrorCode(value, fallback = 'internal_error') {
  const text = String(value || '').trim().replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80)
  return text || fallback
}

function defaultStateFile() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profile = process.env.DSH_PROFILE ? safeErrorCode(process.env.DSH_PROFILE) : 'default'
  return path.join(home, 'balance-radar', 'alerts-' + profile + '.json')
}

/**
 * @param {object} options
 * @param {any} options.credentials DSH credentials service (resolve/set)
 * @param {(...args: any[]) => Promise<any>} [options.fetchImpl]
 * @param {{ request: Function } | null} [options.outbound]
 * @param {Function} [options.sendEmail] SMTP sender (replaceable for tests)
 * @param {() => number} [options.now]
 * @param {number} [options.timeoutMs]
 * @param {string} [options.stateFile]
 */
export function createAlertService(options = {}) {
  const credentials = options.credentials
  const fetchImpl = options.fetchImpl || ((...args) => globalThis.fetch(...args))
  const outbound = options.outbound && typeof options.outbound.request === 'function' ? options.outbound : null
  const sendEmail = typeof options.sendEmail === 'function' ? options.sendEmail : sendSmtpMail
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const timeoutMs = Number.isFinite(options.timeoutMs) ? Math.max(1, options.timeoutMs) : SMS_TIMEOUT_MS
  const stateFile = options.stateFile || defaultStateFile()
  const logger = options.logger
  let state = null
  let stateLoading = null
  let queue = Promise.resolve()

  function runExclusive(task) {
    const next = queue.then(task, task)
    queue = next.then(() => undefined, () => undefined)
    return next
  }

  async function loadState() {
    if (state) return state
    if (!stateLoading) {
      stateLoading = (async () => {
        try {
          const parsed = JSON.parse(await fs.readFile(stateFile, 'utf8'))
          if (isRecord(parsed) && isRecord(parsed.tracked)) {
            state = { version: ALERT_SCHEMA_VERSION, tracked: parsed.tracked, lastDelivery: parsed.lastDelivery || null }
            return state
          }
        } catch (error) {
          if (error?.code !== 'ENOENT') logger?.warn?.('balance-radar: alert state could not be read (%s)', error instanceof Error ? error.name : 'Error')
        }
        state = { version: ALERT_SCHEMA_VERSION, tracked: {}, lastDelivery: null }
        return state
      })()
    }
    return stateLoading
  }

  async function saveState() {
    if (!state) return
    try {
      await fs.mkdir(path.dirname(stateFile), { recursive: true })
      const temporary = stateFile + '.' + process.pid + '.' + randomUUID() + '.tmp'
      await fs.writeFile(temporary, JSON.stringify(state), { encoding: 'utf8', mode: 0o600 })
      await fs.rename(temporary, stateFile)
    } catch (error) {
      logger?.warn?.('balance-radar: alert state could not be saved (%s)', error instanceof Error ? error.name : 'Error')
    }
  }

  async function readConfig() {
    if (!credentials || typeof credentials.resolve !== 'function') return null
    try {
      const hit = await credentials.resolve(SMS_SETTINGS_REF)
      const raw = typeof hit === 'string' ? hit : hit?.value
      if (typeof raw !== 'string' || !raw) return null
      try {
        return normalizeStoredConfig(JSON.parse(raw))
      } catch {
        return null
      }
    } catch {
      return null
    }
  }

  function publicStatus(config, currentState) {
    const missing = config ? missingAlertFields(config) : [...ALERT_FIELDS]
    const pushMissing = config ? missingPushFields(config) : ['pushplusToken']
    const active = Boolean(config && config.enabled !== false)
    const smsEnabled = config ? config.smsEnabled !== false : true
    const smsConfigured = missing.length === 0
    const smsReady = Boolean(active && smsEnabled && smsConfigured)
    const pushReady = Boolean(active && config?.pushEnabled === true && pushMissing.length === 0)
    const emailMissing = config ? missingEmailFields(config) : [...EMAIL_FIELDS]
    const emailEnabled = config?.emailEnabled === true
    const emailConfigured = config ? emailMissing.length === 0 : false
    const emailReady = Boolean(active && emailEnabled && emailConfigured)
    const last = currentState?.lastDelivery
    return {
      schemaVersion: ALERT_SCHEMA_VERSION,
      provider: emailReady ? 'email' : pushReady ? 'pushplus' : 'aliyun',
      configured: Boolean(config?.phone || config?.pushplusToken || emailConfigured),
      enabled: config ? config.enabled !== false : false,
      ready: smsReady || pushReady || emailReady,
      smsReady,
      emailReady,
      phoneMasked: config?.phone ? maskPhone(config.phone) : null,
      threshold: config?.threshold || DEFAULT_ALERT_THRESHOLD,
      missing,
      sms: {
        enabled: smsEnabled,
        configured: smsConfigured,
        ready: smsReady,
      },
      push: {
        enabled: config?.pushEnabled === true,
        configured: Boolean(config?.pushplusToken),
        ready: pushReady,
        channel: config?.pushChannel || 'wechat',
        missing: pushMissing,
      },
      email: {
        enabled: emailEnabled,
        configured: emailConfigured,
        ready: emailReady,
        addressMasked: config?.emailTo ? maskEmailAddress(config.emailTo) : null,
        userMasked: config?.smtpUser ? maskEmailAddress(config.smtpUser) : null,
        host: config?.smtpHost || '',
        port: config?.smtpPort || 465,
        encryption: config?.smtpEncryption || 'ssl',
        missing: emailMissing,
      },
      lastDelivery: isRecord(last)
        ? {
            at: Number(last.at) || null,
            ok: last.ok === true,
            reason: last.reason === 'test' ? 'test' : 'alert',
            ...(typeof last.kind === 'string' ? { kind: last.kind } : {}),
            ...(typeof last.currency === 'string' ? { currency: last.currency } : {}),
            ...(typeof last.amount === 'string' ? { amount: last.amount } : {}),
            ...(last.channel === 'wechat' || last.channel === 'qq' || last.channel === 'email' ? { channel: last.channel } : {}),
            ...(typeof last.errorCode === 'string' ? { errorCode: safeErrorCode(last.errorCode) } : {}),
          }
        : null,
    }
  }

  async function getStatus() {
    return runExclusive(async () => publicStatus(await readConfig(), await loadState()))
  }

  async function saveSettings(input) {
    return runExclusive(async () => {
      if (!credentials || typeof credentials.set !== 'function') return { ok: false, errorCode: 'unavailable' }
      if (!isRecord(input)) return { ok: false, errorCode: 'invalid_request' }
      const previous = await readConfig()
      let phone = previous?.phone || ''
      if (input.phone !== undefined) {
        phone = input.phone === '' ? '' : normalizePhone(input.phone)
        if (phone === null) return { ok: false, errorCode: 'invalid_phone' }
        if (!phone) phone = previous?.phone || ''
      }
      const threshold = normalizeThreshold(input.threshold === undefined ? (previous?.threshold || DEFAULT_ALERT_THRESHOLD) : input.threshold)
      if (!threshold) return { ok: false, errorCode: 'invalid_threshold' }
      const enabled = input.enabled === undefined ? (previous?.enabled !== false) : input.enabled === true
      const smsEnabled = input.smsEnabled === undefined ? (previous ? previous.smsEnabled !== false : true) : input.smsEnabled === true
      const suppliedToken = input.pushplusToken !== undefined && input.pushplusToken !== null && input.pushplusToken !== ''
      let pushplusToken
      if (!suppliedToken) {
        pushplusToken = previous?.pushplusToken || ''
      } else {
        pushplusToken = cleanPushPlusToken(input.pushplusToken)
        if (pushplusToken === null) return { ok: false, errorCode: 'invalid_field' }
      }
      let pushChannel = previous?.pushChannel || 'wechat'
      if (input.pushChannel !== undefined && input.pushChannel !== null && input.pushChannel !== '') {
        if (!PUSHPLUS_CHANNELS.includes(input.pushChannel)) return { ok: false, errorCode: 'invalid_field' }
        pushChannel = input.pushChannel
      }
      const pushEnabled = input.pushEnabled === undefined
        ? (suppliedToken ? true : (previous ? previous.pushEnabled === true : Boolean(pushplusToken)))
        : input.pushEnabled === true
      let emailTo = previous?.emailTo || ''
      if (input.emailTo !== undefined && input.emailTo !== null && String(input.emailTo).trim() !== '') {
        emailTo = normalizeEmailAddress(input.emailTo)
        if (!emailTo) return { ok: false, errorCode: 'invalid_field' }
      }
      let smtpHost = previous?.smtpHost || ''
      if (input.smtpHost !== undefined && input.smtpHost !== null && String(input.smtpHost).trim() !== '') {
        smtpHost = normalizeSmtpHost(input.smtpHost)
        if (!smtpHost) return { ok: false, errorCode: 'invalid_field' }
      }
      let smtpPort = previous?.smtpPort || 465
      if (input.smtpPort !== undefined && input.smtpPort !== null && input.smtpPort !== '') {
        smtpPort = normalizeSmtpPort(input.smtpPort)
        if (!smtpPort) return { ok: false, errorCode: 'invalid_field' }
      }
      let smtpEncryption = previous?.smtpEncryption || 'ssl'
      if (input.smtpEncryption !== undefined && input.smtpEncryption !== null && input.smtpEncryption !== '') {
        smtpEncryption = normalizeSmtpEncryption(input.smtpEncryption)
        if (!smtpEncryption) return { ok: false, errorCode: 'invalid_field' }
      }
      let smtpUser = previous?.smtpUser || ''
      if (input.smtpUser !== undefined && input.smtpUser !== null && String(input.smtpUser).trim() !== '') {
        smtpUser = normalizeSmtpUser(input.smtpUser)
        if (!smtpUser) return { ok: false, errorCode: 'invalid_field' }
      }
      let smtpPassword = previous?.smtpPassword || ''
      if (input.smtpPassword !== undefined && input.smtpPassword !== null && input.smtpPassword !== '') {
        smtpPassword = normalizeSmtpPassword(input.smtpPassword)
        if (smtpPassword === null) return { ok: false, errorCode: 'invalid_field' }
      }
      const suppliedEmail = ['emailTo', 'smtpHost', 'smtpUser', 'smtpPassword'].some((field) =>
        input[field] !== undefined && input[field] !== null && String(input[field]).trim() !== '')
      const emailEnabled = input.emailEnabled === undefined
        ? (suppliedEmail ? true : previous?.emailEnabled === true)
        : input.emailEnabled === true
      if (!phone && !pushplusToken && !emailTo) return { ok: false, errorCode: 'invalid_request' }
      if (emailEnabled && (!emailTo || !smtpHost || !smtpUser || !smtpPassword)) {
        return { ok: false, errorCode: 'config_incomplete' }
      }
      const next = {
        version: ALERT_SCHEMA_VERSION,
        phone,
        threshold,
        enabled,
        smsEnabled,
        updatedAt: now(),
        pushEnabled,
        pushplusToken,
        pushChannel,
        emailEnabled,
        emailTo,
        smtpHost,
        smtpPort,
        smtpEncryption,
        smtpUser,
        smtpPassword,
      }
      for (const field of CONFIG_FIELDS) {
        let value
        if (input[field] === undefined || input[field] === null || input[field] === '') value = previous?.[field] || ''
        else value = cleanField(field, input[field])
        if (value === null) return { ok: false, errorCode: 'invalid_field' }
        next[field] = value
      }
      try {
        await credentials.set(SMS_SETTINGS_REF, JSON.stringify(next))
      } catch (error) {
        logger?.warn?.('balance-radar: SMS settings could not be saved (%s)', error instanceof Error ? error.name : 'Error')
        return { ok: false, errorCode: 'save_failed' }
      }
      const current = await loadState()
      const identityChanged = !previous
        || previous.phone !== next.phone
        || previous.threshold !== next.threshold
        || (previous.enabled === false && next.enabled === true)
      if (identityChanged) {
        current.tracked = {}
        current.lastDelivery = null
        await saveState()
      } else {
        const pushChanged = previous.pushEnabled !== next.pushEnabled
          || previous.pushplusToken !== next.pushplusToken
          || previous.pushChannel !== next.pushChannel
        const smsChanged = previous.smsEnabled !== next.smsEnabled
          || CONFIG_FIELDS.some((field) => previous[field] !== next[field])
        const emailChanged = previous.emailEnabled !== next.emailEnabled
          || previous.emailTo !== next.emailTo
          || previous.smtpHost !== next.smtpHost
          || previous.smtpPort !== next.smtpPort
          || previous.smtpEncryption !== next.smtpEncryption
          || previous.smtpUser !== next.smtpUser
          || previous.smtpPassword !== next.smtpPassword
        if (pushChanged || smsChanged || emailChanged) {
          for (const key of Object.keys(current.tracked)) {
            const pushKey = key.endsWith('|pushplus')
            const emailKey = key.endsWith('|email')
            if ((pushChanged && pushKey) || (smsChanged && !pushKey && !emailKey) || (emailChanged && emailKey)) {
              delete current.tracked[key]
            }
          }
          await saveState()
        }
      }
      return { ok: true, alerts: publicStatus(next, current) }
    })
  }

  function readyChannels(config) {
    if (!config || config.enabled === false) return []
    const channels = []
    if (config.emailEnabled === true && missingEmailFields(config).length === 0) channels.push('email')
    if (config.smsEnabled !== false && missingAlertFields(config).length === 0) channels.push('aliyun')
    if (config.pushEnabled === true && missingPushFields(config).length === 0) channels.push('pushplus')
    return channels
  }

  async function deliver(config, params, reason, channel = 'aliyun') {
    const startedAt = now()
    if (channel === 'pushplus') return deliverPushPlus(config, params, reason, startedAt)
    if (channel === 'email') return deliverEmail(config, params, reason, startedAt)
    if (!config || missingAlertFields(config).length) {
      return { ok: false, errorCode: 'config_incomplete', at: startedAt }
    }
    const request = buildAliyunSmsRequest({
      accessKeyId: config.accessKeyId,
      accessKeySecret: config.accessKeySecret,
      phone: config.phone,
      signName: config.signName,
      templateCode: config.templateCode,
      templateParam: params,
    })
    let status = 0
    let text = ''
    try {
      if (outbound) {
        const result = await outbound.request(request.url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          redirect: 'error',
        }, timeoutMs)
        if (!result.ok) return { ok: false, errorCode: safeErrorCode(result.errorCode, 'network'), at: startedAt }
        status = result.status
        text = result.text
      } else {
        const response = await fetchImpl(request.url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        })
        status = response.status
        text = await response.text()
      }
    } catch (error) {
      const aborted = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      return { ok: false, errorCode: aborted ? 'timeout' : 'network', at: startedAt }
    }
    let payload = null
    try { payload = JSON.parse(text) } catch { payload = null }
    if (status >= 200 && status < 300 && payload?.Code === 'OK') {
      return { ok: true, at: startedAt, requestId: typeof payload.RequestId === 'string' ? payload.RequestId.slice(0, 80) : undefined }
    }
    const apiCode = typeof payload?.Code === 'string' ? safeErrorCode(payload.Code, 'rejected') : null
    return { ok: false, errorCode: apiCode ? 'aliyun_' + apiCode : 'http_' + status, at: startedAt }
  }

  async function deliverEmail(config, params, reason, startedAt) {
    if (!config || config.emailEnabled !== true || missingEmailFields(config).length) {
      return { ok: false, errorCode: 'config_incomplete', at: startedAt }
    }
    const message = buildEmailMessage(params, reason)
    let result
    try {
      result = await sendEmail({
        host: config.smtpHost,
        port: config.smtpPort,
        encryption: config.smtpEncryption,
        user: config.smtpUser,
        password: config.smtpPassword,
        from: config.smtpUser,
        to: config.emailTo,
        subject: message.subject,
        text: message.text,
        timeoutMs,
      })
    } catch {
      return { ok: false, errorCode: 'smtp_network', at: startedAt }
    }
    if (!result?.ok) {
      return { ok: false, errorCode: safeErrorCode(result?.errorCode, 'smtp_network'), at: startedAt }
    }
    return { ok: true, at: startedAt }
  }

  async function deliverPushPlus(config, params, reason, startedAt) {
    if (!config || config.pushEnabled !== true || missingPushFields(config).length) {
      return { ok: false, errorCode: 'config_incomplete', at: startedAt }
    }
    const message = buildPushPlusMessage(params, reason)
    const body = JSON.stringify({
      token: config.pushplusToken,
      title: message.title,
      content: message.content,
      channel: config.pushChannel,
      template: 'txt',
    })
    let status = 0
    let text = ''
    try {
      if (outbound) {
        const result = await outbound.request(PUSHPLUS_ENDPOINT, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body,
          redirect: 'error',
        }, timeoutMs)
        if (!result.ok) return { ok: false, errorCode: safeErrorCode(result.errorCode, 'network'), at: startedAt }
        status = result.status
        text = result.text
      } else {
        const response = await fetchImpl(PUSHPLUS_ENDPOINT, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body,
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        })
        status = response.status
        text = await response.text()
      }
    } catch (error) {
      const aborted = error?.name === 'TimeoutError' || error?.name === 'AbortError'
      return { ok: false, errorCode: aborted ? 'timeout' : 'network', at: startedAt }
    }
    let payload = null
    try { payload = JSON.parse(text) } catch { payload = null }
    if (status >= 200 && status < 300 && payload?.code === 200) {
      const messageId = typeof payload.data === 'string' || typeof payload.data === 'number'
        ? String(payload.data).slice(0, 80)
        : undefined
      return { ok: true, at: startedAt, ...(messageId ? { messageId } : {}) }
    }
    if (payload?.code !== undefined && payload?.code !== null) {
      return { ok: false, errorCode: 'pushplus_' + safeErrorCode(payload.code, 'rejected'), at: startedAt }
    }
    return { ok: false, errorCode: 'http_' + status, at: startedAt }
  }

  async function recordDelivery(result, reason, context = {}) {
    const current = await loadState()
    current.lastDelivery = {
      at: result.at || now(),
      ok: result.ok === true,
      reason,
      ...(context.kind ? { kind: context.kind } : {}),
      ...(context.currency ? { currency: context.currency } : {}),
      ...(context.amount ? { amount: context.amount } : {}),
      ...(context.channel === 'wechat' || context.channel === 'qq' || context.channel === 'email' ? { channel: context.channel } : {}),
      ...(result.ok ? {} : { errorCode: safeErrorCode(result.errorCode, 'failed') }),
    }
    await saveState()
  }

  function observe(snapshot) {
    return runExclusive(async () => {
      const config = await readConfig()
      if (!config || config.enabled === false) return { observed: false, reason: 'disabled' }
      const channels = readyChannels(config)
      if (!channels.length) return { observed: false, reason: 'config_incomplete' }
      if (!snapshot || snapshot.status !== 'ok' || typeof snapshot.kind !== 'string') return { observed: false, reason: 'snapshot_not_ready' }
      const current = await loadState()
      const recipient = phoneHash(config.phone)
      const threshold = Number(config.threshold)
      const banks = observedCashBalances(snapshot)
      let changed = false
      let delivered = false
      for (const balance of banks) {
        for (const channel of channels) {
          const key = snapshot.kind + '|' + balance.currency + '|' + recipient + (channel === 'aliyun' ? '' : '|' + channel)
          const tracked = current.tracked[key]
          if (balance.numeric >= threshold) {
            if (tracked) {
              delete current.tracked[key]
              changed = true
            }
            continue
          }
          if (tracked?.alerted === true) continue
          if (typeof tracked?.retryAt === 'number' && tracked.retryAt > now()) continue
          const params = alertTemplateParams({ kind: snapshot.kind, amount: balance.amount, currency: balance.currency, threshold: config.threshold })
          const result = await deliver(config, params, 'alert', channel)
          if (result.ok) {
            current.tracked[key] = {
              alerted: true,
              alertedAt: result.at,
              amount: balance.amount,
              currency: balance.currency,
            }
            delivered = true
          } else {
            current.tracked[key] = {
              alerted: false,
              lastAttemptAt: result.at,
              retryAt: result.at + ALERT_RETRY_MS,
              amount: balance.amount,
              currency: balance.currency,
            }
          }
          await recordDelivery(result, 'alert', {
            kind: snapshot.kind,
            currency: balance.currency,
            amount: balance.amount,
            ...(channel === 'pushplus' ? { channel: config.pushChannel } : channel === 'email' ? { channel: 'email' } : {}),
          })
          changed = false
        }
      }
      if (changed) await saveState()
      return { observed: true, delivered }
    })
  }

  function sendTest(channel = 'aliyun') {
    return runExclusive(async () => {
      const config = await readConfig()
      if (!config) return { ok: false, errorCode: 'config_incomplete' }
      if (config.enabled === false) return { ok: false, errorCode: 'disabled' }
      if (channel === 'pushplus') {
        if (config.pushEnabled !== true || missingPushFields(config).length) {
          return { ok: false, errorCode: 'config_incomplete' }
        }
      } else if (channel === 'email') {
        if (config.emailEnabled !== true || missingEmailFields(config).length) {
          return { ok: false, errorCode: 'config_incomplete' }
        }
      } else if (channel === 'aliyun') {
        if (config.smsEnabled === false || missingAlertFields(config).length) return { ok: false, errorCode: 'config_incomplete' }
      } else {
        return { ok: false, errorCode: 'invalid_request' }
      }
      const params = alertTemplateParams({ kind: 'balance-radar', amount: '4.99', currency: 'CNY', threshold: config.threshold })
      params.provider = '余额雷达'
      const result = await deliver(config, params, 'test', channel)
      await recordDelivery(result, 'test', channel === 'pushplus'
        ? { channel: config.pushChannel }
        : channel === 'email' ? { channel: 'email' } : {})
      return { ...result, alerts: await getStatusUnlocked() }
    })
  }

  async function getStatusUnlocked() {
    return publicStatus(await readConfig(), await loadState())
  }

  return {
    getStatus,
    readConfig,
    saveSettings,
    observe,
    sendTest,
  }
}

export const __test = {
  phoneHash,
  percentEncode,
  safeErrorCode,
}
