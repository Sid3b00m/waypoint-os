#!/usr/bin/env python3
"""Write the ISO copy of collections/survival-library.json without items that may not be shared.
Drops personal_use_only / redistributable:false items (Hesperian) and anything whose id or source
mentions hesperian or backcountry-101 (author permission pending). Recomputes counts and sizes."""
import json, sys
src, dst = sys.argv[1:3]
d = json.load(open(src))
def blocked(i):
    t = (i.get("id", "") + " " + i.get("source_url", "") + " " + i.get("publisher", "")).lower()
    return i.get("personal_use_only") or i.get("redistributable") is False or "hesperian" in t or "backcountry-101" in t
keep = [i for i in d["items"] if not blocked(i)]
dropped = [i["id"] for i in d["items"] if blocked(i)]
d["items"] = keep
d["item_count"] = len(keep)
d["total_size_bytes"] = sum(i.get("size_bytes", 0) for i in keep)
for key, field in (("tiers", "tier"), ("categories", "category")):
    if isinstance(d.get(key), dict):
        for name, v in d[key].items():
            sel = [i for i in keep if i.get(field, "essentials" if field == "tier" else None) == name]
            v["count"] = len(sel); v["size_bytes"] = sum(i.get("size_bytes", 0) for i in sel)
d["iso_excluded_ids"] = dropped
json.dump(d, open(dst, "w"), indent=1)
print(f"survival-library manifest for ISO: kept {len(keep)}, dropped {dropped}")
