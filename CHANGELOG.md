# Changelog

All notable changes to **Project Observer** are documented in this file. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/).

## [1.2.0] - 2026-12-16

Visual, outcome-first observation output, a bottom professional `模型建议 / Model
suggestions` layer, observer-owned metrics with built-in re-inference after
corrections, inline natural-language revision, and observed-conversation scope.
Wire API version `2`; the session-projection fold (`PROJECTION_VERSION`) and
configuration keys are unchanged. Earlier 1.2 UI iterations (a full-form snapshot
editor, a card/selector-based revision flow with professional-heavy labels, and
then always-visible per-spot 改这里 buttons with conversation scope inside a
观测范围与设置 collapsible) were superseded after direct user feedback by the
simplified panel, single-button "改这里 / Fix this" pick mode, and visible
观测对话范围 section described below.

### Added

**Visual, outcome-oriented observation output**

- Observation prompt rewritten in both `zh` and `en`: main user-facing fields
  (`understanding`, `phase`, `progress`, `confidence`, `milestones`,
  `nextSteps`, `risks`, `handoff`, `changeSummary`) use visual, concrete,
  low-technical-depth language, while professional/technical depth moves to the
  new `modelAdvice` layer. `phase` uses plain stages (构思与需求 / 主要内容制作 /
  收尾打磨 / 交付发布 / 维护; en: concept and requirements / main content
  production / finishing and polish / delivery and release / maintenance).
  `milestones` are user-visible completed outcomes; `nextSteps` are not-yet-made
  outcomes described so users can picture what they will see, click, watch, or
  receive; `understanding` is presented as **总体判断 / Overall judgment** and
  separates what has been made, what the observer infers, and what is uncertain;
  `confidence` is expressed as how sure the observer is.
- **Observer-owned metrics and built-in re-inference.** `progress`, `phase`, and
  `confidence` are inferred by the observer and shown **read-only** in the panel
  (大概做到哪了 / How far along, 现在在哪个阶段 / Current stage, 观测者有多确定 /
  How sure the observer is), with no edit actions; context pressure is never
  editable. A hint explains they are inferred and recalculated automatically
  after corrections. After a successful revision of `understanding`,
  `milestones`, `nextSteps`, or `risks`, the Host runs one additional small
  isolated inference to re-derive those three metrics from the updated effective
  snapshot and the user's words, writes them to the observer **base** (never as
  persistent overrides), clears stale metric overrides, and returns them in the
  same StateView. Its bounded input is only the workspace header, the updated
  user-facing judgment/outcome fields (总体判断, completed outcome titles/statuses,
  upcoming outcome titles, risks), current metrics, and the user's instruction —
  no file contents/excerpts, no artifact path index, no
  `keyFiles`/`modelAdvice`/`handoff`/`changeSummary`, no chat content, and no
  scope metadata. The recompute is best-effort: a failed or unusable response
  logs a warning and still returns the successful revision with metrics
  unchanged. It is not triggered for `modelAdvice`/`keyFiles`/`handoff`/
  `changeSummary` revisions, revisions of the metrics themselves, or direct
  snapshot saves. Because metrics live in the observer base, later observations
  continue to update them.
- New editable snapshot field `modelAdvice` (canonical order appended after
  `changeSummary`): array (max 6) of `{ title (non-empty, ≤120), detail (≤600),
  files (≤4 grounded paths) }` — the technical/professional layer for the model
  or next agent. Effective in `StateView.observer.modelAdvice` (default `[]`
  for older state), included in `snapshotEdit.fields` when overridden, and
  editable through direct full-snapshot writes, inline section/item revision,
  and reset.
- Handoff rewritten with user-facing labels and section order: `交接摘要`,
  `总体判断` / `Overall judgment`, `阶段与完成度估计` (当前阶段, 推测完成度,
  `观测者的把握：…` / `How sure the observer is: …`, `已经做出来的：` / `Already
  made:` with evidence),
  `接下来会看到什么` / `What you'll see next`, `模型建议` / `Model suggestions`
  (`- title — detail（相关文件：…）`; placed after next outcomes and before key
  files), `关键文件（优先核对）`, `风险与待确认`, and `最近产物变化`. The closing
  instruction refers to `接下来会看到什么` and `模型建议`; the 5000-character cap
  and manual-edit meta line still hold.
