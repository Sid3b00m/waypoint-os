import { Head } from '@inertiajs/react'
import axios from 'axios'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconAlertTriangle, IconCheck, IconCircleDashed, IconCpu, IconLoader2, IconLock, IconLogout, IconRefresh, IconX } from '@tabler/icons-react'
import SettingsLayout from '~/layouts/SettingsLayout'

type AdminStatus = { configured: boolean; authenticated: boolean; sessionExpiresInS: number | null; retryAfterS: number; local: boolean }
type Step = { id: string; label: string; state: string; detail: string }
type Gpu = { index: number; slot: string; name: string; vendor: string; family: string; generation: string; gfx: string | null; compute: string; usable: boolean; notes: { text: string; severity: 'info' | 'warn' | 'error' }[] }
type AiState = {
  phase?: 'running' | 'done' | 'failed'
  ok?: boolean | null
  message?: string
  started?: string
  finished?: string
  steps?: Step[]
  needs_reboot?: boolean
  reboot_needed?: boolean
  hardware_changed?: boolean
  hardware_changed_reason?: string | null
  gpus?: Gpu[]
  recommended?: string
  recommended_model?: string
  warnings?: string[]
  ollama?: {
    exists: boolean
    running: boolean
    image: string | null
    devices: string[]
    gpu_flag: boolean
    backend: string | null
    backend_detail: { description: string; total: string } | null
    models: { name: string; size: number }[]
    loaded: { name: string; size: number; size_vram: number }[]
  }
  configured?: { backend?: string; variant?: string; gpu?: string | null; model?: string; tok_s?: number | null; tok_s_cpu?: number | null; offload_pct?: number | null; configured_at?: string; fallback_reason?: string } | null
  result?: { summary?: string } | null
  updated?: string
}
type AiStatus = { hostControl: boolean; running: boolean; state: AiState | null; log: string[] }

const input = 'w-full rounded border border-border-default bg-surface-primary px-2 py-1.5 text-text-primary'
const LABEL: Record<string, string> = { cpu: 'CPU', vulkan: 'Vulkan', rocm: 'AMD ROCm', cuda: 'NVIDIA CUDA', auto: 'Automatic (recommended)' }
const label = (b?: string | null) => (b ? LABEL[b.toLowerCase()] || b : 'unknown')
const gb = (n?: number) => (n ? `${(n / 1e9).toFixed(1)} GB` : '')

function StepIcon({ s }: { s: string }) {
  if (s === 'ok') return <IconCheck size={18} className="text-green-700" />
  if (s === 'failed') return <IconX size={18} className="text-red-700" />
  if (s === 'running') return <IconLoader2 size={18} className="animate-spin text-desert-green" />
  if (s === 'needs-reboot') return <IconAlertTriangle size={18} className="text-amber-700" />
  return <IconCircleDashed size={18} className="text-text-secondary" />
}

