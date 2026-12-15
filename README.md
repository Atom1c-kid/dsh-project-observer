# Project Observer

> A separate-context project observer for DeepSeek Harness (DSH): it reads only project artifacts, records a grounded progress assessment, and hands a concise briefing to a new conversation when context fills up.

**English** · [简体中文](README.zh.md) · [Bilingual project site ↗](https://atom1c-kid.github.io/dsh-project-observer/?lang=en) · [Watch the 56-second film ↗](https://atom1c-kid.github.io/dsh-project-observer/?lang=en#film)

[![CI](https://github.com/Atom1c-kid/dsh-project-observer/actions/workflows/ci.yml/badge.svg)](https://github.com/Atom1c-kid/dsh-project-observer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0B1C2E?style=flat-square)](LICENSE)
[![DSH ^0.3.0-rc.2](https://img.shields.io/badge/DSH-%5E0.3.0--rc.2-2F63D4?style=flat-square)](docs/COMPATIBILITY.md)
[![Runtime dependencies: 0](https://img.shields.io/badge/dependencies-0-0E8F80?style=flat-square)](package.json)

<p align="center">
  <img src="docs/preview.svg" alt="Project Observer turns project artifacts into a verified handoff briefing in the DSH right-sidebar panel" width="820">
</p>

**Jump to:** [Why](#why-project-observer) · [Features](#features-at-a-glance) · [Install](#installation) · [Privacy](#privacy-and-local-data) · [Configuration](#configuration) · [Compatibility](#compatibility-and-versioning) · [Limitations](#known-limitations)

- **Chinese name:** 项目观测者（预览版）
- **Package:** `dsh-project-observer`
- **Version:** `1.0.1`
- **DSH compatibility:** `^0.3.0-rc.2` (verified on DSH `0.3.0-rc.2`)
- **License:** [MIT](LICENSE)
- **Runtime dependencies:** none

Project Observer is an independent, evidence-oriented project observer. It keeps its own model context and local memory, never reads user requests or chat history, and shows what it understands in a dedicated right-sidebar panel. When the previous conversation approaches its context limit (or DSH compacts it), Project Observer can attach a handoff snapshot to the first step of a new conversation so the next agent can continue from a validated briefing instead of rescanning the whole project.

> **Verification scope.** The Host, browser registration, local state, handoff gating, and file-path grounding are covered by automated tests and verified against DSH `0.3.0-rc.2`. Rendered browser QA and live provider calls are not exercised in CI; see [Known limitations](#known-limitations) and [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Why Project Observer

Long engineering conversations lose working context when the window fills. Restarting usually means asking the agent to rescan the repository and rebuild an understanding that already existed. Project Observer separates that understanding from the main conversation:

- **Separate context.** Observer memory and the auxiliary model request are independent of the main session history and its token budget.
- **Artifacts only.** It reads workspace files and the observer's own previous notes. It does not read user prompts, chat messages, tool transcripts, or attachments.
- **Grounded file references.** Observations ask for `keyFiles`, milestone `evidence`, and per-step `files`. The Host validates every cited path against the current artifact index and drops invented, absolute, traversal, or stale paths.
- **Clear, professional assessment.** Each observation reports observed understanding, phase, estimated progress, evidence confidence, milestones, recommended next steps, key files, risks, and a handoff summary.
- **Local privacy.** Observer memory lives only on this machine at `$DSH_HOME/state/project-observer/state.json` (mode `0600`). There is no telemetry or extra network call; the only outbound data is the artifact listing/excerpts sent to the DSH model route you configured.
- **Opt-in at workspace creation.** New workspaces get a one-time enable prompt. Existing workspaces can opt in from the right-sidebar Project Observer guide entry or the panel toggle.

## Features at a glance

| Area | Behaviour |
|---|---|
| Observation triggers | First baseline, periodic scan, end-of-turn/workspace-change debounce, manual refresh. No model call when no artifacts changed. |
| Right sidebar | Dedicated Project Observer tab with observed understanding, estimated progress, confidence, phase, milestones (with evidence), recommended next steps (with files), key files, risks, recent changes, handoff status, pressure status, and observer details. |
| Workspace opt-in | Modal on newly created workspaces; guide entry and panel toggle for existing workspaces; auto-open is guarded (narrow viewports, other open content tabs, user-closed tabs). |
| Handoff | Automatic only after a pressure/compaction recommendation; manual injection is always available. The handoff is a durable logged `user/message` with `source.kind = "project-observer"`, rendered as an injected context row rather than a user bubble. |
| File paths | Relative paths are grounded in the scanned artifact index; `keyFiles` fall back to scanner-selected files when the model cites none validly. |
| Local state | Debounced atomic JSON under `$DSH_HOME/state/project-observer/state.json`; disabling keeps memory, deleting the file clears it. |
| Compatibility | Volatile DSH Host APIs are isolated in `src/dsh-bridge.js`; contracts are versioned in `src/contract.js`; see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md). |
| Presentation | Bilingual READMEs, a static English/中文 project site with an in-page language switch, an embedded 56-second product film, and GitHub Pages deployment, plus localized Plugin Manager detail documents. |

## Requirements

- DeepSeek Harness `0.3.0-rc.2` or a compatible `0.3.x` host that satisfies `engines.dsh: ^0.3.0-rc.2` and provides the standard Host services (`llm`, `connection`, `workspaceRegistry`, `agents`, `sessions`, `sessionProjections`) and browser slots.
- No runtime npm dependencies.
- Node.js 24+ is recommended for running the test suite and verification scripts.

## Installation

Project Observer is distributed as a DSH plugin bundle from GitHub. The package root is the bundle directory (`package.json` carries `dsh.bundle.patch`).

### Install in DSH

1. Open **DSH → Plugins → Add plugin**.
2. Enter this repository's Git URL, the path/URL of the packaged tarball, or the absolute path of a local checkout. DSH's **Add plugin** accepts a package name, Git address, tarball, or absolute local path.
3. For a source install, clone the repository or download and extract the package first, then select/enter that local directory.
4. After installation, the installed bundle/plugin row shows `dsh-project-observer` / `project-observer` and is active.

### From a local checkout

In a local checkout, run `npm run check`, then choose **Plugins → Add plugin** and select the directory (or use `plugin_manager install_bundle` with the absolute directory path).

## Quick start

1. **Create a new workspace** in DSH. When the workspace appears, Project Observer shows a one-time opt-in prompt: *“Enable Project Observer for ‘<workspace>’?”* Choose **Enable observer**.
2. **Or open an existing workspace**: expand the right sidebar → click the **Project Observer** card in the guide → switch Project Observer on in the panel.
3. Project Observer scans the workspace, establishes its first baseline, and updates the panel. You can also click **Observe now** at any time.
4. Continue working. Project Observer rescans after turns/workspace changes and refreshes itself periodically, calling its auxiliary model only when artifacts changed.
5. When context pressure reaches the threshold (default 80%) or DSH reports compaction, the panel recommends a handoff and shows **Continue in a new conversation**. Open a new conversation in the workspace; on the first message, Project Observer splices its handoff snapshot after the user prompt.
6. You can also click **Inject into conversation** to queue the snapshot into the current conversation's next step/turn; the panel shows pending status until the message is committed.

The first baseline request is skipped for a completely empty workspace. A new conversation with no pressure/compaction recommendation receives **no** automatic injection; use the panel's manual inject action if you want the briefing anyway.

## Panel actions

| Control | Behaviour |
|---|---|
| Enable observer / Disable observer | Turns observation on/off for the current workspace. Disabling aborts an in-flight model call and keeps existing local memory. |
| Observe now | Scans immediately. Calls the model only if artifacts changed or no baseline exists yet. |
| Inject into conversation | Queues the handoff snapshot into the next admitted step/turn. Pending clears when the logged observer message appears, or when the message is discarded/rejected. |
| Continue in a new conversation | Appears when a pressure recommendation is armed. Opens a new DSH session in the current workspace; the first message receives the handoff when `autoHandoff` is on. |

## Handoff behaviour

- **Gating.** Automatic handoff requires: enabled workspace, a completed briefing, a top-level non-seeded new conversation, `autoHandoff` enabled, no existing/pending injection, and a pressure/compaction recommendation from the previous conversation.
- **Eligibility.** Subagent/side/rewind sessions (`header.origin`) and seeded fork sessions are ineligible for automatic handoff. Manual injection remains available.
- **Commitment.** The snapshot is inserted in `agent/pre-step` after the user message, preserving `startsRequestSeries` by spreading the decision. `lastHandoff` and clearing the recommendation happen only when the committed `user/message` is observed; a rejected step can be retried.
- **Message shape.** Durable `user/message` with `source.kind = "project-observer"`, `source.form = "snapshot"`, `source.sections = [...]`, reason (`pressure` / `manual`), workspace metadata, and a generated timestamp.
- **Content.** Observed understanding, phase/estimated progress/confidence, milestones with evidence, key files (verify first), recommended next steps with files, risks, handoff summary, and recent artifact changes. It states that it is an inferred handoff, not a user instruction, and never includes user request text.

## Observation fields and file grounding

The observer returns one JSON object; the Host normalizes it and the panel renders validated fields:

```json
{
  "understanding": "3–5 evidence-linked observations; facts, inferences, and open items separated",
  "phase": "current phase label",
  "progress": 42,
  "confidence": "high | medium | low",
  "milestones": [{ "title": "…", "status": "done | active | pending", "evidence": ["relative/path"] }],
  "nextSteps": [{ "title": "…", "reason": "…", "files": ["relative/path"] }],
  "keyFiles": [{ "path": "relative/path", "why": "why inspect this first" }],
  "risks": ["specific gap or unverified item"],
  "handoff": "2–4 sentence briefing for a new conversation",
  "changeSummary": "one-sentence delta summary"
}
```

- Cited paths (`keyFiles[].path`, `milestones[].evidence`, `nextSteps[].files`) must match the current workspace artifact index. `./path`, workspace-absolute paths, `path:line` suffixes, and unique case variants are normalized to the indexed relative path; invented, traversal, external-absolute, deleted, or skipped paths are dropped.
- If no valid key files are produced, Project Observer falls back to scanner-selected representative/changed files so the panel and handoff still point to real files.
- Paths are displayed verbatim as relative paths; no file content is opened from UI links.

## Privacy and local data

Project Observer is designed for local-first observer memory and minimal data exposure:

| Data | Handling |
|---|---|
| User prompts / chat history / tool transcripts | Never read, never sent to the observer model. Session events are inspected only for type and `source.kind` (plus numeric pressure). |
| Workspace artifacts | Read from the selected workspace only. Text candidates are listed, hashed when changed, and bounded excerpts may be sent to the configured model route. Unknown/binary/large files are metadata-only and never read. |
| Credential-like files | Excluded by directory/name rules (`.env*`, `*.pem`, `*.key`, `*.p8`, `*.tfvars`, `credentials*`, `secrets/`, `id_rsa`, etc.). This is **not** a secret scanner: sensitive content inside an ordinary text file can still be read. Keep secrets out of the workspace or use a secret manager. |
| Observer model request | Only the observer system prompt, previous observer notes, and current artifact listing/change summary/bounded excerpts. It is a separate auxiliary request on the DSH-configured model route; it does not include chat history. That route receives project excerpts — confirm this matches your privacy policy. |
| Observer memory | Stored only on this machine at `$DSH_HOME/state/project-observer/state.json` (directory `0700`, file `0600`). Contains observer state, artifact metadata/notes, and handoff history; never user message text. |
| Telemetry / external calls | None. The plugin makes no direct network requests; the only external call is the DSH model route used for observation. |
| Removal | Disable Project Observer for the workspace to stop observation/model calls; delete `$DSH_HOME/state/project-observer/state.json` to erase all observer memory. |

No DeepSeek API keys, tokens, or profile credentials are included in this repository, and the plugin has no configuration field for provider keys — it uses DSH's configured model route. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Configuration

Override the row config in your profile `cordis.patch.yml` by row id `project-observer` (an override replaces the whole `config` block; omitted fields use code defaults). The bundled `cordis.patch.yml` provides these defaults:

```yaml
- id: project-observer
  config:
    scanIntervalMs: 30000
    turnDebounceMs: 2500
    pressureThreshold: 0.8
    language: zh
    autoHandoff: true
    autoOpen: true
```

| Key | Default | Description |
|---|---|---|
| `scanIntervalMs` | `30000` | Periodic scan interval in ms (5000–3600000). |
| `turnDebounceMs` | `2500` | Debounce after turn end / workspace change. |
| `pressureThreshold` | `0.8` | Context-pressure threshold (0.1–0.99). |
| `language` | `zh` | Observer narrative language (`zh` / `en`); also affects Host status/error strings. Panel labels follow DSH's UI language. |
| `autoHandoff` | `true` | Automatically attach the handoff on the first message of an eligible new conversation after a pressure/compaction recommendation. `false` = manual injection only. |
| `autoOpen` | `true` | Open the Project Observer panel once for an enabled session. Narrow viewports (<768px) only open after explicit opt-in; existing content tabs are not stolen. |
| `provider` / `model` | empty | Dedicated observer model route; provide both or leave both empty. |
| `maxOutputTokens` | `4096` | Observer output ceiling (256–8192), including any reasoning output. |
| `llmTimeoutMs` | `90000` | Per-observation model call timeout. |
| `maxScanFiles` | `2000` | Indexed file ceiling per scan (50–20000). |
| `maxDepth` | `6` | Workspace recursion depth (1–16). |
| `maxFileBytes` | `200000` | Files larger than this are metadata-only. |
| `maxExcerptChars` | `1600` | Per-file excerpt ceiling. |
| `maxBaselineFiles` | `6` | Representative files excerpted for the first baseline. |
| `maxDeltaFiles` | `12` | Changed files whose excerpts enter one delta prompt. |
| `maxPromptChars` | `16000` | Hard prompt character ceiling (closing JSON instruction is reserved). |
| `excludeDirs` | `[]` | Extra directory names excluded in addition to built-in rules. |

## Compatibility and versioning

Project Observer is designed to evolve with DSH without scattering upstream assumptions across the engine:

- **`src/contract.js`** — single source for package/row ids, `WIRE_API_VERSION` (1), projection key/version, tested/minimum DSH versions, source kind, and the state-file path.
- **`src/dsh-bridge.js`** — the volatile DSH Host seams: projection registration, session directory, pressure reading, model selection, provider catalog, authenticated route registration, and the prepared/stream model call with finish handling. Update this file first when DSH changes an API. A few stable Cordis/agent touchpoints remain in `observer.js`/`index.js` (workspace-registry lookup, logger, `agent.inject`/inbox reconciliation, listeners); the full inventory is in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).
- **`client.js`** — browser access to optional DSH UI features is capability-guarded (`uiWorkspace`, `useDocumentPortal`, sidebar tab/close APIs, etc.).
- **`docs/COMPATIBILITY.md`** — tested matrix, seam inventory, deprecation watchlist, and the upgrade checklist for new DSH releases.
- **`npm run check:dsh`** — checks the installed DSH version against `engines.dsh` and verifies the expected `@deepseek-ai/*` seam packages are present. It prints `SKIP` (exit 0) when DSH is not readable, unless `--strict` is passed.

1. Current release is verified against DSH `0.3.0-rc.2`; `engines.dsh` accepts compatible `0.3.x` hosts.
2. Do not widen `engines.dsh` or claim support for a newer DSH line until `npm run check:dsh` (or `--strict`), the unit tests, and a connected-DSH smoke test pass.
3. If a DSH surface changes, adapt `src/dsh-bridge.js` (Host) or the guarded UI helpers (Browser), add a compatibility test, and bump the relevant contract version only if Project Observer's own wire shape changes.

## Development and tests

```sh
npm run verify      # syntax, manifest/contract/locale checks, repository completeness, hygiene/naming scan
npm test            # host, client, and compatibility unit tests
npm run check       # verify + tests
npm run check:dsh   # optional DSH compatibility smoke check (requires an installed DSH)
```

In this workspace, Node is provided through the DSH Desktop runtime:

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/host.test.mjs test/client.test.mjs test/compat.test.mjs test/site.test.mjs
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/verify.mjs
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs
```

Tests cover scanner privacy/secret exclusions, prompt isolation, path grounding, observation normalization, handoff gating/commit/retry, pressure, persistence, bridge fallbacks, client registration/slots/auto-open/modal contracts, locale parity, and the bilingual site's copy parity, version metadata, embedded film player, and local assets. `npm run check` runs on plain Node 24 in CI; the DSH desktop app is not required.

The static project site lives in `site/`. To preview it locally without any build step:

```sh
python3 -m http.server 4173 --directory site
# open http://127.0.0.1:4173/ — use ?lang=en or ?lang=zh to deep-link a language
```

On pushes to `main` that touch `site/`, the `Docs site` workflow deploys `site/` to GitHub Pages. Repository Settings → Pages → Source must be set to **GitHub Actions** once.

The site's `#film` section plays `site/assets/project-observer-1.0.1-film-1080p.mp4` (56 s, 1920×1080, H.264/AAC, no narration) with a poster frame, a download link, and bilingual disclosures. The film is illustrative: its interface scenes are motion illustrations with fictional sample data, while the test and compatibility badges come from a local run of this repository. See the site's "What is real, and what is illustration" notes for the full boundary.

Repository layout:

```
index.js               Host plugin entry (routes, listeners, lifecycle)
client.js              Browser Module Loader bundle (right-sidebar tab, opt-in modal, auto-open)
src/contract.js        Versioned ids and contract versions
src/dsh-bridge.js      DSH Host compatibility adapter
src/observer.js        Engine: state, scans, model calls, pressure, handoff gating
src/scanner.js         Artifact scan, privacy/extension rules, bounded excerpts
src/prompt.js          Observer prompt, normalization, path grounding
src/handoff.js         Handoff snapshot message and sections
src/config.js          Config defaults/clamps
src/util.js            Shared text/utils
locale/                zh/en plugin metadata (title, description, detail document)
docs/                  Design, compatibility, localized detail docs and preview illustration
site/                  Bilingual project site (EN/中文 toggle, product film, deployed to GitHub Pages)
scripts/               verify.mjs, check-dsh-compat.mjs
test/                  host / client / compat / site tests
```

## Known limitations

- **Verification scope.** CI and local unit tests use a fake DSH context and scripted model; rendered light/dark themes, real authenticated route round-trips, and a live DeepSeek/provider call should be verified in a connected DSH browser.
- Workspace-scoped only: sessions not linked to a registered workspace show an unassociated state.
- Reads local filesystem paths via the Host; remote execution hosts/remote workspace paths may not be visible.
- File artifacts only: test stdout, terminal output, and user conversation are not observed. Command-only tasks with no file changes produce nothing new to observe.
- Estimated progress and confidence are model inferences; always verify against files and tests.
- Binary/large/unknown files are not read; scan/file/depth/prompt budgets may omit parts of very large repositories.
- Not a secret scanner: credential-looking names/directories are excluded, but sensitive content in ordinary text artifacts can still be read and excerpted to the configured model route.
- Pressure depends on DSH token metering and model-route context window/usage; without those figures Project Observer relies on compaction events for recommendations, and manual injection remains available.
- Auto-handoff uses the latest completed observation. Turn-end scans are debounced (default 2.5 s) and model latency follows; starting a new conversation immediately after a turn may hand off a slightly older observation. Click **Observe now** in the new conversation and inject again if needed.
- Subagent, side, rewind, and seeded fork sessions never receive automatic handoff.
- Auto-open is intentionally conservative: existing content tabs are not replaced; narrow viewports skip implicit auto-open. Use the guide entry or panel when needed.
- There is no dedicated settings page; tune configuration through the profile patch row `project-observer`.

## Contributing, security, and license

- [CONTRIBUTING.md](CONTRIBUTING.md) — development workflow, coding constraints, and DSH compatibility expectations.
- [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) — community expectations.
- [SECURITY.md](SECURITY.md) — reporting vulnerabilities; do not include real keys in issues.
- [PRIVACY.md](PRIVACY.md) — full data-flow and local-retention details.
- [CHANGELOG.md](CHANGELOG.md) — release history.

Licensed under the [MIT License](LICENSE).

---

*Project Observer is an independent community plugin for DeepSeek Harness. It is not affiliated with or endorsed by DeepSeek.*
