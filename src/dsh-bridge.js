/**
 * DSH Host compatibility bridge.
 *
 * Every DSH-owned Host API the observer depends on goes through this module.
 * When a DSH release changes a signature or deprecates a seam, update this
 * file (and docs/COMPATIBILITY.md) rather than scattering adjustments across
 * the engine. The current implementation is verified against DSH 0.3.0-rc.2.
 */
/** Read an optional Host service without assuming the caller context shape. */
export function getService(ctx, name) {
  try {
    if (ctx !== null && typeof ctx === 'object' && typeof ctx.get === 'function') return ctx.get(name)
  } catch {
    // Optional service lookup must never break an observation.
  }
  return undefined
}

/** Look up a live agent by session id. */
export function getAgent(ctx, sessionId) {
  try {
    return ctx.agents?.get?.(sessionId)
  } catch {
    return undefined
  }
}

/** List live agents; an unavailable registry yields an empty list. */
export function listAgents(ctx) {
  try {
    const agents = ctx.agents?.list?.()
    return Array.isArray(agents) ? agents : []
  } catch {
    return []
  }
}

/** Look up a Session (live or persisted) by id. */
export function getSession(ctx, sessionId) {
  try {
    return ctx.sessions?.get?.(sessionId)
  } catch {
    return undefined
  }
}

/**
 * Register a host-only session projection.
 * Seam: `ctx.sessionProjections.register(definition)` (DSH 0.3.0-rc.2).
 * @param {object} ctx Host context.
 * @param {object} definition projection definition from the engine.
 * @returns {Promise<object>} projection handle with synchronous `stateOf(session)`.
 */
export async function registerHostProjection(ctx, definition) {
  const service = ctx?.sessionProjections
  if (service === undefined || typeof service.register !== 'function') {
    throw new Error('DSH compatibility: sessionProjections.register is unavailable; this plugin requires DSH 0.3.0-rc.2 or a compatible 0.3.x host.')
  }
  return service.register(definition)
}

/**
 * Resolve the current project directory for a session.
 * Prefers the DSH working-directory service (which follows workspace-root
 * changes) and falls back to the immutable Session header cwd.
 */
export function sessionDirectory(ctx, session) {
  if (session === undefined || session === null) return undefined
  try {
    const directory = getService(ctx, 'workingDirectory')?.get?.(session)
    if (typeof directory === 'string' && directory !== '') return directory
  } catch {
    // Fall back to header.cwd below.
  }
  return typeof session.header?.cwd === 'string' && session.header.cwd !== ''
    ? session.header.cwd
    : undefined
}

/**
 * Read context pressure for one session.
 * Gating uses the replay measurement (surface growth included); display uses
 * the cheaper provider-reported reading. Returns null when no window/usage is
 * available.
 * @param {object} ctx Host context.
 * @param {object} session Session.
 * @param {{measure?: boolean}} options `measure: true` for threshold gating.
 * @returns {{ratio:number, pressureTokens:number, contextWindow:number}|null}
 */
export function readSessionPressure(ctx, session, options = {}) {
  if (session === undefined || session === null) return null
  const meter = getService(ctx, 'tokenMeter')
  if (meter === undefined) return null
  let pressureTokens
  let contextWindow
  try {
    const pressure = meter.contextPressure?.(session)
    if (pressure !== undefined) {
      pressureTokens = pressure.pressureTokens
      contextWindow = pressure.contextWindow
    }
  } catch {
    // Fall through to the measurement/request-context fallbacks.
  }
  try {
    contextWindow = contextWindow ?? session.requestContext?.()?.contextWindow
  } catch {
    // Leave contextWindow as-is.
  }
  if (options.measure === true) {
    try {
      const measurement = meter.measure?.(session)
      if (measurement !== undefined && typeof measurement.totalTokens === 'number' && Number.isFinite(measurement.totalTokens)) {
        pressureTokens = measurement.totalTokens
      }
    } catch {
      // Keep the provider-reported usage when measurement fails.
    }
  }
  if (typeof pressureTokens !== 'number' || !Number.isFinite(pressureTokens)) return null
  if (typeof contextWindow !== 'number' || !Number.isFinite(contextWindow) || contextWindow <= 0) return null
  return {
    ratio: Math.min(1, Math.max(0, pressureTokens / contextWindow)),
    pressureTokens,
    contextWindow,
  }
}

/** Deployment default model selection, when the service is available. */
export function defaultModelSelection(ctx) {
  try {
    return getService(ctx, 'agentDefaultModel')?.currentSelection?.()
  } catch {
    return undefined
  }
}

/** Registered provider routes, in registration order. */
export function listProviderRoutes(ctx) {
  try {
    const providers = ctx.llm?.listProviders?.()
    return Array.isArray(providers) ? providers : []
  } catch {
    return []
  }
}

