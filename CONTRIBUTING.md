# Contributing to Project Observer

Thanks for your interest in improving Project Observer, an independent project
observer plugin for DeepSeek Harness (DSH). This guide covers development setup,
the constraints that keep the plugin safe and portable, and the pull-request
checklist.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Security issues must be reported privately as described in
[SECURITY.md](SECURITY.md), never in a public issue.

## Scope

Project Observer runs as a DSH Host + Browser bundle. Good contributions include:

- Fixes and tests for the observer engine, scanner, prompt handling, handoff
  gating, local state persistence, and authenticated routes.
- Browser panel, opt-in modal, auto-open behavior, accessibility, and
  localization improvements.
- Documentation, compatibility notes, and developer tooling in `scripts/` and
  `.github/workflows/`.
- DSH compatibility updates when a new DSH release changes a seam used by the
  bundle (see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)).

DeepSeek Harness itself is a separate project; report DSH platform bugs upstream
rather than here.

## Repository layout

| Path | Purpose |
| --- | --- |
| `index.js` | Host entry: service injection, listeners, authenticated routes, lifecycle. |
| `src/observer.js` | Observer engine: memory, scanning, model observation, targeted revision, snapshot override merge/persistence (including `modelAdvice`), conversation scope, pressure, handoff injection, routes. |
| `src/dsh-bridge.js` | DSH Host seam access (the main adaptation point for DSH upgrades). |
| `src/contract.js` | Single source of truth for package/plugin identifiers and version constants. |
| `src/snapshot.js` | Dependency-free pure module for editable snapshot fields/limits (including `modelAdvice`), normalization, override merge, three-way override computation, re-grounding, and edit-view metadata. |
| `src/revision.js` | Inline-revision target/instruction validation, revision prompt construction (`modelAdvice` technical guidance/path index), response parsing, and value normalization/grounding. |
| `src/scanner.js` | Workspace artifact scanner, exclusions, change detection, excerpts. |
| `src/prompt.js` | Visual, outcome-oriented observation prompt construction, phase labels, previous-notes labels, budgets, response normalization, path grounding. |
| `src/handoff.js` | Handoff snapshot message construction and recognition (visual outcomes, model suggestions, labels). |
| `src/config.js`, `src/util.js` | Config validation/clamping and shared helpers. |
| `client.js` | Browser half: Module Loader factory, simplified outcome-first panel, single-button pick-mode inline revision, visible observed-conversation scope section, bottom collapsibles (details & privacy, model suggestions), opt-in modal, auto-open, locales. |
| `cordis.patch.yml` | Bundle patch inserting the `project-observer` row with default config. |
| `locale/en.json`, `locale/zh.json` | Plugin Manager metadata shown before activation; `meta.detail` points to the localized detail document. |
| `icon.svg` | Bundle/row icon. |
| `test/` | Node test runner suites: `host.test.mjs`, `client.test.mjs`, `compat.test.mjs`, `site.test.mjs`. |
| `scripts/` | `verify.mjs` (static checks + repository hygiene) and `check-dsh-compat.mjs` (installed-DSH report). |
| `docs/` | `DESIGN.md`, `COMPATIBILITY.md`, localized Plugin Manager detail docs (`DETAIL.md`, `DETAIL.zh.md`) and `preview.svg`. |
| `site/` | Dependency-free bilingual project site (EN/中文 switch), deployed to GitHub Pages by `pages.yml`. |
| `README.md`, `README.zh.md` | User documentation (English, Chinese). |
| `CONTRACT.md` | Host/Client wire and UI contract. |
| `SECURITY.md`, `PRIVACY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`, `LICENSE` | Policy and project documentation. |
| `.github/workflows/` | CI (`ci.yml`), Release (`release.yml`), and Pages (`pages.yml`) workflows. |

## Development setup

Requirements:

- **Node.js 24** for tests and the verification script (CI uses Node 24).
- For compatibility checks and manual smoke tests: **DSH 0.3.0-rc.2** (Desktop
  or Web profile), with `DSH_INSTALL_DIR` or the default macOS installation path
  available. `npm run check:dsh` does not boot DSH and can report SKIP when DSH
  is absent.
- No package installation or build step. The plugin has no runtime or
  development dependencies; do not run `npm install` to make the tests pass.

```sh
# Node 24 on PATH (normal case)
npm run verify      # static checks: syntax, manifest, locale, icon, contracts, hygiene
npm test            # Node test runner: host, client, and compat suites
npm run check       # verify + tests (what CI runs)
npm run check:dsh   # installed-DSH version/seam report (not run in CI)

# Optional: use DSH's bundled Electron Node when Node 24 is not on PATH
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/host.test.mjs test/client.test.mjs test/compat.test.mjs test/site.test.mjs
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --check client.js
```

