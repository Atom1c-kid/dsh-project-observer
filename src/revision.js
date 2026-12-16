/**
 * Targeted, prompt-based revision of one editable snapshot location.
 *
 * The revision model call is deliberately small and isolated. Its prompt
 * contains ONLY:
 * - the selected location name (`field`, optional `index`);
 * - the current value of that location only (one item for an item target);
 * - the user's instruction (bounded to {@link REVISION_INSTRUCTION_MAX});
 * - a bounded workspace title/path header;
 * - a bounded relative-path index only for path-bearing targets
 *   (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`, whole field or item).
 *
 * It never contains other snapshot fields, earlier observer notes, file
 * contents or excerpts, changed-file lists, chat/user/tool content, or
 * conversation-scope metadata. No workspace scan or file read happens here.
 *
 * The parser and validators reuse `src/snapshot.js` normalization and path
 * grounding so a revision cannot introduce ungrounded paths or invalid shapes.
 *
 * Revisions of the user-facing judgment/outcome fields (`understanding`,
 * `milestones`, `nextSteps`, `risks`) additionally trigger one best-effort
 * metric re-inference (`buildRecomputePrompt` / `parseRecomputeResponse` /
 * `applyRecomputedMetrics`): a bounded, file-free auxiliary call that re-derives
 * `progress`, `phase` and `confidence` from the updated overall judgment and
 * the user's own words. Metrics are observer-owned: they live on the observer
 * base and never become snapshot overrides.
 */
import { pathReference } from './prompt.js'
import {
  EDITABLE_SNAPSHOT_FIELDS,
  SnapshotInputError,
  normalizeSnapshotForEdit,
  sanitizeSnapshotOverrides,
} from './snapshot.js'
import { cap, extractJsonObject, isRecord, text } from './util.js'

/** Maximum length of one revision instruction (trimmed characters). */
export const REVISION_INSTRUCTION_MAX = 600

/** Array-valued editable fields that accept an optional 0-based item index. */
export const INDEXABLE_REVISION_FIELDS = Object.freeze(['milestones', 'nextSteps', 'keyFiles', 'risks', 'modelAdvice'])

/** Targets whose values may cite workspace paths (they receive the path index). */
export const PATH_BEARING_REVISION_FIELDS = Object.freeze(['milestones', 'nextSteps', 'keyFiles', 'modelAdvice'])

/** Judgment/outcome fields whose revision triggers metric re-inference. */
export const RECOMPUTE_REVISION_FIELDS = Object.freeze(['understanding', 'milestones', 'nextSteps', 'risks'])

const TEXT_LIMITS = Object.freeze({
  understanding: 6_000,
  phase: 100,
  handoff: 1_400,
  changeSummary: 500,
})

const CURRENT_VALUE_MAX_CHARS = 12_000

const CONFIDENCE_SYNONYMS = new Map([
  ['high', 'high'], ['strong', 'high'], ['高', 'high'], ['高置信度', 'high'], ['高把握', 'high'],
  ['medium', 'medium'], ['moderate', 'medium'], ['中', 'medium'], ['中置信度', 'medium'], ['中把握', 'medium'],
  ['low', 'low'], ['weak', 'low'], ['低', 'low'], ['低置信度', 'low'], ['低把握', 'low'],
])
const CONFIDENCE_UNSET = new Set(['', 'null', 'none', 'unknown', 'n/a', '未知', '不确定', '无'])

/** Revision-layer failure carrying the wire code/status the engine maps. */
export class RevisionError extends Error {
  constructor(code, detail, status = 400) {
    super(detail)
    this.name = 'RevisionError'
    this.code = code
    this.detail = detail
    this.status = status
  }
}

function invalidField(detail) {
  throw new SnapshotInputError('invalid-snapshot', detail)
}

// ---- request validation -----------------------------------------------------

