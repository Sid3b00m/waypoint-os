#!/usr/bin/env bash
# Apply a Waypoint OS update bundle in place (run as root from the unpacked bundle dir).
# Backs up every replaced file to /var/backups/waypoint-update/<time>/ first. Never touches wired network
# config, user data, or /etc/nomad/nomad.conf values (only appends new keys).
set -euo pipefail
B=$(cd "$(dirname "$0")" && pwd); TS=$(date +%Y%m%d-%H%M%S)
BK=/var/backups/waypoint-update/$TS; mkdir -p "$BK"
NOMAD_DIR=/opt/project-nomad; COMPOSE=$NOMAD_DIR/compose.yml
say(){ echo "[waypoint-update] $*"; echo "[$(date '+%F %T')] update $(cat "$B/VERSION"): $*" >> /var/log/nomad/update.log 2>/dev/null || true; }
mkdir -p /var/log/nomad
say "bundle $(cat "$B/VERSION"), backup in $BK"

# 1. packages (only when missing; needs internet)
missing=$(while read -r p; do [[ -n $p ]] && ! dpkg -s "$p" >/dev/null 2>&1 && echo "$p"; done < "$B/packages" || true)
if [[ -n $missing ]]; then
  say "installing packages: $missing"
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $missing >/dev/null || say "WARNING: package install failed ($missing)"
fi

