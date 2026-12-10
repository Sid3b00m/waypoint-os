#!/usr/bin/env python3
"""Turn upstream install/management_compose.yaml into the appliance template.
Text-level edits (keeps upstream comments): pin images from images.list, pull_policy -> never
(images are preloaded), replaceme -> @PLACEHOLDERS@ filled at first boot by nomad-stack."""
import re, sys
src, lst = sys.argv[1], sys.argv[2]
refs = {}
for line in open(lst):
    if line.strip() and not line.startswith("#"):
        n, r = line.split()[:2]
        refs[n] = r.removeprefix("build:")
svc_img = {"admin": "admin", "dozzle": "dozzle", "mysql": "mysql", "valkey": "valkey",
           "updater": "updater", "disk-collector": "disk-collector"}
WAYPOINT_ADMIN_MOUNTS = [
    "/var/lib/nomad:/host/nomad-state:ro  # Waypoint: hw/gpu.json, hw/sdr.json, first-boot steps + content state",
    "/usr/share/nomad/build.env:/host/build.env:ro  # Waypoint: ISO version",
    "/opt/project-nomad/collections:/host/collections:ro  # Waypoint: survival library spec",
    "/etc/nomad/dashboard:/host/nomad-dashboard:ro  # Waypoint: admin password hash (admin.json) and hotspot SSID/password (hotspot.json); Command Center only, never :8099",
    "/etc/radio-ai-gateway:/host/radio-etc  # Waypoint Radio page writes config.yaml here",
    "/var/lib/nomad/radio:/host/radio-state  # Waypoint Radio page: control.json (enable flag) in, state.json out",
    "/var/lib/nomad/hotspot:/host/hotspot-state  # Waypoint Hotspot page: control.json in, state.json out (password: nomad-dashboard/hotspot.json)",
    "/var/lib/nomad/admin:/host/admin-state  # Waypoint Admin page: Shutdown/Reboot request (control.json) in, state.json out",
    "/var/lib/nomad/ai:/host/ai-state  # Waypoint Settings > AI hardware: setup request (control.json) in, state.json + apply.log out",
    "/var/lib/nomad/terminal:/host/terminal-sock  # Waypoint Admin page: ttyd Unix socket (browser terminal, behind the admin login)",
    "/var/lib/nomad/library:/host/library-state  # Waypoint Library page: control.json (tier request) in, state.json out",
]
# Updater sidecar on the ISO: also stages the release's host files for nomad-update-host.
WAYPOINT_UPDATER_MOUNTS = [
    "/var/lib/nomad/update:/host-update  # Waypoint: release host files staged here, installed by nomad-update-host",
]
out, svc = [], None
for line in open(src):
    m = re.match(r"^  ([a-z-]+):\s*$", line)
    if m:
        svc = m.group(1)
    if re.match(r"^\s+image:\s", line) and svc in svc_img:
        line = re.sub(r"image:\s*\S+", f"image: {refs[svc_img[svc]]}", line)
        out.append(line)
        out.append(line[:len(line) - len(line.lstrip())] + "pull_policy: never  # preloaded from the ISO (docker load at first boot)\n")
        continue
    if re.match(r"^\s+pull_policy:", line):
        continue
    if svc == "admin" and "/var/run/docker.sock:/var/run/docker.sock" in line:
        out.append(line)
        ind = line[:len(line) - len(line.lstrip())]
        # Waypoint OS dashboard: host facts (read-only) + the two narrow write paths of the Radio page.
        for m in WAYPOINT_ADMIN_MOUNTS:
            out.append(f"{ind}- {m}\n")
        continue
    if svc == "updater" and "nomad-update-shared:/shared" in line:
        out.append(line)
        ind = line[:len(line) - len(line.lstrip())]
        for m in WAYPOINT_UPDATER_MOUNTS:
            out.append(f"{ind}- {m}\n")
        continue
    if svc == "admin" and re.match(r"^\s+- NODE_ENV=production", line):
        out.append(line)
        out.append(line.replace("NODE_ENV=production", "WAYPOINT_HOST_ROOT=/host"))
        continue
    for k in ("APP_KEY", "URL", "DB_PASSWORD", "MYSQL_ROOT_PASSWORD", "MYSQL_PASSWORD"):
        line = line.replace(f"- {k}=replaceme", f"- {k}=@{k}@")
    out.append(line)
text = "".join(out)
assert not [l for l in text.splitlines() if "=replaceme" in l and not l.lstrip().startswith("#")], "unhandled replaceme"
sys.stdout.write("# Rendered for the Waypoint OS ISO by iso/scripts/render-compose-template.py\n" + text)