`npm run check:dsh` runs `scripts/check-dsh-compat.mjs`. It locates the installed
DSH (`--dsh-dir <path>`, `DSH_INSTALL_DIR`, or the default macOS Desktop app
path), compares its version with `engines.dsh`, checks that the `@deepseek-ai/dsh-*`
packages backing the Host and Browser seams are present, and prints a
compatibility report. It does not boot DSH, exercise routes, or call a model.

- If no readable DSH installation is found it prints `SKIP` and exits `0`; pass
  `--strict` (`npm run check:dsh -- --strict` or
  `node scripts/check-dsh-compat.mjs --strict`) to make that a failure.
- Version mismatches or missing seam packages exit `1`; unknown arguments exit
  `2`.
- Plain Node cannot traverse macOS `app.asar`; for a Desktop/asar installation
  run the script with DSH's Electron Node:
  `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs`.
  For a readable non-asar installation, point `DSH_INSTALL_DIR` at the
  `@deepseek-ai/dsh` package directory (or pass `--dsh-dir`) and use
  `npm run check:dsh`.

### Manual testing in DSH

Automated tests use a fake DSH context and never boot DSH, call a real model, or
render the browser UI. For changes that affect Host integration, browser
behavior, model calls, or handoff timing, install the checkout in a test DSH
profile and exercise it:

1. Install the bundle: **Plugins → Add plugin** with the absolute path to this
   repository.
2. Confirm the `project-observer` row is enabled on the Plugins page and
   metadata, localized detail illustration, and icon render in both English
   and Chinese.
