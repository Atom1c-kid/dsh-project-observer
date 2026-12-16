# Project Observer — design notes

## Problem and split of responsibilities

Long agent conversations lose working context when the window fills up. Re-opening a
conversation normally means re-reading the repository and rebuilding an understanding
that already existed. Project Observer moves that understanding into a separate context:

- **Host engine** (`index.js`, `src/*`): watches project artifacts, maintains durable
  local memory, calls an auxiliary model with only artifact evidence and its own previous
  notes, measures numeric context pressure, validates cited file paths, handles targeted
  natural-language snapshot revisions, layers local user snapshot overrides over the model
  output, filters observation by conversation scope, and hands a snapshot to a new
  conversation's first step when a pressure/compaction recommendation is armed.
- **Browser half** (`client.js`): a simplified, outcome-first right-sidebar panel for the
  visual project picture (overall judgment, what has been made, what will be seen
  next, things to watch), a visible **观测对话范围 / Observed conversations** section, a
  bottom collapsible professional layer (`模型建议 / Model suggestions`), a bottom
  **观测信息与隐私 / Details & privacy** collapsible, single-button inline natural-language
  revision (one footer **改这里 / Fix this** toggle → pick mode **选这里 / Pick this** →
  tell the observer in your own words), a one-time workspace-creation opt-in prompt, a
  guide entry, and guarded automatic panel opening.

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
- **`src/snapshot.js`** is a dependency-free pure module for the editable snapshot
  layer: editable-field constants and limits (including `modelAdvice`), snapshot
  normalization, override merge (`effective = base + overrides`), three-way per-field
  override computation, re-grounding/pruning against the artifact index, and edit-view
  metadata. Revision target/instruction validation, prompt construction, response
  parsing, and value normalization for the targeted route live in `src/revision.js`,
  reusing the same normalizers and path grounding; `src/prompt.js` owns the visual,
  outcome-oriented observation prompt and handoff labels in `src/handoff.js`.