/** Validate `target` shape; scalar/array/index rules per SPEC-REVISION §1.1. */
export function normalizeRevisionTarget(raw) {
  if (!isRecord(raw)) throw new RevisionError('bad-request', 'target must be an object.')
  if (typeof raw.field !== 'string' || !EDITABLE_SNAPSHOT_FIELDS.includes(raw.field)) {
    throw new RevisionError('bad-request', 'target.field must be one of the editable snapshot fields.')
  }
  const indexable = INDEXABLE_REVISION_FIELDS.includes(raw.field)
  let index = null
  if (raw.index !== undefined && raw.index !== null) {
    if (!indexable) throw new RevisionError('bad-request', `target.index is not valid for ${raw.field}.`)
    if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 0) {
      throw new RevisionError('bad-request', 'target.index must be a non-negative integer.')
    }
    index = raw.index
  }
  return { field: raw.field, index }
}

/** Validate and trim the user instruction. */
export function normalizeRevisionInstruction(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new RevisionError('bad-request', 'instruction is required.')
  }
  const instruction = raw.trim()
  if (instruction.length > REVISION_INSTRUCTION_MAX) {
    throw new RevisionError('bad-request', `instruction must be at most ${REVISION_INSTRUCTION_MAX} characters.`)
  }
  return instruction
}

/** Ensure an item target still indexes an existing item of the effective array. */
export function assertRevisionIndex(effective, target) {
  if (target === null || target === undefined || target.index === null || target.index === undefined) return
  const fieldValue = isRecord(effective) ? effective[target.field] : undefined
  if (!Array.isArray(fieldValue) || target.index >= fieldValue.length) {
    throw new RevisionError('invalid-target', `target.index is out of range for ${target.field}.`, 400)
  }
}

// ---- prompt construction ----------------------------------------------------

const FIELD_LABELS = Object.freeze({
  zh: {
    understanding: '总体判断',
    phase: '现在在哪个阶段',
    progress: '推测进度',
    confidence: '观测者的把握',
    milestones: '已经做出来的',
    nextSteps: '接下来会看到什么',
    keyFiles: '关键文件',
    risks: '还需要留意',
    handoff: '交接摘要',
    changeSummary: '变化摘要',
    modelAdvice: '模型建议',
  },
  en: {
    understanding: 'Overall judgment',
    phase: 'Current stage',
    progress: 'Estimated progress',
    confidence: 'How sure the observer is',
    milestones: 'Already made',
    nextSteps: 'What you\'ll see next',
    keyFiles: 'Key files',
    risks: 'Things to watch',
    handoff: 'Handoff summary',
    changeSummary: 'Change summary',
    modelAdvice: 'Model suggestions',
  },
})

