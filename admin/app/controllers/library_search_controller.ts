import type { HttpContext } from '@adonisjs/core/http'
import KVStore from '#models/kv_store'
import logger from '@adonisjs/core/services/logger'
import { join } from 'node:path'
import { LibrarySearchService } from '#services/library_search_service'
import { EmbedFileJob } from '#jobs/embed_file_job'
import { BOOKS_STORAGE_PATH } from '../utils/fs.js'
import { validateAiIndexRequest } from '../utils/library_search.js'

const AI_COLLECTION = 'Survival Library'

export default class LibrarySearchController {
  private svc = new LibrarySearchService()

  async search({ request, response }: HttpContext) {
    const q = String(request.input('q', '')).slice(0, 200)
    const status = await this.svc.status()
    // First search on a fresh unit: build the index in the background instead of returning nothing silently.
    if (status.books === 0 && !status.running) this.svc.start()
    const { hits } = await this.svc.search(q)
    return response.send({ hits, indexing: (await this.svc.status()).running })
  }

  async status() {
    return { ...(await this.svc.status()), ai: (await KVStore.getValue('library.aiIndex')) === true }
  }

  async reindex({ response }: HttpContext) {
    const started = this.svc.start()
    return response.status(202).send({ started, message: started ? 'Indexing started.' : 'Indexing is already running.' })
  }

  /** Opt-in: also embed the library into the AI knowledge base. Turning it on queues every book; off stops adding new ones. */
  async ai({ request, response }: HttpContext) {
    const v = validateAiIndexRequest(request.body())
    if (!v.ok) return response.status(422).send(v)
    await KVStore.setValue('library.aiIndex', v.enabled)
    let queued = 0
    if (v.enabled) {
      for (const b of await this.svc.listBooks()) {
        try {
          const r = await EmbedFileJob.dispatch({
            filePath: join(process.cwd(), BOOKS_STORAGE_PATH, b.rel),
            fileName: b.rel.split('/').pop() || b.rel,
            fileSize: b.size,
            collection: AI_COLLECTION,
          })
          if (r.created) queued++
        } catch (e) {
          logger.warn(`[LibrarySearch] could not queue ${b.rel}: ${(e as Error).message}`)
        }
      }
    }
    return response.send({
      ok: true,
      enabled: v.enabled,
      queued,
      message: v.enabled
        ? `AI search is on. ${queued} book(s) queued; this can take hours and needs the AI Assistant installed.`
        : 'AI search is off. Books already added to the AI knowledge base stay until you remove the "Survival Library" collection there.',
    })
  }
}
