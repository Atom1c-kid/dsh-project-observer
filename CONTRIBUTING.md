# Contributing to Project Observer

Thanks for your interest in improving Project Observer, an independent project
observer plugin for DeepSeek Harness (DSH). This guide covers development setup,
the constraints that keep the plugin safe and portable, and the pull-request
checklist.

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Security issues must be reported privately as described in
[SECURITY.md](SECURITY.md), never in a public issue.

## Scope

Project Observer runs as a DSH Host + Browser bundle. Good contributions include:

- Fixes and tests for the observer engine, scanner, prompt handling, handoff
  gating, local state persistence, and authenticated routes.
- Browser panel, opt-in modal, auto-open behavior, accessibility, and
  localization improvements.
- Documentation, compatibility notes, and developer tooling in `scripts/` and
  `.github/workflows/`.
- DSH compatibility updates when a new DSH release changes a seam used by the
  bundle (see [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)).

DeepSeek Harness itself is a separate project; report DSH platform bugs upstream
rather than here.

## Repository layout

| Path | Purpose |
| --- | --- |
| `index.js` | Host entry: service injection, listeners, authenticated routes, lifecycle. |
| `src/observer.js` | Observer engine: memory, scanning, model observation, pressure, handoff injection, routes. |
| `src/dsh-bridge.js` | DSH Host seam access (the main adaptation point for DSH upgrades). |
| `src/contract.js` | Single source of truth for package/plugin identifiers and version constants. |
| `src/scanner.js` | Workspace artifact scanner, exclusions, change detection, excerpts. |
| `src/prompt.js` | Observation prompt construction, budgets, response normalization, path grounding. |
| `src/handoff.js` | Handoff snapshot message construction and recognition. |
| `src/config.js`, `src/util.js` | Config validation/clamping and shared helpers. |
| `client.js` | Browser half: Module Loader factory, sidebar tab/panel, opt-in modal, auto-open, locales. |
| `cordis.patch.yml` | Bundle patch inserting the `project-observer` row with default config. |
| `locale/en.json`, `locale/zh.json` | Plugin Manager metadata shown before activation; `meta.detail` points to the localized detail document. |
| `icon.svg` | Bundle/row icon. |
| `test/` | Node test runner suites: `host.test.mjs`, `client.test.mjs`, `compat.test.mjs`, `site.test.mjs`. |
| `scripts/` | `verify.mjs` (static checks + repository hygiene) and `check-dsh-compat.mjs` (installed-DSH report). |
| `docs/` | `DESIGN.md`, `COMPATIBILITY.md`, localized Plugin Manager detail docs (`DETAIL.md`, `DETAIL.zh.md`) and `preview.svg`. |
| `site/` | Dependency-free bilingual project site (EN/中文 switch), deployed to GitHub Pages by `pages.yml`. |
| `README.md`, `README.zh.md` | User documentation (English, Chinese). |
| `CONTRACT.md` | Host/Client wire and UI contract. |
| `SECURITY.md`, `PRIVACY.md`, `CHANGELOG.md`, `CODE_OF_CONDUCT.md`, `LICENSE` | Policy and project documentation. |
| `.github/workflows/` | CI (`ci.yml`), Release (`release.yml`), and Pages (`pages.yml`) workflows. |

## Development setup

Requirements:

- **Node.js 24** for tests and the verification script (CI uses Node 24).
- For compatibility checks and manual smoke tests: **DSH 0.3.0-rc.2** (Desktop
  or Web profile), with `DSH_INSTALL_DIR` or the default macOS installation path
  available. `npm run check:dsh` does not boot DSH and can report SKIP when DSH
  is absent.
- No package installation or build step. The plugin has no runtime or
  development dependencies; do not run `npm install` to make the tests pass.

```sh
# Node 24 on PATH (normal case)
npm run verify      # static checks: syntax, manifest, locale, icon, contracts, hygiene
npm test            # Node test runner: host, client, and compat suites
npm run check       # verify + tests (what CI runs)
npm run check:dsh   # installed-DSH version/seam report (not run in CI)

# Optional: use DSH's bundled Electron Node when Node 24 is not on PATH
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --test test/host.test.mjs test/client.test.mjs test/compat.test.mjs test/site.test.mjs
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" --check client.js
```

