import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { resolveConfig } from '../src/config.js'
import { buildHandoffMessage, isObserverMessageEvent } from '../src/handoff.js'
import { ObserverEngine } from '../src/observer.js'
import { buildObservationPrompt, buildSystemPrompt, emptyObservation, parseObserverResponse } from '../src/prompt.js'
import {
  INDEXABLE_REVISION_FIELDS,
  PATH_BEARING_REVISION_FIELDS,
  RECOMPUTE_REVISION_FIELDS,
  REVISION_INSTRUCTION_MAX,
  RevisionError,
  applyRecomputedMetrics,
  assertRevisionIndex,
  buildRecomputePrompt,
  buildRevisionPrompt,
  normalizeRevisionInstruction,
  normalizeRevisionTarget,
  normalizeRevisionValue,
  parseRecomputeResponse,
  parseRevisionResponse,
} from '../src/revision.js'
import { scanWorkspace } from '../src/scanner.js'
import {
  EDITABLE_SNAPSHOT_FIELDS,
  computeOverrides,
  mergeSnapshot,
  normalizeOriginalSnapshot,
  normalizeSnapshotForEdit,
  pruneOverrides,
  sanitizeSnapshotOverrides,
  setSnapshotOverrideField,
  snapshotEditView,
  snapshotFieldsOf,
} from '../src/snapshot.js'
import { extractJsonObject } from '../src/util.js'

const OBSERVER_JSON = JSON.stringify({
  understanding: '项目已经有 README 与 package.json，表明这是一个 Node 项目。当前处于早期实现阶段。',
  phase: '核心实现',
  progress: 35,
  confidence: 'medium',
  milestones: [
    { title: '建立项目骨架', status: 'done', evidence: ['README.md', 'package.json'] },
    { title: '实现核心逻辑', status: 'active', evidence: ['src/index.js'] },
    { title: '补充测试与文档', status: 'pending', evidence: [] },
  ],
  nextSteps: [
    { title: '补齐核心模块测试', reason: '目前只有 README，缺少测试文件。', files: ['src/index.js'] },
    { title: '完善运行说明', reason: 'README 尚缺启动方式。', files: ['README.md'] },
  ],
  keyFiles: [
    { path: 'README.md', why: '项目目标与当前运行说明' },
    { path: 'package.json', why: '项目元数据与依赖入口' },
  ],
  risks: ['尚未看到测试文件'],
  handoff: '当前处于核心实现阶段，推测进度 35%。下一步先补齐核心模块测试，并完善 README 运行说明；优先查看 README.md 和 package.json。',
  changeSummary: '记录初始项目基线。',
})

const OBSERVER_JSON_2 = JSON.stringify({
  understanding: '新增了 src/app.js，核心逻辑已经出现；README 也补充了运行说明。当前逐步进入联调阶段。',
  phase: '联调测试',
  progress: 58,
  confidence: 'high',
  milestones: [
    { title: '建立项目骨架', status: 'done', evidence: ['README.md', 'package.json'] },
    { title: '实现核心逻辑', status: 'done', evidence: ['src/app.js', 'src/index.js'] },
    { title: '补充测试与文档', status: 'active', evidence: ['README.md'] },
  ],
  nextSteps: [
    { title: '为 app.js 补充测试', reason: '新增了 src/app.js 但还没有测试文件。', files: ['src/app.js'] },
  ],
  keyFiles: [
    { path: 'src/app.js', why: '新增的核心运行逻辑' },
    { path: 'README.md', why: '更新后的运行说明' },
  ],
  risks: ['仍未看到测试文件'],
  handoff: '核心实现已完成，推测进度 58%。下一步为 src/app.js 补测试，优先查看 src/app.js 与 README.md。',
  changeSummary: '新增 src/app.js，并更新 README。',
})

const OBSERVER_JSON_3 = JSON.stringify({
  understanding: '文档已补齐，项目进入文档交付阶段。',
  phase: '文档交付',
  progress: 82,
  confidence: 'medium',
  milestones: [
    { title: '建立项目骨架', status: 'done', evidence: ['README.md'] },
    { title: '补充测试与文档', status: 'active', evidence: ['docs/guide.md'] },
  ],
  nextSteps: [
    { title: '完善使用指南', reason: '指南仍需补充示例。', files: ['docs/guide.md'] },
  ],
  keyFiles: [
    { path: 'docs/guide.md', why: '新增的使用指南' },
    { path: 'src/app.js', why: '核心运行逻辑' },
  ],
  risks: ['仍需补齐文档'],
  handoff: '文档交付阶段，推测进度 82%。下一步完善 docs/guide.md。',
  changeSummary: '新增 docs/guide.md，并更新 README。',
})

const HUMAN_PROMPT_TEXT = 'SECRET USER REQUEST: please continue with the project'

function editableFromState(state) {
  const observer = state.observer
  return structuredClone({
    understanding: observer.understanding,
    phase: observer.phase,
    progress: observer.progress,
    confidence: observer.confidence,
    milestones: observer.milestones,
    nextSteps: observer.nextSteps,
    keyFiles: observer.keyFiles,
    risks: observer.risks,
    handoff: observer.handoff,
    changeSummary: observer.changeSummary,
    modelAdvice: observer.modelAdvice ?? [],
  })
}

async function writeDeltaFiles(root, { app = true, docs = false, readme = 'update' } = {}) {
  if (app) await writeFile(path.join(root, 'src', 'app.js'), 'export function run() { return "ok" }\n')
  if (docs) {
    await mkdir(path.join(root, 'docs'), { recursive: true })
    await writeFile(path.join(root, 'docs', 'guide.md'), '# Guide\n\nHow to use the widget.\n')
  }
  if (readme === 'update') {
    await writeFile(path.join(root, 'README.md'), '# Demo project\n\nThis project builds a small widget and now documents how to run it.\n')
  } else if (readme === 'delete') {
    await rm(path.join(root, 'README.md'))
  }
}

async function makeTempRoot(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dsh-observer-test-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  return root
}

async function writeWorkspaceFiles(root) {
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(path.join(root, 'node_modules', 'dep'), { recursive: true })
  await mkdir(path.join(root, '.git'), { recursive: true })
  await mkdir(path.join(root, '.hidden'), { recursive: true })
  await mkdir(path.join(root, 'secrets'), { recursive: true })
  await writeFile(path.join(root, 'README.md'), '# Demo project\n\nThis project builds a small widget.\n')
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', versions: { node: '24' } }, null, 2))
  await writeFile(path.join(root, 'src', 'index.js'), 'export const answer = 42\n')
  await writeFile(path.join(root, 'src', 'env.ts'), "export const envName = 'demo'\n")
  await writeFile(path.join(root, 'notes.xyz'), 'UNKNOWN_EXT_SECRET_123\n')
  await writeFile(path.join(root, 'node_modules', 'dep', 'index.js'), 'dependency code that must be ignored\n')
  await writeFile(path.join(root, '.git', 'config'), '[core]\n')
  await writeFile(path.join(root, '.hidden', 'secret.txt'), 'hidden file must be ignored\n')
  await writeFile(path.join(root, 'package-lock.json'), '{"lockfileVersion":3}')
  await writeFile(path.join(root, '.env'), 'API_KEY=secret\n')
  await writeFile(path.join(root, 'credentials.json'), '{"token":"secret"}')
  await writeFile(path.join(root, 'prod.env'), 'PROD_TOKEN=SECRET_PROD_ENV_123\n')
  await writeFile(path.join(root, 'id_rsa'), 'FAKE_PRIVATE_KEY_MATERIAL_FOR_TESTS\nSECRET_ID_RSA_123\n')
  await writeFile(path.join(root, 'terraform.tfvars'), 'db_password = "SECRET_TFVARS_123"\n')
  await writeFile(path.join(root, 'AuthKey.p8'), 'SECRET_P8_123\n')
  await writeFile(path.join(root, 'service-account.json'), '{"private_key":"SECRET_SERVICE_ACCOUNT_123"}')
  await writeFile(path.join(root, 'secrets', 'api.yaml'), 'token: SECRET_DIR_123\n')
}

function makeFakeCtx({ stateDir, workspace, modelReplies = [] }) {
  const listeners = new Map()
  const routes = new Map()
  const provided = new Map()
  const warnings = []
  const llmCalls = []
  let replyIndex = 0
  const agents = new Map()
  const sessions = new Map()
  let projectionDefinition
  let pressure = { pressureTokens: 100, contextWindow: 1000 }
  const workspaces = new Map([[workspace.id, workspace]])
  const disposers = []
  const streamImpl = (options) => {
    llmCalls.push(options)
    const reply = modelReplies[replyIndex] ?? modelReplies.at(-1) ?? OBSERVER_JSON
    replyIndex += 1
    return (async function* generate() {
      // A reply may be a delayed object so a test can commit an observation
      // while a revision model call is still in flight.
      let text = reply
      if (reply !== null && typeof reply === 'object') {
        if (reply.wait !== undefined) await reply.wait
        text = reply.text
      }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }
  const llm = {
    listProviders: () => [{ id: 'test-provider', name: 'Test Provider' }],
    listModels: async () => [{ provider: 'test-provider', id: 'test-model', name: 'Test Model' }],
    stream: streamImpl,
    // Exercise the prepared-call path the plugin prefers: the configure
    // callback selects the least reasoning effort exposed by the route.
    async prepareCall(config, _signal, configure) {
      const model = { provider: config.provider, id: config.model, name: config.model, reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }] } }
      let controls = { provider: config.provider, model: config.model, maxTokens: config.maxTokens }
      if (typeof configure === 'function') controls = configure(controls, model) ?? controls
      return {
        model,
        config: controls,
        stream: options => streamImpl({ ...controls, ...options }),
      }
    },
  }
  const ctx = {
    logger: { warn: (...args) => { warnings.push(args.map(String).join(' ')) }, info: () => {}, error: () => {} },
    workspaceRegistry: {
      get: id => workspaces.get(id),
      list: () => [...workspaces.values()],
    },
    agents: {
      get: id => agents.get(id),
      list: () => [...agents.values()],
    },
    sessions: {
      get: id => sessions.get(id),
      list: () => [...sessions.values()],
    },
    llm,
    connection: {
      fetch: {
        register: (route) => {
          routes.set(route.path, route)
          return async () => { routes.delete(route.path) }
        },
      },
    },
    sessionProjections: {
      async register(definition) {
        projectionDefinition = definition
        return {
          stateOf(session) {
            let state = definition.init(session.header, 0)
            for (const event of session.ownEvents()) state = definition.apply(state, event)
            return state
          },
          async dispose() {},
        }
      },
    },
    get: (name) => {
      if (name === 'tokenMeter') {
        return {
          contextPressure: () => pressure,
          measure: () => ({ totalTokens: pressure.pressureTokens }),
        }
      }
      if (name === 'agentDefaultModel') {
        return { currentSelection: () => ({ provider: 'test-provider', model: 'test-model' }) }
      }
      if (name === 'workingDirectory') return undefined
      return undefined
    },
    on: (event, handler) => {
      const list = listeners.get(event) ?? []
      list.push(handler)
      listeners.set(event, list)
      return () => {
        const current = listeners.get(event) ?? []
        listeners.set(event, current.filter(item => item !== handler))
      }
    },
    effect: (fn) => {
      const disposer = fn()
      if (typeof disposer === 'function') disposers.push(disposer)
      return () => {}
    },
    provide: (name, face) => {
      provided.set(name, face)
    },
  }
  const setPressure = (next) => { pressure = next }
  const dispose = async () => {
    for (const disposer of disposers.reverse()) await disposer()
  }
  const stateHome = path.dirname(path.dirname(stateDir))
  return { ctx, listeners, routes, provided, warnings, llmCalls, agents, sessions, workspaces, setPressure, dispose, stateDir, stateHome, projection: () => projectionDefinition }
}

function makeSession(id, cwd, events = []) {
  const session = {
    id,
    header: { id, cwd, isSeeded: false, createdAt: Date.now(), version: 4 },
    events,
    ownEvents() { return this.events },
    requestContext() { return { contextWindow: 1000 } },
  }
  return session
}

function makeAgent(session) {
  return {
    id: session.id,
    session,
    injected: [],
    inbox: { nextStep: [], nextTurn: [] },
    model: { current: () => ({ provider: 'test-provider', model: 'test-model' }) },
    inject(message) {
      this.injected.push(message)
      this.inbox.nextStep.push(message)
    },
  }
}

async function waitFor(check, timeoutMs = 5_000, label = 'condition') {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}`)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

async function callRoute(route, { method = 'GET', url, body, headers } = {}) {
  const request = new Request(url ?? 'http://127.0.0.1/api/project-observer.state', {
    method,
    headers: { 'content-type': 'application/json', ...(headers ?? {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const response = await route.fetch(request)
  const json = await response.json()
  return { status: response.status, json }
}

async function applyPlugin(harness, config) {
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = harness.stateHome
  try {
    const plugin = await import('../index.js')
    await plugin.apply(harness.ctx, config)
    return plugin
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
}

test('config clamps and resolves defaults', () => {
  const defaults = resolveConfig({})
  assert.equal(defaults.scanIntervalMs, 30_000)
  assert.equal(defaults.language, 'zh')
  assert.equal(defaults.autoHandoff, true)
  assert.equal(defaults.provider, '')
  const odd = resolveConfig({ scanIntervalMs: 1, pressureThreshold: 5, language: 'en', provider: 'p', model: '', autoHandoff: false, excludeDirs: ['foo', 'foo', 3] })
  assert.equal(odd.scanIntervalMs, 5_000)
  assert.equal(odd.pressureThreshold, 0.99)
  assert.equal(odd.language, 'en')
  assert.equal(odd.provider, '')
  assert.equal(odd.model, '')
  assert.equal(odd.autoHandoff, false)
  assert.ok(odd.excludeDirs.includes('foo'))
})

test('extractJsonObject handles plain, fenced and prose-wrapped JSON', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 })
  assert.deepEqual(extractJsonObject('```json\n{"a":2}\n```'), { a: 2 })
  assert.deepEqual(extractJsonObject('Here is the result: {"a":3} Thanks.'), { a: 3 })
  assert.equal(extractJsonObject('not json'), undefined)
})

test('parseObserverResponse normalizes values and preserves prose fallback', () => {
  const knownPaths = new Set(['README.md', 'package.json', 'src/index.js', 'src/app.js'])
  const parsed = parseObserverResponse(`Here you go:\n\`\`\`json\n${OBSERVER_JSON}\n\`\`\``, null, { knownPaths })
  assert.equal(parsed.structured, true)
  assert.equal(parsed.observation.phase, '核心实现')
  assert.equal(parsed.observation.progress, 35)
  assert.equal(parsed.observation.confidence, 'medium')
  assert.equal(parsed.observation.milestones[0].status, 'done')
  assert.deepEqual(parsed.observation.milestones[0].evidence, ['README.md', 'package.json'])
  assert.equal(parsed.observation.nextSteps[0].title, '补齐核心模块测试')
  assert.deepEqual(parsed.observation.nextSteps[0].files, ['src/index.js'])
  assert.deepEqual(parsed.observation.keyFiles.map(item => item.path), ['README.md', 'package.json'])

  const prose = parseObserverResponse('项目似乎处于早期，只有 README。', null)
  assert.equal(prose.structured, false)
  assert.match(prose.observation.understanding, /只有 README/)
  assert.equal(prose.observation.handoff, '项目似乎处于早期，只有 README。')

  const empty = parseObserverResponse('   ', null)
  assert.equal(empty, null)

  const fractional = parseObserverResponse('{"progress": 0.58}', null)
  assert.equal(fractional.observation.progress, 58)
})

test('model-cited paths are grounded in the observed artifact index', () => {
  const knownPaths = new Set(['README.md', 'package.json', 'src/index.js', 'src/env.ts'])
  const raw = JSON.stringify({
    understanding: '有 README 与入口文件。',
    confidence: 'high',
    milestones: [
      { title: '骨架', status: 'done', evidence: ['README.md', 'invented.js', '../outside.js'] },
    ],
    nextSteps: [
      { title: '补测试', reason: '未见测试', files: ['src/index.js', '/etc/passwd', 'missing.md'] },
    ],
    keyFiles: [
      { path: './README.md', why: '说明' },
      { path: '/tmp/workspace/package.json', why: '元数据' },
      { path: 'src/env.ts:12', why: '环境入口' },
      { path: 'invented.js', why: '编造' },
      { path: '../outside.js', why: '越界' },
    ],
  })
  const parsed = parseObserverResponse(raw, null, { knownPaths, workspacePath: '/tmp/workspace' })
  assert.deepEqual(parsed.observation.keyFiles.map(item => item.path), ['README.md', 'package.json', 'src/env.ts'])
  assert.deepEqual(parsed.observation.milestones[0].evidence, ['README.md'])
  assert.deepEqual(parsed.observation.nextSteps[0].files, ['src/index.js'])

  // If every cited key file is invalid, fall back to scanner-selected paths.
  const fallback = parseObserverResponse(JSON.stringify({
    understanding: '有产物。',
    keyFiles: [{ path: 'invented.js', why: '编造' }],
  }), null, { knownPaths, fallbackPaths: ['package.json', 'nope.js'] })
  assert.deepEqual(fallback.observation.keyFiles.map(item => item.path), ['package.json'])
})

test('scanner ignores hidden/dependency/secret files and produces baseline + delta', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const config = resolveConfig({ maxExcerptChars: 500 })

  const baseline = await scanWorkspace({ workspacePath, previousIndex: {}, baselineDone: false, config })
  assert.equal(baseline.mode, 'baseline')
  const paths = Object.keys(baseline.index)
  assert.ok(paths.includes('README.md'))
  assert.ok(paths.includes('package.json'))
  assert.ok(paths.includes('src/index.js'))
  assert.ok(paths.includes('src/env.ts'), 'env.ts is an ordinary source module and must stay observable')
  assert.ok(!paths.includes('node_modules/dep/index.js'))
  assert.ok(!paths.includes('.git/config'))
  assert.ok(!paths.includes('.hidden/secret.txt'))
  assert.ok(!paths.includes('package-lock.json'))
  assert.ok(!paths.includes('.env'))
  assert.ok(!paths.includes('credentials.json'))
  assert.ok(!paths.includes('prod.env'))
  assert.ok(!paths.includes('id_rsa'))
  assert.ok(!paths.includes('terraform.tfvars'))
  assert.ok(!paths.includes('AuthKey.p8'))
  assert.ok(!paths.includes('service-account.json'))
  assert.ok(!paths.includes('secrets/api.yaml'))
  assert.ok(paths.includes('notes.xyz'))
  const baselineJson = JSON.stringify(baseline)
  for (const sentinel of ['SECRET_PROD_ENV_123', 'SECRET_ID_RSA_123', 'SECRET_TFVARS_123', 'SECRET_P8_123', 'SECRET_DIR_123', 'SECRET_SERVICE_ACCOUNT_123', 'UNKNOWN_EXT_SECRET_123', 'API_KEY']) {
    assert.ok(!baselineJson.includes(sentinel), `baseline leaked ${sentinel}`)
  }
  assert.match(baseline.treeText, /README\.md/)
  assert.ok(baseline.excerpts.some(excerpt => excerpt.path === 'README.md'))
  assert.ok(baseline.excerpts.every(excerpt => !excerpt.path.includes('node_modules')))

  const noChange = await scanWorkspace({ workspacePath, previousIndex: baseline.index, baselineDone: true, config })
  assert.equal(noChange.mode, 'delta')
  assert.equal(noChange.changes.length, 0)

  await new Promise(resolve => setTimeout(resolve, 15))
  await writeFile(path.join(workspacePath, 'src', 'app.js'), 'export function run() { return "ok" }\n')
  await writeFile(path.join(workspacePath, 'src', 'env.ts'), "export const envName = 'updated'\n")
  await writeFile(path.join(workspacePath, 'README.md'), '# Demo project\n\nThis project builds a small widget and now documents how to run it.\n')
  await writeFile(path.join(workspacePath, 'notes.xyz'), 'UNKNOWN_EXT_SECRET_UPDATED_123\n')
  await writeFile(path.join(workspacePath, 'prod.env'), 'PROD_TOKEN=UPDATED_PROD_ENV_SECRET_456\n')
  await writeFile(path.join(workspacePath, 'id_rsa'), 'UPDATED_ID_RSA_SECRET_456\n')
  await writeFile(path.join(workspacePath, 'terraform.tfvars'), 'db_password = "UPDATED_TFVARS_SECRET_456"\n')
  await writeFile(path.join(workspacePath, 'AuthKey.p8'), 'UPDATED_P8_SECRET_456\n')
  await rm(path.join(workspacePath, 'src', 'index.js'))
  const delta = await scanWorkspace({ workspacePath, previousIndex: baseline.index, baselineDone: true, config })
  assert.equal(delta.mode, 'delta')
  assert.ok(delta.added.some(change => change.path === 'src/app.js'))
  assert.ok(delta.modified.some(change => change.path === 'README.md'))
  assert.ok(delta.modified.some(change => change.path === 'src/env.ts'))
  assert.ok(delta.deleted.some(change => change.path === 'src/index.js'))
  assert.ok(delta.changes.find(change => change.path === 'src/app.js').excerpt.text.includes('run'))
  assert.ok(delta.changes.find(change => change.path === 'src/env.ts').excerpt.text.includes('updated'))
  const unknownChange = delta.changes.find(change => change.path === 'notes.xyz')
  assert.ok(unknownChange, 'non-text-candidate change is listed for awareness')
  assert.equal(unknownChange.excerpt, undefined, 'non-text-candidate content is never excerpted')
  for (const forbidden of ['prod.env', 'id_rsa', 'terraform.tfvars', 'AuthKey.p8', 'secrets/api.yaml']) {
    assert.ok(!delta.changes.some(change => change.path === forbidden), `${forbidden} must not be observed`)
  }
  const deltaJson = JSON.stringify(delta.changes)
  for (const sentinel of ['UPDATED_PROD_ENV_SECRET_456', 'UPDATED_ID_RSA_SECRET_456', 'UPDATED_TFVARS_SECRET_456', 'UPDATED_P8_SECRET_456', 'UNKNOWN_EXT_SECRET_UPDATED_123', 'API_KEY']) {
    assert.ok(!deltaJson.includes(sentinel), `delta leaked ${sentinel}`)
  }
  const deltaPrompt = buildObservationPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    previous: null,
    scan: delta,
    trigger: 'turn-end',
    now: Date.now(),
    config,
  })
  for (const sentinel of ['PROD_TOKEN', 'PRIVATE KEY', 'db_password', 'UNKNOWN_EXT_SECRET', 'UPDATED_TFVARS_SECRET', 'UPDATED_P8_SECRET']) {
    assert.ok(!deltaPrompt.user.includes(sentinel), `delta prompt leaked ${sentinel}`)
  }
})

test('observer prompt contains only artifacts and parses handoff message', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const config = resolveConfig({})
  const scan = await scanWorkspace({ workspacePath, previousIndex: {}, baselineDone: false, config })
  const prompt = buildObservationPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    previous: null,
    scan,
    trigger: 'enable',
    now: Date.now(),
    config,
  })
  assert.match(prompt.system, /用户的要求|用户请求/)
  assert.match(prompt.system, /只输出一个合法 JSON/)
  assert.match(prompt.system, /Project Observer/)
  assert.match(prompt.system, /keyFiles/)
  assert.match(prompt.system, /尊重手动修订/)
  assert.match(prompt.system, /不要悄悄改回/)
  // Visual, concrete outcome language for user-facing fields, plus a bottom technical layer.
  assert.match(prompt.system, /接下来会看到什么/)
  assert.match(prompt.system, /已经可以播放的开场动画/)
  assert.match(prompt.system, /能点开查看的初版页面/)
  assert.match(prompt.system, /构思与需求/)
  assert.match(prompt.system, /主要内容制作/)
  assert.match(prompt.system, /收尾打磨/)
  assert.match(prompt.system, /模型建议/)
  assert.match(prompt.system, /modelAdvice/)
  assert.match(prompt.system, /少技术深度/)
  assert.match(prompt.system, /技术细节/)
  assert.match(prompt.system, /观测者的推断/)
  assert.match(prompt.system, /不确定/)
  assert.match(prompt.system, /有多确定/)
  assert.match(prompt.system, /总体判断/)
  assert.match(prompt.system, /面板不提供手动修改入口/)
  assert.match(prompt.system, /自动推断/)
  assert.match(prompt.system, /重新推算/)
  assert.ok(!prompt.system.includes('下一步产出'), 'observation prompt must not use the old outcome label')
  assert.ok(!prompt.system.includes('Next deliverables'))
  assert.ok(!prompt.system.includes('证据置信度'))
  const englishSystem = buildSystemPrompt('en')
  assert.match(englishSystem, /Respect manual corrections/)
  assert.match(englishSystem, /do not silently revert them/)
  assert.match(englishSystem, /json/i)
  assert.match(englishSystem, /What you'll see next/)
  assert.match(englishSystem, /an opening animation you can already play/)
  assert.match(englishSystem, /a first page you can click through/)
  assert.match(englishSystem, /concept and requirements/)
  assert.match(englishSystem, /main content production/)
  assert.match(englishSystem, /finishing and polish/)
  assert.match(englishSystem, /Model suggestions/)
  assert.match(englishSystem, /modelAdvice/)
  assert.match(englishSystem, /low technical depth/)
  assert.match(englishSystem, /implementation path/)
  assert.match(englishSystem, /how sure the observer is/)
  assert.match(englishSystem, /inference/)
  assert.match(englishSystem, /uncertain/)
  assert.match(englishSystem, /Overall judgment/)
  assert.match(englishSystem, /does not expose manual edits/)
  assert.match(englishSystem, /continuous inference/)
  assert.match(englishSystem, /re-infers these metrics/)
  assert.ok(!englishSystem.toLowerCase().includes('next deliverables'))
  assert.ok(!englishSystem.includes('Evidence confidence'))
  assert.match(prompt.user, /README\.md/)
  assert.match(prompt.user, /This project builds a small widget/)
  assert.match(prompt.user, /接下来会看到什么/)
  assert.match(prompt.user, /modelAdvice/)
  assert.match(prompt.user, /不要写实现步骤或文件深挖/)
  assert.ok(!prompt.user.includes('下一步产出'))
  assert.ok(!prompt.user.includes('node_modules'))
  assert.ok(!prompt.user.includes('API_KEY'))
  for (const sentinel of ['PROD_TOKEN', 'PRIVATE KEY', 'db_password', 'SECRET_P8', 'SECRET_DIR', 'UNKNOWN_EXT_SECRET']) {
    assert.ok(!prompt.user.includes(sentinel), `baseline prompt leaked ${sentinel}`)
  }

  const state = {
    observer: {
      understanding: '当前处于核心实现阶段。',
      phase: '核心实现',
      progress: 35,
      confidence: 'medium',
      milestones: [{ title: '建立项目骨架', status: 'done', evidence: ['README.md'] }],
      nextSteps: [{ title: '补齐测试', reason: '缺少测试文件', files: ['src/index.js'] }],
      keyFiles: [
        { path: 'README.md', why: '项目说明与运行方式' },
        { path: 'src/index.js', why: '当前核心入口' },
      ],
      risks: ['尚未看到测试文件'],
      handoff: '下一步补齐测试，优先查看 README.md。',
      changeSummary: '初始基线',
      modelAdvice: [
        { title: '先补测试入口', detail: '在 src/index.js 旁增加可运行的测试入口', files: ['src/index.js'] },
      ],
      generatedAt: Date.now(),
      model: { provider: 'test-provider', model: 'test-model' },
    },
    recentChanges: [
      { path: 'old.js', action: 'added', at: 1_000, size: 10 },
      { path: 'new.js', action: 'modified', at: 2_000, size: 20 },
    ],
  }
  const { message, text } = buildHandoffMessage({
    state,
    workspace: { workspaceId: 'ws-1', title: 'Demo', path: workspacePath },
    reason: 'pressure',
    previousSessionId: 'session-old',
    language: 'zh',
    now: Date.now(),
  })
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'project-observer')
  assert.equal(message.source.form, 'snapshot')
  assert.equal(message.source.reason, 'pressure')
  assert.ok(message.source.sections.length >= 4)
  assert.match(text, /当前处于核心实现阶段/)
  assert.match(text, /新对话交接/)
  assert.match(text, /不要重新扫描整个项目|避免重新扫描整个项目/)
  assert.match(text, /## 总体判断/)
  assert.match(text, /关键文件（优先核对）/)
  assert.match(text, /README\.md/)
  assert.match(text, /## 接下来会看到什么/)
  assert.match(text, /## 模型建议/)
  assert.match(text, /观测者的把握：中/)
  assert.match(text, /已经做出来的：/)
  assert.match(text, /- 先补测试入口 — 在 src\/index\.js 旁增加可运行的测试入口（相关文件：src\/index\.js）/)
  assert.match(text, /再按“接下来会看到什么”推进/)
  assert.match(text, /并按“模型建议”落实技术细节/)
  assert.match(text, /相关文件：src\/index\.js/)
  assert.ok(text.indexOf('## 接下来会看到什么') < text.indexOf('## 模型建议'), 'next outcomes come before model suggestions')
  assert.ok(text.indexOf('## 模型建议') < text.indexOf('## 关键文件（优先核对）'), 'model suggestions come before key files')
  assert.ok(!text.includes('下一步产出'))
  assert.ok(!text.includes('建议下一步'))
  assert.ok(!text.includes('证据置信度'))
  assert.ok(text.indexOf('new.js') < text.indexOf('old.js'), 'newest artifact change is listed first')
  assert.equal(isObserverMessageEvent({ type: 'user/message', data: message }), true)

  // English handoff uses the same intuitive labels and closing instruction.
  const enHandoff = buildHandoffMessage({
    state,
    workspace: { workspaceId: 'ws-1', title: 'Demo', path: workspacePath },
    reason: 'pressure',
    previousSessionId: 'session-old',
    language: 'en',
    now: Date.now(),
  })
  assert.match(enHandoff.text, /## What you'll see next/)
  assert.match(enHandoff.text, /## Model suggestions/)
  assert.match(enHandoff.text, /## Overall judgment/)
  assert.match(enHandoff.text, /How sure the observer is: medium/)
  assert.match(enHandoff.text, /Already made:/)
  assert.match(enHandoff.text, /- 先补测试入口 — 在 src\/index\.js 旁增加可运行的测试入口 \(files: src\/index\.js\)/)
  assert.match(enHandoff.text, /work through "What you'll see next"/)
  assert.match(enHandoff.text, /follow the "Model suggestions"/)
  assert.ok(!enHandoff.text.includes('Next deliverables'))
  assert.ok(!enHandoff.text.includes('Recommended next steps'))
  assert.ok(!enHandoff.text.includes('Evidence confidence'))

  // Previous observation notes use the same plain-language labels in both languages.
  const zhPreviousPrompt = buildObservationPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    previous: state.observer,
    scan,
    trigger: 'manual',
    now: Date.now(),
    config,
  })
  assert.match(zhPreviousPrompt.user, /【此前观测记录】/)
  assert.match(zhPreviousPrompt.user, /此前设想接下来会出现的成果/)
  assert.match(zhPreviousPrompt.user, /观测者的把握：medium/)
  assert.match(zhPreviousPrompt.user, /此前的总体判断/)
  assert.match(zhPreviousPrompt.user, /已经做出来的/)
  assert.match(zhPreviousPrompt.user, /还需要留意/)
  assert.match(zhPreviousPrompt.user, /此前的模型建议/)
  assert.match(zhPreviousPrompt.user, /先补测试入口/)
  assert.match(zhPreviousPrompt.user, /接下来会看到什么/)
  assert.ok(!zhPreviousPrompt.user.includes('此前的下一步产出'))
  assert.ok(!zhPreviousPrompt.user.includes('下一步产出'))
  assert.ok(!zhPreviousPrompt.user.includes('此前建议的下一步'))
  assert.ok(!zhPreviousPrompt.user.includes('证据置信度'))
  const enPreviousPrompt = buildObservationPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    previous: state.observer,
    scan,
    trigger: 'manual',
    now: Date.now(),
    config: resolveConfig({ language: 'en' }),
  })
  assert.match(enPreviousPrompt.user, /Previous upcoming outcomes/)
  assert.match(enPreviousPrompt.user, /How sure the observer is: medium/)
  assert.match(enPreviousPrompt.user, /Previous overall judgment/)
  assert.match(enPreviousPrompt.user, /Already made/)
  assert.match(enPreviousPrompt.user, /Things to watch/)
  assert.match(enPreviousPrompt.user, /Previous model suggestions/)
  assert.match(enPreviousPrompt.user, /what you'll see next/i)
  assert.ok(!enPreviousPrompt.user.includes('Previous next deliverables'))
  assert.ok(!enPreviousPrompt.user.includes('Next deliverables'))
  assert.ok(!enPreviousPrompt.user.includes('Previous recommended next steps'))
  assert.ok(!enPreviousPrompt.user.includes('Evidence confidence'))
})

test('prompt ceiling keeps the JSON instruction even with long headers', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const config = resolveConfig({ maxPromptChars: 2_000 })
  const scan = await scanWorkspace({ workspacePath, previousIndex: {}, baselineDone: false, config })
  const prompt = buildObservationPrompt({
    workspace: { title: 'T'.repeat(5_000), path: `/${'p'.repeat(5_000)}` },
    previous: {
      understanding: 'previous context '.repeat(500),
      handoff: 'old handoff',
    },
    scan,
    trigger: 'enable',
    now: Date.now(),
    config,
  })
  assert.ok(prompt.user.length <= 2_000, `prompt exceeded ceiling: ${prompt.user.length}`)
  assert.match(prompt.user, /输出 JSON/)
  assert.ok(!prompt.user.includes('T'.repeat(200)), 'workspace title was capped')
})

