/**
 * Host half of the Project Observer bundle.
 *
 * The Host owns durable observer memory, workspace artifact observation, the
 * isolated observer model request, context-pressure tracking, handoff
 * injection, and the authenticated state/toggle routes used by the browser
 * half. See CONTRACT.md for the wire contract and README.md for usage.
 */
import { ObserverEngine, ObserverError } from './src/observer.js'
import { registerFetchRoute } from './src/dsh-bridge.js'
import { errorMessage, isRecord } from './src/util.js'

/** Required Host services. Optional services (`tokenMeter`, `agentDefaultModel`, `workingDirectory`) are read with ctx.get. */
export const inject = ['llm', 'connection', 'workspaceRegistry', 'agents', 'sessions', 'sessionProjections']

const STATE_PATH = '/api/project-observer.state'
const ENABLE_PATH = '/api/project-observer.enable'
const REFRESH_PATH = '/api/project-observer.refresh'
const INJECT_PATH = '/api/project-observer.inject'

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function failure(error, fallbackCode = 'internal-error', fallbackStatus = 500) {
  if (error instanceof ObserverError) {
    return json({ ok: false, error: { code: error.code, message: error.message } }, error.status)
  }
  return json({ ok: false, error: { code: fallbackCode, message: errorMessage(error) } }, fallbackStatus)
}

async function readJsonBody(request) {
  let body
  try {
    body = await request.json()
  } catch {
    throw new ObserverError('bad-request', 'Request body must be valid JSON.', 400)
  }
  if (!isRecord(body)) throw new ObserverError('bad-request', 'Request body must be a JSON object.', 400)
  return body
}

function queryField(url, name) {
  const value = url.searchParams.get(name)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function handleState(engine) {
  return (request) => {
    try {
      const url = new URL(request.url)
      const state = engine.getState({
        workspaceId: queryField(url, 'workspaceId'),
        sessionId: queryField(url, 'sessionId'),
      })
      return Promise.resolve(json(state))
    } catch (error) {
      return Promise.resolve(failure(error))
    }
  }
}

function handleEnable(engine) {
  return async (request) => {
    try {
      const body = await readJsonBody(request)
      if (typeof body.enabled !== 'boolean') {
        throw new ObserverError('bad-request', 'enabled must be a boolean.', 400)
      }
      const state = engine.setEnabled({
        workspaceId: typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        enabled: body.enabled,
      })
      return json(state)
    } catch (error) {
      return failure(error)
    }
  }
}

function handleRefresh(engine) {
  return async (request) => {
    try {
      const body = await readJsonBody(request)
      const state = engine.refresh({
        workspaceId: typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      })
      return json(state)
    } catch (error) {
      return failure(error)
    }
  }
}

function handleInject(engine) {
  return async (request) => {
    try {
      const body = await readJsonBody(request)
      if (typeof body.sessionId !== 'string' || body.sessionId === '') {
        throw new ObserverError('bad-request', 'sessionId is required.', 400)
      }
      const state = engine.injectNow({ sessionId: body.sessionId })
      return json(state)
    } catch (error) {
      return failure(error)
    }
  }
}

/**
 * Mount the Project Observer Host plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx Host plugin context.
 * @param {unknown} config Loader row config.
 */
export async function apply(ctx, config) {
  const engine = new ObserverEngine(ctx, config)
  await engine.initProjection()
  // A small process-local face for diagnostics and future tools; the browser
  // half uses the authenticated routes below.
  if (typeof ctx.provide === 'function') {
    ctx.provide('project-observer', {
      getState: options => engine.getState(options),
      setEnabled: options => engine.setEnabled(options),
      refresh: options => engine.refresh(options),
      injectNow: options => engine.injectNow(options),
    })
  }

  // Registered first so engine teardown runs last, after listeners and routes
  // have been withdrawn by Cordis.
  ctx.effect(() => () => {
    engine.dispose()
  }, 'project-observer: engine')

  ctx.on('session/event', (session, event) => {
    engine.handleSessionEvent(session, event)
  })
  ctx.on('agent/pre-step', (payload, next) => engine.handlePreStep(payload, next))
  ctx.on('agent/disposed', ({ agent }) => {
    engine.handleAgentDisposed(agent)
  })
  ctx.on('agent/inbox/discarded', ({ agent, message }) => {
    engine.handleInboxDiscarded(agent, message)
  })

  registerFetchRoute(ctx, {
    path: STATE_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: handleState(engine),
  })
  registerFetchRoute(ctx, {
    path: ENABLE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handleEnable(engine),
  })
  registerFetchRoute(ctx, {
    path: REFRESH_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handleRefresh(engine),
  })
  registerFetchRoute(ctx, {
    path: INJECT_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handleInject(engine),
  })

  engine.start()
}
