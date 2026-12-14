#!/usr/bin/env node
/**
 * DSH compatibility smoke check for Project Observer.
 *
 * Reads the installed DeepSeek Harness version, compares it with the plugin's
 * declared `engines.dsh` range, and verifies that the DSH packages backing the
 * Host and Browser seams in `src/dsh-bridge.js` / `client.js` still exist.
 *
 * Usage:
 *   node scripts/check-dsh-compat.mjs [--strict] [--dsh-dir <package dir>]
 *
 * The DSH installation is located from `--dsh-dir`, `DSH_INSTALL_DIR`, or the
 * default macOS Desktop path. For asar installations, run with Electron Node:
 *   ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs
 *
 * When no readable DSH installation is found, the script reports SKIP and
 * exits 0, unless `--strict` was passed (then it exits 1). Version or seam
 * failures always exit 1.
 */
import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_DIRS = [
  '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh',
  '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh',
]

/** Packages that own the DSH surfaces Project Observer uses. */
const SEAM_PACKAGES = [
  'dsh-agent',
  'dsh-client-connection',
  'dsh-client-locale',
  'dsh-client-ui-sidebar-right',
  'dsh-client-ui-workspace',
  'dsh-llm',
  'dsh-session',
  'dsh-session-data',
  'dsh-session-projection',
  'dsh-token-meter',
  'dsh-workspace',
  'dsh-agent-default-model',
]

function parseArgs(argv) {
  const options = { strict: false, dir: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--strict') options.strict = true
    else if (arg === '--dsh-dir') options.dir = argv[++index]
    else if (arg.startsWith('--dsh-dir=')) options.dir = arg.slice('--dsh-dir='.length)
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/check-dsh-compat.mjs [--strict] [--dsh-dir <path>]')
      process.exit(0)
    } else {
      console.error(`Unknown argument: ${arg}`)
      process.exit(2)
    }
  }
  return options
}

function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value ?? '').trim())
  if (match === null) return undefined
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}

function comparePrerelease(left, right) {
  const a = left.prerelease
  const b = right.prerelease
  if (a.length === 0 && b.length === 0) return 0
  if (a.length === 0) return 1
  if (b.length === 0) return -1
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if (index >= a.length) return -1
    if (index >= b.length) return 1
    const x = a[index]
    const y = b[index]
    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) {
      if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1
    } else if (xNumeric) {
      return -1
    } else if (yNumeric) {
      return 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}

function compareVersions(left, right) {
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1
  }
  return comparePrerelease(left, right)
}

/** Minimal SemVer caret check covering the plugin's `^x.y.z[-pre]` range. */
function satisfiesCaret(versionText, rangeText) {
  const match = /^\^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(String(rangeText ?? '').trim())
  if (match === null) return { supported: false, reason: `unsupported range syntax: ${rangeText}` }
  const version = parseVersion(versionText)
  const lower = parseVersion(match[1])
  if (version === undefined || lower === undefined) return { supported: false, reason: 'unparseable version/range' }
  const upper = lower.major > 0
    ? { major: lower.major + 1, minor: 0, patch: 0, prerelease: [] }
    : lower.minor > 0
      ? { major: 0, minor: lower.minor + 1, patch: 0, prerelease: [] }
      : { major: 0, minor: 0, patch: lower.patch + 1, prerelease: [] }
  const ok = compareVersions(version, lower) >= 0 && compareVersions(version, upper) < 0
  return { supported: ok, reason: `${versionText} ${ok ? 'satisfies' : 'does not satisfy'} ${rangeText}` }
}

async function readablePackage(dir) {
  try {
    const manifest = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
    if (manifest.name !== '@deepseek-ai/dsh') return undefined
    return { dir, manifest }
  } catch {
    return undefined
  }
}

async function locateDsh(options) {
  const candidates = []
  if (options.dir !== undefined) candidates.push(path.resolve(options.dir))
  if (typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR.trim() !== '') {
    candidates.push(path.resolve(process.env.DSH_INSTALL_DIR))
  }
  candidates.push(...DEFAULT_DIRS)
  for (const candidate of candidates) {
    const found = await readablePackage(candidate)
    if (found !== undefined) return found
  }
  return undefined
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const contract = await import(pathToFileURL(path.join(ROOT, 'src/contract.js')).href)
  const packageJson = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'))
  const range = packageJson.engines?.dsh ?? contract.SUPPORTED_DSH_RANGE
  console.log('Project Observer DSH compatibility check')
  console.log(`  declared engines.dsh: ${range} (verified baseline: ${contract.TESTED_DSH_VERSION})`)
  console.log('  host seam: src/dsh-bridge.js; browser seam guards: client.js')

  const found = await locateDsh(options)
  if (found === undefined) {
    const message = 'SKIP: no readable DSH installation found (set DSH_INSTALL_DIR or --dsh-dir). For macOS asar installs run with Electron Node.'
    console.log(`  ${message}`)
    if (options.strict) {
      console.error('  --strict requested; treating SKIP as failure.')
      process.exit(1)
    }
    return
  }
  const runtimeVersion = String(found.manifest.version ?? '')
  console.log(`  runtime: @deepseek-ai/dsh ${runtimeVersion} at ${found.dir}`)
  const satisfaction = satisfiesCaret(runtimeVersion, range)
  console.log(`  version check: ${satisfaction.reason} -> ${satisfaction.supported ? 'PASS' : 'FAIL'}`)
  if (!satisfaction.supported) {
    console.error('  The running DSH version is outside engines.dsh. Review docs/COMPATIBILITY.md before widening the range.')
    process.exit(1)
  }

  // Sibling @deepseek-ai packages live next to the dsh package directory.
  const scopeDir = path.dirname(found.dir)
  const missing = []
  for (const name of SEAM_PACKAGES) {
    try {
      await access(path.join(scopeDir, name, 'package.json'))
    } catch {
      missing.push(name)
    }
  }
  if (missing.length > 0) {
    console.error(`  seam packages missing (${missing.length}): ${missing.join(', ')}`)
    console.error('  A DSH surface used by Project Observer may have been renamed or removed; review src/dsh-bridge.js and docs/COMPATIBILITY.md.')
    process.exit(1)
  }
  console.log(`  seam packages: ${SEAM_PACKAGES.length}/${SEAM_PACKAGES.length} present`)
  if (runtimeVersion !== contract.TESTED_DSH_VERSION) {
    console.log(`  note: this release is verified against ${contract.TESTED_DSH_VERSION}; run the documented manual smoke test before widening support.`)
  }
  console.log('  result: PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
