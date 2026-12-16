# Security policy

Project Observer is a DeepSeek Harness (DSH) plugin that runs an independent
project observer over a workspace's file artifacts. This policy explains which
versions receive security fixes, how to report a problem privately, and what
the plugin's security boundaries are.

## Supported versions

| Version | Status | Notes |
| --- | --- | --- |
| `1.2.0` (Project Observer) | Supported | Tested with DSH `0.3.0-rc.2`. |
| `1.0.x` | End of life | Upgrade to `1.2.0`; no further fixes are planned for 1.0.x. |

This policy covers Project Observer 1.2.x. Security fixes are delivered in new
versions; upgrade to the latest fixed version.

## Reporting a vulnerability

Please report security issues **privately**; do not open a public issue, pull
request, or discussion for a vulnerability or an exposed secret.

- **Preferred:** open a private report through GitHub Security Advisories on the
  repository: go to the **Security** tab and choose **Report a vulnerability**.
- If private reporting is not yet enabled on the repository, open a minimal
  public issue that asks the maintainers to enable a private channel, **without
  including any vulnerability details or secrets**.
- If the repository has been renamed or moved, use the Security tab of the
  current repository.

Please include:

- Project Observer version (`1.2.0`), DSH version (for example `0.3.0-rc.2`),
  and deployment (Desktop or Web, operating system).
- Affected component: Host plugin, observer engine, browser panel/modal, local
  state file, handoff injection, or routes.
- Impact and a minimal reproduction. Redact tokens, personal paths, workspace
  contents, and session content; use synthetic workspaces and dummy values.
- Whether any project file excerpts or other data may have left the machine
  through the configured model route.
- Any suggested fix or mitigation.

Reports in English or Chinese are welcome. We will acknowledge reports on a
best-effort basis, coordinate disclosure with you, and credit reporters who
wish to be named. There is no bug bounty program.

## Scope

**In scope**

- The Host plugin (`index.js`, `src/*.js`), the browser half (`client.js`), the
  bundle patch (`cordis.patch.yml`), locale files, icon, and package metadata.
- The authenticated Host routes (`/api/project-observer.state`,
  `/api/project-observer.enable`, `/api/project-observer.refresh`,
  `/api/project-observer.inject`, `/api/project-observer.snapshot`,
  `/api/project-observer.revise`, `/api/project-observer.scope`) and their
  authorization.
- The inline revision path (footer **改这里 / Fix this** → pick mode **选这里 / Pick
  this** → inline composer → `api/project-observer.revise`): target/instruction
  validation, the revision model call's input boundary (selected spot + user's
  words + header + bounded path index only), technical layer/target handling for
  `modelAdvice`, atomic rejection of invalid paths/shapes/targets/model failures,
  override persistence/re-grounding, manual-edit treatment in prompts and
  handoffs, and the built-in best-effort metric recompute (bounded input;
  base-metric application; stale metric overrides cleared; ordinary revisions of
  `modelAdvice`/`keyFiles`/`handoff`/`changeSummary` and direct snapshot saves
  never trigger it).
- The pick-mode/scope-disclosure UI changes: one footer **改这里 / Fix this** toggle
  entering pick mode (**选这里 / Pick this** actions, pick hint bar/Cancel, header
  lock, Escape and focus restoration), the visible **观测对话范围 / Observed
  conversations** section, and the reorganized **观测信息与隐私 / Details & privacy**
  collapsible. These are client-side presentation changes: they add no route,
  payload, local state field, or model input, and the picker sends nothing until
  Apply posts `revise`.
- The observer-inferred metrics path: `progress`/`phase`/`confidence` are
  read-only in the panel (no 改这里), pressure is never editable, and the panel
  never sends metric targets to `revise`.
- The direct full-snapshot/reset path (`api/project-observer.snapshot`):
  `modelAdvice` and field/path validation, reset semantics, and local-only
  validation on save.
