/**
 * Editable observation snapshot helpers for Project Observer.
 *
 * Pure, dependency-free helpers that normalize the user-editable snapshot,
 * validate cited relative paths against the current in-memory artifact index,
 * compute three-way per-field overrides, and re-ground stored overrides when a
 * fresh observation commits.
 *
 * Nothing here performs I/O, calls the observer model, scans the workspace or
 * reads file contents: paths are grounded only by looking them up in the
 * artifact index already held by the engine (`resolveGroundedPath`).
 */
import { isDeepStrictEqual } from 'node:util'
import { makePathContext, resolveGroundedPath } from './prompt.js'
import { isRecord } from './util.js'

/** Editable snapshot fields in canonical order. */
export const EDITABLE_SNAPSHOT_FIELDS = Object.freeze([
  'understanding',
  'phase',
  'progress',
  'confidence',
  'milestones',
  'nextSteps',
  'keyFiles',
  'risks',
  'handoff',
  'changeSummary',
  'modelAdvice',
])

const LIMITS = Object.freeze({
  understanding: 6_000,
  phase: 100,
  milestones: 10,
  milestoneTitle: 160,
  evidence: 4,
  nextSteps: 8,
  nextStepTitle: 240,
  nextStepReason: 320,
  nextStepFiles: 4,
  keyFiles: 8,
  keyFileWhy: 160,
  risks: 8,
  risk: 320,
  handoff: 1_400,
  changeSummary: 500,
  modelAdvice: 6,
  modelAdviceTitle: 120,
  modelAdviceDetail: 600,
  modelAdviceFiles: 4,
  pathChars: 4_096,
  rejectedPaths: 20,
  rejectedPathChars: 600,
})

const MILESTONE_STATUSES = new Set(['done', 'active', 'pending'])
const CONFIDENCES = new Set(['high', 'medium', 'low'])

/**
 * Structured snapshot input failure. `code` is either `invalid-snapshot`
 * (wrong type/enum/range/limit) or `invalid-paths` (cited paths that are not
 * in the current artifact index); `detail` is a short English message the
 * engine maps to an `ObserverError`.
 */
export class SnapshotInputError extends Error {
  constructor(code, detail) {
    super(detail)
    this.name = 'SnapshotInputError'
    this.code = code
    this.detail = detail
  }
}

function invalid(detail) {
  throw new SnapshotInputError('invalid-snapshot', detail)
}

function emptyEditableFields() {
  return {
    understanding: '',
    phase: '',
    progress: null,
    confidence: null,
    milestones: [],
    nextSteps: [],
    keyFiles: [],
    risks: [],
    handoff: '',
    changeSummary: '',
    modelAdvice: [],
  }
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue)
  if (isRecord(value)) {
    const out = {}
    for (const key of Object.keys(value)) out[key] = cloneValue(value[key])
    return out
  }
  return value
}

function finiteNumberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function pathContextFor(options = {}) {
  let knownPaths = options.knownPaths
  if (knownPaths === undefined && isRecord(options.index)) knownPaths = Object.keys(options.index)
  if (knownPaths === undefined) knownPaths = []
  return makePathContext({
    knownPaths,
    workspacePath: typeof options.workspacePath === 'string' ? options.workspacePath : '',
  })
}

function formatRejectedPaths(rejected) {
  const unique = []
  for (const item of rejected) {
    if (!unique.includes(item)) unique.push(item)
  }
  const joined = unique.slice(0, LIMITS.rejectedPaths).join(', ')
  if (joined.length <= LIMITS.rejectedPathChars) return joined
  return `${joined.slice(0, Math.max(0, LIMITS.rejectedPathChars - 1))}…`
}

// ---- lenient field parsers (used for persisted state, `original`, base) -----

function parseRequiredText(value, label, max, strict) {
  if (typeof value !== 'string' || value.trim() === '') {
    if (strict) invalid(`${label} must be a non-empty string`)
    return undefined
  }
  const trimmed = value.trim()
  if (max > 0 && trimmed.length > max) {
    if (strict) invalid(`${label} must be at most ${max} characters`)
    return undefined
  }
  return trimmed
}

