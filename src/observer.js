/**
 * Project Observer engine.
 *
 * Owns durable per-workspace observer memory, periodic artifact scanning, the
 * isolated auxiliary model call, context-pressure tracking, and handoff
 * injection. The engine never passes user requests, chat messages, tool
 * outputs or session content to the observer model; session events are used
 * only for scheduling, numeric pressure, and detecting our own committed
 * handoff message.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { resolveConfig } from './config.js'
import {
  OBSERVER_SOURCE_KIND,
  PROJECTION_KEY,
  PROJECTION_VERSION,
  STATE_FILE_RELATIVE,
  WIRE_API_VERSION,
} from './contract.js'
import {
  agentModelSelection,
  defaultModelSelection,
  getAgent,
  getSession,
  getService,
  listAgents,
  listProviderModels,
  listProviderRoutes,
  readSessionPressure,
  registerHostProjection,
  sessionDirectory,
  streamAuxiliaryText,
} from './dsh-bridge.js'
import { buildHandoffMessage, isObserverMessage, isObserverMessageEvent } from './handoff.js'
import { buildObservationPrompt, emptyObservation, parseObserverResponse } from './prompt.js'
import {
  RECOMPUTE_REVISION_FIELDS,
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
} from './revision.js'
import { scanWorkspace } from './scanner.js'
import {
  SnapshotInputError,
  computeOverrides,
  mergeSnapshot,
  normalizeOriginalSnapshot,
  normalizeSnapshotForEdit,
  pruneOverrides,
  sanitizeSnapshotOverrides,
  setSnapshotOverrideField,
  snapshotEditView,
} from './snapshot.js'
import { errorMessage, isRecord, text } from './util.js'

const VALID_STATUS = new Set(['disabled', 'idle', 'queued', 'scanning', 'analyzing', 'error'])
const VALID_REASON = new Set(['pressure', 'new-session', 'manual'])
const VALID_SESSION_ORIGIN = new Set(['side', 'subagent', 'rewind'])
const MAX_SCOPE_CONVERSATIONS = 300
const MAX_EXCLUDED_SESSION_IDS = 1_000
const MAX_SESSION_ID_CHARS = 128

/** Structured failure carrying the code/status the HTTP layer returns. */
export class ObserverError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'ObserverError'
    this.code = code
    this.status = status
  }
}

// ---- scope and recommendation helpers (pure, record-local) ------------------

function normalizeTargetId(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function observedExcludedIds(record) {
  return Array.isArray(record.excludedSessionIds) ? record.excludedSessionIds : []
}

/** Whether one conversation is inside the workspace observation scope. */
function isSessionObserved(record, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return false
  return !observedExcludedIds(record).includes(sessionId)
}

/** Whether the recorded pressure reading belongs to an in-scope conversation. */
function pressureCounts(record) {
  if (record.pressure === null || record.pressure === undefined) return false
  return record.pressure.sessionId === null || record.pressure.sessionId === undefined
    || isSessionObserved(record, record.pressure.sessionId)
}

/** Whether a pending handoff recommendation was armed by an in-scope (or source-less) conversation. */
function recommendationActive(record) {
  if (record.handoffRecommended !== true) return false
  const source = record.handoffRecommendedFromSessionId
  return source === null || source === undefined || isSessionObserved(record, source)
}

/**
 * The conversation a handoff should attribute as the previous one.
 *
 * A recorded pressure reading from an excluded conversation is stale for
 * attribution, and so is `lastSessionId` when it points at an excluded
 * conversation. The fallback therefore requires an in-scope last observed
 * session; otherwise no previous conversation is cited, so the injected
 * briefing never names an out-of-scope conversation.
 */
function previousConversationId(record, sessionId) {
  if (record.pressure !== null && pressureCounts(record) && record.pressure.sessionId !== sessionId) {
    return record.pressure.sessionId
  }
  if (record.lastSessionId !== null
    && isSessionObserved(record, record.lastSessionId)
    && record.lastSessionId !== sessionId) {
    return record.lastSessionId
  }
  return null
}

/** Leniently sanitize persisted excluded ids. */
function sanitizeExcludedSessionIds(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const id = item.trim()
    if (id === '' || id.length > MAX_SESSION_ID_CHARS) continue
    if (!out.includes(id)) out.push(id)
    if (out.length >= MAX_EXCLUDED_SESSION_IDS) break
  }
  return out
}

/** Strictly validate a submitted exclusion list; malformed input is `bad-request`. */
function parseExcludedSessionIds(raw) {
  if (!Array.isArray(raw)) {
    throw new ObserverError('bad-request', 'excludedSessionIds must be an array of session ids.', 400)
  }
  if (raw.length > MAX_EXCLUDED_SESSION_IDS) {
    throw new ObserverError('bad-request', `excludedSessionIds allows at most ${MAX_EXCLUDED_SESSION_IDS} entries.`, 400)
  }
  const out = []
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (typeof item !== 'string') {
      throw new ObserverError('bad-request', `excludedSessionIds[${index}] must be a non-empty string.`, 400)
    }
    const id = item.trim()
    if (id === '' || id.length > MAX_SESSION_ID_CHARS) {
      throw new ObserverError('bad-request', `excludedSessionIds[${index}] must be a non-empty string of at most ${MAX_SESSION_ID_CHARS} characters.`, 400)
    }
    if (!out.includes(id)) out.push(id)
  }
  return out
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function integerOr(value, fallback, min = 0) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.round(value))
    : fallback
}

function sanitizeIndex(raw, maxEntries = 2_000) {
  if (!isRecord(raw)) return {}
  const result = {}
  let count = 0
  for (const [key, value] of Object.entries(raw)) {
    if (count >= maxEntries) break
    // Paths on common filesystems stay below 4096 bytes; do not silently drop
    // legitimate long paths while still bounding hostile persisted input.
    if (typeof key !== 'string' || key.length === 0 || key.length > 4_096 || !isRecord(value)) continue
    const entry = {}
    for (const field of ['size', 'mtimeMs', 'ctimeMs']) {
      if (typeof value[field] === 'number' && Number.isFinite(value[field])) entry[field] = value[field]
    }
    if (typeof value.hash === 'string' && /^[a-f0-9]{40}$/.test(value.hash)) entry.hash = value.hash
    if (value.binary === true) entry.binary = true
    if (value.large === true) entry.large = true
    result[key] = entry
    count += 1
  }
  return result
}

function sanitizeChanges(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw.slice(-40)) {
    if (!isRecord(item) || typeof item.path !== 'string' || item.path.length === 0 || item.path.length > 512) continue
    if (!['added', 'modified', 'deleted'].includes(item.action)) continue
    out.push({
      path: item.path,
      action: item.action,
      at: finiteOrNull(item.at) ?? 0,
      size: finiteOrNull(item.size),
    })
  }
  return out
}

function sanitizeJournal(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const item of raw.slice(-12)) {
    if (!isRecord(item)) continue
    out.push({
      at: finiteOrNull(item.at) ?? 0,
      trigger: typeof item.trigger === 'string' ? item.trigger.slice(0, 40) : 'unknown',
      changeCount: integerOr(item.changeCount, 0),
      summary: text(item.summary, 400),
    })
  }
  return out
}

function sanitizeObserver(raw) {
  const empty = emptyObservation()
  if (!isRecord(raw)) return empty
  const milestones = Array.isArray(raw.milestones) ? raw.milestones.flatMap((item) => {
    if (!isRecord(item) || typeof item.title !== 'string') return []
    const title = text(item.title, 160)
    if (!title) return []
    const status = ['done', 'active', 'pending'].includes(item.status) ? item.status : 'pending'
    const evidence = Array.isArray(item.evidence)
      ? item.evidence.filter(path => typeof path === 'string' && path !== '').map(path => path.slice(0, 512)).slice(0, 4)
      : []
    return [{ title, status, evidence }]
  }).slice(0, 10) : []
  const nextSteps = Array.isArray(raw.nextSteps) ? raw.nextSteps.flatMap((item) => {
    if (!isRecord(item) || typeof item.title !== 'string') return []
    const title = text(item.title, 240)
    if (!title) return []
    const files = Array.isArray(item.files)
      ? item.files.filter(path => typeof path === 'string' && path !== '').map(path => path.slice(0, 512)).slice(0, 4)
      : []
    return [{ title, reason: text(item.reason, 320), files }]
  }).slice(0, 8) : []
  const keyFiles = Array.isArray(raw.keyFiles) ? raw.keyFiles.flatMap((item) => {
    if (!isRecord(item)) return []
    const filePath = typeof item.path === 'string' ? item.path.slice(0, 512) : ''
    if (filePath === '') return []
    return [{ path: filePath, why: text(item.why, 160) }]
  }).slice(0, 8) : []
  const risks = Array.isArray(raw.risks) ? raw.risks.map(item => text(item, 320)).filter(Boolean).slice(0, 8) : []
  // Bottom technical layer for the model/next agent: `{ title, detail, files }`.
  // Older persisted state without it sanitizes to an empty list.
  const modelAdvice = Array.isArray(raw.modelAdvice) ? raw.modelAdvice.flatMap((item) => {
    if (!isRecord(item) || typeof item.title !== 'string') return []
    const title = text(item.title, 120)
    if (!title) return []
    const files = Array.isArray(item.files)
      ? item.files.filter(path => typeof path === 'string' && path !== '').map(path => path.slice(0, 512)).slice(0, 4)
      : []
    return [{ title, detail: text(item.detail, 600), files }]
  }).slice(0, 6) : []
  return {
    understanding: text(raw.understanding, 6_000),
    phase: text(raw.phase, 100),
    progress: finiteOrNull(raw.progress) === null ? null : Math.min(100, Math.max(0, Math.round(raw.progress))),
    confidence: ['high', 'medium', 'low'].includes(raw.confidence) ? raw.confidence : null,
    milestones,
    nextSteps,
    keyFiles,
    risks,
    handoff: text(raw.handoff, 1_400),
    changeSummary: text(raw.changeSummary, 500),
    modelAdvice,
    generatedAt: finiteOrNull(raw.generatedAt),
    model: isRecord(raw.model)
      && typeof raw.model.provider === 'string'
      && typeof raw.model.model === 'string'
      ? { provider: raw.model.provider.slice(0, 120), model: raw.model.model.slice(0, 160) }
      : null,
  }
}

