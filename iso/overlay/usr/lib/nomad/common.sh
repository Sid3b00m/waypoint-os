# shellcheck shell=bash
# Shared helpers for Project Nomad appliance scripts.
NOMAD_DIR=/opt/project-nomad
NOMAD_STORAGE=$NOMAD_DIR/storage
NOMAD_STATE=/var/lib/nomad
NOMAD_SHARE=/usr/share/nomad
NOMAD_LOG=/var/log/nomad
mkdir -p "$NOMAD_STATE" "$NOMAD_LOG" /run/nomad 2>/dev/null || true
# defaults, overridable in /etc/nomad/nomad.conf
NOMAD_PORT=8080
# 8090 is taken by the Kiwix (Wikipedia) app in the upstream app catalog
NOMAD_STATUS_PORT=8099
NOMAD_USB_LABEL=NOMAD-DATA
NOMAD_SDR_AUTOSTART=1
NOMAD_OPENWEBRX_IMAGE=slechev/openwebrxplus:latest
NOMAD_OFFLINE=0
[[ -f /etc/nomad/nomad.conf ]] && source /etc/nomad/nomad.conf
[[ -f /etc/nomad/gpu.env ]] && source /etc/nomad/gpu.env
nlog(){ local t; t=$(date '+%F %T'); echo "[$t] ${NOMAD_TAG:-nomad}: $*" | tee -a "$NOMAD_LOG/nomad.log" >&2; }
step(){ # step <name> <state> [detail] -> /var/lib/nomad/status/steps.json (read by the status page)
  mkdir -p "$NOMAD_STATE/status"
  python3 - "$NOMAD_STATE/status/steps.json" "$1" "$2" "${3:-}" <<'PY'
import json, sys, time, os
f, name, state, detail = sys.argv[1:5]
try: d = json.load(open(f))
except Exception: d = {}
d[name] = {"state": state, "detail": detail, "time": time.strftime("%Y-%m-%d %H:%M:%S")}
tmp = f + ".tmp"; json.dump(d, open(tmp, "w"), indent=1); os.replace(tmp, f)
PY
}
online(){ [[ $NOMAD_OFFLINE == 1 ]] && return 1; curl -fsS -m 8 -o /dev/null https://registry-1.docker.io/v2/ 2>/dev/null || curl -fsS -m 8 -o /dev/null http://connectivity-check.ubuntu.com/ 2>/dev/null; }
host_ip(){ ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || hostname -I | awk '{print $1}'; }
