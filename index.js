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
export const ALERTS_BODY_LIMIT = 32 * 1024

/**
 * DSH resource routes only admit GET/HEAD. Mutating requests must use a raw
 * handler, so read the small JSON body ourselves with a strict byte limit.
 */
function readAlertRequestBody(request) {
  return new Promise((resolve, reject) => {
    let settled = false
    let bytes = 0
    const chunks = []
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    request.on('data', (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > ALERTS_BODY_LIMIT) {
        fail(Object.assign(new Error('alert request body too large'), { code: 'payload_too_large' }))
        return
      }
      chunks.push(buffer)
    })
    request.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
    request.on('error', fail)
  })
}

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

  const sendNodeJson = (response, payload, status = 200, extraHeaders = {}) => {
    if (response.writableEnded || response.destroyed) return
    const text = JSON.stringify(payload)
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(text),
      ...responseHeaders,
      ...extraHeaders,
    })
    response.end(text)
  }

  // `ctx.webServer.register` hands raw Node req/res to a handler. Resource
  // routes reject every non-GET/HEAD method with an empty 405 before they
  // reach plugin code, which would make every save/test request look like an
  // unexplained "backend" failure in the browser.
  const alertsHandler = async (request, response) => {
    try {
      if (request.method === 'GET' || request.method === 'HEAD') {
        sendNodeJson(response, await alerts.getStatus())
        return
      }
      if (request.method !== 'POST') {
        sendNodeJson(response, { ok: false, errorCode: 'method_not_allowed' }, 405, { allow: 'GET, HEAD, POST' })
        return
      }
      const text = await readAlertRequestBody(request)
      let body
      try {
        body = JSON.parse(text)
      } catch {
        sendNodeJson(response, { ok: false, errorCode: 'invalid_request' }, 400)
        return
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendNodeJson(response, { ok: false, errorCode: 'invalid_request' }, 400)
        return
      }
      if (body.action === 'save') {
        const result = await alerts.saveSettings(body.settings)
        if (result.ok) void monitorLowBalance()
        sendNodeJson(response, result, result.ok ? 200 : 400)
        return
      }
      if (body.action === 'test') {
        const result = await alerts.sendTest(body.channel)
        sendNodeJson(response, result)
        return
      }
      sendNodeJson(response, { ok: false, errorCode: 'invalid_request' }, 400)
    } catch (error) {
      if (error?.code === 'payload_too_large') {
        sendNodeJson(response, { ok: false, errorCode: 'payload_too_large' }, 413)
        return
      }
      logFailure('alerts API', error)
      sendNodeJson(response, { ok: false, errorCode: 'internal_error' }, 500)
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
    handler: alertsHandler,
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
