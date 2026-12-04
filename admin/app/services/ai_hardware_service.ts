import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isRunning, summarizeAiBanner, tailLog, validateAiRequest } from '../utils/ai_hardware.js'

/** Settings > AI hardware. Talks to the host's nomad-ai through /host/ai-state (never runs anything itself). */
export class AiHardwareService {
  readonly root = process.env.WAYPOINT_HOST_ROOT || '/host'
  private p(...parts: string[]) {
    return join(this.root, 'ai-state', ...parts)
  }

  private async json(path: string): Promise<any | null> {
    try {
      return JSON.parse(await readFile(path, 'utf-8'))
    } catch {
      return null
    }
  }

  async hostControl() {
    return stat(this.p()).then(() => true).catch(() => false)
  }

  /** Public: just enough for the "New hardware detected" banner. */
  async banner() {
    return { hostControl: await this.hostControl(), ...summarizeAiBanner(await this.json(this.p('state.json'))) }
  }

  /** Admin only: full detail + log tail. */
  async status() {
    const [hostControl, state, log] = await Promise.all([
      this.hostControl(),
      this.json(this.p('state.json')),
      readFile(this.p('apply.log'), 'utf-8').catch(() => null),
    ])
    return { hostControl, running: isRunning(state), state, log: tailLog(log) }
  }

  /** Writes the request nomad-ai-ctl.path acts on. Caller has already checked the admin session. */
  async request(action: 'setup' | 'refresh', input: unknown, by: string) {
    if (!(await this.hostControl())) return { ok: false as const, code: 503, message: 'AI hardware setup is only available on a Waypoint OS install.' }
    const state = await this.json(this.p('state.json'))
    if (isRunning(state)) return { ok: false as const, code: 409, message: 'A setup is already running.' }
    let body: Record<string, unknown> = { action, request_id: randomUUID(), requested_at: new Date().toISOString(), by }
    if (action === 'setup') {
      const v = validateAiRequest(input)
      if (!v.ok) return { ok: false as const, code: 422, message: v.message }
      body = { ...body, mode: v.request.mode, gpu: v.request.gpu, benchmark: v.request.benchmark }
    }
    const file = this.p('control.json')
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.tmp-${process.pid}`
    await writeFile(tmp, JSON.stringify(body), { mode: 0o600 })
    await rename(tmp, file)
    return { ok: true as const, code: 202, message: action === 'setup' ? 'Setting up AI… this can take a few minutes.' : 'Checking the hardware…' }
  }
}
