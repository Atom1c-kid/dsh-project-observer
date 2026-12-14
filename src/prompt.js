/**
 * Prompt construction and response normalization for the independent observer
 * model context.
 *
 * The observer prompt contains only workspace artifacts and the observer's own
 * previous notes. No user prompt, chat message, tool transcript or session log
 * is ever passed to this model.
 *
 * Observations include confidence, grounded keyFiles, milestone evidence paths
 * and next-step file references. Every cited path is validated against the
 * actual observed workspace artifact index; invented, absolute, traversal, or
 * stale paths are dropped instead of being shown to the user or handed to the
 * next agent.
 */
import { cap, extractJsonObject, iso, text } from './util.js'

const EMPTY_OBSERVATION = Object.freeze({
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
  generatedAt: null,
  model: null,
})

/** A fresh empty observer observation. */
export function emptyObservation() {
  return {
    ...EMPTY_OBSERVATION,
    milestones: [],
    nextSteps: [],
    keyFiles: [],
    risks: [],
  }
}

/** System instruction for one observation language. */
export function buildSystemPrompt(language) {
  if (language === 'en') {
    return [
      'You are Project Observer, an independent project observer for DeepSeek Harness. You work in a context isolated from the user conversation. Your job is to turn project workspace artifacts into an objective, actionable progress assessment and a handoff brief for a new conversation.',
      '',
      'Your ONLY information sources are the workspace artifacts supplied for this observation:',
      '- the current file listing and changed-file list;',
      '- bounded excerpts of files;',
      '- your own previous observation notes derived from artifacts.',
      'You never see and must never request, infer, or guess the user\'s requests, chat history, tool transcripts, or any unprovided background.',
      '',
      'Operating principles:',
      '1. Evidence first. Tie claims to concrete files. Separate confirmed facts (supported by file evidence), reasonable inferences, and unverified items. Do not present inference as fact.',
      '2. Exact file paths. Cite only relative paths that appear verbatim in the supplied input. Never invent, guess, rewrite, or emit absolute paths. The program validates every cited path; invalid paths are dropped.',
      '3. Restrained estimates. Provide progress only when artifacts support an estimate; otherwise null. Do not imply false precision. confidence reflects how sufficient the evidence is (not progress).',
      '4. Action orientation. Help a developer quickly understand what has been produced, where the project stands, what to do next, and which files to inspect first.',
      '5. Professional tone. Be objective, concise, and clear in an engineering-report register. No hype, emojis, slogans, or emotional language. Do not restate the file listing at length.',
      '',
      'Return ONLY one valid JSON object, without Markdown code fences or any text outside the JSON. Schema:',
      '{',
      '  "understanding": "3-5 short bullets or paragraphs. Start with the overall assessment, then cite concrete file evidence. Cover completed outputs, work in progress, and the direction of next work. Separate facts from inferences.",',
      '  "phase": "short current-phase label (e.g. requirements, core implementation, integration and validation, documentation, maintenance)",',
      '  "progress": "integer 0-100, or null when artifacts do not support an estimate. Conservative estimate of overall completion.",',
      '  "confidence": "high | medium | low — how sufficient the evidence is for this observation",',
      '  "milestones": [{"title": "milestone", "status": "done|active|pending", "evidence": ["relative/path"]}],',
      '  "nextSteps": [{"title": "concrete next action", "reason": "basis and purpose", "files": ["relative/path"]}],',
      '  "keyFiles": [{"path": "relative/path", "why": "why inspect this file first"}],',
      '  "risks": ["specific, verifiable gap or unconfirmed item"],',
      '  "handoff": "2-4 sentences for a new conversation: current phase, estimated progress with confidence, the single highest-priority next step, and the few files to verify first.",',
      '  "changeSummary": "one sentence summarizing the changes observed in this pass; for the initial baseline, summarize the current state."',
      '}',
      '',
      'Rules: milestones 2-6 items; nextSteps 2-5 items ordered by priority; keyFiles 2-6 existing files; risks 0-4 items. evidence/files/path must be relative paths copied from the supplied artifacts; use an empty array when no reliable path applies. Output JSON only.',
    ].join('\n')
  }
  return [
    '你是 Project Observer / 项目观测者（预览版）的独立项目观测者，在独立于用户对话的上下文中工作。你的职责是：仅根据项目工作区产物，形成客观、可执行的项目进展判断，并撰写供新对话使用的交接摘要。',
    '',
    '你的唯一信息来源是本次提供的项目产物：',
    '- 当前文件清单与变更文件列表；',
    '- 文件内容节选；',
    '- 你此前根据产物形成的观测记录。',
    '你看不到、也不得索取、猜测或假设用户的要求、聊天历史、工具调用记录或未提供的背景。',
    '',
    '工作原则：',
    '1. 证据优先：结论尽量对应到具体文件；区分“已确认事实（有文件证据）”“合理推断”“待验证事项”，不要把推断写成事实。',
    '2. 文件路径准确：只能逐字引用输入中出现的相对路径；不得编造、猜测、改写路径，也不得输出绝对路径。程序会校验所有引用路径，无效路径会被丢弃。',
    '3. 克制估计：仅当产物足以支撑判断时给出 progress，否则为 null；不要制造虚假精确度。confidence 反映本次判断的证据充分度，而不是完成度。',
    '4. 面向行动：帮助开发者快速理解“已经产出什么、当前处于什么阶段、下一步先做什么、优先核对哪些文件”。',
    '5. 专业语气：客观、简洁、清晰的工程汇报口吻；不使用口号、表情或情绪化表达；不要大段复述文件清单。',
    '',
    '只输出一个合法 JSON 对象，不要 Markdown 代码围栏，不要 JSON 之外的任何文字。字段如下：',
    '{',
    '  "understanding": "3-5 条要点或短段。先给总体判断，再给文件依据；覆盖已完成成果、进行中的工作、下一步方向；区分事实与推断。",',
    '  "phase": "当前阶段短语，例如：需求澄清 / 核心实现 / 联调验证 / 文档交付 / 维护",',
    '  "progress": "0 到 100 的整数，或 null（产物不足以判断时）。对整体完成度的保守估计。",',
    '  "confidence": "high | medium | low；本次判断的证据充分度",',
    '  "milestones": [{"title": "里程碑", "status": "done|active|pending", "evidence": ["相对路径"]}],',
    '  "nextSteps": [{"title": "可执行动作", "reason": "依据与目的", "files": ["相对路径"]}],',
    '  "keyFiles": [{"path": "相对路径", "why": "为什么优先查看"}],',
    '  "risks": ["具体、可验证的缺口或未确认项"],',
    '  "handoff": "2-4 句给新对话的交接：当前阶段、推测进度与置信度、最优先的下一步、优先核对的少量文件。",',
    '  "changeSummary": "一句话总结本次观测到的新增变化；首次基线总结当前状态。"',
    '}',
    '',
    '规则：milestones 2-6 项；nextSteps 2-5 项并按优先级排序；keyFiles 2-6 个现存文件；risks 0-4 项。evidence/files/path 必须是输入中实际出现的相对路径；没有可靠路径时使用空数组。只输出 JSON。',
  ].join('\n')
}

