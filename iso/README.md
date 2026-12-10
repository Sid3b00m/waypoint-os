# Waypoint OS: installable ISO

One script builds a bootable **Ubuntu 26.04 LTS** live/installer ISO. It installs the Waypoint OS
platform to disk and then sets the box up on its own at first boot. It is lean: just the OS, the
management container stack, GPU/SDR drivers and firmware, and the installer. Content (Wikipedia, the
survival library, AI models, maps) is **not** on the ISO. The box downloads it at first boot, or
imports it from a USB drive labelled `NOMAD-DATA`.

Not an official Ubuntu release. License and attributions: [NOTICE](../NOTICE), [THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md).

## Build
```sh
./scripts/host-deps.sh          # Debian 13 / Ubuntu 24.04+ host: mmdebstrap, xorriso, skopeo, qemu, docker...
sudo ./build.sh                 # = rootfs configure pool images squashfs iso
sudo ./build.sh <stage>         # re-run one stage
sudo PRELOAD_OPTIONAL=1 ./build.sh images squashfs iso   # also bake Books/Ollama/OpenWebRX images in (+~3 GB)
sudo REBUILD_ADMIN=1 ./build.sh images                  # rebuild the Command Center image from ../admin
```
Output: `artifacts/waypoint-os-<ver>-ubuntu26.04-amd64.iso` + `.sha256` + `.manifest`.
All pins are in `config/` (`build.env`, `packages.txt`, `images.list`/`images.lock`, `content-manifest.yaml`).
For a byte-stable package set, set `UBUNTU_SNAPSHOT` (snapshot.ubuntu.com). CI: `../.github/workflows/iso-build.yml`.

| Stage | What it does |
|---|---|
| rootfs | `mmdebstrap` Ubuntu 26.04 (main/restricted/universe/multiverse + Docker CE repo), pinned kernel/Docker, selected firmware, SDR stack, Calamares |
| configure | copies `overlay/`, hwdetect, compose template, survival-library scripts, the radio gateway (off until enabled in Settings > Radio Gateway); runs `scripts/chroot-configure.sh` |
| pool | `scripts/make-pool.sh`: offline apt repo at `/usr/share/nomad/pool` (NVIDIA 580 closed + 580 open modules for the pinned kernel, NVIDIA Container Toolkit, grub-pc) |
| images | builds the Command Center from **our** `admin/` tree (`scripts/build-admin-image.sh`), fetches the rest with `skopeo` by digest into docker-archive tarballs |
| squashfs | scrubs machine-id, SSH keys, secrets and logs, then xz squashfs |
| iso | `scripts/make-iso.sh`: GRUB BIOS El Torito + hybrid MBR, UEFI shim, signed GRUB (Secure Boot), `xorriso -iso-level 3` |

## Boot menu
1. **Install Waypoint OS (graphical installer)** (default): Calamares; erase-disk/ext4/GPT are the defaults, and the default user is `nomad`.
2. **Automatic install (erases disk)**: no questions. Erases the largest internal disk of 20 GB or more, creates user `nomad`/`nomad` (must change at first login), installs BIOS **and** UEFI boot loaders, then reboots. Kernel args: `nomad.disk=/dev/sdX`, `nomad.after=poweroff|reboot|none`, `nomad.user=`, `nomad.password=`.
3. Safe-graphics installer, and a text live/rescue shell.

GRUB uses the Waypoint theme (`branding/make-branding.py` -> `grub-bg.png`) when the gfxterm modules are present and falls back to the plain text menu otherwise.