- Previous-notes labels updated to match (`此前的总体判断` / `Previous overall
  judgment`, `已经做出来的`, `此前设想接下来会出现的成果` / `Previous upcoming
  outcomes`, `还需要留意` / `Things to watch`, `此前的模型建议` / `Previous model
  suggestions`, `观测者的把握` / `How sure the observer is`).

**Simplified panel and inline natural-language revision**

- Panel redesigned to be simpler and outcome-first: header; optional compact
  excluded-current notice; overview card with **read-only** observer-inferred
  stats (**大概做到哪了 / How far along**, **现在在哪个阶段 / Current stage**,
  **观测者有多确定 / How sure the observer is**) and an automatic-recompute hint
  (no edit actions); compact manual-edit indicator and a one-line revision hint;
  main sections **总体判断 / Overall judgment**, **已经做出来的 / Already made**,
  **接下来会看到什么 / What you'll see next**, **还需要留意 / Things to watch**;
  the visible **观测对话范围 / Observed conversations** section after 还需要留意 and
  before the bottom disclosures (also shown for an empty baseline; hidden only
  when the Host sends no `observer.scope`), with its summary and inline errors in
  the section itself; bottom collapsibles **观测信息与隐私 / Details & privacy**
  (observer details + privacy note; scope no longer duplicated there) and
  **模型建议 / Model suggestions** (last; default collapsed; `modelAdvice`, key
  files, handoff, recent changes). File/evidence chips are hidden from the main
  view and shown only in 模型建议/handoff; all paths remain grounded. Footer keeps
  **立即观测 / Observe now**, **注入当前对话 / Inject into conversation**, the gated
  **新开对话继续推进 / Continue in a new conversation** action, and — only when the
  observer is enabled with a baseline — the single **改这里 / Fix this** toggle.
- **Single-button pick mode.** The normal view no longer shows per-spot edit
  buttons. Clicking the footer **改这里 / Fix this** toggle enters pick mode
  (`data-po-selecting="true"`): a pick hint bar (`revisionPickModeHint`) with
  Cancel appears near the top, the footer button becomes **取消 / Cancel**
  (`aria-pressed="true"`), the header enable switch locks, and the first pick
  action gets focus. Only in pick mode do editable spots show **选这里 / Pick this**
  (CSS hides `.po-revise-btn` by default and shows it under
  `[data-po-selecting='true']`); accessible names still name the location
  (`改这里：{field}` / `改这里：{field} · 第 {index} 项`; en `Fix this: …`).
  Picking a spot leaves pick mode and opens the inline composer at that spot;
  Escape or Cancel leaves pick mode and returns focus to the footer trigger; after
  cancel/close or success, focus returns to that footer trigger. The normal-view
  hint reads `哪里不对？点「改这里」，再点一下觉得不对的内容，然后用你自己的话告诉
  观测者怎么改。` / `Something off? Choose “Fix this”, click the content that looks
  wrong, then tell the observer in your own words.` Editable targets are **总体判断**
  (section), **已经做出来的**, **接下来会看到什么**, **还需要留意**, and **模型建议**
  (sections and items), plus low-clutter section-level actions for key files,
  handoff, and change summary. There are no edit actions on progress, stage,
  confidence, pressure, scope (which keeps its own inclusion switches), observer
  details, privacy, or status.
- Inline composer: picking a spot opens one at that location (no separate card,
  selectors, or preview block; ≤600-character natural-language input; plain label,
  privacy hint, character counter, Apply/Cancel). It posts `POST
  api/project-observer.revise` with `{ target: { field, index? }, instruction }`;
  only the selected spot changes. Pressing the footer toggle while a composer is
  open closes it and re-enters pick mode; a shrinking list re-checks the index on
  Apply; empty-baseline, stale, and disabled states expose no dead pick actions
  and hide the footer toggle.