function parseOptionalText(value, label, max, strict) {
  if (value === undefined) return ''
  if (typeof value !== 'string') {
    if (strict) invalid(`${label} must be a string`)
    return undefined
  }
  const trimmed = value.trim()
  if (trimmed.length > max) {
    if (strict) invalid(`${label} must be at most ${max} characters`)
    return undefined
  }
  return trimmed
}

function parseProgress(value, strict) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
    if (strict) invalid('progress must be an integer between 0 and 100')
    return undefined
  }
  return value
}

function parseConfidence(value, strict) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || !CONFIDENCES.has(value)) {
    if (strict) invalid('confidence must be one of high, medium, low, or null')
    return undefined
  }
  return value
}

/**
 * Validate a path list's shape without resolving paths. In strict mode every
 * entry must be a non-empty string; in lenient mode a malformed entry makes the
 * whole field unusable (returns undefined) so callers drop the persisted field.
 */
function parseRawPaths(value, label, maxItems, strict) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    if (strict) invalid(`${label} must be an array`)
    return undefined
  }
  if (value.length > maxItems) {
    if (strict) invalid(`${label} allows at most ${maxItems} paths`)
    return undefined
  }
  const out = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (typeof item !== 'string' || item.trim() === '') {
      if (strict) invalid(`${label}[${index}] must be a non-empty string`)
      return undefined
    }
    const trimmed = item.trim()
    if (!strict && trimmed.length > LIMITS.pathChars) return undefined
    out.push(trimmed)
  }
  return out
}

function parseMilestones(value, strict) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    if (strict) invalid('milestones must be an array')
    return undefined
  }
  if (value.length > LIMITS.milestones) {
    if (strict) invalid(`milestones allows at most ${LIMITS.milestones} items`)
    return undefined
  }
  const out = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    const label = `milestones[${index}]`
    if (!isRecord(item)) {
      if (strict) invalid(`${label} must be an object`)
      return undefined
    }
    const title = parseRequiredText(item.title, `${label}.title`, LIMITS.milestoneTitle, strict)
    if (title === undefined) return undefined
    const status = item.status
    if (typeof status !== 'string' || !MILESTONE_STATUSES.has(status)) {
      if (strict) invalid(`${label}.status must be one of done, active, pending`)
      return undefined
    }
    const evidence = parseRawPaths(item.evidence, `${label}.evidence`, LIMITS.evidence, strict)
    if (evidence === undefined) return undefined
    out.push({ title, status, evidence })
  }
  return out
}

function parseNextSteps(value, strict) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    if (strict) invalid('nextSteps must be an array')
    return undefined
  }
  if (value.length > LIMITS.nextSteps) {
    if (strict) invalid(`nextSteps allows at most ${LIMITS.nextSteps} items`)
    return undefined
  }
  const out = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    const label = `nextSteps[${index}]`
    if (!isRecord(item)) {
      if (strict) invalid(`${label} must be an object`)
      return undefined
    }
    const title = parseRequiredText(item.title, `${label}.title`, LIMITS.nextStepTitle, strict)
    if (title === undefined) return undefined
    const reason = parseOptionalText(item.reason, `${label}.reason`, LIMITS.nextStepReason, strict)
    if (reason === undefined) return undefined
    const files = parseRawPaths(item.files, `${label}.files`, LIMITS.nextStepFiles, strict)
    if (files === undefined) return undefined
    out.push({ title, reason, files })
  }
  return out
}

