import type { ApplicationService } from '@adonisjs/core/types'
import http from 'node:http'
import net from 'node:net'
import { join } from 'node:path'
import logger from '@adonisjs/core/services/logger'
import { adminCookieFrom, adminSessions, isLocalAddress, ADMIN_COOKIE } from '../app/utils/admin_auth.js'

/**
 * Browser terminal: ttyd (host service nomad-terminal, bound to a Unix socket only) is reachable only through this
 * proxy, under /admin/terminal/. Every HTTP request and WebSocket upgrade needs a live admin session and a local
 * client address. ttyd itself starts /bin/login, so a real Linux account + password is needed on top of that.
 */
const PREFIX = '/admin/terminal'

function stripAdminCookie(headers: http.IncomingHttpHeaders) {
  const h = { ...headers }
  if (h.cookie) {
    const kept = h.cookie.split(';').filter((c) => c.trim().split('=')[0] !== ADMIN_COOKIE).join(';').trim()
    if (kept) h.cookie = kept
    else delete h.cookie
  }
  return h
}

export default class AdminTerminalProvider {
  constructor(protected app: ApplicationService) {}

  async ready() {
    if (this.app.getEnvironment() !== 'web') return
    const server = await this.app.container.make('server')
    const node = server.getNodeServer()
    if (!node) return
    const sock = join(process.env.WAYPOINT_HOST_ROOT || '/host', 'terminal-sock', 'ttyd.sock')

    const deny = (res: http.ServerResponse, code: number, msg: string) => {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(msg)
    }
    const authorised = (req: http.IncomingMessage) => {
      const token = adminCookieFrom(req.headers.cookie)
      return adminSessions.check(token) ? token! : null
    }

    // Take over 'request' for /admin/terminal only; everything else goes to Adonis unchanged.
    const adonisListeners = node.listeners('request') as Array<(...a: any[]) => void>
    node.removeAllListeners('request')
    node.on('request', (req: http.IncomingMessage, res: http.ServerResponse) => {
      const url = req.url || '/'
      if (url !== PREFIX && !url.startsWith(PREFIX + '/') && !url.startsWith(PREFIX + '?')) {
        for (const l of adonisListeners) l.call(node, req, res)
        return
      }
      if (!isLocalAddress(req.socket.remoteAddress)) return deny(res, 403, 'Local network only')
      if (!authorised(req)) {
        res.writeHead(302, { Location: '/settings/admin', 'Cache-Control': 'no-store' })
        return void res.end()
      }
      if (url === PREFIX) {
        res.writeHead(302, { Location: PREFIX + '/' })
        return void res.end()
      }
      const up = http.request({ socketPath: sock, path: url, method: req.method, headers: stripAdminCookie(req.headers) }, (r) => {
        res.writeHead(r.statusCode || 502, { ...r.headers, 'Cache-Control': 'no-store' })
        r.pipe(res)
      })
      up.on('error', () => deny(res, 502, 'The terminal service is not running on this machine.'))
      req.pipe(up)
    })

    node.on('upgrade', (req: http.IncomingMessage, socket: net.Socket, head: Buffer) => {
      const url = req.url || '/'
      if (!url.startsWith(PREFIX + '/')) return socket.destroy()
      const token = isLocalAddress(req.socket.remoteAddress) ? authorised(req) : null
      if (!token) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        return
      }
      const up = net.connect(sock)
      up.on('error', () => socket.destroy())
      socket.on('error', () => up.destroy())
      up.on('connect', () => {
        const headers = stripAdminCookie(req.headers)
        let raw = `${req.method} ${url} HTTP/1.1\r\n`
        for (const [k, v] of Object.entries(headers)) for (const x of Array.isArray(v) ? v : [v]) raw += `${k}: ${x}\r\n`
        up.write(raw + '\r\n')
        if (head?.length) up.write(head)
        socket.pipe(up)
        up.pipe(socket)
      })
      adminSessions.attach(token, socket)
      socket.on('close', () => {
        adminSessions.detach(token, socket)
        up.destroy()
      })
    })
    logger.info(`[AdminTerminal] proxy ready on ${PREFIX}/ -> ${sock}`)
  }
}