- Revision model-input boundary: picking a spot sends nothing; Apply makes one
  small revision call that receives only the selected spot's current content, the
  user's words, the bounded workspace header, and — for path-bearing spots
  (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path
  index; for judgment/outcome targets, the separate best-effort metric-recompute
  call follows (see above). It never
  receives file contents/excerpts, other snapshot fields (including `modelAdvice`
  when it is not the target), previous notes beyond the selected spot, chat content, or
  scope metadata, and it never scans the workspace or reads files. `modelAdvice`
  targets keep the technical/professional layer and get technical guidance;
  other targets keep the visual outcome style.
- Inline feedback and safety: local validation (empty, >600, stale target),
  in-flight state, inline `role="alert"` errors (localized `invalid-target`,
  `invalid-paths`/`invalid-snapshot` with detail, `revision-failed`, network)
  with dismiss and retained draft, Escape/cancel, focus into the textarea and
  back to the trigger, one composer at a time, header switch (and
  model-suggestions header) locked while composing, polling never clobbering
  draft/target, success status `已按你的话改好：{location}` / `Updated as you
  asked: {location}` (generic by design: recompute is best-effort and exposes
  no success flag, so the overview and revision hints explain the automatic
  metric re-estimation instead), and fallback to the top banner if the composer
  unmounts. Escape/cancel in pick mode leaves pick mode and returns focus to the
  footer trigger; the header switch locks while picking or composing. For
  judgment/outcome targets the read-only overview metrics update automatically
  from the returned StateView. Reset (`还原观测者版本 / Reset to observer
  version`) lives in the manual-edit indicator with a two-step confirm and the
  snapshot reset route; overridden spots get a subtle `已按你的话改过` marker.
- Revision/privacy copy updated: what the user writes goes to the selected model
  route and is not stored; resulting overrides are stored locally and later sent
  in observer prompts and handoff snapshots; `modelAdvice`/key-file paths appear
  only in 模型建议/handoff. No full-form editor, separate revision screen,
  selectors, old footer prompt-revision button, or prompt-editing jargon remain;
  the single footer **改这里 / Fix this** toggle is the only edit entry. Older
  StateViews without `modelAdvice`/`snapshotEdit`/`scope` degrade gracefully; an
  empty/missing `modelAdvice` renders an empty note plus a section-level pick
  action (visible in pick mode).
- Overrides: revisions persist as per-field overrides (`snapshotOverrides`,
  `snapshotEditedAt`); the effective snapshot is observer base plus overrides.
  Revising one list item replaces it in the fresh effective list and stores a
  **whole-field override**, so that list stays fixed against later automatic
  observations until revised again or reset. Reset clears only overrides/edit
  time; it does not clear a pending handoff recommendation, pressure, scan
  state, or conversation scope. Re-grounding drops paths that disappear after
  new observations (including `modelAdvice` files); any override equal to base
  is removed. What the user writes is never persisted.
- `POST api/project-observer.snapshot` remains for reset (`reset: true`) and
  direct full-snapshot API writes (including `modelAdvice`, optional `original`
  for a three-way per-field merge); the panel uses `revise` for edits and
  `snapshot` only for reset. The API still accepts `progress`/`phase`/`confidence`
  targets for compatibility, but the panel never exposes them; a later recompute
  clears stale metric overrides.
- Pure Host helpers: `src/snapshot.js` (fields/limits including `modelAdvice`,
  override merge, three-way computation, re-grounding, edit-view metadata) and
  `src/revision.js` (revision target validation, prompt including `modelAdvice`
  guidance/path index, response parsing, value normalization, and the bounded
  metric-recompute prompt/parser/application helpers).

**Observed conversation scope**

- **Observed conversations** is a first-class visible section in the main panel
  after 还需要留意 and before the bottom disclosures (shown for an empty baseline
  too; hidden when the Host does not send `observer.scope`; no collapsible or
  separate scope header meta): every workspace conversation as a switch with a
  readable name, a "current" badge, and origin badges for `side` / `subagent` /
  `rewind`; a summary count inside the section; **Include all** and **Only this
  conversation** quick actions; inline excluded hint + re-include and inline scope
  errors (always visible, so no collapsed-disclosure fallback); optional
  conversation titles from DSH's session list (`useSessions`) rendered in the
  browser only, with a localized short-id fallback; controls disabled while a
  scope request is in flight.
- Excluded conversations are filtered out of observation: their `turn/end`,
  `workspace/changes`, and `compaction/*` events are ignored (no scan
  scheduling, no pressure update, no recommendation, no `lastSessionId`
  update); they get no baseline catch-up scan and no automatic handoff. The
  observer's own committed handoff message event is still recorded for excluded
  sessions without a session origin, and manual **Inject into conversation**
  remains available for any live session in the workspace. Periodic scans,
  manual refresh, and snapshot viewing/revision still work normally and keep
  updating the shared workspace snapshot even when the current conversation is
  excluded.
- Sessions with a `header.origin` (`side`, `subagent`, `rewind`) are listed
  with origin metadata but marked ineligible and never trigger observation or
  automatic handoff regardless of the scope switch (the switch only records the
  exclusion list). New conversations are included by default; **Only this
  conversation** excludes only the other conversations currently listed, not
  conversations created later.
- Scope-aware handoff state: `observer.handoffRecommended` and pressure-driven
  gating only count a recommendation/pressure whose source session is in scope
  (or is source-less); the arming session is stored in
  `handoffRecommendedFromSessionId` and re-evaluated when scope changes.
  `observer.session.scopeIncluded` reports whether the requested conversation
  is observed.
- Panel excluded-session notice with a **re-include current conversation**
  action (compact notice near the top, plus an inline hint in the scope
  section); pressure/high-pressure banners, the "new conversation ready" banner,
  and **Continue in a new conversation** are suppressed for excluded sessions,
  and the handoff section shows a short excluded hint.
- Persisted `excludedSessionIds` (full replacement list, default `[]`) and
  metadata-only `observer.scope.conversations` entries (`sessionId`,
  `createdAt`, validated `origin`, `isSeeded`); conversation titles and message
  content never come from the Host and no message content is read.

**Routes and wire contract**

- New authenticated routes on the existing `registerFetchRoute` bridge:
  `POST api/project-observer.revise` (inline natural-language revision of one
  selected spot), `POST api/project-observer.snapshot` (reset with
  `{ "reset": true }`, or direct API writes of a full editable snapshot with
  optional edit-start `original`), and `POST api/project-observer.scope`
  (replace the workspace exclusion list). All return the usual
  `{ ok: true, ...StateView }` with `cache-control: no-store`. `revise` makes
  one revision model call for the selected spot (plus one small best-effort
  metric-recompute call for judgment/outcome targets); neither scans the
  workspace or reads files, it never schedules an observation, and errors are
  atomic. `snapshot` and `scope` never call the observer model; scope changes
  are allowed while the observer is disabled. Errors: `bad-request` (400),
  `invalid-target` (400), `invalid-snapshot` (400), `invalid-paths` (400),
  `revision-failed` (500), `no-observation-yet` (409), plus existing target
  errors.
- `StateView` additions (`apiVersion: 2`): `observer.snapshotEdit`
  (`edited`, `editedAt`, `fields`), `observer.modelAdvice` (effective, default
  `[]`), `observer.scope` (`excludedSessionIds`, `conversations`), and
  `observer.session.scopeIncluded`.
- `src/contract.js` `WIRE_API_VERSION = 2`; `PROJECTION_VERSION` stays `1`.
- Client API helpers (`reviseSnapshotRequest`, `resetSnapshotRequest`,
  `updateScopeRequest`), route constants, and error mapping for `invalid-target`
  / `revision-failed` (localized prefixes) and `invalid-paths` /
  `invalid-snapshot` (localized prefix plus server detail). New panel copy is
  complete in both `zh` and `en` with visual labels and pick-mode keys
  (`revisionPickSpot`, `revisionPickModeHint`); simplified layout, visible scope
  section, single-button pick mode, inline composer, and collapsible styles use
  only allowed theme tokens with accessible labels, switches, alerts, status/alert
  roles, `aria-expanded` / `aria-controls`, and keyboard-reachable actions. Older
  Host state without `modelAdvice`/`snapshotEdit`/`scope` degrades gracefully.

**Project film and site**

- Product film on the bilingual project site: the new `#film` section embeds
  `site/assets/project-observer-1.0.1-film-1080p.mp4` (56 s, 1920×1080,
  H.264/AAC, no narration, fast-start) with a poster frame
  (`site/assets/film-poster.jpg`), film metadata chips, a download link, and
  bilingual "what is real, and what is illustration" disclosures covering the
  illustrative interface scenes, fictional sample data, verified engineering
  figures, and the absence of narration, links, or QR codes. The film asset
  filename is unchanged in 1.2.0.
- Film entry points in the site header, mobile navigation, hero actions, and
  footer, plus links from `README.md` and `README.zh.md`.
- Site version metadata (`softwareVersion` and the visible version span) is
  now `1.2.0`; `test/site.test.mjs` also checks the embedded film player,
  poster, local asset references, asset presence, and version alignment.

### Changed

- Redesign round based on direct user feedback: the panel was simplified to an
  outcome-first layout with bottom collapsibles, technical depth moved to
  `模型建议` / `modelAdvice`, `understanding` was renamed **总体判断 / Overall
  judgment**, main output and handoff wording became visual and concrete (with
  plain phase and confidence wording), and revision became inline
  natural-language editing ("改这里 / Fix this" → tell the observer in your own
  words). A follow-up round made `progress`/`phase`/`confidence` and pressure
  read-only in the panel (no edit actions), restricted editable spots to 总体判断,
  已经做出来的, 接下来会看到什么, 还需要留意, 模型建议 (sections/items) plus
  low-clutter key-files/handoff/change-summary section-level actions, and added
  the Host's built-in metric re-inference after judgment/outcome corrections.
  The final UX round then replaced scattered per-spot edit buttons with one footer
  **改这里 / Fix this** toggle and pick mode (**选这里 / Pick this**), promoted
  **观测对话范围 / Observed conversations** to a visible main-panel section, and
  renamed/reduced the remaining bottom collapsible to **观测信息与隐私 / Details &
  privacy** (observer details + privacy note). Earlier full-form, card/selector, and
  always-visible-per-spot UI iterations, their professional-heavy labels, and the
  superseded `观测范围与设置 / Scope & settings` collapsible are not part of the
  final 1.2.0 panel.
- Handoff snapshots and the observer prompt's previous notes use the effective
  snapshot (observer base plus revised/overridden fields, including
  `modelAdvice`); a new observation refreshes base fields while overridden fields
  keep the revised values. The observer prompt retains the manual-corrections
  principle. `progress`/`phase`/`confidence` recomputed after judgment/outcome
  corrections are written to `observerBase` (never as persistent overrides), so
  the effective snapshot, StateView, handoff, and later observations all see the
  updated metrics.
- Session event and pre-step handling filter excluded conversations before
  scheduling, pressure, recommendation, baseline catch-up, and automatic
  handoff.
- UX remediation round after review: inline revision/reset/scope error feedback
  stays visible where the user is acting (inline in the composer/indicator/scope
  section, shared action-error banner fallback, alert roles); composer,
  manual-edit indicator, and privacy copy disclose that the user's words and the
  selected content go to the selected model route, that overrides are stored
  locally and sent in later observer prompts/handoff snapshots, and warn against
  pasting sensitive information; scope copy clarifies ineligible
  `side`/`subagent`/`rewind` rows (their switch only records the exclusion
  list), default inclusion of new conversations, one-shot **Only this
  conversation** behavior, and that periodic scans/manual refresh still update
  the shared snapshot when the current conversation is excluded; the
  overview/revision hints explain that progress/stage/confidence are
  observer-inferred and automatically re-estimated, with no edit actions on
  metrics, pressure, scope (which keeps its inclusion switches), details, privacy,
  or status; focus restoration (including returning to the footer **改这里**
  trigger after pick-mode/composer close and success), sticky-bar scroll spacing,
  status announcements, composer error-retention, pick-bar/pick-action focus
  handling, and collapsible/accessibility polish were applied.
- `test/host.test.mjs` adds `modelAdvice` normalization/sanitization/grounding,
  default `[]`, full-save/revision/handoff/override behavior, the visual
  observation prompt/phase/previous-notes/handoff label checks, inline revision
  tests (scalar, whole-list, and item targets including `modelAdvice`; prompt
  boundary; atomic `invalid-target`/`invalid-paths`/`invalid-snapshot`/
  `revision-failed`; fresh state after concurrent observations; override
  persistence; re-grounding; no scan/file reads/counter changes), the built-in
  metric recompute (trigger only for `understanding`/`milestones`/`nextSteps`/
  `risks`; bounded input with no file contents/path index/chat/scope; tolerant
  validation; base-metric application and stale-override clearing; best-effort
  failure; StateView metrics update; no trigger for
  `modelAdvice`/`keyFiles`/`handoff`/`changeSummary` or direct snapshot saves),
  direct full-snapshot/reset API tests, path/field validation, scope filtering
  and scope-aware recommendations, manual injection for excluded sessions, and
  handoff meta line/length cap/content checks.
- `test/client.test.mjs` adds tests for the simplified layout, visible
  **观测对话范围 / Observed conversations** section (also on an empty baseline,
  always-inline scope errors), bottom collapsibles (**观测信息与隐私** then
  **模型建议** last; both default collapsed), the single footer **改这里 / Fix this**
  toggle and pick mode (**选这里 / Pick this** actions visible only in pick mode,
  pick hint bar/Cancel, first-pick focus, Escape/header lock, footer toggle
  becoming Cancel, pick opens the spot composer and exits pick mode, focus returns
  to the footer trigger, no dead pick actions on empty-baseline/stale/disabled
  states), read-only overview metrics and context pressure with no edit actions and
  the auto-recompute hint, inline revision targets limited to 总体判断/已经做出来的/
  接下来会看到什么/还需要留意/模型建议 (sections/items) plus low-clutter key-files/
  handoff/change-summary section-level actions (no edit actions on metrics,
  pressure, scope (which keeps its inclusion switches), details, privacy, or
  status), composer target mapping/apply body/validation/polling isolation/Escape/
  switch lock/inline error + fallback/success status, automatic metric update after
  judgment/outcome revisions, `总体判断 / Overall judgment`, `观测对话范围 / Observed
  conversations`, `观测信息与隐私 / Details & privacy`, `选这里 / Pick this`, and
  other visual labels (old professional labels, old `观测范围与设置 / Scope &
  settings` label, and old card/selector/prompt-revision UI absent), `modelAdvice`
  display/edit and empty fallback, scope R1/R2/R3 behavior, new routes/helpers/error
  copy, and graceful fallbacks when `snapshotEdit`/`scope`/`modelAdvice`/
  `useSessions` are absent; existing token allow-list, color-literal, locale
  parity, and inject assertions stay intact.
- `test/compat.test.mjs` asserts `WIRE_API_VERSION === 2` and package version
  `1.2.0`.
- `scripts/verify.mjs` requires the film and poster assets in release checks.
- Documentation updated for 1.2.0: `CONTRACT.md` (wire API 2, routes, StateView
  additions including `modelAdvice`, visual outcome semantics and label mapping
  including `总体判断 / Overall judgment`, observer-owned metrics and read-only
  panel rules, single-button pick-mode inline revision contract and model-input
  boundary, visible `观测对话范围` section, `观测信息与隐私` collapsible, built-in
  metric recompute trigger/bounded input/base application/best-effort, override/
  scope semantics, handoff labels/order and accurate 5000-character truncation
  behavior), `README.md` and `README.zh.md` (synchronized), `docs/DESIGN.md`,
  `docs/COMPATIBILITY.md` (no new DSH seam), `PRIVACY.md`, `SECURITY.md`,
  `CONTRIBUTING.md`, and the locale metadata descriptions. No new configuration
  keys were added.

## [1.0.1] - 2026-12-14

Documentation and packaging refresh. No plugin runtime behavior changes.

### Added

- Bilingual project site in `site/`: an accessible **EN / 中文** switch that
  updates copy, title, metadata, and language-specific documentation links
  without a reload; shareable `?lang=en` / `?lang=zh` deep links; a saved
  language preference; responsive light/dark layouts; and a social card.
- GitHub Pages workflow (`.github/workflows/pages.yml`) that publishes
  `site/` on pushes to `main`.
- Localized DSH Plugin Manager detail documents (`docs/DETAIL.md`,
  `docs/DETAIL.zh.md`) with a text-free feature illustration
  (`docs/preview.svg`), declared through `meta.detail` in `locale/en.json`
  and `locale/zh.json`.
- Package metadata for the public repository and site (`homepage`,
  `repository`, `bugs`), plus README badges, quick links, and the feature
  preview illustration.
- `test/site.test.mjs`: site dictionary parity, key coverage, language
  detection, self-contained assets, and version metadata checks.

### Changed

- `README.md` and `README.zh.md` refreshed and resynchronized, including the
  bilingual site link, presentation overview, site preview instructions, and
  repository layout.
- Verification now checks the static site's required assets, the localized
  detail documents and their preview image, and the Pages workflow.
- Release notes no longer describe every release as an initial release.

## [1.0.0] - 2026-12-14

Initial release — **Project Observer** (Chinese: **项目观测者（预览版）**), package
`dsh-project-observer` version `1.0.0`. Project Observer runs an independent
project observer for DeepSeek Harness (DSH) workspaces: it reads project
artifacts only, maintains a durable progress understanding in a separate model
context, shows it in a right-sidebar panel, and offers a handoff snapshot to a
new conversation when context pressure or compaction recommends one.

### Added

**Independent observer**

- Separate-context project observer for long tasks: scans workspace artifact
  files, keeps durable per-workspace observer memory, and calls one auxiliary
  model request only for a baseline, detected artifact changes, or a manual
  refresh with changes. No model request is made when nothing changed.
- Artifact-only reading boundary: user requests, chat history, assistant
  replies, tool calls/outputs, attachments, session logs, hidden paths, symlinks,
  excluded directories, lockfiles, and common credential file patterns are never
  read or sent to the observer model.
- Context-pressure detection using DSH's token meter (replay measurement for
  gating, reported usage for display) and DSH compaction events; a compaction
  event or pressure at/above `pressureThreshold` (default `0.8`) recommends a new
  conversation.
