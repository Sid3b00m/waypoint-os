import * as assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'

import {
  DTMF_COMMANDS,
  RADIO_PRESETS,
  defaultRadioSettings,
  isSameOriginRequest,
  isoVersion,
  parseEnvFile,
  parseGpuNotes,
  renderRadioConfigYaml,
  summarizeFirstBoot,
  summarizeGpu,
  summarizeLibrary,
  summarizeSdr,
  validateRadioSettings,
} from '../../app/utils/waypoint.js'

const fx = (n: string) => JSON.parse(readFileSync(new URL(`../fixtures/waypoint/${n}`, import.meta.url), 'utf-8'))
const spec = JSON.parse(readFileSync(new URL('../../../collections/survival-library.json', import.meta.url), 'utf-8'))

test('GPU summary: Quadro RTX 4000 -> CUDA, nvidia-580-open, friendly name', () => {
  const g = summarizeGpu(fx('gpu-quadro-rtx4000.json'), { loaded: true, version: '580.95.05', gpu_memory: '8192 MiB' })
  assert.equal(g.detected, true)
  assert.equal(g.name, 'NVIDIA Quadro RTX 4000')
  assert.equal(g.family, 'Turing')
  assert.equal(g.ollamaVariant, 'cuda')
  assert.equal(g.driverPackage, 'nvidia-580-open')
  assert.equal(g.driverLoaded, true)
  assert.equal(g.driverVersion, '580.95.05')
  assert.equal(g.defaultModel, 'llama3.2:3b')
  assert.equal(g.others.length, 1) // the QEMU display adapter
})

test('GPU summary: VM with display-only adapter -> CPU, no crash on missing driver.json', () => {
  const g = summarizeGpu(fx('gpu-qemu-cpu.json'), null)
  assert.equal(g.detected, false)
  assert.equal(g.ollamaVariant, 'cpu')
  assert.equal(g.driverLoaded, null)
  assert.match(g.name, /display only/)
  assert.equal(summarizeGpu(null, null).name, 'Not detected yet')
})

test('SDR summary', () => {
  const s = summarizeSdr({ sdrs: [{ vid: '0bda', pid: '2838', device: 'RTL-SDR (RTL2832U)', soapy: 'rtlsdr', serial: '00000001' }], count: 1, needs_online_install: [], krakensdr: false })
  assert.equal(s.count, 1)
  assert.equal(s.devices[0].usb, '0bda:2838')
  assert.equal(summarizeSdr(null).count, 0)
})

test('library summary before first boot comes from the canonical spec (2026-12-01b)', () => {
  const l = summarizeLibrary(spec, null, null)
  assert.equal(l.specVersion, '2026-12-01b')
  assert.equal(l.tier, 'essentials')
  assert.equal(l.tierCount, spec.tiers.essentials.count)
  assert.equal(l.state, 'not-started')
  const ids = l.collections.map((c) => c.id)
  assert.ok(ids.includes('us-military'), 'US military manuals listed')
  assert.ok(ids.includes('internet-archive-pd'), 'Internet Archive homesteading listed')
  assert.equal(l.collections.reduce((n, c) => n + c.count, 0), spec.tiers.essentials.count)
})

test('library summary after download/import', () => {
  const items = spec.items.filter((i: any) => (i.tier || 'essentials') === 'essentials' && i.collection !== 'hesperian')
  const local = { ...spec, items, installed_tier: 'essentials', failed_ids: [] }
  const half = Object.fromEntries(items.slice(0, 10).map((i: any) => [i.id, i.sha256]))
  assert.equal(summarizeLibrary(spec, local, half).state, 'importing')
  const all = Object.fromEntries(items.map((i: any) => [i.id, i.sha256]))
  const done = summarizeLibrary(spec, local, all)
  assert.equal(done.state, 'ready')
  assert.equal(done.imported, items.length)
  assert.equal(done.downloaded, items.length)
})

test('first-boot summary from real QEMU test state', () => {
  const fb = summarizeFirstBoot(fx('steps.json'), fx('content-state.json'), true)
  assert.equal(fb.complete, true)
  assert.equal(fb.done, fb.total)
  assert.deepEqual(fb.steps.map((s) => s.key), ['identity', 'gpu', 'stack', 'sdr', 'wikipedia', 'books-app', 'survival-library', 'ai-model'])
  const early = summarizeFirstBoot({ identity: { state: 'done' }, gpu: { state: 'running', detail: 'installing nvidia-580-open' } }, null, false)
  assert.equal(early.complete, false)
  assert.equal(early.steps.find((s) => s.key === 'gpu')!.state, 'running')
  assert.equal(early.steps.find((s) => s.key === 'survival-library')!.state, 'pending')
})

