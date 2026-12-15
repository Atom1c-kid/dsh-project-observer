#!/usr/bin/env node
/**
 * Release verification for Project Observer.
 *
 * Dependency-free checks intended to run in CI and before tagging a release:
 *   1. JavaScript syntax for Host, Browser, scripts, and tests.
 *   2. Package / contract / bundle-patch / locale / icon consistency.
 *   3. Repository completeness for the public release.
 *   4. Local hygiene: no personal absolute paths or credential material.
 *   5. Clean naming: no deprecated product names or obsolete identifiers.
 *
 * Run with `npm run verify` (or `node scripts/verify.mjs`).
 */
import { spawnSync } from 'node:child_process'
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
const warnings = []
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'release', 'coverage', '.dsh', 'state'])
const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml', '.svg', '.txt', '.patch', '.html', '.css'])
const SELF = path.relative(ROOT, fileURLToPath(import.meta.url)).replace(/\\/g, '/')

function fail(message) {
  failures.push(message)
}

function warn(message) {
  warnings.push(message)
}

async function exists(relativePath) {
  try {
    await stat(path.join(ROOT, relativePath))
    return true
  } catch {
    return false
  }
}

async function readJson(relativePath) {
  try {
    return JSON.parse(await readFile(path.join(ROOT, relativePath), 'utf8'))
  } catch (error) {
    fail(`${relativePath}: invalid JSON (${error.message})`)
    return undefined
  }
}

async function walk(relativeDir = '.') {
  const entries = await readdir(path.join(ROOT, relativeDir), { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (entry.name === '.DS_Store') continue
    const relative = relativeDir === '.' ? entry.name : `${relativeDir}/${entry.name}`
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      files.push(...await walk(relative))
    } else if (entry.isFile()) {
      files.push(relative)
    }
  }
  return files
}

async function checkSyntax() {
  const candidates = (await walk()).filter(file => /\.(?:js|mjs)$/.test(file) && !file.startsWith('test/fixtures/'))
  for (const relative of candidates) {
    const result = spawnSync(process.execPath, ['--check', path.join(ROOT, relative)], { encoding: 'utf8' })
    if (result.status !== 0) {
      fail(`${relative}: syntax check failed\n${(result.stderr || result.stdout || '').trim()}`)
    }
  }
  console.log(`  syntax: checked ${candidates.length} JS files`)
}

