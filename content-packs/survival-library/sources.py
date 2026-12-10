"""Curated source list for the Waypoint free survival library.

Only legally redistributable items: US federal government works (17 USC 105,
Distribution A where military), US public domain (published before 1931),
or explicit public-domain dedications. Each entry is re-verified by
build_library.py (Gutenberg RDF rights field, IA metadata) before it lands in
catalog.json.
"""

ARMY = "https://armypubs.army.mil/epubs/DR_pubs/DR_a/"
IA = "https://archive.org/download/"
PD_GOV = "Public domain (US federal government work, 17 U.S.C. 105)"
PD_DISTA = "Public domain (US government work, Distribution A: approved for public release, distribution unlimited)"
PD_US = "Public domain in the USA (published before 1931)"

# (id, title, author, year, category, url, mirror, license, notes)
MILITARY = [
    ("atp-3-50-21-survival", "ATP 3-50.21 Survival", "US Army", 2018, "survival-general",
     ARMY + "pdf/web/ARN12086_ATP%203-50x21%20FINAL%20WEB%202.pdf", None, PD_DISTA, "Current Army survival manual."),
    ("fm-21-76-survival-1992", "FM 21-76 Survival (1992)", "US Army", 1992, "survival-general",
     "https://www.bits.de/NRANEU/others/amd-us-archive/FM21-76%2892%29.pdf",
     IA + "milmanual-mcrp-3-02f-fm-21-76-survival/mcrp_3-02f_fm_21-76_survival.pdf", PD_DISTA,
     "Superseded; classic edition with edible/medicinal plant appendix."),
    ("afh-10-644-sere", "AFH 10-644 Survival, Evasion, Resistance, Escape (SERE) Operations", "US Air Force", 2017, "survival-general",
     IA + "AFH10644SurvivalEvasionResistanceEscapeSERE/AFH%2010-644%20Survival%20Evasion%20Resistance%20Escape%20SERE%20.pdf",
     None, "Public domain (US government work; 'no releasability restrictions')", "Verified Internet Archive copy."),
    ("atp-4-02-11-first-aid", "ATP 4-02.11 Casualty Response, TCCC and First Aid", "US Army", 2026, "first-aid-medical",
     ARMY + "ARN46159-ATP_4-02.11-000-WEB-1.pdf", None, PD_DISTA, ""),
    ("fm-3-25-26-land-nav", "FM 3-25.26 Map Reading and Land Navigation", "US Army", 2001, "navigation-weather-comms",
     IA + "FM3-25x26/FM3-25x26.pdf", None, PD_DISTA, ""),
    ("atp-4-25-12-field-sanitation", "ATP 4-25.12 Unit Field Sanitation Teams", "US Army", 2025, "water-sanitation-hygiene",
     ARMY + "ARN44577-ATP_4-25.12-002-WEB-3.pdf", None, PD_DISTA, ""),
    ("tc-4-02-3-field-hygiene", "TC 4-02.3 Field Hygiene and Sanitation", "US Army", 2015, "water-sanitation-hygiene",
     ARMY + "pdf/web/tc4_02x3.pdf", None, PD_DISTA, ""),
    ("tb-med-577-field-water", "TB MED 577 Sanitary Control and Surveillance of Field Water Supplies", "US Army / Navy / Air Force", 2010, "water-sanitation-hygiene",
     ARMY + "pdf/web/tbmed577.pdf", None, PD_DISTA, ""),
    ("tc-3-97-61-mountaineering", "TC 3-97.61 Military Mountaineering", "US Army", 2025, "knots-rope-rigging",
     ARMY + "ARN45366-TC_3-97.61-000-WEB-1.pdf", None, PD_DISTA, ""),
    ("tm-3-34-86-rigging", "TM 3-34.86 Rigging Techniques, Procedures, and Applications", "US Army", 2012, "knots-rope-rigging",
     ARMY + "pdf/web/tm3_34x86.pdf", None, PD_DISTA, ""),
    ("tc-21-3-cold-weather", "TC 21-3 Soldier's Handbook for Individual Operations and Survival in Cold-Weather Areas", "US Army", 2025, "survival-general",
     ARMY + "ARN45217-TC_21-3-000-WEB-1.pdf", None, PD_DISTA, ""),
    ("atp-3-90-96-arctic", "ATP 3-90.96 Arctic and Extreme Cold Weather Operations", "US Army / USMC", 2026, "survival-general",
     ARMY + "ARN46141-ATP_3-90.96-002-WEB-5.pdf", None, PD_DISTA, "Also contains operational chapters."),
    ("atp-3-90-97-mountain", "ATP 3-90.97 Mountain Warfare and Cold Weather Operations", "US Army", 2016, "survival-general",
     ARMY + "pdf/web/atp3_90x97.pdf", None, PD_DISTA, "Also contains operational chapters."),
    ("atp-3-90-98-jungle", "ATP 3-90.98 Jungle Operations", "US Army / USMC", 2020, "survival-general",
     ARMY + "ARN30806-ATP_3-90.98-000-WEB-1.pdf", None, PD_DISTA, "Also contains operational chapters."),
    ("atp-3-90-99-desert", "ATP 3-90.99 Desert Operations", "US Army / USMC", 2025, "survival-general",
     ARMY + "ARN44090-ATP_3-90.99-001-WEB-2.pdf", None, PD_DISTA, "Also contains operational chapters."),
    ("attp-3-34-39-camouflage", "ATTP 3-34.39 Camouflage, Concealment, and Decoys", "US Army / USMC", 2010, "bushcraft-shelter",
     "https://www.globalsecurity.org/military/library/policy/army/attp/attp3-34-39.pdf", None, PD_DISTA, "Mirror copy; official PDF no longer posted."),
    ("fm-4-25-11-first-aid", "FM 4-25.11 First Aid", "US Army", 2002, "first-aid-medical",
     IA + "FM4-25x11/FM4-25x11.pdf", None, PD_DISTA, "Superseded by ATP 4-02.11; simpler civilian-friendly first aid."),
    ("fm-24-18-single-channel-radio", "FM 24-18 Tactical Single-Channel Radio Communications Techniques", "US Army", 1987, "radio-comms",
     IA + "FM2418TacticalSingleChannelRadioCommunicationsTechniques/FM%2024-18%20Tactical%20Single%20Channel%20Radio%20Communications%20Techniques.pdf",
     None, PD_DISTA, "Field antennas, propagation, expedient radio techniques."),
]

