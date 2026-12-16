# Compatibility

Project Observer is a DSH bundle: the Host half runs inside DeepSeek Harness and
the browser half mounts into DSH's Web/Desktop Client. It depends on DSH services,
events, and Client slots rather than on npm packages, so this document records
what was actually tested, how the bundle isolates upstream seams, and what to
check when DSH changes.

## Verified baseline

| Item | Value |
| --- | --- |
| Plugin | Project Observer `1.2.0` (`dsh-project-observer`) |
| Tested DSH version | `0.3.0-rc.2` (`@deepseek-ai/dsh`; Desktop profile, macOS) |
| Declared DSH range | `engines.dsh: "^0.3.0-rc.2"` |
| DSH surfaces expected | Desktop and Web profiles that mount the shipped Host and Client packages; other surfaces (CLI one-shot, headless, ACP, SDK) are not verified |
| Test runtime | Node.js 24 (CI and unit tests); DSH's Electron Node 24 runtime for the Host |
| Unit / static tests | `npm run check` — no DSH installation, browser, network, or model required |
| DSH seam check | `npm run check:dsh` — version and seam-package presence report; not booting DSH |
| Live behavior | Verified manually in DSH; not exercised by CI |

The seam check reports PASS against DSH `0.3.0-rc.2` with all 12 DSH packages it
looks for present. It does **not** execute Host registrations, call routes,
render slots, or call a model. Live browser rendering (light/dark, narrow layout,
overlay stacking), authenticated route roundtrips, real model-route calls, and
real pressure/compaction events are intentionally left to manual verification in
DSH. The Desktop profile is the tested reference for 1.0.x, and 1.2.0 targets
the same DSH `0.3.0-rc.2` seams (1.0.1 was a documentation and packaging
refresh of the verified 1.0.0 runtime); the Web profile mounts the same DSH
bundle surface but was not separately smoke-tested.

**No new DSH seam was added in 1.2.0.** Inline natural-language revision
("改这里 / Fix this"), the `modelAdvice` field, the built-in metric recompute
after judgment/outcome corrections, and observed-conversation scope reuse the
existing authenticated `registerFetchRoute` bridge for
`api/project-observer.revise`, `api/project-observer.snapshot`, and
`api/project-observer.scope`, and the revision and recompute model calls use the
same `resolveModelRoute` / `streamAuxiliaryText` path as observations. The
built-in metric recompute is behavior-only: no new route, StateView field, or
config key, so `WIRE_API_VERSION` stays `2`. The final UX organisation — one footer
**改这里 / Fix this** toggle with pick mode (**选这里 / Pick this**), the visible
**观测对话范围 / Observed conversations** section, and the **观测信息与隐私 / Details
& privacy** collapsible — is likewise client-only presentation work: it uses the
same sidebar/slot APIs, routes, payloads, and local state, adds no DSH seam, and
requires no Host change. Conversation
scope metadata comes from the existing workspace object (`sessionIds` and, when
present, the optional `getSessionHeaders()` method) plus the requested session;
message content is never read. Sessions with a `side`/`subagent`/`rewind` origin
are listed with origin metadata only and never auto-trigger observation or
automatic handoff. The browser reads conversation titles only through the
optional standard `useSessions` slot prop, with a localized short-id fallback.

### What `engines.dsh: "^0.3.0-rc.2"` means

DSH validates a bundle's `engines.dsh` SemVer range at install and profile
startup; when `engines.dsh` is present it alone decides and DSH peer dependency
ranges are ignored. For this range:

- **Accepted:** `0.3.0-rc.2` and later `0.3.0` prereleases (for example
  `0.3.0-rc.3`), `0.3.0`, and `0.3.x` patch releases.
- **Not accepted:** `0.4.0` and later, `0.3.0` prereleases *earlier* than
  `0.3.0-rc.2`, and all `0.2.x` releases.

