import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectProxyCandidates,
  createNetworkTransport,
  parseWindowsProxyState,
  readWindowsProxySettings,
  shouldBypassProxy,
  windowsProxyCandidates,
} from '../lib/network.js'

test('Windows proxy state distinguishes an active proxy from a stale disabled server', () => {
  const active = parseWindowsProxyState([
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
    '    ProxyEnable    REG_DWORD    0x1',
    '    ProxyServer    REG_SZ    127.0.0.1:7890',
    '    ProxyOverride    REG_SZ    <local>;*.internal.example',
    '    AutoConfigURL    REG_SZ',
    '',
  ].join('\r\n'))
  assert.deepEqual(active, {
    enabled: true,
    server: '127.0.0.1:7890',
    override: '<local>;*.internal.example',
    autoConfigUrl: '',
  })
  const disabled = parseWindowsProxyState('    ProxyEnable REG_DWORD 0x0\n    ProxyServer REG_SZ 127.0.0.1:10080\n')
  assert.equal(disabled.enabled, false)
  assert.equal(disabled.server, '127.0.0.1:10080')
  assert.equal(parseWindowsProxyState('').enabled, false)
})

test('Windows proxy candidates handle host:port and per-protocol forms', () => {
  assert.deepEqual(windowsProxyCandidates('127.0.0.1:7890', 'https:'), [
    { url: 'http://127.0.0.1:7890', kind: 'http' },
  ])
  assert.deepEqual(windowsProxyCandidates('http=plain:8080;https=secure:8443;socks=sock:1080', 'https:'), [
    { url: 'http://secure:8443', kind: 'http' },
    { url: 'http://plain:8080', kind: 'http' },
    { url: 'socks5://sock:1080', kind: 'socks5' },
  ])
  assert.deepEqual(
    windowsProxyCandidates('http=plain:8080;https=secure:8443;socks=sock:1080', 'http:').map((entry) => entry.url),
    ['http://plain:8080', 'http://secure:8443', 'socks5://sock:1080'],
  )
  assert.deepEqual(windowsProxyCandidates('', 'https:'), [])
  assert.deepEqual(windowsProxyCandidates('not a proxy', 'https:'), [])
})

test('proxy bypass rules match exact hosts, suffixes, wildcards and localhost', () => {
  assert.equal(shouldBypassProxy('api.deepseek.com', 'api.deepseek.com'), true)
  assert.equal(shouldBypassProxy('evilapi.deepseek.com', 'api.deepseek.com'), false)
  assert.equal(shouldBypassProxy('chatgpt.com', '*.chatgpt.com,.example.org'), true)
  assert.equal(shouldBypassProxy('api.chatgpt.com', '<local>;localhost'), false)
  assert.equal(shouldBypassProxy('intranet', '<local>;localhost'), true)
  assert.equal(shouldBypassProxy('localhost', '<local>;localhost'), true)
  assert.equal(shouldBypassProxy('example.org', '.example.org'), true)
  assert.equal(shouldBypassProxy('api.deepseek.com', '<local>;*.example.org'), false)
  assert.equal(shouldBypassProxy('api.deepseek.com', '*'), true)
})

test('candidate collection obeys ProxyEnable, NO_PROXY and per-target protocol', () => {
  const system = { enabled: true, server: '127.0.0.1:7890', override: '<local>' }
  assert.deepEqual(
    collectProxyCandidates({ env: {}, system, url: 'https://api.deepseek.com/user/balance' }),
    [{ url: 'http://127.0.0.1:7890', kind: 'http' }],
  )
  assert.deepEqual(
    collectProxyCandidates({
      env: { HTTPS_PROXY: 'http://env-proxy:8080', NO_PROXY: 'api.deepseek.com' },
      system: { enabled: false, server: '127.0.0.1:7890', override: '' },
      url: 'https://api.deepseek.com/user/balance',
    }),
    [],
    'disabled registry proxy and bypassed HTTPS_PROXY must both be ignored',
  )
  assert.deepEqual(
    collectProxyCandidates({
      env: { HTTPS_PROXY: 'http://env-proxy:8080', NO_PROXY: 'localhost' },
      system,
      url: 'https://chatgpt.com/backend-api/wham/usage',
    }).map((entry) => entry.url),
    ['http://127.0.0.1:7890', 'http://env-proxy:8080'],
  )
  assert.deepEqual(
    collectProxyCandidates({ env: {}, system: null, url: 'https://api.deepseek.com' }),
    [],
  )
})