/** Advertised models for one provider route. */
export async function listProviderModels(ctx, providerId) {
  const models = await ctx.llm.listModels(providerId)
  return Array.isArray(models) ? models : []
}

/** Read the current model selection of one live agent. */
export function agentModelSelection(agent) {
  try {
    return agent?.model?.current?.()
  } catch {
    return undefined
  }
}

/**
 * Register one authenticated exact Fetch route on the shared `/api` channel.
 * Seam: `ctx.connection.fetch.register(route)` (DSH 0.3.0-rc.2).
 */
export function registerFetchRoute(ctx, route) {
  const fetch = ctx?.connection?.fetch
  if (fetch === undefined || typeof fetch.register !== 'function') {
    throw new Error('DSH compatibility: connection.fetch.register is unavailable; this plugin requires DSH 0.3.0-rc.2 or a compatible 0.3.x host.')
  }
  return fetch.register(route)
}

function messageFor(language, zh, en) {
  return language === 'en' ? en : zh
}

/**
 * Execute one isolated auxiliary model request and return assembled text.
 *
 * Uses `ctx.llm.prepareCall` when available (selecting the least reasoning
 * effort the route exposes), falling back to `ctx.llm.stream`. Handles all
 * terminal finish kinds and rejects missing/truncated output so the previous
 * observation is kept instead of storing partial JSON.
 *
 * @param {object} ctx Host context.
 * @param {{provider:string, model:string}} route model route.
 * @param {object} request request fields.
 * @param {string} request.system system instruction.
 * @param {string} request.user user input.
 * @param {number} request.maxTokens output ceiling.
 * @param {number} request.timeoutMs whole-call deadline.
 * @param {AbortSignal} request.signal caller cancellation.
 * @param {'zh'|'en'} request.language error-message language.
 * @returns {Promise<string>} assembled model text.
 */
export async function streamAuxiliaryText(ctx, route, request) {
  const { system, user, maxTokens, timeoutMs, signal, language } = request
  const callAbort = new AbortController()
  const abortCall = () => callAbort.abort(signal.reason ?? new Error('aborted'))
  if (signal.aborted) abortCall()
  else signal.addEventListener('abort', abortCall, { once: true })
  const timer = setTimeout(() => {
    callAbort.abort(new Error(messageFor(language, '观测模型调用超时。', 'Observer model call timed out.')))
  }, timeoutMs)
  timer.unref?.()
  let output = ''
  let finish
  try {
    const messages = [{ role: 'user', content: [{ type: 'text', text: user }] }]
    const llm = ctx.llm
    let stream
    if (typeof llm.prepareCall === 'function') {
      // The observer is a structured summarizer: pick the least reasoning
      // effort the route exposes so reasoning output does not consume the
      // observation budget or add latency.
      const call = await llm.prepareCall(
        { provider: route.provider, model: route.model, maxTokens },
        callAbort.signal,
        (controls, model) => {
          const least = model.reasoning?.efforts?.[0]
          return least === undefined ? controls : { ...controls, reasoningEffort: least.id }
        },
      )
      stream = call.stream({
        ...call.config,
        system,
        messages,
        signal: callAbort.signal,
      })
    } else {
      stream = llm.stream({
        provider: route.provider,
        model: route.model,
        system,
        messages,
        maxTokens,
        signal: callAbort.signal,
      })
    }
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') output += chunk.text
      else if (chunk.type === 'finish') finish = chunk.reason
    }
  } catch (error) {
    if (callAbort.signal.aborted) throw callAbort.signal.reason ?? error
    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abortCall)
  }
  if (finish?.kind === 'error') {
    throw new Error(`${finish.failure.message} (${finish.failure.code})`)
  }
  if (finish?.kind === 'aborted') {
    if (callAbort.signal.aborted) throw callAbort.signal.reason ?? new Error(finish.failure.message)
    throw new Error(`${finish.failure.message} (${finish.failure.code})`)
  }
  if (finish === undefined) {
    throw new Error(messageFor(language,
      '观测模型流在未返回结束状态时中断。',
      'The observer model stream ended without a terminal status.'))
  }
  if (finish.kind === 'max-tokens') {
    throw new Error(messageFor(language,
      '观测模型在完成前达到输出 token 上限。请提高 maxOutputTokens 或减少提示词规模。',
      'The observer model reached its output token limit before finishing. Raise maxOutputTokens or reduce the prompt size.'))
  }
  if (finish.kind !== 'stop' && finish.kind !== 'tool-calls') {
    throw new Error(messageFor(language,
      `观测模型以不支持的结束状态终止：${String(finish.kind)}`,
      `The observer model ended with an unsupported finish status: ${String(finish.kind)}`))
  }
  const value = output.trim()
  if (value === '') {
    throw new Error(messageFor(language, '观测模型没有返回文本。', 'The observer model returned no text.'))
  }
  return value
}
