#!/bin/bash
# Run the Waypoint Command Center image on the build box against a FAKE host tree (sample GPU/SDR/
# first-boot/library files), for quick dashboard checks before a full QEMU run.
# Usage: sudo tests/devhost-dashboard.sh up|down [image]    -> http://127.0.0.1:18081
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
IMG=${2:-localhost/waypoint-os-admin:0.1.0-test4}
D=$HERE/work/devhost; NET=waypoint-dev
case ${1:-up} in
down) docker rm -f wp-admin wp-mysql wp-valkey >/dev/null 2>&1 || true; exit 0;;
esac
rm -rf "$D"; mkdir -p "$D"/{nomad-state/hw,nomad-state/status,nomad-state/radio,radio-etc,nomad-dashboard,collections,storage/library/survival,mysql}
FX=$HERE/../admin/tests/fixtures/waypoint
cp "$FX/gpu-quadro-rtx4000.json" "$D/nomad-state/hw/gpu.json"
echo '{"variant":"cuda","package":"nvidia-580-open","loaded":true,"version":"580.95.05","gpu_memory":"8192 MiB","updated":"2026-12-01T21:00:00-06:00"}' > "$D/nomad-state/hw/driver.json"
echo '{"sdrs":[{"bus":"1-2","vid":"0bda","pid":"2838","serial":"00000001","device":"RTL-SDR (RTL2832U)","soapy":"rtlsdr","online_only":false}],"count":1,"krakensdr":false,"needs_online_install":[],"soapy_drivers":["rtlsdr"]}' > "$D/nomad-state/hw/sdr.json"
cp "$FX/steps.json" "$D/nomad-state/status/steps.json"
python3 - "$FX/content-state.json" "$D/nomad-state/content-state.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
d["packs"]["survival-library"] = {"state": "running", "detail": "importing into Books (96/130)", "attempts": 1}
d["packs"]["ai-model"] = {"state": "downloading", "detail": "llama3.2:3b 61%", "attempts": 1}
json.dump(d, open(sys.argv[2], "w"), indent=1)
PY
python3 "$HERE/scripts/filter-library-manifest.py" "$HERE/../collections/survival-library.json" "$D/collections/survival-library.json"
python3 - "$D/collections/survival-library.json" "$D/storage/library/survival" <<'PY'
import json, sys, os
spec = json.load(open(sys.argv[1])); out = sys.argv[2]
items = [i for i in spec["items"] if i.get("tier", "essentials") == "essentials"]
local = dict(spec, items=items, installed_tier="essentials", failed_ids=[])
json.dump(local, open(os.path.join(out, "catalog.json"), "w"))
json.dump({i["id"]: i["sha256"] for i in items[:96]}, open(os.path.join(out, ".imported.json"), "w"))
PY
printf 'BOOKS_URL_PORT=8420\nBOOKS_USER=admin\nBOOKS_PASSWORD=devhost-Sample-PW\n' > "$D/nomad-dashboard/books.env"
cp "$HERE/config/build.env" "$D/build.env"
# host networking on odd ports (bridge networking is not available on every build box)
docker rm -f wp-admin wp-mysql wp-valkey >/dev/null 2>&1 || true
docker run -d --name wp-mysql --network host -e MYSQL_ROOT_PASSWORD=devroot -e MYSQL_DATABASE=nomad \
  -e MYSQL_USER=nomad_user -e MYSQL_PASSWORD=devpass -v "$D/mysql:/var/lib/mysql" mysql:8.0 --port=13306 --bind-address=127.0.0.1 --mysqlx=OFF >/dev/null
docker run -d --name wp-valkey --network host valkey/valkey:9.2-alpine valkey-server --port 16379 --bind 127.0.0.1 >/dev/null
for i in $(seq 1 60); do docker exec wp-mysql mysqladmin ping -h 127.0.0.1 -P 13306 -uroot -pdevroot >/dev/null 2>&1 && break; sleep 3; done
sleep 5
docker run -d --name wp-admin --network host \
  -v "$D/storage:/app/storage" -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$D/nomad-state:/host/nomad-state:ro" -v "$D/build.env:/host/build.env:ro" -v "$D/collections:/host/collections:ro" \
  -v "$D/nomad-dashboard:/host/nomad-dashboard:ro" -v "$D/radio-etc:/host/radio-etc" -v "$D/nomad-state/radio:/host/radio-state" \
  -e NODE_ENV=production -e WAYPOINT_HOST_ROOT=/host -e NOMAD_STORAGE_PATH="$D/storage" -e PORT=18081 -e LOG_LEVEL=info \
  -e APP_KEY=devhostdevhostdevhostdevhost1234 -e HOST=127.0.0.1 -e URL=http://127.0.0.1:18081 -e DB_HOST=127.0.0.1 -e DB_PORT=13306 \
  -e DB_DATABASE=nomad -e DB_USER=nomad_user -e DB_PASSWORD=devpass -e DB_NAME=nomad -e DB_SSL=false -e REDIS_HOST=127.0.0.1 -e REDIS_PORT=16379 \
  "$IMG" >/dev/null
for i in $(seq 1 90); do curl -fsS -m 3 http://127.0.0.1:18081/api/health >/dev/null 2>&1 && { echo "up: http://127.0.0.1:18081"; exit 0; }; sleep 3; done
echo "admin not healthy"; docker logs --tail 50 wp-admin; exit 1
