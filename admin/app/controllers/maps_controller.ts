import {
  MapService,
  MapPreflightAbortedError,
  MapPreflightTimeoutError,
} from '#services/map_service'
import MapMarker from '#models/map_marker'
import {
  assertNotPrivateUrl,
  downloadCollectionValidator,
  filenameParamValidator,
  mapExtractPreflightValidator,
  mapExtractValidator,
  remoteDownloadValidator,
  remoteDownloadValidatorOptional,
} from '#validators/common'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import vine from '@vinejs/vine'
import { createWriteStream } from 'node:fs'
import { open, readdir, rename, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import logger from '@adonisjs/core/services/logger'
import { ensureDirectoryExists } from '../utils/fs.js'
import {
  MAP_UPLOAD_MAX_BYTES,
  isMapFilename,
  isPmtilesHeader,
  sanitizeMapFilename,
  uniqueMapFilename,
} from '../utils/map_uploads.js'

@inject()
export default class MapsController {
  constructor(private mapService: MapService) {}

  async index({ inertia }: HttpContext) {
    const baseAssetsCheck = await this.mapService.ensureBaseAssets()
    const [regionFiles, worldBasemapExists] = await Promise.all([
      this.mapService.listRegions(),
      this.mapService.checkWorldBasemapExists(),
    ])
    return inertia.render('maps', {
      maps: {
        baseAssetsExist: baseAssetsCheck,
        worldBasemapExists,
        regionFiles: regionFiles.files,
      },
    })
  }

  async downloadBaseAssets({ request }: HttpContext) {
    const payload = await request.validateUsing(remoteDownloadValidatorOptional)
    if (payload.url) assertNotPrivateUrl(payload.url)
    await this.mapService.downloadBaseAssets(payload.url)
    return { success: true }
  }

  async setupWorldBasemap({ response }: HttpContext) {
    try {
      const ready = await this.mapService.provisionWorldBasemap()
      if (!ready) {
        return response.status(500).send({
          message:
            'Could not download the base map. Please connect this Waypoint to the internet and try again.',
        })
      }
      return { success: true }
    } catch {
      return response.status(500).send({
        message:
          'Could not download the base map. Please connect this Waypoint to the internet and try again.',
      })
    }
  }

  async downloadRemote({ request }: HttpContext) {
    const payload = await request.validateUsing(remoteDownloadValidator)
    assertNotPrivateUrl(payload.url)
    const filename = await this.mapService.downloadRemote(payload.url)
    return {
      message: 'Download started successfully',
      filename,
      url: payload.url,
    }
  }

  async downloadCollection({ request }: HttpContext) {
    const payload = await request.validateUsing(downloadCollectionValidator)
    const resources = await this.mapService.downloadCollection(payload.slug)
    return {
      message: 'Collection download started successfully',
      slug: payload.slug,
      resources,
    }
  }

  // For providing a "preflight" check in the UI before actually starting a background download
  async downloadRemotePreflight({ request }: HttpContext) {
    const payload = await request.validateUsing(remoteDownloadValidator)
    assertNotPrivateUrl(payload.url)
    const info = await this.mapService.downloadRemotePreflight(payload.url)
    return info
  }

  async fetchLatestCollections({}: HttpContext) {
    const success = await this.mapService.fetchLatestCollections()
    return { success }
  }

  async listCuratedCollections({}: HttpContext) {
    return await this.mapService.listCuratedCollections()
  }

  async listRegions({}: HttpContext) {
    return await this.mapService.listRegions()
  }

  async globalMapInfo({}: HttpContext) {
    return await this.mapService.getGlobalMapInfo()
  }

  async downloadGlobalMap({}: HttpContext) {
    const result = await this.mapService.downloadGlobalMap()
    return {
      message: 'Download started successfully',
      ...result,
    }
  }

  async listCountries({}: HttpContext) {
    return { countries: await this.mapService.listCountries() }
  }

  async listCountryGroups({}: HttpContext) {
    return { groups: await this.mapService.listCountryGroups() }
  }

  async extractPreflight({ request, response }: HttpContext) {
    const payload = await request.validateUsing(mapExtractPreflightValidator)

    // The picker fires a new estimate on every selection change and aborts the old
    // one. Kill the pmtiles child when the connection drops before we answer, or each
    // abandoned estimate keeps reading the remote archive for up to the full timeout.
    // Listen on the ServerResponse: IncomingMessage 'close' fires once the body is
    // read, not when the client goes away.
    const abort = new AbortController()
    const res = response.response
    const onClose = () => {
      if (!res.writableFinished) abort.abort()
    }
    res.once('close', onClose)

    try {
      return await this.mapService.extractPreflight(payload, abort.signal)
    } catch (error) {
      if (error instanceof MapPreflightAbortedError) {
        // Nobody is listening. Skip the error handler so this isn't logged as a 500.
        return
      }
      // A timeout is the user's selection being too big for this box, not a server
      // fault, so say so instead of a bare 500 (#1258).
      if (error instanceof MapPreflightTimeoutError) {
        return response.status(504).send({ message: error.message })
      }
      throw error
    }
  }

  async extractRegion({ request }: HttpContext) {
    const payload = await request.validateUsing(mapExtractValidator)
    const result = await this.mapService.extractRegion(payload)
    return {
      message: 'Extract started successfully',
      ...result,
    }
  }

  /**
   * Adds user-supplied .pmtiles map files (e.g. from another machine or a USB stick) to the offline map
   * storage. Streamed to a temporary name, checked for the PMTiles header, then renamed into place so the
   * map viewer never sees a half-written or non-map file.
   */
  async upload({ request, response }: HttpContext) {
    const dir = resolve(join(process.cwd(), 'storage', 'maps', 'pmtiles'))
    await ensureDirectoryExists(dir)
    const existing = new Set((await readdir(dir).catch(() => [])) as string[])
    const saved: string[] = []
    const rejected: { name: string; reason: string }[] = []
    const partials: string[] = []
    try {
      request.multipart.onFile('*', {}, async (part) => {
        const clientName = part.filename || ''
        if (!isMapFilename(clientName)) {
          part.resume()
          rejected.push({ name: clientName, reason: 'not a .pmtiles file' })
          return
        }
        const name = uniqueMapFilename(sanitizeMapFilename(clientName), existing)
        const finalPath = resolve(join(dir, name))
        if (!finalPath.startsWith(dir + sep)) {
          part.resume()
          rejected.push({ name: clientName, reason: 'invalid filename' })
          return
        }
        const tmpPath = join(dir, `.upload-${Date.now()}-${name}.part`)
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
            if (bytes > MAP_UPLOAD_MAX_BYTES && !tooBig) {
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
        const fh = await open(tmpPath, 'r')
        const head = Buffer.alloc(8)
        try {
          await fh.read(head, 0, 8, 0)
        } finally {
          await fh.close()
        }
        if (!isPmtilesHeader(head)) {
          await unlink(tmpPath).catch(() => {})
          rejected.push({ name: clientName, reason: 'not a valid PMTiles (v3) map' })
          return
        }
        await rename(tmpPath, finalPath)
        existing.add(name)
        saved.push(name)
      })
      await request.multipart.process({ limit: MAP_UPLOAD_MAX_BYTES })
    } catch (error) {
      logger.error('[MapsController] Map upload failed:', error)
      for (const p of partials) await unlink(p).catch(() => {})
      return response.status(500).send({ message: 'Upload failed', saved, rejected })
    }
    if (saved.length === 0) {
      return response.status(rejected.length ? 422 : 400).send({
        message: rejected.length ? `No map added: ${rejected[0].reason}` : 'No file received',
        saved,
        rejected,
      })
    }
    return response.status(201).send({
      message: `${saved.length} map file(s) added. They show in the map viewer now.`,
      saved,
      rejected,
    })
  }

  async styles({ request, response }: HttpContext) {
    // Automatically ensure base assets are present before generating styles
    const baseAssetsExist = await this.mapService.ensureBaseAssets()
    if (!baseAssetsExist) {
      return response.status(500).send({
        message:
          'Base map assets are missing and could not be downloaded. Please check your connection and try again.',
      })
    }

    const forwardedProto = request.headers()['x-forwarded-proto'];

    const protocol: string = forwardedProto
      ? (typeof forwardedProto === 'string' ? forwardedProto : request.protocol())
      : request.protocol();

    const styles = await this.mapService.generateStylesJSON(request.host(), protocol)
    return response.json(styles)
  }

  async delete({ request, response }: HttpContext) {
    const payload = await request.validateUsing(filenameParamValidator)

    try {
      await this.mapService.delete(payload.params.filename)
    } catch (error) {
      if (error.message === 'not_found') {
        return response.status(404).send({
          message: `Map file with key ${payload.params.filename} not found`,
        })
      }
      throw error // Re-throw any other errors and let the global error handler catch
    }

    return {
      message: 'Map file deleted successfully',
    }
  }

  // --- Map Markers ---

  async listMarkers({}: HttpContext) {
    return await MapMarker.query().orderBy('created_at', 'asc')
  }

  async createMarker({ request }: HttpContext) {
    const payload = await request.validateUsing(
      vine.compile(
        vine.object({
          name: vine.string().trim().minLength(1).maxLength(255),
          longitude: vine.number().min(-180).max(180),
          latitude: vine.number().min(-90).max(90),
          color: vine.string().trim().maxLength(20).optional(),
          custom_color: vine.string().trim().maxLength(7).nullable().optional(),
          icon: vine.string().trim().maxLength(50).nullable().optional(),
          icon_color: vine.string().trim().maxLength(7).nullable().optional(),
          visible: vine.boolean().optional(),
          notes: vine.string().trim().maxLength(500).nullable().optional(),
          marker_type: vine.string().trim().maxLength(20).optional(),
        })
      )
    )

    const marker = await MapMarker.create({
      name: payload.name,
      longitude: payload.longitude,
      latitude: payload.latitude,
      color: payload.color ?? 'orange',
      custom_color: payload.custom_color ?? null,
      icon: payload.icon ?? null,
      icon_color: payload.icon_color ?? null,
      visible: payload.visible ?? true,
      notes: payload.notes ?? null,
      marker_type: payload.marker_type ?? 'pin',
    })

    return marker
  }

  async updateMarker({ request, response }: HttpContext) {
    const { id } = request.params()
    const marker = await MapMarker.find(id)

    if (!marker) {
      return response.status(404).send({ message: 'Marker not found' })
    }

    const payload = await request.validateUsing(
      vine.compile(
        vine.object({
          name: vine.string().trim().minLength(1).maxLength(255).optional(),
          color: vine.string().trim().maxLength(20).optional(),
          custom_color: vine.string().trim().maxLength(7).nullable().optional(),
          icon: vine.string().trim().maxLength(50).nullable().optional(),
          icon_color: vine.string().trim().maxLength(7).nullable().optional(),
          visible: vine.boolean().optional(),
          longitude: vine.number().min(-180).max(180).optional(),
          latitude: vine.number().min(-90).max(90).optional(),
          notes: vine.string().trim().maxLength(500).nullable().optional(),
          marker_type: vine.string().trim().maxLength(20).optional(),
        })
      )
    )

    if (payload.name !== undefined) marker.name = payload.name
    if (payload.color !== undefined) marker.color = payload.color
    if (payload.custom_color !== undefined) marker.custom_color = payload.custom_color
    if (payload.icon !== undefined) marker.icon = payload.icon
    if (payload.icon_color !== undefined) marker.icon_color = payload.icon_color
    if (payload.visible !== undefined) marker.visible = payload.visible
    if (payload.longitude !== undefined) marker.longitude = payload.longitude
    if (payload.latitude !== undefined) marker.latitude = payload.latitude
    if (payload.notes !== undefined) marker.notes = payload.notes
    if (payload.marker_type !== undefined) marker.marker_type = payload.marker_type

    await marker.save()
    return marker
  }

  async deleteMarker({ request, response }: HttpContext) {
    const { id } = request.params()
    const marker = await MapMarker.find(id)
    if (!marker) {
      return response.status(404).send({ message: 'Marker not found' })
    }
    await marker.delete()
    return { message: 'Marker deleted' }
  }
}
