import logger from '@adonisjs/core/services/logger'
import { RagService } from '#services/rag_service'
import { LibrarySearchService } from '#services/library_search_service'
import { LIBRARY_RAG_COLLECTION } from '../../constants/kb_collections.js'
import { bookLabel, librarySource, titleFromPath } from '../utils/library_search.js'

type RagProgress = { running: boolean; total: number; done: number; embedded: number; skipped: number; error: string | null }
const idle = (): RagProgress => ({ running: false, total: 0, done: 0, embedded: 0, skipped: 0, error: null })

/**
 * Opt-in library RAG: embeds the text of each library book (PDF/EPUB/TXT) into its own
 * `library-books` collection with title, author and page, so chat can answer from the books and
 * cite book + page. Runs in the background, resumes where it stopped (unchanged books are skipped),
 * and stops as soon as the owner turns the option off. Retrieval itself is gated in RagService.
 */
export class LibraryRagService {
  private static progress: RagProgress = idle()
  private static stopRequested = false

  constructor(
    private rag: RagService,
    private lib = new LibrarySearchService()
  ) {}

  private async tracked() {
    const db = await this.lib.open()
    db.exec('CREATE TABLE IF NOT EXISTS rag_docs (path TEXT PRIMARY KEY, size INTEGER, mtime INTEGER, chunks INTEGER)')
    return db
  }

  async status() {
    let books = 0
    let chunks = 0
    try {
      const db = await this.tracked()
      const r = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(chunks),0) c FROM rag_docs WHERE chunks > 0').get() as any
      books = r.n
      chunks = r.c
      db.close()
    } catch {}
    return { aiBooks: books, aiChunks: chunks, ai: { ...LibraryRagService.progress } }
  }

  stop() {
    LibraryRagService.stopRequested = true
  }

  start(): boolean {
    if (LibraryRagService.progress.running) return false
    LibraryRagService.stopRequested = false
    LibraryRagService.progress = { ...idle(), running: true }
    this.run().catch((e) => {
      logger.error(`[LibraryRag] failed: ${e?.message}`)
      LibraryRagService.progress = { ...LibraryRagService.progress, running: false, error: String(e?.message || e) }
    })
    return true
  }

  private async run() {
    const p = LibraryRagService.progress
    const books = await this.lib.listBooks()
    p.total = books.length
    const db = await this.tracked()
    try {
      // Books removed from the library: drop their points too.
      const here = new Set(books.map((b) => b.rel))
      for (const r of db.prepare('SELECT path FROM rag_docs').all() as any[]) {
        if (!here.has(r.path)) {
          await this.rag.deletePointsBySource(librarySource(r.path))
          db.prepare('DELETE FROM rag_docs WHERE path = ?').run(r.path)
        }
      }
      for (const b of books) {
        if (LibraryRagService.stopRequested) break
        const known = db.prepare('SELECT size, mtime FROM rag_docs WHERE path = ?').get(b.rel) as any
        const { stat } = await import('node:fs/promises')
        const st = await stat(b.abs).catch(() => null)
        if (!st) continue
        const mtime = Math.floor(st.mtimeMs)
        if (known && known.size === st.size && known.mtime === mtime) {
          p.done++
          continue
        }
        const source = librarySource(b.rel)
        if (known) await this.rag.deletePointsBySource(source)
        const { title, author } = titleFromPath(b.rel)
        let pieces: { page: number | null; text: string }[] = []
        try {
          pieces = await this.lib.extract(b.abs)
        } catch (e) {
          logger.warn(`[LibraryRag] could not read ${b.rel}: ${(e as Error).message}`)
        }
        let chunks = 0
        for (const pc of pieces) {
          if (LibraryRagService.stopRequested) break
          if (pc.text.trim().length < 40) continue
          const res = await this.rag.embedAndStoreText(pc.text, {
            source,
            content_type: 'library_book',
            collection: LIBRARY_RAG_COLLECTION,
            archive_title: bookLabel(title, author),
            ...(pc.page != null ? { page: pc.page } : {}),
          })
          if (!res) {
            // Embedding model or Ollama not available: stop instead of failing every page.
            p.error = 'The AI Assistant is not ready (embedding model missing or not running). Install or start it, then turn this on again.'
            await this.rag.deletePointsBySource(source)
            LibraryRagService.stopRequested = true
            break
          }
          chunks += res.chunks
        }
        if (LibraryRagService.stopRequested) {
          // Partial book: remove its points so the next run redoes it cleanly.
          await this.rag.deletePointsBySource(source)
          break
        }
        db.prepare('INSERT OR REPLACE INTO rag_docs (path, size, mtime, chunks) VALUES (?,?,?,?)').run(b.rel, st.size, mtime, chunks)
        if (chunks) p.embedded++
        else p.skipped++
        p.done++
      }
    } finally {
      db.close()
      LibraryRagService.progress = { ...LibraryRagService.progress, running: false }
    }
  }
}
