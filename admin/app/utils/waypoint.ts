/**
 * Waypoint OS dashboard helpers: pure functions (no Adonis imports) so they stay unit-testable.
 *
 * Host facts are written by the appliance scripts on the host and bind-mounted read-only into
 * nomad_admin under WAYPOINT_HOST_ROOT (default /host, see iso/scripts/render-compose-template.py):
 *   nomad-state/hw/gpu.json, hw/sdr.json, hw/driver.json   nomad-hwdetect / nomad-gpu-apply
 *   nomad-state/status/steps.json, content-state.json      first-boot units
 *   radio-etc/ (rw)                                        radio gateway config.yaml written here
 *   radio-state/ (rw)                                      control.json in, state.json out (nomad-radio)
 */
import { stringify } from 'yaml'

export const WAYPOINT_NAME = 'Waypoint OS'
export const WAYPOINT_TAGLINE = 'Offline survival knowledge and AI server'

// ---------------------------------------------------------------------------------- GPU notes
/** info = plain gray note (expected), warn = amber, error = red (a real failure). */
export type GpuNoteSeverity = 'info' | 'warn' | 'error'
export type GpuNote = { text: string; severity: GpuNoteSeverity }

/** gpu.json notes are {text, severity}; older files hold plain strings, so map those too. */
export function parseGpuNotes(raw: unknown): GpuNote[] {
  if (!Array.isArray(raw)) return []
  const out: GpuNote[] = []
  for (const n of raw) {
    if (n && typeof n === 'object' && typeof (n as any).text === 'string') {
      const s = (n as any).severity
      out.push({ text: (n as any).text, severity: s === 'warn' || s === 'error' ? s : 'info' })
    } else if (typeof n === 'string' && n.trim()) {
      out.push({ text: rewriteLegacyGpuNote(n), severity: inferGpuNoteSeverity(n) })
    }
  }
  return out
}

export function inferGpuNoteSeverity(text: string): GpuNoteSeverity {
  const t = text.toLowerCase()
  if (/not in the ollama:rocm allowlist|using vulkan \(radv\)|using vulkan \(this card/.test(t)) return 'info'
  if (/cpu inference|ai runs on the cpu|not packaged|display only|needs internet|reboot once|cpu until it loads|unrecognised|unknown amd/.test(t)) return 'warn'
  return 'info'
}

export function rewriteLegacyGpuNote(text: string): string {
  if (/not in the ollama:rocm allowlist|using vulkan \(radv\)/i.test(text)) return 'Using Vulkan (this card is too old for ROCm)'
  return text
}

// ------------------------------------------------------------------------------------- hardware
export type GpuSummary = {
  detected: boolean
  name: string
  vendor: string
  family: string
  generation: string
  compute: string
  driverPackage: string | null
  driverSource: string | null
  driverLoaded: boolean | null
  driverVersion: string | null
  gpuMemory: string | null
  vramGb: number | null
  ollamaVariant: string
  ollamaImage: string | null
  defaultModel: string | null
  notes: GpuNote[]
  others: { name: string; vendor: string; family: string; compute: string; pciId: string }[]
}

export type SdrSummary = {
  count: number
  devices: { device: string; usb: string; soapy: string; serial: string }[]
  needsOnlineInstall: string[]
  krakensdr: boolean
}

const VENDOR_LABEL: Record<string, string> = { nvidia: 'NVIDIA', amd: 'AMD', intel: 'Intel' }

function friendlyGpuName(g: any): string {
  const raw = String(g?.name || '').trim()
  // lspci: "NVIDIA Corporation TU104GL [Quadro RTX 4000]" -> "NVIDIA Quadro RTX 4000"
  const bracket = /\[([^\]]+)\]\s*$/.exec(raw)
  const vendor = VENDOR_LABEL[g?.vendor] || g?.vendor || ''
  if (bracket) return `${vendor} ${bracket[1]}`.trim()
  // lspci prints just "Device 1234:1111" when the PCI id is not in its database
  if (raw && !/^(device|unknown)\b/i.test(raw)) return raw
  return `${vendor} ${g?.family || 'GPU'}`.trim()
}

