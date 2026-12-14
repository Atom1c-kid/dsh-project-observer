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
- Wire API version: `1` (`StateView.apiVersion`)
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

All successful responses are JSON `{ "ok": true, ...StateView }` with
`cache-control: no-store`. Failures use an HTTP status (400/404/409/500) and
`{ "ok": false, "error": { "code": "<code>", "message": "<human message>" } }`.
Error codes worth handling: `bad-request`, `session-not-found`,
`workspace-not-found`, `observer-not-enabled`, `no-observation-yet`,
`session-not-live`, `inject-failed`, `internal-error`. The client also maps the
reserved `refresh-rejected` and its own `timeout`/network/HTTP codes.

`enable` returns immediately after the in-memory toggle and schedules persistence
(debounced); the observation starts asynchronously, so poll `state` for progress.
`refresh` returns the current state (with `status` possibly `queued`/`scanning`);
it is accepted while busy and requests one follow-up scan. `inject` queues the
handoff in the current live agent (next step / next turn) and returns immediately;
`observer.session.injectionPending` becomes true until the context message is
committed.

## StateView (success body)

```json
{
  "ok": true,
  "apiVersion": 1,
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
    "phase": "实现阶段",
    "progress": 42,
    "confidence": "high | medium | low | null",
    "understanding": "Markdown-ish narrative text; may be empty",
    "milestones": [{ "title": "完成数据模型", "status": "done | active | pending", "evidence": ["src/model.js"] }],
    "nextSteps": [{ "title": "补齐测试", "reason": "依据……", "files": ["test/model.test.js"] }],
    "keyFiles": [{ "path": "src/model.js", "why": "核心数据模型与后续测试依据" }],
    "risks": ["……"],
    "handoff": "short handoff paragraph",
    "changeSummary": "latest observation change summary",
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
- `pressure` is the latest pressure recorded for this conversation (or the
  workspace when queried by `workspaceId`); a different conversation's pressure
  is not shown as this conversation's reading. `currentPressure` is the cheap
  provider-reported reading for the requested live session.
- `pressure: null`, `currentPressure: null`, `lastHandoff: null`,
  `model: null` until data exists.
- `progress: null` when the observer cannot infer a percentage.
- `confidence` is `high`, `medium`, `low`, or `null` when the observer cannot
  judge the evidence. It reflects evidence sufficiency, not progress.
- `keyFiles` contains only relative paths that exist in the observed workspace
  artifact index. The Host validates every cited path (`keyFiles[].path`,
  `milestones[].evidence`, `nextSteps[].files`); invented, absolute, traversal,
  or no-longer-existing paths are dropped and replaced with safe fallbacks
  where applicable. Client renders exactly these validated paths.
- `handoffEligible` is false for seeded/fork sessions and sessions with
  `header.origin` (subagent/side/rewind). Such conversations never receive an
  automatic handoff and can only inject manually.
- `autoHandoffReady` is true only when the session is new, eligible, the
  observer has a briefing, `config.autoHandoff` is true, a pressure/compaction
  recommendation is pending (`handoffRecommended` or a high recorded pressure
  from the previous conversation), and no handoff is already injected/pending.
  It arms the automatic first-message handoff only for the context-full case.
- Automatic handoff is gated on context pressure/compaction; a new conversation
  without that signal does not receive it automatically. The panel can still
  call `inject` manually.
- `observer.statusMessage` is a Host-localized diagnostic string; the current
  panel does not render it raw (it uses localized status labels instead).

`observer.status` values:
- `disabled`: not enabled for this workspace.
- `idle`: enabled and watching; no work in flight.
- `queued`: an observation is scheduled.
- `scanning`: scanning project artifacts.
- `analyzing`: calling the independent observer model.
- `error`: latest observation failed; `error` carries the message.

## Client UI requirements

The browser half is a plain JS module loaded through
`window.__ModuleLoader__.load({ id: 'dsh-project-observer', factory(require) { ... } })`.
Only `require('react')` is used at runtime; do not import Harness Client
packages or primitives.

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
4. **Panel**: `ObserverPanel` reads `sessionId` from standard props and polls
   `GET api/project-observer.state?sessionId=...` about every 2.5s (and on focus /
   visibility). Show:
   - header: workspace title/path, status pill, enable/disable switch (calls enable).
   - disabled state: explanation + enable button + privacy note.
   - enabled state: status, last observed and last scanned times (with a
     no-change hint when the last scan found nothing), inferred progress bar +
     phase, confidence label, pressure indicator (`currentPressure` first, then
     same-conversation `pressure`; high-pressure warning only when
     `handoffRecommended` or the current conversation's pressure reaches
     `config.pressureThreshold`), a top "new conversation ready" banner when
     `autoHandoffReady`, next steps and a key-files section (validated relative
     paths + one-line rationale) ahead of the long understanding narrative,
     milestones with evidence paths, next steps with related files, the
     understanding narrative (lightweight safe Markdown rendering +
     inferred-content disclaimer), risks, recent changes, handoff summary /
     injection state, model route, observer narrative language, privacy note.
   - actions: "立即观测" (`refresh`), "注入当前对话" (`inject`, disabled while
     pending or before a briefing exists), and when context is high / handoff
     recommended (never inside a new conversation), "新开对话继续推进" calling
     `ctx.uiWorkspace.startSession(workspaceId)` (guard if unavailable). When
     `autoHandoff` is false, pressure copy and hints must say the handoff is
     manual rather than promising automatic delivery.
   - loading, empty-baseline, and error states; retry on fetch failure;
     action feedback distinguishes queued injection from committed injection.
5. **Locale**: register dictionaries with `ctx.locale.register('projectObserver', { en, zh })`
   and translate all visible copy through `t` or `ctx.locale.bind`. Status and
   action copy follow the DSH UI locale; observer narrative follows
   `config.language`, which the details section shows. Use theme tokens only
   (`--dsw-alias-*`; host tokens such as `--dsw-alias-bg-mask-1`,
   `--dsw-elevation-prominent`, `--dsw-radius-panel` are allowed); no literal
   colors. Match host typography (`--dsh-content-font-size-secondary`,
   `--dsh-code-font-size`) and compact right-sidebar spacing. Accessible
   controls (`role="switch"`, `aria-checked`, focus styles, `role="dialog"`,
   Escape handling, progressbar roles, status/alert roles, focusable scroll
   region).
6. **Lifecycle**: clean up timers, fetch aborts, and subscriptions through
   `ctx.effect`; no global DOM mutation except through registered slots.
7. **Services**: inject `['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']`;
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

- Sections: handoff summary, observed understanding, phase/progress estimate
  (including confidence and milestone evidence), key files (verify first),
  recommended next steps (with related files), risks/open items, recently
  observed artifact changes.
- Framing explicitly identifies the content as an inferred handoff generated by
  an independent observer from project artifacts, not a user instruction, and
  states that it supersedes earlier snapshots.
- The body is bounded (≤5000 characters); the narrative section yields first so
  framing, key files, next steps, and the closing instruction remain.
- No user prompt or chat content is included. The Host validates all paths
  before they can appear in the snapshot.

## Versioning and compatibility

Contract versions live in `src/contract.js`:

- `WIRE_API_VERSION = 1` — StateView/action JSON surface (`apiVersion`).
- `PROJECTION_KEY = 'project-observer'`, `PROJECTION_VERSION = 1` — host-only session projection.
- `TESTED_DSH_VERSION = '0.3.0-rc.2'`, `SUPPORTED_DSH_RANGE = '^0.3.0-rc.2'`.
- `OBSERVER_SOURCE_KIND = 'project-observer'` — durable handoff source kind.
- `STATE_FILE_RELATIVE = 'state/project-observer/state.json'` — local state file.

Most volatile DSH Host API access is centralized in `src/dsh-bridge.js`; a few
stable Cordis/agent touchpoints (workspace-registry lookups, logger,
`agent.inject`/inbox reconciliation, listener wiring) remain in `index.js` and
`src/observer.js`. The browser half guards optional DSH UI capabilities. Update
the bridge first when DSH changes a surface, add a compatibility test, and bump
contract versions only when Project Observer's wire shape changes. See
`docs/COMPATIBILITY.md` for the seam inventory, upgrade checklist, and
`scripts/check-dsh-compat.mjs`.