GOV = [
    ("fema-are-you-ready", "Are You Ready? An In-Depth Guide to Citizen Preparedness (FEMA P-2064)", "FEMA", 2020, "preparedness-disaster",
     "https://www.ready.gov/sites/default/files/2021-11/are-you-ready-guide.pdf",
     "https://www.govinfo.gov/content/pkg/GOVPUB-HS5_100-PURL-gpo159555/pdf/GOVPUB-HS5_100-PURL-gpo159555.pdf", PD_GOV, ""),
    ("nws-spotter-field-guide", "Weather Spotter's Field Guide (SKYWARN)", "NOAA National Weather Service", 2011, "navigation-weather-comms",
     "https://www.weather.gov/media/owlie/SGJune6-11.pdf", None, PD_GOV, "A few photos are credited to individuals."),
    ("usphs-ships-medicine-chest", "The Ship's Medicine Chest and Medical Aid at Sea", "US Public Health Service (HHS)", 2003, "first-aid-medical",
     IA + "gov.law.usphs.ships.2003/usphs.ships.2003.pdf", None, PD_GOV, "Remote-care medical manual for non-physicians."),
    ("ornl-nuclear-war-survival-skills", "Nuclear War Survival Skills (ORNL-5037)", "Cresson H. Kearny, Oak Ridge National Laboratory", 1979, "preparedness-disaster",
     IA + "DTIC_ADA328301/DTIC_ADA328301.pdf", None, PD_GOV, "Original government edition via DTIC (public release)."),
]
GOV += [
    ("fema-cert-basic-pm", "CERT Basic Training Participant Manual", "FEMA", 2019, "preparedness-disaster",
     "https://www.ready.gov/sites/default/files/2019.CERT_.Basic_.PM_FINAL_508c.pdf", None, PD_GOV, "Community Emergency Response Team: triage, light search and rescue, fire safety."),
    ("epa-emergency-disinfection-water", "Emergency Disinfection of Drinking Water", "US EPA", 2015, "water-sanitation-hygiene",
     "https://www.epa.gov/sites/default/files/2015-11/documents/epa816f15003.pdf", None, PD_GOV, ""),
    ("nwcg-irpg-pms461", "NWCG Incident Response Pocket Guide (PMS 461)", "National Wildfire Coordinating Group", 2025, "preparedness-disaster",
     "https://fs-prod-nwcg.s3.us-gov-west-1.amazonaws.com/s3fs-public/publication/pms461.pdf", None, PD_GOV, "Wildland fire safety and incident response."),
    ("cisa-auxfog", "Auxiliary Communications Field Operations Guide (AUXFOG) v1.1", "DHS Office of Emergency Communications", 2016, "radio-comms",
     "https://www.cisa.gov/sites/default/files/publications/AUXFOG%20June%202016%20-%20508%20Reviewed%20-%20Final%20%282-16-17%29.pdf", None, PD_GOV, "Amateur/auxiliary emergency comms reference."),
    ("cisa-nifog", "National Interoperability Field Operations Guide (NIFOG) v2.02", "CISA", 2024, "radio-comms",
     "https://www.cisa.gov/sites/default/files/2024-12/NIFOG%202.02_508%20FINAL%20VERSION%2012%2003%202024.pdf", None, PD_GOV, "Interoperability channels and frequencies."),
    ("cfr-47-part-97", "47 CFR Part 97 - Amateur Radio Service (2024 ed.)", "Office of the Federal Register", 2024, "radio-comms",
     "https://www.govinfo.gov/content/pkg/CFR-2024-title47-vol5/pdf/CFR-2024-title47-vol5-part97.pdf", None, PD_GOV, ""),
    ("cfr-47-part-95", "47 CFR Part 95 - Personal Radio Services: GMRS, FRS, CB, MURS (2024 ed.)", "Office of the Federal Register", 2024, "radio-comms",
     "https://www.govinfo.gov/content/pkg/CFR-2024-title47-vol5/pdf/CFR-2024-title47-vol5-part95.pdf", None, PD_GOV, ""),
    ("cfr-47-part-90", "47 CFR Part 90 - Private Land Mobile Radio Services (2024 ed.)", "Office of the Federal Register", 2024, "radio-comms",
     "https://www.govinfo.gov/content/pkg/CFR-2024-title47-vol5/pdf/CFR-2024-title47-vol5-part90.pdf", None, PD_GOV, "Business-band rules (used by the radio AI gateway's business mode)."),
]
NCHFP = "https://nchfp.uga.edu/papers/guide/"
for i, (fn, part) in enumerate([
    ("INTRO_HomeCanrev0715.pdf", "Introduction"),
    ("GUIDE01_HomeCan_rev0715.pdf", "Guide 1: Principles of Home Canning"),
    ("GUIDE02_HomeCan_rev0715.pdf", "Guide 2: Fruit and Fruit Products"),
    ("GUIDE03_HomeCan_rev0715.pdf", "Guide 3: Tomatoes and Tomato Products"),
    ("GUIDE04_HomeCan_rev0715.pdf", "Guide 4: Vegetables and Vegetable Products"),
    ("GUIDE05_HomeCan_rev0715.pdf", "Guide 5: Poultry, Red Meats, and Seafoods"),
    ("GUIDE06_HomeCan_rev0715.pdf", "Guide 6: Fermented Foods and Pickled Vegetables"),
    ("GUIDE07_HomeCan_rev0715.pdf", "Guide 7: Jams and Jellies"),
]):
    GOV.append((f"usda-home-canning-{i}", f"USDA Complete Guide to Home Canning (2015), {part}", "USDA NIFA", 2015,
                "food-preservation", NCHFP + fn, None, PD_GOV, "Agriculture Information Bulletin No. 539."))

