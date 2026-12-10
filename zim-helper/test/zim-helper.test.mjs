// SPDX-License-Identifier: GPL-3.0-only
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const helper = join(here, '..', 'zim-helper.mjs')
const zim = join(here, '..', '..', 'install', 'wikipedia_en_100_mini_2026-01.zim')

function run(...args) {
  const r = spawnSync(process.execPath, [helper, ...args], { encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024 })
  return { code: r.status, lines: r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
}

test('metadata returns uuid, counts and Title', () => {
  const out = JSON.parse(execFileSync(process.execPath, [helper, 'metadata', zim], { encoding: 'utf-8' }))
  assert.equal(out.metadata.Title, 'Wikipedia 100')
  assert.ok(out.uuid)
  assert.ok(out.articleCount > 0)
  assert.ok(out.filesize > 0)
})

test('articles: header, limited articles, end with cursor', () => {
  const { code, lines } = run('articles', zim, '--limit', '3')
  assert.equal(code, 0)
  assert.equal(lines[0].type, 'archive')
  const arts = lines.filter((l) => l.type === 'article')
  assert.equal(arts.length, 3)
  assert.ok(arts.every((a) => a.html.includes('<')))
  const end = lines.at(-1)
  assert.equal(end.type, 'end')
  assert.equal(end.articlesReturned, 3)
  assert.ok(end.direntsConsumed >= 3)
})

test('articles: resume cursor continues where the last batch stopped', () => {
  const first = run('articles', zim, '--limit', '3').lines
  const cursor = first.at(-1).direntsConsumed
  const next = run('articles', zim, '--resume-at', String(cursor), '--limit', '2').lines.filter((l) => l.type === 'article')
  const all = run('articles', zim, '--limit', '5').lines.filter((l) => l.type === 'article')
  assert.deepEqual(next.map((a) => a.path), all.slice(3).map((a) => a.path))
})

test('articles: legacy --skip-articles matches the seek path', () => {
  const skipped = run('articles', zim, '--skip-articles', '3', '--limit', '2').lines.filter((l) => l.type === 'article')
  const all = run('articles', zim, '--limit', '5').lines.filter((l) => l.type === 'article')
  assert.deepEqual(skipped.map((a) => a.path), all.slice(3).map((a) => a.path))
})

test('errors are JSON with exit code 2', () => {
  assert.equal(run('articles', zim, '--resume-at', '999999999').lines[0].code, 'cursor_past_end')
  assert.equal(run('metadata', '/nonexistent.zim').lines[0].code, 'not_found')
  const bad = run('metadata', helper)
  assert.equal(bad.code, 2)
  assert.equal(bad.lines[0].code, 'invalid_zim')
  assert.equal(run('nope', zim).lines[0].code, 'usage')
})
