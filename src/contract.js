/**
 * Versioned contracts for Project Observer (dsh-project-observer).
 *
 * Keep this file as the single source of truth for version numbers and stable
 * identifiers shared by the Host, docs, and verification scripts. When a DSH
 * release changes an upstream API, adapt `src/dsh-bridge.js` first and bump
 * the relevant contract version only when the plugin's own wire/state shape
 * changes; see docs/COMPATIBILITY.md.
 */

/** Package and browser module-loader identity. Must match package.json `name`. */
export const PACKAGE_NAME = 'dsh-project-observer'

/** Loader row id in cordis.patch.yml. */
export const PLUGIN_ROW_ID = 'project-observer'

/** Version of the authenticated Host <-> Browser state/action contract. */
export const WIRE_API_VERSION = 2

/** Host-only session projection key and fold version. */
export const PROJECTION_KEY = 'project-observer'
export const PROJECTION_VERSION = 1

/** DSH release this plugin is verified against and its declared engine range. */
export const TESTED_DSH_VERSION = '0.3.0-rc.2'
export const MIN_DSH_VERSION = '0.3.0-rc.2'
export const SUPPORTED_DSH_RANGE = '^0.3.0-rc.2'

/** Durable `user/message` source kind for observer handoff snapshots. */
export const OBSERVER_SOURCE_KIND = 'project-observer'

/** Local state-file location under `$DSH_HOME`. */
export const STATE_FILE_RELATIVE = 'state/project-observer/state.json'
