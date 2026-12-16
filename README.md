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
- **Version:** `1.2.0`
- **DSH compatibility:** `^0.3.0-rc.2` (verified on DSH `0.3.0-rc.2`)
- **License:** [MIT](LICENSE)
- **Runtime dependencies:** none

Project Observer is an independent, evidence-oriented project observer. It keeps its own model context and local memory, never reads user requests or chat history, and turns what it finds in a project's files into a simple, visual picture in a dedicated right-sidebar panel: **总体判断 / Overall judgment** (what has been made, where it stands, and what is uncertain), what has already been made, what you'll see next, and what to watch. Progress, current stage, and how sure the observer is are inferred by the observer — read-only in the panel and recalculated automatically after you correct the snapshot — while technical depth for the model or next person lives in a bottom **模型建议 / Model suggestions** section. When the previous conversation approaches its context limit (or DSH compacts it), Project Observer attaches a handoff snapshot to the first step of a new conversation. If the observer got something wrong, click the footer **改这里 / Fix this**, pick the spot (**选这里 / Pick this**), and tell it in your own words — only that spot changes. Observed conversations appear as a visible section in the panel, so you can also choose which conversations in the workspace are in scope.

> **Verification scope.** The Host, browser registration, local state, visual observation output, model suggestions, single-button pick-mode inline revision/override re-grounding, and the visible observed-conversation section are covered by automated tests and verified against DSH `0.3.0-rc.2`. Rendered browser QA and live provider calls are not exercised in CI; see [Known limitations](#known-limitations) and [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

## Why Project Observer

Long engineering conversations lose working context when the window fills. Restarting usually means asking the agent to rescan the repository and rebuild an understanding that already existed. Project Observer separates that understanding from the main conversation:

- **Separate context.** Observer memory and the auxiliary model request are independent of the main session history and its token budget.
- **Artifacts only.** It reads workspace files, its own previous notes (including revised snapshot fields), and metadata-only conversation identifiers for the observation scope. It does not read user prompts, chat messages, tool transcripts, or attachments.
- **Grounded file references.** Observations ask for `keyFiles`, milestone `evidence`, next-outcome `files`, and `modelAdvice` `files`. The Host validates every cited path against the current artifact index and drops invented, absolute, traversal, or stale paths.
- **Visual, outcome-first picture.** Each observation reports **总体判断 / Overall judgment** (a plain-language narrative of what has been made, what the observer infers, and what is uncertain), what has already been made (completed outcomes), what you'll see next (not-yet-made outcomes described so you can picture them), and things to watch. Main fields use plain, visual language; professional implementation guidance lives in the bottom **模型建议 / Model suggestions** layer (`modelAdvice`), key files, and handoff.
- **Observer-owned metrics that stay current.** How far along, the current stage, and how sure the observer is are judgments owned by the plugin — read-only in the panel, never editable, with a hint that they are inferred. After you correct the overall judgment, completed outcomes, next outcomes, or things to watch, the plugin runs one small isolated inference to re-derive those metrics from your updated snapshot and keeps updating them with later observations.
- **Local privacy.** Observer memory lives only on this machine at `$DSH_HOME/state/project-observer/state.json` (mode `0600`). There is no telemetry or extra network call; the only outbound data is the artifact listing/excerpts, the observer's own previous notes (including revised fields), and small inline revision and metric re-inference requests sent to the DSH model route you configured.
- **Opt-in at workspace creation.** New workspaces get a one-time enable prompt. Existing workspaces can opt in from the right-sidebar Project Observer guide entry or the panel toggle.
- **Fix it in your own words with one button.** The normal view has one footer **改这里 / Fix this** toggle (only when the observer is enabled and has a baseline). Clicking it enters pick mode: editable spots show **选这里 / Pick this** (总体判断, 已经做出来的, 接下来会看到什么, 还需要留意, and 模型建议 sections/items, plus key files, handoff, and change summary). Pick a spot and tell the observer what to change (for example "这里应该写成做成一个能播放的短片" or "这条进度判断不对，其实才做到一半"). A pick hint bar and Cancel appear, the header switch locks, Escape cancels, and focus returns to the footer trigger when the composer closes. Only that spot is revised; the request carries only your words and that spot's current content (plus a bounded path list when relevant), never files or the rest of observer memory. Your words go to the selected model route and are not stored; the resulting override is stored locally and used in later prompts and handoffs. Metrics, pressure, scope (which keeps its own inclusion switches), details, privacy, and status have no edit actions.
- **Observed conversation scope.** Choose which workspace conversations are in scope from the visible **观测对话范围 / Observed conversations** section in the main panel (also shown before the first baseline). Excluded conversations trigger no scans, pressure updates, recommendations, or automatic handoff; manual injection into an excluded conversation remains available, and the shared snapshot can still be viewed and revised.

## Features at a glance

| Area | Behaviour |
|---|---|
| Observation triggers | First baseline, periodic scan, end-of-turn/workspace-change debounce, manual refresh. No model call when no artifacts changed. Excluded conversations do not trigger scans, pressure updates, or automatic handoff. |
| Right sidebar | Simplified outcome-first tab: read-only overview (大概做到哪了 / How far along, 现在在哪个阶段 / Current stage, 观测者有多确定 / How sure the observer is) with an auto-recompute hint, then 总体判断 / Overall judgment, 已经做出来的 / Already made, 接下来会看到什么 / What you'll see next, 还需要留意 / Things to watch, and the visible 观测对话范围 / Observed conversations section, plus bottom collapsibles 观测信息与隐私 / Details & privacy and 模型建议 / Model suggestions (last). |
| Observation output | Main fields use visual, concrete language: `understanding` is 总体判断 / Overall judgment; `milestones` are 已经做出来的 / Already made completed outcomes; `nextSteps` are 接下来会看到什么 / What you'll see next (not-yet-made outcomes users can picture: what they will see, click, watch, or receive); `risks` are 还需要留意 / Things to watch; `confidence` uses plain "how sure the observer is" wording. `modelAdvice` is the professional/technical layer. Wire keys (`understanding`, `nextSteps`, `confidence`, `modelAdvice`) are unchanged. |
| Inferred metrics | `progress` (大概做到哪了 / How far along), `phase` (现在在哪个阶段 / Current stage), and `confidence` (观测者有多确定 / How sure the observer is) are observer-owned and read-only in the panel; context pressure is never editable. A small hint says they are inferred and recalculated automatically after corrections. After a successful 总体判断 / outcomes / risks correction, the Host runs one small isolated inference to re-derive them from the updated snapshot (especially your own words), stores them in the observer base (not as overrides), and returns them in the same StateView; best-effort on failure. Not triggered for `modelAdvice`, `keyFiles`, `handoff`, `changeSummary`, revisions of the metrics themselves, or direct snapshot saves. |
| Inline revision | One footer **改这里 / Fix this** toggle (enabled + baseline only; hidden on an empty baseline) enters pick mode: a hint bar (`点一下要改的内容（板块或某一条），然后用你自己的话告诉观测者怎么改。` / `Click the section or item you want to fix, then tell the observer in your own words.`) with Cancel appears, the footer button becomes **取消 / Cancel**, the header switch locks, and the first pick action gets focus. Only in pick mode do editable spots show **选这里 / Pick this** — 总体判断, 已经做出来的, 接下来会看到什么, 还需要留意, and 模型建议 (sections and items), plus low-clutter section-level key files, handoff, and change summary; accessible names still name the spot (`改这里：接下来会看到什么 · 第 2 项` / `Fix this: What you'll see next · Item 2`). Picking opens a small composer right at that spot; say in your own words what is wrong (≤600 characters) and click **就按这个改 / Apply**; only that spot changes. The host sends only that spot's current content, your words, the workspace header, and (for path-bearing spots) a bounded path list to the selected model route; files and other observer memory are not re-read. Results are validated (shape, limits, grounded paths) and stored as per-field overrides; editing one list item stores a whole-field override. Your words are not stored; overrides are stored locally and later sent in observer prompts/handoffs. Cancel/Escape returns focus to the footer trigger; **还原观测者版本 / Reset to observer version** lives in the manual-edit indicator. Metrics, pressure, scope (which has its own inclusion switches), details, privacy, and status have no edit actions. |
| Model suggestions | Bottom collapsible **模型建议 / Model suggestions** (default collapsed, last section) with technical/professional detail for the model or next person: `modelAdvice` items (title, detail, related files), key files, handoff summary + injection state, and recent changes. Ordinary users can skip it; file/evidence details are shown only there (and in handoff). Missing/empty `modelAdvice` shows an empty note plus a pick action (visible in pick mode). |
| Conversation scope | Visible **观测对话范围 / Observed conversations** section in the main panel after 还需要留意 and before the bottom collapsibles (also shown for an empty baseline): per-conversation switches, quick actions (**Include all**, **Only this conversation**), browser-only conversation titles from DSH's session list, and an excluded-session notice with a re-include action. Scope errors stay inline in this always-visible section. Side/subagent/rewind conversations are listed with origin badges but marked ineligible: they never auto-trigger observation or automatic handoff. New conversations are included by default; **Only this conversation** excludes only the conversations currently listed. |
| Details & privacy | Bottom collapsible **观测信息与隐私 / Details & privacy** (default collapsed; second-to-last before 模型建议): observer details (model route, observation/artifact counts, narrative language) and the privacy note. Scope is no longer inside this collapsible; none of its rows carry edit actions. |
| Workspace opt-in | Modal on newly created workspaces; guide entry and panel toggle for existing workspaces; auto-open is guarded (narrow viewports, other open content tabs, user-closed tabs). |
| Handoff | Automatic only after a pressure/compaction recommendation from an in-scope conversation; manual injection is always available, including for excluded conversations. The handoff is a durable logged `user/message` with `source.kind = "project-observer"`, rendered as an injected context row rather than a user bubble. Revised/overridden snapshot fields take precedence and add one meta line to the handoff. |
| File paths | Relative paths are grounded in the scanned artifact index; `keyFiles` fall back to scanner-selected files when the model cites none validly. Revised paths are validated and re-grounded the same way. They are hidden in the main view and shown in the bottom 模型建议 collapsible and handoff. |
| Local state | Debounced atomic JSON under `$DSH_HOME/state/project-observer/state.json`, including snapshot overrides (such as `modelAdvice`) and conversation scope metadata; disabling keeps memory, deleting the file clears it. |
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
7. If the observer got something wrong, click the footer **改这里 / Fix this** button (only available once the observer is enabled and has a baseline). A hint bar appears, the footer button becomes **取消 / Cancel**, and editable spots show **选这里 / Pick this** — 总体判断, 已经做出来的, 接下来会看到什么, 还需要留意, and 模型建议 (section headers and items); key files, handoff, and change summary also have low-clutter section-level pick actions. Pick the spot, then tell it in your own words, for example “这里应该写成做成一个能播放的短片” or “总体判断不对，现在其实刚起步”, and click **就按这个改 / Apply**. Only that spot is revised; picking opens the composer in place and Escape cancels pick mode. The host sends only that spot's current content, your words, the workspace header, and (for path-bearing spots) a file path list to the selected model route, so files and the rest of observer memory are not re-read. Your words go to the model route and are not stored; the resulting override is stored locally and kept across later observations. For 总体判断, 已经做出来的, 接下来会看到什么, or 还需要留意 corrections, the plugin also re-derives how far along, the current stage, and how sure the observer is from your updated snapshot (best-effort) and updates the read-only overview automatically. Metrics, pressure, observer details, privacy, and status cannot be edited; scope keeps its own inclusion switches. Use **还原观测者版本 / Reset to observer version** in the manual-edit indicator (two-step confirm) to clear overrides.
8. To narrow observation, use the visible **观测对话范围 / Observed conversations** section in the main panel (after 还需要留意, before the bottom collapsibles) and toggle conversations (or **全部纳入 / Include all**, **仅当前对话 / Only this conversation**). Excluded conversations are not observed (no turn-end/workspace-change scans, no pressure updates, no automatic handoff), but you can still inject the shared snapshot manually. Side/subagent/rewind conversations are listed with origin badges but never auto-trigger observation or automatic handoff; new conversations stay in scope by default. Periodic scans and **Observe now** still refresh the shared snapshot even when the current conversation is excluded.

The first baseline request is skipped for a completely empty workspace. A new conversation with no pressure/compaction recommendation receives **no** automatic injection; use the panel's manual inject action if you want the briefing anyway. Conversations are included in the observed scope by default; new conversations stay included unless you exclude them.

## Panel actions

| Control | Behaviour |
|---|---|
| Enable observer / Disable observer | Turns observation on/off for the current workspace. Disabling aborts an in-flight model call and keeps existing local memory. |
| Observe now | Scans immediately. Calls the model only if artifacts changed or no baseline exists yet. |
| 改这里 / Fix this (footer) | The single edit entry: one footer toggle shown when the observer is enabled and a baseline exists (hidden on an empty baseline). Clicking it enters pick mode — a pick hint bar and Cancel appear, editable spots show **选这里 / Pick this**, the footer button becomes **取消 / Cancel**, the header switch locks, and the first pick action gets focus. Picking a spot leaves pick mode and opens the inline composer right there; Escape or Cancel leaves pick mode and returns focus to the footer trigger. While a composer is open, the footer toggle closes it and re-enters pick mode. There are no always-visible per-spot edit buttons. |
| Inline composer | Opened by picking a spot: describe in your own words what is wrong (≤600 characters), then click **就按这个改 / Apply** or **取消 / Cancel** (Esc closes). Only that spot changes; only that spot's content + your words (+ a bounded path list when relevant) go to the selected model route, never files or the rest of observer memory. Errors stay inline with your text for retry; success shows the generic notice **已按你的话改好：{location} / Updated as you asked: {location}**, while the read-only overview metrics update automatically when the Host re-estimates them; the composer closes and focus returns to the footer trigger. While pick mode or a composer is open, the header switch is locked so drafts are not lost. |
| Inferred metrics | 大概做到哪了 / How far along, 现在在哪个阶段 / Current stage, 观测者有多确定 / How sure the observer is, and context pressure are read-only — no 改这里. They are inferred by the observer and recalculated automatically after you correct 总体判断 / 已经做出来的 / 接下来会看到什么 / 还需要留意; the read-only overview updates from the same response. |
| 还原观测者版本 / Reset to observer version | Shown in the compact manual-edit indicator under the overview when overrides exist (two-step confirm): clears only the snapshot overrides and restores the observer's latest values. It does not clear a pending handoff recommendation or conversation scope. |
| 观测对话范围 / Observed conversations | Visible main-panel section after 还需要留意 and before the bottom collapsibles (not a collapsible; also shown on an empty baseline). Holds the scope summary, observed-conversation switches, **全部纳入 / Include all** and **仅当前对话 / Only this conversation**, origin/ineligible marking, and the excluded-session hint/re-include; scope errors render inline here. Excluded sessions get no observation scans, pressure updates, or automatic handoff; side/subagent/rewind rows are marked ineligible and never auto-trigger observation or handoff (the switch only records the exclusion list); **Only this conversation** excludes only the conversations listed now; periodic scans and **Observe now** still update the shared snapshot; manual injection still works. |
| 观测信息与隐私 / Details & privacy | Bottom collapsible (default collapsed; second-to-last, before 模型建议): observer details (model route, observation/artifact counts, narrative language) and the privacy note. Scope is no longer duplicated here. |
| 模型建议 / Model suggestions | Bottom-most collapsible (default collapsed): technical details for the model or next person — `modelAdvice` items with related files, key files, handoff summary + injection state, and recent changes. Ordinary users can skip it; section/item pick actions appear in pick mode. |
| Inject into conversation | Queues the handoff snapshot into the next admitted step/turn, including for an excluded conversation. Pending clears when the logged observer message appears, or when the message is discarded/rejected. |
| Continue in a new conversation | Appears when a pressure recommendation is armed for an in-scope conversation (footer, alongside Observe now, Inject, and the 改这里 toggle). Opens a new DSH session in the current workspace; the first message receives the handoff when `autoHandoff` is on. Hidden while the current conversation is excluded or inside a new conversation. |

## Handoff behaviour

- **Gating.** Automatic handoff requires: enabled workspace, a completed briefing, a top-level non-seeded new conversation, `autoHandoff` enabled, no existing/pending injection, and a pressure/compaction recommendation from the previous conversation.
- **Eligibility.** Subagent/side/rewind sessions (`header.origin`) and seeded fork sessions are ineligible for automatic handoff regardless of the scope switch; the scope list marks origin rows ineligible. Manual injection remains available.
- **Conversation scope.** Recommendations and pressure gating are scope-aware: excluding the conversation that armed a recommendation disables the automatic handoff until it is re-included. Excluded conversations are never auto-injected but can still be injected manually. New conversations are included by default, and periodic scans and manual refresh still update the shared workspace snapshot even when the current conversation is excluded.
- **Commitment.** The snapshot is inserted in `agent/pre-step` after the user message, preserving `startsRequestSeries` by spreading the decision. `lastHandoff` and clearing the recommendation happen only when the committed `user/message` is observed; a rejected step can be retried.
- **Message shape.** Durable `user/message` with `source.kind = "project-observer"`, `source.form = "snapshot"`, `source.sections = [...]`, reason (`pressure` / `manual`), workspace metadata, and a generated timestamp.
- **Content.** Handoff sections follow the visual labels in order: `交接摘要` (handoff summary), `总体判断` (overall judgment), `阶段与完成度估计` (current stage, estimated progress, how sure the observer is, and `已经做出来的：` completed outcomes with evidence), `接下来会看到什么` (next outcomes with related files), `模型建议` (model suggestions for the model/next agent), `关键文件（优先核对）`, `风险与待确认`, and `最近产物变化`. It uses visual, concrete language, states that it is an inferred handoff rather than a user instruction, and never includes user request text. When snapshot fields have been revised (or written through the direct API), the handoff uses those values and adds one meta line noting that N fields were manually edited and take precedence over observer inference. Metrics re-inferred after a 总体判断 / outcomes / risks correction live in the observer base and are reflected in the handoff's `阶段与完成度估计`.

## Observation fields and file grounding

The observer returns one JSON object; the Host normalizes it and the panel renders validated fields. Wire keys are unchanged; the 1.2 presentation separates the visual main picture from the professional layer:

```json
{
  "understanding": "总体判断 / Overall judgment in plain language: what has already been made (concrete), where the observer thinks it stands, and what is uncertain",
  "phase": "plain stage label (e.g. 主要内容制作 / main content production)",
  "progress": 42,
  "confidence": "high | medium | low",
  "milestones": [{ "title": "a user-visible completed outcome (e.g. an opening animation you can already play)", "status": "done | active | pending", "evidence": ["relative/path"] }],
  "nextSteps": [{ "title": "a not-yet-made outcome you can picture (what you will see, click, watch, or receive)", "reason": "plain-language why this comes next", "files": ["relative/path"] }],
  "keyFiles": [{ "path": "relative/path", "why": "why inspect this first" }],
  "risks": ["a plain-language gap or uncertainty"],
  "handoff": "2–4 sentence briefing: where things stand, the most important outcome coming next, and what to look for in model suggestions/key files",
  "changeSummary": "one plain sentence about what changed",
  "modelAdvice": [{ "title": "professional suggestion for the model or next agent", "detail": "concrete implementation guidance, technical risks, what to inspect", "files": ["relative/path"] }]
}
```

- **Visual, outcome-oriented main fields.** The panel and handoff show `understanding` as **总体判断 / Overall judgment** (a plain-language narrative of what has been made, what the observer infers, and what is uncertain), `nextSteps` as **接下来会看到什么 / What you'll see next** (not-yet-made outcomes users can picture — what they will see, click, watch, or receive), `milestones` as **已经做出来的 / Already made** (completed outcomes with status pills), `risks` as **还需要留意 / Things to watch**, and `confidence` in plain "how sure the observer is" wording (panel: 观测者有多确定 / How sure the observer is; handoff and previous notes: 观测者的把握 / How sure the observer is). `phase` uses plain stages (构思与需求 / 主要内容制作 / 收尾打磨 / 交付发布 / 维护; en: concept and requirements / main content production / finishing and polish / delivery and release / maintenance). Main fields avoid code-level detail, file deep dives, and implementation task lists.
- **Observer-owned metrics.** `progress`, `phase`, and `confidence` are inferred by the observer and read-only in the panel; context pressure is never editable. After a successful correction to `understanding`, `milestones`, `nextSteps`, or `risks`, the Host runs one small isolated inference to re-derive these three metrics from the updated snapshot (especially your own words), stores them in the observer base (not as overrides), clears any stale metric overrides, and returns them in the same StateView. This is best-effort and keeps the plugin continuously updating its progress judgment; `modelAdvice`/key-files/handoff/change-summary corrections, revisions of the metrics themselves, and direct snapshot saves do not trigger it.
- **Main-view layout.** The main view keeps the outcome sections, then shows the visible **观测对话范围 / Observed conversations** section (after 还需要留意, before the bottom disclosures; also visible for an empty baseline). Observer details and the privacy note live in the bottom **观测信息与隐私 / Details & privacy** collapsible, while **模型建议 / Model suggestions** stays the last/bottom collapsible. Edit access is a single footer **改这里 / Fix this** toggle (enabled + baseline only, hidden on an empty baseline): it enters pick mode, where editable spots reveal **选这里 / Pick this** and picking one opens the inline composer there. No edit actions exist on metrics, pressure, scope, details, privacy, or status.
- **Professional layer.** `modelAdvice` is the technical/professional layer for the model or next agent: concrete implementation guidance, technical risks, where to inspect, and technical follow-ups (`{ title, detail, files }`, max 6; `title` ≤120, `detail` ≤600, `files` ≤4 grounded paths). It appears only in the bottom **模型建议 / Model suggestions** collapsible and in handoff, along with key files and handoff summary. Missing `modelAdvice` (older Host) defaults to `[]` and the panel shows an empty note plus a pick action (visible in pick mode).
- **Evidence/files are hidden in the main view.** `milestones[].evidence`, `nextSteps[].files`, `modelAdvice[].files`, key-file paths, and recent-change paths appear only in the bottom **模型建议** collapsible and in handoff snapshots.
- Cited paths (`keyFiles[].path`, `milestones[].evidence`, `nextSteps[].files`, `modelAdvice[].files`) must match the current workspace artifact index. `./path`, workspace-absolute paths, `path:line` suffixes, and unique case variants are normalized to the indexed relative path; invented, traversal, external-absolute, deleted, or skipped paths are dropped.
- If no valid key files are produced, Project Observer falls back to scanner-selected representative/changed files so the panel and handoff still point to real files.
- Paths are displayed verbatim as relative paths; no file content is opened from UI links.

### Fixing what the observer got wrong (single-button pick mode + inline revision)

The panel has no full edit form, no separate revision screen, and no scattered edit buttons in the normal view. Instead there is one footer **改这里 / Fix this** toggle, shown only when the observer is enabled and a baseline exists (hidden on an empty baseline). Clicking it enters **pick mode**; clicking the footer toggle again or the pick-bar Cancel (or pressing Escape) leaves it. The effective snapshot is the observer's latest output plus only the fields revised (or written through the direct API); after a 总体判断 / outcomes / risks correction, the observer-base metrics (`progress`, `phase`, `confidence`) are re-inferred and shown read-only:

- **Enter pick mode, pick a spot, then say what to change.** In pick mode a pick hint bar (`点一下要改的内容（板块或某一条），然后用你自己的话告诉观测者怎么改。` / `Click the section or item you want to fix, then tell the observer in your own words.`) with Cancel appears near the top, the footer button becomes **取消 / Cancel**, the header enable switch locks, and the first pick action receives focus. Editable spots then show a small **选这里 / Pick this** action (hidden in the normal view): 总体判断 (`understanding`), 已经做出来的 (`milestones`, whole list or item), 接下来会看到什么 (`nextSteps`, whole list or item), 还需要留意 (`risks`, whole list or item), 模型建议 (`modelAdvice`, whole list or item), and (low-clutter section-level) key files (`keyFiles`), handoff (`handoff`), and change summary (`changeSummary`). Accessible names still name the spot, e.g. `改这里：接下来会看到什么 · 第 2 项` / `Fix this: What you'll see next · Item 2`. Picking a spot leaves pick mode and opens the composer right there; `progress`, `phase`, `confidence`, and context pressure are never revision targets from the panel.
- **Select the wrong spot and say what to change.** The composer opens right at that spot (no location/scope selectors and no separate preview block). It takes a short natural-language description (up to 600 characters), for example "总体判断不对，现在其实刚起步" or "这条应该写成：做出一个能播放的 30 秒短片". The normal-view hint explains the flow: `哪里不对？点「改这里」，再点一下觉得不对的内容，然后用你自己的话告诉观测者怎么改。` / `Something off? Choose “Fix this”, click the content that looks wrong, then tell the observer in your own words.`
- **Only the selected spot changes.** The host makes one small revision model request whose input is limited to that spot's current content, your words (≤600 characters), the bounded workspace header, and — for path-bearing spots (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path list. It does not read files or file contents, other snapshot fields (including `modelAdvice` when it is not the target), the rest of observer memory, chat history, or conversation-scope metadata. Main user-facing spots keep the visual, concrete outcome style; `modelAdvice` keeps the technical/professional layer and gets the path list.
- **Automatic metric re-inference.** When you correct 总体判断, 已经做出来的, 接下来会看到什么, or 还需要留意, the host runs one additional small isolated inference to re-derive how far along, the current stage, and how sure the observer is from your updated snapshot (especially your own words), writes the recalculated values into the observer base (not as overrides), clears any stale metric overrides, and returns them in the same response. The read-only overview updates automatically. This recompute receives only the bounded workspace header, the updated user-facing judgment/outcome fields (总体判断, completed outcome titles/statuses, upcoming outcome titles, risks), current metrics, and your words — no file contents, no path list, no chat content, and no scope metadata. It is best-effort: if it fails, your correction still succeeds and the old metrics stay. It is not triggered for 模型建议, key files, handoff, or change summary corrections, for revisions of the metrics themselves, or for direct snapshot saves.
- **Small model call, no scan.** Each edit is one small auxiliary model call on the configured route (plus, for judgment/outcome corrections, the best-effort recompute call). It does not scan the workspace, read files, schedule an observation, or change `lastObservedAt`, `observationCount`, or the artifact index. If the revision model fails or returns unusable output, the edit fails with `revision-failed` and nothing changes.
- **Item edits fix the whole list.** Editing one list item replaces that item inside the fresh effective list and stores an override for the whole field, so the whole list stays fixed against later automatic observations until you edit it again or reset to the observer version.
- **Validated and atomic.** The revised value must satisfy the field's shape, enum, range, and list limits (`invalid-snapshot`), and every cited path must exist in the current artifact index (`invalid-paths`); an out-of-range item index returns `invalid-target`. Any error changes nothing, shows inline at the composer, and keeps your text for retry.
- **Your words are sent to the model route and not stored.** What you write is user input for the revision model request (and the metric re-inference for judgment/outcome corrections); it is not stored in observer state. The resulting override is stored locally and later sent to the model route as previous notes in observations and in handoff snapshots. Do not include secrets or sensitive information in what you write.
- **Overrides persist and re-ground.** Later automatic observations refresh the base fields; revised fields keep your values until you edit them back to the current observed value or reset. After each new observation (and on load), paths in overrides are re-checked against the new index; paths that no longer exist are dropped, and a path-bearing override that loses all its paths while fresh observed paths exist falls back to the new observation.
- **Reset to observer version.** In the compact manual-edit indicator under the overview (two-step confirm): clears only the snapshot overrides and restores the latest observed values; it does not clear a pending handoff recommendation or conversation scope. Reset is disabled while pick mode is active or a composer is open. Overridden spots show a subtle `已按你的话改过 / Changed as you asked` marker.
- **Focus and locking.** Picking a spot moves focus into the textarea; cancelling/closing the composer or succeeding returns focus to the footer **改这里 / Fix this** trigger (the pick button unmounted while the composer is open). The header enable switch is locked in pick mode and while composing; the 模型建议 disclosure header is also locked while a composer inside it is open. One composer exists at a time: pressing the footer toggle while a composer is open closes it and enters pick mode. If the observer is disabled or loses its baseline, pick mode ends and the composer closes (a pending revision error still surfaces in the top banner).
- **Handoff and prompts.** Later observer prompts receive the effective snapshot as previous notes, and the system prompt asks the observer to respect manual corrections unless artifact evidence clearly contradicts them. Handoff snapshots use the revised values and add a manual-edit meta line. The 5000-character handoff ceiling still applies.
- **Direct API.** `POST api/project-observer.snapshot` remains available for API callers to write a full editable snapshot (validated locally with no model call; optional `original` for three-way merge) or to reset with `{ "reset": true }`; the panel uses `revise` for edits and `snapshot` only for reset. The API still accepts metric fields for compatibility/direct writes, but the panel never exposes edits for them, and a later recompute clears stale metric overrides. See [CONTRACT.md](CONTRACT.md).

## Privacy and local data

Project Observer is designed for local-first observer memory and minimal data exposure:

| Data | Handling |
|---|---|
| User prompts / chat history / tool transcripts | Never read, never sent to the observer model. Session events are inspected only for type and `source.kind` (plus numeric pressure). |
| Workspace artifacts | Read from the selected workspace only. Text candidates are listed, hashed when changed, and bounded excerpts may be sent to the configured model route. Unknown/binary/large files are metadata-only and never read. |
| Credential-like files | Excluded by directory/name rules (`.env*`, `*.pem`, `*.key`, `*.p8`, `*.tfvars`, `credentials*`, `secrets/`, `id_rsa`, etc.). This is **not** a secret scanner: sensitive content inside an ordinary text file can still be read. Keep secrets out of the workspace or use a secret manager. |
| What you tell the observer (inline revision) | What you type in a 改这里 composer (user-authored text; up to 600 characters), the selected spot's current content, the bounded workspace header, and — for path-bearing spots (`milestones`, `nextSteps`, `keyFiles`, `modelAdvice`) — a bounded relative-path index are sent to the selected model route in one small revision request. For 总体判断 / 已经做出来的 / 接下来会看到什么 / 还需要留意 corrections, the same words are also used by the metric re-inference request described below. Your text is **not** stored in observer state; no file contents, other snapshot fields (including `modelAdvice` when it is not the target), rest of observer memory, chat content, or scope metadata are included. Do not include secrets or sensitive information. |
| Revised / overridden snapshot fields | Stored locally as per-field overrides (`snapshotOverrides`, `snapshotEditedAt`) after validation and path grounding against the existing index; includes revised `modelAdvice`. Sent to the observer model as previous notes in later observations and included in handoff snapshots when present; do not paste secrets or sensitive information. Never derived from chat content. |
| Metric re-inference (after judgment/outcome corrections) | When you correct 总体判断 / 已经做出来的 / 接下来会看到什么 / 还需要留意, one small isolated inference re-derives `progress`, `phase`, and `confidence`. Its input is only: the bounded workspace header, the updated effective snapshot's user-facing judgment/outcome fields (总体判断, completed outcome titles/statuses, upcoming outcome titles, risks), the current metrics, and your instruction. It never includes file contents or excerpts, the artifact path index, chat content, scope metadata, or other observer memory. Results are written to the observer base (not as overrides). |
| Observer-inferred metrics (`progress`, `phase`, `confidence`) | Inferred by the observer and read-only in the panel; context pressure is never editable. Stored in the observer base, recalculated after judgment/outcome corrections, and cleared of any stale metric overrides by that recompute. Included in handoff and previous notes; never created as panel overrides. |
| Model suggestions (`modelAdvice`) and file paths | The technical/professional layer written by the observer or revised by you, with grounded `files` paths. Stored in state and included in handoff; hidden from the main panel view but shown in the bottom 模型建议 collapsible and in handoff. |
| Conversation scope | The exclusion list (`excludedSessionIds`) and conversation metadata (session IDs, `createdAt`, validated `origin`, seeded flag) are stored locally and used to filter observation and handoff. The scope controls are shown in the visible **观测对话范围 / Observed conversations** section (hidden when the Host sends no `observer.scope`); observer details and the privacy note live in the bottom **观测信息与隐私 / Details & privacy** collapsible. Conversation titles shown in the scope list come from DSH's session list in the browser only and are never stored in observer state or sent to the observer model. Scope never reads message content; side/subagent/rewind conversations never auto-trigger observation or handoff. |
| Observer model requests | Three kinds of small auxiliary requests on the DSH-configured model route: (1) observation requests — observer system prompt, previous observer notes (the effective snapshot, including `modelAdvice` and revised fields), and current artifact listing/change summary/bounded excerpts; (2) inline revision requests — one selected spot's current content, what you wrote, the workspace header, and (for path-bearing spots including `modelAdvice`) a bounded path list; (3) metric re-inference requests after judgment/outcome corrections — only the updated user-facing judgment/outcome fields, current metrics, workspace header, and your words. None includes chat history or conversation-scope metadata, and revision/recompute requests never include file contents/excerpts or other snapshot fields (including `modelAdvice` when it is not the target). That route receives project excerpts — confirm this matches your privacy policy. |
| Observer memory | Stored only on this machine at `$DSH_HOME/state/project-observer/state.json` (directory `0700`, file `0600`). Contains observer state (including observer-base metrics), artifact metadata/notes, snapshot overrides (including `modelAdvice`) and edit metadata, conversation scope metadata, and handoff history; never user message text or the text you type into a composer. |
| Telemetry / external calls | None. The plugin makes no direct network requests; the only external calls are the DSH model route requests used for observation, inline revisions, and metric re-inference after judgment/outcome corrections. |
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

**No new configuration keys in 1.2.0.** Inline revision and observed-conversation scope are panel features persisted in local state; they do not add config fields. The existing `language` config still controls observer narrative, prompts, and handoff meta-line language; panel labels follow DSH's UI locale.

## Compatibility and versioning

Project Observer is designed to evolve with DSH without scattering upstream assumptions across the engine:

- **`src/contract.js`** — single source for package/row ids, `WIRE_API_VERSION` (2), projection key/version, tested/minimum DSH versions, source kind, and the state-file path. 1.2 adds the targeted-revision route (`api/project-observer.revise`) and `observer.modelAdvice` alongside `.snapshot` (reset/direct full writes) and `.scope`; the panel uses `revise` and reset only.
- **`src/dsh-bridge.js`** — the volatile DSH Host seams: projection registration, session directory, pressure reading, model selection, provider catalog, authenticated route registration, and the prepared/stream model call with finish handling. Update this file first when DSH changes an API. A few stable Cordis/agent touchpoints remain in `observer.js`/`index.js` (workspace-registry lookup, logger, `agent.inject`/inbox reconciliation, listeners); the full inventory is in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).
- **`client.js`** — browser access to optional DSH UI features is capability-guarded (`uiWorkspace`, `useDocumentPortal`, `useSessions`, sidebar tab/close APIs, etc.).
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

