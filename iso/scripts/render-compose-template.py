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
svc_img = {"admin": "admin", "dozzle": "dozzle", "mysql": "mysql", "redis": "redis",
           "updater": "updater", "disk-collector": "disk-collector"}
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
    for k in ("APP_KEY", "URL", "DB_PASSWORD", "MYSQL_ROOT_PASSWORD", "MYSQL_PASSWORD"):
        line = line.replace(f"- {k}=replaceme", f"- {k}=@{k}@")
    out.append(line)
text = "".join(out)
assert not [l for l in text.splitlines() if "=replaceme" in l and not l.lstrip().startswith("#")], "unhandled replaceme"
sys.stdout.write("# Rendered for the Project Nomad clone ISO by iso/scripts/render-compose-template.py\n" + text)