Prerelease suffixes are significant: `^0.3.0` would reject `0.3.0-rc.2`, while
`^0.3.0-rc.2` accepts both the release candidate and the final `0.3.0`. The
declared range is the compatibility envelope DSH enforces; the *verified*
baseline remains `0.3.0-rc.2` (see `TESTED_DSH_VERSION`). A newer DSH release
inside the range that DSH accepts is not thereby guaranteed to work: it must be
run through `npm run check:dsh` and the manual smoke test before being listed as
verified in [CHANGELOG.md](../CHANGELOG.md). Do not widen the range without
testing; version exemptions are not recommended for a plugin you control.

## Contract versions and identifiers

Identity and version constants live in `src/contract.js` and are checked by
`scripts/verify.mjs` and `test/compat.test.mjs`.

| Constant | Value | Meaning |
| --- | --- | --- |
| `PACKAGE_NAME` | `dsh-project-observer` | Package name, browser Module Loader id, tab implementation id/slot key. |
| `PLUGIN_ROW_ID` | `project-observer` | Loader row id in `cordis.patch.yml`. |
| `WIRE_API_VERSION` | `2` | Host↔Browser state/action contract (`StateView`, routes, request bodies). 1.2.0 added `observer.snapshotEdit`, `observer.modelAdvice`, `observer.scope`, `observer.session.scopeIncluded`, the `.snapshot`/`.revise`/`.scope` POST routes, and the `invalid-target`/`revision-failed` error codes. The built-in metric recompute adds no route, StateView field, or config key: `observer.progress/phase/confidence` stay in StateView and are updated in the observer base after judgment/outcome revisions (`snapshotEdit.fields` does not gain them). |
| `PROJECTION_KEY` | `project-observer` | Host-only session projection key. |
| `PROJECTION_VERSION` | `1` | Session-projection fold version. |
| `OBSERVER_SOURCE_KIND` | `project-observer` | Durable `user/message` source kind for handoff snapshots. |
| `STATE_FILE_RELATIVE` | `state/project-observer/state.json` | Local state file relative to `$DSH_HOME`. |
| `TESTED_DSH_VERSION` | `0.3.0-rc.2` | DSH release actually verified. |
| `MIN_DSH_VERSION` / `SUPPORTED_DSH_RANGE` | `0.3.0-rc.2` / `^0.3.0-rc.2` | Declared support range (must match `package.json` `engines.dsh`). |

Wire/UI identifiers bound to the package identity: right-sidebar tab kind and
guide entry id `project-observer`, locale namespace `projectObserver`, overlay id
`project-observer.opt-in`, routes `/api/project-observer.state`,
`/api/project-observer.enable`, `/api/project-observer.refresh`,
`/api/project-observer.inject`, `/api/project-observer.revise`,
`/api/project-observer.snapshot`, `/api/project-observer.scope`, and state file
`$DSH_HOME/state/project-observer/state.json`. `CONTRACT.md` is the detailed
wire/UI contract.

### Bumping rules

- Bump `WIRE_API_VERSION` only for incompatible changes to `StateView`, action
  bodies, or routes; update `CONTRACT.md`, the client request/response handling
  and tests. Host and browser ship as one bundle, so this mainly guards stale
  browser modules and documents the contract. 1.2.0 bumped it to `2` for the
  additive `snapshotEdit`/`modelAdvice`/`scope`/`scopeIncluded` fields, the
  `.revise`/`.snapshot`/`.scope` POST routes, and the new revision error codes,
  even though older clients ignore unknown fields.
- Bump `PROJECTION_VERSION` when the session-projection fold or its state shape
  changes. DSH checkpoints projection state and discards stale versions, so the
  fold recomputes from existing session events.
- Keep identity constants (`PACKAGE_NAME`, `PLUGIN_ROW_ID`, `OBSERVER_SOURCE_KIND`,
  `STATE_FILE_RELATIVE`) aligned with `package.json`, `cordis.patch.yml`,
  `client.js`, `CONTRACT.md`, docs, and tests whenever identity or paths change.
- Update `TESTED_DSH_VERSION`, `MIN_DSH_VERSION`, `SUPPORTED_DSH_RANGE`, and
  `package.json` `engines.dsh` together only after testing; record the result in
  this file and `CHANGELOG.md`.

## DSH seams and adaptation points