test('host plugin routes, observation, pressure and new-conversation handoff', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const stateHome = path.join(root, 'dsh-home')
  const workspace = {
    id: 'ws-1',
    path: workspacePath,
    title: 'Demo',
    sessionIds: ['session-main'],
  }
  const harness = makeFakeCtx({ stateDir: path.join(stateHome, 'state', 'project-observer'), workspace, modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2] })
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = stateHome
  let applyPlugin
  try {
    applyPlugin = await import('../index.js')
  } finally {
    // applyPlugin.apply reads DSH_HOME inside apply, not at import; leave it set until apply below.
  }
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.agents.set(mainAgent.id, mainAgent)
  try {
    await applyPlugin.apply(harness.ctx, { scanIntervalMs: 60_000, turnDebounceMs: 20, pressureThreshold: 0.8, language: 'zh' })
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
  t.after(async () => { await harness.dispose() })

  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const injectRoute = harness.routes.get('/api/project-observer.inject')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  assert.ok(stateRoute && enableRoute && refreshRoute && injectRoute && snapshotRoute && scopeRoute)
  const face = harness.provided.get('project-observer')
  assert.equal(typeof face.applySnapshot, 'function')
  assert.equal(typeof face.setScope, 'function')
  assert.equal(harness.projection().key, 'project-observer')
  assert.equal(harness.projection().stateVersion, 1)

  // Initial state is disabled.
  let result = await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.enabled, false)
  assert.equal(result.json.observer.status, 'disabled')
  assert.equal(result.json.workspace.workspaceId, 'ws-1')

  // Bad requests fail cleanly.
  result = await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { enabled: 'yes' } })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'bad-request')
  result = await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=nope' })
  assert.equal(result.status, 404)

  // Enable starts a baseline observation.
  result = await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-1', enabled: true } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.enabled, true)
  await waitFor(async () => {
    const state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'baseline observation')
  assert.equal(harness.llmCalls.length, 1)
  const firstCall = harness.llmCalls[0]
  assert.ok(firstCall.system.includes('项目观测者'))
  assert.ok(firstCall.system.includes('Project Observer'))
  assert.equal(firstCall.messages.length, 1)
  assert.equal(firstCall.reasoningEffort, 'off', 'observer selects the least reasoning effort the route exposes')
  assert.equal(firstCall.maxTokens, 4_096)
  assert.ok(firstCall.messages[0].content[0].text.includes('README.md'))
  assert.ok(!JSON.stringify(firstCall).includes('SECRET USER REQUEST'))

  let state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
  assert.equal(state.apiVersion, 2)
  assert.equal(state.observer.phase, '核心实现')
  assert.equal(state.observer.progress, 35)
  assert.equal(state.observer.confidence, 'medium')
  assert.deepEqual(state.observer.keyFiles.map(item => item.path), ['README.md', 'package.json'])
  assert.deepEqual(state.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.equal(state.observer.session.scopeIncluded, true)
  assert.deepEqual(state.observer.scope.excludedSessionIds, [])
  assert.equal(state.observer.scope.conversations.length, 1)
  assert.deepEqual(Object.keys(state.observer.scope.conversations[0]).sort(), ['createdAt', 'isSeeded', 'origin', 'sessionId'])
  assert.equal(state.observer.scope.conversations[0].sessionId, 'session-main')
  assert.equal(typeof state.observer.scope.conversations[0].createdAt, 'number')
  assert.equal(state.observer.scope.conversations[0].origin, null)
  assert.equal(state.observer.scope.conversations[0].isSeeded, false)
  assert.equal(state.observer.privacy.localStateOnly, true)
  assert.equal(state.observer.privacy.modelReceivesArtifactExcerpts, true)
  assert.equal(state.observer.privacy.stateFile, 'state/project-observer/state.json')
  assert.equal(state.observer.milestones[0].status, 'done')
  assert.equal(state.observer.session.isNewConversation, true)
  assert.equal(state.observer.session.handoffEligible, true)
  // No context-pressure signal yet, so no automatic handoff is armed.
  assert.equal(state.observer.session.autoHandoffReady, false)
  assert.equal(state.observer.session.handoffInjected, false)
  assert.ok(!('artifactIndex' in state.observer))

  // A turn-end with high context pressure recommends a new conversation.
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  mainSession.events.push(
    { type: 'user/message', seq: 0, data: { id: 'u0', role: 'user', content: [{ type: 'text', text: 'SECRET USER REQUEST' }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 1, data: {} },
  )
  for (const handler of harness.listeners.get('session/event') ?? []) {
    handler(mainSession, { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } })
  }
  state = await waitFor(async () => {
    const current = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
    return current.observer.handoffRecommended ? current : undefined
  }, 2_000, 'pressure recommendation')
  assert.ok(state.observer.pressure.ratio > 0.8)
  assert.equal(state.observer.handoffRecommended, true)
  assert.equal(state.observer.currentPressure.ratio, 0.9)
  assert.equal(state.observer.session.isNewConversation, false)
  assert.equal(state.observer.session.autoHandoffReady, false)

  // Starting a new conversation injects the briefing at the first pre-step,
  // after the human prompt, and never includes the user's request text.
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(newSession.id, newAgent)
  const humanMessage = {
    id: 'u-new',
    role: 'user',
    content: [{ type: 'text', text: 'SECRET USER REQUEST: please continue' }],
    source: { kind: 'user' },
  }
  const preStepHandlers = harness.listeners.get('agent/pre-step') ?? []
  assert.equal(preStepHandlers.length, 1)
  state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-new' })).json
  assert.equal(state.observer.session.isNewConversation, true)
  assert.equal(state.observer.session.handoffEligible, true)
  assert.equal(state.observer.session.autoHandoffReady, true)
  const decision = await preStepHandlers[0](
    {
      agent: newAgent,
      messages: [humanMessage],
      turn: 1,
      step: 1,
      signal: new AbortController().signal,
      modelSelection: { provider: 'test-provider', model: 'test-model' },
    },
    async () => ({ kind: 'enter', messages: [humanMessage], startsRequestSeries: true }),
  )
  assert.equal(decision.kind, 'enter')
  assert.equal(decision.startsRequestSeries, true)
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[0], humanMessage)
  const injected = decision.messages[1]
  assert.equal(injected.role, 'user')
  assert.equal(injected.source.kind, 'project-observer')
  assert.equal(injected.source.form, 'snapshot')
  assert.equal(injected.source.reason, 'pressure')
  assert.match(injected.content[0].text, /核心实现/)
  assert.match(injected.content[0].text, /接下来会看到什么/)
  assert.ok(!injected.content[0].text.includes('SECRET USER REQUEST'))

  // The pre-step insertion is not durable until admission: before its
  // committed user/message event, the observer must not claim it was injected.
  state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-new' })).json
  assert.equal(state.observer.session.handoffInjected, false)
  assert.equal(state.observer.handoffRecommended, true)
  assert.equal(state.observer.lastHandoff, null)

  // Commit the observer message and verify the panel sees it as injected and
  // the recommendation was consumed.
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injected })
  for (const handler of harness.listeners.get('session/event') ?? []) {
    handler(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injected })
  }
  state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-new' })).json
  assert.equal(state.observer.session.handoffInjected, true)
  assert.equal(state.observer.session.autoHandoffReady, false)
  assert.equal(state.observer.lastHandoff.reason, 'pressure')
  assert.equal(state.observer.lastHandoff.fromSessionId, 'session-main')
  assert.equal(state.observer.lastHandoff.toSessionId, 'session-new')
  assert.equal(state.observer.handoffRecommended, false)
  // The old conversation's pressure is history, not this panel's reading.
  assert.equal(state.observer.pressure, null)

  // A second pre-step on the same new session never duplicates the handoff.
  const secondDecision = await preStepHandlers[0](
    { agent: newAgent, messages: [{ ...humanMessage, id: 'u-2' }], turn: 2, step: 1, signal: new AbortController().signal, modelSelection: {} },
    async () => ({ kind: 'enter', messages: [{ ...humanMessage, id: 'u-2' }] }),
  )
  assert.equal(secondDecision.messages.length, 1)

  // Manual injection queues context in the live agent and reports pending.
  result = await callRoute(injectRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.inject', body: { sessionId: 'session-new' } })
  assert.equal(result.status, 200)
  assert.equal(newAgent.injected.length, 1)
  assert.equal(newAgent.injected[0].source.kind, 'project-observer')
  assert.equal(newAgent.injected[0].source.reason, 'manual')
  assert.equal(result.json.observer.session.injectionPending, true)
  assert.equal(result.json.observer.lastHandoff.reason, 'pressure')
  // The manual handoff becomes recorded only when its message is committed.
  const manualMessage = newAgent.injected[0]
  newSession.events.push({ type: 'user/message', seq: 1, time: Date.now(), data: manualMessage })
  for (const handler of harness.listeners.get('session/event') ?? []) {
    handler(newSession, { type: 'user/message', seq: 1, time: Date.now(), data: manualMessage })
  }
  state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-new' })).json
  assert.equal(state.observer.session.injectionPending, false)
  assert.equal(state.observer.session.handoffInjected, true)
  assert.equal(state.observer.lastHandoff.reason, 'manual')

  // A no-change refresh does not call the model again.
  await new Promise(resolve => setTimeout(resolve, 10))
  const beforeRefresh = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
  const callsBefore = harness.llmCalls.length
  result = await callRoute(refreshRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.refresh', body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  await waitFor(async () => {
    const current = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
    return current.observer.status === 'idle'
      && current.observer.lastCheckedAt !== null
      && current.observer.lastCheckedAt > beforeRefresh.observer.lastCheckedAt
      ? current
      : undefined
  }, 3_000, 'no-change refresh')
  assert.equal(harness.llmCalls.length, callsBefore)

  // Changing artifacts causes a delta observation whose prompt contains the
  // previous understanding and the new file, not user messages.
  await new Promise(resolve => setTimeout(resolve, 20))
  await writeFile(path.join(workspacePath, 'src', 'app.js'), 'export function run() { return "ok" }\n')
  await writeFile(path.join(workspacePath, 'README.md'), '# Demo project\n\nUpdated run instructions for the widget.\n')
  result = await callRoute(refreshRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.refresh', body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  await waitFor(async () => {
    const current = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
    return current.observer.observationCount >= 2 && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'delta observation')
  assert.equal(harness.llmCalls.length, callsBefore + 1)
  const deltaCall = harness.llmCalls.at(-1)
  assert.match(deltaCall.messages[0].content[0].text, /本次检测到的产物变化/)
  assert.match(deltaCall.messages[0].content[0].text, /项目观测者（预览版）/)
  assert.match(deltaCall.messages[0].content[0].text, /src\/app\.js/)
  assert.match(deltaCall.messages[0].content[0].text, /上次观测记录/)
  assert.ok(!JSON.stringify(deltaCall).includes('SECRET USER REQUEST'))

  state = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-main' })).json
  assert.equal(state.observer.progress, 58)
  assert.equal(state.observer.confidence, 'high')
  assert.deepEqual(state.observer.keyFiles.map(item => item.path), ['src/app.js', 'README.md'])
  assert.ok(state.observer.recentChanges.some(change => change.path === 'src/app.js' && change.action === 'added'))
  for (let index = 1; index < state.observer.recentChanges.length; index += 1) {
    assert.ok(state.observer.recentChanges[index - 1].at >= state.observer.recentChanges[index].at)
  }
  assert.ok(state.observer.journal.length >= 2)

  // Disable stops observation and reports disabled.
  result = await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-1', sessionId: 'session-main', enabled: false } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.status, 'disabled')
  assert.equal(result.json.observer.enabled, false)
  assert.equal(result.json.observer.session.sessionId, 'session-main')

  // The state file was written and contains durable observer memory. Writes
  // are debounced, so wait for the disabled snapshot to land.
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(stateHome, 'state', 'project-observer', 'state.json'), 'utf8'))
      return value.workspaces['ws-1'].enabled === false && value.workspaces['ws-1'].observer.progress === 58 ? value : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted disabled state')
  assert.equal(persisted.workspaces['ws-1'].observer.progress, 58)
  assert.deepEqual(persisted.workspaces['ws-1'].observer.keyFiles.map(item => item.path), ['src/app.js', 'README.md'])
  assert.equal(persisted.workspaces['ws-1'].enabled, false)
})

test('core engine persists observer memory across a reload and handles compaction', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const stateHome = path.join(root, 'dsh-home')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = stateHome
  let engine
  try {
    const workspace = { id: 'ws-reload', path: workspacePath, title: 'Reload', sessionIds: [] }
    const harness = makeFakeCtx({ stateDir: path.join(stateHome, 'state', 'project-observer'), workspace, modelReplies: [OBSERVER_JSON] })
    engine = new ObserverEngine(harness.ctx, { scanIntervalMs: 60_000, language: 'zh' })
    await engine.initProjection()
    engine.start()
    const session = makeSession('s-reload', workspacePath)
    harness.sessions.set(session.id, session)
    const agent = makeAgent(session)
    harness.agents.set(session.id, agent)
    await engine.setEnabled({ workspaceId: 'ws-reload', enabled: true })
    await waitFor(async () => {
      const state = engine.getState({ sessionId: 's-reload' })
      return state.observer.status === 'idle' && state.observer.baselineReady ? state : undefined
    }, 5_000, 'reload baseline')
    await engine.dispose()
    engine = undefined

    // Compact marker marks a recommendation even without pressure details.
    const harness2 = makeFakeCtx({ stateDir: path.join(stateHome, 'state', 'project-observer'), workspace, modelReplies: [OBSERVER_JSON] })
    harness2.sessions.set(session.id, session)
    harness2.agents.set(session.id, agent)
    engine = new ObserverEngine(harness2.ctx, { scanIntervalMs: 60_000, language: 'zh' })
    await engine.initProjection()
    engine.start()
    const loaded = engine.getState({ workspaceId: 'ws-reload' })
    assert.equal(loaded.observer.enabled, true)
    assert.equal(loaded.observer.phase, '核心实现')
    assert.equal(loaded.observer.progress, 35)

    // A new conversation without a pressure/compaction signal stays clean:
    // no automatic handoff is injected until the context-full condition holds.
    const fresh = makeSession('s-fresh', workspacePath)
    const freshAgent = makeAgent(fresh)
    harness2.sessions.set(fresh.id, fresh)
    harness2.agents.set(fresh.id, freshAgent)
    const freshState = engine.getState({ sessionId: 's-fresh' })
    assert.equal(freshState.observer.session.isNewConversation, true)
    assert.equal(freshState.observer.session.handoffEligible, true)
    assert.equal(freshState.observer.session.autoHandoffReady, false)
    const humanFresh = { id: 'u-fresh', role: 'user', content: [{ type: 'text', text: 'unrelated task' }], source: { kind: 'user' } }
    const noPressureDecision = await engine.handlePreStep(
      { agent: freshAgent, messages: [humanFresh], turn: 1, step: 1, signal: new AbortController().signal },
      async () => ({ kind: 'enter', messages: [humanFresh] }),
    )
    assert.equal(noPressureDecision.messages.length, 1)
    assert.equal(noPressureDecision.messages[0], humanFresh)

    engine.handleSessionEvent(session, { type: 'compaction/end', seq: 9, data: {} })
    const afterCompaction = engine.getState({ sessionId: 's-reload' })
    assert.equal(afterCompaction.observer.handoffRecommended, true)
    assert.ok(afterCompaction.observer.pressure.compactedAt > 0)

    // A seeded fork is never eligible for automatic handoff, even after a
    // recommendation exists; its panel can still offer manual injection.
    const fork = makeSession('s-fork', workspacePath)
    fork.header.isSeeded = true
    const forkAgent = makeAgent(fork)
    harness2.sessions.set(fork.id, fork)
    harness2.agents.set(fork.id, forkAgent)
    const forkState = engine.getState({ sessionId: 's-fork' })
    assert.equal(forkState.observer.session.isNewConversation, true)
    assert.equal(forkState.observer.session.handoffEligible, false)
    assert.equal(forkState.observer.session.autoHandoffReady, false)

    // A manual message claimed into a rejected step is neither committed nor
    // discarded; turn-end reconciliation must clear the stuck pending mark.
    const manual = makeSession('s-manual', workspacePath)
    const manualAgent = makeAgent(manual)
    harness2.sessions.set(manual.id, manual)
    harness2.agents.set(manual.id, manualAgent)
    engine.injectNow({ sessionId: 's-manual' })
    assert.equal(engine.getState({ sessionId: 's-manual' }).observer.session.injectionPending, true)
    manualAgent.inbox.nextStep.length = 0 // admitted/claimed, then the step was rejected
    engine.handleSessionEvent(manual, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'blocked' } } })
    const afterRejected = engine.getState({ sessionId: 's-manual' })
    assert.equal(afterRejected.observer.session.injectionPending, false)
    assert.equal(afterRejected.observer.session.handoffInjected, false)
    assert.equal(afterRejected.observer.lastHandoff, null)

    // A resumed session never gets a duplicate handoff.
    session.events.push(
      { type: 'user/message', seq: 0, data: { id: 'u', role: 'user', content: [{ type: 'text', text: 'keep' }], source: { kind: 'user' } } },
    )
    const decision = await engine.handlePreStep(
      { agent, messages: [{ id: 'u', role: 'user', source: { kind: 'user' } }], turn: 2, step: 1, signal: new AbortController().signal },
      async () => ({ kind: 'enter', messages: [{ id: 'u', role: 'user', source: { kind: 'user' } }] }),
    )
    assert.equal(decision.messages.length, 1)
  } finally {
    if (engine !== undefined) await engine.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})

test('snapshot helpers: merge, three-way diff, pruning and edit metadata', () => {
  const base = {
    understanding: 'base',
    phase: 'p',
    progress: 40,
    confidence: 'medium',
    milestones: [{ title: 'm', status: 'done', evidence: ['README.md'] }],
    nextSteps: [{ title: 'n', reason: 'r', files: ['README.md'] }],
    keyFiles: [{ path: 'README.md', why: 'w' }],
    risks: ['risk'],
    handoff: 'h',
    changeSummary: 'c',
    generatedAt: 10,
    model: { provider: 'p', model: 'm' },
  }
  const merged = mergeSnapshot(base, { progress: null, confidence: null, keyFiles: [], understanding: 'user' })
  assert.equal(merged.progress, null, 'null progress override is meaningful')
  assert.equal(merged.confidence, null)
  assert.deepEqual(merged.keyFiles, [])
  assert.equal(merged.understanding, 'user')
  assert.equal(merged.phase, 'p')
  assert.equal(merged.generatedAt, 10)
  assert.deepEqual(merged.model, { provider: 'p', model: 'm' })

  assert.deepEqual(
    sanitizeSnapshotOverrides({ progress: null, confidence: 'bogus', unknown: 1, keyFiles: [{ path: 'README.md', why: 'x' }] }),
    { progress: null, keyFiles: [{ path: 'README.md', why: 'x' }] },
  )
  assert.deepEqual(sanitizeSnapshotOverrides('nope'), {})

  const original = snapshotFieldsOf(base)
  const base2 = { ...base, progress: 80, phase: 'p2' }
  // Untouched fields keep an existing override even as the base changes.
  assert.deepEqual(
    computeOverrides({ base: base2, currentOverrides: { progress: 55, understanding: 'old' }, submitted: { ...original, phase: 'p2' }, original }),
    { understanding: 'old', progress: 55 },
  )
  // Edited fields override unless they were changed back to the current base.
  assert.deepEqual(
    computeOverrides({ base: base2, currentOverrides: { progress: 55 }, submitted: { ...original, progress: 80, understanding: 'new' }, original }),
    { understanding: 'new' },
  )
  // Without `original`, only fields differing from the base override.
  const baseFields2 = snapshotFieldsOf(base2)
  assert.deepEqual(
    computeOverrides({ base: base2, currentOverrides: { progress: 55 }, submitted: { ...baseFields2, progress: 90 }, original: undefined }),
    { progress: 90 },
  )

  const index = { 'README.md': {}, 'src/keep.js': {} }
  const context = { index, workspacePath: '/tmp/ws' }
  assert.deepEqual(
    pruneOverrides({
      keyFiles: [{ path: 'src/gone.js', why: 'gone' }, { path: 'src/keep.js', why: 'keep' }],
      nextSteps: [{ title: 'user', reason: '', files: ['src/gone.js'] }],
      risks: [],
      understanding: 'base',
      progress: 40,
    }, { base, ...context }),
    { keyFiles: [{ path: 'src/keep.js', why: 'keep' }], risks: [] },
  )
  // A deliberate empty override saved while paths were valid survives pruning.
  assert.deepEqual(pruneOverrides({ keyFiles: [] }, { base, ...context }), { keyFiles: [] })
  // A path override emptied by deletion while the base has paths is dropped.
  assert.deepEqual(pruneOverrides({ keyFiles: [{ path: 'src/gone.js', why: '' }] }, { base, ...context }), {})
  assert.deepEqual(pruneOverrides({ keyFiles: [{ path: 'src/gone.js', why: '' }] }, { base: { ...base, keyFiles: [] }, ...context }), {})
  // Partial pruning keeps surviving paths inside milestones and next steps.
  assert.deepEqual(
    pruneOverrides({
      milestones: [
        { title: 'u1', status: 'active', evidence: ['src/keep.js', 'src/gone.js'] },
        { title: 'u2', status: 'pending', evidence: ['src/gone.js'] },
      ],
      nextSteps: [
        { title: 's1', reason: 'r', files: ['src/keep.js', 'src/gone.js'] },
      ],
    }, { base, ...context }),
    {
      milestones: [
        { title: 'u1', status: 'active', evidence: ['src/keep.js'] },
        { title: 'u2', status: 'pending', evidence: [] },
      ],
      nextSteps: [{ title: 's1', reason: 'r', files: ['src/keep.js'] }],
    },
  )

  assert.deepEqual(snapshotEditView({}), { edited: false, editedAt: null, fields: [] })
  assert.deepEqual(snapshotEditView({ understanding: 'x', keyFiles: [] }, 5), { edited: true, editedAt: 5, fields: ['understanding', 'keyFiles'] })
  assert.deepEqual(mergeSnapshot({}, {}).keyFiles, [])
  assert.equal(normalizeOriginalSnapshot(undefined), undefined)
  assert.equal(normalizeOriginalSnapshot('x'), undefined)
  assert.deepEqual(
    normalizeOriginalSnapshot({ progress: null, keyFiles: [{ path: 'README.md', why: '' }] }),
    { progress: null, keyFiles: [{ path: 'README.md', why: '' }] },
  )

  const grounded = normalizeSnapshotForEdit({
    keyFiles: [
      { path: './README.md', why: 'a' },
      { path: '/tmp/ws/src/keep.js:3', why: 'b' },
    ],
  }, context)
  assert.deepEqual(grounded.keyFiles.map(item => item.path), ['README.md', 'src/keep.js'])
  assert.equal(
    normalizeSnapshotForEdit({ keyFiles: [{ path: 'SRC/KEEP.JS', why: 'c' }] }, context).keyFiles[0].path,
    'src/keep.js',
    'unique case-insensitive match grounds to the indexed spelling',
  )
  assert.throws(
    () => normalizeSnapshotForEdit({ keyFiles: [{ path: 'invented.js', why: '' }] }, context),
    error => error.code === 'invalid-paths' && error.detail === 'invented.js',
  )
  assert.throws(
    () => normalizeSnapshotForEdit({ progress: 101 }, context),
    error => error.code === 'invalid-snapshot' && error.detail === 'progress must be an integer between 0 and 100',
  )
})

test('handoff body stays within 5000 chars and carries the manual-edit note in both languages', () => {
  const state = {
    snapshotOverrides: { understanding: 'user', progress: 50, keyFiles: [], risks: [] },
    observer: {
      understanding: '长'.repeat(6_000),
      phase: '阶段'.repeat(50),
      progress: 50,
      confidence: 'high',
      milestones: Array.from({ length: 10 }, (_, index) => ({
        title: `里程碑 ${index} ${'节'.repeat(150)}`,
        status: 'done',
        evidence: ['README.md', 'package.json', 'src/index.js', 'src/app.js'],
      })),
      nextSteps: Array.from({ length: 8 }, (_, index) => ({
        title: `步骤 ${index} ${'要'.repeat(230)}`,
        reason: '理由'.repeat(150),
        files: ['src/index.js', 'src/app.js', 'README.md', 'package.json'],
      })),
      keyFiles: Array.from({ length: 8 }, (_, index) => ({ path: `file-${index}.js`, why: '原因'.repeat(70) })),
      risks: Array.from({ length: 8 }, (_, index) => `风险 ${index} ${'险'.repeat(300)}`),
      handoff: '交接'.repeat(700),
      changeSummary: '总'.repeat(500),
      modelAdvice: Array.from({ length: 6 }, (_, index) => ({
        title: `建议 ${index} ${'技'.repeat(100)}`,
        detail: '说明'.repeat(280),
        files: ['README.md', 'package.json', 'src/index.js', 'src/app.js'],
      })),
      generatedAt: 1_700_000_000_000,
      model: { provider: 'p', model: 'm' },
    },
    recentChanges: Array.from({ length: 20 }, (_, index) => ({
      path: `changed-${index}.js`,
      action: 'modified',
      at: 1_700_000_000_000 + index,
      size: 10,
    })),
  }
  const workspace = { workspaceId: 'ws-cap', title: 'Cap', path: '/tmp/ws' }
  for (const language of ['zh', 'en']) {
    const { message, text } = buildHandoffMessage({
      state,
      workspace,
      reason: 'pressure',
      previousSessionId: 'session-old',
      language,
      now: 1_700_000_000_000,
    })
    assert.ok(text.length <= 5_000, `${language} handoff exceeded the 5000-char cap: ${text.length}`)
    assert.equal(message.content[0].text, text)
    assert.ok(message.source.kind === 'project-observer')
    if (language === 'zh') {
      assert.match(text, /手动修订：快照中有 4 项由用户手动修订，优先于观测者推断。/)
      assert.match(text, /观测者的把握：高/)
      assert.match(text, /已经做出来的：/)
      assert.ok(!text.includes('下一步产出'))
      assert.ok(!text.includes('证据置信度'))
    } else {
      assert.match(text, /Manual edits: 4 snapshot field\(s\) were edited by the user and take precedence over observer inference\./)
      assert.match(text, /How sure the observer is: high/)
      assert.match(text, /Already made:/)
      assert.ok(!text.toLowerCase().includes('next deliverables'))
      assert.ok(!text.includes('Evidence confidence'))
    }
  }
  // No overrides -> no manual-edit line.
  const plain = buildHandoffMessage({
    state: { observer: state.observer, recentChanges: [] },
    workspace,
    reason: 'manual',
    previousSessionId: null,
    language: 'zh',
    now: 1_700_000_000_000,
  })
  assert.ok(!plain.text.includes('手动修订'))
  assert.ok(plain.text.length <= 5_000)
})

