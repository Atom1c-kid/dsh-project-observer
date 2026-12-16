import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  OBSERVER_SOURCE_KIND,
  PACKAGE_NAME,
  PROJECTION_KEY,
  PROJECTION_VERSION,
  STATE_FILE_RELATIVE,
  SUPPORTED_DSH_RANGE,
  TESTED_DSH_VERSION,
  WIRE_API_VERSION,
} from '../src/contract.js'
import { readSessionPressure, registerHostProjection, streamAuxiliaryText } from '../src/dsh-bridge.js'
import { resolveGroundedPath } from '../src/prompt.js'
import {
  RECOMPUTE_REVISION_FIELDS,
  REVISION_INSTRUCTION_MAX,
  RevisionError,
  applyRecomputedMetrics,
  buildRecomputePrompt,
  buildRevisionPrompt,
  normalizeRevisionInstruction,
  normalizeRevisionTarget,
  parseRecomputeResponse,
  parseRevisionResponse,
} from '../src/revision.js'
import {
  EDITABLE_SNAPSHOT_FIELDS,
  SnapshotInputError,
  computeOverrides,
  mergeSnapshot,
  snapshotEditView,
} from '../src/snapshot.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function makeStreamContext({ prepareCall = true, prepare = [], finish = { kind: 'stop' } } = {}) {
  const calls = []
  const llm = {
    listProviders: () => [],
    listModels: async () => [],
    stream(options) {
      calls.push({ via: 'stream', options })
      return (async function* generate() {
        yield { type: 'text-delta', index: 0, text: '{"understanding":"ok"}' }
        yield { type: 'finish', reason: finish }
      })()
    },
  }
  if (prepareCall) {
    llm.prepareCall = async (config, _signal, configure) => {
      const model = { reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'high', name: 'High' }] } }
      let controls = { provider: config.provider, model: config.model, maxTokens: config.maxTokens }
      controls = configure(controls, model) ?? controls
      prepare.push({ config, controls })
      return {
        model,
        config: controls,
        stream(options) {
          calls.push({ via: 'prepareCall', options })
          return llm.stream(options)
        },
      }
    }
  }
  return { ctx: { llm }, calls, prepare }
}

test('contract versions and package manifest stay aligned', async () => {
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(manifest.name, PACKAGE_NAME)
  assert.equal(manifest.name, 'dsh-project-observer')
  assert.equal(manifest.version, '1.2.0')
  assert.equal(manifest.engines.dsh, SUPPORTED_DSH_RANGE)
  assert.equal(SUPPORTED_DSH_RANGE, '^0.3.0-rc.2')
  assert.equal(TESTED_DSH_VERSION, '0.3.0-rc.2')
  assert.equal(WIRE_API_VERSION, 2)
  assert.equal(PROJECTION_KEY, 'project-observer')
  assert.equal(PROJECTION_VERSION, 1)
  assert.equal(OBSERVER_SOURCE_KIND, 'project-observer')
  assert.equal(STATE_FILE_RELATIVE, 'state/project-observer/state.json')
  assert.equal(manifest.dependencies, undefined, 'the plugin must remain dependency-free')
  assert.equal(manifest.dsh.client.platform, 'web')
  const patch = await readFile(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: project-observer/)
  assert.match(patch, /name: 'dsh-project-observer'/)
})

test('path grounding normalizes harmless forms and rejects unsafe citations', () => {
  const pathContext = {
    known: new Set(['README.md', 'package.json', 'src/index.js', 'src/app.js']),
    lower: new Map([
      ['readme.md', 'README.md'],
      ['package.json', 'package.json'],
      ['src/index.js', 'src/index.js'],
      ['src/app.js', 'src/app.js'],
    ]),
    ambiguous: new Set(),
    workspacePath: '/tmp/workspace',
  }
  assert.equal(resolveGroundedPath('./README.md', pathContext), 'README.md')
  assert.equal(resolveGroundedPath('/tmp/workspace/package.json', pathContext), 'package.json')
  assert.equal(resolveGroundedPath('src/index.js:12-15', pathContext), 'src/index.js')
  assert.equal(resolveGroundedPath('SRC/INDEX.JS', pathContext), 'src/index.js')
  assert.equal(resolveGroundedPath('../outside.js', pathContext), undefined)
  assert.equal(resolveGroundedPath('/etc/passwd', pathContext), undefined)
  assert.equal(resolveGroundedPath('invented.js', pathContext), undefined)
  assert.equal(resolveGroundedPath('', pathContext), undefined)
})

