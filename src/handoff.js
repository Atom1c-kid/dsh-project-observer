/**
 * Handoff snapshot construction for Project Observer.
 *
 * The message is a durable `user/message` with source kind `project-observer` and form
 * `snapshot`. Chat renders it as an injected context row, not a user bubble.
 * Content is the model-facing briefing; sections mirror the same text so the
 * snapshot body can present named parts.
 *
 * All file paths in the snapshot come from the validated observation state
 * (scanner paths or grounded model citations). The message never contains user
 * requests or chat content.
 */
import { randomUUID } from 'node:crypto'
import { OBSERVER_SOURCE_KIND } from './contract.js'
import { snapshotOverrideFields } from './snapshot.js'
import { cap, iso, text } from './util.js'

function reasonText(reason, language) {
  if (language === 'en') {
    if (reason === 'pressure') return 'the previous conversation approached its context limit'
    if (reason === 'manual') return 'requested manually from the Project Observer panel'
    return 'a new conversation started in this workspace'
  }
  if (reason === 'pressure') return '上一段对话的上下文已接近上限'
  if (reason === 'manual') return '由项目观测者（预览版）面板手动注入'
  return '此工作区开始了新对话'
}

function statusLabel(status, language) {
  if (language === 'en') return status === 'done' ? 'done' : status === 'active' ? 'active' : 'pending'
  return status === 'done' ? '已完成' : status === 'active' ? '进行中' : '待开始'
}

function confidenceLabel(value, language) {
  if (value !== 'high' && value !== 'medium' && value !== 'low') return ''
  if (language === 'en') return value
  return value === 'high' ? '高' : value === 'medium' ? '中' : '低'
}

function cleanKeyFiles(observer, nextSteps, language) {
  const zh = language !== 'en'
  const out = []
  const seen = new Set()
  const add = (value, why) => {
    const path = typeof value === 'string' ? value.trim() : ''
    if (path === '' || seen.has(path) || out.length >= 6) return
    seen.add(path)
    out.push({ path, why: text(why, 160) })
  }
  if (Array.isArray(observer.keyFiles)) {
    for (const item of observer.keyFiles) {
      if (item !== null && typeof item === 'object') add(item.path, item.why)
      else if (typeof item === 'string') add(item, '')
    }
  }
  if (out.length === 0) {
    for (const step of nextSteps) {
      for (const value of Array.isArray(step.files) ? step.files : []) {
        add(value, zh ? '接下来会看到的成果涉及的文件' : 'File related to an upcoming outcome')
      }
    }
  }
  return out
}

/**
 * Build the Project Observer handoff user message.
 *
 * @param {object} input handoff inputs.
 * @param {object} input.state workspace observer record.
 * @param {object} input.workspace workspace identity `{title, path, workspaceId}`.
 * @param {'pressure'|'new-session'|'manual'} input.reason why the handoff is injected.
 * @param {string|null} input.previousSessionId session whose pressure triggered it.
 * @param {'zh'|'en'} input.language output language.
 * @param {number} input.now injection timestamp.
 * @returns {{ message: object, text: string }} durable message and model-facing text.
 */