test('snapshot edits save locally, persist separately from the observer base, and never call the model or scan', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-edit', path: workspacePath, title: 'Edit', sessionIds: ['session-edit'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2],
  })
  const session = makeSession('session-edit', workspacePath)
  harness.sessions.set(session.id, session)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-edit'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'

  // Before any baseline exists a non-reset save is rejected; reset is allowed.
  let result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { sessionId: 'session-edit', snapshot: { progress: 10 } } })
  assert.equal(result.status, 409)
  assert.equal(result.json.error.code, 'no-observation-yet')
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { sessionId: 'session-edit', reset: true, snapshot: 'ignored' } })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-edit', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = (await callRoute(stateRoute, { url: stateUrl })).json
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'snapshot edit baseline')
  const callsBefore = harness.llmCalls.length
  const original = editableFromState(baseline)
  const submitted = {
    ...structuredClone(original),
    understanding: '用户手动修订：核心模块已拆分，测试仍待补齐。',
    progress: 62,
    keyFiles: [
      { path: './README.md', why: '项目说明' },
      { path: `${workspacePath}/package.json`, why: '项目元数据' },
      { path: 'SRC/INDEX.JS:3', why: '入口模块' },
    ],
    milestones: [
      { title: '用户里程碑：骨架', status: 'done', evidence: ['./README.md'] },
      { title: '联调与测试', status: 'active', evidence: ['src/index.js', 'src/env.ts:1'] },
    ],
    nextSteps: [{ title: '补齐测试', reason: '当前没有测试文件。', files: ['src/index.js'] }],
    risks: ['缺少测试', '   ', '需要人工验证'],
    handoff: '用户手动修订的交接摘要：先补测试。',
    changeSummary: '用户手动修订的变化总结。',
  }
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { workspaceId: 'ws-edit', sessionId: 'session-edit', snapshot: submitted, original },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  assert.equal(result.json.apiVersion, 2)
  const edited = result.json
  assert.equal(edited.observer.understanding, '用户手动修订：核心模块已拆分，测试仍待补齐。')
  assert.equal(edited.observer.progress, 62)
  assert.equal(edited.observer.handoff, '用户手动修订的交接摘要：先补测试。')
  assert.equal(edited.observer.changeSummary, '用户手动修订的变化总结。')
  assert.equal(edited.observer.phase, original.phase, 'untouched phase keeps the base value')
  assert.deepEqual(edited.observer.keyFiles, [
    { path: 'README.md', why: '项目说明' },
    { path: 'package.json', why: '项目元数据' },
    { path: 'src/index.js', why: '入口模块' },
  ])
  assert.deepEqual(edited.observer.milestones, [
    { title: '用户里程碑：骨架', status: 'done', evidence: ['README.md'] },
    { title: '联调与测试', status: 'active', evidence: ['src/index.js', 'src/env.ts'] },
  ])
  assert.deepEqual(edited.observer.risks, ['缺少测试', '需要人工验证'])
  assert.deepEqual(edited.observer.snapshotEdit.fields, [
    'understanding', 'progress', 'milestones', 'nextSteps', 'keyFiles', 'risks', 'handoff', 'changeSummary',
  ])
  assert.equal(edited.observer.snapshotEdit.edited, true)
  assert.ok(Number.isFinite(edited.observer.snapshotEdit.editedAt))
  assert.equal(edited.observer.session.scopeIncluded, true)
  // Editing changes no observation bookkeeping and never calls the model.
  assert.equal(harness.llmCalls.length, callsBefore)
  assert.equal(edited.observer.observationCount, baseline.observer.observationCount)
  assert.equal(edited.observer.lastObservedAt, baseline.observer.lastObservedAt)
  assert.equal(edited.observer.lastCheckedAt, baseline.observer.lastCheckedAt)
  assert.equal(edited.observer.fileCount, baseline.observer.fileCount)
  assert.equal(edited.observer.baselineReady, true)
  // The base observer output is persisted untouched; overrides live separately.
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-edit']
      return record?.snapshotEditedAt === edited.observer.snapshotEdit.editedAt ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted snapshot edit')
  assert.equal(persisted.observer.progress, 35)
  assert.equal(persisted.observer.phase, '核心实现')
  assert.match(persisted.observer.understanding, /项目已经有 README/)
  assert.equal(persisted.snapshotOverrides.progress, 62)
  assert.equal(persisted.snapshotOverrides.understanding, '用户手动修订：核心模块已拆分，测试仍待补齐。')
  assert.deepEqual(persisted.snapshotOverrides.keyFiles.map(item => item.path), ['README.md', 'package.json', 'src/index.js'])
  assert.equal(typeof persisted.snapshotEditedAt, 'number')
  assert.deepEqual(persisted.excludedSessionIds, [])
  assert.equal(persisted.handoffRecommendedFromSessionId, null)
})

test('snapshot edit validates paths and fields atomically and rejects invalid requests cleanly', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-validate', path: workspacePath, title: 'Validate', sessionIds: ['session-validate'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2],
  })
  const session = makeSession('session-validate', workspacePath)
  harness.sessions.set(session.id, session)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-validate'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-validate', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'validation baseline')
  const original = editableFromState(baseline)

  // Harmless citation forms ground to the indexed relative path.
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      workspaceId: 'ws-validate',
      snapshot: {
        ...structuredClone(original),
        keyFiles: [
          { path: './README.md', why: 'a' },
          { path: `${workspacePath}/package.json`, why: 'b' },
          { path: 'SRC/INDEX.JS', why: 'c' },
          { path: 'src/env.ts:12-15', why: 'd' },
        ],
      },
      original,
    },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.keyFiles.map(item => item.path), ['README.md', 'package.json', 'src/index.js', 'src/env.ts'])
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['keyFiles'])
  const saved = await getState()
  const callsAfterSave = harness.llmCalls.length

  // Any ungrounded path rejects the whole save; rejected raw paths are listed.
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      sessionId: 'session-validate',
      snapshot: {
        ...structuredClone(original),
        understanding: '不应保存',
        keyFiles: [
          { path: './README.md', why: 'ok' },
          { path: 'invented.js', why: '' },
          { path: '../outside.js', why: '' },
          { path: '/etc/passwd', why: '' },
          { path: '.env', why: '' },
          { path: 'secrets/api.yaml', why: '' },
        ],
      },
      original,
    },
  })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-paths')
  assert.equal(result.json.error.message, 'invented.js, ../outside.js, /etc/passwd, .env, secrets/api.yaml')
  const afterBadPath = await getState()
  assert.equal(afterBadPath.observer.understanding, saved.observer.understanding)
  assert.deepEqual(afterBadPath.observer.keyFiles, saved.observer.keyFiles)
  assert.deepEqual(afterBadPath.observer.snapshotEdit, saved.observer.snapshotEdit)
  assert.equal(afterBadPath.observer.observationCount, saved.observer.observationCount)
  assert.equal(harness.llmCalls.length, callsAfterSave)

  // Invalid paths in any field reject atomic: no other edited field is saved.
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      sessionId: 'session-validate',
      snapshot: {
        ...structuredClone(original),
        understanding: '不应保存 2',
        nextSteps: [{ title: '用户步骤', reason: '', files: ['missing-one.js'] }],
      },
      original,
    },
  })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-paths')
  assert.equal(result.json.error.message, 'missing-one.js')
  assert.equal((await getState()).observer.understanding, saved.observer.understanding)

  // Duplicate key files after normalization are a field error.
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      sessionId: 'session-validate',
      snapshot: {
        ...structuredClone(original),
        keyFiles: [{ path: 'README.md', why: 'a' }, { path: './README.md', why: 'b' }],
      },
      original,
    },
  })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-snapshot')
  assert.equal(result.json.error.message, 'keyFiles contains duplicate paths')

  // A file deleted before the latest observation is no longer citable.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  await rm(path.join(workspacePath, 'src', 'env.ts'))
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-validate' } })
  assert.equal(result.status, 200)
  const afterDelta = await waitFor(async () => {
    const state = await getState()
    return state.observer.observationCount >= 2 && state.observer.status === 'idle' ? state : undefined
  }, 5_000, 'validation delta observation')
  assert.equal(afterDelta.observer.phase, '联调测试')
  assert.equal(afterDelta.observer.progress, 58)
  // The stored keyFiles override was re-grounded: the deleted env.ts entry is gone.
  assert.deepEqual(afterDelta.observer.keyFiles.map(item => item.path), ['README.md', 'package.json', 'src/index.js'])
  const original2 = editableFromState(afterDelta)
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { sessionId: 'session-validate', snapshot: { ...structuredClone(original2), keyFiles: [{ path: 'src/env.ts', why: 'deleted' }] }, original: original2 },
  })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-paths')
  assert.equal(result.json.error.message, 'src/env.ts')
  assert.deepEqual((await getState()).observer.keyFiles, afterDelta.observer.keyFiles)

  // Field validation: wrong type / enum / range / list limit -> invalid-snapshot.
  const longText = 'x'.repeat(6_001)
  const fieldCases = [
    [{ progress: 101 }, 'progress must be an integer between 0 and 100'],
    [{ progress: 33.5 }, 'progress must be an integer between 0 and 100'],
    [{ progress: '40' }, 'progress must be an integer between 0 and 100'],
    [{ confidence: 'very' }, 'confidence must be one of high, medium, low, or null'],
    [{ understanding: longText }, 'understanding must be at most 6000 characters'],
    [{ phase: 'x'.repeat(101) }, 'phase must be at most 100 characters'],
    [{ handoff: 'x'.repeat(1_401) }, 'handoff must be at most 1400 characters'],
    [{ changeSummary: 'x'.repeat(501) }, 'changeSummary must be at most 500 characters'],
    [{ milestones: 'nope' }, 'milestones must be an array'],
    [{ milestones: [null] }, 'milestones[0] must be an object'],
    [{ milestones: [{ title: '', status: 'done', evidence: [] }] }, 'milestones[0].title must be a non-empty string'],
    [{ milestones: [{ title: 'm', status: 'blocked', evidence: [] }] }, 'milestones[0].status must be one of done, active, pending'],
    [{ milestones: [{ title: 'm', status: 'done', evidence: 'README.md' }] }, 'milestones[0].evidence must be an array'],
    [{ milestones: [{ title: 'm', status: 'done', evidence: ['README.md', 'package.json', 'src/index.js', 'src/app.js', 'src/env.ts'] }] }, 'milestones[0].evidence allows at most 4 paths'],
    [{ milestones: Array.from({ length: 11 }, (_, index) => ({ title: `m${index}`, status: 'pending', evidence: [] })) }, 'milestones allows at most 10 items'],
    [{ nextSteps: 'nope' }, 'nextSteps must be an array'],
    [{ nextSteps: [{ title: '  ', reason: '', files: [] }] }, 'nextSteps[0].title must be a non-empty string'],
    [{ nextSteps: [{ title: 'x', reason: 'y'.repeat(321), files: [] }] }, 'nextSteps[0].reason must be at most 320 characters'],
    [{ nextSteps: [{ title: 'x', reason: '', files: 'nope' }] }, 'nextSteps[0].files must be an array'],
    [{ nextSteps: Array.from({ length: 9 }, (_, index) => ({ title: `s${index}`, reason: '', files: [] })) }, 'nextSteps allows at most 8 items'],
    [{ keyFiles: 'nope' }, 'keyFiles must be an array'],
    [{ keyFiles: [{ path: '', why: '' }] }, 'keyFiles[0].path must be a non-empty string'],
    [{ keyFiles: [{ path: 'README.md', why: 'w'.repeat(161) }] }, 'keyFiles[0].why must be at most 160 characters'],
    [{ keyFiles: Array.from({ length: 9 }, () => ({ path: 'README.md', why: '' })) }, 'keyFiles allows at most 8 items'],
    [{ risks: 'nope' }, 'risks must be an array'],
    [{ risks: [1] }, 'risks[0] must be a string'],
    [{ risks: ['x'.repeat(321)] }, 'risks[0] must be at most 320 characters'],
    [{ risks: Array.from({ length: 9 }, (_, index) => `r${index}`) }, 'risks allows at most 8 items'],
  ]
  const beforeFieldCases = await getState()
  for (const [patch, expected] of fieldCases) {
    result = await callRoute(snapshotRoute, {
      method: 'POST',
      url: snapshotUrl,
      body: { sessionId: 'session-validate', snapshot: { ...structuredClone(original2), ...patch }, original: original2 },
    })
    assert.equal(result.status, 400, expected)
    assert.equal(result.json.error.code, 'invalid-snapshot', expected)
    assert.equal(result.json.error.message, expected)
  }
  const afterFieldCases = await getState()
  assert.equal(afterFieldCases.observer.progress, beforeFieldCases.observer.progress)
  assert.deepEqual(afterFieldCases.observer.snapshotEdit, beforeFieldCases.observer.snapshotEdit)

  // Request-level failures -> bad-request / not-found.
  const badRequests = [
    [{ sessionId: 'session-validate' }, 'snapshot is required unless reset is true.'],
    [{ sessionId: 'session-validate', snapshot: [] }, 'snapshot must be a JSON object.'],
    [{ sessionId: 'session-validate', snapshot: 'x' }, 'snapshot must be a JSON object.'],
    [{ snapshot: {} }, 'sessionId or workspaceId is required.'],
    [{ sessionId: 'session-validate', reset: 'yes', snapshot: {} }, 'reset must be a boolean.'],
  ]
  for (const [body, expected] of badRequests) {
    result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body })
    assert.equal(result.status, 400, expected)
    assert.equal(result.json.error.code, 'bad-request', expected)
    assert.equal(result.json.error.message, expected)
  }
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { sessionId: 'nope', snapshot: {} } })
  assert.equal(result.status, 404)
  assert.equal(result.json.error.code, 'session-not-found')
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'nope', snapshot: {} } })
  assert.equal(result.status, 404)
  assert.equal(result.json.error.code, 'workspace-not-found')

  // Invalid JSON body fails cleanly with no-store.
  const rawResponse = await snapshotRoute.fetch(new Request(snapshotUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  }))
  assert.equal(rawResponse.status, 400)
  assert.equal(rawResponse.headers.get('cache-control'), 'no-store')
  assert.equal((await rawResponse.json()).error.code, 'bad-request')

  // Reset clears overrides and restores the latest base; snapshot/original are ignored.
  const callsBeforeReset = harness.llmCalls.length
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-validate', reset: true, snapshot: 'ignored', original: 5 } })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.equal(result.json.observer.progress, 58)
  assert.equal(result.json.observer.phase, '联调测试')
  assert.equal(result.json.observer.understanding, '新增了 src/app.js，核心逻辑已经出现；README 也补充了运行说明。当前逐步进入联调阶段。')
  assert.deepEqual(result.json.observer.keyFiles.map(item => item.path), ['src/app.js', 'README.md'])
  assert.equal(harness.llmCalls.length, callsBeforeReset)
  const persistedReset = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-validate']
      return record?.snapshotEditedAt === null && Object.keys(record?.snapshotOverrides ?? {}).length === 0 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted reset')
  assert.equal(persistedReset.observer.progress, 58)
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { sessionId: 'session-validate', reset: true } })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
})

test('manual overrides survive new observations, three-way merge follows the new base, and handoff/prompt use edited values', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-merge', path: workspacePath, title: 'Merge', sessionIds: ['session-main', 'session-new'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2, OBSERVER_JSON_3],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(mainAgent.id, mainAgent)
  harness.agents.set(newAgent.id, newAgent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async id => (await callRoute(stateRoute, { url: stateUrlFor(id) })).json

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-merge', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState('session-main')
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'merge baseline')
  assert.equal(baseline.observer.progress, 35)

  // Edit #1: understanding, progress, risks and handoff become manual overrides.
  const original1 = editableFromState(baseline)
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      workspaceId: 'ws-merge',
      snapshot: {
        ...structuredClone(original1),
        understanding: '用户手动修订的理解：以手动说明为准。',
        progress: 77,
        risks: ['用户风险提示'],
        handoff: '用户手动修订的交接摘要：先补测试。',
      },
      original: original1,
    },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'progress', 'risks', 'handoff'])
  const editedAt1 = result.json.observer.snapshotEdit.editedAt
  assert.ok(Number.isFinite(editedAt1))

  // Observation #2: base updates; non-overridden fields follow it, overrides
  // survive, and the observer prompt's previous notes use the edited snapshot.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs2 = await waitFor(async () => {
    const current = await getState('session-main')
    return current.observer.observationCount >= 2 && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'second observation')
  assert.equal(harness.llmCalls.length, 2)
  assert.equal(afterObs2.observer.phase, '联调测试', 'non-overridden phase follows the new base')
  assert.equal(afterObs2.observer.confidence, 'high')
  assert.equal(afterObs2.observer.understanding, '用户手动修订的理解：以手动说明为准。')
  assert.equal(afterObs2.observer.progress, 77)
  assert.equal(afterObs2.observer.handoff, '用户手动修订的交接摘要：先补测试。')
  assert.deepEqual(afterObs2.observer.risks, ['用户风险提示'])
  assert.deepEqual(afterObs2.observer.keyFiles.map(item => item.path), ['src/app.js', 'README.md'])
  assert.deepEqual(afterObs2.observer.snapshotEdit.fields, ['understanding', 'progress', 'risks', 'handoff'])
  assert.equal(afterObs2.observer.snapshotEdit.editedAt, editedAt1, 'unchanged overrides keep the user-edit timestamp')
  const deltaCall = harness.llmCalls.at(-1)
  const deltaPrompt = deltaCall.messages[0].content[0].text
  assert.match(deltaCall.system, /尊重手动修订/)
  assert.match(deltaPrompt, /用户手动修订的理解/)
  assert.match(deltaPrompt, /推测进度：77%/)
  assert.match(deltaPrompt, /用户手动修订的交接摘要/)
  assert.match(deltaPrompt, /用户风险提示/)
  assert.ok(!deltaPrompt.includes('项目已经有 README'), 'overridden base understanding is not used as previous notes')
  assert.ok(!JSON.stringify(deltaCall).includes(HUMAN_PROMPT_TEXT))
  // Persisted base stays the raw observer output; overrides are stored beside it.
  const persistedAfter2 = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-merge']
      return record?.observer.progress === 58 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted base after observation')
  assert.equal(persistedAfter2.observer.phase, '联调测试')
  assert.match(persistedAfter2.observer.understanding, /新增了 src\/app\.js/)
  assert.equal(persistedAfter2.snapshotOverrides.progress, 77)
  assert.equal(persistedAfter2.snapshotOverrides.understanding, '用户手动修订的理解：以手动说明为准。')
  assert.deepEqual(persistedAfter2.snapshotOverrides.risks, ['用户风险提示'])
  assert.equal(persistedAfter2.snapshotEditedAt, editedAt1)

  // Handoff: arm a recommendation from the main conversation, then verify the
  // automatic briefing uses edited values and the manual-edit note.
  const beforeArm = await getState('session-new')
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  mainSession.events.push(
    { type: 'user/message', seq: 0, data: { id: 'u0', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } } },
    { type: 'assistant/message', seq: 1, data: {} },
  )
  for (const handler of harness.listeners.get('session/event') ?? []) {
    handler(mainSession, { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'completed' } } })
  }
  let armed = await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'armed recommendation')
  assert.equal(armed.observer.handoffRecommended, true)
  const humanMessage = {
    id: 'u-new',
    role: 'user',
    content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }],
    source: { kind: 'user' },
  }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]
  const decision = await preStep(
    {
      agent: newAgent,
      messages: [humanMessage],
      turn: 1,
      step: 1,
      signal: new AbortController().signal,
      modelSelection: { provider: 'test-provider', model: 'test-model' },
    },
    async () => ({ kind: 'enter', messages: [humanMessage] }),
  )
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[0], humanMessage)
  const injected = decision.messages[1]
  assert.equal(injected.source.kind, 'project-observer')
  assert.equal(injected.source.reason, 'pressure')
  const handoffText = injected.content[0].text
  assert.match(handoffText, /手动修订：快照中有 4 项由用户手动修订，优先于观测者推断。/)
  assert.match(handoffText, /推测完成度：77%/)
  assert.match(handoffText, /用户手动修订的理解/)
  assert.match(handoffText, /用户手动修订的交接摘要/)
  assert.match(handoffText, /用户风险提示/)
  assert.ok(!handoffText.includes('新增了 src/app.js，核心逻辑已经出现'), 'overridden base understanding does not leak into the handoff')
  assert.ok(!handoffText.includes(HUMAN_PROMPT_TEXT))
  assert.ok(handoffText.length <= 5_000, `handoff body exceeded cap: ${handoffText.length}`)
  // Commit the observer message so the recommendation is consumed.
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injected })
  for (const handler of harness.listeners.get('session/event') ?? []) {
    handler(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injected })
  }
  let state = await getState('session-new')
  assert.equal(state.observer.lastHandoff.fromSessionId, 'session-main')
  assert.equal(state.observer.lastHandoff.reason, 'pressure')
  assert.equal(state.observer.handoffRecommended, false)
  // Wait for the post-turn scan (no artifact change -> no model call).
  await waitFor(async () => {
    const current = await getState('session-main')
    return current.observer.lastCheckedAt > beforeArm.observer.lastCheckedAt && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'turn-end no-change scan')
  assert.equal(harness.llmCalls.length, 2)

  // Observation #3 lands while an edit is in progress: capture the edit-start
  // snapshot first, then let the base move to observation #3.
  const stateAfterObs2 = await getState('session-main')
  const editStart = editableFromState(stateAfterObs2)
  assert.equal(editStart.phase, '联调测试')
  await writeDeltaFiles(workspacePath, { app: false, docs: true, readme: 'update' })
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs3 = await waitFor(async () => {
    const current = await getState('session-main')
    return current.observer.observationCount >= 3 && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'third observation')
  assert.equal(harness.llmCalls.length, 3)
  assert.equal(afterObs3.observer.phase, '文档交付')
  assert.equal(afterObs3.observer.progress, 77, 'the untouched progress override survives observation #3')
  assert.equal(afterObs3.observer.understanding, '用户手动修订的理解：以手动说明为准。')
  const obs3Prompt = harness.llmCalls.at(-1).messages[0].content[0].text
  assert.match(obs3Prompt, /用户手动修订的理解/)
  assert.match(obs3Prompt, /推测进度：77%/)

  // Edit #2 (started before observation #3 landed): the draft is built from
  // the edit-start snapshot. Untouched fields keep existing overrides or follow
  // the new base; risks edited back to the new base value clears its override.
  const submitted2 = {
    ...structuredClone(editStart),
    risks: ['仍需补齐文档'],
    confidence: 'low',
    handoff: '第三次编辑的交接摘要。',
  }
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { workspaceId: 'ws-merge', snapshot: submitted2, original: editStart },
  })
  assert.equal(result.status, 200)
  state = result.json
  assert.deepEqual(state.observer.snapshotEdit.fields, ['understanding', 'progress', 'confidence', 'handoff'])
  assert.equal(state.observer.understanding, '用户手动修订的理解：以手动说明为准。', 'untouched override kept')
  assert.equal(state.observer.progress, 77, 'untouched override kept')
  assert.equal(state.observer.phase, '文档交付', 'untouched non-overridden field follows the new base')
  assert.equal(state.observer.confidence, 'low')
  assert.equal(state.observer.handoff, '第三次编辑的交接摘要。')
  assert.deepEqual(state.observer.risks, ['仍需补齐文档'], 'edited-back-to-base field clears its override')
  assert.deepEqual(state.observer.keyFiles.map(item => item.path), ['docs/guide.md', 'src/app.js'])
  assert.equal(state.observer.snapshotEdit.editedAt >= editedAt1, true)
  // Saving identical content again does not move snapshotEditedAt.
  const editedAt2 = state.observer.snapshotEdit.editedAt
  const stableOriginal = editableFromState(state)
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { workspaceId: 'ws-merge', snapshot: structuredClone(stableOriginal), original: stableOriginal },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'progress', 'confidence', 'handoff'])
  assert.equal(result.json.observer.snapshotEdit.editedAt, editedAt2, 'unchanged overrides keep snapshotEditedAt')
  const persistedAfterSave2 = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-merge']
      return record?.observer.progress === 82 && record?.snapshotOverrides?.confidence === 'low' ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted second edit')
  assert.equal(persistedAfterSave2.observer.understanding, '文档已补齐，项目进入文档交付阶段。')
  assert.equal(persistedAfterSave2.observer.phase, '文档交付')
  assert.equal(persistedAfterSave2.snapshotOverrides.progress, 77)
  assert.equal(persistedAfterSave2.snapshotOverrides.handoff, '第三次编辑的交接摘要。')
  assert.deepEqual(Object.keys(persistedAfterSave2.snapshotOverrides), ['understanding', 'progress', 'confidence', 'handoff'])
  assert.equal(persistedAfterSave2.snapshotEditedAt, editedAt2)

  // Reset restores the latest base and clears override bookkeeping.
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-merge', reset: true } })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.equal(result.json.observer.understanding, '文档已补齐，项目进入文档交付阶段。')
  assert.equal(result.json.observer.phase, '文档交付')
  assert.equal(result.json.observer.progress, 82)
  assert.equal(result.json.observer.handoff, '文档交付阶段，推测进度 82%。下一步完善 docs/guide.md。')
  assert.deepEqual(result.json.observer.risks, ['仍需补齐文档'])

  // Without `original` (older client), only fields differing from the base override.
  const baseNow = editableFromState(result.json)
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { workspaceId: 'ws-merge', snapshot: { ...baseNow, progress: 90 } },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['progress'])
  assert.equal(result.json.observer.progress, 90)
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-merge', reset: true } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.progress, 82)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-merge']
      return record?.snapshotEditedAt === null && Object.keys(record?.snapshotOverrides ?? {}).length === 0 && record?.observer.progress === 82 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted final reset')
})

