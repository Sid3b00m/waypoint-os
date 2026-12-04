/**
 * Waypoint OS admin gate: pure helpers (no Adonis imports) so they stay unit-testable.
 *
 * The Command Center has no user accounts (upstream design, issue #8). Shutdown, Reboot and the browser terminal
 * sit behind ONE admin password. Its scrypt hash is written by the host (`nomad-admin set-password`) to
 * /etc/nomad/dashboard/admin.json, which the container only reads.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const ADMIN_COOKIE = 'waypoint_admin'
export const SESSION_IDLE_MS = 30 * 60_000
export const SESSION_MAX_MS = 8 * 3600_000

export type PasswordRecord = { v: number; alg: string; N: number; r: number; p: number; salt: string; hash: string }

export function isPasswordRecord(x: any): x is PasswordRecord {
  return Boolean(x && x.alg === 'scrypt' && Number.isInteger(x.N) && Number.isInteger(x.r) && Number.isInteger(x.p) && typeof x.salt === 'string' && typeof x.hash === 'string')
}

export function verifyPassword(password: string, rec: unknown): boolean {
  if (!isPasswordRecord(rec) || typeof password !== 'string' || password.length === 0 || password.length > 256) return false
  try {
    const want = Buffer.from(rec.hash, 'base64')
    const got = scryptSync(password, Buffer.from(rec.salt, 'base64'), want.length, { N: rec.N, r: rec.r, p: rec.p, maxmem: 256 * 1024 * 1024 })
    return got.length === want.length && timingSafeEqual(got, want)
  } catch {
    return false
  }
}

// ----------------------------------------------------------------------------------------- sessions
export class SessionStore {
  private sessions = new Map<string, { created: number; seen: number }>()
  private sockets = new Map<string, Set<{ destroy: () => void }>>()
  constructor(private now: () => number = Date.now) {}

  create(): string {
    const token = randomBytes(32).toString('base64url')
    this.sessions.set(token, { created: this.now(), seen: this.now() })
    this.sweep()
    return token
  }

  /** true when the token is a live session; refreshes the idle timer unless `touch` is false. */
  check(token: string | undefined | null, touch = true): boolean {
    if (!token) return false
    const s = this.sessions.get(token)
    if (!s) return false
    const t = this.now()
    if (t - s.seen > SESSION_IDLE_MS || t - s.created > SESSION_MAX_MS) {
      this.destroy(token)
      return false
    }
    if (touch) s.seen = t
    return true
  }

  expiresInS(token: string | undefined | null): number | null {
    const s = token ? this.sessions.get(token) : undefined
    if (!s) return null
    return Math.max(0, Math.floor((Math.min(s.seen + SESSION_IDLE_MS, s.created + SESSION_MAX_MS) - this.now()) / 1000))
  }

  /** Terminal sockets of a session close with it (logout / expiry). */
  attach(token: string, sock: { destroy: () => void }) {
    if (!this.sockets.has(token)) this.sockets.set(token, new Set())
    this.sockets.get(token)!.add(sock)
  }
  detach(token: string, sock: { destroy: () => void }) {
    this.sockets.get(token)?.delete(sock)
  }

  destroy(token: string) {
    this.sessions.delete(token)
    for (const s of this.sockets.get(token) || []) {
      try { s.destroy() } catch {}
    }
    this.sockets.delete(token)
  }

  sweep() {
    for (const token of [...this.sessions.keys()]) this.check(token, false)
  }
  get size() {
    return this.sessions.size
  }
}

// ----------------------------------------------------------------------------------------- lockout
/**
 * Wrong-password limiter. Per client address: 5 failures inside 15 min lock that address for 5 min
 * (doubling on each repeat, max 1 h). Across all addresses: 40 failures in 10 min slow everyone down
 * with a 30 s lock, so a botnet of hotspot guests cannot grind through guesses. A locked client is
 * refused WITHOUT the password being checked.
 */
export class LoginLimiter {
  private perIp = new Map<string, { fails: number[]; lockedUntil: number; strikes: number }>()
  private global: number[] = []
  private globalLockedUntil = 0
  constructor(private now: () => number = Date.now) {}

  /** seconds the caller must wait, or 0 */
  retryAfterS(ip: string): number {
    const t = this.now()
    const e = this.perIp.get(ip)
    const wait = Math.max(this.globalLockedUntil - t, e ? e.lockedUntil - t : 0)
    return wait > 0 ? Math.ceil(wait / 1000) : 0
  }

  fail(ip: string) {
    const t = this.now()
    const e = this.perIp.get(ip) || { fails: [], lockedUntil: 0, strikes: 0 }
    e.fails = e.fails.filter((x) => t - x < 15 * 60_000).concat(t)
    if (e.fails.length >= 5) {
      e.strikes += 1
      e.lockedUntil = t + Math.min(5 * 60_000 * 2 ** (e.strikes - 1), 3600_000)
      e.fails = []
    }
    this.perIp.set(ip, e)
    this.global = this.global.filter((x) => t - x < 10 * 60_000).concat(t)
    if (this.global.length >= 40) {
      this.globalLockedUntil = t + 30_000
      this.global = []
    }
    if (this.perIp.size > 2000) this.perIp.clear()
  }

  success(ip: string) {
    this.perIp.delete(ip)
  }
}

export const adminSessions = new SessionStore()
export const loginLimiter = new LoginLimiter()

// ----------------------------------------------------------------------------------------- helpers
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim()
  }
  return out
}

export function adminCookieFrom(header: string | undefined): string | undefined {
  return parseCookies(header)[ADMIN_COOKIE]
}

/** Private / LAN / hotspot / Tailscale / loopback only. The terminal and power endpoints refuse anything else. */
export function isLocalAddress(addr: string | undefined): boolean {
  if (!addr) return false
  const a = addr.replace(/^::ffff:/i, '').toLowerCase()
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(a)
  if (m) {
    const [o1, o2] = [Number(m[1]), Number(m[2])]
    return o1 === 10 || o1 === 127 || (o1 === 172 && o2 >= 16 && o2 <= 31) || (o1 === 192 && o2 === 168) ||
      (o1 === 169 && o2 === 254) || (o1 === 100 && o2 >= 64 && o2 <= 127)
  }
  return a === '::1' || a.startsWith('fe80:') || a.startsWith('fc') || a.startsWith('fd')
}

export const POWER_ACTIONS = ['reboot', 'poweroff'] as const
export type PowerAction = (typeof POWER_ACTIONS)[number]

export function validatePowerRequest(body: any): { ok: true; action: PowerAction } | { ok: false; message: string } {
  const action = body?.action
  if (!POWER_ACTIONS.includes(action)) return { ok: false, message: 'action must be "reboot" or "poweroff"' }
  if (body?.confirm !== true) return { ok: false, message: 'confirmation required' }
  return { ok: true, action }
}
