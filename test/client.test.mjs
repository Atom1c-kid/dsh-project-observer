/**
 * Browser-half tests for dsh-project-observer (Project Observer).
 *
 * The client module is loaded through a fake Module Loader and fake React /
 * Cordis / slot / sidebar services. No DOM is needed: these tests assert the
 * registration contract, locale completeness, static hygiene, and the
 * auto-open / workspace-opt-in fetch and sidebar interactions.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = path.resolve(HERE, '..', 'client.js')

let registration = null
globalThis.window = {
  __ModuleLoader__: {
    load(entry) {
      registration = entry
    },
  },
}

await import(pathToFileURL(CLIENT_PATH).href)

const ALLOWED_TOKENS = new Set([
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-layer-2',
  '--dsw-alias-bg-overlay',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-brand-primary',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-idle-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-primary',
  '--dsw-specific-sidebar-fill',
  '--dsw-alias-bg-mask-1',
  '--dsw-elevation-prominent',
  '--dsw-mask-blur',
  '--dsw-radius-panel',
])

const EXPECTED_MAPPED_KEYS = [
  'statusDisabled', 'statusIdle', 'statusQueued', 'statusScanning', 'statusAnalyzing', 'statusError', 'statusUnknown',
  'madeDone', 'madeActive', 'madePending', 'madeUnknown',
  'confidenceHigh', 'confidenceMedium', 'confidenceLow', 'confidenceUnknown',
  'changeAdded', 'changeModified', 'changeDeleted', 'changeOther',
  'handoffReasonPressure', 'handoffReasonNewSession', 'handoffReasonManual', 'handoffReasonUnknown',
  'scopeOriginSide', 'scopeOriginSubagent', 'scopeOriginRewind',
  'privacyBody', 'privacyBodyGeneric',
  'handoffAutoHandoffOn', 'handoffAutoHandoffOff',
  'toggleTurnOn', 'toggleTurnOff',
  'errorCodeBadRequest', 'errorCodeSessionNotFound', 'errorCodeWorkspaceNotFound', 'errorCodeObserverNotEnabled',
  'errorCodeNoObservationYet', 'errorCodeSessionNotLive', 'errorCodeRefreshRejected', 'errorCodeInjectFailed',
  'errorCodeNetwork', 'errorCodeInvalidResponse', 'errorCodeAborted', 'errorCodeUiWorkspaceUnavailable',
  'errorCodeInternalError', 'errorCodeTimeout',
  'errorCodeInvalidPaths', 'errorCodeInvalidSnapshot', 'errorCodeInvalidTarget', 'errorCodeRevisionFailed',
  'sectionOverallJudgment', 'sectionMade', 'sectionNextSteps', 'sectionKeyFiles', 'sectionRisks',
  'sectionHandoff', 'sectionRecentChanges', 'sectionModelAdvice',
  'statPhase', 'statProgress', 'statConfidence',
  'revisionEmptyInstruction', 'revisionInstructionTooLong', 'revisionTargetMissing',
  'revisionSuccess', 'snapshotResetNotice',
]

// Keys reached through mapping objects or validation descriptors instead of a
// literal t('...') call: the dictionary parity test checks them explicitly.
const EXPECTED_DYNAMIC_KEYS = [
  'snapshotEditedHint', 'modelAdviceHint', 'pressureHighBody', 'pressureHighBodyManual',
]

function flush(ms = 0) {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

function createFakeReact() {
  const calls = { createElement: 0 }
  return {
    calls,
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      calls.createElement += 1
      return { type, props: props || {}, children }
    },
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect() {},
    useRef(initial) {
      return { current: initial }
    },
    useMemo(factory) {
      return factory()
    },
    useCallback(callback) {
      return callback
    },
  }
}

function createPluginFactory(reactImpl) {
  const fakeReact = reactImpl || createFakeReact()
  const requires = []
  const plug = registration.factory((specifier) => {
    requires.push(specifier)
    if (specifier === 'react') return fakeReact
    throw new Error(`unexpected require("${specifier}")`)
  })
  return { plug, fakeReact, requires }
}

function createObservable(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot() {
      return value
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
    get listenerCount() {
      return listeners.size
    },
  }
}

function createFakeSidebar() {
  const mounted = createObservable(undefined)
  const openTabs = createObservable([])
  const closeHandlers = new Map()
  const calls = { openTab: [], openTabOptions: [], closeHandlers: [] }
  let openTabFailures = 0
  let tabSeq = 0
  let activeState
  const sidebar = {
    mounted,
    openTabs,
    calls,
    openTab(kind, options) {
      calls.openTab.push(kind)
      calls.openTabOptions.push(options)
      if (openTabFailures > 0) {
        openTabFailures -= 1
        throw new Error('sidebarRight: no session surface is mounted')
      }
      const sessionId = mounted.getSnapshot()
      if (typeof sessionId !== 'string') throw new Error('sidebarRight: no session surface is mounted')
      tabSeq += 1
      openTabs.set([
        ...openTabs.getSnapshot(),
        { sessionId, tabId: `tab-${tabSeq}`, kind, contentId: `sidebar://${kind}` },
      ])
    },
    registerCloseHandler(kind, handler) {
      if (closeHandlers.has(kind)) throw new Error('close handler already registered')
      closeHandlers.set(kind, handler)
      calls.closeHandlers.push(kind)
      return () => { if (closeHandlers.get(kind) === handler) closeHandlers.delete(kind) }
    },
    setMounted(id) {
      mounted.set(id)
    },
    failNextOpenTab(count = 1) {
      openTabFailures = count
    },
    closeTab(sessionId, kind = 'project-observer') {
      openTabs.set(openTabs.getSnapshot().filter((tab) => !(tab.sessionId === sessionId && tab.kind === kind)))
      const handler = closeHandlers.get(kind)
      if (typeof handler === 'function') handler(sessionId, { id: 'closed', kind })
    },
    addOpenTab(sessionId, kind = 'project-observer') {
      tabSeq += 1
      openTabs.set([
        ...openTabs.getSnapshot(),
        { sessionId, tabId: `tab-${tabSeq}`, kind, contentId: `sidebar://${kind}` },
      ])
    },
    listenerCounts() {
      return { mounted: mounted.listenerCount, openTabs: openTabs.listenerCount }
    },
    closeHandlerCount() {
      return closeHandlers.size
    },
    active() {
      return activeState
    },
    setActive(next) {
      activeState = next
    },
  }
  return sidebar
}

function createFakeLocale() {
  let active = 'en'
  const dicts = new Map()
  const registered = []
  function translate(ns, key, params) {
    const byLocale = dicts.get(ns)
    const chain = [active, 'en'].filter((locale, index, list) => list.indexOf(locale) === index)
    let template
    for (const locale of chain) {
      const dict = byLocale && byLocale.get(locale)
      if (dict && Object.hasOwn(dict, key)) {
        template = dict[key]
        break
      }
    }
    if (template === undefined) template = key
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (match, name) => (
      Object.hasOwn(params, name) ? String(params[name]) : match
    ))
  }
  return {
    dicts,
    registered,
    translate,
    getActive: () => active,
    setActive(next) { active = next },
    register(ns, localeOrDicts, maybeDict) {
      const pairs = typeof localeOrDicts === 'string'
        ? [[localeOrDicts, maybeDict]]
        : Object.entries(localeOrDicts)
      let byLocale = dicts.get(ns)
      if (!byLocale) {
        byLocale = new Map()
        dicts.set(ns, byLocale)
      }
      for (const [locale] of pairs) {
        if (byLocale.has(locale)) throw new Error(`duplicate locale ${locale}`)
      }
      for (const [locale, dict] of pairs) byLocale.set(locale, dict)
      const record = { ns, pairs, byLocale }
      registered.push(record)
      return () => {
        for (const [locale, dict] of pairs) {
          if (byLocale.get(locale) === dict) byLocale.delete(locale)
        }
        const index = registered.indexOf(record)
        if (index !== -1) registered.splice(index, 1)
      }
    },
    getSnapshot() {
      return { active, revision: 0, locales: [] }
    },
    subscribe() {
      return () => {}
    },
    bind(ns) {
      return (key, params) => translate(ns, key, params)
    },
  }
}

function createFakeCtx({ sidebar = createFakeSidebar(), locale = createFakeLocale(), uiWorkspace } = {}) {
  const effects = []
  const slotInjectCalls = []
  const slotRegistrations = []
  const tabTypes = []
  let disposed = false

  function trackEffect(label, disposer) {
    let finished = false
    const entry = {
      label,
      dispose() {
        if (finished) return
        finished = true
        if (typeof disposer === 'function') disposer()
      },
    }
    effects.push(entry)
    return entry.dispose
  }

  const ctx = {
    locale,
    sidebarRight: sidebar,
    sidebarRightTabs: {
      register(definition) {
        tabTypes.push(definition)
        return () => {
          const index = tabTypes.indexOf(definition)
          if (index !== -1) tabTypes.splice(index, 1)
        }
      },
    },
    slots: {
      inject(key, callback) {
        slotInjectCalls.push(key)
        return ctx.effect(() => callback(), `slots.inject(${key})`)
      },
      register(options, component) {
        const record = { options, component }
        slotRegistrations.push(record)
        return () => {
          const index = slotRegistrations.indexOf(record)
          if (index !== -1) slotRegistrations.splice(index, 1)
        }
      },
    },
    effect(callback, label) {
      const result = callback()
      return trackEffect(label || 'effect', typeof result === 'function' ? result : undefined)
    },
    get(name) {
      return name === 'uiWorkspace' ? uiWorkspace : undefined
    },
    on() {
      return () => {}
    },
  }

  return {
    ctx,
    effects,
    slotInjectCalls,
    slotRegistrations,
    tabTypes,
    sidebar,
    locale,
    dispose() {
      if (disposed) return
      disposed = true
      for (const entry of [...effects].reverse()) entry.dispose()
    },
  }
}

function createFetchMock() {
  const requests = []
  let handler = async () => ({ status: 599, body: { ok: false } })
  const fetch = async (url, init = {}) => {
    requests.push({ url, init })
    const result = await handler(url, init)
    const status = typeof result.status === 'number' ? result.status : 200
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return result.body
      },
    }
  }
  return {
    fetch,
    requests,
    setHandler(next) { handler = next },
  }
}

function makeStateView(overrides = {}) {
  const baseWorkspace = {
    workspaceId: 'ws-1',
    title: 'Demo project',
    path: '/tmp/demo',
    enabled: true,
  }
  const baseObserver = {
    status: 'idle',
    statusMessage: null,
    error: null,
    enabled: true,
    updatedAt: 1000,
    lastCheckedAt: 1000,
    lastObservedAt: 1000,
    observationCount: 1,
    baselineReady: true,
    fileCount: 3,
    textFileCount: 2,
    scanTruncated: false,
    phase: 'Implementation',
    progress: 40,
    confidence: 'high',
    understanding: '# Demo\n\n- **bold** item with `code`',
    milestones: [{ title: 'Setup', status: 'done', evidence: ['src/model.js'] }],
    nextSteps: [{ title: 'Add tests', reason: 'No tests yet', files: ['test/model.test.js'] }],
    keyFiles: [{ path: 'src/model.js', why: 'Core data model and test basis' }],
    risks: ['No tests yet'],
    handoff: 'Continue with tests.',
    changeSummary: 'Initial baseline.',
    model: { provider: 'deepseek-account', model: 'deepseek-flash' },
    recentChanges: [{ path: 'src/a.js', action: 'modified', at: 1000, size: 1234 }],
    journal: [],
    pressure: null,
    currentPressure: { ratio: 0.82, pressureTokens: 82000, contextWindow: 100000 },
    handoffRecommended: false,
    lastHandoff: null,
    session: {
      sessionId: 's-1',
      handoffInjected: false,
      handoffInjectedAt: null,
      injectionPending: false,
      isNewConversation: false,
      autoHandoffReady: false,
      isLive: true,
    },
    config: { scanIntervalMs: 30000, pressureThreshold: 0.8, autoHandoff: true, autoOpen: true, language: 'en' },
    privacy: {
      reads: 'workspace-artifacts-only',
      readsUserRequests: false,
      localStateOnly: true,
      modelReceivesArtifactExcerpts: true,
      stateFile: 'state/project-observer/state.json',
    },
  }
  const workspace = overrides.workspace === null ? null : { ...baseWorkspace, ...(overrides.workspace || {}) }
  const observer = overrides.observer === null ? null : { ...baseObserver, ...(overrides.observer || {}) }
  return { ok: true, apiVersion: 1, now: 2000, workspace, observer }
}

/** A StateView without optional observation fields: confidence/keyFiles, evidence/files, privacy flags. */
function makeStateViewWithoutOptionalFields() {
  const view = makeStateView()
  delete view.observer.confidence
  delete view.observer.keyFiles
  view.observer.milestones = [{ title: 'Setup', status: 'done' }]
  view.observer.nextSteps = [{ title: 'Add tests', reason: 'No tests yet' }]
  view.observer.privacy = {
    reads: 'workspace-artifacts-only',
    readsUserRequests: false,
    stateFile: 'state/project-observer/state.json',
  }
  return view
}

function installFetch(fetchMock) {
  const previous = globalThis.fetch
  globalThis.fetch = fetchMock.fetch
  return () => {
    globalThis.fetch = previous
  }
}


// ---------------------------------------------------------------------------
// Stateful mini-React harness for the panel (no DOM / no browser available).
// Host nodes are reused by render path so focus return and draft isolation can
// be exercised against the real ObserverPanel component.
// ---------------------------------------------------------------------------

function createMiniReact() {
  const Fragment = Symbol('Fragment')
  const instances = new Map()
  let rootVnode = null
  let currentTree = null
  let currentInstance = null
  let currentHookIndex = 0
  let rendering = false
  let renderScheduled = false
  let pendingEffects = []
  let deadInstances = []
  let liveHosts = new Set()
  let hostCache = new Map()
  let lookupCache = new Map()

  function flattenChildren(children, out = []) {
    for (const child of children) {
      if (Array.isArray(child)) flattenChildren(child, out)
      else out.push(child)
    }
    return out
  }

  function createElement(type, props, ...children) {
    return { type, props: props || {}, children: flattenChildren(children) }
  }

  function typeLabel(type) {
    if (typeof type === 'function') return type.name || 'anon'
    return String(type)
  }

  function setActiveElement(node) {
    if (globalThis.document && globalThis.document.body) globalThis.document.activeElement = node || globalThis.document.body
  }

  function renderNode(node, path, seen, hosts) {
    if (node === null || node === undefined || node === false || node === true) return null
    if (typeof node === 'string' || typeof node === 'number') return node
    if (Array.isArray(node)) return node.map((child, index) => renderNode(child, `${path}[${index}]`, seen, hosts))
    const { type, props, children } = node
    if (type === Fragment) return children.map((child, index) => renderNode(child, `${path}.[${index}]`, seen, hosts))
    if (typeof type === 'function') {
      const key = `${path}:${typeLabel(type)}:${props.key === undefined ? '' : props.key}`
      let instance = instances.get(key)
      if (!instance) instance = { key, hooks: [], typeLabel: typeLabel(type) }
      instances.set(key, instance)
      seen.add(key)
      instance.type = type
      const prevInstance = currentInstance
      const prevIndex = currentHookIndex
      currentInstance = instance
      currentHookIndex = 0
      let out
      try {
        out = type({ ...props, children: children.length === 0 ? undefined : (children.length === 1 ? children[0] : children) })
      } finally {
        currentInstance = prevInstance
        currentHookIndex = prevIndex
      }
      return renderNode(out, key, seen, hosts)
    }
    let host = lookupCache.get(path)
    if (!host || host.type !== type) {
      host = { type, props, children: [], isConnected: true, __objectRefs: [], __refCallback: null, __lastRef: undefined }
      host.focus = () => {
        if (!globalThis.__focusCalls) globalThis.__focusCalls = []
        globalThis.__focusCalls.push(host)
        setActiveElement(host)
        return true
      }
      host.scrollIntoView = () => {}
      host.scrollTo = (options) => {
        if (!globalThis.__scrollCalls) globalThis.__scrollCalls = []
        globalThis.__scrollCalls.push({ node: host, options })
        host.scrollTop = options && typeof options.top === 'number' ? options.top : 0
      }
      host.scrollTop = 0
    }
    host.props = props
    host.disabled = props.disabled === true
    const renderedChildren = []
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]
      // Keyed children keep their identity across sibling insertions, like a
      // real reconciler; unkeyed children fall back to their position.
      const keyed = child !== null && typeof child === 'object' && !Array.isArray(child)
        && child.props && child.props.key !== undefined && child.props.key !== null
      const segment = keyed ? `${path}.${type}[k=${String(child.props.key)}]` : `${path}.${type}[${index}]`
      const rendered = renderNode(child, segment, seen, hosts)
      if (Array.isArray(rendered)) renderedChildren.push(...rendered)
      else if (rendered !== null && rendered !== undefined) renderedChildren.push(rendered)
    }
    host.children = renderedChildren
    if (props.ref !== host.__lastRef) {
      if (typeof host.__refCallback === 'function') {
        try { host.__refCallback(null) } catch (error) { /* ignore */ }
      }
      for (const ref of host.__objectRefs || []) {
        if (ref && ref.current === host) ref.current = null
      }
      host.__refCallback = null
      host.__objectRefs = []
      host.__lastRef = props.ref
      if (typeof props.ref === 'function') {
        host.__refCallback = props.ref
        props.ref(host)
      } else if (props.ref && typeof props.ref === 'object') {
        props.ref.current = host
        host.__objectRefs.push(props.ref)
      }
    } else if (props.ref && typeof props.ref === 'object') {
      props.ref.current = host
    }
    hosts.add(host)
    hostCache.set(path, host)
    return host
  }

  function unmountHosts(hosts) {
    for (const host of hosts) {
      host.isConnected = false
      if (typeof host.__refCallback === 'function') {
        try { host.__refCallback(null) } catch (error) { /* ignore */ }
      }
      for (const ref of host.__objectRefs || []) {
        if (ref && ref.current === host) ref.current = null
      }
      if (globalThis.document && globalThis.document.activeElement === host) setActiveElement(null)
    }
  }

  function scheduleRender() {
    if (renderScheduled) return
    renderScheduled = true
    Promise.resolve().then(() => {
      renderScheduled = false
      doRender()
    })
  }

  function doRender() {
    if (rendering || rootVnode === null) return
    rendering = true
    const seen = new Set()
    const hosts = new Set()
    const nextCache = new Map()
    pendingEffects = []
    lookupCache = hostCache
    hostCache = nextCache
    try {
      currentTree = renderNode(rootVnode, 'root', seen, hosts)
    } finally {
      rendering = false
    }
    const oldHosts = liveHosts
    liveHosts = hosts
    unmountHosts([...oldHosts].filter((host) => !hosts.has(host)))
    for (const [key, instance] of [...instances.entries()]) {
      if (seen.has(key)) continue
      deadInstances.push(instance)
      instances.delete(key)
    }
    for (const instance of deadInstances.splice(0)) {
      for (const slot of instance.hooks) {
        if (slot && slot.kind === 'effect' && typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch (error) { /* ignore */ }
          slot.cleanup = null
        }
      }
    }
    for (const run of pendingEffects) {
      if (!instances.has(run.instance.key)) continue
      const slot = run.slot
      if (typeof slot.cleanup === 'function') {
        try { slot.cleanup() } catch (error) { /* ignore */ }
        slot.cleanup = null
      }
      if (typeof slot.effect === 'function') {
        const cleanup = slot.effect()
        slot.cleanup = typeof cleanup === 'function' ? cleanup : null
      }
    }
  }

  function hookSlot(kind) {
    if (currentInstance === null) throw new Error('hook called outside render')
    const index = currentHookIndex
    currentHookIndex += 1
    const hooks = currentInstance.hooks
    let slot = hooks[index]
    if (!slot) {
      slot = { kind }
      hooks[index] = slot
    } else if (slot.kind !== kind) {
      throw new Error(`hook order mismatch at ${currentInstance.typeLabel}#${index}: ${slot.kind} vs ${kind}`)
    }
    return slot
  }

  function depsChanged(previous, next) {
    if (previous === undefined || next === undefined) return true
    if (!Array.isArray(previous) || !Array.isArray(next)) return true
    if (previous.length !== next.length) return true
    for (let index = 0; index < previous.length; index += 1) {
      if (!Object.is(previous[index], next[index])) return true
    }
    return false
  }

  const React = {
    Fragment,
    createElement,
    useState(initial) {
      const slot = hookSlot('state')
      if (!('value' in slot)) slot.value = typeof initial === 'function' ? initial() : initial
      if (!slot.set) {
        slot.set = (next) => {
          const value = typeof next === 'function' ? next(slot.value) : next
          if (Object.is(value, slot.value)) return
          slot.value = value
          scheduleRender()
        }
      }
      return [slot.value, slot.set]
    },
    useRef(initial) {
      const slot = hookSlot('ref')
      if (!('current' in slot)) slot.current = initial
      return slot
    },
    useEffect(effect, deps) {
      const slot = hookSlot('effect')
      if (depsChanged(slot.deps, deps)) {
        slot.deps = deps
        slot.effect = effect
        pendingEffects.push({ instance: currentInstance, slot })
      }
      return undefined
    },
    useMemo(factory, deps) {
      const slot = hookSlot('memo')
      if (depsChanged(slot.deps, deps)) {
        slot.deps = deps
        slot.value = factory()
      }
      return slot.value
    },
    useCallback(callback, deps) {
      const slot = hookSlot('callback')
      if (depsChanged(slot.deps, deps)) {
        slot.deps = deps
        slot.value = callback
      }
      return slot.value
    },
  }

  return {
    React,
    mount(component, props) {
      hostCache = new Map()
      lookupCache = new Map()
      liveHosts = new Set()
      rootVnode = createElement(component, props)
      doRender()
    },
    update(props) {
      if (rootVnode === null) return
      rootVnode = createElement(rootVnode.type, { ...rootVnode.props, ...props })
      doRender()
    },
    unmount() {
      const oldHosts = liveHosts
      liveHosts = new Set()
      hostCache = new Map()
      lookupCache = new Map()
      unmountHosts([...oldHosts])
      for (const instance of instances.values()) {
        for (const slot of instance.hooks) {
          if (slot && slot.kind === 'effect' && typeof slot.cleanup === 'function') {
            try { slot.cleanup() } catch (error) { /* ignore */ }
            slot.cleanup = null
          }
        }
      }
      instances.clear()
      rootVnode = null
      currentTree = null
    },
    get tree() { return currentTree },
    scheduleRender,
    rerender() { doRender() },
  }
}

function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node === 'string' || typeof node === 'number') return out
  if (Array.isArray(node)) { for (const child of node) findAll(child, predicate, out); return out }
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) findAll(child, predicate, out)
  return out
}

