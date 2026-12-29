/**
 * Small zero-dependency SMTP client used for low-balance email alerts.
 *
 * It deliberately supports only what a notification needs: implicit TLS or
 * STARTTLS, certificate verification, AUTH PLAIN/LOGIN, one UTF-8 text
 * message and one recipient.  No password or server reply text is logged or
 * returned to the browser; errors are mapped to a short SMTP error code.
 */

import net from 'node:net'
import tls from 'node:tls'
import { randomUUID } from 'node:crypto'

export const SMTP_DEFAULT_TIMEOUT_MS = 12_000
export const SMTP_ENCRYPTIONS = ['ssl', 'starttls']

const EMAIL_ADDRESS_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
const HOST_RE = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*\.?$/

function asciiText(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
}

/** Return a trimmed, ASCII-only email address, or null when it is not safe. */
export function normalizeEmailAddress(value) {
  const text = asciiText(value)
  if (!text || text.length > 254 || !EMAIL_ADDRESS_RE.test(text)) return null
  const at = text.lastIndexOf('@')
  return text.slice(0, at) + '@' + text.slice(at + 1).toLowerCase()
}

export function maskEmailAddress(value) {
  const email = normalizeEmailAddress(value)
  if (!email) return null
  const at = email.lastIndexOf('@')
  const local = email.slice(0, at)
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, Math.min(3, local.length - 1))
  return visible + '***' + email.slice(at)
}

export function normalizeSmtpHost(value) {
  const text = asciiText(value).replace(/\.$/, '')
  if (!text || text.length > 253 || !HOST_RE.test(text)) return null
  return text
}

export function normalizeSmtpPort(value) {
  if (typeof value === 'number' && !Number.isInteger(value)) return null
  const text = asciiText(value)
  if (!/^\d{1,5}$/.test(text)) return null
  const port = Number(text)
  return port >= 1 && port <= 65535 ? port : null
}

export function normalizeSmtpEncryption(value) {
  return SMTP_ENCRYPTIONS.includes(value) ? value : null
}

export function normalizeSmtpUser(value) {
  return normalizeEmailAddress(value)
}

export function normalizeSmtpPassword(value) {
  if (typeof value !== 'string') return null
  if (!value || value.length > 512 || /[\r\n\0]/.test(value)) return null
  return value
}

function sanitizeSubject(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
}

function encodedWords(text) {
  const chunks = []
  let current = ''
  for (const character of text) {
    if (current && Buffer.byteLength(current + character, 'utf8') > 45) {
      chunks.push(current)
      current = character
    } else {
      current += character
    }
  }
  if (current) chunks.push(current)
  return chunks.map((chunk) => '=?UTF-8?B?' + Buffer.from(chunk, 'utf8').toString('base64') + '?=').join('\r\n ')
}

/** Build a deterministic RFC 5322 / MIME message (except for its Message-ID). */
export function buildMimeMessage({ from, to, subject, text, date = new Date(), messageId = randomUUID() }) {
  const safeFrom = normalizeEmailAddress(from)
  const safeTo = normalizeEmailAddress(to)
  if (!safeFrom || !safeTo) throw new Error('invalid email address')
  const subjectHeader = encodedWords(sanitizeSubject(subject))
  const body = Buffer.from(String(text ?? ''), 'utf8').toString('base64').match(/.{1,76}/g)?.join('\r\n') || ''
  const domain = safeFrom.slice(safeFrom.lastIndexOf('@') + 1)
  return [
    'From: <' + safeFrom + '>',
    'To: <' + safeTo + '>',
    'Subject: ' + subjectHeader,
    'Date: ' + date.toUTCString(),
    'Message-ID: <' + messageId + '@' + domain + '>',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    'X-Mailer: dsh-balance-radar',
    '',
    body,
    '',
  ].join('\r\n')
}

class SmtpFailure extends Error {
  constructor(errorCode) {
    super(errorCode)
    this.smtpError = errorCode
  }
}