test('observed conversation scope stores exclusions, exposes metadata only, validates input and persists', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const headers = [
    { id: 'session-a', createdAt: 1_000, isSeeded: false, displayTitle: 'TOP SECRET HOST TITLE' },
    { id: 'session-b', createdAt: 2_000, origin: 'side', isSeeded: true, displayTitle: 'TOP SECRET HOST TITLE' },
    { id: 'session-bad', createdAt: 'not-a-number', origin: 'other', isSeeded: 'yes' },
  ]
  const workspace = {
    id: 'ws-scope',
    path: workspacePath,
    title: 'Scope',
    sessionIds: ['session-a', 'session-b'],
    getSessionHeaders: () => headers,
  }
  const stateHome = path.join(root, 'dsh-home')
  const harness = makeFakeCtx({
    stateDir: path.join(stateHome, 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON],
  })
  const sessionC = makeSession('session-c', workspacePath)
  sessionC.header.createdAt = 3_000
  sessionC.header.origin = 'rewind'
  harness.sessions.set(sessionC.id, sessionC)
  harness.sessions.set('session-a', makeSession('session-a', workspacePath))
  harness.sessions.set('session-b', makeSession('session-b', workspacePath))
  await applyPlugin(harness, { scanIntervalMs: 60_000, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  const scopeUrl = 'http://127.0.0.1/api/project-observer.scope'
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`

  // Allowed while disabled; persists; no observation/model call is triggered.
  let result = await callRoute(scopeRoute, {
    method: 'POST',
    url: scopeUrl,
    body: { sessionId: 'session-c', excludedSessionIds: ['session-b', 'session-stale', 'session-b'] },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.enabled, false)
  assert.deepEqual(result.json.observer.scope.excludedSessionIds, ['session-b', 'session-stale'])
  assert.equal(harness.llmCalls.length, 0)
  const conversations = result.json.observer.scope.conversations
  assert.deepEqual(conversations, [
    { sessionId: 'session-a', createdAt: 1_000, origin: null, isSeeded: false },
    { sessionId: 'session-b', createdAt: 2_000, origin: 'side', isSeeded: true },
    { sessionId: 'session-bad', createdAt: null, origin: null, isSeeded: false },
    { sessionId: 'session-c', createdAt: 3_000, origin: 'rewind', isSeeded: false },
    { sessionId: 'session-stale', createdAt: null, origin: null, isSeeded: false },
  ])
  for (const conversation of conversations) {
    assert.deepEqual(Object.keys(conversation).sort(), ['createdAt', 'isSeeded', 'origin', 'sessionId'])
    assert.ok(!('title' in conversation) && !('displayTitle' in conversation), 'titles are never read or returned by the Host')
  }
  assert.ok(!JSON.stringify(result.json).includes('TOP SECRET HOST TITLE'), 'Host never returns conversation titles')
  assert.equal(result.json.observer.session.scopeIncluded, true)
  const excludedView = (await callRoute(stateRoute, { url: stateUrlFor('session-b') })).json
  assert.equal(excludedView.observer.session.scopeIncluded, false)
  assert.equal(excludedView.observer.session.sessionId, 'session-b')

  // Invalid lists are bad-request; nothing changes.
  const invalidLists = [
    {},
    { excludedSessionIds: 'session-a' },
    { excludedSessionIds: [1] },
    { excludedSessionIds: [''] },
    { excludedSessionIds: ['   '] },
    { excludedSessionIds: ['x'.repeat(129)] },
    { excludedSessionIds: Array.from({ length: 1_001 }, (_, index) => `s-${index}`) },
  ]
  for (const extra of invalidLists) {
    const bad = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { sessionId: 'session-c', ...extra } })
    assert.equal(bad.status, 400, JSON.stringify(extra))
    assert.equal(bad.json.error.code, 'bad-request')
    assert.ok(bad.json.error.message.length > 0)
  }
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { excludedSessionIds: [] } })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'bad-request')
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { sessionId: 'nope', excludedSessionIds: [] } })
  assert.equal(result.status, 404)
  assert.equal(result.json.error.code, 'session-not-found')
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'nope', excludedSessionIds: [] } })
  assert.equal(result.status, 404)
  assert.equal(result.json.error.code, 'workspace-not-found')
  let state = (await callRoute(stateRoute, { url: stateUrlFor('session-c') })).json
  assert.deepEqual(state.observer.scope.excludedSessionIds, ['session-b', 'session-stale'])
  assert.equal(harness.llmCalls.length, 0, 'scope changes never call the model')

  // Conversations list is capped at 300, workspace order first.
  const capWorkspace = {
    id: 'ws-cap',
    path: workspacePath,
    title: 'Cap',
    sessionIds: Array.from({ length: 305 }, (_, index) => `cap-${index}`),
  }
  harness.workspaces.set(capWorkspace.id, capWorkspace)
  result = await callRoute(scopeRoute, {
    method: 'POST',
    url: scopeUrl,
    body: { workspaceId: 'ws-cap', excludedSessionIds: ['cap-stale'] },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.scope.conversations.length, 300)
  assert.equal(result.json.observer.scope.conversations[0].sessionId, 'cap-0')
  assert.equal(result.json.observer.scope.conversations[299].sessionId, 'cap-299')
  assert.deepEqual(result.json.observer.scope.excludedSessionIds, ['cap-stale'])

  // Scope persists across a reload.
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(stateHome, 'state', 'project-observer', 'state.json'), 'utf8'))
      return value.workspaces['ws-scope']?.excludedSessionIds?.[0] === 'session-b' ? value : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted scope')
  assert.deepEqual(persisted.workspaces['ws-scope'].excludedSessionIds, ['session-b', 'session-stale'])
  await harness.dispose()

  const reloadedWorkspace = {
    id: 'ws-scope',
    path: workspacePath,
    title: 'Scope',
    sessionIds: ['session-a', 'session-b'],
    getSessionHeaders: () => headers,
  }
  const harness2 = makeFakeCtx({
    stateDir: path.join(stateHome, 'state', 'project-observer'),
    workspace: reloadedWorkspace,
    modelReplies: [],
  })
  harness2.sessions.set(sessionC.id, sessionC)
  await applyPlugin(harness2, { scanIntervalMs: 60_000, language: 'zh' })
  t.after(async () => { await harness2.dispose() })
  const reloaded = (await callRoute(harness2.routes.get('/api/project-observer.state'), {
    url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-c',
  })).json
  assert.deepEqual(reloaded.observer.scope.excludedSessionIds, ['session-b', 'session-stale'])
  assert.equal(reloaded.observer.session.scopeIncluded, true)
  assert.equal(reloaded.observer.enabled, false)
  assert.deepEqual(reloaded.observer.scope.conversations.map(item => item.sessionId), ['session-a', 'session-b', 'session-bad', 'session-c', 'session-stale'])
})

test('excluded conversations are ignored for events and auto-handoff while manual injection still works', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = {
    id: 'ws-filter',
    path: workspacePath,
    title: 'Filter',
    sessionIds: ['session-main', 'session-new', 'session-candidate', 'session-excluded'],
  }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  const candidateSession = makeSession('session-candidate', workspacePath)
  const candidateAgent = makeAgent(candidateSession)
  const excludedSession = makeSession('session-excluded', workspacePath)
  const excludedAgent = makeAgent(excludedSession)
  for (const [session, agent] of [
    [mainSession, mainAgent],
    [newSession, newAgent],
    [candidateSession, candidateAgent],
    [excludedSession, excludedAgent],
  ]) {
    harness.sessions.set(session.id, session)
    harness.agents.set(session.id, agent)
  }
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const injectRoute = harness.routes.get('/api/project-observer.inject')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`
  const workspaceStateUrl = 'http://127.0.0.1/api/project-observer.state?workspaceId=ws-filter'
  const scopeUrl = 'http://127.0.0.1/api/project-observer.scope'
  const injectUrl = 'http://127.0.0.1/api/project-observer.inject'
  const stateFile = path.join(harness.stateDir, 'state.json')
  const getState = async id => (await callRoute(stateRoute, { url: stateUrlFor(id) })).json
  const getWorkspaceState = async () => (await callRoute(stateRoute, { url: workspaceStateUrl })).json
  const emit = (session, event) => {
    for (const handler of harness.listeners.get('session/event') ?? []) handler(session, event)
  }
  const readPersisted = async () => {
    try {
      return JSON.parse(await readFile(stateFile, 'utf8')).workspaces['ws-filter']
    } catch {
      return undefined
    }
  }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-filter', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState('session-main')
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'filter baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Main conversation arms a pressure recommendation.
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  emit(mainSession, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  let armed = await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'armed pressure recommendation')
  assert.equal(armed.observer.pressure, null, 'another conversation pressure is not shown as this panel reading')
  await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.lastCheckedAt > baseline.observer.lastCheckedAt && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'turn-end no-change scan')
  assert.equal(harness.llmCalls.length, 1)

  const humanNew = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const humanCandidate = { id: 'u-candidate', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }

  // Excluding the conversation that armed the recommendation hides it and
  // suppresses automatic pre-step injection for a new in-scope conversation.
  let result = await callRoute(scopeRoute, {
    method: 'POST',
    url: scopeUrl,
    body: { workspaceId: 'ws-filter', sessionId: 'session-new', excludedSessionIds: ['session-main'] },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, false)
  assert.equal(harness.llmCalls.length, 1, 'scope changes never call the model')
  let workspaceState = await getWorkspaceState()
  assert.equal(workspaceState.observer.handoffRecommended, false)
  assert.equal(workspaceState.observer.pressure, null, 'workspace pressure from an excluded source is hidden')
  assert.deepEqual(workspaceState.observer.scope.excludedSessionIds, ['session-main'])
  assert.deepEqual(workspaceState.observer.scope.conversations.map(item => item.sessionId), ['session-main', 'session-new', 'session-candidate', 'session-excluded'])
  let newView = await getState('session-new')
  assert.equal(newView.observer.session.scopeIncluded, true)
  assert.equal(newView.observer.session.autoHandoffReady, false)
  assert.equal(newView.observer.handoffRecommended, false)
  const mainView = await getState('session-main')
  assert.equal(mainView.observer.session.scopeIncluded, false)
  assert.equal(mainView.observer.pressure.ratio, 0.9, 'a session-scoped view still shows its own recorded pressure')
  assert.equal(mainView.observer.handoffRecommended, false)
  let decision = await preStep(
    { agent: newAgent, messages: [humanNew], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanNew] }),
  )
  assert.equal(decision.messages.length, 1, 'no automatic handoff while the source conversation is excluded')

  // Re-including restores eligibility and auto-handoff.
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: [] } })
  assert.equal(result.json.observer.handoffRecommended, true)
  newView = await getState('session-new')
  assert.equal(newView.observer.session.scopeIncluded, true)
  assert.equal(newView.observer.session.autoHandoffReady, true)
  decision = await preStep(
    { agent: newAgent, messages: [humanNew], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanNew] }),
  )
  assert.equal(decision.messages.length, 2)
  const injectedNew = decision.messages[1]
  assert.equal(injectedNew.source.reason, 'pressure')
  assert.match(injectedNew.content[0].text, /核心实现/)
  assert.ok(!injectedNew.content[0].text.includes(HUMAN_PROMPT_TEXT))
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injectedNew })
  emit(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injectedNew })
  let newAfterCommit = await getState('session-new')
  assert.equal(newAfterCommit.observer.lastHandoff.fromSessionId, 'session-main')
  assert.equal(newAfterCommit.observer.lastHandoff.toSessionId, 'session-new')
  assert.equal(newAfterCommit.observer.lastHandoff.reason, 'pressure')
  assert.equal(newAfterCommit.observer.handoffRecommended, false)

  // A compaction from the in-scope main conversation re-arms the recommendation.
  emit(mainSession, { type: 'compaction/start', seq: 10, data: {} })
  const armedCandidate = await waitFor(async () => {
    const current = await getState('session-candidate')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'compaction-armed candidate')
  assert.equal(armedCandidate.observer.session.scopeIncluded, true)

  // Excluding the candidate conversation prevents its auto handoff; including allows it.
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: ['session-candidate'] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, true, 'the arming conversation is still in scope')
  let candidateView = await getState('session-candidate')
  assert.equal(candidateView.observer.session.scopeIncluded, false)
  assert.equal(candidateView.observer.session.autoHandoffReady, false)
  decision = await preStep(
    { agent: candidateAgent, messages: [humanCandidate], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanCandidate] }),
  )
  assert.equal(decision.messages.length, 1, 'excluded candidate gets no automatic handoff')
  assert.equal(harness.llmCalls.length, 1)
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: [] } })
  assert.equal(result.status, 200)
  candidateView = await getState('session-candidate')
  assert.equal(candidateView.observer.session.scopeIncluded, true)
  assert.equal(candidateView.observer.session.autoHandoffReady, true)
  decision = await preStep(
    { agent: candidateAgent, messages: [humanCandidate], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanCandidate] }),
  )
  assert.equal(decision.messages.length, 2)
  const injectedCandidate = decision.messages[1]
  assert.equal(injectedCandidate.source.reason, 'pressure')
  candidateSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injectedCandidate })
  emit(candidateSession, { type: 'user/message', seq: 0, time: Date.now(), data: injectedCandidate })
  const candidateAfterCommit = await getState('session-candidate')
  assert.equal(candidateAfterCommit.observer.lastHandoff.toSessionId, 'session-candidate')
  assert.equal(candidateAfterCommit.observer.lastHandoff.fromSessionId, 'session-main')
  assert.equal(candidateAfterCommit.observer.handoffRecommended, false)

  // Excluded conversation events are ignored entirely: no scan, pressure,
  // compaction, recommendation or lastSessionId update.
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: ['session-excluded'] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, false)
  const beforeEvents = await getWorkspaceState()
  const beforePersisted = await waitFor(async () => {
    const record = await readPersisted()
    return record?.excludedSessionIds?.[0] === 'session-excluded' && record?.lastSessionId === 'session-candidate' ? record : undefined
  }, 2_000, 'persisted state before excluded events')
  const lastCheckedBefore = beforeEvents.observer.lastCheckedAt
  const compactedBefore = beforePersisted.compactedAt
  const callsBeforeExcluded = harness.llmCalls.length
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  harness.setPressure({ pressureTokens: 950, contextWindow: 1000 })
  emit(excludedSession, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  emit(excludedSession, { type: 'compaction/start', seq: 2, data: {} })
  emit(excludedSession, { type: 'compaction/end', seq: 3, data: {} })
  emit(excludedSession, { type: 'workspace/changes', seq: 4, data: {} })
  await new Promise(resolve => setTimeout(resolve, 500))
  const afterExcluded = await getWorkspaceState()
  assert.equal(afterExcluded.observer.handoffRecommended, false, 'excluded compaction must not arm a recommendation')
  assert.equal(afterExcluded.observer.observationCount, beforeEvents.observer.observationCount, 'excluded events must not schedule scans')
  assert.equal(afterExcluded.observer.lastCheckedAt, lastCheckedBefore)
  assert.equal(afterExcluded.observer.pressure.sessionId, 'session-main', 'excluded turn-end must not update pressure')
  assert.equal(afterExcluded.observer.pressure.ratio, 0.9)
  assert.equal(harness.llmCalls.length, callsBeforeExcluded, 'excluded events must not call the model')
  const persistedAfterExcluded = await readPersisted()
  assert.equal(persistedAfterExcluded.lastSessionId, 'session-candidate')
  assert.equal(persistedAfterExcluded.compactedAt, compactedBefore)
  assert.equal(persistedAfterExcluded.handoffRecommended, false)
  assert.equal(persistedAfterExcluded.handoffRecommendedFromSessionId, null)

  // An in-scope conversation still triggers a scan and arms the recommendation.
  const includedBefore = await getWorkspaceState()
  emit(mainSession, { type: 'turn/end', seq: 11, data: { turn: 2, reason: { kind: 'completed' } } })
  const afterIncluded = await waitFor(async () => {
    const current = await getState('session-main')
    return current.observer.observationCount > includedBefore.observer.observationCount && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'included turn-end observation')
  assert.equal(harness.llmCalls.length, callsBeforeExcluded + 1)
  assert.ok(afterIncluded.observer.lastCheckedAt > lastCheckedBefore)
  assert.equal(afterIncluded.observer.handoffRecommended, true)
  assert.equal(afterIncluded.observer.progress, 58)
  const persistedArmed = await waitFor(async () => {
    const record = await readPersisted()
    return record?.handoffRecommended === true && record?.handoffRecommendedFromSessionId === 'session-main' ? record : undefined
  }, 2_000, 'persisted recommendation source')
  assert.equal(persistedArmed.handoffRecommendedFromSessionId, 'session-main')
  assert.deepEqual(persistedArmed.excludedSessionIds, ['session-excluded'])

  // The recommendation source survives scope changes and is re-evaluated.
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: ['session-main'] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, false)
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: [] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, true)

  // Manual injection remains available for an excluded live conversation, and
  // its committed observer message is still recorded.
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-filter', excludedSessionIds: ['session-excluded'] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, true)
  const callsBeforeInject = harness.llmCalls.length
  result = await callRoute(injectRoute, { method: 'POST', url: injectUrl, body: { sessionId: 'session-excluded' } })
  assert.equal(result.status, 200)
  assert.equal(excludedAgent.injected.length, 1)
  const manualMessage = excludedAgent.injected[0]
  assert.equal(manualMessage.source.reason, 'manual')
  assert.equal(result.json.observer.session.scopeIncluded, false)
  assert.equal(result.json.observer.session.injectionPending, true)
  assert.equal(harness.llmCalls.length, callsBeforeInject)
  excludedSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: manualMessage })
  emit(excludedSession, { type: 'user/message', seq: 0, time: Date.now(), data: manualMessage })
  const excludedAfterCommit = await getState('session-excluded')
  assert.equal(excludedAfterCommit.observer.session.scopeIncluded, false)
  assert.equal(excludedAfterCommit.observer.session.injectionPending, false)
  assert.equal(excludedAfterCommit.observer.session.handoffInjected, true)
  assert.equal(excludedAfterCommit.observer.lastHandoff.toSessionId, 'session-excluded')
  assert.equal(excludedAfterCommit.observer.lastHandoff.fromSessionId, 'session-main')
  assert.equal(excludedAfterCommit.observer.lastHandoff.reason, 'manual')
  assert.equal(excludedAfterCommit.observer.handoffRecommended, false, 'committed handoff clears the recommendation')
  const persistedAfterManual = await waitFor(async () => {
    const record = await readPersisted()
    return record?.lastHandoff?.reason === 'manual' && record?.handoffRecommended === false ? record : undefined
  }, 2_000, 'persisted manual handoff')
  assert.equal(persistedAfterManual.handoffRecommendedFromSessionId, null)
  assert.deepEqual(persistedAfterManual.excludedSessionIds, ['session-excluded'])
  assert.deepEqual(persistedAfterManual.snapshotOverrides, {})
  assert.equal(persistedAfterManual.snapshotEditedAt, null)
})

test('overrides re-ground when a new observation commits: deleted paths are pruned and emptied overrides drop', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-reground', path: workspacePath, title: 'Reground', sessionIds: ['session-main'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2, OBSERVER_JSON_3, OBSERVER_JSON_3],
  })
  const session = makeSession('session-main', workspacePath)
  harness.sessions.set(session.id, session)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  const refresh = async (count) => {
    const result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
    assert.equal(result.status, 200)
    return waitFor(async () => {
      const state = await getState()
      return state.observer.observationCount >= count && state.observer.status === 'idle' ? state : undefined
    }, 5_000, `observation ${count}`)
  }

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-reground', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'reground baseline')
  const original = editableFromState(baseline)

  // Save overrides whose paths are about to be deleted, plus a deliberate
  // empty risks override and a non-path understanding override.
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      workspaceId: 'ws-reground',
      snapshot: {
        ...structuredClone(original),
        understanding: '用户手动修订：路径会被删除。',
        keyFiles: [
          { path: 'src/env.ts', why: '环境模块' },
          { path: 'README.md', why: '说明' },
        ],
        nextSteps: [{ title: '用户步骤', reason: '仅依赖环境模块', files: ['src/env.ts'] }],
        milestones: [{ title: '用户里程碑', status: 'active', evidence: ['src/env.ts'] }],
        risks: [],
      },
      original,
    },
  })
  assert.equal(result.status, 200)
  const editedAt1 = result.json.observer.snapshotEdit.editedAt
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'milestones', 'nextSteps', 'keyFiles', 'risks'])

  // Observation #2 deletes src/env.ts: keyFiles keeps its surviving path; the
  // path-only milestones/nextSteps overrides emptied while base has paths, so
  // they drop and the fresh observer values show; non-path overrides survive.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  await rm(path.join(workspacePath, 'src', 'env.ts'))
  const afterObs2 = await refresh(2)
  assert.equal(harness.llmCalls.length, 2)
  assert.equal(afterObs2.observer.phase, '联调测试')
  assert.equal(afterObs2.observer.progress, 58)
  assert.equal(afterObs2.observer.understanding, '用户手动修订：路径会被删除。')
  assert.deepEqual(afterObs2.observer.keyFiles, [{ path: 'README.md', why: '说明' }])
  assert.deepEqual(afterObs2.observer.milestones, [
    { title: '建立项目骨架', status: 'done', evidence: ['README.md', 'package.json'] },
    { title: '实现核心逻辑', status: 'done', evidence: ['src/app.js', 'src/index.js'] },
    { title: '补充测试与文档', status: 'active', evidence: ['README.md'] },
  ])
  assert.deepEqual(afterObs2.observer.nextSteps, [
    { title: '为 app.js 补充测试', reason: '新增了 src/app.js 但还没有测试文件。', files: ['src/app.js'] },
  ])
  assert.deepEqual(afterObs2.observer.risks, [], 'a deliberate empty non-path override survives')
  assert.deepEqual(afterObs2.observer.snapshotEdit.fields, ['understanding', 'keyFiles', 'risks'])
  assert.equal(afterObs2.observer.snapshotEdit.editedAt, editedAt1, 'automatic pruning keeps the user-edit timestamp')

  // Observation #3 deletes README.md: the last path in the keyFiles override is
  // gone, so the override drops and the fresh base keyFiles show.
  await writeDeltaFiles(workspacePath, { app: false, docs: true, readme: 'delete' })
  const afterObs3 = await refresh(3)
  assert.equal(harness.llmCalls.length, 3)
  assert.equal(afterObs3.observer.phase, '文档交付')
  assert.equal(afterObs3.observer.progress, 82)
  assert.equal(afterObs3.observer.understanding, '用户手动修订：路径会被删除。')
  assert.deepEqual(afterObs3.observer.keyFiles.map(item => item.path), ['docs/guide.md', 'src/app.js'])
  assert.deepEqual(afterObs3.observer.risks, [])
  assert.deepEqual(afterObs3.observer.snapshotEdit.fields, ['understanding', 'risks'])
  assert.equal(afterObs3.observer.snapshotEdit.editedAt, editedAt1)
  const persistedAfter3 = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-reground']
      return record?.observer?.phase === '文档交付' && !('keyFiles' in (record?.snapshotOverrides ?? {})) ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted pruned overrides')
  assert.equal(persistedAfter3.observer.progress, 82)
  assert.deepEqual(Object.keys(persistedAfter3.snapshotOverrides), ['understanding', 'risks'])
  assert.equal(persistedAfter3.snapshotEditedAt, editedAt1)

  // Reset clears everything, then a single path override is emptied by deletion
  // and drops, which also clears snapshotEditedAt.
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-reground', reset: true } })
  assert.equal(result.status, 200)
  const afterReset = result.json
  const original3 = editableFromState(afterReset)
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { workspaceId: 'ws-reground', snapshot: { ...structuredClone(original3), keyFiles: [{ path: 'docs/guide.md', why: '指南' }] }, original: original3 },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['keyFiles'])
  assert.ok(Number.isFinite(result.json.observer.snapshotEdit.editedAt))
  await rm(path.join(workspacePath, 'docs', 'guide.md'))
  const afterObs4 = await refresh(4)
  assert.equal(harness.llmCalls.length, 4)
  assert.equal(afterObs4.observer.phase, '文档交付')
  assert.equal(afterObs4.observer.progress, 82)
  assert.equal(afterObs4.observer.understanding, '文档已补齐，项目进入文档交付阶段。')
  assert.deepEqual(afterObs4.observer.keyFiles.map(item => item.path), ['src/app.js'])
  assert.deepEqual(afterObs4.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  const persistedAfter4 = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-reground']
      return record?.observer?.progress === 82 && record?.snapshotEditedAt === null ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted post-prune state')
  assert.deepEqual(persistedAfter4.snapshotOverrides, {})
  assert.equal(persistedAfter4.snapshotEditedAt, null)
})

test('state load re-grounds persisted overrides, defaults new fields and keeps older 1.0 state working', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  const stateDir = path.join(root, 'dsh-home', 'state', 'project-observer')
  await mkdir(stateDir, { recursive: true })
  const baseObserver = {
    understanding: 'base understanding',
    phase: 'core',
    progress: 40,
    confidence: 'medium',
    milestones: [{ title: 'base milestone', status: 'done', evidence: ['README.md'] }],
    nextSteps: [{ title: 'base step', reason: 'r', files: ['README.md'] }],
    keyFiles: [{ path: 'README.md', why: 'base key' }],
    risks: ['base risk'],
    handoff: 'base handoff',
    changeSummary: 'base summary',
    generatedAt: 1_000,
    model: { provider: 'p', model: 'm' },
  }
  const index = { 'README.md': { size: 10, mtimeMs: 1 }, 'package.json': { size: 10, mtimeMs: 1 } }
  const payload = {
    workspaces: {
      'ws-load': {
        workspaceId: 'ws-load',
        path: workspacePath,
        title: 'Load',
        enabled: false,
        status: 'disabled',
        createdAt: 1,
        updatedAt: 2_000,
        baselineDone: true,
        observationCount: 3,
        lastObservedAt: 1_500,
        artifactIndex: index,
        observer: baseObserver,
        snapshotOverrides: {
          understanding: 'user understanding',
          progress: 66,
          keyFiles: [{ path: 'src/deleted.js', why: 'gone' }, { path: 'README.md', why: 'kept' }],
          nextSteps: [{ title: 'user step', reason: 'r', files: ['src/deleted.js'] }],
          risks: [],
        },
        snapshotEditedAt: 1_234,
        excludedSessionIds: ['session-hidden'],
        handoffRecommended: true,
        handoffRecommendedFromSessionId: null,
        pressure: { pressureTokens: 900, contextWindow: 1_000, at: 1_000, sessionId: null, compactedAt: null },
      },
      'ws-empty': {
        workspaceId: 'ws-empty',
        path: workspacePath,
        title: 'Empty',
        enabled: false,
        status: 'disabled',
        baselineDone: true,
        observationCount: 1,
        artifactIndex: index,
        observer: baseObserver,
        snapshotOverrides: { keyFiles: [{ path: 'src/deleted2.js', why: 'x' }] },
        snapshotEditedAt: 999,
        handoffRecommended: false,
      },
      'ws-old': {
        workspaceId: 'ws-old',
        path: workspacePath,
        title: 'Older',
        enabled: false,
        status: 'disabled',
        baselineDone: true,
        observationCount: 1,
        artifactIndex: index,
        observer: { ...baseObserver, progress: 15 },
        handoffRecommended: false,
      },
      'ws-source-excluded': {
        workspaceId: 'ws-source-excluded',
        path: workspacePath,
        title: 'Source',
        enabled: false,
        status: 'disabled',
        baselineDone: true,
        observationCount: 1,
        artifactIndex: index,
        observer: baseObserver,
        snapshotOverrides: {},
        snapshotEditedAt: null,
        excludedSessionIds: ['session-hidden'],
        handoffRecommended: true,
        handoffRecommendedFromSessionId: 'session-hidden',
        pressure: { pressureTokens: 900, contextWindow: 1_000, at: 1_000, sessionId: 'session-hidden', compactedAt: null },
      },
      'ws-advice': {
        workspaceId: 'ws-advice',
        path: workspacePath,
        title: 'Advice',
        enabled: false,
        status: 'disabled',
        baselineDone: true,
        observationCount: 1,
        artifactIndex: index,
        observer: {
          ...baseObserver,
          modelAdvice: [{ title: '观测者旧建议', detail: '旧说明', files: ['README.md'] }],
        },
        snapshotOverrides: {
          modelAdvice: [{ title: '用户建议', detail: '需要查看 package.json', files: ['README.md', 'src/deleted.js'] }],
        },
        snapshotEditedAt: 777,
        handoffRecommended: false,
      },
    },
  }
  await writeFile(path.join(stateDir, 'state.json'), JSON.stringify(payload, null, 2))

  const workspaceLoad = { id: 'ws-load', path: workspacePath, title: 'Load', sessionIds: ['session-visible'] }
  const harness = makeFakeCtx({ stateDir, workspace: workspaceLoad, modelReplies: [] })
  for (const id of ['ws-empty', 'ws-old', 'ws-source-excluded', 'ws-advice']) {
    harness.workspaces.set(id, { id, path: workspacePath, title: id, sessionIds: id === 'ws-source-excluded' ? ['session-hidden'] : [] })
  }
  const visibleSession = makeSession('session-visible', workspacePath)
  harness.sessions.set(visibleSession.id, visibleSession)
  await applyPlugin(harness, { scanIntervalMs: 60_000, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const getJson = async url => (await callRoute(stateRoute, { url })).json

  // Nothing is enabled, so loading performs no scans or model calls.
  assert.equal(harness.llmCalls.length, 0)

  const loaded = await getJson('http://127.0.0.1/api/project-observer.state?sessionId=session-visible')
  assert.equal(loaded.observer.progress, 66)
  assert.equal(loaded.observer.understanding, 'user understanding')
  assert.equal(loaded.observer.phase, 'core')
  assert.equal(loaded.observer.confidence, 'medium')
  assert.deepEqual(loaded.observer.keyFiles, [{ path: 'README.md', why: 'kept' }])
  assert.deepEqual(loaded.observer.nextSteps, [{ title: 'base step', reason: 'r', files: ['README.md'] }], 'path-only override emptied on load drops')
  assert.deepEqual(loaded.observer.risks, [])
  assert.deepEqual(loaded.observer.milestones, [{ title: 'base milestone', status: 'done', evidence: ['README.md'] }])
  assert.equal(loaded.observer.handoff, 'base handoff')
  assert.deepEqual(loaded.observer.modelAdvice, [], 'older state without modelAdvice defaults to []')
  assert.deepEqual(loaded.observer.model, { provider: 'p', model: 'm' })
  assert.deepEqual(loaded.observer.snapshotEdit, {
    edited: true,
    editedAt: 1_234,
    fields: ['understanding', 'progress', 'keyFiles', 'risks'],
  })
  assert.equal(loaded.observer.handoffRecommended, true, 'source-less recommendation stays active')
  assert.equal(loaded.observer.pressure, null, 'session-scoped view keeps its own-pressure rule')
  assert.deepEqual(loaded.observer.scope.excludedSessionIds, ['session-hidden'])
  assert.deepEqual(loaded.observer.scope.conversations.map(item => item.sessionId), ['session-visible', 'session-hidden'])
  assert.equal(typeof loaded.observer.scope.conversations[0].createdAt, 'number')
  assert.equal(loaded.observer.scope.conversations[1].createdAt, null)
  assert.equal(loaded.observer.session.scopeIncluded, true)
  const loadedWorkspace = await getJson('http://127.0.0.1/api/project-observer.state?workspaceId=ws-load')
  assert.equal(loadedWorkspace.observer.pressure.ratio, 0.9, 'pressure with a null source counts for a workspace-only view')
  assert.equal(loadedWorkspace.observer.handoffRecommended, true)

  const emptied = await getJson('http://127.0.0.1/api/project-observer.state?workspaceId=ws-empty')
  assert.deepEqual(emptied.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.deepEqual(emptied.observer.keyFiles, [{ path: 'README.md', why: 'base key' }])
  assert.equal(emptied.observer.understanding, 'base understanding')
  assert.deepEqual(emptied.observer.modelAdvice, [])

  const olderState = await getJson('http://127.0.0.1/api/project-observer.state?workspaceId=ws-old')
  assert.equal(olderState.observer.progress, 15)
  assert.equal(olderState.observer.understanding, 'base understanding')
  assert.equal(olderState.observer.phase, 'core')
  assert.deepEqual(olderState.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.deepEqual(olderState.observer.scope.excludedSessionIds, [])
  assert.deepEqual(olderState.observer.scope.conversations, [])
  assert.equal(olderState.observer.handoffRecommended, false)
  assert.equal(olderState.observer.session, null)
  assert.deepEqual(olderState.observer.modelAdvice, [])

  const excludedSource = await getJson('http://127.0.0.1/api/project-observer.state?workspaceId=ws-source-excluded')
  assert.equal(excludedSource.observer.handoffRecommended, false, 'a recommendation armed by an excluded source is inactive')
  assert.equal(excludedSource.observer.pressure, null, 'pressure recorded by an excluded source is hidden on a workspace-only view')
  assert.deepEqual(excludedSource.observer.scope.excludedSessionIds, ['session-hidden'])
  assert.deepEqual(excludedSource.observer.scope.conversations.map(item => item.sessionId), ['session-hidden'])
  assert.deepEqual(excludedSource.observer.modelAdvice, [])

  const adviceState = await getJson('http://127.0.0.1/api/project-observer.state?workspaceId=ws-advice')
  assert.deepEqual(adviceState.observer.modelAdvice, [
    { title: '用户建议', detail: '需要查看 package.json', files: ['README.md'] },
  ], 'a persisted modelAdvice override is re-grounded on load')
  assert.deepEqual(adviceState.observer.snapshotEdit, { edited: true, editedAt: 777, fields: ['modelAdvice'] })
  assert.equal(harness.llmCalls.length, 0)
})

test('excluded turn-end reconciles stuck manual injection and handoff attribution ignores excluded pressure', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = {
    id: 'ws-edge',
    path: workspacePath,
    title: 'Edge',
    sessionIds: ['session-a', 'session-b', 'session-out', 'session-new', 'session-new2'],
  }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON],
  })
  const sessionA = makeSession('session-a', workspacePath)
  const sessionB = makeSession('session-b', workspacePath)
  const sessionOut = makeSession('session-out', workspacePath)
  const sessionNew = makeSession('session-new', workspacePath)
  const sessionNew2 = makeSession('session-new2', workspacePath)
  const agentA = makeAgent(sessionA)
  const agentB = makeAgent(sessionB)
  const agentOut = makeAgent(sessionOut)
  const agentNew = makeAgent(sessionNew)
  const agentNew2 = makeAgent(sessionNew2)
  for (const [session, agent] of [
    [sessionA, agentA],
    [sessionB, agentB],
    [sessionOut, agentOut],
    [sessionNew, agentNew],
    [sessionNew2, agentNew2],
  ]) {
    harness.sessions.set(session.id, session)
    harness.agents.set(session.id, agent)
  }
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const injectRoute = harness.routes.get('/api/project-observer.inject')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`
  const workspaceStateUrl = 'http://127.0.0.1/api/project-observer.state?workspaceId=ws-edge'
  const scopeUrl = 'http://127.0.0.1/api/project-observer.scope'
  const injectUrl = 'http://127.0.0.1/api/project-observer.inject'
  const stateFile = path.join(harness.stateDir, 'state.json')
  const getState = async id => (await callRoute(stateRoute, { url: stateUrlFor(id) })).json
  const getWorkspaceState = async () => (await callRoute(stateRoute, { url: workspaceStateUrl })).json
  const emit = (session, event) => {
    for (const handler of harness.listeners.get('session/event') ?? []) handler(session, event)
  }
  const readPersisted = async () => {
    try {
      return JSON.parse(await readFile(stateFile, 'utf8')).workspaces['ws-edge']
    } catch {
      return undefined
    }
  }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-edge', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState('session-a')
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'edge baseline')

  // Manual injection is allowed for an excluded conversation. If its step is
  // claimed then rejected, the excluded turn-end still reconciles the pending
  // mark without updating scope-related state or scheduling a scan.
  await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-edge', excludedSessionIds: ['session-out'] } })
  let result = await callRoute(injectRoute, { method: 'POST', url: injectUrl, body: { sessionId: 'session-out' } })
  assert.equal(result.status, 200)
  let outView = await getState('session-out')
  assert.equal(outView.observer.session.scopeIncluded, false)
  assert.equal(outView.observer.session.injectionPending, true)
  assert.equal(agentOut.injected.length, 1)
  // The manual message was claimed into a step that is rejected: neither an
  // inbox/discarded event nor a committed user/message arrives.
  agentOut.inbox.nextStep.length = 0
  // An in-scope turn-end first records the last observed session (session-b),
  // so the excluded turn-end can be shown not to touch that field or pressure.
  const lastCheckedBeforeB = (await getWorkspaceState()).observer.lastCheckedAt
  emit(sessionB, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(async () => {
    const current = await getWorkspaceState()
    return current.observer.lastCheckedAt > lastCheckedBeforeB && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'session-b turn-end scan')
  const persistedBeforeExcluded = await waitFor(async () => {
    const record = await readPersisted()
    return record?.lastSessionId === 'session-b' && record?.pressure?.sessionId === 'session-b' ? record : undefined
  }, 2_000, 'persisted session-b turn-end')
  harness.setPressure({ pressureTokens: 950, contextWindow: 1000 })
  const beforeExcludedTurnEnd = await getWorkspaceState()
  const callsBeforeExcludedTurnEnd = harness.llmCalls.length
  emit(sessionOut, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'blocked' } } })
  outView = await getState('session-out')
  assert.equal(outView.observer.session.injectionPending, false, 'excluded turn-end reconciles a stuck manual injection')
  assert.equal(outView.observer.session.handoffInjected, false)
  assert.equal(outView.observer.lastHandoff, null)
  const afterExcludedTurnEnd = await getWorkspaceState()
  assert.equal(afterExcludedTurnEnd.observer.observationCount, beforeExcludedTurnEnd.observer.observationCount)
  assert.equal(afterExcludedTurnEnd.observer.lastCheckedAt, beforeExcludedTurnEnd.observer.lastCheckedAt, 'excluded turn-end still schedules no scan')
  assert.equal(afterExcludedTurnEnd.observer.handoffRecommended, false)
  assert.equal(afterExcludedTurnEnd.observer.pressure.sessionId, 'session-b', 'excluded turn-end does not update pressure')
  assert.equal(afterExcludedTurnEnd.observer.pressure.ratio, 0.1)
  assert.equal(harness.llmCalls.length, callsBeforeExcludedTurnEnd)
  const persistedAfterReconcile = await waitFor(async () => {
    const record = await readPersisted()
    return record !== undefined && record.updatedAt > persistedBeforeExcluded.updatedAt ? record : undefined
  }, 2_000, 'persisted pending reconciliation')
  assert.equal(persistedAfterReconcile.lastSessionId, 'session-b', 'excluded turn-end does not update lastSessionId')
  assert.equal(persistedAfterReconcile.pressure.sessionId, 'session-b')
  assert.equal(persistedAfterReconcile.handoffRecommended, false)
  assert.equal(persistedAfterReconcile.handoffRecommendedFromSessionId, null)
  assert.equal(persistedAfterReconcile.lastHandoff, null)
  assert.equal(persistedAfterReconcile.updatedAt > persistedBeforeExcluded.updatedAt, true)

  // Pressure recorded by session-a arms the recommendation, then session-a is
  // excluded. A compaction from the in-scope session-b re-arms it while the
  // stale pressure record still points at session-a.
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  const lastCheckedBeforeArm = (await getWorkspaceState()).observer.lastCheckedAt
  emit(sessionA, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'session-a armed recommendation')
  await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.lastCheckedAt > lastCheckedBeforeArm && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'session-a turn-end scan')
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-edge', excludedSessionIds: ['session-a'] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, false)
  assert.equal(result.json.observer.pressure, null)
  // With no pressure reading available, compaction keeps the stale pressure
  // record (session-a) and arms the recommendation from session-b.
  harness.setPressure({ pressureTokens: null, contextWindow: 1000 })
  emit(sessionB, { type: 'compaction/start', seq: 2, data: {} })
  const armedByCompaction = await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'session-b compaction armed recommendation')
  assert.equal(armedByCompaction.observer.pressure, null, 'pressure from the excluded session stays hidden')
  const persistedArmed = await waitFor(async () => {
    const record = await readPersisted()
    return record?.handoffRecommended === true && record?.handoffRecommendedFromSessionId === 'session-b' ? record : undefined
  }, 2_000, 'persisted compaction recommendation')
  assert.equal(persistedArmed.lastSessionId, 'session-b')
  assert.equal(persistedArmed.pressure.sessionId, 'session-a', 'the stale excluded pressure record is still stored')
  assert.deepEqual(persistedArmed.excludedSessionIds, ['session-a'])

  // The automatic handoff attributes the previous conversation to the observed
  // session-b, never to the excluded pressure source session-a.
  const humanNew = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const decision = await preStep(
    { agent: agentNew, messages: [humanNew], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanNew] }),
  )
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages[1]
  assert.equal(injected.source.reason, 'pressure')
  assert.equal(injected.source.previousSessionId, 'session-b', 'pre-step attribution ignores excluded pressure')
  assert.match(injected.content[0].text, /上一对话：session-b/)
  assert.ok(!injected.content[0].text.includes('session-a'))

  // Manual injection follows the same attribution rule.
  result = await callRoute(injectRoute, { method: 'POST', url: injectUrl, body: { sessionId: 'session-new2' } })
  assert.equal(result.status, 200)
  assert.equal(agentNew2.injected.length, 1)
  const manualMessage = agentNew2.injected[0]
  assert.equal(manualMessage.source.reason, 'manual')
  assert.equal(manualMessage.source.previousSessionId, 'session-b', 'manual injection attribution ignores excluded pressure')
  assert.match(manualMessage.content[0].text, /上一对话：session-b/)
  assert.ok(!manualMessage.content[0].text.includes('session-a'))

  // In-scope pressure still takes attribution precedence, preserving the
  // original behavior once the pressure source is re-included.
  result = await callRoute(scopeRoute, { method: 'POST', url: scopeUrl, body: { workspaceId: 'ws-edge', excludedSessionIds: [] } })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.handoffRecommended, true)
  const humanNew2 = { id: 'u-new-2', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const secondDecision = await preStep(
    { agent: agentNew, messages: [humanNew2], turn: 2, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanNew2] }),
  )
  assert.equal(secondDecision.messages.length, 2)
  assert.equal(secondDecision.messages[1].source.previousSessionId, 'session-a', 'in-scope pressure keeps precedence')
})

test('snapshot save validates only against the in-memory artifact index (no rescan, no disk read)', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  await writeFile(path.join(workspacePath, 'src', 'ghost.js'), 'export const ghost = true\n')
  const workspace = { id: 'ws-index', path: workspacePath, title: 'Index', sessionIds: ['session-main'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON],
  })
  const session = makeSession('session-main', workspacePath)
  harness.sessions.set(session.id, session)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-index', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'index-only baseline')
  const original = editableFromState(baseline)
  assert.equal(harness.llmCalls.length, 1)

  // A file created on disk after the last scan is not citable: saving never
  // rescans the workspace to pick it up.
  await writeFile(path.join(workspacePath, 'src', 'late.js'), 'export const late = true\n')
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { sessionId: 'session-main', snapshot: { ...structuredClone(original), keyFiles: [{ path: 'src/late.js', why: 'late' }] }, original },
  })
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-paths')
  assert.equal(result.json.error.message, 'src/late.js')
  assert.equal((await getState()).observer.keyFiles.length, 2)

  // A file deleted on disk after the last scan is still citable: saving only
  // checks the in-memory index and never reads or stats the file.
  await rm(path.join(workspacePath, 'src', 'ghost.js'))
  const callsBeforeSave = harness.llmCalls.length
  result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { sessionId: 'session-main', snapshot: { ...structuredClone(original), keyFiles: [{ path: 'src/ghost.js', why: 'ghost' }] }, original },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.keyFiles, [{ path: 'src/ghost.js', why: 'ghost' }])
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['keyFiles'])
  assert.equal(result.json.observer.observationCount, baseline.observer.observationCount)
  assert.equal(result.json.observer.lastCheckedAt, baseline.observer.lastCheckedAt)
  assert.equal(result.json.observer.lastObservedAt, baseline.observer.lastObservedAt)
  assert.equal(result.json.observer.fileCount, baseline.observer.fileCount)
  assert.equal(harness.llmCalls.length, callsBeforeSave, 'manual save never calls the model')
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-index']
      return record?.snapshotOverrides?.keyFiles?.[0]?.path === 'src/ghost.js' ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted index-only override')
  assert.deepEqual(persisted.snapshotOverrides.keyFiles, [{ path: 'src/ghost.js', why: 'ghost' }])
  assert.equal(persisted.observer.progress, 35, 'observer base is untouched')
})

test('source-less recommendation never attributes an excluded previous conversation', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const stateDir = path.join(root, 'dsh-home', 'state', 'project-observer')
  await mkdir(stateDir, { recursive: true })
  const baseObserver = {
    understanding: '总体判断：项目处于核心实现阶段。',
    phase: '核心实现',
    progress: 35,
    confidence: 'medium',
    milestones: [{ title: '建立项目骨架', status: 'done', evidence: ['README.md'] }],
    nextSteps: [{ title: '补齐测试', reason: '缺少测试文件', files: ['src/index.js'] }],
    keyFiles: [{ path: 'README.md', why: '项目说明' }],
    risks: ['尚未看到测试文件'],
    handoff: '下一步补齐测试，优先查看 README.md。',
    changeSummary: '初始基线',
    generatedAt: 1_000,
    model: { provider: 'p', model: 'm' },
  }
  const payload = {
    workspaces: {
      'ws-old-rec': {
        workspaceId: 'ws-old-rec',
        path: workspacePath,
        title: 'Older recommendation',
        enabled: true,
        status: 'idle',
        createdAt: 1,
        updatedAt: 1_000,
        baselineDone: true,
        observationCount: 1,
        lastObservedAt: 1_000,
        artifactIndex: {},
        observer: baseObserver,
        snapshotOverrides: {},
        snapshotEditedAt: null,
        excludedSessionIds: ['session-excluded-old'],
        handoffRecommended: true,
        // 1.0-era records had no source session for a pending recommendation.
        pressure: { pressureTokens: 900, contextWindow: 1_000, at: 1_000, sessionId: 'session-excluded-old', compactedAt: null },
        lastSessionId: 'session-excluded-old',
      },
    },
  }
  await writeFile(path.join(stateDir, 'state.json'), JSON.stringify(payload, null, 2))

  const workspace = {
    id: 'ws-old-rec',
    path: workspacePath,
    title: 'Older recommendation',
    sessionIds: ['session-excluded-old', 'session-new'],
  }
  const harness = makeFakeCtx({ stateDir, workspace, modelReplies: [OBSERVER_JSON] })
  const excludedSession = makeSession('session-excluded-old', workspacePath)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(excludedSession.id, excludedSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(newAgent.id, newAgent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`

  // The startup observation refreshes the base without touching the pending
  // source-less recommendation. Both the pressure record and lastSessionId
  // point at the excluded conversation.
  const armed = await waitFor(async () => {
    const current = (await callRoute(stateRoute, { url: stateUrlFor('session-new') })).json
    return current.observer.observationCount >= 2 && current.observer.status === 'idle' && current.observer.handoffRecommended ? current : undefined
  }, 5_000, 'startup observation with pending recommendation')
  assert.equal(armed.observer.handoffRecommended, true, 'a source-less recommendation stays active')
  assert.equal(armed.observer.pressure, null, 'pressure from the excluded conversation stays hidden')
  assert.equal(armed.observer.session.scopeIncluded, true)
  assert.equal(armed.observer.session.autoHandoffReady, true)

  const humanMessage = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]
  const decision = await preStep(
    { agent: newAgent, messages: [humanMessage], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanMessage] }),
  )
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages[1]
  assert.equal(injected.source.reason, 'pressure')
  assert.equal(injected.source.previousSessionId, null, 'no excluded conversation is cited as previous')
  const text = injected.content[0].text
  assert.ok(!text.includes('session-excluded-old'), 'injected briefing never names the excluded conversation')
  assert.ok(!text.includes('上一对话：'), 'no previous-conversation line for an unattributable handoff')
  assert.ok(!text.includes(HUMAN_PROMPT_TEXT))

  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injected })
  for (const handler of harness.listeners.get('session/event') ?? []) {
    handler(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injected })
  }
  const afterCommit = (await callRoute(stateRoute, { url: stateUrlFor('session-new') })).json
  assert.equal(afterCommit.observer.lastHandoff.fromSessionId, null)
  assert.equal(afterCommit.observer.lastHandoff.toSessionId, 'session-new')
  assert.equal(afterCommit.observer.lastHandoff.reason, 'pressure')
  assert.equal(afterCommit.observer.handoffRecommended, false)
})

