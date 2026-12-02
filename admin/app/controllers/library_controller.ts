import Service from '#models/service'
import type { HttpContext } from '@adonisjs/core/http'
import logger from '@adonisjs/core/services/logger'
import { createWriteStream } from 'fs'
import { chown, readFile, readdir, rename, stat, unlink } from 'fs/promises'
import { join, resolve, sep } from 'path'
import { SERVICE_NAMES } from '../../constants/service_names.js'
import {
  BOOKS_INBOX_STAGING_STORAGE_PATH,
  BOOKS_INBOX_STORAGE_PATH,
  LIBRARY_PACKS_STORAGE_PATH,
  ensureDirectoryExists,
} from '../utils/fs.js'
import {
  LIBRARY_ALLOWED_EXTENSIONS,
  LIBRARY_MAX_FILE_BYTES,
  isAllowedLibraryFile,
  sanitizeLibraryFilename,
  uniqueLibraryFilename,
} from '../utils/library_uploads.js'

// Calibre-Web Automated runs as PUID/PGID 1000 (see the seeder). Inbox files must be owned by it
// or CWA can't delete them after import and they get re-ingested.
const LIBRARY_UID = 1000
const LIBRARY_GID = 1000

type PackSummary = {
  id: string
  name: string
  version: string | null
  count: number
  total_bytes: number
  imported: boolean
}

export default class LibraryController {
  private inboxPath() {
    return resolve(join(process.cwd(), BOOKS_INBOX_STORAGE_PATH))
  }

  private async libraryService() {
    try {
      return await Service.query().where('service_name', SERVICE_NAMES.CALIBREWEB).first()
    } catch (error) {
      // Never fail an upload or the status page just because the DB is briefly unavailable.
      logger.warn(`[LibraryController] could not read Library service state: ${error?.message}`)
      return null
    }
  }

  private async listInbox(): Promise<{ name: string; size: number }[]> {
    const base = this.inboxPath()
    try {
      const entries = await readdir(base, { withFileTypes: true, recursive: true })
      const files: { name: string; size: number }[] = []
      for (const e of entries) {
        if (!e.isFile() || e.name.endsWith('.part') || e.name.startsWith('.')) continue
        const full = join((e as any).parentPath ?? (e as any).path ?? base, e.name)
        const st = await stat(full).catch(() => null)
        if (st) files.push({ name: full.slice(base.length + 1), size: st.size })
      }
      return files.sort((a, b) => a.name.localeCompare(b.name))
    } catch {
      return []
    }
  }

  private async listPacks(): Promise<PackSummary[]> {
    const base = resolve(join(process.cwd(), LIBRARY_PACKS_STORAGE_PATH))
    const packs: PackSummary[] = []
    const dirs = await readdir(base, { withFileTypes: true }).catch(() => [])
    for (const d of dirs) {
      if (!d.isDirectory()) continue
      try {
        // Content packs live in storage/library/<pack>/ with a catalog.json written by
        // nomad-library-fetch (manifest.json accepted for older packs). nomad-library-import
        // records what it added in .imported.json.
        const raw = await readFile(join(base, d.name, 'catalog.json'), 'utf-8').catch(() =>
          readFile(join(base, d.name, 'manifest.json'), 'utf-8')
        )
        const manifest = JSON.parse(raw)
        const imported = await stat(join(base, d.name, '.imported.json')).then(() => true).catch(() => false)
        packs.push({
          id: d.name,
          name: manifest.name ?? d.name,
          version: manifest.spec_version ?? manifest.version ?? null,
          count: manifest.items?.length ?? manifest.count ?? 0,
          total_bytes:
            manifest.total_bytes ??
            (manifest.items ?? []).reduce((n: number, i: any) => n + (i.size_bytes ?? i.size ?? 0), 0),
          imported,
        })
      } catch {
        // not a pack
      }
    }
    return packs
  }

