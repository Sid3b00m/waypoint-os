#!/usr/bin/env python3
"""Harvest public-domain homesteading items from the Internet Archive -> ia_homestead.json"""
import json, re, sys, time, urllib.request, urllib.parse, concurrent.futures as cf
UA = {"User-Agent": "Waypoint-library-builder/1.0"}
EXCL_COLL = {"inlibrary", "printdisabled", "lendinglibrary", "internetarchivebooks", "browserlending", "china", "opensource"}
GOV_COLL = {"usda-farmersbulletin", "usdanationalagriculturallibrary", "fedlink", "usda-library", "governmentpublications",
            "usgovernmentdocuments", "us_government_documents", "dtic", "bureauofmines"}
GOV_CREATOR = re.compile(r"United States|U\. ?S\. |Dept\. of Agriculture|Department of Agriculture|Bureau of|Forest Service|Extension Service|Office of Experiment Stations|Soil Conservation Service|Rural Electrification|Farm Security|Agricultural Research Service|War Department|Navy Department", re.I)
BASE = "mediatype:texts AND language:(eng OR English) AND NOT collection:(inlibrary OR printdisabled OR lendinglibrary OR internetarchivebooks)"
PD_OLD = "date:[1800-01-01 TO 1930-12-31]"
GOV = "(collection:(usda-farmersbulletin OR usdanationalagriculturallibrary) OR creator:(\"United States. Department of Agriculture\"))"

AGLIB = "collection:(cornell OR ncsulibraries OR biodiversity OR umass_amherst_libraries OR usda-library OR library_of_congress)"
FB = "collection:usda-farmersbulletin"
# category, book subject query, bulletin title query, book target, bulletin target
TOPICS = [
  ("homestead-farming", 'subject:("farm management" OR "farm life" OR agriculture OR "agriculture -- handbooks, manuals, etc.")', 'title:("farm" AND (management OR practice OR beginner OR family OR home OR handy))', 7, 4),
  ("homestead-gardening", 'subject:("vegetable gardening" OR "gardening" OR "seeds" OR "market gardening" OR "vegetables")', 'title:(garden OR "seed" OR vegetables OR potato OR beans OR tomato OR onion)', 8, 6),
  ("homestead-orchards", 'subject:("fruit-culture" OR orchards OR grafting OR pruning OR "nut trees" OR grapes OR "small fruit")', 'title:(orchard OR apple OR grafting OR pruning OR strawberry OR grape OR "fruit" OR nut OR pecan)', 6, 5),
  ("homestead-livestock", 'subject:(poultry OR sheep OR goats OR swine OR "live stock" OR livestock OR cattle OR horses OR "veterinary medicine" OR rabbits)', 'title:(poultry OR chickens OR sheep OR goat OR hog OR swine OR horse OR mule OR cattle OR rabbit OR turkey OR duck OR geese OR "diseases of")', 9, 9),
  ("homestead-bees", 'subject:(bees OR "bee culture" OR beekeeping OR apiculture)', 'title:(bee OR bees OR honey OR beekeeping)', 4, 4),
  ("homestead-dairy", 'subject:(dairying OR cheese OR butter OR "milk")', 'title:(cheese OR butter OR "milk" OR dairy OR "farm dairy")', 4, 5),
  ("homestead-meat-curing", 'subject:(slaughtering OR "meat -- preservation" OR "meat cutting" OR "pork" OR sausages OR "slaughtering and slaughter-houses")', 'title:(butchering OR slaughtering OR curing OR pork OR beef OR sausage OR "meat on the farm")', 3, 5),
  ("food-preservation", 'subject:("food -- preservation" OR "canning and preserving" OR "fruit -- preservation" OR "vegetables -- preservation")', 'title:(canning OR drying OR "storage" OR preserving OR "jelly" OR pickles OR "home canning")', 3, 6),
  ("homestead-building", 'subject:("log cabins" OR carpentry OR masonry OR "farm buildings" OR "concrete construction" OR "building" OR fences OR "barns")', 'title:("farm buildings" OR barn OR house OR concrete OR fence OR "log" OR cellar OR silo OR "farmhouse")', 7, 6),
  ("homestead-crafts", 'subject:(blacksmithing OR forging OR tanning OR leather OR soap OR candles OR spinning OR "hand weaving" OR weaving OR basket OR "dyes and dyeing" OR harness OR "rugs, hooked")', 'title:(tanning OR leather OR soap OR "hides" OR weaving OR "home-made" OR "home made" OR harness OR "rope")', 9, 4),
  ("homestead-herbal-medicine", 'subject:("medicinal plants" OR "materia medica, vegetable" OR "botany, medical" OR herbs)', 'title:("medicinal plants" OR herbs OR "drug plants" OR ginseng OR goldenseal)', 5, 3),
  ("homestead-water-power", 'subject:(wells OR windmills OR "water-supply, rural" OR "electricity in agriculture" OR "water-power" OR irrigation OR "farm engines" OR pumping)', 'title:(well OR wells OR windmill OR "water supply" OR "electricity" OR irrigation OR "water system" OR pump OR sewage OR "septic")', 4, 6),
  ("homestead-woodlot-tools", 'subject:("woodlots" OR "forests and forestry" OR "farm equipment" OR "agricultural implements" OR tools OR "agricultural machinery" OR "woodworking")', 'title:(woodlot OR "farm woodland" OR firewood OR fuel OR "farm tools" OR "machinery" OR "shop" OR "farm woods" OR timber)', 6, 5),
  ("trapping-fishing", 'subject:(trapping OR "fur-bearing animals" OR fishing OR "fish-culture" OR "fish ponds")', 'title:(trapping OR "fur" OR fish OR pond OR muskrat OR rabbit OR fox)', 5, 3),
]