export function summarizeGpu(gpu: any, driver: any): GpuSummary {
  const gpus: any[] = Array.isArray(gpu?.gpus) ? gpu.gpus : []
  const primary = gpu?.primary || null
  const ollama = gpu?.ollama || {}
  return {
    detected: Boolean(primary),
    name: primary ? friendlyGpuName(primary) : gpus.length ? 'No compute GPU (display only)' : 'Not detected yet',
    vendor: primary ? VENDOR_LABEL[primary.vendor] || primary.vendor : '',
    family: primary?.family || '',
    generation: primary?.generation || '',
    compute: primary?.compute || ollama.variant || 'cpu',
    driverPackage: gpu?.nvidia_driver || primary?.driver_pkg || (primary ? primary.kernel_driver : null) || null,
    driverSource: primary?.driver_source || null,
    driverLoaded: typeof driver?.loaded === 'boolean' ? driver.loaded : null,
    driverVersion: driver?.version || null,
    gpuMemory: driver?.gpu_memory || null,
    vramGb: typeof gpu?.vram_gb === 'number' ? gpu.vram_gb : null,
    ollamaVariant: ollama.variant || 'cpu',
    ollamaImage: ollama.image || null,
    defaultModel: gpu?.default_model || null,
    notes: parseGpuNotes((Array.isArray(gpu?.warnings) && gpu.warnings.length ? gpu.warnings : primary?.notes) ?? []),
    others: gpus
      .filter((g) => !primary || g.slot !== primary.slot)
      .map((g) => ({
        name: friendlyGpuName(g),
        vendor: g.vendor,
        family: g.family,
        compute: g.compute,
        pciId: g.pci_id,
      })),
  }
}

export function summarizeSdr(sdr: any): SdrSummary {
  const list: any[] = Array.isArray(sdr?.sdrs) ? sdr.sdrs : []
  return {
    count: typeof sdr?.count === 'number' ? sdr.count : list.length,
    devices: list.map((s) => ({
      device: String(s.device || 'SDR'),
      usb: `${s.vid || '?'}:${s.pid || '?'}`,
      soapy: String(s.soapy || ''),
      serial: String(s.serial || ''),
    })),
    needsOnlineInstall: Array.isArray(sdr?.needs_online_install) ? sdr.needs_online_install : [],
    krakensdr: Boolean(sdr?.krakensdr),
  }
}

// ------------------------------------------------------------------------------ survival library
export const COLLECTION_LABELS: Record<string, string> = {
  'us-military': 'US military manuals (public domain)',
  'us-government': 'US government guides',
  'usda-farmers-bulletins': "USDA Farmers' Bulletins",
  'internet-archive-pd': 'Internet Archive homesteading (public domain)',
  'project-gutenberg': 'Project Gutenberg classics',
  wikibooks: 'Wikibooks (CC BY-SA)',
  hesperian: 'Hesperian health guides',
}

export type LibrarySummary = {
  specVersion: string | null
  name: string
  tier: string
  tierCount: number | null
  tierBytes: number | null
  fullCount: number | null
  downloaded: number
  imported: number
  failed: number
  categories: number
  collections: { id: string; label: string; count: number }[]
  state: 'not-started' | 'downloading' | 'importing' | 'ready'
}

