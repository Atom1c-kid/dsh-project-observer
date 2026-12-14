# Security policy

Project Observer is a DeepSeek Harness (DSH) plugin that runs an independent
project observer over a workspace's file artifacts. This policy explains which
versions receive security fixes, how to report a problem privately, and what
the plugin's security boundaries are.

## Supported versions

| Version | Status | Notes |
| --- | --- | --- |
| `1.0.0` (Project Observer) | Supported | Tested with DSH `0.3.0-rc.2`. |

This policy covers Project Observer 1.0.0. Security fixes are delivered in new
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

- Project Observer version (`1.0.0`), DSH version (for example `0.3.0-rc.2`),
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
  `/api/project-observer.inject`) and their authorization.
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
- **Separate model context.** Observation runs as one auxiliary request through
  DSH's configured LLM service; it does not reuse the main conversation history
  and does not write to the main session log. The only model-visible content the
  plugin adds to a conversation is the handoff snapshot.
- **No write access to projects.** The plugin does not modify workspace files,
  invoke tools, or execute model output. Observer output is parsed as JSON; cited
  file paths are validated against the current workspace artifact index and
  invalid, absolute, traversal, or missing paths are dropped.
- **Safe rendering.** Headings, paragraphs, lists, code blocks, inline code, and
  bold text from observer output are rendered as React elements. Model output is
  not injected as raw HTML, and links are not rendered as clickable anchors.
- **Authenticated routes only.** The Host registers exact routes on DSH's shared
  `/api` channel through `ctx.connection.fetch.register`; the browser calls them
  with same-origin relative URLs. The plugin opens no additional listener and
  makes no external network request of its own. The only outbound model traffic
  is the auxiliary request executed by DSH's LLM service on the configured route.
- **Local state file.** Observer memory is stored at
  `$DSH_HOME/state/project-observer/state.json` with POSIX mode `0600` inside a
  `0700` directory. It stores workspace paths/titles, file metadata, observer
  notes, the handoff brief, numeric pressure readings, session identifiers, and
  handoff bookkeeping. It does **not** store raw file excerpts or user messages.
  Treat the file as sensitive: it reveals project structure, observer notes, and
  session identifiers. On Windows, POSIX mode bits are not enforced.
- **No bundled secrets.** The repository and package contain no API keys, tokens,
  certificates, or user-specific configuration. The optional `provider`/`model`
  plugin configuration holds route identifiers only; model credentials remain in
  DSH provider settings and are never read or stored by Project Observer.
- **Handoff hygiene.** Automatic handoff requires an enabled workspace, a
  completed briefing, a context-pressure or compaction recommendation, an
  eligible new top-level conversation, and `autoHandoff: true`. Subagent, side,
  rewind, seeded, and fork-inherited sessions are ineligible. Manual injection is
  an explicit panel action. Handoff content is labeled as inferred project state,
  not as a user instruction, and messages use source kind `project-observer`.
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
- **Model output is untrusted.** The observer's progress estimates, risks, and
  next steps are inferred and may be wrong or incomplete. Do not rely on them as
  authorization for destructive actions.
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
