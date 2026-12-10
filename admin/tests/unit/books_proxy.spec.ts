import * as assert from 'node:assert/strict'
import { test } from 'node:test'

import { isBooksPathBlocked, renderBooksProxyConfig } from '../../app/utils/books_proxy.js'

test('Books proxy refuses the admin, sign-in, sign-up and account pages', () => {
  for (const p of ['/admin', '/admin/config', '/admin/user/1', '/login', '/register', '/user/2', '/me',
    '/logout', '/upload', '/kobo/abc/v1/library/sync', '/cwa-settings', '/remote/login']) {
    assert.equal(isBooksPathBlocked(p), true, p)
  }
})

test('Books proxy lets guests browse, read and download', () => {
  for (const p of ['/', '/book/12', '/download/12/epub/12.epub', '/read/12/epub', '/search?query=water',
    '/opds', '/cover/12', '/static/css/main.css', '/category/stored', '/metadata', '/members', '/users-guide']) {
    assert.equal(isBooksPathBlocked(p), false, p)
  }
})

test('generated nginx config proxies to Calibre-Web, blocks logins and strips basic auth', () => {
  const c = renderBooksProxyConfig()
  assert.match(c, /listen 8080;/)
  assert.match(c, /set \$books_upstream http:\/\/nomad_calibreweb:8083;/)
  assert.match(c, /location ~ \^\/\(\(admin\|login\|logout\|register\|user\|me\|/)
  assert.match(c, /return 403/)
  assert.match(c, /proxy_set_header Authorization "";/)
})
