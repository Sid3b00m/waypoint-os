import { writeFileSync } from 'node:fs'
import { defaultRadioSettings, renderRadioConfigYaml, validateRadioSettings } from '../app/utils/waypoint.js'
const kind = process.argv[2]
const s = kind === 'business'
  ? validateRadioSettings({ ...defaultRadioSettings(), profile: 'business', hardware: 'motorola-xpr', callsign: 'WQAB123', company_name: 'Acme', licensed_mhz: '451.125', frequency_mhz: 451.125, certified_radio_ack: true, license_ack: true, id_interval_min: 15 }).settings
  : validateRadioSettings({ ...defaultRadioSettings(), callsign: 'KF0ABC', control_operator: 'KF0ABC', dtmf_pin: '4821', license_ack: true }).settings
writeFileSync(`/tmp/rcfg/${kind}.yaml`, renderRadioConfigYaml(s))