- Bounded scanning and prompting: file/depth limits, text-candidate rules,
  binary/large/unknown-extension files read as metadata only, representative
  baseline files, bounded change excerpts, and a hard prompt ceiling that always
  preserves the JSON output instruction.
- Robust observation handling: least reasoning effort exposed by the route,
  terminal finish-kind validation so truncated output is never stored, route
  discovery with provider fallbacks, abort on disable, coalesced follow-up scans,
  and debounced atomic state writes.
- Durable local observer memory at `$DSH_HOME/state/project-observer/state.json`
  (mode `0600` inside a `0700` directory).

**Grounded observations**

- Structured observation output covering an overall understanding, phase, estimated
  progress, confidence in the estimate, milestones with evidence, validated key
  files, visual next outcomes with related files, risks, handoff brief, and change
  summary.
- Host-side path validation keeps only relative paths that exist in the current
  workspace artifact index; invented, absolute, traversal, and no-longer-existing
  paths are dropped. If no valid key files are produced, the scanner's
  representative/changed files are used so the panel and handoff still point to
  real artifacts. The panel renders exactly the validated paths.
- Non-JSON model output is preserved as narrative understanding while previous
  structured fields are retained, so an observation is not lost.
- Recent changes are stored newest-first and bounded; the panel and handoff show
  the newest entries first.

