import { mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import JSZip from 'jszip'
import * as cheerio from 'cheerio'
import { PDFParse } from 'pdf-parse'
import logger from '@adonisjs/core/services/logger'
import { BOOKS_STORAGE_PATH } from '../utils/fs.js'
import {
  SEARCH_MAX_FILE_BYTES,
  buildFtsQuery,
  chunkText,
  searchExtension,
  titleFromPath,
} from '../utils/library_search.js'

export type SearchHit = { title: string; author: string | null; file: string; page: number | null; snippet: string }
type Progress = { running: boolean; total: number; done: number; added: number; skipped: number; startedAt: number | null; error: string | null }

const idle = (): Progress => ({ running: false, total: 0, done: 0, added: 0, skipped: 0, startedAt: null, error: null })

/**
 * Offline keyword search across the text of every PDF, EPUB and TXT book in the Calibre library
 * (storage/books). Works without the AI stack: one SQLite FTS5 file, no embeddings. Unchanged books
 * are skipped on re-index, so a rescan after adding books is quick.
 */
export class LibrarySearchService {
  private static progress: Progress = idle()

  private booksDir() {
    return resolve(join(process.cwd(), BOOKS_STORAGE_PATH))
  }
  private dbPath() {
    return resolve(join(process.cwd(), 'storage', 'library-search', 'index.sqlite'))
  }

  private async open() {
    const { DatabaseSync } = await import('node:sqlite')
    await mkdir(resolve(join(process.cwd(), 'storage', 'library-search')), { recursive: true })
    const db = new DatabaseSync(this.dbPath())
    db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS docs (id INTEGER PRIMARY KEY, path TEXT UNIQUE, title TEXT, author TEXT, size INTEGER, mtime INTEGER, chunks INTEGER);
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(content, doc UNINDEXED, page UNINDEXED, tokenize = 'porter unicode61');
    `)
    return db
  }

  async status() {
    let docs = 0
    let chunks = 0
    try {
      const db = await this.open()
      docs = (db.prepare('SELECT COUNT(*) n FROM docs WHERE chunks > 0').get() as any).n
      chunks = (db.prepare('SELECT COUNT(*) n FROM chunks').get() as any).n
      db.close()
    } catch (e) {
      logger.warn(`[LibrarySearch] status failed: ${(e as Error).message}`)
    }
    return { books: docs, chunks, ...LibrarySearchService.progress }
  }

  async search(query: string, limit = 20): Promise<{ hits: SearchHit[]; indexed: number }> {
    const q = buildFtsQuery(query)
    const db = await this.open()
    try {
      const indexed = (db.prepare('SELECT COUNT(*) n FROM docs WHERE chunks > 0').get() as any).n as number
      if (!q) return { hits: [], indexed }
      const rows = db
        .prepare(
          `SELECT d.title, d.author, d.path, c.page, snippet(chunks, 0, '[[', ']]', ' … ', 24) AS snip
           FROM chunks c JOIN docs d ON d.id = c.doc
           WHERE chunks MATCH ? ORDER BY rank LIMIT ?`
        )
        .all(q, Math.max(1, Math.min(50, limit))) as any[]
      return {
        indexed,
        hits: rows.map((r) => ({ title: r.title, author: r.author, file: r.path, page: r.page ?? null, snippet: r.snip })),
      }
    } finally {
      db.close()
    }
  }

  /** Starts a background (re)index. Returns false if one is already running. */
  start(): boolean {
    if (LibrarySearchService.progress.running) return false
    LibrarySearchService.progress = { ...idle(), running: true, startedAt: Date.now() }
    this.run().catch((e) => {
      logger.error(`[LibrarySearch] index failed: ${e?.message}`)
      LibrarySearchService.progress = { ...LibrarySearchService.progress, running: false, error: String(e?.message || e) }
    })
    return true
  }

  async listBooks(): Promise<{ rel: string; abs: string; size: number }[]> {
    const base = this.booksDir()
    const out: { rel: string; abs: string; size: number }[] = []
    const entries = await readdir(base, { withFileTypes: true, recursive: true }).catch(() => [])
    for (const e of entries) {
      if (!e.isFile() || e.name.startsWith('.') || !searchExtension(e.name)) continue
      const abs = join((e as any).parentPath ?? (e as any).path ?? base, e.name)
      const st = await stat(abs).catch(() => null)
      if (st) out.push({ rel: abs.slice(base.length + 1), abs, size: st.size })
    }
    return out.sort((a, b) => a.rel.localeCompare(b.rel))
  }

  private async run() {
    const books = await this.listBooks()
    const p = LibrarySearchService.progress
    p.total = books.length
    const db = await this.open()
    try {
      // Forget books that were deleted from the library.
      const here = new Set(books.map((b) => b.rel))
      for (const r of db.prepare('SELECT id, path FROM docs').all() as any[]) {
        if (!here.has(r.path)) this.removeDoc(db, r.id)
      }
      for (const b of books) {
        const st = await stat(b.abs).catch(() => null)
        if (!st) continue
        const known = db.prepare('SELECT id, size, mtime FROM docs WHERE path = ?').get(b.rel) as any
        if (known && known.size === st.size && known.mtime === Math.floor(st.mtimeMs)) {
          p.done++
          continue
        }
        if (known) this.removeDoc(db, known.id)
        const { title, author } = titleFromPath(b.rel)
        let pieces: { page: number | null; text: string }[] = []
        if (st.size <= SEARCH_MAX_FILE_BYTES) {
          try {
            pieces = await this.extract(b.abs)
          } catch (e) {
            logger.warn(`[LibrarySearch] could not read ${b.rel}: ${(e as Error).message}`)
          }
        }
        const doc = db
          .prepare('INSERT INTO docs (path, title, author, size, mtime, chunks) VALUES (?,?,?,?,?,0)')
          .run(b.rel, title, author, st.size, Math.floor(st.mtimeMs))
        const id = Number(doc.lastInsertRowid)
        const ins = db.prepare('INSERT INTO chunks (content, doc, page) VALUES (?,?,?)')
        let n = 0
        db.exec('BEGIN')
        for (const pc of pieces) for (const c of chunkText(pc.text)) { ins.run(c, id, pc.page); n++ }
        db.prepare('UPDATE docs SET chunks = ? WHERE id = ?').run(n, id)
        db.exec('COMMIT')
        if (n) p.added++
        else p.skipped++ // scanned images with no text layer, or unreadable
        p.done++
      }
    } finally {
      db.close()
      LibrarySearchService.progress = { ...LibrarySearchService.progress, running: false }
    }
  }

  private removeDoc(db: any, id: number) {
    db.prepare('DELETE FROM chunks WHERE doc = ?').run(id)
    db.prepare('DELETE FROM docs WHERE id = ?').run(id)
  }

  private async extract(abs: string): Promise<{ page: number | null; text: string }[]> {
    const ext = searchExtension(abs)
    if (ext === 'txt') return [{ page: null, text: await readFile(abs, 'utf-8') }]
    if (ext === 'pdf') {
      const parser = new PDFParse({ data: await readFile(abs) })
      try {
        const data: any = await parser.getText()
        if (Array.isArray(data.pages) && data.pages.length) {
          return data.pages.map((pg: any) => ({ page: pg.num ?? null, text: pg.text || '' }))
        }
        return [{ page: null, text: data.text || '' }]
      } finally {
        await parser.destroy()
      }
    }
    // epub: chapters in reading order
    const zip = await JSZip.loadAsync(await readFile(abs))
    const container = await zip.file('META-INF/container.xml')?.async('text')
    const opfPath = container ? cheerio.load(container, { xml: true })('rootfile').attr('full-path') : null
    if (!opfPath) return []
    const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
    const $o = cheerio.load((await zip.file(opfPath)?.async('text')) || '', { xml: true })
    const manifest = new Map<string, string>()
    $o('manifest item').each((_, el) => {
      const mt = $o(el).attr('media-type') || ''
      if (mt.includes('html') || mt.includes('xml')) manifest.set($o(el).attr('id') || '', $o(el).attr('href') || '')
    })
    const order: string[] = []
    $o('spine itemref').each((_, el) => {
      const h = manifest.get($o(el).attr('idref') || '')
      if (h) order.push(h)
    })
    const out: { page: number | null; text: string }[] = []
    for (const href of order.length ? order : [...manifest.values()]) {
      const html = await zip.file(dir + decodeURIComponent(href))?.async('text')
      if (!html) continue
      const $ = cheerio.load(html)
      $('script, style').remove()
      const text = $('body').text().trim()
      if (text) out.push({ page: null, text })
    }
    return out
  }
}