class ResponseReader {
  constructor(socket) {
    this.socket = socket
    this.buffer = ''
    this.lines = []
    this.waiter = null
    this.error = null
    this.onData = (chunk) => {
      this.buffer += chunk.toString('latin1')
      let index
      while ((index = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, index).replace(/\r$/, '')
        this.buffer = this.buffer.slice(index + 1)
        this.lines.push(line)
      }
      this.pump()
    }
    this.onError = (error) => {
      this.error = error
      if (this.waiter) {
        const waiter = this.waiter
        this.waiter = null
        clearTimeout(waiter.timer)
        waiter.reject(error)
      }
    }
    this.onClose = () => this.onError(new SmtpFailure('smtp_network'))
    socket.on('data', this.onData)
    socket.on('error', this.onError)
    socket.on('close', this.onClose)
  }

  detach() {
    this.socket.removeListener('data', this.onData)
    this.socket.removeListener('error', this.onError)
    this.socket.removeListener('close', this.onClose)
  }

  read(timeoutMs) {
    if (this.error) return Promise.reject(this.error)
    if (this.waiter) return Promise.reject(new SmtpFailure('smtp_protocol'))
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return Promise.reject(new SmtpFailure('smtp_timeout'))
    return new Promise((resolve, reject) => {
      const waiter = { lines: [], code: null, resolve, reject, timer: null }
      waiter.timer = setTimeout(() => {
        if (this.waiter === waiter) this.waiter = null
        reject(new SmtpFailure('smtp_timeout'))
      }, timeoutMs)
      this.waiter = waiter
      this.pump()
    })
  }

  pump() {
    while (this.waiter && this.lines.length) {
      const line = this.lines.shift()
      if (!/^\d{3}[ -]?/.test(line)) {
        const waiter = this.waiter
        this.waiter = null
        clearTimeout(waiter.timer)
        waiter.reject(new SmtpFailure('smtp_protocol'))
        return
      }
      this.waiter.lines.push(line)
      if (this.waiter.code === null) this.waiter.code = Number(line.slice(0, 3))
      if (Number(line.slice(0, 3)) !== this.waiter.code) {
        const waiter = this.waiter
        this.waiter = null
        clearTimeout(waiter.timer)
        waiter.reject(new SmtpFailure('smtp_protocol'))
        return
      }
      if (line[3] === '-') continue
      const waiter = this.waiter
      this.waiter = null
      clearTimeout(waiter.timer)
      waiter.resolve({ code: waiter.code, lines: waiter.lines })
    }
  }
}

function waitForSocketEvent(socket, event, timeoutMs) {
  if (timeoutMs <= 0) return Promise.reject(new SmtpFailure('smtp_timeout'))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new SmtpFailure('smtp_timeout')), timeoutMs)
    function cleanup() {
      clearTimeout(timer)
      socket.removeListener(event, onSuccess)
      socket.removeListener('error', onError)
      socket.removeListener('close', onClose)
    }
    function finish(error) {
      cleanup()
      if (error) reject(error)
      else resolve()
    }
    const onSuccess = () => finish()
    const onError = (error) => finish(error)
    const onClose = () => finish(new SmtpFailure('smtp_network'))
    socket.once(event, onSuccess)
    socket.once('error', onError)
    socket.once('close', onClose)
  })
}