export function summarizeLibrary(spec: any, local: any, importedIds: Record<string, unknown> | null): LibrarySummary {
  const src = local?.items?.length ? local : spec
  const items: any[] = Array.isArray(src?.items) ? src.items : []
  const tier = local?.installed_tier || spec?.default_tier || 'essentials'
  const inTier = items.filter((i) => tier === 'full' || (i.tier || 'essentials') === 'essentials')
  const counts = new Map<string, number>()
  for (const i of inTier) counts.set(i.collection || 'other', (counts.get(i.collection || 'other') || 0) + 1)
  const essentials = spec?.tiers?.essentials
  const full = spec?.tiers?.full
  const failed = Array.isArray(local?.failed_ids) ? local.failed_ids.length : 0
  const downloaded = local?.items ? Math.max(0, local.items.length - failed) : 0
  const imported = importedIds ? Object.keys(importedIds).length : 0
  const state = !local ? 'not-started' : imported >= downloaded && downloaded > 0 ? 'ready' : imported > 0 ? 'importing' : 'downloading'
  return {
    specVersion: spec?.spec_version || local?.spec_version || null,
    name: spec?.name || local?.name || 'Free Survival Library',
    tier,
    tierCount: tier === 'full' ? (spec?.item_count ?? null) : (essentials?.count ?? (inTier.length || null)),
    tierBytes: tier === 'full' ? (spec?.total_size_bytes ?? null) : (essentials?.size_bytes ?? null),
    fullCount: spec?.item_count ?? (essentials && full ? essentials.count + full.count : null),
    downloaded,
    imported,
    failed,
    categories: new Set(inTier.map((i) => i.category)).size,
    collections: [...counts.entries()]
      .map(([id, count]) => ({ id, label: COLLECTION_LABELS[id] || id, count }))
      .sort((a, b) => b.count - a.count),
    state,
  }
}

// ----------------------------------------------------------------------------- first-boot setup
const STEP_LABELS: Record<string, string> = {
  identity: 'Machine identity (hostname, SSH keys)',
  gpu: 'GPU detection + driver',
  stack: 'Command Center stack',
  sdr: 'SDR detection',
  wikipedia: 'Wikipedia (offline)',
  'books-app': 'Books app',
  'survival-library': 'Survival library',
  'ai-model': 'AI model',
}

export type SetupStep = { key: string; label: string; state: string; detail: string; time: string }
export type FirstBootSummary = { steps: SetupStep[]; done: number; total: number; complete: boolean; online: boolean | null }

export function summarizeFirstBoot(steps: any, content: any, contentDone: boolean): FirstBootSummary {
  const out: SetupStep[] = []
  const add = (key: string, v: any) =>
    out.push({ key, label: STEP_LABELS[key] || key, state: String(v?.state || 'pending'), detail: String(v?.detail || ''), time: String(v?.time || '') })
  for (const k of ['identity', 'gpu', 'stack', 'sdr']) add(k, steps?.[k] || { state: 'pending' })
  for (const [k, v] of Object.entries(steps || {})) if (!['identity', 'gpu', 'stack', 'sdr', 'content'].includes(k)) add(k, v)
  const packs = content?.packs || {}
  for (const k of ['wikipedia', 'books-app', 'survival-library', 'ai-model']) if (packs[k] || !contentDone) add(k, packs[k] || { state: 'pending' })
  for (const [k, v] of Object.entries(packs)) if (!out.find((s) => s.key === k)) add(k, v)
  const done = out.filter((s) => s.state === 'done' || s.state === 'skipped').length
  return { steps: out, done, total: out.length, complete: contentDone && done === out.length, online: typeof content?.online === 'boolean' ? content.online : null }
}

// ------------------------------------------------------------------------------------ env files
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1')
  }
  return out
}

/** Parse the ISO build.env for NOMAD_ISO_VERSION. */
export function isoVersion(buildEnv: string | null): string | null {
  if (!buildEnv) return null
  return parseEnvFile(buildEnv).NOMAD_ISO_VERSION || null
}

// ----------------------------------------------------------------------- cross-site protection
/**
 * The Command Center has no login (upstream design) and CSRF is off, so state-changing and
 * secret-revealing Waypoint endpoints refuse requests that a browser marks as cross-site.
 * Requests with none of these headers (curl on the LAN) are allowed: they could reach the
 * dashboard anyway.
 */