async function checkManifest() {
  const manifest = await readJson('package.json')
  if (manifest === undefined) return
  let contract
  try {
    contract = await import(pathToFileURL(path.join(ROOT, 'src/contract.js')).href)
  } catch (error) {
    fail(`src/contract.js could not be imported: ${error.message}`)
    return
  }
  if (manifest.name !== contract.PACKAGE_NAME) fail(`package.json name ${manifest.name} !== contract PACKAGE_NAME ${contract.PACKAGE_NAME}`)
  if (manifest.name !== 'dsh-project-observer') fail(`package.json name should be dsh-project-observer, got ${manifest.name}`)
  if (manifest.license !== 'MIT') fail('package.json license must be MIT')
  if (manifest.type !== 'module') fail('package.json type must be module')
  if (manifest.dependencies !== undefined && Object.keys(manifest.dependencies).length > 0) fail('runtime dependencies are not allowed')
  if (manifest.engines?.dsh !== contract.SUPPORTED_DSH_RANGE) fail(`engines.dsh ${manifest.engines?.dsh} !== contract SUPPORTED_DSH_RANGE ${contract.SUPPORTED_DSH_RANGE}`)
  if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') fail('dsh.bundle.patch must point to ./cordis.patch.yml')
  if (manifest.dsh?.client?.platform !== 'web') fail('dsh.client.platform must be web')
  const inject = manifest.dsh?.client?.inject
  for (const required of ['@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-sidebar-right', '@deepseek-ai/dsh-client-ui-workspace']) {
    if (!Array.isArray(inject) || !inject.includes(required)) fail(`dsh.client.inject is missing ${required}`)
  }
  for (const [exportName, target] of Object.entries(manifest.exports ?? {})) {
    if (typeof target !== 'string' || target.includes('*')) continue
    if (!await exists(target.replace(/^\.\//, ''))) fail(`package.json exports["${exportName}"] target ${target} does not exist`)
  }
  const requiredInFiles = ['index.js', 'client.js', 'src', 'cordis.patch.yml', 'docs', 'site', 'README.md', 'README.zh.md', 'CONTRACT.md', 'CHANGELOG.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md', 'PRIVACY.md', 'CONTRIBUTING.md', 'LICENSE', 'scripts', 'test']
  for (const required of requiredInFiles) {
    if (!Array.isArray(manifest.files) || !manifest.files.includes(required)) fail(`package.json files is missing ${required}`)
  }
  for (const script of ['verify', 'test', 'check', 'check:dsh']) {
    if (typeof manifest.scripts?.[script] !== 'string') fail(`package.json scripts.${script} is missing`)
  }

  const patch = await readFile(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  if (!new RegExp(`id:\\s*${contract.PLUGIN_ROW_ID}\\b`).test(patch)) fail('cordis.patch.yml row id does not match contract PLUGIN_ROW_ID')
  if (!patch.includes(`name: '${contract.PACKAGE_NAME}'`) && !patch.includes(`name: "${contract.PACKAGE_NAME}"`)) fail('cordis.patch.yml row name does not match contract PACKAGE_NAME')
  for (const row of ['insert:', 'scanIntervalMs:', 'pressureThreshold:', 'autoHandoff:', 'autoOpen:']) {
    if (!patch.includes(row)) fail(`cordis.patch.yml missing ${row}`)
  }
  console.log(`  manifest: ${manifest.name}@${manifest.version} (DSH ${manifest.engines?.dsh})`)
  return manifest
}

async function checkLocalesAndIcon() {
  for (const locale of ['zh', 'en']) {
    const data = await readJson(`locale/${locale}.json`)
    if (data === undefined) continue
    if (typeof data.meta?.title !== 'string' || data.meta.title.trim() === '') fail(`locale/${locale}.json meta.title is missing`)
    const expectedTitle = locale === 'zh' ? '项目观测者（预览版）' : 'Project Observer'
    if (data.meta?.title !== expectedTitle) fail(`locale/${locale}.json meta.title should be ${expectedTitle}`)
    if (typeof data.meta?.description !== 'string' || data.meta.description.length < 80) fail(`locale/${locale}.json meta.description is too short`)
    if (data.meta?.detail !== undefined) {
      const detail = data.meta.detail
      if (typeof detail !== 'string' || !/^docs\/[A-Za-z0-9._/-]+\.(?:md|markdown)$/.test(detail) || detail.includes('..')) {
        fail(`locale/${locale}.json meta.detail must be a docs/*.md path inside the package`)
        continue
      }
      try {
        const detailDocument = await readFile(path.join(ROOT, detail), 'utf8')
        const image = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(detailDocument)
        if (image === null) {
          fail(`${detail} must reference one preview image`)
        } else {
          const imagePath = image[1]
          if (/^[a-z][a-z0-9+.-]*:/i.test(imagePath) || imagePath.startsWith('/') || imagePath.includes('..')) {
            fail(`${detail} image must be a package-relative local path`)
          } else if (!await exists(path.posix.join(path.posix.dirname(detail), imagePath))) {
            fail(`${detail} references a missing image: ${imagePath}`)
          }
        }
      } catch (error) {
        fail(`locale/${locale}.json meta.detail points to an unreadable file: ${detail} (${error.message})`)
      }
    }
  }
  const icon = await readFile(path.join(ROOT, 'icon.svg'), 'utf8')
  if (!icon.includes('<svg') || !icon.includes('</svg>')) fail('icon.svg is not a complete SVG')
  if (Buffer.byteLength(icon) > 50_000) fail('icon.svg is unexpectedly large')
  console.log('  locales/icon: parsed')
}

async function checkRepositoryFiles() {
  const required = [
    'README.md', 'README.zh.md', 'LICENSE', 'SECURITY.md', 'PRIVACY.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'CHANGELOG.md',
    'CONTRACT.md', 'docs/DESIGN.md', 'docs/COMPATIBILITY.md', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg',
    'site/index.html', 'site/styles.css', 'site/app.js', 'site/assets/icon.svg', 'site/assets/social-card.png',
    'site/assets/project-observer-1.0.1-film-1080p.mp4', 'site/assets/film-poster.jpg',
    'scripts/verify.mjs', 'scripts/check-dsh-compat.mjs',
    'test/host.test.mjs', 'test/client.test.mjs', 'test/compat.test.mjs', 'test/site.test.mjs',
  ]
  for (const relative of required) {
    if (!await exists(relative)) fail(`required release file is missing: ${relative}`)
  }
  // CI workflows are maintained in the repository; an npm tarball may omit dot dirs.
  if (await exists('.github')) {
    for (const relative of ['.github/workflows/ci.yml', '.github/workflows/release.yml', '.github/workflows/pages.yml']) {
      if (!await exists(relative)) fail(`required workflow is missing: ${relative}`)
    }
  } else {
    warn('no .github directory found (expected in the git repository; skipped in tarballs)')
  }
  const ignore = await readFile(path.join(ROOT, '.gitignore'), 'utf8').catch(() => '')
  if (ignore === '') {
    // npm tarballs intentionally omit repository-only dotfiles. Require the
    // ignore file in a checkout, but allow verification inside an extracted
    // package tarball (which has no .git/.github directory).
    if (await exists('.git') || await exists('.github')) fail('.gitignore is missing from the repository checkout')
    else warn('no .gitignore found (expected in the repository; skipped in tarballs)')
  } else {
    for (const marker of ['node_modules', '.env', '*.pem', '*.key', 'state', '.DS_Store']) {
      if (!ignore.includes(marker)) fail(`.gitignore should exclude ${marker}`)
    }
  }
  const changelog = await readFile(path.join(ROOT, 'CHANGELOG.md'), 'utf8').catch(() => '')
  const manifest = await readJson('package.json')
  if (manifest !== undefined && !changelog.includes(`[${manifest.version}]`)) {
    fail(`CHANGELOG.md does not contain an entry for [${manifest.version}]`)
  }
  console.log('  repository: required release files present')
}

async function checkHygiene() {
  const files = (await walk()).filter((relative) => {
    if (relative === SELF) return false
    if (relative.startsWith('test/')) return false // tests contain deliberately synthetic sentinel values
    if (relative.startsWith('scripts/')) return false // scripts contain hygiene patterns
    if (relative === 'package-lock.json') return false
    const extension = path.extname(relative).toLowerCase()
    return TEXT_EXTENSIONS.has(extension) || relative === '.gitignore' || relative === '.editorconfig'
  })
  const rules = [
    { name: 'private key header', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/ },
    { name: 'OpenAI/DeepSeek-style API key', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
    { name: 'GitHub personal access token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
    { name: 'GitHub fine-grained token', pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
    { name: 'AWS access key id', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'Google API key', pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
    { name: 'Slack token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
    { name: 'credential env assignment', pattern: /\b(?:DEEPSEEK|OPENAI|ANTHROPIC|OPENROUTER|API|AUTH|ACCESS)[A-Z0-9_]*(?:KEY|TOKEN|SECRET)\s*[:=]\s*["']?[A-Za-z0-9_\-]{16,}/i },
    { name: 'personal absolute path', pattern: /\/(?:Users|home)\/[A-Za-z0-9._-]+\// },
  ]
  let findings = 0
  for (const relative of files) {
    const content = await readFile(path.join(ROOT, relative), 'utf8')
    for (const rule of rules) {
      const match = rule.pattern.exec(content)
      if (match !== null) {
        findings += 1
        fail(`hygiene: ${relative} looks like it contains a ${rule.name}`)
      }
    }
  }
  if (findings === 0) console.log(`  hygiene: scanned ${files.length} text files; no credential or personal-path patterns`)
}

async function checkDeprecatedNames() {
  const files = (await walk()).filter((relative) => {
    if (relative === SELF) return false
    if (relative === 'package-lock.json') return false
    const extension = path.extname(relative).toLowerCase()
    return TEXT_EXTENSIONS.has(extension) || relative === '.gitignore' || relative === '.editorconfig'
  })
  const rules = [
    // Patterns are assembled from fragments so the repository itself stays
    // free of the deprecated names it checks for.
    { name: 'deprecated product name', pattern: new RegExp(`\\b${'wat'}${'cher'}\\b`, 'i') },
    {
      name: 'obsolete version wording',
      pattern: new RegExp(`${'schema'}\\s*v${'2'}|${'schema'}${'Version'}|${'OBSERVATION'}_${'SCHEMA'}_VERSION|${'STATE'}_VERSION`, 'i'),
    },
    { name: 'obsolete compatibility identifier', pattern: new RegExp(`\\b${'LEG'}${'ACY'}_[A-Z_]+`) },
    {
      name: 'obsolete history wording',
      pattern: new RegExp(`\\b${'leg'}${'acy'}\\b|\\b${'proto'}${'type'}\\b|\\b${'pre'}-rename\\b|\\b${'inter'}${'im'} preview\\b`, 'i'),
    },
  ]
  let findings = 0
  for (const relative of files) {
    const content = await readFile(path.join(ROOT, relative), 'utf8')
    for (const rule of rules) {
      if (rule.pattern.test(content)) {
        findings += 1
        fail(`naming: ${relative} contains ${rule.name}`)
      }
    }
  }
  if (findings === 0) console.log(`  naming: scanned ${files.length} text files; no deprecated names or obsolete identifiers`)
}

async function main() {
  console.log(`Project Observer verification (${ROOT})`)
  await checkSyntax()
  const manifest = await checkManifest()
  await checkLocalesAndIcon()
  await checkRepositoryFiles()
  await checkHygiene()
  await checkDeprecatedNames()
  if (warnings.length > 0) {
    console.log('\nWarnings:')
    for (const message of warnings) console.log(`  - ${message}`)
  }
  if (failures.length > 0) {
    console.error(`\nVerification failed (${failures.length}):`)
    for (const message of failures) console.error(`  - ${message}`)
    process.exitCode = 1
    return
  }
  console.log(`\nVerification passed${manifest === undefined ? '' : ` for ${manifest.name}@${manifest.version}`}.`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