Most Host DSH access is centralized in `src/dsh-bridge.js`; plugin wiring in
`index.js` uses only `inject`, `ctx.on`, `ctx.effect`, `ctx.provide`, and the
bridge's route registration. Two small exceptions are intentional: workspace
registry lookups and `ctx.logger` stay in `src/observer.js`, and `agent.inject()`
plus inbox inspection for manual-injection reconciliation use the agent objects
returned by the bridge. The browser half accesses DSH only through its plugin
context, slot props, and guarded service lookups in `client.js`.

### Host seams

| DSH surface | Used for | Location | Behaviour if unavailable or changed |
| --- | --- | --- | --- |
| Required Host services (`llm`, `connection`, `workspaceRegistry`, `agents`, `sessions`, `sessionProjections`) | Plugin activation dependencies | `index.js` `inject` | Cordis keeps the plugin inactive until all are provided. |
| `ctx.sessionProjections.register` | Host-only `project-observer` projection: `humanSeen`, `assistantSeen`, `observerHandoffSeen`, `observerHandoffAt` with fold version, state shape/`init`/`apply`, and synchronous `stateOf(session)` | `src/dsh-bridge.js` `registerHostProjection` | Activation fails with an explicit compatibility error; new-conversation detection and handoff recognition rely on it. |
| `ctx.llm.listProviders` / `listModels` / `prepareCall` / `call.stream` / fallback `ctx.llm.stream` | Auxiliary observation, inline-revision, and (after judgment/outcome corrections) metric-recompute model requests, route discovery, least reasoning effort, stream chunk/finish handling | `src/dsh-bridge.js` `streamAuxiliaryText`, `listProviderRoutes`, `listProviderModels`, `agentModelSelection`, `defaultModelSelection` | Route resolution falls back to configured pair → active workspace session model → deployment default → first provider/model. Non-stop/truncated/error finishes fail the observation (keeping previous notes) or the revision (leaving state unchanged); a recompute failure is best-effort (warning logged, revision still succeeds with metrics unchanged). Revision prompts only carry the selected spot (+ path index for path-bearing spots), never other snapshot fields or `modelAdvice` unless targeted; recompute prompts carry only the updated user-facing judgment/outcome fields, current metrics, workspace header, and user instruction (no file contents/path index/chat/scope). |
| `ctx.tokenMeter.measure` / `contextPressure`; `session.requestContext().contextWindow` | Turn-end threshold gating (replay measurement) and panel display (reported usage) | `src/dsh-bridge.js` `readSessionPressure` | Without window/usage, no pressure reading is recorded and automatic handoff relies on compaction events or manual injection. |
| `ctx.workspaceRegistry.get/list`; workspace `{id, title, path, sessionIds}` and optional `getSessionHeaders()` | Resolving a session's workspace by working directory or membership; metadata-only conversation list for observed-conversation scope (`sessionId`, `createdAt`, validated `origin`, `isSeeded`) | `src/observer.js` (`resolveWorkspaceById`, `resolveWorkspaceForSession`, scope view) | Unknown workspace yields empty state or a `workspace-not-found` route error; scans report the workspace as unavailable. Missing `getSessionHeaders()` simply omits header-enriched metadata; no message content or titles are read. |
| `ctx.workingDirectory.get(session)` with `session.header.cwd` fallback | Current project directory for a session | `src/dsh-bridge.js` `sessionDirectory` | Falls back to the immutable header cwd; if neither exists, the workspace is not resolved. |
| `ctx.agents.get/list`; `agent.session`, `agent.model.current()`, `agent.inject(message)`, `agent.inbox`; `ctx.sessions.get` | Live-session state, model selection, manual handoff injection, pending-injection reconciliation | `src/dsh-bridge.js` `getAgent`, `listAgents`, `getSession`, `agentModelSelection`; `src/observer.js` `injectNow`, `reconcilePendingInjection` | Missing live agent yields `session-not-live` (409); model selection falls through to the next route source; `agent.inject` queues context without waking an idle agent. |
| `ctx.connection.fetch.register({ path, methods, requestBody: 'buffered', fetch })` | Authenticated exact Host routes `/api/project-observer.state`, `.enable`, `.refresh`, `.inject`, `.revise`, `.snapshot`, `.scope` | `src/dsh-bridge.js` `registerFetchRoute`; handlers in `index.js` | Activation fails with an explicit compatibility error if route registration is unavailable. |
| `ctx.on('session/event', ...)`, `ctx.on('agent/pre-step', ...)`, `ctx.on('agent/disposed', ...)`, `ctx.on('agent/inbox/discarded', ...)`; event types `turn/end`, `workspace/changes`, `compaction/*`, `user/message` with source kinds (`user`, `project-observer`), `assistant/message` / `assistant/attempt` (folded by projection) | Scheduling scans, pressure/compaction recommendation, handoff recognition, pending cleanup; pre-step waterfall injects the snapshot after the claimed user message | `index.js` listeners; `src/observer.js` `handleSessionEvent`, `handlePreStep`, `handleAgentDisposed`, `handleInboxDiscarded` | Only event types, source kinds, timestamps, and numeric token counts are inspected — never user text. A renamed event or changed pre-step decision shape disables the corresponding behavior until adapted; always spread the pre-step decision (`{ ...decision, messages }`). |
| `ctx.get('profileContext').home`, `DSH_HOME`, `~/.dsh`; `ctx.get('tokenMeter')`, `ctx.get('agentDefaultModel')`, `ctx.get('workingDirectory')` | State directory resolution and optional services | `src/dsh-bridge.js` `getService`; `src/observer.js` constructor | Optional services return `undefined` and degrade as described above; state falls back to `DSH_HOME`/`~/.dsh`. |
| `ctx.effect`, `ctx.on`, `ctx.provide('project-observer', ...)`, `ctx.logger` | Registration cleanup, engine teardown, diagnostics service, warnings | `index.js`, `src/observer.js` | Standard Cordis lifecycle; logger failures are swallowed so observation is never broken by logging. |

