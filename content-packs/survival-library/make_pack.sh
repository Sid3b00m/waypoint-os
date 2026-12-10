#!/usr/bin/env bash
# make_pack.sh <library-dir> [out-dir]      TIER=essentials ./make_pack.sh ... for the small pack
# Builds an offline content pack (plain tar: PDFs/EPUBs don't compress) for USB installs,
# plus SHA256SUMS. Use with: nomad-library-fetch --from-pack <tar>
set -euo pipefail
LIB=${1:?library dir with catalog.json}; OUT=${2:-.}
VER=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['spec_version'])" "$LIB/catalog.json")
TIER=${TIER:-full}
NAME=nomad-survival-library-$VER; [ "$TIER" = essentials ] && NAME=$NAME-essentials
STAGE=$(mktemp -d); trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/$NAME"
( cd "$LIB" && python3 - "$STAGE/$NAME" "$TIER" <<'PY'
import json,os,sys,shutil
dst=sys.argv[1]; c=json.load(open('catalog.json'))
if sys.argv[2]=='essentials': c['items']=[i for i in c['items'] if i.get('tier')=='essentials']; c['pack_tier']='essentials'

c['items']=[i for i in c['items'] if i.get('redistributable',True)]
for it in c['items']:
    os.makedirs(os.path.join(dst,os.path.dirname(it['path'])),exist_ok=True)
    os.link(it['path'],os.path.join(dst,it['path'])) if os.stat('.').st_dev==os.stat(dst).st_dev else shutil.copy2(it['path'],os.path.join(dst,it['path']))
json.dump(c,open(os.path.join(dst,'catalog.json'),'w'),indent=2)
with open(os.path.join(dst,'SHA256SUMS'),'w') as f:
    for it in c['items']: f.write(f"{it['sha256']}  {it['path']}\n")
with open(os.path.join(dst,'LICENSES.md'),'w') as f:
    f.write('# Waypoint Free Survival Library: licenses\n\nEvery item is a US government work, in the US public domain, or CC BY-SA 4.0 (Wikibooks; attribution = page history at the source link). Personal-use-only titles (Hesperian) are NOT in this pack.\n\n| Title | Author | Year | License | Source |\n|---|---|---|---|---|\n')
    for it in c['items']: f.write(f"| {it['title']} | {it['author']} | {it['year']} | {it['license']} | {it.get('info_url') or it['source_url']} |\n")
PY
)
mkdir -p "$OUT"
tar -C "$STAGE" -cf "$OUT/$NAME.tar" "$NAME"
( cd "$OUT" && sha256sum "$NAME.tar" > "$NAME.tar.sha256" )
echo "$OUT/$NAME.tar ($(du -h "$OUT/$NAME.tar" | cut -f1))"