function sanitizePressure(raw) {
  if (!isRecord(raw)) return null
  const pressureTokens = finiteOrNull(raw.pressureTokens)
  const contextWindow = finiteOrNull(raw.contextWindow)
  if (pressureTokens === null || contextWindow === null || contextWindow <= 0) return null
  return {
    ratio: Math.min(1, Math.max(0, pressureTokens / contextWindow)),
    pressureTokens,
    contextWindow,
    at: finiteOrNull(raw.at) ?? 0,
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : null,
    compactedAt: finiteOrNull(raw.compactedAt),
  }
}

function sanitizeLastHandoff(raw) {
  if (!isRecord(raw)) return null
  if (!VALID_REASON.has(raw.reason)) return null
  if (typeof raw.toSessionId !== 'string') return null
  return {
    at: finiteOrNull(raw.at) ?? 0,
    fromSessionId: typeof raw.fromSessionId === 'string' ? raw.fromSessionId : null,
    toSessionId: raw.toSessionId,
    reason: raw.reason,
  }
}

/**
 * Fold state for the host-only `project-observer` session projection.
 *
 * Reading per-session state through the projection registry replaces
 * deprecated ad-hoc session-log scans and keeps panel polling and pre-step
 * eligibility O(1) after the committed event stream advances the cell.
 */
function normalizeProjectionState(value) {
  const raw = isRecord(value) ? value : {}
  return {
    humanSeen: raw.humanSeen === true,
    assistantSeen: raw.assistantSeen === true,
    observerHandoffSeen: raw.observerHandoffSeen === true,
    observerHandoffAt: finiteOrNull(raw.observerHandoffAt),
  }
}

function foldProjectionState(state, event) {
  if (event === null || typeof event !== 'object') return state
  if (event.type === 'user/message') {
    const kind = event.data?.source?.kind
    if (kind === 'user') return state.humanSeen ? state : { ...state, humanSeen: true }
    if (kind === OBSERVER_SOURCE_KIND) {
      return {
        ...state,
        observerHandoffSeen: true,
        observerHandoffAt: finiteOrNull(event.time) ?? state.observerHandoffAt,
      }
    }
    return state
  }
  if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
    return state.assistantSeen ? state : { ...state, assistantSeen: true }
  }
  return state
}

const EMPTY_PROJECTION_STATE = Object.freeze({
  humanSeen: false,
  assistantSeen: false,
  observerHandoffSeen: false,
  observerHandoffAt: null,
})

function normalizeRecord(workspaceId, raw, now, indexCap = 2_000) {
  const source = isRecord(raw) ? raw : {}
  const enabled = source.enabled === true
  let status = VALID_STATUS.has(source.status) ? source.status : enabled ? 'idle' : 'disabled'
  if (!enabled) status = 'disabled'
  else if (['queued', 'scanning', 'analyzing'].includes(status)) status = 'idle'
  const settling = status === 'idle' || status === 'disabled'
  const error = enabled && status === 'error' && typeof source.error === 'string'
    ? source.error.slice(0, 1_000)
    : null
  const artifactIndex = sanitizeIndex(source.artifactIndex, indexCap)
  const observerBase = sanitizeObserver(source.observer)
  let snapshotOverrides = sanitizeSnapshotOverrides(source.snapshotOverrides)
  let snapshotEditedAt = finiteOrNull(source.snapshotEditedAt)
  if (Object.keys(snapshotOverrides).length > 0 && Object.keys(artifactIndex).length > 0) {
    // Re-ground stored manual edits against the persisted artifact index so a
    // path deleted while the plugin was offline cannot stay in the snapshot.
    snapshotOverrides = pruneOverrides(snapshotOverrides, {
      base: observerBase,
      index: artifactIndex,
      workspacePath: typeof source.path === 'string' ? source.path : '',
    })
  }
  if (Object.keys(snapshotOverrides).length === 0) snapshotEditedAt = null
  else if (snapshotEditedAt === null) snapshotEditedAt = finiteOrNull(source.updatedAt) ?? finiteOrNull(source.createdAt) ?? now
  const observer = mergeSnapshot(observerBase, snapshotOverrides)
  const handoffRecommended = source.handoffRecommended === true
  const handoffRecommendedFromSessionId = handoffRecommended
    && typeof source.handoffRecommendedFromSessionId === 'string'
    && source.handoffRecommendedFromSessionId !== ''
    && source.handoffRecommendedFromSessionId.length <= MAX_SESSION_ID_CHARS
    ? source.handoffRecommendedFromSessionId
    : null
  return {
    workspaceId,
    path: typeof source.path === 'string' ? source.path : '',
    title: typeof source.title === 'string' ? source.title : '',
    enabled,
    enabledAt: finiteOrNull(source.enabledAt),
    createdAt: finiteOrNull(source.createdAt) ?? now,
    updatedAt: finiteOrNull(source.updatedAt) ?? now,
    baselineDone: source.baselineDone === true,
    observationCount: integerOr(source.observationCount, 0),
    lastCheckedAt: finiteOrNull(source.lastCheckedAt),
    lastObservedAt: finiteOrNull(source.lastObservedAt),
    lastSessionId: typeof source.lastSessionId === 'string' ? source.lastSessionId : null,
    status,
    statusMessage: !settling && typeof source.statusMessage === 'string' ? source.statusMessage.slice(0, 200) : null,
    error,
    artifactIndex,
    scanTruncated: source.scanTruncated === true,
    fileCount: integerOr(source.fileCount, 0),
    textFileCount: integerOr(source.textFileCount, 0),
    // `observerBase` is the model/baseline output (persisted as `observer`);
    // `observer` is the effective snapshot (base + manual overrides).
    observer,
    observerBase,
    snapshotOverrides,
    snapshotEditedAt,
    recentChanges: sanitizeChanges(source.recentChanges),
    journal: sanitizeJournal(source.journal),
    pressure: sanitizePressure(source.pressure),
    handoffRecommended,
    handoffRecommendedFromSessionId,
    lastHandoff: sanitizeLastHandoff(source.lastHandoff),
    compactedAt: finiteOrNull(source.compactedAt),
    excludedSessionIds: sanitizeExcludedSessionIds(source.excludedSessionIds),
  }
}

function defaultRecord(workspace, now, indexCap = 2_000) {
  return normalizeRecord(workspace.id, {
    path: workspace.path,
    title: workspace.title,
    enabled: false,
    status: 'disabled',
    createdAt: now,
    updatedAt: now,
  }, now, indexCap)
}

function defaultChangeSummary(scan, trigger, language) {
  const zh = language !== 'en'
  if (scan.mode === 'baseline') return zh
    ? `建立初始基线：记录了 ${scan.fileCount} 个文件（${scan.textFileCount} 个文本候选）。`
    : `Initial baseline recorded for ${scan.fileCount} files (${scan.textFileCount} text candidates).`
  const added = scan.added?.length ?? 0
  const modified = scan.modified?.length ?? 0
  const deleted = scan.deleted?.length ?? 0
  if (zh) return `检测到 ${scan.changes.length} 个文件变化（新增 ${added}，修改 ${modified}，删除 ${deleted}），触发：${trigger}。`
  return `${scan.changes.length} file changes observed (${added} added, ${modified} modified, ${deleted} deleted), trigger: ${trigger}.`
}

