import { WaypointService } from '#services/waypoint_service'
import type { HttpContext } from '@adonisjs/core/http'
import { DTMF_COMMANDS, HOTSPOT_BANDS, RADIO_PRESETS, RADIO_PROFILES, isSameOriginRequest } from '../utils/waypoint.js'

/** Waypoint OS dashboard: hardware / library / first-boot / radio tiles, Radio settings, About. */
export default class WaypointController {
  private svc = new WaypointService()

  private sameOrigin({ request }: HttpContext) {
    return isSameOriginRequest({
      host: request.header('host'),
      origin: request.header('origin'),
      referer: request.header('referer'),
      secFetchSite: request.header('sec-fetch-site'),
    })
  }

  async overview({}: HttpContext) {
    return this.svc.overview()
  }

  async radioPage({ inertia }: HttpContext) {
    const { settings, saved } = await this.svc.radioSettings()
    return inertia.render('settings/radio', {
      radio: {
        settings,
        saved,
        status: await this.svc.radioStatus(),
        presets: RADIO_PRESETS,
        profiles: RADIO_PROFILES,
        dtmf: DTMF_COMMANDS,
        yaml: this.svc.radioYamlPreview(settings),
      },
    })
  }

  async aboutPage({ inertia }: HttpContext) {
    return inertia.render('settings/about', { waypoint: await this.svc.overview() })
  }

  async radioStatus({}: HttpContext) {
    const { settings, saved } = await this.svc.radioSettings()
    return { settings, saved, status: await this.svc.radioStatus(), yaml: this.svc.radioYamlPreview(settings) }
  }

  async saveRadio(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    const res = await this.svc.saveRadioSettings(ctx.request.body())
    if (!res.ok) return ctx.response.status(422).send({ message: 'Please fix the highlighted fields.', ...res })
    return { message: 'Radio settings saved to /etc/radio-ai-gateway/config.yaml.', ...res, yaml: this.svc.radioYamlPreview(res.settings) }
  }

  async enableRadio(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    const res = await this.svc.setRadioEnabled(true)
    return ctx.response.status(res.ok ? 202 : 422).send(res)
  }

  async disableRadio(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    const res = await this.svc.setRadioEnabled(false)
    return ctx.response.status(res.ok ? 202 : 422).send(res)
  }

  /** Books admin password: only for the Command Center UI (never on the :8099 status page). */
  async booksCredentials(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    ctx.response.header('Cache-Control', 'no-store')
    return this.svc.booksCredentials()
  }

  // ------------------------------------------------------------------------------- hotspot
  async hotspotPage({ inertia }: HttpContext) {
    return inertia.render('settings/hotspot', { hotspot: { status: await this.svc.hotspotStatus(), bands: HOTSPOT_BANDS } })
  }

  async hotspotStatus({}: HttpContext) {
    return this.svc.hotspotStatus()
  }

  /** Hotspot SSID + password: Command Center UI only (same-origin, never cached). */
  async hotspotCredentials(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    ctx.response.header('Cache-Control', 'no-store')
    return this.svc.hotspotCredentials()
  }

  async hotspotRequest(ctx: HttpContext) {
    if (!this.sameOrigin(ctx)) return ctx.response.status(403).send({ message: 'Cross-site request refused' })
    const res = await this.svc.requestHotspot(ctx.request.body())
    return ctx.response.status(res.ok ? 202 : 422).send(res)
  }
}