**Right-sidebar panel and opt-in flow**

- Right-sidebar tab type `project-observer` with a guide entry, keyed body/title,
  live status dot, and full `zh`/`en` locale dictionaries (`projectObserver`
  namespace).
- Panel view of observer status, enable/disable switch, inferred progress and
  phase, confidence in the estimate, context pressure, upcoming outcomes, key
  files, milestones with
  evidence, understanding with safe lightweight Markdown rendering, risks, recent
  changes, handoff summary/injection state, model route, observer narrative
  language, and privacy note.
- Actions: **Observe now** (scan immediately; model call only on change or
  missing baseline), **Inject into conversation**, and **Continue in a new
  conversation** when pressure is high or a handoff is recommended. Injection
  state distinguishes queued (`injectionPending`) from committed delivery.
- One-time workspace-creation opt-in modal in `shell.overlay` (id
  `project-observer.opt-in`): prompts only for workspaces added after
  installation, rendered through the document portal so host fullscreen/floating
  panels and the narrow drawer cannot cover it; focus trap/restore,
  Escape/backdrop/Cmd-Ctrl-W close, bounded enable request, and queued prompts
  for multiple new workspaces.
- Automatic panel opening for enabled workspaces, once per session, with guards
  for narrow viewports, existing content tabs, closed tabs, and `autoOpen: false`.
