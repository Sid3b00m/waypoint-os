import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { rm } from 'node:fs/promises'
import { DrugReferenceService } from '#services/drug_reference_service'
import { OllamaService } from '#services/ollama_service'
import {
  attachImagesToLatestUserMessage,
  ChatImageError,
  normalizeChatImages,
} from '../utils/chat_images.js'
import {
  buildDrugSystemPrompt,
  DRUG_AI_DISCLAIMER,
  IMAGE_READ_PROMPT,
  parseImageRead,
} from '../../util/drug_ai.js'

const NO_MODEL = 'Needs an AI model. Install one in Settings, then try again.'
const NO_VISION = 'Needs an AI model that can read images. Install one in Settings to use photos.'

/**
 * Medications AI mode. Optional: with no model installed it only reports that.
 * Photos are read from a temp file, normalized in memory and deleted; never stored.
 */
@inject()
export default class DrugAiController {
  constructor(private ollama: OllamaService) {}

  private async pickModels() {
    try {
      const models = await this.ollama.getModels()
      let vision: string | null = null
      for (const m of models) {
        if ((await this.ollama.getModelCapabilities(m.name)).vision === 'supported') {
          vision = m.name
          break
        }
      }
      return { text: vision ?? models[0]?.name ?? null, vision }
    } catch {
      return { text: null, vision: null }
    }
  }

  /** GET /api/drug-reference/ai/status */
  async status() {
    const { text, vision } = await this.pickModels()
    return { available: !!text, vision: !!vision, message: text ? null : NO_MODEL }
  }

  /** POST /api/drug-reference/ai/ask — multipart: question, optional image */
  async ask({ request, response }: HttpContext) {
    const files = request.files('image', { size: '8mb', extnames: ['jpg', 'jpeg', 'png', 'webp'] })
    const cleanup = () =>
      Promise.all(files.filter((f) => f.tmpPath).map((f) => rm(f.tmpPath!, { force: true }).catch(() => undefined)))
    try {
      const question = String(request.input('question', '')).trim().slice(0, 1000)
      if (!question && files.length === 0) {
        return response.status(422).send({ message: 'Ask a question or add a photo.' })
      }
      const { text, vision } = await this.pickModels()
      if (!text) return response.status(503).send({ message: NO_MODEL })
      if (files.length > 0 && !vision) return response.status(503).send({ message: NO_VISION })

      const service = new DrugReferenceService()
      let names: string[] = []
      let imprint = ''
      if (files.length > 0) {
        const images = await normalizeChatImages(files.slice(0, 1))
        const read = await this.ollama.chat({
          model: vision!,
          messages: attachImagesToLatestUserMessage([{ role: 'user', content: IMAGE_READ_PROMPT }], images),
        })
        ;({ names, imprint } = parseImageRead(read.message.content))
      }

      // Look up labels for names read from the photo, else for the typed question.
      const labels = []
      const seen = new Set<number>()
      for (const q of names.length ? names : question ? [question] : []) {
        for (const hit of (await service.search(q, { limit: 2 })).slice(0, 2)) {
          if (seen.has(hit.id)) continue
          seen.add(hit.id)
          const label = await service.find(hit.id)
          if (label) labels.push(label)
        }
      }

      const answer = await this.ollama.chat({
        model: text,
        messages: [
          { role: 'system', content: buildDrugSystemPrompt(labels, imprint) },
          {
            role: 'user',
            content:
              question ||
              `What is this medication${names.length ? ` (${names.join(', ')})` : ''}, what is it for, and what should I watch out for?`,
          },
        ],
      })

      return {
        answer: answer.message.content,
        readFromPhoto: files.length > 0 ? { names, imprint } : null,
        labels: labels.map((l) => ({ id: l.id, brand_name: l.brand_name, generic_name: l.generic_name })),
        disclaimer: DRUG_AI_DISCLAIMER,
      }
    } catch (err) {
      if (err instanceof ChatImageError) return response.status(err.status).send({ message: err.message })
      logger.warn(`[DrugAiController] ask failed: ${err instanceof Error ? err.message : String(err)}`)
      return response.status(500).send({ message: 'The AI could not answer. Try again.' })
    } finally {
      await cleanup()
    }
  }
}
