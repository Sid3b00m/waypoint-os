#!/usr/bin/env bash
# nomad-library-firstboot.sh: one-shot first-boot setup for books + the free survival library.
#   1. waits for the Waypoint admin API
#   2. installs the Books app (Calibre-Web-Automated, service nomad_calibreweb) if missing
#   3. turns on web uploads in Books
#   4. gets the survival library: USB pack if one is plugged in, else download if online
#   5. imports it into Books with full metadata
# Exit 0 = done (marker written). Exit 75 = offline / not ready; systemd retries later.
set -uo pipefail
STORAGE=${NOMAD_STORAGE_PATH:-/opt/project-nomad/storage}
API=${NOMAD_API:-http://127.0.0.1:8080}
STATE_DIR=/var/lib/nomad; MARKER=$STATE_DIR/survival-library.done
LIB=$STORAGE/library/survival
BIN=$(dirname "$(readlink -f "$0")")
FETCH=$(command -v nomad-library-fetch || echo "$BIN/../nomad-library-fetch")
IMPORT=$(command -v nomad-library-import || echo "$BIN/../nomad-library-import")
CONTAINER=nomad_calibreweb
log(){ echo "[nomad-library] $*"; }
mkdir -p "$STATE_DIR" "$STORAGE/books-inbox" "$STORAGE/library"
[ -f "$MARKER" ] && { log "already done"; exit 0; }
[ -f /etc/nomad/disable-survival-library ] && { log "disabled by /etc/nomad/disable-survival-library"; exit 0; }

# 1. admin API
for i in $(seq 1 90); do curl -fsS "$API/api/health" >/dev/null 2>&1 || curl -fsS "$API/api/system/info" >/dev/null 2>&1 && break; sleep 10; done

# 2. Books app
if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  log "installing Books app"
  curl -fsS -X POST -H 'Content-Type: application/json' -d "{\"service_name\":\"$CONTAINER\"}" "$API/api/system/services/install" || true
  for i in $(seq 1 60); do [ "$(docker inspect -f '{{.State.Running}}' $CONTAINER 2>/dev/null)" = true ] && break; sleep 10; done
fi
[ "$(docker inspect -f '{{.State.Running}}' $CONTAINER 2>/dev/null)" = true ] || { log "Books app not running yet"; exit 75; }

# 3. enable uploads. Calibre-Web keeps it in app.db (table settings, column config_uploading);
#    the file is on the host under calibreweb/config, so edit it there with the container stopped.
APPDB=$STORAGE/calibreweb/config/app.db
for i in $(seq 1 30); do [ -f "$APPDB" ] && break; sleep 5; done
if [ -f "$APPDB" ] && ! python3 -c "import sqlite3,sys;sys.exit(0 if sqlite3.connect('$APPDB').execute('select config_uploading from settings').fetchone()[0] else 1)" 2>/dev/null; then
  docker stop $CONTAINER >/dev/null
  python3 -c "import sqlite3;c=sqlite3.connect('$APPDB');c.execute('update settings set config_uploading=1');c.commit()" && log "uploads enabled"
  docker start $CONTAINER >/dev/null; sleep 20
fi

# 4. library content
# TIER: essentials (default, ~small) or full; set NOMAD_LIBRARY_TIER=full in /etc/nomad/library.env to get everything.
[ -f /etc/nomad/library.env ] && . /etc/nomad/library.env
TIER=${NOMAD_LIBRARY_TIER:-essentials}
ONLINE=0; curl -fsSI --max-time 10 https://archive.org >/dev/null 2>&1 && ONLINE=1
PACK=$(find /media /mnt /run/media -maxdepth 4 -name 'nomad-survival-library-*.tar' 2>/dev/null | sort | tail -1)
if [ -n "$PACK" ]; then
  # a USB pack is local, so install all of it; personal-use titles need the internet
  log "using USB pack $PACK"; EXTRA=""; [ $ONLINE = 1 ] || EXTRA="--no-personal-use"
  PTIER=full; case "$PACK" in *-essentials.tar) PTIER=essentials;; esac
  python3 "$FETCH" --dest "$LIB" --from-pack "$PACK" --tier $PTIER $EXTRA || exit 75
elif [ $ONLINE = 1 ]; then
  log "online: downloading library ($TIER)"; python3 "$FETCH" --dest "$LIB" --tier "$TIER" || { log "some items failed; will retry"; exit 75; }
else
  log "offline and no USB pack; will retry"; exit 75
fi

# 5. import into Books
python3 "$IMPORT" --library "$LIB" --mode container || exit 75
date -Is > "$MARKER"; log "done"
