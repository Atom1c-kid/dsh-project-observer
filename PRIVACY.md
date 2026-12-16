# Privacy

Project Observer is a **local-first** DeepSeek Harness (DSH) plugin. This
document describes exactly what it reads, what it sends, what it stores, and what
it never touches, so you can decide whether it fits your data and privacy
requirements.

## Summary

- Project Observer runs an independent **project observer** over the workspace
  you enable. It reads **workspace artifact files** plus **metadata-only
  conversation identifiers** for the observed-conversation scope (session IDs,
  timestamps, origin, seeded flag) — never message content.
- It does **not** read or send user messages, assistant replies, tool calls and
  outputs, attachments, or session logs.
- You can fix a wrong spot by telling the observer in your own words: click the
  footer **改这里 / Fix this** (only when the observer is enabled and has a
  baseline), then pick the spot (**选这里 / Pick this**) and describe the fix. A
  revision request sends only that spot's current content, what you wrote, the
  bounded workspace title/path, and — for path-bearing spots (`milestones`,
  `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path index to the
  selected model route; it never reads file contents, other snapshot fields
  (including `modelAdvice` when it is not the target), the rest of observer
  memory, or chat content. What you write is not stored; the resulting override
  is stored locally and included in later observer prompts and handoffs.
- The main panel view keeps the visual project picture and hides file/evidence
  paths; **观测对话范围 / Observed conversations** is a visible main-panel
  section, observer details and the privacy note live in the bottom **观测信息与隐私
  / Details & privacy** collapsible, and technical depth (`modelAdvice`, key files,
  handoff) lives in the bottom **模型建议 / Model suggestions** collapsible and in
  handoff snapshots.
- Progress, current stage, and how sure the observer is are observer-inferred
  judgments, read-only in the panel; context pressure is never editable. After
  you correct the overall judgment, made outcomes, upcoming outcomes, or things
  to watch, one small isolated inference re-derives those three metrics from
  the updated snapshot and your words (no file contents, no path index, no
  chat, no scope metadata) and stores them in the observer base.
- You can exclude conversations from the observation scope in the visible
  **观测对话范围 / Observed conversations** section (also shown before the first
  baseline). Excluded conversations trigger no observation scans, pressure
  updates, or automatic handoff; manual injection remains available.
- It sends auxiliary requests through DSH's configured model route: one
  observation request when an observation runs (workspace artifacts — file
  listings, change summaries, and text excerpts — plus the observer's own
  previous notes), and one small revision request per inline fix (selected
  spot's current content, what you wrote, workspace header, and, for
  path-bearing spots, a bounded path index).
- It stores observer memory locally at
  `$DSH_HOME/state/project-observer/state.json` (POSIX mode `0600` inside a
  `0700` directory).
- There is **no telemetry**, no analytics, no external service of its own, and no
  network call from plugin code other than the DSH-configured model requests.
- The observer is **not a secret scanner**. See the caveats below.

## Data-flow table

| Data | Read by Project Observer? | Sent to model route? | Stored locally? | Notes / retention |
| --- | --- | --- | --- | --- |
| Workspace file listings (relative paths, sizes, change actions) | Yes | Yes, when an observation runs | Index of paths, sizes, mtimes, ctimes and change-detection SHA-1 hashes | Retained per workspace in local state until the file is deleted. |
| Text excerpts of changed/representative files (bounded) | Yes, only admitted text candidates | Yes, when an observation runs | **No** — excerpts are not persisted by the plugin | Sent inside the observation prompt; capped by `maxExcerptChars`, `maxBaselineFiles`, `maxDeltaFiles`, `maxPromptChars`. |
| Workspace title and absolute path | Yes | Yes, in observation, revision, and metric-recompute prompt headers | Workspace id, title, path | Stored in observer memory and shown in the panel. |
| Observer's own previous notes (overall judgment, phase, progress, confidence, milestones, key files, nextSteps, risks, handoff, modelAdvice) | Yes (from observer memory) | Yes, as previous context | Yes | Observer-generated text, not user content; retained in local state until the file is deleted. `modelAdvice` is the technical layer and is hidden from the main panel view. |
| What you tell the observer (`POST api/project-observer.revise`) | Yes — text typed in an inline 改这里 composer; selected spot's current content from the effective snapshot; path index (paths only) only for `milestones`/`nextSteps`/`keyFiles`/`modelAdvice` targets | Yes — sent in one small revision request to the selected model route; for judgment/outcome corrections the same words are also sent in the metric re-inference request below | Your text: **No**; selected value: already in observer memory; resulting override: **Yes** | Never includes file contents/excerpts, other snapshot fields (including `modelAdvice` when it is not the target), previous notes beyond the selected spot, changed-file lists, chat content, or scope metadata. Do not include secrets or sensitive information. |
| Revised/overridden snapshot fields (`snapshotOverrides`, `snapshotEditedAt`) | Yes — produced by inline revisions (or direct full-snapshot API writes) and by older stored overrides; includes `modelAdvice` | Yes — the effective snapshot (including overrides and `modelAdvice`) is sent as previous notes in later observations and included in handoff snapshots | Yes — only overridden fields plus last-edit time | User intent, not chat content. An item revision stores a whole-field override for that list. Reset or clearing the overrides removes it. Never used to read message content. |
| Metric re-inference request (only after judgment/outcome corrections) | Yes — workspace header; updated effective 总体判断 / Overall judgment, completed outcome titles/statuses, upcoming outcome titles, risks; current `progress`/`phase`/`confidence`; latest instruction | Yes — sent in one small isolated model request to the selected model route | Current metrics: base values (recalculated values replace `observerBase` metrics; no persistent metric overrides) | Never includes file contents/excerpts, artifact path index, `keyFiles`/`modelAdvice`/`handoff`/`changeSummary`, chat content, or scope metadata. Best-effort: failure keeps the edit and current metrics. |
| Observer-inferred metrics (`progress`, `phase`, `confidence`) | Yes — inferred by the observer; shown read-only in the panel (no edit action); context pressure is never editable | Yes — included in observation previous notes, handoff lines, and the metric re-inference request | Yes — observer base metrics (`observerBase`); stale metric overrides are cleared by recompute | Continuous inference: recalculated after judgment/outcome corrections and kept current by later observations. Never created as panel overrides. |
| `modelAdvice` — model suggestions and their file paths | Yes — produced by the observer or revised by you; `files` are grounded paths | Yes — in observation previous notes, revision requests when it is the selected target, and handoff `模型建议 / Model suggestions` | Yes — as part of the observer base or overrides | The technical/professional layer for the model or next agent. Hidden from the main panel view; shown in the bottom 模型建议 collapsible and in handoff. Never derived from chat content. |
| Conversation scope metadata (`excludedSessionIds`, `handoffRecommendedFromSessionId`, conversation `sessionId`/`createdAt`/`origin`/`isSeeded`) | Yes — metadata only, from workspace membership, optional session headers, and the requested session | No — scope metadata is not sent to the observer model (only the previous session id may appear in a handoff source block) | Yes — exclusion list, arming session id, and scope metadata derived from workspace state | Used to decide which conversations may trigger scans, pressure updates, or automatic handoff. No titles or message content are read from the Host. |
| Conversation titles in the scope list | **No** on the Host; displayed in the browser only from DSH's standard session list (`useSessions`) | **No** — never sent to the observer model | **No** — not written to observer state | Display-only enrichment; falls back to localized short session ids when the hook is absent. |
| User messages, prompts, chat history, assistant replies | **No** | **No** | **No** | Never read for prompt content or stored. |
| Tool calls and tool outputs, terminal output, attachments, session logs | **No** | **No** | **No** | Project Observer does not read test stdout, terminal output, or session logs. |
| Credentials, API keys, tokens, private keys | **No**, subject to the exclusion caveats below | **No**, under the same caveats | **No** | No credentials are bundled, read, or stored by plugin code. DSH provider credentials stay in DSH. |
| Context pressure (token counts, context window) | Yes, numeric values from DSH | No (not sent to the observer model) | Latest numeric pressure reading per workspace and session id | Used to recommend a handoff; panel display uses DSH's current report. |
| Session identifiers and handoff bookkeeping | Yes (opaque ids/timestamps) | Previous session id may appear in a handoff snapshot | Yes (`lastSessionId`, pressure/handoff records, `handoffRecommendedFromSessionId`) | Used to link a handoff to the previous conversation and evaluate scope-aware recommendations. |
| Handoff snapshot (effective observer notes + visual outcomes + model suggestions + artifact paths + manual-edit meta line) | Produced by the plugin from the effective snapshot | Sent as part of the new conversation's model context | Written to the DSH session log as a durable `user/message` (source kind `project-observer`); summary state in observer memory | Injected only when pressure/compaction recommends it from an in-scope conversation (or manually, including for excluded conversations). Does not include user message text or file excerpts; `modelAdvice` appears under `模型建议 / Model suggestions`. |

## What is read and what is excluded

Project Observer scans only the selected workspace directory with the Host's
local filesystem APIs. It does not use git and does not read files outside the
workspace root; symlinks are never followed.

Excluded from indexing and reading entirely:

- Hidden files and directories (names starting with `.`), including `.git/`.
- Symlinks.
- Dependency, build, cache, log, and tool-state directories: `node_modules`,
  `dist`, `build`, `out`, `coverage`, `target`, `vendor`, `venv`,
  `__pycache__`, `tmp`, `temp`, `logs`, `log`, `secrets`, `secret`, `codex`,
  `claude`, plus any names configured in `excludeDirs`.
- Lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock`,
  `go.sum`, and similar).
