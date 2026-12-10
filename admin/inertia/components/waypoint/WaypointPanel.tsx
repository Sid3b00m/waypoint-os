import { Link } from '@inertiajs/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { useState } from 'react'
import {
  IconAlertTriangle,
  IconAntenna,
  IconBooks,
  IconCheck,
  IconCircleDashed,
  IconCpu,
  IconExternalLink,
  IconLoader2,
  IconPower,
  IconTerminal2,
  IconRadio,
  IconRocket,
  IconSettings,
  IconUpload,
  IconX,
} from '@tabler/icons-react'
import classNames from 'classnames'
import { getServiceLink } from '~/lib/navigation'
import type { WaypointOverview } from '../../../types/waypoint'
import { HotspotCard, sendHotspotRequest } from './Hotspot'

export const WAYPOINT_OVERVIEW_KEY = ['waypoint', 'overview']

export function useWaypointOverview(initial: WaypointOverview | null) {
  return useQuery<WaypointOverview | null>({
    queryKey: WAYPOINT_OVERVIEW_KEY,
    queryFn: async () => (await axios.get<WaypointOverview>('/api/waypoint/overview')).data,
    initialData: initial ?? undefined,
    refetchInterval: 10_000,
  })
}

function Card({
  title,
  icon,
  children,
  footer,
  testId,
}: {
  title: string
  icon: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
  testId: string
}) {
  return (
    <section
      data-testid={testId}
      className="rounded-lg border-2 border-desert-green bg-surface-primary shadow-sm flex flex-col"
    >
      <header className="flex items-center gap-2 bg-desert-green text-white px-4 py-2 rounded-t-md">
        {icon}
        <h2 className="text-xl font-bold">{title}</h2>
      </header>
      <div className="p-4 flex-1 text-text-primary">{children}</div>
      {footer && <div className="px-4 pb-4 flex flex-wrap gap-2">{footer}</div>}
    </section>
  )
}

function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'muted' | 'info'; children: React.ReactNode }) {
  const cls = {
    ok: 'bg-green-100 text-green-900 border-green-300',
    warn: 'bg-amber-100 text-amber-900 border-amber-300',
    bad: 'bg-red-100 text-red-900 border-red-300',
    muted: 'bg-gray-100 text-gray-700 border-gray-300',
    info: 'bg-blue-100 text-blue-900 border-blue-300',
  }[tone]
  return <span className={classNames('inline-flex items-center rounded border px-2 py-0.5 text-xs font-semibold', cls)}>{children}</span>
}

function Btn({ href, external, onClick, children, variant = 'primary', disabled }: {
  href?: string
  external?: boolean
  onClick?: () => void
  children: React.ReactNode
  variant?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
}) {
  const cls = classNames(
    'inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-sm font-semibold transition-colors',
    variant === 'primary' && 'bg-desert-green text-white hover:brightness-110',
    variant === 'secondary' && 'border border-desert-green text-desert-green hover:bg-desert-green hover:text-white',
    variant === 'danger' && 'bg-desert-red text-white hover:brightness-110',
    disabled && 'opacity-50 pointer-events-none'
  )
  if (href && external) return <a className={cls} href={href} target="_blank" rel="noopener noreferrer">{children}</a>
  if (href) return <Link className={cls} href={href}>{children}</Link>
  return <button type="button" className={cls} onClick={onClick} disabled={disabled}>{children}</button>
}

const COMPUTE_LABEL: Record<string, string> = { cuda: 'CUDA', rocm: 'ROCm', vulkan: 'Vulkan', cpu: 'CPU only' }

