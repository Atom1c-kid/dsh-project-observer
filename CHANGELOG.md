# Changelog

All notable changes to **Project Observer** are documented in this file. The
format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Product film on the bilingual project site: the new `#film` section embeds
  `site/assets/project-observer-1.0.1-film-1080p.mp4` (56 s, 1920×1080,
  H.264/AAC, no narration, fast-start) with a poster frame
  (`site/assets/film-poster.jpg`), film metadata chips, a download link, and
  bilingual "what is real, and what is illustration" disclosures covering the
  illustrative interface scenes, fictional sample data, verified engineering
  figures, and the absence of narration, links, or QR codes.
- Film entry points in the site header, mobile navigation, hero actions, and
  footer, plus links from `README.md` and `README.zh.md`.

### Changed

- `test/site.test.mjs` now also checks the embedded film player, poster, local
  asset references, and asset presence; the suite still reports 27 tests.
- `scripts/verify.mjs` requires the film and poster assets in release checks.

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

- Structured observation output covering observed understanding, phase, estimated
  progress, evidence confidence, milestones with evidence, validated key files,
  recommended next steps with related files, risks, handoff brief, and change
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
  phase, confidence, context pressure, next steps, key files, milestones with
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
- Observer progress, milestones, next steps, and risks are inferred from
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
