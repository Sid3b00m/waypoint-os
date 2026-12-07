import { Head } from '@inertiajs/react'
import { IconAlertTriangle, IconBatteryCharging, IconCircleCheck, IconCircleX, IconInfoCircle } from '@tabler/icons-react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import SettingsLayout from '~/layouts/SettingsLayout'

type Source = { name: string; kind: 'battery' | 'mains' | 'other'; online: boolean | null; percent: number | null; status: string | null; watts: number | null; minutesLeft: number | null; minutesToFull: number | null }
type Power = { available: boolean; sources: Source[]; onBattery: boolean; level: 'ok' | 'warn' | 'problem' | 'info'; headline: string }

const LEVEL = {
  ok: { Icon: IconCircleCheck, color: 'text-desert-green' },
  warn: { Icon: IconAlertTriangle, color: 'text-amber-600' },
  problem: { Icon: IconCircleX, color: 'text-red-700' },
  info: { Icon: IconInfoCircle, color: 'text-text-muted' },
} as const

const fmt = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`)

export default function PowerPage({ power }: { power: Power }) {
  const [p, setP] = useState<Power>(power)
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        setP((await axios.get('/api/waypoint/power')).data)
      } catch {}
    }, 15000)
    return () => clearInterval(t)
  }, [])
  const { Icon, color } = LEVEL[p.level]
  return (
    <SettingsLayout>
      <Head title="Power" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 lg:px-12 py-6 lg:py-8 max-w-3xl">
          <h1 className="text-4xl font-semibold mb-4 flex items-center gap-2">
            <IconBatteryCharging className="size-9" /> Power
          </h1>
          <p className={`text-lg mb-6 flex items-center gap-2 ${color}`} data-testid="power-headline" aria-live="polite">
            <Icon className="size-6 shrink-0" /> {p.headline}
          </p>
          {!p.available ? (
            <p className="text-text-muted text-sm">
              This device does not report battery or power information (common on desktops and servers). If it runs from a UPS, the UPS needs to
              be connected by USB and set up on the host to show here.
            </p>
          ) : (
            <ul className="space-y-3">
              {p.sources.map((s) => (
                <li key={s.name} className="rounded border border-border-default p-4">
                  <div className="font-semibold">{s.kind === 'battery' ? 'Battery' : s.kind === 'mains' ? 'Wall power' : 'Other'} <span className="text-xs text-text-muted font-normal">({s.name})</span></div>
                  {s.kind === 'battery' && s.percent !== null && (
                    <div className="mt-2" aria-label={`Battery ${s.percent} percent`}>
                      <div className="h-3 w-full rounded bg-gray-200">
                        <div className={`h-3 rounded ${s.percent <= 10 ? 'bg-red-600' : s.percent <= 30 ? 'bg-amber-500' : 'bg-green-600'}`} style={{ width: `${s.percent}%` }} />
                      </div>
                      <div className="text-sm mt-1">{s.percent}%{s.status ? ` · ${s.status}` : ''}</div>
                    </div>
                  )}
                  {s.kind === 'mains' && <div className="text-sm mt-1">{s.online ? 'Connected' : 'Not connected'}</div>}
                  <div className="text-sm text-text-muted mt-1 space-x-3">
                    {s.watts !== null && <span>Drawing about {s.watts} W</span>}
                    {s.minutesLeft !== null && <span>About {fmt(s.minutesLeft)} left</span>}
                    {s.minutesToFull !== null && <span>About {fmt(s.minutesToFull)} to full</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-text-muted mt-6">Runtime is an estimate from the current draw and changes as the load changes. Updates every 15 seconds.</p>
        </main>
      </div>
    </SettingsLayout>
  )
}
