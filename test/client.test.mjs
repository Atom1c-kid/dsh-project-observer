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
  'milestoneDone', 'milestoneActive', 'milestonePending', 'milestoneUnknown',
  'confidenceHigh', 'confidenceMedium', 'confidenceLow', 'confidenceUnknown',
  'changeAdded', 'changeModified', 'changeDeleted', 'changeOther',
  'handoffReasonPressure', 'handoffReasonNewSession', 'handoffReasonManual', 'handoffReasonUnknown',
  'handoffAutoHandoffOn', 'handoffAutoHandoffOff',
  'privacyBody', 'privacyBodyGeneric',
  'errorCodeBadRequest', 'errorCodeSessionNotFound', 'errorCodeWorkspaceNotFound', 'errorCodeObserverNotEnabled',
  'errorCodeNoObservationYet', 'errorCodeSessionNotLive', 'errorCodeRefreshRejected', 'errorCodeInjectFailed',
  'errorCodeNetwork', 'errorCodeInvalidResponse', 'errorCodeAborted', 'errorCodeUiWorkspaceUnavailable',
  'errorCodeInternalError', 'errorCodeTimeout',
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

function createPluginFactory() {
  const fakeReact = createFakeReact()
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
    const enKeys = Object.keys(byLocale.get('en')).sort()
    const zhKeys = Object.keys(byLocale.get('zh')).sort()
    assert.deepEqual(enKeys, zhKeys)
    for (const key of enKeys) {
      assert.equal(typeof byLocale.get('en')[key], 'string')
      assert.equal(typeof byLocale.get('zh')[key], 'string')
      assert.ok(byLocale.get('en')[key].length > 0, `empty en copy for ${key}`)
      assert.ok(byLocale.get('zh')[key].length > 0, `empty zh copy for ${key}`)
    }
    const literalKeys = [...new Set(
      [...source.matchAll(/\bt\(\s*['"]([A-Za-z0-9_]+)['"]/g)].map((match) => match[1]),
    )]
    assert.ok(literalKeys.length > 50)
    for (const key of [...literalKeys, ...EXPECTED_MAPPED_KEYS]) {
      assert.ok(Object.hasOwn(byLocale.get('en'), key), `missing en key: ${key}`)
      assert.ok(Object.hasOwn(byLocale.get('zh'), key), `missing zh key: ${key}`)
    }
    // Final product copy: Project Observer display names and terminology.
    const zh = byLocale.get('zh')
    const en = byLocale.get('en')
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
    assert.equal(zh.sectionUnderstanding, '观测理解')
    assert.equal(en.sectionUnderstanding, 'Observed understanding')
    assert.equal(zh.sectionNextSteps, '建议下一步')
    assert.equal(en.sectionNextSteps, 'Recommended next steps')
    assert.equal(zh.sectionKeyFiles, '关键文件')
    assert.equal(en.sectionKeyFiles, 'Key files')
    assert.equal(zh.sectionHandoff, '交接摘要')
    assert.equal(en.sectionHandoff, 'Handoff summary')
    assert.equal(zh.sectionPhase, '当前阶段')
    assert.equal(en.sectionPhase, 'Current phase')
    assert.equal(zh.sectionRisks, '风险与待确认')
    assert.equal(en.sectionRisks, 'Risks and open items')
    assert.equal(zh.sectionDetails, '观测信息')
    assert.equal(en.sectionDetails, 'Observer details')
    assert.equal(zh.sectionProgress, '推测进度')
    assert.equal(
      zh.understandingDisclaimer,
      '以下内容由观测者依据工作区产物推断，可能不完整或已过时；请以实际文件与测试结果为准。',
    )
    assert.equal(
      en.understandingDisclaimer,
      'Inferred by the observer from workspace artifacts; it may be incomplete or stale. Verify against the actual files and tests.',
    )
    for (const key of [
      'confidenceHigh', 'confidenceMedium', 'confidenceLow', 'confidenceUnknown', 'metaConfidence',
      'keyFilesEmpty', 'keyFilesAria', 'evidenceLabel', 'relatedFilesLabel', 'modalPointLocal',
    ]) {
      assert.ok(Object.hasOwn(en, key), `missing en observation key: ${key}`)
      assert.ok(Object.hasOwn(zh, key), `missing zh observation key: ${key}`)
    }
    // Privacy copy states local-only memory, model-route excerpts, and that chats are never read.
    assert.match(zh.privacyBody, /观测记忆/)
    assert.match(zh.privacyBody, /本机/)
    assert.match(zh.privacyBody, /\{file\}/)
    assert.match(zh.privacyBody, /模型路由/)
    assert.match(zh.privacyBody, /不会读取/)
    assert.match(en.privacyBody, /observer memory/i)
    assert.match(en.privacyBody, /on this machine/i)
    assert.match(en.privacyBody, /\{file\}/)
    assert.match(en.privacyBody, /model route/i)
    assert.match(en.privacyBody, /never read/i)
    assert.match(zh.privacyBodyGeneric, /本机/)
    assert.match(en.privacyBodyGeneric, /on this machine/i)
    assert.doesNotMatch(zh.privacyBodyGeneric, /不会读取/)
    assert.match(zh.modalPointHandoff, /交接阈值/)
    assert.match(zh.modalPointLocal, /本机/)
    assert.match(en.modalPointLocal, /locally/i)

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

test('static accessibility and modal contract markers are present', async () => {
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
    'aria-label',
    'po-modal-root',
    'pointer-events: auto',
    "event.key === 'Escape'",
    "event.key !== 'Tab'",
    'previouslyFocused',
    'skipRef',
    'useDocumentPortal',
    "event.key.toLowerCase() === 'w'",
    "role: 'region'",
    "'aria-busy'",
    'po-modal-later',
    'po-key-files',
    'po-path-chip',
    'po-milestone-row',
    'data-confidence',
    'modalPointLocal',
  ]) {
    assert.ok(source.includes(marker), `missing accessibility marker: ${marker}`)
  }
  // The overlay is a fixed, pointer-events-auto layer; the host's overlay layer
  // is click-through, so the root must opt back in.
  assert.match(source, /\.po-modal-root\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*pointer-events:\s*auto;/)
})

test('observation fields render with graceful fallbacks for missing optional fields', async () => {
  const source = await readFile(CLIENT_PATH, 'utf8')
  for (const marker of [
    'state/project-observer/state.json',
    'normalizeConfidence',
    'confidenceLabel',
    'confidenceUnknown',
    'observer.confidence',
    'metaConfidence',
    'observer.keyFiles',
    'KeyFilesSection',
    'Array.isArray(keyFiles)',
    'keyFilesEmpty',
    'keyFilesAria',
    'normalizePathList(raw.evidence)',
    'normalizePathList(raw.files)',
    'evidenceLabel',
    'relatedFilesLabel',
    'modalPointLocal',
  ]) {
    assert.ok(source.includes(marker), `missing observation marker: ${marker}`)
  }
  // Key files render after recommended next steps and before understanding.
  const nextStepsAt = source.indexOf('sections.push(h(NextStepsSection')
  const keyFilesAt = source.indexOf('sections.push(h(KeyFilesSection')
  const understandingAt = source.indexOf('sections.push(h(UnderstandingSection')
  assert.ok(nextStepsAt !== -1 && keyFilesAt !== -1 && understandingAt !== -1)
  assert.ok(nextStepsAt < keyFilesAt && keyFilesAt < understandingAt)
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