export function isSameOriginRequest(h: { host?: string; origin?: string; referer?: string; secFetchSite?: string }): boolean {
  const site = (h.secFetchSite || '').toLowerCase()
  if (site) return site === 'same-origin' || site === 'none'
  const hostOf = (u?: string) => {
    if (!u) return null
    try {
      return new URL(u).host.toLowerCase()
    } catch {
      return 'invalid'
    }
  }
  const host = (h.host || '').toLowerCase()
  const o = hostOf(h.origin) ?? hostOf(h.referer)
  if (o === null) return true
  return Boolean(host) && o === host
}

// ---------------------------------------------------------------------------------------- radio
export const RADIO_PROFILES = {
  ham: {
    id: 'ham',
    label: 'Amateur radio (FCC Part 97)',
    file: 'profiles/ham.yaml',
    maxIdMinutes: 10,
    notice:
      'Amateur radio, FCC Part 97. A licensed control operator must be responsible for this station whenever the AI can transmit (47 CFR 97.105, 97.109). It identifies with your call sign at least every 10 minutes and at the end of each exchange (97.119). No business, commercial, or paid traffic, and no profanity (97.113).',
  },
  business: {
    id: 'business',
    label: 'Business band (FCC Part 90)',
    file: 'profiles/business.yaml',
    maxIdMinutes: 15,
    notice:
      'Business band, FCC Part 90 Industrial/Business Pool. Transmit only on the frequencies on your FCC license, and only with radios certified for Part 90 (47 CFR 90.203). Cheap amateur handhelds like the Baofeng UV-5R are generally NOT Part 90 certified. The station identifies with the license call sign at least every 15 minutes (90.425).',
  },
} as const
export type RadioProfileId = keyof typeof RADIO_PROFILES

export const RADIO_PRESETS = [
  { id: 'baofeng-aioc', label: 'Baofeng / K1 handheld + AIOC cable', ptt: 'AIOC (USB serial DTR or CM108 HID)', cos: 'audio level', port: '/dev/ttyACM0' },
  { id: 'baofeng-digirig', label: 'Baofeng / K1 handheld + Digirig Mobile', ptt: 'serial RTS', cos: 'audio level', port: '/dev/ttyUSB0' },
  { id: 'cm108-generic', label: 'CM108/CM119 USB interface (DMK URI, RA-35, DIY fob)', ptt: 'CM108 GPIO3 (HID)', cos: 'audio level or CM108 input', port: null },
  { id: 'signalink', label: 'SignaLink USB (audio-keyed)', ptt: 'interface keys on audio', cos: 'audio level', port: null },
  { id: 'generic-vox', label: 'Any USB sound card + the radio\u2019s VOX', ptt: 'VOX (lead-in tone)', cos: 'audio level', port: null },
  { id: 'rpi-gpio', label: 'Raspberry Pi GPIO (transistor/opto PTT)', ptt: 'GPIO line', cos: 'audio level or GPIO', port: null },
  { id: 'motorola-xpr', label: 'Motorola XPR 5550e accessory port', ptt: 'serial RTS to pin 17', cos: 'serial CTS from pin 21', port: '/dev/ttyUSB0' },
] as const
export type RadioPresetId = (typeof RADIO_PRESETS)[number]['id']

export const DTMF_COMMANDS = [
  { code: '*11', action: 'ai_on', label: 'Turn the AI on' },
  { code: '*10', action: 'ai_off', label: 'Turn the AI off' },
  { code: '*0', action: 'help', label: 'Spoken help' },
  { code: '*2', action: 'status', label: 'Status report' },
  { code: '*3', action: 'id', label: 'Send station ID now' },
  { code: '*99', action: 'kill', label: 'Kill transmitter (stays off until *98)' },
  { code: '*98', action: 'unkill', label: 'Re-enable transmitter' },
] as const