function parseKeyFiles(value, strict) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    if (strict) invalid('keyFiles must be an array')
    return undefined
  }
  if (value.length > LIMITS.keyFiles) {
    if (strict) invalid(`keyFiles allows at most ${LIMITS.keyFiles} items`)
    return undefined
  }
  const out = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    const label = `keyFiles[${index}]`
    if (!isRecord(item)) {
      if (strict) invalid(`${label} must be an object`)
      return undefined
    }
    // Strict paths are grounded below; an over-long raw path is therefore
    // reported as an invalid (not in the index) path. Persisted/original paths
    // are bounded here so hostile state cannot grow without limit.
    const path = parseRequiredText(item.path, `${label}.path`, strict ? 0 : LIMITS.pathChars, strict)
    if (path === undefined) return undefined
    const why = parseOptionalText(item.why, `${label}.why`, LIMITS.keyFileWhy, strict)
    if (why === undefined) return undefined
    // Strict submissions keep duplicates so grounding can detect them after
    // normalizing harmless forms (`./README.md` and `README.md`). Persisted and
    // edit-start snapshots dedupe exact raw duplicates leniently.
    if (!strict && out.some(existing => existing.path === path)) continue
    out.push({ path, why })
  }
  return out
}

function parseRisks(value, strict) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    if (strict) invalid('risks must be an array')
    return undefined
  }
  if (value.length > LIMITS.risks) {
    if (strict) invalid(`risks allows at most ${LIMITS.risks} items`)
    return undefined
  }
  const out = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (typeof item !== 'string') {
      if (strict) invalid(`risks[${index}] must be a string`)
      return undefined
    }
    const trimmed = item.trim()
    if (trimmed.length > LIMITS.risk) {
      if (strict) invalid(`risks[${index}] must be at most ${LIMITS.risk} characters`)
      return undefined
    }
    if (trimmed !== '') out.push(trimmed)
  }
  return out
}

/**
 * Technical/professional advice for the model or next agent: a bottom
 * "model suggestions" layer. Shape: array (max 6) of
 * `{ title, detail, files }`; files are grounded relative paths.
 */
function parseModelAdvice(value, strict) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    if (strict) invalid('modelAdvice must be an array')
    return undefined
  }
  if (value.length > LIMITS.modelAdvice) {
    if (strict) invalid(`modelAdvice allows at most ${LIMITS.modelAdvice} items`)
    return undefined
  }
  const out = []
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    const label = `modelAdvice[${index}]`
    if (!isRecord(item)) {
      if (strict) invalid(`${label} must be an object`)
      return undefined
    }
    const title = parseRequiredText(item.title, `${label}.title`, LIMITS.modelAdviceTitle, strict)
    if (title === undefined) return undefined
    const detail = parseOptionalText(item.detail, `${label}.detail`, LIMITS.modelAdviceDetail, strict)
    if (detail === undefined) return undefined
    const files = parseRawPaths(item.files, `${label}.files`, LIMITS.modelAdviceFiles, strict)
    if (files === undefined) return undefined
    out.push({ title, detail, files })
  }
  return out
}

function parseField(field, value, strict) {
  switch (field) {
    case 'understanding':
      return parseOptionalText(value, 'understanding', LIMITS.understanding, strict)
    case 'phase':
      return parseOptionalText(value, 'phase', LIMITS.phase, strict)
    case 'progress':
      return parseProgress(value, strict)
    case 'confidence':
      return parseConfidence(value, strict)
    case 'milestones':
      return parseMilestones(value, strict)
    case 'nextSteps':
      return parseNextSteps(value, strict)
    case 'keyFiles':
      return parseKeyFiles(value, strict)
    case 'risks':
      return parseRisks(value, strict)
    case 'handoff':
      return parseOptionalText(value, 'handoff', LIMITS.handoff, strict)
    case 'changeSummary':
      return parseOptionalText(value, 'changeSummary', LIMITS.changeSummary, strict)
    case 'modelAdvice':
      return parseModelAdvice(value, strict)
    default:
      return undefined
  }
}

function defaultFieldValue(field) {
  if (field === 'progress' || field === 'confidence') return null
  if (field === 'milestones' || field === 'nextSteps' || field === 'keyFiles' || field === 'risks' || field === 'modelAdvice') return []
  return ''
}