3. Smoke-test the opt-in prompt, right-sidebar panel, manual actions, and the
   new-conversation handoff. Check that the normal view has exactly one footer
   **改这里 / Fix this** toggle and no per-spot edit buttons, that overview metrics
   (大概做到哪了 / 现在在哪个阶段 / 观测者有多确定) and context pressure are read-only
   with no edit actions, and that the overview/revision hints explain the automatic
   re-estimation. Exercise pick mode: click the footer **改这里 / Fix this** — a
   pick hint bar with Cancel appears, the footer button becomes **取消 / Cancel**,
   the header switch locks, the first pick action gets focus, and editable spots
   show **选这里 / Pick this**; press Escape once to confirm it cancels and returns
   focus to the footer trigger. Then enter pick mode again and pick 总体判断, a
   section and a single item of 已经做出来的 / 接下来会看到什么 / 还需要留意, a
   `模型建议` item, and the low-clutter section-level actions for key files,
   handoff, and change summary; describe the fix naturally (for example "总体判断
   不对，现在其实刚起步" or "这条应该写成：做出一个能播放的 30 秒短片"), check that
   only that spot changes, errors stay inline and keep the text for retry, and that
   cancelling/success returns focus to the footer **改这里** trigger, then reset
   overrides. After correcting 总体判断 or an outcome/risk item, verify the read-only
   overview metrics update automatically (and that a failed recompute would not
   discard the edit). Check the visible **观测对话范围 / Observed conversations**
   section after 还需要留意 (no disclosure needed; inline excluded hint and inline
   scope errors), toggle conversations there, and verify that an excluded
   conversation does not trigger scans, pressure, or auto-handoff while manual
   injection still works. Confirm the bottom collapsibles are **观测信息与隐私**
   (observer details + privacy note, default collapsed) and **模型建议** last, and
   that an empty-baseline or stale state shows no dead pick actions and no footer
   改这里 toggle. Use a throwaway DSH profile and a temporary workspace with
   synthetic files; do not point it at a real project containing secrets.
4. Check the state audit and privacy behavior: only
   `$DSH_HOME/state/project-observer/state.json` should be created, with
   directory mode `0700` and file mode `0600`; no raw excerpts, composer text,
   or chat content should appear in it, and no user/chat/tool content should
   reach observer prompts or revision requests. Delete the state file or use a
   disposable profile afterwards.

### Documentation site and Plugin Manager details

The project site in `site/` is plain HTML, CSS, and one ES module. It has no
build step, external fonts, analytics, or third-party scripts.

- **Preview locally:** `python3 -m http.server 4173 --directory site`, then open
  `http://127.0.0.1:4173/`. Append `?lang=en` or `?lang=zh` to test a
  language deep link; clear the `project-observer:lang` local storage key to
  test first-visit detection.
- **Bilingual copy:** all site strings live in `site/app.js` under
  `MESSAGES.en` and `MESSAGES.zh`. Edit both languages together.
  `test/site.test.mjs` enforces dictionary parity and checks that every key used
  by `site/index.html` exists in both languages.
- **Markup conventions:** `data-i18n` replaces text, `data-i18n-html` is only
  for copy that contains inline `<code>` elements, `data-i18n-aria-label` sets
  accessible names, `data-set-lang` marks language controls, and
  `data-href-en` / `data-href-zh` switch language-specific links.
- **Version metadata:** the version shown in `site/index.html`
  (`data-po-version` and JSON-LD `softwareVersion`) must match
  `package.json`; tests check both.
- **Deployment:** Settings → Pages → Source must be **GitHub Actions** once.
  Pushes to `main` that touch `site/` deploy through
  `.github/workflows/pages.yml`.
- **Plugin Manager detail page:** `docs/DETAIL.md` and `docs/DETAIL.zh.md` must
  each contain exactly one feature image line referencing a package-local
  image (`docs/preview.svg`). Keep the illustration self-contained and
  text-free so it works in both light and dark themes; `meta.detail` in each
  locale file selects the right document.

## Coding guidelines

### Keep the bundle dependency-free and build-free

- **Host code** (`index.js`, `src/*.js`) uses only Node built-ins and relative
  imports. Do not add runtime dependencies or a build step. Keep code compatible
  with the Node runtime shipped inside DSH (Electron Node 24); avoid
  bleeding-edge syntax that the host runtime cannot parse.
- **Browser code** (`client.js`) is a plain Module Loader factory loaded through
  `window.__ModuleLoader__.load`. Its only module request is `require('react')`.
  Do not import DSH Client packages, UI primitives, bundlers, CSS frameworks, or
  external assets. Do not mutate global DOM outside registered slots/portal, and
  do not inject global CSS outside the plugin's own components.
- CI deliberately has no `npm install` step. Propose and discuss any tooling
  change before adding dependencies; a lockfile or dev dependency changes the
  contributor and CI workflow.

### Identity and contract constants

`src/contract.js` is the single source of truth. Current identifiers:

| Item | Value |
| --- | --- |
| Package / repository name | `dsh-project-observer` |
| Product name | Project Observer (Chinese: 项目观测者（预览版）) |
| Plugin row id (patch, config override) | `project-observer` |
| Browser module-loader id / tab implementation id / slot key | `dsh-project-observer` |
| Right-sidebar tab kind / guide entry id | `project-observer` |
| Client locale namespace | `projectObserver` |
| Opt-in overlay id | `project-observer.opt-in` |
| Host routes | `/api/project-observer.state`, `.enable`, `.refresh`, `.inject`, `.revise`, `.snapshot`, `.scope` |
| Session projection key | `project-observer` |
| Handoff source kind | `project-observer` |
| State file | `$DSH_HOME/state/project-observer/state.json` (`state/project-observer/state.json`) |
| Wire API / projection fold | `2` / `1` |
| Tested DSH / `engines.dsh` | `0.3.0-rc.2` / `^0.3.0-rc.2` |

When an identifier or version changes, update `src/contract.js`,
`package.json`, `cordis.patch.yml`, `client.js` (module loader, tab kind, locale
namespace, routes), `CONTRACT.md`, docs, tests, and `.github/workflows` guards
together. `scripts/verify.mjs` checks consistency; do not leave stale names,
placeholder identifiers, or deprecated product strings behind.

### Host-side rules

- **Artifact-only privacy boundary.** Never pass user messages, chat history,
  assistant replies, tool calls/outputs, attachments, or session logs to the
  observer model, and do not store them. Session events may be inspected only
  for event type, source kind, timestamps, and numeric token counts. See
  [PRIVACY.md](PRIVACY.md).
- **No project writes, no tools, no execution of model output.** Read workspace
  files only. Parse observer output as data; never `eval`, execute, or import it.
- **Validate every model-cited path** against the current workspace artifact
  index; drop absolute, traversal, invented, or missing paths.
- **Inline revision is small, bounded, and grounded.** `POST
  api/project-observer.revise` makes one small revision model call whose input is
  limited to the selected spot's current content, the user's own words (≤600
  characters), the bounded workspace header, and — for path-bearing spots
  (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path
  index (paths only). It must never scan the workspace, read files, or pass other
  snapshot fields (including `modelAdvice` when it is not the target), previous
  notes beyond the selected spot, changed-file lists, chat content, or scope
  metadata. Validate the replacement's shape/limits and ground paths against the
  existing index; reject the whole revision atomically on error; persist overrides
  separately from the observer base; re-ground after new observations; keep
  overrides authoritative for the effective snapshot in the view, prompts, and
  handoff. What the user writes is not stored in state.
- **Built-in metric recompute after judgment/outcome corrections.** When the
  target is `understanding`, `milestones`, `nextSteps`, or `risks`, after applying
  the revision the Host runs one additional small, isolated inference and
  re-derives `progress`/`phase`/`confidence` from the updated effective snapshot
  and the user's words. Its input is only: bounded workspace header; effective
  user-facing judgment/outcome fields (总体判断, completed outcome titles/statuses,
  upcoming outcome titles, risks); current metrics; latest instruction — no file
  contents/excerpts, **no artifact path index**, no
  `keyFiles`/`modelAdvice`/`handoff`/`changeSummary`, no chat, no scope metadata.
  Output `{progress, phase, confidence}` is normalized tolerantly (numeric
  progress strings, confidence synonyms, missing fields keep current values);
  recalculated metrics are written to `observerBase` (never as persistent
  overrides) and any stale overrides for those three fields are cleared
  (`snapshotEdit.fields` does not gain them). It is best-effort: failure logs a
  warning and the revision still returns 200/StateView with metrics unchanged.
  It is not triggered for `modelAdvice`/`keyFiles`/`handoff`/`changeSummary`
  revisions, revisions of `progress`/`phase`/`confidence` themselves, or direct
  snapshot saves. It adds no new route, field, or configuration key (Wire stays
  2). Recompute applies to fresh state after its await: the target revision and
  all other overrides stay untouched, while stale metric overrides are removed.
  The panel never exposes edits for
  `progress`/`phase`/`confidence` or pressure; they are read-only and hint that
  they are automatically re-inferred.
- **Keep the two presentation layers separate.** Main fields (`understanding`
  = 总体判断 / Overall judgment, `phase`, `progress`, `confidence`, `milestones`,
  `nextSteps`, `risks`, `handoff`, `changeSummary`) stay visual, concrete, and
  low-technical-depth and are labelled with the mapping in `CONTRACT.md`;
  technical/professional depth goes in `modelAdvice` (plus `keyFiles`/handoff) and
  is shown only in the bottom `模型建议` area and handoff. `modelAdvice` is
  editable like other fields, is path-bearing, defaults to `[]` for older state,
  and appears in `snapshotEdit.fields` when overridden.
- **Direct full-snapshot writes stay local.** `POST api/project-observer.snapshot`
  validates complete snapshots (including `modelAdvice`) against the in-memory
  index with no model call, scan, or file read, and never triggers the metric
  recompute; the panel uses it only for `{ reset: true }`, which clears
  overrides/`snapshotEditedAt` without touching pending recommendations or scope.
- **Conversation scope is metadata-only.** Use only session IDs, timestamps,
  validated `origin`, seeded flag, and the exclusion list from workspace
  metadata for scope. Filter excluded conversations out of event handling,
  pressure, recommendations, baseline catch-up, and automatic handoff; still
  record the plugin's own committed handoff message and keep manual injection
  available. Sessions with `header.origin` (`side`/`subagent`/`rewind`) are
  skipped independently of scope and never auto-trigger observation or
  automatic handoff. Snapshot `reset: true` clears only overrides and
  `snapshotEditedAt`, not a pending recommendation or scope. Never read message
  content or titles from the Host for scope.
- **Bound all work**: file count, depth, file size, excerpt size, prompt length,
  list lengths, and state document size. Preserve the closing JSON instruction
  under prompt truncation.
- **Fail safely**: keep previous observation notes on model/scan failure; abort
  in-flight work on disable/dispose; coalesce follow-up scans; reject unsupported
  or truncated model finish states.
- **State handling**: atomic temp-file + rename writes, directory mode `0700`,
  file mode `0600`, debounced persistence. Keep the local state file readable
  and self-contained; log failures without dumping workspace content.
- **No outbound network calls** from plugin code other than the DSH-configured
  model requests through `ctx.llm` (observation, inline revision, and the
  best-effort metric recompute after judgment/outcome corrections, centralized
  in `src/dsh-bridge.js`). Do not introduce fetch/HTTP calls, telemetry, or
  update checks.
- **No secrets in logs or state.** Do not store file excerpts in state; log
  errors without dumping workspace content or tokens. Text written in a 改这里
  composer is sent to the model route and must not be persisted.

### DSH compatibility

- Route DSH Host API access through `src/dsh-bridge.js` (service reads,
  projection registration, route registration, model catalog/streaming,
  pressure, workspace/session lookup). A few remaining direct calls are
  intentional and documented in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md):
  workspace-registry lookups and `ctx.logger` in `src/observer.js`, and plugin
  wiring in `index.js` (`inject`, `ctx.on` listeners, route registration via the
  bridge, `ctx.provide('project-observer', ...)`, and `ctx.effect`). Keep it that
  way when editing.
- Declare required services in `inject`; read optional services through `ctx.get`
  / `getService` and degrade gracefully when they are absent. Document the
  fallback behavior.
- Do not rely on undocumented internals, private fields, or APIs beyond the
  tested DSH version. Prefer adding a typed fallback over silently ignoring a
  missing seam.
- When adapting to a new DSH release: read the DSH release notes and upgrade
  guides for every affected surface, update `src/dsh-bridge.js`, run
  `npm run check:dsh` and the manual smoke test, then update `TESTED_DSH_VERSION`,
  `MIN_DSH_VERSION`, `SUPPORTED_DSH_RANGE`, and `engines.dsh` together (prerelease
  suffixes are significant), and refresh [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)
  and [CHANGELOG.md](CHANGELOG.md). Never widen `engines.dsh` beyond versions you
  actually tested.
- The change watchlist and seam table in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)
  list the highest-churn DSH surfaces (session projections, `agent/pre-step`,
  exact fetch routes, session events, token meter, LLM call protocol, sidebar
  slots/services, theme tokens, bundle/install manifest).

