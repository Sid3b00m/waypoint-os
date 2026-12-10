#!/usr/bin/env bash
# Build the Command Center (admin) image from OUR work tree (includes uncommitted dashboard changes),
# then save it as a docker-archive for the ISO. Needs a Docker daemon (or buildx) on the build host.
# Usage: build-admin-image.sh <nomad-clone dir> <out.tar> <image ref>
set -euo pipefail
SRC=$1; OUT=$2; REF=$3
SNAP=$(mktemp -d)
rsync -a --exclude iso --exclude node_modules --exclude .git --exclude content-packs --exclude radio-ai-gateway "$SRC/" "$SNAP/"
VCS=$(git -C "$SRC" rev-parse --short HEAD 2>/dev/null || echo unknown)
DIRTY=$(git -C "$SRC" status --porcelain -- admin collections zim-helper 2>/dev/null | wc -l)
docker build --pull -t "$REF" --build-arg VERSION="${REF##*:}" --build-arg VCS_REF="$VCS${DIRTY:+-dirty$DIRTY}" \
   --build-arg BUILD_DATE="$(date -u +%FT%TZ)" -f "$SNAP/Dockerfile" "$SNAP"
docker save -o "$OUT.tmp" "$REF" && mv "$OUT.tmp" "$OUT"
docker image inspect --format '{{.Id}}' "$REF" > "$OUT.digest"
rm -rf "$SNAP"; echo "built $REF -> $OUT"
