# Waypoint OS: offline survival knowledge and AI server

Waypoint OS is an installable Linux appliance (Ubuntu 26.04 LTS based ISO) that turns a PC or server
into an offline knowledge box: Wikipedia, a free survival and homesteading library, an e-book library
you can add your own books to, a local AI assistant, maps, SDR receivers and an optional AI-over-radio
gateway. Install it, plug in a network cable once, and it sets itself up.

> **License and credit.** Waypoint OS is Apache-2.0, copyright Ryan Phillips and Waypoint OS
> contributors. It is a derivative of an Apache-2.0 upstream project (its history is kept in this
> repo); the attribution and trademark notices that license requires are in [NOTICE](NOTICE).
> Third-party licenses: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## What Waypoint OS adds to the upstream Command Center
| Area | What | Where |
|---|---|---|
| Installable ISO | Hybrid BIOS + UEFI (Secure Boot shim) live ISO, Calamares graphical installer, one-click unattended install, offline apt pool for GPU drivers, preloaded containers | [`iso/`](iso/README.md) |
| Auto deploy | First-boot systemd units: machine-id, SSH host keys, hostname, random app/database secrets, container stack, content downloads, status page on :8099 (never shows the Books admin password, which stays in root-only `/etc/nomad/credentials.env`) | `iso/overlay/usr/lib/nomad/` |
| GPU auto-detect | PCI-ID tables for NVIDIA Fermi to Blackwell, AMD TeraScale to RDNA4/CDNA4, Intel Gen6 to Xe3 (consumer, workstation, datacenter, 2011-2026); picks driver branch and Ollama backend (CUDA / ROCm / Vulkan / CPU) | `iso/hwdetect/` |
| SDR auto-detect | udev hotplug + SoapySDR: RTL-SDR, KrakenSDR, HackRF, Airspy/HF+, SDRplay (online driver), LimeSDR, PlutoSDR, USRP B2xx, bladeRF; starts OpenWebRX+ | `iso/hwdetect/data/sdr-usb.tsv` |
| Free survival library | 245 legally redistributable books (US military/federal public-domain manuals, USDA bulletins, pre-1931 classics from Gutenberg and the Internet Archive incl. homesteading, CC BY-SA Wikibooks). Essentials tier (130 books, ~565 MB) downloads at first boot; `NOMAD_LIBRARY_TIER=full` in `/etc/nomad/library.env` gets all (~2.5 GB). sha256-verified | `content-packs/survival-library/`, `collections/survival-library.json` |
| Your own books | Books app = Calibre-Web-Automated v4.0.8 with upload and a watched `books-inbox` drop folder; "Add Your Books" page at `/library` in the Command Center (PDF, EPUB, MOBI, AZW3, CBZ, DOCX, TXT...) | `admin/` |
| Radio AI gateway (optional, off by default) | Speech-to-text -> Ollama -> Piper TTS over a radio, DTMF control (`*11` on, `*10` off, `*0` help, `*2` status, `*3` ID, `*99` kill TX, `*98` re-enable), ham (Part 97) and business-band (Part 90) profiles, presets for Baofeng + AIOC/Digirig, CM108, SignaLink, VOX, Raspberry Pi GPIO, Motorola. Runs as the `nomad_radio_gateway` container; configured and switched on/off from the Command Center | [`radio-ai-gateway/`](radio-ai-gateway/README.md), `iso/overlay/usr/lib/nomad/nomad-radio` |
| Waypoint Command Center | Waypoint OS branding (logo, favicon, GRUB theme, Calamares). Home-screen tiles: **Survival Library** (counts, collections, Add Your Books), **Hardware** (GPU, driver and whether it is loaded, Ollama backend, model, SDRs), **Radio AI Gateway** (status, profile, preset, enable/disable, DTMF cheat sheet, license notice), **First-boot setup** (progress). **Settings > Radio Gateway** writes `/etc/radio-ai-gateway/config.yaml`; **Settings > About** points to the NOTICE file for the upstream attribution | `admin/app/services/waypoint_service.ts`, `admin/inertia/components/waypoint/`, `admin/inertia/pages/settings/radio.tsx` |

## Planned