export type RadioSettings = {
  profile: RadioProfileId
  hardware: RadioPresetId
  callsign: string
  control_operator: string
  company_name: string
  assistant_name: string
  dtmf_pin: string
  frequency_mhz: number | null
  licensed_mhz: number[]
  id_mode: 'voice' | 'cw' | 'both'
  id_interval_min: number
  llm_url: string
  llm_model: string
  audio_input: string
  audio_output: string
  serial_port: string
  license_ack: boolean
  certified_radio_ack: boolean
}

export function defaultRadioSettings(model?: string | null): RadioSettings {
  return {
    profile: 'ham',
    hardware: 'baofeng-aioc',
    callsign: '',
    control_operator: '',
    company_name: '',
    assistant_name: 'Waypoint radio assistant',
    dtmf_pin: '',
    frequency_mhz: null,
    licensed_mhz: [],
    id_mode: 'voice',
    id_interval_min: 10,
    llm_url: 'http://127.0.0.1:11434',
    llm_model: model || 'llama3.2:3b',
    audio_input: '',
    audio_output: '',
    serial_port: '',
    license_ack: false,
    certified_radio_ack: false,
  }
}

const CALLSIGN = /^[A-Z0-9]{1,3}[0-9][A-Z0-9]{0,4}(\/[A-Z0-9]{1,4})?$/
const SAFE_TEXT = /^[^\x00-\x1f\x7f]*$/

export type RadioValidation = {
  settings: RadioSettings
  errors: Record<string, string>
  /** reasons the gateway may not be switched on yet (settings can still be saved) */
  enableBlockers: string[]
  warnings: string[]
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  return Number.isFinite(n) ? n : NaN
}