test('snapshot reset clears overrides but preserves a pending handoff recommendation and its source', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = {
    id: 'ws-reset-rec',
    path: workspacePath,
    title: 'Reset recommendation',
    sessionIds: ['session-main', 'session-new'],
  }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [OBSERVER_JSON, OBSERVER_JSON_2],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(mainAgent.id, mainAgent)
  harness.agents.set(newAgent.id, newAgent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const getState = async id => (await callRoute(stateRoute, { url: stateUrlFor(id) })).json
  const emit = (session, event) => {
    for (const handler of harness.listeners.get('session/event') ?? []) handler(session, event)
  }

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-reset-rec', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState('session-main')
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'reset-recommendation baseline')

  // Save a manual override first.
  const original = editableFromState(baseline)
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      workspaceId: 'ws-reset-rec',
      snapshot: { ...structuredClone(original), progress: 77, understanding: '用户手动修订的理解。' },
      original,
    },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'progress'])

  // Arm a pressure recommendation from the in-scope main conversation.
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  emit(mainSession, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  const armed = await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'armed before reset')
  assert.equal(armed.observer.handoffRecommended, true)
  await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-reset-rec']
      return record?.handoffRecommended === true
        && record?.handoffRecommendedFromSessionId === 'session-main'
        && record?.snapshotOverrides?.progress === 77
        ? record
        : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted armed state')

  // Resetting the snapshot clears only manual edits: the pending recommendation
  // and the session that armed it must survive for automatic handoff.
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-reset-rec', reset: true } })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.equal(result.json.observer.progress, 35)
  assert.equal(result.json.observer.understanding, baseline.observer.understanding)
  assert.equal(result.json.observer.handoffRecommended, true, 'reset preserves the pending recommendation')
  assert.equal(result.json.observer.pressure.ratio, 0.9, 'reset preserves the pressure reading')
  const newView = await getState('session-new')
  assert.equal(newView.observer.handoffRecommended, true)
  assert.equal(newView.observer.session.autoHandoffReady, true)
  const persistedAfterReset = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-reset-rec']
      return record?.snapshotEditedAt === null && Object.keys(record?.snapshotOverrides ?? {}).length === 0 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted reset with pending recommendation')
  assert.equal(persistedAfterReset.handoffRecommended, true)
  assert.equal(persistedAfterReset.handoffRecommendedFromSessionId, 'session-main')
  assert.equal(persistedAfterReset.observer.progress, 35)

  // Automatic handoff still fires after the reset, attributed to session-main,
  // and the cleared override no longer appears in the briefing.
  const humanMessage = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]
  const decision = await preStep(
    { agent: newAgent, messages: [humanMessage], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanMessage] }),
  )
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages[1]
  assert.equal(injected.source.reason, 'pressure')
  assert.equal(injected.source.previousSessionId, 'session-main')
  assert.match(injected.content[0].text, /核心实现/)
  assert.ok(!injected.content[0].text.includes('用户手动修订的理解'))
  assert.ok(!injected.content[0].text.includes('手动修订：'))
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injected })
  emit(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injected })
  const afterCommit = await getState('session-new')
  assert.equal(afterCommit.observer.lastHandoff.fromSessionId, 'session-main')
  assert.equal(afterCommit.observer.lastHandoff.reason, 'pressure')
  assert.equal(afterCommit.observer.handoffRecommended, false)
})

test('revision helpers validate targets, instructions, values and the prompt boundary', () => {
  const index = { 'README.md': {}, 'package.json': {}, 'src/index.js': {}, 'src/env.ts': {} }
  const workspacePath = '/tmp/workspace'
  const effective = {
    understanding: 'U',
    phase: 'P',
    progress: 35,
    confidence: 'medium',
    milestones: [
      { title: 'm0', status: 'done', evidence: ['README.md'] },
      { title: 'm1', status: 'active', evidence: [] },
    ],
    nextSteps: [
      { title: 'n0', reason: 'r0', files: ['src/index.js'] },
      { title: 'n1', reason: 'r1', files: [] },
    ],
    keyFiles: [{ path: 'README.md', why: 'w' }],
    risks: ['risk0', 'risk1'],
    handoff: 'H',
    changeSummary: 'C',
  }
  const options = { artifactIndex: index, workspacePath }

  // Target validation.
  assert.deepEqual(normalizeRevisionTarget({ field: 'progress' }), { field: 'progress', index: null })
  assert.deepEqual(normalizeRevisionTarget({ field: 'nextSteps', index: 0 }), { field: 'nextSteps', index: 0 })
  assert.deepEqual(normalizeRevisionTarget({ field: 'risks', index: null }), { field: 'risks', index: null })
  assert.deepEqual(normalizeRevisionTarget({ field: 'modelAdvice', index: 1 }), { field: 'modelAdvice', index: 1 })
  assert.ok(INDEXABLE_REVISION_FIELDS.includes('modelAdvice'))
  assert.ok(PATH_BEARING_REVISION_FIELDS.includes('modelAdvice'))
  for (const bad of [
    undefined,
    'x',
    {},
    { field: 'unknown' },
    { field: 'progress', index: 0 },
    { field: 'nextSteps', index: -1 },
    { field: 'nextSteps', index: 1.5 },
    { field: 'nextSteps', index: '0' },
    { field: 'risks', index: true },
  ]) {
    assert.throws(
      () => normalizeRevisionTarget(bad),
      error => error instanceof RevisionError && error.code === 'bad-request',
      JSON.stringify(bad),
    )
  }

  // Instruction validation and boundary.
  assert.equal(REVISION_INSTRUCTION_MAX, 600)
  assert.equal(normalizeRevisionInstruction('  改成视频  '), '改成视频')
  assert.equal(normalizeRevisionInstruction('x'.repeat(600)).length, 600)
  for (const bad of [undefined, '', '   ', 5, 'x'.repeat(601)]) {
    assert.throws(
      () => normalizeRevisionInstruction(bad),
      error => error instanceof RevisionError && error.code === 'bad-request',
      JSON.stringify(bad),
    )
  }

  // Index assertions against the current effective array.
  assert.doesNotThrow(() => assertRevisionIndex(effective, { field: 'nextSteps', index: 1 }))
  for (const target of [
    { field: 'nextSteps', index: 2 },
    { field: 'risks', index: 2 },
    { field: 'keyFiles', index: 1 },
    { field: 'milestones', index: 2 },
  ]) {
    assert.throws(
      () => assertRevisionIndex(effective, target),
      error => error instanceof RevisionError && error.code === 'invalid-target',
      JSON.stringify(target),
    )
  }

  // Response parsing tolerates fences/prose and rejects unusable responses.
  assert.equal(parseRevisionResponse('{"value": 60}'), 60)
  assert.equal(parseRevisionResponse('```json\n{"value": "ok"}\n```'), 'ok')
  assert.equal(parseRevisionResponse('Here: {"value": null} thanks'), null)
  for (const bad of ['', '   ', 'no json', '{}', '{"other": 1}', '[]']) {
    assert.throws(
      () => parseRevisionResponse(bad),
      error => error instanceof RevisionError && error.code === 'revision-failed' && error.status === 500,
      JSON.stringify(bad),
    )
  }

  // Scalar tolerance: numeric progress strings and confidence case/synonyms.
  assert.equal(normalizeRevisionValue({ field: 'progress', index: null, value: '60%', effective, ...options }), 60)
  assert.equal(normalizeRevisionValue({ field: 'progress', index: null, value: 60, effective, ...options }), 60)
  assert.equal(normalizeRevisionValue({ field: 'progress', index: null, value: '', effective, ...options }), null)
  assert.equal(normalizeRevisionValue({ field: 'progress', index: null, value: null, effective, ...options }), null)
  assert.equal(normalizeRevisionValue({ field: 'confidence', index: null, value: 'HIGH', effective, ...options }), 'high')
  assert.equal(normalizeRevisionValue({ field: 'confidence', index: null, value: '中置信度', effective, ...options }), 'medium')
  assert.equal(normalizeRevisionValue({ field: 'confidence', index: null, value: 'low', effective, ...options }), 'low')
  assert.equal(normalizeRevisionValue({ field: 'confidence', index: null, value: 'unknown', effective, ...options }), null)
  assert.equal(normalizeRevisionValue({ field: 'understanding', index: null, value: '  更直白的理解  ', effective, ...options }), '更直白的理解')

  const scalarErrors = [
    ['progress', 150, 'progress must be an integer between 0 and 100'],
    ['progress', 60.5, 'progress must be an integer between 0 and 100'],
    ['progress', 'many', 'progress must be an integer between 0 and 100'],
    ['confidence', 'banana', 'confidence must be one of high, medium, low, or null'],
    ['understanding', 5, 'understanding must be a string'],
    ['understanding', 'x'.repeat(6_001), 'understanding must be at most 6000 characters'],
    ['milestones', null, 'milestones must be an array'],
    ['nextSteps', Array.from({ length: 9 }, (_, i) => ({ title: `s${i}`, reason: '', files: [] })), 'nextSteps allows at most 8 items'],
  ]
  for (const [field, value, detail] of scalarErrors) {
    assert.throws(
      () => normalizeRevisionValue({ field, index: null, value, effective, ...options }),
      error => error.code === 'invalid-snapshot' && error.detail === detail,
      `${field} ${JSON.stringify(value)}`,
    )
  }

  // Whole-list grounding.
  assert.deepEqual(
    normalizeRevisionValue({
      field: 'nextSteps',
      index: null,
      value: [{ title: '视频初稿', reason: '可先看到效果', files: ['./README.md', 'SRC/INDEX.JS:3'] }],
      effective,
      ...options,
    }),
    [{ title: '视频初稿', reason: '可先看到效果', files: ['README.md', 'src/index.js'] }],
  )
  assert.throws(
    () => normalizeRevisionValue({
      field: 'nextSteps',
      index: null,
      value: [{ title: 'x', reason: '', files: ['invented.js'] }],
      effective,
      ...options,
    }),
    error => error.code === 'invalid-paths' && error.detail === 'invented.js',
  )

  // Item targets replace the item inside the fresh effective array; one-element
  // arrays unwrap; error details name the real target index.
  assert.deepEqual(
    normalizeRevisionValue({
      field: 'nextSteps',
      index: 1,
      value: { title: '新产出', reason: 'r', files: ['README.md'] },
      effective,
      ...options,
    }),
    [{ title: 'n0', reason: 'r0', files: ['src/index.js'] }, { title: '新产出', reason: 'r', files: ['README.md'] }],
  )
  assert.deepEqual(
    normalizeRevisionValue({
      field: 'nextSteps',
      index: 0,
      value: [{ title: '包裹项', reason: '', files: [] }],
      effective,
      ...options,
    }),
    [{ title: '包裹项', reason: '', files: [] }, { title: 'n1', reason: 'r1', files: [] }],
  )
  assert.deepEqual(
    normalizeRevisionValue({ field: 'risks', index: 1, value: ['新风险'], effective, ...options }),
    ['risk0', '新风险'],
  )
  assert.throws(
    () => normalizeRevisionValue({ field: 'milestones', index: 1, value: { title: '', status: 'done', evidence: [] }, effective, ...options }),
    error => error.code === 'invalid-snapshot' && error.detail === 'milestones[1].title must be a non-empty string',
  )
  assert.throws(
    () => normalizeRevisionValue({ field: 'risks', index: 1, value: 7, effective, ...options }),
    error => error.code === 'invalid-snapshot' && error.detail === 'risks[1] must be a string',
  )
  assert.throws(
    () => normalizeRevisionValue({ field: 'risks', index: 1, value: '', effective, ...options }),
    error => error.code === 'invalid-snapshot' && error.detail === 'risks[1] must be a non-empty string',
  )
  assert.throws(
    () => normalizeRevisionValue({
      field: 'nextSteps',
      index: 0,
      value: [{ title: 'a', files: [] }, { title: 'b', files: [] }],
      effective,
      ...options,
    }),
    error => error.code === 'invalid-snapshot' && error.detail === 'nextSteps[0] must be a single item',
  )
  assert.throws(
    () => normalizeRevisionValue({ field: 'nextSteps', index: 0, value: { title: 'x', files: ['../x.js'] }, effective, ...options }),
    error => error.code === 'invalid-paths' && error.detail === '../x.js',
  )

  // modelAdvice is the technical layer: whole-section and item revision, with
  // grounded files and real-index error labels.
  const withAdvice = {
    ...effective,
    modelAdvice: [
      { title: '旧建议', detail: '旧说明', files: ['README.md'] },
      { title: '保留建议', detail: '', files: [] },
    ],
  }
  assert.deepEqual(
    normalizeRevisionValue({
      field: 'modelAdvice',
      index: null,
      value: [{ title: '先接上测试入口', detail: '在 src/index.js 增加入口', files: ['./README.md', 'SRC/INDEX.JS:3'] }],
      effective: withAdvice,
      ...options,
    }),
    [{ title: '先接上测试入口', detail: '在 src/index.js 增加入口', files: ['README.md', 'src/index.js'] }],
  )
  assert.deepEqual(
    normalizeRevisionValue({
      field: 'modelAdvice',
      index: 1,
      value: { title: '替换第二条', detail: '技术细节', files: ['README.md'] },
      effective: withAdvice,
      ...options,
    }),
    [{ title: '旧建议', detail: '旧说明', files: ['README.md'] }, { title: '替换第二条', detail: '技术细节', files: ['README.md'] }],
  )
  assert.throws(
    () => normalizeRevisionValue({ field: 'modelAdvice', index: 0, value: { title: '', detail: 'x', files: [] }, effective: withAdvice, ...options }),
    error => error.code === 'invalid-snapshot' && error.detail === 'modelAdvice[0].title must be a non-empty string',
  )
  assert.throws(
    () => normalizeRevisionValue({ field: 'modelAdvice', index: 0, value: { title: 'x', detail: '', files: ['invented.js'] }, effective: withAdvice, ...options }),
    error => error.code === 'invalid-paths' && error.detail === 'invented.js',
  )

  // Prompt boundary: path index only for path-bearing targets; an item target
  // sends only that item and never its siblings.
  const zhScalar = buildRevisionPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    target: { field: 'progress', index: null },
    currentValue: 35,
    instruction: '改为 60',
    artifactIndex: index,
    language: 'zh',
  })
  assert.match(zhScalar.user, /修订位置：推测进度（整节）/)
  assert.ok(!zhScalar.user.includes('README.md'), 'scalar target gets no path index')
  assert.ok(!zhScalar.user.includes('nextSteps'), 'no other snapshot field is sent')
  assert.match(zhScalar.system, /\{"value": <修订后的值>\}/)
  assert.match(zhScalar.system, /减少技术深度/)

  const zhItem = buildRevisionPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    target: { field: 'nextSteps', index: 0 },
    currentValue: effective.nextSteps[0],
    instruction: '改成页面',
    artifactIndex: index,
    language: 'zh',
  })
  assert.match(zhItem.user, /修订位置：接下来会看到什么（第 1 项）/)
  assert.ok(zhItem.user.includes('n0'))
  assert.ok(!zhItem.user.includes('n1'), 'sibling items are not sent')
  assert.ok(zhItem.user.includes('README.md'), 'path-bearing item target gets the path list')

  const enItem = buildRevisionPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    target: { field: 'keyFiles', index: null },
    currentValue: effective.keyFiles,
    instruction: 'change files',
    artifactIndex: index,
    language: 'en',
  })
  assert.match(enItem.user, /Location: Key files \(whole section\)/)
  assert.match(enItem.system, /Model suggestions/)
  assert.match(enItem.system, /What you'll see next/)
  assert.ok(enItem.user.includes('README.md'))

  // risks is an array target but not path-bearing: no path index, no siblings.
  const zhRisk = buildRevisionPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    target: { field: 'risks', index: 0 },
    currentValue: 'risk0',
    instruction: '改成更平实的风险说明',
    artifactIndex: index,
    language: 'zh',
  })
  assert.match(zhRisk.user, /修订位置：还需要留意（第 1 项）/)
  assert.ok(zhRisk.user.includes('risk0'))
  assert.ok(!zhRisk.user.includes('risk1'), 'sibling risks are not sent')
  assert.ok(!zhRisk.user.includes('README.md'), 'risks is not path-bearing')

  // modelAdvice revision prompts are path-bearing, technical-layer aware, and
  // still contain no other snapshot field.
  const zhAdvice = buildRevisionPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    target: { field: 'modelAdvice', index: 0 },
    currentValue: { title: '先接上构建', detail: '在 src/index.js 增加入口', files: ['src/index.js'] },
    instruction: '这条技术建议要更具体',
    artifactIndex: index,
    language: 'zh',
  })
  assert.match(zhAdvice.user, /修订位置：模型建议（第 1 项）/)
  assert.ok(zhAdvice.user.includes('先接上构建'))
  assert.ok(zhAdvice.user.includes('模型建议是专业层'))
  assert.ok(zhAdvice.user.includes('README.md'), 'modelAdvice is path-bearing')
  assert.ok(!zhAdvice.user.includes('n0'), 'other snapshot fields are not sent')
  assert.ok(!zhAdvice.system.includes('下一步产出'))
  const enAdvice = buildRevisionPrompt({
    workspace: { title: 'Demo', path: workspacePath },
    target: { field: 'modelAdvice', index: null },
    currentValue: [{ title: 'wire the build', detail: 'add an entry in src/index.js', files: ['src/index.js'] }],
    instruction: 'tighten the technical advice',
    artifactIndex: index,
    language: 'en',
  })
  assert.match(enAdvice.user, /Location: Model suggestions \(whole section\)/)
  assert.match(enAdvice.system, /Model suggestions/)
  assert.match(enAdvice.system, /What you'll see next/)
  assert.ok(enAdvice.user.includes('README.md'))

  // setSnapshotOverrideField removes equals-base overrides and preserves others.
  const base = { ...effective, generatedAt: 1, model: null }
  assert.deepEqual(
    setSnapshotOverrideField({ base, currentOverrides: { understanding: 'U2', progress: 60 }, field: 'progress', value: 35 }),
    { understanding: 'U2' },
  )
  assert.deepEqual(
    setSnapshotOverrideField({ base, currentOverrides: { understanding: 'U2' }, field: 'progress', value: 77 }),
    { understanding: 'U2', progress: 77 },
  )
  assert.deepEqual(
    setSnapshotOverrideField({ base, currentOverrides: { progress: 60 }, field: 'risks', value: ['risk0', 'risk1'] }),
    { progress: 60 },
  )
})