test('env + build.env parsing', () => {
  assert.deepEqual(parseEnvFile('# c\nBOOKS_USER=admin\nBOOKS_PASSWORD=abc=def\n'), { BOOKS_USER: 'admin', BOOKS_PASSWORD: 'abc=def' })
  assert.equal(isoVersion('NOMAD_ISO_VERSION="0.1.0-test4"\nX=1'), '0.1.0-test4')
  assert.equal(isoVersion(null), null)
})

test('same-origin guard blocks cross-site browser requests only', () => {
  assert.equal(isSameOriginRequest({ host: '10.0.0.5:8080', secFetchSite: 'same-origin' }), true)
  assert.equal(isSameOriginRequest({ host: '10.0.0.5:8080', secFetchSite: 'cross-site' }), false)
  assert.equal(isSameOriginRequest({ host: '10.0.0.5:8080', origin: 'http://10.0.0.5:8080' }), true)
  assert.equal(isSameOriginRequest({ host: '10.0.0.5:8080', origin: 'http://evil.example' }), false)
  assert.equal(isSameOriginRequest({ host: '10.0.0.5:8080', referer: 'http://evil.example/x' }), false)
  assert.equal(isSameOriginRequest({ host: '10.0.0.5:8080' }), true) // curl on the LAN
})

test('radio defaults cannot be enabled until licensed details are filled in', () => {
  const v = validateRadioSettings(defaultRadioSettings('llama3.2:3b'))
  assert.deepEqual(v.errors, {})
  assert.ok(v.enableBlockers.some((b) => /call sign/.test(b)))
  assert.ok(v.enableBlockers.some((b) => /control operator/.test(b)))
  assert.ok(v.enableBlockers.some((b) => /license notice/.test(b)))
  assert.equal(v.settings.llm_url, 'http://127.0.0.1:11434')
})

test('valid ham setup has no blockers and renders a Part 97 config', () => {
  const v = validateRadioSettings({ ...defaultRadioSettings(), callsign: 'kf0abc', control_operator: 'KF0ABC', dtmf_pin: '4821', license_ack: true, frequency_mhz: '146.52' })
  assert.deepEqual(v.errors, {})
  assert.deepEqual(v.enableBlockers, [])
  assert.equal(v.settings.callsign, 'KF0ABC')
  const cfg = parse(renderRadioConfigYaml(v.settings))
  assert.equal(cfg.profile, 'profiles/ham.yaml')
  assert.equal(cfg.hardware, 'hardware/baofeng-aioc.yaml')
  assert.equal(cfg.regulatory.id.interval_s, 600)
  assert.equal(cfg.regulatory.frequency.mhz, 146.52)
  assert.equal(cfg.ai.start_enabled, false)
  assert.equal(cfg.dtmf.pin, '4821')
  assert.deepEqual(Object.keys(cfg.dtmf.codes).sort(), ['*0', '*10', '*11', '*2', '*3', '*98', '*99'])
  assert.equal(cfg.dtmf.codes['*99'], 'kill')
  assert.equal(cfg.llm.endpoints[0].url, 'http://127.0.0.1:11434')
})

test('ham ID interval is capped at 10 minutes, business at 15 (97.119 / 90.425)', () => {
  assert.ok(validateRadioSettings({ id_interval_min: 11 }).errors.id_interval_min)
  assert.equal(Object.keys(validateRadioSettings({ id_interval_min: 10 }).errors).length, 0)
  assert.equal(Object.keys(validateRadioSettings({ profile: 'business', id_interval_min: 15 }).errors).length, 0)
  assert.ok(validateRadioSettings({ profile: 'business', id_interval_min: 16 }).errors.id_interval_min)
  assert.ok(validateRadioSettings({ id_interval_min: 1 }).errors.id_interval_min)
})