  private async status() {
    const svc = await this.libraryService()
    return {
      service: svc
        ? {
            service_name: svc.service_name,
            friendly_name: svc.friendly_name,
            installed: svc.installed,
            installation_status: svc.installation_status,
            ui_location: svc.ui_location,
            custom_url: (svc as any).custom_url ?? null,
          }
        : null,
      inbox: await this.listInbox(),
      packs: await this.listPacks(),
      allowed_extensions: LIBRARY_ALLOWED_EXTENSIONS,
      max_file_bytes: LIBRARY_MAX_FILE_BYTES,
    }
  }

  async index({ inertia }: HttpContext) {
    return inertia.render('library', { library: await this.status() })
  }

  async getStatus({}: HttpContext) {
    return this.status()
  }

  /**
   * Streams one or more e-book files into storage/books-inbox. Processed manually (see
   * config/bodyparser.ts) so large scanned PDFs never buffer in memory or /tmp.
   */
  async upload({ request, response }: HttpContext) {
    const base = this.inboxPath()
    const staging = resolve(join(process.cwd(), BOOKS_INBOX_STAGING_STORAGE_PATH))
    await ensureDirectoryExists(base)
    await ensureDirectoryExists(staging)
    const existing = new Set((await readdir(base).catch(() => [])) as string[])
    const saved: string[] = []
    const rejected: { name: string; reason: string }[] = []
    const partials: string[] = []

    try {
      request.multipart.onFile('*', {}, async (part) => {
        const clientName = part.filename || ''
        if (!isAllowedLibraryFile(clientName)) {
          part.resume()
          rejected.push({ name: clientName, reason: 'unsupported file type' })
          return
        }
        const name = uniqueLibraryFilename(sanitizeLibraryFilename(clientName), existing)
        existing.add(name)
        const finalPath = resolve(join(base, name))
        if (!finalPath.startsWith(base + sep)) {
          part.resume()
          rejected.push({ name: clientName, reason: 'invalid filename' })
          return
        }
        // Write into a staging folder next to the inbox (same filesystem), then rename into the
        // inbox: the rename is atomic, so CWA's watcher never sees a half-written book.
        const tmpPath = join(staging, `${Date.now()}-${name}`)
        partials.push(tmpPath)
        let bytes = 0
        let tooBig = false
        const ws = createWriteStream(tmpPath)
        await new Promise<void>((res, rej) => {
          ws.on('error', rej)
          ws.on('finish', res)
          part.on('error', rej)
          part.on('data', (chunk: Buffer) => {
            bytes += chunk.length
            if (bytes > LIBRARY_MAX_FILE_BYTES && !tooBig) {
              tooBig = true
              part.unpipe(ws)
              part.resume()
              ws.end()
            }
          })
          part.pipe(ws)
        })
        if (tooBig) {
          await unlink(tmpPath).catch(() => {})
          rejected.push({ name: clientName, reason: 'file too large' })
          return
        }
        await chown(tmpPath, LIBRARY_UID, LIBRARY_GID).catch(() => {})
        await rename(tmpPath, finalPath)
        saved.push(name)
      })

      // The global multipart limit (110mb, config/bodyparser.ts) also applies to manually processed
      // streams unless overridden here. Each file is capped at LIBRARY_MAX_FILE_BYTES above; allow a
      // multi-file batch up to 4 GiB per request.
      await request.multipart.process({ limit: LIBRARY_MAX_FILE_BYTES * 4 })
    } catch (error) {
      logger.error('[LibraryController] Upload failed:', error)
      for (const p of partials) await unlink(p).catch(() => {})
      return response.status(500).send({ message: 'Upload failed', saved, rejected })
    }

    if (saved.length === 0) {
      return response
        .status(rejected.length ? 422 : 400)
        .send({ message: rejected.length ? 'No supported files were uploaded' : 'No file received', saved, rejected })
    }
    const svc = await this.libraryService()
    return response.status(201).send({
      message: svc?.installed
        ? `${saved.length} file(s) queued. The Books app will import them within a minute.`
        : `${saved.length} file(s) saved. Install the Books app from the Supply Depot to import them.`,
      saved,
      rejected,
    })
  }
}
