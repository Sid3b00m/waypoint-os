import axios from 'axios'
import { WAYPOINT_GITHUB_REPO, WAYPOINT_USER_AGENT } from '../../constants/misc.js'
import { isNewerVersion } from '../utils/version.js'

/**
 * Finds the newest Waypoint OS version published on GitHub (Sid3b00m/waypoint-os).
 *
 * Order: the newest GitHub release (drafts never, pre-releases only with Early Access); if the
 * repository has no usable release, the newest version tag. Only tags that look like versions
 * (v1.2.3 or 1.2.3, optional -suffix) are considered, because the tag is later handed to the
 * updater, which downloads https://github.com/<repo>/archive/refs/tags/<tag>.tar.gz.
 *
 * Errors are classified so the UI can say something useful: GitHub's unauthenticated API allows
 * 60 requests per hour per IP, and an offline box simply cannot reach it.
 */

export type WaypointReleaseSource = 'release' | 'tag'

export interface LatestWaypointVersion {
  /** Git tag exactly as published (e.g. "v0.2.0"). */
  tag: string
  /** Tag without the leading "v" (e.g. "0.2.0"). */
  version: string
  source: WaypointReleaseSource
  prerelease: boolean
  /** Page to show the user (release page or tag tree). */
  url: string
  /** Source archive the updater downloads. */
  tarballUrl: string
  publishedAt: string | null
  /** Release title/body when it came from a release. */
  name: string | null
  notes: string | null
}

export type GithubUpdateErrorKind = 'rate_limited' | 'offline' | 'http' | 'bad_response'

export class GithubUpdateError extends Error {
  constructor(
    public kind: GithubUpdateErrorKind,
    message: string,
    public resetAt: Date | null = null
  ) {
    super(message)
    this.name = 'GithubUpdateError'
  }
}

/** Version-shaped tags only: v1.2.3, 1.2.3, v1.2.3-rc.1 (no slashes, spaces or shell characters). */
export const SAFE_VERSION_TAG = /^v?\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,40})?$/

export function isSafeVersionTag(tag: unknown): tag is string {
  return typeof tag === 'string' && SAFE_VERSION_TAG.test(tag)
}

export function tagToVersion(tag: string): string {
  return tag.replace(/^v/, '')
}

export function sourceTarballUrl(tag: string, repo = WAYPOINT_GITHUB_REPO): string {
  if (!isSafeVersionTag(tag)) throw new Error(`Refusing unsafe tag name: ${JSON.stringify(tag)}`)
  return `https://github.com/${repo}/archive/refs/tags/${tag}.tar.gz`
}

function byVersionDesc(a: { version: string }, b: { version: string }): number {
  if (isNewerVersion(a.version, b.version, true)) return -1
  if (isNewerVersion(b.version, a.version, true)) return 1
  return 0
}

export interface GithubReleaseLike {
  tag_name?: unknown
  draft?: unknown
  prerelease?: unknown
  html_url?: unknown
  published_at?: unknown
  name?: unknown
  body?: unknown
}

export interface GithubTagLike {
  name?: unknown
}

export function pickLatestRelease(
  releases: GithubReleaseLike[],
  includePrereleases: boolean,
  repo = WAYPOINT_GITHUB_REPO
): LatestWaypointVersion | null {
  const candidates = releases
    .filter((r) => r && !r.draft && isSafeVersionTag(r.tag_name))
    .filter((r) => includePrereleases || !r.prerelease)
    .map((r) => ({ r, tag: String(r.tag_name), version: tagToVersion(String(r.tag_name)) }))
    .sort(byVersionDesc)
  const best = candidates[0]
  if (!best) return null
  return {
    tag: best.tag,
    version: best.version,
    source: 'release',
    prerelease: Boolean(best.r.prerelease),
    url:
      typeof best.r.html_url === 'string'
        ? best.r.html_url
        : `https://github.com/${repo}/releases/tag/${best.tag}`,
    tarballUrl: sourceTarballUrl(best.tag, repo),
    publishedAt: typeof best.r.published_at === 'string' ? best.r.published_at : null,
    name: typeof best.r.name === 'string' ? best.r.name : null,
    notes: typeof best.r.body === 'string' ? best.r.body : null,
  }
}