- Credential-looking filenames and extensions, including `credentials.json`,
  `prod.env`, `app.env.production`, `id_rsa`, `id_ed25519`, `*.pem`, `*.key`,
  `*.p8`, `*.p12`, `*.pfx`, `*.tfvars`, `*.tfstate`, `*.kdbx`, service-account
  and kube-config JSON/YAML files, and similar patterns.

Read as metadata only (path, size, timestamps, change action; content is never
read, hashed, or excerpted):

- Binary files (images, archives, Office/PDF documents, executables, fonts, and
  other binary extensions).
- Files larger than `maxFileBytes` (default 200 KB).
- Unknown or custom extensions that are not recognized text candidates.
- Generated/minified files (`.min.js`, `.map`, `.snap`).

Only admitted text candidates (known text/code extensions and common text file
names such as `README`, `LICENSE`, `Makefile`, `CONTRIBUTING.md`) within the
budgets (`maxScanFiles` 2000, `maxDepth` 6) are read for change detection and
excerpts.

### Secret-file caveats

Project Observer is **not a secret scanner**, and its exclusions are not a
security boundary:

- Exclusions are based on names, directories, extensions, and file type—not on
  content. There is no regex/keyword detection for credentials inside text.
- `.gitignore` is **not** consulted. A file ignored by git but not hidden,
  excluded, or credential-named may still be scanned.