export function validateRadioSettings(input: any, base?: RadioSettings): RadioValidation {
  const d = base || defaultRadioSettings()
  const errors: Record<string, string> = {}
  const str = (k: keyof RadioSettings, max: number) => {
    const v = input?.[k] === undefined ? (d[k] as any) : input[k]
    const s = String(v ?? '').trim()
    if (s.length > max) errors[k] = `at most ${max} characters`
    else if (!SAFE_TEXT.test(s)) errors[k] = 'contains control characters'
    return s
  }
  const profile = (input?.profile ?? d.profile) as RadioProfileId
  if (!(profile in RADIO_PROFILES)) errors.profile = 'choose ham or business'
  const hardware = (input?.hardware ?? d.hardware) as RadioPresetId
  if (!RADIO_PRESETS.find((p) => p.id === hardware)) errors.hardware = 'unknown hardware preset'

  const callsign = str('callsign', 12).toUpperCase()
  if (callsign && !CALLSIGN.test(callsign)) errors.callsign = 'not a valid call sign (e.g. KF0ABC or WQAB123)'
  const control = str('control_operator', 12).toUpperCase()
  if (control && !CALLSIGN.test(control)) errors.control_operator = 'not a valid call sign'
  const company = str('company_name', 60)
  const assistant = str('assistant_name', 60) || 'Waypoint radio assistant'
  const pin = str('dtmf_pin', 8)
  if (pin && !/^[0-9]{3,8}$/.test(pin)) errors.dtmf_pin = 'use 3 to 8 digits'

  const freq = num(input?.frequency_mhz ?? d.frequency_mhz)
  if (freq !== null && (Number.isNaN(freq) || freq < 1 || freq > 3000)) errors.frequency_mhz = 'frequency in MHz, e.g. 146.520'
  let licensed: number[] = []
  const rawLic = input?.licensed_mhz ?? d.licensed_mhz
  const licList = Array.isArray(rawLic) ? rawLic : String(rawLic ?? '').split(/[\s,;]+/).filter(Boolean)
  for (const x of licList) {
    const n = num(x)
    if (n === null || Number.isNaN(n) || n < 1 || n > 3000) {
      errors.licensed_mhz = `"${x}" is not a frequency in MHz`
      break
    }
    licensed.push(Math.round(n * 10000) / 10000)
  }
  licensed = [...new Set(licensed)].slice(0, 32)

  const idMode = (input?.id_mode ?? d.id_mode) as RadioSettings['id_mode']
  if (!['voice', 'cw', 'both'].includes(idMode)) errors.id_mode = 'voice, cw or both'
  const maxId = RADIO_PROFILES[profile]?.maxIdMinutes ?? 10
  let idMin = num(input?.id_interval_min ?? d.id_interval_min)
  if (idMin === null) idMin = maxId
  if (Number.isNaN(idMin) || idMin < 2 || idMin > maxId || !Number.isInteger(idMin))
    errors.id_interval_min = `whole minutes from 2 to ${maxId} (${profile === 'business' ? '47 CFR 90.425' : '47 CFR 97.119'})`

  const llmUrl = str('llm_url', 200)
  try {
    const u = new URL(llmUrl)
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error()
  } catch {
    errors.llm_url = 'an http(s) URL, e.g. http://127.0.0.1:11434'
  }
  const llmModel = str('llm_model', 100)
  if (!/^[\w.:\/-]{1,100}$/.test(llmModel)) errors.llm_model = 'an Ollama model name, e.g. llama3.2:3b'
  const audioIn = str('audio_input', 80)
  const audioOut = str('audio_output', 80)
  const serial = str('serial_port', 64)
  if (serial && (!/^\/dev\/[A-Za-z0-9_\-/.]+$/.test(serial) || serial.includes('..'))) errors.serial_port = 'a device path like /dev/ttyUSB0'

  const settings: RadioSettings = {
    profile: profile in RADIO_PROFILES ? profile : d.profile,
    hardware: RADIO_PRESETS.find((p) => p.id === hardware) ? hardware : d.hardware,
    callsign,
    control_operator: control,
    company_name: company,
    assistant_name: assistant,
    dtmf_pin: pin,
    frequency_mhz: freq === null || Number.isNaN(freq) ? null : freq,
    licensed_mhz: licensed,
    id_mode: ['voice', 'cw', 'both'].includes(idMode) ? idMode : 'voice',
    id_interval_min: typeof idMin === 'number' && !Number.isNaN(idMin) ? Math.min(Math.max(Math.round(idMin), 2), maxId) : maxId,
    llm_url: llmUrl,
    llm_model: llmModel,
    audio_input: audioIn,
    audio_output: audioOut,
    serial_port: serial,
    license_ack: input?.license_ack === undefined ? d.license_ack : input.license_ack === true,
    certified_radio_ack: input?.certified_radio_ack === undefined ? d.certified_radio_ack : input.certified_radio_ack === true,
  }

  const blockers: string[] = []
  const warnings: string[] = []
  if (!settings.callsign || settings.callsign === 'N0CALL') blockers.push('Enter the station call sign from your FCC license.')
  if (!settings.license_ack) blockers.push('Confirm the license notice.')
  if (settings.profile === 'ham') {
    if (!settings.control_operator) blockers.push('Enter the licensed control operator call sign (Part 97 needs a control operator).')
    if (!settings.dtmf_pin) warnings.push('Set a DTMF PIN so only the control operator can turn the AI on.')
    if (settings.frequency_mhz !== null) {
      const bands = [[50, 54], [144, 148], [222, 225], [420, 450], [902, 928], [1240, 1300]]
      if (!bands.some(([lo, hi]) => settings.frequency_mhz! >= lo && settings.frequency_mhz! <= hi))
        warnings.push(`${settings.frequency_mhz} MHz is outside the usual VHF/UHF amateur bands.`)
    }
  } else {
    if (!settings.company_name) blockers.push('Enter the company name on the Part 90 license.')
    if (!settings.licensed_mhz.length) blockers.push('List the frequencies on your Part 90 license.')
    if (!settings.certified_radio_ack) blockers.push('Confirm the radio is FCC Part 90 certified.')
    if (settings.frequency_mhz !== null && settings.licensed_mhz.length &&
        !settings.licensed_mhz.some((f) => Math.abs(f - settings.frequency_mhz!) < 0.0001))
      blockers.push(`${settings.frequency_mhz} MHz is not one of your licensed frequencies.`)
    if (settings.hardware.startsWith('baofeng'))
      warnings.push('Baofeng-type handhelds are generally not Part 90 certified; use a certified radio on business frequencies.')
    if (settings.id_mode !== 'voice') warnings.push('CW ID on Part 90 is sent at 20 WPM, 1200 Hz (90.425(b)).')
  }
  return { settings, errors, enableBlockers: blockers, warnings }
}