/**
 * Parse only the editable fields actually present on `raw` (leniently), in
 * canonical order. Invalid fields are omitted; path strings are kept as-is so
 * `original` can be compared with a grounded submission.
 */
function parsePresentFields(raw) {
  const out = {}
  for (const field of EDITABLE_SNAPSHOT_FIELDS) {
    if (!Object.hasOwn(raw, field)) continue
    const value = parseField(field, raw[field], false)
    if (value === undefined) continue
    out[field] = value
  }
  return out
}

/** Canonical editable snapshot fields (all ten present) of a stored observation. */
export function snapshotFieldsOf(snapshot) {
  const source = isRecord(snapshot) ? snapshot : {}
  const out = {}
  for (const field of EDITABLE_SNAPSHOT_FIELDS) {
    const value = parseField(field, source[field], false)
    out[field] = value === undefined ? defaultFieldValue(field) : value
  }
  return out
}

/** Sanitize persisted overrides: known editable fields with canonical shapes only. */
export function sanitizeSnapshotOverrides(raw) {
  if (!isRecord(raw)) return {}
  return parsePresentFields(raw)
}

/** Sanitize the optional edit-start snapshot sent by a client. */
export function normalizeOriginalSnapshot(raw) {
  if (!isRecord(raw)) return undefined
  const parsed = parsePresentFields(raw)
  return Object.keys(parsed).length > 0 ? parsed : undefined
}

/**
 * Merge a base observation with user overrides.
 *
 * Only editable fields present on `overrides` replace base values (an explicit
 * `null` progress/confidence or empty list is meaningful). Non-editable
 * observation metadata (`generatedAt`, `model`) always comes from `base`.
 */
export function mergeSnapshot(base, overrides) {
  const baseFields = snapshotFieldsOf(base)
  const safeOverrides = sanitizeSnapshotOverrides(overrides)
  const merged = { ...emptyEditableFields(), ...baseFields }
  for (const field of EDITABLE_SNAPSHOT_FIELDS) {
    if (Object.hasOwn(safeOverrides, field)) merged[field] = cloneValue(safeOverrides[field])
  }
  const source = isRecord(base) ? base : {}
  const model = isRecord(source.model)
    && typeof source.model.provider === 'string'
    && typeof source.model.model === 'string'
    ? { provider: source.model.provider, model: source.model.model }
    : null
  return {
    understanding: merged.understanding,
    phase: merged.phase,
    progress: merged.progress,
    confidence: merged.confidence,
    milestones: merged.milestones,
    nextSteps: merged.nextSteps,
    keyFiles: merged.keyFiles,
    risks: merged.risks,
    handoff: merged.handoff,
    changeSummary: merged.changeSummary,
    modelAdvice: merged.modelAdvice,
    generatedAt: finiteNumberOrNull(source.generatedAt),
    model,
  }
}

/** View metadata describing which snapshot fields the user has overridden. */
export function snapshotOverrideFields(overrides) {
  if (!isRecord(overrides)) return []
  return EDITABLE_SNAPSHOT_FIELDS.filter(field => Object.hasOwn(overrides, field))
}

/** StateView `snapshotEdit` block. */
export function snapshotEditView(overrides, editedAt) {
  const fields = snapshotOverrideFields(overrides)
  return {
    edited: fields.length > 0,
    editedAt: fields.length > 0 && typeof editedAt === 'number' && Number.isFinite(editedAt) ? editedAt : null,
    fields,
  }
}

/**
 * Strictly normalize and ground a submitted full snapshot for saving.
 *
 * Every field is validated for type/enum/range/limit first (`invalid-snapshot`);
 * every cited path is then resolved against the current artifact index, and
 * any ungrounded path rejects the whole save (`invalid-paths`) listing the
 * rejected raw paths.
 *
 * @param {unknown} raw submitted snapshot.
 * @param {{index?: object, knownPaths?: Iterable<string>|string[], workspacePath?: string}} options
 * @returns {object} canonical editable snapshot.
 */
