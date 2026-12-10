import { Link } from '@inertiajs/react'
import axios from 'axios'
import { useState } from 'react'
import { IconEye, IconEyeOff, IconSettings, IconWifi, IconWifiOff } from '@tabler/icons-react'
import classNames from 'classnames'
import type { HotspotStatus } from '../../../types/waypoint'

export const HOTSPOT_PHASE: Record<string, { label: string; cls: string }> = {
  on: { label: 'Broadcasting', cls: 'bg-green-100 text-green-900 border-green-300' },
  starting: { label: 'Starting', cls: 'bg-blue-100 text-blue-900 border-blue-300' },
  off: { label: 'Off', cls: 'bg-gray-100 text-gray-700 border-gray-300' },
  'no-card': { label: 'No Wi-Fi card', cls: 'bg-gray-100 text-gray-700 border-gray-300' },
  unknown: { label: 'Waiting for host', cls: 'bg-amber-100 text-amber-900 border-amber-300' },
}

export function PhaseBadge({ phase }: { phase: string }) {
  const p = HOTSPOT_PHASE[phase] || HOTSPOT_PHASE.unknown
  return <span className={classNames('inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold', p.cls)} data-testid="hotspot-phase">{p.label}</span>
}

/** Fetches the password only when the user asks (same-origin, no-store endpoint). */
export function PasswordReveal({ className }: { className?: string }) {
  const [pw, setPw] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const toggle = async () => {
    if (pw !== null) return setPw(null)
    try {
      const { data } = await axios.get('/api/hotspot/credentials')
      setPw(data.password || '(not set yet)')
      setErr(null)
    } catch (e: any) {
      setErr(e?.response?.data?.message || 'Could not load the password')
    }
  }
  return (
    <span className={classNames('inline-flex items-center gap-2', className)}>
      <code className="font-mono text-base bg-surface-secondary border border-border-subtle rounded px-2 py-0.5" data-testid="hotspot-password">
        {pw ?? '••••••••••••'}
      </code>
      <button type="button" onClick={toggle} className="inline-flex items-center gap-1 text-sm font-semibold text-desert-green underline">
        {pw !== null ? <><IconEyeOff size={16} /> Hide</> : <><IconEye size={16} /> Show</>}
      </button>
      {err && <span className="text-xs text-red-700">{err}</span>}
    </span>
  )
}

export function fmtDuration(s: number | null) {
  if (s == null) return ''
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)} min`
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
}

export function ClientsTable({ clients }: { clients: HotspotStatus['clients'] }) {
  if (!clients.length) return <p className="text-sm text-text-secondary" data-testid="hotspot-clients-empty">No devices connected.</p>
  return (
    <table className="w-full text-sm" data-testid="hotspot-clients">
      <thead>
        <tr className="text-left text-text-secondary">
          <th className="py-1 pr-2">Device</th><th className="pr-2">IP address</th><th className="pr-2">Signal</th><th>Connected</th>
        </tr>
      </thead>
      <tbody>
        {clients.map((c) => (
          <tr key={c.mac} className="border-t border-border-subtle">
            <td className="py-1 pr-2"><span className="font-semibold">{c.hostname || 'Unnamed device'}</span> <span className="text-xs text-text-secondary font-mono">{c.mac}</span></td>
            <td className="pr-2 font-mono">{c.ip || '…'}</td>
            <td className="pr-2">{c.signal_dbm != null ? `${c.signal_dbm} dBm` : ''}</td>
            <td>{fmtDuration(c.connected_s)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Home-screen tile. */
export function HotspotCard({ hs, onToggle, busy, msg }: { hs: HotspotStatus; onToggle: (on: boolean) => void; busy: boolean; msg: string | null }) {
  return (
    <section data-testid="tile-hotspot" className="rounded-lg border-2 border-desert-green bg-surface-primary shadow-sm flex flex-col">
      <header className="flex items-center gap-2 bg-desert-green text-white px-4 py-2 rounded-t-md">
        {hs.card ? <IconWifi size={24} /> : <IconWifiOff size={24} />}
        <h2 className="text-xl font-bold">Wi-Fi Hotspot</h2>
      </header>
      <div className="p-4 flex-1 text-text-primary">
        <div className="flex flex-wrap items-center gap-2">
          <PhaseBadge phase={hs.phase} />
          {hs.card && <span className="text-xs text-text-secondary">{hs.card.iface} · {hs.card.driver}</span>}
        </div>
        {!hs.card ? (
          <p className="text-sm mt-2">
            No Wi-Fi card that can host a hotspot was found. Add a Wi-Fi card or a USB adapter that supports access-point (AP) mode and reboot. Wired networking is not affected.
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm mt-2">
              <dt className="text-text-secondary">Network</dt>
              <dd className="font-semibold" data-testid="hotspot-ssid">{hs.ssid || '…'}</dd>
              <dt className="text-text-secondary">Password</dt>
              <dd><PasswordReveal /></dd>
              <dt className="text-text-secondary">Open</dt>
              <dd>{hs.captive ? 'Pops up by itself when a device joins' : hs.dashboardUrl} <span className="text-text-secondary">or {hs.friendlyUrl}</span></dd>
              <dt className="text-text-secondary">Devices</dt>
              <dd data-testid="hotspot-client-count">{hs.active ? `${hs.clients.length} connected` : '—'}</dd>
            </dl>
            {hs.hardBlocked && <p className="text-sm mt-2 text-red-800">Wi-Fi is switched off by a hardware switch or BIOS setting.</p>}
            {hs.error && <p className="text-sm mt-2 text-red-800">{hs.error}</p>}
          </>
        )}
        {msg && <p className="text-sm mt-2 font-semibold">{msg}</p>}
      </div>
      <div className="px-4 pb-4 flex flex-wrap gap-2">
        {hs.card && (hs.enabled ? (
          <button type="button" onClick={() => onToggle(false)} disabled={busy} className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-semibold bg-desert-red text-white disabled:opacity-50">
            <IconWifiOff size={16} /> Turn off
          </button>
        ) : (
          <button type="button" onClick={() => onToggle(true)} disabled={busy} className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-semibold bg-desert-green text-white disabled:opacity-50">
            <IconWifi size={16} /> Turn on
          </button>
        ))}
        <Link href="/settings/hotspot" className="inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-semibold border border-desert-green text-desert-green hover:bg-desert-green hover:text-white">
          <IconSettings size={16} /> Hotspot settings
        </Link>
      </div>
    </section>
  )
}

/** POST a change, then poll /api/hotspot until the host reports the request as applied. */
export async function sendHotspotRequest(body: Record<string, unknown>): Promise<{ ok: boolean; message: string; status?: HotspotStatus; errors?: Record<string, string> }> {
  let id: string
  try {
    const { data } = await axios.post('/api/hotspot/request', body)
    id = data.requestId
  } catch (e: any) {
    return { ok: false, message: e?.response?.data?.message || 'Request failed', errors: e?.response?.data?.errors }
  }
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1500))
    try {
      const { data } = await axios.get<HotspotStatus>('/api/hotspot')
      if (data.lastRequest?.id === id) {
        return data.lastRequest.ok
          ? { ok: true, message: 'Done.', status: data }
          : { ok: false, message: data.lastRequest.error || 'The host refused the change.', status: data, errors: data.lastRequest.errors }
      }
    } catch {}
  }
  return { ok: false, message: 'The host has not answered yet. Check again in a minute.' }
}