function fmtBytes(n: number | null) {
  if (!n) return ''
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`
}

// ------------------------------------------------------------------------------------- library
function LibraryCard({ lib }: { lib: WaypointOverview['library'] }) {
  const booksUrl = lib.books.installed && (lib.books.ui_location || lib.books.custom_url)
    ? getServiceLink(lib.books.ui_location || '', lib.books.custom_url)
    : null
  const count = lib.imported || lib.downloaded || lib.tierCount || 0
  const stateBadge = {
    ready: <Badge tone="ok">In your Books app</Badge>,
    importing: <Badge tone="info">Importing into Books</Badge>,
    downloading: <Badge tone="info">Downloading</Badge>,
    'not-started': <Badge tone="muted">Downloads at first boot</Badge>,
  }[lib.state]
  return (
    <Card
      testId="tile-library"
      title="Survival Library"
      icon={<IconBooks size={24} />}
      footer={
        <>
          {booksUrl ? (
            <Btn href={booksUrl} external><IconExternalLink size={16} /> Open Books</Btn>
          ) : (
            <Btn disabled><IconBooks size={16} /> Books app installing…</Btn>
          )}
          <Btn href="/library" variant="secondary"><IconUpload size={16} /> Add Your Books</Btn>
        </>
      }
    >
      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-4xl font-bold">{count}</span>
        <span className="text-lg">free books</span>
        {stateBadge}
      </div>
      <p className="text-sm text-text-secondary mt-1">
        {lib.tier === 'full' ? 'Full' : 'Essentials'} tier
        {lib.tierBytes ? ` · ${fmtBytes(lib.tierBytes)}` : ''}
        {lib.categories ? ` · ${lib.categories} topics` : ''}
        {lib.fullCount && lib.tier !== 'full' ? ` · ${lib.fullCount} with the Full tier` : ''}
        {lib.specVersion ? ` · spec ${lib.specVersion}` : ''}
      </p>
      {lib.state !== 'not-started' && lib.downloaded > 0 && (
        <p className="text-sm mt-1">
          {lib.imported} of {lib.downloaded} imported{lib.failed ? `, ${lib.failed} failed downloads (retrying)` : ''}
        </p>
      )}
      <ul className="mt-3 space-y-1 text-sm">
        {lib.collections.slice(0, 6).map((c) => (
          <li key={c.id} className="flex justify-between gap-2 border-b border-border-subtle pb-0.5">
            <span>{c.label}</span>
            <span className="font-semibold">{c.count}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm mt-3">
        Your own PDFs and EPUBs go in through <Link href="/library" className="underline font-semibold">Add Your Books</Link>
        {lib.uploadsPending ? ` (${lib.uploadsPending} waiting to import)` : ''}.
      </p>
    </Card>
  )
}

// ------------------------------------------------------------------------------------ hardware
function HardwareCard({ hw }: { hw: WaypointOverview['hardware'] }) {
  const g = hw.gpu
  const tone = g.compute === 'cpu' ? 'muted' : 'ok'
  return (
    <Card
      testId="tile-hardware"
      title="Hardware"
      icon={<IconCpu size={24} />}
      footer={<Btn href="/settings/ai-hardware" variant="secondary"><IconCpu size={16} /> AI hardware &amp; setup</Btn>}
    >
      {!hw.available ? (
        <p className="text-text-secondary">Hardware detection hasn&apos;t reported yet (runs at every boot).</p>
      ) : (
        <>
          <h3 className="text-sm font-semibold uppercase text-text-secondary">GPU</h3>
          <p className="text-lg font-bold">{g.name}</p>
          <div className="flex flex-wrap gap-2 mt-1">
            <Badge tone={tone}>AI on {COMPUTE_LABEL[g.ollamaVariant] || g.ollamaVariant}</Badge>
            {g.family && <Badge tone="info">{g.family}{g.generation && g.generation !== '-' ? ` · ${g.generation}` : ''}</Badge>}
            {g.vramGb ? <Badge tone="muted">{g.vramGb} GB VRAM</Badge> : null}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm mt-2">
            <dt className="text-text-secondary">Driver</dt>
            <dd>
              {g.driverPackage || 'in-kernel'}
              {g.driverLoaded === true && <> · <span className="text-green-700 font-semibold">loaded{g.driverVersion ? ` (${g.driverVersion})` : ''}</span></>}
              {g.driverLoaded === false && g.compute !== 'cpu' && <> · <span className="text-amber-700 font-semibold">not loaded yet</span></>}
            </dd>
            <dt className="text-text-secondary">Ollama</dt>
            <dd>{g.ollamaImage || 'ollama'} ({g.ollamaVariant})</dd>
            <dt className="text-text-secondary">AI model</dt>
            <dd>{g.defaultModel || '—'}</dd>
            {g.others.length > 0 && (
              <>
                <dt className="text-text-secondary">Also found</dt>
                <dd>{g.others.map((o) => `${o.name} (${o.compute})`).join(', ')}</dd>
              </>
            )}
          </dl>
          {g.notes.map((n) =>
            n.severity === 'info' ? (
              <p key={n.text} className="text-sm text-text-secondary mt-1" data-testid="gpu-note-info">{n.text}</p>
            ) : (
              <p key={n.text} className={`text-sm mt-1 flex gap-1 ${n.severity === 'error' ? 'text-red-800' : 'text-amber-800'}`} data-testid={n.severity === 'error' ? 'gpu-note-error' : 'gpu-note-warn'}>
                <IconAlertTriangle size={16} className="shrink-0" />{n.text}
              </p>
            )
          )}
          <h3 className="text-sm font-semibold uppercase text-text-secondary mt-4">SDR receivers</h3>
          {hw.sdr.count === 0 ? (
            <p className="text-sm">None plugged in. RTL-SDR, HackRF, Airspy, SDRplay, LimeSDR, PlutoSDR, USRP and bladeRF are detected on plug-in.</p>
          ) : (
            <>
              <ul className="text-sm list-disc ml-5">
                {hw.sdr.devices.map((d, i) => (
                  <li key={i}><span className="font-semibold">{d.device}</span> <span className="text-text-secondary">USB {d.usb}{d.serial ? ` · s/n ${d.serial}` : ''}</span></li>
                ))}
              </ul>
              {hw.sdr.krakensdr && <p className="text-sm">KrakenSDR array detected.</p>}
              {hw.sdr.needsOnlineInstall.length > 0 && (
                <p className="text-sm text-amber-800">Needs an online driver install: {hw.sdr.needsOnlineInstall.join(', ')}</p>
              )}
              <a className="text-sm underline font-semibold" href={`http://${window.location.hostname}:8073`} target="_blank" rel="noopener noreferrer">
                Open OpenWebRX+ receiver
              </a>
            </>
          )}
        </>
      )}
    </Card>
  )
}