IA_PD = [
    ("kephart-camping-woodcraft-v1", "Camping and Woodcraft, Vol. 1: Camping", "Horace Kephart", 1916, "bushcraft-shelter",
     IA + "campingwoodcraft01keph/campingwoodcraft01keph.pdf"),
    ("kephart-camping-woodcraft-v2", "Camping and Woodcraft, Vol. 2: Woodcraft", "Horace Kephart", 1916, "bushcraft-shelter",
     IA + "campingwoodcraft02keph/campingwoodcraft02keph.pdf"),
    ("kephart-camp-cookery", "Camp Cookery", "Horace Kephart", 1910, "food-cooking",
     IA + "campcookery01keph/campcookery01keph.pdf"),
    ("seton-book-of-woodcraft", "The Book of Woodcraft", "Ernest Thompson Seton", 1912, "scouting-fieldcraft",
     IA + "bookofwoodcraft00seto/bookofwoodcraft00seto_bw.pdf"),
    ("beard-field-forest-handy-book", "The Field and Forest Handy Book (New Ideas for Out of Doors)", "Daniel Carter Beard", 1906, "bushcraft-shelter",
     IA + "newideasforoutd00beargoog/newideasforoutd00beargoog.pdf"),
    ("redcross-abridged-first-aid-1917", "American Red Cross Abridged Textbook on First Aid", "Charles Lynch / American Red Cross", 1917, "first-aid-medical",
     IA + "americanredcross00lync/americanredcross00lync_bw.pdf"),
]