### Client-side rules

- Use only `--dsw-alias-*` theme tokens and the host tokens allowed by the client
  test (`--dsw-alias-bg-mask-1`, `--dsw-elevation-prominent`,
  `--dsw-radius-panel`, etc.). **No literal colors** (hex, `rgb()`, named
  colors); `test/client.test.mjs` enforces the allowlist.
- Route every visible string through the `projectObserver` locale namespace and
  add it to both `ZH` and `EN` dictionaries. Keep parity between languages; never
  leave one language as fallback-only. UI copy follows the DSH locale; observer
  narrative language follows the plugin's `language` config and is shown in the
  details section.
- Keep accessibility intact: `role="switch"`/`aria-checked`, `role="dialog"` with
  focus trap/restore and Escape handling, progressbar semantics, status/alert
  regions, focusable scroll regions, and labels for icon-only controls.
- **Simplified layout, pick mode, and inline revision rules.** The main view keeps
  a small set of outcome-first sections (read-only overview metrics, 总体判断 /
  Overall judgment, 已经做出来的, 接下来会看到什么, 还需要留意) and hides file/evidence
  chips; the **观测对话范围 / Observed conversations** section renders visibly after
  还需要留意 and before the bottom collapsibles (also for an empty baseline); the
  bottom collapsibles (default collapsed; `aria-expanded`/`aria-controls` and
  keyboard-reachable headers) are **观测信息与隐私 / Details & privacy** (observer
  details + privacy note; no scope) and **模型建议 / Model suggestions** last.
  **Edit entry is a single footer toggle:** one **改这里 / Fix this** button, shown
  only when `canRevise && !baselineEmpty`, enters pick mode (`data-po-selecting="true"`
  on the panel root; a pick hint bar with Cancel and `revisionPickModeHint` near the
  top; the footer button becomes **取消 / Cancel** with `aria-pressed="true"`; the
  header enable switch locks; the first pick action gets focus). Only in pick mode
  are the per-spot **选这里 / Pick this** actions visible: CSS keeps
  `.po-revise-btn` at `display: none` and switches it to `inline-flex` under
  `[data-po-selecting='true']`; accessible names keep naming the location
  (`改这里：{field}` / `改这里：{field} · 第 {index} 项`; en `Fix this: …`). Editable
  spots are 总体判断 (section), 已经做出来的, 接下来会看到什么, 还需要留意, and 模型建议
  (sections and items), plus low-clutter section-level key files, handoff, and
  change summary. There are **no** edit actions on progress, stage, confidence,
  pressure, scope (which keeps its own inclusion switches), details, privacy, or
  status. Clicking a pick action exits pick mode and opens the inline composer at
  that spot (one at a time; no dialog/card, no location/scope selectors, no preview
  block): plain label, `maxLength = 600` textarea with natural examples and counter,
  privacy hint, item-revision whole-list hint, **就按这个改 / Apply** and **取消 /
  Cancel**; local validation blocks empty/over-long/stale targets; inline
  `role="alert"` errors keep the draft with dismiss and focus handling; Escape
  cancels pick mode or the composer; the header enable switch (and the 模型建议
  header for a composer inside it) is locked while picking or composing; polling
  must not clobber pick mode, the target, draft, errors, or focus;
  unmounted-composer errors fall back to the top banner; success closes the
  composer, updates content in place, announces `已按你的话改好：{location}` /
  `Updated as you asked: {location}` in a polite status, and returns focus to the
  footer trigger. Pressing the footer toggle while a composer is open closes the
  composer and enters pick mode (fresh draft for the next pick). Picking/cancelling
  or closing returns focus to the footer trigger; if the observer is disabled or
  loses its baseline, pick mode ends and the composer closes. Overview metrics stay
  read-only with a hint that they are inferred and auto-re-inferred (e.g.
  `进度、阶段和把握是观测者自己推断的；改「总体判断」或成果后会自动重新推算，不用手动改。`
  / `Progress, stage, and how sure the observer is are inferred by the observer;
  correcting the overall judgment or outcomes re-estimates them automatically.`), and
  the normal-view one-line hint uses `哪里不对？点「改这里」，再点一下觉得不对的内容，
  然后用你自己的话告诉观测者怎么改。` / `Something off? Choose “Fix this”, click the
  content that looks wrong, then tell the observer in your own words.` For
  judgment/outcome targets the read-only overview metrics update automatically from
  the returned StateView (the panel keeps the generic success notice because
  recompute is best-effort and exposes no success flag, and explains the
  auto-recompute in its overview and revision hints). Reset (`还原观测者版本 /
  Reset to observer version`) lives in the manual-edit indicator under the overview
  with a two-step confirm and the snapshot reset route; it is disabled while picking
  or while a composer is open. Do not reintroduce a full-form editor, a separate
  revision screen, selectors, always-visible per-spot edit buttons, old prompt-
  revision controls, prompt-editing jargon, or edit actions on metrics/pressure/
  scope (which keeps its inclusion switches)/details/privacy/status. The composer,
  manual-edit indicator, and privacy copy must disclose that the user's words and
  the selected spot's content (plus a bounded path index for path-bearing spots) go
  to the selected model route, that resulting overrides are stored locally and later
  sent in observer prompts/handoffs, and warn against pasting sensitive information;
  the overview and revision hints must explain the automatic metric re-inference
  after judgment/outcome corrections. An item revision stores a whole-field override
  for that list; copy should say the list stays fixed until revised again or reset.