`npm run check:dsh` runs `scripts/check-dsh-compat.mjs`. It locates the installed
DSH (`--dsh-dir <path>`, `DSH_INSTALL_DIR`, or the default macOS Desktop app
path), compares its version with `engines.dsh`, checks that the `@deepseek-ai/dsh-*`
packages backing the Host and Browser seams are present, and prints a
compatibility report. It does not boot DSH, exercise routes, or call a model.

- If no readable DSH installation is found it prints `SKIP` and exits `0`; pass
  `--strict` (`npm run check:dsh -- --strict` or
  `node scripts/check-dsh-compat.mjs --strict`) to make that a failure.
- Version mismatches or missing seam packages exit `1`; unknown arguments exit
  `2`.
- Plain Node cannot traverse macOS `app.asar`; for a Desktop/asar installation
  run the script with DSH's Electron Node:
  `ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/check-dsh-compat.mjs`.
  For a readable non-asar installation, point `DSH_INSTALL_DIR` at the
  `@deepseek-ai/dsh` package directory (or pass `--dsh-dir`) and use
  `npm run check:dsh`.

### Manual testing in DSH

Automated tests use a fake DSH context and never boot DSH, call a real model, or
render the browser UI. For changes that affect Host integration, browser
behavior, model calls, or handoff timing, install the checkout in a test DSH
profile and exercise it:

1. Install the bundle: **Plugins → Add plugin** with the absolute path to this
   repository.
2. Confirm the `project-observer` row is enabled on the Plugins page and
   metadata, localized detail illustration, and icon render in both English
   and Chinese.
3. Smoke-test the opt-in prompt, right-sidebar panel, manual actions, and the
   new-conversation handoff. Use a throwaway DSH profile and a temporary
   workspace with synthetic files; do not point it at a real project containing
   secrets.
4. Check the state audit and privacy behavior: only
   `$DSH_HOME/state/project-observer/state.json` should be created, with
   directory mode `0700` and file mode `0600`; no raw excerpts or chat content
   should appear in it, and no user/chat/tool content should reach observer
   prompts. Delete the state file or use a disposable profile afterwards.

### Documentation site and Plugin Manager details

The project site in `site/` is plain HTML, CSS, and one ES module. It has no
build step, external fonts, analytics, or third-party scripts.

- **Preview locally:** `python3 -m http.server 4173 --directory site`, then open
  `http://127.0.0.1:4173/`. Append `?lang=en` or `?lang=zh` to test a
  language deep link; clear the `project-observer:lang` local storage key to
  test first-visit detection.
- **Bilingual copy:** all site strings live in `site/app.js` under
  `MESSAGES.en` and `MESSAGES.zh`. Edit both languages together.
  `test/site.test.mjs` enforces dictionary parity and checks that every key used
  by `site/index.html` exists in both languages.
- **Markup conventions:** `data-i18n` replaces text, `data-i18n-html` is only
  for copy that contains inline `<code>` elements, `data-i18n-aria-label` sets
  accessible names, `data-set-lang` marks language controls, and
  `data-href-en` / `data-href-zh` switch language-specific links.
- **Version metadata:** the version shown in `site/index.html`
  (`data-po-version` and JSON-LD `softwareVersion`) must match
  `package.json`; tests check both.
- **Deployment:** Settings → Pages → Source must be **GitHub Actions** once.
  Pushes to `main` that touch `site/` deploy through
  `.github/workflows/pages.yml`.
- **Plugin Manager detail page:** `docs/DETAIL.md` and `docs/DETAIL.zh.md` must
  each contain exactly one feature image line referencing a package-local
  image (`docs/preview.svg`). Keep the illustration self-contained and
  text-free so it works in both light and dark themes; `meta.detail` in each
  locale file selects the right document.

## Coding guidelines