export function normalizeSnapshotForEdit(raw, options = {}) {
  if (!isRecord(raw)) throw new SnapshotInputError('invalid-snapshot', 'snapshot must be an object')
  const fields = {}
  for (const field of EDITABLE_SNAPSHOT_FIELDS) {
    fields[field] = parseField(field, raw[field], true)
  }
  const pathContext = pathContextFor(options)
  const rejected = []
  const resolveList = (rawList) => {
    const out = []
    for (const candidate of rawList) {
      const resolved = resolveGroundedPath(candidate, pathContext)
      if (resolved === undefined) {
        rejected.push(candidate)
        continue
      }
      if (!out.includes(resolved)) out.push(resolved)
    }
    return out
  }
  const milestones = fields.milestones.map(item => ({
    title: item.title,
    status: item.status,
    evidence: resolveList(item.evidence),
  }))
  const nextSteps = fields.nextSteps.map(item => ({
    title: item.title,
    reason: item.reason,
    files: resolveList(item.files),
  }))
  const keyFiles = []
  const seenKeyFiles = new Set()
  let duplicateKeyFiles = false
  for (const item of fields.keyFiles) {
    const resolved = resolveGroundedPath(item.path, pathContext)
    if (resolved === undefined) {
      rejected.push(item.path)
      continue
    }
    if (seenKeyFiles.has(resolved)) {
      duplicateKeyFiles = true
      continue
    }
    seenKeyFiles.add(resolved)
    keyFiles.push({ path: resolved, why: item.why })
  }
  const modelAdvice = fields.modelAdvice.map(item => ({
    title: item.title,
    detail: item.detail,
    files: resolveList(item.files),
  }))
  if (rejected.length > 0) throw new SnapshotInputError('invalid-paths', formatRejectedPaths(rejected))
  if (duplicateKeyFiles) invalid('keyFiles contains duplicate paths')
  return {
    understanding: fields.understanding,
    phase: fields.phase,
    progress: fields.progress,
    confidence: fields.confidence,
    milestones,
    nextSteps,
    keyFiles,
    risks: fields.risks,
    handoff: fields.handoff,
    changeSummary: fields.changeSummary,
    modelAdvice,
  }
}

/**
 * Three-way per-field override diff.
 *
 * For each editable field:
 * - if `original` has the field and the submitted value deep-equals it, the
 *   user did not edit that field: keep the existing override unchanged;
 * - otherwise the user edited it: drop the override when it now equals the
 *   current base, else store the submitted value as the override.
 *
 * Without `original` (older/partial clients) a field is overridden only when it
 * differs from the current base.
 */
export function computeOverrides({ base, currentOverrides, submitted, original } = {}) {
  const baseFields = snapshotFieldsOf(base)
  const current = sanitizeSnapshotOverrides(currentOverrides)
  const submittedFields = snapshotFieldsOf(submitted)
  const originalFields = isRecord(original) ? parsePresentFields(original) : undefined
  const out = {}
  for (const field of EDITABLE_SNAPSHOT_FIELDS) {
    const submittedValue = submittedFields[field]
    if (originalFields !== undefined
      && Object.hasOwn(originalFields, field)
      && isDeepStrictEqual(submittedValue, originalFields[field])) {
      if (Object.hasOwn(current, field)) out[field] = cloneValue(current[field])
      continue
    }
    if (isDeepStrictEqual(submittedValue, baseFields[field])) continue
    out[field] = cloneValue(submittedValue)
  }
  return out
}

/**
 * Set or clear one field override from a fully normalized field value (used by
 * targeted prompt revision). When the new value deep-equals the fresh base
 * field, the override for that field is removed; every other override field is
 * preserved unchanged.
 */
