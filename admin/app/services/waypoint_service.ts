import Service from '#models/service'
import logger from '@adonisjs/core/services/logger'
import Docker from 'dockerode'
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'fs/promises'
import { dirname, join, resolve } from 'path'
import { SERVICE_NAMES } from '../../constants/service_names.js'
import { BOOKS_INBOX_STORAGE_PATH, LIBRARY_PACKS_STORAGE_PATH } from '../utils/fs.js'
import {
  DTMF_COMMANDS,
  RADIO_PRESETS,
  RADIO_PROFILES,
  RadioSettings,
  WAYPOINT_NAME,
  WAYPOINT_TAGLINE,
  defaultRadioSettings,
  isoVersion,
  parseEnvFile,
  renderRadioConfigYaml,
  summarizeFirstBoot,
  summarizeGpu,
  summarizeLibrary,
  summarizeSdr,
  validateBackupRequest,
  validateAutoBackupRequest,
  validateRadioSettings,
} from '../utils/waypoint.js'

const RADIO_CONTAINER = 'nomad_radio_gateway'

/** Reads host facts mounted into nomad_admin (see app/utils/waypoint.ts) and drives the radio page. */
export class WaypointService {
  readonly root = process.env.WAYPOINT_HOST_ROOT || '/host'
  private docker = new Docker({ socketPath: '/var/run/docker.sock' })

  private p(...parts: string[]) {
    return join(this.root, ...parts)
  }

  private async json(path: string): Promise<any | null> {
    try {
      return JSON.parse(await readFile(path, 'utf-8'))
    } catch {
      return null
    }
  }

  private async text(path: string): Promise<string | null> {
    try {
      return await readFile(path, 'utf-8')
    } catch {
      return null
    }
  }

  private async exists(path: string) {
    return stat(path).then(() => true).catch(() => false)
  }

  /** Atomic write (tmp + rename) so the host never reads half a file. */
  private async writeAtomic(path: string, data: string, mode = 0o644) {
    await mkdir(dirname(path), { recursive: true })
    const tmp = `${path}.tmp-${process.pid}`
    await writeFile(tmp, data, { mode })
    await rename(tmp, path)
  }

  async hostAvailable() {
    return this.exists(this.p('nomad-state'))
  }

  // ------------------------------------------------------------------------------ hardware
  async hardware() {
    const [gpu, driver, sdr] = await Promise.all([
      this.json(this.p('nomad-state', 'hw', 'gpu.json')),
      this.json(this.p('nomad-state', 'hw', 'driver.json')),
      this.json(this.p('nomad-state', 'hw', 'sdr.json')),
    ])
    return { available: Boolean(gpu || sdr), gpu: summarizeGpu(gpu, driver), sdr: summarizeSdr(sdr) }
  }

  // ------------------------------------------------------------------------------- library
  private async librarySpec() {
    for (const cand of [
      this.p('collections', 'survival-library.json'),
      resolve(process.cwd(), 'assets', 'survival-library.json'),
      resolve(process.cwd(), '..', 'collections', 'survival-library.json'),
    ]) {
      const j = await this.json(cand)
      if (j) return j
    }
    return null
  }

  async library() {
    const packDir = resolve(join(process.cwd(), LIBRARY_PACKS_STORAGE_PATH, 'survival'))
    const [spec, local, imported] = await Promise.all([
      this.librarySpec(),
      this.json(join(packDir, 'catalog.json')),
      this.json(join(packDir, '.imported.json')),
    ])
    const summary = summarizeLibrary(spec, local, imported)
    let uploadsPending = 0
    try {
      const inbox = resolve(join(process.cwd(), BOOKS_INBOX_STORAGE_PATH))
      uploadsPending = (await readdir(inbox)).filter((n) => !n.startsWith('.') && !n.endsWith('.part')).length
    } catch {}
    let books: { installed: boolean; ui_location: string | null; custom_url: string | null } = {
      installed: false,
      ui_location: null,
      custom_url: null,
    }
    try {
      const svc = await Service.query().where('service_name', SERVICE_NAMES.CALIBREWEB).first()
      books = { installed: Boolean(svc?.installed), ui_location: svc?.ui_location || null, custom_url: svc?.custom_url || null }
    } catch (e) {
      logger.warn(`[WaypointService] Books service lookup failed: ${(e as Error).message}`)
    }
    return { ...summary, uploadsPending, books }
  }

