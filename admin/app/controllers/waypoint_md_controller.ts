import { WaypointMdService } from '#services/waypoint_md_service'
import { updateWaypointMdSchema } from '#validators/waypoint_md'
import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'

@inject()
export default class WaypointMdController {
  constructor(private waypointMdService: WaypointMdService) {}

  async show({ response }: HttpContext) {
    const content = await this.waypointMdService.read()
    return response.status(200).json({ content })
  }

  async update({ request, response }: HttpContext) {
    const { content } = await request.validateUsing(updateWaypointMdSchema)
    // Empty request strings arrive as undefined (AdonisJS null-coerces them);
    // treat that as an explicit "clear the file".
    await this.waypointMdService.write(content ?? '')
    return response.status(200).json({ success: true, message: 'WAYPOINT.md saved successfully' })
  }
}