const VALUE_HINTS = Object.freeze({
  zh: {
    understanding: '字符串（最多 6000 字）；总体判断：用普通人能想象的语言说明已经做出了什么、你推断现在大概做到哪一步以及为什么、还有哪些不确定；不要写代码细节或文件深挖。',
    phase: '字符串（最多 100 字）；普通用户能看懂的阶段名称，例如：构思与需求 / 主要内容制作 / 收尾打磨 / 交付发布 / 维护。',
    progress: '0 到 100 的整数，或 null（无法估计时）。',
    confidence: '"high"、"medium"、"low" 或 null。',
    milestonesWhole: '数组（最多 10 项），每项 {"title": "已经做出来的具体成果（例如“已经可以播放的开场动画”）", "status": "done|active|pending", "evidence": ["相对路径"]}。',
    milestonesItem: '单个对象 {"title": "已经做出来的具体成果（例如“已经可以播放的开场动画”）", "status": "done|active|pending", "evidence": ["相对路径"]}（也可用只含一项的数组包裹）。',
    nextStepsWhole: '数组（最多 8 项），每项 {"title": "接下来会看到什么：具体画面，用户会看到、点击、观看或收到什么", "reason": "用平实语言说明为什么先做这个", "files": ["相对路径"]}；不要写实现步骤或文件深挖。',
    nextStepsItem: '单个对象 {"title": "接下来会看到什么：具体画面，用户会看到、点击、观看或收到什么", "reason": "用平实语言说明为什么先做这个", "files": ["相对路径"]}（也可用只含一项的数组包裹）。',
    keyFilesWhole: '数组（最多 8 项），每项 {"path": "相对路径", "why": "为什么优先查看"}；path 不能重复。',
    keyFilesItem: '单个对象 {"path": "相对路径", "why": "为什么优先查看"}（也可用只含一项的数组包裹）。',
    risksWhole: '字符串数组（最多 8 项，每项最多 320 字）；用平实语言写还需要留意的地方。',
    risksItem: '单个字符串（最多 320 字）。',
    handoff: '字符串（最多 1400 字）；2-4 句给新对话的交接：现在大概做到哪一步、最值得期待的接下来会出现的成果，以及去“模型建议”和关键文件里看什么。',
    changeSummary: '字符串（最多 500 字）；一句话平实总结变化。',
    modelAdviceWhole: '数组（最多 6 项），每项 {"title": "给模型的专业建议标题（最多 120 字）", "detail": "给模型或下一位接手的专业说明（最多 600 字）：具体实现路径、技术风险、需要查看或修改的地方", "files": ["相对路径"]}；模型建议是专业层，可以写技术细节。',
    modelAdviceItem: '单个对象 {"title": "给模型的专业建议标题（最多 120 字）", "detail": "给模型或下一位接手的专业说明（最多 600 字）：具体实现路径、技术风险、需要查看或修改的地方", "files": ["相对路径"]}（也可用只含一项的数组包裹）；模型建议是专业层，可以写技术细节。',
  },
  en: {
    understanding: 'string (max 6000 chars); overall judgment in plain, picture-like language: what has already been made, what you infer about roughly how far along the project is and why, and what is uncertain; no code detail or file deep dives.',
    phase: 'string (max 100 chars); a stage label in everyday words, e.g. concept and requirements / main content production / finishing and polish / delivery and release / maintenance.',
    progress: 'integer 0-100, or null when it cannot be estimated.',
    confidence: '"high", "medium", "low", or null.',
    milestonesWhole: 'array (max 10 items); each {"title": "a concrete outcome already made (e.g. \\"an opening animation you can already play\\")", "status": "done|active|pending", "evidence": ["relative/path"]}.',
    milestonesItem: 'one object {"title": "a concrete outcome already made (e.g. \\"an opening animation you can already play\\")", "status": "done|active|pending", "evidence": ["relative/path"]} (a one-element array wrapping it is also accepted).',
    nextStepsWhole: 'array (max 8 items); each {"title": "what you\'ll see next: the concrete picture of what the user will see, click, watch or receive", "reason": "one plain sentence on why this comes next", "files": ["relative/path"]}; no implementation steps or file deep dives.',
    nextStepsItem: 'one object {"title": "what you\'ll see next: the concrete picture of what the user will see, click, watch or receive", "reason": "one plain sentence on why this comes next", "files": ["relative/path"]} (a one-element array wrapping it is also accepted).',
    keyFilesWhole: 'array (max 8 items); each {"path": "relative/path", "why": "why inspect this file first"}; paths must be unique.',
    keyFilesItem: 'one object {"path": "relative/path", "why": "why inspect this file first"} (a one-element array wrapping it is also accepted).',
    risksWhole: 'array of strings (max 8 items, each max 320 chars); plain-language things to watch.',
    risksItem: 'one string (max 320 chars).',
    handoff: 'string (max 1400 chars); 2-4 sentences for a new conversation: roughly where things stand, the most important outcome coming next, and what to look for in "Model suggestions" and key files.',
    changeSummary: 'string (max 500 chars); one plain sentence summarizing the changes.',
    modelAdviceWhole: 'array (max 6 items); each {"title": "professional suggestion title for the model (max 120 chars)", "detail": "professional note for the model or next agent (max 600 chars): concrete implementation path, technical risks, what to inspect or change", "files": ["relative/path"]}; model suggestions are the technical layer, so technical detail is welcome.',
    modelAdviceItem: 'one object {"title": "professional suggestion title for the model (max 120 chars)", "detail": "professional note for the model or next agent (max 600 chars): concrete implementation path, technical risks, what to inspect or change", "files": ["relative/path"]} (a one-element array wrapping it is also accepted); model suggestions are the technical layer, so technical detail is welcome.',
  },
})