### Browser seams

| DSH surface | Used for | Location / guard |
| --- | --- | --- |
| Module Loader: `window.__ModuleLoader__.load({ id: 'dsh-project-observer', factory(require) })`; only `require('react')` | Loading the browser half without bundling or importing DSH Client packages | `client.js`; `dsh.client.inject` entries only order activation of the shipped Client plugins and are not imported. |
| `ctx.sidebarRightTabs.register` | Right-sidebar tab type `project-observer` with a guide entry, title, priority, and glyph | `client.js` `apply`; registration is effect-owned. |
| `ctx.slots.inject` / `ctx.slots.register` with `sidebar.right.pane.tab` and `sidebar.right.pane.tab.title` (key `dsh-project-observer`), and `shell.overlay` (id `project-observer.opt-in`) | Panel body/title and the workspace opt-in modal | Keys/ids come from package identity; slot props supply `sessionId`, `t`, `useDocumentPortal`, `useWorkspaces`, and injected actions. |
| Optional slot prop `useSessions` (standard DSH session list hook, e.g. `useSessions(state => state)` → `state.byId[id].displayTitle`) | Browser-only conversation titles in the observed-conversation scope list; display-only, never sent to the observer model | `client.js` `ScopeSectionWithTitles`, selected only when `typeof useSessions === 'function'`; falls back to localized short-id labels when absent. |
| `ctx.sidebarRight`: `mounted` snapshot, `openTabs` (`getSnapshot`/`subscribe`), `active()`, `openTab(kind, options)`, `registerCloseHandler(kind, handler)` | Auto-open once per session, focus/guide replacement, existing-tab and close tracking | `client.js` `createAutoOpenController`; missing list APIs are guarded with safe fallbacks; missing `openTab` only disables auto-open, not the panel. |
| `ctx.get('uiWorkspace')?.startSession(workspaceId)` | **Continue in a new conversation** action | `client.js` `uiWorkspaceService`; optional. The action is disabled/hidden and returns `ui-workspace-unavailable` if the service is absent. |
| `ctx.locale.register('projectObserver', { zh, en })`, `ctx.locale.bind('projectObserver')`, `ctx.locale.getSnapshot()` | UI copy and locale-aware formatting; observer narrative language comes from plugin config | `client.js` `apply`; new strings must exist in both dictionaries. |
| `ctx.effect` | Lifecycle and cleanup of slot registrations, timers, fetch aborts, retries, and subscriptions | `client.js`; cleanup is verified by client tests. |
| Theme tokens `--dsw-alias-*` plus allowed host tokens (`--dsw-alias-bg-mask-1`, `--dsw-elevation-prominent`, `--dsw-radius-panel`, `--dsw-specific-sidebar-fill`, `--dsw-mask-blur`) | Styling without literal colors | `client.js` stylesheet; `test/client.test.mjs` enforces the allowed token set. |