# Project Gutenberg (id, title, author, year, category)
GUTENBERG = [
    (24579, "Woodcraft", "George W. Sears (Nessmuk)", 1884, "bushcraft-shelter"),
    (32950, "Camp and Trail", "Stewart Edward White", 1907, "bushcraft-shelter"),
    (28255, "Shelters, Shacks and Shanties", "Daniel Carter Beard", 1914, "bushcraft-shelter"),
    (44215, "The Book of Camp-Lore and Woodcraft", "Daniel Carter Beard", 1920, "bushcraft-shelter"),
    (17093, "Camp Life in the Woods and the Tricks of Trapping and Trap Making", "W. Hamilton Gibson", 1881, "bushcraft-shelter"),
    (17575, "How to Camp Out", "John M. Gould", 1877, "bushcraft-shelter"),
    (34773, "Woodcraft", "Elmer H. Kreps", 1919, "bushcraft-shelter"),
    (44720, "Packing and Portaging", "Dillon Wallace", 1916, "bushcraft-shelter"),
    (59380, "Building with Logs", "Clyde P. Fickes / USDA Forest Service", 1945, "bushcraft-shelter"),
    (14759, "Camping for Boys", "H. W. Gibson", 1911, "scouting-fieldcraft"),
    (18525, "On the Trail: An Outdoor Book for Girls", "Lina and Adelia Beard", 1915, "scouting-fieldcraft"),
    (29558, "Boy Scouts Handbook (First Edition, 1911)", "Boy Scouts of America", 1911, "scouting-fieldcraft"),
    (65993, "Scouting for Boys", "Robert Baden-Powell", 1908, "scouting-fieldcraft"),
    (28490, "Scouting for Girls: Official Handbook of the Girl Scouts", "Girl Scouts of the USA", 1920, "scouting-fieldcraft"),
    (37373, "Indian Scout Talks", "Charles A. Eastman", 1914, "scouting-fieldcraft"),
    (73671, "Camping and Camp Cooking", "Frank A. Bates", 1909, "food-cooking"),
    (54138, "Camp Cookery: How to Live in Camp", "Maria Parloa", 1878, "food-cooking"),
    (55705, "Canoe and Camp Cookery", "Seneca", 1885, "food-cooking"),
    (13510, "Knots, Splices and Rope Work", "A. Hyatt Verrill", 1917, "knots-rope-rigging"),
    (30983, "Knots, Bends, Splices", "Captain Jutsum", 1917, "knots-rope-rigging"),
    (56585, "The Use of Ropes and Tackle", "Homer J. Dana", 1922, "knots-rope-rigging"),
    (70874, "Knotting and Splicing Ropes and Cordage", "Paul N. Hasluck", 1912, "knots-rope-rigging"),
    (13775, "Every Step in Canning: The Cold-Pack Method", "Grace Viall Gray", 1920, "food-preservation"),
    (59977, "Canning, Freezing, Storing Garden Produce", "USDA", 1977, "food-preservation"),
    (66136, "Home Canning of Fruits and Vegetables", "USDA Agricultural Research Service", 1957, "food-preservation"),
    (63056, "Home Canning of Meat and Poultry", "USDA Agricultural Research Service", 1957, "food-preservation"),
    (48722, "Making Fermented Pickles", "Edwin LeFevre / USDA", 1920, "food-preservation"),
    (30441, "Canned Fruit, Preserves, and Jellies", "Maria Parloa / USDA", 1904, "food-preservation"),
    (79110, "Wild Medicinal Plants of the United States", "Alice Henkel / USDA", 1906, "foraging-plants"),
    (76922, "Weeds Used in Medicine", "Alice Henkel / USDA", 1904, "foraging-plants"),
    (78958, "American Root Drugs", "Alice Henkel / USDA", 1907, "foraging-plants"),
    (59555, "Poison-Ivy, Poison-Oak and Poison Sumac", "D. M. Crooks, L. W. Kephart / USDA", 1940, "foraging-plants"),
    (30734, "Mushrooms of America, Edible and Poisonous", "Julius A. Palmer", 1885, "foraging-plants"),
    (26492, "Studies of American Fungi: Mushrooms, Edible, Poisonous, etc.", "George F. Atkinson", 1900, "foraging-plants"),
    (32250, "American Red Cross Text-Book on Home Hygiene and Care of the Sick", "American Red Cross", 1913, "first-aid-medical"),
    (48929, "Backwoods Surgery & Medicine", "Charles Stuart Moody", 1910, "first-aid-medical"),
    (26923, "Emergency Childbirth: A Reference Guide", "US Office of Civil Defense", 1963, "first-aid-medical"),
    (79304, "What to Do in Cases of Accidents and Emergencies", "J. B. Lawrence", 1900, "first-aid-medical"),
    (15158, "In Time of Emergency: A Citizen's Handbook", "US Office of Civil Defense", 1968, "preparedness-disaster"),
    (26718, "Health on the Farm: A Manual of Rural Sanitation and Hygiene", "H. F. Harris", 1911, "water-sanitation-hygiene"),
    (62605, "Sewage and Garbage Disposal on the Farm", "J. W. Rockey / USDA", 1949, "water-sanitation-hygiene"),
    (45703, "Water Supply: Sinking and Boring Wells", "Ernest Spon", 1885, "water-sanitation-hygiene"),
    (39466, "Reading the Weather", "T. Morris Longstreth", 1915, "navigation-weather-comms"),
    (23921, "Barometer and Weather Guide", "Robert FitzRoy", 1859, "navigation-weather-comms"),
    (43515, "Visual Signaling", "US Army Signal Corps", 1910, "navigation-weather-comms"),
    (34114, "Soap-Making Manual", "E. G. Thomssen", 1922, "homestead-crafts"),
    (21414, "Culinary Herbs: Their Cultivation, Harvesting, Curing and Uses", "M. G. Kains", 1912, "homestead-gardening"),
    (25185, "Mysteries of Bee-keeping Explained", "Moses Quinby", 1853, "homestead-bees"),
    # merged from the second build (project-nomad-iso/content/survival-library)
    (34110, "Deadfalls and Snares", "A. R. Harding", 1907, "trapping-fishing"),
    (34098, "Science of Trapping", "Elmer H. Kreps", 1909, "trapping-fishing"),
    (19352, "Herbal Simples Approved for Modern Uses of Cure", "William T. Fernie", 1895, "homestead-herbal-medicine"),
    (49513, "The Complete Herbal", "Nicholas Culpeper", 1814, "homestead-herbal-medicine"),
    (74916, "Weather Proverbs", "H. H. C. Dunwoody / US Signal Service", 1883, "navigation-weather-comms"),
    (38072, "Wind and Weather", "Alexander McAdie", 1922, "navigation-weather-comms"),
    (4509, "Three Acres and Liberty", "Bolton Hall", 1907, "homestead-farming"),
    (48753, "Ten Acres Enough", "Edmund Morris", 1864, "homestead-farming"),
    (79076, "How to Keep Bees", "Anna Botsford Comstock", 1905, "homestead-bees"),
    (24583, "Langstroth on the Hive and the Honey-Bee", "L. L. Langstroth", 1853, "homestead-bees"),
    (21724, "The Handbook of Soap Manufacture", "W. H. Simmons", 1908, "homestead-crafts"),
    (57576, "A Method of Tanning without Bark", "William Maple", 1840, "homestead-crafts"),
    (71687, "The Art and Mystery of Curing, Preserving, and Potting All Kinds of Meats, Game, and Fish", "Anonymous", 1864, "homestead-meat-curing"),
    (49936, "New Ideas for American Boys; The Jack of All Trades", "Daniel Carter Beard", 1903, "homestead-crafts"),
    (6934, "The Radio Amateur's Hand Book", "A. Frederick Collins", 1922, "radio-comms"),
]