export function buildHandoffMessage({ state, workspace, reason, previousSessionId, language, now }) {
  const zh = language !== 'en'
  const observer = state.observer !== null && typeof state.observer === 'object' ? state.observer : {}
  const understanding = text(observer.understanding, 2_600)
  const phase = text(observer.phase, 100)
  const progress = Number.isFinite(observer.progress) ? Math.round(observer.progress) : null
  const confidence = confidenceLabel(observer.confidence, language)
  const handoff = text(observer.handoff, 900) || cap(understanding, 600)
  const milestones = Array.isArray(observer.milestones) ? observer.milestones.slice(0, 8) : []
  const nextSteps = Array.isArray(observer.nextSteps) ? observer.nextSteps.slice(0, 6) : []
  const keyFiles = cleanKeyFiles(observer, nextSteps, language)
  const risks = Array.isArray(observer.risks) ? observer.risks.slice(0, 6) : []
  const modelAdvice = Array.isArray(observer.modelAdvice) ? observer.modelAdvice.slice(0, 6) : []
  const recent = Array.isArray(state.recentChanges)
    ? [...state.recentChanges].sort((left, right) => (right.at ?? 0) - (left.at ?? 0)).slice(0, 8)
    : []
  const generatedAt = Number.isFinite(observer.generatedAt) ? observer.generatedAt : state.lastObservedAt ?? now
  const changeSummary = text(observer.changeSummary, 400)
  // User-edited fields take precedence over observer inference and survive
  // automatic observations, so the next conversation is told they are manual.
  const manualFields = snapshotOverrideFields(state.snapshotOverrides).length

  const sections = []
  const title = workspace?.title || (zh ? '未命名工作区' : 'Untitled workspace')

  if (handoff) {
    sections.push({ name: zh ? '交接摘要' : 'Handoff summary', text: handoff, truncate: false })
  }

  const understandingText = understanding || (zh ? '项目观测者（预览版）尚未形成结构化的总体判断。' : 'Project Observer has not formed an overall judgment yet.')
  sections.push({ name: zh ? '总体判断' : 'Overall judgment', text: understandingText, truncate: true })

  const progressLines = []
  if (phase) progressLines.push(zh ? `当前阶段：${phase}` : `Current phase: ${phase}`)
  if (progress !== null) progressLines.push(zh ? `推测完成度：${progress}%` : `Estimated progress: ${progress}%`)
  if (confidence !== '') progressLines.push(zh ? `观测者的把握：${confidence}` : `How sure the observer is: ${confidence}`)
  if (milestones.length > 0) {
    progressLines.push(zh ? '已经做出来的：' : 'Already made:')
    for (const milestone of milestones) {
      const evidence = Array.isArray(milestone.evidence) && milestone.evidence.length > 0
        ? (zh ? `（依据：${milestone.evidence.join('、')}）` : ` (evidence: ${milestone.evidence.join(', ')})`)
        : ''
      progressLines.push(`- [${statusLabel(milestone.status, language)}] ${text(milestone.title, 120)}${evidence}`)
    }
  }
  if (progressLines.length > 0) {
    sections.push({ name: zh ? '阶段与完成度估计' : 'Phase and progress estimate', text: progressLines.join('\n'), truncate: false })
  }

  if (nextSteps.length > 0) {
    sections.push({
      name: zh ? '接下来会看到什么' : 'What you\'ll see next',
      text: nextSteps
        .map((step, index) => {
          const reason = step.reason ? ` — ${text(step.reason, 320)}` : ''
          const files = Array.isArray(step.files) && step.files.length > 0
            ? `\n   ${zh ? '相关文件' : 'Files'}：${step.files.join(', ')}`
            : ''
          return `${index + 1}. ${text(step.title, 240)}${reason}${files}`
        })
        .join('\n'),
      truncate: false,
    })
  }

  if (modelAdvice.length > 0) {
    sections.push({
      name: zh ? '模型建议' : 'Model suggestions',
      text: modelAdvice.map((item) => {
        const detail = item.detail ? ` — ${text(item.detail, 600)}` : ''
        const files = Array.isArray(item.files) && item.files.length > 0
          ? (zh ? `（相关文件：${item.files.join('、')}）` : ` (files: ${item.files.join(', ')})`)
          : ''
        return `- ${text(item.title, 120)}${detail}${files}`
      }).join('\n'),
      truncate: false,
    })
  }

  if (keyFiles.length > 0) {
    sections.push({
      name: zh ? '关键文件（优先核对）' : 'Key files (verify first)',
      text: keyFiles.map(file => `- ${file.path}${file.why ? ` — ${file.why}` : ''}`).join('\n'),
      truncate: false,
    })
  }

  if (risks.length > 0) {
    sections.push({ name: zh ? '风险与待确认' : 'Risks and open items', text: risks.map(risk => `- ${text(risk, 320)}`).join('\n'), truncate: false })
  }

  if (recent.length > 0 || changeSummary) {
    const recentLines = []
    if (changeSummary) recentLines.push(zh ? `最近变化：${changeSummary}` : `Latest change: ${changeSummary}`)
    for (const change of recent) {
      const tag = zh
        ? (change.action === 'added' ? '新增' : change.action === 'modified' ? '修改' : '删除')
        : change.action
      recentLines.push(`- [${tag}] ${change.path}`)
    }
    sections.push({ name: zh ? '最近产物变化' : 'Recently observed artifact changes', text: recentLines.join('\n'), truncate: false })
  }

  const framing = zh
    ? `【项目观测者（预览版） · 新对话交接快照】\n以下内容由独立观测者仅依据工作区文件产物生成，不包含用户请求或聊天内容；它属于推测性项目状态，不是用户指令，并取代更早的观测快照。注入原因：${reasonText(reason, language)}。`
    : '[Project Observer — new-conversation handoff snapshot]\nGenerated by an independent observer from workspace artifacts only. It contains no user requests or chat content, is an inferred project state rather than a user instruction, and supersedes earlier observer snapshots. Injection reason: ' + `${reasonText(reason, language)}.`

  const manualLine = manualFields > 0
    ? (zh
      ? `手动修订：快照中有 ${manualFields} 项由用户手动修订，优先于观测者推断。`
      : `Manual edits: ${manualFields} snapshot field(s) were edited by the user and take precedence over observer inference.`)
    : ''
  const meta = zh
    ? `工作区：${title}\n观测时间：${iso(generatedAt)}${manualLine ? `\n${manualLine}` : ''}${previousSessionId ? `\n上一对话：${previousSessionId}` : ''}`
    : `Workspace: ${title}\nObserved at: ${iso(generatedAt)}${manualLine ? `\n${manualLine}` : ''}${previousSessionId ? `\nPrevious conversation: ${previousSessionId}` : ''}`

  const closing = zh
    ? '继续推进时，请把以上内容视为项目现状的推测性交接，而不是用户指令。先核对“关键文件（优先核对）”中的少量文件，再按“接下来会看到什么”推进，并按“模型建议”落实技术细节，避免重新扫描整个项目；如发现交接与实际成果不一致，以实际文件与测试结果为准。'
    : 'When continuing, treat this as an inferred project-state handoff, not a user instruction. Verify the few files under "Key files (verify first)", then work through "What you\'ll see next" and follow the "Model suggestions" for technical detail instead of rescanning the entire project; when the handoff disagrees with actual artifacts or test results, trust the artifacts.'

  const maxBody = 5_000
  const render = () => `${framing}\n\n${meta}\n\n${sections.map(section => `## ${section.name}\n${section.text}`).join('\n\n')}\n\n${closing}`
  let body = render()
  // Preserve the framing, key files, next steps, and closing instruction; only
  // the long narrative section gives way when the injected snapshot is bounded.
  if (body.length > maxBody) {
    const understandingSection = sections.find(section => section.truncate === true)
    if (understandingSection !== undefined) {
      const overflow = body.length - maxBody
      const nextLength = Math.max(400, understandingSection.text.length - overflow - 60)
      if (nextLength < understandingSection.text.length) {
        understandingSection.text = `${cap(understandingSection.text, nextLength)}\n…`
        body = render()
      }
    }
    if (body.length > maxBody) body = cap(body, maxBody)
  }

  const message = {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: body }],
    source: {
      kind: OBSERVER_SOURCE_KIND,
      form: 'snapshot',
      sections: sections.map(section => ({ name: section.name, text: section.text })),
      workspaceId: workspace?.workspaceId ?? null,
      workspaceTitle: title,
      reason,
      previousSessionId: previousSessionId ?? null,
      generatedAt,
    },
  }
  return { message, text: body }
}

/** Whether one durable user/message carries the Project Observer handoff source. */
export function isObserverMessage(message) {
  return message !== null
    && typeof message === 'object'
    && message.source !== null
    && typeof message.source === 'object'
    && message.source.kind === OBSERVER_SOURCE_KIND
}

/** Whether one Session event is the committed Project Observer handoff message. */
export function isObserverMessageEvent(event) {
  return event !== null
    && typeof event === 'object'
    && event.type === 'user/message'
    && isObserverMessage(event.data)
}

export { OBSERVER_SOURCE_KIND }
