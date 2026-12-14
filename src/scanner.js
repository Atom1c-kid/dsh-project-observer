/**
 * Project-artifact scanner.
 *
 * The observer reads only text-candidate files under the selected workspace.
 * It skips hidden entries, dependency/build/cache directories, lockfiles,
 * credential-looking names and generated/minified files. Only text-candidate
 * files are ever read for hashes or excerpts; binary, large, unknown-extension
 * and excluded files contribute metadata and a change action only. It never
 * touches session logs or conversation content.
 */
import { createHash } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { cap, normalizeExcerpt } from './util.js'

/** Extensions treated as text when choosing excerpts. */
const TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.mdx', '.txt', '.rst', '.adoc',
  '.json', '.jsonc', '.json5', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env.example',
  '.xml', '.html', '.htm', '.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro',
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts',
  '.py', '.pyi', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.scala', '.swift',
  '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh', '.cs', '.fs', '.php', '.pl', '.lua',
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd',
  '.sql', '.graphql', '.gql', '.prisma', '.proto', '.tf', '.hcl', '.dockerfile',
])

/** Extensions that are never read as text. */
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.avif', '.heic',
  '.mp3', '.mp4', '.mov', '.avi', '.mkv', '.wav', '.ogg', '.flac', '.webm',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp',
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.jar', '.war', '.whl', '.egg',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.dat', '.class', '.o', '.a', '.obj', '.pyc', '.pyo',
  '.sqlite', '.db', '.db3', '.pdb', '.dmg', '.iso',
])

/** Well-known extension-less text files. */
const SPECIAL_TEXT_NAMES = new Set([
  'readme', 'license', 'licence', 'notice', 'copying', 'authors', 'changelog', 'changes',
  'makefile', 'dockerfile', 'containerfile', 'procfile', 'gemfile', 'rakefile', 'justfile',
  'cmakelists.txt', 'vagrantfile', 'agents.md', 'claude.md', 'contributing.md',
])

/** Lockfiles and credential-looking names are skipped entirely, never read. */
const SKIPPED_FILE_PATTERNS = [
  /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|cargo\.lock|poetry\.lock|pdm\.lock|uv\.lock|composer\.lock|gemfile\.lock|go\.sum|flake\.lock)$/i,
  // Credential-looking data files; extensions are restricted to data/key
  // formats so ordinary source modules such as auth.ts or api-key.ts remain
  // project artifacts.
  /(?:^|[._-])(?:secret|secrets|credential|credentials|passwd|password|passwords|private[_-]?key|api[_-]?key|access[_-]?token|auth[_-]?key)(?:\.(?:json|ya?ml|txt|env|ini|cfg|conf|toml|xml|properties|key|pem|p8|p12|pfx|jks|keystore))?$/i,
  /(?:^|[._-])(?:service[_-]?account|kube[_-]?config)(?:\.(?:json|ya?ml))?$/i,
  /(?:^|[._-])(?:token|auth)(?:\.(?:json|ya?ml|txt))$/i,
  // Environment files not hidden by a leading dot (prod.env, app.env.production,
  // bare env); env.ts/env.config.ts source modules are not matched.
  /^(?:env|.*\.env(?:\.(?:local|dev|development|prod|production|staging|stage|test|testing|qa|preview|example|sample|template))?)$/i,
  // SSH and similar private key file names.
  /(?:^|[._-])id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/i,
  /\.(?:pem|key|p12|pfx|p8|jks|keystore|mobileprovision|tfvars|tfstate|kdbx|ppk|asc|gpg|ovpn)$/i,
]

/** Generated/minified files are indexed but excluded from text excerpts. */
const GENERATED_FILE_PATTERN = /(?:\.min\.(?:js|css)|\.map|\.snap)$/i

/** Human-readable byte size. */
export function humanSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Stable SHA-1 used only for change detection, never for security. */
function digest(buffer) {
  return createHash('sha1').update(buffer).digest('hex')
}