function valueHint(language, field, index) {
  const table = VALUE_HINTS[language === 'en' ? 'en' : 'zh']
  if (INDEXABLE_REVISION_FIELDS.includes(field)) {
    return table[`${field}${index === null || index === undefined ? 'Whole' : 'Item'}`]
  }
  return table[field]
}

function revisionSystemPrompt(language) {
  if (language === 'en') {
    return [
      'You are the revision assistant of Project Observer for DeepSeek Harness. You revise exactly ONE selected snapshot location according to the user instruction.',
      'You only receive that location\'s current value, the user instruction, a short workspace header, and (for path-bearing locations) the workspace relative-path list. You never see and must never request or guess other snapshot fields, earlier observer notes, file contents, changed-file lists, conversation scope, or chat/user/tool content.',
      'For user-facing locations, keep the result intuitive and visual with low technical depth: describe What you\'ll see next as a concrete picture of what the user will see, click, watch or receive (never implementation steps or file deep dives); "Already made" outcomes describe what the user can already see or use; the overall judgment and risks stay in plain language.',
      'Model suggestions (modelAdvice) is the technical layer for the model or next agent: when the selected location is Model suggestions, concrete implementation guidance, technical risks and where to inspect are appropriate and should stay concise and actionable.',
      'Cite only relative paths copied verbatim from the supplied path list; never invent, rewrite, or emit absolute paths. Use an empty array when no reliable path applies.',
      'Return ONLY one valid JSON object, without Markdown code fences or any other text: {"value": <new value>}',
    ].join('\n')
  }
  return [
    '你是 Project Observer / 项目观测者（预览版）的修订助手，只负责按用户指令改写快照中的某一个位置。',
    '你只能看到这个位置的当前内容、用户指令、简短的工作区信息，以及（仅当目标涉及文件路径时）工作区的相对路径清单；你看不到、也不得索取、猜测或假设其他快照字段、更早的观测记录、文件内容、变更文件列表、观测对话范围或聊天/用户/工具内容。',
    '用户向位置请保持直观、具体、减少技术深度：需要写“接下来会看到什么”时，用具体画面说明用户会看到、点击、观看或收到什么，不要写实现步骤或文件深挖；“已经做出来的”写用户已经能看到或使用的成果；总体判断与还需要留意的事项保持平实。',
    '“模型建议”（modelAdvice）是给模型或下一位接手的专业层：当选中的位置是模型建议时，可以写具体实现路径、技术风险和需要查看的地方，保持简洁可执行。',
    '路径只能逐字引用提供的路径清单中的相对路径，不得编造、改写或输出绝对路径；没有可靠路径时使用空数组。',
    '只输出一个合法 JSON 对象，不要 Markdown 代码围栏或任何额外文字：{"value": <修订后的值>}',
  ].join('\n')
}

function formatCurrentValue(value) {
  let serialized
  try {
    serialized = JSON.stringify(value, null, 2)
  } catch {
    serialized = undefined
  }
  if (typeof serialized !== 'string') serialized = String(value)
  return cap(serialized, CURRENT_VALUE_MAX_CHARS)
}

/**
 * Build the small revision prompt pair.
 *
 * @param {object} input prompt inputs.
 * @param {{title?: string, path?: string}} input.workspace bounded workspace header.
 * @param {{field: string, index: number|null}} input.target normalized target.
 * @param {unknown} input.currentValue current value of the selected location only.
 * @param {string} input.instruction trimmed user instruction.
 * @param {object} input.artifactIndex current artifact index (path keys only).
 * @param {'zh'|'en'} input.language output language.
 * @returns {{system: string, user: string}} prompt pair.
 */