def search(query, rows):
    p = {"q": query, "fl[]": ["identifier", "title", "date", "creator", "downloads"], "rows": rows, "output": "json", "sort[]": "downloads desc"}
    u = "https://archive.org/advancedsearch.php?" + urllib.parse.urlencode(p, doseq=True)
    for i in range(3):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=90))["response"]["docs"]
        except Exception as e: err = e; time.sleep(3)
    print("search failed", e, file=sys.stderr); return []

def meta(ident):
    for i in range(3):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(f"https://archive.org/metadata/{ident}", headers=UA), timeout=60))
        except Exception as e: time.sleep(2)
    return {}

def year_of(m):
    for k in ("date", "year"):
        v = str(m.get(k) or "")
        mm = re.search(r"(1[6-9]\d\d|20\d\d)", v)
        if mm: return int(mm.group(1))
    return None

def as_list(v): return v if isinstance(v, list) else ([v] if v else [])

def norm(t): return re.sub(r"[^a-z0-9]+", " ", (t or "").lower()).strip()

def evaluate(ident, cat):
    d = meta(ident); m = d.get("metadata", {})
    if not m: return None, "no metadata"
    colls = set(as_list(m.get("collection")))
    if colls & EXCL_COLL or m.get("access-restricted-item") in ("true", True): return None, "lending/restricted"
    y = year_of(m); creator = "; ".join(as_list(m.get("creator"))); pub = "; ".join(as_list(m.get("publisher")))
    lic = (m.get("licenseurl") or "").lower(); pcs = m.get("possible-copyright-status") or ""
    title = m.get("title") or ident
    if isinstance(title, list): title = title[0]
    if y and y <= 1930:
        license, ev = "Public domain in the USA (published before 1931)", f"Internet Archive date {m.get('date')}; possible-copyright-status={pcs!r}; collections={sorted(colls)[:4]}"
    elif ("publicdomain" in lic or "zero" in lic):
        license, ev = "Public domain (dedication/mark on Internet Archive)", f"licenseurl={lic}"
    elif y and (colls & GOV_COLL) and GOV_CREATOR.search(creator + " " + pub + " " + title):
        license, ev = "Public domain (US federal government work, 17 U.S.C. 105)", f"US federal publication ({creator or pub}); IA collections={sorted(colls & GOV_COLL)}"
    else:
        return None, f"no clear PD basis (year={y})"
    if y is None: return None, "no date"
    # choose file
    files = d.get("files", [])
    pdfs = [f for f in files if f["name"].lower().endswith(".pdf") and f.get("format") in ("Text PDF", "Grayscale PDF", "Image Container PDF", "Additional Text PDF") and int(f.get("size", 0)) > 20000]
    if not pdfs: return None, "no pdf"
    rank = {"Text PDF": 0, "Additional Text PDF": 1, "Grayscale PDF": 2, "Image Container PDF": 3}
    pdfs.sort(key=lambda f: (rank.get(f.get("format"), 9), int(f.get("size", 0))))
    best = pdfs[0]
    gray = [f for f in pdfs if f.get("format") == "Grayscale PDF"]
    if int(best["size"]) > 60e6 and gray and int(gray[0]["size"]) < int(best["size"]) * 0.8: best = gray[0]
    size = int(best["size"])
    if size > 120e6: return None, f"too big ({size/1e6:.0f} MB)"
    pages = int(m.get("imagecount") or 0)
    if pages and pages < 8: return None, "too short"
    return {
        "ia_identifier": ident, "title": re.sub(r"\s+", " ", title).strip()[:200], "author": creator or pub or "Unknown",
        "year": y, "category": cat, "file": best["name"], "size_bytes": size, "md5": best.get("md5"),
        "license": license, "license_evidence": ev, "downloads": int(m.get("downloads") or 0) if False else None,
        "pages": pages, "collections": sorted(colls),
    }, "ok"