`cordis.patch.yml` inserts the `project-observer` row with the bundle's default
config. A user override replaces the whole `config` value rather than merging
keys, so keep defaults in `src/config.js` as well. Package exports
`./locale/*.json` and `./icon` supply Plugin Manager metadata and the icon;
`files` in `package.json` must include every runtime and release file (the release
workflow verifies the packed tarball).

## Upgrading for a new DSH release

1. Version check. Compare `package.json` `version` and `src/contract.js`
   `TESTED_DSH_VERSION` with the installed DSH. Do not widen `engines.dsh` first.
2. Read the target release's upgrade material. The installation ships
   `docs/upgrade-guide/README.md` (for the packaged Desktop app, read it with
   DSH's Electron Node or the Host file-read tool because native tools cannot
   traverse `app.asar`). Read the guides for each adjacent release between the
   current baseline and the target that touch the seams above, plus the DSH
   plugin-development references (extensions, UI slots, projections, packaging).
3. Run the local checks. `npm run check` on Node 24; then `npm run check:dsh`
   against the target installation (or
   `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs`
   for an asar Desktop install, or `--dsh-dir <path>`). A version mismatch or
   missing seam package fails the check.
4. Probe the live seam. On DSH, verify actual Service methods, Event modes,
   Client slots, and theme tokens through DSH's inspection tooling where
   available (for example `cordis_inspect` on `Host` Runtime/Config and `Client`
   Slots/Theme), or read the owning package README/source from the installation.
   Presence of a package is not proof that its API signature is unchanged.
5. Adapt `src/dsh-bridge.js` first, then `index.js`/`client.js`; add fallbacks for
   optional services and update tests (`test/compat.test.mjs`, plus host/client
   tests as needed).
6. Verify the target DSH manually: opt-in modal, panel, manual observe/inject,
   new-conversation handoff with pressure/compaction, narrow/light/dark
   rendering, state permissions, and no chat content in prompts/state.
7. Update `TESTED_DSH_VERSION`, `MIN_DSH_VERSION`, `SUPPORTED_DSH_RANGE`,
   `engines.dsh`, this document, `CONTRACT.md` if needed, and `CHANGELOG.md`.
   Update the plugin version in `package.json` and record the verified baseline.

## Deprecation and change watchlist

These DSH surfaces have changed recently or carry the highest upgrade risk. The
examples come from the upgrade guides shipped with DSH `0.3.0-rc.2`; they are
upstream changes to watch, not known breaks in Project Observer.

