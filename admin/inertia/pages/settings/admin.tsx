import { Head } from '@inertiajs/react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import { IconLock, IconLogout, IconPower, IconRefresh, IconTerminal2 } from '@tabler/icons-react'
import SettingsLayout from '~/layouts/SettingsLayout'

type AdminStatus = {
  configured: boolean
  authenticated: boolean
  sessionExpiresInS: number | null
  retryAfterS: number
  local: boolean
  power: boolean
  terminal: boolean
  lastPower: { action: string | null; ok: boolean; error: string | null; updated: string | null } | null
}

const input = 'w-full rounded border border-border-default bg-surface-primary px-2 py-1.5 text-text-primary'

export default function AdminPage({ admin }: { admin: AdminStatus }) {
  const [st, setSt] = useState<AdminStatus>(admin)
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<null | 'reboot' | 'poweroff'>(null)

  const refresh = async () => {
    try {
      setSt((await axios.get<AdminStatus>('/api/admin/status')).data)
    } catch {}
  }
  useEffect(() => {
    const t = setInterval(refresh, 15000)
    return () => clearInterval(t)
  }, [])

  const login = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      await axios.post('/api/admin/login', { password })
      setPassword('')
      await refresh()
    } catch (err: any) {
      setMsg({ tone: 'bad', text: err?.response?.data?.message || 'Sign-in failed' })
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    await axios.post('/api/admin/logout').catch(() => {})
    await refresh()
  }

  const power = async (action: 'reboot' | 'poweroff') => {
    setBusy(true)
    setConfirming(null)
    try {
      const { data } = await axios.post('/api/admin/power', { action, confirm: true })
      setMsg({ tone: 'ok', text: data.message })
    } catch (err: any) {
      setMsg({ tone: 'bad', text: err?.response?.data?.message || 'Request failed' })
      if (err?.response?.status === 401) await refresh()
    } finally {
      setBusy(false)
    }
  }

  const mins = st.sessionExpiresInS != null ? Math.max(1, Math.round(st.sessionExpiresInS / 60)) : null

  return (
    <SettingsLayout>
      <Head title="Admin & Power | Waypoint OS" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 md:px-12 py-6 max-w-4xl">
          <h1 className="text-4xl font-semibold">Admin &amp; Power</h1>
          <p className="text-text-secondary mt-1">
            Shut down or restart this machine, or open a terminal on it from your browser. These tools need the admin password
            and only work from the local network or the Wi-Fi hotspot.
          </p>

          {!st.configured ? (
            <section className="mt-4 rounded border border-amber-400 bg-amber-50 text-amber-950 p-4" data-testid="admin-unset">
              <h2 className="font-semibold">No admin password is set yet</h2>
              <p className="text-sm mt-1">
                On this machine (keyboard or SSH) run <code className="font-mono">sudo nomad-admin set-password</code>. A fresh install
                makes one at first boot and saves it in <code className="font-mono">/root/waypoint-admin-password.txt</code>.
              </p>
            </section>
          ) : !st.authenticated ? (
            <form onSubmit={login} className="mt-4 rounded border border-border-default bg-surface-primary p-4 max-w-md" data-testid="admin-login">
              <h2 className="text-xl font-semibold flex items-center gap-2"><IconLock size={22} /> Admin sign-in</h2>
              <label className="block mt-3">
                <span className="block text-sm font-semibold mb-1">Admin password</span>
                <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy || st.retryAfterS > 0} />
              </label>
              <button type="submit" disabled={busy || !password || st.retryAfterS > 0} className="mt-3 inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold disabled:opacity-50">
                Sign in
              </button>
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

              <section className="mt-6 rounded border border-border-default bg-surface-primary p-4" data-testid="admin-power">
                <h2 className="text-xl font-semibold flex items-center gap-2"><IconPower size={22} /> Power</h2>
                {!st.power ? (
                  <p className="text-sm text-amber-800 mt-2">Power control is only available on a Waypoint OS install.</p>
                ) : (
                  <>
                    <p className="text-sm text-text-secondary mt-1">Everyone using the library, AI or hotspot is disconnected. After a shutdown someone must press the power button.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={busy} onClick={() => setConfirming('reboot')} className="inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold disabled:opacity-50" data-testid="btn-reboot">
                        <IconRefresh size={18} /> Reboot
                      </button>
                      <button type="button" disabled={busy} onClick={() => setConfirming('poweroff')} className="inline-flex items-center gap-1 rounded bg-desert-red text-white px-4 py-2 font-semibold disabled:opacity-50" data-testid="btn-shutdown">
                        <IconPower size={18} /> Shut down
                      </button>
                    </div>
                  </>
                )}
              </section>

              <section className="mt-6 rounded border border-border-default bg-surface-primary p-4" data-testid="admin-terminal">
                <h2 className="text-xl font-semibold flex items-center gap-2"><IconTerminal2 size={22} /> Terminal</h2>
                {st.terminal ? (
                  <>
                    <p className="text-sm text-text-secondary mt-1">
                      A shell on this machine in a new browser tab. It asks for a Linux account and password (the <code className="font-mono">nomad</code> user), so the admin password alone is not enough.
                    </p>
                    <a href="/admin/terminal/" target="_blank" rel="noopener" className="mt-3 inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold" data-testid="btn-terminal">
                      <IconTerminal2 size={18} /> Open terminal
                    </a>
                  </>
                ) : (
                  <p className="text-sm text-amber-800 mt-2">The terminal service is not running on this machine (package <code className="font-mono">ttyd</code>, service <code className="font-mono">nomad-terminal</code>).</p>
                )}
              </section>
            </>
          )}

          {msg && <p className={`mt-4 font-semibold ${msg.tone === 'ok' ? 'text-green-800' : 'text-red-800'}`} role="status">{msg.text}</p>}
          {st.lastPower && st.lastPower.ok === false && st.lastPower.error && <p className="mt-2 text-sm text-red-800">Last power request refused: {st.lastPower.error}</p>}
        </main>
      </div>

      {confirming && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" data-testid="power-confirm">
          <div className="bg-surface-primary rounded-lg p-6 max-w-sm w-full mx-4 shadow-xl">
            <h2 className="text-xl font-semibold">{confirming === 'reboot' ? 'Reboot this machine?' : 'Shut this machine down?'}</h2>
            <p className="text-sm text-text-secondary mt-2">
              {confirming === 'reboot' ? 'It will be unreachable for about a minute while it restarts.' : 'It will stay off until someone presses its power button.'}
            </p>
            <div className="mt-4 flex gap-2 justify-end">
              <button type="button" onClick={() => setConfirming(null)} className="rounded border border-border-default px-4 py-2 font-semibold">Cancel</button>
              <button type="button" onClick={() => power(confirming)} className="rounded bg-desert-red text-white px-4 py-2 font-semibold" data-testid="power-confirm-yes">
                {confirming === 'reboot' ? 'Reboot now' : 'Shut down now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </SettingsLayout>
  )
}