- The observed-conversation scope path: metadata-only scope reads, exclusion
  filtering of events/pre-step/auto-handoff, and the fact that scope never
  reads message content or enables any new access.
- The handoff snapshot path: eligibility checks, injection timing, message
  framing, and path validation of model-cited files.
- Local observer memory under `$DSH_HOME/state/project-observer/state.json`:
  file permissions, write handling, and data that should or should not be
  stored.
- Observed-file exclusions and reading limits where the implementation
  contradicts the documented privacy boundaries in [PRIVACY.md](PRIVACY.md).

**Out of scope**

- Vulnerabilities in DeepSeek Harness itself, its model providers, or other
  plugins. Report those to the respective maintainers.
- The model provider's handling of data after a request reaches the configured
  route (see [PRIVACY.md](PRIVACY.md)).
- Secrets or sensitive content deliberately placed inside ordinary workspace
  text files. Project Observer is **not a secret scanner**; see the caveats
  below. Reports that a *documented* exclusion (hidden paths, excluded
  directories, credential filename patterns, binary/large/unknown-extension
  files) failed to hold are in scope.
- Social engineering, physical access, or an already-compromised host account.
- Denial of service from scanning a very large workspace beyond the documented
  file, depth, and prompt budgets (a bypass of those budgets is in scope).
- Third-party services, GitHub itself, or installation tooling (`pnpm`, `dsh`)
  outside this repository.

## Security model and boundaries

- **Least data access.** The observer reads only workspace artifact files. It
  never reads user messages, assistant replies, tool transcripts, attachments,
  or session logs for prompt content. Session events are used only for
  scheduling, numeric token pressure, and recognizing the plugin's own handoff
  messages by type and source kind.
- **Separate model context.** Observation, inline revision, and (after
  judgment/outcome corrections) metric recompute run as small auxiliary requests
  through DSH's configured LLM service; they do not reuse the main conversation
  history and do not write to the main session log. The only model-visible
  content the plugin adds to a conversation is the handoff snapshot.
- **No write access to projects.** The plugin does not modify workspace files,
  invoke tools, or execute model output. Observer output is parsed as JSON; cited
  file paths are validated against the current workspace artifact index and
  invalid, absolute, traversal, or missing paths are dropped.
- **Inline revisions stay bounded and grounded.** The single footer **改这里 / Fix
  this** toggle and pick mode (**选这里 / Pick this**) only choose which spot to
  edit; selecting a spot sends nothing. `POST api/project-observer.revise` makes
  one small revision model call whose input is limited to the selected spot's
  current content, the user's own words (≤600 characters), the bounded workspace
  header, and — for path-bearing spots (`milestones`, `nextSteps`, `keyFiles`,
  `modelAdvice`) — a bounded relative-path index (paths only). It never includes file contents or excerpts,
  other snapshot fields (including `modelAdvice` when it is not the target),
  previous notes beyond the selected spot, changed-file lists, chat content, or
  scope metadata, and it never scans the workspace or reads files. Main
  user-facing spots keep the visual, outcome-oriented style; only a
  `modelAdvice` target keeps the technical/professional layer and gets technical
  guidance. The returned value must satisfy the target field's shape/limits
  (`invalid-snapshot`) and cite only grounded paths (`invalid-paths`); invalid
  targets (`invalid-target`), invalid output, or model failures
  (`revision-failed`) change nothing atomically. Overrides are stored locally
  and re-grounded when cited paths disappear; an item revision stores a
  whole-field override for that list. What the user writes in the composer is
  sent to the model route and not stored; panel copy warns not to include
  sensitive information.
