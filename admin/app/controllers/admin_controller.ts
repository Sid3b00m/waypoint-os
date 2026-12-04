import type { HttpContext } from '@adonisjs/core/http'
import { AdminService } from '#services/admin_service'
import { AiHardwareService } from '#services/ai_hardware_service'
import { ADMIN_COOKIE, adminCookieFrom, adminSessions, isLocalAddress, SESSION_MAX_MS } from '../utils/admin_auth.js'
import { isSameOriginRequest } from '../utils/waypoint.js'

/** Admin & Power page, admin login/logout, Shutdown/Reboot. The browser terminal is proxied in providers/admin_terminal_provider.ts. */
export default class AdminController {
  private svc = new AdminService()
  private ai = new AiHardwareService()

  private sameOrigin({ request }: HttpContext) {
    return isSameOriginRequest({
      host: request.header('host'),
      origin: request.header('origin'),
      referer: request.header('referer'),
      secFetchSite: request.header('sec-fetch-site'),
    })
  }

  private token(ctx: HttpContext) {
    return adminCookieFrom(ctx.request.header('cookie'))
  }

  async page({ inertia, request }: HttpContext) {
    const token = adminCookieFrom(request.header('cookie'))
    return inertia.render('settings/admin', { admin: await this.svc.status(token, request.ip()) })
  }

  async status(ctx: HttpContext) {
    ctx.response.header('Cache-Control', 'no-store')
    return this.svc.status(this.token(ctx), ctx.request.ip())
  }

  async login(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    ctx.response.header('Cache-Control', 'no-store')
    const res = await this.svc.login(ctx.request.ip(), ctx.request.body()?.password)
    if (res.code !== 200) {
      if ('retryAfterS' in res && res.retryAfterS) ctx.response.header('Retry-After', String(res.retryAfterS))
      return ctx.response.status(res.code).send({ ok: false, message: res.message, retryAfterS: 'retryAfterS' in res ? res.retryAfterS : 0 })
    }
    const old = this.token(ctx)
    if (old) adminSessions.destroy(old)
    ctx.response.append('Set-Cookie', `${ADMIN_COOKIE}=${res.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_MS / 1000}`)
    return { ok: true, message: 'Signed in.' }
  }

  async logout(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    const t = this.token(ctx)
    if (t) adminSessions.destroy(t)
    ctx.response.append('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
    return { ok: true }
  }

  async power(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    if (!isLocalAddress(ctx.request.ip())) return ctx.response.status(403).send({ message: 'Local network only' })
    if (!adminSessions.check(this.token(ctx))) return ctx.response.status(401).send({ ok: false, message: 'Admin sign-in required.' })
    const res = await this.svc.requestPower(ctx.request.body(), ctx.request.ip())
    return ctx.response.status(res.code).send(res)
  }

  // ------------------------------------------------------------------------- Settings > AI hardware
  async aiPage({ inertia, request }: HttpContext) {
    const token = adminCookieFrom(request.header('cookie'))
    const admin = await this.svc.status(token, request.ip())
    return inertia.render('settings/ai-hardware', { admin, ai: admin.authenticated ? await this.ai.status() : null })
  }

  async aiStatus(ctx: HttpContext) {
    ctx.response.header('Cache-Control', 'no-store')
    if (!isLocalAddress(ctx.request.ip())) return ctx.response.status(403).send({ message: 'Local network only' })
    if (!adminSessions.check(this.token(ctx))) return ctx.response.status(401).send({ ok: false, message: 'Admin sign-in required.' })
    return this.ai.status()
  }

  async aiRequest(ctx: HttpContext, action: 'setup' | 'refresh') {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    if (!isLocalAddress(ctx.request.ip())) return ctx.response.status(403).send({ message: 'Local network only' })
    if (!adminSessions.check(this.token(ctx))) return ctx.response.status(401).send({ ok: false, message: 'Admin sign-in required.' })
    const res = await this.ai.request(action, ctx.request.body(), ctx.request.ip())
    return ctx.response.status(res.code).send(res)
  }

  async aiSetup(ctx: HttpContext) {
    return this.aiRequest(ctx, 'setup')
  }

  async aiRefresh(ctx: HttpContext) {
    return this.aiRequest(ctx, 'refresh')
  }
}