function textOf(node, skipStyle = false) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map((child) => textOf(child, skipStyle)).join('')
  if (skipStyle && (node.type === 'style' || node.type === 'script')) return ''
  return (node.children || []).map((child) => textOf(child, skipStyle)).join('')
}

// ---------------------------------------------------------------------------
// Stateful panel server + boot helpers
// ---------------------------------------------------------------------------

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

const JUDGMENT_REVISION_FIELDS = ['understanding', 'milestones', 'nextSteps', 'risks']

const PANEL_EDITABLE_ORDER = [
  'understanding', 'phase', 'progress', 'confidence', 'milestones', 'nextSteps',
  'keyFiles', 'risks', 'handoff', 'changeSummary', 'modelAdvice',
]

function basePanelFields() {
  return {
    understanding: 'The opening animation and the first page are in place.\n\n- The intro plays\n- The page opens',
    phase: 'Main content production',
    progress: 55,
    confidence: 'medium',
    milestones: [
      { title: 'Opening animation that plays', status: 'done', evidence: ['src/made-evidence.js'] },
      { title: 'First page you can open', status: 'active', evidence: ['site/made-page.html'] },
    ],
    nextSteps: [
      { title: 'A playable 30-second clip', reason: 'Assets are ready', files: ['site/next-file.html'] },
      { title: 'A page you can scroll through', reason: 'Layout is next', files: ['site/next-file-2.html'] },
    ],
    keyFiles: [{ path: 'src/key-file.js', why: 'Main entry' }],
    risks: ['No playable final cut yet'],
    handoff: 'Continue with the clip.',
    changeSummary: 'Added the first page.',
    modelAdvice: [
      { title: 'Wire the player state', detail: 'Bind playback controls to the timeline.', files: ['src/advice-file.js'] },
      { title: 'Guard missing assets', detail: 'Fallback when the clip is absent.', files: [] },
    ],
  }
}

function makePanelState({ observer = {}, session = {}, scope, snapshotEdit, workspace = {}, fields = {}, sessionId = 's-1' } = {}) {
  const base = { ...basePanelFields(), ...fields }
  return {
    ok: true,
    apiVersion: 2,
    now: 2000,
    workspace: { workspaceId: 'ws-1', title: 'Demo project', path: '/tmp/demo', enabled: true, ...workspace },
    observer: {
      status: 'idle', statusMessage: null, error: null, enabled: true,
      updatedAt: 1000, lastCheckedAt: 1000, lastObservedAt: 1000, observationCount: 1,
      baselineReady: true, fileCount: 3, textFileCount: 2, scanTruncated: false,
      ...base,
      model: { provider: 'deepseek-account', model: 'deepseek-flash' },
      recentChanges: [{ path: 'src/recent-file.js', action: 'modified', at: 1000, size: 100 }],
      journal: [],
      pressure: null,
      currentPressure: null,
      handoffRecommended: false,
      lastHandoff: null,
      config: { scanIntervalMs: 30000, pressureThreshold: 0.8, autoHandoff: true, autoOpen: true, language: 'en' },
      privacy: {
        reads: 'workspace-artifacts-only',
        readsUserRequests: false,
        localStateOnly: true,
        modelReceivesArtifactExcerpts: true,
        stateFile: 'state/project-observer/state.json',
      },
      ...(snapshotEdit === null ? {} : { snapshotEdit: snapshotEdit || { edited: false, editedAt: null, fields: [] } }),
      ...(scope === null ? {} : {
        scope: scope || {
          excludedSessionIds: [],
          conversations: [
            { sessionId: 's-1', createdAt: 1000, origin: null, isSeeded: false },
            { sessionId: 's-2', createdAt: 1100, origin: 'side', isSeeded: false },
            { sessionId: 's-3', createdAt: 1200, origin: 'subagent', isSeeded: false },
          ],
        },
      }),
      ...observer,
      session: {
        sessionId, handoffInjected: false, handoffInjectedAt: null, injectionPending: false,
        isNewConversation: false, autoHandoffReady: false, isLive: true, scopeIncluded: true,
        ...session,
      },
    },
  }
}

const panelSessions = {
  ids: ['s-1', 's-2', 's-3'],
  byId: {
    's-1': { displayTitle: 'Main task' },
    's-2': { displayTitle: 'Side chat' },
    's-3': { displayTitle: 'Subagent run' },
  },
}
const usePanelSessions = (selector) => selector(panelSessions)

function panelRevisionValue(field, index, instruction, current) {
  if (field === 'progress') {
    const match = /(\d{1,3})/.exec(instruction)
    return match ? Math.min(100, Number(match[1])) : 77
  }
  if (field === 'confidence') return 'high'
  if (field === 'phase') return instruction
  if (field === 'milestones') {
    if (index !== null) {
      const list = (Array.isArray(current) ? current : []).map((item) => ({ ...item }))
      list[index] = { title: `Revised made outcome ${index + 1}`, status: 'done', evidence: [] }
      return list
    }
    return [{ title: 'Revised made outcome', status: 'active', evidence: [] }]
  }
  if (field === 'nextSteps') {
    if (index !== null) {
      const list = (Array.isArray(current) ? current : []).map((item) => ({ ...item }))
      list[index] = { title: `Revised next outcome ${index + 1}`, reason: instruction, files: [] }
      return list
    }
    return [{ title: 'Revised next outcome', reason: instruction, files: [] }]
  }
  if (field === 'keyFiles') {
    if (index !== null) {
      const list = (Array.isArray(current) ? current : []).map((item) => ({ ...item }))
      list[index] = { path: `src/revised-key-${index + 1}.js`, why: instruction }
      return list
    }
    return [{ path: 'src/revised-key.js', why: instruction }]
  }
  if (field === 'risks') {
    if (index !== null) {
      const list = (Array.isArray(current) ? current : []).slice()
      list[index] = instruction
      return list
    }
    return [instruction]
  }
  if (field === 'modelAdvice') {
    if (index !== null) {
      const list = (Array.isArray(current) ? current : []).map((item) => ({ ...item }))
      list[index] = { title: `Revised advice ${index + 1}`, detail: instruction, files: [] }
      return list
    }
    return [{ title: 'Revised advice', detail: instruction, files: [] }]
  }
  return instruction
}

function createPanelServer(initialState, baseObserverOverride, options = {}) {
  let state = structuredClone(initialState)
  const base = {}
  const overrides = {}
  const initialObserver = isRecord(state.observer) ? state.observer : null
  const initialEdited = initialObserver !== null && initialObserver.snapshotEdit && Array.isArray(initialObserver.snapshotEdit.fields)
    ? initialObserver.snapshotEdit.fields
    : []
  for (const key of PANEL_EDITABLE_ORDER) {
    const initial = initialObserver === null
      ? undefined
      : (initialObserver[key] === undefined ? (key === 'modelAdvice' ? [] : initialObserver[key]) : initialObserver[key])
    base[key] = baseObserverOverride && baseObserverOverride[key] !== undefined
      ? structuredClone(baseObserverOverride[key])
      : structuredClone(initial)
    if (initialEdited.includes(key)) overrides[key] = structuredClone(initialObserver[key])
  }
  function applyEffective() {
    if (!isRecord(state.observer)) return
    for (const key of PANEL_EDITABLE_ORDER) {
      state.observer[key] = structuredClone(Object.hasOwn(overrides, key) ? overrides[key] : base[key])
    }
    const fields = PANEL_EDITABLE_ORDER.filter((key) => Object.hasOwn(overrides, key))
    state.observer.snapshotEdit = { edited: fields.length > 0, editedAt: fields.length > 0 ? 1760000000000 : null, fields }
  }
  applyEffective()
  let failure = options.failInitialState
    ? { network: true }
    : null
  const log = []
  return {
    get state() { return state },
    log,
    setFailure(next) { failure = next },
    mutateState(fn) { state = structuredClone(state); fn(state) },
    async handle(url, init = {}) {
      const entry = { url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined }
      log.push(entry)
      if (failure !== null && (failure.url === undefined || failure.url === url)) {
        const f = failure
        failure = null
        if (f.network === true) throw new TypeError('Failed to fetch')
        return f
      }
      if (url.startsWith('api/project-observer.state')) return { status: 200, body: state }
      if (url === 'api/project-observer.revise') {
        const body = entry.body
        const target = body.target || {}
        const field = target.field
        const index = target.index === undefined ? null : target.index
        const current = state.observer[field]
        if (index !== null && (!Array.isArray(current) || index < 0 || index >= current.length)) {
          return { status: 400, body: { ok: false, error: { code: 'invalid-target', message: 'target.index is out of range.' } } }
        }
        overrides[field] = structuredClone(panelRevisionValue(field, index, body.instruction, current))
        applyEffective()
        // Simulate the Host's built-in recompute (SPEC-REVAMP §7.3): a successful
        // judgment/outcome correction re-estimates progress/phase/confidence in
        // the base snapshot and clears any stale metric overrides.
        if (JUDGMENT_REVISION_FIELDS.includes(field)) {
          delete overrides.progress
          delete overrides.phase
          delete overrides.confidence
          if (field === 'understanding') {
            const match = /(\d{1,3})/.exec(body.instruction)
            if (match) {
              base.progress = Math.min(100, Number(match[1]))
              base.phase = 'Opening edit'
              base.confidence = 'low'
            }
          }
          applyEffective()
        }
        return { status: 200, body: state }
      }
      if (url === 'api/project-observer.snapshot') {
        const body = entry.body
        if (body.reset !== true) throw new Error('unexpected full-snapshot save')
        for (const key of Object.keys(overrides)) delete overrides[key]
        applyEffective()
        return { status: 200, body: state }
      }
      if (url === 'api/project-observer.scope') {
        const body = entry.body
        state.observer.scope = { ...state.observer.scope, excludedSessionIds: body.excludedSessionIds.slice() }
        state.observer.session.scopeIncluded = !body.excludedSessionIds.includes(state.observer.session.sessionId)
        return { status: 200, body: state }
      }
      if (url === 'api/project-observer.enable') {
        state.observer.enabled = entry.body.enabled === true
        state.observer.status = state.observer.enabled ? 'idle' : 'disabled'
        return { status: 200, body: state }
      }
      if (url === 'api/project-observer.refresh') return { status: 200, body: state }
      if (url === 'api/project-observer.inject') {
        state.observer.session.injectionPending = true
        return { status: 200, body: state }
      }
      throw new Error(`unexpected request: ${entry.method} ${url}`)
    },
  }
}

async function bootPanel(state, options = {}) {
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousFetch = globalThis.fetch
  const listeners = new Map()
  const win = {
    innerWidth: 1280,
    __ModuleLoader__: previousWindow && previousWindow.__ModuleLoader__,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn)
    },
  }
  globalThis.window = win
  const body = { tag: 'body' }
  const documentElement = { tag: 'html' }
  const doc = {
    body,
    documentElement,
    activeElement: body,
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = doc
  const server = createPanelServer(state, options.baseObserver, options)
  globalThis.fetch = async (url, init) => {
    const result = await server.handle(url, init || {})
    const status = result.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() { return result.body },
    }
  }
  const intervals = []
  const timeouts = []
  const realSetInterval = globalThis.setInterval
  const realSetTimeout = globalThis.setTimeout
  globalThis.setInterval = (fn, ms) => {
    const id = realSetInterval(fn, ms)
    intervals.push(id)
    return id
  }
  globalThis.setTimeout = (fn, ms) => {
    const id = realSetTimeout(fn, ms)
    timeouts.push(id)
    return id
  }
  const mini = createMiniReact()
  const fake = createFakeCtx()
  const { plug } = createPluginFactory(mini.React)
  plug.apply(fake.ctx)
  if (options.locale) fake.locale.setActive(options.locale)
  const bodyReg = fake.slotRegistrations.find((record) => record.options.name === 'sidebar.right.pane.tab')
  const Panel = bodyReg.component
  const face = bodyReg.options.inject('s-1')
  const t = (key, params) => fake.locale.translate('projectObserver', key, params)
  const props = {
    t,
    sessionId: 's-1',
    ...face,
    ...(options.useSessions === undefined ? {} : { useSessions: options.useSessions }),
  }
  mini.mount(Panel, props)
  await flush(20)
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    mini.unmount()
    fake.dispose()
    globalThis.fetch = previousFetch
    for (const id of intervals) clearInterval(id)
    for (const id of timeouts) clearTimeout(id)
    globalThis.setInterval = realSetInterval
    globalThis.setTimeout = realSetTimeout
    globalThis.window = previousWindow
    globalThis.document = previousDocument
    delete globalThis.__focusCalls
    delete globalThis.__scrollCalls
  }
  return {
    server,
    mini,
    fake,
    face,
    props,
    t,
    window: win,
    document: doc,
    cleanup,
    dispatchWindow(type) {
      for (const fn of [...(listeners.get(type) || [])]) fn()
    },
  }
}

function findButton(tree, matcher) {
  const buttons = findAll(tree, (node) => node.type === 'button')
  return buttons.find((node) => {
    if (typeof matcher === 'string') return textOf(node).trim() === matcher || (node.props['aria-label'] || '') === matcher
    return matcher(node, textOf(node).trim())
  })
}

// Panel query / interaction helpers.
const panelText = (tree) => textOf(tree, true) || ''
const panelButtons = (tree) => findAll(tree, (node) => node.type === 'button')
const panelButtonByAria = (tree, part) => findButton(tree, (node) => (node.props['aria-label'] || '').includes(part))
const panelButtonByText = (tree, label) => findButton(tree, label)
const panelAlerts = (tree) => findAll(tree, (node) => node.props && node.props.role === 'alert').map((node) => textOf(node).trim())
const panelComposer = (tree) => findAll(tree, (node) => node.type === 'form' && String(node.props.className || '').includes('po-composer'))[0]
const panelTextarea = (tree) => findAll(tree, (node) => node.type === 'textarea')[0]
const panelDisclosure = (tree, id) => findAll(tree, (node) => node.props && node.props['data-po-disclosure'] === id)[0]
const panelDisclosureHead = (tree, id) => findAll(panelDisclosure(tree, id), (node) => node.type === 'button' && String(node.props.className || '').includes('po-disclosure-head'))[0]
const panelDisclosureBody = (tree, id) => findAll(panelDisclosure(tree, id), (node) => node.props && node.props.role === 'region')[0]
const panelDisclosureOpen = (tree, id) => {
  const node = panelDisclosure(tree, id)
  return node !== undefined && node.props['data-open'] === 'true'
}
const panelEditedIndicator = (tree) => findAll(tree, (node) => node.type === 'section' && String(node.props.className || '').includes('po-edited-note'))[0]
const panelScroll = (tree) => findAll(tree, (node) => node.type === 'div' && String(node.props.className || '').includes('po-scroll'))[0]
const panelRoot = (tree) => findAll(tree, (node) => node.props && node.props['data-po-panel'] !== undefined)[0]
const panelSectionByTitle = (tree, title) => findAll(tree, (node) => node.type === 'section'
  && String(node.props.className || '').split(' ').includes('po-section')
  && findAll(node, (child) => child.type === 'h3' && textOf(child).includes(title)).length > 0)[0]
const panelFocusLabel = (node) => {
  if (!node) return ''
  if (node.type === 'textarea') return 'textarea'
  return node.props['aria-label'] || textOf(node).trim() || node.type
}
const panelLastFocus = () => {
  const calls = globalThis.__focusCalls || []
  return calls[calls.length - 1]
}

async function panelClick(node) {
  assert.ok(node, 'expected a clickable node')
  if (globalThis.document) globalThis.document.activeElement = node
  node.props.onClick({ currentTarget: node, preventDefault() {}, stopPropagation() {} })
  await flush(25)
}

async function panelType(control, value) {
  assert.ok(control, 'expected an input control')
  control.props.onChange({ target: { value } })
  await flush(10)
}

async function panelSubmit(tree) {
  const form = panelComposer(tree)
  assert.ok(form, 'expected an open inline composer')
  form.props.onSubmit({ preventDefault() {}, stopPropagation() {} })
  await flush(30)
}

async function panelPressEscape(tree) {
  const form = panelComposer(tree)
  assert.ok(form, 'expected an open inline composer')
  form.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} })
  await flush(25)
}

