/**
 * Balance Radar — host half.
 *
 * The host owns credentials, provider requests and caching. The browser only
 * asks for a sanitised snapshot for the currently selected model; tokens
 * never cross into the renderer.
 */

import {
  createBalanceService,
  DEFAULT_TIMEOUT_MS,
  parseClientMeta,
  sanitizeClientMeta,
  SCHEMA_VERSION,
} from './lib/service.js'
import { createNetworkTransport } from './lib/network.js'
import {
  createAlertService,
  DEFAULT_ALERT_MONITOR_MS,
  SMS_TIMEOUT_MS,
} from './lib/alerts.js'

export const name = 'dsh-balance-radar'

/** Core services required by the host route. */
export const inject = ['webServer', 'credentials', 'sessions', 'agentDefaultModel']

export const API_PATH = '/_dsh/balance-radar/api/snapshot'
export const ALERTS_API_PATH = '/_dsh/balance-radar/api/alerts'

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  const getService = (serviceName) => {
    try {
      return ctx.get(serviceName)
    } catch {
      return undefined
    }
  }

  const transport = createNetworkTransport({
    timeoutMs: DEFAULT_TIMEOUT_MS,
    env: process.env,
    platform: process.platform,
  })
  const balances = createBalanceService({
    now: () => Date.now(),
    fetchImpl: (...args) => globalThis.fetch(...args),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    outbound: transport,
    credentials: getService('credentials'),
    sessions: getService('sessions'),
    agentDefaultModel: getService('agentDefaultModel'),
    getDeepSeekAccount: () => getService('deepseekAccount'),
  })
  const alerts = createAlertService({
    credentials: getService('credentials'),
    fetchImpl: (...args) => globalThis.fetch(...args),
    outbound: transport,
    timeoutMs: SMS_TIMEOUT_MS,
    logger: ctx.logger,
  })

  const responseHeaders = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  const json = (payload, status = 200) => Response.json(payload, { status, headers: responseHeaders })
  const logFailure = (scope, error) => {
    ctx.logger?.warn?.('balance-radar: %s failed (%s)', scope, error instanceof Error ? error.name : 'Error')
  }
  let lastContext = { sessionId: null, clientMeta: parseClientMeta(null) }
  let monitoring = false

  async function monitorLowBalance() {
    if (monitoring) return
    monitoring = true
    try {
      const status = await alerts.getStatus()
      if (!status.ready) return
      const snapshot = await balances.readSnapshot({
        sessionId: lastContext.sessionId,
        clientMeta: lastContext.clientMeta,
        force: true,
      })
      await alerts.observe(snapshot)
    } catch (error) {
      logFailure('alert monitor', error)
    } finally {
      monitoring = false
    }
  }

  async function alertStatus() {
    try {
      return await alerts.getStatus()
    } catch (error) {
      logFailure('alert status', error)
      return null
    }
  }

  const resource = async (request) => {
    try {
      const url = new URL(request.url)
      const sessionId = url.searchParams.get('sessionId')
      const force = url.searchParams.get('force') === '1'
      const clientMeta = sanitizeClientMeta(parseClientMeta(url.searchParams.get('meta')))
      lastContext = { sessionId, clientMeta }
      const snapshot = await balances.readSnapshot({ sessionId, clientMeta, force })
      const status = await alertStatus()
      // Sending an SMS must never delay the balance response. Queue it after
      // the status read, and let the next poll surface the delivery outcome.
      void alerts.observe(snapshot).catch((error) => logFailure('alert check', error))
      return json(status ? { ...snapshot, alerts: status } : snapshot)
    } catch (error) {
      // Never echo a caught error object: upstream errors and context objects
      // can carry request headers. Log only the error class for diagnosis.
      ctx.logger?.warn?.('balance-radar: snapshot failed (%s)', error instanceof Error ? error.name : 'Error')
      const status = await alertStatus()
      return json({
        schemaVersion: SCHEMA_VERSION,
        status: 'error',
        errorCode: 'internal_error',
        provider: null,
        kind: null,
        selection: null,
        plan: null,
        windows: [],
        balances: [],
        bonusBalances: [],
        credits: null,
        spend: null,
        todayUsage: null,
        ...(status ? { alerts: status } : {}),
        fetchedAt: Date.now(),
      }, 500)
    }
  }

  const alertsResource = async (request) => {
    try {
      if (request.method === 'GET' || request.method === 'HEAD') {
        return json(await alerts.getStatus())
      }
      if (request.method !== 'POST') return json({ ok: false, errorCode: 'method_not_allowed' }, 405)
      const text = await request.text()
      if (text.length > 32_768) return json({ ok: false, errorCode: 'invalid_request' }, 413)
      let body
      try { body = JSON.parse(text) } catch { return json({ ok: false, errorCode: 'invalid_request' }, 400) }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ ok: false, errorCode: 'invalid_request' }, 400)
      }
      if (body.action === 'save') {
        const result = await alerts.saveSettings(body.settings)
        if (result.ok) void monitorLowBalance()
        return json(result, result.ok ? 200 : 400)
      }
      if (body.action === 'test') {
        const result = await alerts.sendTest(body.channel)
        return json(result)
      }
      return json({ ok: false, errorCode: 'invalid_request' }, 400)
    } catch (error) {
      logFailure('alerts API', error)
      return json({ ok: false, errorCode: 'internal_error' }, 500)
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    auth: 'required',
    resource,
  }), 'balance-radar: snapshot API')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ALERTS_API_PATH,
    auth: 'required',
    resource: alertsResource,
  }), 'balance-radar: alerts API')

  ctx.effect(() => {
    const kick = setTimeout(() => { void monitorLowBalance() }, 2_500)
    const timer = setInterval(() => { void monitorLowBalance() }, DEFAULT_ALERT_MONITOR_MS)
    timer.unref?.()
    return () => {
      clearTimeout(kick)
      clearInterval(timer)
    }
  }, 'balance-radar: alert monitor')
}
