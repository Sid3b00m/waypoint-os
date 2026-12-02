import * as assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  isAllowedLibraryFile,
  libraryExtension,
  sanitizeLibraryFilename,
  uniqueLibraryFilename,
} from '../../app/utils/library_uploads.js'

test('accepts common e-book and document formats, case-insensitively', () => {
  for (const f of ['a.pdf', 'b.EPUB', 'c.mobi', 'd.azw3', 'e.cbz', 'f.cbr', 'g.txt', 'h.docx', 'i.fb2', 'j.djvu']) {
    assert.equal(isAllowedLibraryFile(f), true, f)
  }
})

test('rejects executables, archives and extensionless files', () => {
  for (const f of ['x.exe', 'y.sh', 'z.zip', 'w.tar.gz', 'noext', '.pdf', 'evil.pdf.exe']) {
    assert.equal(isAllowedLibraryFile(f), false, f)
  }
})

test('extension parsing', () => {
  assert.equal(libraryExtension('Book.Name.PDF'), 'pdf')
  assert.equal(libraryExtension('Book'), null)
})

test('sanitize strips paths, traversal and odd characters but keeps spaces', () => {
  assert.equal(sanitizeLibraryFilename('../../etc/passwd.pdf'), 'passwd.pdf')
  assert.equal(sanitizeLibraryFilename('C:\\Users\\me\\My Book: Vol 1?.epub'), 'My Book_ Vol 1_.epub')
  assert.equal(sanitizeLibraryFilename('...hidden.pdf'), 'hidden.pdf')
  assert.equal(sanitizeLibraryFilename('   '), 'book')
  const long = sanitizeLibraryFilename('a'.repeat(300) + '.pdf')
  assert.ok(long.length <= 180 && long.endsWith('.pdf'))
})

test('unique names avoid collisions', () => {
  const existing = new Set(['Book.pdf', 'Book (2).pdf'])
  assert.equal(uniqueLibraryFilename('Book.pdf', existing), 'Book (3).pdf')
  assert.equal(uniqueLibraryFilename('Other.pdf', existing), 'Other.pdf')
})