/** The gateway's config.yaml (merged over its profile + hardware preset by radio-ai-gateway). */
export function renderRadioConfigYaml(s: RadioSettings): string {
  const station: Record<string, unknown> = {
    callsign: s.callsign || 'N0CALL',
    control_operator: s.profile === 'ham' ? s.control_operator : '',
    assistant_name: s.assistant_name,
  }
  if (s.profile === 'business') {
    station.company_name = s.company_name
    station.greeting = '{company_name} radio assistant on.'
  }
  const frequency: Record<string, unknown> = { mhz: s.frequency_mhz }
  if (s.profile === 'business') frequency.licensed_mhz = s.licensed_mhz
  const cfg: Record<string, unknown> = {
    profile: RADIO_PROFILES[s.profile].file,
    hardware: `hardware/${s.hardware}.yaml`,
    station,
    regulatory: { id: { mode: s.id_mode, interval_s: s.id_interval_min * 60 }, frequency },
    dtmf: { pin: s.dtmf_pin, codes: Object.fromEntries(DTMF_COMMANDS.map((c) => [c.code, c.action])) },
    ai: { start_enabled: false, idle_timeout_min: 15 },
    llm: { provider: 'ollama', endpoints: [{ url: s.llm_url, model: s.llm_model }], think: false },
  }
  const audio: Record<string, string> = {}
  if (s.audio_input) audio.input_device = s.audio_input
  if (s.audio_output) audio.output_device = s.audio_output
  if (Object.keys(audio).length) cfg.audio = audio
  if (s.serial_port) cfg.ptt = { serial_port: s.serial_port }
  const header =
    '# radio-ai-gateway config written by the Waypoint OS Command Center (Settings > Radio Gateway).\n' +
    '# Saving that page overwrites this file. Merged over the profile and hardware preset in /opt/radio-ai-gateway.\n' +
    `# ${RADIO_PROFILES[s.profile].label}: AI is OFF at start; the control operator turns it on with PIN + *11.\n`
  return header + stringify(cfg)
}

// -------------------------------------------------------------------------------------- hotspot
/**
 * Wi-Fi hotspot (host side: iso/overlay/usr/lib/nomad/nomad-hotspot). The host re-validates everything;
 * these checks just give the form instant feedback. Host files (see WAYPOINT_HOST_ROOT):
 *   nomad-state/hw/wifi.json          nomad-hwdetect wifi (AP-capable card, usable channels)
 *   hotspot-state/state.json          on/off, live channel, connected clients (no password)
 *   hotspot-state/control.json (rw)   change requests from this page
 *   nomad-dashboard/hotspot.json      SSID + password (Command Center only, never on :8099)
 */
export type HotspotClient = { mac: string; ip: string; hostname: string; signal_dbm: number | null; connected_s: number | null }
export type HotspotStatus = {
  hostControl: boolean
  card: { iface: string; driver: string; bus: string } | null
  phase: 'on' | 'off' | 'starting' | 'no-card' | 'unknown'
  active: boolean
  enabled: boolean
  ssid: string | null
  band: 'bg' | 'a' | null
  channel: number | null
  liveChannel: number | null
  gateway: string | null
  country: string | null
  allowed: Record<string, number[]>
  clients: HotspotClient[]
  hardBlocked: boolean
  error: string | null
  lastRequest: { id: string; ok: boolean; error: string | null; errors?: Record<string, string> } | null
  updated: string | null
  dashboardUrl: string | null
  friendlyUrl: string | null
  captive: boolean
  portal: { mode: 'online' | 'offline' | null; accepted: number } | null
}

