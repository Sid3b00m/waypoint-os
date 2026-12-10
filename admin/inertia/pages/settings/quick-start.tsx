import { Head } from '@inertiajs/react'
import axios from 'axios'
import { useState } from 'react'
import SettingsLayout from '~/layouts/SettingsLayout'
import StyledButton from '~/components/StyledButton'

type Creds = { user: string; password: string | null; port: number }

export default function QuickStartPage() {
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  const proto = typeof window !== 'undefined' ? window.location.protocol : 'http:'
  const port = typeof window !== 'undefined' ? window.location.port : ''
  const base = `${proto}//${host}${port ? ':' + port : ''}`
  const [wifi, setWifi] = useState('')
  const [owner, setOwner] = useState('')
  const [note, setNote] = useState('')
  const [withPw, setWithPw] = useState(false)
  const [creds, setCreds] = useState<Creds | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function togglePw(on: boolean) {
    setWithPw(on)
    setErr(null)
    if (on && !creds) {
      try {
        setCreds((await axios.get('/api/waypoint/books-credentials')).data)
      } catch {
        setErr('Could not read the Books login.')
        setWithPw(false)
      }
    }
  }

  const row = 'flex justify-between gap-4 border-b border-gray-300 py-2'
  return (
    <SettingsLayout>
      <Head title="Quick-start card" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 lg:px-12 py-6 lg:py-8 max-w-3xl">
          <div className="print:hidden">
            <h1 className="text-4xl font-semibold mb-2">Quick-start card</h1>
            <p className="text-text-muted mb-4">
              A one-page card to print and keep with the device, or hand to someone who has never used it. Fill in what you like, then press Print (or
              save as PDF).
            </p>
            <div className="grid gap-3 mb-4 max-w-md text-sm">
              <label>
                <span className="block font-semibold mb-1">Owner / contact (optional)</span>
                <input value={owner} onChange={(e) => setOwner(e.target.value)} maxLength={80} className="w-full rounded border border-border-default bg-surface-primary px-2 py-1.5" />
              </label>
              <label>
                <span className="block font-semibold mb-1">Wi-Fi network name (optional)</span>
                <input value={wifi} onChange={(e) => setWifi(e.target.value)} maxLength={64} className="w-full rounded border border-border-default bg-surface-primary px-2 py-1.5" />
              </label>
              <label>
                <span className="block font-semibold mb-1">Note (optional)</span>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={160} className="w-full rounded border border-border-default bg-surface-primary px-2 py-1.5" />
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={withPw} onChange={(e) => togglePw(e.target.checked)} className="mt-1" />
                <span>Print the Books login on the card. Anyone who sees the card can then use it, so keep it somewhere private.</span>
              </label>
              {err && <p className="text-red-700" role="alert">{err}</p>}
            </div>
            <StyledButton variant="primary" onClick={() => window.print()}>
              Print card
            </StyledButton>
            <p className="text-xs text-text-muted mt-2">If the address below shows a name or number you can't reach from other devices, open this page from the address they use.</p>
          </div>

          <section className="mt-6 print:mt-0 rounded border-2 border-black bg-white p-6 text-black" data-testid="quick-start-card">
            <div className="flex items-center gap-3 mb-3">
              <img src="/waypoint-logo.svg" alt="" className="h-12 w-12" />
              <div>
                <h2 className="text-2xl font-bold leading-tight">Waypoint OS</h2>
                <p className="text-sm">Offline survival knowledge &amp; AI. Works with no internet.</p>
              </div>
            </div>
            {owner && <p className="mb-2 text-sm">Owner / contact: <b>{owner}</b></p>}
            <div className={row}><span>Join Wi-Fi</span><b>{wifi || '________________'}</b></div>
            <div className={row}><span>Open in a browser</span><b className="break-all">{base}</b></div>
            <div className={row}><span>Books (manuals &amp; guides)</span><b className="break-all">{`${proto}//${host}:${creds?.port ?? 8420}`}</b></div>
            {withPw && creds && (
              <div className={row}>
                <span>Books login</span>
                <b className="break-all">{creds.user} / {creds.password ?? '(not set)'}</b>
              </div>
            )}
            <h3 className="font-bold mt-4 mb-1">First steps</h3>
            <ol className="list-decimal ml-5 text-sm space-y-1">
              <li>Connect your phone or laptop to the same network as the device.</li>
              <li>Open the address above. The home page shows what is ready.</li>
              <li>Pick <b>Books</b> for the survival library, <b>Chat</b> for the AI helper, <b>Maps</b> for offline maps.</li>
              <li>Nothing here needs internet once setup is finished.</li>
            </ol>
            {note && <p className="mt-3 text-sm border-t border-gray-300 pt-2">{note}</p>}
            <p className="mt-4 text-[10px] text-gray-600">Waypoint OS is based on Project N.O.M.A.D. by Crosstalk Solutions (Apache-2.0). Unofficial build.</p>
          </section>
        </main>
      </div>
    </SettingsLayout>
  )
}