- Accessible controls and theme-token-only styling (`--dsw-*` tokens, no literal
  colors), polling with aborts, focus/visibility refresh, and effect-owned
  cleanup.

**New-conversation handoff**

- Handoff snapshot injected into the first step of a new conversation through the
  `agent/pre-step` boundary, after the claimed user message. The snapshot is a
  durable `user/message` with source kind `project-observer` and form `snapshot`,
  rendered in chat as an injected context row rather than a user bubble.
- Automatic handoff is gated on an enabled workspace, a completed briefing,
  `autoHandoff: true`, an eligible new top-level conversation, and a pending
  pressure/compaction recommendation. New conversations without that signal are
  not auto-injected; the panel can inject manually.
- Subagent, side, rewind, seeded, and fork-inherited sessions are ineligible for
  automatic handoff. Eligibility and handoff recognition use the host-only
  `project-observer` session projection (fold version 1) over event types and
  source kinds only — never user text.
- Handoff bookkeeping is recorded only when the committed observer message is
  observed; a dropped admission leaves the recommendation intact for retry, and
  discarded inbox messages clear pending state.
- Snapshot content is explicitly framed as inferred project state, not a user
  instruction, and contains no user message text or file excerpts.

**DSH compatibility, packaging, and repository hygiene**

- DSH Host seam module `src/dsh-bridge.js` centralizing service access,
  projection registration, authenticated route registration, token-meter
  pressure reads, model catalog/selection, auxiliary streaming, and workspace
  directory resolution; contract constants in `src/contract.js`.