- **Visual labels and copy.** Use the label mapping in `CONTRACT.md`: 总体判断 /
  Overall judgment, 已经做出来的 / Already made, 接下来会看到什么 / What you'll see
  next, 还需要留意 / Things to watch, 模型建议 / Model suggestions, 大概做到哪了 /
  How far along, 现在在哪个阶段 / Current stage, 观测者有多确定 / How sure the
  observer is, 观测对话范围 / Observed conversations, 观测信息与隐私 / Details &
  privacy, 改这里 / Fix this, 选这里 / Pick this, 取消 / Cancel (pick mode), 就按这个改
  / Apply, 已按你的话改好 / Updated as you asked, 还原观测者版本 / Reset to observer
  version. Do not leave earlier professional-heavy labels or the superseded
  `观测范围与设置 / Scope & settings` label in user-facing copy; wire keys
  (`understanding`, `nextSteps`, `confidence`, `milestones`, `modelAdvice`) stay
  unchanged. `modelAdvice` must render gracefully when absent/empty (empty note +
  section-level pick action, visible in pick mode), and the panel must not crash on
  older StateViews. The metrics hint and revision hint must make the observer-owned,
  auto-recomputed nature of progress/phase/confidence clear, and pick-mode keys
  (`revisionPickSpot`, `revisionPickModeHint`) must exist in both dictionaries.
