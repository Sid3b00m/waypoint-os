#!/usr/bin/env python3
"""Write collections/survival-library.json (the small manifest that ships in the ISO)
from a built library catalog.json. Usage: export_collection.py <library>/catalog.json [--mirror URL]"""
import json, os, sys
src = sys.argv[1]; mirror = sys.argv[sys.argv.index("--mirror") + 1] if "--mirror" in sys.argv else None
c = json.load(open(src))
keep = ["id","title","author","year","category","collection","format","path","size_bytes","sha256","license",
        "license_evidence","source_url","mirror_urls","info_url","notes","redistributable","tier","bundled_path",
        "personal_use_only","commercial_use_ok"]
out = {k: c[k] for k in ["spec_version","id","name","description","item_count","total_size_bytes","default_tier","tiers",
                             "pack_item_count","pack_size_bytes","category_labels","categories","excluded"]}
out["pack_mirror_base"] = mirror
out["pack_tarball"] = f"nomad-survival-library-{c['spec_version']}.tar"
out["install"] = {"default_dest": "/opt/project-nomad/storage/library/survival",
                  "fetch": "nomad-library-fetch --import", "fetch_full": "nomad-library-fetch --tier full --import", "offline": "nomad-library-fetch --from-pack <tar> --import"}
out["items"] = [{k: it.get(k) for k in keep if it.get(k) not in (None, "", []) or k == "redistributable"} for it in c["items"]]
dst = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "collections", "survival-library.json")
json.dump(out, open(dst, "w"), indent=2); print(os.path.normpath(dst), os.path.getsize(dst), "bytes")