function triggerLabel(trigger, language) {
  const table = {
    zh: {
      enable: '开启观测',
      periodic: '定时扫描',
      'turn-end': '对话轮次结束后的扫描',
      manual: '手动刷新',
      'new-session': '新对话',
      rerun: '补扫',
      startup: '启动恢复',
    },
    en: {
      enable: 'observer enabled',
      periodic: 'periodic scan',
      'turn-end': 'post-turn scan',
      manual: 'manual refresh',
      'new-session': 'new conversation',
      rerun: 'follow-up scan',
      startup: 'startup recovery',
    },
  }
  return (table[language] ?? table.zh)[trigger] ?? trigger
}

function compactPrevious(previous, language) {
  if (previous === null || previous === undefined || typeof previous !== 'object') return ''
  const zh = language !== 'en'
  const lines = []
  if (previous.phase) lines.push(zh ? `当前阶段：${previous.phase}` : `Current phase: ${previous.phase}`)
  if (previous.progress !== null && previous.progress !== undefined) lines.push(zh ? `推测进度：${previous.progress}%` : `Estimated progress: ${previous.progress}%`)
  if (previous.confidence) lines.push(zh ? `证据置信度：${previous.confidence}` : `Evidence confidence: ${previous.confidence}`)
  if (previous.understanding) lines.push(`${zh ? '观测理解' : 'Observed understanding'}：\n${cap(previous.understanding, 1_400)}`)
  if (Array.isArray(previous.keyFiles) && previous.keyFiles.length > 0) {
    lines.push(`${zh ? '关键文件（此前已验证）' : 'Key files (previously verified)'}：\n${previous.keyFiles
      .map(item => `- ${item.path}${item.why ? ` — ${cap(item.why, 120)}` : ''}`).join('\n')}`)
  }
  if (Array.isArray(previous.milestones) && previous.milestones.length > 0) {
    lines.push(`${zh ? '里程碑' : 'Milestones'}：\n${previous.milestones
      .map(item => `- [${item.status}] ${item.title}${Array.isArray(item.evidence) && item.evidence.length > 0 ? ` (${item.evidence.join(', ')})` : ''}`).join('\n')}`)
  }
  if (Array.isArray(previous.nextSteps) && previous.nextSteps.length > 0) {
    lines.push(`${zh ? '此前建议的下一步' : 'Previous recommended next steps'}：\n${previous.nextSteps
      .map((item, index) => `${index + 1}. ${item.title}${item.reason ? ` — ${item.reason}` : ''}${Array.isArray(item.files) && item.files.length > 0 ? ` [${item.files.join(', ')}]` : ''}`).join('\n')}`)
  }
  if (Array.isArray(previous.risks) && previous.risks.length > 0) {
    lines.push(`${zh ? '风险/待确认' : 'Risks'}：\n${previous.risks.map(item => `- ${item}`).join('\n')}`)
  }
  if (previous.handoff) lines.push(`${zh ? '上次交接摘要' : 'Previous handoff'}：\n${cap(previous.handoff, 700)}`)
  return lines.join('\n\n')
}

