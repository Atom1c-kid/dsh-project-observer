# Project Observer — design notes

## Problem and split of responsibilities

Long agent conversations lose working context when the window fills up. Re-opening a
conversation normally means re-reading the repository and rebuilding an understanding
that already existed. Project Observer moves that understanding into a separate context:

- **Host engine** (`index.js`, `src/*`): watches project artifacts, maintains durable
  local memory, calls an auxiliary model with only artifact evidence and its own previous
  notes, measures numeric context pressure, validates cited file paths, and hands a
  snapshot to a new conversation's first step when a pressure/compaction recommendation
  is armed.
- **Browser half** (`client.js`): a right-sidebar tab type and panel for the observed
  understanding, a one-time workspace-creation opt-in prompt, a guide entry, and guarded
  automatic panel opening.

The main conversation's model context receives the handoff only once, through a logged
`user/message` with source kind `project-observer`; Project Observer's own model calls
never enter the main session history.

## Architecture and compatibility seams

Project Observer separates upstream DSH dependencies from its own logic so DSH release
changes are localized:

- **`src/contract.js`** is the single source for identifiers and version numbers:
  `PACKAGE_NAME`, `PLUGIN_ROW_ID`, `WIRE_API_VERSION`, `PROJECTION_KEY`,
  `PROJECTION_VERSION`, `TESTED_DSH_VERSION`, `MIN_DSH_VERSION`,
  `SUPPORTED_DSH_RANGE`, `OBSERVER_SOURCE_KIND`, and `STATE_FILE_RELATIVE`.
- **`src/dsh-bridge.js`** owns the volatile DSH Host API calls: projection registration,
  working-directory resolution, pressure reads, live-agent/session lookup, model/default
  selection, provider catalog, authenticated Fetch route registration, and the
  prepared/stream auxiliary model call with finish handling. A few stable
  Cordis/agent touchpoints remain in `observer.js` and `index.js` (workspace-registry
  lookups, logger, `agent.inject`/inbox reconciliation, listeners; see
  `docs/COMPATIBILITY.md`). A DSH upgrade should adapt the bridge first.
- **`index.js`** owns listener wiring, lifecycle, HTTP handlers, and route registration
  through the bridge.
- **`client.js`** guards optional DSH UI capabilities (`uiWorkspace`,
  `useDocumentPortal`, sidebar tab/close APIs, `openTabs.getSnapshot`, `active`).
- **`scripts/check-dsh-compat.mjs`** checks the installed DSH version against
  `engines.dsh` and verifies the expected `@deepseek-ai/*` seam packages are present.
  `scripts/verify.mjs` validates contracts/manifests/locales, repository completeness,
  hygiene, and clean naming.

`docs/COMPATIBILITY.md` records the tested release matrix, seam inventory, deprecation
watchlist, and upgrade checklist. The code is verified against DSH `0.3.0-rc.2`; no
future-release compatibility is claimed without a smoke test.

## Data flow

```
workspace files ──scan──▶ artifact index + paths + delta excerpts
                                   │
observer memory ◀──JSON parse── observer model (separate context)
      │                            ▲
      │                            └── system prompt + previous observer notes + artifact evidence
      │
      ├──▶ GET /api/project-observer.state ──▶ right-sidebar panel (polling)
      │
      └──▶ new conversation first step (agent/pre-step)
                 │
                 └── insert snapshot message after the claimed user message
```

Triggers for scanning/observation:

1. Enabling Project Observer for a workspace (baseline or catch-up delta).
2. A top-level session `turn/end` (debounced) or `workspace/changes` event.
3. The periodic scan interval (no model call unless artifacts changed).
4. Manual refresh from the panel.

The engine scans the workspace with `node:fs/promises`, maintaining a compact metadata
index (`size`, `mtimeMs`, `ctimeMs`, optional content hash) so unchanged files are not
re-read. Hidden entries, symlinks, dependency/build/cache/credential directories,
lockfiles and credential-looking names are not indexed at all. Indexed files that are
not admitted text candidates (large, binary, generated, unknown/custom extension) are
metadata-only: they contribute path/size/change action and are never read or hashed.
Changed text candidates provide bounded excerpts.

## Observation format and path grounding

The observer model returns one JSON object with: `understanding`, `phase`, `progress`,
`confidence`, `milestones` (with `evidence` paths), `nextSteps` (with `files` paths),
`keyFiles` (with `why`), `risks`, `handoff`, and `changeSummary`. The Host normalizes
the object before storing or displaying it.

Path grounding is enforced in two layers:

1. **Prompt contract.** The system prompt requires exact relative paths copied from the
   supplied artifact listing/change list and states that cited paths are validated.
   Delta prompts include a bounded path reference; baseline prompts include the file
   tree; previous `keyFiles` remain available.
