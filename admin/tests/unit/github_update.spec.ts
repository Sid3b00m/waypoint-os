import * as assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  GithubReleaseService,
  GithubUpdateError,
  classifyGithubError,
  isSafeVersionTag,
  pickLatestRelease,
  pickLatestTag,
  sourceTarballUrl,
} from '../../app/services/github_release_service.js'
import { isUpdateAvailable } from '../../app/utils/version.js'
import { buildUpdateRequest } from '../../app/utils/update_request.js'

const REPO = 'Sid3b00m/waypoint-os'

test('update check: newest non-draft release wins; pre-releases only with Early Access', () => {
  const releases = [
    { tag_name: 'v0.2.0', published_at: '2026-12-01T00:00:00Z', html_url: 'https://github.com/x/r/v0.2.0' },
    { tag_name: 'v0.3.0-rc.1', prerelease: true, published_at: '2026-12-05T00:00:00Z' },
    { tag_name: 'v0.4.0', draft: true },
    { tag_name: 'v0.1.9' },
    { tag_name: 'nightly; rm -rf /' },
  ]
  const ga = pickLatestRelease(releases, false, REPO)!
  assert.equal(ga.tag, 'v0.2.0')
  assert.equal(ga.version, '0.2.0')
  assert.equal(ga.source, 'release')
  assert.equal(ga.tarballUrl, 'https://github.com/Sid3b00m/waypoint-os/archive/refs/tags/v0.2.0.tar.gz')
  const ea = pickLatestRelease(releases, true, REPO)!
  assert.equal(ea.tag, 'v0.3.0-rc.1')
  assert.equal(ea.prerelease, true)
  assert.equal(pickLatestRelease([], false, REPO), null)
})

test('update check: with no releases the newest version tag is used, odd tags ignored', () => {
  const tags = [{ name: 'v0.1.0' }, { name: '0.10.0' }, { name: 'v0.9.1' }, { name: 'deploy/bm102' }, { name: 'v1.0.0-beta.1' }]
  const t = pickLatestTag(tags, false, REPO)!
  assert.equal(t.tag, '0.10.0')
  assert.equal(t.source, 'tag')
  assert.equal(t.url, 'https://github.com/Sid3b00m/waypoint-os/tree/0.10.0')
  assert.equal(pickLatestTag(tags, true, REPO)!.tag, 'v1.0.0-beta.1')
  assert.equal(pickLatestTag([{ name: 'test4' }], true, REPO), null)
})

test('update check: only version-shaped tags are accepted or turned into URLs', () => {
  for (const ok of ['v1.2.3', '1.2.3', 'v0.1.0-test4', 'v2.0.0-rc.1']) assert.equal(isSafeVersionTag(ok), true, ok)
  for (const bad of ['', 'main', 'v1.2', 'v1.2.3/../../x', 'v1.2.3 && reboot', '$(id)', 'v1.2.3-', null, 7]) {
    assert.equal(isSafeVersionTag(bad), false, String(bad))
  }
  assert.throws(() => sourceTarballUrl('main'))
})

test('update check: a newer GitHub version is offered over the running build', () => {
  assert.equal(isUpdateAvailable('0.1.0-test4', '0.1.0'), true)
  assert.equal(isUpdateAvailable('0.1.0-test4', '0.2.0'), true)
  assert.equal(isUpdateAvailable('0.2.0', '0.2.0'), false)
  assert.equal(isUpdateAvailable('0.3.0', '0.2.0'), false)
  assert.equal(isUpdateAvailable('0.2.0', '0.3.0-rc.1'), false)
  assert.equal(isUpdateAvailable('0.2.0', '0.3.0-rc.1', true), true)
  assert.equal(isUpdateAvailable('dev', '9.9.9'), false)
  assert.equal(isUpdateAvailable('0.2.0', ''), false)
})

test('update check: GitHub rate limits and offline machines get readable messages', () => {
  const limited = classifyGithubError({
    response: { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796000000' } },
  })
  assert.equal(limited.kind, 'rate_limited')
  assert.ok(limited.resetAt instanceof Date)
  assert.match(limited.message, /Try again after \d\d:\d\d UTC/)
  assert.equal(classifyGithubError({ response: { status: 429, headers: { 'retry-after': '60' } } }).kind, 'rate_limited')
  assert.equal(classifyGithubError({ code: 'ENOTFOUND' }).kind, 'offline')
  assert.equal(classifyGithubError({ response: { status: 403, headers: {} } }).kind, 'http')
  assert.equal(classifyGithubError({ response: { status: 500, headers: {} } }).kind, 'http')
})

test('update check service: falls back to tags, caches for a minute, maps errors', async () => {
  GithubReleaseService.clearCache()
  const calls: string[] = []
  const svc = new GithubReleaseService(async (url: string) => {
    calls.push(url)
    if (url.endsWith('/releases?per_page=30')) return { data: [] }
    if (url.endsWith('/tags?per_page=100')) return { data: [{ name: 'v0.1.0' }, { name: 'v0.2.0' }] }
    throw new Error('unexpected ' + url)
  }, REPO)
  const first = await svc.getLatest(false)
  assert.equal(first!.tag, 'v0.2.0')
  assert.equal(first!.source, 'tag')
  assert.deepEqual(calls, [
    'https://api.github.com/repos/Sid3b00m/waypoint-os/releases?per_page=30',
    'https://api.github.com/repos/Sid3b00m/waypoint-os/tags?per_page=100',
  ])
  await svc.getLatest(false)
  assert.equal(calls.length, 2, 'second call within a minute is served from cache')

  GithubReleaseService.clearCache()
  const none = new GithubReleaseService(async () => ({ data: [] }), REPO)
  assert.equal(await none.getLatest(false), null)

  GithubReleaseService.clearCache()
  const down = new GithubReleaseService(async () => {
    throw Object.assign(new Error('getaddrinfo ENOTFOUND api.github.com'), { code: 'ENOTFOUND' })
  }, REPO)
  await assert.rejects(down.getLatest(false), (e: any) => e instanceof GithubUpdateError && e.kind === 'offline')
  GithubReleaseService.clearCache()
})

test('update request: GitHub source of a version tag only', () => {
  const r = buildUpdateRequest('v0.2.0', 'admin-api', new Date('2026-12-10T00:00:00Z'))
  assert.deepEqual(r, {
    requested_at: '2026-12-10T00:00:00.000Z',
    requester: 'admin-api',
    target_tag: 'v0.2.0',
    source: 'github',
    repo: 'Sid3b00m/waypoint-os',
    tarball_url: 'https://github.com/Sid3b00m/waypoint-os/archive/refs/tags/v0.2.0.tar.gz',
  })
  assert.throws(() => buildUpdateRequest('latest', 'admin-api'))
  assert.throws(() => buildUpdateRequest('v1.0.0;reboot', 'admin-api'))
})
