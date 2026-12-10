import logger from '@adonisjs/core/services/logger'
import { readFileSync, existsSync } from 'fs'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import KVStore from '#models/kv_store'
import { isSafeVersionTag } from '#services/github_release_service'
import { buildUpdateRequest } from '../utils/update_request.js'
import type { SystemUpdateStatus } from '../../types/system.js'

type UpdateStatus = SystemUpdateStatus

export { buildUpdateRequest, type SystemUpdateRequest } from '../utils/update_request.js'

export class SystemUpdateService {
  private static SHARED_DIR = '/app/update-shared'
  private static REQUEST_FILE = join(SystemUpdateService.SHARED_DIR, 'update-request')
  private static STATUS_FILE = join(SystemUpdateService.SHARED_DIR, 'update-status')
  private static LOG_FILE = join(SystemUpdateService.SHARED_DIR, 'update-log')

  /**
   * Requests a system update by creating a request file that the sidecar will detect.
   * The sidecar downloads the source of the tag from GitHub (Sid3b00m/waypoint-os), backs up
   * the current setup, builds the new Command Center image on this machine and switches to it
   * (rolling back if it does not come up healthy).
   *
   * @param options.targetTag - Git tag to install (e.g. "v0.2.0"). When omitted, the tag found
   *   by the last GitHub check (`system.latestTag`) is used. Auto-update passes an
   *   eligibility-vetted tag here.
   * @param options.requester - Identifier recorded in the request file for auditing.
   */
  async requestUpdate(options?: {
    targetTag?: string
    requester?: string
  }): Promise<{ success: boolean; message: string }> {
    try {
      const currentStatus = this.getUpdateStatus()
      if (currentStatus && !['idle', 'complete', 'error'].includes(currentStatus.stage)) {
        return {
          success: false,
          message: `Update already in progress (stage: ${currentStatus.stage})`,
        }
      }

      let targetTag = options?.targetTag
      if (!targetTag) {
        targetTag = ((await KVStore.getValue('system.latestTag')) as string | null) || undefined
      }
      if (!targetTag) {
        const latestVersion = (await KVStore.getValue('system.latestVersion')) as string | null
        if (latestVersion) targetTag = `v${latestVersion}`
      }
      if (!targetTag) {
        return {
          success: false,
          message: 'No update found on GitHub yet. Use "Check again" first.',
        }
      }
      if (!isSafeVersionTag(targetTag)) {
        return { success: false, message: `Refusing to install "${targetTag}": not a version tag.` }
      }

      const requestData = buildUpdateRequest(targetTag, options?.requester ?? 'admin-api')
      await writeFile(SystemUpdateService.REQUEST_FILE, JSON.stringify(requestData, null, 2))
      logger.info(
        `[SystemUpdateService]: System update requested (GitHub ${requestData.repo} tag ${requestData.target_tag}) - sidecar will process shortly`
      )

      return {
        success: true,
        message:
          'Update started. The new version is downloaded from GitHub and built on this machine; the Command Center restarts near the end.',
      }
    } catch (error) {
      logger.error({ err: error }, '[SystemUpdateService] Failed to request system update')
      return {
        success: false,
        message: 'Failed to request system update. Check server logs for details.',
      }
    }
  }

  getUpdateStatus(): UpdateStatus | null {
    try {
      if (!existsSync(SystemUpdateService.STATUS_FILE)) {
        return {
          stage: 'idle',
          progress: 0,
          message: 'No update in progress',
          timestamp: new Date().toISOString(),
        }
      }

      const statusContent = readFileSync(SystemUpdateService.STATUS_FILE, 'utf-8')
      return JSON.parse(statusContent) as UpdateStatus
    } catch (error) {
      logger.error('[SystemUpdateService]: Failed to read update status:', error)
      return null
    }
  }

  getUpdateLogs(): string {
    try {
      if (!existsSync(SystemUpdateService.LOG_FILE)) {
        return 'No update logs available'
      }

      return readFileSync(SystemUpdateService.LOG_FILE, 'utf-8')
    } catch (error) {
      logger.error('[SystemUpdateService]: Failed to read update logs:', error)
      return `Error reading logs: ${error.message}`
    }
  }

  /**
   * Check if the update sidecar is reachable (i.e. shared volume is mounted)
   */
  isSidecarAvailable(): boolean {
    try {
      return existsSync(SystemUpdateService.SHARED_DIR)
    } catch (error) {
      return false
    }
  }
}
