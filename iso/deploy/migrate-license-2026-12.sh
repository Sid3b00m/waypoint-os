#!/usr/bin/env bash
# One-off migration for boxes installed before the licensing fixes (Redis -> Valkey, Books guest proxy).
# Run as root AFTER install.sh from the same bundle:   migrate-license-2026-12.sh <backup-dir> <step>
#   steps: record   save the Redis data dir listing/checksums, container mounts and the Books setup into the backup
#          valkey   test whether Valkey 9.2 loads the Redis dump; switch compose to Valkey (copied data or a fresh
#                   dir); the old Redis container and /opt/project-nomad/redis are kept, only stopped
#          books    Books behind nomad_books_proxy: old Calibre-Web container renamed + stopped (kept), new one
#                   created by the Command Center on 127.0.0.1:8421, guest view+download, no sign-up
# Deletes nothing. Never pulls ghcr.io images (only docker.io valkey/valkey and nginx).
set -euo pipefail
BK=${1:?backup dir}; STEP=${2:?step}
NOMAD=/opt/project-nomad; COMPOSE=$NOMAD/compose.yml
VALKEY_IMG=docker.io/valkey/valkey:9.2-alpine
log(){ echo "[migrate] $*"; echo "[$(date '+%F %T')] migrate-license $STEP: $*" >> /var/log/nomad/update.log 2>/dev/null || true; }
mkdir -p "$BK/migrate"; chmod 700 "$BK"

case $STEP in
record)
  { echo "# Redis data dir before the Valkey switch"; ls -la --time-style=full-iso $NOMAD/redis; echo; du -sh $NOMAD/redis
    find $NOMAD/redis -type f -exec sha256sum {} + ; echo
    docker inspect -f '{{.Name}} {{.Config.Image}} {{json .Mounts}}' nomad_redis; } > "$BK/migrate/redis-volume.txt" 2>&1
  docker exec nomad_redis redis-cli INFO keyspace > "$BK/migrate/redis-keyspace.txt" 2>&1 || true
  docker exec nomad_redis redis-cli INFO server | grep -E 'redis_version|rdb' >> "$BK/migrate/redis-keyspace.txt" 2>&1 || true
  docker inspect nomad_calibreweb > "$BK/migrate/calibreweb-container.json" 2>/dev/null || true
  ls -la $NOMAD/storage/calibreweb/config/ > "$BK/migrate/calibreweb-config-ls.txt" 2>&1 || true
  cp -a $NOMAD/storage/calibreweb/config/app.db "$BK/migrate/calibreweb-app.db" 2>/dev/null || true
  log "recorded Redis volume and Books setup in $BK/migrate"
  ;;
valkey)
  grep -q '^  valkey:' "$COMPOSE" && { log "compose already uses Valkey"; exit 0; }
  docker pull -q "$VALKEY_IMG" >/dev/null
  # fresh RDB snapshot, then try it on a COPY with a throwaway Valkey
  docker exec nomad_redis redis-cli SAVE >/dev/null || true
  T=$(mktemp -d /var/tmp/valkey-rdbtest.XXXX); cp -a $NOMAD/redis/. "$T/"; chown -R 999:999 "$T"
  docker run -d --name waypoint-valkey-rdbtest -v "$T:/data" "$VALKEY_IMG" valkey-server --save '' --appendonly no >/dev/null
  sleep 4
  docker logs waypoint-valkey-rdbtest > "$BK/migrate/valkey-rdbtest.log" 2>&1 || true
  ok=0; size=$(docker exec waypoint-valkey-rdbtest valkey-cli DBSIZE 2>/dev/null || echo x)
  if grep -qiE 'DB loaded from disk|Done loading RDB' "$BK/migrate/valkey-rdbtest.log" && [[ $size =~ ^[0-9]+$ ]]; then ok=1; fi
  [[ ! -s $T/dump.rdb ]] && ok=fresh
  docker stop waypoint-valkey-rdbtest >/dev/null; docker rm waypoint-valkey-rdbtest >/dev/null   # throwaway test container
  log "valkey rdb test: result=$ok keys=$size (log in $BK/migrate/valkey-rdbtest.log)"
  mkdir -p $NOMAD/valkey
  if [[ $ok == 1 ]]; then cp -a "$T"/. $NOMAD/valkey/; log "Valkey starts from a copy of the Redis data"
  else log "Valkey starts on a fresh data dir (Redis dump not loadable or empty); Redis data kept in $NOMAD/redis"; fi
  chown -R 999:999 $NOMAD/valkey
  echo "$T" > "$BK/migrate/valkey-rdbtest-dir.txt"
  cp -a "$COMPOSE" "$BK/migrate/compose.before-valkey.yml"
  python3 - "$COMPOSE" <<'PY'
