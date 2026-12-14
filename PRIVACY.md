# Privacy

Project Observer is a **local-first** DeepSeek Harness (DSH) plugin. This
document describes exactly what it reads, what it sends, what it stores, and what
it never touches, so you can decide whether it fits your data and privacy
requirements.

## Summary

- Project Observer runs an independent **project observer** over the workspace
  you enable. It reads **workspace artifact files only**.
- It does **not** read or send user messages, assistant replies, tool calls and
  outputs, attachments, or session logs.
- It sends one auxiliary request through DSH's configured model route when an
  observation runs. That request contains workspace artifacts (file listings,
  change summaries, and text excerpts) plus the observer's own previous notes.
- It stores observer memory locally at
  `$DSH_HOME/state/project-observer/state.json` (POSIX mode `0600` inside a
  `0700` directory).
- There is **no telemetry**, no analytics, no external service of its own, and no
  network call from plugin code other than the DSH-configured model request.
- The observer is **not a secret scanner**. See the caveats below.

## Data-flow table

| Data | Read by Project Observer? | Sent to model route? | Stored locally? | Notes / retention |
| --- | --- | --- | --- | --- |
| Workspace file listings (relative paths, sizes, change actions) | Yes | Yes, when an observation runs | Index of paths, sizes, mtimes, ctimes and change-detection SHA-1 hashes | Retained per workspace in local state until the file is deleted. |
| Text excerpts of changed/representative files (bounded) | Yes, only admitted text candidates | Yes, when an observation runs | **No** — excerpts are not persisted by the plugin | Sent inside the observation prompt; capped by `maxExcerptChars`, `maxBaselineFiles`, `maxDeltaFiles`, `maxPromptChars`. |
| Workspace title and absolute path | Yes | Yes, in the prompt header | Workspace id, title, path | Stored in observer memory and shown in the panel. |
| Observer's own previous notes (understanding, phase, progress, confidence, milestones, key files, next steps, risks, handoff) | Yes (from observer memory) | Yes, as previous context | Yes | Observer-generated text, not user content; retained in local state until the file is deleted. |
| User messages, prompts, chat history, assistant replies | **No** | **No** | **No** | Never read for prompt content or stored. |
| Tool calls and tool outputs, terminal output, attachments, session logs | **No** | **No** | **No** | Project Observer does not read test stdout, terminal output, or session logs. |
| Credentials, API keys, tokens, private keys | **No**, subject to the exclusion caveats below | **No**, under the same caveats | **No** | No credentials are bundled, read, or stored by plugin code. DSH provider credentials stay in DSH. |
| Context pressure (token counts, context window) | Yes, numeric values from DSH | No (not sent to the observer model) | Latest numeric pressure reading per workspace and session id | Used to recommend a handoff; panel display uses DSH's current report. |
| Session identifiers and handoff bookkeeping | Yes (opaque ids/timestamps) | Previous session id may appear in a handoff snapshot | Yes (`lastSessionId`, pressure/handoff records) | Used to link a handoff to the previous conversation. |
| Handoff snapshot (observer notes + artifact paths) | Produced by the plugin | Sent as part of the new conversation's model context | Written to the DSH session log as a durable `user/message` (source kind `project-observer`); summary state in observer memory | Injected only when pressure/compaction recommends it (or manually). Does not include user message text or file excerpts. |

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

## What is sent to the model route

When an observation runs, Project Observer makes one auxiliary model request
through DSH's LLM service. The request uses the plugin's configured
`provider`/`model` pair when set; otherwise it resolves, in order, the active
session's model selection for that workspace, the deployment default model, or
the first available provider/model. It does not reuse the main conversation
history, does not pass a main-session `sessionId`, and does not write to the
main session log.

The observation prompt contains only:

- The observer system instruction and output format description.
- The workspace title and absolute path, observation time, and trigger reason.
- For a baseline: a bounded file listing and up to `maxBaselineFiles` (default 6)
  representative text-file excerpts.
- For a delta: the changed/added/deleted path list, and up to `maxDeltaFiles`
  (default 12) excerpts of changed text files.
- The observer's own previous notes (understanding, phase, progress, confidence,
  milestones, key files, next steps, risks, handoff).
- A closing JSON-output instruction.

It never contains user requests, chat messages, assistant text, tool calls,
tool results, attachments, session logs, or file excerpts excluded by the rules
above. The workspace's absolute path is included, so avoid enabling Project
Observer on workspaces whose directory names reveal information you do not want
sent to the model provider.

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
  status/timestamps/counters, artifact metadata index, observer notes and handoff
  brief, recent change list, journal summaries, numeric pressure reading,
  handoff bookkeeping, and opaque session identifiers.
- **Not stored:** raw file excerpts, user messages, assistant messages, tool
  output, or credentials.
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
- Observer estimates and next steps are inferred from artifacts by a model and
  may be incomplete or wrong. They are not user instructions.
- The browser half talks only to the same-origin authenticated DSH routes
  (`/api/project-observer.*`); it loads no external fonts, scripts, images, or
  analytics.
- See [SECURITY.md](SECURITY.md) for the threat model and vulnerability reporting
  process, and [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for DSH version
  support.
