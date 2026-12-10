#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-only
//
// waypoint-zim-helper: a separate program that reads ZIM files with libzim
// (@openzim/libzim, GPL-3.0) and prints JSON to stdout. The Waypoint OS
// Command Center (Apache-2.0) runs it as a child process and never loads
// libzim itself. This file and this folder are licensed GPL-3.0 (see LICENSE).
//
// Usage:
//   zim-helper.mjs metadata <file.zim>
//       One JSON object: { uuid, metadata: {Title, Name, ...}, articleCount,
//       mediaCount, filesize, illustration: { mimetype, data(base64) } | null }
//
//   zim-helper.mjs articles <file.zim> [--resume-at N] [--skip-articles N] [--limit N]
//       Newline-delimited JSON, one object per line:
//         { "type": "archive", "metadata": {...}, "articleCount": N, "entryCount": N }
//         { "type": "article", "path": "...", "title": "...", "html": "..." }   (repeated)
//         { "type": "end", "direntsConsumed": N, "articlesReturned": N }
//       Walks entries in path order. --resume-at seeks to a dirent offset (the
//       cursor returned as direntsConsumed by an earlier batch). Without it,
//       --skip-articles skips that many article entries from the start (legacy
//       resume). --limit stops after that many articles.
//
// Errors print { "type": "error", "code": "...", "message": "..." } and exit 2.
// Codes: usage, not_found, invalid_zim, cursor_past_end, read_failed.

import { open } from 'node:fs/promises'
import { Archive } from '@openzim/libzim'

const META_KEYS = [
  'Title', 'Name', 'Description', 'Language', 'Creator', 'Publisher',
  'Flavour', 'Tags', 'Date',
]

function out(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n')
}

function fail(code, message) {
  out({ type: 'error', code, message })
  process.exitCode = 2
}

// libzim aborts the process on a corrupt file, so check the magic number first.
async function isZim(file) {
  let fh
  try {
    fh = await open(file, 'r')
    const buf = Buffer.alloc(4)
    const { bytesRead } = await fh.read(buf, 0, 4, 0)
    return bytesRead === 4 && buf[0] === 0x5a && buf[1] === 0x49 && buf[2] === 0x4d && buf[3] === 0x04
  } catch (e) {
    if (e && e.code === 'ENOENT') return null
    return false
  } finally {
    await fh?.close()
  }
}

function readMetadata(archive) {
  const metadata = {}
  for (const key of META_KEYS) {
    try {
      const v = archive.getMetadata(key)
      if (v) metadata[key] = v
    } catch {
      // key not present
    }
  }
  return metadata
}

function isArticle(entry) {
  try {
    if (entry.isRedirect) return false
    const mime = entry.item.mimetype
    return mime === 'text/html' || mime === 'application/xhtml+xml'
  } catch {
    return false
  }
}

function cmdMetadata(archive) {
  let illustration = null
  try {
    if (archive.illustrationSizes.size > 0) {
      const size = archive.illustrationSizes.has(48) ? 48 : [...archive.illustrationSizes][0]
      const item = archive.getIllustrationItem(size)
      illustration = { mimetype: item.mimetype || null, data: item.data.data.toString('base64') }
    }
  } catch {
    // no illustration
  }
  const filesize = typeof archive.filesize === 'bigint' ? Number(archive.filesize) : archive.filesize
  out({
    uuid: archive.uuid || null,
    metadata: readMetadata(archive),
    articleCount: archive.articleCount,
    mediaCount: archive.mediaCount,
    filesize,
    illustration,
  })
}

function toInt(v, name) {
  if (v === undefined) return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`)
  return n
}

async function cmdArticles(archive, opts) {
  const range = archive.iterByPath()
  const resumeAt = opts.resumeAt && opts.resumeAt > 0 ? opts.resumeAt : undefined
  const skipArticles = resumeAt === undefined ? opts.skipArticles || 0 : 0
  const limit = opts.limit ?? Infinity

  if (resumeAt !== undefined && resumeAt > range.size) {
    fail('cursor_past_end', `ZIM resume cursor ${resumeAt} is past the end of the archive (${range.size} entries); the file changed since the last batch`)
    return
  }

  out({ type: 'archive', metadata: readMetadata(archive), articleCount: archive.articleCount, entryCount: range.size })

  // libzim takes a signed 32-bit maxResults; a real archive's entry count fits.
  const entries = resumeAt !== undefined ? range.offset(resumeAt, range.size) : range
  const seen = new Set()
  let skipped = 0
  let returned = 0
  let consumed = 0

  for (const entry of entries) {
    if (skipped < skipArticles) {
      consumed++
      if (isArticle(entry) && !seen.has(entry.path)) skipped++
      continue
    }
    if (returned >= limit) break
    consumed++
    if (!isArticle(entry)) continue
    if (seen.has(entry.path)) continue
    seen.add(entry.path)
    const html = entry.item.data.data.toString('utf-8')
    out({ type: 'article', path: entry.path, title: entry.title || entry.path, html })
    returned++
    // Let stdout drain so a huge batch does not pile up in memory.
    if (process.stdout.writableNeedDrain) {
      await new Promise((resolve) => process.stdout.once('drain', resolve))
    }
  }
  out({ type: 'end', direntsConsumed: consumed, articlesReturned: returned })
}

async function main(argv) {
  const [cmd, file, ...rest] = argv
  if (!cmd || !file || !['metadata', 'articles'].includes(cmd)) {
    fail('usage', 'usage: zim-helper.mjs metadata|articles <file.zim> [--resume-at N] [--skip-articles N] [--limit N]')
    return
  }
  const opts = {}
  try {
    for (let i = 0; i < rest.length; i += 2) {
      const flag = rest[i]
      const val = rest[i + 1]
      if (flag === '--resume-at') opts.resumeAt = toInt(val, flag)
      else if (flag === '--skip-articles') opts.skipArticles = toInt(val, flag)
      else if (flag === '--limit') opts.limit = toInt(val, flag)
      else throw new Error(`unknown option ${flag}`)
    }
  } catch (e) {
    fail('usage', e.message)
    return
  }

  const ok = await isZim(file)
  if (ok === null) return fail('not_found', `ZIM file not found: ${file}`)
  if (!ok) return fail('invalid_zim', `ZIM file is invalid or corrupted: ${file}`)

  let archive
  try {
    archive = new Archive(file)
  } catch (e) {
    return fail('read_failed', `Could not open ZIM file: ${e.message}`)
  }
  try {
    if (cmd === 'metadata') cmdMetadata(archive)
    else await cmdArticles(archive, opts)
  } catch (e) {
    fail('read_failed', e.message)
  }
}

main(process.argv.slice(2))