test('business band needs licensed frequencies, company and a Part 90 certified radio', () => {
  const base = { ...defaultRadioSettings(), profile: 'business', hardware: 'motorola-xpr', callsign: 'WQAB123', license_ack: true, id_interval_min: 15 }
  const v1 = validateRadioSettings(base)
  assert.ok(v1.enableBlockers.some((b) => /company/.test(b)))
  assert.ok(v1.enableBlockers.some((b) => /frequencies/.test(b)))
  assert.ok(v1.enableBlockers.some((b) => /Part 90 certified/.test(b)))
  const v2 = validateRadioSettings({ ...base, company_name: 'Acme', licensed_mhz: '451.1250, 456.125', certified_radio_ack: true, frequency_mhz: 462.5 })
  assert.ok(v2.enableBlockers.some((b) => /not one of your licensed/.test(b)))
  const v3 = validateRadioSettings({ ...base, company_name: 'Acme', licensed_mhz: '451.1250, 456.125', certified_radio_ack: true, frequency_mhz: 451.125 })
  assert.deepEqual(v3.enableBlockers, [])
  const cfg = parse(renderRadioConfigYaml(v3.settings))
  assert.equal(cfg.profile, 'profiles/business.yaml')
  assert.deepEqual(cfg.regulatory.frequency.licensed_mhz, [451.125, 456.125])
  assert.equal(cfg.regulatory.id.interval_s, 900)
  assert.equal(cfg.station.company_name, 'Acme')
  // Baofeng on Part 90 gets a warning
  assert.ok(validateRadioSettings({ ...base, hardware: 'baofeng-aioc' }).warnings.some((w) => /not Part 90 certified/.test(w)))
})

test('radio input validation rejects junk and path tricks', () => {
  const v = validateRadioSettings({ callsign: 'not a call', dtmf_pin: '12ab', serial_port: '/dev/../etc/shadow', llm_url: 'file:///etc/passwd', llm_model: 'x; rm -rf /', hardware: 'nope', assistant_name: 'a\nb' })
  for (const k of ['callsign', 'dtmf_pin', 'serial_port', 'llm_url', 'llm_model', 'hardware', 'assistant_name']) assert.ok(v.errors[k], k)
})

test('every hardware preset and DTMF command from the brief exists', () => {
  assert.deepEqual(RADIO_PRESETS.map((p) => p.id).sort(), ['baofeng-aioc', 'baofeng-digirig', 'cm108-generic', 'generic-vox', 'motorola-xpr', 'rpi-gpio', 'signalink'])
  assert.deepEqual(DTMF_COMMANDS.map((c) => c.code), ['*11', '*10', '*0', '*2', '*3', '*99', '*98'])
})

// ------------------------------------------------------------------------------------ hotspot
import { summarizeHotspot, validateHotspotRequest } from '../../app/utils/waypoint.js'

test('hotspot: no card / not a Waypoint install', () => {
  const s = summarizeHotspot(null, { count: 0, cards: [], ap_capable: false, hotspot: null }, true)
  assert.equal(s.phase, 'no-card')
  assert.equal(s.card, null)
  assert.equal(s.dashboardUrl, null)
  assert.equal(summarizeHotspot(null, null, false).phase, 'no-card')
})

test('hotspot: running state never carries a password', () => {
  const s = summarizeHotspot(
    { card: { iface: 'wlp3s0', driver: 'iwlwifi', bus: 'pci' }, phase: 'on', active: true, enabled: true, ssid: 'Waypoint-e81b',
      band: 'bg', channel: 6, live_channel: 6, gateway: '10.42.0.1', allowed: { bg: [1, 6, 11] },
      clients: [{ mac: 'aa:bb:cc:dd:ee:ff', ip: '10.42.0.23', hostname: 'phone', signal_dbm: -40, connected_s: 5 }] },
    null, true)
  assert.equal(s.phase, 'on')
  assert.equal(s.dashboardUrl, 'http://10.42.0.1:8080')
  assert.equal(s.clients.length, 1)
  assert.ok(!('password' in s))
})

test('hotspot: request validation', () => {
  const allowed = { bg: [1, 6, 11] }
  assert.deepEqual(validateHotspotRequest({ enabled: true }, allowed).errors, {})
  assert.ok(validateHotspotRequest({ ssid: ' lead' }, allowed).errors.ssid)
  assert.ok(validateHotspotRequest({ password: 'short' }, allowed).errors.password)
  assert.ok(validateHotspotRequest({ password: 'has\\backslash1' }, allowed).errors.password)
  assert.ok(validateHotspotRequest({ band: 'bg', channel: 13 }, allowed).errors.channel)
  assert.ok(validateHotspotRequest({ band: 'a', channel: 36 }, allowed).errors.band)
  const ok = validateHotspotRequest({ ssid: 'Camp Net', password: '', band: 'bg', channel: 11 }, allowed)
  assert.deepEqual(ok.errors, {})
  assert.equal(ok.request.password, undefined)
})