function changeLines(scan, language) {
  const zh = language !== 'en'
  const all = Array.isArray(scan.changes) ? scan.changes : []
  const limit = 80
  const lines = []
  for (const change of all.slice(0, limit)) {
    const tag = zh
      ? (change.action === 'added' ? '新增' : change.action === 'modified' ? '修改' : '删除')
      : change.action
    const note = change.binary ? (zh ? '，二进制，未读取内容' : ', binary, content not read')
      : change.large ? (zh ? '，大型文件，未读取内容' : ', large file, content not read')
        : change.excerpt === undefined && change.action !== 'deleted' ? (zh ? '，未读取内容' : ', content not read') : ''
    const size = Number.isFinite(change.size) ? `, ${change.size} B` : ''
    lines.push(`- [${tag}] ${change.path}${size}${note}`)
  }
  if (all.length > limit) lines.push(zh ? `- … 另有 ${all.length - limit} 个变化未列出` : `- … ${all.length - limit} more changes omitted`)
  return lines.join('\n')
}

function changeExcerpts(scan, config, language) {
  const zh = language !== 'en'
  const all = Array.isArray(scan.changes) ? scan.changes : []
  const withExcerpt = all.filter(change => typeof change.excerpt?.text === 'string' && change.excerpt.text !== '')
  const chosen = withExcerpt.slice(0, config.maxDeltaFiles)
  const blocks = chosen.map((change) => {
    const action = zh
      ? (change.action === 'added' ? '新增' : '修改')
      : (change.action === 'added' ? 'added' : 'modified')
    const suffix = change.excerpt?.truncated ? (zh ? '，节选' : ', excerpt') : ''
    return `--- ${change.path} (${action}${suffix}) ---\n${change.excerpt.text}`
  })
  if (withExcerpt.length > chosen.length) {
    blocks.push(zh
      ? `… 另有 ${withExcerpt.length - chosen.length} 个变更文件的片段未列出`
      : `… excerpts for ${withExcerpt.length - chosen.length} more changed files omitted`)
  }
  return blocks.join('\n\n')
}

function baselineExcerpts(scan, language) {
  const zh = language !== 'en'
  const excerpts = Array.isArray(scan.excerpts) ? scan.excerpts : []
  const blocks = excerpts.map(excerpt =>
    `--- ${excerpt.path}${excerpt.truncated ? (zh ? '（节选）' : ' (excerpt)') : ''} ---\n${excerpt.text}`)
  if (blocks.length === 0) {
    return zh ? '（没有可读取的代表性文本文件。）' : '(No representative text files could be read.)'
  }
  return blocks.join('\n\n')
}

