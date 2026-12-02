#!/usr/bin/env bash
# Fetch container images WITHOUT a Docker daemon (skopeo) into docker-archive tarballs.
# Usage: fetch-images.sh <images.list> <outdir>
# Writes <outdir>/<name>.tar and <outdir>/images.lock (name ref digest sha256-of-tar).
# If images.lock already exists next to images.list, digests are pinned from it (reproducible).
set -euo pipefail
LIST=$1; OUT=$2; LOCK_IN="$(dirname "$LIST")/images.lock"
mkdir -p "$OUT"; : > "$OUT/images.lock.new"
grep -vE '^\s*(#|$)' "$LIST" | while read -r name ref; do
  if [[ $ref == build:* ]]; then   # locally built (scripts/build-admin-image.sh); just record it
    ref=${ref#build:}; tar="$OUT/$name.tar"
    [[ -s $tar ]] || { echo "missing locally built image $tar"; exit 1; }
    echo "$name $ref $(cat "$tar.digest" 2>/dev/null || echo local) $(sha256sum "$tar" | cut -d' ' -f1)" >> "$OUT/images.lock.new"
    continue
  fi
  pinned=""
  [[ -f $LOCK_IN ]] && pinned=$(awk -v n="$name" '$1==n{print $3}' "$LOCK_IN")
  if [[ -z $pinned ]]; then
    pinned=$(skopeo inspect --override-os linux --override-arch amd64 --format '{{.Digest}}' "docker://$ref")
  fi
  repo=${ref%:*}
  tar="$OUT/$name.tar"
  if [[ ! -s $tar || ! -f $tar.digest || $(cat "$tar.digest") != "$pinned" ]]; then
    echo ">> $name: $ref@$pinned"
    rm -f "$tar"
    for try in 1 2 3 4; do
      skopeo copy --retry-times 3 --override-os linux --override-arch amd64 \
        "docker://$repo@$pinned" "docker-archive:$tar:$ref" && break
      echo "retry $try"; sleep $((try*5)); rm -f "$tar"
    done
    echo "$pinned" > "$tar.digest"
  else
    echo "== $name cached ($pinned)"
  fi
  echo "$name $ref $pinned $(sha256sum "$tar" | cut -d' ' -f1)" >> "$OUT/images.lock.new"
done
mv "$OUT/images.lock.new" "$OUT/images.lock"