export function buildRevisionPrompt({ workspace, target, currentValue, instruction, artifactIndex, language }) {
  const lang = language === 'en' ? 'en' : 'zh'
  const zh = lang === 'zh'
  const title = cap(workspace?.title || (zh ? '未命名工作区' : 'Untitled workspace'), 120)
  const workspacePath = cap(typeof workspace?.path === 'string' ? workspace.path : '', 500)
  const label = FIELD_LABELS[lang][target.field]
  const location = target.index === null || target.index === undefined
    ? (zh ? `${label}（整节）` : `${label} (whole section)`)
    : (zh ? `${label}（第 ${target.index + 1} 项）` : `${label} (item ${target.index + 1})`)
  const header = zh
    ? `【项目观测者（预览版） · 修订输入】\n工作区：${title}\n路径：${workspacePath}\n修订位置：${location}`
    : `[Project Observer — revision input]\nWorkspace: ${title}\nPath: ${workspacePath}\nLocation: ${location}`

  const parts = [header]
  parts.push(zh
    ? `【当前位置的当前内容】\n${formatCurrentValue(currentValue)}`
    : `[Current content at this location]\n${formatCurrentValue(currentValue)}`)
  parts.push(zh
    ? `【修改提示词】\n${instruction}`
    : `[Change instruction]\n${instruction}`)
  parts.push(zh
    ? `【应返回的 value 形状】\n${valueHint(lang, target.field, target.index)}`
    : `[Shape of the value to return]\n${valueHint(lang, target.field, target.index)}`)
  if (PATH_BEARING_REVISION_FIELDS.includes(target.field)) {
    const paths = pathReference({ index: artifactIndex ?? {} }, lang)
    parts.push(paths !== ''
      ? paths
      : (zh
        ? '【当前工作区文件路径（引用时必须逐字一致）】\n（当前没有可引用的文件路径；数组类字段请使用空数组。）'
        : '[Current workspace file paths (cite verbatim)]\n(No file paths are available; use an empty array for path lists.)'))
  }
  parts.push(zh
    ? '只输出 {"value": <修订后的值>}，替换上述位置的内容；不要输出其他字段、说明或其他位置。'
    : 'Output only {"value": <new value>} replacing the location above; do not include other fields, explanations, or other locations.')

  return {
    system: revisionSystemPrompt(lang),
    user: parts.join('\n\n'),
  }
}

// ---- response parsing and value normalization -------------------------------

/** Parse the model response into the raw `value` payload. */
export function parseRevisionResponse(raw) {
  const textValue = typeof raw === 'string' ? raw.trim() : ''
  if (textValue === '') {
    throw new RevisionError('revision-failed', 'The revision model returned an empty response.', 500)
  }
  const parsed = extractJsonObject(textValue)
  if (parsed === undefined) {
    throw new RevisionError('revision-failed', 'The revision model returned unparseable output.', 500)
  }
  if (!Object.hasOwn(parsed, 'value') || parsed.value === undefined) {
    throw new RevisionError('revision-failed', 'The revision model response is missing a value.', 500)
  }
  return parsed.value
}

function normalizeProgressValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const match = /-?\d+(?:\.\d+)?/.exec(trimmed)
    if (match === null) invalidField('progress must be an integer between 0 and 100')
    value = Number(match[0])
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
    invalidField('progress must be an integer between 0 and 100')
  }
  return value
}

function normalizeConfidenceValue(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') invalidField('confidence must be one of high, medium, low, or null')
  const normalized = value.trim().toLowerCase()
  if (CONFIDENCE_SYNONYMS.has(normalized)) return CONFIDENCE_SYNONYMS.get(normalized)
  if (CONFIDENCE_UNSET.has(normalized)) return null
  invalidField('confidence must be one of high, medium, low, or null')
}

function normalizeTextValue(field, value) {
  if (typeof value !== 'string') invalidField(`${field} must be a string`)
  const trimmed = value.trim()
  const max = TEXT_LIMITS[field]
  if (trimmed.length > max) invalidField(`${field} must be at most ${max} characters`)
  return trimmed
}

function normalizeScalarValue(field, value) {
  if (field === 'progress') return normalizeProgressValue(value)
  if (field === 'confidence') return normalizeConfidenceValue(value)
  return normalizeTextValue(field, value)
}

function unwrapItemValue(field, index, value) {
  if (Array.isArray(value)) {
    if (value.length !== 1) invalidField(`${field}[${index}] must be a single item`)
    return value[0]
  }
  return value
}