/** Bounded list of current relative paths the model may cite verbatim. */
function pathReference(scan, language, maxEntries = 150, maxChars = 3_000) {
  const zh = language !== 'en'
  const paths = Array.isArray(scan.paths)
    ? scan.paths
    : Object.keys(scan.index ?? {}).sort((left, right) => left.localeCompare(right))
  if (paths.length === 0) return ''
  const lines = []
  let used = 0
  let omitted = 0
  for (const item of paths) {
    if (lines.length >= maxEntries) {
      omitted = paths.length - lines.length
      break
    }
    const line = `- ${item}`
    if (used + line.length + 1 > maxChars) {
      omitted = paths.length - lines.length
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  if (omitted > 0) lines.push(zh ? `- … 另有 ${omitted} 个路径未列出` : `- … ${omitted} more paths not listed`)
  return `${zh ? '【当前工作区文件路径（引用时必须逐字一致）】' : '[Current workspace file paths (cite verbatim)]'}\n${lines.join('\n')}`
}

/**
 * Assemble the user prompt within a character ceiling. The flexible blocks are
 * shortened from the end (excerpts last) before the final hard cap is applied.
 */
function fitSections(parts, maxChars) {
  const joined = () => parts.map(part => part.text).filter(Boolean).join('\n\n')
  let output = joined()
  if (output.length <= maxChars) return output
  for (let index = parts.length - 1; index >= 0 && output.length > maxChars; index -= 1) {
    const part = parts[index]
    if (!part.flexible) continue
    const over = output.length - maxChars
    const min = part.min ?? 240
    const nextLength = Math.max(min, part.text.length - over - 24)
    if (nextLength >= part.text.length) continue
    part.text = `${cap(part.text, nextLength)}\n…`
    output = joined()
  }
  return cap(output, maxChars)
}

/**
 * Build the user prompt for one baseline or delta observation.
 * @param {object} input prompt inputs.
 * @returns {{ user: string, system: string }} prompt pair.
 */
export function buildObservationPrompt({ workspace, previous, scan, trigger, now, config }) {
  const language = config.language
  const zh = language === 'zh'
  const safeTitle = cap(workspace.title || (zh ? '(未命名)' : '(untitled)'), 120)
  const safePath = cap(typeof workspace.path === 'string' ? workspace.path : '', 500)
  const header = zh
    ? `【项目观测者（预览版） · 观测输入】\n工作区：${safeTitle}\n路径：${safePath}\n时间：${iso(now)}\n触发：${triggerLabel(trigger, language)}`
    : `[Project Observer input]\nWorkspace: ${safeTitle}\nPath: ${safePath}\nTime: ${iso(now)}\nTrigger: ${triggerLabel(trigger, language)}`

  const parts = [{ text: header }]
  let closing = ''

  if (scan.mode === 'baseline') {
    const summary = zh
      ? `【观测类型】首次基线，建立对项目产物的初始理解。\n【扫描概况】共 ${scan.fileCount} 个文件（文本候选 ${scan.textFileCount} 个）${scan.truncated ? '；已达到扫描上限，清单可能不完整' : ''}。`
      : `[Observation type] Initial baseline to establish an understanding of project artifacts.\n[Scan summary] ${scan.fileCount} files (${scan.textFileCount} text candidates)${scan.truncated ? '; scan cap reached, listing may be incomplete' : ''}.`
    parts.push({ text: summary })
    if (previous !== undefined && previous !== null && (previous.understanding || previous.handoff)) {
      parts.push({
        text: `${zh ? '【此前观测记录】' : '[Previous observer notes]'}\n${compactPrevious(previous, language)}`,
        flexible: true,
        min: 500,
      })
    }
    parts.push({
      text: `${zh ? '【文件清单（引用路径时必须逐字一致）】' : '[File listing (cite paths verbatim)]'}\n${scan.treeText || (zh ? '（空）' : '(empty)')}`,
      flexible: true,
      min: 600,
    })
    parts.push({
      text: `${zh ? '【代表性文件片段】' : '[Representative file excerpts]'}\n${baselineExcerpts(scan, language)}`,
      flexible: true,
      min: 600,
    })
    closing = zh
      ? '请基于以上项目产物建立观测理解并输出 JSON。只引用清单中真实存在的相对路径；区分事实与推断；不要假设或读取用户对话。'
      : 'Build the observation from these project artifacts and output JSON. Cite only relative paths that exist in the listing; separate facts from inferences; never assume or read user conversation.'
  } else {
    const summary = zh
      ? `【观测类型】增量观测：本次检测到 ${scan.changes.length} 个产物变化（新增 ${scan.added?.length ?? 0}，修改 ${scan.modified?.length ?? 0}，删除 ${scan.deleted?.length ?? 0}）。当前工作区共 ${scan.fileCount} 个文件${scan.truncated ? '；已达到扫描上限' : ''}。`
      : `[Observation type] Delta observation: ${scan.changes.length} artifact changes (${scan.added?.length ?? 0} added, ${scan.modified?.length ?? 0} modified, ${scan.deleted?.length ?? 0} deleted). Current workspace has ${scan.fileCount} files${scan.truncated ? '; scan cap reached' : ''}.`
    parts.push({ text: summary })
    const prevText = compactPrevious(previous, language)
    if (prevText) {
      parts.push({
        text: `${zh ? '【上次观测记录】' : '[Previous observer notes]'}\n${prevText}`,
        flexible: true,
        min: 500,
      })
    }
    const paths = pathReference(scan, language)
    if (paths !== '') {
      parts.push({
        text: paths,
        flexible: true,
        min: 300,
      })
    }
    parts.push({
      text: `${zh ? '【本次检测到的产物变化】' : '[Observed artifact changes]'}\n${changeLines(scan, language)}`,
      flexible: true,
      min: 500,
    })
    parts.push({
      text: `${zh ? '【变化文件内容片段】' : '[Excerpts of changed files]'}\n${changeExcerpts(scan, config, language) || (zh ? '（无可用文本片段）' : '(No text excerpts available.)')}`,
      flexible: true,
      min: 400,
    })
    closing = zh
      ? '请更新观测理解、进度估计、置信度、里程碑、关键文件与建议下一步，并输出 JSON。只引用真实存在的相对路径；区分事实与推断；重点说明本次变化对项目阶段的影响；不要假设或读取用户对话。'
      : 'Update observed understanding, progress estimate, confidence, milestones, key files, and recommended next steps, then output JSON. Cite only relative paths that exist; separate facts from inferences; explain how this batch affects the project phase; never assume or read user conversation.'
  }

  // Reserve the closing JSON instruction so a long header or previous state can
  // never truncate the output contract; flexible evidence blocks absorb cuts.
  const budget = Math.max(500, config.maxPromptChars - closing.length - 2)
  const fitted = fitSections(parts, budget)
  return {
    system: buildSystemPrompt(language),
    user: closing === '' ? fitted : `${fitted}\n\n${closing}`,
  }
}

function asArray(value) {
  return Array.isArray(value) ? value : []
}

function normalizeProgress(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string') {
    const match = /-?\d+(?:\.\d+)?/.exec(value)
    if (match === null) return null
    value = Number(match[0])
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value > 0 && value < 1 && !Number.isInteger(value)) value *= 100
  return Math.min(100, Math.max(0, Math.round(value)))
}

function normalizeConfidence(value) {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (['high', 'strong', '高', '高置信度'].includes(normalized)) return 'high'
  if (['medium', 'moderate', '中', '中置信度'].includes(normalized)) return 'medium'
  if (['low', 'weak', '低', '低置信度'].includes(normalized)) return 'low'
  return null
}

function normalizeStatus(value) {
  const status = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (['done', 'complete', 'completed', 'finished', '已完成', '完成'].includes(status)) return 'done'
  if (['active', 'in-progress', 'in_progress', 'current', 'doing', '进行中', '进行', '当前'].includes(status)) return 'active'
  return 'pending'
}

/**
 * Build a path-validation context from the observed artifact index.
 * `knownPaths` is the complete current index; deleted/skipped files are not
 * citable because they cannot be inspected in the workspace.
 */
function makePathContext({ knownPaths, workspacePath } = {}) {
  const known = new Set()
  if (knownPaths instanceof Set) {
    for (const item of knownPaths) if (typeof item === 'string' && item !== '') known.add(item)
  } else if (Array.isArray(knownPaths)) {
    for (const item of knownPaths) if (typeof item === 'string' && item !== '') known.add(item)
  }
  const lower = new Map()
  const ambiguous = new Set()
  for (const item of known) {
    const key = item.toLowerCase()
    if (lower.has(key) && lower.get(key) !== item) ambiguous.add(key)
    else lower.set(key, item)
  }
  return {
    known,
    lower,
    ambiguous,
    workspacePath: typeof workspacePath === 'string' ? workspacePath.replace(/\\/g, '/').replace(/\/+$/, '') : '',
  }
}

/**
 * Normalize a model-supplied path to an existing workspace-relative path from
 * the observed index, or return undefined when it cannot be grounded.
 */
export function resolveGroundedPath(value, pathContext) {
  if (typeof value !== 'string') return undefined
  let candidate = value.trim()
  if (candidate === '') return undefined
  candidate = candidate.replace(/^[`'"]+|[`'"]+$/g, '').trim()
  candidate = candidate.replace(/\\/g, '/')
  // Allow a trailing :line or :line-line citation without changing the file.
  candidate = candidate.replace(/:\d+(?:-\d+)?$/, '')
  if (candidate === '' || candidate.includes('\0')) return undefined
  if (pathContext.workspacePath !== '' && candidate.startsWith(`${pathContext.workspacePath}/`)) {
    candidate = candidate.slice(pathContext.workspacePath.length + 1)
  }
  if (candidate.startsWith('/')) return undefined
  candidate = candidate.replace(/^\.\//, '').replace(/\/{2,}/g, '/').replace(/\/$/, '')
  if (candidate === '' || candidate.split('/').includes('..')) return undefined
  if (pathContext.known.has(candidate)) return candidate
  const lowerKey = candidate.toLowerCase()
  if (pathContext.lower.has(lowerKey) && !pathContext.ambiguous.has(lowerKey)) {
    return pathContext.lower.get(lowerKey)
  }
  return undefined
}

function normalizePathList(value, pathContext, maxItems = 4) {
  const out = []
  for (const item of asArray(value)) {
    if (out.length >= maxItems) break
    const resolved = resolveGroundedPath(item, pathContext)
    if (resolved !== undefined && !out.includes(resolved)) out.push(resolved)
  }
  return out
}

function normalizeKeyFiles(value, pathContext, language, fallbackPaths) {
  const zh = language !== 'en'
  const out = []
  const add = (path, why) => {
    if (out.length >= 6 || out.some(item => item.path === path)) return
    out.push({ path, why: text(why, 160) || (zh ? '值得优先核对的项目文件。' : 'Project file worth inspecting first.') })
  }
  for (const item of asArray(value)) {
    if (out.length >= 6) break
    if (typeof item === 'string') {
      const path = resolveGroundedPath(item, pathContext)
      if (path !== undefined) add(path, '')
      continue
    }
    if (item === null || typeof item !== 'object') continue
    const path = resolveGroundedPath(item.path ?? item.file ?? item.name, pathContext)
    if (path !== undefined) add(path, item.why ?? item.reason ?? item.purpose)
  }
  if (out.length === 0) {
    for (const item of asArray(fallbackPaths)) {
      if (out.length >= 4) break
      const path = resolveGroundedPath(item, pathContext)
      if (path !== undefined) add(path, zh ? '本次观测中最值得优先查看的代表性文件。' : 'Representative file worth inspecting first from this observation.')
    }
  }
  return out
}

function normalizeMilestones(value, pathContext) {
  const out = []
  for (const item of asArray(value)) {
    if (out.length >= 8) break
    if (typeof item === 'string') {
      const title = text(item, 120)
      if (title) out.push({ title, status: 'pending', evidence: [] })
      continue
    }
    if (item === null || typeof item !== 'object') continue
    const title = text(item.title ?? item.name ?? item.text, 120)
    if (!title) continue
    out.push({
      title,
      status: normalizeStatus(item.status),
      evidence: normalizePathList(item.evidence ?? item.files ?? item.paths, pathContext, 4),
    })
  }
  return out
}

function normalizeNextSteps(value, pathContext) {
  const out = []
  for (const item of asArray(value)) {
    if (out.length >= 6) break
    if (typeof item === 'string') {
      const title = text(item, 240)
      if (title) out.push({ title, reason: '', files: [] })
      continue
    }
    if (item === null || typeof item !== 'object') continue
    const title = text(item.title ?? item.action ?? item.step ?? item.name ?? item.text, 240)
    if (!title) continue
    out.push({
      title,
      reason: text(item.reason ?? item.why ?? item.basis ?? item.evidence, 320),
      files: normalizePathList(item.files ?? item.file ?? item.paths, pathContext, 4),
    })
  }
  return out
}

function normalizeRisks(value) {
  const out = []
  for (const item of asArray(value)) {
    if (out.length >= 6) break
    if (typeof item === 'string') {
      const line = text(item, 320)
      if (line) out.push(line)
      continue
    }
    if (item === null || typeof item !== 'object') continue
    const line = text(item.title ?? item.text ?? item.risk ?? item.message, 320)
    if (line) out.push(line)
  }
  return out
}

/**
 * Normalize one parsed model object, keeping a complete, JSON-safe observation.
 * Missing fields fall back to the previous observation while all cited paths
 * are re-grounded against the current workspace index.
 */
export function normalizeObservation(parsed, previous = null, options = {}) {
  const prev = previous !== null && typeof previous === 'object' ? previous : emptyObservation()
  const language = options.language === 'en' ? 'en' : 'zh'
  const pathContext = makePathContext(options)
  const understanding = text(parsed.understanding ?? parsed.analysis ?? parsed.summary, 6_000)
    || text(prev.understanding, 6_000)
  const handoff = text(parsed.handoff ?? parsed.handoffBriefing ?? parsed.handoff_briefing, 1_400)
    || text(prev.handoff, 1_400)
    || cap(understanding, 500)
  const changeSummary = text(parsed.changeSummary ?? parsed.change_summary ?? parsed.deltaSummary ?? parsed.delta_summary, 500)
  const progress = parsed.progress === undefined
    ? (Number.isFinite(prev.progress) ? prev.progress : null)
    : normalizeProgress(parsed.progress)
  const confidence = parsed.confidence === undefined
    ? normalizeConfidence(prev.confidence)
    : normalizeConfidence(parsed.confidence)
  const milestones = parsed.milestones === undefined
    ? normalizeMilestones(prev.milestones, pathContext)
    : normalizeMilestones(parsed.milestones, pathContext)
  const nextSteps = parsed.nextSteps === undefined && parsed.next_steps === undefined && parsed.actions === undefined
    ? normalizeNextSteps(prev.nextSteps, pathContext)
    : normalizeNextSteps(parsed.nextSteps ?? parsed.next_steps ?? parsed.actions, pathContext)
  const keyFiles = parsed.keyFiles === undefined && parsed.key_files === undefined && parsed.keyFilenames === undefined
    ? normalizeKeyFiles(prev.keyFiles, pathContext, language, options.fallbackPaths)
    : normalizeKeyFiles(parsed.keyFiles ?? parsed.key_files ?? parsed.keyFilenames, pathContext, language, options.fallbackPaths)
  const risks = parsed.risks === undefined && parsed.openQuestions === undefined && parsed.open_questions === undefined
    ? normalizeRisks(prev.risks)
    : normalizeRisks(parsed.risks ?? parsed.openQuestions ?? parsed.open_questions)
  return {
    understanding,
    phase: text(parsed.phase ?? parsed.stage, 100) || text(prev.phase, 100),
    progress,
    confidence,
    milestones,
    nextSteps,
    keyFiles,
    risks,
    handoff,
    changeSummary,
    generatedAt: null,
    model: null,
  }
}

/**
 * Parse one raw observer model response. A non-JSON response is preserved as
 * narrative fallback rather than thrown away; an empty response returns null.
 * @param {string} raw model text.
 * @param {object | null} previous previous observer notes.
 * @param {object} options grounding options (`knownPaths`, `workspacePath`, `language`, `fallbackPaths`).
 * @returns {{ observation: object, structured: boolean, raw: string } | null}
 */
export function parseObserverResponse(raw, previous = null, options = {}) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (value === '') return null
  const parsed = extractJsonObject(value)
  if (parsed !== undefined) {
    return {
      observation: normalizeObservation(parsed, previous, options),
      structured: true,
      raw: cap(value, 2_000),
    }
  }
  const language = options.language === 'en' ? 'en' : 'zh'
  const pathContext = makePathContext(options)
  const prev = previous !== null && typeof previous === 'object' ? previous : emptyObservation()
  const fallback = {
    ...emptyObservation(),
    ...prev,
    understanding: cap(value, 6_000),
    handoff: text(prev.handoff, 1_400) || cap(value, 700),
    confidence: null,
    keyFiles: normalizeKeyFiles(prev.keyFiles, pathContext, language, options.fallbackPaths),
    milestones: normalizeMilestones(prev.milestones, pathContext),
    nextSteps: normalizeNextSteps(prev.nextSteps, pathContext),
    changeSummary: '',
    generatedAt: null,
    model: null,
  }
  return { observation: fallback, structured: false, raw: cap(value, 2_000) }
}