function extensionOf(name) {
  const ext = path.extname(name).toLowerCase()
  return ext
}

function baseNameOf(name) {
  const lower = name.toLowerCase()
  if (SPECIAL_TEXT_NAMES.has(lower)) return lower
  const withoutExt = lower.replace(/\.[a-z0-9]+$/, '')
  return withoutExt
}

/** Whether a relative path may be read as text for excerpts. */
export function isTextCandidate(relPath, name) {
  if (GENERATED_FILE_PATTERN.test(name)) return false
  const ext = extensionOf(name)
  if (BINARY_EXTENSIONS.has(ext)) return false
  if (TEXT_EXTENSIONS.has(ext)) return true
  return SPECIAL_TEXT_NAMES.has(name.toLowerCase()) || SPECIAL_TEXT_NAMES.has(baseNameOf(name))
}

function isBinaryByExtension(name) {
  return BINARY_EXTENSIONS.has(extensionOf(name))
}

function isSkippedFile(name) {
  return SKIPPED_FILE_PATTERNS.some(pattern => pattern.test(name))
}

function isSkippedDir(name, excluded) {
  return name.startsWith('.') || excluded.has(name)
}

/** BFS walk of the workspace, skipping symlinks and excluded directories. */
async function walkWorkspace(root, config) {
  const excluded = new Set(config.excludeDirs)
  const files = []
  let truncated = false
  const queue = [{ abs: root, rel: '', depth: 0 }]
  for (let index = 0; index < queue.length; index += 1) {
    const dir = queue[index]
    let entries
    try {
      entries = await readdir(dir.abs, { withFileTypes: true })
    } catch (error) {
      if (dir.rel === '') throw error
      continue
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (files.length >= config.maxScanFiles) {
        truncated = true
        break
      }
      // Hidden files, directories and all symlinks are never followed: the
      // observer must stay inside the selected workspace and avoid secrets.
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (!isSkippedDir(entry.name, excluded) && dir.depth < config.maxDepth) {
          queue.push({ abs: path.join(dir.abs, entry.name), rel: dir.rel === '' ? entry.name : `${dir.rel}/${entry.name}`, depth: dir.depth + 1 })
        }
        continue
      }
      if (!entry.isFile() || isSkippedFile(entry.name)) continue
      const abs = path.join(dir.abs, entry.name)
      let info
      try {
        info = await stat(abs)
      } catch {
        continue
      }
      if (!info.isFile()) continue
      files.push({
        rel: dir.rel === '' ? entry.name : `${dir.rel}/${entry.name}`,
        abs,
        name: entry.name,
        size: info.size,
        mtimeMs: info.mtimeMs,
        ctimeMs: info.ctimeMs,
      })
    }
    if (truncated) break
  }
  files.sort((left, right) => left.rel.localeCompare(right.rel))
  return { files, truncated }
}

