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
  assert.equal(manifest.version, '1.0.1')
  assert.equal(manifest.engines.dsh, SUPPORTED_DSH_RANGE)
  assert.equal(SUPPORTED_DSH_RANGE, '^0.3.0-rc.2')
  assert.equal(TESTED_DSH_VERSION, '0.3.0-rc.2')
  assert.equal(WIRE_API_VERSION, 1)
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
