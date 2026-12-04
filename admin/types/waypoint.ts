import type {
  FirstBootSummary,
  GpuSummary,
  HotspotStatus,
  LibrarySummary,
  RadioSettings,
  SdrSummary,
} from '../app/utils/waypoint.js'

export type { RadioSettings, HotspotStatus }

export type RadioStatus = {
  hostControl: boolean
  saved: boolean
  enabled: boolean
  phase: string
  error: string | null
  detail: string | null
  logTail: string[]
  devices: string[]
  updated: string | null
  container: { exists: boolean; running: boolean; status: string | null; startedAt: string | null }
  profile: 'ham' | 'business'
  profileLabel: string
  notice: string
  hardware: string
  hardwareLabel: string
  callsign: string
  idIntervalMin: number
  maxIdMinutes: number
  pinSet: boolean
  enableBlockers: string[]
  warnings: string[]
  dtmf: readonly { code: string; action: string; label: string }[]
}

export type WaypointOverview = {
  brand: { name: string; tagline: string; isoVersion: string | null }
  hostAvailable: boolean
  hardware: { available: boolean; gpu: GpuSummary; sdr: SdrSummary }
  library: LibrarySummary & {
    uploadsPending: number
    books: { installed: boolean; ui_location: string | null; custom_url: string | null }
  }
  firstBoot: FirstBootSummary & { available: boolean }
  radio: RadioStatus
  hotspot: HotspotStatus
  ai: {
    hostControl: boolean
    available: boolean
    hardwareChanged: boolean
    reason: string | null
    running: boolean
    rebootNeeded: boolean
    backend: string | null
    gpu: string | null
  }
}
