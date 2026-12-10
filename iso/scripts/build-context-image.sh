#!/usr/bin/env bash
# Build a small image from a Dockerfile context in our tree (the updater and disk-collector sidecars),
# then save it as a docker-archive for the ISO, so the ISO pulls nothing from the upstream project's
# registry. Needs a Docker daemon on the build host (same as build-admin-image.sh).
# Usage: build-context-image.sh <context dir> <out.tar> <image ref>
set -euo pipefail
CTX=$1; OUT=$2; REF=$3
[[ -f $CTX/Dockerfile ]] || { echo "no Dockerfile in $CTX"; exit 1; }
docker build --pull -t "$REF" "$CTX"
docker save -o "$OUT.tmp" "$REF" && mv "$OUT.tmp" "$OUT"
docker image inspect --format '{{.Id}}' "$REF" > "$OUT.digest"
echo "built $REF -> $OUT"
