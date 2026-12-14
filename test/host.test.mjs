import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { resolveConfig } from '../src/config.js'
import { buildHandoffMessage, isObserverMessageEvent } from '../src/handoff.js'
import { ObserverEngine } from '../src/observer.js'
import { buildObservationPrompt, parseObserverResponse } from '../src/prompt.js'
import { scanWorkspace } from '../src/scanner.js'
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
      yield { type: 'text-delta', index: 0, text: reply }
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
    logger: { warn: () => {}, info: () => {}, error: () => {} },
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
  }
  const setPressure = (next) => { pressure = next }
  const dispose = async () => {
    for (const disposer of disposers.reverse()) await disposer()
  }
  return { ctx, listeners, routes, llmCalls, agents, sessions, workspaces, setPressure, dispose, stateDir, projection: () => projectionDefinition }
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
  assert.match(prompt.user, /README\.md/)
  assert.match(prompt.user, /This project builds a small widget/)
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
  assert.match(text, /关键文件（优先核对）/)
  assert.match(text, /README\.md/)
  assert.match(text, /证据置信度：中/)
  assert.match(text, /相关文件：src\/index\.js/)
  assert.ok(text.indexOf('new.js') < text.indexOf('old.js'), 'newest artifact change is listed first')
  assert.equal(isObserverMessageEvent({ type: 'user/message', data: message }), true)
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
  assert.ok(stateRoute && enableRoute && refreshRoute && injectRoute)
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
  assert.equal(state.apiVersion, 1)
  assert.equal(state.observer.phase, '核心实现')
  assert.equal(state.observer.progress, 35)
  assert.equal(state.observer.confidence, 'medium')
  assert.deepEqual(state.observer.keyFiles.map(item => item.path), ['README.md', 'package.json'])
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
  assert.match(injected.content[0].text, /下一步/)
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