function normalizeItemValue(field, index, itemRaw, options) {
  let normalized
  try {
    normalized = normalizeSnapshotForEdit({ [field]: [itemRaw] }, options)[field]
  } catch (error) {
    if (error instanceof SnapshotInputError) {
      // Error details use index 0 inside the one-item wrapper; re-label them
      // with the real target index so the message points at the selected item.
      throw new SnapshotInputError(error.code, error.detail.replaceAll(`${field}[0]`, `${field}[${index}]`))
    }
    throw error
  }
  if (field === 'risks') {
    if (normalized.length !== 1) invalidField(`risks[${index}] must be a non-empty string`)
    return normalized[0]
  }
  if (normalized.length !== 1) invalidField(`${field}[${index}] must be a single item`)
  return normalized[0]
}

/**
 * Normalize the model's `value` for one target into a full replacement value
 * for that field.
 *
 * For an item target, `effective` must be the fresh effective snapshot: the
 * normalized item replaces `effective[field][index]` in a copy of that fresh
 * effective array. Whole-list targets are grounded and validated exactly like
 * snapshot editing; scalars tolerate numeric progress strings and confidence
 * case/synonyms. Invalid paths raise `SnapshotInputError('invalid-paths')`,
 * invalid shapes `SnapshotInputError('invalid-snapshot')`.
 *
 * @returns {unknown} replacement whole-field value.
 */
export function normalizeRevisionValue({ field, index = null, value, effective, artifactIndex, workspacePath }) {
  if (!EDITABLE_SNAPSHOT_FIELDS.includes(field)) {
    invalidField('target.field must be one of the editable snapshot fields.')
  }
  const options = { index: artifactIndex ?? {}, workspacePath }
  if (INDEXABLE_REVISION_FIELDS.includes(field)) {
    if (index !== null && index !== undefined) {
      assertRevisionIndex(effective, { field, index })
      const currentArray = effective[field]
      const itemRaw = unwrapItemValue(field, index, value)
      const item = normalizeItemValue(field, index, itemRaw, options)
      const next = currentArray.slice()
      next[index] = item
      return next
    }
    const normalized = normalizeSnapshotForEdit({ [field]: value }, options)[field]
    return normalized
  }
  return normalizeScalarValue(field, value)
}

// ---- metric re-inference after judgment/outcome revisions -------------------

function recomputeSystemPrompt(language) {
  if (language === 'en') {
    return [
      'You are the overall-progress inference assistant of Project Observer for DeepSeek Harness. The user just corrected the snapshot; update the observer\'s overall-progress inference from the updated overall judgment and the user\'s own words.',
      'You only receive the updated overall judgment, completed outcomes, upcoming outcomes, things to watch, the current inferred metrics, and the user\'s instruction. You never inspect files: do not read, request, or guess file contents, file listings, other snapshot fields, earlier notes, or chat/user/tool content, and do not claim to have inspected any files.',
      'Keep the estimate restrained and the phase label plain and user-facing; "confidence" is how sure the observer is (not completion). Return ONLY one valid JSON object, without Markdown code fences or any other text: {"progress": 0-100 integer or null, "phase": "short plain stage label", "confidence": "high" | "medium" | "low" | null}.',
    ].join('\n')
  }
  return [
    '你是 Project Observer / 项目观测者（预览版）的整体进度推断助手。用户刚刚修改了快照中的内容；请根据更新后的“总体判断”和用户自己的话，重新推断整个项目大概做到哪一步、现在处于什么阶段，以及你有多确定。',
    '你只能看到本次提供的总体判断、已经做出来的成果、接下来会看到的成果、还需要留意的事项、当前推断和用户这次修改的话；你看不到任何文件，也不得索取、猜测或声称检查过文件内容、文件清单、其他快照字段、更早的记录或聊天/用户/工具内容。',
    '保持克制的估计和普通人能看懂的阶段名称；“把握”表示你有多确定（不是完成度）。只输出一个合法 JSON 对象，不要 Markdown 代码围栏或任何额外文字：{"progress": 0 到 100 的整数或 null, "phase": "简短的阶段名称", "confidence": "high" | "medium" | "low" | null}',
  ].join('\n')
}

