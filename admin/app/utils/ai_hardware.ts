/**
 * AI hardware setup (Settings > AI hardware). Pure helpers shared by the service and the unit tests.
 * The host side is iso/overlay/usr/lib/nomad/nomad-ai; it re-validates everything written here.
 */
export const AI_MODES = ['auto', 'cpu', 'vulkan', 'rocm', 'cuda'] as const
export type AiMode = (typeof AI_MODES)[number]

export type AiRequest = { mode: AiMode; gpu: number | null; benchmark: boolean }

export function validateAiRequest(input: unknown):
  | { ok: true; request: AiRequest }
  | { ok: false; message: string } {
  const b = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const mode = b.mode === undefined ? 'auto' : b.mode
  if (typeof mode !== 'string' || !(AI_MODES as readonly string[]).includes(mode)) {
    return { ok: false, message: `mode must be one of ${AI_MODES.join(', ')}` }
  }
  let gpu: number | null = null
  if (b.gpu !== undefined && b.gpu !== null && b.gpu !== '') {
    const n = typeof b.gpu === 'number' ? b.gpu : typeof b.gpu === 'string' && /^\d{1,2}$/.test(b.gpu) ? Number(b.gpu) : NaN
    if (!Number.isInteger(n) || n < 0 || n > 15) return { ok: false, message: 'gpu must be a small whole number' }
    gpu = n
  }
  if (b.benchmark !== undefined && typeof b.benchmark !== 'boolean') return { ok: false, message: 'benchmark must be true or false' }
  return { ok: true, request: { mode: mode as AiMode, gpu, benchmark: b.benchmark !== false } }
}

/** A run that has been "running" for more than this is treated as dead (service killed / box rebooted). */
export const AI_STALE_RUN_MS = 70 * 60_000

export function isRunning(state: any, nowMs = Date.now()): boolean {
  if (!state || state.phase !== 'running') return false
  const started = Date.parse(String(state.started ?? '').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
  return Number.isFinite(started) ? nowMs - started < AI_STALE_RUN_MS : true
}

const BACKEND_LABEL: Record<string, string> = { cpu: 'CPU', vulkan: 'Vulkan', rocm: 'AMD ROCm', cuda: 'NVIDIA CUDA', intel: 'Intel' }
export function backendLabel(b: string | null | undefined): string {
  if (!b) return 'unknown'
  const k = b.toLowerCase()
  return BACKEND_LABEL[k] ?? b
}

/** What every visitor of the home page may see: whether to show the banner, and nothing sensitive. */
export function summarizeAiBanner(state: any, nowMs = Date.now()) {
  if (!state) return { available: false, hardwareChanged: false, reason: null, running: false, rebootNeeded: false, backend: null, gpu: null }
  return {
    available: true,
    hardwareChanged: state.hardware_changed === true,
    reason: typeof state.hardware_changed_reason === 'string' ? state.hardware_changed_reason : null,
    running: isRunning(state, nowMs),
    rebootNeeded: state.reboot_needed === true || state.needs_reboot === true,
    backend: state.ollama?.backend ? backendLabel(state.ollama.backend) : null,
    gpu: state.configured?.gpu ?? null,
  }
}

/** Last lines of apply.log, capped, for the progress box. */
export function tailLog(text: string | null, lines = 80): string[] {
  if (!text) return []
  return text.split('\n').filter(Boolean).slice(-lines).map((l) => l.slice(0, 400))
}