- **`client.js`** guards optional DSH UI capabilities (`uiWorkspace`,
  `useDocumentPortal`, `useSessions`, sidebar tab/close APIs, `openTabs.getSnapshot`,
  `active`) and uses only `require('react')`; the outcome-first layout, visible scope
  section, single-button pick mode, inline composer, and bottom collapsibles live
  entirely in this module.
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
observer base ◀──JSON parse── observer model (separate context)
      │                            ▲
      │                            └── system prompt + previous effective notes + artifact evidence
      │
      ├── + snapshotOverrides (revisions / direct API writes) ──▶ effective snapshot (view, prompts, handoff)
      │        ▲
      │        ├── POST /api/project-observer.revise ──▶ one small revision model call
      │        │        (selected spot value + user's words + header + path index only)
      │        │        └─ judgment/outcome target? ──▶ one small best-effort metric recompute call
      │        │             (updated 总体判断/outcomes/risks + current metrics + user's words; base metrics)
      │        └── POST /api/project-observer.snapshot (reset, or direct full-snapshot API; no model call)
      │
      ├──▶ GET /api/project-observer.state ──▶ right-sidebar panel (polling)
      │        ├── main view: visual outcomes (总体判断 / already made / next / watch) + 观测对话范围
      │        ├── bottom collapsibles: 模型建议 (modelAdvice, keyFiles, handoff, recent) + 观测信息与隐私
      │        └── POST /api/project-observer.scope ◀── excluded conversation ids
      │
      └──▶ new conversation first step (agent/pre-step, scope-gated)
                 │
                 └── insert snapshot message after the claimed user message
```

The panel keeps the main view intuitive and hides file/evidence chips there; the
professional layer (`modelAdvice`, key files, handoff, recent changes) lives in the
bottom `模型建议 / Model suggestions` collapsible and in handoff snapshots. Revision is
reached through one footer **改这里 / Fix this** toggle that enters pick mode (**选这里 /
Pick this** per editable spot) and then opens an inline composer at the selected spot;
no separate revision screen, selectors, or preview block are involved. Observed
conversations are a first-class visible section, not hidden in a collapsible.

Triggers for scanning/observation:

1. Enabling Project Observer for a workspace (baseline or catch-up delta).
2. A top-level session `turn/end` (debounced) or `workspace/changes` event.
3. The periodic scan interval (no model call unless artifacts changed).
4. Manual refresh from the panel.

Events from conversations excluded by the observed-conversation scope do not trigger
items 2 or baseline catch-up; scheduling, pressure, compaction, and automatic handoff
ignore them. The observer's own committed handoff message event is still recorded for
injection bookkeeping, and manual injection remains allowed for excluded conversations.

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
`keyFiles` (with `why`), `risks`, `handoff`, `changeSummary`, and `modelAdvice` (with
`files` paths). The Host normalizes the object before storing or displaying it. In 1.2
the wire keys are unchanged, but the presentation splits into two layers:

- **Visual main picture.** `understanding` is presented as **总体判断 / Overall
  judgment**: plain language about what has already been made (concrete), where the
  observer thinks it stands and why, and what is uncertain; `phase` uses plain stage
  labels (构思与需求 / 主要内容制作 / 收尾打磨 / 交付发布 / 维护; en: concept and
  requirements / main content production / finishing and polish / delivery and
  release / maintenance); `progress` and `confidence` stay restrained estimates
  ("how sure the observer is"); `milestones` are user-visible **completed outcomes**
  ("an opening animation you can already play"); `nextSteps` are the **not-yet-made
  outcomes, visualized** — what the user will see, click, watch, or receive once they
  exist; `risks` are plain gaps users can understand; `changeSummary` is one plain
  sentence. Main user-facing fields avoid code-level detail, file deep dives, and
  implementation task lists.
- **Metrics are observer-owned.** `progress`, `phase`, and `confidence` are inferred
  judgments, read-only in the panel (no 改这里) and shown with a small hint that they
  are recalculated automatically after snapshot corrections; context pressure is never
  editable. The plugin continuously infers them: after the user corrects the overall
  judgment/outcomes/risks, the Host re-derives them and writes them to the observer
  base (see "Built-in metric recompute" below), and later observations keep updating
  them from artifacts.
- **Professional layer.** `modelAdvice` is the technical/professional layer for the model
  or next agent: concrete implementation guidance, technical risks, where to inspect, and
  technical follow-ups (`{ title, detail, files }`, max 6). `keyFiles` and `handoff` also
  live in the bottom professional area; ordinary users can skip it.

Labels: `understanding` is presented as **总体判断 / Overall judgment**; `nextSteps`
as **接下来会看到什么 / What you'll see next** (never the earlier professional-heavy
wording); `milestones` as **已经做出来的 / Already made**; `risks` as **还需要留意 /
Things to watch**; `confidence` as plain "how sure the observer is" wording (panel:
观测者有多确定 / How sure the observer is; handoff and previous notes: 观测者的把握 /
How sure the observer is); and `modelAdvice` as **模型建议 / Model suggestions**.
The visible scope section is **观测对话范围 / Observed conversations**; the bottom
settings collapsible is **观测信息与隐私 / Details & privacy**; the pick-mode action is
**选这里 / Pick this** (accessible names stay `改这里：…` / `Fix this: …`); the pick-mode
footer toggle becomes **取消 / Cancel**. Evidence/file paths stay grounded in the JSON
but are hidden from the main view; they appear only in the bottom 模型建议 collapsible
and in handoff.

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
   still points to real files. Milestone evidence, next-step files, and `modelAdvice`
   files are validated by the same resolver.

This makes file locations trustworthy even when the model hallucinates a path: invalid
citations never reach the panel, state, or handoff. Narrative text (`understanding`,
`handoff`) is still model prose and should be read as inferred, not verified fact.

## Inline natural-language revision and override layer

The observer's reading is useful but not infallible. After user feedback, the panel
replaced both the full edit form and the intermediate card-based iteration with
**single-entry inline natural-language revision**: the normal view has one footer
**改这里 / Fix this** toggle (enabled + baseline only). Clicking it enters pick mode,
where editable spots reveal **选这里 / Pick this**; picking one opens a composer right at
that spot. Edit affordances are intentionally limited — 总体判断, 已经做出来的, 接下来会看到
什么, 还需要留意, and 模型建议 sections/items, plus low-clutter section-level actions for
the bottom technical items; metrics, pressure, scope, details, privacy, and status have
none. The user says in their own words what is wrong (for example "进度大概一半，不是
90%" or "这条应该写成：做出一个能播放的 30 秒短片"), and only that location is revised.
`POST api/project-observer.revise` handles this with one small auxiliary model call;
when the target is a judgment/outcome field, a second small best-effort call re-derives
the observer-inferred metrics (see "Built-in metric recompute" below). Revisions are
stored as a thin override layer rather than as rewrites of observer memory.

**Picker and focus flow.** Pick mode sets `data-po-selecting="true"` on the panel root.
A pick hint bar (`role="status"`) near the top shows `revisionPickModeHint` (`点一下要改的
内容（板块或某一条），然后用你自己的话告诉观测者怎么改。` / `Click the section or item
you want to fix, then tell the observer in your own words.`) with a Cancel action; the
footer toggle becomes **取消 / Cancel** (`aria-pressed="true"`), the header enable switch
locks, and the first pick action receives focus. Pick actions are `display: none` by
default and shown (`inline-flex`) only under `[data-po-selecting='true']`; their visible
label is `选这里 / Pick this`, while accessible names keep naming the location
(`改这里：{field}` / `改这里：{field} · 第 {index} 项`; en `Fix this: {field}` / `Fix this:
{field} · Item {index}`). Picking a spot exits pick mode, focuses the composer textarea,
and opens the inline composer at that spot. Escape or either Cancel leaves pick mode and
returns focus to the footer trigger; after cancel/close or success, focus returns to that
footer trigger (the pick button unmounted while the composer is open). While a composer
is open, pressing the footer 改这里 toggle closes it and enters pick mode, so another
spot can be picked with a fresh draft. If observation availability disappears (observer
disabled or baseline lost), pick mode ends automatically.

- **Base vs. effective.** `record.observerBase` is the latest model observation (or the
  synthetic empty-workspace baseline). `snapshotOverrides` holds only the editable fields
  the user revised (or wrote through the direct API), and `record.observer` is always the
  effective snapshot (`{ ...base, ...overrides }`). Existing code paths that read
  `record.observer` — the state view, previous notes in prompts, briefing detection, and
  handoff — keep working on the effective snapshot. A `null` `progress`/`confidence`
  override is meaningful and replaces the base value.
- **Editable fields and revision granularity.** Canonical order (11 fields):
  `understanding`, `phase`, `progress`, `confidence`, `milestones`, `nextSteps`,
  `keyFiles`, `risks`, `handoff`, `changeSummary`, `modelAdvice`, with the same
  normalization/limits as the model observation (see `CONTRACT.md` for the exact table).
  `target.field` selects one field; optional `target.index` selects one item of
  `milestones`, `nextSteps`, `keyFiles`, `risks`, or `modelAdvice`. An item revision
  replaces that item inside the fresh effective list and stores a **whole-field
  override**, so the whole list stays fixed against later automatic observations until it
  is revised again or reset to the observer version. `src/snapshot.js` owns normalization,
  merge, three-way override computation, re-grounding, edit-view metadata, and the
  `modelAdvice` normalizers.
- **Small, isolated revision model call.** The route makes one short auxiliary request on
  the existing route-selection/streaming path. Its input is limited to: a short system
  prompt to revise one location and return only `{ "value": … }`; the selected location
  name and item index; the current value of that location only; the user's natural-language
  instruction (≤600 characters); the bounded workspace title/path; and — only for
  path-bearing targets (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded
  relative-path index (about 150 paths / 3000 characters, no contents). It never contains
  file contents or excerpts, other snapshot fields (including `modelAdvice` when it is not
  the target), previous notes beyond the selected location, changed-file lists,
  chat/user/assistant/tool content, or conversation-scope metadata. Because neither the
  workspace files nor the rest of observer memory are re-read, a revision stays cheap.
- **Style rules.** Main user-facing fields keep the visual, concrete, low-technical-depth
  outcome style. When the selected target is `modelAdvice`, the revision prompt keeps the
  technical/professional layer — concrete implementation guidance, technical risks, what
  to inspect — while staying plain and actionable, and includes the path index.
- **Instruction handling.** `instruction` is required, trimmed, non-empty, and ≤600
  characters. It is the user's own words sent to the selected model route in the revision
  request and is **not** stored in observer state; only the resulting override value is
  stored locally. Panel copy warns users not to include sensitive information.
- **Parsing, validation, and atomicity.** The model output must be a JSON object with an
  own `value` key (otherwise `revision-failed`). The value is normalized/validated for the
  target field's shape, enum, range, and list limits (`invalid-snapshot`) and every cited
  path is grounded against the existing artifact index (`invalid-paths`). For an item
  target, the item is normalized (unwrapping a one-element array if needed) and replaces
  the item at `index` in the fresh current effective array at apply time; if the index no
  longer exists, `invalid-target`. Invalid targets, instructions, or model output leave
  state unchanged. Before a baseline exists the route returns `no-observation-yet`.
  Revision never scans the workspace, never reads file content, and never changes
  `lastObservedAt`, `observationCount`, or the artifact index.
- **Apply, persistence, and drift.** The new whole-field value becomes the override for
  that field when it differs from the current base field, and removes the override when
  it deep-equals the base; other override fields are untouched. The effective snapshot is
  recomputed, `snapshotEditedAt` changes only when the overrides object actually changes,
  and the usual pruning/re-grounding runs. Reset sets overrides to `{}` and
  `snapshotEditedAt` to `null`; it touches only the override layer — a pending handoff
  recommendation (`handoffRecommended` / `handoffRecommendedFromSessionId`), recorded
  pressure, scan state, and conversation scope are unchanged. State serializes
  `observer: record.observerBase` so older readers still see observer output, alongside
  `snapshotOverrides` and `snapshotEditedAt`; on load, missing fields default safely
  (`modelAdvice` defaults to `[]`) and the effective snapshot is recomputed.
- **Re-grounding.** After each committed observation (and on load when the persisted
  artifact index is non-empty), override paths are revalidated against the new index.
  Paths that no longer exist are dropped; a path-bearing override field that loses all
  its paths while the fresh base is non-empty is dropped so the new observation shows (a
  deliberately empty override with no removed paths is kept). This applies to `keyFiles`,
  `milestones`, `nextSteps`, and `modelAdvice`. Any override that now equals the base is
  removed, and empty overrides clear `snapshotEditedAt`.
- **Direct full-snapshot API.** `POST api/project-observer.snapshot` remains for reset and
  for direct API writes of a complete editable snapshot (including `modelAdvice`, with
  optional `original` for a three-way per-field merge). It validates shapes and paths
  against the existing index with no model call, scan, or file read. The panel never calls
  a full-snapshot save; it uses `revise` for edits and sends `{ "reset": true }` to
  `snapshot` only for **还原观测者版本 / Reset to observer version**.
- **Trust and disclosure.** Revised fields are user intent, not verified fact. They are
  validated for shape and path grounding only; the panel, later prompts, and handoffs use
  them verbatim. Keeping them as an overlay preserves the distinction between what the
  observer inferred (base) and what the user asserted (override). A revision sends the
  user's words and the selected spot's content (plus the path index for path-bearing
  targets) to the selected model route, and the resulting override enters later observer
  prompts and handoff snapshots. The inline composer, manual-edit indicator, and privacy
  copy disclose this and warn against pasting sensitive information.

### Built-in metric recompute

`progress`, `phase`, and `confidence` are judgments owned by the observer, not user
edits: they are read-only in the panel, and context pressure is never editable. The
plugin still has to keep its own inference current when the user corrects the snapshot:

- **Trigger.** After a successful revision of `understanding`, `milestones`, `nextSteps`,
  or `risks` (section or item), the Host runs one small isolated inference step to
  re-derive `progress`, `phase`, and `confidence` from the updated effective snapshot —
  especially the user's revised 总体判断 / Overall judgment and their own wording — and
  returns the recalculated values in the same StateView. Revisions of `modelAdvice`,
  `keyFiles`, `handoff`, or `changeSummary`, revisions of `progress`/`phase`/
  `confidence` themselves, and direct full-snapshot saves do not trigger it. It is a
  second small auxiliary model request on top of the revision call; it adds no new
  route, field, or configuration key (Wire stays `2`).
- **Bounded input.** Only the bounded workspace title/path header; the effective
  snapshot's user-facing judgment/outcome fields (总体判断, completed outcome
  titles/statuses, upcoming outcome titles, risks); the current
  `progress`/`phase`/`confidence`; and the latest user instruction. No file contents or
  excerpts, no artifact path index, no chat/user/assistant/tool content, no
  conversation-scope metadata, and no other observer memory.
- **Output and tolerance.** JSON `{ "progress": 0-100 int | null, "phase": short plain
  label, "confidence": "high" | "medium" | "low" | null }`; numeric progress strings,
  confidence synonyms, missing fields (keep current), and range clamping are handled
  tolerantly; unusable output is ignored.
- **Base application and override clearing.** Recalculated values are written to the
  observer **base** (`observerBase.progress/phase/confidence`) and any stale overrides
  for those three fields are removed, so the effective snapshot shows the recalculated
  values, `snapshotEdit.fields` does not gain metrics, and future automatic observations
  keep updating them. No persistent metric overrides are created; the target revision
  and all other overrides stay untouched. The recompute re-reads fresh state after
  its await, so an observation committing meanwhile keeps its new base fields,
  recomputed metrics win for the three metrics, and override pruning still applies.
- **Best-effort.** If the recompute call fails or returns unusable output, a warning is
  logged and the successful revision still returns 200/StateView with metrics unchanged;
  the user's edit is never discarded.
- **Continuous inference.** Because the metrics live in the observer base and are
  re-derived after corrections, the plugin keeps inferring project progress on its own;
  user language about the overall judgment/outcomes feeds in through the
  manual-corrections principle.
- **Prompt.** The recompute prompt explains it is updating the observer's
  overall-progress inference after a user correction, uses the user's language, keeps
  plain phase labels and restrained estimates, and makes no file-inspection claims.

## Observed conversation scope

Not every conversation under a workspace should drive observation. Project Observer lets
the user exclude conversations from scope:

- **State.** `excludedSessionIds` is persisted per workspace (default `[]`); unknown or
  newly created sessions are included by default. `isSessionObserved(record, sessionId)`
  is simply `!excludedSessionIds.includes(sessionId)`. `POST
  api/project-observer.scope` replaces the list wholesale (validated, deduplicated), works
  even while the observer is disabled, persists, and returns the StateView; it never
  calls the model or triggers a scan.
- **Metadata only.** `observer.scope.conversations` lists workspace conversations from
  `workspace.sessionIds`, optional `workspace.getSessionHeaders()`, the requested session,
  and excluded IDs not otherwise listed (so stale exclusions can be re-included). Each
  entry carries only `sessionId`, `createdAt`, `origin` (validated to
  `side|subagent|rewind|null`), and `isSeeded`, in workspace order then extras, capped at
  300. The Host never sends titles or message content. The browser may enrich rows with
  titles from DSH's standard session list (`useSessions`) when that optional slot prop is
  available; those titles are display-only and never enter observer state or prompts.
- **Event and pre-step filtering.** `handleSessionEvent` ignores `turn/end`,
  `workspace/changes`, and `compaction/*` from excluded sessions entirely (no scan
  scheduling, no pressure update, no compaction/recommendation, no `lastSessionId`
  update). `handlePreStep` schedules no automatic handoff and no baseline catch-up scan
  for an excluded session. The observer's own committed handoff message event is still
  recorded, because it may be the result of an explicit manual injection.
- **Origin sessions are always ineligible.** `handleSessionEvent` and `handlePreStep` skip
  any session with `header.origin` (`side`, `subagent`, `rewind`) before scope filtering.
  Such conversations never trigger scans, pressure, recommendations, or automatic
  handoff regardless of their scope switch; they still appear in
  `observer.scope.conversations` with origin metadata, and the panel marks them
  ineligible (origin badge, ineligible label/hint; the switch only records the
  exclusion list).
- **List-scoped and one-shot.** The panel's **Only this conversation** shortcut excludes
  the other conversations currently listed; it is a full-list replacement, so
  conversations created later remain included by default. Excluding a conversation
  removes only that conversation's own events and automatic handoff: periodic scans,
  manual refresh, and other in-scope conversations still update the shared workspace
  snapshot.
- **Manual injection still works.** `injectNow` remains available for any live session in
  the workspace, including excluded or origin-ineligible ones; the panel explains this.
- **Scope-aware handoff state.** Arming a recommendation from an observed session stores
  `handoffRecommendedFromSessionId`. `observer.handoffRecommended` reports a
  recommendation only when its source session is `null` or in scope, and
  pressure-driven high-pressure gating counts recorded pressure only when its
  `sessionId` is `null` or in scope. The source is re-evaluated on scope changes, so
  excluding the arming conversation disables automatic handoff and re-including restores
  it. `observer.session.scopeIncluded` reports whether the requested session is
  observed; a session-scoped view still reports that session's own recorded pressure.
- **Why scope, not content.** Scope is about which conversations' *events* may schedule
  observation and arm a handoff. It never reads or filters message content, and excluding
  a conversation does not expose anything — it only reduces which conversations drive
  the observer.

## Manual corrections in handoff and prompts

- **Handoff.** `buildHandoffMessage` receives the effective snapshot. When
  `snapshotOverrides` has fields, it adds one meta line outside the flexible understanding
  section: `手动修订：快照中有 N 项由用户手动修订，优先于观测者推断。` (zh) /
  `Manual edits: N snapshot field(s) were edited by the user and take precedence over
  observer inference.` (en). Handoff section labels follow the visual wording: overall
  judgment under `总体判断 / Overall judgment`, phase/progress/confidence and
  `已经做出来的：` inside `阶段与完成度估计`, next outcomes under `接下来会看到什么 / What
  you'll see next`, professional depth under `模型建议 / Model suggestions` (after next
  outcomes and before key files), then key files, risks, and recent changes. The closing
  instruction refers to `接下来会看到什么` and `模型建议` (en: "What you'll see next" and
  "Model suggestions"). The body remains capped at 5000 characters.
- **Observer prompt.** Previous notes are the effective snapshot, so manual corrections
  feed forward into later observations. `buildSystemPrompt` adds one operating principle
  in both languages: respect manual corrections in previous notes (treat them as user
  intent unless artifact evidence clearly contradicts them; do not silently revert them).
  The prompt asks for visual, concrete, low-technical-depth language in the main fields:
  `understanding` is the 总体判断 / Overall judgment; `nextSteps` describes not-yet-made
  outcomes the user will see, click, watch, or receive; milestones are completed
  outcomes; the narrative separates what has been made, what the observer infers, and
  what is uncertain; `modelAdvice` carries the technical/professional layer. The JSON keys
  stay unchanged, and previous-notes labels use the same terminology (`此前的总体判断` /
  `Previous overall judgment`, `已经做出来的` / `Already made`, `此前设想接下来会出现的
  成果` / `Previous upcoming outcomes`, `还需要留意` / `Things to watch`, `此前的模型建议` /
  `Previous model suggestions`, `观测者的把握` / `How sure the observer is`).
- **Revision prompt.** The targeted-revision system prompt instructs the model to change
  only the selected location, return only `{ "value": … }`, and keep the same visual,
  outcome-oriented style for main fields; when the selected location is `modelAdvice`, it
  keeps the technical/professional layer and includes the path index. It receives only the
  selected location's current value, the user's own words, a bounded header, and — for
  path-bearing targets (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded
  path index; `modelAdvice` values never leak into non-target revision prompts. For the
  four judgment/outcome targets, a separate recompute prompt then updates the observer's
  overall-progress inference from the updated user-facing snapshot and the user's words.
- **Boundary.** Manual/revised fields are user-authored/model-returned text, not chat
  content: they are sent to the configured model route as part of previous notes and
  handoffs, exactly like model observations. Revision instructions are user-authored text
  sent only in the revision request and are not stored in observer state. For
  judgment/outcome corrections, the recompute request receives only the updated 总体判断 /
  outcomes / risks, current metrics, workspace header, and the user's instruction — never
  file contents, a path index, chat, or scope metadata. No user prompt or chat message is
  read to build any of these.

## Privacy boundary

- No user message text, assistant text, tool output, attachment, or session log is sent
  to the observer model. The prompt builder receives only workspace artifacts and
  Project Observer's own previous state.
- Revised snapshot fields (including revised `modelAdvice`) are
  user-authored/model-returned text stored locally as overrides after validation and path
  grounding; they are not read from any conversation. They enter later observer prompts as
  previous notes and handoff snapshots when present, and reset clears them. File paths
  from `keyFiles`, `milestones`, `nextSteps`, and `modelAdvice` stay grounded in state and
  handoff even though the main panel view hides file/evidence chips.
- A revision request receives only the selected location's current value, the user's own
  words (≤600 characters), a bounded workspace header, and — for path-bearing targets
  (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path index.
  It never includes file contents or excerpts, other snapshot fields (including
  `modelAdvice` when it is not the target), previous notes beyond the selected location,
  changed-file lists, chat/tool content, or conversation-scope metadata. Instructions are
  not stored in observer state; the resulting override is.
- A metric-recompute request (only after judgment/outcome corrections) receives only the
  bounded workspace header, the effective snapshot's user-facing judgment/outcome fields
  (总体判断, completed outcome titles/statuses, upcoming outcome titles, risks), the
  current `progress`/`phase`/`confidence`, and the latest user instruction. It never
  includes file contents or excerpts, the artifact path index, chat/tool content,
  conversation-scope metadata, or other observer memory. Recalculated metrics are written
  to the observer base (not as overrides).
- Conversation scope metadata (session IDs, timestamps, validated origin, seeded flag,
  exclusion list) is used only to decide which conversations may schedule observation,
  update pressure, or receive automatic handoff. Message content is never read for
  scope. Conversation titles shown in the scope list come from DSH's session list in the
  browser and are never stored in observer state or sent to the observer model.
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
  contains artifact metadata/notes, snapshot overrides (including `modelAdvice`), and edit
  metadata, conversation scope metadata, and handoff history, never user message text or
  revision instructions. There is no telemetry and no direct network request; the only
  outbound data is the auxiliary observation, revision, and metric-recompute model
  requests routed through DSH.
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
   recorded pressure from the previous conversation at/above `pressureThreshold`), and
   the new conversation is in the observed-conversation scope. Excluded sessions get no
   automatic handoff; the panel can still inject manually.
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

Manual injection is allowed for any live session in the workspace, including
conversations excluded from the observed scope. The committed observer message event is
still recorded for excluded sessions so `injectionPending`/`handoffInjected` bookkeeping
stays accurate.

### Handoff content

`src/handoff.js` builds a bounded snapshot (≤5000 characters) with sections in order:
`交接摘要 / Handoff summary` (handoff), `总体判断 / Overall judgment` (narrative; the
section that yields first under the cap), `阶段与完成度估计 / Phase and progress estimate`
(`当前阶段 / Current phase`, `推测完成度 / Estimated progress`, `观测者的把握 / How sure
the observer is`, and `已经做出来的： / Already made:` with status-tagged completed
outcomes and evidence), `接下来会看到什么 / What you'll see next` (not-yet-made outcomes,
numbered, with plain reasons and related files), `模型建议 / Model suggestions` (when
`modelAdvice` is non-empty; `- title — detail (files: …)`, placed after next outcomes and
before key files), `关键文件（优先核对） / Key files (verify first)`, `风险与待确认 / Risks
and open items`, and `最近产物变化 / Recently observed artifact changes` (change summary
+ recent changes). Wording follows the visual,
outcome-oriented style, and the closing instruction refers to `接下来会看到什么` and
`模型建议`. The framing states that it is an inferred project-state handoff from an
independent observer, not a user instruction, and that it supersedes earlier snapshots.
When over the cap, the understanding narrative is shortened first so framing, phase and
outcome lines, next outcomes, model suggestions, and key files are prioritized; the body
is then hard-capped at 5000 characters. In extreme cases (for example many long indexed
paths) the hard cap trims the tail, so the closing instruction and other tail content are
preserved only when the remaining content fits. The builder receives the effective
snapshot; when `snapshotOverrides` has fields it adds a single manual-edit meta line
(zh/en) noting that N fields were manually edited and take precedence over observer
inference, still within the 5000-character ceiling.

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
recommendation. A new conversation never shows the "new conversation" CTA. Pressure and
recommendations are also scope-aware: a recommendation armed by an excluded session does
not report as active (its source session is stored in
`handoffRecommendedFromSessionId`), and recorded pressure counts for gating only when its
session is in scope or source-less. Excluded sessions ignore `turn/end`,
`workspace/changes`, and `compaction/*`, so they never set pressure or arm a
recommendation in the first place. A snapshot reset (`reset: true`) clears only the
override layer; it does not clear a pending recommendation or its source session.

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
- Observer-inferred metrics (`progress`, `phase`, `confidence`) live in the observer base.
  The panel never writes metric overrides; a judgment/outcome recompute writes recalculated
  values to `observerBase` and clears any stale metric overrides (including older stored
  ones).
- Persisted per-workspace fields added in 1.2.0: `snapshotOverrides` (only overridden
  editable snapshot fields, including `modelAdvice` when overridden), `snapshotEditedAt`
  (last override change, `null` when no overrides), `excludedSessionIds` (default `[]`),
  and `handoffRecommendedFromSessionId` (arming conversation, `null` for source-less
  recommendations). On load, missing fields default safely (`{}`, `null`, `[]`, `null`; a
  missing `modelAdvice` defaults to `[]`, covering older 1.0 state); the effective snapshot
  is recomputed from the persisted observer base and overrides, then overrides are pruned
  against the persisted artifact index when it is non-empty. Revising or resetting persists
  state and updates `updatedAt` without touching observation counters or the index.
  Revision instructions are not persisted; only the resulting overrides and
  `snapshotEditedAt` are.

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
- **Simplified, outcome-first layout.** The panel keeps fewer always-visible blocks and
  groups technical/settings content at the bottom:
  1. Header (workspace title/path, status pill, enable switch) and — when the current
     conversation is excluded — an optional compact excluded-current notice (warning +
     inline error + re-include) near the top, independent of the bottom disclosures.
  2. In pick mode, a pick hint bar (`role="status"`) near the top with
     `revisionPickModeHint` and Cancel; otherwise the normal status notice and top
     "new conversation ready" banner (when `autoHandoffReady`).
  3. Overview card with **read-only** observer-inferred stats — **大概做到哪了 / How far
     along**, **现在在哪个阶段 / Current stage**, **观测者有多确定 / How sure the observer
     is** — with **no 改这里 actions**, plus a small plain hint that they are inferred by
     the observer and recalculated automatically when the user corrects the snapshot. A
     context-pressure row (also read-only/never editable) appears only when pressure data
     exists and the current conversation is not excluded; last observed/last scanned/
     no-change/run-error hints stay in the card. A high-pressure banner and the
     "new conversation ready" banner keep their existing gating.
  4. Compact manual-edit indicator when `observer.snapshotEdit.edited` is true: count,
     formatted time, and two-step-confirmed **还原观测者版本 / Reset to observer version**
     (snapshot reset route), plus the local-storage/model-route warning. Overridden spots
     show a subtle marker (`已按你的话改过` / `Changed as you asked`); older stored metric
     overrides still count as manual edits and show the marker, but have no pick action
     and are cleared by a later judgment/outcome recompute. When `canRevise &&
     !baselineEmpty` and not picking, a one-line hint (`revisionHint`: `哪里不对？点「改
     这里」，再点一下觉得不对的内容，然后用你自己的话告诉观测者怎么改。` / `Something
     off? Choose “Fix this”, click the content that looks wrong, then tell the observer in
     your own words.`) sits after the indicator.
  5. Empty-baseline card, or main user-facing sections in order: **总体判断 / Overall
     judgment** (understanding, safe Markdown + subtle disclaimer), **已经做出来的 /
     Already made** (milestones as outcome rows with status pills), **接下来会看到什么 /
     What you'll see next** (nextSteps as the visual emphasis: numbered cards with
     concrete outcomes and short plain reasons), **还需要留意 / Things to watch** (risks).
     File/evidence chips (`milestones[].evidence`, `nextSteps[].files`, recent-change
     paths, key-file paths, `modelAdvice[].files`) are hidden here.
  6. **观测对话范围 / Observed conversations** — a first-class visible section after
     还需要留意 and before the bottom disclosures (also visible for an empty baseline;
     hidden only when the Host sends no `observer.scope`). It is not a collapsible: the
     scope summary, switches, quick actions, inline excluded hint/re-include, and inline
     errors are always rendered in this section; no scope header meta is used.
  7. Bottom collapsibles (default collapsed; controlled buttons with
     `aria-expanded`/`aria-controls`), in order: **观测信息与隐私 / Details & privacy**
     (observer details — model, observations, artifacts, narrative language — plus the
     privacy note; scope is not duplicated here) and, as the **last section**, **模型建议 /
     Model suggestions** — microcopy that this is technical detail for the model or next
     person and ordinary users can skip it; `modelAdvice` items (title, detail, files
     chips), key files (path + why), handoff summary + injection state, and recent
     changes + `changeSummary`; key files, handoff, and change summary use low-clutter
     section-level pick actions only.
  8. Footer (enabled state only; absent in loading/error/no-workspace/unavailable/disabled
     states): optional primary **新开对话继续推进 / Continue in a new conversation** block
     under the existing gating; then a row with **立即观测 / Observe now**, **注入当前对话 /
     Inject into conversation**, and — only when `canRevise && !baselineEmpty` — the single
     **改这里 / Fix this** toggle. While picking, that toggle reads **取消 / Cancel**
     (`aria-pressed="true"`, tooltip `revisionPickModeHint`); while a composer is open it
     closes the composer and enters pick mode. There is no full-form editor and no old
     prompt-revision footer button.
- **Inline natural-language revision.** Pick mode (entered from the footer toggle) reveals a
  small **选这里 / Pick this** action on each editable spot: **总体判断**, **已经做出来的**
  (section and items), **接下来会看到什么** (section and items), **还需要留意** (section
  and items), and **模型建议** (section and items); plus low-clutter section-level actions
  for key files, handoff, and change summary. There are no pick/edit actions on metrics,
  pressure, scope (which keeps its inclusion switches), details, privacy, or status.
  Accessible names keep naming the location (e.g. `改这里：接下来会看到什么 · 第 2 项` /
  `改这里：总体判断`; en `Fix this: What you'll see next · Item 2` / `Fix this: Overall
  judgment`), while the visible pick label is `选这里 / Pick this`. Picking opens a
  composer right at that spot — one at a time, not a dialog/card, with no
  location/scope selectors and no preview block: title naming the spot, a plain label
  ("哪里不对？用你自己的话告诉观测者" / "What's off? Tell the observer in your own
  words"), a `maxLength = 600` textarea with natural examples and a counter, a privacy
  hint (only this spot changes; files and observer memory are not re-read; your words +
  this spot's content (+ the current file list when relevant) go to the selected model
  route, so do not include sensitive information), a list-item hint (fixing one item fixes
  the whole list until re-revised or reset), **就按这个改 / Apply**, and **取消 / Cancel**.
  Local validation blocks empty, over-long, or stale targets; in-flight shows
  `正在按你的话改…` / `Applying your change…`; server errors render inline (`role="alert"`)
  with localized code copy + `errorDetail`, dismiss, and retained draft; success closes the
  composer, updates content in place, announces `已按你的话改好：{location}` / `Updated as
  you asked: {location}` (generic by design: recompute is best-effort and the Host
  exposes no recompute-success flag, so the panel keeps the standard notice and explains
  the automatic re-estimation in the overview and revision hints), and returns focus to
  the footer 改这里 trigger. The read-only overview metrics update automatically from the
  returned StateView. When the target is a judgment/outcome field, the Host's built-in
  recompute updates `progress`/`phase`/`confidence` in the base (clearing stale metric
  overrides) before the StateView is returned; recompute failures are best-effort and
  never discard the edit. Cancel/Escape closes and restores focus to the footer trigger;
  Escape or Cancel in pick mode leaves pick mode and returns focus there as well; the
  header enable switch is locked in pick mode and while composing, and the 模型建议
  disclosure header is locked while a composer inside it is open; polling never clobbers
  the pick bar, draft, target, or focus; a shrinking list re-checks the index on Apply;
  an unmounted composer falls back to the top error banner. If the observer becomes
  disabled or loses its baseline, the composer closes (preserving a pending error for the
  top banner) and pick mode ends. Reset lives in the manual-edit indicator, not in the
  composer; it is disabled while pick mode is active or a composer is open. The composer,
  indicator, and privacy copy disclose the model-route flow and warn against pasting
  sensitive information; the overview, overview hint, and revision hint explain the
  automatic metric re-estimation after judgment/outcome corrections. The old full-form
  editor and the earlier card/selector UI are removed.
- **`modelAdvice` rendering.** Client defensively normalizes missing/empty `modelAdvice`
  to `[]` (older StateView), skips entries without a title while preserving effective
  array indices for revision targets, and shows at most 6 items. Empty/missing
  `modelAdvice` renders an empty note (`还没有模型建议。` / `No model suggestions yet.`)
  plus a section-level pick action so the user can add suggestions; every item has an
  item-level pick action (both visible only in pick mode). `modelAdvice.files` are shown
  only inside the 模型建议 collapsible.
- **Observed conversations section.** Rendered as the first-class visible
  **观测对话范围 / Observed conversations** section after 还需要留意 and before the bottom
  disclosures (also visible for an empty baseline; hidden when the Host sends no
  `observer.scope`). It contains a bounded scrollable list with `role="switch"` toggles,
  `aria-checked`, current badge, origin badges, a summary count inside the section,
  **Include all** and **Only this conversation** quick actions, and disabled controls
  while a scope request is in flight. Rows for `side`/`subagent`/`rewind` conversations
  are marked ineligible because those conversations never auto-trigger observation or
  automatic handoff regardless of the switch (the switch only records the exclusion
  list). The copy notes that new conversations stay included by default and that **Only
  this conversation** excludes only the conversations listed now. Scope errors surface
  inline in this always-visible section while keeping the last state; because it is never
  collapsed there is no collapsed-disclosure fallback, and only an absent/unmounted scope
  section falls back to the shared top banner. Titles come from the slot's optional
  `useSessions` hook through a separate `ScopeSectionWithTitles` wrapper; without the hook
  the panel uses localized short-id labels. When `observer.session.scopeIncluded` is
  false, the top notice explains the exclusion and offers re-include, and the visible
  scope section repeats a compact excluded hint with the same re-include action;
  pressure/high-pressure banners, the new-conversation banner, and **Continue in a new
  conversation** are suppressed while manual Inject stays available; periodic scans and
  manual refresh still update the shared snapshot shown in the panel. Scope changes POST
  the full list and never call the observer model or refresh.

## Verification status

- Host logic is covered by `test/host.test.mjs` with a fake DSH context, real temporary
  workspaces, route handlers, a prepared-call-capable scripted LLM stream (including
  least-effort selection and finish handling), a fake projection service, pressure
  transitions, pre-step injection gating, manual injection, secret/non-text read
  exclusion, prompt caps, recent-change ordering, and a reload/compaction scenario. It
  also covers direct full-snapshot save persistence with no model call or counter change,
  path and field validation (atomic rejection), override persistence across a new
  observation, three-way merge, re-grounding, scope filtering (including excluded
  turn-end/compaction/workspace-change events), scope-aware recommendations,
  re-inclusion, manual injection for excluded sessions, and the handoff manual-edit meta
  line/length cap. It also covers `modelAdvice` normalization/sanitization/grounding,
  default `[]` for older state, full-save/revision/handoff/override behavior, targeted
  revision (scalar, whole-list, and item targets including `modelAdvice`), the revision
  prompt boundary (selected value + instruction + header + path index only; no file
  contents/other fields/chat/scope metadata; `modelAdvice` kept out of non-target prompts),
  atomic `invalid-target`/`invalid-paths`/`invalid-snapshot`/`revision-failed` handling,
  fresh state after concurrent observations, and the visual, outcome-oriented observation
  prompt, phase labels, previous-notes labels, handoff sections (next outcomes + model
  suggestions + key files + confidence wording), and 5000-character cap. It also covers
  the built-in metric recompute: trigger only for `understanding`/`milestones`/`nextSteps`/
  `risks`, not for `modelAdvice`/`keyFiles`/`handoff`/`changeSummary` or direct snapshot
  save; bounded recompute input (no file contents/path index/chat/scope); tolerant
  validation (`progress` numeric strings, confidence synonyms, missing fields keep
  current); base-metric application and stale metric-override clearing; best-effort
  failure still returning the successful revision; StateView recalculated values; and
  future observations continuing to update metrics.
- Path grounding is covered directly (`resolveGroundedPath`, `parseObserverResponse`)
  and through the Host route integration tests.
- Compatibility seams are covered by `test/compat.test.mjs` (contract/package alignment,
  bridge prepared/stream fallback, finish handling, pressure fallbacks, projection
  registration error, `WIRE_API_VERSION === 2`, package version `1.2.0`).
- Client behavior is covered by `test/client.test.mjs` with a mock Module Loader, fake
  slot/sidebar services, and a stateful mini-React harness: registration, locale parity,
  token allowlist/static hygiene, auto-open and opt-in rules, simplified layout, visible
  **观测对话范围 / Observed conversations** section (also on an empty baseline), bottom
  collapsibles (**观测信息与隐私** then **模型建议** last; both default collapsed), the
  single footer **改这里 / Fix this** pick mode (**选这里 / Pick this** actions visible only
  in pick mode, pick hint bar + Cancel, first-pick focus, Escape/Cancel/header lock,
  footer toggle becoming Cancel, pick opens the spot composer and exits pick mode, focus
  returns to the footer trigger, empty baseline/stale/disabled states expose no dead pick
  actions), inline revision targets limited to 总体判断/已经做出来的/接下来会看到什么/还需要留意/
  模型建议 (sections/items) plus low-clutter key-files/handoff/change-summary actions (no
  edit actions on metrics, pressure, scope, details, or status), composer target
  mapping/apply body/validation/polling isolation/Escape/switch lock/inline error +
  fallback/success status, automatic metric update after judgment/outcome revisions and
  the overview/revision re-estimate hints, `总体判断 / Overall judgment`, `观测对话范围 /
  Observed conversations`, `观测信息与隐私 / Details & privacy`, `选这里 / Pick this`, and
  other visual labels (old professional labels, old `观测范围与设置 / Scope & settings`
  label, and old card/selector UI absent), `modelAdvice` display/edit and empty fallback,
  scope R1/R2/R3 behavior with always-inline scope errors, error-copy mapping, and
  graceful behavior when `snapshotEdit`/`scope`/`modelAdvice`/`useSessions` are absent.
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