export function pickLatestTag(
  tags: GithubTagLike[],
  includePrereleases: boolean,
  repo = WAYPOINT_GITHUB_REPO
): LatestWaypointVersion | null {
  const candidates = tags
    .filter((t) => t && isSafeVersionTag(t.name))
    .map((t) => ({ tag: String(t.name), version: tagToVersion(String(t.name)) }))
    .filter((t) => includePrereleases || !t.version.includes('-'))
    .sort(byVersionDesc)
  const best = candidates[0]
  if (!best) return null
  return {
    tag: best.tag,
    version: best.version,
    source: 'tag',
    prerelease: best.version.includes('-'),
    url: `https://github.com/${repo}/tree/${best.tag}`,
    tarballUrl: sourceTarballUrl(best.tag, repo),
    publishedAt: null,
    name: null,
    notes: null,
  }
}

/** Turn an axios-style error into a GithubUpdateError with a message a person can act on. */
export function classifyGithubError(error: any): GithubUpdateError {
  if (error instanceof GithubUpdateError) return error
  const res = error?.response
  if (!res) {
    const code = error?.code ? ` (${error.code})` : ''
    return new GithubUpdateError(
      'offline',
      `Could not reach GitHub${code}. Check this machine's internet connection and try again.`
    )
  }
  const headers = res.headers ?? {}
  const header = (k: string) => headers[k] ?? (typeof headers.get === 'function' ? headers.get(k) : undefined)
  const remaining = header('x-ratelimit-remaining')
  if (res.status === 429 || (res.status === 403 && String(remaining) === '0')) {
    let resetAt: Date | null = null
    const reset = Number(header('x-ratelimit-reset'))
    const retryAfter = Number(header('retry-after'))
    if (Number.isFinite(reset) && reset > 0) resetAt = new Date(reset * 1000)
    else if (Number.isFinite(retryAfter) && retryAfter > 0) resetAt = new Date(Date.now() + retryAfter * 1000)
    const when = resetAt ? ` after ${resetAt.toISOString().slice(11, 16)} UTC` : ' later'
    return new GithubUpdateError(
      'rate_limited',
      `GitHub's limit for update checks from this network was reached. Try again${when}.`,
      resetAt
    )
  }
  return new GithubUpdateError('http', `GitHub answered HTTP ${res.status} to the update check.`)
}

type HttpGet = (url: string, config: Record<string, unknown>) => Promise<{ data: unknown }>

export class GithubReleaseService {
  private static cache: { key: string; at: number; value: LatestWaypointVersion | null } | null = null
  /** Re-use a fresh answer for a minute so repeated "Check again" clicks don't burn the rate limit. */
  static CACHE_MS = 60_000

  constructor(
    private httpGet: HttpGet = (url, config) => axios.get(url, config),
    private repo: string = WAYPOINT_GITHUB_REPO
  ) {}

  static clearCache() {
    GithubReleaseService.cache = null
  }

  private async getJson(path: string): Promise<unknown> {
    try {
      const res = await this.httpGet(`https://api.github.com/repos/${this.repo}${path}`, {
        headers: {
          'Accept': 'application/vnd.github+json',
          'User-Agent': WAYPOINT_USER_AGENT,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        timeout: 8000,
      })
      return res.data
    } catch (error) {
      throw classifyGithubError(error)
    }
  }

  /** Newest published version, or null when the repository has no releases or version tags. */
  async getLatest(includePrereleases: boolean): Promise<LatestWaypointVersion | null> {
    const key = `${this.repo}|${includePrereleases}`
    const cached = GithubReleaseService.cache
    if (cached && cached.key === key && Date.now() - cached.at < GithubReleaseService.CACHE_MS) {
      return cached.value
    }

    const releases = await this.getJson('/releases?per_page=30')
    if (!Array.isArray(releases)) {
      throw new GithubUpdateError('bad_response', 'Unexpected answer from the GitHub releases API.')
    }
    let latest = pickLatestRelease(releases, includePrereleases, this.repo)
    if (!latest) {
      const tags = await this.getJson('/tags?per_page=100')
      if (!Array.isArray(tags)) {
        throw new GithubUpdateError('bad_response', 'Unexpected answer from the GitHub tags API.')
      }
      latest = pickLatestTag(tags, includePrereleases, this.repo)
    }
    GithubReleaseService.cache = { key, at: Date.now(), value: latest }
    return latest
  }
}
