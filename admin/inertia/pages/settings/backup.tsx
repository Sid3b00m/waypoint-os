import { Head } from '@inertiajs/react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import SettingsLayout from '~/layouts/SettingsLayout'
import StyledButton from '~/components/StyledButton'

type Archive = { name: string; bytes: number; time: string }
type Status = {
  hostControl: boolean
  phase: string
  action: string | null
  error: string | null
  detail: string | null
  updated: string | null
  archives: Archive[]
  auto: boolean
}

const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`)

export default function BackupPage({ backup }: { backup: Status }) {
  const [st, setSt] = useState<Status>(backup)
  const [msg, setMsg] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [pw, setPw] = useState('')
  const [rpw, setRpw] = useState('')
  const running = st.phase === 'running'

  useEffect(() => {
    if (!running) return
    const t = setInterval(async () => {
      try {
        setSt((await axios.get('/api/backup')).data)
      } catch {}
    }, 3000)
    return () => clearInterval(t)
  }, [running])

  async function send(action: 'backup' | 'scan' | 'restore', archive?: string, password?: string) {
    setMsg(null)
    setConfirm(null)
    try {
      const r = await axios.post('/api/backup', { action, archive, password })
      setMsg(r.data.message)
      setSt((s) => ({ ...s, phase: 'running', action, error: null }))
      setPw('')
      setRpw('')
    } catch (e: any) {
      setMsg(e?.response?.data?.message || 'Request failed.')
    }
  }

  async function toggleAuto(enabled: boolean) {
    setMsg(null)
    try {
      const r = await axios.post('/api/backup/auto', { enabled })
      setSt((s) => ({ ...s, auto: r.data.enabled }))
      setMsg(r.data.message)
    } catch (e: any) {
      setMsg(e?.response?.data?.message || 'Could not save the setting.')
    }
  }

  return (
    <SettingsLayout>
      <Head title="Backup & Restore" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 lg:px-12 py-6 lg:py-8 max-w-3xl">
          <h1 className="text-4xl font-semibold mb-2">Backup &amp; Restore</h1>
          <p className="text-text-muted mb-4">
            Save your settings and your own data to a USB drive named <b>NOMAD-DATA</b>, and put them back later. Included: radio settings, Books
            login, books you added, knowledge-base uploads and the Command Center database. Not included: the downloaded survival library, maps,
            Wikipedia and AI models (these download again).
          </p>
          <p className="text-sm mb-6 rounded border border-border-default p-3">
            Without a password the backup file is <b>not encrypted</b> and contains the Books password and radio settings: keep the drive safe.
            With a password it is encrypted (AES-256). <b>A forgotten password cannot be recovered.</b>
          </p>

          {!st.hostControl ? (
            <p className="text-text-muted">Backup is only available on a Waypoint OS install.</p>
          ) : (
            <>
              <label className="block mb-3 text-sm">
                <span className="block font-semibold mb-1">Password (optional, 8+ characters)</span>
                <input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)}
                  className="w-full max-w-sm rounded border border-border-default bg-surface-primary px-2 py-1.5" />
              </label>
              <div className="flex flex-wrap gap-3 mb-4">
                <StyledButton variant="primary" disabled={running || (pw.length > 0 && pw.length < 8)} onClick={() => send('backup', undefined, pw)}>
                  Back up to USB
                </StyledButton>
                <StyledButton variant="ghost" disabled={running} onClick={() => send('scan')}>
                  Look for backups on USB
                </StyledButton>
              </div>
              <label className="flex items-start gap-2 mb-4 text-sm max-w-xl">
                <input type="checkbox" className="mt-1" checked={st.auto} onChange={(e) => toggleAuto(e.target.checked)} data-testid="auto-backup" />
                <span>
                  <b>Back up automatically when the NOMAD-DATA drive is plugged in</b> (off by default). Automatic backups are{' '}
                  <b>never password-protected</b>, because the password cannot be stored safely. They are skipped if one ran in the last hour.
                  Use the button above for an encrypted backup.
                </span>
              </label>
              <div aria-live="polite" className="mb-6 text-sm" data-testid="backup-status">
                {running && <p>Working... {st.detail}</p>}
                {!running && st.error && <p className="text-red-700" role="alert">{st.error}</p>}
                {!running && !st.error && st.detail && <p>{st.detail}</p>}
                {msg && <p className="text-text-muted">{msg}</p>}
              </div>

              <h2 className="text-xl font-semibold mb-2">Backups on the USB drive</h2>
              {st.archives.length === 0 ? (
                <p className="text-text-muted text-sm">None listed yet. Plug the drive in and press &ldquo;Look for backups on USB&rdquo;.</p>
              ) : (
                <ul className="space-y-2">
                  {st.archives.map((a) => (
                    <li key={a.name} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-default p-3">
                      <div className="min-w-0">
                        <div className="font-medium break-all">{a.time}</div>
                        <div className="text-xs text-text-muted break-all">
                          {a.name.endsWith('.gpg') ? '🔒 password-protected · ' : ''}{a.name} &middot; {mb(a.bytes)}
                        </div>
                      </div>
                      {confirm === a.name ? (
                        <div className="flex gap-2 items-center text-sm">
                          <span>Replace current data?</span>
                          {a.name.endsWith('.gpg') && (
                            <input type="password" aria-label="Backup password" placeholder="Backup password" value={rpw} onChange={(e) => setRpw(e.target.value)}
                              className="rounded border border-border-default bg-surface-primary px-2 py-1" />
                          )}
                          <StyledButton variant="primary" disabled={running || (a.name.endsWith('.gpg') && !rpw)} onClick={() => send('restore', a.name, rpw)}>
                            Yes, restore
                          </StyledButton>
                          <StyledButton variant="ghost" onClick={() => setConfirm(null)}>
                            Cancel
                          </StyledButton>
                        </div>
                      ) : (
                        <StyledButton variant="ghost" disabled={running} onClick={() => setConfirm(a.name)}>
                          Restore
                        </StyledButton>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </main>
      </div>
    </SettingsLayout>
  )
}