- Conversation scope renders in the visible **观测对话范围 / Observed conversations**
  section (after 还需要留意, before the bottom collapsibles; also on an empty
  baseline; hidden when the Host sends no `observer.scope`), not inside a
  collapsible. Because it is always visible, scope errors render inline in the
  section and only an absent/unmounted section falls back to the shared top banner.
  It may use the optional standard `useSessions` slot prop for
  display-only titles (separate wrapper component so rules of hooks hold) and
  must fall back to localized short-id labels when absent. Origin
  (`side`/`subagent`/`rewind`) rows are marked ineligible and must never imply
  they auto-trigger observation or handoff (the switch only records the
  exclusion list); **Only this conversation** is a one-shot exclusion of the
  currently listed conversations. Scope changes never call the observer model
  or trigger a refresh.
- Keep auto-open guards: once per session, respect `autoOpen`, do not steal focus
  from an open tab, do not reopen after the user closes it, skip narrow
  viewports except the explicit post-opt-in open, and leave sessions with another
  non-guide content tab alone (replace an active guide tab).
- The opt-in modal must render through `useDocumentPortal` so host fullscreen and
  floating panels cannot cover it; close on Escape/backdrop/Cmd-Ctrl-W; bound
  enable requests; queue multiple new workspaces; never prompt for workspaces
  that existed at baseline.
