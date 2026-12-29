import test from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import tls from 'node:tls'
import { readFileSync } from 'node:fs'
import {
  SMTP_DEFAULT_TIMEOUT_MS,
  __test,
  buildMimeMessage,
  maskEmailAddress,
  normalizeEmailAddress,
  normalizeSmtpEncryption,
  normalizeSmtpHost,
  normalizeSmtpPassword,
  normalizeSmtpPort,
  normalizeSmtpUser,
  sendSmtpMail,
} from '../lib/smtp.js'

// Test-only self-signed localhost certificate. The public mail client verifies
// certificates by default; tests opt out only through its explicit tlsOptions seam.
const KEY = readFileSync(new URL('./fixtures/smtp-test-key.pem', import.meta.url))
const CERT = readFileSync(new URL('./fixtures/smtp-test-cert.pem', import.meta.url))

function decodeWords(value) {
  // RFC 2047: whitespace between adjacent encoded words is display-only.
  const joined = value.replace(/\?=\s+(?==\?UTF-8\?B\?)/gi, '?=')
  return joined.replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, encoded) =>
    Buffer.from(encoded, 'base64').toString('utf8'))
}

function decodeMime(raw) {
  const split = raw.indexOf('\r\n\r\n')
  assert.ok(split > 0)
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ')
  const body = raw.slice(split + 4).split('\r\n').join('')
  const subject = decodeWords(headers.match(/^Subject: (.*)$/mi)?.[1] || '')
  return { headers, subject, body: Buffer.from(body, 'base64').toString('utf8') }
}

async function fakeSmtp(t, { mode = 'ssl', auth = 'plain', failAuth = false, failRecipient = false, silent = false } = {}) {
  const captured = {
    mode, ehloCount: 0, starttls: false, tls: mode === 'ssl', authMechanism: null,
    auth: null, loginUser: null, loginPassword: null, mailFrom: null, rcptTo: null,
    data: null, commands: [],
  }
  const sockets = new Set()
  const secureContext = tls.createSecureContext({ key: KEY, cert: CERT })

  function handle(initialSocket, alreadyTls) {
    let socket = initialSocket
    let secured = alreadyTls
    let buffer = ''
    let dataMode = false
    let dataLines = []
    let loginStep = 0

    const send = (line) => socket.write(line + '\r\n')
    const onData = (chunk) => {
      buffer += chunk.toString('latin1')
      let index
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).replace(/\r$/, '')
        buffer = buffer.slice(index + 1)
        if (dataMode) {
          if (line === '.') {
            dataMode = false
            captured.data = dataLines.join('\r\n')
            send('250 2.0.0 queued')
          } else {
            dataLines.push(line)
          }
          continue
        }
        captured.commands.push(line)
        if (loginStep === 1) {
          captured.loginUser = Buffer.from(line, 'base64').toString('utf8')
          loginStep = 2
          send('334 UGFzc3dvcmQ6')
        } else if (loginStep === 2) {
          captured.loginPassword = Buffer.from(line, 'base64').toString('utf8')
          loginStep = 0
          send(failAuth ? '535 5.7.8 Authentication failed' : '235 2.7.0 Authentication successful')
        } else if (line.startsWith('EHLO ')) {
          captured.ehloCount += 1
          if (mode === 'starttls' && !secured) {
            socket.write('250-localhost\r\n250-8BITMIME\r\n250 STARTTLS\r\n')
          } else if (auth === 'plain') {
            socket.write('250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n')
          } else {
            socket.write('250-localhost\r\n250-AUTH LOGIN\r\n250 8BITMIME\r\n')
          }
        } else if (line === 'STARTTLS' && mode === 'starttls' && !secured) {
          captured.starttls = true
          send('220 2.0.0 Ready to start TLS')
          initialSocket.removeListener('data', onData)
          socket = new tls.TLSSocket(initialSocket, { isServer: true, secureContext })
          secured = true
          captured.tls = true
          sockets.add(socket)
          socket.on('error', () => {})
          socket.on('close', () => sockets.delete(socket))
          socket.on('data', onData)
        } else if (line.startsWith('AUTH PLAIN ')) {
          captured.authMechanism = 'PLAIN'
          captured.auth = Buffer.from(line.slice(11), 'base64').toString('utf8')
          send(failAuth ? '535 5.7.8 Authentication failed' : '235 2.7.0 Authentication successful')
        } else if (line === 'AUTH LOGIN') {
          captured.authMechanism = 'LOGIN'
          loginStep = 1
          send('334 VXNlcm5hbWU6')
        } else if (line.startsWith('MAIL FROM:')) {
          captured.mailFrom = line
          send('250 2.1.0 OK')
        } else if (line.startsWith('RCPT TO:')) {
          captured.rcptTo = line
          send(failRecipient ? '550 5.1.1 Recipient rejected' : '250 2.1.5 OK')
        } else if (line === 'DATA') {
          dataMode = true
          send('354 End data with <CR><LF>.<CR><LF>')
        } else if (line === 'QUIT') {
          send('221 2.0.0 Bye')
          socket.end()
        } else {
          send('500 5.5.2 Unrecognized command')
        }
      }
    }

    sockets.add(initialSocket)
    initialSocket.on('close', () => sockets.delete(initialSocket))
    initialSocket.on('error', () => {})
    initialSocket.on('data', onData)
    if (!silent) socket.write('220 localhost ESMTP balance-radar-test\r\n')
  }

  const server = mode === 'ssl'
    ? tls.createServer({ key: KEY, cert: CERT }, (socket) => handle(socket, true))
    : net.createServer((socket) => handle(socket, false))
  t.after(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise((resolve) => server.close(() => resolve()))
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return { port: server.address().port, captured }
}