test('client registration, dictionaries, guards, and cleanup', async () => {
  assert.equal(registration.id, 'dsh-project-observer')
  const source = await readFile(CLIENT_PATH, 'utf8')
  const { plug, fakeReact, requires } = createPluginFactory()
  assert.deepEqual(requires, ['react'])
  assert.deepEqual(plug.inject, ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'])
  assert.equal(typeof plug.apply, 'function')

  // Static hygiene checks.
  assert.equal(source.includes('dangerouslySetInnerHTML'), false)
  const requireMatches = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1])
  assert.ok(requireMatches.length >= 1)
  assert.ok(requireMatches.every((specifier) => specifier === 'react'), `unexpected require: ${requireMatches.join(', ')}`)
  const colorLiterals = source.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\blab\(/g)
  assert.equal(colorLiterals, null, `literal colors found: ${colorLiterals}`)
  const tokens = [...new Set([...source.matchAll(/--dsw-[a-zA-Z0-9-]+/g)].map((match) => match[0]))]
  assert.ok(tokens.length > 0)
  for (const token of tokens) assert.ok(ALLOWED_TOKENS.has(token), `unexpected theme token: ${token}`)

  const sidebar = createFakeSidebar()
  const locale = createFakeLocale()
  const uiWorkspace = {
    started: [],
    startSession(workspaceId) { this.started.push(workspaceId) },
  }
  const fake = createFakeCtx({ sidebar, locale, uiWorkspace })
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  try {
    plug.apply(fake.ctx)

    // Locale dictionaries: both baseline locales, identical complete key sets.
    assert.equal(locale.registered.length, 1)
    assert.equal(locale.registered[0].ns, 'projectObserver')
    const byLocale = locale.dicts.get('projectObserver')
    assert.ok(byLocale.get('en'))
    assert.ok(byLocale.get('zh'))
    const zh = byLocale.get('zh')
    const en = byLocale.get('en')
    const enKeys = Object.keys(en).sort()
    const zhKeys = Object.keys(zh).sort()
    assert.deepEqual(enKeys, zhKeys)
    for (const key of enKeys) {
      assert.equal(typeof en[key], 'string')
      assert.equal(typeof zh[key], 'string')
      assert.ok(en[key].length > 0, `empty en copy for ${key}`)
      assert.ok(zh[key].length > 0, `empty zh copy for ${key}`)
    }
    const literalKeys = [...new Set(
      [...source.matchAll(/\bt\(\s*['"]([A-Za-z0-9_]+)['"]/g)].map((match) => match[1]),
    )]
    assert.ok(literalKeys.length > 50)
    for (const key of [...literalKeys, ...EXPECTED_MAPPED_KEYS, ...EXPECTED_DYNAMIC_KEYS]) {
      assert.ok(Object.hasOwn(en, key), `missing en key: ${key}`)
      assert.ok(Object.hasOwn(zh, key), `missing zh key: ${key}`)
    }
    // Every registered key is actually used by the client (no stale copy left).
    const usedKeys = new Set([...literalKeys, ...EXPECTED_MAPPED_KEYS, ...EXPECTED_DYNAMIC_KEYS])
    for (const key of enKeys) {
      assert.ok(usedKeys.has(key), `unused locale key remains: ${key}`)
    }

    // Final product copy: Project Observer display names and terminology.
    assert.equal(zh.tabTitle, '项目观测者（预览版）')
    assert.equal(en.tabTitle, 'Project Observer')
    assert.equal(zh.guideTitle, '项目观测者（预览版）')
    assert.equal(en.guideTitle, 'Project Observer')
    assert.equal(zh.panelTitle, '项目观测者（预览版）')
    assert.equal(en.panelTitle, 'Project Observer')
    assert.equal(zh.panelAria, '项目观测者（预览版）面板')
    assert.equal(en.panelAria, 'Project Observer panel')
    assert.equal(zh.guideDescription, '观测项目产物，交接给新对话')
    assert.equal(en.guideDescription, 'Observe artifacts and hand off to new chats')
    assert.equal(zh.disabledTitle, '项目观测者（预览版）尚未开启')
    assert.equal(en.disabledTitle, 'Project Observer is off')
    assert.equal(zh.toggleLabel, '为“{name}”开启项目观测者（预览版）')
    assert.equal(en.toggleLabel, 'Enable Project Observer for {name}')
    assert.equal(zh.modalTitle, '为“{name}”开启项目观测者（预览版）？')
    assert.equal(en.modalTitle, 'Enable Project Observer for “{name}”?')
    assert.match(zh.modalDescription, /^项目观测者（预览版）/)
    assert.match(en.modalDescription, /^Project Observer /)
    assert.match(zh.modalLaterHint, /项目观测者（预览版）/)
    assert.match(en.modalLaterHint, /Project Observer/)
    assert.match(zh.panelNoWorkspaceBody, /^项目观测者（预览版）/)
    assert.match(en.panelNoWorkspaceBody, /^Project Observer /)

    // Outcome-first, intuitive labels (zh + en).
    for (const [key, zhValue, enValue] of [
      ['statProgress', '大概做到哪了', 'How far along'],
      ['statPhase', '现在在哪个阶段', 'Current stage'],
      ['statConfidence', '观测者有多确定', 'How sure the observer is'],
      ['sectionOverallJudgment', '总体判断', 'Overall judgment'],
      ['sectionMade', '已经做出来的', 'Already made'],
      ['sectionNextSteps', '接下来会看到什么', "What you'll see next"],
      ['sectionRisks', '还需要留意', 'Things to watch'],
      ['sectionModelAdvice', '模型建议', 'Model suggestions'],
      ['sectionSettings', '观测信息与隐私', 'Details & privacy'],
      ['sectionKeyFiles', '关键文件', 'Key files'],
      ['sectionHandoff', '交接摘要', 'Handoff summary'],
      ['sectionRecentChanges', '最近变化', 'Recent changes'],
      ['sectionDetails', '观测信息', 'Observer details'],
      ['sectionScope', '观测对话范围', 'Observed conversations'],
      ['madeEmpty', '还没有记录已经做出来的内容。', 'No completed outcomes are recorded yet.'],
      ['nextUpEmpty', '还没有写下接下来会看到什么。', "Nothing is described yet for what you'll see next."],
      ['watchEmpty', '暂未发现需要留意的地方。', 'Nothing to watch out for yet.'],
      ['modelAdviceEmpty', '还没有模型建议。', 'No model suggestions yet.'],
      ['madeDone', '已完成', 'Done'],
      ['madeActive', '进行中', 'In progress'],
      ['madePending', '待开始', 'Pending'],
      ['confidenceHigh', '高', 'High'],
      ['confidenceMedium', '中', 'Medium'],
      ['confidenceLow', '低', 'Low'],
    ]) {
      assert.equal(zh[key], zhValue, `zh ${key}`)
      assert.equal(en[key], enValue, `en ${key}`)
    }
    assert.match(zh.modelAdviceHint, /技术细节/)
    assert.match(zh.modelAdviceHint, /普通用户可以跳过/)
    assert.match(en.modelAdviceHint, /Technical details/i)
    assert.match(en.modelAdviceHint, /skip/i)
    assert.equal(
      zh.understandingDisclaimer,
      '以下是观测者根据项目文件作出的直观推测，可能不完整或已过时；请以实际成果为准。',
    )
    assert.equal(
      en.understandingDisclaimer,
      'An intuitive inference made by the observer from workspace artifacts; it may be incomplete or stale. Verify against actual outcomes.',
    )
    assert.match(zh.panelEmptyBaselineBody, /总体判断/)
    assert.match(zh.panelEmptyBaselineBody, /接下来会看到什么/)
    assert.match(en.panelEmptyBaselineBody, /overall judgment/i)
    assert.match(en.panelEmptyBaselineBody, /you'll see next/i)
    assert.match(zh.disabledBody, /总体判断/)
    assert.match(zh.disabledBody, /接下来会看到什么/)
    assert.match(en.disabledBody, /overall judgment/i)
    assert.match(en.disabledBody, /what you'll see next/i)
    // Read-only inferred metrics hint + primary correction hint.
    assert.match(zh.metricsHint, /观测者自己推断/)
    assert.match(zh.metricsHint, /自动重新推算/)
    assert.match(zh.metricsHint, /不用手动改/)
    assert.match(zh.metricsHint, /总体判断/)
    assert.match(en.metricsHint, /inferred by the observer/i)
    assert.match(en.metricsHint, /re-estimates them automatically/i)
    assert.match(en.metricsHint, /overall judgment or outcomes/i)
    assert.doesNotMatch(en.metricsHint, /confidence/i)
    assert.doesNotMatch(en.revisionHint, /confidence/i)
    assert.match(zh.revisionHint, /觉得不对的内容/)
    assert.match(zh.revisionHint, /改这里/)
    assert.match(en.revisionHint, /looks wrong/i)
    assert.match(en.revisionHint, /in your own words/i)

    // Old professional labels and prompt-card wording must not survive anywhere in the dictionaries.
    const zhValues = JSON.stringify(zh)
    const enValues = JSON.stringify(en)
    for (const phrase of [
      '下一步产出', 'Next deliverables', '里程碑', 'Milestones', '置信度', '推测把握度',
      'Confidence in estimate', '提示词修订', 'Revise with prompt', '建议下一步',
      'Recommended next steps', '证据置信度', 'Evidence confidence', '修订位置', '修订范围',
      '修改提示词', '应用修改', '修订所选位置', 'Revise selected location',
      '观测者看到的', 'What the observer sees',
    ]) {
      assert.equal(zhValues.includes(phrase), false, `old zh copy remains: ${phrase}`)
      assert.equal(enValues.includes(phrase), false, `old en copy remains: ${phrase}`)
    }
    assert.doesNotMatch(zhValues, /修订/)
    assert.doesNotMatch(zhValues, /下一步/)
    assert.equal(enValues.includes('Revise'), false)
    assert.doesNotMatch(enValues, /prompt-based/i)

    // Old card/editor/renamed keys are gone from both dictionaries.
    for (const key of [
      'actionsEditSnapshot', 'actionsEditSnapshotHint', 'snapshotSavedNotice',
      'editorTitle', 'editorIntro', 'editorPathsHint', 'editorLimitsHint', 'editorRowTitle',
      'editorSave', 'editorCancel', 'editorReset', 'editorResetConfirm', 'editorResetHint',
      'validationProgress', 'validationRowTitle', 'validationDuplicateKeyFile',
      'actionsReviseSnapshot', 'actionsReviseSnapshotHint', 'revisionTitle', 'revisionLocationLabel',
      'revisionScopeLabel', 'revisionScopeWhole', 'revisionScopeItem', 'revisionCurrentLabel',
      'revisionPreviewEmpty', 'fieldChangeSummary', 'fieldMilestone', 'fieldNextStep', 'fieldKeyFile',
      'fieldRisk', 'metaConfidence', 'sectionProgress', 'sectionPhase', 'sectionMilestones',
      'milestonesEmpty', 'nextStepsEmpty', 'risksEmpty', 'evidenceLabel', 'snapshotEditedFieldsLabel',
      'pressureUnknownShort', 'milestoneDone', 'milestoneActive', 'milestonePending', 'milestoneUnknown',
      'sectionUnderstanding',
    ]) {
      assert.equal(Object.hasOwn(en, key), false, `old en key remains: ${key}`)
      assert.equal(Object.hasOwn(zh, key), false, `old zh key remains: ${key}`)
    }
    for (const key of [
      'confidenceHigh', 'confidenceMedium', 'confidenceLow', 'confidenceUnknown',
      'keyFilesEmpty', 'keyFilesAria', 'relatedFilesLabel', 'modalPointLocal',
      'modelAdviceHint', 'modelAdviceEmpty', 'revisionHint', 'revisionComposerTitle',
      'revisionInstructionLabel', 'revisionInstructionPlaceholder', 'revisionInstructionHint',
      'revisionOverrideHint', 'revisionApply', 'revisionApplying', 'revisionCancel',
      'revisionEmptyInstruction', 'revisionInstructionTooLong', 'revisionTargetMissing',
      'revisionSuccess', 'revisionReset', 'revisionResetConfirm', 'revisionResetting',
      'revisionResetHint', 'revisionResetConfirmHint', 'revisionEditItem', 'revisionEditSectionAria',
      'revisionEditItemAria', 'revisionItemSuffix', 'snapshotEditedBadge', 'snapshotEditedAria',
      'snapshotEditedCount', 'snapshotEditedAt', 'snapshotEditedHint', 'snapshotResetNotice',
      'revisionEditItem', 'sectionSettings', 'sectionMade', 'sectionRecentChanges', 'sectionOverallJudgment',
      'metricsHint',
    ]) {
      assert.ok(Object.hasOwn(en, key), `missing en key: ${key}`)
      assert.ok(Object.hasOwn(zh, key), `missing zh key: ${key}`)
    }

    // Inline-fix copy: plain words, privacy disclosure, natural example, item override hint.
    for (const [key, zhValue, enValue] of [
      ['revisionEditItem', '改这里', 'Fix this'],
      ['revisionApply', '就按这个改', 'Apply'],
      ['revisionApplying', '正在按你的话改…', 'Applying your change…'],
      ['revisionCancel', '取消', 'Cancel'],
      ['revisionComposerTitle', '改这里：{location}', 'Fix this: {location}'],
      ['revisionEditSectionAria', '改这里：{field}', 'Fix this: {field}'],
      ['revisionEditItemAria', '改这里：{field} · 第 {index} 项', 'Fix this: {field} · Item {index}'],
      ['revisionItemSuffix', '第 {index} 项', 'Item {index}'],
      ['revisionSuccess', '已按你的话改好：{location}', 'Updated as you asked: {location}'],
      ['revisionReset', '还原观测者版本', 'Reset to observer version'],
      ['revisionResetConfirm', '确认还原？再点一下', 'Confirm reset? Click again'],
      ['revisionResetting', '正在还原…', 'Resetting…'],
      ['snapshotResetNotice', '已还原观测者版本', 'Reset to the observer version'],
      ['snapshotEditedBadge', '已按你的话改过', 'Changed as you asked'],
      ['toggleEditingLocked', '先完成或取消这次修改', 'Apply or cancel your change first'],
    ]) {
      assert.equal(zh[key], zhValue, `zh ${key}`)
      assert.equal(en[key], enValue, `en ${key}`)
    }
    assert.match(zh.revisionHint, /改这里/)
    assert.match(zh.revisionHint, /用你自己的话/)
    assert.match(en.revisionHint, /Fix this/)
    assert.match(en.revisionHint, /in your own words/)
    assert.match(zh.revisionInstructionLabel, /用你自己的话告诉观测者/)
    assert.match(en.revisionInstructionLabel, /in your own words/)
    assert.match(zh.revisionInstructionPlaceholder, /例如/)
    assert.match(zh.revisionInstructionPlaceholder, /30 秒/)
    assert.match(en.revisionInstructionPlaceholder, /For example/)
    assert.match(en.revisionInstructionPlaceholder, /30-second/)
    assert.match(zh.revisionInstructionHint, /只改这一处/)
    assert.match(zh.revisionInstructionHint, /不会重读文件或记忆/)
    assert.match(zh.revisionInstructionHint, /模型路由/)
    assert.match(zh.revisionInstructionHint, /敏感信息/)
    assert.match(en.revisionInstructionHint, /Only this spot changes/)
    assert.match(en.revisionInstructionHint, /not re-read/)
    assert.match(en.revisionInstructionHint, /selected model route/)
    assert.match(en.revisionInstructionHint, /sensitive info/)
    assert.match(zh.revisionOverrideHint, /固定整段内容/)
    assert.match(zh.revisionOverrideHint, /还原观测者版本/)
    assert.match(en.revisionOverrideHint, /whole list/)
    assert.match(en.revisionOverrideHint, /reset to the observer version/)
    assert.match(zh.revisionEmptyInstruction, /先写一句/)
    assert.match(en.revisionEmptyInstruction, /short note/)
    assert.match(zh.revisionInstructionTooLong, /\{max\}/)
    assert.match(en.revisionInstructionTooLong, /\{max\}/)
    assert.match(zh.revisionTargetMissing, /位置已经变了/)
    assert.match(en.revisionTargetMissing, /spot has changed/)
    assert.match(zh.revisionResetHint, /清除所有/)
    assert.match(en.revisionResetHint, /clears everything/)
    assert.match(zh.revisionResetConfirmHint, /再点一下/)
    assert.match(en.revisionResetConfirmHint, /Click again/)
    assert.match(zh.revisionResetConfirm, /确认还原/)
    assert.match(en.revisionResetConfirm, /Confirm reset/)
    assert.match(zh.errorCodeInvalidTarget, /位置/)
    assert.match(en.errorCodeInvalidTarget, /spot/)
    assert.match(zh.errorCodeRevisionFailed, /模型/)
    assert.match(en.errorCodeRevisionFailed, /model/)
    assert.match(zh.errorCodeInvalidPaths, /文件/)
    assert.match(en.errorCodeInvalidPaths, /files/)
    assert.match(zh.errorCodeInvalidSnapshot, /内容/)
    assert.match(en.errorCodeInvalidSnapshot, /content/)
    assert.match(zh.errorDetail, /\{detail\}/)
    assert.match(en.errorDetail, /\{detail\}/)

    // Manual-edit indicator and privacy copy.
    assert.match(zh.snapshotEditedAria, /按你的话改过/)
    assert.match(en.snapshotEditedAria, /changed as you asked/i)
    assert.match(zh.snapshotEditedCount, /\{count\}/)
    assert.match(en.snapshotEditedCount, /\{count\}/)
    assert.match(zh.snapshotEditedAt, /\{time\}/)
    assert.match(en.snapshotEditedAt, /\{time\}/)
    assert.match(zh.snapshotEditedHint, /自动观测/)
    assert.match(zh.snapshotEditedHint, /本机/)
    assert.match(zh.snapshotEditedHint, /模型路由/)
    assert.match(zh.snapshotEditedHint, /敏感信息/)
    assert.match(zh.snapshotEditedHint, /路径/)
    assert.match(en.snapshotEditedHint, /automatic observations/i)
    assert.match(en.snapshotEditedHint, /model route/i)
    assert.match(en.snapshotEditedHint, /sensitive information/i)
    assert.match(en.snapshotEditedHint, /paths/i)
    assert.match(zh.privacyBody, /观测记忆/)
    assert.match(zh.privacyBody, /本机/)
    assert.match(zh.privacyBody, /\{file\}/)
    assert.match(zh.privacyBody, /模型路由/)
    assert.match(zh.privacyBody, /不会读取/)
    assert.match(zh.privacyBody, /你的修改/)
    assert.match(zh.privacyBody, /“改这里”/)
    assert.match(zh.privacyBody, /敏感信息/)
    assert.match(en.privacyBody, /observer memory/i)
    assert.match(en.privacyBody, /on this machine/i)
    assert.match(en.privacyBody, /\{file\}/)
    assert.match(en.privacyBody, /model route/i)
    assert.match(en.privacyBody, /never read/i)
    assert.match(en.privacyBody, /your changes/i)
    assert.match(en.privacyBody, /“Fix this”/)
    assert.match(en.privacyBody, /sensitive information/i)
    assert.match(zh.privacyBodyGeneric, /本机/)
    assert.match(zh.privacyBodyGeneric, /模型路由/)
    assert.match(zh.privacyBodyGeneric, /敏感信息/)
    assert.doesNotMatch(zh.privacyBodyGeneric, /不会读取/)
    assert.match(en.privacyBodyGeneric, /on this machine/i)
    assert.match(en.privacyBodyGeneric, /model route/i)
    assert.match(en.privacyBodyGeneric, /sensitive information/i)
    assert.doesNotMatch(en.privacyBodyGeneric, /never read/i)
    assert.match(zh.modalPointHandoff, /交接阈值/)
    assert.match(zh.modalPointLocal, /本机/)
    assert.match(en.modalPointLocal, /locally/i)

    // Observed-conversation scope copy stays intact (R1/R2).
    assert.equal(zh.scopeSummary, '已纳入 {included} / {total} 个对话')
    assert.match(en.scopeSummary, /\{included\}/)
    assert.match(en.scopeSummary, /\{total\}/)
    assert.equal(zh.scopeIncludeAll, '全部纳入')
    assert.equal(en.scopeIncludeAll, 'Include all')
    assert.equal(zh.scopeOnlyCurrent, '仅当前对话')
    assert.equal(en.scopeOnlyCurrent, 'Only this conversation')
    assert.match(zh.scopeOnlyCurrentHint, /之后新建的对话/)
    assert.match(en.scopeOnlyCurrentHint, /created later/i)
    assert.equal(zh.scopeExcludedNotice, '此对话已排除在观测范围之外：本对话不会触发扫描、压力更新与自动交接；仍可手动注入，共享快照仍会更新。')
    assert.match(en.scopeExcludedNotice, /excluded from the observed scope/i)
    assert.match(en.scopeExcludedNotice, /scans, pressure updates, or automatic handoff/i)
    assert.match(en.scopeExcludedNotice, /manual injection/i)
    assert.match(zh.scopeExcludedInline, /压力更新/)
    assert.match(en.scopeExcludedInline, /pressure updates/i)
    assert.match(zh.scopeHint, /侧边对话/)
    assert.match(zh.scopeHint, /子代理/)
    assert.match(zh.scopeHint, /回退对话/)
    assert.match(zh.scopeHint, /新建对话默认纳入/)
    assert.match(zh.scopeHint, /定时扫描与手动刷新/)
    assert.match(zh.scopeHint, /不读取任何对话内容/)
    assert.match(en.scopeHint, /Side, subagent, and rewind/i)
    assert.match(en.scopeHint, /included by default/i)
    assert.match(en.scopeHint, /periodic scans and manual refresh/i)
    assert.match(en.scopeHint, /never reads conversation content/i)
    assert.match(zh.scopeOriginIneligible, /不自动观测/)
    assert.match(en.scopeOriginIneligible, /not auto-observed/i)
    assert.match(zh.scopeOriginIneligibleHint, /开关仅用于记录排除名单/)
    assert.match(en.scopeOriginIneligibleHint, /exclusion list/i)
    assert.match(zh.scopeReincludeCurrent, /重新纳入/)
    assert.match(en.scopeReincludeCurrent, /include this conversation again/i)
    assert.match(zh.handoffScopeExcluded, /不会自动交接/)
    assert.match(zh.handoffScopeExcluded, /手动注入/)
    assert.match(en.handoffScopeExcluded, /automatic handoff/i)
    assert.match(en.handoffScopeExcluded, /manually/i)
    assert.equal(zh.scopeCurrentBadge, '当前对话')
    assert.equal(en.scopeCurrentBadge, 'Current')
    assert.match(zh.scopeToggleLabel, /\{name\}/)
    assert.match(en.scopeToggleLabel, /\{name\}/)
    assert.match(zh.scopeIneligibleToggleLabel, /\{name\}/)
    assert.match(zh.scopeIneligibleToggleLabel, /\{origin\}/)
    assert.match(zh.scopeIneligibleToggleLabel, /不自动观测/)
    assert.match(zh.scopeIneligibleToggleLabel, /排除名单/)
    assert.match(en.scopeIneligibleToggleLabel, /\{name\}/)
    assert.match(en.scopeIneligibleToggleLabel, /\{origin\}/)
    assert.match(en.scopeIneligibleToggleLabel, /not auto-observed/i)
    assert.match(en.scopeIneligibleToggleLabel, /exclusion list/i)
    assert.match(zh.scopeCurrentSwitchLabel, /\{label\}/)
    assert.match(zh.scopeCurrentSwitchLabel, /当前对话/)
    assert.match(en.scopeCurrentSwitchLabel, /\{label\}/)
    assert.match(en.scopeCurrentSwitchLabel, /current conversation/i)
    assert.match(zh.scopeSummaryWithIneligible, /已纳入 \{included\} \/ \{total\} 个对话/)
    assert.match(zh.scopeSummaryWithIneligible, /\{ineligible\}/)
    assert.match(zh.scopeSummaryWithIneligible, /不自动观测/)
    assert.match(en.scopeSummaryWithIneligible, /\{included\} of \{total\} conversations included/)
    assert.match(en.scopeSummaryWithIneligible, /\{ineligible\}/)
    assert.match(en.scopeSummaryWithIneligible, /not auto-observed/i)
    assert.match(zh.scopeShortId, /\{id\}/)
    assert.match(en.scopeShortId, /\{id\}/)

    // Tab type: identity, guide entry order/icon, live localized labels.
    assert.equal(fake.tabTypes.length, 1)
    const definition = fake.tabTypes[0]
    assert.equal(definition.id, 'dsh-project-observer')
    assert.equal(definition.kind, 'project-observer')
    assert.equal(definition.title(), 'Project Observer')
    assert.equal(definition.guide.length, 1)
    const guide = definition.guide[0]
    assert.equal(guide.id, 'project-observer')
    assert.equal(guide.order, 35)
    assert.equal(guide.title(), 'Project Observer')
    assert.ok(guide.description().length > 10)
    assert.equal(typeof guide.icon, 'function')
    const glyph = guide.icon({ size: 22, className: 'po-test' })
    assert.equal(glyph.type, 'svg')
    assert.equal(glyph.props.width, 22)
    locale.setActive('zh')
    assert.equal(definition.title(), '项目观测者（预览版）')
    assert.equal(guide.title(), '项目观测者（预览版）')
    assert.equal(guide.description(), '观测项目产物，交接给新对话')
    locale.setActive('en')

    // Slot registrations: body, title, overlay.
    assert.deepEqual(fake.slotInjectCalls.sort(), ['shell.overlay', 'sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
    const body = fake.slotRegistrations.find((record) => record.options.name === 'sidebar.right.pane.tab')
    const title = fake.slotRegistrations.find((record) => record.options.name === 'sidebar.right.pane.tab.title')
    const overlay = fake.slotRegistrations.find((record) => record.options.name === 'shell.overlay')
    assert.ok(body && title && overlay)
    assert.equal(body.options.key, 'dsh-project-observer')
    assert.equal(body.options.locale, 'projectObserver')
    assert.equal(typeof body.component, 'function')
    assert.equal(title.options.key, 'dsh-project-observer')
    assert.equal(typeof title.component, 'function')
    assert.equal(overlay.options.id, 'project-observer.opt-in')
    assert.equal(overlay.options.locale, 'projectObserver')
    assert.equal(typeof overlay.component, 'function')

    // Injected faces: panel actions, title status hook, overlay enable.
    const panelFace = body.options.inject('sess-1')
    assert.equal(typeof panelFace.reportStatus, 'function')
    assert.equal(typeof panelFace.getLocaleId, 'function')
    assert.equal(panelFace.getLocaleId(), 'en')
    assert.equal(panelFace.canStartNewConversation(), true)
    panelFace.startNewConversation('ws-1')
    assert.deepEqual(uiWorkspace.started, ['ws-1'])
    assert.equal(typeof panelFace.startNewConversation, 'function')

    const titleFace = title.options.inject('sess-1')
    assert.equal(typeof titleFace.hooks.observerStatus.getSnapshot, 'function')
    assert.equal(typeof titleFace.hooks.observerStatus.subscribe, 'function')
    panelFace.reportStatus('scanning')
    assert.equal(titleFace.hooks.observerStatus.getSnapshot()['sess-1'], 'scanning')
    panelFace.reportStatus(undefined)
    assert.equal(titleFace.hooks.observerStatus.getSnapshot()['sess-1'], undefined)
    let notified = 0
    const unsubscribe = titleFace.hooks.observerStatus.subscribe(() => { notified += 1 })
    panelFace.reportStatus('idle')
    assert.equal(notified, 1)
    unsubscribe()

    const overlayFace = overlay.options.inject()
    assert.equal(typeof overlayFace.enableWorkspace, 'function')

    // Overlay component degrades safely when useWorkspaces is absent.
    const t = locale.bind('projectObserver')
    assert.equal(overlay.component({ t }), null)

    fake.dispose()
    assert.equal(fake.tabTypes.length, 0)
    assert.equal(fake.slotRegistrations.length, 0)
    assert.equal(fake.slotInjectCalls.length, 3)
    assert.deepEqual(sidebar.listenerCounts(), { mounted: 0, openTabs: 0 })
    assert.equal(sidebar.closeHandlerCount(), 0)
    assert.equal(locale.registered.length, 0)
    assert.equal(fakeReact.calls.createElement >= 1, true)
  } finally {
    restoreFetch()
  }
})

test('panel hides new-conversation entry when uiWorkspace is unavailable', () => {
  const fake = createFakeCtx({ uiWorkspace: undefined })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  try {
    plug.apply(fake.ctx)
    const body = fake.slotRegistrations.find((record) => record.options.name === 'sidebar.right.pane.tab')
    const face = body.options.inject('sess-1')
    assert.equal(face.canStartNewConversation(), false)
    assert.throws(() => face.startNewConversation('ws-1'), (error) => error.code === 'ui-workspace-unavailable')
    fake.dispose()
  } finally {
    restoreFetch()
  }
})

test('auto-open opens once for enabled sessions and supports retry before store adoption', async () => {
  const sidebar = createFakeSidebar()
  const fake = createFakeCtx({ sidebar })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  fetchMock.setHandler(async (url) => {
    assert.match(url, /^api\/project-observer\.state\?/)
    return { status: 200, body: makeStateView() }
  })
  try {
    plug.apply(fake.ctx)
    // The sidebar store is not adopted yet on the first attempt; retry opens it.
    sidebar.failNextOpenTab(1)
    sidebar.setMounted('s-1')
    await flush(10)
    assert.equal(sidebar.calls.openTab.length, 1)
    await flush(250)
    assert.equal(sidebar.calls.openTab.length, 2)
    assert.equal(sidebar.openTabs.getSnapshot().length, 1)
    assert.equal(sidebar.openTabs.getSnapshot()[0].kind, 'project-observer')
    assert.equal(fetchMock.requests.length, 1)
    assert.equal(fetchMock.requests[0].url, 'api/project-observer.state?sessionId=s-1')
    assert.equal(fetchMock.requests[0].init.method, 'GET')
    assert.equal(fetchMock.requests[0].init.credentials, 'same-origin')
    assert.equal(fetchMock.requests[0].init.cache, 'no-store')

    // Closing the tab marks the session handled; mounting it again never reopens.
    sidebar.closeTab('s-1')
    sidebar.setMounted(undefined)
    sidebar.setMounted('s-1')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 2)
    assert.equal(fetchMock.requests.length, 1)

    // A different enabled session auto-opens once.
    sidebar.setMounted('s-2')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 3)
    assert.equal(fetchMock.requests.length, 2)
    assert.equal(fetchMock.requests[1].url, 'api/project-observer.state?sessionId=s-2')

    fake.dispose()
    assert.deepEqual(sidebar.listenerCounts(), { mounted: 0, openTabs: 0 })
    assert.equal(sidebar.closeHandlerCount(), 0)
  } finally {
    fake.dispose()
    restoreFetch()
  }
})

test('auto-open does not steal focus from an existing tab and respects autoOpen/disabled', async () => {
  // Existing observer tab for s-1: no fetch and no openTab.
  {
    const sidebar = createFakeSidebar()
    sidebar.addOpenTab('s-1')
    const fake = createFakeCtx({ sidebar })
    const { plug } = createPluginFactory()
    const fetchMock = createFetchMock()
    const restoreFetch = installFetch(fetchMock)
    fetchMock.setHandler(async () => ({ status: 200, body: makeStateView() }))
    try {
      plug.apply(fake.ctx)
      sidebar.setMounted('s-1')
      await flush(20)
      assert.equal(sidebar.calls.openTab.length, 0)
      assert.equal(fetchMock.requests.length, 0)
      fake.dispose()
    } finally {
      restoreFetch()
    }
  }

  // autoOpen=false and disabled states never open.
  {
    const sidebar = createFakeSidebar()
    const fake = createFakeCtx({ sidebar })
    const { plug } = createPluginFactory()
    const fetchMock = createFetchMock()
    const restoreFetch = installFetch(fetchMock)
    fetchMock.setHandler(async (url) => {
      if (url.includes('sessionId=s-autoopen-off')) {
        return {
          status: 200,
          body: makeStateView({ observer: { config: { scanIntervalMs: 30000, pressureThreshold: 0.8, autoHandoff: true, autoOpen: false, language: 'en' } } }),
        }
      }
      if (url.includes('sessionId=s-disabled')) {
        return {
          status: 200,
          body: makeStateView({
            workspace: { enabled: false },
            observer: {
              enabled: false,
              status: 'disabled',
              session: { sessionId: 's-disabled', handoffInjected: false, handoffInjectedAt: null, injectionPending: false, isNewConversation: true, autoHandoffReady: false, isLive: true },
            },
          }),
        }
      }
      return { status: 200, body: makeStateView() }
    })
    try {
      plug.apply(fake.ctx)
      sidebar.setMounted('s-autoopen-off')
      await flush(20)
      assert.equal(sidebar.calls.openTab.length, 0)
      sidebar.setMounted('s-disabled')
      await flush(20)
      assert.equal(sidebar.calls.openTab.length, 0)
      fake.dispose()
    } finally {
      restoreFetch()
    }
  }
})

test('closing the observer tab during the state fetch prevents auto-open', async () => {
  const sidebar = createFakeSidebar()
  const fake = createFakeCtx({ sidebar })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  let resolveFetch
  fetchMock.setHandler(() => new Promise((resolve) => { resolveFetch = resolve }))
  try {
    plug.apply(fake.ctx)
    sidebar.setMounted('s-1')
    await flush(10)
    sidebar.closeTab('s-1')
    resolveFetch({ status: 200, body: makeStateView() })
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 0)
    fake.dispose()
  } finally {
    fake.dispose()
    restoreFetch()
  }
})

test('auto-open skips narrow viewports on mount but opens after explicit opt-in', async () => {
  const previousWindow = globalThis.window
  globalThis.window = { innerWidth: 390, addEventListener() {}, removeEventListener() {} }
  const sidebar = createFakeSidebar()
  const fake = createFakeCtx({ sidebar })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  fetchMock.setHandler(async () => ({ status: 200, body: makeStateView() }))
  try {
    plug.apply(fake.ctx)
    sidebar.setMounted('s-1')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 0)
    assert.equal(fetchMock.requests.length, 0)

    const overlay = fake.slotRegistrations.find((record) => record.options.name === 'shell.overlay')
    const face = overlay.options.inject()
    await face.enableWorkspace('ws-1')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 1)
    assert.equal(sidebar.calls.openTab[0], 'project-observer')
    fake.dispose()
  } finally {
    fake.dispose()
    restoreFetch()
    globalThis.window = previousWindow
  }
})

test('auto-open leaves another content tab alone and replaces the guide tab', async () => {
  // Existing Files tab: auto-open must not steal the user's active content tab.
  {
    const sidebar = createFakeSidebar()
    sidebar.addOpenTab('s-files', 'files')
    const fake = createFakeCtx({ sidebar })
    const { plug } = createPluginFactory()
    const fetchMock = createFetchMock()
    const restoreFetch = installFetch(fetchMock)
    fetchMock.setHandler(async () => ({ status: 200, body: makeStateView() }))
    try {
      plug.apply(fake.ctx)
      sidebar.setMounted('s-files')
      await flush(30)
      assert.equal(sidebar.calls.openTab.length, 0)
      fake.dispose()
    } finally {
      fake.dispose()
      restoreFetch()
    }
  }
  // Guide is the only tab: replace it like a guide-entry click.
  {
    const sidebar = createFakeSidebar()
    sidebar.addOpenTab('s-guide', 'guide')
    sidebar.setActive({ id: 'tab-1', kind: 'guide' })
    const fake = createFakeCtx({ sidebar })
    const { plug } = createPluginFactory()
    const fetchMock = createFetchMock()
    const restoreFetch = installFetch(fetchMock)
    fetchMock.setHandler(async () => ({ status: 200, body: makeStateView({ observer: { session: { sessionId: 's-guide' } } }) }))
    try {
      plug.apply(fake.ctx)
      sidebar.setMounted('s-guide')
      await flush(20)
      assert.equal(sidebar.calls.openTab.length, 1)
      assert.deepEqual(sidebar.calls.openTabOptions[0], { replaceTab: 'tab-1' })
      fake.dispose()
    } finally {
      fake.dispose()
      restoreFetch()
    }
  }
})

test('workspace opt-in POSTs enable and auto-opens only for the matching workspace session', async () => {
  const sidebar = createFakeSidebar()
  const fake = createFakeCtx({ sidebar })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  let enabled = false
  fetchMock.setHandler(async (url, init) => {
    if (url === 'api/project-observer.enable') {
      assert.equal(init.method, 'POST')
      assert.equal(init.credentials, 'same-origin')
      assert.equal(init.headers['Content-Type'], 'application/json')
      const body = JSON.parse(init.body)
      assert.deepEqual(body, { enabled: true, workspaceId: 'ws-1' })
      enabled = true
      return { status: 200, body: makeStateView() }
    }
    if (url.startsWith('api/project-observer.state?')) {
      const state = makeStateView({ observer: { enabled, status: enabled ? 'queued' : 'disabled' } })
      return { status: 200, body: state }
    }
    throw new Error(`unexpected request ${init.method || 'GET'} ${url}`)
  })
  try {
    plug.apply(fake.ctx)
    sidebar.setMounted('s-1')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 0)

    const overlay = fake.slotRegistrations.find((record) => record.options.name === 'shell.overlay')
    const face = overlay.options.inject()
    await face.enableWorkspace('ws-1')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 1)
    assert.equal(sidebar.calls.openTab[0], 'project-observer')
    assert.equal(sidebar.openTabs.getSnapshot()[0].sessionId, 's-1')
    const postRequests = fetchMock.requests.filter((request) => request.url === 'api/project-observer.enable')
    assert.equal(postRequests.length, 1)
    const stateRequests = fetchMock.requests.filter((request) => request.url.startsWith('api/project-observer.state?'))
    assert.equal(stateRequests.length, 2)
    assert.equal(stateRequests[1].url, 'api/project-observer.state?sessionId=s-1')
    fake.dispose()
  } finally {
    fake.dispose()
    restoreFetch()
  }
})

