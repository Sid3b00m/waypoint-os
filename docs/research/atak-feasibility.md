# ATAK / TAK feature for Waypoint OS: feasibility (research only, 2026-12-04)

## Recommendation
**Moderate difficulty. Do it with OpenTAKServer (OTS) in Docker, pulled at first boot.** It's GPL-3.0, actively maintained (v1.8.4 released 2026-12-02), small enough for an i7-7700/16 GB, and has a web map UI, data packages, cert enrollment, and built-in Meshtastic support. Skip FreeTAKServer because it's stalled and has open security issues. Skip the official TAK Server because it's heavy (Java 17 + PostGIS) and its prebuilt images come from a tak.gov account.

## Server options
| | OpenTAKServer | FreeTAKServer | Official TAK Server |
|---|---|---|---|
| License | GPL-3.0-or-later | EPL-2.0 | Source GPL-3.0 (GitHub). tak.gov packages are "Distribution A, unlimited" |
| Can we redistribute / pull at first boot? | Yes. Pull ghcr.io/brian7704/opentakserver and link to the source | Yes, if we ship source info | Source: yes. A self-built image is allowed but heavy. Official zips are gated behind tak.gov login, so the user downloads them |
| Maintenance | Active (1.8.x, Nov–Dec 2026) | Inactive: last release 2.2.1 (May 2024). Open security issues #753/#754. Docker image broken (#756, Nov 2026) | Active, government-backed |
| Resources | Light (Python, runs on a Raspberry Pi) | Light | Heavy (Java + PostgreSQL/PostGIS, several GB of RAM) |
| Features | TCP/SSL CoT, cert enrollment, data packages, web UI with live map, video (MediaMTX), Mission API, Meshtastic via MQTT | CoT, data packages, web UI with QR for iTAK, basic missions | Everything: missions, federation, video, enrollment |
| Clients | ATAK, WinTAK, iTAK, TAKAware, TAKX | ATAK, WinTAK, iTAK | All |

## Client apps
- **ATAK-CIV source** (github.com/deptofdefense/AndroidTacticalAssaultKit-CIV): GPL-3.0, or public domain for the US-government-written parts. A GPL APK may be redistributed if we also offer the source. But that repo stops at 4.6.0.5 and is stale. Current ATAK-CIV (5.x) comes from Google Play and tak.gov, and the redistribution terms for those builds aren't clear.
  - **Verdict:** don't host the APK at first. Link to Play Store / tak.gov, or let the user upload their own APK into a local "Apps" folder (the existing upload feature).
  - Hosting an APK we build ourselves from the GPL repo is legal but old and a lot of work.
- **iTAK** (App Store) and **WinTAK** (tak.gov): proprietary binaries, not ours to redistribute. Users install them themselves.
- **Meshtastic ATAK plugin:** GPL-3.0, so redistributable. But Meshtastic's own docs (updated 2026-11-15) say the plugin no longer works with Meshtastic Android 2.8.0+. Use the app's built-in TAK server and "Mesh to CoT" converter instead, or OTS's MQTT Meshtastic bridge.
- **Map tiles:** OSM-derived tiles are ODbL, so they can be redistributed with attribution (OpenMapTiles / Protomaps PMTiles, or self-rendered mbtiles). USGS topo and imagery are US public domain. Do not bundle Google, Bing or Esri tiles.

## CivTAK (Ryan: "Or civtak")
- **CivTAK is ATAK-CIV**, the civilian ATAK, and civtak.org is its community site. All client-side notes in this doc assume ATAK-CIV.
- **Where to get it:** free on Google Play since Sept 2020, or from tak.gov (no login needed for the binary, but tak.gov only works from US IP addresses). files.civtak.org links to both.
- **Export rules:** ATAK-CIV is classified EAR99. It may not go to embargoed or sanctioned countries, parties of concern, or prohibited end uses.
  - Hosting the current Play/tak.gov APK on a publicly downloadable ISO is unclear.
  - Serving it only on a private hotspot to the owner's own devices is a gray area.
  - Keep the original plan: no APK in the ISO. Show a dashboard link to Play / files.civtak.org, plus a local "Apps" upload slot so the owner can side-load an APK they downloaded themselves.
- **Plugins:** official plugins need a tak.gov login restricted to .gov/.mil users or authorized contractors, so we can't redistribute them. The CivTAK community Google Drive and OwnCloud (oc.civtak.org) hold "Distribution A" public-release files. Those may be redistributable item by item, but check each one before using it.
- **Server guidance:** civtak.org now recommends Infra-TAK for the official TAK Server. That stack still needs the tak.gov release zip and at least 8 GB for Docker (per NorthX Labs).
- **Enrollment:** both guides cover the data package (server address + CA truststore) imported via ATAK Tools > Import, then a username/password to get a certificate. Waypoint's tile would generate exactly this package and a QR code.

