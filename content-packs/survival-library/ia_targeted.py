#!/usr/bin/env python3
"""Targeted IA search for named practical homestead classics (pre-1931 or US gov)."""
import json, re, sys, concurrent.futures as cf
src = open("ia_harvest.py").read().rsplit("\nmain()", 1)[0]
exec(src)
T = [
 ("homestead-farming", "Farm development", "Hays"), ("homestead-farming", "The fat of the land", "Streeter"),
 ("homestead-farming", "A little land and a living", "Hall"), ("homestead-farming", "Farm management", "Warren"),
 ("homestead-farming", "The soil", "King"), ("homestead-farming", "Manures and fertilizers", ""),
 ("homestead-farming", "The farmstead", "Roberts"), ("homestead-farming", "First principles of agriculture", ""),
 ("homestead-gardening", "Manual of gardening", "Bailey"), ("homestead-gardening", "The vegetable garden", "Vilmorin"),
 ("homestead-gardening", "Vegetable gardening", "Green"), ("homestead-gardening", "How to grow vegetables", "French"),
 ("homestead-gardening", "Garden-making", "Bailey"), ("homestead-gardening", "Vegetable forcing", ""),
 ("homestead-orchards", "The pruning-book", "Bailey"), ("homestead-orchards", "The nursery-book", "Bailey"),
 ("homestead-orchards", "The principles of fruit-growing", "Bailey"), ("homestead-orchards", "Nut culture in the United States", ""),
 ("homestead-orchards", "The grape culturist", "Fuller"), ("homestead-orchards", "The small fruit culturist", "Fuller"),
 ("homestead-livestock", "Sheep farming in America", "Wing"), ("homestead-livestock", "Swine", "Day"),
 ("homestead-livestock", "Diseases of the horse", ""), ("homestead-livestock", "Diseases of cattle", ""),
 ("homestead-livestock", "The milch goat", ""), ("homestead-livestock", "Ducks and geese", ""),
 ("homestead-livestock", "Productive poultry husbandry", "Lewis"), ("homestead-livestock", "The horse", "Roberts"),
 ("homestead-dairy", "Cheese making", "Decker"), ("homestead-dairy", "Farm dairying", "Rose"),
 ("homestead-dairy", "The book of cheese", "Thom"), ("homestead-dairy", "Butter making", ""),
 ("homestead-meat-curing", "Home pork making", "Fulton"), ("homestead-meat-curing", "Meat and meat products", ""),
 ("homestead-building", "Concrete construction about the home and on the farm", ""), ("homestead-building", "Farm buildings", ""),
 ("homestead-building", "Farm structures", "Ekblaw"), ("homestead-building", "Log cabins and cottages", "Wicks"),
 ("homestead-building", "Fences, gates and bridges", "Martin"), ("homestead-building", "Rough carpentry", ""),
 ("homestead-crafts", "Farm blacksmithing", "Drew"), ("homestead-crafts", "Hand-loom weaving", "Hooper"),
 ("homestead-crafts", "Farm mechanics", "Cooper"), ("homestead-crafts", "Practical tanning", ""),
 ("homestead-crafts", "Basketry", ""), ("homestead-crafts", "Harness making", ""), ("homestead-crafts", "Woodworking for beginners", ""),
 ("homestead-herbal-medicine", "The herbalist", "Meyer"), ("homestead-herbal-medicine", "Medicinal plants", "Bentley"),
 ("homestead-water-power", "The windmill as a prime mover", "Wolff"), ("homestead-water-power", "Electricity for the farm", "Anderson"),
 ("homestead-water-power", "Water supply for the country home", ""), ("homestead-water-power", "Sewage disposal for village and rural homes", ""),
 ("homestead-water-power", "Irrigation and drainage", "King"), ("homestead-water-power", "Farm water supply", ""),
 ("homestead-woodlot-tools", "The farm woodlot", "Cheyney"), ("homestead-woodlot-tools", "Farm machinery and farm motors", "Davidson"),
 ("homestead-woodlot-tools", "Farm shop work", ""), ("homestead-woodlot-tools", "Forestry for farmers", ""),
 ("trapping-fishing", "Fox trapping", "Harding"), ("trapping-fishing", "Mink trapping", "Harding"),
 ("trapping-fishing", "Steel traps", "Harding"), ("trapping-fishing", "Land cruising and prospecting", "Harding"),
 ("trapping-fishing", "Fur farming", "Harding"), ("trapping-fishing", "Fish culture", ""),
]
NOT = "AND NOT collection:(inlibrary OR printdisabled OR lendinglibrary OR internetarchivebooks)"
def one(t):
    cat, title, auth = t
    q = f'mediatype:texts AND title:("{title}") {NOT} AND date:[1800-01-01 TO 1930-12-31]' + (f" AND creator:({auth})" if auth else "")
    for d in search(q, 8):
        r, why = evaluate(d["identifier"], cat)
        if r and r["size_bytes"] <= 60e6:
            r["kind"] = "book"; r["query"] = title; return r
    return {"query": title, "category": cat, "miss": True}
with cf.ThreadPoolExecutor(6) as ex: res = list(ex.map(one, T))
json.dump(res, open("ia_targeted.json", "w"), indent=1)
for r in res:
    print("MISS" if r.get("miss") else f"{r['size_bytes']/1e6:5.1f}", r["category"][10:], "|", r.get("title", r["query"])[:70], "|", r.get("author", "")[:25], r.get("year", ""))