export default function AiHardwarePage({ admin, ai }: { admin: AdminStatus; ai: AiStatus | null }) {
  const [st, setSt] = useState<AdminStatus>(admin)
  const [data, setData] = useState<AiStatus | null>(ai)
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [mode, setMode] = useState('auto')
  const [gpu, setGpu] = useState('')
  const [bench, setBench] = useState(true)
  const logRef = useRef<HTMLPreElement>(null)

  const refreshAdmin = useCallback(async () => {
    try {
      setSt((await axios.get<AdminStatus>('/api/admin/status')).data)
    } catch {}
  }, [])
  const refreshAi = useCallback(async () => {
    try {
      setData((await axios.get<AiStatus>('/api/admin/ai/status')).data)
    } catch (e: any) {
      if (e?.response?.status === 401) refreshAdmin()
    }
  }, [refreshAdmin])

  const running = data?.running === true || data?.state?.phase === 'running'
  useEffect(() => {
    if (!st.authenticated) return
    refreshAi()
    const t = setInterval(refreshAi, running ? 2000 : 10000)
    return () => clearInterval(t)
  }, [st.authenticated, running, refreshAi])
  useEffect(() => {
    const t = setInterval(refreshAdmin, 20000)
    return () => clearInterval(t)
  }, [refreshAdmin])
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [data?.log?.length])

  const login = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      await axios.post('/api/admin/login', { password })
      setPassword('')
      await refreshAdmin()
    } catch (err: any) {
      setMsg({ tone: 'bad', text: err?.response?.data?.message || 'Sign-in failed' })
      await refreshAdmin()
    } finally {
      setBusy(false)
    }
  }
  const logout = async () => {
    await axios.post('/api/admin/logout').catch(() => {})
    setData(null)
    await refreshAdmin()
  }
  const send = async (kind: 'setup' | 'refresh') => {
    setBusy(true)
    setMsg(null)
    try {
      const body = kind === 'setup' ? { mode, gpu: gpu === '' ? null : Number(gpu), benchmark: bench } : {}
      const { data: r } = await axios.post(`/api/admin/ai/${kind}`, body)
      setMsg({ tone: 'ok', text: r.message })
      setTimeout(refreshAi, 1200)
    } catch (err: any) {
      setMsg({ tone: 'bad', text: err?.response?.data?.message || 'Request failed' })
      if (err?.response?.status === 401) await refreshAdmin()
    } finally {
      setBusy(false)
    }
  }
  const reboot = async () => {
    if (!window.confirm('Reboot this machine now? It is unreachable for about a minute.')) return
    try {
      const { data: r } = await axios.post('/api/admin/power', { action: 'reboot', confirm: true })
      setMsg({ tone: 'ok', text: r.message })
    } catch (err: any) {
      setMsg({ tone: 'bad', text: err?.response?.data?.message || 'Request failed' })
    }
  }

  const s = data?.state
  const o = s?.ollama
  const mins = st.sessionExpiresInS != null ? Math.max(1, Math.round(st.sessionExpiresInS / 60)) : null
  const loaded = o?.loaded?.[0]
  const offload = loaded?.size ? Math.round((100 * (loaded.size_vram || 0)) / loaded.size) : null
  const needsReboot = s?.needs_reboot || s?.reboot_needed

  return (
    <SettingsLayout>
      <Head title="AI Hardware | Waypoint OS" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 md:px-12 py-6 max-w-4xl">
          <h1 className="text-4xl font-semibold">AI Hardware</h1>
          <p className="text-text-secondary mt-1">
            Swapped or added a graphics card? Press one button and Waypoint OS finds it, installs what it needs, points the AI at it and
            measures the speed. These tools need the admin password and only work from the local network or the Wi-Fi hotspot.
          </p>

          {!st.configured ? (
            <section className="mt-4 rounded border border-amber-400 bg-amber-50 text-amber-950 p-4" data-testid="admin-unset">
              <h2 className="font-semibold">No admin password is set yet</h2>
              <p className="text-sm mt-1">On this machine run <code className="font-mono">sudo nomad-admin set-password</code>.</p>
            </section>
          ) : !st.authenticated ? (
            <form onSubmit={login} className="mt-4 rounded border border-border-default bg-surface-primary p-4 max-w-md" data-testid="admin-login">
              <h2 className="text-xl font-semibold flex items-center gap-2"><IconLock size={22} /> Admin sign-in</h2>
              <label className="block mt-3">
                <span className="block text-sm font-semibold mb-1">Admin password</span>
                <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy || st.retryAfterS > 0} />
              </label>
              <button type="submit" disabled={busy || !password || st.retryAfterS > 0} className="mt-3 inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold disabled:opacity-50">Sign in</button>
              {st.retryAfterS > 0 && <p className="text-sm text-red-800 mt-2">Too many wrong passwords. Try again in {st.retryAfterS} s.</p>}
              {!st.local && <p className="text-sm text-red-800 mt-2">Sign-in is only available from the local network or hotspot.</p>}
            </form>
          ) : (
            <>
              <section className="mt-4 rounded border border-border-default bg-surface-primary p-4 flex flex-wrap items-center gap-3" data-testid="admin-session">
                <span className="font-semibold">Signed in as admin</span>
                {mins != null && <span className="text-sm text-text-secondary">(signs out after {mins} min without activity)</span>}
                <button type="button" onClick={logout} className="inline-flex items-center gap-1 text-sm text-desert-green underline"><IconLogout size={16} /> Sign out</button>
              </section>

              {data && !data.hostControl && (
                <p className="mt-4 text-sm text-amber-800">AI hardware setup is only available on a Waypoint OS install.</p>
              )}

              {s?.hardware_changed && (
                <section className="mt-4 rounded border-2 border-amber-500 bg-amber-50 text-amber-950 p-4" role="alert" data-testid="ai-changed">
                  <h2 className="font-semibold flex items-center gap-2"><IconAlertTriangle size={20} /> New hardware detected — set up AI</h2>
                  <p className="text-sm mt-1">{s.hardware_changed_reason}</p>
                </section>
              )}

              {needsReboot && (
                <section className="mt-4 rounded border-2 border-amber-500 bg-amber-50 text-amber-950 p-4" data-testid="ai-reboot">
                  <h2 className="font-semibold flex items-center gap-2"><IconAlertTriangle size={20} /> Restart needed</h2>
                  <p className="text-sm mt-1">A graphics driver or kernel setting was installed and only works after a restart. Reboot, then press <b>Re-detect &amp; set up AI</b> again to finish.</p>
                  <button type="button" onClick={reboot} className="mt-2 inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold" data-testid="btn-ai-reboot"><IconRefresh size={18} /> Reboot now</button>
                </section>
              )}

              <section className="mt-6 rounded border border-border-default bg-surface-primary p-4" data-testid="ai-status">
                <h2 className="text-xl font-semibold flex items-center gap-2"><IconCpu size={22} /> What this machine has</h2>
                {!s ? (
                  <p className="text-sm text-text-secondary mt-2">Nothing reported yet. Press “Re-detect only”.</p>
                ) : (
                  <>
                    <h3 className="text-sm font-semibold uppercase text-text-secondary mt-3">Graphics cards</h3>
                    {(s.gpus ?? []).length === 0 ? (
                      <p className="text-sm mt-1">No graphics card found. AI runs on the CPU.</p>
                    ) : (
                      <ul className="mt-1 space-y-2" data-testid="ai-gpus">
                        {(s.gpus ?? []).map((g) => (
                          <li key={g.slot} className="text-sm border-b border-border-subtle pb-1">
                            <span className="font-semibold">#{g.index} {g.name}</span>
                            <span className="text-text-secondary"> · {g.family}{g.generation && g.generation !== '-' ? ` ${g.generation}` : ''}{g.gfx ? ` · ${g.gfx}` : ''}</span>
                            <div>Can run AI via: <b>{g.usable ? label(g.compute) : 'nothing (CPU only)'}</b></div>
                            {g.notes.map((n) => (
                              <div key={n.text} className={n.severity === 'error' ? 'text-red-800' : n.severity === 'warn' ? 'text-amber-800' : 'text-text-secondary'} data-testid={n.severity === 'info' ? 'gpu-note-info' : n.severity === 'error' ? 'gpu-note-error' : 'gpu-note-warn'}>
                                {n.severity !== 'info' ? <IconAlertTriangle size={14} className="inline mr-1 -mt-0.5" /> : null}
                                {n.text}
                              </div>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm mt-3">
                      <dt className="text-text-secondary">Recommended</dt>
                      <dd>{label(s.recommended)}{s.recommended_model ? ` · model ${s.recommended_model}` : ''}</dd>
                      <dt className="text-text-secondary">AI is running on</dt>
                      <dd data-testid="ai-backend">
                        {o?.exists ? (
                          <>
                            <b>{label(o.backend)}</b>{o.backend_detail?.description ? ` · ${o.backend_detail.description}` : ''}{o.backend_detail?.total ? ` · ${o.backend_detail.total}` : ''}
                            {!o.running && <span className="text-red-800"> · Ollama is not running</span>}
                          </>
                        ) : (
                          <span className="text-amber-800">Ollama is not installed yet (Apps page)</span>
                        )}
                      </dd>
                      <dt className="text-text-secondary">Ollama container</dt>
                      <dd>{o?.image || '—'}{o?.devices?.length ? ` · devices ${o.devices.join(', ')}` : ''}{o?.gpu_flag ? ' · NVIDIA runtime' : ''}</dd>
                      <dt className="text-text-secondary">Models</dt>
                      <dd>{o?.models?.length ? o.models.map((m) => `${m.name} (${gb(m.size)})`).join(', ') : 'none installed'}</dd>
                      {loaded && (
                        <>
                          <dt className="text-text-secondary">Loaded now</dt>
                          <dd>{loaded.name}{offload != null ? ` · ${offload}% on the GPU` : ''}</dd>
                        </>
                      )}
                      <dt className="text-text-secondary">Last setup</dt>
                      <dd data-testid="ai-last">
                        {s.configured ? (
                          <>
                            {label(s.configured.backend)}{s.configured.gpu ? ` on ${s.configured.gpu}` : ''}
                            {s.configured.tok_s ? ` · ${s.configured.tok_s} tokens/s` : ''}
                            {s.configured.tok_s_cpu ? ` (CPU: ${s.configured.tok_s_cpu} tokens/s)` : ''}
                            {s.configured.model ? ` · ${s.configured.model}` : ''}
                            {s.configured.fallback_reason ? <span className="text-amber-800"> · GPU not usable: {s.configured.fallback_reason}</span> : null}
                          </>
                        ) : 'never run on this machine'}
                      </dd>
                    </dl>
                  </>
                )}
              </section>

              <section className="mt-6 rounded border border-border-default bg-surface-primary p-4" data-testid="ai-actions">
                <h2 className="text-xl font-semibold">Set up AI</h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={busy || running || !data?.hostControl} onClick={() => send('setup')} className="inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold disabled:opacity-50" data-testid="btn-ai-setup">
                    {running ? <IconLoader2 size={18} className="animate-spin" /> : <IconCpu size={18} />} Re-detect &amp; set up AI
                  </button>
                  <button type="button" disabled={busy || running || !data?.hostControl} onClick={() => send('refresh')} className="inline-flex items-center gap-1 rounded border border-desert-green text-desert-green px-4 py-2 font-semibold disabled:opacity-50" data-testid="btn-ai-refresh">
                    <IconRefresh size={18} /> Re-detect only
                  </button>
                </div>
                <p className="text-sm text-text-secondary mt-2">
                  Setup restarts the AI for a minute (chats in progress stop), downloads a driver or runtime if the card needs one, and runs a short speed test. Your models and chats are not touched.
                </p>
                <details className="mt-3" data-testid="ai-advanced">
                  <summary className="cursor-pointer font-semibold text-sm">Advanced: force a backend or a specific card</summary>
                  <div className="grid sm:grid-cols-2 gap-3 mt-2">
                    <label className="block text-sm">
                      <span className="block font-semibold mb-1">Backend</span>
                      <select className={input} value={mode} onChange={(e) => setMode(e.target.value)} data-testid="ai-mode">
                        {['auto', 'cpu', 'vulkan', 'rocm', 'cuda'].map((m) => <option key={m} value={m}>{label(m)}{m === 'cpu' ? ' (force, for testing)' : ''}</option>)}
                      </select>
                    </label>
                    <label className="block text-sm">
                      <span className="block font-semibold mb-1">Graphics card</span>
                      <select className={input} value={gpu} onChange={(e) => setGpu(e.target.value)} data-testid="ai-gpu">
                        <option value="">Automatic</option>
                        {(s?.gpus ?? []).map((g) => <option key={g.slot} value={g.index}>#{g.index} {g.name}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-sm mt-2"><input type="checkbox" checked={bench} onChange={(e) => setBench(e.target.checked)} /> Run the speed test afterwards (GPU vs CPU)</label>
                  <p className="text-xs text-text-secondary mt-1">A forced backend is only kept until the next time you press the button. If it cannot be used, setup falls back to the CPU and says why.</p>
                </details>
                {msg && <p className={`mt-3 font-semibold ${msg.tone === 'ok' ? 'text-green-800' : 'text-red-800'}`} role="status">{msg.text}</p>}
              </section>

              {s && ((s.steps ?? []).length > 0 || s.phase) && (
                <section className="mt-6 rounded border border-border-default bg-surface-primary p-4" data-testid="ai-progress">
                  <h2 className="text-xl font-semibold">{running ? 'Working…' : s.phase === 'failed' ? 'Setup failed' : 'Last run'}</h2>
                  <ul className="mt-2 space-y-1">
                    {(s.steps ?? []).map((x) => (
                      <li key={x.id} className="flex items-start gap-2 text-sm" data-testid={`ai-step-${x.id}`}>
                        <span className="mt-0.5"><StepIcon s={x.state} /></span>
                        <span><b>{x.label}</b>{x.detail ? <span className="text-text-secondary"> — {x.detail}</span> : null}</span>
                      </li>
                    ))}
                  </ul>
                  {!running && s.message && <p className={`mt-3 font-semibold ${s.ok ? 'text-green-800' : 'text-red-800'}`} data-testid="ai-result">{s.message}</p>}
                  <pre ref={logRef} className="mt-3 max-h-64 overflow-auto rounded bg-gray-900 text-gray-100 text-xs p-3 whitespace-pre-wrap" data-testid="ai-log">{(data?.log ?? []).join('\n') || '(no log yet)'}</pre>
                </section>
              )}
            </>
          )}
        </main>
      </div>
    </SettingsLayout>
  )
}