// --------------------------------------------------------------------------------------- radio
const PHASE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' | 'info' }> = {
  running: { label: 'On the air (AI waits for DTMF *11)', tone: 'ok' },
  starting: { label: 'Starting', tone: 'info' },
  'building-image': { label: 'Installing (first start)', tone: 'info' },
  'loading-image': { label: 'Installing', tone: 'info' },
  'downloading-models': { label: 'Downloading speech models', tone: 'info' },
  'copying-models': { label: 'Copying speech models', tone: 'info' },
  error: { label: 'Error', tone: 'bad' },
  stopped: { label: 'Off', tone: 'muted' },
}

export function DtmfCheatSheet({ dtmf, pinSet }: { dtmf: WaypointOverview['radio']['dtmf']; pinSet: boolean }) {
  return (
    <div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {dtmf.map((c) => (
          <div key={c.code} className="flex gap-2 items-center">
            <code className="font-mono font-bold bg-surface-secondary border border-border-subtle rounded px-1.5 min-w-[3.2rem] text-center">{c.code}</code>
            <span>{c.label}</span>
          </div>
        ))}
      </div>
      <p className="text-xs text-text-secondary mt-1">
        {pinSet ? 'Send your PIN first, e.g. 4821*11.' : 'No PIN set: anyone on frequency can send these. Set one in Radio settings.'}
      </p>
    </div>
  )
}

export function LicenseNotice({ text }: { text: string }) {
  return (
    <div className="mt-3 rounded border border-amber-400 bg-amber-50 text-amber-950 p-2 text-sm flex gap-2" data-testid="radio-license-notice">
      <IconAlertTriangle size={18} className="shrink-0 mt-0.5" />
      <p><span className="font-bold">License required. </span>{text}</p>
    </div>
  )
}