- **TAK / ATAK-CIV (CivTAK) support** via OpenTAKServer: phones on the Waypoint hotspot share positions, chat and markers offline. Includes QR enrollment from the Command Center and offline OSM/USGS maps. See [#16](https://github.com/Sid3b00m/waypoint-os/issues/16) and [docs/research/atak-feasibility.md](docs/research/atak-feasibility.md).
- **Super low-power standby mode**: the box draws as little power as possible until someone wakes it. Heavy services stop, and it can suspend or go hotspot-only, then wake on demand or by schedule. See [#18](https://github.com/Sid3b00m/waypoint-os/issues/18).
- **Meshtastic over web serial**: investigate making the web serial interface work with Meshtastic radios. See [#31](https://github.com/Sid3b00m/waypoint-os/issues/31).
- **IRC chat room for network users** (later consideration): a local chat room so people on the Waypoint network can talk to each other offline. See [#32](https://github.com/Sid3b00m/waypoint-os/issues/32).
- **First-boot setup**: a first-start window lists all credentials, which are saved to an obfuscated secrets file the user can retrieve later. Books is open without passwords on the local network or hotspot, except K-12 education software, which needs individual logins. The settings page is password-protected. See [#33](https://github.com/Sid3b00m/waypoint-os/issues/33).
- **Optional automatic full-system backup**: a selectable auto-backup of the data plus the config files and everything specific to the current build, so a dead drive can be restored easily onto a replacement system. Builds on the manual USB backup in PR #22. See [#34](https://github.com/Sid3b00m/waypoint-os/issues/34).

## Build the ISO
The ISO is about 2 GB, over GitHub's release-asset limit, so build it yourself
(Debian 13 / Ubuntu 24.04+ host, root, ~40 GB free, Docker for the dashboard image):
```sh
git clone https://github.com/Sid3b00m/waypoint-os && cd waypoint-os/iso
./scripts/host-deps.sh
sudo ./build.sh            # -> iso/artifacts/waypoint-os-<ver>-ubuntu26.04-amd64.iso (+ .sha256)
```
Write it to a USB stick (`dd`, balenaEtcher, Ventoy) and boot. Details, boot menu and first-boot
units: [iso/README.md](iso/README.md). The Wikibooks HTML that the ISO bundles is not in git; the
device downloads it, or regenerate it with `content-packs/survival-library/build_library.py`.

Reference build: `waypoint-os-0.1.0-test4-ubuntu26.04-amd64.iso`, 2,031,075,328 bytes,
sha256 `7c71c37d86ace21a350945df37abba55e650d20f35c3add06cd46efc50998b6b`. Your own build will differ unless you pin `UBUNTU_SNAPSHOT`.

## Tested
Status as of 2026-12-02 (test4 ISO above). Real hardware = a VM on a TrueNAS host with an
NVIDIA Quadro RTX 4000 (Turing, 8 GB) passed through; QEMU = software emulation on a build host.

| Check | Where | Result |
|---|---|---|
| Live boot: Waypoint GRUB theme + menu (graphical installer default, "Automatic install (erases disk)" entry), Calamares installer | QEMU BIOS + UEFI | **pass**, no failed units |
| Unattended install to disk, then boot of the installed system | QEMU UEFI; real hardware | **pass** |
| First-boot units (identity, GPU detect + driver, container stack, SDR detect) | QEMU; real hardware | **pass**, no failed systemd units |
| GPU: Quadro RTX 4000 detected, `nvidia-580-open` installed from the offline pool and loaded (580.178.04), Ollama CUDA build, `llama3.2:3b` | real hardware | **pass**: `ollama ps` shows 100% GPU, ~118-119 tokens/s generation, model in 2.6 GB of VRAM |
| Survival library essentials (130 books, sha256-verified, imported into Books) | real hardware | **pass**: 130 added, 0 failed, in about 14 minutes |
| Command Center: Waypoint branding and the four home tiles (Hardware tile shows the real Quadro, driver loaded, CUDA), Radio Gateway settings, Add Your Books, About | QEMU; real hardware | **pass** |
| Status page :8099 and `/status.json` never contain the Books password (only "set") | QEMU; real hardware | **pass** |
| Radio gateway: save settings -> `config.yaml`; Enable -> control file -> `nomad-radio-ctl.path` -> service builds the container, downloads speech models, starts it | QEMU | **pass**; with no radio sound card attached the gateway exits and the page says so (expected). Not yet tried with a real radio. |
| Unit tests: hwdetect (22), host controller/status page (12), Command Center Waypoint + uploads (19), radio-ai-gateway (29 + 1 skipped) | build host | **pass** |

Books is a read-only guest library on the network (browse, read, download; no sign-in or sign-up through
port 8420). Its admin UI is only on the box at 127.0.0.1:8421, with a random password in root-only
`/etc/nomad/credentials.env`. Known limits: the Command Center has no login (same as upstream). The radio gateway needs internet once (about 1 GB) or a
`radio-ai-gateway.tar` on a `NOMAD-DATA` USB drive. The Hardware tile showed the driver version as "86"
on the open NVIDIA module in test4; fixed in this tree (`nomad-gpu-apply` now reads `/sys/module/nvidia/version`).
Internal names (the `nomad` user, `/etc/nomad`, `nomad_*` containers, `nomad-*` units, `NOMAD_*`
variables, `NOMAD-DATA` drives) are kept from upstream so installed boxes and scripts keep working.

## Content and licensing rules
Only content that may legally be redistributed is listed, and the device fetches it from the original
publisher (or your own mirror) and checks its sha256. No shadow libraries. Titles that need the
publisher's permission (for example Hesperian's *Where There Is No Doctor*) are left out of this
repository and the ISO. Nothing in this repo contains book files, AI models or ZIMs other than
upstream's small test ZIMs in `install/`.

## License
Apache License 2.0 ([LICENSE](LICENSE)) with [NOTICE](NOTICE); `radio-ai-gateway/` is MIT;
`zim-helper/` is GPL-3.0 (a separate program, see its README). Bundled and fetched third-party
software keeps its own license: see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