## Command Center (http://box:8080)
- **Home**: Waypoint OS tiles above the app grid: *Survival Library* (titles downloaded/imported, collections, link to Add Your Books), *Hardware* (GPU, driver package and whether it is loaded, Ollama variant, default model, SDRs), *Radio AI Gateway* (status, ham/business profile, preset, enable/disable, DTMF cheat sheet, license notice) and *First-boot setup* (step progress). Data comes from `/var/lib/nomad` mounted read-only at `/host/nomad-state`.
- **Settings > Radio Gateway** (`/settings/radio`): profile, preset, call signs, PIN, ID interval, Ollama URL/model, overrides; shows the YAML it writes.
- **Add Your Books** (`/library`): uploads, and a link to the Library, which opens as a read-only guest (browse, read, download).
- **Settings > About Waypoint OS** (`/settings/about`): what Waypoint adds, license and NOTICE pointer.
- Write and secret endpoints (`PUT /api/radio/config`, `POST /api/radio/enable|disable`) refuse cross-site browser requests. The Command Center has no login (same as upstream), so anyone who can open it on the LAN can use them.
- Test without a VM: `sudo tests/devhost-dashboard.sh up` (fake host data, http://127.0.0.1:18081), `tests/dashboard-screenshots.sh <url> <outdir> <prefix>`.

## First boot (systemd, idempotent, also re-run every boot where noted)
| Unit | When | Does |
|---|---|---|
| `nomad-identity` | once | machine-id, SSH host keys, hostname `nomad-xxxx` (mDNS `nomad-xxxx.local`) |
| `nomad-hwdetect` | every boot | GPU detect, then driver from the offline pool (internet fallback in `nomad-gpu-online`), Container Toolkit, kernel params, admin GPU markers, one guarded reboot if a driver swap needs it. SDR detect. |
| `nomad-stack` | every boot | first time: random APP_KEY/DB passwords (`/etc/nomad/secrets.env`), renders `/opt/project-nomad/compose.yml`, `docker load`s the preloaded images, `compose up`, waits for health. Never deletes MySQL data. |
| `nomad-content` (+ timer every 10 min until done) | until complete | USB import, then per the manifest: Kiwix + Wikipedia (`NOMAD_WIKIPEDIA`, default top-mini, about 330 MB), Books app + **random admin password**, survival library (`nomad-library-firstboot`), Ollama + model sized to VRAM/RAM. Downloads go through the Command Center's resumable, retrying queue. |
| `nomad-library-firstboot` | until done | from `content-packs/survival-library`: about 587 MB download or USB pack, imported into Books |
| `nomad-status` | always | status page **http://box:8099**: steps, packs, download progress, GPU/SDR, log tail. It **never** shows the Books admin password, which is only in root-only `/etc/nomad/credentials.env` (0600) |
| `nomad-sdr` | boot + udev hotplug | SDR inventory; starts/stops OpenWebRX+ on :8073 when an SDR is present |
| `radio-ai-gateway` | **off** until enabled | configured in the Command Center (**Settings > Radio Gateway**, `/settings/radio`), which writes `/etc/radio-ai-gateway/config.yaml` and a `{"enabled":bool}` request to `/var/lib/nomad/radio/control.json`. `nomad-radio-ctl.path` runs `nomad-radio apply` (root), which starts/stops this unit. The gateway runs as the `nomad_radio_gateway` container (`/usr/lib/nomad/nomad-radio`); the image is built from `/opt/radio-ai-gateway` on first enable (needs internet once) or loaded from `NOMAD-DATA/images/radio-ai-gateway*.tar`. Speech models go to `/opt/project-nomad/storage/radio/models`. |

Settings are in `/etc/nomad/nomad.conf` (packs, Wikipedia edition, model, GPU override, offline mode, SDR autostart).

### Offline: the `NOMAD-DATA` USB drive
Label any filesystem `NOMAD-DATA` and lay it out like this. It is imported at boot or on plug-in:
`zim/*.zim` · `books/` (your PDFs/EPUBs go to the Books inbox) · `library/` · `nomad-survival-library-*.tar` ·
`ollama/` (an Ollama `models` dir) · `maps/*.pmtiles` · `images/*.tar` (e.g. `docker save` of ollama, calibre-web-automated, openwebrx).

## GPU coverage (2011 to 2026)
Driver branches come from Ubuntu's own `Modaliases` data (`hwdetect/data/nvidia-ids.tsv`, 533 device IDs, regenerated with `scripts/gen-nvidia-table.py`).
| Generation | Examples | Path |
|---|---|---|
| NVIDIA Fermi (2010-12) | GTX 560 Ti 448/570/580, GT 610/620 | display via nouveau, **CPU** (last driver 390, not on 26.04; CC 2.x) |
| NVIDIA Kepler (2012-14) | GTX 600/700, K20/K40/K80 | **CPU fallback + warning**: 470 is not packaged for 26.04 (only up to 24.04), and Ollama needs CC 5.0 or newer |
| NVIDIA Maxwell/Pascal/Volta | GTX 750-1080, M40, P100, P40, V100, Titan V | `nvidia-580` **closed** modules (590+ dropped them), from the ISO pool, CUDA |
| NVIDIA Turing to Blackwell | RTX 20-50, T4, A100, A10/A40, H100, L4/L40, B200 | `nvidia-580-open`, from the ISO pool, CUDA |
| NVIDIA newer than 580 | 4 IDs only in 615 | `nvidia-615-open` **online** |
| AMD TeraScale 2/3 (2010-13) | HD 6450-6970, HD 7450-7670 rebrands, Llano/Trinity/Richland APUs | radeon, display only, **CPU** |
| AMD GCN1/2 (SI/CIK) | HD 7970, R9 290 | amdgpu via `si_support`/`cik_support` params (one reboot), Vulkan |
| AMD GCN3/4/5, RDNA1, Vega iGPU | R9 Fury, RX 480/580, Vega 64, Radeon VII, MI50, RX 5700 | amdgpu, **Vulkan** (not on the ollama:rocm allowlist) |
| AMD RDNA2/3/3.5/4, CDNA | RX 6000/7000/9000, 680M/780M, Strix (Halo), MI100/200/300/350 | amdgpu, **ROCm** (`ollama:rocm`, HSA override for gfx1031-1036 and gfx1103) |
| Intel Gen6-8 | HD 2000/3000 (Sandy Bridge), HD 4000/4600/5500, Bay Trail, Braswell | CPU |
| Intel Gen9 to Xe2/Xe3 | UHD 630, Iris Xe, Arc A/B, Flex 140/170, Meteor/Lunar/Panther Lake | i915/xe, **Vulkan** |
| Intel Data Center GPU Max | 1100/1550 | xe `force_probe`, best effort |
| VMs / BMC | virtio, QXL, bochs, ASPEED, Matrox | display only, CPU |

## Swapping graphics cards: Settings > AI hardware
Detection (`nomad-hwdetect`) runs at every boot, but the Ollama container is created once. After a card swap the container can still be a CPU one. **Command Center > Settings > AI Hardware** (admin password, same gate as Admin & Power) fixes that with one button:

* shows the detected GPU(s), the backend Ollama really uses (read from its log: CPU / Vulkan / ROCm / CUDA), models, what is loaded and the last speed test;
* **Re-detect & set up AI** writes `/var/lib/nomad/ai/control.json`; `nomad-ai-ctl.path` runs `nomad-ai apply` as root. It accepts only the words `setup|refresh`, `auto|cpu|vulkan|rocm|cuda`, a GPU number 0-15 and a boolean, only when fresh (<2 min) and unused. Steps: `nomad-hwdetect gpu` -> `nomad-gpu-apply` (kernel params, NVIDIA driver + container toolkit; the same code as first boot, with auto-reboot off) -> recreate `nomad_ollama` (image, `/dev/dri` `/dev/kfd` or `--gpus`, env; models and settings kept; the old container is kept until the new one answers and restored if not) -> verify the GPU is really used (Ollama log + `/api/ps`) -> speed test GPU vs CPU (`num_gpu: 0`) -> **falls back to CPU with the reason** if the GPU can't be used. Progress and the log stream to the page.
* If a driver or kernel setting needs a restart (NVIDIA driver, `amdgpu.si_support`), the page says so and offers **Reboot now**; press the button again afterwards.
* Advanced: force a backend (CPU for testing, Vulkan, ROCm, CUDA) or one card of several.
* **Banner:** `nomad-ai-boot.service` runs after hardware detection at every boot and compares the GPU set with the one AI was last set up for. If it differs, or AI was never set up for this hardware, the home page shows *New hardware detected - set up AI*. It **never reconfigures by itself**: a driver install can need a reboot and swapping cards on a bench must not silently rebuild the AI container. (The existing first-boot driver install in `nomad-gpu-apply` is unchanged.)
* Tested on bare metal: AMD Radeon Pro WX 5100 (Polaris, gfx803; not on the ROCm list) -> Vulkan/RADV, 100% of the model on the GPU. NVIDIA and ROCm paths are unit-tested only.

## SDR coverage
RTL-SDR (DVB driver blacklisted), HackRF, Airspy R2/Mini, Airspy HF+, LimeSDR/Mini, PlutoSDR (libiio), USRP B2xx/B200mini (UHD; FPGA images via `uhd_images_downloader` or USB), KrakenSDR (5 RTL dongles, serials 1000-1004), SDRplay RSP1/1A/1B/2/duo/dx/dx-R2 (detected; the API is proprietary, so it is an **online install only**), Nuand bladeRF / bladeRF 2.0 micro (SoapyBladeRF). SoapySDR plus all modules are on the ISO.

## Tests
```sh
python3 hwdetect/tests/test_hwdetect.py                       # 57 + 85 real PCI IDs (2011-2026), scenarios, SDR table + udev, CLI
sudo tests/qemu-live-boot.sh artifacts/*.iso bios artifacts/test-run
sudo tests/qemu-live-boot.sh artifacts/*.iso uefi artifacts/test-run
sudo tests/qemu-autoinstall.sh artifacts/*.iso artifacts/test-run uefi online   # unattended install to qcow2, then first boot
```

## Updating an installed box

**Settings → Check for Updates** in the Command Center (or `sudo bash /opt/project-nomad/update_nomad.sh`) installs the newest release or version tag of [Sid3b00m/waypoint-os](https://github.com/Sid3b00m/waypoint-os) from GitHub:

1. the updater sidecar (`nomad_updater`) backs up `compose.yml` and the image list to `/var/backups/waypoint-update/<date-time>/` and keeps the old Command Center image as `localhost/waypoint-os-admin:rollback-<date-time>`;
2. it downloads `https://github.com/Sid3b00m/waypoint-os/archive/refs/tags/<tag>.tar.gz` and builds the `localhost/waypoint-os-*` images on the box (`pull_policy: never`, no registry);
3. it switches the Command Center and the disk collector over and rolls back if the new Command Center isn't healthy within 10 minutes (the updater itself switches at the next stack start);
4. the release's system files (`/usr/lib/nomad`, systemd units, tmpfiles, NetworkManager and modprobe settings) are staged in `/var/lib/nomad/update` and installed by `nomad-update-host.path`/`.service`, which backs up each replaced file to `/var/backups/waypoint-update/<date-time>/files` and only appends new keys to `/etc/nomad/nomad.conf`.

Boxes installed before this updater existed need the new sidecar image once (a new ISO or the deploy bundle) before updates from GitHub work.
