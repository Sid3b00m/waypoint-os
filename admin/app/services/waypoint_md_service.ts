import { access, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import app from '@adonisjs/core/services/app'
import { ensureDirectoryExists, getFile } from '../utils/fs.js'

/**
 * Manages the user-editable `WAYPOINT.md` file that is injected as a system prompt
 * during chat completions. The file lives in the admin storage directory
 * (`/app/storage/WAYPOINT.md` in the container, `/opt/project-nomad/storage/WAYPOINT.md`
 * on the host), so an end user can also edit it directly on disk. The file is
 * created lazily on the first save — a missing or empty file simply means no
 * custom prompt is injected.
 *
 * Older builds called the file `NOMAD.md`. If only that file exists it is renamed to
 * `WAYPOINT.md` the first time it is read or written, so nothing a user wrote is lost.
 * If both exist, `WAYPOINT.md` wins and the old file is left alone.
 */
export class WaypointMdService {
  static STORAGE_PATH = 'storage/WAYPOINT.md'
  static LEGACY_STORAGE_PATH = 'storage/NOMAD.md'

  protected get filePath(): string {
    return app.makePath(WaypointMdService.STORAGE_PATH)
  }

  protected get legacyFilePath(): string {
    return app.makePath(WaypointMdService.LEGACY_STORAGE_PATH)
  }

  /** One-time, idempotent move of the old file name to the new one. */
  async migrateLegacyFile(): Promise<void> {
    const exists = (p: string) =>
      access(p).then(
        () => true,
        () => false
      )
    if ((await exists(this.legacyFilePath)) && !(await exists(this.filePath))) {
      await rename(this.legacyFilePath, this.filePath)
    }
  }

  /**
   * Read the raw file contents. Returns an empty string when the file does not
   * exist yet (the editor renders a template client-side in that case).
   */
  async read(): Promise<string> {
    await this.migrateLegacyFile()
    const content = await getFile(this.filePath, 'string')
    return content ?? ''
  }

  /**
   * Persist the file. Written atomically (tmp file + rename) so a concurrent
   * on-disk edit never observes a half-written file.
   */
  async write(content: string): Promise<void> {
    await this.migrateLegacyFile()
    const filePath = this.filePath
    await ensureDirectoryExists(dirname(filePath))
    const tmpPath = `${filePath}.tmp.${randomUUID()}`
    await writeFile(tmpPath, content, 'utf-8')
    await rename(tmpPath, filePath)
  }

  /**
   * The trimmed contents suitable for injection as a system message, or `null`
   * when the file is missing or blank (so chat behaviour is unchanged).
   */
  async getSystemPrompt(): Promise<string | null> {
    const content = (await this.read()).trim()
    return content.length > 0 ? content : null
  }
}
