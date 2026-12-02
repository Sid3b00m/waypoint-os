# Waypoint OS: offline survival knowledge and AI server

Waypoint OS is an installable Linux appliance (Ubuntu 26.04 LTS based ISO) that turns a PC or server
into an offline knowledge box: Wikipedia, a free survival and homesteading library, an e-book library
you can add your own books to, a local AI assistant, maps, SDR receivers and an optional AI-over-radio
gateway. Install it, plug in a network cable once, and it sets itself up.

> **Credit.** Waypoint OS is built on **[Project N.O.M.A.D.](https://github.com/Crosstalk-Solutions/project-nomad)
> by [Crosstalk Solutions](https://www.projectnomad.us)** (Apache-2.0). The Command Center dashboard,
> the management stack and most of the app catalog are theirs; upstream history is kept in this repo.
> This is an unofficial derivative, not affiliated with or endorsed by Crosstalk Solutions.
> The original README is in [README.upstream.md](README.upstream.md). See [NOTICE](NOTICE).

## What's added on top of Project N.O.M.A.D.
| Area | What | Where |
|---|---|---|
| Installable ISO | Hybrid BIOS + UEFI (Secure Boot shim) live ISO, Calamares graphical installer, one-click unattended install, offline apt pool for GPU drivers, preloaded containers | [`iso/`](iso/README.md) |
| Auto deploy | First-boot systemd units: machine-id, SSH host keys, hostname, random app/database secrets, container stack, content downloads, status page on :8090 | `iso/overlay/usr/lib/nomad/` |
| GPU auto-detect | PCI-ID tables for NVIDIA Fermi to Blackwell, AMD TeraScale to RDNA4/CDNA4, Intel Gen6 to Xe3 (consumer, workstation, datacenter, 2011-2026); picks driver branch and Ollama backend (CUDA / ROCm / Vulkan / CPU) | `iso/hwdetect/` |
| SDR auto-detect | udev hotplug + SoapySDR: RTL-SDR, KrakenSDR, HackRF, Airspy/HF+, SDRplay (online driver), LimeSDR, PlutoSDR, USRP B2xx, bladeRF; starts OpenWebRX+ | `iso/hwdetect/data/sdr-usb.tsv` |
| Free survival library | 245 legally redistributable books (US military/federal public-domain manuals, USDA bulletins, pre-1931 classics from Gutenberg and the Internet Archive incl. homesteading, CC BY-SA Wikibooks). Essentials tier (130 books, ~565 MB) downloads at first boot; `NOMAD_LIBRARY_TIER=full` in `/etc/nomad/library.env` gets all (~2.5 GB). sha256-verified | `content-packs/survival-library/`, `collections/survival-library.json` |
| Your own books | Books app = Calibre-Web-Automated v4.0.8 with upload and a watched `books-inbox` drop folder; "Add Your Books" page at `/library` in the Command Center (PDF, EPUB, MOBI, AZW3, CBZ, DOCX, TXT...) | `admin/` |
| Radio AI gateway (optional, off by default) | Speech-to-text -> Ollama -> Piper TTS over a radio, DTMF on/off (`*11` / `*10`), ham (Part 97) and business-band (Part 90) profiles, presets for Baofeng + AIOC/Digirig, CM108, SignaLink, VOX, Raspberry Pi GPIO, Motorola | [`radio-ai-gateway/`](radio-ai-gateway/README.md) |

## Build the ISO
The ISO is about 2.3 GB, over GitHub's release-asset limit, so build it yourself
(Debian 13 / Ubuntu 24.04+ host, root, ~40 GB free, Docker for the dashboard image):
```sh
git clone https://github.com/Sid3b00m/waypoint-os && cd waypoint-os/iso
./scripts/host-deps.sh
sudo ./build.sh            # -> iso/artifacts/project-nomad-clone-<ver>-ubuntu26.04-amd64.iso (+ .sha256)
```
Write it to a USB stick (`dd`, balenaEtcher, Ventoy) and boot. Details, boot menu and first-boot
units: [iso/README.md](iso/README.md). The Wikibooks HTML that the ISO bundles is not in git; the
device downloads it, or regenerate it with `content-packs/survival-library/build_library.py`.

Reference build (internal file names still say `project-nomad-clone`):
`project-nomad-clone-0.1.0-test2-ubuntu26.04-amd64.iso`, 2,276,823,040 bytes,
sha256 `4f666ca80006d027ded994ba346541f49bc4970ee3c52692bc751e6b0d682ce6`. Your own build will differ unless you pin `UBUNTU_SNAPSHOT`.

## Tested
Status as of 2026-12-01, 8:09 PM Central (QEMU, software emulation; not yet tested on real hardware).
Reference ISO `project-nomad-clone-0.1.0-test2-ubuntu26.04-amd64.iso` (2,276,823,040 bytes, sha256 `4f666ca80006d027ded994ba346541f49bc4970ee3c52692bc751e6b0d682ce6`).

| Check | Result |
|---|---|
| Live boot to the Calamares installer, UEFI (OVMF) | **pass**, no failed units |
| Live boot to the Calamares installer, BIOS | **pass**, no failed units |
| Unattended install to disk (UEFI) | **pass** (`NOMAD_AUTOINSTALL_OK`) |
| Installed system boots, UEFI | **pass** |
| Installed system boots, BIOS (same disk) | **pass** |
| First-boot services (machine-id, SSH host keys, hostname, random secrets, GPU/SDR detect, container stack) | **pass** on UEFI and BIOS. Command Center answered HTTP 302 from the host on UEFI; a host-side curl to :8080 got a connection reset on BIOS even though the guest reported the Command Center healthy and the status page and all content packs were up. |
| Survival library essentials (130 books, sha256-verified) | **pass** (download and import into Books) |
| Wikipedia top-mini, Books app + random admin password, Ollama `llama3.2:1b` (CPU in the VM) | **pass** |
| Full first-boot content complete, UEFI then BIOS re-boot | **pass** |
| `iso/hwdetect` unit tests: 142 real PCI IDs 2011-2026 + SDR table/udev | **pass** (22 tests) |
| `radio-ai-gateway` tests | **pass** (29 passed, 1 skipped) |

One first-boot wrinkle, now fixed in this tree (not in the test2 ISO bytes above): `calibredb add` for Project Gutenberg EPUB *The Book of Camp-Lore and Woodcraft* (gutenberg-44215) exited non-zero after a worker traceback (`calibre_extensions` / ICU / Qt), even though the book had already been added. That left `nomad-library-firstboot` in a 15-minute retry loop and the status page stuck on "downloading". A retry then saw all 130 books already in the library and wrote the done marker. `nomad-library-import` now treats a non-zero `calibredb` exit as success when the book is present, and retries a failed add up to three times.

## Content and licensing rules
Only content that may legally be redistributed is listed, and the device fetches it from the original
publisher (or your own mirror) and checks its sha256. No shadow libraries. Titles that need the
publisher's permission (for example Hesperian's *Where There Is No Doctor*) are left out of this
repository and the ISO. Nothing in this repo contains book files, AI models or ZIMs other than
upstream's small test ZIMs in `install/`.

## License
Apache License 2.0 ([LICENSE](LICENSE)), same as upstream Project N.O.M.A.D.; `radio-ai-gateway/` is MIT.