test('workspace opt-in does not auto-open when the mounted session belongs to another workspace', async () => {
  const sidebar = createFakeSidebar()
  const fake = createFakeCtx({ sidebar })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  let stateCalls = 0
  fetchMock.setHandler(async (url, init) => {
    if (url === 'api/project-observer.enable') {
      return { status: 200, body: makeStateView({ workspace: { workspaceId: 'ws-1' } }) }
    }
    if (url.startsWith('api/project-observer.state?')) {
      stateCalls += 1
      // The first check (session mount) finds the observer off; the second
      // check after enabling ws-1 finds this session's workspace already on.
      const on = stateCalls >= 2
      return {
        status: 200,
        body: makeStateView({
          workspace: { workspaceId: 'ws-other', title: 'Other' },
          observer: {
            enabled: on,
            status: on ? 'idle' : 'disabled',
          },
        }),
      }
    }
    throw new Error(`unexpected request ${init.method || 'GET'} ${url}`)
  })
  try {
    plug.apply(fake.ctx)
    sidebar.setMounted('s-1')
    await flush(20)
    const overlay = fake.slotRegistrations.find((record) => record.options.name === 'shell.overlay')
    await overlay.options.inject().enableWorkspace('ws-1')
    await flush(20)
    assert.equal(stateCalls, 2)
    assert.equal(sidebar.calls.openTab.length, 0)
    fake.dispose()
  } finally {
    fake.dispose()
    restoreFetch()
  }
})