function RadioCard({ radio }: { radio: WaypointOverview['radio'] }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const p = PHASE[radio.phase] || { label: radio.phase, tone: 'info' as const }
  const toggle = async (on: boolean) => {
    setBusy(true)
    setMsg(null)
    try {
      const { data } = await axios.post(on ? '/api/radio/enable' : '/api/radio/disable')
      setMsg(data.message)
    } catch (e: any) {
      setMsg(e?.response?.data?.message || 'Request failed')
    } finally {
      setBusy(false)
      qc.invalidateQueries({ queryKey: WAYPOINT_OVERVIEW_KEY })
    }
  }
  return (
    <Card
      testId="tile-radio"
      title="Radio AI Gateway"
      icon={<IconRadio size={24} />}
      footer={
        <>
          {radio.enabled ? (
            <Btn variant="danger" onClick={() => toggle(false)} disabled={busy}><IconX size={16} /> Disable</Btn>
          ) : (
            <Btn onClick={() => toggle(true)} disabled={busy || !radio.saved || radio.enableBlockers.length > 0}>
              <IconAntenna size={16} /> Enable
            </Btn>
          )}
          <Btn href="/settings/radio" variant="secondary"><IconSettings size={16} /> Radio settings</Btn>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={p.tone}>{p.label}</Badge>
        <Badge tone="info">{radio.profile === 'ham' ? 'Ham · Part 97' : 'Business · Part 90'}</Badge>
        {radio.callsign && <Badge tone="muted">{radio.callsign}</Badge>}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm mt-2">
        <dt className="text-text-secondary">Hardware</dt>
        <dd>{radio.hardwareLabel}</dd>
        <dt className="text-text-secondary">Station ID</dt>
        <dd>every {radio.idIntervalMin} min (limit {radio.maxIdMinutes}) and at the end of each exchange</dd>
      </dl>
      {!radio.saved && <p className="text-sm mt-2">Not set up yet. Open <Link href="/settings/radio" className="underline font-semibold">Radio settings</Link> to enter your call sign and radio.</p>}
      {radio.saved && !radio.enabled && radio.enableBlockers.length > 0 && (
        <p className="text-sm mt-2 text-amber-800">Before enabling: {radio.enableBlockers.join(' ')}</p>
      )}
      {radio.error && <p className="text-sm mt-2 text-red-800">{radio.error}</p>}
      {radio.detail && radio.phase !== 'running' && radio.phase !== 'stopped' && <p className="text-sm mt-1">{radio.detail}</p>}
      {msg && <p className="text-sm mt-2 font-semibold">{msg}</p>}
      <h3 className="text-sm font-semibold uppercase text-text-secondary mt-3 mb-1">DTMF control</h3>
      <DtmfCheatSheet dtmf={radio.dtmf} pinSet={radio.pinSet} />
      <LicenseNotice text={radio.notice} />
    </Card>
  )
}

// ---------------------------------------------------------------------------------- first boot
function StepIcon({ state }: { state: string }) {
  if (state === 'done' || state === 'skipped') return <IconCheck size={16} className="text-green-700" />
  if (state === 'failed' || state === 'retry') return <IconX size={16} className="text-red-700" />
  if (state === 'running' || state === 'downloading' || state === 'rebooting') return <IconLoader2 size={16} className="text-blue-700 animate-spin" />
  return <IconCircleDashed size={16} className="text-text-muted" />
}

function FirstBootCard({ fb }: { fb: WaypointOverview['firstBoot'] }) {
  const pct = fb.total ? Math.round((fb.done / fb.total) * 100) : 0
  return (
    <Card
      testId="tile-firstboot"
      title="First-boot setup"
      icon={<IconRocket size={24} />}
      footer={
        <Btn href={`http://${window.location.hostname}:8099`} external variant="secondary">
          <IconExternalLink size={16} /> Detailed setup log
        </Btn>
      }
    >
      {!fb.available ? (
        <p className="text-text-secondary">No first-boot status on this machine.</p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <div className="h-3 flex-1 bg-surface-secondary border border-border-subtle rounded">
              <div className="h-full bg-desert-green rounded" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-sm font-semibold">{fb.done}/{fb.total}</span>
            {fb.complete ? <Badge tone="ok">Complete</Badge> : <Badge tone="info">In progress</Badge>}
          </div>
          {fb.online === false && <p className="text-sm text-amber-800 mt-1">Offline: downloads resume when the internet is back, or plug in a NOMAD-DATA USB drive.</p>}
          <ul className="mt-2 space-y-1 text-sm">
            {fb.steps.map((s) => (
              <li key={s.key} className="flex items-start gap-2">
                <span className="mt-0.5"><StepIcon state={s.state} /></span>
                <span className="font-semibold min-w-[11rem]">{s.label}</span>
                <span className="text-text-secondary truncate" title={s.detail}>{s.detail || s.state}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  )
}

function AdminCard() {
  return (
    <Card
      testId="tile-admin"
      title="Admin & Power"
      icon={<IconPower size={24} />}
      footer={
        <>
          <Btn href="/settings/admin"><IconPower size={16} /> Reboot / Shut down</Btn>
          <Btn href="/settings/admin" variant="secondary"><IconTerminal2 size={16} /> Terminal</Btn>
        </>
      }
    >
      <p className="text-sm">Restart or shut down this machine, or open a terminal on it from your browser. Needs the admin password.</p>
    </Card>
  )
}

function HotspotTile({ hs }: { hs: WaypointOverview['hotspot'] }) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const toggle = async (on: boolean) => {
    setBusy(true)
    setMsg(on ? 'Turning the hotspot on…' : 'Turning the hotspot off…')
    const r = await sendHotspotRequest({ enabled: on })
    setMsg(r.ok ? (on ? 'Hotspot is on.' : 'Hotspot is off.') : r.message)
    setBusy(false)
    qc.invalidateQueries({ queryKey: WAYPOINT_OVERVIEW_KEY })
  }
  return <HotspotCard hs={hs} onToggle={toggle} busy={busy} msg={msg} />
}

export default function WaypointPanel({ initial }: { initial: WaypointOverview | null }) {
  const { data } = useWaypointOverview(initial)
  if (!data) return null
  return (
    <div className="px-4 pt-4" data-testid="waypoint-panel">
      <div className="flex flex-wrap items-baseline gap-x-3 mb-3">
        <h2 className="text-2xl font-bold text-desert-green">{data.brand.name}</h2>
        <p className="text-text-secondary">{data.brand.tagline}{data.brand.isoVersion ? ` · build ${data.brand.isoVersion}` : ''}</p>
        {!data.hostAvailable && <Badge tone="warn">host data not mounted: not running on a Waypoint OS install</Badge>}
      </div>
      {data.ai?.hardwareChanged && (
        <div className="mb-4 rounded-lg border-2 border-amber-500 bg-amber-50 text-amber-950 p-4 flex flex-wrap items-center gap-3" role="alert" data-testid="ai-banner">
          <IconAlertTriangle size={26} className="shrink-0" />
          <div className="flex-1 min-w-[16rem]">
            <p className="font-bold">New hardware detected — set up AI</p>
            <p className="text-sm">{data.ai.reason || 'The graphics hardware changed since AI was set up.'} The AI may be running on the CPU until you do.</p>
          </div>
          <Btn href="/settings/ai-hardware"><IconCpu size={16} /> Set up AI</Btn>
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <LibraryCard lib={data.library} />
        <HardwareCard hw={data.hardware} />
        <RadioCard radio={data.radio} />
        {data.hotspot && <HotspotTile hs={data.hotspot} />}
        <AdminCard />
        <FirstBootCard fb={data.firstBoot} />
      </div>
      <h2 className="text-xl font-bold text-desert-green mt-6 -mb-2">Apps &amp; tools</h2>
    </div>
  )
}