2. **Host validation.** `knownPaths` is the current scanned artifact index. Each cited
   path is normalized (`./`, workspace-absolute prefix, backslashes, unique
   case-insensitive match, trailing `:line`/`:line-line`) and must match an indexed
   file. Traversal (`..`), external absolute paths, invented paths, deleted files, and
   skipped/secret files are dropped. If no valid key files remain, Project Observer
   falls back to scanner-selected representative or changed paths so the panel/handoff
   still points to real files. Milestone evidence and next-step files are validated by
   the same resolver.

This makes file locations trustworthy even when the model hallucinates a path: invalid
citations never reach the panel, state, or handoff. Narrative text (`understanding`,
`handoff`) is still model prose and should be read as inferred, not verified fact.

## Privacy boundary

- No user message text, assistant text, tool output, attachment, or session log is sent
  to the observer model. The prompt builder receives only workspace artifacts and
  Project Observer's own previous state.
- The scanner reads file content only for admitted text candidates; binary, oversized,
  unknown-extension, lockfile and credential-looking files contribute metadata/change
  actions at most. Key/secret names, `.env`-style files, `*.tfvars`/`*.p8`, cloud
  service-account/key files and `secrets/`-style directories are excluded entirely. A
  sensitive value placed in an ordinary text file is still treated as a project
  artifact; Project Observer is not a secret scanner.
- Session events are used only for scheduling (`turn/end`, `workspace/changes`,
  compaction markers), numeric pressure (`tokenMeter`), and recognizing Project
  Observer handoff messages (`user/message` with `source.kind === 'project-observer'`).
- Per-session eligibility and handoff recognition come from a host-only
  `project-observer` projection (`{humanSeen, assistantSeen, observerHandoffSeen,
  observerHandoffAt}`) registered through `ctx.sessionProjections`, not from ad-hoc
  session-log scans. The fold reads only event types and `source.kind`.
- The only model-visible main-conversation content produced by this plugin is the
  handoff snapshot, which is explicitly labelled as inferred state rather than a user
  instruction and is logged durably in the session.
- Project Observer memory lives only on the local machine at
  `$DSH_HOME/state/project-observer/state.json` with mode `0600` (directory `0700`). It
  contains artifact metadata/notes and handoff history, never user message text. There
  is no telemetry and no direct network request; the only outbound data is the auxiliary
  model request routed through DSH.
- No provider API keys or DSH credentials are stored by or bundled with the plugin.

## Handoff timing

### Auto handoff

`agent/pre-step` is the primary injection point. It is robust against blank-session reuse
and plugin reloads because eligibility is derived from the session projection, not only
from in-memory creation state:

1. `await next()` first; never short-circuit other pre-step listeners.
2. Only a top-level, non-seeded session whose claimed batch contains a human prompt
   (`source.kind === 'user'`) is eligible.
3. The projection's `humanSeen`, `assistantSeen`, or `observerHandoffSeen` means this is
   not a new conversation; the session is skipped and remembered to keep later steps
   cheap.
4. A handoff is injected only when the workspace is enabled, a briefing exists, and a
   context-pressure/compaction recommendation is pending (`handoffRecommended` or a
   recorded pressure from the previous conversation at/above `pressureThreshold`). A new
   conversation without that signal is left untouched; the panel can inject manually.
5. The snapshot message is spliced after the last claimed message, preserving
   `startsRequestSeries` by spreading the decision. It is not durable until admission,
   so `lastHandoff` and clearing `handoffRecommended` happen only when the committed
   `user/message` is observed. Seeded forks and side/subagent/rewind sessions are
   ineligible (`handoffEligible: false`).

The eligibility check reads only event types and `source.kind`, never user text.

### Manual injection

`POST /api/project-observer.inject` calls `agent.inject()` with the same snapshot message.
It queues model-facing context for the next admitted step without waking an idle agent.
The panel reports `injectionPending` until the committed observer message appears in the
session log, at which point `handoffInjected` becomes true. An `agent/inbox/discarded`
event for that message clears the pending mark without claiming it was injected. If a
manual message was claimed into a step that was rejected before admission, `turn/end`
reconciliation checks whether it is still queued; if not, the pending mark and
`nonNewSessions` cache are cleared so the action cannot stick.

### Handoff content

`src/handoff.js` builds a bounded snapshot (≤5000 characters) with section names:
handoff summary, observed understanding, phase/progress estimate (confidence and
milestone evidence), key files (verify first), recommended next steps (with related
files), risks/open items, and recently observed artifact changes. The framing states
that it is an inferred project-state handoff from an independent observer, not a user
instruction, and that it supersedes earlier snapshots. The framing, key files, next
steps, and closing instruction are preserved when the narrative is shortened.

## Pressure and recommendations

At turn end, gating uses `tokenMeter.measure(session).totalTokens` against the route
context window (`session.requestContext()` / `contextPressure`), because the replay
measurement includes surface growth since the last request. The panel's current-pressure
figure uses the cheaper `contextPressure(session)` reading. A ratio at or above
`pressureThreshold` sets `handoffRecommended`. Compaction events
(`compaction/start`, `compaction/summary`, `compaction/end`) mark a compaction timestamp
and also recommend a new conversation. The recommendation clears, and `lastHandoff` is
recorded, only when the committed observer `user/message` is observed: a pre-step
insertion dropped before admission leaves the recommendation intact and can be retried.
Recorded pressure belongs to the conversation that produced it; the state route hides a
previous conversation's pressure from a new conversation's panel, and the client raises
the high-pressure warning/CTA only for the current conversation's pressure or a pending
recommendation. A new conversation never shows the "new conversation" CTA.