- **Metric recompute is bounded and best-effort.** After a successful revision
  of `understanding`, `milestones`, `nextSteps`, or `risks`, the Host runs one
  small isolated inference to re-derive `progress`/`phase`/`confidence` from the
  updated effective snapshot and the user's instruction. Its input is only the
  bounded workspace header, the updated user-facing judgment/outcome fields
  (总体判断, completed outcome titles/statuses, upcoming outcome titles, risks),
  current metrics, and the user's instruction — no file contents/excerpts, **no
  artifact path index**, no `keyFiles`/`modelAdvice`/`handoff`/`changeSummary`,
  no chat/tool content, and no scope metadata. Output is validated/tolerant;
  recalculated metrics are written to the observer **base** (never as
  persistent manual overrides) and stale metric overrides are cleared so later
  observations keep updating them. Recompute failure is logged and ignored: the
  revision still succeeds with metrics unchanged, and the user's edit is never
  discarded. The panel shows these metrics read-only with an automatic
  re-inference hint and exposes no edit actions for them or for pressure.
- **Direct full-snapshot writes stay local.** `POST
  api/project-observer.snapshot` validates a complete editable snapshot's field
  shapes (including `modelAdvice`) and every cited path against the existing
  artifact index; any invalid path or field rejects the whole write atomically,
  with no model call, scan, or file read. The panel uses it only for reset
  (`reset: true`), which clears only `snapshotOverrides`/`snapshotEditedAt`.
- **Conversation scope is metadata-only.** The scope controls are shown in the
  visible **观测对话范围 / Observed conversations** section (hidden when the Host
  sends no `observer.scope`). Scope uses session IDs, timestamps, validated
  origin, seeded flag, and the exclusion list from existing workspace metadata; it
  never reads prompts, messages, tool output, or session logs.
  Excluded conversations are filtered out of scan scheduling, pressure,
  compaction recommendations, baseline catch-up, and automatic handoff; the
  observer's own committed handoff message event is still recorded. Manual
  injection remains an explicit panel action for any live session, including
  excluded ones. Sessions with a `side`/`subagent`/`rewind` origin never
  auto-trigger observation or automatic handoff regardless of their scope
  switch. Conversation titles are rendered only in the browser from DSH's
  session list and are never sent to the observer model.
- **Safe rendering.** Headings, paragraphs, lists, code blocks, inline code, and
  bold text from observer output are rendered as React elements. Model output is
  not injected as raw HTML, and links are not rendered as clickable anchors.
- **Authenticated routes only.** The Host registers exact routes on DSH's shared
  `/api` channel through `ctx.connection.fetch.register`; the browser calls them
  with same-origin relative URLs. The plugin opens no additional listener and
  makes no external network request of its own. The only outbound model traffic
  is the auxiliary observation, revision, and metric-recompute requests executed
  by DSH's LLM service on the configured route.
- **Local state file.** Observer memory is stored at
  `$DSH_HOME/state/project-observer/state.json` with POSIX mode `0600` inside a
  `0700` directory. It stores workspace paths/titles, file metadata, observer
  notes (including `modelAdvice` and observer-base metrics
  `progress`/`phase`/`confidence`), snapshot overrides (including
  `modelAdvice`; no persistent metric overrides — stale metric overrides are
  cleared by recompute) and edit time, conversation scope metadata and exclusion
  list, the handoff brief, numeric pressure readings, session identifiers, and
  handoff bookkeeping. It does **not** store raw file excerpts, user messages,
  conversation titles, what the user typed into a 改这里 composer, or
  credentials. Treat the file as sensitive: it reveals project structure,
  observer notes, user-authored snapshot edits, and session identifiers. On
  Windows, POSIX mode bits are not enforced.
- **No bundled secrets.** The repository and package contain no API keys, tokens,
  certificates, or user-specific configuration. The optional `provider`/`model`
  plugin configuration holds route identifiers only; model credentials remain in
  DSH provider settings and are never read or stored by Project Observer.
