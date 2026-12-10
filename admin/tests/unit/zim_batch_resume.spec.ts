import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { UnrecoverableError } from 'bullmq'

import { hasResumeCursor } from '../../app/utils/zim_batch_resume.js'
import { readZimMetadata } from '../../app/utils/zim_helper.js'
import { ZIMExtractionService } from '../../app/services/zim_extraction_service.js'

// Real ZIM shipped in the repo, read through the separate GPL zim-helper program.
const ZIM = join(process.cwd(), '..', 'install', 'wikipedia_en_100_mini_2026-01.zim')
const helperReady =
  existsSync(ZIM) && existsSync(join(process.cwd(), '..', 'zim-helper', 'node_modules', '@openzim', 'libzim'))
const skip = helperReady ? false : 'zim-helper dependencies not installed (cd zim-helper && npm ci)'

test('hasResumeCursor rejects an empty or zero cursor', () => {
  assert.equal(hasResumeCursor(undefined), false)
  assert.equal(hasResumeCursor(0), false)
  assert.equal(hasResumeCursor(4), true)
  assert.equal(hasResumeCursor(-1), false)
  assert.equal(hasResumeCursor(1.5), false)
})

test('zim-helper metadata reads title, uuid and counts', { skip }, async () => {
  const meta = await readZimMetadata(ZIM)
  assert.equal(meta.metadata.Title, 'Wikipedia 100')
  assert.ok(meta.uuid)
  assert.ok(meta.articleCount > 0)
})

test('extractZIMContent returns one batch and a cursor that resumes without repeats', { skip }, async () => {
  const svc = new ZIMExtractionService()
  const first = await svc.extractZIMContent(ZIM, { batchSize: 3 })
  assert.equal(first.articlesProcessed, 3)
  assert.ok(first.totalArticles > 0)
  assert.ok(first.resumeAtDirent && first.resumeAtDirent > 0)
  assert.equal(first.chunks[0].archiveMetadata.title, 'Wikipedia 100')

  const second = await svc.extractZIMContent(ZIM, { batchSize: 2, resumeAtDirent: first.resumeAtDirent })
  const both = await svc.extractZIMContent(ZIM, { batchSize: 5 })
  const paths = (r: typeof first) => [...new Set(r.chunks.map((c) => c.articlePath))]
  assert.deepEqual([...paths(first), ...paths(second)], paths(both))

  // Legacy offset (no cursor) lands on the same articles as the seek.
  const legacy = await svc.extractZIMContent(ZIM, { batchSize: 2, startOffset: 3 })
  assert.deepEqual(paths(legacy), paths(second))
})

test('extractZIMContent rejects a cursor past the end as unrecoverable', { skip }, async () => {
  await assert.rejects(
    new ZIMExtractionService().extractZIMContent(ZIM, { batchSize: 1, resumeAtDirent: 999_999_999 }),
    (err: unknown) => err instanceof UnrecoverableError
  )
})
