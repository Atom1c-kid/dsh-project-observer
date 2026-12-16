# Project Observer — Host/Client contract

This file is the integration contract between the Project Observer Host plugin
(`index.js`, `src/*.js`) and the browser half (`client.js`). It is not required
at runtime.

## Identity

- Package name: `dsh-project-observer`
- Plugin row id: `project-observer`
- Right-sidebar tab kind: `project-observer`
- Right-sidebar tab implementation id / slot key: `dsh-project-observer`
- Client locale namespace: `projectObserver`
- Browser module loader id: `dsh-project-observer`
- Wire API version: `2` (`StateView.apiVersion`)
- Product display name: `Project Observer` (English) / `项目观测者（预览版）` (Chinese)

## Authenticated Host routes

Host registers exact routes on the shared `/api` channel through
`ctx.connection.fetch.register(...)` (wrapped by `src/dsh-bridge.js`), so only an
authenticated owner browser can call them. Browser calls them with same-origin
relative URLs (no leading slash), matching the installed `deliverables` package
convention:

- `GET api/project-observer.state?sessionId=<id>` (or `?workspaceId=<id>`)
- `POST api/project-observer.enable` body `{ "workspaceId": "<id>", "enabled": true }`,
  `{ "sessionId": "<id>", "enabled": true }`, or both (the panel sends both so
  the response keeps its session view)
- `POST api/project-observer.refresh` body `{ "sessionId": "<id>" }` (or `workspaceId`)
- `POST api/project-observer.inject` body `{ "sessionId": "<id>" }`
- `POST api/project-observer.snapshot` body `{ "sessionId": "<id>", "workspaceId": "<id>", "reset": false, "snapshot": { …editable fields… }, "original": { …edit-start editable fields… } }`
- `POST api/project-observer.revise` body `{ "sessionId": "<id>", "workspaceId": "<id>", "target": { "field": "nextSteps", "index": 0 }, "instruction": "…" }`
- `POST api/project-observer.scope` body `{ "sessionId": "<id>", "workspaceId": "<id>", "excludedSessionIds": ["session-…"] }`

All successful responses are JSON `{ "ok": true, ...StateView }` with
`cache-control: no-store`. Failures use an HTTP status (400/404/409/500) and
`{ "ok": false, "error": { "code": "<code>", "message": "<human message>" } }`.
Error codes worth handling: `bad-request`, `session-not-found`,
`workspace-not-found`, `observer-not-enabled`, `no-observation-yet`,
`invalid-snapshot`, `invalid-paths`, `invalid-target`, `revision-failed`,
`session-not-live`, `inject-failed`, `internal-error`. The client also maps the
reserved `refresh-rejected` and its own `timeout`/network/HTTP codes.

`enable` returns immediately after the in-memory toggle and schedules persistence
(debounced); the observation starts asynchronously, so poll `state` for progress.
`refresh` returns the current state (with `status` possibly `queued`/`scanning`);
it is accepted while busy and requests one follow-up scan. `inject` queues the
handoff in the current live agent (next step / next turn) and returns immediately;
`observer.session.injectionPending` becomes true until the context message is
committed.

`snapshot` and `scope` never call the observer model, never scan the workspace,
and never re-read file contents; both validate the request against the existing
in-memory artifact index/metadata and persist state. They are accepted whether
or not a refresh is pending, and `scope` is accepted even while the observer is
disabled. `revise` makes one small revision model call for the selected snapshot
location — plus, for the four judgment/outcome fields, one small best-effort
metric-recompute call (see below); neither scans the workspace or reads file
contents. The panel uses `revise` for edits and `snapshot` only for
`{ "reset": true }`.

### `POST api/project-observer.snapshot`

Direct full-snapshot API and reset route. The panel no longer renders a
full-form snapshot editor: it edits through `revise` and calls this route only
with `{ "reset": true }` (the **还原观测者版本 / Reset to observer version**
action). The route remains available for direct API writes of a complete
editable snapshot.

Request body:

```json
{
  "sessionId": "session-…",
  "workspaceId": "ws-…",
  "reset": false,
  "snapshot": {
    "understanding": "…",
    "phase": "…",
    "progress": 42,
    "confidence": "high",
    "milestones": [{ "title": "…", "status": "done", "evidence": ["src/a.js"] }],
    "nextSteps": [{ "title": "…", "reason": "…", "files": ["src/a.js"] }],
    "keyFiles": [{ "path": "src/a.js", "why": "…" }],
    "risks": ["…"],
    "handoff": "…",
    "changeSummary": "…",
    "modelAdvice": [{ "title": "…", "detail": "…", "files": ["src/a.js"] }]
  },
  "original": { "…": "optional edit-start editable snapshot for three-way merge" }
}
```

- `sessionId` and/or `workspaceId` resolve the target like the existing routes;
  at least one is required.
- `reset: true` clears only `snapshotOverrides` and `snapshotEditedAt` (the
  effective snapshot reverts to the latest observer base) and returns the
  StateView; `snapshot` is ignored. Reset is always allowed. It does **not**
  clear a pending handoff recommendation (`handoffRecommended` /
  `handoffRecommendedFromSessionId`), recorded pressure, scan/observation
  state, or conversation scope; those change only through their own flows or a
  committed handoff.
- Otherwise `snapshot` is required and must be a plain object. `original` is
  optional and, when present, is the complete editable snapshot captured at the
  start of a direct API edit; it drives the three-way per-field merge below.
- `snapshot` is a **full** editable snapshot: omitted fields mean empty/null/[]
  (empty string, `null` progress/confidence, empty lists).
- Success: `{ "ok": true, ...StateView }` (same shape as `refresh`).
- A save does not change `lastObservedAt`, `observationCount`, or the artifact
  index, and does not schedule a scan. It updates `updatedAt` and the persisted
  override fields.
- Errors:
  - `bad-request` (400): invalid JSON body, missing target, missing `snapshot`
    when not `reset`, or `snapshot` not a plain object.
  - `invalid-snapshot` (400): a field has the wrong type/enum/range or exceeds a
    list/character limit, or `keyFiles` repeats a path after normalization.
    `message` is a short English detail (for example
    `progress must be an integer between 0 and 100`); the client shows a
    localized prefix plus this detail.
  - `invalid-paths` (400): one or more cited paths are not in the current
    artifact index (invented, traversal, absolute, deleted, or excluded/secret
    paths). `message` is the comma-separated list of rejected raw paths (bounded
    to roughly 600 characters / the first 20). The save is atomic: no state
    changes on error.
  - `no-observation-yet` (409): a non-reset full-snapshot write before a
    baseline/artifact index exists (`baselineDone` is false). Reset is always
    allowed.
  - `session-not-found` / `workspace-not-found` as existing.

#### Editable snapshot fields and limits

Canonical field order:

`understanding`, `phase`, `progress`, `confidence`, `milestones`, `nextSteps`,
`keyFiles`, `risks`, `handoff`, `changeSummary`, `modelAdvice`.