test('hotspot: captive flag defaults on and is a boolean request field', () => {
  assert.equal(summarizeHotspot({ card: { iface: 'w' }, phase: 'on' }, null, true).captive, true)
  assert.equal(summarizeHotspot({ card: { iface: 'w' }, phase: 'on', captive: false }, null, true).captive, false)
  assert.equal(validateHotspotRequest({ captive: false }, { bg: [6] }).request.captive, false)
})

// ------------------------------------------------------------------------------------- admin gate
import {
  LoginLimiter,
  SessionStore,
  SESSION_IDLE_MS,
  isLocalAddress,
  validatePowerRequest,
  verifyPassword,
} from '../../app/utils/admin_auth.js'

// made by iso/overlay/usr/lib/nomad/nomad-admin (python hashlib.scrypt) for the password below
const PY_RECORD = {"v": 1, "alg": "scrypt", "N": 16384, "r": 8, "p": 1, "salt": "AAECAwQFBgcICQoLDA0ODw==", "hash": "6W7GuoxjojaYIg83x/wEKSXUMMf+reyc6wSvA8q7ny8="}

test('admin: verifies a hash written by the host helper (python scrypt) and rejects others', () => {
  assert.equal(verifyPassword('correct horse battery', PY_RECORD), true)
  assert.equal(verifyPassword('correct horse batterz', PY_RECORD), false)
  assert.equal(verifyPassword('', PY_RECORD), false)
  assert.equal(verifyPassword('x'.repeat(500), PY_RECORD), false)
  assert.equal(verifyPassword('correct horse battery', null), false)
  assert.equal(verifyPassword('correct horse battery', { ...PY_RECORD, alg: 'md5' }), false)
})

test('admin: sessions expire when idle and after 8 h, and close their sockets', () => {
  let now = 1_000_000
  const s = new SessionStore(() => now)
  const t = s.create()
  assert.equal(s.check(t), true)
  let destroyed = 0
  s.attach(t, { destroy: () => destroyed++ })
  now += SESSION_IDLE_MS - 1000
  assert.equal(s.check(t), true) // touching keeps it alive
  now += SESSION_IDLE_MS + 1
  assert.equal(s.check(t), false)
  assert.equal(destroyed, 1)
  const t2 = s.create()
  for (let i = 0; i < 20; i++) { now += 25 * 60_000; s.check(t2) }
  assert.equal(s.check(t2), false) // 8 h hard cap even with activity
  assert.equal(s.check('nope'), false)
  assert.equal(s.check(undefined), false)
})

test('admin: lockout after 5 wrong passwords, doubles, other addresses unaffected, success resets', () => {
  let now = 0
  const l = new LoginLimiter(() => now)
  for (let i = 0; i < 4; i++) l.fail('10.0.0.5')
  assert.equal(l.retryAfterS('10.0.0.5'), 0)
  l.fail('10.0.0.5')
  assert.equal(l.retryAfterS('10.0.0.5'), 300)
  assert.equal(l.retryAfterS('10.0.0.6'), 0)
  now += 301_000
  assert.equal(l.retryAfterS('10.0.0.5'), 0)
  for (let i = 0; i < 5; i++) l.fail('10.0.0.5')
  assert.equal(l.retryAfterS('10.0.0.5'), 600)
  l.success('10.0.0.7'); for (let i = 0; i < 3; i++) l.fail('10.0.0.7'); l.success('10.0.0.7')
  for (let i = 0; i < 3; i++) l.fail('10.0.0.7')
  assert.equal(l.retryAfterS('10.0.0.7'), 0)
})

test('admin: global limiter slows distributed guessing', () => {
  let now = 0
  const l = new LoginLimiter(() => now)
  for (let i = 0; i < 40; i++) l.fail(`10.0.1.${i}`)
  assert.ok(l.retryAfterS('10.9.9.9') > 0)
  now += 31_000
  assert.equal(l.retryAfterS('10.9.9.9'), 0)
})