def main():
    existing = json.load(open("/workspace/nomad-content/library/catalog.json"))["items"]
    seen_titles = {norm(i["title"])[:40] for i in existing}
    seen_ids = {i.get("ia_identifier") for i in existing}
    picked, rejects = [], {}
    JUNK = re.compile(r"\b(annual report|report of the|proceedings|transactions|catalogue|catalog|price list|journal|bulletin of|list of publications|vol\.|volume|yearbook|year book|index to|seed company|nurser(y|ies)|statistics|history of|directory|census|addresses|papers|magazine|review)\b", re.I)
    def take(cat, q, target, cap, kind):
        docs = search(q, 100)
        cands = [d for d in docs if d["identifier"] not in seen_ids][:70]
        with cf.ThreadPoolExecutor(8) as ex:
            results = list(ex.map(lambda d: (d, evaluate(d["identifier"], cat)), cands))
        got = 0
        for d, (r, why) in results:
            if got >= target: break
            if not r: k = why.split(" (")[0]; rejects[k] = rejects.get(k, 0) + 1; continue
            if r["size_bytes"] > cap: rejects["over size cap"] = rejects.get("over size cap", 0) + 1; continue
            key = norm(r["title"])[:40]
            if key in seen_titles: rejects["duplicate"] = rejects.get("duplicate", 0) + 1; continue
            if JUNK.search(r["title"]): rejects["serial/catalog/history"] = rejects.get("serial/catalog/history", 0) + 1; continue
            if kind == "book" and r["year"] < 1850: rejects["pre-1850"] = rejects.get("pre-1850", 0) + 1; continue
            r["downloads"] = d.get("downloads"); r["kind"] = kind
            seen_titles.add(key); seen_ids.add(r["ia_identifier"]); picked.append(r); got += 1
        return got
    for cat, bq, fq, nb, nf in TOPICS:
        gb = take(cat, f"{BASE} AND {AGLIB} AND ({bq}) AND {PD_OLD}", nb, 50e6, "book")
        gf = take(cat, f"{FB} AND ({fq})", nf, 30e6, "bulletin")
        print(f"{cat}: books {gb}/{nb}, bulletins {gf}/{nf}", flush=True)
    json.dump({"picked": picked, "rejects": rejects}, open("ia_homestead.json", "w"), indent=1)
    print(len(picked), "picked;", sum(p["size_bytes"] for p in picked) / 1e6, "MB; rejects", rejects)

main()
