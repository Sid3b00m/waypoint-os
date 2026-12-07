import type { HttpContext } from '@adonisjs/core/http'
import { inject } from '@adonisjs/core'
import KVStore from '#models/kv_store'
import { LibrarySearchService } from '#services/library_search_service'
import { LibraryRagService } from '#services/library_rag_service'
import { RagService } from '#services/rag_service'
import { validateAiIndexRequest } from '../utils/library_search.js'

@inject()
export default class LibrarySearchController {
  private svc = new LibrarySearchService()
  constructor(private ragService: RagService) {}

  async search({ request, response }: HttpContext) {
    const q = String(request.input('q', '')).slice(0, 200)
    const status = await this.svc.status()
    // First search on a fresh unit: build the index in the background instead of returning nothing silently.
    if (status.books === 0 && !status.running) this.svc.start()
    const { hits } = await this.svc.search(q)
    return response.send({ hits, indexing: (await this.svc.status()).running })
  }

  async status() {
    const rag = new LibraryRagService(this.ragService)
    return {
      ...(await this.svc.status()),
      ...(await rag.status()),
      aiEnabled: (await KVStore.getValue('library.aiIndex')) === true,
    }
  }

  async reindex({ response }: HttpContext) {
    const started = this.svc.start()
    return response.status(202).send({ started, message: started ? 'Indexing started.' : 'Indexing is already running.' })
  }

  /**
   * Opt-in library RAG. On: the chat assistant also searches the books (with title and page) and the
   * books are embedded in the background into their own collection. Off: chat ignores the books at
   * once and any embedding run stops; already-embedded books are kept so turning it on again is quick.
   */
  async ai({ request, response }: HttpContext) {
    const v = validateAiIndexRequest(request.body())
    if (!v.ok) return response.status(422).send(v)
    await KVStore.setValue('library.aiIndex', v.enabled)
    const rag = new LibraryRagService(this.ragService)
    if (v.enabled) {
      const started = rag.start()
      return response.send({
        ok: true,
        enabled: true,
        message: started
          ? 'Library AI is on. The books are being prepared in the background (this can take hours). Chat will use them as they are ready.'
          : 'Library AI is on. Preparing the books is already running.',
      })
    }
    rag.stop()
    return response.send({
      ok: true,
      enabled: false,
      message: 'Library AI is off. Chat no longer uses the books. Books already prepared are kept for when you turn it on again.',
    })
  }
}