# Items whose source is a wiki page (no stable file to hash) ship inside the ISO under
# content-packs/survival-library/bundled/<path> and are copied, not downloaded.
# (id, title, author, year, category, info_url, bundled_file, license)
CC_BYSA = "CC BY-SA 4.0 (Wikibooks contributors); embedded images from Wikimedia Commons under their own free licenses"
BUNDLED = [
    ("wikibooks-first-aid", "First Aid (Wikibooks)", "Wikibooks contributors", 2026, "first-aid-medical", "https://en.wikibooks.org/wiki/First_Aid", "First-Aid-Wikibooks.html", CC_BYSA),
    ("wikibooks-outdoor-survival", "Outdoor Survival (Wikibooks)", "Wikibooks contributors", 2026, "survival-general", "https://en.wikibooks.org/wiki/Outdoor_Survival", "Outdoor-Survival-Wikibooks.html", CC_BYSA),
    ("wikibooks-backpack-camping", "Backpack Camping and Woodland Survival (Wikibooks)", "Wikibooks contributors", 2026, "bushcraft-shelter", "https://en.wikibooks.org/wiki/Backpack_Camping_and_Woodland_Survival", "Backpack-Camping-and-Woodland-Survival-Wikibooks.html", CC_BYSA),
    ("wikibooks-knots", "Knots (Wikibooks)", "Wikibooks contributors", 2026, "knots-rope-rigging", "https://en.wikibooks.org/wiki/Knots", "Knots-Wikibooks.html", CC_BYSA),
    ("wikibooks-amateur-radio-manual", "Amateur Radio Manual (Wikibooks)", "Wikibooks contributors", 2026, "radio-comms", "https://en.wikibooks.org/wiki/Amateur_Radio_Manual", "Amateur-Radio-Manual-Wikibooks.html", CC_BYSA),
]