test('editable snapshot contract stays additive and versioned with wire API 2', () => {
  assert.deepEqual([...EDITABLE_SNAPSHOT_FIELDS], [
    'understanding', 'phase', 'progress', 'confidence', 'milestones',
    'nextSteps', 'keyFiles', 'risks', 'handoff', 'changeSummary', 'modelAdvice',
  ])
  const base = {
    understanding: 'observer note',
    phase: 'core',
    progress: 40,
    confidence: 'medium',
    milestones: [],
    nextSteps: [],
    keyFiles: [],
    risks: [],
    handoff: 'handoff',
    changeSummary: 'summary',
    modelAdvice: [{ title: 'wire tests', detail: 'add a test entry', files: ['README.md'] }],
    generatedAt: 1_700_000_000_000,
    model: { provider: 'p', model: 'm' },
  }
  const effective = mergeSnapshot(base, { progress: null, understanding: 'user note' })
  assert.equal(effective.progress, null, 'null override is meaningful')
  assert.equal(effective.understanding, 'user note')
  assert.equal(effective.phase, 'core')
  assert.equal(effective.generatedAt, base.generatedAt)
  assert.deepEqual(effective.modelAdvice, base.modelAdvice, 'modelAdvice rides the effective snapshot')
  assert.deepEqual(snapshotEditView({ progress: null }, 123), { edited: true, editedAt: 123, fields: ['progress'] })
  assert.deepEqual(snapshotEditView({}, null), { edited: false, editedAt: null, fields: [] })
  assert.deepEqual(computeOverrides({ base, currentOverrides: {}, submitted: base, original: undefined }), {})
  assert.deepEqual(snapshotEditView({ modelAdvice: [] }, 9), { edited: true, editedAt: 9, fields: ['modelAdvice'] })
  assert.ok(new SnapshotInputError('invalid-snapshot', 'detail') instanceof Error)
})