## Fit with Waypoint
- **Ports, opened on the hotspot (10.42.0.0/24) only via DOCKER-USER, not on the WAN:**
  - 8087 TCP: plain CoT
  - 8089: TLS CoT
  - 8443 / 8446: HTTPS API and cert enrollment
  - OTS web UI port: proxy it behind the Command Center
- **Zero-server mode:** ATAK and WinTAK share positions over multicast SA (239.2.3.1:6969) on the same Wi-Fi with no server at all. We only need to make sure the NM shared-mode hotspot doesn't block multicast between clients (check AP isolation). This is a free "Phase 0".
- **Command Center tile "TAK":**
  - Status of the TAK server
  - QR code / downloadable connection data package (.zip with the server address `waypoint.lan:8089` and the truststore). ATAK and iTAK can scan a QR to enroll.
  - A link to the OTS map
- **Offline maps:** serve mbtiles/PMTiles from the box and push a TAK map-source XML in the data package, so phones use Waypoint's tiles offline.
- **Radio gateway:**
  - Meshtastic: OTS's built-in MQTT bridge (needs a Wi-Fi-connected gateway node).
  - APRS: an aprs-to-CoT bridge (e.g. PyTAK-based aprscot, Apache-2.0) fed from the existing Direwolf/SDR path.
  - Baofeng voice: no direct TAK path. Possibly push transcribed GeoChat later.

## Plan and effort
- **Phase 0 (about 0.5 day):** check that multicast SA works over the hotspot, and write a doc page.
- **MVP (about 2–4 days):**
  - OTS container added to the stack, pulled at first boot, with nothing bundled in the ISO.
  - Auto-generated CA/certs on first boot.
  - Firewall limited to the hotspot and LAN.
  - Command Center tile with a QR code / data package download.
  - Test on the bare-metal box with ATAK and iTAK.
- **Full (about 1–2 more weeks):**
  - Offline tile server plus a map-source package.
  - Meshtastic MQTT bridge and APRS→CoT.
  - Video (MediaMTX) from cameras/drones.
  - Upload of user-supplied ATAK APKs and plugins.
  - Single sign-on with the dashboard once issue #8 (login) lands.

## Risks
- **Security:** the dashboard has no login (issue #8), so anyone on the hotspot could download enrollment packages. Mitigations:
  - Default to TLS 8089 with per-user certs and leave plain 8087 off by default (or hotspot-only).
  - Put the QR/package behind an admin PIN until #8 lands.
  - Never expose TAK ports on the WAN.
- **Licensing:** OTS is GPL, which is fine because we pull it and don't modify it. Don't redistribute tak.gov or Play Store binaries.
- **Maintenance:** OTS is maintained mostly by one developer. Pin the version.
- **Resources:** OTS is about 300–600 MB RAM (plus RabbitMQ and MediaMTX), which is fine next to Ollama on 16 GB. The official TAK Server would likely need 4–8 GB more.
- **iTAK:** it is picky about TLS/QR enrollment and needs testing on a real iPhone.

## Sources
- CivTAK home: https://www.civtak.org/
- CivTAK download page: https://www.civtak.org/download-atak/
- CivTAK files: https://files.civtak.org/
- CivTAK Infra-TAK walkthrough: https://www.civtak.org/2026/09/03/everything-you-need-to-setup-a-tak-envornment/
- NorthX Labs TAK Server in Docker Compose: https://northxlabs.com/articles/tak/takserver-docker-compose/
- OpenTAKServer: https://github.com/brian7704/OpenTAKServer
- OpenTAKServer license: https://github.com/brian7704/OpenTAKServer/blob/master/LICENSE
- OpenTAKServer 1.8.4 release: https://github.com/brian7704/OpenTAKServer/releases/tag/1.8.4
- OpenTAKServer docs: https://docs.opentakserver.io
- OpenTAKServer Meshtastic docs: https://docs.opentakserver.io/_sources/meshtastic.md.txt
- FreeTAKServer: https://github.com/FreeTAKTeam/FreeTakServer
- FreeTAKServer issues: https://github.com/FreeTAKTeam/FreeTakServer/issues
- FreeTAKServer maintenance status: https://security.snyk.io/package/pip/FreeTAKServer
- Official TAK Server source: https://github.com/TAK-Product-Center/Server
- Official TAK Server license: https://github.com/TAK-Product-Center/Server/blob/main/LICENSE.md
- Official TAK Server Distribution A statement: https://github.com/TAK-Product-Center/Server/blob/ed662ccd/src/takserver-package/build.gradle
- ATAK-CIV source: https://github.com/deptofdefense/AndroidTacticalAssaultKit-CIV
- ATAK-CIV license: https://github.com/deptofdefense/AndroidTacticalAssaultKit-CIV/blob/main/LICENSE.md
- ATAK-CIV version history: https://github.com/deptofdefense/AndroidTacticalAssaultKit-CIV/blob/main/VERSION.md
- Meshtastic ATAK plugin: https://github.com/meshtastic/ATAK-Plugin
- Meshtastic TAK docs: https://github.com/meshtastic/Meshtastic-Android/blob/main/docs/en/user/tak.md