# Free to download, NOT ours to redistribute: fetched on the device straight from the source,
# never put in the USB pack or a mirror. (id, title, author, year, category, url, license, notes)
NONREDIST = [
    ("hesperian-where-there-is-no-doctor", "Where There Is No Doctor", "David Werner, Carol Thuman, Jane Maxwell (Hesperian)", 1992, "first-aid-medical",
     "https://archive.org/download/where-there-is-no-doctor/Where%20There%20Is%20No%20Doctor.pdf",
     "(c) Hesperian Health Guides. Free for personal, non-commercial use. In-book notice allows free/at-cost copying; Hesperian's current Open Copyright Policy asks for written permission for digital distribution.",
     "NON-COMMERCIAL. Downloaded on the device for the owner's own use; excluded from the USB pack and mirror until Hesperian grants permission (permissions@hesperian.org)."),
    ("hesperian-where-there-is-no-dentist", "Where There Is No Dentist (2010 ed.)", "Murray Dickson (Hesperian)", 2010, "first-aid-medical",
     "https://archive.org/download/where-there-is-no-dentist-hesperian-2010/Where_there_is_no_dentist_-_Hesperian_2010.pdf",
     "(c) Hesperian Health Guides. Free for personal, non-commercial use. In-book notice allows free/at-cost copying; Hesperian's current Open Copyright Policy asks for written permission for digital distribution.",
     "NON-COMMERCIAL. Downloaded on the device for the owner's own use; excluded from the USB pack and mirror until Hesperian grants permission."),
]