### Keep the bundle dependency-free and build-free

- **Host code** (`index.js`, `src/*.js`) uses only Node built-ins and relative
  imports. Do not add runtime dependencies or a build step. Keep code compatible
  with the Node runtime shipped inside DSH (Electron Node 24); avoid
  bleeding-edge syntax that the host runtime cannot parse.
- **Browser code** (`client.js`) is a plain Module Loader factory loaded through
  `window.__ModuleLoader__.load`. Its only module request is `require('react')`.
  Do not import DSH Client packages, UI primitives, bundlers, CSS frameworks, or
  external assets. Do not mutate global DOM outside registered slots/portal, and
  do not inject global CSS outside the plugin's own components.
- CI deliberately has no `npm install` step. Propose and discuss any tooling
  change before adding dependencies; a lockfile or dev dependency changes the
  contributor and CI workflow.

### Identity and contract constants

`src/contract.js` is the single source of truth. Current identifiers:

| Item | Value |
| --- | --- |
| Package / repository name | `dsh-project-observer` |
| Product name | Project Observer (Chinese: 项目观测者（预览版）) |
| Plugin row id (patch, config override) | `project-observer` |
| Browser module-loader id / tab implementation id / slot key | `dsh-project-observer` |
| Right-sidebar tab kind / guide entry id | `project-observer` |
| Client locale namespace | `projectObserver` |
| Opt-in overlay id | `project-observer.opt-in` |
| Host routes | `/api/project-observer.state`, `.enable`, `.refresh`, `.inject` |
| Session projection key | `project-observer` |
| Handoff source kind | `project-observer` |
| State file | `$DSH_HOME/state/project-observer/state.json` (`state/project-observer/state.json`) |
| Wire API / projection fold | `1` / `1` |
| Tested DSH / `engines.dsh` | `0.3.0-rc.2` / `^0.3.0-rc.2` |

When an identifier or version changes, update `src/contract.js`,
`package.json`, `cordis.patch.yml`, `client.js` (module loader, tab kind, locale
namespace, routes), `CONTRACT.md`, docs, tests, and `.github/workflows` guards
together. `scripts/verify.mjs` checks consistency; do not leave stale names,
placeholder identifiers, or deprecated product strings behind.

### Host-side rules

- **Artifact-only privacy boundary.** Never pass user messages, chat history,
  assistant replies, tool calls/outputs, attachments, or session logs to the
  observer model, and do not store them. Session events may be inspected only
  for event type, source kind, timestamps, and numeric token counts. See
  [PRIVACY.md](PRIVACY.md).
- **No project writes, no tools, no execution of model output.** Read workspace
  files only. Parse observer output as data; never `eval`, execute, or import it.
- **Validate every model-cited path** against the current workspace artifact
  index; drop absolute, traversal, invented, or missing paths.
- **Bound all work**: file count, depth, file size, excerpt size, prompt length,
  list lengths, and state document size. Preserve the closing JSON instruction
  under prompt truncation.
- **Fail safely**: keep previous observation notes on model/scan failure; abort
  in-flight work on disable/dispose; coalesce follow-up scans; reject unsupported
  or truncated model finish states.
- **State handling**: atomic temp-file + rename writes, directory mode `0700`,
  file mode `0600`, debounced persistence. Keep the local state file readable
  and self-contained; log failures without dumping workspace content.
- **No outbound network calls** from plugin code other than the DSH-configured
  model request through `ctx.llm` (centralized in `src/dsh-bridge.js`). Do not
  introduce fetch/HTTP calls, telemetry, or update checks.
- **No secrets in logs or state.** Do not store file excerpts in state; log
  errors without dumping workspace content or tokens.

### DSH compatibility

- Route DSH Host API access through `src/dsh-bridge.js` (service reads,
  projection registration, route registration, model catalog/streaming,
  pressure, workspace/session lookup). A few remaining direct calls are
  intentional and documented in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md):
  workspace-registry lookups and `ctx.logger` in `src/observer.js`, and plugin
  wiring in `index.js` (`inject`, `ctx.on` listeners, route registration via the
  bridge, `ctx.provide('project-observer', ...)`, and `ctx.effect`). Keep it that
  way when editing.