  /** Books admin login for the Command Center only (the :8099 page no longer shows it). */
  async booksCredentials() {
    const env = parseEnvFile((await this.text(this.p('nomad-dashboard', 'books.env'))) || '')
    return {
      user: env.BOOKS_USER || 'admin',
      password: env.BOOKS_PASSWORD || null,
      port: Number(env.BOOKS_URL_PORT || 8420),
    }
  }

  // ---------------------------------------------------------------------------- first boot
  async firstBoot() {
    const [steps, content, done] = await Promise.all([
      this.json(this.p('nomad-state', 'status', 'steps.json')),
      this.json(this.p('nomad-state', 'content-state.json')),
      this.exists(this.p('nomad-state', 'content.done')),
    ])
    return { available: Boolean(steps || content), ...summarizeFirstBoot(steps, content, done) }
  }

  // --------------------------------------------------------------------------------- radio
  private radioSettingsPath() {
    return this.p('radio-etc', 'waypoint-radio.json')
  }

  async radioSettings(): Promise<{ settings: RadioSettings; saved: boolean }> {
    const gpu = await this.json(this.p('nomad-state', 'hw', 'gpu.json'))
    const base = defaultRadioSettings(gpu?.default_model)
    const saved = await this.json(this.radioSettingsPath())
    if (!saved) return { settings: base, saved: false }
    return { settings: validateRadioSettings(saved, base).settings, saved: true }
  }

  async radioContainer() {
    try {
      const info = await this.docker.getContainer(RADIO_CONTAINER).inspect()
      return { exists: true, running: Boolean(info.State?.Running), status: info.State?.Status || null, startedAt: info.State?.StartedAt || null }
    } catch {
      return { exists: false, running: false, status: null, startedAt: null }
    }
  }

  async radioStatus() {
    const [{ settings, saved }, control, state, container, installed] = await Promise.all([
      this.radioSettings(),
      this.json(this.p('radio-state', 'control.json')),
      this.json(this.p('radio-state', 'state.json')),
      this.radioContainer(),
      this.exists(this.p('radio-etc')),
    ])
    const v = validateRadioSettings(settings, settings)
    const enabled = control?.enabled === true
    const phase: string = container.running ? 'running' : state?.phase || (enabled ? 'starting' : 'stopped')
    const preset = RADIO_PRESETS.find((p) => p.id === settings.hardware)
    return {
      hostControl: installed,
      saved,
      enabled,
      phase,
      error: container.running ? null : state?.error || null,
      detail: state?.detail || null,
      logTail: Array.isArray(state?.log_tail) ? state.log_tail.slice(-15) : [],
      devices: Array.isArray(state?.devices) ? state.devices : [],
      updated: state?.updated || null,
      container,
      profile: settings.profile,
      profileLabel: RADIO_PROFILES[settings.profile].label,
      notice: RADIO_PROFILES[settings.profile].notice,
      hardware: settings.hardware,
      hardwareLabel: preset?.label || settings.hardware,
      callsign: settings.callsign,
      idIntervalMin: settings.id_interval_min,
      maxIdMinutes: RADIO_PROFILES[settings.profile].maxIdMinutes,
      pinSet: Boolean(settings.dtmf_pin),
      enableBlockers: v.enableBlockers,
      warnings: v.warnings,
      dtmf: DTMF_COMMANDS,
    }
  }

  async saveRadioSettings(input: unknown) {
    const { settings: current } = await this.radioSettings()
    const v = validateRadioSettings(input, current)
    if (Object.keys(v.errors).length) return { ok: false as const, ...v }
    if (!(await this.exists(this.p('radio-etc')))) {
      return { ok: false as const, ...v, errors: { _: 'This Command Center is not running on a Waypoint OS install (no /etc/radio-ai-gateway mount).' } }
    }
    await this.writeAtomic(this.radioSettingsPath(), JSON.stringify(v.settings, null, 2), 0o600)
    await this.writeAtomic(this.p('radio-etc', 'config.yaml'), renderRadioConfigYaml(v.settings), 0o600)
    // A running gateway picks the new config up on restart: re-send the enable request.
    const control = await this.json(this.p('radio-state', 'control.json'))
    if (control?.enabled === true) await this.writeControl(true, 'config saved')
    return { ok: true as const, ...v }
  }

  private async writeControl(enabled: boolean, reason: string) {
    await this.writeAtomic(
      this.p('radio-state', 'control.json'),
      JSON.stringify({ enabled, reason, requested_at: new Date().toISOString(), by: 'command-center' }, null, 1)
    )
  }