- **Handoff hygiene.** Automatic handoff requires an enabled workspace, a
  completed briefing, a context-pressure or compaction recommendation, an
  eligible new top-level conversation, an in-scope conversation, and
  `autoHandoff: true`. Subagent, side, rewind, seeded, and fork-inherited
  sessions are ineligible. Manual injection is an explicit panel action. Handoff
  content is labeled as inferred project state, not as a user instruction, and
  messages use source kind `project-observer`. The handoff carries the visual
  outcomes, `模型建议 / Model suggestions` (`modelAdvice`), key files, risks, and
  recent changes; when snapshot fields were revised or overridden it adds one
  meta line noting that manual edits take precedence over observer inference;
  the body length cap still applies. The main panel view hides file/evidence
  paths, but grounded paths remain in state and in the bottom 模型建议 collapsible
  and handoff.
- **Scrubbing and hygiene.** `scripts/verify.mjs` (run by `npm run check`)
  performs a repository scan for common secret patterns and personal absolute
  paths; `.gitignore` excludes environment files, key material, and local state.
  These are preventive checks, not a guarantee.

## Handling secrets and workspace data

- Do not put API keys, private keys, passwords, tokens, or personal data in the
  plugin configuration, test fixtures, issues, or commits. Use synthetic values
  in tests and examples.
- Keep credentials outside observed workspaces, or in paths that Project Observer
  does not read: hidden files/directories (leading `.`), excluded directories
  such as `secrets/`, and common credential filenames/extensions. Use
  `excludeDirs` in the plugin configuration for project-specific directories.
- Watch out for the documented caveats: Project Observer does not consult
  `.gitignore`, does not detect secrets by content, and will read small
  text-candidate files with ordinary names even if they contain sensitive
  material. A credential in `notes.txt`, `README.md`, or `config.yaml` can be
  excerpted and sent to the configured model route.
- If you believe a credential was exposed through an observation request, rotate
  it first, then report the issue privately as described above.

## Known limitations and threat considerations

- **Indirect prompt injection from workspace artifacts.** The observer model
  reads project files. A malicious or compromised repository can contain text
  that tries to steer the observer's output, which may then appear in a handoff
  snapshot. The plugin frames the snapshot as inferred state and validates cited
  paths, but it cannot make untrusted content trustworthy. Treat handoffs for
  untrusted workspaces with the same caution as the files themselves.
- **Model output is untrusted.** The observer's progress/stage/confidence
  estimates, overall judgment, visual "what you'll see next" outcomes, risks,
  and `modelAdvice` suggestions are inferred and may be wrong or incomplete. The
  metrics are observer-owned and read-only in the panel; recomputed metrics are
  validated and clamped, and a failed recompute never blocks or discards the
  user's revision. Do not rely on any observer output as authorization for
  destructive actions.
- **Composer text and overrides are user input.** What the user writes in a
  改这里 composer (opened from the single footer pick-mode flow) is sent to the
  selected model route in the revision request,
  and the resulting override is validated for field shape and path existence
  only, then sent to the observer model as previous notes and included in
  handoffs. Do not put secrets or sensitive data into the composer. A malicious
  workspace cannot change overrides on its own — only an authenticated panel
  action can — and revision requests exclude file contents, but the selected
  spot's current content may be model-generated and the observer model may treat
  manual corrections as strong hints, by design.
- **Scope metadata is not content.** Excluding a conversation changes only which
  conversations' events may schedule observation, update pressure, or arm a
  handoff. It does not read, expose, or filter message content, and a manually
  injected handoff can still be sent into an excluded conversation.
- **Local filesystem scope.** The observer reads the workspace path on the Host
  machine. Remote execution hosts and remote workspaces are not verified; the
  plugin does not follow symlinks or escape the workspace root.
- **Independent audit.** Project Observer has not undergone an independent
  security audit. Review the code before installing.
- **CI does not boot DSH.** Automated checks cover static verification and unit
  tests with fake DSH services; live browser rendering, real model calls, and
  authenticated route roundtrips are verified manually in DSH and are not
  exercised by CI.

## Disclosure

We follow coordinated disclosure: we will work with you on a fix and a timeline
before public details are published, and we may publish a GitHub Security
Advisory and a fixed version when a fix is available.
