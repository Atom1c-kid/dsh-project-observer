import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, MESSAGES, STORAGE_KEY, detectLanguage } from '../site/app.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function readSiteFile(relative) {
  return readFile(path.join(ROOT, 'site', relative), 'utf8')
}

test('site dictionaries stay in parity and cover every key used by index.html', async () => {
  const html = await readSiteFile('index.html')
  const enKeys = Object.keys(MESSAGES.en).sort()
  const zhKeys = Object.keys(MESSAGES.zh).sort()
  assert.deepEqual(LANGUAGES, ['en', 'zh'])
  assert.deepEqual(zhKeys, enKeys)
  for (const lang of LANGUAGES) {
    for (const key of enKeys) {
      assert.equal(typeof MESSAGES[lang][key], 'string', `${lang}:${key} must be text`)
      assert.notEqual(MESSAGES[lang][key].trim(), '', `${lang}:${key} must not be empty`)
    }
  }
  const attributeNames = ['data-i18n', 'data-i18n-html', 'data-i18n-aria-label']
  for (const attribute of attributeNames) {
    const matches = [...html.matchAll(new RegExp(`${attribute}="([^"]+)"`, 'g'))]
    assert.ok(matches.length > 0, `index.html should use ${attribute}`)
    for (const match of matches) {
      for (const lang of LANGUAGES) {
        assert.ok(Object.hasOwn(MESSAGES[lang], match[1]), `${attribute} key ${match[1]} is missing from ${lang}`)
      }
    }
  }
  const enHrefs = [...html.matchAll(/data-href-en="([^"]+)"/g)].map(match => match[1])
  const zhHrefs = [...html.matchAll(/data-href-zh="([^"]+)"/g)].map(match => match[1])
  assert.ok(enHrefs.length > 0)
  assert.equal(enHrefs.length, zhHrefs.length)
  for (const href of enHrefs) assert.match(href, /^https:\/\/github\.com\/Atom1c-kid\/dsh-project-observer\//)
  for (const href of zhHrefs) assert.match(href, /^https:\/\/github\.com\/Atom1c-kid\/dsh-project-observer\//)
})

test('site exposes a real EN/中文 switch and keeps visible version metadata aligned', async () => {
  const html = await readSiteFile('index.html')
  const manifest = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'))
  const version = html.match(/<span data-po-version>([^<]+)<\/span>/)
  assert.ok(version, 'index.html should expose data-po-version')
  assert.equal(version[1], manifest.version)
  const structuredVersion = html.match(/"softwareVersion":\s*"([^"]+)"/)
  assert.ok(structuredVersion)
  assert.equal(structuredVersion[1], manifest.version)
  assert.ok([...html.matchAll(/data-set-lang="en"/g)].length >= 2, 'header and footer should offer English')
  assert.ok([...html.matchAll(/data-set-lang="zh"/g)].length >= 2, 'header and footer should offer Chinese')
  assert.match(html, /<script type="module" src="\.\/app\.js"><\/script>/)
  assert.equal(manifest.homepage, 'https://atom1c-kid.github.io/dsh-project-observer/')
  assert.equal(STORAGE_KEY, 'project-observer:lang')
})

test('detectLanguage prefers the query string, then saved choice, then browser language', () => {
  assert.equal(detectLanguage({ search: '?lang=zh', stored: 'en', browserLanguages: ['en-US'] }), 'zh')
  assert.equal(detectLanguage({ search: '?lang=en', stored: 'zh', browserLanguages: ['zh-CN'] }), 'en')
  assert.equal(detectLanguage({ search: '?lang=fr', stored: 'zh', browserLanguages: ['en-US'] }), 'zh')
  assert.equal(detectLanguage({ search: '', stored: null, browserLanguages: ['zh-Hans-CN', 'en'] }), 'zh')
  assert.equal(detectLanguage({ search: '', stored: null, browserLanguages: ['en-GB', 'zh-CN'] }), 'en')
  assert.equal(detectLanguage({ search: '?lang=zh', stored: null, browserLanguages: [] }), 'zh')
  assert.equal(detectLanguage({ search: '', stored: null, browserLanguages: ['fr-FR'] }), 'en')
  assert.equal(detectLanguage(), 'en')
})

test('site assets are local and self-contained', async () => {
  const html = await readSiteFile('index.html')
  const css = await readSiteFile('styles.css')
  assert.doesNotMatch(html, /<script[^>]+src="https?:\/\//)
  assert.doesNotMatch(css, /@import|url\(\s*["']?https?:/i)
  assert.doesNotMatch(html, /fonts\.googleapis|google-analytics|googletagmanager/i)
  const video = /<video\b[^>]*\bid="film-video"[^>]*>/.exec(html)
  assert.ok(video, 'index.html should embed the product film')
  assert.match(video[0], /poster="assets\/film-poster\.jpg"/)
  assert.match(video[0], /controls\b/)
  assert.match(video[0], /preload="metadata"/)
  assert.match(html, /<source src="assets\/project-observer-1\.0\.1-film-1080p\.mp4" type="video\/mp4">/)
  assert.match(html, /<a class="film-download" href="assets\/project-observer-1\.0\.1-film-1080p\.mp4" download>/)
  assert.match(html, /href="#film"/)
  assert.match(css, /\.film-player\b/)
  assert.doesNotMatch(html, /<video[^>]*\bsrc="https?:\/\//)
  assert.doesNotMatch(html, /<source[^>]*src="https?:\/\//)
  for (const asset of ['assets/project-observer-1.0.1-film-1080p.mp4', 'assets/film-poster.jpg']) {
    const info = await stat(path.join(ROOT, 'site', asset))
    assert.ok(info.isFile() && info.size > 10_000, `${asset} should be present and non-trivial`)
  }
})