import re, sys
p = sys.argv[1]; t = open(p).read()
t = t.replace("      - REDIS_HOST=redis\n", "      - REDIS_HOST=valkey\n")
t = re.sub(r"(depends_on:\n(?:.*\n)*?\s+)redis:\n", r"\1valkey:\n", t, count=1)
blk = re.search(r"(?m)^  redis:\n(?:^(?:    .*|\s*)\n)+", t)
assert blk, "redis service block not found"
new = ("  valkey:\n"
       "    # Valkey 9.2 (BSD-3-Clause) replaces Redis 7.4 (RSALv2/SSPL); same protocol, REDIS_* env names stay\n"
       "    image: docker.io/valkey/valkey:9.2-alpine\n"
       "    container_name: nomad_valkey\n"
       "    logging: *default-logging\n"
       "    restart: unless-stopped\n"
       "    volumes:\n"
       "      - /opt/project-nomad/valkey:/data # Valkey data (old Redis data kept in /opt/project-nomad/redis)\n"
       "    healthcheck:\n"
       "      test: [\"CMD\", \"valkey-cli\", \"ping\"]\n"
       "      interval: 30s\n"
       "      timeout: 10s\n"
       "      retries: 3\n")
t = t[:blk.start()] + new + t[blk.end():]
assert "REDIS_HOST=valkey" in t and "redis:" not in t.split("x-logging")[-1].replace("redis-cli", ""), "compose edit incomplete"
open(p, "w").write(t)
PY
  grep -q "logging: \*default-logging" "$BK/migrate/compose.before-valkey.yml" || sed -i '/^    logging: \*default-logging$/d' "$COMPOSE"
  docker compose -p project-nomad -f "$COMPOSE" config -q
  docker update --restart=no nomad_redis >/dev/null; docker stop nomad_redis >/dev/null
  docker compose -p project-nomad -f "$COMPOSE" up -d valkey admin 2>&1 | tail -4
  log "compose switched to Valkey; nomad_redis stopped (container + $NOMAD/redis kept)"
  ;;
books)
  # 1) take the old container out of the way without deleting it
  if docker inspect nomad_calibreweb >/dev/null 2>&1 && docker inspect -f '{{json .HostConfig.PortBindings}}' nomad_calibreweb | grep -q '"HostIp":""\|"HostPort":"8420"'; then
    docker update --restart=no nomad_calibreweb >/dev/null; docker stop nomad_calibreweb >/dev/null
    docker rename nomad_calibreweb nomad_calibreweb_pre_proxy
    log "old Books container stopped and kept as nomad_calibreweb_pre_proxy"
  fi
  # 2) the dashboard copy of the Books admin password moves into this root-only backup (kept, not deleted)
  if [[ -f /etc/nomad/dashboard/books.env ]]; then mv /etc/nomad/dashboard/books.env "$BK/migrate/dashboard-books.env"; log "dashboard books.env moved to $BK/migrate"; fi
  [[ -f /etc/nomad/credentials.env ]] && sed -i 's/^BOOKS_URL_PORT=8420$/BOOKS_URL_PORT=8421/' /etc/nomad/credentials.env && chmod 600 /etc/nomad/credentials.env
  log "books: next, ask the Command Center to (re)create Books (installs nomad_books_proxy first)"
  ;;
*) echo "unknown step $STEP"; exit 2;;
esac