- Sensitive content in an ordinary text file — for example `notes.txt`,
  `config.yaml`, `README.md`, or a project-specific filename — can be read,
  excerpted, and sent to the configured model route.
- Unusual credential filenames or extensions may not match the patterns and can
  be treated as project artifacts.
- Text candidates are read only up to the documented budgets, but everything
  admitted within those budgets is treated as project output.

Keep secrets outside observed workspaces, in hidden files (leading `.`),
excluded directories (for example `secrets/`), or directories added via
`excludeDirs`. Do not rely on Project Observer to redact project files.

## Snapshot revision and conversation scope

### Inline natural-language revision

The panel has no full edit form, no separate revision screen, and no
permanently visible per-spot edit buttons. The single entry is the footer **改这里 /
Fix this** toggle (shown only when the observer is enabled and has a baseline).
It enters pick mode, where the editable spots show **选这里 / Pick this**:
**总体判断 / Overall judgment**, **已经做出来的 / Already made**, **接下来会看到
什么 / What you'll see next**, **还需要留意 / Things to watch**, and **模型建议 /
Model suggestions** (sections and items), plus low-clutter section-level actions for
key files, handoff, and change summary. There are no edit actions on progress,
stage, confidence, pressure, scope, observer details, privacy, or status. In pick
mode a hint bar with Cancel appears, the footer button becomes **取消 / Cancel**,
the header switch locks, Escape cancels, and picking a spot opens the inline
composer there; closing it returns focus to the footer trigger. You describe the
fix in your own words (≤600 characters) and apply. A revision:

- makes one small auxiliary model request whose input is limited to: the
  selected spot's current content (the single item for an item target; that
  field only for a whole-field target), what you wrote, the bounded workspace
  title/path header, and — only for path-bearing targets (`milestones`,
  `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path index (paths
  only, no file contents). It never includes file contents or excerpts, other
  snapshot fields (including `modelAdvice` when it is not the target), previous
  notes beyond the selected spot, changed-file lists,
  chat/user/assistant/tool content, or conversation-scope metadata;
- validates and grounds the model's replacement: field shape/enums/ranges/list
  limits (`invalid-snapshot`), every cited path against the existing artifact
  index (`invalid-paths`), and item index against the fresh effective list
  (`invalid-target`). Any failure (`revision-failed`, invalid output, network)
  changes nothing;
- stores only the target field's override locally (`snapshotOverrides`, plus
  `snapshotEditedAt` when it changes). Revising one list item replaces that item
  in the fresh effective list and stores a whole-field override, so the whole
  list stays fixed against later automatic observations until revised again or
  reset to the observer version;
- does not scan the workspace, read file content, schedule an observation, or
  change observation counters. Main user-facing spots keep the visual, concrete
  outcome style; `modelAdvice` keeps the technical/professional layer and is the
  only target whose revision prompt may include technical guidance.

**Metric re-inference after judgment/outcome corrections.** `progress`, `phase`,
and `confidence` are observer-inferred and read-only in the panel. When the
revision target is `understanding`, `milestones`, `nextSteps`, or `risks`, the
Host runs one additional small isolated inference to re-derive those three
metrics from the updated effective snapshot and your words; it writes the
recalculated values to the observer **base** (not as overrides) and removes any
stale metric overrides, so the returned StateView shows them and later
observations keep updating them. The re-inference request contains only the
bounded workspace header, the updated user-facing judgment/outcome fields
(总体判断, completed outcome titles/statuses, upcoming outcome titles, risks),
the current metrics, and your instruction — no file contents, no artifact path
index, no chat content, and no scope metadata. It is best-effort: if it fails,
your revision still succeeds and the previous metrics stay. It is not triggered
for `modelAdvice`, `keyFiles`, `handoff`, or `changeSummary`, nor for direct
snapshot saves.

**What you write is user-authored text sent to the selected model route in the
revision request and is not stored in observer state. Do not include secrets or
sensitive data in what you write.** The resulting override is stored locally and
becomes part of the effective snapshot (`base + overrides`), which the panel,
later observer prompts (as previous notes), and handoff snapshots use. When
overrides exist, the handoff adds one meta line noting that manual edits take
precedence. Reset (in the compact manual-edit indicator under the overview)
clears `snapshotOverrides` and `snapshotEditedAt` only; it does not clear a
pending handoff recommendation or conversation scope. Re-grounding drops
override paths that no longer exist in the artifact index. The direct
full-snapshot API (`POST api/project-observer.snapshot`) remains for reset and
API writes; the panel uses inline revision and reset.

### Observed conversation scope

The scope controls live in the visible **观测对话范围 / Observed conversations**
section in the main panel after 还需要留意 and before the bottom collapsibles
(also shown for an empty baseline; the compact excluded-current notice still
appears near the top when the current conversation is excluded). Scope errors
surface inline in this always-visible section. The controls let you choose which
workspace conversations are observed. The Host handles only metadata:

- `excludedSessionIds` (the exclusion list), the requested session, and
  workspace metadata (`sessionIds`, and when available session headers such as
  id, creation time, origin, and seeded flag);
- no message content, no prompts, no assistant replies, no tool output, and no
  titles are read from the Host for scope;
- the browser may show conversation titles from DSH's standard session list
  (`useSessions`), but those titles stay in the browser and are never stored in
  observer state or sent to the observer model;
- excluded conversations are filtered out of scan scheduling, pressure updates,
  compaction recommendations, baseline catch-up, and automatic handoff. The
  observer's own committed handoff message event is still recorded for excluded
  conversations without a session origin, and manual injection into an
  excluded conversation remains available;
- the exclusion list and the session that armed a pending recommendation
  (`handoffRecommendedFromSessionId`) are stored locally; scope changes never
  call the model or scan the workspace;
- conversations with `side`/`subagent`/`rewind` origins are never auto-observed
  or auto-injected regardless of their scope switch (the panel marks them
  ineligible), and new conversations are included by default. The
  **Only this conversation** shortcut excludes the other conversations
  currently listed, not conversations created later;
- excluding the current conversation removes only its own events and automatic
  handoff from scope: periodic scans, manual refresh, and other in-scope
  conversations still update the shared workspace snapshot.

## What is sent to the model route

Project Observer makes auxiliary model requests through DSH's LLM service in
three cases: one observation request when an observation runs, one small
revision request per inline fix, and — only after you correct the overall
judgment, made outcomes, upcoming outcomes, or things to watch — one small
best-effort metric re-inference request. They all use the plugin's
configured `provider`/`model` pair when set; otherwise they resolve, in order,
the active session's model selection for that workspace, the deployment default
model, or the first available provider/model. They do not reuse the main
conversation history, do not pass a main-session `sessionId`, and do not write
to the main session log.

The observation prompt contains only:

- The observer system instruction and output format description.
- The workspace title and absolute path, observation time, and trigger reason.
- For a baseline: a bounded file listing and up to `maxBaselineFiles` (default 6)
  representative text-file excerpts.
- For a delta: the changed/added/deleted path list, and up to `maxDeltaFiles`
  (default 12) excerpts of changed text files.
- The observer's own previous notes — the effective snapshot: the observer base
  plus any revised/overridden snapshot fields (总体判断 / Overall judgment, phase,
  progress, confidence, milestones, key files, nextSteps, risks, handoff,
  modelAdvice). The prompt asks for visual, concrete outcome language in the main
  fields and keeps the technical/professional layer in `modelAdvice`.
- A closing JSON-output instruction.

It never contains user requests, chat messages, assistant text, tool calls,
tool results, attachments, session logs, or file excerpts excluded by the rules
above, and it does not contain conversation-scope metadata (the excluded list
or conversation list). The workspace's absolute path is included, so avoid enabling Project
Observer on workspaces whose directory names reveal information you do not want
sent to the model provider.

An inline revision request contains only:

- A short system instruction to revise exactly one snapshot location and return
  only `{ "value": <new value> }`, with visual/outcome style rules for main
  fields; when the target is `modelAdvice`, it keeps the technical/professional
  layer (concrete implementation guidance, technical risks, what to inspect).
- The selected location name and whether it is an item (`field`, optional
  `index`).
- The current content of the selected location only (the single item for an item
  target; that field only for a whole-field target), bounded like the field
  limits.
- What you wrote in the composer (trimmed, non-empty, ≤600 characters).
- The bounded workspace title and absolute path.
- For path-bearing targets only (`milestones`, `nextSteps`, `keyFiles`,
  `modelAdvice`): a bounded relative-path index (about 150 paths / 3000
  characters; paths only, no file contents).

The revision request never contains file contents or excerpts, other snapshot
fields (including `modelAdvice` when it is not the target), previous observer
notes beyond the selected location, changed-file lists, user/assistant/tool chat
content, attachments, or conversation-scope metadata. What you write is
user-authored text: **do not include secrets or sensitive information.** Your
text is not stored in observer state; the resulting override is stored locally
and later included in observer prompts and handoff snapshots.

A metric re-inference request (only after you correct 总体判断 / 已经做出来的 /
接下来会看到什么 / 还需要留意) contains only: the bounded workspace title/path
header, the updated overall judgment, completed outcome titles/statuses,
upcoming outcome titles and things to watch, the current `progress`/`phase`/
`confidence`, and your instruction. It never includes file contents or excerpts,
the artifact path index, `keyFiles`/`modelAdvice`/`handoff`/`changeSummary`,
previous notes, chat/tool content, or conversation-scope metadata.

The request goes to the model provider configured in DSH for the chosen route.
That provider's own privacy policy and data handling apply. Choose the route
(for example with the `provider`/`model` config or DSH provider settings) that
matches your data requirements. Project Observer itself has no external
endpoints, no telemetry, and no update checks.

## Local storage and retention

Observer memory is stored on the Host machine at:

```
$DSH_HOME/state/project-observer/state.json
```

(`DSH_HOME` defaults to `~/.dsh`; the plugin uses DSH's profile home when
available.)

- **Permissions:** directory `0700`, state file `0600` on POSIX systems. Windows
  does not enforce POSIX mode bits.
- **Contents per workspace:** workspace id/title/path, enabled flag, observation
  status/timestamps/counters, artifact metadata index, observer notes (including
  `modelAdvice` and observer-base metrics `progress`/`phase`/`confidence`) and
  handoff brief, snapshot overrides (`snapshotOverrides`, including overridden
  `modelAdvice`; no persistent metric overrides — stale ones are cleared by
  recompute) and edit time (`snapshotEditedAt`),
  excluded conversation IDs (`excludedSessionIds`) and scope metadata, recent
  change list, journal summaries, numeric pressure reading, handoff bookkeeping
  (including `handoffRecommendedFromSessionId`), and opaque session identifiers.
  The persisted `observer` object holds the observer base; overrides are stored
  separately.
- **Not stored:** raw file excerpts, user messages, assistant messages, tool
  output, conversation titles, what you type into a 改这里 composer, or
  credentials.
- **Writes:** debounced and atomic (temporary file plus rename).
- **Retention:** state persists across restarts until you delete it. Disabling
  the observer for a workspace stops scanning and model calls but keeps that
  workspace's memory. Uninstalling the bundle also leaves the state file in
  place; delete `$DSH_HOME/state/project-observer/state.json` to erase observer
  memory completely. A missing state file is treated as empty memory.
- **Session history:** a handoff snapshot that was injected into a conversation
  is a durable message in that DSH session log. Deleting observer state or
  uninstalling the plugin does not remove messages already in session history;
  manage session history through DSH.

## User controls

- **Opt-in per workspace.** Observation starts only after you enable it. Adding a
  workspace shows a one-time prompt for newly added workspaces; choosing **Not
  now** leaves the observer off, and you can enable it later from the
  right-sidebar guide entry or panel. Workspaces that existed before installation
  are not prompted or enabled automatically.
- **Disable or pause.** Turn the panel switch off to stop scanning and abort any
  in-flight model call; memory is kept. Re-enable to resume.
- **Manual refresh only when needed.** The panel's **Observe now** action scans
  immediately; it calls the model only when files changed or no baseline exists.
  Periodic scans make no model call when nothing changed.
- **Fix a wrong spot in your own words.** Click the footer **改这里 / Fix this**
  (enabled + baseline only), pick the spot (**选这里 / Pick this**) on 总体判断,
  已经做出来的, 接下来会看到什么, 还需要留意, or 模型建议 (sections or items), or use
  the low-clutter section-level actions for key files, handoff, and change summary;
  describe the fix naturally (≤600 characters), and apply. Pick mode shows a hint
  bar with Cancel, locks the header switch, lets Escape cancel, and restores focus
  to the footer trigger when the composer closes. Only that spot changes; what you
  wrote and that spot's current content (plus a bounded path index for path-bearing
  spots, including `modelAdvice`) are sent to the selected model route. What you
  write is not stored, and the resulting override is stored locally and later sent
  in observer prompts and handoff snapshots. Do not include secrets or sensitive
  information. **还原观测者版本 / Reset to observer version** (in the manual-edit
  indicator under the overview, two-step confirm; disabled while picking or
  composing) clears overrides and restores the latest observed values without
  clearing a pending handoff recommendation. See
  [Snapshot revision and conversation scope](#snapshot-revision-and-conversation-scope).
- **Inferred metrics are read-only.** Progress, stage, and confidence have no
  edit actions in the panel (and pressure is never editable); a hint explains
  they are inferred by the observer. When you correct 总体判断, 已经做出来的,
  接下来会看到什么, or 还需要留意, the plugin re-infers those metrics from your
  updated snapshot and your words (best-effort) and updates the read-only
  overview automatically.
- **Choose observed conversations.** The visible **观测对话范围 / Observed
  conversations** section toggles which workspace conversations are in scope (it is
  also visible before the first baseline). Excluded conversations stop triggering
  scans, pressure updates, and automatic handoff immediately; manual injection
  remains available. Side/subagent/rewind rows are ineligible and never
  auto-trigger observation or automatic handoff; new conversations are included by
  default; **Only this conversation** excludes only the conversations listed now.
  Periodic scans and manual refresh still
  update the shared snapshot when the current conversation is excluded. Scope
  metadata is local and never includes message content.
- **Skip the technical layer if you like.** The main panel keeps the visual
  picture (overall judgment, what has been made, what you'll see next, what to
  watch); `modelAdvice`, key files, handoff, and recent changes are in
  the bottom **模型建议 / Model suggestions** collapsible. File paths are still
  stored and sent in handoff snapshots as described above.
- **Control automatic handoff.** Set `autoHandoff: false` to disable automatic
  first-message handoff; manual injection from the panel remains available.
- **Control panel auto-open.** Set `autoOpen: false` to stop the browser from
  opening the observer tab automatically.
- **Choose the model route** with `provider` + `model`, or through DSH model
  settings.
- **Limit scope and budgets.** Add excluded directories with `excludeDirs` and
  adjust `maxScanFiles`, `maxDepth`, `maxFileBytes`, `maxExcerptChars`,
  `maxBaselineFiles`, `maxDeltaFiles`, `maxPromptChars`, `scanIntervalMs`, and
  `pressureThreshold` in the profile patch. See the README for defaults and
  ranges.
- **Erase memory.** Delete `$DSH_HOME/state/project-observer/state.json` while
  DSH is not running (or after disabling the workspace observer).

## Scope notes

- Local filesystem observation only. Project Observer reads the workspace path on
  the Host machine; remote execution hosts and remote workspaces are not
  verified.
- Observer estimates (progress, stage, confidence), the visual "what you'll see
  next" outcomes, and `modelAdvice` suggestions are inferred from artifacts by a
  model and may be incomplete or wrong. They are not user instructions; the
  observer-owned metrics keep being re-inferred after corrections and later
  observations.
- The browser half talks only to the same-origin authenticated DSH routes
  (`/api/project-observer.*`); it loads no external fonts, scripts, images, or
  analytics.
- See [SECURITY.md](SECURITY.md) for the threat model and vulnerability reporting
  process, and [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for DSH version
  support.
