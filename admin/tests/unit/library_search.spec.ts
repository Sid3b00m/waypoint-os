import * as assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildFtsQuery, chunkText, searchExtension, titleFromPath, validateAiIndexRequest } from '../../app/utils/library_search.js'

test('library search: user text becomes a safe FTS query (no operators, last word is a prefix)', () => {
  assert.equal(buildFtsQuery('purify water'), '"purify" AND "water"*')
  assert.equal(buildFtsQuery('  Bleach!  '), '"bleach"*')
  assert.equal(buildFtsQuery('water" OR secret:* NEAR('), '"water" AND "or" AND "secret" AND "near"*')
  assert.equal(buildFtsQuery('!!! ---'), null)
  assert.equal(buildFtsQuery(''), null)
  assert.equal(buildFtsQuery('a b c d e f g h i j k')!.split(' AND ').length, 8)
})

test('library search: chunks respect size and keep every word', () => {
  const text = Array.from({ length: 500 }, (_, i) => `word${i}`).join('  \n ')
  const chunks = chunkText(text, 100)
  assert.ok(chunks.every((c) => c.length <= 100))
  assert.equal(chunks.join(' ').split(' ').length, 500)
  assert.deepEqual(chunkText('   '), [])
})

test('library search: only pdf, epub and txt are indexed', () => {
  assert.equal(searchExtension('a/b.PDF'), 'pdf')
  assert.equal(searchExtension('x.epub'), 'epub')
  assert.equal(searchExtension('x.txt'), 'txt')
  assert.equal(searchExtension('x.mobi'), null)
  assert.equal(searchExtension('x'), null)
})

test('library search: Calibre folder layout gives title and author', () => {
  assert.deepEqual(titleFromPath('US Army/Survival Manual (42)/Survival Manual - US Army.epub'), { title: 'Survival Manual', author: 'US Army' })
  assert.deepEqual(titleFromPath('loose-file.pdf'), { title: 'loose-file', author: null })
})

test('library search: AI option takes only a real boolean', () => {
  assert.deepEqual(validateAiIndexRequest({ enabled: true }), { ok: true, enabled: true })
  for (const enabled of ['true', 1, null, undefined]) assert.equal(validateAiIndexRequest({ enabled }).ok, false)
})

import { bookLabel, librarySource } from '../../app/utils/library_search.js'
import { buildContextBlock } from '../../app/utils/rag_prompt.js'

test('library RAG: citation label, source key and page in the prompt', () => {
  assert.equal(bookLabel('Survival Manual', 'US Army'), 'Survival Manual — US Army')
  assert.equal(bookLabel('Loose', null), 'Loose')
  assert.equal(librarySource('A/B (1)/b.epub'), 'library:A/B (1)/b.epub')
  const block = buildContextBlock([
    { text: 'boil water', metadata: { archive_title: 'Survival Manual — US Army', page: 12 } },
    { text: 'no page', metadata: { archive_title: 'Some ZIM' } },
  ])
  assert.match(block, /\[Context 1 — Survival Manual — US Army, page 12\]/)
  assert.match(block, /\[Context 2 — Some ZIM\]/)
})