# Items found but NOT redistributable in the pack (documented, never auto-downloaded)
EXCLUDED = [
    ("FEMA Food and Water in an Emergency (FEMA L-210 / ARC 5055)", "Retried 2026-12-01: fema.gov still returns HTTP 403 and the Wayback Machine refused the connection. The only fetchable copy is a 1994 Internet Archive upload (food-and-water-in-an-emergency-1994, 'opensource' collection, no rights statement) of the joint FEMA / American Red Cross edition; Red Cross co-authorship means the US-government public-domain basis isn't clean, so it stays out. Topic covered by Are You Ready?, CERT and the USDA canning guide."),
    ("Where There Is No Doctor / Where There Is No Dentist (Hesperian) in the USB pack or mirror", "Listed in the catalog as non-redistributable: the device downloads them from the source for personal use. Hesperian's Open Copyright Policy asks for written permission for digital distribution, so they are not put in the pack/mirror; ask permissions@hesperian.org."),
    ("So Easy to Preserve (UGA Cooperative Extension)", "Copyrighted by University of Georgia; sold, not free to redistribute."),
    ("Foxfire series", "Copyrighted."),
    ("American Red Cross First Aid/CPR manuals (modern)", "Copyrighted by the American Red Cross; only the 1913/1917 public-domain editions are included."),
    ("SAS Survival Handbook, Bushcraft 101 and similar modern trade books", "Copyrighted; commonly pirated on shadow libraries. Not included."),
    ("FM 3-05.70 Survival (2002)", "Later carried a limited-distribution statement; replaced by ATP 3-50.21."),
    ("ATP 3-50.3 / ATP 3-50.20 / ATP 3-50.22 (SERE/evasion)", "Limited distribution / CUI, or out of scope."),
    ("Internet Archive 'Fm21-76SurvivalManual'", "Unofficial abridged reprint; replaced by the official 1992 edition."),
    ("BYU Solar Cooker/Cooler (Gutenberg #5889)", "Author-copyrighted item on Gutenberg; not confirmed public domain."),
    ("Backcountry 101 (backcountry-101.vercel.app)", "No license; needs the author's permission before shipping in a shared ISO."),
]

# ---------------------------------------------------------------------------
SPEC_VERSION = "2026-12-01b"   # bumps the pack name: nomad-survival-library-<SPEC_VERSION>.tar