function classifySmtpFailure(error) {
  // Server replies are deliberately tagged at the SMTP step. Raw socket or
  // stream failures can happen during any step (for example a reset while
  // waiting for an AUTH reply); those are transport failures, not bad
  // credentials or a rejected recipient.
  if (error instanceof SmtpFailure) return error.smtpError
  if (error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT') return 'smtp_timeout'
  const text = String(error?.code || '') + ' ' + String(error?.message || '')
  if (/ERR_TLS|CERT|SELF_SIGNED|ERR_SSL/i.test(text)) return 'smtp_tls'
  return 'smtp_network'
}

export const __test = { classifySmtpFailure }

/**
 * Send one UTF-8 plain-text message. Always resolves to { ok, errorCode? }.
 * Certificate verification is never disabled in production. `tlsOptions` is
 * an internal seam for local deterministic tests only.
 */
export async function sendSmtpMail(options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(1000, Math.min(60000, options.timeoutMs))
    : SMTP_DEFAULT_TIMEOUT_MS
  const deadline = Date.now() + timeoutMs
  const remaining = () => {
    const left = deadline - Date.now()
    if (left <= 0) throw new SmtpFailure('smtp_timeout')
    return left
  }

  const host = normalizeSmtpHost(options.host)
  const port = normalizeSmtpPort(options.port)
  const encryption = normalizeSmtpEncryption(options.encryption)
  const user = normalizeSmtpUser(options.user)
  const password = normalizeSmtpPassword(options.password)
  const from = normalizeEmailAddress(options.from || options.user)
  const to = normalizeEmailAddress(options.to)
  if (!host || !port || !encryption || !user || !password || !from || !to || typeof options.text !== 'string') {
    return { ok: false, errorCode: 'smtp_invalid_config' }
  }

  let socket = null
  let reader = null
  let stage = 'connect'
  const tlsOptions = options.tlsOptions && typeof options.tlsOptions === 'object'
    ? { ...options.tlsOptions }
    : {}

  try {
    if (encryption === 'ssl') {
      socket = tls.connect({
        host,
        port,
        ...(net.isIP(host) ? {} : { servername: host }),
        rejectUnauthorized: true,
        ...tlsOptions,
      })
      reader = new ResponseReader(socket)
      await waitForSocketEvent(socket, 'secureConnect', remaining())
    } else {
      socket = net.createConnection({ host, port })
      reader = new ResponseReader(socket)
      await waitForSocketEvent(socket, 'connect', remaining())
    }

    const send = (line) => socket.write(line + '\r\n')
    async function expect(codes, errorCode) {
      const response = await reader.read(remaining())
      if (!codes.includes(response.code)) throw new SmtpFailure(errorCode)
      return response
    }
    async function ehlo() {
      send('EHLO balance-radar.local')
      const response = await expect([250], 'smtp_protocol')
      return response.lines.slice(1).join('\n').toUpperCase()
    }

    stage = 'greeting'
    await expect([220], 'smtp_rejected')
    let capabilities = await ehlo()

    if (encryption === 'starttls') {
      stage = 'tls'
      send('STARTTLS')
      await expect([220], 'smtp_tls')
      reader.detach()
      const original = socket
      socket = tls.connect({
        socket: original,
        ...(net.isIP(host) ? {} : { servername: host }),
        rejectUnauthorized: true,
        ...tlsOptions,
      })
      reader = new ResponseReader(socket)
      await waitForSocketEvent(socket, 'secureConnect', remaining())
      capabilities = await ehlo()
    }

    stage = 'auth'
    const advertised = capabilities.match(/AUTH[ =]([^\n]+)/)?.[1] || ''
    if (/\bPLAIN\b/.test(advertised) || !/\bLOGIN\b/.test(advertised)) {
      const token = Buffer.from('\0' + user + '\0' + password, 'utf8').toString('base64')
      send('AUTH PLAIN ' + token)
      await expect([235], 'smtp_auth')
    } else {
      send('AUTH LOGIN')
      await expect([334], 'smtp_auth')
      send(Buffer.from(user, 'utf8').toString('base64'))
      await expect([334], 'smtp_auth')
      send(Buffer.from(password, 'utf8').toString('base64'))
      await expect([235], 'smtp_auth')
    }

    stage = 'sender'
    send('MAIL FROM:<' + from + '>')
    await expect([250], 'smtp_sender')
    stage = 'recipient'
    send('RCPT TO:<' + to + '>')
    await expect([250, 251], 'smtp_recipient')
    stage = 'data'
    send('DATA')
    await expect([354], 'smtp_rejected')
    const message = buildMimeMessage({ from, to, subject: options.subject, text: options.text })
    const stuffed = message.split('\r\n').map((line) => (line.startsWith('.') ? '.' + line : line)).join('\r\n')
    socket.write(stuffed.replace(/\r\n$/, '') + '\r\n.\r\n')
    await expect([250], 'smtp_rejected')
    stage = 'quit'
    try { send('QUIT') } catch { /* connection can close as soon as the message is accepted */ }
    return { ok: true }
  } catch (error) {
    return { ok: false, errorCode: classifySmtpFailure(error) }
  } finally {
    if (reader) reader.detach()
    if (socket) {
      try { socket.destroy() } catch { /* best effort */ }
    }
  }
}