- Declared compatibility: `engines.dsh` `^0.3.0-rc.2`; tested with DSH
  `0.3.0-rc.2` on the Desktop profile. No claim for DSH 0.4+ or 0.2.x.
- Package metadata: `dsh-project-observer` `1.0.0`, plugin row id
  `project-observer`, browser module/slot key `dsh-project-observer`,
  right-sidebar tab kind and guide entry `project-observer`, locale namespace
  `projectObserver`, routes `/api/project-observer.*`, projection key
  `project-observer`, handoff source kind `project-observer`, and local state at
  `$DSH_HOME/state/project-observer/state.json`.
- `scripts/verify.mjs` (syntax, manifest, locale, icon, contract consistency, and
  a repository secret and personal-path hygiene scan) and
  `scripts/check-dsh-compat.mjs` (installed-DSH version check and Host seam
  package report; exits 0 with an explicit SKIP when DSH is absent unless
  `--strict` is passed).
- CI workflow on Node 24 running `npm run check` without the DSH desktop app.
- Repository files: MIT `LICENSE`, `SECURITY.md`, `PRIVACY.md`, `CONTRIBUTING.md`,
  `CODE_OF_CONDUCT.md`, `.editorconfig`, `.gitignore` (dependencies, local state,
  environment/credential files, editor/OS files), and documentation in `docs/`
  (`DESIGN.md`, `COMPATIBILITY.md`).
