import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  ADMIN_COOKIE,
  SESSION_MAX_MS,
  adminSessions,
  isPasswordRecord,
  isLocalAddress,
  loginLimiter,
  validatePowerRequest,
  verifyPassword,
  type PowerAction,
} from '../utils/admin_auth.js'

/** Admin gate + Shutdown/Reboot requests. Host files live under WAYPOINT_HOST_ROOT (see app/utils/admin_auth.ts). */
export class AdminService {
  readonly root = process.env.WAYPOINT_HOST_ROOT || '/host'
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

  async configured() {
    return isPasswordRecord(await this.json(this.p('nomad-dashboard', 'admin.json')))
  }

  async hostControl() {
    return stat(this.p('admin-state')).then(() => true).catch(() => false)
  }

  async terminalAvailable() {
    return stat(this.p('terminal-sock', 'ttyd.sock')).then((s) => s.isSocket()).catch(() => false)
  }

  async status(token: string | undefined, ip: string) {
    const [configured, hostControl, terminal] = await Promise.all([this.configured(), this.hostControl(), this.terminalAvailable()])
    const authed = adminSessions.check(token, false)
    const last = authed ? await this.json(this.p('admin-state', 'state.json')) : null
    return {
      configured,
      authenticated: authed,
      sessionExpiresInS: authed ? adminSessions.expiresInS(token) : null,
      retryAfterS: loginLimiter.retryAfterS(ip),
      local: isLocalAddress(ip),
      power: hostControl,
      terminal,
      lastPower: last ? { action: last.action ?? null, ok: last.ok === true, error: last.error ?? null, updated: last.updated ?? null } : null,
    }
  }

  async login(ip: string, password: unknown) {
    if (!isLocalAddress(ip)) return { code: 403 as const, message: 'Admin login is only available from the local network or hotspot.' }
    const wait = loginLimiter.retryAfterS(ip)
    if (wait > 0) return { code: 429 as const, message: `Too many wrong passwords. Try again in ${wait} s.`, retryAfterS: wait }
    const rec = await this.json(this.p('nomad-dashboard', 'admin.json'))
    if (!isPasswordRecord(rec)) {
      return { code: 409 as const, message: 'No admin password is set on this machine yet. On the machine run: sudo nomad-admin set-password' }
    }
    if (typeof password === 'string' && verifyPassword(password, rec)) {
      loginLimiter.success(ip)
      return { code: 200 as const, token: adminSessions.create(), maxAgeS: SESSION_MAX_MS / 1000 }
    }
    loginLimiter.fail(ip)
    await new Promise((r) => setTimeout(r, 800)) // slows scripted guessing a little more
    const left = loginLimiter.retryAfterS(ip)
    return { code: 401 as const, message: left ? `Wrong password. Locked for ${left} s.` : 'Wrong password.', retryAfterS: left }
  }

  /** Writes the request the host's nomad-admin-ctl.path acts on. Caller has already checked the session. */
  async requestPower(input: unknown, by: string) {
    const v = validatePowerRequest(input)
    if (!v.ok) return { ok: false as const, code: 422, message: v.message }
    if (!(await this.hostControl())) return { ok: false as const, code: 503, message: 'Power control is only available on a Waypoint OS install.' }
    const file = this.p('admin-state', 'control.json')
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    await writeFile(tmp, JSON.stringify({ action: v.action satisfies PowerAction, request_id: randomUUID(), requested_at: new Date().toISOString(), by }), { mode: 0o600 })
    await rename(tmp, file)
    return {
      ok: true as const,
      code: 202,
      message: v.action === 'reboot' ? 'Rebooting now. The Command Center is back in about a minute.' : 'Shutting down now. Press the power button on the machine to start it again.',
    }
  }
}

export { ADMIN_COOKIE }
