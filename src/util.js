/** Small dependency-free helpers shared by the Host observer modules. */

/** Whether a value is a plain non-array object. */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Coerce unknown values to a trimmed string, bounded by `max`. */
export function text(value, max = 4_000) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return trimmed.length > max ? `${trimmed.slice(0, Math.max(0, max - 1))}…` : trimmed
}

/** Bound a string without trimming interior text (for excerpts and prompts). */
export function cap(value, max) {
  if (typeof value !== 'string') return ''
  if (value.length <= max) return value
  return `${value.slice(0, Math.max(0, max - 1))}…`
}

/** Human-readable error message without leaking a stack trace. */
export function errorMessage(error) {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error.length > 0) return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * Extract the first JSON object from a model response.
 * Tolerates a leading/trailing Markdown code fence and prose before/after the
 * object; returns `undefined` when no parseable object exists.
 * @param {string} raw model text.
 * @returns {Record<string, unknown> | undefined} parsed object.
 */
export function extractJsonObject(raw) {
  if (typeof raw !== 'string') return undefined
  let value = raw.trim()
  if (value === '') return undefined
  // Strip a single surrounding code fence when present.
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(value)
  if (fence !== null) value = fence[1].trim()
  const tryParse = (candidate) => {
    try {
      const parsed = JSON.parse(candidate)
      return isRecord(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }
  const direct = tryParse(value)
  if (direct !== undefined) return direct
  const first = value.indexOf('{')
  const last = value.lastIndexOf('}')
  if (first === -1 || last <= first) return undefined
  return tryParse(value.slice(first, last + 1))
}

/** Format a millisecond timestamp as an ISO string safe for logs. */
export function iso(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : ''
}

/** Normalize line endings and strip BOM for prompt excerpts. */
export function normalizeExcerpt(input) {
  return input
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}
