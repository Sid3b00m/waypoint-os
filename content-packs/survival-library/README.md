# Waypoint Free Survival Library (content pack)

245 books, ~2.5 GB (spec 2026-12-01b, `collections/survival-library.json`): US military manuals
(Distribution A), other US federal works (FEMA, CERT, EPA, NWCG, CISA, 47 CFR, USDA, NOAA/NWS, USPHS,
ORNL), 55 USDA Farmers' Bulletins, US public-domain classics from Project Gutenberg and the Internet
Archive (published before 1931), and 5 CC BY-SA Wikibooks (bundled in `bundled/`). The build scripts
also know 2 Hesperian guides that are personal-use only (`redistributable: false`); they are listed in
`iso_excluded_ids` and are not part of the published collection, the ISO or any pack (247 - 2 = 245). Nothing comes from shadow libraries. Licenses are checked at build/harvest time
using the Gutenberg RDF `dcterms:rights`, Internet Archive metadata, or US-government authorship.

**Tiers.** `essentials` has 130 items (~565 MB) and is the first-boot default. `full` has all 245.
Each item has a `tier` field; `nomad-library-fetch --tier full` gets everything.

**Internet Archive homestead set** (`ia_homestead.json`) was built with `ia_harvest.py` (subject
searches in agricultural-library collections plus `usda-farmersbulletin`) and `ia_targeted.py`
(named classics), then reviewed by hand. Rules: pre-1931 US publications or US federal works. No
`inlibrary` / `printdisabled` / lending items. PDFs are at most 60 MB. The build checks each file's
md5 against IA metadata.

The ISO ships only the manifest `collections/survival-library.json` (~74 KB). Content is fetched on
first boot (online) or unpacked from a USB pack (offline).

| File | What it does |
|---|---|
| `sources.py` | Curated source list, tiers, category labels, documented exclusions |
| `ia_homestead.json` | Reviewed Internet Archive homestead list (license evidence per item) |
| `ia_harvest.py`, `ia_targeted.py` | Maintainer tools that produced the IA candidates |
| `bundled/` | Wikibooks HTML snapshots that ship in the ISO (copied, not downloaded) |
| `build_library.py` | Maintainer tool: download, license-check, sha256, write `catalog.json` |
| `export_collection.py` | Write `collections/survival-library.json` from a built catalog (optionally with `--mirror URL`) |
| `make_pack.sh` | Build the offline pack `nomad-survival-library-<ver>.tar` + `SHA256SUMS` + `LICENSES.md` |
| `nomad-library-fetch` | On-device: download (mirror -> source -> alt mirror) or `--from-pack`, verify sha256 |
| `nomad-library-import` | On-device: add to the Books app with title/author/tags/license via `calibredb` (or copy to the drop folder) |
| `firstboot/` | `nomad-library-firstboot.sh` + systemd unit: install Books, enable uploads, fetch, import; retries every 15 min while offline |

## Maintainer workflow
```sh
python3 build_library.py --out /workspace/nomad-content/library
python3 export_collection.py /workspace/nomad-content/library/catalog.json [--mirror https://<your-host>/nomad-survival-library]
./make_pack.sh /workspace/nomad-content/library /workspace/nomad-content/packs              # full pack
TIER=essentials ./make_pack.sh /workspace/nomad-content/library /workspace/nomad-content/packs  # small pack
```
Host the unpacked library (same relative paths) at the mirror URL so devices aren't depending on
Gutenberg / Army / archive.org being up, and so hashes stay stable. Gutenberg regenerates EPUBs now
and then; without a mirror a changed file is rejected unless `--allow-updated-gutenberg` is passed.

## Install layout expected on the device (for the ISO build)
- `/usr/local/bin/nomad-library-fetch`, `/usr/local/bin/nomad-library-import`
- `/usr/local/lib/nomad/nomad-library-firstboot.sh`, `/etc/systemd/system/nomad-library-firstboot.service` (enabled)
- `/opt/project-nomad/collections/survival-library.json`
- `/opt/project-nomad/content-packs/survival-library/bundled/*.html` (Wikibooks, ~3 MB; the fetcher copies these)
- Optional `/etc/nomad/library.env` with `NOMAD_LIBRARY_TIER=full`
- Content: `/opt/project-nomad/storage/library/survival/<category>/<id>.<pdf|epub|html>` (mounted read-only into Books at `/nomad-library`)
- Opt out: `touch /etc/nomad/disable-survival-library`

## User-owned books
See `admin/docs/supply-depot-apps.md` (Books section). Upload button in the Books app, the
watched `storage/books-inbox` drop folder (also visible in File Browser as `books-inbox`), or a
network share pointed at that folder. Optional Samba share:
```ini
[books-inbox]
   path = /opt/project-nomad/storage/books-inbox
   browseable = yes
   writable = yes
   force user = 1000
   force group = 1000
   create mask = 0664
   valid users = @nomad
```
(Samba isn't part of stock Waypoint; add `samba` to the ISO package list if you want this.)