test('readWindowsProxySettings injects the registry executable and tolerates failures', () => {
  let call
  const parsed = readWindowsProxySettings({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows' },
    execFileSyncImpl: (...args) => {
      call = args
      return '    ProxyEnable REG_DWORD 0x1\n    ProxyServer REG_SZ 127.0.0.1:7890\n'
    },
  })
  assert.equal(call[0], 'C:\\Windows\\System32\\reg.exe')
  assert.deepEqual(call[1].slice(0, 2), ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'])
  assert.equal(parsed.enabled, true)
  assert.equal(readWindowsProxySettings({ platform: 'linux' }), null)
  assert.equal(readWindowsProxySettings({
    platform: 'win32',
    env: {},
    execFileSyncImpl: () => { throw new Error('registry denied') },
  }), null)
})

function fakeUndici(responder) {
  const calls = []
  class FakeAgent {
    constructor(options = {}) { this.kind = 'direct'; this.options = options; this.destroyed = false }
    destroy() { this.destroyed = true }
  }
  class FakeProxyAgent {
    constructor(uri) { this.kind = 'http-proxy'; this.uri = uri; this.destroyed = false }
    destroy() { this.destroyed = true }
  }
  class FakeSocksAgent {
    constructor(uri) { this.kind = 'socks-proxy'; this.uri = uri; this.destroyed = false }
    destroy() { this.destroyed = true }
  }
  async function fetch(url, init) {
    calls.push({ url, init, route: init.dispatcher.kind, uri: init.dispatcher.uri || null })
    return responder(url, init)
  }
  return {
    calls,
    module: { fetch, Agent: FakeAgent, ProxyAgent: FakeProxyAgent, Socks5ProxyAgent: FakeSocksAgent },
  }
}

function reply(body, status = 200) {
  return { status, ok: status >= 200 && status < 300, text: async () => body }
}

test('normal DSH fetch is used first and the transport stays direct when it works', async () => {
  let normalCalls = 0
  const undici = fakeUndici(async () => { throw new Error('fallback must not run') })
  const transport = createNetworkTransport({
    fetchImpl: async () => { normalCalls += 1; return reply('normal') },
    env: {},
    platform: 'linux',
    systemProxyCacheMs: 0,
    loadUndici: async () => undici.module,
  })
  const result = await transport.request('https://api.deepseek.com/user/balance', {}, 500)
  assert.deepEqual(result, { ok: true, status: 200, text: 'normal' })
  assert.equal(normalCalls, 1)
  assert.equal(undici.calls.length, 0)
  assert.equal(transport.preferredRoute(), null)
})

test('a failed normal connection falls back to a system proxy and remembers that route', async () => {
  let normalCalls = 0
  const undici = fakeUndici(async (url, init) => {
    assert.equal(init.dispatcher.uri, 'http://127.0.0.1:7890')
    return reply('via-proxy')
  })
  const transport = createNetworkTransport({
    fetchImpl: async () => { normalCalls += 1; throw new TypeError('fetch failed') },
    env: {},
    platform: 'win32',
    systemProxyCacheMs: 0,
    readSystemProxy: () => ({ enabled: true, server: '127.0.0.1:7890', override: '<local>' }),
    loadUndici: async () => undici.module,
  })
  const first = await transport.request('https://api.deepseek.com/user/balance', { headers: { Accept: 'application/json' } }, 500)
  assert.deepEqual(first, { ok: true, status: 200, text: 'via-proxy' })
  assert.equal(transport.preferredRoute(), 'proxy:http://127.0.0.1:7890')
  assert.equal(undici.calls.length, 1)
  assert.equal(undici.calls[0].init.headers.Accept, 'application/json')

  const second = await transport.request('https://api.deepseek.com/user/balance', {}, 500)
  assert.deepEqual(second, { ok: true, status: 200, text: 'via-proxy' })
  assert.equal(normalCalls, 1, 'the remembered proxy is tried first on the next poll')
  assert.equal(undici.calls.length, 2)
  assert.equal(undici.calls[0].init.dispatcher.destroyed, true, 'dispatcher is disposed after the response')
})

test('a broken proxy falls through to a fresh direct connection and SOCKS uses Socks5ProxyAgent', async () => {
  const undici = fakeUndici(async (url, init) => {
    if (init.dispatcher.kind === 'socks-proxy') throw Object.assign(new Error('proxy unreachable'), { code: 'ECONNRESET' })
    if (init.dispatcher.kind === 'direct') return reply('fresh-direct')
    throw new Error('unexpected route')
  })
  const transport = createNetworkTransport({
    fetchImpl: async () => { throw new TypeError('fetch failed') },
    env: {},
    platform: 'win32',
    systemProxyCacheMs: 0,
    readSystemProxy: () => ({ enabled: true, server: 'socks=sock.local:1080', override: '' }),
    loadUndici: async () => undici.module,
  })
  const result = await transport.request('https://chatgpt.com/backend-api/wham/usage', {}, 500)
  assert.deepEqual(result, { ok: true, status: 200, text: 'fresh-direct' })
  assert.deepEqual(undici.calls.map((call) => call.route), ['socks-proxy', 'direct'])
  assert.equal(undici.calls[0].uri, 'socks5://sock.local:1080')
  assert.equal(transport.preferredRoute(), 'direct-fresh')
  await transport.request('https://chatgpt.com/backend-api/wham/usage', {}, 500)
  assert.equal(undici.calls[2].route, 'direct', 'the remembered fresh direct route is now first')
})

test('an HTTPS_PROXY candidate works when the OS has no proxy, and NO_PROXY skips it', async () => {
  const undici = fakeUndici(async (url, init) => reply(init.dispatcher.kind === 'http-proxy' ? 'env-proxy' : 'bypassed-direct'))
  const base = {
    fetchImpl: async () => { throw new TypeError('fetch failed') },
    systemProxyCacheMs: 0,
    readSystemProxy: () => null,
    loadUndici: async () => undici.module,
  }
  const proxied = createNetworkTransport({
    ...base,
    env: { HTTPS_PROXY: 'http://127.0.0.1:18888' },
    platform: 'win32',
  })
  assert.equal((await proxied.request('https://api.anthropic.com/api/oauth/usage', {}, 500)).text, 'env-proxy')
  assert.equal(undici.calls[0].uri, 'http://127.0.0.1:18888')

  const bypassed = createNetworkTransport({
    ...base,
    env: { HTTPS_PROXY: 'http://127.0.0.1:18888', NO_PROXY: 'api.deepseek.com' },
    platform: 'win32',
  })
  const result = await bypassed.request('https://api.deepseek.com/user/balance', {}, 500)
  assert.equal(result.ok, true)
  assert.equal(result.text, 'bypassed-direct')
  assert.equal(undici.calls.length, 2)
  assert.equal(undici.calls[1].route, 'direct', 'NO_PROXY skips HTTPS_PROXY and goes straight to the fresh direct route')
})

test('overall timeout is shared across attempts and a hung normal fetch still leaves time for fallback', async () => {
  const undici = fakeUndici(async (url, init) => {
    if (init.dispatcher.kind === 'direct') return reply('direct-after-timeout')
    await new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      }, { once: true })
    })
  })
  const transport = createNetworkTransport({
    fetchImpl: async (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('timed out')
        error.name = 'TimeoutError'
        reject(error)
      }, { once: true })
    }),
    env: { HTTPS_PROXY: 'http://127.0.0.1:18888' },
    platform: 'linux',
    loadUndici: async () => undici.module,
  })
  const started = Date.now()
  const result = await transport.request('https://api.deepseek.com/user/balance', {}, 900)
  const elapsed = Date.now() - started
  assert.deepEqual(result, { ok: true, status: 200, text: 'direct-after-timeout' })
  assert.ok(elapsed >= 500 && elapsed < 1600, `timed fallback took ${elapsed}ms`)
  assert.deepEqual(undici.calls.map((call) => call.route), ['http-proxy', 'direct'])
})

test('all routes failing returns a compact error without throwing', async () => {
  const undici = fakeUndici(async () => { throw Object.assign(new Error('down'), { code: 'ECONNREFUSED' }) })
  const transport = createNetworkTransport({
    fetchImpl: async () => { throw new TypeError('fetch failed') },
    env: {},
    platform: 'linux',
    loadUndici: async () => undici.module,
  })
  const result = await transport.request('https://api.deepseek.com/user/balance', {}, 500)
  assert.deepEqual(result, { ok: false, errorCode: 'network' })
})
