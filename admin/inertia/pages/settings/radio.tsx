import { Head } from '@inertiajs/react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import { IconAntenna, IconDeviceFloppy, IconX } from '@tabler/icons-react'
import classNames from 'classnames'
import SettingsLayout from '~/layouts/SettingsLayout'
import { DtmfCheatSheet, LicenseNotice } from '~/components/waypoint/WaypointPanel'
import type { RadioSettings, RadioStatus } from '../../../types/waypoint'

type Preset = { id: string; label: string; ptt: string; cos: string; port: string | null }
type Profile = { id: 'ham' | 'business'; label: string; file: string; maxIdMinutes: number; notice: string }
type Props = {
  radio: {
    settings: RadioSettings
    saved: boolean
    status: RadioStatus
    presets: Preset[]
    profiles: Record<'ham' | 'business', Profile>
    dtmf: RadioStatus['dtmf']
    yaml: string
  }
}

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

const input = 'w-full rounded border border-border-default bg-surface-primary px-2 py-1.5 text-text-primary'

export default function RadioSettingsPage({ radio }: Props) {
  const [s, setS] = useState<RadioSettings & { licensed_text?: string }>({
    ...radio.settings,
    licensed_text: radio.settings.licensed_mhz.join(', '),
  })
  const [status, setStatus] = useState<RadioStatus>(radio.status)
  const [saved, setSaved] = useState(radio.saved)
  const [yaml, setYaml] = useState(radio.yaml)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const profile = radio.profiles[s.profile]
  const preset = radio.presets.find((p) => p.id === s.hardware)

  const refresh = async () => {
    try {
      const { data } = await axios.get('/api/radio')
      setStatus(data.status)
    } catch {}
  }
  useEffect(() => {
    const t = setInterval(refresh, 5000)
    return () => clearInterval(t)
  }, [])

  const set = <K extends keyof RadioSettings>(k: K, v: RadioSettings[K]) => setS((p) => ({ ...p, [k]: v }))

  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const { licensed_text, ...rest } = s
      const { data } = await axios.put('/api/radio/config', { ...rest, licensed_mhz: licensed_text || '' })
      setErrors({})
      setSaved(true)
      setYaml(data.yaml)
      setMsg({ tone: 'ok', text: data.message })
      await refresh()
    } catch (e: any) {
      setErrors(e?.response?.data?.errors || {})
      setMsg({ tone: 'bad', text: e?.response?.data?.message || 'Save failed' })
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (on: boolean) => {
    setBusy(true)
    setMsg(null)
    try {
      const { data } = await axios.post(on ? '/api/radio/enable' : '/api/radio/disable')
      setMsg({ tone: 'ok', text: data.message })
    } catch (e: any) {
      setMsg({ tone: 'bad', text: e?.response?.data?.message || 'Request failed' })
    } finally {
      setBusy(false)
      refresh()
    }
  }

  return (
    <SettingsLayout>
      <Head title="Radio AI Gateway | Waypoint OS" />
      <div className="xl:pl-72 w-full">
        <main className="px-6 md:px-12 py-6 max-w-5xl">
          <h1 className="text-4xl font-semibold">Radio AI Gateway</h1>
          <p className="text-text-secondary mt-1">
            Ask the local AI questions over a two-way radio. The AI is off at start; the control operator turns it on and off with DTMF.
          </p>
          <LicenseNotice text={profile.notice} />

          <section className="mt-4 rounded border border-border-default bg-surface-primary p-4 flex flex-wrap items-center gap-3" data-testid="radio-status">
            <span className="font-semibold">Status:</span>
            <span className={classNames('rounded px-2 py-0.5 text-sm font-semibold border',
              status.phase === 'running' ? 'bg-green-100 text-green-900 border-green-300' :
              status.phase === 'error' ? 'bg-red-100 text-red-900 border-red-300' :
              status.phase === 'stopped' ? 'bg-gray-100 text-gray-700 border-gray-300' : 'bg-blue-100 text-blue-900 border-blue-300')}>
              {status.phase}{status.enabled ? ' · enabled' : ' · disabled'}
            </span>
            {status.enabled ? (
              <button type="button" disabled={busy} onClick={() => toggle(false)} className="inline-flex items-center gap-1 rounded bg-desert-red text-white px-3 py-1.5 text-sm font-semibold disabled:opacity-50">
                <IconX size={16} /> Disable gateway
              </button>
            ) : (
              <button type="button" disabled={busy || !saved || status.enableBlockers.length > 0} onClick={() => toggle(true)} className="inline-flex items-center gap-1 rounded bg-desert-green text-white px-3 py-1.5 text-sm font-semibold disabled:opacity-50">
                <IconAntenna size={16} /> Enable gateway
              </button>
            )}
            {!status.hostControl && <span className="text-sm text-amber-800">Host control not available (not a Waypoint OS install).</span>}
            {status.error && <p className="w-full text-sm text-red-800">{status.error}</p>}
            {status.detail && status.phase !== 'running' && <p className="w-full text-sm">{status.detail}</p>}
            {saved && !status.enabled && status.enableBlockers.length > 0 && (
              <ul className="w-full text-sm text-amber-800 list-disc ml-5">{status.enableBlockers.map((b) => <li key={b}>{b}</li>)}</ul>
            )}
            {status.warnings.length > 0 && (
              <ul className="w-full text-sm text-text-secondary list-disc ml-5">{status.warnings.map((b) => <li key={b}>{b}</li>)}</ul>
            )}
            {status.devices.length > 0 && <p className="w-full text-xs text-text-secondary">Devices passed to the container: {status.devices.join(', ')}</p>}
            {status.logTail.length > 0 && (
              <pre className="w-full text-xs bg-surface-secondary border border-border-subtle p-2 overflow-auto max-h-40">{status.logTail.join('\n')}</pre>
            )}
          </section>

          {msg && <p className={classNames('mt-3 text-sm font-semibold', msg.tone === 'ok' ? 'text-green-800' : 'text-red-800')}>{msg.text}</p>}
          {errors._ && <p className="mt-2 text-sm text-red-800">{errors._}</p>}

          <section className="mt-6 grid md:grid-cols-2 gap-4">
            <Field label="License / profile" error={errors.profile}>
              <select className={input} value={s.profile} onChange={(e) => {
                const p = e.target.value as 'ham' | 'business'
                setS((prev) => ({ ...prev, profile: p, id_interval_min: radio.profiles[p].maxIdMinutes }))
              }}>
                {Object.values(radio.profiles).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </Field>
            <Field label="Radio hardware preset" error={errors.hardware} hint={preset ? `PTT: ${preset.ptt} · squelch: ${preset.cos}${preset.port ? ` · ${preset.port}` : ''}` : undefined}>
              <select className={input} value={s.hardware} onChange={(e) => set('hardware', e.target.value as any)}>
                {radio.presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </Field>
            <Field label={s.profile === 'ham' ? 'Station call sign' : 'License call sign'} error={errors.callsign} hint="Spoken in every station ID.">
              <input className={input} value={s.callsign} onChange={(e) => set('callsign', e.target.value.toUpperCase())} placeholder={s.profile === 'ham' ? 'KF0ABC' : 'WQAB123'} />
            </Field>
            {s.profile === 'ham' ? (
              <Field label="Control operator call sign" error={errors.control_operator} hint="The licensed operator responsible for the station (47 CFR 97.109).">
                <input className={input} value={s.control_operator} onChange={(e) => set('control_operator', e.target.value.toUpperCase())} placeholder="KF0ABC" />
              </Field>
            ) : (
              <Field label="Company name (as licensed)" error={errors.company_name}>
                <input className={input} value={s.company_name} onChange={(e) => set('company_name', e.target.value)} />
              </Field>
            )}
            <Field label="DTMF PIN" error={errors.dtmf_pin} hint="3 to 8 digits sent before each command, e.g. 4821*11.">
              <input className={input} inputMode="numeric" value={s.dtmf_pin} onChange={(e) => set('dtmf_pin', e.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label={`Station ID interval (minutes, max ${profile.maxIdMinutes})`} error={errors.id_interval_min} hint="Also IDs at the end of each exchange.">
              <input className={input} type="number" min={2} max={profile.maxIdMinutes} value={s.id_interval_min} onChange={(e) => set('id_interval_min', Number(e.target.value))} />
            </Field>
            <Field label="ID mode" error={errors.id_mode}>
              <select className={input} value={s.id_mode} onChange={(e) => set('id_mode', e.target.value as any)}>
                <option value="voice">Voice</option>
                <option value="cw">CW (Morse)</option>
                <option value="both">Voice + CW</option>
              </select>
            </Field>
            <Field label="Operating frequency (MHz, optional)" error={errors.frequency_mhz}>
              <input className={input} value={s.frequency_mhz ?? ''} onChange={(e) => set('frequency_mhz', (e.target.value === '' ? null : (e.target.value as any)))} placeholder={s.profile === 'ham' ? '146.520' : '462.1250'} />
            </Field>
            {s.profile === 'business' && (
              <Field label="Licensed frequencies (MHz)" error={errors.licensed_mhz} hint="Exactly as on your FCC license, comma separated.">
                <input className={input} value={s.licensed_text ?? ''} onChange={(e) => setS((p) => ({ ...p, licensed_text: e.target.value }))} placeholder="451.1250, 456.1250" />
              </Field>
            )}
            <Field label="Assistant name" error={errors.assistant_name}>
              <input className={input} value={s.assistant_name} onChange={(e) => set('assistant_name', e.target.value)} />
            </Field>
            <Field label="Ollama URL" error={errors.llm_url} hint="Default: the Ollama on this Waypoint box.">
              <input className={input} value={s.llm_url} onChange={(e) => set('llm_url', e.target.value)} />
            </Field>
            <Field label="AI model" error={errors.llm_model}>
              <input className={input} value={s.llm_model} onChange={(e) => set('llm_model', e.target.value)} />
            </Field>
            <Field label="Sound card name (optional override)" error={errors.audio_input} hint="Part of the device name; the preset default is used when empty.">
              <input className={input} value={s.audio_input} onChange={(e) => setS((p) => ({ ...p, audio_input: e.target.value, audio_output: e.target.value }))} />
            </Field>
            <Field label="PTT serial port (optional override)" error={errors.serial_port} hint={preset?.port ? `Preset default: ${preset.port}` : undefined}>
              <input className={input} value={s.serial_port} onChange={(e) => set('serial_port', e.target.value)} placeholder="/dev/ttyUSB0" />
            </Field>
          </section>

          <section className="mt-4 space-y-2">
            <label className="flex gap-2 items-start text-sm">
              <input type="checkbox" className="mt-1" checked={s.license_ack} onChange={(e) => set('license_ack', e.target.checked)} />
              <span>
                {s.profile === 'ham'
                  ? 'I hold an amateur license, and a licensed control operator will be responsible for this station whenever the AI can transmit.'
                  : 'This station operates under our FCC Part 90 license, only on the licensed frequencies above.'}
              </span>
            </label>
            {s.profile === 'business' && (
              <label className="flex gap-2 items-start text-sm">
                <input type="checkbox" className="mt-1" checked={s.certified_radio_ack} onChange={(e) => set('certified_radio_ack', e.target.checked)} />
                <span>The radio connected to this gateway is FCC certified for Part 90 (47 CFR 90.203).</span>
              </label>
            )}
          </section>

          <div className="mt-4 flex gap-2">
            <button type="button" onClick={save} disabled={busy} className="inline-flex items-center gap-1 rounded bg-desert-green text-white px-4 py-2 font-semibold disabled:opacity-50">
              <IconDeviceFloppy size={18} /> Save settings
            </button>
          </div>

          <section className="mt-8 grid md:grid-cols-2 gap-6">
            <div>
              <h2 className="text-xl font-semibold mb-2">DTMF commands</h2>
              <DtmfCheatSheet dtmf={radio.dtmf} pinSet={Boolean(s.dtmf_pin)} />
            </div>
            <div>
              <h2 className="text-xl font-semibold mb-2">Written to /etc/radio-ai-gateway/config.yaml</h2>
              <pre className="text-xs bg-surface-secondary border border-border-subtle p-2 overflow-auto max-h-80" data-testid="radio-yaml">{yaml}</pre>
            </div>
          </section>
        </main>
      </div>
    </SettingsLayout>
  )
}