- Clean up timers, fetch aborts, retries, and subscriptions in `ctx.effect`; do
  not leave work running after unmount or disable.
- Render observer-provided Markdown as React elements with the existing safe
  renderer only; never use `dangerouslySetInnerHTML` or raw HTML injection.
- Guard optional services (`ctx.get('uiWorkspace')`, sidebar APIs) and hide or
  disable actions rather than failing when they are absent.

### Contract and version changes

- `WIRE_API_VERSION` (`2`): bump for incompatible `StateView`/action/route
  changes; update `CONTRACT.md`, client request/response handling, and tests.
  1.2.0 bumped it from `1` to `2` for the additive `snapshotEdit`/
  `modelAdvice`/`scope`/`scopeIncluded` StateView fields, the
  `.snapshot`/`.scope`/`.revise` POST routes, and the
  `invalid-target`/`revision-failed` error codes.
- `PROJECTION_VERSION` (`1`): bump when the session-projection fold or state
  shape changes; update `CONTRACT.md` and tests.
- Identity constants in `src/contract.js` (`PACKAGE_NAME`, `PLUGIN_ROW_ID`,
  `OBSERVER_SOURCE_KIND`, `STATE_FILE_RELATIVE`) must match `package.json`,
  `cordis.patch.yml`, `client.js`, `CONTRACT.md`, docs, and tests.
- DSH version constants (`TESTED_DSH_VERSION`, `MIN_DSH_VERSION`,
  `SUPPORTED_DSH_RANGE`) must match `package.json` `engines.dsh` and
  [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).
- Update `docs/COMPATIBILITY.md`, `docs/DESIGN.md`, and `CHANGELOG.md` for any
  contract, behavior, or data-flow change.

### Tests

- Add or update tests in `test/host.test.mjs` or `test/client.test.mjs` for every
  behavior change, bug fix, validation rule, and compatibility fallback; add
  contract/bridge checks to `test/compat.test.mjs` when those change.
- Revision/UI/scope changes need Host tests for `modelAdvice`
  schema/grounding/default/override/handoff behavior, target validation and
  atomic rejection, the revision prompt boundary (selected spot + user's words
  + header + path index only; `modelAdvice` kept out of non-target prompts), the
  metric recompute (trigger only for `understanding`/`milestones`/`nextSteps`/
  `risks`; bounded recompute input with no file contents/path index/chat/scope;
  tolerant validation; base-metric application and stale-override clearing;
  best-effort failure; StateView/metrics values), override
  persistence/re-grounding, concurrent fresh-state handling, visual
  prompt/phase/previous-notes/handoff label wording, scope filtering (including
  recommendations and manual injection), and handoff meta-line/cap checks;
  client tests need a stateful render harness and static markers for the
  simplified layout, visible 观测对话范围 section (also empty baseline), bottom
  collapsibles (观测信息与隐私 then 模型建议 last), the single footer **改这里 /
  Fix this** toggle and pick mode (pick hint bar/Cancel, **选这里 / Pick this**
  actions visible only in pick mode, first-pick focus, Escape/header lock, footer
  toggle becoming Cancel, pick opens the composer and exits pick mode, focus
  returns to the footer trigger, empty-baseline/stale/disabled states expose no
  dead pick actions), read-only metrics with no edit actions (and
  pressure/scope/details/status without edit actions), composer target
  mapping/apply/validation/polling/Escape/switch lock/inline error fallback/
  success status, automatic metric update and re-estimate hints, `总体判断 /
  Overall judgment`, `观测对话范围 / Observed conversations`, `观测信息与隐私 /
  Details & privacy`, `选这里 / Pick this` labels, `modelAdvice` display/edit and
  empty fallback, absence of old card/selector labels and the old
  `观测范围与设置 / Scope & settings` label, scope R1/R2/R3 behavior with
  always-inline scope errors, fallbacks, and error copy.
- Host tests run against a fake DSH context, real temporary workspaces, and a
  scripted LLM stream; they must not need DSH, a network, a browser, or the real
  `$DSH_HOME`. Use `fs.mkdtemp` and clean up in `t.after`.
- Client tests run in Node with a mock Module Loader and fake slot/sidebar
  services; they check registration, locale parity, static accessibility/token
  hygiene, and modal/auto-open behavior. Add assertions for new guards and
  cleanup paths.
