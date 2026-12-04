import { Head } from '@inertiajs/react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import { IconDeviceFloppy, IconRefresh, IconWifi, IconWifiOff } from '@tabler/icons-react'
import SettingsLayout from '~/layouts/SettingsLayout'
import { ClientsTable, PasswordReveal, PhaseBadge, sendHotspotRequest } from '~/components/waypoint/Hotspot'
import type { HotspotStatus } from '../../../types/waypoint'

type Props = { hotspot: { status: HotspotStatus; bands: Record<string, string> } }

const input = 'w-full rounded border border-border-default bg-surface-primary px-2 py-1.5 text-text-primary'

function Field({ label, error, hint, children }: { label: string; error?: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-semibold mb-1">{label}</span>
      {children}
      {hint && !error && <span className="block text-xs text-text-secondary mt-0.5">{hint}</span>}
      {error && <span className="block text-xs text-red-700 mt-0.5" role="alert">{error}</span>}
    </label>
  )
}

export default function HotspotSettingsPage({ hotspot }: Props) {
  const [st, setSt] = useState<HotspotStatus>(hotspot.status)
  const [ssid, setSsid] = useState(st.ssid || '')
  const [password, setPassword] = useState('')
  const [band, setBand] = useState<string>(st.band || 'bg')
  const [channel, setChannel] = useState<number>(st.channel || 6)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad' | 'info'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    try {
      const { data } = await axios.get<HotspotStatus>('/api/hotspot')
      setSt(data)
    } catch {}
  }
  useEffect(() => {
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [])

  const send = async (body: Record<string, unknown>, pending: string) => {
    setBusy(true)
    setErrors({})
    setMsg({ tone: 'info', text: pending })
    const r = await sendHotspotRequest(body)
    if (r.status) setSt(r.status)
    setErrors(r.errors || {})
    setMsg({ tone: r.ok ? 'ok' : 'bad', text: r.ok ? 'Saved. Devices may need to reconnect.' : r.message })
    if (r.ok) setPassword('')
    setBusy(false)
  }

  const channels = st.allowed[band] || []
  const tone = { ok: 'text-green-800', bad: 'text-red-800', info: 'text-text-primary' }

  return (
    <SettingsLayout>
      <Head title="Wi-Fi Hotspot | Waypoint OS" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 md:px-12 py-6 max-w-5xl">
          <h1 className="text-4xl font-semibold">Wi-Fi Hotspot</h1>
          <p className="text-text-secondary mt-1">
            Phones and laptops join this Wi-Fi network and open the Command Center, the library and the other apps with no router needed. The wired network keeps working as before.
          </p>

          <section className="mt-4 rounded border border-border-default bg-surface-primary p-4" data-testid="hotspot-status">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">Status:</span>
              <PhaseBadge phase={st.phase} />
              {st.card && <span className="text-sm text-text-secondary">{st.card.iface} · {st.card.driver} · {st.card.bus.toUpperCase()}</span>}
              {st.card && (st.enabled ? (
                <button type="button" disabled={busy} onClick={() => send({ enabled: false }, 'Turning the hotspot off…')} className="inline-flex items-center gap-1 rounded bg-desert-red text-white px-3 py-1.5 text-sm font-semibold disabled:opacity-50">
                  <IconWifiOff size={16} /> Turn off
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={() => send({ enabled: true }, 'Turning the hotspot on…')} className="inline-flex items-center gap-1 rounded bg-desert-green text-white px-3 py-1.5 text-sm font-semibold disabled:opacity-50">
                  <IconWifi size={16} /> Turn on
                </button>
              ))}
            </div>
            {!st.hostControl && <p className="text-sm text-amber-800 mt-2">Host control not available (not a Waypoint OS install).</p>}
            {!st.card ? (
              <p className="mt-2" data-testid="hotspot-no-card">
                No Wi-Fi card that can host a hotspot was found. Add a Wi-Fi card or a USB adapter that supports access-point (AP) mode, then reboot.
              </p>
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 mt-3">
                <dt className="text-text-secondary">Network name</dt>
                <dd className="font-semibold">{st.ssid}</dd>
                <dt className="text-text-secondary">Password</dt>
                <dd><PasswordReveal /></dd>
                <dt className="text-text-secondary">Command Center</dt>
                <dd><span className="font-mono">{st.dashboardUrl}</span> <span className="text-text-secondary">or</span> <span className="font-mono">{st.friendlyUrl}</span> <span className="text-text-secondary">(from a device on the hotspot)</span></dd>
                <dt className="text-text-secondary">Channel</dt>
                <dd>{st.band === 'a' ? '5 GHz' : '2.4 GHz'} channel {st.liveChannel ?? st.channel}{st.country ? ` · region ${st.country}` : ''}</dd>
              </dl>
            )}
            {st.hardBlocked && <p className="text-sm text-red-800 mt-2">Wi-Fi is switched off by a hardware switch or BIOS setting.</p>}
            {st.error && <p className="text-sm text-red-800 mt-2">{st.error}</p>}
            {msg && <p className={`text-sm mt-2 font-semibold ${tone[msg.tone]}`} role="status">{msg.text}</p>}
          </section>

          {st.card && (
            <>
              <section className="mt-6">
                <div className="flex items-center gap-3 mb-2">
                  <h2 className="text-xl font-semibold">Connected devices ({st.active ? st.clients.length : 0})</h2>
                  <button type="button" onClick={refresh} className="inline-flex items-center gap-1 text-sm text-desert-green underline"><IconRefresh size={16} /> Refresh</button>
                </div>
                {st.active ? <ClientsTable clients={st.clients} /> : <p className="text-sm text-text-secondary">The hotspot is off.</p>}
              </section>

              <section className="mt-6 rounded border border-border-default bg-surface-primary p-4" data-testid="hotspot-captive">
                <label className="flex items-start gap-3">
                  <input type="checkbox" className="mt-1 h-5 w-5" checked={st.captive} disabled={busy}
                    onChange={(e) => send({ captive: e.target.checked }, e.target.checked ? 'Turning the welcome page on…' : 'Turning the welcome page off…')} />
                  <span>
                    <span className="font-semibold block">Send joining devices to the Waypoint home screen (captive portal)</span>
                    <span className="text-sm text-text-secondary block">
                      Phones and laptops pop up a Waypoint welcome page when they join, so nobody needs to know the address.
                      {st.portal?.mode === 'offline' && ' No internet on the wired port right now: every web address opens Waypoint.'}
                      {st.portal?.mode === 'online' && ' The wired port has internet: after the welcome page, devices browse the internet normally.'}
                      {st.portal && ` ${st.portal.accepted} device(s) have opened it in the last 12 hours.`}
                    </span>
                  </span>
                </label>
              </section>

              <section className="mt-6 rounded border border-border-default bg-surface-primary p-4 grid md:grid-cols-2 gap-4" data-testid="hotspot-form">
                <h2 className="text-xl font-semibold md:col-span-2">Settings</h2>
                <Field label="Network name (SSID)" error={errors.ssid}>
                  <input className={input} value={ssid} maxLength={32} onChange={(e) => setSsid(e.target.value)} />
                </Field>
                <Field label="New password" error={errors.password} hint="Leave empty to keep the current password. 8-63 characters.">
                  <input className={input} value={password} type="text" autoComplete="new-password" placeholder="(unchanged)" onChange={(e) => setPassword(e.target.value)} />
                </Field>
                <Field label="Band" error={errors.band}>
                  <select className={input} value={band} onChange={(e) => { const b = e.target.value; setBand(b); const ch = st.allowed[b] || []; if (!ch.includes(channel)) setChannel(b === 'bg' ? 6 : ch[0]) }}>
                    {Object.keys(st.allowed).map((b) => <option key={b} value={b}>{hotspot.bands[b] || b}</option>)}
                  </select>
                </Field>
                <Field label="Channel" error={errors.channel} hint={band === 'bg' ? '1, 6 and 11 do not overlap; 6 is the default.' : 'Some cards (e.g. Intel) refuse to host on 5 GHz; the previous settings come back if so.'}>
                  <select className={input} value={channel} onChange={(e) => setChannel(Number(e.target.value))}>
                    {channels.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
                <div className="md:col-span-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => send({ ssid, band, channel, ...(password ? { password } : {}) }, 'Saving and restarting the hotspot…')} className="inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold disabled:opacity-50">
                    <IconDeviceFloppy size={18} /> Save settings
                  </button>
                  <button type="button" disabled={busy} onClick={() => { if (confirm('Make a new random password? Every connected device will need the new one.')) send({ regenerate_password: true }, 'Making a new password…') }} className="inline-flex items-center gap-1 rounded border border-desert-green text-desert-green px-4 py-2 font-semibold disabled:opacity-50">
                    <IconRefresh size={18} /> New random password
                  </button>
                </div>
                <p className="md:col-span-2 text-xs text-text-secondary">
                  The password is stored on this machine only (/etc/nomad/dashboard/hotspot.json) and is shown only here and on the home screen, never on the :8099 setup page. Anyone who joins the hotspot can open the Command Center, which has no login yet.
                </p>
              </section>
            </>
          )}
        </main>
      </div>
    </SettingsLayout>
  )
}