function mailOptions(port, overrides = {}) {
  return {
    host: '127.0.0.1',
    port,
    encryption: 'ssl',
    user: 'Sender@QQ.COM',
    password: 'authorization-code-for-test',
    from: 'Sender@QQ.COM',
    to: 'doctoral.student@university.edu.cn',
    subject: '余额雷达 · 低余额提醒',
    text: '余额 ¥4.50，低于阈值 ¥5.00。',
    timeoutMs: 5000,
    tlsOptions: { rejectUnauthorized: false },
    ...overrides,
  }
}

test('SMTP helpers normalise addresses, ports, passwords and build an RFC 5322 message', () => {
  assert.equal(normalizeEmailAddress('  Sender@QQ.COM  '), 'Sender@qq.com')
  assert.equal(maskEmailAddress('sender@qq.com'), 'sen***@qq.com')
  assert.equal(maskEmailAddress('a@qq.com'), 'a***@qq.com')
  assert.equal(normalizeSmtpUser('phd.student@university.edu.cn'), 'phd.student@university.edu.cn')
  for (const bad of ['', 'missing-at', 'a@b', 'a@b..com', '中文@qq.com', 'a@qq.com\r\nBcc: x@y.com', null]) {
    assert.equal(normalizeEmailAddress(bad), null, String(bad))
  }
  assert.equal(normalizeSmtpHost(' SMTP.QQ.COM. '), 'SMTP.QQ.COM')
  for (const bad of ['', 'http://smtp.qq.com', 'bad host', 'host:465', '-bad.com']) {
    assert.equal(normalizeSmtpHost(bad), null, String(bad))
  }
  assert.equal(normalizeSmtpPort('465'), 465)
  assert.equal(normalizeSmtpPort(587), 587)
  for (const bad of [0, 65536, '465.0', '', 'abc', null, NaN]) {
    assert.equal(normalizeSmtpPort(bad), null, String(bad))
  }
  assert.equal(normalizeSmtpEncryption('ssl'), 'ssl')
  assert.equal(normalizeSmtpEncryption('starttls'), 'starttls')
  assert.equal(normalizeSmtpEncryption('none'), null)
  assert.equal(normalizeSmtpPassword('code with spaces'), 'code with spaces')
  assert.equal(normalizeSmtpPassword('bad\r\ncode'), null)
  assert.equal(normalizeSmtpPassword(''), null)
  assert.equal(SMTP_DEFAULT_TIMEOUT_MS, 12_000)

  const message = buildMimeMessage({
    from: 'Sender@QQ.COM',
    to: 'phd@university.edu.cn',
    subject: '余额雷达 · 测试\r\nBcc: injected@example.com',
    text: '余额 ¥4.50\n低于阈值。',
    date: new Date('2026-12-29T12:34:56Z'),
    messageId: 'test-id',
  })
  assert.doesNotMatch(message, /\r\nBcc:/i)
  const parsed = decodeMime(message)
  assert.equal(parsed.subject, '余额雷达 · 测试 Bcc: injected@example.com')
  assert.equal(parsed.body, '余额 ¥4.50\n低于阈值。')
  assert.match(parsed.headers, /^From: <Sender@qq\.com>$/mi)
  assert.match(parsed.headers, /^To: <phd@university\.edu\.cn>$/mi)
  assert.match(parsed.headers, /^Date: Tue, 29 Dec 2026 12:34:56 GMT$/mi)
  assert.match(parsed.headers, /^Message-ID: <test-id@qq\.com>$/mi)
  assert.match(parsed.headers, /^Content-Type: text\/plain; charset=UTF-8$/mi)
})

