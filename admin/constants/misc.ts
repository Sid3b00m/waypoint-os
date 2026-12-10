
/**
 * Optional curated-models API (set NOMAD_API_URL to use one). Waypoint OS has no hosted API, so by
 * default the model list comes from the built-in fallback list.
 */
export const MODELS_API_DEFAULT_BASE_URL = ''

/** Waypoint OS project on GitHub: release checks and links. */
export const WAYPOINT_GITHUB_REPO = 'Sid3b00m/waypoint-os'
export const WAYPOINT_GITHUB_URL = `https://github.com/${WAYPOINT_GITHUB_REPO}`
export const WAYPOINT_RELEASES_API_URL = `https://api.github.com/repos/${WAYPOINT_GITHUB_REPO}/releases`
/** Command Center image published by .github/workflows/build-primary-image.yml (tag = release). */
export const WAYPOINT_ADMIN_IMAGE_REPO = 'ghcr.io/sid3b00m/waypoint-os-admin'
/** Raw files (collections/*.json etc.) from the main branch of the Waypoint OS repo. */
export const WAYPOINT_RAW_BASE_URL = `https://raw.githubusercontent.com/${WAYPOINT_GITHUB_REPO}/refs/heads/main`
/** User-Agent for outbound HTTP (content downloads, GitHub API). */
export const WAYPOINT_USER_AGENT = `WaypointOS/1.0 (+${WAYPOINT_GITHUB_URL})`

/**
 * Offline map files (.pmtiles + base styles). Waypoint OS has no mirror of these yet, so they
 * still come from the upstream project's public maps repository (same files collections/maps.json
 * lists). Change this one value (and maps.json) once a Waypoint mirror exists.
 */
export const MAPS_ASSETS_GITHUB_REPO = 'Crosstalk-Solutions/project-nomad-maps'
export const MAPS_ASSETS_RAW_BASE_URL = `https://github.com/${MAPS_ASSETS_GITHUB_REPO}/raw/refs/heads/master/`
export const MAPS_PMTILES_API_URL = `https://api.github.com/repos/${MAPS_ASSETS_GITHUB_REPO}/contents/pmtiles`