function metricOrUnknown(value, zh, suffix = '') {
  if (value === null || value === undefined || value === '') return zh ? '未知' : 'unknown'
  return `${value}${suffix}`
}

/**
 * Build the small, file-free prompt used to re-infer `progress`, `phase` and
 * `confidence` after the user corrected a judgment/outcome field.
 *
 * Inputs are bounded to: workspace header; the effective overall judgment,
 * completed outcome titles/statuses, upcoming outcome titles and things to
 * watch; the current metrics; and the latest user instruction. It never reads
 * keyFiles, modelAdvice, handoff, changeSummary, evidence/file paths, file
 * contents, chat content or conversation-scope metadata.
 */
export function buildRecomputePrompt({ workspace, effective, instruction, language }) {
  const lang = language === 'en' ? 'en' : 'zh'
  const zh = lang === 'zh'
  const source = isRecord(effective) ? effective : {}
  const title = cap(workspace?.title || (zh ? '未命名工作区' : 'Untitled workspace'), 120)
  const workspacePath = cap(typeof workspace?.path === 'string' ? workspace.path : '', 500)
  const understanding = cap(typeof source.understanding === 'string' ? source.understanding.trim() : '', 6_000)
  const milestones = Array.isArray(source.milestones) ? source.milestones.slice(0, 10) : []
  const nextSteps = Array.isArray(source.nextSteps) ? source.nextSteps.slice(0, 8) : []
  const risks = Array.isArray(source.risks) ? source.risks.slice(0, 8) : []
  const progress = source.progress === null || source.progress === undefined ? null : source.progress
  const phase = typeof source.phase === 'string' ? source.phase : ''
  const confidence = typeof source.confidence === 'string' ? source.confidence : null
  const header = zh
    ? `【项目观测者（预览版） · 重新推断进度】\n工作区：${title}\n路径：${workspacePath}\n用户刚做的修改：${cap(instruction, REVISION_INSTRUCTION_MAX)}`
    : `[Project Observer — progress re-inference]\nWorkspace: ${title}\nPath: ${workspacePath}\nWhat the user just changed: ${cap(instruction, REVISION_INSTRUCTION_MAX)}`
  const emptyText = zh ? '（暂无）' : '(none)'
  const milestoneText = milestones
    .map(item => `- [${item.status}] ${cap(typeof item.title === 'string' ? item.title : '', 160)}`)
    .join('\n') || emptyText
  const nextStepText = nextSteps
    .map(item => `- ${cap(typeof item.title === 'string' ? item.title : '', 240)}`)
    .join('\n') || emptyText
  const riskText = risks
    .map(item => `- ${cap(typeof item === 'string' ? item : '', 320)}`)
    .join('\n') || emptyText
  const parts = [header]
  parts.push(zh
    ? `【更新后的总体判断】\n${understanding || emptyText}`
    : `[Updated overall judgment]\n${understanding || emptyText}`)
  parts.push(zh ? `【已经做出来的】\n${milestoneText}` : `[Already made]\n${milestoneText}`)
  parts.push(zh ? `【接下来会看到什么】\n${nextStepText}` : `[What you'll see next]\n${nextStepText}`)
  parts.push(zh ? `【还需要留意】\n${riskText}` : `[Things to watch]\n${riskText}`)
  parts.push(zh
    ? `【当前推断】\n推测进度：${metricOrUnknown(progress, zh, '%')}\n当前阶段：${metricOrUnknown(phase, zh)}\n观测者有多确定：${metricOrUnknown(confidence, zh)}`
    : `[Current estimate]\nEstimated progress: ${metricOrUnknown(progress, zh, '%')}\nCurrent stage: ${metricOrUnknown(phase, zh)}\nHow sure the observer is: ${metricOrUnknown(confidence, zh)}`)
  parts.push(zh
    ? '请只输出 JSON：{"progress": <0 到 100 的整数或 null>, "phase": "<简短的阶段名称>", "confidence": "<high | medium | low | null>"}；不要输出其他文字或字段。'
    : 'Output only JSON: {"progress": <0-100 integer or null>, "phase": "<short stage label>", "confidence": "<high | medium | low | null>"}; no other text or fields.')
  return { system: recomputeSystemPrompt(lang), user: parts.join('\n\n') }
}