Wire keys are unchanged. The 1.2 revamp presents the main fields in visual,
outcome-oriented language and moves professional depth to `modelAdvice`; see
[Observation output semantics and labels](#observation-output-semantics-and-labels)
for the UI/handoff label mapping.

| Field | Shape and limits |
| --- | --- |
| `understanding` | string, trimmed, ≤6000 characters (plain-language **总体判断 / Overall judgment**: what has been made, where it stands, what is uncertain) |
| `phase` | string, trimmed, ≤100 characters (plain stage label, e.g. 构思与需求 / 主要内容制作 / 收尾打磨 / 交付发布 / 维护); observer-inferred, read-only in the panel |
| `progress` | integer `0..100`, or `null` (unknown); observer-inferred, read-only in the panel |
| `confidence` | `high` \| `medium` \| `low` \| `null`; observer-inferred, read-only in the panel |
| `milestones` | array, ≤10 items of `{ title: string (non-empty, trimmed, ≤160; a user-visible completed outcome), status: "done" \| "active" \| "pending", evidence: string[] (≤4 grounded paths) }` |
| `nextSteps` | array, ≤8 items of `{ title: string (non-empty, trimmed, ≤240; a not-yet-made outcome described visually), reason: string (trimmed, ≤320; plain-language why), files: string[] (≤4 grounded paths; may be empty) }` |
| `keyFiles` | array, ≤8 items of `{ path: string (grounded, unique), why: string (trimmed, ≤160) }` |
| `risks` | string[], ≤8 items, each trimmed and ≤320 characters; empty entries dropped |
| `handoff` | string, trimmed, ≤1400 characters |
| `changeSummary` | string, trimmed, ≤500 characters (one plain sentence about what changed) |
| `modelAdvice` | array, ≤6 items of `{ title: string (non-empty, trimmed, ≤120), detail: string (trimmed, ≤600; technical/professional guidance for the model or next agent), files: string[] (≤4 grounded paths) }`; the technical/professional layer, shown only in the bottom 模型建议 section and in handoff |

**Panel editability.** The panel exposes one **改这里 / Fix this** entry in the
footer (enabled + baseline only). Clicking it enters pick mode; in pick mode each
editable spot shows **选这里 / Pick this**, and choosing one opens the inline
composer. Editable spots are `understanding` (总体判断 section),
`milestones` (已经做出来的; section and items), `nextSteps` (接下来会看到什么;
section and items), `risks` (还需要留意; section and items), and `modelAdvice`
(模型建议; section and items), plus low-clutter section-level actions for the
bottom technical items `keyFiles`, `handoff`, and `changeSummary`. The three
observer-inferred metrics (`progress`, `phase`, `confidence`), context pressure,
scope, observer details, privacy, and status have **no edit actions** in the
panel (scope keeps its own inclusion switches). `progress`/`phase`/`confidence`
remain valid StateView/direct-API fields for compatibility and `revise` may still
accept them at the API level, but the panel never targets them. They are
automatically re-inferred after the user corrects the judgment/outcome fields
(see the recompute section under `revise`).

Path grounding for `keyFiles[].path`, `milestones[].evidence`, `nextSteps[].files`,
and `modelAdvice[].files` uses the same resolver/normalization as model output
(`resolveGroundedPath`): `./x`, workspace-absolute prefixes, backslashes, unique
case-insensitive matches, and trailing `:line` are normalized to indexed relative
paths; traversal, external absolute paths, invented, deleted, or excluded/secret
paths reject the whole save. No file content is read.

#### Override layer, three-way save, and re-grounding

- Effective snapshot = `{ ...base, ...overrides }`, where `base` is the latest
  observer output (or the synthetic empty-workspace baseline) and `overrides`
  holds only fields present in `snapshotOverrides`. A `null` progress/confidence
  override is meaningful and replaces the base value.
- Overrides are normally created by `revise` (one field at a time; see below) and
  may also be written by a direct full-snapshot save here. A targeted item
  revision replaces the item inside the fresh effective list and stores a
  **whole-field override** for that list, so the whole list stays fixed against
  later automatic observations until it is revised again or reset. This applies
  to the indexable lists `milestones`, `nextSteps`, `keyFiles`, `risks`, and
  `modelAdvice`.
- On save (`computeOverrides` with `base`, `currentOverrides`, `submitted`, and
  optional `original`), for each editable field:
  - If `original` has the field and the normalized submitted field deep-equals
    `original[field]`, the user did not edit that field, so the existing
    override for it (if any) is kept unchanged.
  - Otherwise the user edited it: equal to `base[field]` removes the override;
    a different value sets the override to the submitted value.
  - When `original` is absent (older/partial client), the fallback is: equal to
    base → no override; otherwise override.
- Re-grounding runs after each new observation commits and on load when the
  persisted artifact index is non-empty: override paths are validated against
  the new index and invalid paths are dropped. For a path-bearing override field
  that loses paths and becomes empty while the fresh base is non-empty, the
  override is dropped so the new observer value shows (a user deliberately
  saving `[]` while all paths were valid keeps the empty override). Any override
  that now deep-equals the base is removed. When overrides become empty,
  `snapshotEditedAt` becomes `null`.
- `snapshotEditedAt` changes only when the overrides object actually changes;
  reset sets overrides to `{}` and `snapshotEditedAt` to `null` without
  touching the pending recommendation, pressure, scan state, or scope.
- **Metrics are observer-owned, not panel overrides.** `progress`, `phase`, and
  `confidence` are inferred by the observer; the panel never creates overrides
  for them. After a successful judgment/outcome revision, the Host runs a
  best-effort recompute that writes the recalculated values to the observer
  **base** (`observerBase.progress/phase/confidence`) and removes any stale
  overrides for those three fields (including older stored overrides), so the
  effective snapshot shows the recalculated metrics and future automatic
  observations keep updating them. `snapshotEdit.fields` therefore does not
  gain `progress`/`phase`/`confidence` from this flow. Direct API writes may
  still set metric overrides, which a later recompute clears.
- Persisted state writes `observer: record.observerBase` (the model output, so
  older readers keep seeing the observer output) alongside
  `snapshotOverrides` and `snapshotEditedAt`. On load, missing fields default to
  `{}`/`null` (and a missing `modelAdvice` defaults to `[]`, covering older 1.0
  state) and the effective snapshot is recomputed.

### `POST api/project-observer.revise`

Targeted natural-language revision — the panel's edit path. Clicking **改这里 /
Fix this** on an editable section or list item opens an inline composer where
the user says in their own words what is wrong; the panel posts this route with
`target` and `instruction`. A revision changes only one selected snapshot
location (a whole field or a single list item). `revise` makes one revision
model call and, when the target is one of the four judgment/outcome fields
(`understanding`, `milestones`, `nextSteps`, `risks`), one further small
best-effort metric-recompute call (see below).

Request body:

```json
{
  "sessionId": "session-…",
  "workspaceId": "ws-…",
  "target": { "field": "nextSteps", "index": 0 },
  "instruction": "这条应该写成：做出一个能播放的 30 秒短片"
}
```

- `sessionId` and/or `workspaceId` resolve the target like the existing routes;
  at least one is required.
- `target.field` must be one of the editable fields (`understanding`, `phase`,
  `progress`, `confidence`, `milestones`, `nextSteps`, `keyFiles`, `risks`,
  `handoff`, `changeSummary`, `modelAdvice`). The panel only targets
  `understanding`, `milestones`, `nextSteps`, `risks`, `modelAdvice`, `keyFiles`,
  `handoff`, and `changeSummary`; `progress`/`phase`/`confidence` remain
  accepted at the API level for compatibility, but the panel never exposes
  edits for them.
- `target.index` is optional. It is valid only for the array fields `milestones`,
  `nextSteps`, `keyFiles`, `risks`, and `modelAdvice`, must be a non-negative
  integer, and must index an existing item of the current **effective** field.
  Omit/`null` = revise the whole field. An index on a scalar field is
  `bad-request`; an out-of-range index (or one invalidated by a concurrent
  state change) is `invalid-target`.
- `instruction` is required: a trimmed non-empty string of at most 600
  characters. It is the user's natural-language fix request, sent to the
  selected model route in the revision request and **not** stored in observer
  state; do not include sensitive information.
- Success: `{ "ok": true, ...StateView }`, including recalculated
  `progress`/`phase`/`confidence` when a judgment/outcome recompute ran and
  succeeded. The route does not scan the workspace, schedule an observation
  (`scheduleObserve`), or read file content; `lastObservedAt`,
  `observationCount`, and `artifactIndex` are unchanged. It persists overrides,
  updates `updatedAt`, and updates `snapshotEditedAt` when the overrides object
  changes. A best-effort recompute failure does not fail the revision.

#### Revision model call boundary (token-saving, no file reads)

The revision request makes one small auxiliary model request through the existing
route selection and streaming path (for judgment/outcome targets, a separate
best-effort recompute request follows; see the recompute section below). Its input
is limited to:

- a short system prompt to revise exactly one snapshot location and return ONLY
  `{ "value": <new value> }`, including the style rules: visual, concrete
  outcome language with low technical depth for the main user-facing fields;
  when the target is `modelAdvice`, keep the technical/professional layer
  (concrete implementation guidance, technical risks, what to inspect) while
  staying plain and actionable;
- the selected location name and whether it is an item (`field`, optional
  `index`);
- the current value of the selected location only (for an item target, only
  that item; for a whole-field target, that field only), bounded like the field
  limits;
- the user's `instruction` (≤600 characters);
- a bounded relative-path index (paths only, no file contents; about 150 paths /
  3000 characters, same style as the observation path reference) **only** for
  path-bearing targets (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`);
- a bounded workspace title/path header.

It never contains other snapshot fields (including `modelAdvice` when it is not
the target), previous observer notes beyond the selected location, changed-file
lists, file excerpts or workspace file contents, user/assistant/tool chat
content, or conversation-scope metadata. For the four judgment/outcome targets,
the separate best-effort recompute request described below receives only the
updated user-facing judgment/outcome fields, current metrics, workspace header,
and the user's instruction — no file contents, no path index, no chat, and no
scope metadata.

#### Revision parsing, validation, and application

- Parse the model output as a JSON object (tolerating fences/prose via
  `extractJsonObject`) and require an own `value` key; anything else is
  `revision-failed`.
- Normalize/validate the replacement for the target field's shape, enum, range,
  and list limits (`invalid-snapshot`) and ground every cited path against the
  current artifact index (`invalid-paths`). For an item target, normalize the
  item (unwrapping a one-element array if needed) and replace the item at
  `index` in the fresh current effective array at apply time, re-checking the
  index (`invalid-target` if it is gone). For `risks` the item is a string; for
  `modelAdvice` it is a `{ title, detail, files }` object; for the other lists
  it is an object.
- Errors are atomic: nothing changes on `invalid-paths`, `invalid-snapshot`,
  `revision-failed`, or `invalid-target`.
- Apply against fresh state (an automatic observation may have committed during
  the model call): the new whole-field value becomes the override for that field
  when it differs from the base field, and removes the override for that field
  when it deep-equals the base. Other override fields are untouched. Recompute
  the effective snapshot, update `snapshotEditedAt` if overrides changed,
  prune/re-ground as usual, persist, and return the StateView.
- Because an item revision stores a whole-field override, the revised list stays
  fixed against later automatic observations until it is revised again or reset
  to the observer version.

Errors:

- `bad-request` (400): invalid JSON/body/target shape/field/instruction.
- `invalid-target` (400): index out of range for the current effective array, or
  the target became invalid because of a concurrent state change.
- `no-observation-yet` (409): revision before a baseline exists (`baselineDone`
  is false).
- `invalid-paths` (400): the replacement cites paths not in the current artifact
  index. `message` is the comma-separated list of rejected raw paths (bounded,
  same as snapshot save). Nothing changes.
- `invalid-snapshot` (400): the replacement fails the target field's
  shape/enum/range/list limits; `message` is a short English detail. Nothing
  changes.
- `revision-failed` (500): the model call failed, returned empty/unparseable
  output, or no usable `value`. Nothing changes.
- `session-not-found` / `workspace-not-found` as existing.

#### Built-in metric recompute (after judgment/outcome revisions)

`progress`, `phase`, and `confidence` are observer-inferred judgments, not user
edits. After a successful revision whose target is `understanding`,
`milestones`, `nextSteps`, or `risks`, the Host runs one small isolated
inference step to re-derive those three metrics from the updated effective
snapshot — especially the revised 总体判断 / Overall judgment and the user's own
language — and returns the recalculated values in the same StateView.

- **Trigger.** Only successful revisions of `understanding`, `milestones`,
  `nextSteps`, or `risks` (whole field or item). Revisions of `modelAdvice`,
  `keyFiles`, `handoff`, or `changeSummary`, revisions of `progress`/`phase`/
  `confidence` themselves, and direct full-snapshot saves
  (`api/project-observer.snapshot`) do **not** trigger it. The recompute is a
  second small auxiliary model request in addition to the revision request; it
  adds no new route, field, or configuration key (Wire API stays `2`).
- **Bounded input.** Only: the bounded workspace title/path header; the
  effective snapshot's user-facing judgment/outcome fields (总体判断, completed
  outcome titles/statuses, upcoming outcome titles, risks); the current
  `progress`/`phase`/`confidence`; and the latest user instruction. No file
  contents or excerpts, **no artifact path index**, no chat/user/tool content,
  no conversation-scope metadata, and no other observer memory.
- **Output.** JSON `{ "progress": 0-100 int | null, "phase": short plain label,
  "confidence": "high" | "medium" | "low" | null }`. The Host normalizes and
  validates tolerantly (numeric progress strings, confidence synonyms, missing
  fields keep the current values, range clamping); unusable output is ignored.
- **Application.** Recalculated values are written to the observer **base**
  (`observerBase.progress/phase/confidence`) and any stale overrides for those
  three fields are removed, so the effective snapshot shows the recalculated
  metrics and future automatic observations can keep updating them. No
  persistent metric overrides are created, the target revision and all other
  overrides stay untouched, and `snapshotEdit.fields` does not gain metrics
  from this flow. The recompute re-reads fresh state after its model call: an
  observation that committed meanwhile keeps its new base fields, recomputed
  metrics win for the three metrics, and override pruning still applies.
- **Best-effort.** If the recompute model call fails or returns unusable output,
  the Host logs a warning and still returns the successful revision
  (`{ "ok": true, ...StateView }`) with metrics unchanged; the user's edit is
  never discarded.
- **Continuous inference.** Because metrics live in the observer base, later
  observations continue to update them from project artifacts; user corrections
  to the overall judgment/outcomes feed in as user intent (per the manual-
  corrections principle) and are reflected in the recomputed metrics.
- **Prompt.** The recompute prompt explains that it is updating the observer's
  overall-progress inference after the user corrected the snapshot, asks to use
  the user's language, keeps plain phase labels and restrained estimates, and
  makes no file-inspection claims.

### `POST api/project-observer.scope`

Request body:

```json
{
  "sessionId": "session-…",
  "workspaceId": "ws-…",
  "excludedSessionIds": ["session-a", "session-b"]
}
```

- `excludedSessionIds` is required: an array of non-empty strings (≤128
  characters each, ≤1000 entries, deduplicated). Anything else is `bad-request`
  (400).
- Replaces the workspace's excluded list wholesale (the client sends the full
  list every time; `[]` means every conversation is in scope).
- Allowed even when the observer is disabled; persists state and returns the
  StateView. No observation, scan, or model call is triggered.
- Scope semantics: unknown/new sessions are included by default;
  `isSessionObserved(record, sessionId)` is
  `!excludedSessionIds.includes(sessionId)`. Because the route replaces the
  stored list wholesale, conversations created after a scope save stay included
  unless a later list excludes them.
  - Sessions with a `header.origin` (`side`, `subagent`, `rewind`) are outside
    automatic observation independently of the exclusion list:
    `handleSessionEvent` and `handlePreStep` skip them before scope filtering,
    so they never trigger scans, pressure, recommendations, or automatic
    handoff regardless of the switch. They are still listed in
    `scope.conversations` with their origin metadata and the panel marks them
    as ineligible; manual injection remains available for live sessions.
  - `handleSessionEvent` ignores `turn/end`, `workspace/changes`, and
    `compaction/*` from excluded sessions entirely (no scheduling, no pressure
    update, no compaction/recommendation, no `lastSessionId` update). The
    observer's own committed handoff message event is still recorded for
    excluded sessions without a session origin — it is our message, and manual
    injection may target an excluded conversation.
  - `handlePreStep` schedules no automatic handoff and no baseline catch-up scan
    for an excluded session. Automatic handoff hints and pressure-based hints
    are false for excluded sessions.
  - `injectNow` (explicit manual injection) remains allowed for any live session
    in the workspace, including excluded or ineligible ones; the panel explains
    this.
  - Excluding a conversation removes only that conversation's own events and
    automatic handoff from scope. Periodic scans, manual `refresh`, snapshot
    viewing/editing, and scans triggered by other in-scope conversations still
    work normally and update the shared workspace snapshot.
- `observer.handoffRecommended` and pressure-driven gating are scope-aware:
  `recommendationActive(record) = record.handoffRecommended && (source === null || source session is in scope)`;
  pressure-driven high-pressure gating counts `record.pressure` only when its
  `sessionId` is null or in scope. Arming a recommendation from an observed
  session sets `handoffRecommendedFromSessionId`, and observing the committed
  handoff clears both together. The source is re-evaluated when scope changes,
  so excluding the arming conversation disables the recommendation and
  re-including restores it.
  For a session-scoped view, `observer.pressure` remains that session's own
  recorded pressure.

## StateView (success body)

```json
{
  "ok": true,
  "apiVersion": 2,
  "now": 1760000000000,
  "workspace": {
    "workspaceId": "uuid",
    "title": "项目名",
    "path": "/absolute/workspace/path",
    "enabled": true
  },
  "observer": {
    "status": "disabled | idle | queued | scanning | analyzing | error",
    "statusMessage": "string | null",
    "error": "string | null",
    "enabled": true,
    "updatedAt": 1760000000000,
    "lastCheckedAt": 1760000000000,
    "lastObservedAt": 1760000000000,
    "observationCount": 3,
    "baselineReady": true,
    "fileCount": 42,
    "textFileCount": 31,
    "scanTruncated": false,
    "phase": "主要内容制作",
    "progress": 42,
    "confidence": "high | medium | low | null",
    "understanding": "总体判断 / Overall judgment in plain language: what has already been made, where the observer thinks it stands, and what is uncertain; may be empty",
    "milestones": [{ "title": "已经可以播放的开场动画", "status": "done | active | pending", "evidence": ["src/model.js"] }],
    "nextSteps": [{ "title": "能播放的 30 秒短片", "reason": "素材和页面已就绪，剪完就能直接看", "files": ["site/index.html"] }],
    "keyFiles": [{ "path": "src/model.js", "why": "核心功能与后续验证依据" }],
    "risks": ["……"],
    "handoff": "short handoff paragraph",
    "changeSummary": "latest observation change summary",
    "modelAdvice": [{ "title": "补齐导出前的音频混流", "detail": "先确认音轨与画面时长一致，再补一段导出回归检查；重点看页面与渲染脚本。", "files": ["site/index.html"] }],
    "snapshotEdit": {
      "edited": true,
      "editedAt": 1760000000000,
      "fields": ["understanding", "keyFiles"]
    },
    "scope": {
      "excludedSessionIds": ["session-…"],
      "conversations": [
        { "sessionId": "session-…", "createdAt": 1760000000000, "origin": "side | subagent | rewind | null", "isSeeded": false }
      ]
    },
    "model": { "provider": "deepseek-account", "model": "deepseek-flash" },
    "recentChanges": [
      { "path": "src/a.js", "action": "added | modified | deleted", "at": 1760000000000, "size": 1234 }
    ],
    "journal": [
      { "at": 1760000000000, "trigger": "enable|periodic|turn-end|manual|new-session|startup|rerun", "changeCount": 3, "summary": "……" }
    ],
    "pressure": {
      "ratio": 0.84,
      "pressureTokens": 110000,
      "contextWindow": 131072,
      "at": 1760000000000,
      "sessionId": "session-…",
      "compactedAt": null
    },
    "currentPressure": {
      "ratio": 0.62,
      "pressureTokens": 81000,
      "contextWindow": 131072
    },
    "handoffRecommended": false,
    "lastHandoff": {
      "at": 1760000000000,
      "fromSessionId": "session-… | null",
      "toSessionId": "session-…",
      "reason": "pressure | manual | new-session"
    },
    "session": {
      "sessionId": "session-…",
      "handoffInjected": false,
      "handoffInjectedAt": null,
      "injectionPending": false,
      "isNewConversation": true,
      "handoffEligible": true,
      "scopeIncluded": true,
      "autoHandoffReady": true,
      "isLive": true,
      "currentPressure": null
    },
    "config": {
      "scanIntervalMs": 30000,
      "pressureThreshold": 0.8,
      "autoHandoff": true,
      "autoOpen": true,
      "language": "zh"
    },
    "privacy": {
      "reads": "workspace-artifacts-only",
      "readsUserRequests": false,
      "localStateOnly": true,
      "modelReceivesArtifactExcerpts": true,
      "stateFile": "state/project-observer/state.json"
    }
  }
}
```

Fields `workspace`, `observer`, and `observer.session` are optional/nullable:

- `workspace: null` when the session is not associated with a registered
  workspace; the panel shows a localized "no workspace" empty state.
- `observer: null` in that same case.
- `observer.session: null` when queried only by `workspaceId` or no live
  session is available.
- `snapshotEdit` is always present on an observer view: `{ "edited": false,
  "editedAt": null, "fields": [] }` when no overrides exist. `fields` lists the
  overridden editable field keys in canonical order, and `editedAt` is the last
  time the overrides changed (`null` when empty). The rendered snapshot fields
  (`understanding` … `modelAdvice`) are the **effective** snapshot: observer
  base plus overrides. Overrides come from inline revisions (`revise`)
  or direct full-snapshot writes; an item revision stores a whole-field override
  for that list.
- `scope.excludedSessionIds` is the stored exclusion list.
  `scope.conversations` lists workspace conversations using metadata only:
  session IDs from `workspace.sessionIds`, `workspace.getSessionHeaders()` when
  available, the requested session, and any excluded IDs not otherwise listed
  (so stale exclusions can be re-included). Each entry has only `sessionId`,
  `createdAt`, `origin` (validated to `side | subagent | rewind | null`), and
  `isSeeded`; the Host sends no titles and no message content. Order is
  workspace session order first, then extra IDs, capped at 300 entries.
- `session.scopeIncluded` is `isSessionObserved(record, session.id)`; false when
  the current conversation is excluded.
- `pressure` is the latest pressure recorded for this conversation (or the
  workspace when queried by `workspaceId`); a different conversation's pressure
  is not shown as this conversation's reading. `currentPressure` is the cheap
  provider-reported reading for the requested live session.
- `handoffRecommended` is scope-aware: it reports a pending recommendation only
  when its source session is `null` or currently in scope. Pressure-driven
  high-pressure gating likewise counts recorded pressure only when its
  `sessionId` is `null` or in scope.
- `pressure: null`, `currentPressure: null`, `lastHandoff: null`,
  `model: null` until data exists.
- `progress: null` when the observer cannot infer a percentage.
- `progress`, `phase`, and `confidence` are observer-inferred metrics. The panel
  presents them read-only (no 改这里) as **大概做到哪了 / How far along**,
  **现在在哪个阶段 / Current stage**, and **观测者有多确定 / How sure the observer
  is** (高/中/低 or High/Medium/Low), with a hint that they are inferred and
  recalculated automatically after snapshot corrections. Handoff lines and
  previous notes use **当前阶段：… / Current phase: …**, **推测完成度：N% /
  Estimated progress: N%**, and **观测者的把握：… / How sure the observer is: …**.
  `confidence` expresses how sure the observer is about its inference (not
  progress). After a successful judgment/outcome revision, recalculated values
  are written to the observer base and returned in the StateView; stale
  overrides for these three fields are cleared, and `snapshotEdit.fields` does
  not gain them. Context pressure is never editable.
- `nextSteps` (wire key unchanged) is presented as **接下来会看到什么 / What
  you'll see next**. Items describe not-yet-made outcomes in visual,
  picture-like terms — what the user will see, click, watch, or receive once it
  exists — not implementation tasks or file explanations. `reason` is a short
  plain-language why; `files` may be empty and are hidden from the main view.
- `milestones` are the **已经做出来的 / Already made** completed outcomes
  (user-visible results, e.g. "an opening animation you can already play"),
  with status done/active/pending. Evidence paths stay grounded and are hidden
  from the main view; the handoff sub-label is `已经做出来的：` / `Already
  made:`.
- `modelAdvice` is the technical/professional layer for the model or next
  agent: concrete implementation guidance, technical risks, what to inspect,
  and technical follow-ups. It is shown only in the bottom **模型建议 / Model
  suggestions** section and in handoff; it is editable/overridable/revisable
  like other fields and defaults to `[]` when missing (older state). When
  overridden, `snapshotEdit.fields` includes `modelAdvice`.
- Main user-facing prose (`understanding` = **总体判断 / Overall judgment**,
  `phase`, `milestones`, `nextSteps`, `risks`, `handoff`, `changeSummary`) is
  written in visual, concrete, user-facing language with low technical depth;
  `phase` uses plain stages (e.g. 构思与需求 / 主要内容制作 / 收尾打磨 / 交付发布 / 维护
  — concept and requirements / main content production / finishing and polish /
  delivery and release / maintenance). It separates what has already been made
  (facts), what the observer infers, and what is uncertain.
- `keyFiles` contains only relative paths that exist in the observed workspace
  artifact index. The Host validates every cited path (`keyFiles[].path`,
  `milestones[].evidence`, `nextSteps[].files`, `modelAdvice[].files`);
  invented, absolute, traversal, or no-longer-existing paths are dropped and
  replaced with safe fallbacks where applicable. Revised or overridden paths are
  validated the same way and re-grounded against the index after each new
  observation. Client renders exactly these validated paths in the bottom 模型建议
  collapsible and handoff; the main outcome sections hide file/evidence chips.
- `handoffEligible` is false for seeded/fork sessions and sessions with
  `header.origin` (subagent/side/rewind). Such conversations never receive an
  automatic handoff and can only inject manually.
- `autoHandoffReady` is true only when the session is new, eligible, the
  observer has a briefing, `config.autoHandoff` is true, a pressure/compaction
  recommendation is pending (`handoffRecommended` or a high recorded pressure
  from the previous conversation), the session is in scope, and no handoff is
  already injected/pending. It arms the automatic first-message handoff only for
  the context-full case.
- Automatic handoff is gated on context pressure/compaction; a new conversation
  without that signal does not receive it automatically. The panel can still
  call `inject` manually, including into an excluded conversation.
- `observer.statusMessage` is a Host-localized diagnostic string; the current
  panel does not render it raw (it uses localized status labels instead).

`observer.status` values:
- `disabled`: not enabled for this workspace.
- `idle`: enabled and watching; no work in flight.
- `queued`: an observation is scheduled.
- `scanning`: scanning project artifacts.
- `analyzing`: calling the independent observer model.
- `error`: latest observation failed; `error` carries the message.

## Observation output semantics and labels

The 1.2 revamp separates the intuitive main picture from the professional layer.
Wire keys are unchanged; the panel uses visual, outcome-oriented labels and keeps
technical depth at the bottom.

- **Main user-facing fields** (`understanding`, `phase`, `progress`,
  `confidence`, `milestones`, `nextSteps`, `risks`, `changeSummary`) use visual,
  concrete language with low technical depth. `understanding` is presented as
  **总体判断 / Overall judgment** (plain-language narrative of what has been
  made, what the observer infers, and what is uncertain);
  `nextSteps` describes not-yet-made outcomes in picture-like terms (what the
  user will see, click, watch, or receive); `milestones` are completed
  outcomes. File paths and evidence are hidden from the main view.
- **Observer-inferred metrics.** `progress`, `phase`, and `confidence` are
  judgments owned by the observer, not user edits: the panel presents them
  read-only (大概做到哪了 / How far along, 现在在哪个阶段 / Current stage, 观测者有多
  确定 / How sure the observer is) with **no 改这里 / Fix this** actions, and
  context pressure is never editable. A small plain hint in the overview says
  they are inferred by the observer and recalculated automatically when the
  user corrects the snapshot. After a successful revision of `understanding`,
  `milestones`, `nextSteps`, or `risks`, the Host re-derives these metrics
  (see the recompute section under `revise`) and the returned StateView updates
  them automatically.
- **Professional layer** (`modelAdvice`, plus `keyFiles`, `handoff`, and recent
  changes) lives in the bottom **模型建议 / Model suggestions** collapsible
  (default collapsed, last section) and in handoff snapshots. `modelAdvice`
  holds concrete implementation guidance, technical risks, and what to inspect
  for the model or next agent; ordinary users can skip it.
- **Main-view layout.** The main view keeps the outcome sections and adds
  **观测对话范围 / Observed conversations** as a first-class visible section after
  还需要留意 (it is also visible for an empty baseline and is hidden only when the
  Host sends no `observer.scope`). Observer details and the privacy note move into
  the bottom **观测信息与隐私 / Details & privacy** collapsible (default collapsed),
  and **模型建议 / Model suggestions** remains the last/bottom default-collapsed
  collapsible.
- **Single edit entry and pick mode.** The normal view has one footer **改这里 /
  Fix this** toggle (rendered only when the observer is enabled and
  `baselineReady === true`; hidden for an empty baseline). Clicking it enters pick
  mode (`data-po-selecting="true"` on the panel root): a pick hint bar appears
  near the top with a Cancel action, the footer button becomes **取消 / Cancel**,
  the header enable switch locks, and the first pick action receives focus. Only
  in pick mode does each editable spot show a small **选这里 / Pick this** action
  (CSS hides `.po-revise-btn` by default and shows it under
  `[data-po-selecting='true']`); accessible names still name the location
  (`改这里：{field}` / `改这里：{field} · 第 {index} 项`; en `Fix this: {field}` /
  `Fix this: {field} · Item {index}`). Picking a spot leaves pick mode and opens
  the inline composer at that spot. Editable spots: 总体判断 (section), 已经做出来的
  (section + items), 接下来会看到什么 (section + items), 还需要留意 (section + items),
  模型建议 (section + items), plus low-clutter section-level key files, handoff,
  and change summary. There are no edit actions on metrics, pressure, scope
  (which keeps its own inclusion switches), details, privacy, or status. Escape
  or either Cancel leaves pick mode and returns focus to the footer trigger;
  after cancel/close or success, focus returns to that footer trigger.
- Earlier 1.2 wording used different professional-heavy labels and a card-based
  revision UI; both are superseded by the visual labels and inline revision
  described below.

### Wire-key to UI/handoff label mapping

| Wire key | Panel label (zh / en) | Handoff section or line (zh / en) |
| --- | --- | --- |
| `understanding` | 总体判断 / Overall judgment | section `总体判断` / `Overall judgment` |
| `phase` | 现在在哪个阶段 / Current stage (read-only, auto-recomputed) | line `当前阶段：…` / `Current phase: …` |
| `progress` | 大概做到哪了 / How far along (read-only, auto-recomputed) | line `推测完成度：N%` / `Estimated progress: N%` |
| `confidence` | 观测者有多确定 / How sure the observer is (read-only, auto-recomputed) | line `观测者的把握：…` / `How sure the observer is: …` |
| `milestones` | 已经做出来的 / Already made | sub-label `已经做出来的：` / `Already made:` inside `阶段与完成度估计` / `Phase and progress estimate` |
| `nextSteps` | 接下来会看到什么 / What you'll see next | section `接下来会看到什么` / `What you'll see next` |
| `risks` | 还需要留意 / Things to watch | section `风险与待确认` / `Risks and open items` |
| `modelAdvice` | 模型建议 / Model suggestions (title + detail + files) | section `模型建议` / `Model suggestions` |
| `keyFiles` | inside 模型建议 / Model suggestions | section `关键文件（优先核对）` / `Key files (verify first)` |
| `handoff` | inside 模型建议 / Model suggestions | section `交接摘要` / `Handoff summary` |
| `changeSummary` | inside 模型建议 / Model suggestions (with recent changes) | section `最近产物变化` / `Recently observed artifact changes` |

Handoff section order: `交接摘要` (handoff summary), `总体判断` (overall
judgment; the narrative section that yields first under the cap),
`阶段与完成度估计` (phase/progress/confidence plus `已经做出来的：`),
`接下来会看到什么` (next outcomes) when non-empty, `模型建议` (model suggestions)
when non-empty, `关键文件（优先核对）` (key files), `风险与待确认` (risks), and
`最近产物变化` (change summary plus recent changes). The closing instruction
refers to `接下来会看到什么` and `模型建议` (en: "What you'll see next" and
"Model suggestions").

Previous-notes labels passed to the observer model use the same terminology:
`此前的总体判断` / `Previous overall judgment` (matching the 总体判断 label),
`已经做出来的` / `Already made`, `此前设想接下来会出现的成果` / `Previous upcoming
outcomes`, `还需要留意` / `Things to watch`, `此前的模型建议` / `Previous model
suggestions`, and `观测者的把握` / `How sure the observer is` (plus `当前阶段` /
`Current phase` and `推测进度` / `Estimated progress`).

## Client UI requirements

The browser half is a plain JS module loaded through
`window.__ModuleLoader__.load({ id: 'dsh-project-observer', factory(require) { ... } })`.
Only `require('react')` is used at runtime; do not import Harness Client
packages or primitives. The 1.2 final UX round (single-button pick mode, visible
**观测对话范围 / Observed conversations** section, and the **观测信息与隐私 / Details &
privacy** collapsible) is browser-only presentation: routes, StateView shape,
`WIRE_API_VERSION` (`2`), and configuration keys are unchanged.

1. **Right sidebar tab type** `project-observer` with:
   - guide entry (`id: 'project-observer'`, order around 35) showing an eye glyph,
     localized title (`Project Observer` / `项目观测者（预览版）`) and description;
     clicking opens the tab.
   - keyed body at `sidebar.right.pane.tab` key `dsh-project-observer`.
   - keyed title at `sidebar.right.pane.tab.title` key `dsh-project-observer`
     (eye glyph + localized title + live status dot optional).
2. **Auto-open**: when an on-screen session belongs to an enabled workspace and
   `config.autoOpen` is true, open the `project-observer` tab once per session if
   no such tab is already open. Do not steal focus from an already-open observer
   tab; do not reopen after the user closes it during the same page session.
   Skip automatic opens on narrow viewports (<768px, where opening takes over
   the screen) unless this is the explicit post-opt-in open; skip when the
   session already has another non-guide content tab open (do not steal the
   user's Files/Terminal/Browser tab). When the active tab is the guide, replace
   it like a guide-entry click.
3. **Workspace creation opt-in prompt**: in `shell.overlay`, watch
   `useWorkspaces`; after `phase === 'ready'`, capture the baseline workspace ids.
   When a new workspace id appears, show a compact modal asking whether to enable
   Project Observer for that workspace (title/name shown). "开启观测者" / "Enable observer"
   calls `POST api/project-observer.enable` with `{ workspaceId, enabled: true }`,
   closes the modal, and triggers auto-open if the current session belongs to that
   workspace. "暂不开启" / "Not now" closes without enabling. Multiple new
   workspaces queue. Escape/backdrop close = skip (Cmd/Ctrl+W closes like a host
   modal); `enable` requests time out after 15 s and unlock the dialog. The modal
   must render through `useDocumentPortal` so host fullscreen/floating panels and
   the narrow drawer cannot cover it. Explain artifact-only reading, separate
   context, conditional handoff, model-request frequency, that file excerpts go
   to the selected model route, and that observer memory stays local; include a
   note that a skipped workspace can still be enabled from the right sidebar. Do
   not show for workspaces present at baseline.
4. **Panel (simplified, outcome-first layout)**: `ObserverPanel` reads `sessionId` from standard props and polls `GET api/project-observer.state?sessionId=...` about every 2.5s (and on focus / visibility). The panel is simple and outcome-first, with technical/settings content grouped into bottom collapsibles:
   - header: workspace title/path, status pill, enable/disable switch (calls enable).
   - disabled state: explanation + enable button + privacy note.
   - enabled state, main scroll order:
     1. optional compact excluded-current notice (warning + inline error + re-include) when the current conversation is excluded; it stays near the top independently of the bottom disclosures.
     2. in pick mode, a pick hint bar (`role="status"`) near the top with `revisionPickModeHint`: `点一下要改的内容（板块或某一条），然后用你自己的话告诉观测者怎么改。` / `Click the section or item you want to fix, then tell the observer in your own words.` and a Cancel action; then polite status notices and the top "new conversation ready" banner when `autoHandoffReady`.
     3. **overview card**: read-only observer-inferred stats — **大概做到哪了 / How far along** (progress bar + percent), **现在在哪个阶段 / Current stage** (phase), **观测者有多确定 / How sure the observer is** (confidence chips 高/中/低 or High/Medium/Low). These have **no 改这里 / Fix this** actions; a small plain hint says they are inferred by the observer and recalculated automatically when the user corrects the snapshot (e.g. `进度、阶段和把握是观测者自己推断的；改「总体判断」或成果后会自动重新推算，不用手动改。` / `Progress, stage, and how sure the observer is are inferred by the observer; correcting the overall judgment or outcomes re-estimates them automatically.`). Context pressure is a secondary read-only row shown only when pressure data exists and the current conversation is not excluded (high-pressure warning only when `handoffRecommended` or the current conversation's pressure reaches `config.pressureThreshold`); it is never editable. Last observed/last scanned times, no-change hint, scan-truncated and run-error hints stay in the card.
     4. compact manual-edit indicator when `observer.snapshotEdit.edited === true`: count + formatted `editedAt` time + **还原观测者版本 / Reset to observer version** (two-step confirm), subtle overridden markers on changed spots (`已按你的话改过` / `Changed as you asked`), and the local-storage/model-route warning (overrides are stored locally, used in the panel/later observations/handoffs, sent to the selected model route). Handle a missing `snapshotEdit` gracefully (older Host).
     5. high-pressure warning banner per existing gating.
     6. one-line revision hint, only when `canRevise && !baselineEmpty && !selectingActive`: `哪里不对？点「改这里」，再点一下觉得不对的内容，然后用你自己的话告诉观测者怎么改。` / `Something off? Choose “Fix this”, click the content that looks wrong, then tell the observer in your own words.` (hidden in pick mode, where the pick bar is shown; hidden on an empty baseline and before `baselineReady`).
     7. empty-baseline card, or main outcome sections in order: **总体判断 / Overall judgment** (`understanding`; lightweight safe Markdown rendering + subtle inferred-content disclaimer; section-level pick action), **已经做出来的 / Already made** (`milestones` as flat outcome rows with status pills; section- and item-level pick actions; evidence paths hidden), **接下来会看到什么 / What you'll see next** (`nextSteps` as the visual emphasis: numbered, brand-tinted cards with a concrete outcome title + short plain reason; section- and item-level pick actions; related-file chips hidden), **还需要留意 / Things to watch** (`risks` rows; section- and item-level pick actions).
     8. **观测对话范围 / Observed conversations** — a first-class **visible** section after 还需要留意 and before the bottom disclosures (also visible for an empty baseline; hidden only when the Host sends no `observer.scope`). It is not inside a collapsible: the scope summary (`已纳入 X / Y 个对话`), per-conversation switches, **Include all** / **Only this conversation**, origin/ineligible marking, inline excluded hint + re-include, and inline scope errors are all visible in this section. No separate scope header meta is used. None of its controls are edit actions (scope keeps its own inclusion switches).
     9. collapsible **观测信息与隐私 / Details & privacy** (default collapsed; controlled button with `aria-expanded`/`aria-controls`): observer details (model route, observation/artifact counts, narrative language; inner `观测信息 / Observer details` block) and the privacy note (`隐私说明 / Privacy`). Scope is no longer duplicated here; none of its rows carry edit actions.
     10. collapsible **模型建议 / Model suggestions** (default collapsed; **last/bottom section**; controlled button with `aria-expanded`/`aria-controls`): microcopy that this is technical detail for the model or next person and ordinary users can skip it; `modelAdvice` items (title, detail, files chips) with section- and item-level pick actions; key files (path + why), handoff summary + injection state, and recent changes + `changeSummary` with low-clutter section-level pick actions only. Missing/empty `modelAdvice` (older StateView) renders an empty note (`还没有模型建议。` / `No model suggestions yet.`) plus a section-level pick action and never crashes.
   - footer (enabled state only; omitted in loading/error/no-workspace/unavailable/disabled states): optional primary block **新开对话继续推进 / Continue in a new conversation** when context is high / a handoff is recommended (never inside a new conversation; calling `ctx.uiWorkspace.startSession(workspaceId)`, guard if unavailable; suppressed for excluded sessions), then a row with **立即观测 / Observe now** (`refresh`), **注入当前对话 / Inject into conversation** (`inject`, disabled while pending or before a briefing exists), and — only when `canRevise && !baselineEmpty` — the single **改这里 / Fix this** toggle. Pressing that toggle enters pick mode; while picking it shows **取消 / Cancel** with `aria-pressed="true"` and a tooltip of `revisionPickModeHint`; while a composer is open it closes the composer and enters pick mode. When `autoHandoff` is false, pressure copy and hints must say the handoff is manual rather than promising automatic delivery. Excluded sessions (see item 6) suppress the pressure/high-pressure banners, the "new conversation ready" banner, and the new-conversation action, while manual `inject` stays available. There is no full-form snapshot editor and no old prompt-revision footer button.
   - loading, empty-baseline, error, no-workspace, disabled, and unavailable states; retry on fetch failure; action feedback distinguishes queued injection from committed injection. An empty baseline shows the empty card, keeps the visible **观测对话范围** section and the **观测信息与隐私** collapsible reachable, hides **模型建议** until a baseline exists, hides the footer 改这里 toggle and the revision hint, and exposes no pick actions (`canRevise` requires `baselineReady === true`); stale content renders read-only.
   - file/evidence metadata (`milestones[].evidence`, `nextSteps[].files`, recent-change paths, `keyFiles` paths, `modelAdvice[].files`) is not shown in the main outcome sections; it appears only in the bottom 模型建议 collapsible (where relevant) and handoff snapshots. All paths still arrive grounded from the Host.
5. **Inline natural-language revision ("改这里 / Fix this" pick mode)**:
   - **Single entry and pick mode.** The normal view has one footer **改这里 / Fix this** toggle (only when `canRevise && !baselineEmpty`; hidden for an empty baseline and before `baselineReady`). Pressing it enters pick mode: the root gets `data-po-selecting="true"`, a pick hint bar (`role="status"`) with `revisionPickModeHint` and Cancel appears near the top, the footer button becomes **取消 / Cancel** (`aria-pressed="true"`), the header enable switch locks, and the first pick action receives focus. Only in pick mode are the per-spot actions visible: each editable spot renders a small **选这里 / Pick this** action (visible label `revisionPickSpot`; CSS keeps `.po-revise-btn` at `display: none` and switches it to `inline-flex` under `[data-po-selecting='true']`), while accessible names still name the location, e.g. `改这里：接下来会看到什么 · 第 2 项` / `改这里：总体判断` (en: `Fix this: What you'll see next · Item 2` / `Fix this: Overall judgment`). Targets are `understanding`; `milestones` (± `index`); `nextSteps` (± `index`); `risks` (± `index`); `modelAdvice` (± `index`); and low-clutter section-level `keyFiles`, `handoff`, and `changeSummary`. There are **no** pick/edit actions for `progress`, `phase`, `confidence`, context pressure, scope (which keeps its own inclusion switches), observer details, privacy, or status; the panel never sends `progress`/`phase`/`confidence` as revision targets. `target.index` is the effective array index, never the displayed 1-based number. Empty list sections still allow a section-level pick where sensible (for example `modelAdvice`, `keyFiles`, `handoff`).
   - **Picking a spot** leaves pick mode, opens an **inline composer right at that location** (one at a time; not a dialog or top card; no target/scope selectors, no current-content preview block, no "prompt" jargon), and moves focus into the textarea:
     - title naming the selected spot (`改这里：{location}` / `Fix this: {location}`);
     - visible plain label (e.g. `哪里不对？用你自己的话告诉观测者` / `What's off? Tell the observer in your own words`), a textarea with `maxLength = 600`, a natural example placeholder (e.g. "进度大概一半，不是 90%；这条应该写成“做出一个能播放的 30 秒短片”"), and a `NNN/600` counter;
     - privacy hint: only this spot changes; files and observer memory are not re-read; your words + this spot's content (+ the current file list when relevant) go to the selected model route, so do not include sensitive information;
     - list-item hint: fixing one item fixes the whole list until it is re-revised or reset to the observer version;
     - **就按这个改 / Apply** (primary; disabled while blank or in flight; in-flight label `正在按你的话改…` / `Applying your change…`) and **取消 / Cancel**;
     - local validation before POSTing (empty/whitespace, >600, stale list index); server errors render inline as `role="alert"` with localized code copy and `errorDetail` (`invalid-paths`/`invalid-snapshot`) plus a dismiss button, keeping the composer and draft for retry; editing the text clears a stale server error; focus moves to the alert on server failure and back to the textarea for local validation.
   - Apply POSTs `api/project-observer.revise` with `{ sessionId, workspaceId, target, instruction }`; it never calls `refresh` or triggers a scan. On success: apply the returned StateView, close the composer, update the content in place, show a polite status notice `已按你的话改好：{location}` / `Updated as you asked: {location}` (auto-clears), and return focus to the footer 改这里 trigger that opened the composer. When the target is a judgment/outcome field (`understanding`, `milestones`, `nextSteps`, `risks`), the Host recalculates `progress`/`phase`/`confidence` in the same StateView; the read-only overview metrics update automatically. The panel deliberately keeps the generic `已按你的话改好：{location}` / `Updated as you asked: {location}` notice (recompute is best-effort and the Host exposes no recompute-success flag), while the overview and revision hints explain the automatic re-estimation; a re-estimation-specific notice (`已按你的话改好，并重新推算了进度与把握` / `Updated as you asked and re-estimated progress and confidence`) remains optional if the Host later exposes a success signal.
   - Cancel/Escape closes the composer, discards its draft, clears the error, and returns focus to the footer 改这里 trigger. Escape in pick mode (no composer open) leaves pick mode and returns focus to that footer trigger; Cancel in the pick bar or the footer toggle does the same. One composer exists at a time: while a composer is open, pressing the footer 改这里 toggle closes it and enters pick mode, and picking another spot starts a fresh empty draft. Picking a spot also exits pick mode; if the observer becomes disabled or loses its baseline while picking, pick mode ends automatically.
   - While pick mode is active or a composer is open, the header enable switch is disabled (title/aria: finish or cancel this change first; the pick button itself is disabled while busy). While a composer inside 模型建议 is open, the 模型建议 disclosure header is also disabled. Background polling updates content but never clobbers pick mode's availability, the composer target, draft, errors, or focus; if a polled list shrinks under an item composer the draft stays, and Apply re-checks the index locally (asking to cancel and pick the spot again if it is gone).
   - If the composer unmounts unexpectedly while a revision error is pending (observer disabled / baseline lost), the error falls back to the shared top error banner rather than disappearing; explicit cancel clears it. No duplicate top banner in the normal flow.
   - Reset (`还原观测者版本 / Reset to observer version`) lives in the compact manual-edit indicator under the overview, not in the composer: two-step confirm (`确认还原？再点一下` / `Confirm reset? Click again`), POSTs `api/project-observer.snapshot` with `{ reset: true }`, applies the returned StateView, shows a reset status, and clears overrides/markers. Reset errors render inline in the indicator (`role="alert"`) with fallback to the top banner; reset is disabled while pick mode is active or a composer is open, does not call refresh, and does not clear a pending handoff recommendation.
   - Overridden fields from `observer.snapshotEdit.fields` get a subtle marker (dot/pill with tooltip/sr-only `已按你的话改过` / `Changed as you asked`); `modelAdvice` is included when overridden. Older stored metric overrides still count in the indicator and show the marker, but expose no 改这里 action and are cleared by a later judgment/outcome recompute.
   - The composer, manual-edit indicator, and privacy copy disclose that the user's words and the selected spot's content (plus the path index for path-bearing targets) go to the selected model route, that resulting overrides are stored locally and later sent in observer prompts and handoff snapshots, and warn users not to include sensitive information. The overview and revision hints explain that judgment/outcome corrections trigger a small automatic metric re-estimation from the updated snapshot.
6. **Observed conversation scope UI**:
   - Rendered as the first-class visible **观测对话范围 / Observed conversations** section after 还需要留意 and before the bottom disclosures (section 4), visible for an empty baseline as well; hidden only when the Host sends no `observer.scope`. It is not inside a collapsible, so its summary, switches, quick actions, excluded hint, and errors are always visible; no separate scope header meta is used. When the current conversation is excluded, the compact excluded-current notice also stays near the top of the panel.
   - Render each entry of `observer.scope.conversations` as a row with a `role="switch"` toggle (`aria-checked` = included), a readable name, a "current" badge when it matches `sessionId`, and origin badges for `side`/`subagent`/`rewind` when present. Names are enriched with titles from the slot's standard `useSessions` hook (`useSessions(state => state)` → `state.byId[id].displayTitle`) when the prop exists; otherwise fall back to a localized short-id label. The hook is optional: use a plain `ScopeSection` plus a `ScopeSectionWithTitles` wrapper selected by the parent so rules of hooks hold.
   - Origin sessions (`side`/`subagent`/`rewind`) are shown with their origin badges and an ineligible label/hint: they never auto-trigger observation or automatic handoff regardless of the switch (the switch only records the exclusion list). Manual injection remains available for live sessions.
   - Summary "已纳入 X / Y 个对话" appears at the top of the visible scope section; quick actions "全部纳入" (excluded = `[]`) and "仅当前对话" / "Only this conversation" (excluded = the other conversation ids currently listed, i.e. all listed ids except the current session; shown when the current session is in the list). This excludes only conversations listed now — conversations created later stay included by default, and the copy should say so. Toggling a row adds/removes that id and POSTs the full list to `api/project-observer.scope` with `{ sessionId, workspaceId, excludedSessionIds }`; apply the returned StateView. Disable controls while a scope request is in flight; keep showing the last state on error and render the error inline in the always-visible scope section (`role="alert"`, dismissible). Because the section is always visible, scope errors have no "collapsed disclosure" fallback; only if the scope section itself is absent/unmounted (no `observer.scope`) does the shared top banner carry the error.
   - If the current conversation is excluded (`observer.session.scopeIncluded === false`, fallback `excludedSessionIds.includes(sessionId)`), show a warning banner near the top with a button to re-include the current conversation, and surface a compact excluded hint with the same re-include action inside the visible scope section so the consequence is visible near the switch. Suppress pressure/high-pressure banners, the "new conversation ready" banner, and the "新开对话继续推进" action for excluded sessions; keep manual "注入当前对话" available. Show a short excluded hint in the handoff section. The panel still displays the shared snapshot and allows inline revision; periodic scans and manual **Observe now** still update that shared snapshot, and other in-scope conversations still trigger observation.
   - Scope changes never call the observer model or trigger `refresh`.
7. **Locale, labels, and accessibility**: register dictionaries with `ctx.locale.register('projectObserver', { en, zh })` and translate all visible copy through `t` or `ctx.locale.bind`. Status and action copy follow the DSH UI locale; observer narrative follows `config.language`, which the details section shows. Use theme tokens only (`--dsw-alias-*`; host tokens such as `--dsw-alias-bg-mask-1`, `--dsw-elevation-prominent`, `--dsw-radius-panel` are allowed); no literal colors. Match host typography (`--dsh-content-font-size-secondary`, `--dsh-code-font-size`) and compact right-sidebar spacing. Visible labels follow the mapping in [Observation output semantics and labels](#observation-output-semantics-and-labels): 总体判断 / Overall judgment, 已经做出来的 / Already made, 接下来会看到什么 / What you'll see next, 还需要留意 / Things to watch, 模型建议 / Model suggestions, 大概做到哪了 / How far along, 现在在哪个阶段 / Current stage, 观测者有多确定 / How sure the observer is, 观测对话范围 / Observed conversations, 观测信息与隐私 / Details & privacy, 改这里 / Fix this, 选这里 / Pick this, 就按这个改 / Apply, 已按你的话改好：{location} / Updated as you asked: {location}, 还原观测者版本 / Reset to observer version, 取消 / Cancel (pick mode). Do not leave the earlier 1.2 professional-heavy labels, the superseded `观测范围与设置 / Scope & settings` label, prompt-editing jargon, card/selector wording, or old confidence wording in user-facing strings; wire keys (`nextSteps`, `confidence`, `milestones`, `modelAdvice`) stay unchanged. Every visible string (inline composer, collapsibles, empty states, excluded notice, privacy disclosure) must exist in both dictionaries. Accessible controls: `role="switch"`/`aria-checked`, `role="alert"` for errors and `role="status"` for notices, `role="progressbar"`, collapsible buttons with `aria-expanded`/`aria-controls`, keyboard reachability, Escape cancels pick mode and the composer, pick mode moves focus to the first pick action, picking moves focus into the textarea, and closing returns focus to the footer 改这里 trigger; pick-mode and composer action names remain `改这里：…` / `Fix this: …`, focus-visible outlines, reduced-motion friendliness, and a focusable scroll region. Inline and scope errors are surfaced where the user is acting; empty-instruction validation focuses the textarea; apply/reset/scope success announcements use a polite status region. Map `invalid-target` and `revision-failed` to `errorCodeInvalidTarget` / `errorCodeRevisionFailed`, and `invalid-paths` / `invalid-snapshot` to `errorCodeInvalidPaths` / `errorCodeInvalidSnapshot` prefixes; append the server detail through a localized `errorDetail` template; keep existing error mapping intact. The old full-form snapshot editor and the earlier card/selector UI are removed; the panel never calls a full-snapshot save.
8. **Lifecycle**: clean up timers, fetch aborts, and subscriptions through
   `ctx.effect`; no global DOM mutation except through registered slots.
9. **Services**: inject `['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']`;
   include `uiWorkspace` in the same inject array only if required by the runtime;
   otherwise read `ctx.get('uiWorkspace')` and hide the new-conversation button
   when absent. Do not require `ctx.contextMenus`.

## Handoff message contract

Automatic and manual handoff share one durable message shape:

```json
{
  "id": "uuid",
  "role": "user",
  "content": [{ "type": "text", "text": "…" }],
  "source": {
    "kind": "project-observer",
    "form": "snapshot",
    "sections": [{ "name": "交接摘要", "text": "…" }],
    "workspaceId": "uuid | null",
    "workspaceTitle": "…",
    "reason": "pressure | manual | new-session",
    "previousSessionId": "session-… | null",
    "generatedAt": 1760000000000
  }
}
```

- Sections (user-facing labels, in order): `交接摘要 / Handoff summary` (handoff);
  `总体判断 / Overall judgment` (understanding; the narrative section that
  shrinks first under the cap); `阶段与完成度估计 / Phase and progress estimate`
  containing `当前阶段：… / Current phase: …`, `推测完成度：N% / Estimated
  progress: N%`, `观测者的把握：… / How sure the observer is: …`, and (when
  milestones exist) `已经做出来的： / Already made:` followed by status-tagged
  completed outcomes with evidence; `接下来会看到什么 / What you'll see next`
  (next outcomes, numbered, each with an optional plain reason and related
  files); `模型建议 / Model suggestions` (when `modelAdvice` is non-empty;
  placed after next outcomes and before key files) rendering
  `- title — detail（相关文件：…）` / `- title — detail (files: …)`;
  `关键文件（优先核对） / Key files (verify first)`; `风险与待确认 / Risks and
  open items`; and `最近产物变化 / Recently observed artifact changes` (change
  summary plus recent changes).
- Wording follows the visual, outcome-oriented observation style: main sections
  use concrete user-facing language with low technical depth, while
  `modelAdvice` carries the professional/technical layer. The closing
  instruction refers to `接下来会看到什么` and `模型建议` (en: "What you'll see
  next" and "Model suggestions").
- Framing explicitly identifies the content as an inferred handoff generated by
  an independent observer from project artifacts, not a user instruction, and
  states that it supersedes earlier snapshots.
- The body is hard-capped at 5000 characters. When the rendered snapshot
  exceeds the cap, the understanding narrative is shortened first; framing,
  phase/outcome lines, next outcomes, model suggestions, and key files are
  prioritized over the narrative. If the
  non-narrative content still exceeds the cap (for example many long indexed
  paths), the whole body is truncated at 5000 characters, so the closing
  instruction and other tail content are preserved only when the remaining
  content fits.
- The handoff uses the **effective** snapshot (observer base plus manual
  overrides). When `snapshotOverrides` has fields, one meta line is added
  outside the shrinking understanding section:
  - zh: `手动修订：快照中有 N 项由用户手动修订，优先于观测者推断。`
  - en: `Manual edits: N snapshot field(s) were edited by the user and take precedence over observer inference.`
  The body ceiling still holds with the meta line present.
- `nextSteps` wire data is rendered as **接下来会看到什么 / What you'll see
  next** (visual not-yet-made outcomes, not implementation tasks), `modelAdvice`
  as **模型建议 / Model suggestions**, and `confidence` as **观测者的把握 / How
  sure the observer is**.
- The observer system prompt adds one operating principle in both languages:
  respect manual corrections in previous notes (treat them as user intent
  unless artifact evidence clearly contradicts them; do not silently revert
  them). Previous notes passed to the observer model are the effective
  snapshot (including `modelAdvice`), so manual overrides carry into later
  observations; previous-notes labels follow the mapping in
  [Observation output semantics and labels](#observation-output-semantics-and-labels).
- Automatic handoff is only armed for in-scope conversations; an excluded
  conversation receives no automatic handoff, though manual injection remains
  possible. Sessions with a `header.origin` (`side`/`subagent`/`rewind`) are
  never auto-injected regardless of the scope switch.
- No user prompt or chat content is included. The Host validates all paths
  before they can appear in the snapshot.

## Versioning and compatibility

Contract versions live in `src/contract.js`:

- `WIRE_API_VERSION = 2` — StateView/action JSON surface (`apiVersion`).
  1.2.0 made this an additive bump: new `observer.snapshotEdit`,
   `observer.modelAdvice`, `observer.scope`, and
   `observer.session.scopeIncluded` fields plus the
   `api/project-observer.snapshot`, `api/project-observer.revise`, and
   `api/project-observer.scope` POST routes, and the `invalid-target` /
   `revision-failed` error codes.
- `PROJECTION_KEY = 'project-observer'`, `PROJECTION_VERSION = 1` — host-only session projection.
- `TESTED_DSH_VERSION = '0.3.0-rc.2'`, `SUPPORTED_DSH_RANGE = '^0.3.0-rc.2'`.
- `OBSERVER_SOURCE_KIND = 'project-observer'` — durable handoff source kind.
- `STATE_FILE_RELATIVE = 'state/project-observer/state.json'` — local state file.

Most volatile DSH Host API access is centralized in `src/dsh-bridge.js`; a few
stable Cordis/agent touchpoints (workspace-registry lookups, logger,
`agent.inject`/inbox reconciliation, listener wiring) remain in `index.js` and
`src/observer.js`. The 1.2.0 routes reuse the existing `registerFetchRoute`
bridge seam, and the browser half guards optional DSH UI capabilities
(including the optional `useSessions` slot prop for conversation titles). Update
the bridge first when DSH changes a surface, add a compatibility test, and bump
contract versions only when Project Observer's wire shape changes. See
`docs/COMPATIBILITY.md` for the seam inventory, upgrade checklist, and
`scripts/check-dsh-compat.mjs`.