test('admin: only local addresses', () => {
  for (const ok of ['10.42.0.23', '192.168.1.20', '172.18.0.1', '127.0.0.1', '::1', '::ffff:192.168.1.5', '100.100.125.112', 'fe80::1', 'fd12::1'])
    assert.equal(isLocalAddress(ok), true, ok)
  for (const bad of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1', '', undefined])
    assert.equal(isLocalAddress(bad as any), false, String(bad))
})

test('admin: power request accepts only reboot/poweroff with confirm', () => {
  assert.deepEqual(validatePowerRequest({ action: 'reboot', confirm: true }), { ok: true, action: 'reboot' })
  assert.deepEqual(validatePowerRequest({ action: 'poweroff', confirm: true }), { ok: true, action: 'poweroff' })
  for (const bad of [{ action: 'reboot' }, { action: 'halt', confirm: true }, { action: 'reboot; id', confirm: true }, { confirm: true }, null, { action: ['reboot'], confirm: true }])
    assert.equal(validatePowerRequest(bad).ok, false)
})

// ------------------------------------------------------------------------------------- AI hardware
import { backendLabel, isRunning, summarizeAiBanner, tailLog, validateAiRequest } from '../../app/utils/ai_hardware.js'

test('ai: request validation only passes whitelisted words and small integers', () => {
  assert.deepEqual(validateAiRequest({}), { ok: true, request: { mode: 'auto', gpu: null, benchmark: true } })
  assert.deepEqual(validateAiRequest({ mode: 'vulkan', gpu: 1, benchmark: false }), { ok: true, request: { mode: 'vulkan', gpu: 1, benchmark: false } })
  assert.deepEqual(validateAiRequest({ mode: 'cpu', gpu: '2' }), { ok: true, request: { mode: 'cpu', gpu: 2, benchmark: true } })
  for (const bad of [{ mode: 'rm -rf /' }, { mode: ['cpu'] }, { mode: 'CPU' }, { gpu: 16 }, { gpu: -1 }, { gpu: 1.5 }, { gpu: '1; id' }, { benchmark: 'yes' }])
    assert.equal(validateAiRequest(bad).ok, false, JSON.stringify(bad))
  assert.equal(validateAiRequest(null).ok, true)
})

test('ai: running state expires so a dead run does not block the button', () => {
  const now = Date.parse('2026-12-04T20:00:00Z')
  assert.equal(isRunning({ phase: 'running', started: '2026-12-04T19:50:00-0000' }, now), true)
  assert.equal(isRunning({ phase: 'running', started: '2026-12-04T17:00:00+0000' }, now), false)
  assert.equal(isRunning({ phase: 'done' }, now), false)
  assert.equal(isRunning(null, now), false)
})

test('ai: banner summary exposes only what the home page needs', () => {
  assert.equal(summarizeAiBanner(null).available, false)
  const b = summarizeAiBanner({
    hardware_changed: true,
    hardware_changed_reason: 'The graphics hardware changed',
    ollama: { backend: 'Vulkan', models: [{ name: 'secret-model' }] },
    configured: { gpu: 'AMD Radeon Pro WX 5100' },
    gpus: [{ slot: '0000:01:00.0' }],
    log: 'x',
  })
  assert.deepEqual(Object.keys(b).sort(), ['available', 'backend', 'gpu', 'hardwareChanged', 'reason', 'rebootNeeded', 'running'])
  assert.equal(b.hardwareChanged, true)
  assert.equal(b.backend, 'Vulkan')
  assert.equal(summarizeAiBanner({ needs_reboot: true }).rebootNeeded, true)
  assert.equal(backendLabel('rocm'), 'AMD ROCm')
  assert.equal(backendLabel(null), 'unknown')
})

test('ai: log tail is capped and trims long lines', () => {
  const t = tailLog(Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n') + '\n' + 'x'.repeat(1000), 10)
  assert.equal(t.length, 10)
  assert.equal(t[9].length, 400)
  assert.deepEqual(tailLog(null), [])
})

test('GPU notes: objects keep severity, legacy strings are mapped (Vulkan fallback is info, not a warning)', () => {
  assert.deepEqual(parseGpuNotes([{ text: 'Using Vulkan (this card is too old for ROCm)', severity: 'info' }, { text: 'x', severity: 'bogus' }]), [
    { text: 'Using Vulkan (this card is too old for ROCm)', severity: 'info' },
    { text: 'x', severity: 'info' },
  ])
  assert.deepEqual(parseGpuNotes(['gfx803 is not in the ollama:rocm allowlist; using Vulkan (RADV)']), [
    { text: 'Using Vulkan (this card is too old for ROCm)', severity: 'info' },
  ])
  assert.equal(parseGpuNotes(['GCN1/2: switched from radeon to amdgpu via kernel params (reboot once)'])[0].severity, 'warn')
  assert.deepEqual(parseGpuNotes(null), [])
  const g = summarizeGpu({ primary: { vendor: 'amd', name: 'x [Radeon Pro WX 5100]', compute: 'vulkan' }, warnings: [{ text: 'Using Vulkan (this card is too old for ROCm)', severity: 'info' }] }, null)
  assert.equal(g.notes[0].severity, 'info')
})