function normalizeRecomputedProgress(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.min(100, Math.max(0, Math.round(value)))
  }
  if (typeof value === 'string') {
    const match = /-?\d+(?:\.\d+)?/.exec(value)
    if (match !== null) return Math.min(100, Math.max(0, Math.round(Number(match[0]))))
  }
  throw new RevisionError('revision-failed', 'The re-inference model returned an invalid progress value.', 500)
}

function normalizeRecomputedConfidence(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') {
    throw new RevisionError('revision-failed', 'The re-inference model returned an invalid confidence value.', 500)
  }
  const normalized = value.trim().toLowerCase()
  if (CONFIDENCE_SYNONYMS.has(normalized)) return CONFIDENCE_SYNONYMS.get(normalized)
  if (CONFIDENCE_UNSET.has(normalized)) return null
  throw new RevisionError('revision-failed', 'The re-inference model returned an invalid confidence value.', 500)
}

function normalizeRecomputedPhase(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RevisionError('revision-failed', 'The re-inference model returned an invalid phase value.', 500)
  }
  return text(value, 100)
}

/**
 * Parse the metric re-inference response.
 *
 * Tolerates numeric progress strings and confidence case/synonyms; missing
 * fields are simply absent (the caller keeps current effective values). An
 * unparseable response, a response with none of the three keys, or an invalid
 * present value is unusable and raises `RevisionError('revision-failed')`.
 *
 * @returns {{progress?: number|null, phase?: string, confidence?: string|null}}
 */
export function parseRecomputeResponse(raw) {
  const textValue = typeof raw === 'string' ? raw.trim() : ''
  if (textValue === '') {
    throw new RevisionError('revision-failed', 'The re-inference model returned an empty response.', 500)
  }
  const parsed = extractJsonObject(textValue)
  if (parsed === undefined) {
    throw new RevisionError('revision-failed', 'The re-inference model returned unparseable output.', 500)
  }
  const metrics = {}
  if (Object.hasOwn(parsed, 'progress')) metrics.progress = normalizeRecomputedProgress(parsed.progress)
  if (Object.hasOwn(parsed, 'phase')) metrics.phase = normalizeRecomputedPhase(parsed.phase)
  if (Object.hasOwn(parsed, 'confidence')) metrics.confidence = normalizeRecomputedConfidence(parsed.confidence)
  if (Object.keys(metrics).length === 0) {
    throw new RevisionError('revision-failed', 'The re-inference model response is missing progress, phase and confidence.', 500)
  }
  return metrics
}

/**
 * Apply recomputed metrics to the observer base and remove metric overrides.
 *
 * `progress`, `phase` and `confidence` are observer-inferred metrics, not user
 * overrides. Missing metrics keep the current effective values; any stale
 * metric override is dropped so later observations keep updating the metrics.
 * Other overrides (for example the corrected overall judgment) are preserved.
 *
 * @returns {{base: object, overrides: object}}
 */
export function applyRecomputedMetrics({ base, currentOverrides, effective, metrics } = {}) {
  const source = isRecord(base) ? base : {}
  const current = isRecord(effective) ? effective : {}
  const provided = isRecord(metrics) ? metrics : {}
  const effectiveProgress = typeof current.progress === 'number' && Number.isFinite(current.progress) ? current.progress : null
  const effectivePhase = typeof current.phase === 'string' ? current.phase : ''
  const effectiveConfidence = ['high', 'medium', 'low'].includes(current.confidence) ? current.confidence : null
  const nextBase = {
    ...source,
    progress: Object.hasOwn(provided, 'progress') ? provided.progress : effectiveProgress,
    phase: Object.hasOwn(provided, 'phase') ? provided.phase : effectivePhase,
    confidence: Object.hasOwn(provided, 'confidence') ? provided.confidence : effectiveConfidence,
  }
  const overrides = sanitizeSnapshotOverrides(currentOverrides)
  delete overrides.progress
  delete overrides.phase
  delete overrides.confidence
  return { base: nextBase, overrides }
}