- Declare required services in `inject`; read optional services through `ctx.get`
  / `getService` and degrade gracefully when they are absent. Document the
  fallback behavior.
- Do not rely on undocumented internals, private fields, or APIs beyond the
  tested DSH version. Prefer adding a typed fallback over silently ignoring a
  missing seam.
- When adapting to a new DSH release: read the DSH release notes and upgrade
  guides for every affected surface, update `src/dsh-bridge.js`, run
  `npm run check:dsh` and the manual smoke test, then update `TESTED_DSH_VERSION`,
  `MIN_DSH_VERSION`, `SUPPORTED_DSH_RANGE`, and `engines.dsh` together (prerelease
  suffixes are significant), and refresh [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)
  and [CHANGELOG.md](CHANGELOG.md). Never widen `engines.dsh` beyond versions you
  actually tested.
- The change watchlist and seam table in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md)
  list the highest-churn DSH surfaces (session projections, `agent/pre-step`,
  exact fetch routes, session events, token meter, LLM call protocol, sidebar
  slots/services, theme tokens, bundle/install manifest).

### Client-side rules

- Use only `--dsw-alias-*` theme tokens and the host tokens allowed by the client
  test (`--dsw-alias-bg-mask-1`, `--dsw-elevation-prominent`,
  `--dsw-radius-panel`, etc.). **No literal colors** (hex, `rgb()`, named
  colors); `test/client.test.mjs` enforces the allowlist.
- Route every visible string through the `projectObserver` locale namespace and
  add it to both `ZH` and `EN` dictionaries. Keep parity between languages; never
  leave one language as fallback-only. UI copy follows the DSH locale; observer
  narrative language follows the plugin's `language` config and is shown in the
  details section.
- Keep accessibility intact: `role="switch"`/`aria-checked`, `role="dialog"` with
  focus trap/restore and Escape handling, progressbar semantics, status/alert
  regions, focusable scroll regions, and labels for icon-only controls.
- Keep auto-open guards: once per session, respect `autoOpen`, do not steal focus
  from an open tab, do not reopen after the user closes it, skip narrow
  viewports except the explicit post-opt-in open, and leave sessions with another
  non-guide content tab alone (replace an active guide tab).
- The opt-in modal must render through `useDocumentPortal` so host fullscreen and
  floating panels cannot cover it; close on Escape/backdrop/Cmd-Ctrl-W; bound
  enable requests; queue multiple new workspaces; never prompt for workspaces
  that existed at baseline.
- Clean up timers, fetch aborts, retries, and subscriptions in `ctx.effect`; do
  not leave work running after unmount or disable.
- Render observer-provided Markdown as React elements with the existing safe
  renderer only; never use `dangerouslySetInnerHTML` or raw HTML injection.
- Guard optional services (`ctx.get('uiWorkspace')`, sidebar APIs) and hide or
  disable actions rather than failing when they are absent.

### Contract and version changes

- `WIRE_API_VERSION` (`1`): bump for incompatible `StateView`/action/route
  changes; update `CONTRACT.md`, client request/response handling, and tests.
- `PROJECTION_VERSION` (`1`): bump when the session-projection fold or state
  shape changes; update `CONTRACT.md` and tests.
- Identity constants in `src/contract.js` (`PACKAGE_NAME`, `PLUGIN_ROW_ID`,
  `OBSERVER_SOURCE_KIND`, `STATE_FILE_RELATIVE`) must match `package.json`,
  `cordis.patch.yml`, `client.js`, `CONTRACT.md`, docs, and tests.
- DSH version constants (`TESTED_DSH_VERSION`, `MIN_DSH_VERSION`,
  `SUPPORTED_DSH_RANGE`) must match `package.json` `engines.dsh` and
  [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).
- Update `docs/COMPATIBILITY.md`, `docs/DESIGN.md`, and `CHANGELOG.md` for any
  contract, behavior, or data-flow change.