# 2. host files (backup what changes)
changed=0
while IFS= read -r -d '' f; do
  rel=${f#"$B/root/"}; dst=/$rel
  if [[ -e $dst ]] && cmp -s "$f" "$dst"; then continue; fi
  [[ -e $dst ]] && { mkdir -p "$BK/files/$(dirname "$rel")"; cp -a "$dst" "$BK/files/$rel"; }
  install -D -m "$(stat -c %a "$f")" "$f" "$dst"; changed=$((changed+1)); echo "  updated $dst"
done < <(find "$B/root" -type f -print0)
say "$changed host file(s) updated"

# 3. nomad.conf: append keys that are new in this version (existing values untouched)
if [[ -f /etc/nomad/nomad.conf ]]; then
  cp -a /etc/nomad/nomad.conf "$BK/nomad.conf"
  while IFS= read -r line; do
    [[ $line =~ ^([A-Z_]+)= ]] || continue
    grep -q "^${BASH_REMATCH[1]}=" /etc/nomad/nomad.conf || { echo "$line" >> /etc/nomad/nomad.conf; say "nomad.conf: added ${BASH_REMATCH[1]}"; }
  done < "$B/nomad.conf.defaults"
fi

# 4. one-off migrations (idempotent)
for h in "$B"/hooks/*.sh; do [[ -f $h ]] && BK=$BK bash "$h"; done

# 5. systemd
systemctl daemon-reload
systemd-tmpfiles --create >/dev/null 2>&1 || true
while read -r u; do [[ -n $u && -f /usr/lib/systemd/system/$u ]] && systemctl enable --now "$u" >/dev/null 2>&1 && echo "  enabled $u"; done < "$B/enable"

# 6. Command Center: mounts + compiled app layered onto the current admin image
if [[ -f $COMPOSE ]]; then
  cp -a "$COMPOSE" "$BK/compose.yml"
  for m in "hotspot:/host/hotspot-state" "admin:/host/admin-state" "terminal:/host/terminal-sock" "ai:/host/ai-state" "library:/host/library-state"; do
    d=${m%%:*}; tgt=${m#*:}
    if grep -q "/var/lib/nomad/radio:/host/radio-state" "$COMPOSE" && ! grep -q "$tgt" "$COMPOSE"; then
      sed -i "s|^\( *\)- /var/lib/nomad/radio:/host/radio-state.*\$|&\n\1- /var/lib/nomad/$d:$tgt  # Waypoint|" "$COMPOSE"
      say "compose: added $tgt mount"
    fi
  done
fi
if [[ -f $B/admin-build.tgz && -f $COMPOSE ]]; then
  cur=$(docker inspect --format '{{.Config.Image}}' nomad_admin 2>/dev/null || awk '/container_name: nomad_admin/{f=1} f&&/image:/{print $2; exit}' "$COMPOSE")
  base=$(docker inspect --format '{{index .Config.Labels "waypoint.update.base"}}' "$cur" 2>/dev/null || true)
  [[ -z $base || $base == "<no value>" ]] && base=$cur
  ver=$(cut -d' ' -f1 "$B/VERSION"); tag="localhost/waypoint-os-admin:update-$ver"
  ctx=$(mktemp -d); mkdir "$ctx/app"; tar -C "$ctx/app" -xzf "$B/admin-build.tgz"
  # dependency changes need a full image build (scripts/build-admin-image.sh); a code-only update is layered.
  # Removed dependencies only (e.g. libzim moved out to zim-helper) are layered too, with npm prune.
  docker run --rm --entrypoint cat "$base" /app/package-lock.json > "$ctx/base-lock.json" 2>/dev/null || true
  deps=$(python3 - "$ctx/base-lock.json" "$B/admin-package-lock.json" <<'PY'
import json, sys
try:
    old = json.load(open(sys.argv[1]))["packages"]; new = json.load(open(sys.argv[2]))["packages"]
except Exception:
    print("changed"); sys.exit()
if old == new: print("same")
elif all(k in old and old[k].get("version") == v.get("version") for k, v in new.items() if k): print("removed-only")
else: print("changed")
PY
)
  if [[ $deps == same || $deps == removed-only ]]; then
    {
      if [[ -d $B/admin-extra/zim-helper ]]; then
        cp -r "$B/admin-extra" "$ctx/extra"
        printf 'FROM %s AS zimhelper\nWORKDIR /zim-helper\nCOPY extra/zim-helper/package.json extra/zim-helper/package-lock.json ./\nRUN npm ci --omit=dev --no-audit --no-fund\nCOPY extra/zim-helper/ ./\n' "$base"
      fi
      printf 'FROM %s\nLABEL waypoint.update.base="%s" waypoint.update.version="%s"\n' "$base" "$base" "$ver"
      # new-style bundle: start /app from a clean slate in this layer (the base image itself is untouched), so
      # files removed upstream (old pages, logos) do not linger; node_modules, assets and version.json stay
      [[ -d $B/admin-extra ]] && printf 'RUN find /app -mindepth 1 -maxdepth 1 ! -name node_modules ! -name storage ! -name assets ! -name version.json -exec rm -rf {} +\n'
      printf 'COPY app/ /app/\n'
      [[ $deps == removed-only ]] && printf 'RUN cd /app && (npm prune --omit=dev --offline --no-audit --no-fund || rm -rf node_modules/@openzim) && test ! -e node_modules/@openzim/libzim\n'
      if [[ -d $B/admin-extra/zim-helper ]]; then
        printf 'COPY --from=zimhelper /zim-helper /app/zim-helper\n'
        printf 'COPY extra/doc/ /usr/share/doc/waypoint-os/\nCOPY extra/docs/ /app/docs/\nCOPY extra/README.md /app/README.md\n'
        printf 'COPY extra/entrypoint.sh /usr/local/bin/entrypoint.sh\nRUN chmod +x /usr/local/bin/entrypoint.sh\n'
      fi
    } > "$ctx/Dockerfile"
    say "building $tag on top of $base (dependencies: $deps)"
    docker build -q -t "$tag" "$ctx" >/dev/null
    sed -i "s|^\( *image:\) *localhost/waypoint-os-admin:.*|\1 $tag|" "$COMPOSE"
    grep -q "image: $tag" "$COMPOSE" || { say "ERROR: could not point compose at $tag"; exit 1; }
  else
    say "WARNING: admin dependencies changed; skipped the Command Center update (needs a full image build)"
  fi
  rm -rf "$ctx"
fi
if [[ -f $COMPOSE ]]; then
  docker compose -p project-nomad -f "$COMPOSE" up -d admin 2>&1 | tail -3
  for i in $(seq 1 60); do code=$(curl -s -o /dev/null -w '%{http_code}' -m 3 http://127.0.0.1:8080/ || true); [[ $code =~ ^(200|302)$ ]] && break; sleep 3; done
  say "Command Center answers HTTP ${code:-none}"
fi

# 7. feature post-steps
/usr/lib/nomad/nomad-admin boot || true      # first-boot style: makes an admin password only if none exists
# the ttyd package auto-starts its own loopback-TCP service; we only want our socket-only one
systemctl disable --now ttyd.service >/dev/null 2>&1 || true; systemctl mask ttyd.service >/dev/null 2>&1 || true
systemctl restart nomad-terminal.service 2>/dev/null || true
/usr/lib/nomad/nomad-ai boot || true            # records whether the GPU set changed since AI was set up (changes nothing)
/usr/lib/nomad/hwdetect/nomad-hwdetect wifi --write || true
systemctl restart nomad-hotspot.service || true
systemctl try-restart nomad-portal.service || true
say "done. Roll back: copy $BK/files/* back to /, restore $BK/compose.yml, docker compose up -d admin"
