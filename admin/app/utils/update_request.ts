import { WAYPOINT_GITHUB_REPO } from '../../constants/misc.js'
import { isSafeVersionTag, sourceTarballUrl } from '../services/github_release_service.js'

/** Fields the updater sidecar reads from the request file (install/sidecar-updater). */
export interface SystemUpdateRequest {
  requested_at: string
  requester: string
  /** Git tag on GitHub to install, e.g. "v0.2.0". */
  target_tag: string
  /** Always "github": the sidecar downloads the source of target_tag from the repository below. */
  source: 'github'
  repo: string
  /** For the log only; the sidecar builds the URL itself from repo + tag. */
  tarball_url: string
}

/**
 * Build the request for the sidecar. The tag must come from the GitHub check (or auto-update)
 * and look like a version; anything else is refused so nothing odd reaches a shell.
 */
export function buildUpdateRequest(
  targetTag: string,
  requester: string,
  now: Date = new Date()
): SystemUpdateRequest {
  if (!isSafeVersionTag(targetTag)) {
    throw new Error(`Not a version tag: ${JSON.stringify(targetTag)}`)
  }
  return {
    requested_at: now.toISOString(),
    requester,
    target_tag: targetTag,
    source: 'github',
    repo: WAYPOINT_GITHUB_REPO,
    tarball_url: sourceTarballUrl(targetTag),
  }
}

