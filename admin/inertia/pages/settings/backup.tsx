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
}

const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`)

export default function BackupPage({ backup }: { backup: Status }) {
  const [st, setSt] = useState<Status>(backup)
  const [msg, setMsg] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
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

  async function send(action: 'backup' | 'scan' | 'restore', archive?: string) {
    setMsg(null)
    setConfirm(null)
    try {
      const r = await axios.post('/api/backup', { action, archive })
      setMsg(r.data.message)
      setSt((s) => ({ ...s, phase: 'running', action, error: null }))
    } catch (e: any) {
      setMsg(e?.response?.data?.message || 'Request failed.')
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
            The backup file is <b>not encrypted</b> and contains the Books password and radio settings. Keep the drive somewhere safe.
          </p>

          {!st.hostControl ? (
            <p className="text-text-muted">Backup is only available on a Waypoint OS install.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-3 mb-4">
                <StyledButton variant="primary" disabled={running} onClick={() => send('backup')}>
                  Back up to USB
                </StyledButton>
                <StyledButton variant="ghost" disabled={running} onClick={() => send('scan')}>
                  Look for backups on USB
                </StyledButton>
              </div>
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
                          {a.name} &middot; {mb(a.bytes)}
                        </div>
                      </div>
                      {confirm === a.name ? (
                        <div className="flex gap-2 items-center text-sm">
                          <span>Replace current data?</span>
                          <StyledButton variant="primary" disabled={running} onClick={() => send('restore', a.name)}>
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