  async setRadioEnabled(enabled: boolean) {
    if (!(await this.exists(this.p('radio-state')))) {
      return { ok: false, message: 'Radio control is only available on a Waypoint OS install.' }
    }
    if (enabled) {
      const { settings, saved } = await this.radioSettings()
      if (!saved) return { ok: false, message: 'Save the radio settings first.' }
      const v = validateRadioSettings(settings, settings)
      if (v.enableBlockers.length) return { ok: false, message: v.enableBlockers.join(' ') }
    }
    try {
      await this.writeControl(enabled, enabled ? 'enable' : 'disable')
    } catch (err: any) {
      return { ok: false, message: `Could not write the radio control file (${err?.code || err?.message || err}).` }
    }
    return { ok: true, message: enabled ? 'Starting the radio gateway. The first start can take several minutes.' : 'Radio gateway stopping.' }
  }

  radioYamlPreview(settings: RadioSettings) {
    return renderRadioConfigYaml(settings)
  }

  // -------------------------------------------------------------------------------- backup
  async backupStatus() {
    const installed = await this.exists(this.p('backup-state'))
    const state = await this.json(this.p('backup-state', 'state.json'))
    return {
      hostControl: installed,
      phase: (state?.phase as string) || 'idle',
      action: (state?.action as string) || null,
      error: (state?.error as string) || null,
      detail: (state?.detail as string) || null,
      updated: (state?.updated as string) || null,
      archives: Array.isArray(state?.archives) ? state.archives : [],
      auto: (await this.json(this.p('backup-state', 'auto.json')))?.enabled === true,
    }
  }

  async setAutoBackup(input: { enabled?: unknown }) {
    if (!(await this.exists(this.p('backup-state')))) {
      return { ok: false, message: 'Backup is only available on a Waypoint OS install.' }
    }
    const v = validateAutoBackupRequest(input)
    if (!v.ok) return v
    try {
      await this.writeAtomic(this.p('backup-state', 'auto.json'), JSON.stringify({ enabled: v.enabled }), 0o644)
    } catch (err: any) {
      return { ok: false, message: `Could not save the setting (${err?.code || err?.message || err}).` }
    }
    return { ok: true, enabled: v.enabled, message: v.enabled ? 'Automatic backup is on.' : 'Automatic backup is off.' }
  }

  async requestBackup(input: { action?: unknown; archive?: unknown; password?: unknown }) {
    if (!(await this.exists(this.p('backup-state')))) {
      return { ok: false, message: 'Backup is only available on a Waypoint OS install.' }
    }
    const v = validateBackupRequest(input)
    if (!v.ok) return v
    const cur = await this.json(this.p('backup-state', 'state.json'))
    if (cur?.phase === 'running') return { ok: false, message: 'A backup or restore is already running.' }
    try {
      // mark running first so the page shows progress immediately and a second click is refused
      await this.writeAtomic(this.p('backup-state', 'state.json'), JSON.stringify({ ...(cur || {}), phase: 'running', action: v.control.action, error: null, detail: 'Waiting for the host...' }), 0o644)
      // password goes in its own 0600 file (never in control.json/state.json); the host deletes it after use
      if (v.password) await this.writeAtomic(this.p('backup-state', 'password'), v.password, 0o600)
      await this.writeAtomic(
        this.p('backup-state', 'control.json'),
        JSON.stringify({ ...v.control, requested_at: new Date().toISOString(), by: 'command-center' }, null, 1)
      )
    } catch (err: any) {
      await unlink(this.p('backup-state', 'password')).catch(() => {})
      return { ok: false, message: `Could not write the backup request (${err?.code || err?.message || err}).` }
    }
    return { ok: true, message: v.control.action === 'restore' ? 'Restoring from USB...' : v.control.action === 'scan' ? 'Looking for backups on the USB drive...' : 'Backing up to USB...' }
  }

  // ------------------------------------------------------------------------------ overview
  async overview() {
    const [hardware, library, firstBoot, radio, buildEnv] = await Promise.all([
      this.hardware(),
      this.library(),
      this.firstBoot(),
      this.radioStatus(),
      this.text(this.p('build.env')),
    ])
    return {
      brand: { name: WAYPOINT_NAME, tagline: WAYPOINT_TAGLINE, isoVersion: isoVersion(buildEnv) },
      hostAvailable: await this.hostAvailable(),
      hardware,
      library,
      firstBoot,
      radio,
    }
  }
}