## Persistence and failure behaviour

- State writes are debounced and atomic (`tmp` + rename). Disposal awaits an in-flight
  async write before the final synchronous flush, so an older rename cannot overwrite the
  newest snapshot. A corrupt state file is renamed aside and Project Observer starts
  empty rather than preventing the plugin from loading.
- A failed baseline leaves `baselineDone` false and is retried on the next scan/refresh.
  A failed delta keeps the previous index and observer notes so the same changes are
  retried.
- Disabling aborts the in-flight model call; stale results are checked against
  `enabled`/abort state before committing.
- Multiple triggers during an in-flight observation coalesce into one follow-up scan.
- The observer model call selects the least reasoning effort exposed by the route and
  treats `error`, `aborted`, `max-tokens`, unsupported finish kinds, and a missing
  terminal finish as failures, keeping the previous observation instead of storing
  truncated output. Route discovery retries later providers if one catalog lookup fails.
- Recent changes are stored newest-first and bounded; the panel and handoff both show
  the newest entries first.
- The prompt header caps workspace title/path and reserves the closing JSON instruction
  before flexible evidence blocks are shortened.

## UI structure

The browser module is a plain Module Loader factory using only `require('react')`:

- `ctx.sidebarRightTabs.register` declares the `project-observer` tab type with a guide
  entry; keyed `sidebar.right.pane.tab` and `.title` registrations render the body/title.
- `shell.overlay` hosts the workspace-creation opt-in prompt; it captures workspace ids
  at `phase === 'ready'` and only prompts for ids that appear later. The modal renders
  through `useDocumentPortal` so host fullscreen/floating right panels and the narrow
  drawer cannot cover it; it traps focus, restores it, closes on Escape/backdrop and
  Cmd/Ctrl+W, and bounds the enable request with a timeout.
- The panel polls the authenticated state route, refreshes on focus/visibility, aborts
  in-flight requests on unmount, and renders only theme tokens (`--dsw-alias-*`).
- Auto-open checks existing open tabs via `ctx.sidebarRight.openTabs.getSnapshot()` and
  opens the Project Observer tab at most once per session in the page lifetime. It skips
  narrow viewports (<768px) unless this is the explicit post-opt-in open, leaves sessions
  with another non-guide content tab alone, and replaces an active guide tab like a
  guide-entry click.
- The panel places next steps and key files ahead of the long understanding narrative,
  shows a "new conversation ready" banner for an armed handoff, disables Inject until a
  briefing exists, distinguishes queued from committed injection, and reports last-scan
  time and no-change scans. Optional observation fields (confidence, keyFiles,
  evidence/files) are rendered when present and degrade gracefully when absent.

## Verification status

- Host logic is covered by `test/host.test.mjs` with a fake DSH context, real temporary
  workspaces, route handlers, a prepared-call-capable scripted LLM stream (including
  least-effort selection and finish handling), a fake projection service, pressure
  transitions, pre-step injection gating, manual injection, secret/non-text read
  exclusion, prompt caps, recent-change ordering, and a reload/compaction scenario.
- Path grounding is covered directly (`resolveGroundedPath`, `parseObserverResponse`)
  and through the Host route integration tests.
- Compatibility seams are covered by `test/compat.test.mjs` (contract/package alignment,
  bridge prepared/stream fallback, finish handling, pressure fallbacks, projection
  registration error).
- Client registration is covered by `test/client.test.mjs` with a mock Module Loader and
  fake slot/sidebar services, including narrow-viewport/existing-tab auto-open rules,
  guide replacement, observation-field rendering guards, and optional-field fallback.
- `scripts/verify.mjs` checks syntax, manifest/contract/locale consistency, repository file
  completeness, credential/personal-path hygiene, and clean naming (no deprecated
  product names or stale terminology). `scripts/check-dsh-compat.mjs` was run
  successfully against DSH `0.3.0-rc.2` (12/12 seam packages present).
- This environment provides no browser control or screenshot channel. Rendered visual
  verification in light/dark themes, live authenticated route round-trips, and a live
  DeepSeek/provider auxiliary call remain to be smoke-tested in a connected DSH browser;
  see `docs/COMPATIBILITY.md` and the delivery report for the exact limits.

## Known timing boundary

Auto-handoff uses the most recent completed observation. A turn-end scan is debounced
(default 2.5 s) and model latency follows; if a new conversation is started immediately
after a turn, the handoff may miss that turn's file changes. The new conversation can
still refresh the observer from its panel and inject again. This is documented as a
limitation rather than blocking the first message on an observation call.