export function setSnapshotOverrideField({ base, currentOverrides, field, value } = {}) {
  const current = sanitizeSnapshotOverrides(currentOverrides)
  if (!EDITABLE_SNAPSHOT_FIELDS.includes(field)) return current
  const baseFields = snapshotFieldsOf(base)
  const candidate = { ...current }
  if (isDeepStrictEqual(value, baseFields[field])) delete candidate[field]
  else candidate[field] = value
  return sanitizeSnapshotOverrides(candidate)
}

function hasBasePaths(baseFields, field) {
  if (field === 'keyFiles') return baseFields.keyFiles.length > 0
  if (field === 'milestones') return baseFields.milestones.some(item => item.evidence.length > 0)
  if (field === 'nextSteps') return baseFields.nextSteps.some(item => item.files.length > 0)
  if (field === 'modelAdvice') return baseFields.modelAdvice.some(item => item.files.length > 0)
  return false
}

function groundPathList(rawList, pathContext, rejected, remaining) {
  const out = []
  for (const candidate of rawList) {
    const resolved = resolveGroundedPath(candidate, pathContext)
    if (resolved === undefined) {
      rejected.push(candidate)
      continue
    }
    if (out.includes(resolved)) continue
    out.push(resolved)
    if (remaining !== undefined) remaining.count += 1
  }
  return out
}

/**
 * Re-ground stored overrides against a fresh artifact index.
 *
 * Grounded paths are kept and paths that no longer exist are removed. When a
 * path-bearing override loses paths and ends up with no paths left while the
 * base has paths, the whole override is dropped so the fresh observer value
 * shows (a deliberate empty override saved while paths were valid survives,
 * because nothing was removed). Finally any override equal to the base value
 * is removed.
 */
export function pruneOverrides(overrides, options = {}) {
  const safe = sanitizeSnapshotOverrides(overrides)
  if (Object.keys(safe).length === 0) return {}
  const baseFields = snapshotFieldsOf(options.base)
  const pathContext = pathContextFor(options)
  const out = {}
  for (const field of EDITABLE_SNAPSHOT_FIELDS) {
    if (!Object.hasOwn(safe, field)) continue
    const value = safe[field]
    let pruned = value
    let drop = false
    if (field === 'keyFiles') {
      const rejected = []
      const kept = []
      const seen = new Set()
      for (const item of value) {
        const resolved = resolveGroundedPath(item.path, pathContext)
        if (resolved === undefined) {
          rejected.push(item.path)
          continue
        }
        if (seen.has(resolved)) continue
        seen.add(resolved)
        kept.push({ path: resolved, why: item.why })
      }
      if (rejected.length > 0 && kept.length === 0 && hasBasePaths(baseFields, field)) drop = true
      pruned = kept
    } else if (field === 'milestones') {
      const rejected = []
      const remaining = { count: 0 }
      const kept = []
      for (const item of value) {
        const evidence = groundPathList(item.evidence, pathContext, rejected, remaining)
        kept.push({ title: item.title, status: item.status, evidence })
      }
      if (rejected.length > 0 && remaining.count === 0 && hasBasePaths(baseFields, field)) drop = true
      pruned = kept
    } else if (field === 'nextSteps') {
      const rejected = []
      const remaining = { count: 0 }
      const kept = []
      for (const item of value) {
        const files = groundPathList(item.files, pathContext, rejected, remaining)
        kept.push({ title: item.title, reason: item.reason, files })
      }
      if (rejected.length > 0 && remaining.count === 0 && hasBasePaths(baseFields, field)) drop = true
      pruned = kept
    } else if (field === 'modelAdvice') {
      const rejected = []
      const remaining = { count: 0 }
      const kept = []
      for (const item of value) {
        const files = groundPathList(item.files, pathContext, rejected, remaining)
        kept.push({ title: item.title, detail: item.detail, files })
      }
      if (rejected.length > 0 && remaining.count === 0 && hasBasePaths(baseFields, field)) drop = true
      pruned = kept
    }
    if (drop) continue
    if (isDeepStrictEqual(pruned, baseFields[field])) continue
    out[field] = pruned
  }
  return out
}