- Bilingual user documentation: English `README.md` and Chinese `README.zh.md`.

**Tests**

- `test/host.test.mjs`: config clamping, JSON extraction/normalization, scanner
  exclusions and baseline/delta behavior, prompt contents and ceiling, grounded
  path validation, route handlers, scripted auxiliary-model streaming and finish
  handling, pressure transitions, new-conversation pre-step handoff, manual
  injection, persistence across reload, and compaction.
- `test/client.test.mjs`: module-loader registration, locale parity, theme-token
  and static-hygiene checks, panel/CTA guards, auto-open rules (retry, existing
  tab, narrow viewport, guide replacement, closed tab), opt-in modal POST and
  auto-open scoping, and accessibility/modal contract markers.
- `test/compat.test.mjs`: contract/manifest alignment, grounded-path
  normalization/rejection, model bridge behavior (least reasoning effort,
  `prepareCall`/`stream` fallback, finish-kind failures, pressure fallbacks, and
  projection-service requirement).

### Security and privacy

- Local-only observer memory; no telemetry, analytics, update checks, or external
  network calls from plugin code other than the DSH-configured auxiliary model
  request. The browser half calls only same-origin authenticated DSH routes.
- No bundled credentials or keys; the optional `provider`/`model` configuration
  contains route identifiers only.
- Common credential file patterns, secret directories, hidden paths, symlinks,
  lockfiles, binary files, large files, and unknown-extension files are excluded
  from reading; text excerpts are bounded and are not persisted in state.
- Host validates model-cited file paths and renders model output as React
  elements only (no raw HTML, no clickable links from model output); handoff
  messages are framed as inferred state rather than user instructions.
- Documented caveat: Project Observer is not a secret scanner, does not consult
  `.gitignore`, and cannot detect secrets placed in ordinary text files; see
  [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).
- `.gitignore` and `scripts/verify.mjs` guard against committing environment
  files, keys, local state, and personal absolute paths.

### Known limitations

- Live browser rendering (light/dark, narrow layouts, overlay stacking),
  authenticated route roundtrips, real model-route calls, and actual
  pressure/compaction behavior are not exercised by CI; they are verified
  manually in DSH.
- Observer progress, milestones, upcoming outcomes, and risks are inferred from
  artifacts and may be incomplete or wrong; they are not user instructions.
- Local filesystem observation only; remote execution hosts/workspaces are not
  verified. Files that are gitignored but not hidden/excluded may be scanned.
- File/depth/prompt budgets can omit parts of very large repositories.
- A turn-end scan is debounced and model latency follows; a handoff created
  immediately after a turn may not include that turn's latest file changes until
  the observer refreshes and the snapshot is injected again.
- No dedicated settings page; tune the `project-observer` row in the profile
  patch (see README).
- DSH 0.4+ and non-Desktop/Web surfaces are not claimed.