test('targeted prompt revision changes only the selected location and keeps the revision prompt minimal', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = {
    id: 'ws-revise',
    path: workspacePath,
    title: 'Revise Demo',
    sessionIds: ['session-main', 'session-new', 'session-scope-hidden'],
  }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: 60 }),
      JSON.stringify({
        value: [
          { title: '完成可演示的 30 秒视频初稿', reason: '用户可以先看到成品效果。', files: ['README.md'] },
          { title: '整理一份可交付的使用说明', reason: '用户能照着说明快速上手。', files: ['README.md'] },
        ],
      }),
      JSON.stringify({ progress: 60, phase: '核心实现', confidence: 'medium' }),
      JSON.stringify({
        value: { title: '完成一段可发布的产品页面', reason: '用户可以直接打开页面查看效果。', files: ['./README.md', 'src/index.js'] },
      }),
      JSON.stringify({ progress: '64', phase: ' 核心实现 ', confidence: 'High' }),
    ],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(mainAgent.id, mainAgent)
  harness.agents.set(newAgent.id, newAgent)
  // A secret user message and a scope exclusion exist in state; neither may
  // appear in any revision prompt.
  mainSession.events.push({
    type: 'user/message',
    seq: 0,
    data: { id: 'u0', role: 'user', content: [{ type: 'text', text: 'SECRET USER REQUEST' }], source: { kind: 'user' } },
  })
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  assert.ok(reviseRoute && typeof reviseRoute.fetch === 'function')
  const face = harness.provided.get('project-observer')
  assert.equal(typeof face.reviseSnapshot, 'function')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const scopeUrl = 'http://127.0.0.1/api/project-observer.scope'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json

  await callRoute(scopeRoute, {
    method: 'POST',
    url: scopeUrl,
    body: { workspaceId: 'ws-revise', sessionId: 'session-main', excludedSessionIds: ['session-scope-hidden'] },
  })
  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-revise', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'revision baseline')
  assert.equal(harness.llmCalls.length, 1)
  assert.deepEqual(baseline.observer.scope.excludedSessionIds, ['session-scope-hidden'])

  // Seed an unrelated override that must survive every targeted revision.
  const original = editableFromState(baseline)
  const otherOverride = '用户手动修订的理解：保持这一项不变。'
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: { sessionId: 'session-main', snapshot: { ...structuredClone(original), understanding: otherOverride }, original },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding'])
  const editedAt0 = result.json.observer.snapshotEdit.editedAt
  const counters = {
    observationCount: result.json.observer.observationCount,
    lastObservedAt: result.json.observer.lastObservedAt,
    lastCheckedAt: result.json.observer.lastCheckedAt,
    fileCount: result.json.observer.fileCount,
  }

  // Revision 1: scalar progress. Only the selected scalar is sent.
  const progressInstruction = '把推测进度改为 60%'
  result = await callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target: { field: 'progress' }, instruction: progressInstruction },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.ok, true)
  assert.equal(result.json.observer.progress, 60)
  assert.equal(result.json.observer.understanding, otherOverride, 'unrelated override preserved')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'progress'])
  assert.ok(result.json.observer.snapshotEdit.editedAt >= editedAt0)
  assert.equal(harness.llmCalls.length, 2)
  assert.equal(result.json.observer.observationCount, counters.observationCount, 'revision does not observe')
  assert.equal(result.json.observer.lastObservedAt, counters.lastObservedAt)
  assert.equal(result.json.observer.lastCheckedAt, counters.lastCheckedAt)
  assert.equal(result.json.observer.fileCount, counters.fileCount)
  const progressCall = harness.llmCalls.at(-1)
  const progressPrompt = progressCall.messages[0].content[0].text
  assert.match(progressCall.system, /\{"value": <修订后的值>\}/)
  assert.match(progressPrompt, /修订位置：推测进度（整节）/)
  assert.ok(progressPrompt.includes(progressInstruction))
  assert.ok(progressPrompt.includes('35'), 'current value of the selected scalar is included')
  assert.ok(!progressPrompt.includes(otherOverride), 'another overridden field is not sent')
  assert.ok(!progressPrompt.includes('项目已经有 README'), 'base understanding is not sent')
  assert.ok(!progressPrompt.includes('补齐核心模块测试'), 'other snapshot fields are not sent')
  assert.ok(!progressPrompt.includes('下一步先补齐核心模块测试'), 'handoff text is not sent')
  assert.ok(!progressPrompt.includes('README.md'), 'scalar target gets no path index')
  assert.ok(!progressPrompt.includes('This project builds a small widget'), 'file contents are never sent')
  assert.ok(!progressPrompt.includes('SECRET USER REQUEST'), 'user messages are never sent')
  assert.ok(!progressPrompt.includes('session-scope-hidden'), 'scope metadata is never sent')
  assert.match(progressPrompt, /Revise Demo/)

  // Revision 2: whole nextSteps deliverable list (path index + that field only).
  const nextStepsInstruction = '把接下来会看到什么改成：完成一段可演示的 30 秒视频初稿'
  result = await callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target: { field: 'nextSteps' }, instruction: nextStepsInstruction },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.nextSteps, [
    { title: '完成可演示的 30 秒视频初稿', reason: '用户可以先看到成品效果。', files: ['README.md'] },
    { title: '整理一份可交付的使用说明', reason: '用户能照着说明快速上手。', files: ['README.md'] },
  ])
  assert.equal(result.json.observer.progress, 60, 'recompute keeps the corrected progress')
  assert.equal(result.json.observer.understanding, otherOverride)
  assert.equal(result.json.observer.phase, '核心实现')
  assert.equal(result.json.observer.confidence, 'medium')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'nextSteps'], 'recompute clears the metric override and never adds metric fields')
  assert.equal(harness.llmCalls.length, 4)
  const nextStepsPrompt = harness.llmCalls[2].messages[0].content[0].text
  assert.match(nextStepsPrompt, /修订位置：接下来会看到什么（整节）/)
  assert.ok(nextStepsPrompt.includes('补齐核心模块测试'), 'whole-field target includes its own current value')
  assert.ok(nextStepsPrompt.includes(nextStepsInstruction))
  assert.ok(nextStepsPrompt.includes('README.md'), 'path-bearing target receives the path index')
  assert.ok(nextStepsPrompt.includes('src/index.js'))
  assert.ok(!nextStepsPrompt.includes(otherOverride), 'other snapshot fields are not sent')
  assert.ok(!nextStepsPrompt.includes('当前处于核心实现阶段'), 'handoff text is not sent')
  assert.ok(!nextStepsPrompt.includes('尚未看到测试文件'), 'risks are not sent')
  assert.ok(!nextStepsPrompt.includes('项目目标与当前运行说明'), 'key files are not sent')
  assert.ok(!nextStepsPrompt.includes('This project builds a small widget'), 'file contents are never sent')
  assert.ok(!nextStepsPrompt.includes('SECRET USER REQUEST'))
  assert.ok(!nextStepsPrompt.includes('session-scope-hidden'))
  // The judgment revision triggers one bounded, file-free metric re-inference.
  const recomputeAfterWhole = harness.llmCalls[3]
  const recomputeAfterWholePrompt = recomputeAfterWhole.messages[0].content[0].text
  assert.match(recomputeAfterWhole.system, /重新推断/)
  assert.match(recomputeAfterWhole.system, /只输出一个合法 JSON/)
  assert.match(recomputeAfterWholePrompt, /【更新后的总体判断】/)
  assert.ok(recomputeAfterWholePrompt.includes(otherOverride))
  assert.match(recomputeAfterWholePrompt, /【已经做出来的】/)
  assert.ok(recomputeAfterWholePrompt.includes('建立项目骨架'))
  assert.match(recomputeAfterWholePrompt, /【接下来会看到什么】/)
  assert.ok(recomputeAfterWholePrompt.includes('完成可演示的 30 秒视频初稿'))
  assert.match(recomputeAfterWholePrompt, /【还需要留意】/)
  assert.ok(recomputeAfterWholePrompt.includes('尚未看到测试文件'))
  assert.match(recomputeAfterWholePrompt, /【当前推断】/)
  assert.ok(recomputeAfterWholePrompt.includes('推测进度：60%'))
  assert.ok(recomputeAfterWholePrompt.includes('当前阶段：核心实现'))
  assert.ok(recomputeAfterWholePrompt.includes('观测者有多确定：medium'))
  assert.ok(recomputeAfterWholePrompt.includes(nextStepsInstruction))
  assert.ok(!recomputeAfterWholePrompt.includes('README.md'), 'recompute prompt carries no file paths')
  assert.ok(!recomputeAfterWholePrompt.includes('package.json'))
  assert.ok(!recomputeAfterWholePrompt.includes('src/index.js'))
  assert.ok(!recomputeAfterWholePrompt.includes('项目目标与当前运行说明'), 'key files are not sent')
  assert.ok(!recomputeAfterWholePrompt.includes('当前处于核心实现阶段'), 'handoff text is not sent')
  assert.ok(!recomputeAfterWholePrompt.includes('补齐核心模块测试'), 'base next outcomes are not sent')
  assert.ok(!recomputeAfterWholePrompt.includes('This project builds a small widget'))
  assert.ok(!recomputeAfterWholePrompt.includes('SECRET USER REQUEST'))
  assert.ok(!recomputeAfterWholePrompt.includes('session-scope-hidden'))

  // Revision 3: one item of nextSteps; only that item is sent, and it replaces
  // index 0 in the fresh effective array while sibling item 1 is preserved.
  const itemInstruction = '把这一条改成：完成一段可发布的产品页面'
  result = await callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target: { field: 'nextSteps', index: 0 }, instruction: itemInstruction },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.nextSteps, [
    { title: '完成一段可发布的产品页面', reason: '用户可以直接打开页面查看效果。', files: ['README.md', 'src/index.js'] },
    { title: '整理一份可交付的使用说明', reason: '用户能照着说明快速上手。', files: ['README.md'] },
  ])
  assert.equal(result.json.observer.progress, 64, 'item revision also re-infers metrics from a numeric string')
  assert.equal(result.json.observer.phase, '核心实现')
  assert.equal(result.json.observer.confidence, 'high', 'recompute tolerates confidence case')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'nextSteps'])
  assert.equal(harness.llmCalls.length, 6)
  const itemPrompt = harness.llmCalls[4].messages[0].content[0].text
  assert.match(itemPrompt, /修订位置：接下来会看到什么（第 1 项）/)
  assert.ok(itemPrompt.includes('完成可演示的 30 秒视频初稿'), 'selected item current value is included')
  assert.ok(itemPrompt.includes(itemInstruction))
  assert.ok(itemPrompt.includes('README.md'), 'path-bearing item target receives the path index')
  assert.ok(!itemPrompt.includes('整理一份可交付的使用说明'), 'sibling items are not sent')
  assert.ok(!itemPrompt.includes(otherOverride))
  assert.ok(!itemPrompt.includes('This project builds a small widget'))
  assert.ok(!itemPrompt.includes('SECRET USER REQUEST'))
  assert.ok(!itemPrompt.includes('session-scope-hidden'))
  const recomputeAfterItemPrompt = harness.llmCalls[5].messages[0].content[0].text
  assert.match(recomputeAfterItemPrompt, /【更新后的总体判断】/)
  assert.match(recomputeAfterItemPrompt, /【接下来会看到什么】/)
  assert.ok(recomputeAfterItemPrompt.includes('完成一段可发布的产品页面'), 'recompute sees the revised effective outcomes')
  assert.ok(recomputeAfterItemPrompt.includes('整理一份可交付的使用说明'))
  assert.ok(!recomputeAfterItemPrompt.includes('README.md'), 'recompute prompt carries no file paths')
  assert.ok(!recomputeAfterItemPrompt.includes('SECRET USER REQUEST'))

  // Persistence: base stays the observer output, overrides live beside it.
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-revise']
      return Array.isArray(record?.snapshotOverrides?.nextSteps) && record?.observer?.progress === 64 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted revisions')
  assert.equal(persisted.observer.progress, 64, 'recomputed metrics live on the observer base')
  assert.equal(persisted.observer.phase, '核心实现')
  assert.equal(persisted.observer.confidence, 'high')
  assert.equal(persisted.observer.understanding, '项目已经有 README 与 package.json，表明这是一个 Node 项目。当前处于早期实现阶段。')
  assert.equal(persisted.snapshotOverrides.progress, undefined, 'metrics are never persisted as overrides')
  assert.equal(persisted.snapshotOverrides.understanding, otherOverride)
  assert.deepEqual(persisted.snapshotOverrides.nextSteps.map(item => item.title), ['完成一段可发布的产品页面', '整理一份可交付的使用说明'])
  assert.equal(typeof persisted.snapshotEditedAt, 'number')
  assert.equal(harness.llmCalls.length, 6)
  assert.equal((await getState()).observer.observationCount, 1)
})

test('revised overrides survive a later observation and feed handoff and the next observation prompt', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-revise-flow', path: workspacePath, title: 'Revise Flow', sessionIds: ['session-main', 'session-new'] }
  const base2Understanding = JSON.parse(OBSERVER_JSON_2).understanding
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: '用户希望更直白的理解说明：项目已经有基础说明文件。' }),
      JSON.stringify({ progress: 40, phase: '主要内容制作', confidence: 'high' }),
      JSON.stringify({ value: 60 }),
      JSON.stringify({
        value: [
          { title: '完成可演示的 30 秒视频初稿', reason: '用户可以先看到成品效果。', files: ['README.md'] },
          { title: '整理一份可交付的使用说明', reason: '用户能照着说明快速上手。', files: ['README.md'] },
        ],
      }),
      JSON.stringify({ progress: 60, phase: '主要内容制作', confidence: 'medium' }),
      OBSERVER_JSON_2,
      JSON.stringify({ value: base2Understanding }),
      JSON.stringify({ progress: 58, phase: '联调测试', confidence: 'high' }),
      JSON.stringify({ value: '联调测试' }),
    ],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(mainAgent.id, mainAgent)
  harness.agents.set(newAgent.id, newAgent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const stateUrlFor = id => `http://127.0.0.1/api/project-observer.state?sessionId=${id}`
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const getState = async id => (await callRoute(stateRoute, { url: stateUrlFor(id) })).json
  const emit = (session, event) => {
    for (const handler of harness.listeners.get('session/event') ?? []) handler(session, event)
  }
  const revise = async (target, instruction) => callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { workspaceId: 'ws-revise-flow', target, instruction },
  })

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-revise-flow', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState('session-main')
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'flow baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Three targeted revisions: understanding, progress and the whole nextSteps list.
  let result = await revise({ field: 'understanding' }, '把总体判断改得更直白')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.progress, 40, 'understanding revision re-infers progress')
  assert.equal(result.json.observer.phase, '主要内容制作')
  assert.equal(result.json.observer.confidence, 'high')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding'])
  result = await revise({ field: 'progress' }, '把推测进度改为 60%')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.progress, 60)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'progress'])
  result = await revise({ field: 'nextSteps' }, '把接下来会看到什么改成可演示的视频初稿和可交付的使用说明')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.progress, 60, 'nextSteps revision re-infers and clears the metric override')
  assert.equal(result.json.observer.phase, '主要内容制作')
  assert.equal(result.json.observer.confidence, 'medium')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'nextSteps'])
  assert.equal(harness.llmCalls.length, 6)

  // A new conversation receives the revised briefing with the new intuitive labels.
  const beforeArm = baseline.observer.lastCheckedAt
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  mainSession.events.push({
    type: 'user/message',
    seq: 0,
    data: { id: 'u0', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } },
  })
  emit(mainSession, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  const armed = await waitFor(async () => {
    const current = await getState('session-new')
    return current.observer.handoffRecommended && current.observer.session.autoHandoffReady ? current : undefined
  }, 2_000, 'flow armed recommendation')
  assert.equal(armed.observer.handoffRecommended, true)
  // Wait for the no-change post-turn scan before changing files, so the only
  // later model call is the observation after the artifact change.
  await waitFor(async () => {
    const current = await getState('session-main')
    return current.observer.lastCheckedAt > beforeArm && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'flow no-change scan')
  assert.equal(harness.llmCalls.length, 6)

  const humanMessage = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]
  const decision = await preStep(
    { agent: newAgent, messages: [humanMessage], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanMessage] }),
  )
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages[1]
  assert.equal(injected.source.reason, 'pressure')
  const handoffText = injected.content[0].text
  assert.match(handoffText, /## 总体判断/)
  assert.match(handoffText, /## 接下来会看到什么/)
  assert.match(handoffText, /完成可演示的 30 秒视频初稿/)
  assert.match(handoffText, /整理一份可交付的使用说明/)
  assert.match(handoffText, /推测完成度：60%/)
  assert.match(handoffText, /观测者的把握：中/)
  assert.match(handoffText, /手动修订：快照中有 2 项由用户手动修订，优先于观测者推断。/)
  assert.match(handoffText, /用户希望更直白的理解说明/)
  assert.match(handoffText, /再按“接下来会看到什么”推进/)
  const nextSection = handoffText.split('## 接下来会看到什么')[1]?.split('\n\n')[0] ?? ''
  assert.ok(!nextSection.includes('补齐核心模块测试'), 'old next steps are replaced by the revision')
  assert.ok(!nextSection.includes('完善运行说明'), 'old next steps are replaced by the revision')
  assert.ok(!handoffText.includes('项目已经有 README'), 'overridden base understanding is not shown')
  assert.ok(!handoffText.includes(HUMAN_PROMPT_TEXT))
  assert.ok(!handoffText.includes('Recommended next steps'))
  assert.ok(!handoffText.includes('建议下一步'))
  assert.ok(!handoffText.includes('证据置信度'))
  assert.ok(!handoffText.includes('下一步产出'))
  assert.ok(!handoffText.includes('Next deliverables'))
  assert.ok(handoffText.length <= 5_000)
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injected })
  emit(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injected })
  assert.equal((await getState('session-new')).observer.handoffRecommended, false)

  // Observation #2 updates non-overridden base fields; the prompt's previous
  // notes use the revised effective snapshot and the new plain-language labels.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs2 = await waitFor(async () => {
    const current = await getState('session-main')
    return current.observer.observationCount >= 2 && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'flow observation 2')
  assert.equal(harness.llmCalls.length, 7)
  assert.equal(afterObs2.observer.phase, '联调测试', 'non-overridden phase follows the new base')
  assert.equal(afterObs2.observer.confidence, 'high')
  assert.equal(afterObs2.observer.understanding, '用户希望更直白的理解说明：项目已经有基础说明文件。')
  assert.equal(afterObs2.observer.progress, 58, 'metrics are observer-owned and keep updating with new observations')
  assert.deepEqual(afterObs2.observer.nextSteps.map(item => item.title), ['完成可演示的 30 秒视频初稿', '整理一份可交付的使用说明'])
  assert.deepEqual(afterObs2.observer.snapshotEdit.fields, ['understanding', 'nextSteps'], 'no metric overrides exist')
  const obs2Call = harness.llmCalls.at(-1)
  const obs2Prompt = obs2Call.messages[0].content[0].text
  assert.match(obs2Call.system, /接下来会看到什么/)
  assert.match(obs2Call.system, /少技术深度/)
  assert.match(obs2Call.system, /模型建议/)
  assert.match(obs2Call.system, /modelAdvice/)
  assert.match(obs2Call.system, /总体判断/)
  assert.match(obs2Call.system, /自动推断/)
  assert.match(obs2Prompt, /此前设想接下来会出现的成果/)
  assert.match(obs2Prompt, /观测者的把握：medium/)
  assert.match(obs2Prompt, /推测进度：60%/)
  assert.match(obs2Prompt, /此前的总体判断/)
  assert.match(obs2Prompt, /已经做出来的/)
  assert.match(obs2Prompt, /用户希望更直白的理解说明/)
  assert.match(obs2Prompt, /完成可演示的 30 秒视频初稿/)
  const previousDeliverables = obs2Prompt.split('此前设想接下来会出现的成果')[1]?.split('\n\n')[0] ?? ''
  assert.ok(!previousDeliverables.includes('补齐核心模块测试'), 'revised next deliverables replace the base in previous notes')
  assert.ok(!obs2Prompt.includes('项目已经有 README'), 'revised understanding replaces the base in previous notes')
  assert.ok(!obs2Prompt.includes(HUMAN_PROMPT_TEXT))
  const persistedAfterObs2 = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-revise-flow']
      return record?.observer?.progress === 58 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'flow persisted base after observation')
  assert.equal(persistedAfterObs2.observer.phase, '联调测试')
  assert.equal(persistedAfterObs2.observer.understanding, base2Understanding)
  assert.equal(persistedAfterObs2.snapshotOverrides.progress, undefined, 'metrics are never persisted as overrides')
  assert.equal(persistedAfterObs2.snapshotOverrides.understanding, '用户希望更直白的理解说明：项目已经有基础说明文件。')
  assert.deepEqual(Object.keys(persistedAfterObs2.snapshotOverrides), ['understanding', 'nextSteps'])

  // Revising a field back to the current base value removes its override.
  result = await revise({ field: 'understanding' }, '恢复为观测者本次的理解说明')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.understanding, base2Understanding)
  assert.equal(result.json.observer.progress, 58)
  assert.equal(result.json.observer.phase, '联调测试')
  assert.equal(result.json.observer.confidence, 'high')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['nextSteps'])
  assert.equal(harness.llmCalls.length, 9)
  const recomputeAfterRevert = harness.llmCalls[8].messages[0].content[0].text
  assert.match(recomputeAfterRevert, /重新推断进度|更新后的总体判断/)
  assert.ok(recomputeAfterRevert.includes(base2Understanding), 'recompute sees the reverted overall judgment')

  // Revising a field with no override to a value equal to the base changes nothing.
  const editedAtBeforeNoop = result.json.observer.snapshotEdit.editedAt
  result = await revise({ field: 'phase' }, '保持当前阶段不变')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.phase, '联调测试')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['nextSteps'])
  assert.equal(result.json.observer.snapshotEdit.editedAt, editedAtBeforeNoop, 'unchanged overrides keep snapshotEditedAt')
  assert.equal(harness.llmCalls.length, 10, 'phase is not a judgment field, so no recompute call runs')

  // Reset restores the latest base and clears the remaining overrides.
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-revise-flow', reset: true } })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.equal(result.json.observer.progress, 58)
  assert.equal(result.json.observer.understanding, base2Understanding)
  assert.deepEqual(result.json.observer.nextSteps.map(item => item.title), ['为 app.js 补充测试'])
  assert.equal(harness.llmCalls.length, 10)
  await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-revise-flow']
      return record?.snapshotEditedAt === null && Object.keys(record?.snapshotOverrides ?? {}).length === 0 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'flow persisted reset')
})

test('revision route validates targets, instructions and model output atomically', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-revise-errors', path: workspacePath, title: 'Revise Errors', sessionIds: ['session-main'] }
  const modelReplies = [
    OBSERVER_JSON,
    JSON.stringify({ value: [{ title: 'x', reason: 'r', files: ['invented.js'] }] }),
    JSON.stringify({ value: { title: 'x', reason: 'r', files: ['../outside.js', 'README.md'] } }),
    JSON.stringify({ value: 150 }),
    JSON.stringify({ value: { title: '', status: 'done', evidence: [] } }),
    JSON.stringify({ value: 'not-an-array' }),
    JSON.stringify({ value: 7 }),
    'not json at all',
    '{}',
    '',
    JSON.stringify({ value: '70%' }),
  ]
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies,
  })
  const session = makeSession('session-main', workspacePath)
  const agent = makeAgent(session)
  harness.sessions.set(session.id, session)
  harness.agents.set(agent.id, agent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  assert.ok(reviseRoute)
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  const postRevise = body => callRoute(reviseRoute, { method: 'POST', url: reviseUrl, body })

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-revise-errors', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'revision errors baseline')
  assert.equal(harness.llmCalls.length, 1)
  const before = await getState()
  const callsBefore = harness.llmCalls.length
  let expectedCalls = callsBefore
  const invariant = async (label) => {
    const current = await getState()
    assert.equal(current.observer.understanding, before.observer.understanding, label)
    assert.equal(current.observer.phase, before.observer.phase, label)
    assert.equal(current.observer.progress, before.observer.progress, label)
    assert.deepEqual(current.observer.milestones, before.observer.milestones, label)
    assert.deepEqual(current.observer.nextSteps, before.observer.nextSteps, label)
    assert.deepEqual(current.observer.keyFiles, before.observer.keyFiles, label)
    assert.deepEqual(current.observer.risks, before.observer.risks, label)
    assert.deepEqual(current.observer.snapshotEdit, before.observer.snapshotEdit, label)
    assert.equal(current.observer.observationCount, before.observer.observationCount, label)
    assert.equal(current.observer.lastObservedAt, before.observer.lastObservedAt, label)
    assert.equal(current.observer.lastCheckedAt, before.observer.lastCheckedAt, label)
    assert.equal(current.observer.fileCount, before.observer.fileCount, label)
    assert.equal(harness.llmCalls.length, expectedCalls, label)
  }

  // Model-output failures: each calls the revision model once and changes nothing.
  const modelFailures = [
    [{ field: 'nextSteps' }, '改成有文件依据的产出', 400, 'invalid-paths', 'invented.js'],
    [{ field: 'nextSteps', index: 0 }, '更新第 1 项接下来会看到的内容', 400, 'invalid-paths', '../outside.js'],
    [{ field: 'progress' }, '改为 150%', 400, 'invalid-snapshot', 'progress must be an integer between 0 and 100'],
    [{ field: 'milestones', index: 1 }, '更新第 2 个里程碑', 400, 'invalid-snapshot', 'milestones[1].title must be a non-empty string'],
    [{ field: 'keyFiles' }, '替换关键文件', 400, 'invalid-snapshot', 'keyFiles must be an array'],
    [{ field: 'risks', index: 0 }, '更新风险', 400, 'invalid-snapshot', 'risks[0] must be a string'],
    [{ field: 'phase' }, '更新阶段', 500, 'revision-failed', 'The revision model returned unparseable output.'],
    [{ field: 'phase' }, '更新阶段', 500, 'revision-failed', 'The revision model response is missing a value.'],
    [{ field: 'phase' }, '更新阶段', 500, 'revision-failed', undefined],
  ]
  for (const [target, instruction, status, code, message] of modelFailures) {
    expectedCalls += 1
    const result = await postRevise({ sessionId: 'session-main', target, instruction })
    assert.equal(result.status, status, `${target.field} ${code}`)
    assert.equal(result.json.ok, false)
    assert.equal(result.json.error.code, code, JSON.stringify(target))
    if (message !== undefined) assert.equal(result.json.error.message, message, JSON.stringify(target))
    else assert.ok(typeof result.json.error.message === 'string' && result.json.error.message.length > 0)
    await invariant(`after ${code} for ${target.field}`)
  }
  assert.equal(harness.llmCalls.length, callsBefore + 9)

  // Request-level failures never reach the model.
  const badRequests = [
    [{ sessionId: 'session-main', instruction: 'x' }, 'target must be an object.'],
    [{ sessionId: 'session-main', target: {}, instruction: 'x' }, 'target.field must be one of the editable snapshot fields.'],
    [{ sessionId: 'session-main', target: { field: 'unknown' }, instruction: 'x' }, 'target.field must be one of the editable snapshot fields.'],
    [{ sessionId: 'session-main', target: { field: 'progress', index: 0 }, instruction: 'x' }, 'target.index is not valid for progress.'],
    [{ sessionId: 'session-main', target: { field: 'nextSteps', index: -1 }, instruction: 'x' }, 'target.index must be a non-negative integer.'],
    [{ sessionId: 'session-main', target: { field: 'nextSteps', index: 1.5 }, instruction: 'x' }, 'target.index must be a non-negative integer.'],
    [{ sessionId: 'session-main', target: { field: 'nextSteps', index: '0' }, instruction: 'x' }, 'target.index must be a non-negative integer.'],
    [{ sessionId: 'session-main', target: { field: 'progress' } }, 'instruction is required.'],
    [{ sessionId: 'session-main', target: { field: 'progress' }, instruction: '   ' }, 'instruction is required.'],
    [{ sessionId: 'session-main', target: { field: 'progress' }, instruction: 5 }, 'instruction is required.'],
    [{ sessionId: 'session-main', target: { field: 'progress' }, instruction: 'x'.repeat(601) }, 'instruction must be at most 600 characters.'],
    [{ target: { field: 'progress' }, instruction: 'x' }, 'sessionId or workspaceId is required.'],
    [{ sessionId: 'session-main', target: 'progress', instruction: 'x' }, 'target must be an object.'],
  ]
  for (const [body, message] of badRequests) {
    const result = await postRevise(body)
    assert.equal(result.status, 400, JSON.stringify(body))
    assert.equal(result.json.error.code, 'bad-request', JSON.stringify(body))
    assert.equal(result.json.error.message, message, JSON.stringify(body))
  }
  for (const [body, code] of [
    [{ sessionId: 'nope', target: { field: 'progress' }, instruction: 'x' }, 'session-not-found'],
    [{ workspaceId: 'nope', target: { field: 'progress' }, instruction: 'x' }, 'workspace-not-found'],
  ]) {
    const result = await postRevise(body)
    assert.equal(result.status, 404, JSON.stringify(body))
    assert.equal(result.json.error.code, code)
  }

  // Out-of-range indexes are invalid-target and never reach the model.
  for (const target of [
    { field: 'nextSteps', index: 2 },
    { field: 'risks', index: 1 },
    { field: 'keyFiles', index: 2 },
    { field: 'milestones', index: 3 },
  ]) {
    const result = await postRevise({ sessionId: 'session-main', target, instruction: '更新选中项' })
    assert.equal(result.status, 400, JSON.stringify(target))
    assert.equal(result.json.error.code, 'invalid-target')
    assert.equal(result.json.error.message, `target.index is out of range for ${target.field}.`)
  }
  await invariant('after request errors')
  assert.equal(harness.llmCalls.length, callsBefore + 9)

  // Invalid JSON body is bad-request with no-store.
  const rawResponse = await reviseRoute.fetch(new Request(reviseUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  }))
  assert.equal(rawResponse.status, 400)
  assert.equal(rawResponse.headers.get('cache-control'), 'no-store')
  assert.equal((await rawResponse.json()).error.code, 'bad-request')

  // A 600-character instruction is accepted; numeric progress strings are tolerated.
  const instruction600 = `把推测进度改为 70%${'。'.repeat(600 - '把推测进度改为 70%'.length)}`
  assert.equal(instruction600.length, 600)
  expectedCalls += 1
  const success = await postRevise({ sessionId: 'session-main', target: { field: 'progress' }, instruction: instruction600 })
  assert.equal(success.status, 200)
  assert.equal(success.json.observer.progress, 70)
  assert.deepEqual(success.json.observer.snapshotEdit.fields, ['progress'])
  assert.equal(harness.llmCalls.length, expectedCalls)
  assert.equal(success.json.observer.observationCount, before.observer.observationCount)
  assert.equal(success.json.observer.lastObservedAt, before.observer.lastObservedAt)
  assert.equal(success.json.observer.artifactIndex, undefined)
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      return value.workspaces['ws-revise-errors']?.snapshotOverrides?.progress === 70 ? value.workspaces['ws-revise-errors'] : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted recovered revision')
  assert.equal(persisted.observer.progress, 35, 'observer base stays untouched')

  // Before a baseline exists, revision is rejected with no-observation-yet and no model call.
  const lateRoot = await makeTempRoot(t)
  const lateWorkspacePath = path.join(lateRoot, 'workspace')
  await mkdir(lateWorkspacePath, { recursive: true })
  await writeWorkspaceFiles(lateWorkspacePath)
  const lateWorkspace = { id: 'ws-revise-late', path: lateWorkspacePath, title: 'Revise Late', sessionIds: ['session-late'] }
  const lateHarness = makeFakeCtx({
    stateDir: path.join(lateRoot, 'dsh-home', 'state', 'project-observer'),
    workspace: lateWorkspace,
    modelReplies: [OBSERVER_JSON],
  })
  const lateSession = makeSession('session-late', lateWorkspacePath)
  lateHarness.sessions.set(lateSession.id, lateSession)
  lateHarness.agents.set(lateSession.id, makeAgent(lateSession))
  await applyPlugin(lateHarness, { scanIntervalMs: 60_000, language: 'zh' })
  t.after(async () => { await lateHarness.dispose() })
  const lateResult = await callRoute(lateHarness.routes.get('/api/project-observer.revise'), {
    method: 'POST',
    url: 'http://127.0.0.1/api/project-observer.revise',
    body: { sessionId: 'session-late', target: { field: 'progress' }, instruction: '改为 60%' },
  })
  assert.equal(lateResult.status, 409)
  assert.equal(lateResult.json.error.code, 'no-observation-yet')
  assert.equal(lateHarness.llmCalls.length, 0)
})