| Watch item | Why it matters to Project Observer | What to verify / adapt |
| --- | --- | --- |
| Session projections and registered session state | Project Observer registers a `project-observer` projection and reads it for handoff eligibility. DSH has been actively reworking projections and session state: `v0.2.3-alpha.4` moved registered Session state to `ctx.sessionData`, removed projection checkpoint/cache read facades, changed projection change-feed publication and stopped-unit reporting, and renamed session panel activities. | Confirm `ctx.sessionProjections.register` still accepts the projection definition (`key`, fold version, state shape/`init`/`apply`) and that `stateOf(session)` is synchronous; confirm `PROJECTION_KEY`/`PROJECTION_VERSION` still work and cached state is invalidated on version bumps. If the fold API moves, update `registerHostProjection`, `src/observer.js`, and tests. |
| `agent/pre-step` and message admission | Auto handoff is injected by rewriting the pre-step decision; durability depends on committed `user/message` events and inbox discard semantics. | Verify waterfall signature (`payload.agent`, `payload.messages`, `next()`), decision shape (`kind: 'reject'`, `messages`, `startsRequestSeries`), `agent/pre-step` ordering, `agent/inbox/discarded`, and `agent/inbox/spliced`/inbox fields used for pending reconciliation. Keep spreading the decision. |
| Exact authenticated fetch routes | The panel and opt-in modal depend on `ctx.connection.fetch.register` and same-origin relative `api/project-observer.*` URLs (including `.revise`, `.snapshot`, `.scope`). | Verify route registration shape (`path`, `methods`, `requestBody: 'buffered'`, `fetch`), `/api` authentication and access control, and relative URL behavior. If DSH changes the channel or request/response types, update the bridge, handlers, client, and `CONTRACT.md`. |
| Session event vocabulary and event sources | Scheduling, pressure, compaction, scope filtering, and handoff recognition key on event types and `source.kind`. | Verify `session/event` dispatch, `turn/end`, `workspace/changes`, `compaction/*`, `user/message` source kinds (`user`, `project-observer`), `assistant/message`/`assistant/attempt`, and `agent/disposed`. Rename mapping belongs in `handleSessionEvent`/`foldProjectionState`; never start reading user text to compensate. |
| Token meter and route context | Pressure gating and the panel's "new conversation ready" state depend on `tokenMeter.measure`, `contextPressure`, and `requestContext().contextWindow`. | Verify these methods and their return shapes; check whether a route reports a context window. If unavailable, automatic handoff degrades to compaction-only/manual; update `readSessionPressure` and tests. |
| LLM call protocol | The observer makes one auxiliary request per observation; a revision makes one revision request, plus one small best-effort metric-recompute request for the four judgment/outcome fields. | Verify `prepareCall` / `call.stream` / `call.config`, reasoning effort controls, `listProviders`/`listModels`, chunk types (`text-delta`, `finish`), and finish kinds (`stop`, `tool-calls`, `max-tokens`, `error`, `aborted`). Update `streamAuxiliaryText`; never store partial/truncated output, never store a revision unless its `value` parses and validates, and never let a failed/unusable recompute discard the revision or write unvalidated metrics (recompute applies only after tolerant validation to observer-base metrics, clearing stale metric overrides). |
| Workspace registry, working directory, agents/sessions services | Resolving a session's workspace and live agent, the model route from the active workspace session, and metadata-only conversation scope entries. | Verify `workspaceRegistry.list/get` workspace fields (`id`, `title`, `path`, `sessionIds`), optional `workspace.getSessionHeaders()` (used only for `createdAt`/`origin`/seeded metadata; it must not be relied on for titles or message content), `workingDirectory.get(session)`, `session.header.cwd`, `agents.get/list`, `sessions.get`, and `agent.model.current()`. Recent guides changed agent creation/identity to `ctx.agents` and session construction to `ctx.sessionData`; confirm read paths remain. |
| Client sidebar, slots, and overlay APIs | The simplified outcome-first panel (single footer 改这里/Fix this pick mode + inline composer, visible 观测对话范围 section, bottom collapsibles 观测信息与隐私 and `模型建议`), guide entry, auto-open, and opt-in modal are built entirely on Client services and slots. | Verify `sidebarRightTabs.register` options (`kind`, `id`, `priority`, `guide`), slot names and keyed props, `sidebarRight` snapshot/open/active/close-handler methods, `shell.overlay` props (`useDocumentPortal`, `useWorkspaces`), and the optional `useSessions` slot prop used for display-only conversation titles (fallback: localized short-id labels). Recent guides removed `conversation.session.panel.indicator`, renamed `sessionActivities` to `sessionPanelActivities`, and removed `client-ui-rewind`; do not assume slot or service names are stable across minor releases. |
| Theme tokens and host visual patterns | Literal colors are forbidden; the panel must match host light/dark themes and compact sidebar density. | Verify allowed `--dsw-*` tokens with DSH's Client theme inspection; add newly required tokens to `test/client.test.mjs` only after confirming they are stable host tokens. |
| Bundle manifest, exports, and install paths | DSH installs from a local directory, tarball, or Git spec; Plugin Manager reads locale/icon exports and `dsh.bundle.patch`; `engines.dsh` gates install/startup. | Verify `dsh.bundle.patch`, `dsh.client` manifest (`platform: web`, `inject` list), `./locale/*.json` and `./icon` exports, `README.zh.md`/detail metadata, and tarball install acceptance. Check the packed file list whenever `files` changes. |
| State location and home conventions | Observer memory lives at `$DSH_HOME/state/project-observer/state.json` with `0700`/`0600` modes, using `profileContext.home`/`DSH_HOME`. | Verify home resolution and POSIX permissions after DSH upgrades; if DSH changes its durable-state convention, update `STATE_FILE_RELATIVE`, `src/observer.js`, and docs together. |
| Node runtime | Tests target Node 24; Host code runs in DSH's Electron Node. | Keep syntax compatible with the installed DSH runtime (currently Node 24); run `npm run check` under Node 24 and the compatibility/unit tests under DSH's Electron Node when available. |

