/**
 * Outbound transport for Balance Radar.
 *
 * A VPN can reach the providers in three different ways:
 *   1. transparently (TUN / WireGuard), through DSH's own fetch;
 *   2. through a proxy exported in DSH's launch environment;
 *   3. through the Windows system proxy that the VPN client configured later.
 *
 * DSH's fetch already covers (1) and (2). This transport keeps the normal
 * fetch as the preferred path, then falls back to a fresh connection and to
 * proxied dispatchers from DSH's bundled undici. Nothing here is specific to
 * a particular VPN product, and no proxy is used unless a request over the
 * normal path has already failed.
 */

import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const SYSTEM_PROXY_CACHE_MS = 2_000

function normalizeProxy(raw, hint = 'http') {
  if (typeof raw !== 'string') return null
  let value = raw.trim().replace(/^["']|["']$/g, '')
  if (!value) return null
  let scheme = ''
  const schemeMatch = value.match(/^([a-z][a-z0-9+.-]*):\/\//i)
  if (schemeMatch) {
    scheme = schemeMatch[1].toLowerCase()
    value = value.slice(schemeMatch[0].length)
  }
  if (!value || /[\s;]/.test(value)) return null
  const kind = hint === 'socks'
    ? 'socks5'
    : scheme.startsWith('socks')
      ? 'socks5'
      : (scheme === 'https' ? 'https' : 'http')
  const url = `${kind}://${value}`
  try {
    new URL(url)
    return { url, kind: kind === 'socks5' ? 'socks5' : 'http' }
  } catch {
    return null
  }
}

/**
 * Parse the output of `reg query ...\Internet Settings`.
 * A non-zero ProxyEnable means the ProxyServer value is live. VPN clients
 * often leave an old ProxyServer behind while ProxyEnable is zero.
 *
 * @param {string} text
 */
export function parseWindowsProxyState(text) {
  const values = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = line.match(/^\s+([^\s]+)\s+(REG_[A-Z_]+)\s*(.*?)\s*$/)
    if (!match) continue
    const name = match[1].toLowerCase()
    if (['proxyenable', 'proxyserver', 'proxyoverride', 'autoconfigurl'].includes(name)) {
      values[name] = match[3]
    }
  }
  const enabled = values.proxyenable === '0x1' || values.proxyenable === '1'
  return {
    enabled,
    server: values.proxyserver || '',
    override: values.proxyoverride || '',
    autoConfigUrl: values.autoconfigurl || '',
  }
}

/**
 * @param {{ platform?: string, env?: Record<string,string|undefined>, execFileSyncImpl?: typeof execFileSync, timeoutMs?: number }} options
 */
export function readWindowsProxySettings(options = {}) {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') return null
  const env = options.env ?? process.env
  const exec = options.execFileSyncImpl ?? execFileSync
  const regExe = env.SystemRoot ? `${env.SystemRoot}\\System32\\reg.exe` : 'reg.exe'
  try {
    const output = exec(
      regExe,
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { encoding: 'utf8', windowsHide: true, timeout: options.timeoutMs ?? 2_000, stdio: ['ignore', 'pipe', 'ignore'] },
    )
    return parseWindowsProxyState(output)
  } catch {
    // No registry access (sandbox, non-Windows build, etc.). Direct transport
    // and environment-configured proxies still work.
    return null
  }
}

/**
 * Return the candidate URLs represented by Windows' ProxyServer value.
 * Examples: `127.0.0.1:7890` and `http=host:8080;https=host:8443;socks=host:1080`.
 * The target protocol gets the first chance, then the other usable forms.
 */
export function windowsProxyCandidates(server, protocol = 'https:') {
  if (typeof server !== 'string' || !server.trim()) return []
  const named = new Map()
  const bare = []
  for (const token of server.split(';').map((part) => part.trim()).filter(Boolean)) {
    const separator = token.indexOf('=')
    if (separator > 0) {
      const key = token.slice(0, separator).trim().toLowerCase()
      const value = token.slice(separator + 1).trim()
      if (value && !named.has(key)) named.set(key, value)
    } else {
      bare.push(token)
    }
  }
  const preferred = protocol === 'https:'
    ? ['https', 'http', 'socks']
    : ['http', 'https', 'socks']
  const candidates = []
  const seen = new Set()
  const add = (raw, hint) => {
    const proxy = normalizeProxy(raw, hint)
    if (!proxy || seen.has(proxy.url)) return
    seen.add(proxy.url)
    candidates.push(proxy)
  }
  if (bare.length) {
    const hint = protocol === 'https:' ? 'http' : 'http'
    add(bare[0], hint)
  }
  for (const key of preferred) {
    if (named.has(key)) add(named.get(key), key === 'socks' ? 'socks' : 'http')
  }
  return candidates
}

/** Match the common forms accepted by Windows' ProxyOverride/NO_PROXY lists. */
export function shouldBypassProxy(hostname, override) {
  if (!hostname || typeof override !== 'string' || !override.trim()) return false
  const host = hostname.toLowerCase()
  for (let entry of override.split(/[;,]/).map((part) => part.trim().toLowerCase()).filter(Boolean)) {
    if (entry === '*') return true
    entry = entry.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (entry === '<local>') {
      if (!host.includes('.')) return true
      continue
    }
    if (host === entry || host.endsWith(`.${entry}`)) return true
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(1)
      if (host.endsWith(suffix) || host === entry.slice(2)) return true
    } else if (entry.startsWith('.')) {
      if (host.endsWith(entry) || host === entry.slice(1)) return true
    }
  }
  return false
}

/**
 * @param {{ env?: Record<string,string|undefined>, system?: {enabled:boolean,server:string,override:string}|null, url: string }} input
 */
export function collectProxyCandidates({ env, system, url }) {
  let hostname = ''
  let protocol = 'https:'
  try {
    const parsed = new URL(url)
    hostname = parsed.hostname
    protocol = parsed.protocol
  } catch {
    return []
  }
  const candidates = []
  const seen = new Set()
  const add = (proxy) => {
    if (!proxy || seen.has(proxy.url)) return
    seen.add(proxy.url)
    candidates.push(proxy)
  }

  if (system?.enabled && system.server && !shouldBypassProxy(hostname, system.override)) {
    for (const proxy of windowsProxyCandidates(system.server, protocol)) add(proxy)
  }

  const noProxy = env?.no_proxy ?? env?.NO_PROXY
  if (!shouldBypassProxy(hostname, noProxy)) {
    const names = protocol === 'https:'
      ? ['https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'http_proxy', 'HTTP_PROXY']
      : ['http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY']
    for (const name of names) {
      const value = env?.[name]
      if (typeof value === 'string' && value.trim()) {
        add(normalizeProxy(value))
        break
      }
    }
  }
  return candidates
}

const bundledUndiciCache = new Map()

/**
 * Load the undici copy shipped inside DSH so ProxyAgent / Socks5ProxyAgent can
 * be used without adding an npm dependency. Plain Node (unit tests) simply
 * gets null and keeps using the injected fetch.
 */
export function loadBundledUndici(env = process.env) {
  const installDir = env?.DSH_INSTALL_DIR
  if (typeof installDir !== 'string' || !installDir.trim()) return Promise.resolve(null)
  const key = installDir
  if (!bundledUndiciCache.has(key)) {
    bundledUndiciCache.set(key, (async () => {
      const candidates = [
        resolve(installDir, '..', '..', 'undici', 'index.js'),
      ]
      for (const candidate of candidates) {
        try {
          const module = await import(pathToFileURL(candidate).href)
          if (module && typeof module.fetch === 'function' && typeof module.Agent === 'function') return module
        } catch {
          // Fall through to a normal bare import below.
        }
      }
      try {
        const module = await import('undici')
        if (module && typeof module.fetch === 'function') return module
      } catch {
        // No proxy-capable dispatcher is available in this runtime.
      }
      return null
    })())
  }
  return bundledUndiciCache.get(key)
}

function thrownCode(error) {
  if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'timeout'
  const code = error?.cause?.code ?? error?.code
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
    return 'timeout'
  }
  return 'network'
}

function discardDispatcher(dispatcher) {
  try {
    const result = dispatcher?.destroy?.()
    if (result && typeof result.catch === 'function') result.catch(() => {})
  } catch {
    // Disposal is best effort and must never mask the request result.
  }
}

/**
 * Create a budgeted, self-healing outbound transport.
 * The default DSH fetch is always tried first. On a network error/timeout it
 * retries with the system/env proxy candidates and a fresh direct connection,
 * then remembers the route that worked so the next poll is fast again.
 *
 * @param {{
 *   fetchImpl?: (url: string, init: RequestInit) => Promise<Response>,
 *   timeoutMs?: number,
 *   env?: Record<string,string|undefined>,
 *   platform?: string,
 *   loadUndici?: () => Promise<any>,
 *   readSystemProxy?: () => any,
 *   systemProxyCacheMs?: number,
 * }} options
 */
export function createNetworkTransport(options = {}) {
  const fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args))
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 15_000
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const loadUndici = options.loadUndici ?? (() => loadBundledUndici(env))
  const readSystemProxy = options.readSystemProxy ?? (() => readWindowsProxySettings({ platform, env }))
  const systemProxyCacheMs = Number.isFinite(options.systemProxyCacheMs)
    ? Math.max(0, options.systemProxyCacheMs)
    : SYSTEM_PROXY_CACHE_MS
  let preferredId = null
  let undiciPromise = null
  let osProxyCache = { at: -Infinity, value: null }

  async function getUndici() {
    if (!undiciPromise) {
      undiciPromise = Promise.resolve().then(loadUndici).catch(() => null)
    }
    return undiciPromise
  }

  function getSystemProxy() {
    if (platform !== 'win32') return null
    const stamp = Date.now()
    if (stamp - osProxyCache.at < systemProxyCacheMs) return osProxyCache.value
    let value = null
    try {
      value = readSystemProxy()
    } catch {
      value = null
    }
    osProxyCache = { at: stamp, value }
    return value
  }

  async function buildRoutes(url) {
    const undici = await getUndici()
    const routes = [{ id: 'default', kind: 'default' }]
    if (!undici) return { undici: null, routes }

    const proposed = collectProxyCandidates({ env, system: getSystemProxy(), url })
    for (const proxy of proposed) {
      const supported = proxy.kind === 'socks5'
        ? typeof undici.Socks5ProxyAgent === 'function'
        : typeof undici.ProxyAgent === 'function'
      if (!supported) continue
      routes.push({ id: `proxy:${proxy.url}`, kind: 'proxy', proxyUrl: proxy.url, proxyKind: proxy.kind })
    }
    if (typeof undici.Agent === 'function') routes.push({ id: 'direct-fresh', kind: 'direct' })
    return { undici, routes }
  }

  async function attempt(url, init, signal, route, undici) {
    const requestInit = { ...init, signal }
    if (route.kind === 'default') {
      const response = await fetchImpl(url, requestInit)
      return { status: response.status, text: await response.text(), ok: response.ok }
    }
    let dispatcher
    try {
      if (route.kind === 'direct') {
        dispatcher = new undici.Agent()
      } else if (route.proxyKind === 'socks5') {
        dispatcher = new undici.Socks5ProxyAgent(route.proxyUrl)
      } else {
        dispatcher = new undici.ProxyAgent(route.proxyUrl)
      }
      const response = await undici.fetch(url, { ...requestInit, dispatcher })
      const text = await response.text()
      return { status: response.status, text, ok: response.ok }
    } finally {
      if (dispatcher) discardDispatcher(dispatcher)
    }
  }

  /**
   * @param {string} url
   * @param {RequestInit} init
   * @param {number} [budgetMs]
   * @returns {Promise<{ok:true,status:number,text:string}|{ok:false,errorCode:'network'|'timeout'}>}
   */
  async function request(url, init = {}, budgetMs = timeoutMs) {
    const started = Date.now()
    const total = Math.max(1, Number.isFinite(budgetMs) ? budgetMs : timeoutMs)
    const deadline = started + total
    const { undici, routes } = await buildRoutes(url)
    let ordered = routes
    if (preferredId) {
      const wanted = routes.find((route) => route.id === preferredId)
      if (wanted) ordered = [wanted, ...routes.filter((route) => route.id !== preferredId)]
      else preferredId = null
    }
    let lastError = 'network'
    for (let index = 0; index < ordered.length; index += 1) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        lastError = 'timeout'
        break
      }
      const left = ordered.length - index
      const allowance = left === 1 ? remaining : Math.max(Math.min(remaining, 150), Math.floor(remaining / left))
      if (allowance <= 0) break
      try {
        const result = await attempt(url, init, AbortSignal.timeout(Math.max(1, allowance)), ordered[index], undici)
        preferredId = ordered[index].kind === 'default' ? null : ordered[index].id
        return { ok: true, status: result.status, text: result.text }
      } catch (error) {
        lastError = thrownCode(error)
      }
    }
    return { ok: false, errorCode: lastError }
  }

  return {
    request,
    resetPreference() { preferredId = null },
    /** Diagnostic for tests and debugging only; never returned to the browser. */
    preferredRoute() { return preferredId },
  }
}
