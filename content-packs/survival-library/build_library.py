#!/usr/bin/env python3
"""Build (download + verify) the Waypoint free survival library and write catalog.json.

Usage: build_library.py --out /workspace/nomad-content/library [--jobs 4]
Re-runnable: files already present with a recorded sha256 are kept.
"""
import argparse, concurrent.futures as cf, hashlib, json, os, re, shutil, sys, time, urllib.parse, urllib.request
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sources as S

UA = "Mozilla/5.0 (X11; Linux x86_64) Waypoint-library-builder/1.0"
GOV_HINTS = re.compile(r"USDA|Office of Civil Defense|Forest Service|Signal Corps|US Army|Agricultur", re.I)

def fetch(url, dest, timeout=180):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    tmp = dest + ".part"
    with urllib.request.urlopen(req, timeout=timeout) as r, open(tmp, "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b: break
            f.write(b)
    os.replace(tmp, dest)

def sniff(path):
    with open(path, "rb") as f: head = f.read(8)
    if head.startswith(b"%PDF"): return "pdf"
    if head.startswith(b"PK"): return "epub"
    return None

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
    return h.hexdigest()

def gutenberg_rights(gid):
    url = f"https://gutenberg.pglaf.org/cache/epub/{gid}/pg{gid}.rdf"
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    rdf = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
    m = re.search(r"<dcterms:rights>(.*?)</dcterms:rights>", rdf, re.S)
    t = re.search(r"<dcterms:title>(.*?)</dcterms:title>", rdf, re.S)
    return (m.group(1).strip() if m else ""), (t.group(1).strip() if t else "")

def norm_title(t):
    t = re.sub(r"\(.*?\)|\[.*?\]", " ", (t or "").lower())
    t = re.split(r"[:;]", t)[0]
    t = re.sub(r"[^a-z0-9]+", " ", t).strip()
    return re.sub(r"^(the|a|an) ", "", t)

def ia_items():
    p = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ia_homestead.json")
    if not os.path.exists(p): return
    for r in json.load(open(p))["items"]:
        ident = r["ia_identifier"]
        yield dict(id="ia-" + re.sub(r"[^a-z0-9]+", "-", ident.lower()).strip("-")[:60], title=r["title"], author=r["author"],
                   year=r["year"], category=r["category"],
                   source_url=f"https://archive.org/download/{ident}/{urllib.parse.quote(r['file'])}", mirror_urls=[],
                   license=r["license"], license_evidence=r["license_evidence"], notes=r.get("notes", ""),
                   collection="usda-farmers-bulletins" if r.get("kind") == "bulletin" else "internet-archive-pd",
                   info_url=f"https://archive.org/details/{ident}", ia_identifier=ident, ia_md5=r.get("md5"),
                   tier=r.get("tier", "full"), prechecked=True)

def items():
    for (iid, title, author, year, cat, url, mirror, lic, notes) in S.MILITARY + S.GOV:
        yield dict(id=iid, title=title, author=author, year=year, category=cat, source_url=url,
                   mirror_urls=[mirror] if mirror else [], license=lic, notes=notes,
                   collection="us-military" if (iid, title) in [(m[0], m[1]) for m in S.MILITARY] else "us-government")
    for (iid, title, author, year, cat, url) in S.IA_PD:
        ident = url.split("/download/")[1].split("/")[0]
        yield dict(id=iid, title=title, author=author, year=year, category=cat, source_url=url, mirror_urls=[],
                   license=S.PD_US, notes="", collection="internet-archive-pd",
                   info_url=f"https://archive.org/details/{ident}", ia_identifier=ident)
    for (gid, title, author, year, cat) in S.GUTENBERG:
        yield dict(id=f"gutenberg-{gid}", title=title, author=author, year=year, category=cat,
                   source_url=f"https://www.gutenberg.org/cache/epub/{gid}/pg{gid}-images-3.epub",
                   mirror_urls=[f"https://gutenberg.pglaf.org/cache/epub/{gid}/pg{gid}-images-3.epub"],
                   license=(S.PD_GOV if GOV_HINTS.search(author) and year >= 1931 else S.PD_US),
                   notes="", collection="project-gutenberg", gutenberg_id=gid,
                   info_url=f"https://www.gutenberg.org/ebooks/{gid}")
    for (iid, title, author, year, cat, info, fname, lic) in S.BUNDLED:
        yield dict(id=iid, title=title, author=author, year=year, category=cat, source_url=info, mirror_urls=[],
                   license=lic, notes="Rendered snapshot of the live wiki book; ships inside the ISO (bundled/).",
                   collection="wikibooks", info_url=info, bundled_file=fname)
    for (iid, title, author, year, cat, url, lic, notes) in S.NONREDIST:
        ident = url.split("/download/")[1].split("/")[0]
        yield dict(id=iid, title=title, author=author, year=year, category=cat, source_url=url, mirror_urls=[],
                   license=lic, notes=notes, collection="hesperian", info_url=f"https://archive.org/details/{ident}",
                   redistributable=False, personal_use_only=True, commercial_use_ok=False)
    yield from ia_items()

def ia_check(ident):
    req = urllib.request.Request(f"https://archive.org/metadata/{ident}", headers={"User-Agent": UA})
    m = json.load(urllib.request.urlopen(req, timeout=60)).get("metadata", {})
    return m.get("possible-copyright-status") or m.get("licenseurl") or m.get("rights") or ""

def process(it, out):
    d = os.path.join(out, it["category"]); os.makedirs(d, exist_ok=True)
    # license verification
    if "gutenberg_id" in it:
        rights, _ = gutenberg_rights(it["gutenberg_id"])
        it["license_evidence"] = f"Project Gutenberg RDF dcterms:rights = '{rights}'"
        if "Public domain in the USA" not in rights:
            raise RuntimeError(f"not PD per Gutenberg: {rights!r}")
    elif it.get("prechecked"):
        pass  # license checked from IA metadata at harvest time (ia_harvest.py); evidence carried in ia_homestead.json
    elif it.get("bundled_file"):
        it["license_evidence"] = "Wikibooks content is licensed CC BY-SA 4.0 (site footer); attribution = page history at info_url"
    elif it.get("personal_use_only"):
        it["license_evidence"] = "Copyright Hesperian; publisher notice in the book permits free / at-cost non-commercial copying. Treated as personal download only."
    elif "ia_identifier" in it:
        it["license_evidence"] = f"Internet Archive metadata: {ia_check(it['ia_identifier'])!r}; US publication {it['year']} (pre-1931)"
    else:
        it["license_evidence"] = "US federal government publication" + (" marked Distribution A" if it["collection"] == "us-military" else "")
    if it.get("bundled_file"):
        src = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bundled", it["bundled_file"])
        dest = os.path.join(d, it["bundled_file"]); shutil.copy2(src, dest)
        it.update(format="html", filename=it["bundled_file"], path=f"{it['category']}/{it['bundled_file']}",
                  bundled_path=f"bundled/{it['bundled_file']}", size_bytes=os.path.getsize(dest), sha256=sha256(dest),
                  redistributable=True)
        it.setdefault("tier", "essentials"); return it
    errors = []
    for url in [it["source_url"]] + it["mirror_urls"]:
        ext = "epub" if url.endswith(".epub") else "pdf"
        dest = os.path.join(d, f"{it['id']}.{ext}")
        if os.path.exists(dest) and sniff(dest) == ext:
            break
        try:
            fetch(url, dest)
            if sniff(dest) != ext:
                os.remove(dest); raise RuntimeError("bad content type (not %s)" % ext)
            if it.get("ia_md5"):
                h = hashlib.md5(open(dest, "rb").read()).hexdigest()
                if h != it["ia_md5"]: os.remove(dest); raise RuntimeError("md5 mismatch vs IA metadata")
            it["downloaded_from"] = url
            break
        except Exception as e:
            errors.append(f"{url}: {e}")
    else:
        raise RuntimeError("; ".join(errors))
    it.update(format=ext, filename=os.path.basename(dest), path=f"{it['category']}/{os.path.basename(dest)}",
              size_bytes=os.path.getsize(dest), sha256=sha256(dest))
    it.setdefault("redistributable", True)
    it.setdefault("tier", "essentials" if it["id"] in S.ESSENTIALS else "full")
    for k in ("prechecked", "ia_md5"): it.pop(k, None)
    return it

def dedupe(all_items):
    """Same book from two sources: keep Gutenberg EPUB > government > IA scan."""
    pref = {"project-gutenberg": 0, "us-military": 1, "us-government": 1, "wikibooks": 2, "hesperian": 2,
            "internet-archive-pd": 3, "usda-farmers-bulletins": 3}
    def names(a): return {w for w in re.findall(r"[a-z]{4,}", (a or "").lower())} - {"anonymous", "unknown", "united", "states", "department", "agriculture"}
    groups, dropped, keep = {}, [], set()
    ids = {it["id"] for it in all_items}
    for it in list(all_items):
        if it["id"] in S.DUPLICATE_OF and S.DUPLICATE_OF[it["id"]] in ids:
            dropped.append({"id": it["id"], "title": it["title"], "duplicate_of": S.DUPLICATE_OF[it["id"]]}); all_items.remove(it)
    for it in all_items:
        k = norm_title(it["title"]); k = S.DEDUPE_ALIASES.get(k, k)
        for j, cur in enumerate(groups.setdefault(k, [])):
            if names(cur["author"]) & names(it["author"]) or not names(cur["author"]) or not names(it["author"]):
                a, b = (cur, it) if pref.get(cur["collection"], 9) <= pref.get(it["collection"], 9) else (it, cur)
                groups[k][j] = a; dropped.append({"id": b["id"], "title": b["title"], "duplicate_of": a["id"]}); break
        else:
            groups[k].append(it)
    keep = {id(v) for g in groups.values() for v in g}
    return [it for it in all_items if id(it) in keep], dropped

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--out", required=True); ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)
    ok, bad = [], []
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        uniq, dups = dedupe(list(items()))
        for d in dups: print(f"DUP  {d['id']} -> {d['duplicate_of']}")
        futs = {ex.submit(process, it, a.out): it for it in uniq}
        for f in cf.as_completed(futs):
            it = futs[f]
            try:
                r = f.result(); ok.append(r); print(f"OK   {r['id']} {r['size_bytes']/1e6:.1f}MB", flush=True)
            except Exception as e:
                bad.append({"id": it["id"], "title": it["title"], "error": str(e)}); print(f"FAIL {it['id']}: {e}", flush=True)
    order = {c: i for i, c in enumerate(["survival-general","bushcraft-shelter","scouting-fieldcraft","first-aid-medical","water-sanitation-hygiene","food-preservation","food-cooking","foraging-plants","knots-rope-rigging","navigation-weather-comms","preparedness-disaster","radio-comms","trapping-fishing"] + [c for c in S.CATEGORY_LABELS if c.startswith("homestead-")])}
    ok.sort(key=lambda r: (order.get(r["category"], 99), r["title"]))
    cats = {}
    for r in ok: cats.setdefault(r["category"], [0, 0]); cats[r["category"]][0] += 1; cats[r["category"]][1] += r["size_bytes"]
    tiers = {t: {"count": sum(1 for r in ok if r["tier"] == t), "size_bytes": sum(r["size_bytes"] for r in ok if r["tier"] == t)} for t in ("essentials", "full")}
    redist = [r for r in ok if r["redistributable"]]
    catalog = {
        "spec_version": S.SPEC_VERSION,
        "id": "nomad-survival-library",
        "name": "Waypoint Free Survival Library",
        "description": "Free survival, homesteading, first-aid, food-preservation, radio and preparedness books: US government works, US public domain, CC BY-SA Wikibooks, plus two free-for-personal-use Hesperian guides fetched from their source.",
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "item_count": len(ok),
        "total_size_bytes": sum(r["size_bytes"] for r in ok),
        "pack_mirror_base": None,
        "default_tier": "essentials",
        "tiers": tiers,
        "pack_item_count": len(redist),
        "pack_size_bytes": sum(r["size_bytes"] for r in redist),
        "category_labels": {c: S.CATEGORY_LABELS.get(c, c) for c in cats},
        "categories": {c: {"count": v[0], "size_bytes": v[1]} for c, v in sorted(cats.items(), key=lambda kv: order.get(kv[0], 99))},
        "items": ok,
        "excluded": [{"title": t, "reason": r} for t, r in S.EXCLUDED],
        "failed": bad,
        "duplicates_dropped": dups,
    }
    with open(os.path.join(a.out, "catalog.json"), "w") as f: json.dump(catalog, f, indent=2)
    print(f"\n{len(ok)} ok, {len(bad)} failed, {len(dups)} duplicates dropped, {catalog['total_size_bytes']/1e6:.1f} MB; tiers {tiers}")

if __name__ == "__main__":
    main()