## Testing

### Automated (CI and local)

`npm run check` runs `scripts/verify.mjs` and `npm test` on Node 24:

- `scripts/verify.mjs`: JS syntax checks; package/contract/patch/locale/icon
  consistency; required repository files; repository hygiene scan for common
  credentials and personal absolute paths; naming scan.
- `test/host.test.mjs`: fake DSH context, real temporary workspaces, route
  handlers, scripted LLM streams, grounded paths, pressure/gating, pre-step
  handoff, manual injection, persistence/reload, compaction, exclusions, prompt
  budgets, `modelAdvice` normalization/sanitization/grounding/default/handoff,
  the visual/outcome-oriented observation prompt, phase and previous-notes
  labels, handoff sections (visual outcomes, `模型建议 / Model suggestions`, key
  files, confidence wording), inline revision (scalar, whole-list, and item
  targets including `modelAdvice`; prompt boundary with no modelAdvice leakage
  into non-target prompts; atomic errors; fresh-state handling; override
  persistence across observations; re-grounding), direct full-snapshot/reset API
  behavior, path and field validation, conversation scope filtering,
  scope-aware recommendations, and the handoff manual-edit meta line. It also
  covers the built-in metric recompute after `understanding`/`milestones`/
  `nextSteps`/`risks` revisions: bounded recompute input (updated overall
  judgment/outcomes/risks + current metrics + user instruction; no file
  contents/path index/chat/scope), tolerant validation (numeric progress
  strings, confidence synonyms, missing fields keep current values),
  observer-base metric application with stale metric-override clearing,
  best-effort failure still returning 200/StateView, no trigger for
  `modelAdvice`/`keyFiles`/`handoff`/`changeSummary` or direct snapshot saves,
  and updated StateView metrics.
- `test/client.test.mjs`: mock Module Loader, fake slot/sidebar services, and a
  stateful mini-React render harness; registration, locale parity, token
  allowlist/static hygiene, auto-open rules, opt-in modal behavior, simplified
  layout, visible 观测对话范围 section (also on an empty baseline; always-inline
  scope errors), bottom collapsibles (观测信息与隐私 then 模型建议 last, default
  collapsed), the single footer 改这里/Fix this toggle and pick mode (选这里/Pick
  this actions visible only in pick mode, pick hint/Cancel, first-pick focus,
  Escape/header lock, footer toggle becoming Cancel, pick opens the composer and
  exits pick mode, focus returns to the footer trigger, no dead pick actions on
  stale/disabled/empty-baseline states), read-only overview metrics/pressure with
  no edit actions and the auto-recompute hint, inline revision targets limited to
  总体判断/已经做出来的/接下来会看到什么/还需要留意/模型建议 (sections/items) plus
  low-clutter key-files/handoff/change-summary section-level actions (no edit
  actions on metrics, pressure, scope (which keeps its inclusion switches),
  details, privacy, or status), composer mapping/apply/validation/polling/Escape/
  switch-lock/inline-error/success behavior, automatic metric update after
  judgment/outcome revisions, `总体判断 / Overall judgment`, `观测对话范围 / Observed
  conversations`, `观测信息与隐私 / Details & privacy`, `选这里 / Pick this`, and
  other visual labels (old professional labels, old `观测范围与设置 / Scope &
  settings` label, and old card/selector/prompt-revision UI absent), `modelAdvice`
  display/edit and empty fallback, scope R1/R2/R3 behavior, error-copy mapping,
  fallbacks without `snapshotEdit`/`scope`/`modelAdvice`/`useSessions`, and
  accessibility markers.