/** Compact baseline tree listing bounded by both entry and character budgets. */
export function formatTree(files, maxEntries = 300, maxChars = 5_000) {
  const lines = []
  let used = 0
  let omitted = 0
  for (const file of files) {
    if (lines.length >= maxEntries) {
      omitted = files.length - lines.length
      break
    }
    const line = `- ${file.rel} (${humanSize(file.size)})`
    if (used + line.length + 1 > maxChars) {
      omitted = files.length - lines.length
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  if (omitted > 0) lines.push(`- … ${omitted} more file(s) not listed`)
  return lines.join('\n')
}

function representativeScore(file) {
  const lower = file.rel.toLowerCase()
  const name = file.name.toLowerCase()
  let score = 0
  if (name.startsWith('readme')) score += 120
  else if (name === 'agents.md' || name === 'claude.md') score += 100
  else if (['package.json', 'pyproject.toml', 'cargo.toml', 'go.mod', 'composer.json', 'pom.xml', 'build.gradle', 'requirements.txt', 'gemfile', 'makefile', 'dockerfile'].includes(name)) score += 95
  else if (name.includes('changelog') || name.includes('roadmap') || name.includes('todo')) score += 60
  else if (lower.startsWith('docs/') || lower.includes('/docs/')) score += 55
  else if (lower.startsWith('src/') || lower.includes('/src/')) score += 15
  const depth = file.rel.split('/').length - 1
  score -= depth * 3
  return score
}

/** Pick representative text files for a baseline understanding. */
export function selectRepresentativeFiles(files, config) {
  const candidates = files.filter(file =>
    isTextCandidate(file.rel, file.name)
    && !isSkippedFile(file.name)
    && file.size <= config.maxFileBytes)
  candidates.sort((left, right) =>
    representativeScore(right) - representativeScore(left)
    || right.mtimeMs - left.mtimeMs
    || left.rel.localeCompare(right.rel))
  return candidates.slice(0, config.maxBaselineFiles)
}

/** Read one text file, returning its exact bytes hash and normalized text. */
async function readTextCandidate(file, config) {
  if (file.size > config.maxFileBytes) return { large: true }
  // Defense in depth: even a buggy caller cannot make the scanner read a
  // file that is not an admitted text candidate.
  if (!isTextCandidate(file.rel, file.name)) return { nonText: true }
  let buffer
  try {
    buffer = await readFile(file.abs)
  } catch (error) {
    return { unreadable: true, error }
  }
  const hash = digest(buffer)
  if (buffer.includes(0)) return { hash, binary: true }
  const normalized = normalizeExcerpt(buffer.toString('utf8'))
  return { hash, text: normalized, binary: false }
}

function baselineEntryFor(file, config) {
  const entry = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs }
  if (file.size > config.maxFileBytes) entry.large = true
  else if (isBinaryByExtension(file.name)) entry.binary = true
  return entry
}

/**
 * Scan one workspace and either prepare a baseline or a delta.
 *
 * @param {object} options scan options.
 * @param {string} options.workspacePath canonical workspace directory.
 * @param {Record<string, object>} options.previousIndex artifact metadata from the last committed observation.
 * @param {boolean} options.baselineDone whether a prior committed observation exists.
 * @param {ReturnType<import('./config.js').resolveConfig>} options.config resolved config.
 * @returns {Promise<object>} baseline or delta scan result with the next index.
 */
export async function scanWorkspace({ workspacePath, previousIndex, baselineDone, config }) {
  const { files, truncated } = await walkWorkspace(workspacePath, config)
  const textFileCount = files.filter(file => isTextCandidate(file.rel, file.name)).length
  if (!baselineDone) {
    const selected = selectRepresentativeFiles(files, config)
    const excerpts = []
    for (const file of selected) {
      const read = await readTextCandidate(file, config)
      if (read.unreadable || read.binary || read.text === undefined || read.text === '') continue
      const bounded = cap(read.text, config.maxExcerptChars)
      excerpts.push({ path: file.rel, text: bounded, truncated: read.text.length > config.maxExcerptChars })
    }
    const index = {}
    for (const file of files) index[file.rel] = baselineEntryFor(file, config)
    return {
      mode: 'baseline',
      index,
      fileCount: files.length,
      textFileCount,
      truncated,
      paths: files.map(file => file.rel),
      treeText: formatTree(files),
      excerpts,
      changes: [],
      scannedAt: Date.now(),
    }
  }

  const previous = previousIndex !== null && typeof previousIndex === 'object' && !Array.isArray(previousIndex)
    ? previousIndex
    : {}
  const nextIndex = {}
  const seen = new Set()
  const added = []
  const modified = []
  const deleted = []

  for (const file of files) {
    const rel = file.rel
    seen.add(rel)
    const prev = previous[rel]
    if (prev !== undefined
      && prev.size === file.size
      && prev.mtimeMs === file.mtimeMs
      && prev.ctimeMs === file.ctimeMs) {
      nextIndex[rel] = prev
      continue
    }
    if (isBinaryByExtension(file.name)) {
      const entry = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, binary: true }
      nextIndex[rel] = entry
      if (prev !== undefined) modified.push({ path: rel, action: 'modified', size: file.size, mtimeMs: file.mtimeMs, binary: true })
      else added.push({ path: rel, action: 'added', size: file.size, mtimeMs: file.mtimeMs, binary: true })
      continue
    }
    if (file.size > config.maxFileBytes) {
      nextIndex[rel] = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, large: true }
      if (prev !== undefined) modified.push({ path: rel, action: 'modified', size: file.size, mtimeMs: file.mtimeMs, large: true })
      else added.push({ path: rel, action: 'added', size: file.size, mtimeMs: file.mtimeMs, large: true })
      continue
    }
    const read = await readTextCandidate(file, config)
    if (read.unreadable) {
      // Keep the old metadata so a later scan retries; never report a
      // transient read failure as a deletion.
      if (prev !== undefined) nextIndex[rel] = prev
      continue
    }
    if (read.nonText === true) {
      // Unknown/custom extensions are only indexed by metadata; their content
      // is never read, hashed, or excerpted.
      const entry = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs }
      nextIndex[rel] = entry
      const change = { path: rel, action: prev !== undefined ? 'modified' : 'added', size: file.size, mtimeMs: file.mtimeMs }
      if (prev !== undefined) modified.push(change)
      else added.push(change)
      continue
    }
    if (read.binary === true) {
      nextIndex[rel] = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, hash: read.hash, binary: true }
      if (prev !== undefined) modified.push({ path: rel, action: 'modified', size: file.size, mtimeMs: file.mtimeMs, binary: true })
      else added.push({ path: rel, action: 'added', size: file.size, mtimeMs: file.mtimeMs, binary: true })
      continue
    }
    if (prev !== undefined && prev.hash !== undefined && prev.hash === read.hash && prev.binary !== true) {
      // Metadata moved but content is identical; refresh metadata only.
      nextIndex[rel] = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, hash: read.hash }
      continue
    }
    nextIndex[rel] = { size: file.size, mtimeMs: file.mtimeMs, ctimeMs: file.ctimeMs, hash: read.hash }
    const excerpt = { text: cap(read.text, config.maxExcerptChars), truncated: read.text.length > config.maxExcerptChars }
    const change = { path: rel, action: prev !== undefined ? 'modified' : 'added', size: file.size, mtimeMs: file.mtimeMs, excerpt }
    if (prev !== undefined) modified.push(change)
    else added.push(change)
  }

  if (!truncated) {
    for (const [rel, prev] of Object.entries(previous)) {
      if (seen.has(rel)) continue
      deleted.push({ path: rel, action: 'deleted', size: prev?.size ?? null })
    }
  } else {
    // Incomplete traversal cannot prove deletion; retain unseen prior metadata.
    for (const [rel, prev] of Object.entries(previous)) {
      if (!Object.hasOwn(nextIndex, rel) && !seen.has(rel)) nextIndex[rel] = prev
    }
  }

  added.sort((left, right) => (right.mtimeMs ?? 0) - (left.mtimeMs ?? 0) || left.path.localeCompare(right.path))
  modified.sort((left, right) => (right.mtimeMs ?? 0) - (left.mtimeMs ?? 0) || left.path.localeCompare(right.path))
  deleted.sort((left, right) => left.path.localeCompare(right.path))
  const changes = [...added, ...modified, ...deleted]
  return {
    mode: 'delta',
    index: nextIndex,
    fileCount: files.length,
    textFileCount,
    truncated,
    paths: files.map(file => file.rel),
    treeText: '',
    excerpts: [],
    added,
    modified,
    deleted,
    changes,
    scannedAt: Date.now(),
  }
}
