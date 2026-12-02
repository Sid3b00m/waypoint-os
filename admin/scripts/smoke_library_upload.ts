/**
 * Smoke test for POST /api/library/upload without MySQL/Redis/Docker.
 * Boots a bare Adonis app, runs the real bodyparser middleware + LibraryController.upload against a
 * temp storage dir, and uploads: a 150 MB PDF (over the global 110mb multipart limit), a TXT, an
 * .exe (must be rejected), and a path-traversal name that collides with the PDF.
 *
 *   node --import ts-node-maintained/register/esm scripts/smoke_library_upload.ts
 */
import http from 'node:http'
import { mkdtempSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HttpContextFactory, RequestFactory, ResponseFactory } from '@adonisjs/core/factories/http'
import { BodyParserMiddleware } from '@adonisjs/bodyparser/bodyparser_middleware'
import bodyParserConfig from '../config/bodyparser.js'

import { IgnitorFactory } from '@adonisjs/core/factories'
const ignitor = new IgnitorFactory().withCoreProviders().withCoreConfig().create(new URL('../', import.meta.url))
const app = ignitor.createApp('web')
await app.init(); await app.boot()
const root = mkdtempSync(join(tmpdir(), 'nomadlib-'))
process.chdir(root)
const { default: LibraryController } = await import('../app/controllers/library_controller.js')
const ctrl = new LibraryController()
const mw = new BodyParserMiddleware(bodyParserConfig as any)
const server = http.createServer(async (req, res) => {
  const request = new RequestFactory().merge({ req, res }).create()
  const response = new ResponseFactory().merge({ req, res }).create()
  const ctx = new HttpContextFactory().merge({ request, response }).create(); (ctx as any).route = { pattern: '/api/library/upload' }
  await mw.handle(ctx, async () => {
    await ctrl.upload(ctx as any)
  })
  response.finish()
})
server.listen(0, async () => {
  const port = (server.address() as any).port
  const fd = new FormData()
  fd.append('files', new Blob([Buffer.alloc(150*1024*1024, 1)]), 'My Survival Book.pdf')
  fd.append('files', new Blob(['plain text']), 'notes.txt')
  fd.append('files', new Blob(['MZ']), 'virus.exe')
  fd.append('files', new Blob([Buffer.alloc(10, 2)]), '../../etc/My Survival Book.pdf')
  const r = await fetch(`http://127.0.0.1:${port}/api/library/upload`, { method: 'POST', body: fd })
  console.log('HTTP', r.status, await r.text())
  const fd2 = new FormData(); fd2.append('files', new Blob(['x']), 'bad.zip')
  const r2 = await fetch(`http://127.0.0.1:${port}/api/library/upload`, { method: 'POST', body: fd2 })
  console.log('HTTP', r2.status, await r2.text())
  const inbox = join(root, 'storage/books-inbox')
  for (const f of readdirSync(inbox)) console.log('inbox:', f, statSync(join(inbox, f)).size)
  console.log('staging left:', readdirSync(join(root, 'storage/books-inbox-staging')))
  server.close(); process.exit(0)
})