test('revision applies to fresh state after a concurrent observation and rejects an invalidated item index', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-revise-race', path: workspacePath, title: 'Revise Race', sessionIds: ['session-main'] }
  let releaseA
  const gateA = new Promise(resolve => { releaseA = resolve })
  let releaseB
  const gateB = new Promise(resolve => { releaseB = resolve })
  const observerEmptySteps = JSON.stringify({
    understanding: '收尾阶段：主要产出已完成，后续成果清单暂时为空。',
    phase: '收尾',
    progress: 90,
    confidence: 'high',
    milestones: [{ title: '交付物已完成', status: 'done', evidence: ['README.md'] }],
    nextSteps: [],
    keyFiles: [{ path: 'README.md', why: '交付说明' }, { path: 'docs/guide.md', why: '使用指南' }],
    risks: ['待最终确认'],
    handoff: '收尾阶段，推测进度 90%。',
    changeSummary: '完成文档与指南。',
  })
  const itemReply = JSON.stringify({
    value: { title: '更新后的后续成果', reason: '用户可以看到结果。', files: ['README.md'] },
  })
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      { text: JSON.stringify({ value: 91 }), wait: gateA },
      OBSERVER_JSON_2,
      { text: itemReply, wait: gateB },
      observerEmptySteps,
    ],
  })
  const session = makeSession('session-main', workspacePath)
  const agent = makeAgent(session)
  harness.sessions.set(session.id, session)
  harness.agents.set(agent.id, agent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-revise-race', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'race baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Revision A starts from base progress 35; observation #2 commits base 58
  // while the revision model call is still in flight.
  const revisionA = callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target: { field: 'progress' }, instruction: '把推测进度改为 91%' },
  })
  await waitFor(async () => harness.llmCalls.length === 2, 2_000, 'revision A model call')
  assert.ok(harness.llmCalls[1].messages[0].content[0].text.includes('35'), 'revision prompt was built from the pre-observation value')
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  let result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs2 = await waitFor(async () => {
    const current = await getState()
    return current.observer.observationCount >= 2 && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'race observation 2')
  assert.equal(afterObs2.observer.progress, 58)
  assert.equal(afterObs2.observer.phase, '联调测试')
  releaseA()
  result = await revisionA
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.progress, 91, 'revision applies to the fresh base instead of overwriting the observation')
  assert.equal(result.json.observer.phase, '联调测试', 'concurrent observation base update is preserved')
  assert.equal(result.json.observer.observationCount, 2)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['progress'])
  assert.equal(harness.llmCalls.length, 3)
  const persistedAfterA = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-revise-race']
      return record?.observer?.progress === 58 && record?.snapshotOverrides?.progress === 91 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'race persisted revision A')
  assert.equal(persistedAfterA.snapshotOverrides.progress, 91)

  // Revision B targets nextSteps item 0, which exists before observation #3 but
  // is gone afterwards (the fresh base has no next steps).
  const revisionB = callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target: { field: 'nextSteps', index: 0 }, instruction: '更新这一条接下来会看到的内容' },
  })
  await waitFor(async () => harness.llmCalls.length === 4, 2_000, 'revision B model call')
  assert.ok(harness.llmCalls[3].messages[0].content[0].text.includes('为 app.js 补充测试'), 'revision prompt used the item that existed when the call started')
  await writeDeltaFiles(workspacePath, { app: false, docs: true, readme: 'update' })
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs3 = await waitFor(async () => {
    const current = await getState()
    return current.observer.observationCount >= 3 && current.observer.status === 'idle' ? current : undefined
  }, 5_000, 'race observation 3')
  assert.deepEqual(afterObs3.observer.nextSteps, [])
  assert.equal(afterObs3.observer.progress, 91, 'existing progress override survives the concurrent observation')
  assert.equal(afterObs3.observer.phase, '收尾')
  releaseB()
  result = await revisionB
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-target')
  assert.equal(result.json.error.message, 'target.index is out of range for nextSteps.')
  const afterRejectedB = await getState()
  assert.deepEqual(afterRejectedB.observer.nextSteps, [])
  assert.equal(afterRejectedB.observer.progress, 91)
  assert.deepEqual(afterRejectedB.observer.snapshotEdit.fields, ['progress'], 'a rejected revision writes no override')
  assert.equal(harness.llmCalls.length, 5)
  const persistedAfterB = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-revise-race']
      return record?.observer?.progress === 90 && record?.snapshotOverrides?.progress === 91 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'race persisted state after rejected revision')
  assert.deepEqual(persistedAfterB.snapshotOverrides, { progress: 91 })
  assert.deepEqual(persistedAfterB.observer.nextSteps, [])
  assert.equal(persistedAfterB.observer.phase, '收尾')
})

test('modelAdvice is normalized, grounded, and defaults to [] for older state', () => {
  const index = { 'README.md': {}, 'src/index.js': {} }
  const options = { index, workspacePath: '/tmp/ws' }
  // Canonical editable-field order appends modelAdvice after changeSummary.
  assert.equal(EDITABLE_SNAPSHOT_FIELDS.at(-1), 'modelAdvice')
  assert.deepEqual([...EDITABLE_SNAPSHOT_FIELDS].slice(-2), ['changeSummary', 'modelAdvice'])

  const emptyFields = snapshotFieldsOf({ understanding: 'U' })
  assert.deepEqual(emptyFields.modelAdvice, [])
  assert.deepEqual(mergeSnapshot({ understanding: 'U' }, {}).modelAdvice, [])
  assert.deepEqual(emptyObservation().modelAdvice, [])

  // Strict snapshot normalization trims, grounds files, and preserves shape.
  const rawAdvice = [{ title: '  先补测试入口  ', detail: '  在 src/index.js 旁增加测试入口  ', files: ['./README.md', 'SRC/INDEX.JS:3'] }]
  const normalized = normalizeSnapshotForEdit({ modelAdvice: rawAdvice }, options)
  assert.deepEqual(normalized.modelAdvice, [
    { title: '先补测试入口', detail: '在 src/index.js 旁增加测试入口', files: ['README.md', 'src/index.js'] },
  ])

  const invalidCases = [
    [{ modelAdvice: 'nope' }, 'modelAdvice must be an array'],
    [{ modelAdvice: [null] }, 'modelAdvice[0] must be an object'],
    [{ modelAdvice: [{ title: '', files: [] }] }, 'modelAdvice[0].title must be a non-empty string'],
    [{ modelAdvice: [{ title: 'x'.repeat(121), files: [] }] }, 'modelAdvice[0].title must be at most 120 characters'],
    [{ modelAdvice: [{ title: 'x', detail: 'y'.repeat(601), files: [] }] }, 'modelAdvice[0].detail must be at most 600 characters'],
    [{ modelAdvice: [{ title: 'x', detail: 5, files: [] }] }, 'modelAdvice[0].detail must be a string'],
    [{ modelAdvice: [{ title: 'x', files: 'README.md' }] }, 'modelAdvice[0].files must be an array'],
    [{ modelAdvice: [{ title: 'x', files: ['README.md', 'src/index.js', 'README.md', 'src/index.js', 'README.md'] }] }, 'modelAdvice[0].files allows at most 4 paths'],
    [{ modelAdvice: Array.from({ length: 7 }, (_, i) => ({ title: `t${i}`, files: [] })) }, 'modelAdvice allows at most 6 items'],
  ]
  for (const [input, detail] of invalidCases) {
    assert.throws(
      () => normalizeSnapshotForEdit(input, options),
      error => error.code === 'invalid-snapshot' && error.detail === detail,
      detail,
    )
  }
  assert.throws(
    () => normalizeSnapshotForEdit({ modelAdvice: [{ title: 'x', files: ['invented.js'] }] }, options),
    error => error.code === 'invalid-paths' && error.detail === 'invented.js',
  )
  // Duplicate files are deduped after grounding.
  assert.deepEqual(
    normalizeSnapshotForEdit({ modelAdvice: [{ title: 'x', files: ['./README.md', 'README.md'] }] }, options).modelAdvice[0].files,
    ['README.md'],
  )

  // Override merge, equality removal and path pruning follow the other fields.
  const advice = [{ title: '先补测试入口', detail: '在 src/index.js 旁增加测试入口', files: ['README.md', 'src/index.js'] }]
  const base = { ...snapshotFieldsOf({ understanding: 'U', phase: 'P', progress: 35, confidence: 'medium' }) }
  const withBaseAdvice = {
    ...base,
    modelAdvice: [{ title: '观测者建议', detail: '旧说明', files: ['README.md'] }],
  }
  assert.deepEqual(mergeSnapshot(withBaseAdvice, { modelAdvice: advice }).modelAdvice, advice)
  assert.deepEqual(
    setSnapshotOverrideField({ base: withBaseAdvice, currentOverrides: { modelAdvice: advice }, field: 'modelAdvice', value: withBaseAdvice.modelAdvice }),
    {},
  )
  assert.deepEqual(
    setSnapshotOverrideField({ base: withBaseAdvice, currentOverrides: { progress: 60 }, field: 'modelAdvice', value: advice }),
    { progress: 60, modelAdvice: advice },
  )
  assert.deepEqual(
    pruneOverrides(
      { modelAdvice: [{ title: '用户建议', detail: 'd', files: ['README.md', 'src/deleted.js'] }] },
      { base: withBaseAdvice, ...options },
    ),
    { modelAdvice: [{ title: '用户建议', detail: 'd', files: ['README.md'] }] },
  )
  assert.deepEqual(
    pruneOverrides(
      { modelAdvice: [{ title: '用户建议', detail: 'd', files: ['src/deleted.js'] }] },
      { base: withBaseAdvice, ...options },
    ),
    {},
    'a modelAdvice override emptied by deletion drops while the base has files',
  )
  assert.deepEqual(
    pruneOverrides({ modelAdvice: [{ title: '用户建议', detail: 'd', files: [] }] }, { base: withBaseAdvice, ...options }),
    { modelAdvice: [{ title: '用户建议', detail: 'd', files: [] }] },
    'a deliberate empty modelAdvice override survives',
  )

  // Persisted overrides and edit-start snapshots sanitize modelAdvice leniently.
  assert.deepEqual(
    sanitizeSnapshotOverrides({ modelAdvice: [{ title: '旧建议', files: ['README.md'] }], bogus: 1 }),
    { modelAdvice: [{ title: '旧建议', detail: '', files: ['README.md'] }] },
  )
  assert.deepEqual(
    normalizeOriginalSnapshot({ modelAdvice: [{ title: '旧建议', files: ['README.md'] }] }),
    { modelAdvice: [{ title: '旧建议', detail: '', files: ['README.md'] }] },
  )

  // Observation normalization grounds and caps modelAdvice, and falls back to
  // previous notes only when the model omits the field.
  const knownPaths = new Set(Object.keys(index))
  const parsed = parseObserverResponse(JSON.stringify({
    understanding: '已经做好了首页',
    modelAdvice: [
      { title: '补测试', detail: '加测试入口', files: ['README.md', 'invented.js'] },
      { title: '', detail: 'skip', files: [] },
      { title: '看入口', description: '检查入口', files: ['src/index.js:3'] },
    ],
  }), null, { knownPaths, workspacePath: '/tmp/ws' })
  assert.deepEqual(parsed.observation.modelAdvice, [
    { title: '补测试', detail: '加测试入口', files: ['README.md'] },
    { title: '看入口', detail: '检查入口', files: ['src/index.js'] },
  ])
  const previous = parsed.observation
  assert.deepEqual(
    parseObserverResponse(JSON.stringify({ understanding: '更新' }), previous, { knownPaths, workspacePath: '/tmp/ws' }).observation.modelAdvice,
    parsed.observation.modelAdvice,
    'missing modelAdvice falls back to previous notes',
  )
  assert.deepEqual(
    parseObserverResponse(JSON.stringify({ understanding: '更新', modelAdvice: [] }), previous, { knownPaths, workspacePath: '/tmp/ws' }).observation.modelAdvice,
    [],
    'an explicit empty array clears previous model advice',
  )
  assert.deepEqual(
    parseObserverResponse('只有叙述，没有 JSON。', previous, { knownPaths, workspacePath: '/tmp/ws' }).observation.modelAdvice,
    parsed.observation.modelAdvice,
    'prose fallback keeps previous model advice',
  )
  const withoutAdvice = { ...previous }
  delete withoutAdvice.modelAdvice
  assert.deepEqual(
    parseObserverResponse(JSON.stringify({ understanding: '更新' }), withoutAdvice, { knownPaths, workspacePath: '/tmp/ws' }).observation.modelAdvice,
    [],
    'previous notes without modelAdvice default to []',
  )
  const many = parseObserverResponse(JSON.stringify({
    understanding: 'x',
    modelAdvice: Array.from({ length: 8 }, (_, i) => ({
      title: `建议 ${i}`,
      detail: 'd'.repeat(700),
      files: ['README.md', 'src/index.js', 'README.md'],
    })),
  }), null, { knownPaths, workspacePath: '/tmp/ws' })
  assert.equal(many.observation.modelAdvice.length, 6)
  assert.equal(many.observation.modelAdvice[0].detail.length, 600)
  assert.deepEqual(many.observation.modelAdvice[0].files, ['README.md', 'src/index.js'])
})

test('modelAdvice direct save, whole/item revision, prompt boundary, handoff and next observation', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = {
    id: 'ws-advice',
    path: workspacePath,
    title: 'Advice Demo',
    sessionIds: ['session-main', 'session-new', 'session-scope-hidden'],
  }
  const observerAdvice = [{
    title: '观测者新建议：补 app.js 测试入口',
    detail: '在 src/app.js 旁补测试并接入运行脚本',
    files: ['src/app.js'],
  }]
  const observerJson2Advice = JSON.stringify({ ...JSON.parse(OBSERVER_JSON_2), modelAdvice: observerAdvice })
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: 55 }),
      JSON.stringify({
        value: [
          { title: '先补可运行的演示流程', detail: '在 src/index.js 增加可运行入口，并补一条冒烟测试', files: ['src/index.js', 'README.md'] },
          { title: '检查构建产物', detail: '确认构建输出落在 dist/ 且可离线打开', files: ['package.json'] },
        ],
      }),
      JSON.stringify({
        value: { title: '检查构建产物', detail: '确认构建输出可离线打开，并记录启动命令', files: ['./package.json'] },
      }),
      JSON.stringify({ value: { title: '坏建议', detail: 'x', files: ['invented.js'] } }),
      JSON.stringify({ value: [{ title: '', detail: 'x', files: [] }] }),
      observerJson2Advice,
    ],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(mainAgent.id, mainAgent)
  harness.agents.set(newAgent.id, newAgent)
  mainSession.events.push({
    type: 'user/message',
    seq: 0,
    data: { id: 'u0', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } },
  })
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  const emit = (session, event) => {
    for (const handler of harness.listeners.get('session/event') ?? []) handler(session, event)
  }
  const revise = async (target, instruction) => callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { workspaceId: 'ws-advice', target, instruction },
  })

  await callRoute(scopeRoute, {
    method: 'POST',
    url: 'http://127.0.0.1/api/project-observer.scope',
    body: { workspaceId: 'ws-advice', excludedSessionIds: ['session-scope-hidden'] },
  })
  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-advice', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'advice baseline')
  assert.equal(harness.llmCalls.length, 1)
  assert.deepEqual(baseline.observer.modelAdvice, [], 'baseline without model output advice defaults to []')

  // Direct full-snapshot save accepts modelAdvice and grounds its files.
  const original = editableFromState(baseline)
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      sessionId: 'session-main',
      snapshot: {
        ...structuredClone(original),
        modelAdvice: [{ title: '直接写入的技术建议', detail: '在 src/index.js 增加入口', files: ['./README.md'] }],
      },
      original,
    },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.modelAdvice, [
    { title: '直接写入的技术建议', detail: '在 src/index.js 增加入口', files: ['README.md'] },
  ])
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['modelAdvice'])
  const persistedBaseAdvice = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-advice']
      return record?.snapshotOverrides?.modelAdvice ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted direct modelAdvice save')
  assert.deepEqual(persistedBaseAdvice.observer.modelAdvice, [], 'observer base modelAdvice stays untouched')
  assert.equal(harness.llmCalls.length, 1)

  // A non-target revision never receives the stored modelAdvice content.
  result = await revise({ field: 'progress' }, '把推测进度改为 55%')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.progress, 55)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['progress', 'modelAdvice'])
  assert.deepEqual(result.json.observer.modelAdvice, [
    { title: '直接写入的技术建议', detail: '在 src/index.js 增加入口', files: ['README.md'] },
  ], 'modelAdvice override is preserved by a non-target revision')
  assert.equal(harness.llmCalls.length, 2)
  const progressPrompt = harness.llmCalls.at(-1).messages[0].content[0].text
  assert.ok(!progressPrompt.includes('直接写入的技术建议'), 'modelAdvice is not leaked into a non-target revision prompt')
  assert.ok(!progressPrompt.includes('在 src/index.js 增加入口'))
  assert.ok(!progressPrompt.includes('README.md'), 'scalar target gets no path index')
  assert.ok(progressPrompt.includes('35'))
  assert.ok(!progressPrompt.includes('session-scope-hidden'))

  // Whole-section modelAdvice revision: path index + technical-layer hint,
  // selected field only, technical detail welcome.
  const wholeInstruction = '把模型建议改成更具体的技术路径'
  result = await revise({ field: 'modelAdvice' }, wholeInstruction)
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.modelAdvice, [
    { title: '先补可运行的演示流程', detail: '在 src/index.js 增加可运行入口，并补一条冒烟测试', files: ['src/index.js', 'README.md'] },
    { title: '检查构建产物', detail: '确认构建输出落在 dist/ 且可离线打开', files: ['package.json'] },
  ])
  assert.equal(result.json.observer.progress, 55, 'earlier revision survives')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['progress', 'modelAdvice'])
  assert.equal(harness.llmCalls.length, 3)
  const wholePrompt = harness.llmCalls.at(-1).messages[0].content[0].text
  assert.match(wholePrompt, /修订位置：模型建议（整节）/)
  assert.ok(wholePrompt.includes('直接写入的技术建议'), 'current modelAdvice is included')
  assert.ok(wholePrompt.includes(wholeInstruction))
  assert.ok(wholePrompt.includes('模型建议是专业层'), 'modelAdvice revision keeps the technical layer')
  assert.ok(wholePrompt.includes('src/env.ts'), 'modelAdvice is path-bearing and receives the path index')
  assert.ok(!wholePrompt.includes('项目已经有 README'), 'other snapshot fields are not sent')
  assert.ok(!wholePrompt.includes('补齐核心模块测试'))
  assert.ok(!wholePrompt.includes('尚未看到测试文件'))
  assert.ok(!wholePrompt.includes('当前处于核心实现阶段'))
  assert.ok(!wholePrompt.includes('This project builds a small widget'), 'file contents are never sent')
  assert.ok(!wholePrompt.includes(HUMAN_PROMPT_TEXT))
  assert.ok(!wholePrompt.includes('session-scope-hidden'))

  // Item-level modelAdvice revision sends only that item and replaces it in the
  // fresh effective array while keeping sibling items.
  const itemInstruction = '把第 2 条模型建议写得更具体'
  result = await revise({ field: 'modelAdvice', index: 1 }, itemInstruction)
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.modelAdvice, [
    { title: '先补可运行的演示流程', detail: '在 src/index.js 增加可运行入口，并补一条冒烟测试', files: ['src/index.js', 'README.md'] },
    { title: '检查构建产物', detail: '确认构建输出可离线打开，并记录启动命令', files: ['package.json'] },
  ])
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['progress', 'modelAdvice'])
  assert.equal(harness.llmCalls.length, 4)
  const itemPrompt = harness.llmCalls.at(-1).messages[0].content[0].text
  assert.match(itemPrompt, /修订位置：模型建议（第 2 项）/)
  assert.ok(itemPrompt.includes('检查构建产物'), 'selected modelAdvice item is included')
  assert.ok(itemPrompt.includes(itemInstruction))
  assert.ok(itemPrompt.includes('模型建议是专业层'))
  assert.ok(itemPrompt.includes('src/env.ts'), 'item target still receives the path index')
  assert.ok(!itemPrompt.includes('先补可运行的演示流程'), 'sibling modelAdvice items are not sent')
  assert.ok(!itemPrompt.includes('项目已经有 README'))
  assert.ok(!itemPrompt.includes('This project builds a small widget'))
  assert.ok(!itemPrompt.includes(HUMAN_PROMPT_TEXT))
  assert.ok(!itemPrompt.includes('session-scope-hidden'))

  // Invalid model output for modelAdvice is atomic.
  result = await revise({ field: 'modelAdvice', index: 0 }, '把第 1 条改成引用缺失文件')
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-paths')
  assert.equal(result.json.error.message, 'invented.js')
  let current = await getState()
  assert.equal(current.observer.modelAdvice[0].title, '先补可运行的演示流程')
  assert.equal(current.observer.observationCount, 1)
  assert.equal(harness.llmCalls.length, 5)
  result = await revise({ field: 'modelAdvice' }, '重新整理模型建议')
  assert.equal(result.status, 400)
  assert.equal(result.json.error.code, 'invalid-snapshot')
  assert.equal(result.json.error.message, 'modelAdvice[0].title must be a non-empty string')
  current = await getState()
  assert.equal(current.observer.modelAdvice[1].detail, '确认构建输出可离线打开，并记录启动命令')
  assert.equal(current.observer.observationCount, 1)
  assert.equal(harness.llmCalls.length, 6)

  // Handoff includes the revised visual next outcomes, the model suggestions
  // section, the plain confidence wording and the manual-edit note.
  const beforeArm = (await getState()).observer.lastCheckedAt
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  emit(mainSession, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  const armed = await waitFor(async () => {
    const current = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-new' })).json
    return current.observer.handoffRecommended && current.observer.session?.autoHandoffReady ? current : undefined
  }, 2_000, 'advice armed recommendation')
  assert.equal(armed.observer.handoffRecommended, true)
  await waitFor(async () => {
    const current = await getState()
    return current.observer.lastCheckedAt > beforeArm && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'advice no-change scan')
  assert.equal(harness.llmCalls.length, 6)
  const humanMessage = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]
  const decision = await preStep(
    { agent: newAgent, messages: [humanMessage], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanMessage] }),
  )
  assert.equal(decision.messages.length, 2)
  const injected = decision.messages[1]
  assert.equal(injected.source.reason, 'pressure')
  const handoffText = injected.content[0].text
  assert.match(handoffText, /## 接下来会看到什么/)
  assert.match(handoffText, /## 模型建议/)
  assert.match(handoffText, /- 先补可运行的演示流程 — 在 src\/index\.js 增加可运行入口，并补一条冒烟测试（相关文件：src\/index\.js、README\.md）/)
  assert.match(handoffText, /- 检查构建产物 — 确认构建输出可离线打开，并记录启动命令（相关文件：package\.json）/)
  assert.match(handoffText, /补齐核心模块测试/)
  assert.match(handoffText, /推测完成度：55%/)
  assert.match(handoffText, /观测者的把握：中/)
  assert.match(handoffText, /手动修订：快照中有 2 项由用户手动修订，优先于观测者推断。/)
  assert.match(handoffText, /按“模型建议”落实技术细节/)
  assert.ok(handoffText.indexOf('## 接下来会看到什么') < handoffText.indexOf('## 模型建议'))
  assert.ok(handoffText.indexOf('## 模型建议') < handoffText.indexOf('## 关键文件（优先核对）'))
  assert.ok(handoffText.indexOf('## 关键文件（优先核对）') < handoffText.indexOf('## 风险与待确认'))
  assert.ok(!handoffText.includes('下一步产出'))
  assert.ok(!handoffText.includes(HUMAN_PROMPT_TEXT))
  assert.ok(handoffText.length <= 5_000)
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: injected })
  emit(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: injected })
  assert.equal((await getState()).observer.handoffRecommended, false)

  // Observation #2: the next observation prompt sees the revised modelAdvice
  // in previous notes; the override persists while the base gets fresh advice.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs2 = await waitFor(async () => {
    const state = await getState()
    return state.observer.observationCount >= 2 && state.observer.status === 'idle' ? state : undefined
  }, 5_000, 'advice observation 2')
  assert.equal(harness.llmCalls.length, 7)
  assert.equal(afterObs2.observer.phase, '联调测试')
  assert.equal(afterObs2.observer.progress, 55, 'progress override survives')
  assert.deepEqual(afterObs2.observer.modelAdvice.map(item => item.title), ['先补可运行的演示流程', '检查构建产物'], 'modelAdvice override survives the observation')
  assert.equal(afterObs2.observer.modelAdvice[1].detail, '确认构建输出可离线打开，并记录启动命令')
  assert.deepEqual(afterObs2.observer.snapshotEdit.fields, ['progress', 'modelAdvice'])
  const obs2Call = harness.llmCalls.at(-1)
  const obs2Prompt = obs2Call.messages[0].content[0].text
  assert.match(obs2Call.system, /模型建议/)
  assert.match(obs2Call.system, /接下来会看到什么/)
  assert.match(obs2Prompt, /此前的模型建议/)
  assert.match(obs2Prompt, /先补可运行的演示流程/)
  assert.match(obs2Prompt, /检查构建产物/)
  assert.match(obs2Prompt, /记录启动命令/)
  assert.match(obs2Prompt, /接下来会看到什么/)
  assert.match(obs2Prompt, /此前的总体判断/)
  assert.match(obs2Prompt, /已经做出来的/)
  assert.match(obs2Prompt, /观测者的把握：medium/)
  assert.match(obs2Prompt, /推测进度：55%/)
  assert.match(obs2Prompt, /modelAdvice/)
  assert.ok(!obs2Prompt.includes('下一步产出'))
  assert.ok(!obs2Prompt.includes(HUMAN_PROMPT_TEXT))
  const persistedAfterObs2 = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-advice']
      return record?.observer?.progress === 58 && record?.observer?.modelAdvice?.[0]?.title === observerAdvice[0].title ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'advice persisted base after observation')
  assert.deepEqual(persistedAfterObs2.observer.modelAdvice, observerAdvice, 'base holds the fresh observer advice')
  assert.deepEqual(persistedAfterObs2.snapshotOverrides.modelAdvice.map(item => item.title), ['先补可运行的演示流程', '检查构建产物'])
  assert.equal(persistedAfterObs2.snapshotOverrides.progress, 55)

  // Reset clears overrides and exposes the fresh observer modelAdvice.
  result = await callRoute(snapshotRoute, { method: 'POST', url: snapshotUrl, body: { workspaceId: 'ws-advice', reset: true } })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit, { edited: false, editedAt: null, fields: [] })
  assert.equal(result.json.observer.progress, 58)
  assert.deepEqual(result.json.observer.modelAdvice, observerAdvice)
  assert.equal(harness.llmCalls.length, 7)
  await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-advice']
      return record?.snapshotEditedAt === null && Object.keys(record?.snapshotOverrides ?? {}).length === 0 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'advice persisted reset')
})

