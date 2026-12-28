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

export const name = 'dsh-balance-radar'

/** Core services required by the host route. */
export const inject = ['webServer', 'credentials', 'sessions', 'agentDefaultModel']

export const API_PATH = '/_dsh/balance-radar/api/snapshot'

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

  const resource = async (request) => {
    try {
      const url = new URL(request.url)
      const sessionId = url.searchParams.get('sessionId')
      const force = url.searchParams.get('force') === '1'
      const clientMeta = sanitizeClientMeta(parseClientMeta(url.searchParams.get('meta')))
      const snapshot = await balances.readSnapshot({ sessionId, clientMeta, force })
      return Response.json(snapshot, {
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      })
    } catch (error) {
      // Never echo a caught error object: upstream errors and context objects
      // can carry request headers. Log only the error class for diagnosis.
      ctx.logger?.warn?.('balance-radar: snapshot failed (%s)', error instanceof Error ? error.name : 'Error')
      return Response.json({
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
        fetchedAt: Date.now(),
      }, {
        status: 500,
        headers: {
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      })
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    auth: 'required',
    resource,
  }), 'balance-radar: snapshot API')
}