test('targeted prompt revision contract exposes the wire API 2 revision surface', () => {
  assert.equal(REVISION_INSTRUCTION_MAX, 600)
  assert.deepEqual(normalizeRevisionTarget({ field: 'progress' }), { field: 'progress', index: null })
  assert.deepEqual(normalizeRevisionTarget({ field: 'nextSteps', index: 2 }), { field: 'nextSteps', index: 2 })
  assert.deepEqual(normalizeRevisionTarget({ field: 'modelAdvice', index: 0 }), { field: 'modelAdvice', index: 0 })
  assert.equal(normalizeRevisionInstruction('  改成可演示的视频初稿  '), '改成可演示的视频初稿')
  assert.equal(parseRevisionResponse('{"value": 42}'), 42)
  assert.equal(parseRevisionResponse('```json\n{"value": ["新风险"]}\n```')[0], '新风险')
  assert.throws(
    () => parseRevisionResponse('{}'),
    error => error instanceof RevisionError && error.code === 'revision-failed' && error.status === 500,
  )
  const prompt = buildRevisionPrompt({
    workspace: { title: 'Demo', path: '/tmp/demo' },
    target: { field: 'progress', index: null },
    currentValue: 35,
    instruction: '改为 60%',
    artifactIndex: { 'README.md': {} },
    language: 'en',
  })
  assert.match(prompt.system, /\{"value": <new value>\}/)
  assert.match(prompt.system, /What you'll see next/)
  assert.match(prompt.system, /Model suggestions/)
  assert.ok(!prompt.system.toLowerCase().includes('next deliverables'))
  assert.match(prompt.user, /Location: Estimated progress \(whole section\)/)
  assert.ok(prompt.user.includes('改为 60%'))
  assert.ok(!prompt.user.includes('README.md'), 'scalar revision prompts carry no path index')

  // Auto-inferred metrics: judgment revisions trigger a bounded, file-free
  // re-inference that applies to the observer base and clears metric overrides.
  assert.deepEqual([...RECOMPUTE_REVISION_FIELDS], ['understanding', 'milestones', 'nextSteps', 'risks'])
  assert.deepEqual(
    parseRecomputeResponse('{"progress": "42", "phase": " 构思与需求 ", "confidence": "High"}'),
    { progress: 42, phase: '构思与需求', confidence: 'high' },
  )
  assert.throws(
    () => parseRecomputeResponse('{}'),
    error => error instanceof RevisionError && error.code === 'revision-failed' && error.status === 500,
  )
  const recompute = buildRecomputePrompt({
    workspace: { title: 'Demo', path: '/tmp/demo' },
    effective: {
      understanding: '总体判断：已经做出开场动画',
      phase: '构思与需求',
      progress: 20,
      confidence: 'low',
      milestones: [{ title: '已经可以播放的开场动画', status: 'done', evidence: ['hidden-evidence.js'] }],
      nextSteps: [{ title: '一段可以直接播放的短片', reason: 'r', files: ['hidden-file.js'] }],
      risks: ['配音还没定'],
      keyFiles: [{ path: 'hidden-key.js', why: 'hidden-why' }],
      modelAdvice: [{ title: 'hidden-advice', detail: 'hidden-detail', files: ['hidden-file.js'] }],
      handoff: 'hidden-handoff',
    },
    instruction: 'make it earlier',
    language: 'en',
  })
  assert.match(recompute.system, /You never inspect files/)
  assert.match(recompute.user, /\[Updated overall judgment\]/)
  assert.ok(recompute.user.includes('已经可以播放的开场动画'))
  for (const hidden of ['hidden-evidence.js', 'hidden-file.js', 'hidden-key.js', 'hidden-why', 'hidden-advice', 'hidden-detail', 'hidden-handoff']) {
    assert.ok(!recompute.user.includes(hidden), `recompute prompt leaked ${hidden}`)
  }
  const appliedMetrics = applyRecomputedMetrics({
    base: { understanding: 'base', phase: 'old', progress: 10, confidence: 'low' },
    currentOverrides: { understanding: 'user', progress: 10, phase: 'old', confidence: 'low' },
    effective: { understanding: 'user', phase: 'old', progress: 10, confidence: 'low' },
    metrics: { progress: 25, phase: 'new', confidence: 'medium' },
  })
  assert.equal(appliedMetrics.base.progress, 25)
  assert.equal(appliedMetrics.base.phase, 'new')
  assert.equal(appliedMetrics.base.confidence, 'medium')
  assert.deepEqual(appliedMetrics.overrides, { understanding: 'user' })
})

test('model bridge supports prepareCall, stream fallback, finish handling, and pressure fallbacks', async () => {
  const request = { system: 'sys', user: 'usr', maxTokens: 4_096, timeoutMs: 1_000, signal: new AbortController().signal, language: 'en' }

  {
    const prepare = []
    const { ctx, calls } = makeStreamContext({ prepare })
    const text = await streamAuxiliaryText(ctx, { provider: 'p', model: 'm' }, request)
    assert.equal(text, '{"understanding":"ok"}')
    assert.equal(prepare.length, 1)
    assert.deepEqual(prepare[0].config, { provider: 'p', model: 'm', maxTokens: 4_096 })
    assert.equal(prepare[0].controls.reasoningEffort, 'off')
    assert.equal(calls[0].via, 'prepareCall')
    assert.equal(calls[0].options.reasoningEffort, 'off')
    assert.equal(calls[0].options.system, 'sys')
    assert.deepEqual(calls[0].options.messages, [{ role: 'user', content: [{ type: 'text', text: 'usr' }] }])
  }

  {
    const { ctx, calls } = makeStreamContext({ prepareCall: false })
    const text = await streamAuxiliaryText(ctx, { provider: 'p', model: 'm' }, request)
    assert.equal(text, '{"understanding":"ok"}')
    assert.equal(calls[0].via, 'stream')
    assert.equal(calls[0].options.maxTokens, 4_096)
    assert.equal(calls[0].options.reasoningEffort, undefined)
  }

  await assert.rejects(
    streamAuxiliaryText(makeStreamContext({ finish: { kind: 'max-tokens' } }).ctx, { provider: 'p', model: 'm' }, request),
    /output token limit/,
  )
  await assert.rejects(
    streamAuxiliaryText(makeStreamContext({ finish: { kind: 'error', failure: { message: 'boom', code: 'x' } } }).ctx, { provider: 'p', model: 'm' }, request),
    /boom \(x\)/,
  )

  // Pressure reading prefers contextPressure for display and measure for gating.
  const session = { requestContext: () => ({ contextWindow: 1_000 }) }
  assert.equal(readSessionPressure({}, session), null)
  const meterCtx = {
    get(name) {
      if (name !== 'tokenMeter') return undefined
      return {
        contextPressure: () => ({ pressureTokens: 200, contextWindow: 1_000 }),
        measure: () => ({ totalTokens: 900 }),
      }
    },
  }
  assert.equal(readSessionPressure(meterCtx, session).ratio, 0.2)
  assert.equal(readSessionPressure(meterCtx, session, { measure: true }).ratio, 0.9)

  await assert.rejects(registerHostProjection({}, { key: 'project-observer' }), /sessionProjections\.register/)
})