Tests cover scanner privacy/secret exclusions, prompt isolation, path grounding, observation normalization, the visual/outcome-oriented observation prompt, phase labels, `modelAdvice` schema/grounding/handoff/override behavior, handoff section labels and gating/commit/retry, pressure, persistence, bridge fallbacks, inline revision targets and model-input boundary (scalar/list/item targets including `modelAdvice`; atomic errors; overrides; re-grounding), built-in metric recompute (trigger fields, bounded input, tolerant validation, base application and stale-override clearing, best-effort failure, read-only metrics), direct full-snapshot/reset API compatibility, conversation scope filtering and scope-aware handoff, client single-button pick mode (`改这里` footer toggle, `选这里` pick actions, pick hint/Cancel, first-pick focus, Escape/header lock, footer focus return, no dead pick actions on an empty baseline), visible `观测对话范围` section (also empty baseline, always-inline scope errors), `观测信息与隐私` + `模型建议` bottom collapsibles, inline composer/`总体判断` label/read-only metrics/no-metric-edits/`modelAdvice` rendering, auto-open/opt-in, scope R1/R2/R3 behavior, locale parity, and the bilingual site's copy parity, version metadata, embedded film player, and local assets. `npm run check` runs on plain Node 24 in CI; the DSH desktop app is not required.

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
client.js              Browser Module Loader bundle (outcome-first panel, visible scope section, pick-mode inline revision, opt-in modal, auto-open)
src/contract.js        Versioned ids and contract versions
src/dsh-bridge.js      DSH Host compatibility adapter
src/observer.js        Engine: state, scans, model calls, pressure, handoff gating
src/snapshot.js        Editable snapshot rules (incl. modelAdvice), override merge/three-way diff, re-grounding
src/revision.js        Inline revision target/prompt/response parsing and value normalization
src/scanner.js         Artifact scan, privacy/extension rules, bounded excerpts
src/prompt.js          Visual, outcome-oriented observation prompt, normalization, path grounding
src/handoff.js         Handoff snapshot message and sections (visual outcomes + model suggestions)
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
- How far along, the current stage, and **"how sure the observer is"** (confidence) are observer inferences; the panel shows them read-only (no direct edit) and recalculates them automatically after 总体判断 / outcomes / risks corrections. The re-inference is best-effort: if its model call fails, your correction still succeeds and the previous metrics stay. Always verify against actual files and outcomes.
- Binary/large/unknown files are not read; scan/file/depth/prompt budgets may omit parts of very large repositories.
- Not a secret scanner: credential-looking names/directories are excluded, but sensitive content in ordinary text artifacts can still be read and excerpted to the configured model route.
- Pressure depends on DSH token metering and model-route context window/usage; without those figures Project Observer relies on compaction events for recommendations, and manual injection remains available.
- Auto-handoff uses the latest completed observation. Turn-end scans are debounced (default 2.5 s) and model latency follows; starting a new conversation immediately after a turn may hand off a slightly older observation. Click **Observe now** in the new conversation and inject again if needed.
- Subagent, side, rewind, and seeded fork sessions never receive automatic handoff.
- Auto-open is intentionally conservative: existing content tabs are not replaced; narrow viewports skip implicit auto-open. Use the guide entry or panel when needed.
- Inline edits reach the composer through the single footer **改这里 / Fix this** toggle and pick mode (**选这里 / Pick this**), so correcting a spot takes a button click, a spot click, and Apply rather than a permanently visible edit button. Each edit is one small revision model call (plus, for 总体判断/outcomes/risks, one best-effort metric re-inference call): it can fail (`revision-failed`), return an invalid shape (`invalid-snapshot`), or cite missing paths (`invalid-paths`); failures change nothing, keep your text for retry, and show the error inline. The revision model sees only the selected spot's current content, what you wrote, the workspace header, and (for path-bearing spots) a bounded path list — not file contents, other snapshot fields (including `modelAdvice` when it is not the target), or the rest of observer memory. The metric re-inference sees only the updated user-facing judgment/outcome fields, current metrics, workspace header, and your words — no file contents, path list, chat, or scope metadata. Your words are sent to the model route and not stored; do not include secrets or sensitive information. Resulting overrides are user intent, not fact-checks: they are validated for shape and path existence, used verbatim by the panel, later prompts, and handoffs, and later sent in observer prompts/handoffs. Editing one list item stores a whole-field override, so that list stays fixed against later automatic observations until edited again or reset. Reset clears only the snapshot overrides (a pending handoff recommendation is unaffected); re-grounding drops paths that later disappear.
- Edit affordances are limited to pick-mode targets (总体判断, 已经做出来的, 接下来会看到什么, 还需要留意, 模型建议 sections/items, plus section-level key files/handoff/change summary); metrics, pressure, scope (which keeps its own inclusion switches), details, privacy, and status have no edit actions.
- Main panel sections hide file/evidence paths by design; the grounded paths appear only in the bottom **模型建议 / Model suggestions** collapsible and in handoff snapshots. Older StateViews without `modelAdvice` are treated as empty (`[]`), and the section still offers a pick action (visible in pick mode) to add suggestions.
- Conversation scope is shown as the visible **观测对话范围 / Observed conversations** section in the main panel and filters observation and automatic handoff by conversation; excluded conversations still share the workspace snapshot and can receive a manual injection. Side/subagent/rewind conversations are marked ineligible and never auto-trigger observation or automatic handoff; new conversations are included by default; **Only this conversation** excludes only the conversations listed now; periodic scans and manual refresh still update the shared snapshot even when the current conversation is excluded. The scope list shows conversation metadata only (IDs, timestamps, origin, seeded flag); titles come from DSH's session list in the browser and are never sent to the observer model. Scope controls are hidden when a Host sends no `observer.scope`; observer details and the privacy note live in the bottom **观测信息与隐私 / Details & privacy** collapsible.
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