- `test/compat.test.mjs`: contract/manifest alignment (`WIRE_API_VERSION === 2`,
  package version `1.2.0`), grounded path validation, model bridge fallbacks,
  pressure fallbacks, and projection-service errors.

CI (`.github/workflows/ci.yml`) runs `npm run check` on Node 24 with no DSH
desktop app and no `npm install`. **Not exercised by CI:** booting DSH, loading
the bundle in a real profile, rendering in a browser, authenticated route
roundtrips, real model calls, real pressure/compaction events, and OS state-file
permissions.

### Installed-DSH check

`npm run check:dsh` runs `scripts/check-dsh-compat.mjs`:

- Locates DSH from `--dsh-dir`, `DSH_INSTALL_DIR`, or the default macOS Desktop
  app path; for asar installs, run with DSH's Electron Node
  (`ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs`).
- Checks the installed `@deepseek-ai/dsh` version against `engines.dsh` and
  checks that the DSH packages backing the seams are present: `dsh-agent`,
  `dsh-client-connection`, `dsh-client-locale`, `dsh-client-ui-sidebar-right`,
  `dsh-client-ui-workspace`, `dsh-llm`, `dsh-session`, `dsh-session-data`,
  `dsh-session-projection`, `dsh-token-meter`, `dsh-workspace`, and
  `dsh-agent-default-model`.
- Exits `0` with an explicit `SKIP` if no readable DSH is found (unless
  `--strict`, which exits `1`); exits `1` on version or seam-package failure;
  exits `2` on unknown arguments.
- Prints a report; it does not boot DSH or validate method signatures.

### Manual smoke test

Before relying on a DSH change, install the bundle in DSH and verify: opt-in
modal, panel states/actions, simplified outcome-first layout, the single footer
改这里/Fix this toggle and pick mode (pick hint bar/Cancel, 选这里/Pick this
actions visible only in pick mode, header lock, Escape, focus returning to the
footer trigger), the visible 观测对话范围 section (also empty baseline; inline
excluded hint and inline scope errors), bottom collapsibles 观测信息与隐私 then
`模型建议` last, read-only overview metrics/pressure with no edit actions and the
auto-recompute hint, inline revision on 总体判断/outcomes/things-to-watch/`模型建议`
plus low-clutter key-files/handoff/change-summary section-level actions
(natural-language instruction; inline error retention; reset in the manual-edit
indicator), automatic metric re-inference after correcting 总体判断 or an
outcome/risk item (StateView metrics update; best-effort failure does not discard
the edit), `modelAdvice` and `模型建议` rendering and editing (including empty
fallback), override persistence across a refresh, visual labels,
observed-conversation scope toggles and excluded-session behavior,
new-conversation handoff under pressure or compaction, manual injection,
narrow/light/dark rendering, state path/permissions, and that no user chat
content appears in observer prompts or state.

## Known limits and unsupported configurations

- **DSH 0.4+** is not claimed; `engines.dsh` rejects it. **DSH 0.2.x** is not
  supported. Any other DSH variant (headless one-shot, ACP, SDK, custom clients)
  is untested: the Host requires services mounted by the shipped Desktop/Web
  compositions, and the browser half requires the sidebar/slot/locale plugins.
- **Local filesystem only.** Workspace paths are read on the Host machine; remote
  execution hosts and remote workspaces are not verified.
- **Live behavior is manually verified.** CI has no DSH app, browser, or model;
  observer output quality and real provider calls are not automated.
- **Versioned contracts.** Wire and projection contracts are versioned; see
  `CHANGELOG.md` for changes across plugin versions.
- **No compatibility shims for other DSH majors.** If a future DSH release renames
  a required service or slot, the bundle will fail to activate or the affected UI
  will be degraded until `src/dsh-bridge.js`/`client.js` are adapted and a new
  plugin version is released.
