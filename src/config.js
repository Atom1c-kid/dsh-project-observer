/**
 * Runtime configuration for the project observer Host plugin.
 *
 * The bundle's cordis.patch.yml supplies the shipped defaults. Every value is
 * validated and clamped here so a hand-edited row cannot make the observer
 * scan unbounded trees, call a model with absurd limits, or crash on startup.
 */

/** Directories never descended into: dependency, VCS, build, cache and tool state. */
export const DEFAULT_EXCLUDE_DIRS = Object.freeze([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'target',
  'vendor',
  'venv',
  '__pycache__',
  'tmp',
  'temp',
  'logs',
  'log',
  'secrets',
  'secret',
  'codex',
  'claude',
])

/** Default config; the patch row may override any field. */
export const DEFAULT_CONFIG = Object.freeze({
  /** Periodic artifact scan cadence, milliseconds. */
  scanIntervalMs: 30_000,
  /** Debounce after a turn or workspace change, milliseconds. */
  turnDebounceMs: 2_500,
  /** Context pressure ratio at which a new conversation is recommended. */
  pressureThreshold: 0.8,
  /** Observer narrative language: 'zh' (Simplified Chinese) or 'en'. */
  language: 'zh',
  /** Inject the observer handoff automatically into a new conversation's first step. */
  autoHandoff: true,
  /** Let the browser auto-open the observer panel for enabled workspaces. */
  autoOpen: true,
  /** Optional explicit model route; must be supplied together. */
  provider: '',
  model: '',
  /** Output token ceiling for one observer observation, including any reasoning output. */
  maxOutputTokens: 4_096,
  /** Whole auxiliary model call deadline. */
  llmTimeoutMs: 90_000,
  /** Maximum files indexed per workspace. */
  maxScanFiles: 2_000,
  /** Maximum depth of directories below the workspace root. */
  maxDepth: 6,
  /** Text files larger than this are indexed but never read for excerpts. */
  maxFileBytes: 200_000,
  /** Characters kept from one file excerpt. */
  maxExcerptChars: 1_600,
  /** Representative files included in a baseline observation. */
  maxBaselineFiles: 6,
  /** Changed files with excerpts included in one delta observation. */
  maxDeltaFiles: 12,
  /** Hard ceiling on the model-facing observation prompt. */
  maxPromptChars: 16_000,
  /** Extra directory names to skip, merged with DEFAULT_EXCLUDE_DIRS. */
  excludeDirs: [],
})

const clampInt = (value, fallback, min, max) => {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

const clampNumber = (value, fallback, min, max) => {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

const stringList = (value, maxEntries, maxChars) => {
  if (!Array.isArray(value)) return []
  const out = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (trimmed === '' || trimmed.length > maxChars) continue
    if (!out.includes(trimmed)) out.push(trimmed)
    if (out.length >= maxEntries) break
  }
  return out
}

/**
 * Resolve untrusted plugin config into a frozen, bounded config.
 * @param {unknown} input raw Loader row config.
 * @returns {Readonly<typeof DEFAULT_CONFIG>} resolved config.
 */
export function resolveConfig(input) {
  const raw = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const language = raw.language === 'en' ? 'en' : 'zh'
  let provider = typeof raw.provider === 'string' ? raw.provider.trim() : ''
  let model = typeof raw.model === 'string' ? raw.model.trim() : ''
  // The route override is a pair; a half pair is ignored rather than failing
  // every observation later.
  if (provider === '' || model === '') {
    provider = ''
    model = ''
  }
  const extraExclude = stringList(raw.excludeDirs, 50, 80)
  const excludeDirs = [...new Set([...DEFAULT_EXCLUDE_DIRS, ...extraExclude])]
  return Object.freeze({
    scanIntervalMs: clampInt(raw.scanIntervalMs, DEFAULT_CONFIG.scanIntervalMs, 5_000, 3_600_000),
    turnDebounceMs: clampInt(raw.turnDebounceMs, DEFAULT_CONFIG.turnDebounceMs, 250, 120_000),
    pressureThreshold: clampNumber(raw.pressureThreshold, DEFAULT_CONFIG.pressureThreshold, 0.1, 0.99),
    language,
    autoHandoff: raw.autoHandoff !== false,
    autoOpen: raw.autoOpen !== false,
    provider,
    model,
    maxOutputTokens: clampInt(raw.maxOutputTokens, DEFAULT_CONFIG.maxOutputTokens, 256, 8_192),
    llmTimeoutMs: clampInt(raw.llmTimeoutMs, DEFAULT_CONFIG.llmTimeoutMs, 5_000, 300_000),
    maxScanFiles: clampInt(raw.maxScanFiles, DEFAULT_CONFIG.maxScanFiles, 50, 20_000),
    maxDepth: clampInt(raw.maxDepth, DEFAULT_CONFIG.maxDepth, 1, 16),
    maxFileBytes: clampInt(raw.maxFileBytes, DEFAULT_CONFIG.maxFileBytes, 4_096, 5_000_000),
    maxExcerptChars: clampInt(raw.maxExcerptChars, DEFAULT_CONFIG.maxExcerptChars, 200, 8_000),
    maxBaselineFiles: clampInt(raw.maxBaselineFiles, DEFAULT_CONFIG.maxBaselineFiles, 0, 20),
    maxDeltaFiles: clampInt(raw.maxDeltaFiles, DEFAULT_CONFIG.maxDeltaFiles, 0, 40),
    maxPromptChars: clampInt(raw.maxPromptChars, DEFAULT_CONFIG.maxPromptChars, 2_000, 60_000),
    excludeDirs: Object.freeze(excludeDirs),
  })
}
