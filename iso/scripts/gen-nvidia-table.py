#!/usr/bin/env python3
"""Generate hwdetect/data/nvidia-ids.tsv from Ubuntu Packages indexes.

The Modaliases: field of each nvidia-driver-<branch>[-open] package is the authoritative list
of PCI device IDs that branch supports (it is what ubuntu-drivers uses). We record, per device ID,
which branches support it. Usage:
  gen-nvidia-table.py OUT.tsv <26.04 Packages files...> -- <24.04 Packages files (for 470/Kepler)...>
"""
import re, sys
from collections import defaultdict

WANT_NEW = {"nvidia-driver-580": "b580", "nvidia-driver-580-open": "b580open",
            "nvidia-driver-615-open": "b615open"}
WANT_OLD = {"nvidia-driver-470": "b470"}

def scan(files, want, table):
    for f in files:
        for stanza in open(f, encoding="utf-8", errors="replace").read().split("\n\n"):
            m = re.search(r"^Package: (\S+)", stanza, re.M)
            if not m or m.group(1) not in want:
                continue
            ma = re.search(r"^Modaliases: (.*)$", stanza, re.M)
            if not ma:
                continue
            for dev in re.findall(r"pci:v000010DEd0000([0-9A-F]{4})", ma.group(1)):
                table[dev.lower()].add(want[m.group(1)])

def main():
    out = sys.argv[1]; args = sys.argv[2:]
    sep = args.index("--") if "--" in args else len(args)
    table = defaultdict(set)
    scan(args[:sep], WANT_NEW, table)
    scan(args[sep + 1:], WANT_OLD, table)
    cols = ["b470", "b580", "b580open", "b615open"]
    with open(out, "w") as fh:
        fh.write("# devid\t" + "\t".join(cols) + "\n# generated from Ubuntu Packages Modaliases (26.04 resolute; 470 from 24.04 noble)\n")
        for dev in sorted(table):
            fh.write(dev + "\t" + "\t".join("1" if c in table[dev] else "0" for c in cols) + "\n")
    print(f"{len(table)} device ids -> {out}")

if __name__ == "__main__":
    main()