export const HOTSPOT_BANDS: Record<string, string> = { bg: '2.4 GHz (best range, works with every phone)', a: '5 GHz (faster, shorter range)' }

export function summarizeHotspot(state: any, wifi: any, hostControl: boolean): HotspotStatus {
  const card = state?.card?.iface ? state.card : wifi?.hotspot || null
  const noCard = !card || state?.phase === 'no-card' || (wifi && wifi.ap_capable === false)
  const phase = noCard ? 'no-card' : ['on', 'off', 'starting'].includes(state?.phase) ? state.phase : 'unknown'
  const gw = noCard ? null : state?.gateway || '10.42.0.1'
  return {
    hostControl,
    card: noCard ? null : { iface: card.iface, driver: card.driver || '', bus: card.bus || '' },
    phase,
    active: !noCard && state?.active === true,
    enabled: !noCard && state?.enabled === true,
    ssid: state?.ssid || null,
    band: state?.band === 'a' ? 'a' : state?.band === 'bg' ? 'bg' : null,
    channel: typeof state?.channel === 'number' ? state.channel : null,
    liveChannel: typeof state?.live_channel === 'number' ? state.live_channel : null,
    gateway: gw,
    country: state?.country || null,
    allowed: state?.allowed && typeof state.allowed === 'object' ? state.allowed : { bg: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    clients: Array.isArray(state?.clients) ? state.clients.slice(0, 64) : [],
    hardBlocked: state?.hard_blocked === true,
    error: state?.error || null,
    lastRequest: state?.last_request || null,
    updated: state?.updated || null,
    dashboardUrl: gw ? `http://${gw}:8080` : null,
    friendlyUrl: gw ? 'http://waypoint.lan' : null,
    captive: state?.captive !== false,
    portal: state?.portal
      ? { mode: state.portal.mode === 'online' || state.portal.mode === 'offline' ? state.portal.mode : null, accepted: Number(state.portal.accepted) || 0 }
      : null,
  }
}

export const HOTSPOT_SSID_RE = /^[A-Za-z0-9]([A-Za-z0-9 _.\-]{0,30}[A-Za-z0-9_.\-])?$/
export const HOTSPOT_PW_RE = /^[!-\[\]-~]{8,63}$/

export type HotspotRequest = { captive?: boolean; enabled?: boolean; ssid?: string; password?: string; band?: string; channel?: number; regenerate_password?: boolean }

export function validateHotspotRequest(input: any, allowed: Record<string, number[]>): { request: HotspotRequest; errors: Record<string, string> } {
  const errors: Record<string, string> = {}
  const request: HotspotRequest = {}
  if (input?.enabled !== undefined) request.enabled = input.enabled === true
  if (input?.captive !== undefined) request.captive = input.captive === true
  if (input?.ssid !== undefined) {
    const ssid = String(input.ssid)
    if (!HOTSPOT_SSID_RE.test(ssid)) errors.ssid = '1-32 letters, digits, spaces, dots, dashes or underscores.'
    request.ssid = ssid
  }
  if (input?.password !== undefined && input.password !== '') {
    const pw = String(input.password)
    if (!HOTSPOT_PW_RE.test(pw)) errors.password = '8-63 characters, no spaces or backslashes.'
    request.password = pw
  }
  if (input?.regenerate_password === true) request.regenerate_password = true
  if (input?.band !== undefined || input?.channel !== undefined) {
    const band = String(input?.band ?? 'bg')
    const channel = Number(input?.channel)
    if (!allowed[band]) errors.band = 'This Wi-Fi card cannot host a hotspot on that band.'
    else if (!allowed[band].includes(channel)) errors.channel = `Channel must be one of ${allowed[band].join(', ')}.`
    request.band = band
    request.channel = channel
  }
  return { request, errors }
}