/** One engine instance owns the observer lifecycle for a Host plugin load. */
export class ObserverEngine {
  /**
   * @param {import('@deepseek-ai/cordis').Context} ctx Host plugin context.
   * @param {unknown} rawConfig Loader row config.
   */
  constructor(ctx, rawConfig) {
    this.ctx = ctx
    this.config = resolveConfig(rawConfig)
    let profileHome
    try {
      profileHome = getService(ctx, 'profileContext')?.home
    } catch {
      profileHome = undefined
    }
    const home = typeof profileHome === 'string' && profileHome.trim() !== ''
      ? profileHome.trim()
      : process.env.DSH_HOME !== undefined && process.env.DSH_HOME.trim() !== ''
        ? process.env.DSH_HOME.trim()
        : path.join(os.homedir(), '.dsh')
    // Harness-home convention for durable plugin state: $DSH_HOME/state/<owner>/.
    this.stateFile = path.join(home, STATE_FILE_RELATIVE)
    this.stateDir = path.dirname(this.stateFile)
    /** @type {Map<string, object>} */
    this.workspaces = new Map()
    this.projection = null
    this.runtime = {
      disposed: false,
      busy: new Map(),
      timers: new Map(),
      rerun: new Set(),
      injectionCache: new Map(),
      pendingInjections: new Map(),
      nonNewSessions: new Set(),
      tickTimer: null,
      tickRunning: false,
      writeTimer: null,
      writing: null,
      writeAgain: false,
      dirty: false,
    }
    this.loadState()
  }

  /**
   * Register the host-only session projection before listeners and scans start.
   * Must be awaited during plugin activation so every read below is ready.
   */
  async initProjection() {
    if (this.projection !== null) return
    this.projection = await registerHostProjection(this.ctx, {
      key: PROJECTION_KEY,
      stateVersion: PROJECTION_VERSION,
      stateSchema: { parse: value => normalizeProjectionState(value) },
      init: () => ({ ...EMPTY_PROJECTION_STATE }),
      apply: foldProjectionState,
    })
  }

  projectionState(session) {
    if (this.projection === null || session === undefined || session === null) return null
    try {
      return normalizeProjectionState(this.projection.stateOf(session))
    } catch (error) {
      this.logWarn('session projection read failed', error)
      return null
    }
  }

  logWarn(message, error) {
    const detail = error === undefined ? '' : `: ${errorMessage(error)}`
    try {
      const logger = this.ctx.logger
      if (logger !== undefined && typeof logger.warn === 'function') logger.warn(`project-observer: ${message}${detail}`)
      else console.warn(`project-observer: ${message}${detail}`)
    } catch {
      // Logging must never break observation or request handling.
    }
  }

  // ---- durable state -------------------------------------------------------