test('static accessibility, disclosure, and modal contract markers are present', async () => {
  const source = await readFile(CLIENT_PATH, 'utf8')
  for (const marker of [
    "role: 'switch'",
    "'aria-checked': enabled",
    "role: 'progressbar'",
    'aria-valuemin',
    'aria-valuemax',
    'aria-valuenow',
    "role: 'dialog'",
    "'aria-modal': 'true'",
    "'aria-labelledby': titleId",
    "role: 'alert'",
    "role: 'status'",
    "role: 'region'",
    'aria-label',
    "'aria-expanded'",
    "'aria-controls'",
    "'aria-describedby'",
    "'aria-busy'",
    'aria-labelledby',
    'tabIndex: -1',
    'po-modal-root',
    'pointer-events: auto',
    "event.key === 'Escape'",
    "event.key !== 'Tab'",
    'previouslyFocused',
    'skipRef',
    'useDocumentPortal',
    "event.key.toLowerCase() === 'w'",
    'po-modal-later',
    'modalPointLocal',
    'data-confidence',
    'prefers-reduced-motion',
    'focus-visible',
    'po-disclosure',
    'po-composer',
    'po-edited-note',
  ]) {
    assert.ok(source.includes(marker), `missing accessibility marker: ${marker}`)
  }
  // The overlay is a fixed, pointer-events-auto layer; the host's overlay layer
  // is click-through, so the root must opt back in.
  assert.match(source, /\.po-modal-root\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*pointer-events:\s*auto;/)
  // Collapsible headers are real buttons with aria-expanded/aria-controls and
  // composer forms are inline (no dialog, no selectors, Escape cancels).
  assert.match(source, /'aria-expanded': open === true \? 'true' : 'false',/)
  assert.match(source, /'aria-controls': bodyId,/)
  assert.equal(/h\('select'/.test(source), false, 'no select elements remain in the panel')
  assert.equal(/h\('dialog'/.test(source), false, 'the inline composer is not a dialog')
})

test('outcome-first layout, bottom disclosures, inline fixes, and modelAdvice wiring are present', async () => {
  const source = await readFile(CLIENT_PATH, 'utf8')

  // Canonical editable fields + modelAdvice layer + plain location labels.
  assert.match(source, /const EDITABLE_SNAPSHOT_FIELDS = \[\s*\n\s*'understanding',\s*\n\s*'phase',\s*\n\s*'progress',\s*\n\s*'confidence',\s*\n\s*'milestones',\s*\n\s*'nextSteps',\s*\n\s*'keyFiles',\s*\n\s*'risks',\s*\n\s*'handoff',\s*\n\s*'changeSummary',\s*\n\s*'modelAdvice',\s*\n\s*\];/)
  assert.ok(source.includes("const SNAPSHOT_LIST_FIELDS = ['milestones', 'nextSteps', 'keyFiles', 'risks', 'modelAdvice'];"))
  const revisionUiTargets = "['understanding', 'milestones', 'nextSteps', 'risks', 'modelAdvice', 'keyFiles', 'handoff', 'changeSummary']"
  assert.ok(source.includes(`const REVISION_UI_TARGET_FIELDS = ${revisionUiTargets};`))
  assert.equal(revisionUiTargets.includes("'progress'"), false, 'inferred metrics are not UI revision targets')
  assert.equal(revisionUiTargets.includes("'phase'"), false)
  assert.equal(revisionUiTargets.includes("'confidence'"), false)
  assert.ok(source.includes("const ADVICE_SNAPSHOT_FIELDS = ['modelAdvice', 'keyFiles', 'handoff', 'changeSummary'];"))
  assert.ok(source.includes('const REVISION_INSTRUCTION_MAX = 600;'))
  assert.match(source, /const SNAPSHOT_FIELD_LABEL_KEYS = \{[\s\S]*?understanding: 'sectionOverallJudgment',[\s\S]*?phase: 'statPhase',[\s\S]*?progress: 'statProgress',[\s\S]*?confidence: 'statConfidence',[\s\S]*?milestones: 'sectionMade',[\s\S]*?nextSteps: 'sectionNextSteps',[\s\S]*?keyFiles: 'sectionKeyFiles',[\s\S]*?risks: 'sectionRisks',[\s\S]*?handoff: 'sectionHandoff',[\s\S]*?changeSummary: 'sectionRecentChanges',[\s\S]*?modelAdvice: 'sectionModelAdvice',[\s\S]*?\};/)

  // Components and helpers for the revamped panel.
  for (const marker of [
    'function normalizeModelAdvice(value) {',
    'function revisionTargetIsValid(observer, field, index) {',
    'function revisionTargetOf(field, index) {',
    'function formatRevisionLocation(t, field, index) {',
    'function revisionAction(t, revision, field, index, options) {',
    'function revisionComposer(t, revision, field, index) {',
    'function revisionComposerFallback(t, revision, field, renderedIndices) {',
    'function InlineComposer({',
    'function Disclosure({ t, panelId, id, icon, title, meta, headTitle, open, locked, lockedHint, onToggle, children }) {',
    'function EditedMark({ t, show }) {',
    'function OverviewCard({ t, observer, localeId, pressureInfo, threshold, highPressure, pressureUiEnabled, busy, onRefresh, editedFields }) {',
    'function MadeSection({ t, milestones, revision, edited }) {',
    'function NextStepsSection({ t, nextSteps, revision, edited }) {',
    'function RisksSection({ t, risks, revision, edited }) {',
    'function ModelAdviceSection({ t, advice, revision, edited }) {',
    'function KeyFilesSection({ t, keyFiles, revision, edited }) {',
    'function RecentChangesSection({ t, observer, localeId, revision, edited }) {',
    'function HandoffSection({ t, observer, localeId, sessionInfo, scopeExcluded, revision, edited }) {',
    'function SnapshotEditedNote({ t, panelId, snapshotEdit, localeId, busy, revisionActive, resetArmed, resetting, errorText, onReset, onDismissError }) {',
    'function ScopeSection({',
    'function ScopeSectionWithTitles(props) {',
  ]) {
    assert.ok(source.includes(marker), `missing revamp marker: ${marker}`)
  }

  // Inferred metrics and pressure are read-only: the overview card renders no
  // 改这里 action and no composer, and carries the auto-recompute hint.
  const overviewFnAt = source.indexOf('function OverviewCard({')
  const pressureFnAt = source.indexOf('function PressureBanner(', overviewFnAt)
  const overviewFn = source.slice(overviewFnAt, pressureFnAt)
  assert.equal(overviewFn.includes('revisionAction('), false, 'no edit action on overview metrics or pressure')
  assert.equal(overviewFn.includes('revisionComposer('), false, 'no composer inside the overview card')
  assert.equal(overviewFn.includes('data-editing'), false)
  assert.ok(overviewFn.includes("t('metricsHint')"), 'overview explains automatic inference/recompute')
  assert.equal(/revision(?:Action|Composer)\(t, revision, '(?:progress|phase|confidence)'/.test(source), false, 'metrics are never revision UI targets')
  // 总体判断 is the primary correction path (subtle brand emphasis).
  const understandingFnAt = source.indexOf('function UnderstandingSection(')
  const madeFnCheckAt = source.indexOf('function MadeSection(', understandingFnAt)
  const understandingFn = source.slice(understandingFnAt, madeFnCheckAt)
  assert.ok(understandingFn.includes("t('sectionOverallJudgment')"))
  assert.ok(understandingFn.includes("revisionAction(t, revision, 'understanding', null, { emphasis: true })"))
  // Fewer affordances: only section-level subtle actions for key files; key files
  // never gets item-level actions or composers; handoff/changeSummary are subtle.
  const keyFilesFnAt = source.indexOf('function KeyFilesSection(')
  const risksFnCheckAt = source.indexOf('function RisksSection(', keyFilesFnAt)
  const keyFilesFn = source.slice(keyFilesFnAt, risksFnCheckAt)
  assert.equal(/revisionAction\(t, revision, 'keyFiles', item/.test(keyFilesFn), false, 'no item-level key-file edit action')
  assert.equal(/revisionComposer\(t, revision, 'keyFiles', item/.test(keyFilesFn), false, 'no item-level key-file composer')
  assert.equal(keyFilesFn.includes('revisionComposerFallback'), false)
  assert.ok(keyFilesFn.includes("revisionAction(t, revision, 'keyFiles', null)"))
  assert.match(source, /field === 'keyFiles' \|\| field === 'handoff' \|\| field === 'changeSummary'/)
  // revisionAction refuses non-UI targets and revisionTargetIsValid follows the UI list.
  assert.match(source, /if \(REVISION_UI_TARGET_FIELDS\.indexOf\(field\) === -1\) return null;/)
  assert.match(source, /if \(typeof field !== 'string' \|\| REVISION_UI_TARGET_FIELDS\.indexOf\(field\) === -1\) return false;/)
  assert.match(source, /if \(typeof field !== 'string' \|\| REVISION_UI_TARGET_FIELDS\.indexOf\(field\) === -1\) return;\n\s*const nextField = field;/)

  // Main sections render in outcome order, derived from milestones/nextSteps/risks.
  const overviewAt = source.indexOf("key: 'overview',")
  const understandingAt = source.indexOf("key: 'understanding',")
  const madeAt = source.indexOf("key: 'made',")
  const nextAt = source.indexOf("key: 'next-steps',")
  const risksAt = source.indexOf("key: 'risks',")
  const settingsAt = source.indexOf("key: 'settings',")
  const adviceAt = source.indexOf("key: 'advice',")
  for (const at of [overviewAt, understandingAt, madeAt, nextAt, risksAt, settingsAt, adviceAt]) {
    assert.ok(at !== -1, 'missing panel section push')
  }
  assert.ok(overviewAt < understandingAt && understandingAt < madeAt && madeAt < nextAt && nextAt < risksAt, 'outcome sections are ordered')
  assert.ok(risksAt < settingsAt && settingsAt < adviceAt, 'disclosures sit at the bottom, model suggestions last')
  const scrollAssignmentAt = source.indexOf('scrollChildren = [...banners, ...sections];')
  assert.ok(adviceAt < scrollAssignmentAt, 'model suggestions is the last content section')
  // Settings body order: scope, details, privacy. Advice body order: model advice,
  // key files, handoff, recent changes.
  const settingsBuildAt = source.indexOf('const settingsChildren = [];')
  const adviceBuildAt = source.indexOf('const adviceChildren = [')
  assert.ok(settingsBuildAt !== -1 && adviceBuildAt > settingsBuildAt, 'disclosure bodies located')
  const settingsBlock = source.slice(settingsBuildAt, adviceBuildAt)
  assert.ok(settingsBlock.indexOf("key: 'scope'") < settingsBlock.indexOf("key: 'details'"))
  assert.ok(settingsBlock.indexOf("key: 'details'") < settingsBlock.indexOf("key: 'privacy'"))
  const adviceBlock = source.slice(adviceBuildAt, scrollAssignmentAt)
  for (const [left, right] of [["key: 'model-advice'", "key: 'key-files'"], ["key: 'key-files'", "key: 'handoff'"], ["key: 'handoff'", "key: 'recent-changes'"]]) {
    assert.ok(adviceBlock.indexOf(left) !== -1 && adviceBlock.indexOf(left) < adviceBlock.indexOf(right), `advice order ${left} < ${right}`)
  }
  // Outcome sections never render evidence/files chips: only the model-suggestions
  // layer (modelAdvice, key files, recent changes) shows paths.
  const madeFnAt = source.indexOf('function MadeSection(')
  const nextFnAt = source.indexOf('function NextStepsSection(', madeFnAt)
  const risksFnAt = source.indexOf('function RisksSection(', nextFnAt)
  assert.ok(madeFnAt !== -1 && nextFnAt > madeFnAt && risksFnAt > nextFnAt, 'outcome section functions located')
  const itemPathsFnAt = source.indexOf('function ItemPaths(', nextFnAt)
  assert.ok(itemPathsFnAt > nextFnAt && itemPathsFnAt < risksFnAt, 'ItemPaths helper located')
  const madeFn = source.slice(madeFnAt, nextFnAt)
  const nextFn = source.slice(nextFnAt, itemPathsFnAt)
  assert.equal(madeFn.includes('evidence'), false, 'milestone evidence is not rendered in the main view')
  assert.equal(madeFn.includes('ItemPaths'), false)
  assert.equal(madeFn.includes('normalizePathList'), false)
  assert.equal(nextFn.includes('ItemPaths'), false)
  assert.equal(nextFn.includes('files'), false, 'next-step files are not rendered in the main view')
  assert.equal(nextFn.includes('normalizePathList'), false)
  assert.equal(/normalizePathList\(raw\.evidence\)/.test(source), false)
  // The only raw.files normalization is for modelAdvice (the technical layer).
  assert.equal((source.match(/normalizePathList\(raw\.files\)/g) || []).length, 1)
  const adviceFnAt = source.indexOf('function ModelAdviceSection(')
  const keyFnAt = source.indexOf('function KeyFilesSection(', adviceFnAt)
  const adviceFn = source.slice(adviceFnAt, keyFnAt)
  assert.ok(adviceFn.includes('normalizeModelAdvice(advice)'))
  assert.ok(adviceFn.includes("h(ItemPaths, { t, label: t('relatedFilesLabel'), paths: item.files })"))

  // Disclosures: default collapsed, controlled, with the settings header meta.
  assert.match(source, /const \[settingsOpen, setSettingsOpen\] = useState\(false\);/)
  assert.match(source, /const \[adviceOpen, setAdviceOpen\] = useState\(false\);/)
  assert.match(source, /open: settingsOpen,\n\s*onToggle: onToggleSettings,/)
  assert.match(source, /open: adviceOpen,\n\s*locked: revisionInAdvice,\n\s*lockedHint: t\('toggleEditingLocked'\),\n\s*onToggle: onToggleAdvice,/)
  assert.ok(source.includes("headTitle: t('modelAdviceHint'),"))
  assert.match(source, /const scopeSectionMounted = settingsAvailable && scope !== null;/)
  assert.match(source, /if \(scope !== null\) \{\n\s*sections\.push\(typeof useSessions === 'function'/)
  assert.match(source, /const adviceChildren = \[/)
  // Other technical metadata moved into the settings disclosure.
  assert.match(source, /settingsChildren\.push\(h\(DetailsSection/)
  assert.match(source, /settingsChildren\.push\(h\(PrivacyNote/)

  // Inline composer markers.
  for (const marker of [
    "className: 'po-composer',",
    "'aria-labelledby': `${inputId}-title`,",
    "className: 'po-composer-title', id: `${inputId}-title`",
    "h('label', { className: 'po-composer-label', htmlFor: inputId }, t('revisionInstructionLabel')),",
    'maxLength: REVISION_INSTRUCTION_MAX,',
    'rows: 3,',
    "placeholder: t('revisionInstructionPlaceholder'),",
    "className: 'po-textarea po-composer-input',",
    'noValidate: true,',
    'onSubmit,',
    'onKeyDown,',
    "if (event.key === 'Escape' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {",
    'onCancel();',
    "t('revisionComposerTitle', { location })",
    "t('revisionInstructionHint')",
    "t('revisionOverrideHint')",
    "t('revisionApply')",
    "t('revisionApplying')",
    "t('revisionCancel')",
    "className: 'po-composer-alerts', ref: alertRef, tabIndex: -1",
    "className: 'po-btn po-btn-primary po-btn-sm',",
    "className: 'po-btn po-btn-secondary po-btn-sm',",
    "disabled: !canApply,",
    "revisionEmptyInstruction",
    "revisionInstructionTooLong",
    "revisionTargetMissing",
  ]) {
    assert.ok(source.includes(marker), `missing inline composer marker: ${marker}`)
  }
  assert.match(source, /const canApply = !busy && instructionValue\.trim\(\) !== '';/)
  assert.match(source, /`\$\{instructionValue\.length\}\/\$\{REVISION_INSTRUCTION_MAX\}`/)
  assert.match(source, /overrideHint: wantIndex !== null && SNAPSHOT_LIST_FIELDS\.indexOf\(field\) !== -1,/)
  assert.match(source, /overrideHint === true\n\s*\? h\('p', \{ className: 'po-hint po-composer-hint', id: overrideId \}, t\('revisionOverrideHint'\)\)/)
  // No selector / preview / prompt-card leftovers anywhere in the client.
  assert.equal(source.includes('RevisionCard'), false)
  assert.equal(source.includes('po-revision'), false)
  assert.equal(source.includes("className: 'po-select'"), false)
  assert.equal(source.includes('.po-select {'), false)
  assert.equal(source.includes('formatRevisionPreview'), false)
  assert.equal(source.includes('formatRevisionItemText'), false)
  assert.equal(source.includes('REVISION_PREVIEW_MAX'), false)
  assert.equal(source.includes('actionsReviseSnapshot'), false)
  assert.equal(source.includes('revisionLocationLabel'), false)
  assert.equal(source.includes('revisionScopeLabel'), false)
  assert.equal(source.includes('revisionCurrentLabel'), false)
  assert.equal(source.includes('revisionPreviewEmpty'), false)
  assert.equal(source.includes('reviseButtonRef'), false)
  assert.equal(source.includes('scrollToTop'), false)
  assert.equal(source.includes('focusCardInstruction'), false)
  assert.equal(source.includes('saveSnapshotRequest'), false)
  assert.equal(source.includes('po-revision-card'), false)
  // Footer has only Observe now + Inject into conversation (+ the gated new-conversation CTA).
  const footerStart = source.indexOf("footer = h('footer', { className: 'po-footer' },")
  const footerEnd = source.indexOf('const rootProps = {', footerStart)
  assert.ok(footerStart !== -1 && footerEnd > footerStart, 'footer located')
  const footerBlock = source.slice(footerStart, footerEnd)
  assert.ok(footerBlock.includes("t('actionsRefresh')"))
  assert.ok(footerBlock.includes("t('actionsInject')"))
  assert.ok(footerBlock.includes("t('actionsNewConversation')"))
  assert.equal(footerBlock.includes('openRevision'), false, 'footer has no revise button')
  assert.equal(footerBlock.includes('actionsReviseSnapshot'), false)

  // Revised labels + inline copy are wired.
  for (const marker of [
    "t('statProgress')",
    "statHead('phase', 'statPhase'",
    "statHead('confidence', 'statConfidence'",
    "t('sectionOverallJudgment')",
    "t('metricsHint')",
    "t('sectionMade')",
    "t('sectionNextSteps')",
    "t('sectionRisks')",
    "t('sectionModelAdvice')",
    "t('sectionSettings')",
    "t('revisionEditItem')",
    "t('revisionHint')",
    "t('modelAdviceHint')",
    "t('modelAdviceEmpty')",
    "t('madeEmpty')",
    "t('nextUpEmpty')",
    "t('watchEmpty')",
    "t('snapshotEditedBadge')",
    "t('revisionReset')",
    "t('revisionResetConfirm')",
    "t('revisionResetHint')",
    "t('revisionResetConfirmHint')",
    "key: 'snapshotResetNotice'",
  ]) {
    assert.ok(source.includes(marker), `missing revamped copy reference: ${marker}`)
  }
  // Old visible labels must not survive in client source comments or copy.
  for (const stale of ['下一步产出', 'Next deliverables', '提示词修订', 'Revise with prompt', '里程碑', '推测把握度', 'Evidence confidence', 'Recommended next steps', '观测者看到的', 'What the observer sees']) {
    assert.equal(source.includes(stale), false, `stale user-facing wording remains: ${stale}`)
  }

  // Static hygiene: no color literals, only allowed tokens, react-only require, no innerHTML.
  assert.equal(source.includes('dangerouslySetInnerHTML'), false)
  const requireMatches = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1])
  assert.ok(requireMatches.length >= 1)
  assert.ok(requireMatches.every((specifier) => specifier === 'react'), `unexpected require: ${requireMatches.join(', ')}`)
  const colorLiterals = source.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\blab\(/g)
  assert.equal(colorLiterals, null, `literal colors found: ${colorLiterals}`)
  const tokens = [...new Set([...source.matchAll(/--dsw-[a-zA-Z0-9-]+/g)].map((match) => match[0]))]
  for (const token of tokens) assert.ok(ALLOWED_TOKENS.has(token), `unexpected theme token: ${token}`)
})

test('inline-fix helpers, target fields, request bodies, and error routing follow the contract', async () => {
  const source = await readFile(CLIENT_PATH, 'utf8')

  // reviseSnapshotRequest: validates target field/index/instruction, posts {target, instruction}.
  const helperAt = source.indexOf('function reviseSnapshotRequest(params) {')
  const helperEnd = source.indexOf('function resetSnapshotRequest(params) {', helperAt)
  assert.ok(helperAt !== -1 && helperEnd > helperAt, 'reviseSnapshotRequest located')
  const helperBody = source.slice(helperAt, helperEnd)
  assert.match(helperBody, /target\.field must be an editable snapshot field/)
  assert.match(helperBody, /target\.index must be a non-negative integer/)
  assert.match(helperBody, /cleanTarget\.index = target\.index;/)
  assert.match(helperBody, /const instruction = typeof source\.instruction === 'string' \? source\.instruction\.trim\(\) : '';/)
  assert.match(helperBody, /if \(instruction === ''\) \{/)
  assert.match(helperBody, /if \(instruction\.length > REVISION_INSTRUCTION_MAX\) \{/)
  assert.match(helperBody, /postStateRoute\(ROUTE_REVISE, \{ \.\.\.body, target: cleanTarget, instruction \}, source\.signal\)/)
  assert.match(source, /function resetSnapshotRequest\(params\) \{/)
  assert.match(source, /postStateRoute\(ROUTE_SNAPSHOT, \{ \.\.\.body, reset: true \}, source\.signal\)/)
  assert.match(source, /function updateScopeRequest\(params\) \{/)
  assert.match(source, /const ROUTE_REVISE = 'api\/project-observer\.revise';/)
  assert.match(source, /const ROUTE_SNAPSHOT = 'api\/project-observer\.snapshot';/)
  assert.match(source, /const ROUTE_SCOPE = 'api\/project-observer\.scope';/)
  // No full-snapshot save payload remains in the client; reset stays for reset: true.
  assert.equal(/reset: false/.test(source), false)
  assert.equal(source.includes('original:'), false)

  // target/index helpers: whole-field targets omit index; item targets carry the effective array index.
  const targetAt = source.indexOf('function revisionTargetOf(field, index) {')
  const targetEnd = source.indexOf('function formatRevisionLocation', targetAt)
  const targetBody = source.slice(targetAt, targetEnd)
  assert.match(targetBody, /const target = \{ field \};/)
  assert.match(targetBody, /if \(Number\.isInteger\(index\) && index >= 0\) target\.index = index;/)
  assert.match(source, /const target = revisionTargetOf\(field, index\);/)
  assert.match(source, /const location = formatRevisionLocation\(t, field, index\);/)
  assert.match(source, /if \(index !== null && !revisionTargetIsValid\(observer, field, index\)\) \{\s*\n\s*setRevisionFormError\(\{ key: 'revisionTargetMissing' \}\);/)

  // Submit: local validation (empty, >600, stale spot), revise-only request, no refresh.
  const submitAt = source.indexOf('const submitRevision = (event) => {')
  const resetAt = source.indexOf('const resetSnapshot = () => {', submitAt)
  assert.ok(submitAt !== -1 && resetAt > submitAt, 'submitRevision located')
  const submitBody = source.slice(submitAt, resetAt)
  assert.match(submitBody, /if \(instruction === ''\) \{\s*\n\s*setRevisionFormError\(\{ key: 'revisionEmptyInstruction' \}\);/)
  assert.match(submitBody, /if \(instruction\.length > REVISION_INSTRUCTION_MAX\) \{\s*\n\s*setRevisionFormError\(\{ key: 'revisionInstructionTooLong', max: REVISION_INSTRUCTION_MAX \}\);/)
  assert.match(submitBody, /runAction\('revise', \(\) => reviseSnapshotRequest\(\{\s*\n\s*sessionId,\s*\n\s*workspaceId,\s*\n\s*target,\s*\n\s*instruction,\s*\n\s*\}\)\)/)
  assert.equal(/refreshObserverRequest/.test(submitBody), false, 'revision submit must not refresh')
  assert.equal(/resetSnapshotRequest/.test(submitBody), false, 'revision submit must not reset')
  assert.match(submitBody, /if \(!ok \|\| !aliveRef\.current\) return;/)
  assert.match(submitBody, /setStatusNotice\(\{ key: 'revisionSuccess', params: \{ location \} \}\)/)
  assert.match(submitBody, /closeRevision\(\{ restoreFocus: true, clearError: false \}\)/)

  // Error routing: context per surface, mount-aware inline/fallback, no duplicates.
  assert.match(source, /function actionErrorContextFor\(kind\) \{/)
  assert.match(source, /if \(kind === 'revise'\) return 'revision';/)
  assert.match(source, /if \(kind === 'reset-snapshot'\) return 'snapshot-reset';/)
  assert.match(source, /if \(kind === 'scope'\) return 'scope';/)
  assert.match(source, /if \(kind === 'scope-notice'\) return 'scope-notice';/)
  assert.match(source, /const \[actionErrorContext, setActionErrorContext\] = useState\(null\);/)
  assert.match(source, /setActionErrorContext\(actionErrorContextFor\(kind\)\);/)
  assert.match(source, /const resetIndicatorMounted = enabled && workspace !== null && observer !== null && hasSnapshotOverrides;/)
  assert.match(source, /const scopeSectionMounted = settingsAvailable && scope !== null;/)
  assert.match(source, /const excludedNoticeMounted = enabled && currentSessionExcluded && workspace !== null && observer !== null;/)
  assert.match(source, /const actionErrorInline = actionError !== null && \(/)
  assert.match(source, /\(actionErrorContext === 'revision' && revisionActive\)/)
  assert.match(source, /\(actionErrorContext === 'snapshot-reset' && resetIndicatorMounted\)/)
  assert.match(source, /\(actionErrorContext === 'scope' && scopeSectionMounted\)/)
  assert.match(source, /\(actionErrorContext === 'scope-notice' && excludedNoticeMounted\)/)
  assert.match(source, /if \(actionError !== null && !actionErrorInline\) \{/)
  assert.match(source, /const resetError = actionError !== null && actionErrorContext === 'snapshot-reset' && resetIndicatorMounted \? actionError : null;/)
  assert.match(source, /const scopeError = actionError !== null && actionErrorContext === 'scope' && scopeSectionMounted \? actionError : null;/)
  assert.match(source, /const noticeError = actionError !== null && actionErrorContext === 'scope-notice' && excludedNoticeMounted \? actionError : null;/)
  assert.match(source, /const revisionError = actionError !== null && actionErrorContext === 'revision' && revisionActive/)
  // A revision error is only cleared on explicit close/dismiss/retry; when the
  // composer unmounts it falls through to the top banner (fallback effect does
  // not clear actionError).
  const fallbackAt = source.indexOf('// A background update can remove revision availability')
  const fallbackEnd = source.indexOf('// Success notices are polite live-region text', fallbackAt)
  assert.ok(fallbackAt !== -1 && fallbackEnd > fallbackAt, 'composer fallback effect located')
  const fallbackBlock = source.slice(fallbackAt, fallbackEnd)
  assert.match(fallbackBlock, /if \(revisionTarget === null \|\| revisionActive\) return;/)
  assert.equal(/setActionError\(null\)/.test(fallbackBlock), false, 'fallback keeps a pending error for the top banner')

  // Reset: compact indicator, two-step confirm, reset route only, errors inline.
  assert.match(source, /const resetSnapshot = \(\) => \{\s*\n\s*if \(busyRef\.current \|\| !hasSnapshotOverrides \|\| fixModeActive\) return;\s*\n\s*if \(!resetArmed\) \{/)
  assert.match(source, /setResetArmed\(true\);/)
  assert.match(source, /runAction\('reset-snapshot', \(\) => resetSnapshotRequest\(\{ sessionId, workspaceId \}\)\)/)
  assert.match(source, /if \(ok\) \{\s*\n\s*setStatusNotice\(\{ key: 'snapshotResetNotice' \}\);/)
  assert.match(source, /'data-confirm': resetArmed \? 'true' : undefined,/)
  assert.match(source, /title: resetTitle,/)
  assert.match(source, /disabled: busy \|\| revisionActive,/)
  assert.match(source, /setStatusNotice\(\{ key: 'snapshotResetNotice' \}\)/)
  // Reset error focus: indicator alert is focusable and focused on error.
  const editedAt = source.indexOf('function SnapshotEditedNote({')
  const editedEnd = source.indexOf('function Disclosure({', editedAt)
  const editedBody = source.slice(editedAt, editedEnd)
  assert.match(editedBody, /const alertRef = useRef\(null\);/)
  assert.match(editedBody, /className: 'po-alert po-alert-error po-edited-alert', role: 'alert', ref: alertRef, tabIndex: -1/)
  assert.match(editedBody, /if \(!hasError \|\| busy\) return;/)
  assert.match(editedBody, /onDismissError/)
  assert.match(editedBody, /'aria-label': t\('actionsDismiss'\)/)

  // Inline composer: local and server alerts, dismiss, focus to alert, editing clears stale server error.
  const composerAt = source.indexOf('function InlineComposer({')
  const composerEnd = source.indexOf('function StateCard(', composerAt)
  const composerBody = source.slice(composerAt, composerEnd)
  assert.match(composerBody, /const hasLocalError = typeof formErrorText === 'string' && formErrorText !== '';/)
  assert.match(composerBody, /const hasServerError = typeof errorText === 'string' && errorText !== '';/)
  assert.equal((composerBody.match(/role: 'alert'/g) || []).length, 2, 'composer renders local and server alerts')
  assert.match(composerBody, /className: 'po-composer-alerts', ref: alertRef, tabIndex: -1/)
  assert.match(composerBody, /if \(hasLocalError\) \{\s*\n\s*const node = instructionRef && instructionRef\.current;/)
  assert.match(composerBody, /const node = alertRef\.current;/)
  assert.match(composerBody, /onDismissError/)
  assert.match(source, /onDismissError: dismissActionError,/)
  const instructionChangeAt = source.indexOf('const onRevisionInstructionChange = (value) => {')
  const instructionChangeEnd = source.indexOf('const cancelRevision = () => {', instructionChangeAt)
  const instructionChange = source.slice(instructionChangeAt, instructionChangeEnd)
  assert.match(instructionChange, /if \(revisionFormError !== null\) setRevisionFormError\(null\);/)
  assert.match(instructionChange, /if \(revisionError !== null\) \{\s*\n\s*setActionError\(null\);\s*\n\s*setActionErrorContext\(null\);/)

  // Single "Fix this" entry: a footer toggle reveals pick actions; header locks
  // in pick mode and while a composer is open; advice locks while composing in it.
  assert.match(source, /disabled: busy \|\| revisionActive,/)
  assert.match(source, /if \(busyRef\.current \|\| fixModeActive \|\| workspace === null\) return;/)
  assert.match(source, /'aria-label': fixModeActive\s*\n\s*\? `\$\{t\('toggleLabel', \{ name: headingTitle \}\)\} — \$\{t\('toggleEditingLocked'\)\}`/)
  assert.match(source, /title: fixModeActive\s*\n\s*\? t\('toggleEditingLocked'\)/)
  assert.match(source, /const toggleFixMode = \(\) => \{/)
  assert.match(source, /'data-po-selecting': selectingActive \? 'true' : undefined,/)
  assert.match(source, /\[data-po-selecting='true'\] \.po-revise-btn \{ display: inline-flex; \}/)
  assert.match(source, /t\('revisionPickSpot'\)/)
  assert.match(source, /if \(revisionInAdvice\) return;/)
  assert.match(source, /locked: revisionInAdvice,/)

  // Focus: textarea on open/target switch, trigger on close, scroll fallback, dismiss refocus.
  assert.match(source, /const focusInstruction = \(\) => \{/)
  assert.match(source, /const restoreFocusTo = \(element\) => \{/)
  assert.match(source, /const focusScrollRegion = \(\) => \{/)
  assert.match(source, /if \(revisionActive\) \{\s*\n\s*refocusOnCloseRef\.current = false;\s*\n\s*focusInstruction\(\);\s*\n\s*return;\s*\n\s*\}/)
  assert.match(source, /if \(restoreFocusTo\(revisionReturnRef\.current\)\) return;\s*\n\s*focusScrollRegion\(\);/)
  assert.match(source, /if \(wasRevisionError\) \{\s*\n\s*\/\/ The dismiss button unmounts; put focus back in the composer\.\s*\n\s*setTimeout\(\(\) => \{\s*\n\s*if \(aliveRef\.current && revisionActive\) focusInstruction\(\);/)
  // Opening another spot closes the previous composer; clicking the active trigger keeps the draft.
  assert.match(source, /if \(!same\) \{\s*\n\s*setRevisionInstruction\(''\);\s*\n\s*setRevisionFormError\(null\);\s*\n\s*\}/)
  assert.match(source, /if \(same && revisionActive\) \{\s*\n\s*\/\/ Already open on this spot: keep the draft and just refocus it\.\s*\n\s*focusInstruction\(\);/)
  // Escape cancels locally.
  assert.match(source, /event\.preventDefault\(\);\s*\n\s*if \(typeof event\.stopPropagation === 'function'\) event\.stopPropagation\(\);\s*\n\s*if \(typeof onCancel === 'function'\) onCancel\(\);/)

  // Polling isolation: session change resets composer/drafts/disclosures; polling never touches them.
  assert.match(source, /const reportStatusRef = useRef\(reportStatus\);/)
  assert.match(source, /reportStatusRef\.current = reportStatus;/)
  const pollingAt = source.indexOf('// Polling, wake refreshes, and in-flight abort.')
  const refreshAt = source.indexOf('const refreshState = async () => {', pollingAt)
  const pollingInit = source.slice(pollingAt, refreshAt)
  for (const marker of [
    'setRevisionTarget(null);',
    "setRevisionInstruction('');",
    'setRevisionFormError(null);',
    'setResetArmed(false);',
    'setSettingsOpen(false);',
    'setAdviceOpen(false);',
  ]) {
    assert.ok(pollingInit.includes(marker), `session change must reset state: ${marker}`)
  }
  const refreshEnd = source.indexOf('const localeId = typeof getLocaleId', refreshAt)
  const refreshBody = source.slice(refreshAt, refreshEnd)
  assert.equal(/setRevisionInstruction|setRevisionTarget|setRevisionField|setRevisionIndex|setSettingsOpen|setAdviceOpen/.test(refreshBody), false, 'polling must not reset the composer draft or disclosures')
  assert.match(source, /\}, \[sessionId\]\);/)

  // Scope R1/R2 + focus restoration preserved.
  assert.match(source, /const restoreFocusTo = \(element\) => \{/)
  assert.match(source, /const settleScopeFocus = \(trigger, options, ok\) => \{/)
  assert.match(source, /const trigger = typeof document !== 'undefined' \? document\.activeElement : null;/)
  assert.match(source, /const kind = options && options\.kind === 'scope-notice' \? 'scope-notice' : 'scope';/)
  assert.match(source, /const scopeHintId = `\$\{panelId\}-scope-hint`;/)
  assert.match(source, /onClick: reincludeFromNotice,/)
  assert.match(source, /const reincludeFromNotice = \(\) => \{\s*\n\s*if \(busyRef\.current \|\| typeof sessionId !== 'string' \|\| sessionId === ''\) return;\s*\n\s*applyScopeExcluded\(scopeExcludedIds\.filter\(\(id\) => id !== sessionId\), \{ refocusCurrent: true, kind: 'scope-notice' \}\);/)
  assert.match(source, /className: 'po-scope-notice-wrap'/)
  assert.match(source, /className: 'po-alert po-alert-error po-scope-notice-error', role: 'alert'/)
  // Excluded-session gating unchanged.
  assert.match(source, /const showNewConversation = enabled && highPressure && canStartNew && !sessionIsNew && hasBriefing && pressureUiEnabled;/)
  assert.match(source, /const showReadyBanner = enabled && sessionIsNew && autoReady && pressureUiEnabled;/)
  assert.match(source, /if \(highPressure && !sessionIsNew && pressureUiEnabled\) \{/)
  assert.match(source, /pressureInfo !== null && pressureUiEnabled === true/)
  assert.match(source, /scopeExcluded: currentSessionExcluded,/)
  assert.match(source, /const canInject = Boolean\(sessionInfo && sessionInfo\.isLive !== false && hasBriefing\);/)
})

test('observation fields render with graceful fallbacks for missing optional fields', async () => {
  const source = await readFile(CLIENT_PATH, 'utf8')
  for (const marker of [
    'state/project-observer/state.json',
    'normalizeConfidence',
    'confidenceLabel',
    'confidenceUnknown',
    'observer.confidence',
    'statConfidence',
    'observer.keyFiles',
    'KeyFilesSection',
    'Array.isArray(keyFiles)',
    'keyFilesEmpty',
    'keyFilesAria',
    'normalizeModelAdvice',
    'observer.modelAdvice',
    'Array.isArray(value)',
    'modelAdviceEmpty',
    'normalizePathList(raw.files)',
    'relatedFilesLabel',
    'modalPointLocal',
  ]) {
    assert.ok(source.includes(marker), `missing observation marker: ${marker}`)
  }
  const fixture = makeStateView()
  assert.equal(fixture.apiVersion, 1)
  assert.equal(fixture.observer.confidence, 'high')
  assert.deepEqual(fixture.observer.keyFiles, [{ path: 'src/model.js', why: 'Core data model and test basis' }])
  assert.deepEqual(fixture.observer.milestones[0].evidence, ['src/model.js'])
  assert.deepEqual(fixture.observer.nextSteps[0].files, ['test/model.test.js'])
  assert.equal(fixture.observer.privacy.localStateOnly, true)
  assert.equal(fixture.observer.privacy.modelReceivesArtifactExcerpts, true)
  const optional = makeStateViewWithoutOptionalFields()
  assert.equal('confidence' in optional.observer, false)
  assert.equal('keyFiles' in optional.observer, false)
  assert.equal('evidence' in optional.observer.milestones[0], false)
  assert.equal('files' in optional.observer.nextSteps[0], false)
  assert.equal('localStateOnly' in optional.observer.privacy, false)
  // A StateView without the optional observation fields still reaches the
  // auto-open path without breaking on missing fields.
  const sidebar = createFakeSidebar()
  const fake = createFakeCtx({ sidebar })
  const { plug } = createPluginFactory()
  const fetchMock = createFetchMock()
  const restoreFetch = installFetch(fetchMock)
  fetchMock.setHandler(async () => ({ status: 200, body: makeStateViewWithoutOptionalFields() }))
  try {
    plug.apply(fake.ctx)
    sidebar.setMounted('s-minimal')
    await flush(20)
    assert.equal(sidebar.calls.openTab.length, 1)
    assert.equal(sidebar.calls.openTab[0], 'project-observer')
    assert.equal(fetchMock.requests[0].url, 'api/project-observer.state?sessionId=s-minimal')
    fake.dispose()
  } finally {
    fake.dispose()
    restoreFetch()
  }
})

test('read mode: outcome-first panel, read-only inferred metrics, hidden file metadata, default-collapsed disclosures', async () => {
  const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions })
  try {
    const tree = env.mini.tree
    const body = panelText(tree)
    for (const label of [
      'How far along', 'Current stage', 'How sure the observer is',
      'Overall judgment', 'Already made', "What you'll see next", 'Things to watch',
      'Observed conversations', 'Details & privacy', 'Model suggestions', 'Fix this',
      'Observe now', 'Inject into conversation',
    ]) {
      assert.ok(body.includes(label), `missing main label: ${label}`)
    }
    for (const stale of [
      'Next deliverables', 'Milestones', 'Confidence in estimate', 'Revise with prompt',
      'Recommended next steps', 'Evidence confidence', 'What should change', 'Location',
      'Apply changes', 'Reset to observer version', 'What the observer sees',
    ]) {
      assert.equal(body.includes(stale), false, `old label present in read mode: ${stale}`)
    }
    // Main view shows the outcome language and hides every cited path/evidence.
    assert.ok(body.includes('55%'))
    assert.ok(body.includes('Main content production'))
    assert.ok(body.includes('Medium'))
    assert.ok(body.includes('Opening animation that plays'))
    assert.ok(body.includes('A playable 30-second clip'))
    assert.ok(body.includes('Assets are ready'))
    assert.ok(body.includes('No playable final cut yet'))
    for (const path of [
      'src/made-evidence.js', 'site/made-page.html', 'site/next-file.html',
      'site/next-file-2.html', 'src/key-file.js', 'src/advice-file.js', 'src/recent-file.js',
    ]) {
      assert.equal(body.includes(path), false, `file path leaked into main view: ${path}`)
    }
    // Inferred metrics are read-only: the hint explains automatic re-estimation and
    // there is no edit action on stats or context pressure.
    assert.ok(body.includes('Progress, stage, and how sure the observer is are inferred by the observer'))
    assert.ok(body.includes('correcting the overall judgment or outcomes re-estimates them automatically'))
    assert.equal(body.includes('nothing here needs editing'), false)
    for (const metric of ['How far along', 'Current stage', 'How sure the observer is', 'Context pressure']) {
      assert.equal(panelButtonByAria(tree, `Fix this: ${metric}`), undefined, `no edit action for ${metric}`)
    }
    // No revision card, selectors, composer, or footer revise button.
    assert.equal(panelComposer(tree), undefined, 'no composer before a spot is selected')
    assert.equal(findAll(tree, (node) => node.type === 'select').length, 0, 'no selectors')
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').includes('po-revision')).length, 0)
    assert.equal(panelButtonByText(tree, 'Revise with prompt'), undefined)
    assert.equal(panelButtonByText(tree, 'Observe now') !== undefined, true)
    assert.equal(panelButtonByText(tree, 'Inject into conversation') !== undefined, true)

    // Inline fix actions exist for the remaining content spots only.
    const fixAria = panelButtons(tree)
      .map((node) => node.props['aria-label'] || '')
      .filter((label) => label.startsWith('Fix this:'))
    assert.equal(fixAria.length, 9, `main-view edit affordances are limited to content spots: ${JSON.stringify(fixAria)}`)
    for (const expected of [
      'Fix this: Overall judgment',
      'Fix this: Already made', 'Fix this: Already made · Item 1', 'Fix this: Already made · Item 2',
      "Fix this: What you'll see next", "Fix this: What you'll see next · Item 1", "Fix this: What you'll see next · Item 2",
      'Fix this: Things to watch', 'Fix this: Things to watch · Item 1',
    ]) {
      assert.ok(fixAria.includes(expected), `missing inline fix action: ${expected}`)
    }
    assert.equal(fixAria.some((label) => label.includes('Model suggestions')), false, 'advice actions hidden while collapsed')
    assert.equal(fixAria.some((label) => label.includes('Key files')), false, 'key-file actions hidden while collapsed')

    // Conversation scope is a first-class visible section (not hidden in a
    // disclosure): rows, titles, ineligible marking and quick actions show by default.
    const scopeSection = () => panelSectionByTitle(tree, 'Observed conversations')
    assert.ok(scopeSection(), 'observed-conversation scope is visible without opening a disclosure')
    const scopeText = textOf(scopeSection())
    for (const expected of [
      'Main task', 'Side chat', 'Subagent run', 'Current', 'Side conversation', 'Subagent',
      'Not auto-observed', 'Include all', 'Only this conversation',
      '3 of 3 conversations included (2 of a type not auto-observed)',
    ]) {
      assert.ok(scopeText.includes(expected), `scope section is missing: ${expected}`)
    }
    const scopeRows = findAll(scopeSection(), (node) => node.type === 'li' && String(node.props.className || '').includes('po-scope-row'))
    assert.equal(scopeRows.length, 3)
    assert.equal(scopeRows[0].props['data-current'], 'true')
    assert.equal(scopeRows[1].props['data-ineligible'], 'true')
    const sideSwitch = findAll(scopeRows[1], (node) => node.type === 'button' && node.props.role === 'switch')[0]
    assert.equal(sideSwitch.props['aria-checked'], true)
    assert.match(sideSwitch.props['aria-label'], /Side chat/)
    assert.match(sideSwitch.props['aria-label'], /not auto-observed/i)
    assert.match(sideSwitch.props['aria-label'], /exclusion list/i)
    assert.equal(findAll(scopeSection(), (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this:')).length, 0, 'no edit actions in scope')

    // Bottom disclosures are default collapsed; scope sits before details/privacy
    // and model suggestions is the last content section.
    assert.equal(panelDisclosureOpen(tree, 'settings'), false)
    assert.equal(panelDisclosureOpen(tree, 'advice'), false)
    assert.equal(panelDisclosureBody(tree, 'settings'), undefined)
    assert.equal(panelDisclosureBody(tree, 'advice'), undefined)
    const scroll = panelScroll(tree)
    const children = scroll.children.filter((child) => child && child.props)
    const scopeIndex = children.indexOf(scopeSection())
    const settingsIndex = children.indexOf(panelDisclosure(tree, 'settings'))
    const adviceIndex = children.indexOf(panelDisclosure(tree, 'advice'))
    assert.ok(scopeIndex > 0 && settingsIndex > scopeIndex && adviceIndex > settingsIndex, 'scope, then details/privacy, then model suggestions')
    assert.equal(adviceIndex, children.length - 1, 'model suggestions is the last section')
    assert.match(textOf(panelDisclosureHead(tree, 'settings')), /Details & privacy/)
    assert.equal(textOf(panelDisclosureHead(tree, 'advice')).includes('Model suggestions'), true)
    // Pressure is a secondary row and omitted when there is no pressure data.
    assert.equal(body.includes('Context pressure'), false)

    // Details & privacy disclosure holds observer details and the privacy note.
    await panelClick(panelDisclosureHead(tree, 'settings'))
    assert.equal(panelDisclosureOpen(env.mini.tree, 'settings'), true)
    const settingsBody = panelDisclosureBody(env.mini.tree, 'settings')
    const settingsText = textOf(settingsBody)
    for (const expected of [
      'Observer details', 'Analysis model', 'deepseek-account / deepseek-flash',
      'Observer narrative language', 'Privacy', 'observer memory is stored only on this machine',
    ]) {
      assert.ok(settingsText.includes(expected), `settings is missing: ${expected}`)
    }
    assert.equal(settingsText.includes('Observed conversations'), false, 'scope is no longer duplicated inside settings')
    assert.equal(findAll(settingsBody, (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this:')).length, 0, 'no edit actions in details/privacy')

    // Model suggestions reveals the technical layer and the only visible file paths.
    await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
    assert.equal(panelDisclosureOpen(env.mini.tree, 'advice'), true)
    const adviceBody = panelDisclosureBody(env.mini.tree, 'advice')
    const adviceText = textOf(adviceBody)
    for (const expected of [
      'Technical details for the model or the next person',
      'Wire the player state', 'Bind playback controls to the timeline.',
      'Guard missing assets', 'Fallback when the clip is absent.',
      'Related files', 'src/advice-file.js',
      'Key files', 'src/key-file.js', 'Main entry',
      'Handoff summary', 'Continue with the clip.', 'Not injected',
      'Recent changes', 'Added the first page.', 'src/recent-file.js',
    ]) {
      assert.ok(adviceText.includes(expected), `model suggestions is missing: ${expected}`)
    }
    for (const path of ['src/made-evidence.js', 'site/made-page.html', 'site/next-file.html', 'site/next-file-2.html']) {
      assert.equal(panelText(env.mini.tree).includes(path), false, `outcome evidence/file leaked even inside model suggestions: ${path}`)
    }
    for (const expected of [
      'Fix this: Model suggestions', 'Fix this: Model suggestions · Item 1', 'Fix this: Model suggestions · Item 2',
      'Fix this: Key files', 'Fix this: Handoff summary', 'Fix this: Recent changes',
    ]) {
      assert.ok(panelButtons(env.mini.tree).some((node) => node.props['aria-label'] === expected), `missing advice fix action: ${expected}`)
    }
    // Fewer affordances: bottom technical items keep section-level actions only.
    assert.equal(panelButtonByAria(env.mini.tree, 'Fix this: Key files · Item 1'), undefined, 'key files has no item-level edit action')
    assert.equal(panelButtonByAria(env.mini.tree, 'Fix this: Handoff summary ·'), undefined)

    // Status/error regions never carry edit actions.
    for (const region of findAll(env.mini.tree, (node) => node.props && (node.props.role === 'status' || node.props.role === 'alert'))) {
      assert.equal(findAll(region, (child) => child.type === 'button' && (child.props['aria-label'] || '').startsWith('Fix this:')).length, 0)
    }
  } finally {
    env.cleanup()
  }
})

test('inferred metrics are read-only and re-estimated automatically after an overall-judgment correction', async () => {
  const state = makePanelState()
  state.observer.currentPressure = { ratio: 0.5, pressureTokens: 50000, contextWindow: 100000 }
  const env = await bootPanel(state, { useSessions: usePanelSessions })
  try {
    let tree = env.mini.tree
    let body = panelText(tree)
    // Stats and pressure are read-only, with the auto-recompute hint right in the overview.
    for (const metric of ['How far along', 'Current stage', 'How sure the observer is', 'Context pressure']) {
      assert.equal(panelButtonByAria(tree, `Fix this: ${metric}`), undefined, `no edit action for ${metric}`)
    }
    assert.ok(body.includes('55%'))
    assert.ok(body.includes('Main content production'))
    assert.ok(body.includes('Medium'))
    assert.ok(body.includes('Context pressure'))
    assert.ok(body.includes('50%'))
    assert.ok(body.includes('Progress, stage, and how sure the observer is are inferred by the observer'))
    assert.ok(body.includes('correcting the overall judgment or outcomes re-estimates them automatically'))

    // Correcting the overall judgment is the primary correction path.
    globalThis.__focusCalls = []
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
    const form = panelComposer(env.mini.tree)
    assert.ok(form, 'composer opens on the overall judgment')
    assert.match(textOf(form), /Fix this: Overall judgment/)
    assert.equal(textOf(form).includes('whole list'), false, 'no list override hint for the judgment')
    assert.equal(panelButtonByAria(env.mini.tree, 'Fix this: How far along'), undefined, 'metrics remain non-editable while composing')
    await panelType(panelTextarea(env.mini.tree), 'progress is about 30 percent; still editing the opening')
    await panelSubmit(env.mini.tree)
    const posts = env.server.log.filter((entry) => entry.url === 'api/project-observer.revise')
    assert.equal(posts.length, 1)
    assert.deepEqual(posts[0].body, {
      sessionId: 's-1',
      workspaceId: 'ws-1',
      target: { field: 'understanding' },
      instruction: 'progress is about 30 percent; still editing the opening',
    })
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0, 'no refresh call')
    assert.equal(env.server.log.filter((entry) => entry.url.startsWith('api/project-observer.state')).length, 1, 'no extra polling GET for recompute')
    // The returned StateView carries the re-estimated metrics; the panel just renders them.
    tree = env.mini.tree
    body = panelText(tree)
    assert.equal(panelComposer(tree), undefined, 'composer closes after success')
    assert.ok(body.includes('30%'), 'recomputed progress rendered automatically')
    assert.ok(body.includes('Opening edit'), 'recomputed phase rendered automatically')
    assert.ok(body.includes('Low'), 'recomputed confidence rendered automatically')
    assert.equal(body.includes('55%'), false, 'old progress value replaced')
    // Metrics stay observer-inferred (not overrides): only the judgment counts as edited.
    const indicator = panelEditedIndicator(tree)
    assert.ok(indicator)
    assert.match(textOf(indicator), /1 spot\(s\) changed as you asked/)
    assert.equal(panelButtonByAria(tree, 'Fix this: How far along'), undefined)
    assert.equal(panelButtonByAria(tree, 'Fix this: Current stage'), undefined)
    assert.equal(panelButtonByAria(tree, 'Fix this: How sure the observer is'), undefined)
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').includes('po-edited-mark')).length, 1, 'only the corrected judgment is marked as edited')
    const notice = findAll(tree, (node) => node.props && node.props.role === 'status' && String(node.props.className || '').includes('po-status-note'))[0]
    assert.ok(notice, 'success notice rendered')
    assert.match(textOf(notice), /Updated as you asked: Overall judgment/)
    assert.equal(panelFocusLabel(panelLastFocus()), 'Fix this: Overall judgment', 'focus returns to the trigger')
    assert.equal(panelAlerts(tree).length, 0)
  } finally {
    env.cleanup()
  }
})

test('inline fix draft: polling-safe, locked header, target switching, Escape/cancel, apply without refresh', async () => {
  const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions })
  try {
    assert.equal(env.server.log.filter((entry) => entry.url.startsWith('api/project-observer.state')).length, 1)
    globalThis.__focusCalls = []
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
    let tree = env.mini.tree
    let form = panelComposer(tree)
    assert.ok(form, 'composer opens inline at the overall judgment')
    assert.match(textOf(form), /Fix this: Overall judgment/)
    assert.match(textOf(form), /What's off\? Tell the observer in your own words/)
    assert.match(textOf(form), /Only this spot changes/)
    assert.match(textOf(form), /don't include sensitive info/)
    assert.equal(textOf(form).includes('whole list'), false, 'no list override hint for a scalar spot')
    assert.equal(findAll(form, (node) => node.type === 'select').length, 0, 'no location/scope selector')
    assert.equal(findAll(form, (node) => String(node.props && node.props.className || '').includes('preview')).length, 0, 'no preview block')
    const area = panelTextarea(tree)
    assert.equal(area.props.maxLength, 600)
    assert.equal(area.props.rows, 3)
    assert.match(area.props.placeholder, /For example/)
    assert.equal(panelFocusLabel(panelLastFocus()), 'textarea', 'focus moves into the textarea')
    assert.equal(panelButtonByText(form, 'Apply').props.disabled, true, 'Apply disabled while blank')
    // Header enable switch is locked while a composer is open.
    const headerSwitch = () => findAll(env.mini.tree, (node) => node.type === 'button' && node.props.role === 'switch')[0]
    assert.equal(headerSwitch().props.disabled, true)
    assert.equal(headerSwitch().props.title, 'Apply or cancel your change first')
    assert.match(headerSwitch().props['aria-label'], /Apply or cancel your change first/)
    await panelClick(headerSwitch())
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.enable').length, 0, 'locked switch cannot toggle')

    // Draft survives background polling; polled content still updates in place.
    await panelType(panelTextarea(env.mini.tree), 'the project is about halfway')
    env.server.mutateState((state) => { state.observer.understanding = 'POLLED overall judgment' })
    env.dispatchWindow('focus')
    await flush(30)
    tree = env.mini.tree
    assert.equal(panelTextarea(tree).props.value, 'the project is about halfway', 'polling must not wipe the draft')
    assert.match(textOf(panelComposer(tree)), /Fix this: Overall judgment/, 'polling keeps the selected spot')
    assert.ok(panelText(tree).includes('POLLED overall judgment'), 'polled content updates')
    assert.equal(headerSwitch().props.disabled, true, 'header stays locked')

    // Clicking another fix action closes the previous composer and starts a fresh draft.
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Things to watch'))
    form = panelComposer(env.mini.tree)
    assert.match(textOf(form), /Fix this: Things to watch/)
    assert.equal(panelTextarea(env.mini.tree).props.value, '', 'new spot starts with an empty draft')
    // Escape cancels, clears the draft, restores focus to the trigger, and unlocks the header.
    await panelType(panelTextarea(env.mini.tree), 'watch the missing cut')
    globalThis.__focusCalls = []
    await panelPressEscape(env.mini.tree)
    assert.equal(panelComposer(env.mini.tree), undefined, 'Escape closes the composer')
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').length, 0, 'Escape never posts')
    assert.equal(panelFocusLabel(panelLastFocus()), 'Fix this: Things to watch', 'focus returns to the trigger')
    assert.equal(headerSwitch().props.disabled, false, 'header unlocks after close')
    // Cancel also closes and restores focus.
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Things to watch'))
    await panelType(panelTextarea(env.mini.tree), 'draft to cancel')
    globalThis.__focusCalls = []
    await panelClick(panelButtonByText(panelComposer(env.mini.tree), 'Cancel'))
    assert.equal(panelComposer(env.mini.tree), undefined)
    assert.equal(panelFocusLabel(panelLastFocus()), 'Fix this: Things to watch')

    // Apply: exact revise body, no refresh, updated content, status, focus.
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
    await panelType(panelTextarea(env.mini.tree), 'the project is about halfway')
    globalThis.__focusCalls = []
    await panelSubmit(env.mini.tree)
    const revisePosts = env.server.log.filter((entry) => entry.url === 'api/project-observer.revise')
    assert.equal(revisePosts.length, 1)
    assert.deepEqual(revisePosts[0].body, {
      sessionId: 's-1',
      workspaceId: 'ws-1',
      target: { field: 'understanding' },
      instruction: 'the project is about halfway',
    })
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0, 'no refresh call')
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.snapshot').length, 0, 'no snapshot save')
    tree = env.mini.tree
    assert.equal(panelComposer(tree), undefined, 'composer closes after success')
    assert.ok(panelText(tree).includes('the project is about halfway'), 'updated judgment rendered in place')
    const notice = findAll(tree, (node) => node.props && node.props.role === 'status' && String(node.props.className || '').includes('po-status-note'))[0]
    assert.ok(notice, 'polite success notice rendered')
    assert.match(textOf(notice), /Updated as you asked: Overall judgment/)
    const indicator = panelEditedIndicator(tree)
    assert.ok(indicator, 'manual-edit indicator appears')
    assert.match(textOf(indicator), /Changed as you asked/)
    assert.match(textOf(indicator), /1 spot\(s\) changed as you asked/)
    assert.match(textOf(indicator), /Reset to observer version/)
    assert.equal(panelButtonByAria(tree, 'Fix this: Overall judgment').props['aria-expanded'], 'false')
    assert.equal(panelFocusLabel(panelLastFocus()), 'Fix this: Overall judgment', 'focus returns to the trigger after success')
    assert.equal(headerSwitch().props.disabled, false)
    assert.equal(panelAlerts(tree).length, 0, 'no error alerts after success')
    assert.equal(env.server.log.filter((entry) => entry.url.startsWith('api/project-observer.state')).length, 2, 'only the initial GET + one poll')
  } finally {
    env.cleanup()
  }
})

test('inline fixes: every field and list item maps to the right target and reports its location', async () => {
  const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions })
  try {
    for (const metric of ['How far along', 'Current stage', 'How sure the observer is', 'Context pressure']) {
      assert.equal(panelButtonByAria(env.mini.tree, `Fix this: ${metric}`), undefined, `inferred metric is read-only: ${metric}`)
    }
    const cases = [
      { aria: 'Fix this: Overall judgment', title: 'Fix this: Overall judgment', location: 'Overall judgment', target: { field: 'understanding' }, instruction: 'simpler words' },
      { aria: 'Fix this: Already made · Item 2', title: 'Fix this: Already made · Item 2', location: 'Already made · Item 2', target: { field: 'milestones', index: 1 }, instruction: 'call it a clickable page', item: true },
      { aria: 'Fix this: Already made', title: 'Fix this: Already made', location: 'Already made', target: { field: 'milestones' }, instruction: 'just one made outcome' },
      { aria: "Fix this: What you'll see next · Item 2", title: "Fix this: What you'll see next · Item 2", location: "What you'll see next · Item 2", target: { field: 'nextSteps', index: 1 }, instruction: 'a scrollable page', item: true },
      { aria: "Fix this: What you'll see next", title: "Fix this: What you'll see next", location: "What you'll see next", target: { field: 'nextSteps' }, instruction: 'one clear next outcome' },
      { aria: 'Fix this: Things to watch · Item 1', title: 'Fix this: Things to watch · Item 1', location: 'Things to watch · Item 1', target: { field: 'risks', index: 0 }, instruction: 'watch the missing cut', item: true },
      { aria: 'Fix this: Things to watch', title: 'Fix this: Things to watch', location: 'Things to watch', target: { field: 'risks' }, instruction: 'nothing blocking' },
    ]
    for (const entry of cases) {
      const trigger = panelButtonByAria(env.mini.tree, entry.aria)
      assert.ok(trigger, `trigger for ${entry.aria}`)
      await panelClick(trigger)
      assert.equal(trigger.props['data-emphasis'], entry.target.field === 'understanding' ? 'true' : undefined, `emphasis only on the overall judgment (${entry.aria})`)
      const form = panelComposer(env.mini.tree)
      assert.ok(form, `composer for ${entry.aria}`)
      assert.match(textOf(form), new RegExp(entry.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.equal(textOf(form).includes('Fixing one item fixes the whole list'), entry.item === true, `item override hint for ${entry.aria}`)
      assert.equal(panelButtonByAria(env.mini.tree, entry.aria).props['aria-expanded'], 'true')
      assert.equal(panelButtonByAria(env.mini.tree, entry.aria).props['aria-controls'], form.props.id)
      await panelType(panelTextarea(env.mini.tree), entry.instruction)
      await panelSubmit(env.mini.tree)
      const posts = env.server.log.filter((log) => log.url === 'api/project-observer.revise')
      const last = posts[posts.length - 1]
      assert.deepEqual(last.body, {
        sessionId: 's-1',
        workspaceId: 'ws-1',
        target: entry.target,
        instruction: entry.instruction,
      }, `target mapping for ${entry.aria}`)
      assert.equal(panelComposer(env.mini.tree), undefined, `composer closes after ${entry.aria}`)
      assert.match(panelText(env.mini.tree), new RegExp(`Updated as you asked: ${entry.location.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    }
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0, 'no refresh anywhere')

    // Technical layer inside the model-suggestions disclosure.
    await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
    const adviceCases = [
      { aria: 'Fix this: Model suggestions · Item 2', title: 'Fix this: Model suggestions · Item 2', location: 'Model suggestions · Item 2', target: { field: 'modelAdvice', index: 1 }, instruction: 'keep the asset guard', item: true },
      { aria: 'Fix this: Model suggestions', title: 'Fix this: Model suggestions', location: 'Model suggestions', target: { field: 'modelAdvice' }, instruction: 'one model note' },
      { aria: 'Fix this: Key files', title: 'Fix this: Key files', location: 'Key files', target: { field: 'keyFiles' }, instruction: 'one key file' },
      { aria: 'Fix this: Handoff summary', title: 'Fix this: Handoff summary', location: 'Handoff summary', target: { field: 'handoff' }, instruction: 'short handoff' },
      { aria: 'Fix this: Recent changes', title: 'Fix this: Recent changes', location: 'Recent changes', target: { field: 'changeSummary' }, instruction: 'changed the page' },
    ]
    assert.equal(panelButtonByAria(env.mini.tree, 'Fix this: Key files · Item 1'), undefined, 'key files keeps only a section-level action')
    for (const entry of adviceCases) {
      const trigger = panelButtonByAria(env.mini.tree, entry.aria)
      assert.ok(trigger, `advice trigger for ${entry.aria}`)
      assert.equal(trigger.props['data-subtle'], ['keyFiles', 'handoff', 'changeSummary'].includes(entry.target.field) ? 'true' : undefined, `subtle section action for ${entry.aria}`)
      await panelClick(trigger)
      const form = panelComposer(env.mini.tree)
      assert.ok(form, `advice composer for ${entry.aria}`)
      assert.match(textOf(form), new RegExp(entry.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.equal(textOf(form).includes('Fixing one item fixes the whole list'), entry.item === true, `item override hint for ${entry.aria}`)
      await panelType(panelTextarea(env.mini.tree), entry.instruction)
      await panelSubmit(env.mini.tree)
      const posts = env.server.log.filter((log) => log.url === 'api/project-observer.revise')
      assert.deepEqual(posts[posts.length - 1].body, {
        sessionId: 's-1',
        workspaceId: 'ws-1',
        target: entry.target,
        instruction: entry.instruction,
      }, `advice target mapping for ${entry.aria}`)
      assert.equal(panelComposer(env.mini.tree), undefined)
      assert.match(panelText(env.mini.tree), new RegExp(`Updated as you asked: ${entry.location.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    }
    // The advice disclosure stays open and unlocked after each success.
    assert.equal(panelDisclosureOpen(env.mini.tree, 'advice'), true)
    assert.equal(panelDisclosureHead(env.mini.tree, 'advice').props.disabled, false)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0)
    assert.equal(env.server.log.filter((entry) => entry.url.startsWith('api/project-observer.state')).length, 1, 'no polling GETs beyond the initial load')
  } finally {
    env.cleanup()
  }
})

test('inline validation and errors: blocked locally, shown inline with dismiss, fallback banner when the composer unmounts', async () => {
  const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions })
  try {
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
    // Empty instruction is blocked locally and focuses the textarea.
    globalThis.__focusCalls = []
    await panelSubmit(env.mini.tree)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').length, 0, 'empty instruction did not POST')
    assert.deepEqual(panelAlerts(env.mini.tree), ['Write a short note about what should change.'])
    assert.equal(panelFocusLabel(panelLastFocus()), 'textarea', 'local validation focuses the textarea')
    // Over-600 instruction is blocked locally (state passed programmatically, bypassing maxLength).
    await panelType(panelTextarea(env.mini.tree), 'x'.repeat(601))
    await panelSubmit(env.mini.tree)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').length, 0, 'over-600 instruction did not POST')
    assert.deepEqual(panelAlerts(env.mini.tree), ['Keep it to 600 characters or fewer.'])

    // invalid-paths keeps the composer/draft and renders the localized prefix + detail inline.
    await panelType(panelTextarea(env.mini.tree), 'use src/missing.js')
    env.server.setFailure({ url: 'api/project-observer.revise', status: 400, body: { ok: false, error: { code: 'invalid-paths', message: 'src/missing.js' } } })
    globalThis.__focusCalls = []
    await panelSubmit(env.mini.tree)
    assert.ok(panelComposer(env.mini.tree), 'composer stays open after a failure')
    const alerts = panelAlerts(env.mini.tree)
    assert.equal(alerts.length, 1, `only the inline alert renders: ${JSON.stringify(alerts)}`)
    assert.match(alerts[0], /Only files that exist in the current workspace can be referenced\./)
    assert.match(alerts[0], /Detail: src\/missing\.js/)
    assert.equal(panelTextarea(env.mini.tree).props.value, 'use src/missing.js', 'draft preserved for retry')
    assert.equal(panelLastFocus().props.className, 'po-composer-alerts', 'focus lands on the inline alert')
    // Dismiss clears the alert and returns focus to the textarea.
    const dismiss = findAll(panelComposer(env.mini.tree), (node) => node.type === 'button' && node.props['aria-label'] === 'Dismiss')[0]
    assert.ok(dismiss, 'dismiss button present')
    await panelClick(dismiss)
    assert.equal(panelAlerts(env.mini.tree).length, 0)
    assert.equal(panelFocusLabel(panelLastFocus()), 'textarea', 'dismiss refocuses the composer')

    // invalid-target uses its localized copy (no raw server detail).
    await panelType(panelTextarea(env.mini.tree), 'change it')
    env.server.setFailure({ url: 'api/project-observer.revise', status: 400, body: { ok: false, error: { code: 'invalid-target', message: 'target.index is out of range.' } } })
    await panelSubmit(env.mini.tree)
    assert.match(panelAlerts(env.mini.tree)[0], /That spot has changed; pick the spot again\./)
    assert.equal(panelAlerts(env.mini.tree)[0].includes('out of range'), false)
    // Editing the text clears a stale server error.
    await panelType(panelTextarea(env.mini.tree), 'change it again')
    assert.equal(panelAlerts(env.mini.tree).length, 0, 'editing clears the stale server error')
    // revision-failed.
    env.server.setFailure({ url: 'api/project-observer.revise', status: 500, body: { ok: false, error: { code: 'revision-failed', message: 'model exploded' } } })
    await panelSubmit(env.mini.tree)
    assert.match(panelAlerts(env.mini.tree)[0], /The model couldn't finish this change; try rephrasing it\./)
    // network.
    env.server.setFailure({ url: 'api/project-observer.revise', network: true })
    await panelType(panelTextarea(env.mini.tree), 'retry over the network')
    await panelSubmit(env.mini.tree)
    assert.match(panelAlerts(env.mini.tree)[0], /Couldn't reach the Project Observer service\./)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').length, 4)

    // Composer unmount fallback: if the composer disappears while an error is pending
    // (baseline lost), the shared top banner shows the error instead of dropping it.
    env.server.mutateState((state) => {
      state.observer.baselineReady = false
      state.observer.lastObservedAt = null
      state.observer.observationCount = 0
    })
    env.dispatchWindow('focus')
    await flush(40)
    assert.equal(panelComposer(env.mini.tree), undefined, 'composer unmounted when revision became unavailable')
    const topAlerts = panelAlerts(env.mini.tree)
    assert.equal(topAlerts.length, 1, `error falls back to exactly one top banner: ${JSON.stringify(topAlerts)}`)
    assert.match(topAlerts[0], /Couldn't reach the Project Observer service\./)
    assert.ok(panelText(env.mini.tree).includes('No observation yet'), 'baseline-empty state takes over')
    assert.equal(findAll(env.mini.tree, (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this')).length, 0, 'no dead fix actions after baseline loss')
  } finally {
    env.cleanup()
  }
})

test('stale list item target keeps the draft through polling and is blocked locally on apply', async () => {
  const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions })
  try {
    await panelClick(panelButtonByAria(env.mini.tree, "Fix this: What you'll see next · Item 2"))
    await panelType(panelTextarea(env.mini.tree), 'a scrollable page')
    // A background update shrinks the list: the item-2 trigger and item disappear.
    env.server.mutateState((state) => {
      state.observer.nextSteps = [state.observer.nextSteps[0]]
    })
    env.dispatchWindow('focus')
    await flush(30)
    const form = panelComposer(env.mini.tree)
    assert.ok(form, 'composer stays visible even though the item vanished')
    assert.match(textOf(form), /Fix this: What you'll see next · Item 2/)
    assert.equal(panelTextarea(env.mini.tree).props.value, 'a scrollable page', 'draft survives the shrinking poll')
    assert.equal(findAll(env.mini.tree, (node) => node.type === 'button' && node.props.role === 'switch')[0].props.disabled, true, 'header stays locked')
    await panelSubmit(env.mini.tree)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').length, 0, 'stale spot does not POST')
    assert.deepEqual(panelAlerts(env.mini.tree), ['That spot has changed; cancel and pick the spot again.'])
    // Cancel closes the composer; the vanished trigger falls back to the scroll region.
    globalThis.__focusCalls = []
    await panelClick(panelButtonByText(panelComposer(env.mini.tree), 'Cancel'))
    assert.equal(panelComposer(env.mini.tree), undefined)
    assert.equal(panelAlerts(env.mini.tree).length, 0)
    assert.equal(panelFocusLabel(panelLastFocus()), 'Observer content', 'focus falls back to the panel scroll region')
  } finally {
    env.cleanup()
  }
})

test('model suggestions: renders and edits, empty and absent fallbacks, malformed entries keep Host indices', async () => {
  // Empty modelAdvice: empty note + section-level fix action.
  {
    const env = await bootPanel(makePanelState({ fields: { modelAdvice: [] } }), { useSessions: usePanelSessions })
    try {
      await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
      let advice = panelDisclosureBody(env.mini.tree, 'advice')
      assert.match(textOf(advice), /No model suggestions yet\./)
      const trigger = panelButtonByAria(advice, 'Fix this: Model suggestions')
      assert.ok(trigger, 'section-level fix available for empty model advice')
      assert.equal(panelButtonByAria(advice, 'Fix this: Model suggestions · Item 1'), undefined, 'no item action for an empty list')
      await panelClick(trigger)
      const form = panelComposer(env.mini.tree)
      assert.match(textOf(form), /Fix this: Model suggestions/)
      await panelType(panelTextarea(env.mini.tree), 'add a note about the player state')
      await panelSubmit(env.mini.tree)
      const post = env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').at(-1)
      assert.deepEqual(post.body.target, { field: 'modelAdvice' })
      assert.match(textOf(panelDisclosureBody(env.mini.tree, 'advice')), /Revised advice/)
      assert.match(panelText(env.mini.tree), /Updated as you asked: Model suggestions/)
    } finally {
      env.cleanup()
    }
  }
  // Older StateView: no modelAdvice / snapshotEdit / scope / scopeIncluded / useSessions.
  {
    const old = makePanelState({ snapshotEdit: null, scope: null })
    delete old.observer.snapshotEdit
    delete old.observer.scope
    delete old.observer.session.scopeIncluded
    delete old.observer.modelAdvice
    const env = await bootPanel(old)
    try {
      const body = panelText(env.mini.tree)
      assert.equal(body.includes('Observed conversations'), false, 'scope section hidden without scope data')
      assert.equal(body.includes('Changed as you asked'), false, 'no edit indicator without snapshotEdit')
      assert.ok(body.includes('Overall judgment'))
      await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
      const advice = panelDisclosureBody(env.mini.tree, 'advice')
      assert.match(textOf(advice), /No model suggestions yet\./)
      await panelClick(panelDisclosureHead(env.mini.tree, 'settings'))
      const settingsText = textOf(panelDisclosureBody(env.mini.tree, 'settings'))
      assert.ok(settingsText.includes('Observer details'))
      assert.ok(settingsText.includes('Privacy'))
      assert.equal(settingsText.includes('Observed conversations'), false)
      // Inline fixing works without optional fields.
      await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
      await panelType(panelTextarea(env.mini.tree), 'plain words only')
      await panelSubmit(env.mini.tree)
      assert.match(panelText(env.mini.tree), /Updated as you asked: Overall judgment/)
    } finally {
      env.cleanup()
    }
  }
  // Malformed entries are skipped defensively while their Host array index is preserved.
  {
    const state = makePanelState({
      fields: {
        modelAdvice: [
          { title: '', detail: 'junk entry' },
          { title: 'Keep me', detail: '' },
          { title: 'Second note', detail: 'do this next', files: ['src/advice-file.js'] },
        ],
      },
    })
    const env = await bootPanel(state, { useSessions: usePanelSessions })
    try {
      await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
      const adviceText = textOf(panelDisclosureBody(env.mini.tree, 'advice'))
      assert.ok(adviceText.includes('Keep me'))
      assert.ok(adviceText.includes('Second note'))
      assert.ok(adviceText.includes('src/advice-file.js'))
      assert.equal(adviceText.includes('junk entry'), false)
      assert.equal(panelButtonByAria(env.mini.tree, 'Fix this: Model suggestions · Item 1'), undefined, 'malformed entry has no rendered item')
      await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Model suggestions · Item 3'))
      await panelType(panelTextarea(env.mini.tree), 'rewrite the second note')
      await panelSubmit(env.mini.tree)
      const post = env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').at(-1)
      assert.deepEqual(post.body.target, { field: 'modelAdvice', index: 2 }, 'Host source index preserved for the second rendered item')
      assert.match(textOf(panelDisclosureBody(env.mini.tree, 'advice')), /Revised advice 3/)
    } finally {
      env.cleanup()
    }
  }
})

test('manual-edit indicator: overridden markers, two-step reset, inline reset error, success fallback', async () => {
  const base = basePanelFields()
  const state = makePanelState({
    snapshotEdit: { edited: true, editedAt: 1760000000000, fields: ['understanding', 'modelAdvice'] },
    fields: {
      understanding: 'You changed the overall judgment.',
      modelAdvice: [{ title: 'Custom advice', detail: 'You changed this', files: [] }],
    },
  })
  const env = await bootPanel(state, { baseObserver: base, useSessions: usePanelSessions })
  try {
    let tree = env.mini.tree
    assert.ok(panelEditedIndicator(tree), 'manual-edit indicator rendered')
    assert.match(textOf(panelEditedIndicator(tree)), /Changed as you asked/)
    assert.match(textOf(panelEditedIndicator(tree)), /2 spot\(s\) changed as you asked/)
    assert.match(textOf(panelEditedIndicator(tree)), /Last changed:/)
    assert.ok(panelText(tree).includes('You changed the overall judgment.'), 'overridden judgment shown')
    assert.ok(panelText(tree).includes('55%'), 'read-only metrics stay observer-inferred')
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').includes('po-edited-mark')).length, 1, 'overridden judgment marker visible before disclosures open')
    // Overridden field inside the collapsed disclosure shows its marker once revealed.
    await panelClick(panelDisclosureHead(tree, 'advice'))
    assert.ok(panelText(tree).includes('Custom advice'))
    assert.equal(findAll(env.mini.tree, (node) => String(node.props && node.props.className || '').includes('po-edited-mark')).length, 2, 'overridden model suggestions marker visible')
    await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))

    // Reset is disabled while a composer is open (avoid racing a draft).
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
    const resetButton = () => findAll(env.mini.tree, (node) => node.type === 'button' && String(node.props.className || '').includes('po-edited-reset'))[0]
    assert.equal(resetButton().props.disabled, true, 'reset locked while a composer is open')
    assert.equal(resetButton().props.title, 'Apply or cancel your change first')
    assert.equal(panelButtonByAria(env.mini.tree, 'Fix this: How far along'), undefined, 'metrics have no edit action even with the composer open')
    await panelClick(panelButtonByText(panelComposer(env.mini.tree), 'Cancel'))

    // First click arms, showing a polite confirm hint; no request yet.
    await panelClick(resetButton())
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.snapshot').length, 0, 'arming reset sends nothing')
    assert.ok(panelButtonByText(env.mini.tree, 'Confirm reset? Click again'), 'reset armed')
    assert.equal(resetButton().props['data-confirm'], 'true')
    assert.match(panelText(env.mini.tree), /Click again to confirm; all your changes go back to the observer version\./)
    // Second click fails: inline error in the indicator, draft-less; no duplicate top banner.
    env.server.setFailure({ url: 'api/project-observer.snapshot', status: 500, body: { ok: false, error: { code: 'revision-failed', message: 'reset failed' } } })
    await panelClick(resetButton())
    const alerts = panelAlerts(env.mini.tree)
    assert.equal(alerts.length, 1, `only the indicator alert renders: ${JSON.stringify(alerts)}`)
    assert.match(alerts[0], /The model couldn't finish this change/)
    assert.ok(panelEditedIndicator(env.mini.tree).children.some((child) => child && child.props && child.props.role === 'alert'), 'reset error lives in the indicator')
    assert.ok(panelText(env.mini.tree).includes('You changed the overall judgment.'), 'failed reset changes nothing')
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.snapshot').length, 1)
    const dismiss = findAll(panelEditedIndicator(env.mini.tree), (node) => node.type === 'button' && node.props['aria-label'] === 'Dismiss')[0]
    await panelClick(dismiss)
    assert.equal(panelAlerts(env.mini.tree).length, 0)

    // Two-step success: reset posts {reset:true}, clears overrides, announces, restores base, focuses scroll region.
    globalThis.__focusCalls = []
    await panelClick(resetButton())
    await panelClick(panelButtonByText(env.mini.tree, 'Confirm reset? Click again'))
    await flush(30)
    const resetCall = env.server.log.filter((entry) => entry.url === 'api/project-observer.snapshot').at(-1)
    assert.deepEqual(resetCall.body, { sessionId: 's-1', workspaceId: 'ws-1', reset: true })
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0, 'reset does not refresh')
    tree = env.mini.tree
    assert.equal(panelEditedIndicator(tree), undefined, 'indicator gone once overrides are cleared')
    assert.equal(panelButtonByText(tree, 'Reset to observer version'), undefined, 'reset action hidden without overrides')
    const notice = findAll(tree, (node) => node.props && node.props.role === 'status' && String(node.props.className || '').includes('po-status-note'))[0]
    assert.ok(notice, 'reset status notice rendered')
    assert.match(textOf(notice), /Reset to the observer version/)
    assert.ok(panelText(tree).includes('The opening animation and the first page are in place.'), 'base judgment restored')
    assert.equal(panelText(tree).includes('You changed the overall judgment.'), false)
    assert.equal(panelText(tree).includes('Custom advice'), false)
    assert.ok(panelText(tree).includes('55%'), 'observer metrics stay in place')
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').includes('po-edited-mark')).length, 0, 'markers cleared')
    assert.equal(panelFocusLabel(panelLastFocus()), 'Observer content', 'focus falls back to the scroll region after the indicator unmounts')
  } finally {
    env.cleanup()
  }
})

test('conversation scope: visible section, toggles post the full list without refresh, R2 labels intact', async () => {
  const env = await bootPanel(makePanelState({ scope: { excludedSessionIds: [], conversations: [
    { sessionId: 's-1', createdAt: 1000, origin: null, isSeeded: false },
    { sessionId: 's-2', createdAt: 1100, origin: 'side', isSeeded: false },
    { sessionId: 's-3', createdAt: 1200, origin: 'subagent', isSeeded: false },
  ] } }), { useSessions: usePanelSessions })
  try {
    // Visible by default: no disclosure click is needed to pick observed conversations.
    assert.equal(panelDisclosureOpen(env.mini.tree, 'settings'), false, 'settings stays collapsed')
    const scopeSection = () => panelSectionByTitle(env.mini.tree, 'Observed conversations')
    assert.ok(scopeSection(), 'scope section is visible in the main panel')
    let rows = () => findAll(scopeSection(), (node) => node.type === 'li' && String(node.props.className || '').includes('po-scope-row'))
    assert.equal(rows().length, 3)
    const switchFor = (name) => findAll(rows().find((row) => textOf(row).includes(name)), (node) => node.type === 'button' && node.props.role === 'switch')[0]
    assert.match(switchFor('Side chat').props['aria-label'], /not auto-observed/i)
    assert.match(switchFor('Side chat').props['aria-label'], /exclusion list/i)
    assert.match(switchFor('Main task').props['aria-label'], /current conversation/i)
    assert.equal(textOf(scopeSection()).includes('(2 of a type not auto-observed)'), true)
    assert.ok(switchFor('Main task').props['aria-label'].includes('Main task'))
    assert.equal(panelButtonByText(scopeSection(), 'Include all').props.disabled, true, 'all included already')

    // Toggle a row off: full list posted, no refresh.
    await panelClick(switchFor('Side chat'))
    let scopePosts = env.server.log.filter((entry) => entry.url === 'api/project-observer.scope')
    assert.equal(scopePosts.length, 1)
    assert.deepEqual(scopePosts[0].body, { sessionId: 's-1', workspaceId: 'ws-1', excludedSessionIds: ['s-2'] })
    assert.match(textOf(scopeSection()), /2 of 3 conversations included/)
    assert.equal(switchFor('Side chat').props['aria-checked'], false)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0)
    // Only this conversation excludes the rest; then Include all clears the list.
    await panelClick(panelButtonByText(scopeSection(), 'Only this conversation'))
    scopePosts = env.server.log.filter((entry) => entry.url === 'api/project-observer.scope')
    assert.deepEqual(scopePosts[1].body.excludedSessionIds, ['s-2', 's-3'])
    assert.match(textOf(scopeSection()), /1 of 3 conversations included/)
    await panelClick(panelButtonByText(scopeSection(), 'Include all'))
    scopePosts = env.server.log.filter((entry) => entry.url === 'api/project-observer.scope')
    assert.deepEqual(scopePosts[2].body.excludedSessionIds, [])
    assert.match(textOf(scopeSection()), /3 of 3 conversations included/)
    // Failing toggle stays inline in the scope section (no top banner), keeps last state, dismissible.
    env.server.setFailure({ url: 'api/project-observer.scope', status: 500, body: { ok: false, error: { code: 'internal-error', message: 'boom' } } })
    await panelClick(switchFor('Subagent run'))
    const inlineAlerts = findAll(scopeSection(), (node) => node.props && node.props.role === 'alert')
    assert.equal(inlineAlerts.length, 1, 'scope failure renders inline')
    assert.match(textOf(inlineAlerts[0]), /Project Observer service hit an internal error\./)
    assert.equal(panelScroll(env.mini.tree).children.filter((child) => child && child.props && child.props.role === 'alert').length, 0, 'no duplicate top banner for scope failures')
    assert.equal(switchFor('Subagent run').props['aria-checked'], true, 'failed toggle keeps the last state')
    const dismiss = findAll(scopeSection(), (node) => node.type === 'button' && node.props['aria-label'] === 'Dismiss')[0]
    await panelClick(dismiss)
    assert.equal(findAll(scopeSection(), (node) => node.props && node.props.role === 'alert').length, 0)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0)
    assert.equal(env.server.log.filter((entry) => entry.url.startsWith('api/project-observer.state')).length, 1)
  } finally {
    env.cleanup()
  }
})

test('excluded conversation: compact notice, R1 inline re-include error, collapse fallback, suppression and manual inject', async () => {
  const state = makePanelState({
    session: { scopeIncluded: false },
    scope: {
      excludedSessionIds: ['s-1'],
      conversations: [
        { sessionId: 's-1', createdAt: 1000, origin: null, isSeeded: false },
        { sessionId: 's-2', createdAt: 1100, origin: 'side', isSeeded: false },
      ],
    },
  })
  state.observer.currentPressure = { ratio: 0.9, pressureTokens: 90000, contextWindow: 100000 }
  const env = await bootPanel(state, { useSessions: usePanelSessions })
  try {
    let tree = env.mini.tree
    let body = panelText(tree)
    assert.ok(body.includes('This conversation is excluded'))
    assert.ok(body.includes('This conversation is excluded from the observed scope'))
    assert.equal(body.includes('Context pressure is high'), false, 'high-pressure banner suppressed for excluded sessions')
    assert.equal(body.includes('Continue in a new conversation'), false, 'new-conversation CTA suppressed for excluded sessions')
    assert.equal(body.includes('Context pressure'), false, 'pressure stat suppressed for excluded sessions')
    assert.equal(panelButtonByText(tree, 'Inject into conversation').props.disabled, false, 'manual inject stays available')
    assert.ok(panelButtonByAria(tree, 'Fix this: Overall judgment'), 'inline fixes stay available while excluded')
    assert.match(panelText(tree), /You can still inject the handoff summary manually|manual injection is still available/i)
    // Fixing still works in an excluded conversation.
    await panelClick(panelButtonByAria(env.mini.tree, 'Fix this: Overall judgment'))
    await panelType(panelTextarea(env.mini.tree), 'show the next outcome clearly')
    await panelSubmit(env.mini.tree)
    assert.match(panelText(env.mini.tree), /Updated as you asked: Overall judgment/)
    // R1: failing re-include from the top notice renders inline in the notice, not as a top banner.
    const noticeWrap = () => findAll(env.mini.tree, (node) => String(node.props && node.props.className || '').includes('po-scope-notice-wrap'))[0]
    env.server.setFailure({ url: 'api/project-observer.scope', status: 500, body: { ok: false, error: { code: 'internal-error', message: 'boom' } } })
    await panelClick(panelButtonByText(noticeWrap(), 'Include this conversation again'))
    assert.equal(panelAlerts(env.mini.tree).length, 1, `exactly one notice error: ${JSON.stringify(panelAlerts(env.mini.tree))}`)
    assert.equal(findAll(noticeWrap(), (node) => node.props && node.props.role === 'alert').length, 1, 'error rendered inside the notice')
    assert.equal(panelScroll(env.mini.tree).children.filter((child) => child && child.props && child.props.role === 'alert').length, 0, 'no top banner for a notice-context failure')
    assert.match(textOf(noticeWrap()), /Project Observer service hit an internal error\./)
    const dismissNotice = findAll(noticeWrap(), (node) => node.type === 'button' && node.props['aria-label'] === 'Dismiss')[0]
    await panelClick(dismissNotice)
    assert.equal(panelAlerts(env.mini.tree).length, 0)
    // Visible scope section: inline excluded hint + scope controls.
    const scopeSection = () => panelSectionByTitle(env.mini.tree, 'Observed conversations')
    assert.ok(scopeSection(), 'scope section stays visible without opening a disclosure')
    assert.ok(textOf(scopeSection()).includes('This conversation is excluded: no scans, pressure updates, or automatic handoff'))
    assert.match(textOf(scopeSection()), /1 of 2 conversations included/)
    const sideSwitch = findAll(scopeSection(), (node) => node.type === 'button' && node.props.role === 'switch' && (node.props['aria-label'] || '').includes('Side chat'))[0]
    assert.ok(sideSwitch)
    // Scope-context failure stays inline in the always-visible scope section; no top-banner duplicate.
    env.server.setFailure({ url: 'api/project-observer.scope', status: 500, body: { ok: false, error: { code: 'internal-error', message: 'boom' } } })
    await panelClick(sideSwitch)
    assert.equal(findAll(scopeSection(), (node) => node.props && node.props.role === 'alert').length, 1, 'scope failure inline')
    assert.equal(panelScroll(env.mini.tree).children.filter((child) => child && child.props && child.props.role === 'alert').length, 0)
    assert.equal(panelAlerts(env.mini.tree).length, 1, 'no duplicate alert')
    const dismissScope = findAll(scopeSection(), (node) => node.type === 'button' && node.props['aria-label'] === 'Dismiss')[0]
    await panelClick(dismissScope)
    assert.equal(panelAlerts(env.mini.tree).length, 0)
    // Re-including the current conversation from the top notice clears the excluded state.
    await panelClick(panelButtonByText(noticeWrap(), 'Include this conversation again'))
    const scopePosts = env.server.log.filter((entry) => entry.url === 'api/project-observer.scope')
    assert.deepEqual(scopePosts[scopePosts.length - 1].body, { sessionId: 's-1', workspaceId: 'ws-1', excludedSessionIds: [] })
    tree = env.mini.tree
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').includes('po-scope-notice-wrap')).length, 0, 'excluded notice gone after re-include')
    assert.equal(panelText(tree).includes('This conversation is excluded'), false)
    assert.ok(panelText(tree).includes('Context pressure'), 'pressure stat returns once included')
    // Manual inject still works for any live session.
    await panelClick(panelButtonByText(env.mini.tree, 'Inject into conversation'))
    const injectCalls = env.server.log.filter((entry) => entry.url === 'api/project-observer.inject')
    assert.equal(injectCalls.length, 1)
    assert.deepEqual(injectCalls[0].body, { sessionId: 's-1' })
    assert.ok(panelText(env.mini.tree).includes('Pending…'))
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0)
  } finally {
    env.cleanup()
  }
})

test('baseline-empty, stale, disabled, missing-workspace, unavailable, and load-error states never show dead fix actions', async () => {
  // Empty baseline: empty card, no fix actions, settings reachable, model suggestions hidden.
  {
    const state = makePanelState({
      observer: {
        baselineReady: false, lastObservedAt: null, observationCount: 0,
        understanding: '', handoff: '', phase: '', progress: null,
        milestones: [], nextSteps: [], keyFiles: [], risks: [], changeSummary: '', modelAdvice: [],
      },
    })
    const env = await bootPanel(state, { useSessions: usePanelSessions })
    try {
      const body = panelText(env.mini.tree)
      assert.ok(body.includes('No observation yet'))
      assert.equal(findAll(env.mini.tree, (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this')).length, 0)
      assert.equal(panelDisclosure(env.mini.tree, 'advice'), undefined, 'model suggestions hidden until a baseline exists')
      assert.equal(panelDisclosureOpen(env.mini.tree, 'settings'), false)
      assert.ok(panelText(env.mini.tree).includes('Observed conversations'), 'scope usable for an empty baseline')
      assert.equal(panelButtonByText(env.mini.tree, 'Inject into conversation').props.disabled, true, 'inject disabled before a briefing')
      await panelClick(panelButtonByText(env.mini.tree, 'Observe now'))
      assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 1)
    } finally {
      env.cleanup()
    }
  }
  // Stale content with baselineReady false: renders read-only, no fix entry points.
  {
    const env = await bootPanel(makePanelState({ observer: { baselineReady: false } }), { useSessions: usePanelSessions })
    try {
      const body = panelText(env.mini.tree)
      assert.ok(body.includes('The opening animation and the first page are in place.'), 'stale content still renders')
      assert.equal(findAll(env.mini.tree, (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this')).length, 0, 'no dead fix actions before baselineReady')
      assert.equal(env.mini.tree && panelText(env.mini.tree).includes('Something off?'), false, 'no revise hint without fix actions')
      await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
      assert.equal(findAll(env.mini.tree, (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this')).length, 0)
    } finally {
      env.cleanup()
    }
  }
  // Disabled state: explanation + enable button + privacy; enabling applies the returned state.
  {
    const disabled = makePanelState({ observer: { enabled: false, status: 'disabled' } })
    disabled.workspace.enabled = false
    const env = await bootPanel(disabled, { useSessions: usePanelSessions })
    try {
      const body = panelText(env.mini.tree)
      assert.ok(body.includes('Project Observer is off'))
      assert.ok(body.includes('observer memory is stored only on this machine'))
      assert.equal(panelDisclosure(env.mini.tree, 'settings'), undefined)
      assert.equal(findAll(env.mini.tree, (node) => node.type === 'button' && (node.props['aria-label'] || '').startsWith('Fix this')).length, 0)
      await panelClick(panelButtonByText(env.mini.tree, 'Enable observer'))
      const enables = env.server.log.filter((entry) => entry.url === 'api/project-observer.enable')
      assert.equal(enables.length, 1)
      assert.deepEqual(enables[0].body, { enabled: true, workspaceId: 'ws-1', sessionId: 's-1' })
      assert.ok(panelText(env.mini.tree).includes('Overall judgment'), 'enabled panel renders after enabling')
    } finally {
      env.cleanup()
    }
  }
  // No workspace / observer unavailable states.
  {
    const noWorkspace = makePanelState()
    noWorkspace.workspace = null
    noWorkspace.observer = null
    const env = await bootPanel(noWorkspace)
    try {
      assert.ok(panelText(env.mini.tree).includes("This conversation isn't in a workspace"))
      assert.equal(panelButtonByText(env.mini.tree, 'Observe now'), undefined)
    } finally {
      env.cleanup()
    }
  }
  {
    const unavailable = makePanelState()
    unavailable.observer = null
    const env = await bootPanel(unavailable)
    try {
      assert.ok(panelText(env.mini.tree).includes("Project Observer isn't ready yet"))
      assert.ok(panelButtonByText(env.mini.tree, 'Retry'))
      assert.ok(panelAlerts(env.mini.tree).length <= 1)
    } finally {
      env.cleanup()
    }
  }
  // Initial load failure: error card with Retry; retrying loads the panel.
  {
    const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions, failInitialState: true })
    try {
      let body = panelText(env.mini.tree)
      assert.ok(body.includes("Couldn't load Project Observer state"))
      assert.ok(body.includes("Couldn't reach the Project Observer service."))
      await panelClick(panelButtonByText(env.mini.tree, 'Retry'))
      await flush(20)
      body = panelText(env.mini.tree)
      assert.ok(body.includes('Overall judgment'), 'retry loads the panel')
      assert.equal(env.server.log.filter((entry) => entry.url.startsWith('api/project-observer.state')).length, 2)
    } finally {
      env.cleanup()
    }
  }
})

test('zh locale: intuitive labels, inline composer copy, item hint, edit indicator and reset confirm', async () => {
  const base = { ...basePanelFields(), phase: '主要内容制作' }
  // Pre-existing metric override: read-only in the panel (no 改这里), still counted
  // by the manual-edit indicator and cleared by reset / the next judgment recompute.
  const state = makePanelState({
    snapshotEdit: { edited: true, editedAt: 1760000000000, fields: ['progress'] },
    fields: { phase: '主要内容制作', progress: 60 },
  })
  const env = await bootPanel(state, { baseObserver: base, useSessions: usePanelSessions, locale: 'zh' })
  try {
    let tree = env.mini.tree
    let body = panelText(tree)
    for (const label of [
      '大概做到哪了', '现在在哪个阶段', '观测者有多确定', '总体判断', '已经做出来的',
      '接下来会看到什么', '还需要留意', '改这里', '立即观测', '注入当前对话', '观测对话范围',
      '观测信息与隐私',
      '模型建议', '已按你的话改过', '有 1 处已按你的话改过', '还原观测者版本',
    ]) {
      assert.ok(body.includes(label), `missing zh label: ${label}`)
    }
    for (const stale of ['下一步产出', '里程碑', '置信度', '推测把握度', '提示词修订', '修订位置', '修订范围', '修改提示词', '应用修改', '观测者看到的']) {
      assert.equal(body.includes(stale), false, `old zh label present: ${stale}`)
    }
    assert.equal(panelRoot(tree).props['aria-label'], '项目观测者（预览版）面板')
    assert.ok(body.includes('最后观测：'))
    // Read-only metrics hint + primary correction hint in zh; no metric edit actions.
    assert.ok(body.includes('进度、阶段和把握是观测者自己推断的'))
    assert.ok(body.includes('改「总体判断」或成果后会自动重新推算，不用手动改'))
    assert.ok(body.includes('再点一下觉得不对的内容'))
    for (const metric of ['大概做到哪了', '现在在哪个阶段', '观测者有多确定', '上下文压力']) {
      assert.equal(panelButtonByAria(env.mini.tree, `改这里：${metric}`), undefined, `zh metric has no edit action: ${metric}`)
    }
    assert.ok(panelButtonByAria(env.mini.tree, '改这里：总体判断'), 'zh overall-judgment edit action present')
    assert.equal(panelButtonByAria(env.mini.tree, '改这里：总体判断').props['data-emphasis'], 'true')
    // Composer copy in zh, with the item override hint only for item targets.
    await panelClick(panelButtonByAria(env.mini.tree, '改这里：接下来会看到什么 · 第 2 项'))
    let form = panelComposer(env.mini.tree)
    assert.ok(form)
    assert.match(textOf(form), /改这里：接下来会看到什么 · 第 2 项/)
    assert.match(textOf(form), /哪里不对？用你自己的话告诉观测者/)
    assert.match(panelTextarea(env.mini.tree).props.placeholder, /例如：/)
    assert.match(panelTextarea(env.mini.tree).props.placeholder, /30 秒/)
    assert.match(textOf(form), /只改这一处；不会重读文件或记忆/)
    assert.match(textOf(form), /请不要写敏感信息/)
    assert.match(textOf(form), /改一条会固定整段内容，直到你再次修改或还原观测者版本。/)
    assert.ok(panelButtonByText(form, '就按这个改'))
    assert.ok(panelButtonByText(form, '取消'))
    await panelType(panelTextarea(env.mini.tree), '这条应该写成“做出一个能播放的 30 秒短片”')
    await panelSubmit(env.mini.tree)
    assert.match(panelText(env.mini.tree), /已按你的话改好：接下来会看到什么 · 第 2 项/)
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.revise').at(-1).body.instruction, '这条应该写成“做出一个能播放的 30 秒短片”')
    // zh reset: two-step confirm and success copy.
    const resetButton = () => findAll(env.mini.tree, (node) => node.type === 'button' && String(node.props.className || '').includes('po-edited-reset'))[0]
    await panelClick(resetButton())
    assert.ok(panelButtonByText(env.mini.tree, '确认还原？再点一下'))
    assert.match(panelText(env.mini.tree), /再点一下确认还原；所有改动都会回到观测者版本。/)
    await panelClick(panelButtonByText(env.mini.tree, '确认还原？再点一下'))
    await flush(30)
    assert.match(panelText(env.mini.tree), /已还原观测者版本/)
    assert.equal(panelText(env.mini.tree).includes('已按你的话改过'), false)
    assert.ok(panelText(env.mini.tree).includes('55%'))
    // Advice and settings copy in zh.
    await panelClick(panelDisclosureHead(env.mini.tree, 'advice'))
    const adviceText = textOf(panelDisclosureBody(env.mini.tree, 'advice'))
    for (const expected of ['给模型和下一位接手的人看的技术细节', '普通用户可以跳过', '关键文件', '交接摘要', '最近变化', '相关文件', 'src/advice-file.js']) {
      assert.ok(adviceText.includes(expected), `zh advice missing: ${expected}`)
    }
    assert.equal(panelButtonByAria(env.mini.tree, '改这里：关键文件 · 第 1 项'), undefined, 'zh key files has no item-level edit action')
    assert.ok(panelButtonByAria(env.mini.tree, '改这里：关键文件'))
    assert.ok(body.includes('已纳入 3 / 3 个对话'), 'zh scope summary visible by default')
    assert.ok(body.includes('不自动观测'), 'zh ineligible marking visible by default')
    await panelClick(panelDisclosureHead(env.mini.tree, 'settings'))
    const settingsText = textOf(panelDisclosureBody(env.mini.tree, 'settings'))
    for (const expected of ['观测信息', '隐私说明']) {
      assert.ok(settingsText.includes(expected), `zh settings missing: ${expected}`)
    }
    assert.equal(env.server.log.filter((entry) => entry.url === 'api/project-observer.refresh').length, 0)
  } finally {
    env.cleanup()
  }
})

test('single Fix this entry: one footer toggle reveals pick actions, picking opens the spot, cancel returns focus', async () => {
  const env = await bootPanel(makePanelState(), { useSessions: usePanelSessions })
  try {
    let tree = env.mini.tree
    assert.equal(panelRoot(tree).props['data-po-selecting'], undefined, 'normal view is not in pick mode')
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').split(' ').includes('po-pick-bar')).length, 0, 'no pick hint bar before activating')
    const footerFix = () => panelButtonByText(env.mini.tree, 'Fix this')
    assert.ok(footerFix(), 'single footer Fix this trigger')
    assert.ok(panelText(tree).includes('Choose “Fix this”, click the content that looks wrong'))
    // Clicking the single trigger enters pick mode; the footer becomes Cancel.
    await panelClick(footerFix())
    tree = env.mini.tree
    assert.equal(panelRoot(tree).props['data-po-selecting'], 'true', 'pick mode enabled')
    assert.equal(findAll(tree, (node) => String(node.props && node.props.className || '').split(' ').includes('po-pick-bar')).length, 1, 'pick hint bar appears')
    assert.ok(panelText(tree).includes('Click the section or item you want to fix'))
    assert.ok(panelButtonByText(tree, 'Cancel'), 'footer trigger becomes Cancel in pick mode')
    assert.ok(panelButtonByAria(tree, 'Fix this: Things to watch · Item 1'), 'pick actions are available in pick mode')
    // Picking a module opens the composer at that spot and leaves pick mode.
    await panelClick(panelButtonByAria(tree, 'Fix this: Things to watch · Item 1'))
    tree = env.mini.tree
    assert.equal(panelRoot(tree).props['data-po-selecting'], undefined, 'pick mode ends when the composer opens')
    assert.match(textOf(panelComposer(tree)), /Fix this: Things to watch · Item 1/)
    // Cancel returns focus to the footer trigger (the pick button unmounted).
    await panelClick(panelButtonByText(panelComposer(tree), 'Cancel'))
    await flush(20)
    assert.equal(panelComposer(env.mini.tree), undefined)
    assert.equal(panelFocusLabel(panelLastFocus()), 'Fix this', 'focus returns to the single footer trigger')
    // The Cancel action inside the pick bar leaves pick mode as well.
    await panelClick(panelButtonByText(env.mini.tree, 'Fix this'))
    const pickBar = findAll(env.mini.tree, (node) => String(node.props && node.props.className || '').split(' ').includes('po-pick-bar'))[0]
    await panelClick(panelButtonByText(pickBar, 'Cancel'))
    assert.equal(panelRoot(env.mini.tree).props['data-po-selecting'], undefined, 'pick mode cancelled')
    // Scope is visible without opening any disclosure.
    assert.ok(panelSectionByTitle(env.mini.tree, 'Observed conversations'), 'conversation scope visible in main view')
    assert.ok(panelText(env.mini.tree).includes('Conversations to observe') || panelText(env.mini.tree).includes('Observed conversations'))
  } finally {
    env.cleanup()
  }
})
