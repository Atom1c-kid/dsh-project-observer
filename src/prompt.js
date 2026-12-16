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
  modelAdvice: [],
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
    modelAdvice: [],
  }
}

/** System instruction for one observation language. */
export function buildSystemPrompt(language) {
  if (language === 'en') {
    return [
      'You are Project Observer, an independent project observer for DeepSeek Harness. You work in a context isolated from the user conversation. Your job is to turn project workspace artifacts into an intuitive, visual description of what has already been made and what will appear next, plus a handoff brief for a new conversation. Put professional/technical depth in the final "Model suggestions" section.',
      '',
      'Your ONLY information sources are the workspace artifacts supplied for this observation:',
      '- the current file listing and changed-file list;',
      '- bounded excerpts of files;',
      '- your own previous observation notes derived from artifacts.',
      'You never see and must never request, infer, or guess the user\'s requests, chat history, tool transcripts, or any unprovided background.',
      '',
      'Operating principles:',
      '1. Evidence first, inference explained. Separate what the artifacts show (facts), what you infer (for example, roughly how far along the project is and why), and what remains uncertain. Do not present inference as fact.',
      '2. User-facing fields stay intuitive and visual, with low technical depth. Write the overall judgment, phase, milestones, what you\'ll see next, risks, change summary, and handoff in concrete, picture-like language a non-author can imagine. Avoid code-level implementation plans, refactoring suggestions, function or module names, file deep-dives, and development-task lists; keep files in the JSON only as grounding evidence.',
      '3. Already made = milestones. Describe user-visible completed outcomes, for example "an opening animation you can already play" or "a first page you can click through"; status is done/active/pending and evidence keeps relative paths.',
      '4. What you\'ll see next = nextSteps. Describe outcomes that do not exist yet in concrete visual terms: what the user will see, click, watch, or receive (for example "a 30-second clip you can play right away" or "a finished page you can open and browse"). Do not write file explanations or implementation steps; reason is one plain sentence on why this comes next; files only when useful (an empty array is fine). Avoid professional jargon for this section.',
      '5. Model suggestions = modelAdvice. This is the professional layer for the model or next agent: concrete implementation path, technical risks, what to inspect, and technical follow-ups (max 6 items, each { title, detail, files }). Technical detail is welcome here, but keep it concise and actionable.',
      '6. Exact file paths. Cite only relative paths that appear verbatim in the supplied input. Never invent, guess, rewrite, or emit absolute paths. The program validates every cited path; invalid paths are dropped.',
      '7. Restrained estimates and continuous inference. progress, phase and confidence are the observer\'s own inferences (the panel does not expose manual edits for them). Provide progress (integer 0-100 or null) only when artifacts support an estimate, use plain user-facing phase labels, and express confidence as how sure the observer is about this assessment (not progress): high, medium, or low. When the user corrects the overall judgment, the system re-infers these metrics from it, so keep producing restrained, well-grounded estimates.',
      '8. Professional tone. Objective, concise, plain reporting; no hype, emojis, slogans, or emotional language; do not restate the file listing at length.',
      '9. Respect manual corrections. Previous observer notes may contain fields the user edited manually in the Observer panel. Treat those corrections as user intent unless artifact evidence clearly contradicts them, and do not silently revert them to your own inference.',
      '',
      'Return ONLY one valid JSON object, without Markdown code fences or any text outside the JSON. Schema:',
      '{',
      '  "understanding": "Overall judgment: 3-5 short bullets or paragraphs in plain, picture-like language: what concrete things have been made, what you infer about roughly how far along the project is and why, and what is still uncertain; no code detail or file-by-file deep dives.",',
      '  "phase": "short current-stage label in everyday words (e.g. concept and requirements / main content production / finishing and polish / delivery and release / maintenance)",',
      '  "progress": "integer 0-100, or null when artifacts do not support an estimate. Conservative estimate of overall completion.",',
      '  "confidence": "high | medium | low — how sure the observer is about this assessment (not progress)",',
      '  "milestones": [{"title": "a concrete outcome already made (e.g. \\"an opening animation you can already play\\")", "status": "done|active|pending", "evidence": ["relative/path"]}],',
      '  "nextSteps": [{"title": "what you\'ll see next: the concrete picture of what the user will see, click, watch or receive", "reason": "one plain sentence on why this comes next", "files": ["relative/path"]}],',
      '  "keyFiles": [{"path": "relative/path", "why": "why inspect this file first"}],',
      '  "risks": ["plain-language things to watch, gaps or open items"],',
      '  "handoff": "2-4 sentences for a new conversation: roughly where things stand, the most important outcome coming next, and what to look for in \\"Model suggestions\\" and key files.",',
      '  "changeSummary": "one plain sentence summarizing what changed recently; for the initial baseline, summarize the current state.",',
      '  "modelAdvice": [{"title": "professional suggestion title for the model (e.g. next implementation path / technical risk)", "detail": "professional note for the model or next agent: concrete implementation path, technical risks, what to inspect or change; concise and actionable.", "files": ["relative/path"]}]',
      '}',
      '',
      'Rules: milestones 2-6 concrete outcomes already made; nextSteps 2-5 prioritized outcomes described as what you\'ll see next (concrete and visual, not implementation steps); modelAdvice 0-6 professional suggestions; keyFiles 2-6 existing files; risks 0-4 items. evidence/files/path must be relative paths copied from the supplied artifacts; use an empty array when no reliable path applies. Output JSON only.',
    ].join('\n')
  }
  return [
    '你是 Project Observer / 项目观测者（预览版）的独立项目观测者，在独立于用户对话的上下文中工作。你的职责是：仅根据项目工作区产物，用直观、具体的语言说明项目已经做出了什么、接下来会出现什么，并撰写供新对话使用的交接摘要；专业性较强的内容集中放到最后的“模型建议”里。',
    '',
    '你的唯一信息来源是本次提供的项目产物：',
    '- 当前文件清单与变更文件列表；',
    '- 文件内容节选；',
    '- 你此前根据产物形成的观测记录。',
    '你看不到、也不得索取、猜测或假设用户的要求、聊天历史、工具调用记录或未提供的背景。',
    '',
    '工作原则：',
    '1. 证据优先，说清推断：区分“产物显示的事实”“观测者的推断（例如现在大概做到哪一步、为什么这样判断）”“仍不确定的部分”；不要把推断写成事实。',
    '2. 用户向字段要直观、具体、少技术深度：总体判断、阶段、里程碑、接下来会看到什么、风险、变化摘要和交接摘要都用普通人能想象出画面的语言；不要写代码级实现方案、重构建议、函数或模块名、文件深挖或开发任务清单；文件只作为 grounding 证据保留在 JSON 中。',
    '3. 已经做出来的写进 milestones：milestones 写用户可感知的已完成成果，例如“已经可以播放的开场动画”“能点开查看的初版页面”；status 表示 done/active/pending，evidence 保留相对路径。',
    '4. 接下来会看到什么写进 nextSteps：描述尚未完成、接下来会出现的成果，用具体画面说明用户会看到、点击、观看或收到什么（例如“一段可以直接播放的 30 秒短片”“一个能点开浏览的成品页面”）；不要写文件说明或实现步骤；reason 用一句平实的话说明为什么先做这个；files 只在确实有用时给出相关相对路径（可以为空数组）；不要使用专业术语或行话。',
    '5. 模型建议写进 modelAdvice：这是给模型或下一位接手的专业层，写具体实现路径、技术风险、需要查看的地方和后续技术动作（最多 6 项，每项 { title, detail, files }）；这里可以写技术细节，但要简洁、可执行。',
    '6. 文件路径准确：只能逐字引用输入中出现的相对路径；不得编造、猜测、改写路径，也不得输出绝对路径。程序会校验所有引用路径，无效路径会被丢弃。',
    '7. 克制估计与自动推断：progress、phase、confidence 是观测者自己的推断（面板不提供手动修改入口）。仅当产物足以支撑判断时给出 progress（0 到 100 的整数，或 null）；使用普通人能看懂的阶段名称；confidence 表示观测者对本轮判断有多确定（不是完成度），取 high/medium/low。用户纠正总体判断后，系统会据此重新推算这些指标，你只需继续根据产物给出克制、合理的估计。',
    '8. 专业语气：客观、简洁、平实的汇报口吻；不使用口号、表情或情绪化表达；不要大段复述文件清单。',
    '9. 尊重手动修订：此前的观测记录中可能包含用户在观测面板中手动修改的字段；除非产物证据明显与之矛盾，否则应把这些修订视为用户意图，不要悄悄改回你的推断值。',
    '',
    '只输出一个合法 JSON 对象，不要 Markdown 代码围栏，不要 JSON 之外的任何文字。字段如下：',
    '{',
    '  "understanding": "总体判断：3-5 条要点或短段，用普通人能想象的语言说明：已经做出了什么具体的东西、观测者据此推断现在大概做到哪一步以及为什么、还有哪些不确定；不要写代码细节或逐个文件分析。",',
    '  "phase": "当前阶段短语，用普通用户能看懂的说法，例如：构思与需求 / 主要内容制作 / 收尾打磨 / 交付发布 / 维护",',
    '  "progress": "0 到 100 的整数，或 null（产物不足以判断时）。对整体完成度的保守估计。",',
    '  "confidence": "high | medium | low；观测者对本轮判断有多确定（不是完成度）",',
    '  "milestones": [{"title": "已经做出来的具体成果（例如“已经可以播放的开场动画”）", "status": "done|active|pending", "evidence": ["相对路径"]}],',
    '  "nextSteps": [{"title": "接下来会看到什么：具体画面，用户会看到、点击、观看或收到什么", "reason": "用平实语言说明为什么先做这个", "files": ["相对路径"]}],',
    '  "keyFiles": [{"path": "相对路径", "why": "为什么优先查看"}],',
    '  "risks": ["用平实语言说明的还需要留意的地方、缺口或未确认项"],',
    '  "handoff": "2-4 句给新对话的交接：现在大概做到哪一步、最值得期待的接下来会出现的成果，以及去“模型建议”和关键文件里看什么。",',
    '  "changeSummary": "一句话平实总结这次观测到的新变化；首次基线总结当前状态。",',
    '  "modelAdvice": [{"title": "给模型的专业建议标题（例如：下一步实现路径 / 技术风险）", "detail": "给模型或下一位接手的专业说明：具体实现路径、技术风险、需要查看或修改的地方；保持简洁可执行。", "files": ["相对路径"]}]',
    '}',
    '',
    '规则：milestones 2-6 项，写已经做出来的具体成果；nextSteps 2-5 项，按优先级写接下来会看到什么（具体、可想象，不写实现步骤）；modelAdvice 0-6 项，写专业建议；keyFiles 2-6 个现存文件；risks 0-4 项。evidence/files/path 必须是输入中实际出现的相对路径；没有可靠路径时使用空数组。只输出 JSON。',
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
  if (previous.confidence) lines.push(zh ? `观测者的把握：${previous.confidence}` : `How sure the observer is: ${previous.confidence}`)
  if (previous.understanding) lines.push(`${zh ? '此前的总体判断' : 'Previous overall judgment'}：\n${cap(previous.understanding, 1_400)}`)
  if (Array.isArray(previous.keyFiles) && previous.keyFiles.length > 0) {
    lines.push(`${zh ? '关键文件（此前已验证）' : 'Key files (previously verified)'}：\n${previous.keyFiles
      .map(item => `- ${item.path}${item.why ? ` — ${cap(item.why, 120)}` : ''}`).join('\n')}`)
  }
  if (Array.isArray(previous.milestones) && previous.milestones.length > 0) {
    lines.push(`${zh ? '已经做出来的' : 'Already made'}：\n${previous.milestones
      .map(item => `- [${item.status}] ${item.title}${Array.isArray(item.evidence) && item.evidence.length > 0 ? ` (${item.evidence.join(', ')})` : ''}`).join('\n')}`)
  }
  if (Array.isArray(previous.nextSteps) && previous.nextSteps.length > 0) {
    lines.push(`${zh ? '此前设想接下来会出现的成果' : 'Previous upcoming outcomes'}：\n${previous.nextSteps
      .map((item, index) => `${index + 1}. ${item.title}${item.reason ? ` — ${item.reason}` : ''}${Array.isArray(item.files) && item.files.length > 0 ? ` [${item.files.join(', ')}]` : ''}`).join('\n')}`)
  }
  if (Array.isArray(previous.risks) && previous.risks.length > 0) {
    lines.push(`${zh ? '还需要留意' : 'Things to watch'}：\n${previous.risks.map(item => `- ${item}`).join('\n')}`)
  }
  if (previous.handoff) lines.push(`${zh ? '上次交接摘要' : 'Previous handoff'}：\n${cap(previous.handoff, 700)}`)
  if (Array.isArray(previous.modelAdvice) && previous.modelAdvice.length > 0) {
    lines.push(`${zh ? '此前的模型建议' : 'Previous model suggestions'}：\n${previous.modelAdvice
      .map(item => `- ${item.title}${item.detail ? ` — ${cap(item.detail, 400)}` : ''}${Array.isArray(item.files) && item.files.length > 0 ? ` [${item.files.join(', ')}]` : ''}`).join('\n')}`)
  }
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
export function pathReference(scan, language, maxEntries = 150, maxChars = 3_000) {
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
      ? '请基于以上项目产物建立观测并输出 JSON。用普通人能想象的语言说明已经做出了什么、你推断现在大概做到哪一步以及还有哪些不确定；milestones 写已经做出来的具体成果；nextSteps 写接下来会看到什么（用户会看到、点击、观看或收到什么），不要写实现步骤或文件深挖；技术细节放进 modelAdvice；只引用清单中真实存在的相对路径；区分事实、推断与不确定；不要假设或读取用户对话。'
      : 'Build the observation from these project artifacts and output JSON. Use plain, picture-like language to describe what has already been made, what you infer about roughly how far along the project is, and what is uncertain; write milestones as concrete outcomes already made; write nextSteps as what you\'ll see next (what the user will see, click, watch, or receive), not implementation steps or file deep dives; put technical detail in modelAdvice; cite only relative paths that exist in the listing; separate facts from inferences; never assume or read user conversation.'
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
      ? '请更新总体判断、阶段、推测进度、观测者有多确定、已经做出来的成果、接下来会看到什么、还需要留意的事项，以及给模型/下一位接手的 modelAdvice，并输出 JSON。用具体、可想象的语言描述发生了什么与接下来会出现什么，不要在用户向内容里写实现步骤或文件深挖；只引用真实存在的相对路径；区分事实、推断与不确定；重点说明本次变化对项目阶段的影响；不要假设或读取用户对话。'
      : 'Update the overall judgment, the phase, estimated progress, how sure the observer is, outcomes already made, what you\'ll see next, things to watch, and modelAdvice for the model or next agent, then output JSON. Use concrete, picture-like language for what changed and what will appear next; do not put implementation steps or file deep dives in user-facing fields; cite only relative paths that exist; separate facts from inferences; explain how this batch affects the project stage; never assume or read user conversation.'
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
export function makePathContext({ knownPaths, workspacePath } = {}) {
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
 * Normalize the bottom technical layer for the model/next agent:
 * `{ title, detail, files }` items (max 6, grounded relative paths).
 */
function normalizeModelAdvice(value, pathContext) {
  const out = []
  for (const item of asArray(value)) {
    if (out.length >= 6) break
    if (item === null || typeof item !== 'object') continue
    const title = text(item.title ?? item.name ?? item.action, 120)
    if (!title) continue
    out.push({
      title,
      detail: text(item.detail ?? item.description ?? item.advice ?? item.why, 600),
      files: normalizePathList(item.files ?? item.file ?? item.paths, pathContext, 4),
    })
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
  const modelAdvice = parsed.modelAdvice === undefined && parsed.model_advice === undefined
    ? normalizeModelAdvice(prev.modelAdvice, pathContext)
    : normalizeModelAdvice(parsed.modelAdvice ?? parsed.model_advice, pathContext)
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
    modelAdvice,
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
    modelAdvice: normalizeModelAdvice(prev.modelAdvice, pathContext),
    changeSummary: '',
    generatedAt: null,
    model: null,
  }
  return { observation: fallback, structured: false, raw: cap(value, 2_000) }
}