- Site tests import `site/app.js` in Node to check EN/ZH dictionary parity,
  markup key coverage, language detection, self-contained assets, and version
  alignment with `package.json`.
- Keep tests deterministic: avoid real waiting where possible, close timers and
  handles, and do not rely on ordering across tests.
- `npm run check` must pass with no `node_modules`.

## Submitting changes

1. Open an issue first for larger changes, new surfaces, new dependencies, or
   DSH compatibility updates so the approach can be agreed before implementation.
2. Keep pull requests focused; separate refactors from behavior changes.
3. Update documentation and `CHANGELOG.md` for user-visible changes. When site
   copy changes, update both languages in `site/app.js` and keep the version in
   `site/index.html` aligned with `package.json`; preview the site locally
   before submitting.
4. Make sure `npm run check` passes on Node 24. Run `npm run check:dsh` and the
   manual smoke test when Host/Client integration, routes, model calls, or UI
   behavior changed; state clearly in the PR what was and was not exercised.
5. Do not commit secrets, tokens, private keys, personal smoke-test workspaces,
   session logs, or local state. `scripts/verify.mjs` scans for common secret
   patterns and personal absolute paths, but reviewers should still inspect the
   diff.

### Pull request checklist

- [ ] `npm run check` passes on Node 24 (and `npm run check:dsh` passes, or the PR
      explains why DSH was unavailable or unaffected).
- [ ] Manual smoke test completed for UI/Host integration changes; unverified
      live behavior is called out explicitly.
- [ ] Identity/version constants are consistent across `src/contract.js`,
      `package.json`, `cordis.patch.yml`, `client.js`, `CONTRACT.md`, docs, and
      tests; no stale/deprecated product names or placeholder identifiers
      remain.
- [ ] No runtime dependencies, build step, or third-party browser imports added;
      `client.js` still requires only `react`.
- [ ] No literal colors; locale parity preserved; accessibility and auto-open
      guards preserved; cleanup is effect-owned.
- [ ] Host privacy boundary holds: no chat/user/tool content read or sent; only
      admitted workspace text artifacts are excerpted; secrets are not logged or
      stored; path validation and prompt budgets intact.
- [ ] Inline revisions keep the model-call boundary (selected spot + user's
      words + header + path index only; `modelAdvice` technical layer only when
      targeted), validate/ground model output atomically without scanning or
      reading files, persist overrides independently of the observer base, and
      scope changes filter observation/handoff using metadata only with manual
      injection still available. The metric recompute keeps its bounded input
      (updated user-facing judgment/outcome fields + current metrics + user's words
      only; no file contents/path index/chat/scope), writes to observer-base
      metrics without creating metric overrides, and is best-effort. Overview
      metrics/pressure stay read-only (no edit actions); edit entry is the single
      footer **改这里 / Fix this** toggle with pick-mode **选这里 / Pick this**
      actions (总体判断/已经做出来的/接下来会看到什么/还需要留意/模型建议 plus
      section-level key-files/handoff/change-summary), and no edit actions exist on
      metrics/pressure/scope/details/privacy/status. The visible **观测对话范围**
      section sits after 还需要留意 and before the bottom collapsibles; the bottom
      collapsibles are **观测信息与隐私 / Details & privacy** then **模型建议** last;
      the inline composer, pick hint/Cancel, header lock, Escape/focus return, and
      always-inline scope errors are intact; no full-form editor, separate revision
      screen, selectors, always-visible per-spot edit buttons, or old
      professional-heavy labels were reintroduced.
- [ ] Wire/projection contract changes are versioned and documented in
      `CONTRACT.md`/`docs/COMPATIBILITY.md` and covered by tests; DSH version
      constants and `engines.dsh` stay aligned.
- [ ] `README.md` and `README.zh.md` updated for user-facing behavior; `PRIVACY.md`
      / `SECURITY.md` updated for data-flow/security changes; `CHANGELOG.md`
      entry added.
- [ ] Site copy, metadata, and README links updated in both English and Chinese;
      the site version and `package.json` version match; Plugin Manager detail
      documents still reference an existing local preview image.
- [ ] No secrets, personal paths, local state, or `node_modules` in the diff;
      `.gitignore` respected.
- [ ] Tests added or updated and passing.

## Getting help

- **Bugs and feature ideas:** open a GitHub issue with the Project Observer
  version, DSH version, deployment, and minimal reproduction. Do not include
  secrets, private workspace contents, or session logs.
- **Security or conduct concerns:** follow [SECURITY.md](SECURITY.md); do not use
  public issues.
- **DSH platform questions:** consult the DeepSeek Harness documentation and
  report platform issues to the DSH maintainers.
