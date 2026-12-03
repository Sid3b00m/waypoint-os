# Troubleshooting

Short answers to common questions. Everything here comes from the [README](README.md) and
[iso/README.md](iso/README.md); if something is missing, please open an issue.

## First boot seems slow or incomplete
- Plug in a network cable once. The device downloads content at first boot.
- Open the status page at `http://<device-ip>:8099` (or `/status.json`) to see first-boot progress.
  The **First-boot setup** tile on the Command Center home screen shows the same.
- The essentials library (130 books, about 565 MB) took about 14 minutes on the reference hardware.

## I can't find the Books admin password
- It is randomized at first boot and is **never** shown on the :8099 status page (that page only says "set").
- Open the Command Center, go to `/library`, and use **Show Books admin login**.
- Before randomization finishes, the page shows the default `admin123`.
- Note: the Command Center has no login yet, so anyone on your network who can open it can reveal this password.

## I want the full library, not just the essentials
Set `NOMAD_LIBRARY_TIER=full` in `/etc/nomad/library.env` (about 2.5 GB, all 245 books). Items are sha256-verified.

## The Radio AI Gateway won't start
- It is off by default. Turn it on from the Command Center (Radio Gateway tile or Settings > Radio Gateway).
- With **no radio sound card attached**, the gateway exits and the page says so. That is expected.
- It needs internet once (about 1 GB of speech models), or a `radio-ai-gateway.tar` on a `NOMAD-DATA` USB drive.
- Settings are written to `/etc/radio-ai-gateway/config.yaml`.
- Radio control tones: `*11` on, `*10` off, `*0` help, `*2` status, `*3` ID, `*99` kill TX, `*98` re-enable.
- It has not been tested with a real radio yet.

## The Hardware tile shows the wrong GPU driver version
Builds up to `test4` showed "86" on the open NVIDIA module. This is fixed in the source tree
(`nomad-gpu-apply` reads `/sys/module/nvidia/version`); rebuild the ISO to get it.

## Some pages still say "Project N.O.M.A.D."
That is leftover upstream wording being replaced step by step. Credit to Crosstalk Solutions stays on purpose (see [NOTICE](NOTICE)).
