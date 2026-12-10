#!/usr/bin/env bash
# Build an in-place update bundle for an installed Waypoint OS machine (no ISO needed).
#   iso/deploy/make-bundle.sh [--no-admin] [OUT_DIR]
# Bundle = host files from iso/overlay + hwdetect, the compiled Command Center (admin/build, layered onto the
# machine's current admin image on the target), and install.sh. Apply it with install.sh on the target
# (C:\waypoint-test\bm-deploy.py does upload + install over SSH).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ISO=$(dirname "$HERE"); ROOT=$(dirname "$ISO")
ADMIN=1; [[ ${1:-} == --no-admin ]] && { ADMIN=0; shift; }
OUT=${1:-$ROOT/deploy-bundles}
SHA=$(git -C "$ROOT" rev-parse --short HEAD); DIRTY=$(git -C "$ROOT" status --porcelain -- admin iso | grep -v '^??' | wc -l || true)
NAME="waypoint-update-$SHA"; [[ $DIRTY != 0 ]] && NAME+=-dirty
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
B=$STAGE/$NAME; mkdir -p "$B/root"
# host files: only appliance-owned paths (never user config such as /etc/nomad/nomad.conf, which install.sh merges)
( cd "$ISO/overlay" && tar --exclude __pycache__ -cf - usr/lib/nomad usr/lib/systemd/system usr/lib/tmpfiles.d \
    etc/NetworkManager etc/modprobe.d ) | tar -C "$B/root" -xf -
# live-session / installer-only files do not belong on an installed machine
rm -f "$B"/root/usr/lib/nomad/{nomad-autoinstall,nomad-live-session,calamares-session,nomad-target-finalize} \
      "$B"/root/usr/lib/systemd/system/nomad-live.service
mkdir -p "$B/root/usr/lib/nomad/hwdetect"
( cd "$ISO/hwdetect" && tar --exclude tests --exclude __pycache__ -cf - . ) | tar -C "$B/root/usr/lib/nomad/hwdetect" -xf -
cp "$ISO/overlay/etc/nomad/nomad.conf" "$B/nomad.conf.defaults"
cp "$HERE/install.sh" "$B/install.sh"; chmod 755 "$B/install.sh"
cp -r "$HERE/hooks" "$B/hooks" 2>/dev/null || true
printf '%s\n' dnsmasq-base rfkill iw wireless-regdb ttyd > "$B/packages"
printf '%s\n' nomad-hotspot.service nomad-hotspot-ctl.path nomad-radio-ctl.path nomad-admin-init.service nomad-admin-ctl.path nomad-terminal.service nomad-ai-boot.service nomad-ai-ctl.path nomad-library-ctl.path > "$B/enable"
if [[ $ADMIN == 1 ]]; then
  ( cd "$ROOT/admin" && node ace build >/dev/null )
  tar -C "$ROOT/admin/build" --exclude node_modules --exclude tests -czf "$B/admin-build.tgz" .
  cp "$ROOT/admin/package-lock.json" "$B/admin-package-lock.json"
  # the GPL-3.0 ZIM reader runs as a separate program next to the Command Center (built on the target)
  if [[ -d $ROOT/zim-helper ]]; then
    mkdir -p "$B/admin-extra/zim-helper"
    ( cd "$ROOT/zim-helper" && cp package.json package-lock.json zim-helper.mjs LICENSE README.md "$B/admin-extra/zim-helper/" )
  fi
  # files the full image build ships outside /app/build: entrypoint, license texts, in-app docs
  mkdir -p "$B/admin-extra/doc"
  for f in LICENSE NOTICE THIRD_PARTY_LICENSES.md; do [[ -f $ROOT/$f ]] && cp "$ROOT/$f" "$B/admin-extra/doc/"; done
  cp "$ROOT/install/entrypoint.sh" "$B/admin-extra/entrypoint.sh"
  cp -r "$ROOT/admin/docs" "$B/admin-extra/docs"; cp "$ROOT/README.md" "$B/admin-extra/README.md"
fi
cp "$HERE"/migrate-*.sh "$B/" 2>/dev/null || true
echo "$SHA $(date -u +%FT%TZ) dirty=$DIRTY" > "$B/VERSION"
mkdir -p "$OUT"; tar -C "$STAGE" -czf "$OUT/$NAME.tar.gz" "$NAME"
ls -l "$OUT/$NAME.tar.gz"; echo "$OUT/$NAME.tar.gz"