test('sendSmtpMail sends an authenticated UTF-8 message over implicit TLS', async (t) => {
  const { port, captured } = await fakeSmtp(t, { mode: 'ssl', auth: 'plain' })
  const result = await sendSmtpMail(mailOptions(port))
  assert.deepEqual(result, { ok: true })
  assert.equal(captured.authMechanism, 'PLAIN')
  assert.equal(captured.auth, '\0Sender@qq.com\0authorization-code-for-test')
  assert.match(captured.mailFrom, /<Sender@qq\.com>/)
  assert.match(captured.rcptTo, /<doctoral\.student@university\.edu\.cn>/)
  assert.ok(captured.data)
  const message = decodeMime(captured.data)
  assert.equal(message.subject, '余额雷达 · 低余额提醒')
  assert.equal(message.body, '余额 ¥4.50，低于阈值 ¥5.00。')
  assert.equal(captured.starttls, false)
  assert.equal(captured.ehloCount, 1)
})

test('sendSmtpMail upgrades STARTTLS before authenticating with AUTH LOGIN', async (t) => {
  const { port, captured } = await fakeSmtp(t, { mode: 'starttls', auth: 'login' })
  const result = await sendSmtpMail(mailOptions(port, { encryption: 'starttls', port }))
  assert.deepEqual(result, { ok: true })
  assert.equal(captured.starttls, true)
  assert.equal(captured.tls, true)
  assert.equal(captured.ehloCount, 2)
  const authIndex = captured.commands.findIndex((line) => line === 'AUTH LOGIN')
  const starttlsIndex = captured.commands.indexOf('STARTTLS')
  assert.ok(starttlsIndex >= 0 && authIndex > starttlsIndex)
  assert.equal(captured.authMechanism, 'LOGIN')
  assert.equal(captured.loginUser, 'Sender@qq.com')
  assert.equal(captured.loginPassword, 'authorization-code-for-test')
  assert.ok(captured.data)
})

test('sendSmtpMail returns compact errors for bad config, verification failure, auth and recipient rejection', async (t) => {
  assert.deepEqual(await sendSmtpMail({ host: '', port: 465 }), { ok: false, errorCode: 'smtp_invalid_config' })

  const verified = await fakeSmtp(t, { mode: 'ssl' })
  const rejected = await sendSmtpMail(mailOptions(verified.port, { tlsOptions: undefined }))
  assert.deepEqual(rejected, { ok: false, errorCode: 'smtp_tls' })
  assert.equal(verified.captured.data, null, 'no message may be sent to an unverified server')

  const badAuth = await fakeSmtp(t, { mode: 'ssl', failAuth: true })
  assert.deepEqual(await sendSmtpMail(mailOptions(badAuth.port)), { ok: false, errorCode: 'smtp_auth' })
  assert.equal(badAuth.captured.data, null)

  const badRecipient = await fakeSmtp(t, { mode: 'ssl', failRecipient: true })
  assert.deepEqual(await sendSmtpMail(mailOptions(badRecipient.port)), { ok: false, errorCode: 'smtp_recipient' })
  assert.equal(badRecipient.captured.data, null)
})

test('raw socket errors in any SMTP stage map to network, not credential or recipient errors', () => {
  const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
  assert.equal(__test.classifySmtpFailure(reset, 'auth'), 'smtp_network')
  assert.equal(__test.classifySmtpFailure(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })), 'smtp_network')
  const certError = Object.assign(new Error('certificate verify failed'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
  assert.equal(__test.classifySmtpFailure(certError), 'smtp_tls')
})

test('sendSmtpMail times out a silent server within its deadline', async (t) => {
  const { port } = await fakeSmtp(t, { mode: 'ssl', silent: true })
  const started = Date.now()
  const result = await sendSmtpMail(mailOptions(port, { timeoutMs: 1000 }))
  assert.deepEqual(result, { ok: false, errorCode: 'smtp_timeout' })
  assert.ok(Date.now() - started < 3000, 'the test must not wait for the full default timeout')
})