test('recompute helpers tolerate metric output and keep the re-inference prompt bounded', () => {
  const effective = {
    understanding: '总体判断：已经做出可以播放的开场动画，还在早期。',
    phase: '核心实现',
    progress: 35,
    confidence: 'medium',
    milestones: [{ title: '已经可以播放的开场动画', status: 'done', evidence: ['docs/secret-note.md'] }],
    nextSteps: [{ title: '一段可以直接播放的 30 秒开场短片', reason: 'r', files: ['README.md'] }],
    risks: ['配音风格还没确定'],
    keyFiles: [{ path: 'docs/secret-note.md', why: 'KEYFILE_WHY_SENTINEL' }],
    handoff: 'HANDOFF_SENTINEL',
    changeSummary: 'CHANGE_SUMMARY_SENTINEL',
    modelAdvice: [{ title: 'MODEL_ADVICE_SENTINEL', detail: '详细', files: ['docs/secret-note.md'] }],
    generatedAt: 1,
    model: null,
  }
  const workspace = { title: 'Demo', path: '/tmp/workspace' }
  const zh = buildRecomputePrompt({ workspace, effective, instruction: '把总体判断改成更早期', language: 'zh' })
  assert.match(zh.system, /重新推断/)
  assert.match(zh.system, /看不到任何文件/)
  assert.match(zh.system, /只输出一个合法 JSON/)
  assert.match(zh.user, /【更新后的总体判断】/)
  assert.ok(zh.user.includes('已经做出可以播放的开场动画'))
  assert.match(zh.user, /【已经做出来的】/)
  assert.ok(zh.user.includes('[done] 已经可以播放的开场动画'))
  assert.match(zh.user, /【接下来会看到什么】/)
  assert.ok(zh.user.includes('一段可以直接播放的 30 秒开场短片'))
  assert.match(zh.user, /【还需要留意】/)
  assert.ok(zh.user.includes('配音风格还没确定'))
  assert.match(zh.user, /【当前推断】/)
  assert.ok(zh.user.includes('推测进度：35%'))
  assert.ok(zh.user.includes('当前阶段：核心实现'))
  assert.ok(zh.user.includes('观测者有多确定：medium'))
  assert.ok(zh.user.includes('把总体判断改成更早期'))
  for (const hidden of [
    'KEYFILE_WHY_SENTINEL',
    'HANDOFF_SENTINEL',
    'CHANGE_SUMMARY_SENTINEL',
    'MODEL_ADVICE_SENTINEL',
    'docs/secret-note.md',
    'README.md',
  ]) {
    assert.ok(!zh.user.includes(hidden), `recompute prompt leaked ${hidden}`)
  }
  const en = buildRecomputePrompt({ workspace, effective, instruction: 'make it earlier', language: 'en' })
  assert.match(en.system, /You never inspect files/)
  assert.match(en.system, /JSON/)
  assert.match(en.user, /\[Updated overall judgment\]/)
  assert.match(en.user, /\[Already made\]/)
  assert.match(en.user, /\[What you'll see next\]/)
  assert.match(en.user, /\[Things to watch\]/)
  assert.match(en.user, /\[Current estimate\]/)
  assert.ok(en.user.includes('Estimated progress: 35%'))
  assert.ok(en.user.includes('How sure the observer is: medium'))
  assert.ok(!en.user.includes('KEYFILE_WHY_SENTINEL'))
  assert.ok(!en.user.includes('docs/secret-note.md'))
  // Empty judgment sections render gracefully.
  const bare = buildRecomputePrompt({
    workspace,
    effective: { progress: null, phase: '', confidence: null },
    instruction: 'x',
    language: 'zh',
  })
  assert.ok(bare.user.includes('（暂无）'))
  assert.ok(bare.user.includes('推测进度：未知'))
  assert.ok(bare.user.includes('当前阶段：未知'))
  assert.ok(bare.user.includes('观测者有多确定：未知'))

  // Tolerance validation.
  assert.deepEqual(parseRecomputeResponse('{"progress": 42, "phase": "主要内容制作", "confidence": "medium"}'), { progress: 42, phase: '主要内容制作', confidence: 'medium' })
  assert.deepEqual(parseRecomputeResponse('{"progress": "48%", "phase": " 收尾打磨 ", "confidence": "High"}'), { progress: 48, phase: '收尾打磨', confidence: 'high' })
  assert.deepEqual(parseRecomputeResponse('```json\n{"confidence": "中置信度", "progress": null}\n```'), { progress: null, confidence: 'medium' })
  assert.deepEqual(parseRecomputeResponse('Here: {"phase": "构思与需求"} done'), { phase: '构思与需求' })
  assert.deepEqual(parseRecomputeResponse('{"progress": 150}'), { progress: 100 })
  assert.deepEqual(parseRecomputeResponse('{"progress": -3}'), { progress: 0 })
  assert.deepEqual(parseRecomputeResponse('{"confidence": "unknown"}'), { confidence: null })
  for (const bad of ['', 'not json', '{}', '{"progress": "abc"}', '{"progress": true}', '{"phase": 5}', '{"phase": "  "}', '{"confidence": "banana"}', '{"confidence": 3}']) {
    assert.throws(
      () => parseRecomputeResponse(bad),
      error => error instanceof RevisionError && error.code === 'revision-failed' && error.status === 500,
      JSON.stringify(bad),
    )
  }

  // Applying recomputed metrics updates the base and drops metric overrides.
  const base = {
    ...effective,
    phase: '旧阶段',
    progress: 99,
    confidence: 'low',
    generatedAt: 5,
    model: { provider: 'p', model: 'm' },
  }
  const applied = applyRecomputedMetrics({
    base,
    currentOverrides: { understanding: '用户修订', progress: 99, phase: '旧阶段', confidence: 'low', keyFiles: [{ path: 'README.md', why: 'w' }] },
    effective: { ...effective, understanding: '用户修订', progress: 99, phase: '旧阶段', confidence: 'low' },
    metrics: { progress: 20, phase: '构思与需求', confidence: 'high' },
  })
  assert.equal(applied.base.progress, 20)
  assert.equal(applied.base.phase, '构思与需求')
  assert.equal(applied.base.confidence, 'high')
  assert.equal(applied.base.understanding, effective.understanding, 'non-metric base fields stay untouched')
  assert.deepEqual(applied.overrides, {
    understanding: '用户修订',
    keyFiles: [{ path: 'README.md', why: 'w' }],
  }, 'metric overrides are cleared and other overrides preserved')
  // Missing metrics keep the current effective values (including stale overrides).
  const kept = applyRecomputedMetrics({
    base,
    currentOverrides: { progress: 99 },
    effective: { ...effective, progress: 99, phase: '核心实现', confidence: 'medium' },
    metrics: { phase: '收尾打磨' },
  })
  assert.equal(kept.base.progress, 99, 'missing progress keeps the current effective progress')
  assert.equal(kept.base.phase, '收尾打磨')
  assert.equal(kept.base.confidence, 'medium')
  assert.deepEqual(kept.overrides, {}, 'the stale progress override is still cleared')
  assert.deepEqual([...RECOMPUTE_REVISION_FIELDS], ['understanding', 'milestones', 'nextSteps', 'risks'])
})

test('metric re-inference runs only for judgment/outcome revisions', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-no-recompute', path: workspacePath, title: 'No Recompute', sessionIds: ['session-main'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: [{ title: '技术建议', detail: '检查入口', files: ['README.md'] }] }),
      JSON.stringify({ value: [{ path: 'README.md', why: '入口' }] }),
      JSON.stringify({ value: '新的交接摘要。' }),
      JSON.stringify({ value: '新的变化摘要。' }),
    ],
  })
  const session = makeSession('session-main', workspacePath)
  const agent = makeAgent(session)
  harness.sessions.set(session.id, session)
  harness.agents.set(agent.id, agent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  const revise = async (target, instruction) => callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target, instruction },
  })

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-no-recompute', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'no-recompute baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Direct full-snapshot save never triggers metric re-inference, even when it
  // writes the overall judgment.
  const original = editableFromState(baseline)
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      sessionId: 'session-main',
      snapshot: { ...structuredClone(original), understanding: '直接写入的总体判断。' },
      original,
    },
  })
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.understanding, '直接写入的总体判断。')
  assert.equal(result.json.observer.progress, 35)
  assert.equal(result.json.observer.phase, '核心实现')
  assert.equal(result.json.observer.confidence, 'medium')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding'])
  assert.equal(harness.llmCalls.length, 1, 'direct snapshot save makes no model call')

  // Non-judgment revisions make exactly one model call and leave metrics alone.
  const nonJudgment = [
    [{ field: 'modelAdvice' }, '把模型建议写具体', ['understanding', 'modelAdvice'], 2],
    [{ field: 'keyFiles' }, '关键文件只留入口', ['understanding', 'keyFiles', 'modelAdvice'], 3],
    [{ field: 'handoff' }, '重写交接摘要', ['understanding', 'keyFiles', 'handoff', 'modelAdvice'], 4],
    [{ field: 'changeSummary' }, '更新变化摘要', ['understanding', 'keyFiles', 'handoff', 'changeSummary', 'modelAdvice'], 5],
  ]
  for (const [target, instruction, fields, calls] of nonJudgment) {
    result = await revise(target, instruction)
    assert.equal(result.status, 200, target.field)
    assert.equal(result.json.observer.progress, 35, `${target.field} must not touch progress`)
    assert.equal(result.json.observer.phase, '核心实现')
    assert.equal(result.json.observer.confidence, 'medium')
    assert.deepEqual(result.json.observer.snapshotEdit.fields, fields)
    assert.equal(harness.llmCalls.length, calls, `${target.field} makes a single model call`)
    assert.equal(result.json.observer.observationCount, 1)
  }
  assert.equal(harness.llmCalls.length, 5)

  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-no-recompute']
      return record?.snapshotOverrides?.modelAdvice ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted non-judgment revisions')
  assert.equal(persisted.observer.progress, 35)
  assert.equal(persisted.observer.phase, '核心实现')
  assert.equal(persisted.observer.confidence, 'medium')
  assert.deepEqual(Object.keys(persisted.snapshotOverrides), ['understanding', 'keyFiles', 'handoff', 'changeSummary', 'modelAdvice'])
})

test('judgment revisions re-infer progress, phase and confidence from the updated overall judgment', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(path.join(workspacePath, 'docs'), { recursive: true })
  await writeFile(path.join(workspacePath, 'docs', 'secret-note.md'), 'SECRET_FILE_CONTENT_DO_NOT_SEND\n')
  await writeWorkspaceFiles(workspacePath)
  const workspace = {
    id: 'ws-recompute',
    path: workspacePath,
    title: 'Recompute Demo',
    sessionIds: ['session-main', 'session-new', 'session-scope-hidden'],
  }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: '用户说：目前只有能播放的开场动画，项目还在早期构思与需求阶段。' }),
      JSON.stringify({ progress: 20, phase: '构思与需求', confidence: 'low' }),
      JSON.stringify({ value: { title: '已经可以播放的开场动画', status: 'done', evidence: ['README.md'] } }),
      JSON.stringify({ progress: '32', phase: '主要内容制作', confidence: 'High' }),
      JSON.stringify({ value: { title: '一段可以直接播放的 30 秒开场短片', reason: '先看到整体效果', files: ['README.md'] } }),
      JSON.stringify({ phase: ' 收尾打磨 ' }),
      JSON.stringify({ value: ['配音风格还没确定'] }),
      JSON.stringify({ progress: null, confidence: null, phase: '收尾打磨' }),
      OBSERVER_JSON_2,
    ],
  })
  const mainSession = makeSession('session-main', workspacePath)
  const mainAgent = makeAgent(mainSession)
  const newSession = makeSession('session-new', workspacePath)
  const newAgent = makeAgent(newSession)
  harness.sessions.set(mainSession.id, mainSession)
  harness.sessions.set(newSession.id, newSession)
  harness.agents.set(mainAgent.id, mainAgent)
  harness.agents.set(newAgent.id, newAgent)
  mainSession.events.push({
    type: 'user/message',
    seq: 0,
    data: { id: 'u0', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } },
  })
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const snapshotRoute = harness.routes.get('/api/project-observer.snapshot')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const scopeRoute = harness.routes.get('/api/project-observer.scope')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const snapshotUrl = 'http://127.0.0.1/api/project-observer.snapshot'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  const emit = (session, event) => {
    for (const handler of harness.listeners.get('session/event') ?? []) handler(session, event)
  }
  const revise = async (target, instruction) => callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { workspaceId: 'ws-recompute', target, instruction },
  })

  await callRoute(scopeRoute, {
    method: 'POST',
    url: 'http://127.0.0.1/api/project-observer.scope',
    body: { workspaceId: 'ws-recompute', excludedSessionIds: ['session-scope-hidden'] },
  })
  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-recompute', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'recompute baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Seed stale metric overrides plus sentinels in fields the recompute prompt
  // must never receive (keyFiles, modelAdvice, handoff, changeSummary, paths).
  const original = editableFromState(baseline)
  let result = await callRoute(snapshotRoute, {
    method: 'POST',
    url: snapshotUrl,
    body: {
      sessionId: 'session-main',
      snapshot: {
        ...structuredClone(original),
        progress: 99,
        phase: '旧阶段',
        confidence: 'low',
        keyFiles: [{ path: 'docs/secret-note.md', why: 'KEYFILE_WHY_SENTINEL' }],
        handoff: 'HANDOFF_SENTINEL',
        changeSummary: 'CHANGE_SUMMARY_SENTINEL',
        modelAdvice: [{ title: 'MODEL_ADVICE_SENTINEL', detail: 'MODEL_ADVICE_DETAIL_SENTINEL', files: ['docs/secret-note.md'] }],
      },
      original,
    },
  })
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['phase', 'progress', 'confidence', 'keyFiles', 'handoff', 'changeSummary', 'modelAdvice'])
  assert.equal(result.json.observer.progress, 99)
  assert.equal(result.json.observer.phase, '旧阶段')
  assert.equal(result.json.observer.confidence, 'low')
  assert.equal(harness.llmCalls.length, 1, 'direct snapshot save does not trigger recompute')
  const counters = {
    observationCount: result.json.observer.observationCount,
    lastObservedAt: result.json.observer.lastObservedAt,
    lastCheckedAt: result.json.observer.lastCheckedAt,
    fileCount: result.json.observer.fileCount,
  }

  // 1) Overall judgment revision -> metrics re-inferred from the user's words.
  result = await revise(
    { field: 'understanding' },
    '把总体判断改成：目前只有能播放的开场动画，项目还在早期构思与需求阶段',
  )
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.understanding, '用户说：目前只有能播放的开场动画，项目还在早期构思与需求阶段。')
  assert.equal(result.json.observer.progress, 20)
  assert.equal(result.json.observer.phase, '构思与需求')
  assert.equal(result.json.observer.confidence, 'low')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'keyFiles', 'handoff', 'changeSummary', 'modelAdvice'], 'metric overrides are cleared and metrics never become overrides')
  assert.equal(harness.llmCalls.length, 3, 'one revision call plus one recompute call')
  assert.equal(result.json.observer.observationCount, counters.observationCount)
  assert.equal(result.json.observer.lastObservedAt, counters.lastObservedAt)
  assert.equal(result.json.observer.lastCheckedAt, counters.lastCheckedAt)
  assert.equal(result.json.observer.fileCount, counters.fileCount)
  const recomputeCall = harness.llmCalls[2]
  const recomputePrompt = recomputeCall.messages[0].content[0].text
  assert.match(recomputeCall.system, /重新推断/)
  assert.match(recomputeCall.system, /看不到任何文件/)
  assert.match(recomputeCall.system, /只输出一个合法 JSON/)
  assert.match(recomputePrompt, /【更新后的总体判断】/)
  assert.ok(recomputePrompt.includes('用户说：目前只有能播放的开场动画'))
  assert.match(recomputePrompt, /【已经做出来的】/)
  assert.ok(recomputePrompt.includes('[done] 建立项目骨架'))
  assert.match(recomputePrompt, /【接下来会看到什么】/)
  assert.ok(recomputePrompt.includes('补齐核心模块测试'))
  assert.ok(recomputePrompt.includes('完善运行说明'))
  assert.match(recomputePrompt, /【还需要留意】/)
  assert.ok(recomputePrompt.includes('尚未看到测试文件'))
  assert.match(recomputePrompt, /【当前推断】/)
  assert.ok(recomputePrompt.includes('推测进度：99%'))
  assert.ok(recomputePrompt.includes('当前阶段：旧阶段'))
  assert.ok(recomputePrompt.includes('观测者有多确定：low'))
  assert.ok(recomputePrompt.includes('目前只有能播放的开场动画，项目还在早期构思与需求阶段'))
  assert.ok(recomputePrompt.includes('Recompute Demo'))
  for (const hidden of [
    'KEYFILE_WHY_SENTINEL',
    'MODEL_ADVICE_SENTINEL',
    'MODEL_ADVICE_DETAIL_SENTINEL',
    'HANDOFF_SENTINEL',
    'CHANGE_SUMMARY_SENTINEL',
    'docs/secret-note.md',
    'SECRET_FILE_CONTENT_DO_NOT_SEND',
    'README.md',
    'package.json',
    'src/index.js',
    'SECRET USER REQUEST',
    'session-scope-hidden',
    '项目已经有 README',
    '当前处于核心实现阶段',
  ]) {
    assert.ok(!recomputePrompt.includes(hidden), `recompute prompt leaked ${hidden}`)
  }

  // 2) Milestones item revision -> metrics re-inferred (numeric string, case).
  result = await revise({ field: 'milestones', index: 0 }, '把第 1 个成果改成：已经可以播放的开场动画')
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.milestones[0], { title: '已经可以播放的开场动画', status: 'done', evidence: ['README.md'] })
  assert.equal(result.json.observer.progress, 32)
  assert.equal(result.json.observer.phase, '主要内容制作')
  assert.equal(result.json.observer.confidence, 'high')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'milestones', 'keyFiles', 'handoff', 'changeSummary', 'modelAdvice'])
  assert.equal(harness.llmCalls.length, 5)

  // 3) NextSteps item revision -> recompute with only a phase (other metrics kept).
  result = await revise({ field: 'nextSteps', index: 0 }, '把第 1 条接下来会看到什么改成：一段可以直接播放的 30 秒开场短片')
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.nextSteps, [
    { title: '一段可以直接播放的 30 秒开场短片', reason: '先看到整体效果', files: ['README.md'] },
    { title: '完善运行说明', reason: 'README 尚缺启动方式。', files: ['README.md'] },
  ])
  assert.equal(result.json.observer.progress, 32, 'missing progress keeps the current value')
  assert.equal(result.json.observer.phase, '收尾打磨')
  assert.equal(result.json.observer.confidence, 'high', 'missing confidence keeps the current value')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'milestones', 'nextSteps', 'keyFiles', 'handoff', 'changeSummary', 'modelAdvice'])
  assert.equal(harness.llmCalls.length, 7)
  const nextStepsRecomputePrompt = harness.llmCalls[6].messages[0].content[0].text
  assert.ok(nextStepsRecomputePrompt.includes('一段可以直接播放的 30 秒开场短片'), 'recompute sees the revised next outcomes')
  assert.ok(nextStepsRecomputePrompt.includes('完善运行说明'))
  assert.ok(!nextStepsRecomputePrompt.includes('README.md'))

  // 4) Risks revision -> recompute can set progress/confidence to null.
  result = await revise({ field: 'risks' }, '把还需要留意改成：配音风格还没确定')
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.risks, ['配音风格还没确定'])
  assert.equal(result.json.observer.progress, null)
  assert.equal(result.json.observer.phase, '收尾打磨')
  assert.equal(result.json.observer.confidence, null)
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'milestones', 'nextSteps', 'keyFiles', 'risks', 'handoff', 'changeSummary', 'modelAdvice'])
  assert.equal(harness.llmCalls.length, 9)
  assert.equal(result.json.observer.observationCount, counters.observationCount)

  // Handoff uses the recomputed metrics: null progress/confidence lines vanish,
  // the phase is the re-inferred one, and sections/overrides follow the revision.
  const beforeArm = (await getState()).observer.lastCheckedAt
  harness.setPressure({ pressureTokens: 900, contextWindow: 1000 })
  emit(mainSession, { type: 'turn/end', seq: 1, data: { turn: 1, reason: { kind: 'completed' } } })
  await waitFor(async () => {
    const current = (await callRoute(stateRoute, { url: 'http://127.0.0.1/api/project-observer.state?sessionId=session-new' })).json
    return current.observer.handoffRecommended && current.observer.session?.autoHandoffReady ? current : undefined
  }, 2_000, 'recompute armed recommendation')
  await waitFor(async () => {
    const current = await getState()
    return current.observer.lastCheckedAt > beforeArm && current.observer.status === 'idle' ? current : undefined
  }, 3_000, 'recompute no-change scan')
  assert.equal(harness.llmCalls.length, 9)
  const humanMessage = { id: 'u-new', role: 'user', content: [{ type: 'text', text: HUMAN_PROMPT_TEXT }], source: { kind: 'user' } }
  const preStep = (harness.listeners.get('agent/pre-step') ?? [])[0]
  const decision = await preStep(
    { agent: newAgent, messages: [humanMessage], turn: 1, step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [humanMessage] }),
  )
  assert.equal(decision.messages.length, 2)
  const handoffText = decision.messages[1].content[0].text
  assert.match(handoffText, /## 总体判断/)
  assert.match(handoffText, /用户说：目前只有能播放的开场动画/)
  assert.match(handoffText, /当前阶段：收尾打磨/)
  assert.ok(!handoffText.includes('推测完成度：'), 'null progress emits no progress line')
  assert.ok(!handoffText.includes('观测者的把握：'), 'null confidence emits no confidence line')
  assert.match(handoffText, /## 接下来会看到什么/)
  assert.match(handoffText, /一段可以直接播放的 30 秒开场短片/)
  assert.match(handoffText, /## 模型建议/)
  assert.match(handoffText, /- MODEL_ADVICE_SENTINEL — MODEL_ADVICE_DETAIL_SENTINEL（相关文件：docs\/secret-note\.md）/)
  assert.match(handoffText, /## 关键文件（优先核对）/)
  assert.match(handoffText, /- docs\/secret-note\.md — KEYFILE_WHY_SENTINEL/)
  assert.match(handoffText, /## 风险与待确认/)
  assert.match(handoffText, /- 配音风格还没确定/)
  assert.match(handoffText, /手动修订：快照中有 8 项由用户手动修订，优先于观测者推断。/)
  assert.ok(handoffText.indexOf('## 总体判断') < handoffText.indexOf('## 阶段与完成度估计'))
  assert.ok(handoffText.indexOf('## 接下来会看到什么') < handoffText.indexOf('## 模型建议'))
  assert.ok(handoffText.indexOf('## 模型建议') < handoffText.indexOf('## 关键文件（优先核对）'))
  assert.ok(!handoffText.includes('下一步产出'))
  assert.ok(!handoffText.includes(HUMAN_PROMPT_TEXT))
  assert.ok(handoffText.length <= 5_000)
  newSession.events.push({ type: 'user/message', seq: 0, time: Date.now(), data: decision.messages[1] })
  emit(newSession, { type: 'user/message', seq: 0, time: Date.now(), data: decision.messages[1] })

  // The next observation keeps updating the observer-owned metrics, while the
  // judgment overrides persist and never include metrics.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs2 = await waitFor(async () => {
    const state = await getState()
    return state.observer.observationCount >= 2 && state.observer.status === 'idle' ? state : undefined
  }, 5_000, 'recompute observation 2')
  assert.equal(harness.llmCalls.length, 10)
  assert.equal(afterObs2.observer.progress, 58, 'continuous inference: the new observation updates metrics')
  assert.equal(afterObs2.observer.phase, '联调测试')
  assert.equal(afterObs2.observer.confidence, 'high')
  assert.equal(afterObs2.observer.understanding, '用户说：目前只有能播放的开场动画，项目还在早期构思与需求阶段。')
  assert.deepEqual(afterObs2.observer.milestones[0], { title: '已经可以播放的开场动画', status: 'done', evidence: ['README.md'] })
  assert.equal(afterObs2.observer.nextSteps[0].title, '一段可以直接播放的 30 秒开场短片')
  assert.deepEqual(afterObs2.observer.risks, ['配音风格还没确定'])
  assert.deepEqual(afterObs2.observer.snapshotEdit.fields, ['understanding', 'milestones', 'nextSteps', 'keyFiles', 'risks', 'handoff', 'changeSummary'], 'the modelAdvice override drops when an observation inherits the same advice')
  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-recompute']
      return record?.observer?.progress === 58 && record?.snapshotOverrides?.risks ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'recompute persisted state after observation')
  assert.equal(persisted.observer.phase, '联调测试')
  assert.equal(persisted.observer.confidence, 'high')
  assert.equal(persisted.observer.understanding, '新增了 src/app.js，核心逻辑已经出现；README 也补充了运行说明。当前逐步进入联调阶段。')
  for (const metric of ['progress', 'phase', 'confidence']) {
    assert.ok(!Object.hasOwn(persisted.snapshotOverrides, metric), `${metric} is never persisted as an override`)
  }
  assert.deepEqual(Object.keys(persisted.snapshotOverrides), ['understanding', 'milestones', 'nextSteps', 'keyFiles', 'risks', 'handoff', 'changeSummary'])
})

test('metric re-inference is best-effort and never discards a successful revision', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-recompute-fail', path: workspacePath, title: 'Recompute Fail', sessionIds: ['session-main'] }
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: '用户修订的总体判断 A' }),
      'not json at all',
      JSON.stringify({ value: { title: '新成果', status: 'active', evidence: ['README.md'] } }),
      JSON.stringify({ progress: 'abc', phase: '收尾打磨', confidence: 'high' }),
      JSON.stringify({ value: [{ title: '新画面', reason: 'r', files: [] }] }),
      '',
    ],
  })
  const session = makeSession('session-main', workspacePath)
  const agent = makeAgent(session)
  harness.sessions.set(session.id, session)
  harness.agents.set(agent.id, agent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  const revise = async (target, instruction) => callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target, instruction },
  })

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-recompute-fail', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'recompute-fail baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Unparseable re-inference output: revision kept, metrics unchanged, 200.
  let result = await revise({ field: 'understanding' }, '把总体判断改成 A')
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.understanding, '用户修订的总体判断 A')
  assert.equal(result.json.observer.progress, 35)
  assert.equal(result.json.observer.phase, '核心实现')
  assert.equal(result.json.observer.confidence, 'medium')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding'])
  assert.equal(harness.llmCalls.length, 3)
  assert.ok(harness.warnings.some(message => message.includes('progress re-inference')), 'failure is logged as a warning')

  // Invalid metric value (progress "abc"): whole re-inference is unusable; the
  // revision stays and metrics are unchanged.
  result = await revise({ field: 'milestones', index: 0 }, '把第 1 个成果改成新成果')
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.milestones[0], { title: '新成果', status: 'active', evidence: ['README.md'] })
  assert.equal(result.json.observer.progress, 35)
  assert.equal(result.json.observer.phase, '核心实现')
  assert.equal(result.json.observer.confidence, 'medium')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'milestones'])
  assert.equal(harness.llmCalls.length, 5)

  // Re-inference model call failure (empty streamed output): same best-effort.
  result = await revise({ field: 'nextSteps' }, '把接下来会看到什么改成新画面')
  assert.equal(result.status, 200)
  assert.deepEqual(result.json.observer.nextSteps, [{ title: '新画面', reason: 'r', files: [] }])
  assert.equal(result.json.observer.progress, 35)
  assert.equal(result.json.observer.phase, '核心实现')
  assert.equal(result.json.observer.confidence, 'medium')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding', 'milestones', 'nextSteps'])
  assert.equal(harness.llmCalls.length, 7)
  assert.equal(result.json.observer.observationCount, 1)
  assert.equal(harness.warnings.filter(message => message.includes('progress re-inference')).length, 3)

  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-recompute-fail']
      return record?.snapshotOverrides?.nextSteps ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'persisted best-effort revisions')
  assert.equal(persisted.observer.progress, 35)
  assert.equal(persisted.observer.phase, '核心实现')
  assert.equal(persisted.observer.confidence, 'medium')
  assert.deepEqual(Object.keys(persisted.snapshotOverrides), ['understanding', 'milestones', 'nextSteps'])
})

test('re-inferred metrics apply to fresh state after a concurrent observation', async (t) => {
  const root = await makeTempRoot(t)
  const workspacePath = path.join(root, 'workspace')
  await mkdir(workspacePath, { recursive: true })
  await writeWorkspaceFiles(workspacePath)
  const workspace = { id: 'ws-recompute-race', path: workspacePath, title: 'Recompute Race', sessionIds: ['session-main'] }
  let releaseRecompute
  const recomputeGate = new Promise((resolve) => { releaseRecompute = resolve })
  const harness = makeFakeCtx({
    stateDir: path.join(root, 'dsh-home', 'state', 'project-observer'),
    workspace,
    modelReplies: [
      OBSERVER_JSON,
      JSON.stringify({ value: '用户修订的总体判断：项目其实还在很早期。' }),
      { text: JSON.stringify({ progress: 12, phase: '构思与需求', confidence: 'low' }), wait: recomputeGate },
      OBSERVER_JSON_2,
    ],
  })
  const session = makeSession('session-main', workspacePath)
  const agent = makeAgent(session)
  harness.sessions.set(session.id, session)
  harness.agents.set(agent.id, agent)
  await applyPlugin(harness, { scanIntervalMs: 60_000, turnDebounceMs: 250, pressureThreshold: 0.8, language: 'zh' })
  t.after(async () => { await harness.dispose() })
  const stateRoute = harness.routes.get('/api/project-observer.state')
  const enableRoute = harness.routes.get('/api/project-observer.enable')
  const refreshRoute = harness.routes.get('/api/project-observer.refresh')
  const reviseRoute = harness.routes.get('/api/project-observer.revise')
  const stateUrl = 'http://127.0.0.1/api/project-observer.state?sessionId=session-main'
  const reviseUrl = 'http://127.0.0.1/api/project-observer.revise'
  const refreshUrl = 'http://127.0.0.1/api/project-observer.refresh'
  const getState = async () => (await callRoute(stateRoute, { url: stateUrl })).json
  assert.ok(enableRoute && refreshRoute && reviseRoute)

  await callRoute(enableRoute, { method: 'POST', url: 'http://127.0.0.1/api/project-observer.enable', body: { workspaceId: 'ws-recompute-race', enabled: true } })
  const baseline = await waitFor(async () => {
    const state = await getState()
    return state.observer.baselineReady && state.observer.status === 'idle' && state.observer.understanding !== '' ? state : undefined
  }, 5_000, 'recompute-race baseline')
  assert.equal(harness.llmCalls.length, 1)

  // Start an overall-judgment revision; its re-inference call stays pending.
  const revisionPromise = callRoute(reviseRoute, {
    method: 'POST',
    url: reviseUrl,
    body: { sessionId: 'session-main', target: { field: 'understanding' }, instruction: '把总体判断改成：项目其实还在很早期' },
  })
  await waitFor(async () => harness.llmCalls.length === 3, 2_000, 'revision + pending recompute calls')
  assert.ok(harness.llmCalls[2].messages[0].content[0].text.includes('用户修订的总体判断'), 'recompute prompt was built from the revised judgment')

  // While the re-inference is pending, observation #2 commits a new base.
  await writeDeltaFiles(workspacePath, { app: true, readme: 'update' })
  let result = await callRoute(refreshRoute, { method: 'POST', url: refreshUrl, body: { sessionId: 'session-main' } })
  assert.equal(result.status, 200)
  const afterObs2 = await waitFor(async () => {
    const state = await getState()
    return state.observer.observationCount >= 2 && state.observer.status === 'idle' ? state : undefined
  }, 5_000, 'recompute-race observation 2')
  assert.equal(afterObs2.observer.progress, 58)
  assert.equal(afterObs2.observer.phase, '联调测试')

  releaseRecompute()
  result = await revisionPromise
  assert.equal(result.status, 200)
  assert.equal(result.json.observer.understanding, '用户修订的总体判断：项目其实还在很早期。')
  assert.equal(result.json.observer.progress, 12, 're-inferred metrics win on fresh state')
  assert.equal(result.json.observer.phase, '构思与需求')
  assert.equal(result.json.observer.confidence, 'low')
  assert.equal(result.json.observer.observationCount, 2, 'fresh state includes the concurrent observation')
  assert.deepEqual(result.json.observer.milestones, JSON.parse(OBSERVER_JSON_2).milestones.map(item => ({ title: item.title, status: item.status, evidence: item.evidence })), 'fresh observation base fields are preserved')
  assert.deepEqual(result.json.observer.snapshotEdit.fields, ['understanding'])
  assert.equal(harness.llmCalls.length, 4)

  const persisted = await waitFor(async () => {
    try {
      const value = JSON.parse(await readFile(path.join(harness.stateDir, 'state.json'), 'utf8'))
      const record = value.workspaces['ws-recompute-race']
      return record?.observer?.progress === 12 ? record : undefined
    } catch {
      return undefined
    }
  }, 2_000, 'recompute-race persisted state')
  assert.equal(persisted.observer.phase, '构思与需求')
  assert.equal(persisted.observer.confidence, 'low')
  assert.equal(persisted.observer.understanding, '新增了 src/app.js，核心逻辑已经出现；README 也补充了运行说明。当前逐步进入联调阶段。')
  assert.deepEqual(Object.keys(persisted.snapshotOverrides), ['understanding'])
})