  loadState() {
    let parsed
    try {
      parsed = JSON.parse(readFileSync(this.stateFile, 'utf8'))
    } catch (error) {
      if (error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return
      this.logWarn('state file could not be read; starting with empty observer memory', error)
      try {
        renameSync(this.stateFile, `${this.stateFile}.corrupt-${Date.now()}`)
      } catch {
        // A failed backup must not prevent the plugin from loading.
      }
      return
    }
    if (!isRecord(parsed) || !isRecord(parsed.workspaces)) return
    const now = Date.now()
    for (const [workspaceId, raw] of Object.entries(parsed.workspaces)) {
      if (typeof workspaceId !== 'string' || workspaceId.length === 0 || workspaceId.length > 128) continue
      this.workspaces.set(workspaceId, normalizeRecord(workspaceId, raw, now, this.config.maxScanFiles))
    }
  }

  serialize() {
    const workspaces = {}
    for (const [workspaceId, record] of this.workspaces) {
      workspaces[workspaceId] = {
        workspaceId: record.workspaceId,
        path: record.path,
        title: record.title,
        enabled: record.enabled,
        enabledAt: record.enabledAt,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        baselineDone: record.baselineDone,
        observationCount: record.observationCount,
        lastCheckedAt: record.lastCheckedAt,
        lastObservedAt: record.lastObservedAt,
        lastSessionId: record.lastSessionId,
        status: record.status,
        statusMessage: record.statusMessage,
        error: record.error,
        artifactIndex: record.artifactIndex,
        scanTruncated: record.scanTruncated,
        fileCount: record.fileCount,
        textFileCount: record.textFileCount,
        // Persist the observer base so older readers still see the model
        // output; the effective snapshot is rebuilt from base + overrides.
        observer: record.observerBase,
        snapshotOverrides: record.snapshotOverrides,
        snapshotEditedAt: record.snapshotEditedAt,
        recentChanges: record.recentChanges,
        journal: record.journal,
        pressure: record.pressure,
        handoffRecommended: record.handoffRecommended,
        handoffRecommendedFromSessionId: record.handoffRecommendedFromSessionId,
        lastHandoff: record.lastHandoff,
        compactedAt: record.compactedAt,
        excludedSessionIds: record.excludedSessionIds,
      }
    }
    return { workspaces }
  }

  /**
   * Re-ground stored overrides against the current artifact index after a new
   * observation commits (or a baseline is replaced). Grounded paths stay,
   * deleted ones are dropped, a path override that emptied out while the base
   * still cites paths is dropped, and overrides equal to the fresh base are
   * removed. `snapshotEditedAt` only clears when overrides become empty; a
   * surviving override keeps its last user-edit timestamp.
   */
  pruneRecordOverrides(record, index, workspacePath) {
    if (Object.keys(record.snapshotOverrides).length === 0) return false
    const pruned = pruneOverrides(record.snapshotOverrides, { base: record.observerBase, index, workspacePath })
    if (isDeepStrictEqual(pruned, record.snapshotOverrides)) return false
    record.snapshotOverrides = pruned
    if (Object.keys(pruned).length === 0) record.snapshotEditedAt = null
    else if (record.snapshotEditedAt === null) record.snapshotEditedAt = Date.now()
    return true
  }

  schedulePersist(delay = 200) {
    if (this.runtime.disposed) return
    this.runtime.dirty = true
    if (this.runtime.writeTimer !== null) return
    this.runtime.writeTimer = setTimeout(() => {
      this.runtime.writeTimer = null
      void this.flushPersist()
    }, delay)
    this.runtime.writeTimer.unref?.()
  }

  flushPersist() {
    if (this.runtime.writeTimer !== null) {
      clearTimeout(this.runtime.writeTimer)
      this.runtime.writeTimer = null
    }
    if (this.runtime.writing !== null) {
      this.runtime.writeAgain = true
      return this.runtime.writing
    }
    this.runtime.writing = (async () => {
      try {
        do {
          this.runtime.writeAgain = false
          if (!this.runtime.dirty) break
          this.runtime.dirty = false
          const payload = `${JSON.stringify(this.serialize(), null, 2)}\n`
          await mkdir(this.stateDir, { recursive: true, mode: 0o700 })
          const temporary = `${this.stateFile}.${process.pid}.tmp`
          await writeFile(temporary, payload, { encoding: 'utf8', mode: 0o600 })
          await rename(temporary, this.stateFile)
        } while (this.runtime.writeAgain && !this.runtime.disposed)
      } catch (error) {
        this.logWarn('failed to persist observer state', error)
        this.runtime.dirty = true
      }
    })().finally(() => {
      this.runtime.writing = null
    })
    return this.runtime.writing
  }

  flushPersistSync() {
    try {
      mkdirSync(this.stateDir, { recursive: true, mode: 0o700 })
      const temporary = `${this.stateFile}.${process.pid}.sync.tmp`
      writeFileSync(temporary, `${JSON.stringify(this.serialize(), null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(temporary, this.stateFile)
    } catch (error) {
      this.logWarn('failed to flush observer state during shutdown', error)
    }
  }

  // ---- identity and registry resolution ------------------------------------

  resolveWorkspaceById(workspaceId) {
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) return undefined
    try {
      return this.ctx.workspaceRegistry.get(workspaceId)
    } catch {
      return undefined
    }
  }

  sessionOf(sessionId) {
    const live = getAgent(this.ctx, sessionId)?.session
    if (live !== undefined) return live
    return getSession(this.ctx, sessionId)
  }

  resolveWorkspaceForSession(sessionId, session = undefined) {
    const live = session ?? this.sessionOf(sessionId)
    const cwd = sessionDirectory(this.ctx, live)
    let all = []
    try {
      all = this.ctx.workspaceRegistry.list()
    } catch {
      return undefined
    }
    if (typeof cwd === 'string' && cwd !== '') {
      const byPath = all.find(workspace => workspace.path === cwd)
      if (byPath !== undefined) return byPath
    }
    return all.find(workspace => Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId))
  }

  getRecord(workspace) {
    let record = this.workspaces.get(workspace.id)
    if (record === undefined) {
      record = defaultRecord(workspace, Date.now(), this.config.maxScanFiles)
      this.workspaces.set(workspace.id, record)
      return record
    }
    if (record.path !== workspace.path || record.title !== workspace.title) {
      record.path = workspace.path
      record.title = workspace.title
    }
    return record
  }

  // ---- public engine lifecycle ---------------------------------------------

  start() {
    if (this.runtime.disposed || this.runtime.tickTimer !== null) return
    this.runtime.tickTimer = setInterval(() => { void this.tick() }, this.config.scanIntervalMs)
    this.runtime.tickTimer.unref?.()
    let delay = 0
    for (const [workspaceId, record] of this.workspaces) {
      if (!record.enabled) continue
      const workspace = this.resolveWorkspaceById(workspaceId)
      if (workspace === undefined) continue
      // Startup scans resume watching; if nothing changed they do not call the model.
      this.scheduleObserve(workspaceId, 'startup', delay)
      delay += 250
    }
  }

  async tick() {
    if (this.runtime.disposed || this.runtime.tickRunning) return
    this.runtime.tickRunning = true
    try {
      for (const [workspaceId, record] of this.workspaces) {
        if (!record.enabled) continue
        const workspace = this.resolveWorkspaceById(workspaceId)
        if (workspace === undefined) continue
        if (this.runtime.busy.has(workspaceId)) {
          this.runtime.rerun.add(workspaceId)
          continue
        }
        this.scheduleObserve(workspaceId, 'periodic', 0)
      }
    } finally {
      this.runtime.tickRunning = false
    }
  }

  async dispose() {
    if (this.runtime.disposed) return
    this.runtime.disposed = true
    if (this.runtime.tickTimer !== null) {
      clearInterval(this.runtime.tickTimer)
      this.runtime.tickTimer = null
    }
    for (const timer of this.runtime.timers.values()) clearTimeout(timer)
    this.runtime.timers.clear()
    for (const busy of this.runtime.busy.values()) {
      try {
        busy.controller.abort(new Error('project-observer disposed'))
      } catch {
        // Ignore abort failures during teardown.
      }
    }
    if (this.runtime.writeTimer !== null) {
      clearTimeout(this.runtime.writeTimer)
      this.runtime.writeTimer = null
    }
    // Let an in-flight async write finish before the final synchronous write,
    // so an older snapshot can never rename over the newest state.
    if (this.runtime.writing !== null) {
      try {
        await this.runtime.writing
      } catch {
        // flushPersistSync below still writes the latest in-memory snapshot.
      }
    }
    this.flushPersistSync()
    if (this.projection !== null) {
      try {
        await this.projection.dispose?.()
      } catch {
        // The fiber's own effect disposal remains the authority on unload.
      }
      this.projection = null
    }
  }

  // ---- scheduling and observation ------------------------------------------

  scheduleObserve(workspaceId, trigger, delayMs = 0) {
    if (this.runtime.disposed) return
    const record = this.workspaces.get(workspaceId)
    if (record === undefined || !record.enabled) return
    if (this.runtime.busy.has(workspaceId)) {
      this.runtime.rerun.add(workspaceId)
      return
    }
    if (delayMs > 0) {
      const previous = this.runtime.timers.get(workspaceId)
      if (previous !== undefined) clearTimeout(previous)
      // Debounce: keep the trigger label of the latest cause.
      const timer = setTimeout(() => {
        this.runtime.timers.delete(workspaceId)
        this.scheduleObserve(workspaceId, trigger, 0)
      }, delayMs)
      timer.unref?.()
      this.runtime.timers.set(workspaceId, timer)
      return
    }
    const pending = this.runtime.timers.get(workspaceId)
    if (pending !== undefined) {
      clearTimeout(pending)
      this.runtime.timers.delete(workspaceId)
    }
    void this.observe(workspaceId, trigger)
  }

  async observe(workspaceId, trigger) {
    if (this.runtime.disposed) return
    const record = this.workspaces.get(workspaceId)
    if (record === undefined || !record.enabled) return
    if (this.runtime.busy.has(workspaceId)) {
      this.runtime.rerun.add(workspaceId)
      return
    }
    const workspace = this.resolveWorkspaceById(workspaceId)
    if (workspace === undefined) {
      record.status = 'error'
      record.statusMessage = null
      record.error = this.config.language === 'en'
        ? 'The workspace is no longer registered.'
        : '该工作区已不存在或不可用。'
      record.updatedAt = Date.now()
      this.schedulePersist()
      return
    }
    record.path = workspace.path
    record.title = workspace.title
    const abort = new AbortController()
    const task = this.runObservation(record, workspace, trigger, abort)
      .catch((error) => {
        if (this.runtime.disposed || !record.enabled) return
        if (abort.signal.aborted) return
        record.status = 'error'
        record.statusMessage = null
        record.error = errorMessage(error)
        record.updatedAt = Date.now()
        this.schedulePersist()
        this.logWarn(`observation failed for workspace ${workspaceId}`, error)
      })
    this.runtime.busy.set(workspaceId, { controller: abort, promise: task })
    try {
      await task
    } finally {
      this.runtime.busy.delete(workspaceId)
      if (!this.runtime.disposed && this.runtime.rerun.delete(workspaceId)) {
        const current = this.workspaces.get(workspaceId)
        if (current !== undefined && current.enabled) this.scheduleObserve(workspaceId, 'rerun', 0)
      }
    }
  }

  async runObservation(record, workspace, trigger, abort) {
    const now = Date.now()
    record.updatedAt = now
    record.error = null
    record.status = 'scanning'
    record.statusMessage = this.config.language === 'en' ? 'Scanning project artifacts…' : '正在扫描项目成果…'

    const scan = await scanWorkspace({
      workspacePath: workspace.path,
      previousIndex: record.artifactIndex,
      baselineDone: record.baselineDone,
      config: this.config,
    })
    if (abort.signal.aborted || this.runtime.disposed || !record.enabled) return
    record.lastCheckedAt = scan.scannedAt

    if (scan.mode === 'delta' && scan.changes.length === 0) {
      // No artifact change: keep the existing understanding and avoid a model call.
      record.artifactIndex = scan.index
      record.fileCount = scan.fileCount
      record.textFileCount = scan.textFileCount
      record.scanTruncated = scan.truncated
      record.status = 'idle'
      record.statusMessage = null
      record.error = null
      record.updatedAt = Date.now()
      this.schedulePersist()
      return
    }

    if (scan.mode === 'baseline' && scan.fileCount === 0) {
      const zh = this.config.language !== 'en'
      const at = Date.now()
      record.artifactIndex = scan.index
      record.fileCount = 0
      record.textFileCount = 0
      record.scanTruncated = scan.truncated
      record.baselineDone = true
      record.observationCount += 1
      record.lastObservedAt = at
      record.recentChanges = []
      record.observerBase = {
        ...emptyObservation(),
        understanding: zh
          ? '工作区目前没有可观测的项目文件产物。项目观测者（预览版）会继续等待项目产出，并在文件出现后基于成果更新判断。'
          : 'The workspace currently has no observable project artifacts. Project Observer will keep watching and update its assessment when files appear.',
        phase: zh ? '等待项目产出' : 'Waiting for project output',
        changeSummary: zh ? '工作区为空或仅包含被忽略的隐藏/依赖文件。' : 'The workspace is empty or contains only ignored hidden/dependency files.',
        generatedAt: at,
        model: null,
      }
      this.pruneRecordOverrides(record, record.artifactIndex, workspace.path)
      record.observer = mergeSnapshot(record.observerBase, record.snapshotOverrides)
      record.journal = [...record.journal, {
        at,
        trigger,
        changeCount: 0,
        summary: record.observer.changeSummary,
      }].slice(-8)
      record.status = 'idle'
      record.statusMessage = null
      record.error = null
      record.updatedAt = at
      this.schedulePersist()
      return
    }

    record.status = 'analyzing'
    record.statusMessage = this.config.language === 'en'
      ? 'Updating the project assessment in the isolated observer context…'
      : '正在独立观测上下文中更新项目进展判断…'
    record.updatedAt = Date.now()
    const prompt = buildObservationPrompt({
      workspace: { title: workspace.title, path: workspace.path },
      previous: record.observer,
      scan,
      trigger,
      now: Date.now(),
      config: this.config,
    })
    const route = await this.resolveModelRoute(workspace)
    const raw = await this.callModel(route, prompt, abort.signal)
    if (abort.signal.aborted || this.runtime.disposed || !record.enabled) return
    const knownPaths = new Set(Object.keys(scan.index))
    const fallbackPaths = scan.mode === 'baseline'
      ? (scan.excerpts ?? []).map(excerpt => excerpt.path)
      : [...(scan.added ?? []), ...(scan.modified ?? [])].map(change => change.path)
    const parsed = parseObserverResponse(raw, record.observer, {
      knownPaths,
      workspacePath: workspace.path,
      language: this.config.language,
      fallbackPaths,
    })
    if (parsed === null) {
      throw new Error(this.config.language === 'en'
        ? 'The Project Observer model returned an empty response.'
        : '项目观测者（预览版）的观测模型返回了空响应。')
    }
    const observation = parsed.observation
    const observedAt = Date.now()
    observation.generatedAt = observedAt
    observation.model = { provider: route.provider, model: route.model }
    if (!observation.changeSummary) observation.changeSummary = defaultChangeSummary(scan, trigger, this.config.language)

    record.artifactIndex = scan.index
    record.baselineDone = true
    record.fileCount = scan.fileCount
    record.textFileCount = scan.textFileCount
    record.scanTruncated = scan.truncated
    record.observerBase = observation
    // Manual overrides survive automatic observations; their paths are
    // re-grounded against the fresh index before the effective snapshot is
    // rebuilt.
    this.pruneRecordOverrides(record, record.artifactIndex, workspace.path)
    record.observer = mergeSnapshot(record.observerBase, record.snapshotOverrides)
    record.observationCount += 1
    record.lastObservedAt = observedAt
    // Keep the newest changes first so the panel and handoff never drop the
    // latest work in favor of older entries or deletion-heavy tails.
    record.recentChanges = (scan.changes ?? [])
      .map(change => ({
        path: change.path,
        action: change.action,
        at: finiteOrNull(change.mtimeMs) ?? observedAt,
        size: finiteOrNull(change.size),
      }))
      .sort((left, right) => right.at - left.at || left.path.localeCompare(right.path))
      .slice(0, 20)
    record.journal = [...record.journal, {
      at: observedAt,
      trigger,
      changeCount: Array.isArray(scan.changes) ? scan.changes.length : 0,
      summary: observation.changeSummary,
    }].slice(-8)
    record.status = 'idle'
    record.statusMessage = null
    record.error = null
    record.updatedAt = observedAt
    this.schedulePersist()
  }

  async resolveModelRoute(workspace) {
    if (this.config.provider !== '' && this.config.model !== '') {
      return { provider: this.config.provider, model: this.config.model }
    }
    for (const agent of listAgents(this.ctx)) {
      if (agent.session?.header?.origin !== undefined) continue
      const agentWorkspace = this.resolveWorkspaceForSession(agent.id, agent.session)
      if (agentWorkspace?.id !== workspace.id) continue
      const selection = agentModelSelection(agent)
      if (selection !== undefined && selection.provider && selection.model) {
        return { provider: selection.provider, model: selection.model }
      }
    }
    const fallback = defaultModelSelection(this.ctx)
    if (fallback !== undefined && fallback.provider && fallback.model) {
      return { provider: fallback.provider, model: fallback.model }
    }
    for (const provider of listProviderRoutes(this.ctx)) {
      try {
        const models = await listProviderModels(this.ctx, provider.id)
        if (models.length > 0) return { provider: provider.id, model: models[0].id }
      } catch {
        // One provider's catalog failure must not hide a later usable route.
      }
    }
    throw new Error(this.config.language === 'en'
      ? 'No model route is available for Project Observer. Configure the default model or set provider/model in the plugin config.'
      : '项目观测者（预览版）没有可用的模型路由。请配置默认模型，或在插件配置中同时设置 provider 和 model。')
  }

  async callModel(route, prompt, signal) {
    return streamAuxiliaryText(this.ctx, route, {
      system: prompt.system,
      user: prompt.user,
      maxTokens: this.config.maxOutputTokens,
      timeoutMs: this.config.llmTimeoutMs,
      signal,
      language: this.config.language,
    })
  }

  // ---- session events, pressure and handoff injection ----------------------

  hasBriefing(record) {
    return record.baselineDone
      && (record.observer.understanding !== '' || record.observer.handoff !== '')
  }

  readPressure(session, allowMeasure) {
    return readSessionPressure(this.ctx, session, { measure: allowMeasure === true })
  }

  updatePressure(record, session, now) {
    if (!isSessionObserved(record, session.id)) return
    const pressure = this.readPressure(session, true)
    if (pressure === null) return
    record.pressure = {
      ...pressure,
      at: now,
      sessionId: session.id,
      compactedAt: record.compactedAt ?? null,
    }
    if (pressure.ratio >= this.config.pressureThreshold) {
      record.handoffRecommended = true
      record.handoffRecommendedFromSessionId = session.id
    }
  }

  injectionFor(session) {
    const cached = this.runtime.injectionCache.get(session.id)
    if (cached !== undefined) return cached
    const state = this.projectionState(session)
    if (state !== null && state.observerHandoffSeen) {
      const info = { at: finiteOrNull(state.observerHandoffAt) ?? Date.now(), workspaceId: null }
      this.runtime.injectionCache.set(session.id, info)
      return info
    }
    return null
  }

  isNewConversation(session) {
    const state = this.projectionState(session)
    if (state === null) return false
    return !state.humanSeen && !state.assistantSeen && !state.observerHandoffSeen
  }

  handleSessionEvent(session, event) {
    if (this.runtime.disposed || session === undefined || session === null) return
    if (session.header?.origin !== undefined) return
    if (event.type === 'user/message' && isObserverMessageEvent(event)) {
      // Our own committed handoff message. Only this committed event proves the
      // handoff actually entered the conversation: a pre-step insertion can be
      // dropped if admission never happens, so handoff state is recorded here.
      // No user text is read.
      try {
        const workspace = this.resolveWorkspaceForSession(session.id, session)
        if (workspace === undefined) return
        const record = this.workspaces.get(workspace.id)
        if (record === undefined) return
        const at = finiteOrNull(event.time) ?? Date.now()
        const source = event.data?.source !== null && typeof event.data?.source === 'object' ? event.data.source : {}
        const sourceReason = VALID_REASON.has(source.reason) ? source.reason : 'new-session'
        const sourcePrevious = typeof source.previousSessionId === 'string' ? source.previousSessionId : null
        this.runtime.injectionCache.set(session.id, { at, workspaceId: workspace.id })
        this.runtime.pendingInjections.delete(session.id)
        record.lastHandoff = {
          at,
          fromSessionId: sourcePrevious,
          toSessionId: session.id,
          reason: sourceReason,
        }
        record.handoffRecommended = false
        record.handoffRecommendedFromSessionId = null
        record.lastSessionId = session.id
        record.updatedAt = Date.now()
        this.schedulePersist()
      } catch (error) {
        this.logWarn('failed to record committed observer handoff', error)
      }
      return
    }
    const isTurnEnd = event.type === 'turn/end'
    const isWorkspaceChanges = event.type === 'workspace/changes'
    const isCompaction = typeof event.type === 'string' && event.type.startsWith('compaction/')
    if (!isTurnEnd && !isWorkspaceChanges && !isCompaction) return
    try {
      const workspace = this.resolveWorkspaceForSession(session.id, session)
      if (workspace === undefined) return
      const record = this.workspaces.get(workspace.id)
      if (record === undefined || !record.enabled) return
      // Excluded conversations are outside the observation scope: their turn,
      // workspace-change and compaction events are ignored entirely (no scan
      // scheduling, pressure update, recommendation, or lastSessionId update).
      // The one exception is turn-end reconciliation of a manual injection:
      // manual injection is still allowed for excluded conversations, so a
      // claimed-then-rejected manual message must not leave `injectionPending`
      // stuck. Reconciliation touches only the runtime pending mark (and
      // persists it when cleared); no scope-related state is updated.
      if (!isSessionObserved(record, session.id)) {
        if (isTurnEnd) this.reconcilePendingInjection(session)
        return
      }
      const now = Date.now()
      record.lastSessionId = session.id
      record.updatedAt = now
      if (isTurnEnd) {
        this.reconcilePendingInjection(session)
        this.updatePressure(record, session, now)
        this.scheduleObserve(workspace.id, 'turn-end', this.config.turnDebounceMs)
      } else if (isWorkspaceChanges) {
        this.scheduleObserve(workspace.id, 'turn-end', this.config.turnDebounceMs)
      } else if (isCompaction) {
        // A compaction marker means the conversation approached or crossed its
        // context budget; recommend a new conversation and record why.
        if (event.type === 'compaction/start' || event.type === 'compaction/end' || event.type === 'compaction/summary') {
          record.compactedAt = now
          record.handoffRecommended = true
          record.handoffRecommendedFromSessionId = session.id
          if (record.pressure !== null) record.pressure.compactedAt = now
          this.updatePressure(record, session, now)
        }
      }
      this.schedulePersist()
    } catch (error) {
      this.logWarn('session event handling failed', error)
    }
  }

  async handlePreStep(payload, next) {
    const decision = await next()
    try {
      if (decision.kind === 'reject' || payload?.signal?.aborted) return decision
      if (!this.config.autoHandoff || this.runtime.disposed) return decision
      const agent = payload?.agent
      const session = agent?.session
      if (session === undefined || session === null) return decision
      if (session.header?.origin !== undefined || session.header?.isSeeded === true) return decision
      if (this.runtime.nonNewSessions.has(session.id)) return decision
      if (decision.messages.some(isObserverMessage)) {
        this.runtime.nonNewSessions.add(session.id)
        return decision
      }
      // Only a new conversation with an actual human prompt receives the
      // handoff. Nothing here inspects user text; only message sources/kinds.
      const claimed = Array.isArray(payload.messages) ? payload.messages : []
      if (!claimed.some(message => message?.source?.kind === 'user')) return decision
      if (decision.messages.length === 0) return decision
      const prior = this.projectionState(session)
      if (prior === null) return decision
      if (prior.observerHandoffSeen || prior.humanSeen || prior.assistantSeen) {
        this.runtime.nonNewSessions.add(session.id)
        return decision
      }
      const workspace = this.resolveWorkspaceForSession(session.id, session)
      if (workspace === undefined) return decision
      const record = this.workspaces.get(workspace.id)
      if (record === undefined || !record.enabled) return decision
      // Excluded conversations receive no automatic handoff and trigger no
      // baseline catch-up scan; manual panel injection stays available.
      if (!isSessionObserved(record, session.id)) return decision
      if (!this.hasBriefing(record)) {
        this.scheduleObserve(workspace.id, 'new-session', 0)
        return decision
      }
      const now = Date.now()
      const highPressure = recommendationActive(record)
        || (pressureCounts(record)
          && record.pressure.sessionId !== session.id
          && record.pressure.ratio >= this.config.pressureThreshold)
      // Automatic handoff happens for the context-full case the observer was
      // built for: a new conversation after the previous one approached its
      // limit (or after a compaction). A new conversation without that signal
      // can still receive a handoff manually from the panel.
      if (!highPressure) return decision
      const reason = 'pressure'
      const previousSessionId = previousConversationId(record, session.id)
      const { message } = buildHandoffMessage({
        state: record,
        workspace: { workspaceId: workspace.id, title: workspace.title, path: workspace.path },
        reason,
        previousSessionId,
        language: this.config.language,
        now,
      })
      let lastClaimed = -1
      for (let index = decision.messages.length - 1; index >= 0; index -= 1) {
        if (claimed.includes(decision.messages[index])) {
          lastClaimed = index
          break
        }
      }
      const insertAt = lastClaimed === -1 ? decision.messages.length : lastClaimed + 1
      const messages = decision.messages.slice()
      messages.splice(insertAt, 0, message)
      // The inserted message is not durable until the loop admits it after
      // request preparation. Record the handoff only when its committed
      // user/message event arrives in handleSessionEvent; a failed admission
      // therefore leaves the recommendation intact and can be retried.
      return { ...decision, messages }
    } catch (error) {
      this.logWarn('handoff injection during pre-step failed', error)
      return decision
    }
  }

  handleAgentDisposed(agent) {
    const id = agent?.id ?? agent?.session?.id
    if (typeof id !== 'string') return
    this.runtime.pendingInjections.delete(id)
    this.runtime.nonNewSessions.delete(id)
    this.runtime.injectionCache.delete(id)
  }

  /**
   * A claimed manual handoff can disappear if its step is rejected before
   * admission (no discarded event, no user/message). On turn end, clear the
   * pending marker unless the message is still queued or was committed, so the
   * Inject action and automatic-handoff eligibility cannot stick.
   */
  reconcilePendingInjection(session) {
    const pending = this.runtime.pendingInjections.get(session.id)
    if (pending === undefined) return
    const projection = this.projectionState(session)
    if (projection !== null && projection.observerHandoffSeen) {
      this.runtime.pendingInjections.delete(session.id)
      this.runtime.nonNewSessions.delete(session.id)
      return
    }
    let stillQueued = false
    try {
      const agent = getAgent(this.ctx, session.id)
      const inbox = agent?.inbox
      if (inbox !== undefined && typeof pending.messageId === 'string') {
        const queued = [...(inbox.nextStep ?? []), ...(inbox.nextTurn ?? [])]
        stillQueued = queued.some(message => message?.id === pending.messageId)
      }
    } catch {
      stillQueued = false
    }
    if (stillQueued) return
    this.runtime.pendingInjections.delete(session.id)
    this.runtime.nonNewSessions.delete(session.id)
    const record = this.workspaces.get(pending.workspaceId)
    if (record !== undefined) {
      record.updatedAt = Date.now()
      this.schedulePersist(50)
    }
  }

  /** Clear a queued manual handoff when its inbox message is discarded. */
  handleInboxDiscarded(agent, message) {
    if (!isObserverMessage(message)) return
    const id = agent?.id ?? agent?.session?.id
    if (typeof id !== 'string') return
    const pending = this.runtime.pendingInjections.get(id)
    if (pending === undefined) return
    this.runtime.pendingInjections.delete(id)
    this.runtime.nonNewSessions.delete(id)
    const record = this.workspaces.get(pending.workspaceId)
    if (record !== undefined && record.enabled) {
      record.updatedAt = Date.now()
      this.schedulePersist()
    }
  }

  // ---- client HTTP operations ----------------------------------------------

  resolveTarget({ workspaceId, sessionId }) {
    let session
    if (typeof sessionId === 'string' && sessionId !== '') {
      session = this.sessionOf(sessionId)
      if (session === undefined) throw new ObserverError('session-not-found', 'Session not found.', 404)
    }
    let workspace
    if (typeof workspaceId === 'string' && workspaceId !== '') {
      workspace = this.resolveWorkspaceById(workspaceId)
      if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
    } else if (session !== undefined) {
      workspace = this.resolveWorkspaceForSession(session.id, session)
    }
    return { workspace, session }
  }

  view(workspace, session) {
    const now = Date.now()
    if (workspace === undefined) {
      return { ok: true, apiVersion: WIRE_API_VERSION, now, workspace: null, observer: null }
    }
    const record = this.getRecord(workspace)
    const liveAgent = session !== undefined ? getAgent(this.ctx, session.id) : undefined
    const sessionView = session === undefined ? null : this.buildSessionView(record, session, liveAgent !== undefined)
    // A recorded pressure figure belongs to the conversation that produced it.
    // Do not show another conversation's pressure as this panel's own reading;
    // the new conversation starts without a pressure figure until it records one.
    // Workspace-only views also hide pressure recorded by an excluded source.
    let pressureForView = null
    if (session === undefined) {
      pressureForView = pressureCounts(record) ? record.pressure : null
    } else if (record.pressure !== null && record.pressure.sessionId === session.id) {
      pressureForView = record.pressure
    }
    return {
      ok: true,
      apiVersion: WIRE_API_VERSION,
      now,
      workspace: {
        workspaceId: workspace.id,
        title: workspace.title,
        path: workspace.path,
        enabled: record.enabled,
      },
      observer: {
        status: record.enabled ? record.status : 'disabled',
        statusMessage: record.statusMessage,
        error: record.error,
        enabled: record.enabled,
        updatedAt: record.updatedAt,
        lastCheckedAt: record.lastCheckedAt,
        lastObservedAt: record.lastObservedAt,
        observationCount: record.observationCount,
        baselineReady: record.baselineDone,
        fileCount: record.fileCount,
        textFileCount: record.textFileCount,
        scanTruncated: record.scanTruncated,
        phase: record.observer.phase,
        progress: record.observer.progress,
        confidence: record.observer.confidence,
        understanding: record.observer.understanding,
        milestones: record.observer.milestones,
        nextSteps: record.observer.nextSteps,
        keyFiles: record.observer.keyFiles,
        risks: record.observer.risks,
        handoff: record.observer.handoff,
        changeSummary: record.observer.changeSummary,
        modelAdvice: record.observer.modelAdvice,
        model: record.observer.model,
        snapshotEdit: snapshotEditView(record.snapshotOverrides, record.snapshotEditedAt),
        recentChanges: record.recentChanges,
        journal: record.journal,
        pressure: pressureForView,
        currentPressure: sessionView?.currentPressure ?? null,
        handoffRecommended: recommendationActive(record),
        lastHandoff: record.lastHandoff,
        session: sessionView,
        scope: this.buildScopeView(workspace, session, record),
        config: {
          scanIntervalMs: this.config.scanIntervalMs,
          pressureThreshold: this.config.pressureThreshold,
          autoHandoff: this.config.autoHandoff,
          autoOpen: this.config.autoOpen,
          language: this.config.language,
        },
        privacy: {
          reads: 'workspace-artifacts-only',
          readsUserRequests: false,
          localStateOnly: true,
          modelReceivesArtifactExcerpts: true,
          stateFile: STATE_FILE_RELATIVE,
        },
      },
    }
  }

  buildSessionView(record, session, live) {
    const injection = this.injectionFor(session)
    const pending = this.runtime.pendingInjections.get(session.id)
    const isNew = this.isNewConversation(session)
    const currentPressure = record.enabled ? this.readPressure(session, false) : null
    const handoffEligible = session.header?.origin === undefined && session.header?.isSeeded !== true
    const scopeIncluded = isSessionObserved(record, session.id)
    const pressureRecommended = recommendationActive(record)
      || (pressureCounts(record)
        && record.pressure.sessionId !== session.id
        && record.pressure.ratio >= this.config.pressureThreshold)
    const autoHandoffReady = record.enabled
      && this.config.autoHandoff
      && handoffEligible
      && scopeIncluded
      && this.hasBriefing(record)
      && isNew
      && pressureRecommended
      && injection === null
      && pending === undefined
    return {
      sessionId: session.id,
      scopeIncluded,
      handoffInjected: injection !== null,
      handoffInjectedAt: injection?.at ?? null,
      injectionPending: pending !== undefined,
      isNewConversation: isNew,
      handoffEligible,
      autoHandoffReady,
      isLive: live,
      currentPressure,
    }
  }

  /**
   * Build the observed-conversation scope metadata view.
   *
   * Only session ids plus metadata available from Host headers are exposed:
   * `sessionId`, `createdAt`, `origin` (side/subagent/rewind) and `isSeeded`.
   * Titles and message content are never read or returned. Ids merge in order:
   * workspace account, session headers, requested session, then excluded ids
   * not listed elsewhere (so stale exclusions can be re-included).
   */
  buildScopeView(workspace, session, record) {
    const ids = []
    const seen = new Set()
    const add = (value) => {
      if (typeof value !== 'string' || value === '' || seen.has(value) || ids.length >= MAX_SCOPE_CONVERSATIONS) return
      seen.add(value)
      ids.push(value)
    }
    try {
      const account = workspace?.sessionIds
      if (Array.isArray(account)) {
        for (const id of account) add(id)
      }
    } catch {
      // A workspace whose session account is unavailable contributes no ids.
    }
    const headers = new Map()
    try {
      const list = typeof workspace?.getSessionHeaders === 'function' ? workspace.getSessionHeaders() : undefined
      if (Array.isArray(list)) {
        for (const header of list) {
          if (!isRecord(header) || typeof header.id !== 'string' || header.id === '') continue
          headers.set(header.id, header)
          add(header.id)
        }
      }
    } catch {
      // Header metadata is optional; keep the ids already collected.
    }
    if (session !== undefined && session !== null) {
      add(session.id)
      if (!headers.has(session.id) && isRecord(session.header)) headers.set(session.id, session.header)
    }
    for (const id of observedExcludedIds(record)) add(id)
    const conversations = ids.map((id) => {
      const header = headers.get(id)
      const origin = typeof header?.origin === 'string' && VALID_SESSION_ORIGIN.has(header.origin) ? header.origin : null
      return {
        sessionId: id,
        createdAt: finiteOrNull(header?.createdAt),
        origin,
        isSeeded: header?.isSeeded === true,
      }
    })
    return {
      excludedSessionIds: observedExcludedIds(record).slice(),
      conversations,
    }
  }

  getState({ workspaceId, sessionId }) {
    const { workspace, session } = this.resolveTarget({ workspaceId, sessionId })
    return this.view(workspace, session)
  }

  setEnabled({ workspaceId, sessionId, enabled }) {
    const { workspace, session } = this.resolveTarget({ workspaceId, sessionId })
    if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
    const record = this.getRecord(workspace)
    const now = Date.now()
    if (enabled === true) {
      if (!record.enabled) {
        record.enabled = true
        record.enabledAt = now
        record.status = 'queued'
        record.statusMessage = this.config.language === 'en' ? 'Project Observer enabled; waiting for the first observation.' : '项目观测者（预览版）已开启，等待首次观测。'
        record.error = null
        record.updatedAt = now
        this.schedulePersist(50)
        this.scheduleObserve(workspace.id, 'enable', 0)
      } else if (!this.runtime.busy.has(workspace.id)) {
        this.scheduleObserve(workspace.id, 'enable', 0)
      }
    } else {
      const timer = this.runtime.timers.get(workspace.id)
      if (timer !== undefined) {
        clearTimeout(timer)
        this.runtime.timers.delete(workspace.id)
      }
      const busy = this.runtime.busy.get(workspace.id)
      if (busy !== undefined) {
        try {
          busy.controller.abort(new Error('observer disabled'))
        } catch {
          // Ignore.
        }
      }
      this.runtime.rerun.delete(workspace.id)
      for (const [sessionKey, pending] of this.runtime.pendingInjections) {
        if (pending.workspaceId === workspace.id) this.runtime.pendingInjections.delete(sessionKey)
      }
      record.enabled = false
      record.status = 'disabled'
      record.statusMessage = null
      record.error = null
      record.updatedAt = now
      this.schedulePersist(50)
    }
    return this.view(workspace, session)
  }

  refresh({ workspaceId, sessionId }) {
    const { workspace, session } = this.resolveTarget({ workspaceId, sessionId })
    if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
    const record = this.getRecord(workspace)
    if (!record.enabled) throw new ObserverError('observer-not-enabled', 'Project Observer is not enabled for this workspace.', 409)
    const timer = this.runtime.timers.get(workspace.id)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.runtime.timers.delete(workspace.id)
    }
    if (this.runtime.busy.has(workspace.id)) {
      this.runtime.rerun.add(workspace.id)
    } else {
      record.status = 'queued'
      record.statusMessage = this.config.language === 'en' ? 'Manual observation queued…' : '已排队，准备立即观测…'
      record.updatedAt = Date.now()
      this.scheduleObserve(workspace.id, 'manual', 0)
    }
    this.schedulePersist(50)
    return this.view(workspace, session)
  }

  /**
   * Apply a manual snapshot edit or reset.
   *
   * Pure state operation: validates the submitted full snapshot (types,
   * enums, ranges, list limits) and grounds every cited path against the
   * existing in-memory artifact index. It never calls the model, never scans
   * the workspace, never reads file contents, and leaves observation counters
   * and `lastObservedAt` untouched. Invalid input rejects the whole save
   * atomically.
   *
   * Reset clears only manual overrides and `snapshotEditedAt`; a pending
   * pressure/compaction handoff recommendation (and the session that armed it)
   * belongs to observation scope and is deliberately left intact.
   */
  applySnapshot(input = {}) {
    const raw = isRecord(input) ? input : {}
    if (raw.reset !== undefined && typeof raw.reset !== 'boolean') {
      throw new ObserverError('bad-request', 'reset must be a boolean.', 400)
    }
    const reset = raw.reset === true
    const workspaceId = normalizeTargetId(raw.workspaceId)
    const sessionId = normalizeTargetId(raw.sessionId)
    if (workspaceId === undefined && sessionId === undefined) {
      throw new ObserverError('bad-request', 'sessionId or workspaceId is required.', 400)
    }
    if (!reset) {
      if (raw.snapshot === undefined || raw.snapshot === null) {
        throw new ObserverError('bad-request', 'snapshot is required unless reset is true.', 400)
      }
      if (!isRecord(raw.snapshot)) {
        throw new ObserverError('bad-request', 'snapshot must be a JSON object.', 400)
      }
    }
    const { workspace, session } = this.resolveTarget({ workspaceId, sessionId })
    if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
    const record = this.getRecord(workspace)
    const now = Date.now()
    if (reset) {
      // Snapshot reset must not cancel a pending pressure/compaction handoff
      // recommendation or forget which observed conversation armed it.
      record.snapshotOverrides = {}
      record.snapshotEditedAt = null
      record.observer = mergeSnapshot(record.observerBase, record.snapshotOverrides)
      record.updatedAt = now
      this.schedulePersist(50)
      return this.view(workspace, session)
    }
    if (!record.baselineDone) {
      throw new ObserverError('no-observation-yet', 'Project Observer has not produced an assessment yet.', 409)
    }
    let submitted
    try {
      submitted = normalizeSnapshotForEdit(raw.snapshot, {
        index: record.artifactIndex,
        workspacePath: workspace.path,
      })
    } catch (error) {
      if (error instanceof SnapshotInputError) throw new ObserverError(error.code, error.detail, 400)
      throw error
    }
    const original = normalizeOriginalSnapshot(raw.original)
    const computed = computeOverrides({
      base: record.observerBase,
      currentOverrides: record.snapshotOverrides,
      submitted,
      original,
    })
    // Defensive re-grounding: every surviving override must still cite paths
    // present in the current artifact index.
    const nextOverrides = pruneOverrides(computed, {
      base: record.observerBase,
      index: record.artifactIndex,
      workspacePath: workspace.path,
    })
    const changed = !isDeepStrictEqual(nextOverrides, record.snapshotOverrides)
    if (changed) {
      record.snapshotOverrides = nextOverrides
      record.snapshotEditedAt = Object.keys(nextOverrides).length === 0 ? null : now
    } else if (Object.keys(record.snapshotOverrides).length === 0) {
      record.snapshotEditedAt = null
    }
    record.observer = mergeSnapshot(record.observerBase, record.snapshotOverrides)
    record.updatedAt = now
    this.schedulePersist(50)
    return this.view(workspace, session)
  }

  /**
   * Revise one snapshot location (a whole field or one list item) from a user
   * instruction using a small isolated auxiliary model call.
   *
   * The revision prompt receives only the selected location's current value,
   * the instruction, a bounded workspace header and (for path-bearing targets)
   * a bounded relative-path index. No scan, schedule or file read happens here,
   * so `lastObservedAt`, `observationCount` and `artifactIndex` stay untouched.
   * The model's replacement is validated/grounded against fresh state after the
   * call (an observation may have committed while the call was in flight), only
   * the target field override changes, and failures leave state untouched.
   *
   * Revising a judgment/outcome field (`understanding`, `milestones`,
   * `nextSteps`, `risks`) additionally runs one best-effort, file-free metric
   * re-inference that updates the observer base `progress`/`phase`/`confidence`
   * and clears stale metric overrides; metric failure never discards the edit.
   */
  async reviseSnapshot(input = {}) {
    const raw = isRecord(input) ? input : {}
    try {
      const workspaceId = normalizeTargetId(raw.workspaceId)
      const sessionId = normalizeTargetId(raw.sessionId)
      if (workspaceId === undefined && sessionId === undefined) {
        throw new ObserverError('bad-request', 'sessionId or workspaceId is required.', 400)
      }
      const target = normalizeRevisionTarget(raw.target)
      const instruction = normalizeRevisionInstruction(raw.instruction)
      const { workspace, session } = this.resolveTarget({ workspaceId, sessionId })
      if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
      const record = this.getRecord(workspace)
      if (!record.baselineDone) {
        throw new ObserverError('no-observation-yet', 'Project Observer has not produced an assessment yet.', 409)
      }
      assertRevisionIndex(record.observer, target)
      const currentValue = target.index === null
        ? record.observer[target.field]
        : record.observer[target.field][target.index]
      const prompt = buildRevisionPrompt({
        workspace: { title: workspace.title, path: workspace.path },
        target,
        currentValue,
        instruction,
        artifactIndex: record.artifactIndex,
        language: this.config.language,
      })
      const route = await this.resolveModelRoute(workspace)
      let rawResponse
      try {
        rawResponse = await this.callModel(route, prompt, new AbortController().signal)
      } catch (error) {
        throw new ObserverError('revision-failed', errorMessage(error), 500)
      }
      if (this.runtime.disposed) {
        throw new ObserverError('revision-failed', 'Project Observer is shutting down.', 500)
      }
      const value = parseRevisionResponse(rawResponse)
      // Apply to fresh state: an automatic observation may have committed while
      // the revision model call was in flight.
      const freshRecord = this.workspaces.get(workspace.id) ?? record
      assertRevisionIndex(freshRecord.observer, target)
      const nextFieldValue = normalizeRevisionValue({
        field: target.field,
        index: target.index,
        value,
        effective: freshRecord.observer,
        artifactIndex: freshRecord.artifactIndex,
        workspacePath: workspace.path,
      })
      const composed = setSnapshotOverrideField({
        base: freshRecord.observerBase,
        currentOverrides: freshRecord.snapshotOverrides,
        field: target.field,
        value: nextFieldValue,
      })
      const nextOverrides = pruneOverrides(composed, {
        base: freshRecord.observerBase,
        index: freshRecord.artifactIndex,
        workspacePath: workspace.path,
      })
      const now = Date.now()
      const changed = !isDeepStrictEqual(nextOverrides, freshRecord.snapshotOverrides)
      if (changed) {
        freshRecord.snapshotOverrides = nextOverrides
        freshRecord.snapshotEditedAt = Object.keys(nextOverrides).length === 0 ? null : now
      } else if (Object.keys(freshRecord.snapshotOverrides).length === 0) {
        freshRecord.snapshotEditedAt = null
      }
      freshRecord.observer = mergeSnapshot(freshRecord.observerBase, freshRecord.snapshotOverrides)
      if (RECOMPUTE_REVISION_FIELDS.includes(target.field)) {
        await this.recomputeMetrics(freshRecord, workspace, route, instruction)
      }
      freshRecord.updatedAt = Date.now()
      this.schedulePersist(50)
      return this.view(workspace, session)
    } catch (error) {
      if (error instanceof ObserverError) throw error
      if (error instanceof RevisionError) throw new ObserverError(error.code, error.detail, error.status)
      if (error instanceof SnapshotInputError) throw new ObserverError(error.code, error.detail, 400)
      throw error
    }
  }

  /**
   * Best-effort re-inference of the observer-owned metrics after the user
   * corrected a judgment/outcome field.
   *
   * One small isolated model call receives only the bounded user-facing
   * judgment fields (overall judgment, completed/upcoming outcome titles and
   * statuses, things to watch), the current metrics, the workspace header and
   * the user's latest instruction. It never receives file contents, the path
   * index, keyFiles/modelAdvice/handoff/changeSummary, chat content or scope
   * metadata. On success the recomputed metrics replace the observer base
   * metrics and any stale metric overrides are cleared; on failure the warning
   * is logged and the revision result stays as-is.
   */
  async recomputeMetrics(record, workspace, route, instruction) {
    try {
      const prompt = buildRecomputePrompt({
        workspace: { title: workspace.title, path: workspace.path },
        effective: record.observer,
        instruction,
        language: this.config.language,
      })
      const rawResponse = await this.callModel(route, prompt, new AbortController().signal)
      if (this.runtime.disposed) return false
      const metrics = parseRecomputeResponse(rawResponse)
      // Apply to fresh state: an observation may have committed while the
      // re-inference call was in flight.
      const freshRecord = this.workspaces.get(workspace.id) ?? record
      const applied = applyRecomputedMetrics({
        base: freshRecord.observerBase,
        currentOverrides: freshRecord.snapshotOverrides,
        effective: freshRecord.observer,
        metrics,
      })
      const overridesChanged = !isDeepStrictEqual(applied.overrides, freshRecord.snapshotOverrides)
      freshRecord.observerBase = applied.base
      freshRecord.snapshotOverrides = applied.overrides
      if (overridesChanged) {
        if (Object.keys(applied.overrides).length === 0) freshRecord.snapshotEditedAt = null
        else if (freshRecord.snapshotEditedAt === null) freshRecord.snapshotEditedAt = Date.now()
      }
      freshRecord.observer = mergeSnapshot(freshRecord.observerBase, freshRecord.snapshotOverrides)
      return true
    } catch (error) {
      if (this.runtime.disposed) return false
      this.logWarn('progress re-inference after revision failed', error)
      return false
    }
  }

  /** Replace the workspace's observed-conversation exclusion list. */
  setScope(input = {}) {
    const raw = isRecord(input) ? input : {}
    const workspaceId = normalizeTargetId(raw.workspaceId)
    const sessionId = normalizeTargetId(raw.sessionId)
    if (workspaceId === undefined && sessionId === undefined) {
      throw new ObserverError('bad-request', 'sessionId or workspaceId is required.', 400)
    }
    const excludedSessionIds = parseExcludedSessionIds(raw.excludedSessionIds)
    const { workspace, session } = this.resolveTarget({ workspaceId, sessionId })
    if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
    const record = this.getRecord(workspace)
    record.excludedSessionIds = excludedSessionIds
    record.updatedAt = Date.now()
    this.schedulePersist(50)
    return this.view(workspace, session)
  }

  injectNow({ sessionId }) {
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new ObserverError('bad-request', 'sessionId is required.', 400)
    }
    let agent
    try {
      agent = getAgent(this.ctx, sessionId)
    } catch {
      agent = undefined
    }
    if (agent === undefined) throw new ObserverError('session-not-live', 'The session has no live agent to receive the handoff.', 409)
    const session = agent.session
    const workspace = this.resolveWorkspaceForSession(sessionId, session)
    if (workspace === undefined) throw new ObserverError('workspace-not-found', 'Workspace not found.', 404)
    const record = this.getRecord(workspace)
    if (!record.enabled) throw new ObserverError('observer-not-enabled', 'Project Observer is not enabled for this workspace.', 409)
    if (!this.hasBriefing(record)) throw new ObserverError('no-observation-yet', 'Project Observer has not produced an assessment yet.', 409)
    const now = Date.now()
    const previousSessionId = previousConversationId(record, sessionId)
    const { message } = buildHandoffMessage({
      state: record,
      workspace: { workspaceId: workspace.id, title: workspace.title, path: workspace.path },
      reason: 'manual',
      previousSessionId,
      language: this.config.language,
      now,
    })
    try {
      agent.inject(message)
    } catch (error) {
      throw new ObserverError('inject-failed', errorMessage(error), 500)
    }
    this.runtime.pendingInjections.set(sessionId, { at: now, workspaceId: workspace.id, messageId: message.id })
    // Pending until the message is committed and logged; the session/event
    // handler records lastHandoff and clears the recommendation then.
    record.lastSessionId = sessionId
    record.updatedAt = now
    this.schedulePersist(50)
    return this.view(workspace, session)
  }
}