CATEGORY_LABELS = {
    "survival-general": "Survival", "bushcraft-shelter": "Bushcraft & Shelter", "scouting-fieldcraft": "Scouting & Fieldcraft",
    "first-aid-medical": "First Aid & Medical", "water-sanitation-hygiene": "Water, Sanitation & Hygiene",
    "food-preservation": "Food Preservation", "food-cooking": "Camp Cooking", "foraging-plants": "Foraging & Plants",
    "knots-rope-rigging": "Knots, Rope & Rigging", "navigation-weather-comms": "Navigation, Weather & Signals",
    "preparedness-disaster": "Disaster Preparedness", "radio-comms": "Radio & Communications",
    "trapping-fishing": "Trapping & Fishing",
    "homestead-farming": "Homestead: Farming", "homestead-gardening": "Homestead: Gardening & Seeds",
    "homestead-orchards": "Homestead: Orchards & Fruit", "homestead-livestock": "Homestead: Livestock & Poultry",
    "homestead-bees": "Homestead: Beekeeping", "homestead-dairy": "Homestead: Dairy & Cheese",
    "homestead-meat-curing": "Homestead: Butchering & Curing", "homestead-building": "Homestead: Building & Fences",
    "homestead-crafts": "Homestead: Crafts, Soap & Leather", "homestead-herbal-medicine": "Homestead: Herbal Medicine",
    "homestead-water-power": "Homestead: Water, Wells & Power", "homestead-woodlot-tools": "Homestead: Woodlot & Tools",
}

# Tier "essentials" is what first boot downloads by default (nomad-library-fetch --tier essentials).
# Everything else is tier "full" (--tier full). IA homestead items carry their tier in ia_homestead.json
# (Farmers' Bulletins = essentials: short, practical, small; full-length IA scans = full).
ESSENTIALS = {
    # core manuals
    "atp-3-50-21-survival", "fm-21-76-survival-1992", "atp-4-02-11-first-aid", "fm-4-25-11-first-aid",
    "fm-3-25-26-land-nav", "tc-4-02-3-field-hygiene", "tb-med-577-field-water", "tc-21-3-cold-weather",
    "fm-24-18-single-channel-radio",
    "fema-are-you-ready", "fema-cert-basic-pm", "epa-emergency-disinfection-water", "nws-spotter-field-guide",
    "usphs-ships-medicine-chest", "ornl-nuclear-war-survival-skills", "nwcg-irpg-pms461",
    "cisa-auxfog", "cisa-nifog", "cfr-47-part-97", "cfr-47-part-95", "cfr-47-part-90",
    # USDA canning guide (all parts)
    "usda-home-canning-0", "usda-home-canning-1", "usda-home-canning-2", "usda-home-canning-3",
    "usda-home-canning-4", "usda-home-canning-5", "usda-home-canning-6", "usda-home-canning-7",
    # classics that earn their bytes (EPUBs are small)
    "gutenberg-24579", "gutenberg-28255", "gutenberg-44215", "gutenberg-59380", "gutenberg-29558", "gutenberg-13510",
    "gutenberg-13775", "gutenberg-66136", "gutenberg-63056", "gutenberg-48722", "gutenberg-59977", "gutenberg-79110",
    "gutenberg-59555", "gutenberg-48929", "gutenberg-26923", "gutenberg-15158", "gutenberg-32250", "gutenberg-62605",
    "gutenberg-45703", "gutenberg-23921", "gutenberg-34114", "gutenberg-21414", "gutenberg-34110", "gutenberg-4509",
    "gutenberg-48753", "gutenberg-79076", "gutenberg-71687", "gutenberg-57576", "gutenberg-6934", "gutenberg-19352",
    "kephart-camping-woodcraft-v2", "redcross-abridged-first-aid-1917",
    # Hesperian: personal download from source, never packed
    "hesperian-where-there-is-no-doctor", "hesperian-where-there-is-no-dentist",
}

# normalized-title aliases so the same book from two sources is caught by dedupe()
# same work found under different titles (checked by hand): drop id -> kept id
DUPLICATE_OF = {
    "ia-culpeperscomplet00culpuoft": "gutenberg-49513",   # Culpeper's Complete Herbal scan vs Gutenberg EPUB
    "ia-langstrothonhiv00lang": "gutenberg-24583",        # Langstroth scan vs Gutenberg EPUB
    "ia-cat87204125": "ia-cat31108233",                   # Care and Use of Rope on the Farm (1943) vs Rope on the Farm (1964 rev.)
}
DEDUPE_ALIASES = {
    "hive and honey bee": "langstroth on hive and honey bee",
    "langstroth on the hive and the honey bee": "langstroth on hive and honey bee",
}
