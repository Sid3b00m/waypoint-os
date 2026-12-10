import { BaseSchema } from '@adonisjs/lucid/schema'
import { SERVICE_NAMES } from '../../constants/service_names.js'

const OLD_PREFIX = 'ghcr.io/crosstalk-solutions/'
const NEW_IMAGE = 'ghcr.io/sid3b00m/waypoint-os-translate:0.1.2'

export default class extends BaseSchema {
  protected tableName = 'services'

  async up() {
    // The catalog sync never rewrites container_image, so rows seeded by older builds still
    // name the upstream project's Translate image. Point not-yet-installed rows at the image
    // built from install/nomad-translate in this repo. An installed Translate keeps the image
    // it is running until it is reinstalled (switching it here would break "update" for a
    // working app if the new image has not been published yet).
    this.defer(async (db) => {
      await db
        .from(this.tableName)
        .where('service_name', SERVICE_NAMES.TRANSLATE)
        .where('installed', false)
        .where('container_image', 'like', `${OLD_PREFIX}%`)
        .update({ container_image: NEW_IMAGE })
    })
  }

  async down() {
    // Nothing to restore: the old reference pointed at another project's registry.
  }
}