### Tests

- Add or update tests in `test/host.test.mjs` or `test/client.test.mjs` for every
  behavior change, bug fix, validation rule, and compatibility fallback; add
  contract/bridge checks to `test/compat.test.mjs` when those change.
- Host tests run against a fake DSH context, real temporary workspaces, and a
  scripted LLM stream; they must not need DSH, a network, a browser, or the real
  `$DSH_HOME`. Use `fs.mkdtemp` and clean up in `t.after`.
- Client tests run in Node with a mock Module Loader and fake slot/sidebar
  services; they check registration, locale parity, static accessibility/token
  hygiene, and modal/auto-open behavior. Add assertions for new guards and
  cleanup paths.
- Site tests import `site/app.js` in Node to check EN/ZH dictionary parity,
  markup key coverage, language detection, self-contained assets, and version
  alignment with `package.json`.
- Keep tests deterministic: avoid real waiting where possible, close timers and
  handles, and do not rely on ordering across tests.
- `npm run check` must pass with no `node_modules`.

## Submitting changes

1. Open an issue first for larger changes, new surfaces, new dependencies, or
   DSH compatibility updates so the approach can be agreed before implementation.
2. Keep pull requests focused; separate refactors from behavior changes.
3. Update documentation and `CHANGELOG.md` for user-visible changes. When site
   copy changes, update both languages in `site/app.js` and keep the version in
   `site/index.html` aligned with `package.json`; preview the site locally
   before submitting.
4. Make sure `npm run check` passes on Node 24. Run `npm run check:dsh` and the
   manual smoke test when Host/Client integration, routes, model calls, or UI
   behavior changed; state clearly in the PR what was and was not exercised.
5. Do not commit secrets, tokens, private keys, personal smoke-test workspaces,
   session logs, or local state. `scripts/verify.mjs` scans for common secret
   patterns and personal absolute paths, but reviewers should still inspect the
   diff.

### Pull request checklist

- [ ] `npm run check` passes on Node 24 (and `npm run check:dsh` passes, or the PR
      explains why DSH was unavailable or unaffected).
- [ ] Manual smoke test completed for UI/Host integration changes; unverified
      live behavior is called out explicitly.
- [ ] Identity/version constants are consistent across `src/contract.js`,
      `package.json`, `cordis.patch.yml`, `client.js`, `CONTRACT.md`, docs, and
      tests; no stale/deprecated product names or placeholder identifiers
      remain.
- [ ] No runtime dependencies, build step, or third-party browser imports added;
      `client.js` still requires only `react`.
- [ ] No literal colors; locale parity preserved; accessibility and auto-open
      guards preserved; cleanup is effect-owned.
- [ ] Host privacy boundary holds: no chat/user/tool content read or sent; only
      admitted workspace text artifacts are excerpted; secrets are not logged or
      stored; path validation and prompt budgets intact.
- [ ] Wire/projection contract changes are versioned and documented in
      `CONTRACT.md`/`docs/COMPATIBILITY.md` and covered by tests; DSH version
      constants and `engines.dsh` stay aligned.
- [ ] `README.md` and `README.zh.md` updated for user-facing behavior; `PRIVACY.md`
      / `SECURITY.md` updated for data-flow/security changes; `CHANGELOG.md`
      entry added.
- [ ] Site copy, metadata, and README links updated in both English and Chinese;
      the site version and `package.json` version match; Plugin Manager detail
      documents still reference an existing local preview image.
- [ ] No secrets, personal paths, local state, or `node_modules` in the diff;
      `.gitignore` respected.
- [ ] Tests added or updated and passing.

## Getting help

- **Bugs and feature ideas:** open a GitHub issue with the Project Observer
  version, DSH version, deployment, and minimal reproduction. Do not include
  secrets, private workspace contents, or session logs.
- **Security or conduct concerns:** follow [SECURITY.md](SECURITY.md); do not use
  public issues.
- **DSH platform questions:** consult the DeepSeek Harness documentation and
  report platform issues to the DSH maintainers.
