#!/usr/bin/env python3
"""Waypoint OS hardware detection: GPUs (driver branch + Ollama variant) and SDRs.

Pure-Python, stdlib only, so it runs on the minimal base and in unit tests.
Data tables live in ./data (see README in iso/). Every decision is a lookup, not a guess:
  * NVIDIA branch support: data/nvidia-ids.tsv, generated from the Modaliases field of Ubuntu's
    nvidia-driver-* packages (the same data ubuntu-drivers uses).
  * NVIDIA/AMD/Intel generation names: range tables (display, and AMD gfx when KFD is absent).
  * AMD ROCm eligibility: the ollama:rocm allowlist + HSA overrides used by the Waypoint admin.
"""
from __future__ import annotations
import json, os, re
from dataclasses import dataclass, field, asdict

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")

# ---------------------------------------------------------------- tables
def _rows(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as fh:
        for line in fh:
            if line.strip() and not line.startswith("#"):
                yield line.rstrip("\n").split("\t")

def load_ranges(name):
    return [(int(r[0], 16), int(r[1], 16), r[2:]) for r in _rows(name)]

def lookup_range(table, devid: int):
    """Narrowest matching range wins (so specific entries can sit inside broad ones)."""
    best = None
    for lo, hi, rest in table:
        if lo <= devid <= hi and (best is None or (hi - lo) < (best[1] - best[0])):
            best = (lo, hi, rest)
    return best[2] if best else None

def load_nvidia_ids():
    cols = None; out = {}
    with open(os.path.join(DATA, "nvidia-ids.tsv")) as fh:
        for line in fh:
            if line.startswith("# devid"):
                cols = line[2:].split()[1:]; continue
            if line.startswith("#") or not line.strip():
                continue
            p = line.split()
            out[int(p[0], 16)] = {c for c, v in zip(cols, p[1:]) if v == "1"}
    return out

NV_IDS = load_nvidia_ids()
NV_ARCH = load_ranges("nvidia-arch.tsv")
AMD = load_ranges("amd-gpus.tsv")
INTEL = load_ranges("intel-gpus.tsv")

# ollama:rocm bundled rocBLAS allowlist and the overrides the Waypoint admin applies
ROCM_NATIVE = {"gfx908", "gfx90a", "gfx942", "gfx950", "gfx1030", "gfx1100", "gfx1101",
               "gfx1102", "gfx1150", "gfx1151", "gfx1200", "gfx1201"}
def hsa_override(gfx: str):
    if gfx == "gfx1103":
        return "11.0.0"
    if re.fullmatch(r"gfx103[1-6]", gfx):
        return "10.3.0"
    return None

VENDOR = {0x10DE: "nvidia", 0x1002: "amd", 0x8086: "intel"}
VIRTUAL_DISPLAY = {0x1234: "bochs/qemu-std", 0x1AF4: "virtio-gpu", 0x1B36: "qxl", 0x15AD: "vmware-svga",
                   0x1A03: "aspeed-bmc", 0x102B: "matrox", 0x1414: "hyperv"}

# ---------------------------------------------------------------- PCI enumeration
@dataclass
class PciDev:
    slot: str
    vendor: int
    device: int
    pci_class: int          # 24-bit class code, e.g. 0x030000
    driver: str | None = None
    name: str = ""
    @property
    def is_display(self):
        return (self.pci_class >> 16) == 0x03 or (self.pci_class >> 8) == 0x1200  # VGA/3D/display, or processing accel (e.g. MI/Gaudi)

def scan_sysfs(sysroot="/"):
    base = os.path.join(sysroot, "sys/bus/pci/devices")
    devs = []
    if not os.path.isdir(base):
        return devs
    for slot in sorted(os.listdir(base)):
        d = os.path.join(base, slot)
        try:
            rd = lambda f: open(os.path.join(d, f)).read().strip()
            v, dv, cl = int(rd("vendor"), 16), int(rd("device"), 16), int(rd("class"), 16)
        except OSError:
            continue
        drv = os.path.join(d, "driver")
        devs.append(PciDev(slot, v, dv, cl, os.path.basename(os.readlink(drv)) if os.path.islink(drv) else None))
    return devs

_LSPCI = re.compile(r"^(?P<slot>\S+)\s+(?P<cname>[^\[]*)\[(?P<cls>[0-9a-fA-F]{4})\]:\s+(?P<name>.*)\[(?P<v>[0-9a-fA-F]{4}):(?P<d>[0-9a-fA-F]{4})\]")
def parse_lspci_nn(text):
    """Parse `lspci -nn` output (used by tests/fixtures and as a fallback)."""
    devs = []
    for line in text.splitlines():
        m = _LSPCI.match(line.strip())
        if m:
            devs.append(PciDev(m["slot"], int(m["v"], 16), int(m["d"], 16), int(m["cls"], 16) << 8, None, m["name"].strip()))
    return devs

# ---------------------------------------------------------------- classification
@dataclass
class GpuInfo:
    slot: str
    vendor: str
    pci_id: str
    family: str
    generation: str
    kernel_driver: str            # in-kernel/needed module
    driver_pkg: str | None        # host driver branch to install (NVIDIA only)
    driver_source: str            # "kernel" | "iso-pool" | "online" | "none"
    compute: str                  # cuda | rocm | vulkan | cpu
    ollama_variant: str           # cuda | rocm | vulkan | cpu
    discrete: bool = True
    hsa_override: str | None = None
    gfx: str | None = None
    notes: list = field(default_factory=list)
    kernel_params: list = field(default_factory=list)

def gpu_note(text, severity="info"):
    """A note shown on the Command Center. severity: info (plain gray) | warn (amber) | error (red)."""
    if severity not in ("info", "warn", "error"):
        severity = "info"
    return {"text": text, "severity": severity}

def note_text(n):
    return n["text"] if isinstance(n, dict) else str(n)

def classify(dev: PciDev, kfd_gfx: dict | None = None, branches=None) -> GpuInfo | None:
    branches = branches or {}
    legacy = branches.get("legacy", "580"); open_b = branches.get("open", "580"); newest = branches.get("newest", "615")
    pid = f"{dev.vendor:04x}:{dev.device:04x}"
    vend = VENDOR.get(dev.vendor)
    if not dev.is_display:
        return None
    if vend is None:
        if dev.vendor in VIRTUAL_DISPLAY:
            return GpuInfo(dev.slot, VIRTUAL_DISPLAY[dev.vendor], pid, "virtual/BMC display", "-", dev.driver or "-",
                           None, "none", "cpu", "cpu", False, notes=[gpu_note("Display-only adapter; AI runs on the CPU.", "warn")])
        return None

    if vend == "nvidia":
        arch = lookup_range(NV_ARCH, dev.device) or ["Unknown", "0", ""]
        name, cc = arch[0], float(arch[1])
        sup = NV_IDS.get(dev.device, set())
        g = GpuInfo(dev.slot, "nvidia", pid, name, f"CC {cc:g}" if cc else "?", "nvidia", None, "none", "cpu", "cpu")
        if "b580open" in sup:                                    # Turing and newer: open kernel modules
            g.driver_pkg, g.driver_source = f"nvidia-{open_b}-open", "iso-pool"
            g.compute = g.ollama_variant = "cuda"
        elif "b580" in sup:                                      # Maxwell / Pascal / Volta: closed modules
            g.driver_pkg, g.driver_source = f"nvidia-{legacy}", "iso-pool"
            g.compute = g.ollama_variant = "cuda"
            g.notes.append(gpu_note(f"{name}: uses the {legacy} closed driver (newer branches dropped this generation)"))
        elif "b615open" in sup:                                  # newer than the pooled branch
            g.driver_pkg, g.driver_source = f"nvidia-{newest}-open", "online"
            g.compute = g.ollama_variant = "cuda"
            g.notes.append(gpu_note(f"This GPU is newer than the offline driver pool; an internet connection is needed to install nvidia-{newest}-open", "warn"))
        elif name == "Fermi":
            g.kernel_driver = "nouveau"
            g.notes.append(gpu_note("Fermi (2010-12): the last NVIDIA driver for this card is not packaged for Ubuntu 26.04, "
                           "and Ollama needs a newer GPU. Display works; AI runs on the CPU.", "warn"))
        elif "b470" in sup or name == "Kepler":
            g.kernel_driver = "nouveau"
            g.notes.append(gpu_note("Kepler: the 470 legacy driver is not packaged for Ubuntu 26.04, and Ollama needs a newer GPU. "
                           "Display works; AI runs on the CPU.", "warn"))
        elif name == "Unknown-new" or dev.device >= 0x2c00:
            g.driver_pkg, g.driver_source = f"nvidia-{newest}-open", "online"
            g.compute = g.ollama_variant = "cuda"
            g.notes.append(gpu_note("Unrecognised (probably newer) NVIDIA GPU: trying the newest open driver online; AI stays on the CPU until it loads.", "warn"))
        else:
            g.kernel_driver = "nouveau"
            g.notes.append(gpu_note("This NVIDIA device is not in any supported driver list; AI runs on the CPU.", "warn"))
        return g

    if vend == "amd":
        r = lookup_range(AMD, dev.device)
        gfx = (kfd_gfx or {}).get(dev.slot) or (r[1] if r else None)
        fam, gen = (r[0], r[2]) if r else ("unknown", "?")
        g = GpuInfo(dev.slot, "amd", pid, fam, gen, "amdgpu", None, "kernel", "cpu", "cpu", gfx=gfx)
        apu_ids = {0x15dd, 0x15d8, 0x1636, 0x1638, 0x164c, 0x15e7, 0x163f, 0x1681, 0x164e, 0x13c0, 0x1506,
                   0x15bf, 0x15c8, 0x1900, 0x1901, 0x150e, 0x1586, 0x1114, 0x1304, 0x9830, 0x9831, 0x9832, 0x9833, 0x9834, 0x9835, 0x9836, 0x9837, 0x9838, 0x9839, 0x9850, 0x9870, 0x98e4}
        g.discrete = dev.device not in apu_ids and not (0x1304 <= dev.device <= 0x131d)
        if fam == "TERASCALE":
            g.kernel_driver, g.driver_source, g.gfx = "radeon", "kernel", None
            g.notes.append(gpu_note(f"{gen} (pre-GCN, 2010-13): display only; AI runs on the CPU.", "warn"))
            return g
        if fam == "SI":
            g.kernel_params += ["radeon.si_support=0", "amdgpu.si_support=1"]
        if fam == "CIK":
            g.kernel_params += ["radeon.cik_support=0", "amdgpu.cik_support=1"]
        if gfx and (gfx in ROCM_NATIVE or hsa_override(gfx)):
            g.compute = g.ollama_variant = "rocm"; g.hsa_override = hsa_override(gfx)
        elif fam in ("SI", "CIK", "VI", "GFX9", "NAVI1", "NAVI2", "NAVI3", "NAVI4", "CDNA1"):
            g.compute = g.ollama_variant = "vulkan"
            g.notes.append(gpu_note("Using Vulkan (this card is too old for ROCm)"))
        else:
            g.notes.append(gpu_note("Unknown AMD GPU; AI runs on the CPU (Vulkan may still work — try Settings > AI Hardware).", "warn"))
        if fam in ("SI", "CIK"):
            g.notes.append(gpu_note("GCN1/2: a kernel setting was applied so the newer driver can run. Restart once for it to take effect.", "warn"))
        return g

    if vend == "intel":
        r = lookup_range(INTEL, dev.device)
        gen, kdrv, vk, note = (r[0], r[1], r[2] == "1", r[3]) if r else ("unknown", "i915", False, "")
        discrete = gen in ("Xe-HPG", "Xe-HPC") or (0x4905 <= dev.device <= 0x4909) or (0xe202 <= dev.device <= 0xe212)
        g = GpuInfo(dev.slot, "intel", pid, note.split(" (")[0] if note else "Intel GPU", gen, kdrv, None, "kernel",
                    "vulkan" if vk else "cpu", "vulkan" if vk else "cpu", discrete)
        if not r:
            g.notes.append(gpu_note("Unrecognised Intel GPU; AI runs on the CPU. If a display driver loaded, try Vulkan in Settings > AI Hardware.", "warn"))
        elif not vk:
            g.notes.append(gpu_note(f"{gen}: this Intel GPU is too limited for AI acceleration; AI runs on the CPU.", "warn"))
        if gen == "Xe-HPC":
            g.notes.append(gpu_note("Data Center GPU Max: using a best-effort kernel setting (xe force_probe)."))
            g.kernel_params += [f"xe.force_probe={dev.device:04x}"]
        return g
    return None

RANK = {"cuda": 4, "rocm": 3, "vulkan": 2, "cpu": 0}
def pick_primary(gpus):
    usable = [g for g in gpus if g.compute != "cpu"]
    if not usable:
        return None
    return sorted(usable, key=lambda g: (RANK[g.compute], g.discrete), reverse=True)[0]

def nvidia_branch_for(gpus, branches=None):
    """One host driver must serve every NVIDIA card: closed legacy if any Maxwell-Volta is present."""
    pk = [g.driver_pkg for g in gpus if g.vendor == "nvidia" and g.driver_pkg]
    if not pk:
        return None
    legacy = (branches or {}).get("legacy", "580")
    if f"nvidia-{legacy}" in pk:
        return f"nvidia-{legacy}"
    online = [p for p in pk if (branches or {}).get("newest", "615") in p]
    return online[0] if online and len(set(pk)) == 1 else sorted(pk)[0]

MODEL_TIERS = [  # (min effective GB, model) - small defaults; bigger models are a UI choice
    (20.0, "qwen3:14b"), (10.0, "qwen3:8b"), (5.0, "llama3.2:3b"), (0.0, "llama3.2:1b")]
def pick_model(vram_gb: float | None, ram_gb: float, compute: str, tiers=MODEL_TIERS):
    eff = vram_gb if (compute in ("cuda", "rocm") and vram_gb) else ram_gb * 0.5
    if compute == "vulkan" and vram_gb:
        eff = vram_gb * 0.8
    for gb, model in tiers:
        if eff >= gb:
            return model, eff
    return tiers[-1][1], eff

def ollama_runtime(primary: GpuInfo | None, ollama_tag: str = "0.33.3"):
    """Container settings for nomad_ollama matching the primary GPU."""
    if primary is None:
        return {"variant": "cpu", "image": f"ollama/ollama:{ollama_tag}", "env": [], "devices": [], "gpus": None}
    v = primary.ollama_variant
    if v == "cuda":
        return {"variant": v, "image": f"ollama/ollama:{ollama_tag}", "env": [], "devices": [], "gpus": "all"}
    if v == "rocm":
        env = [f"HSA_OVERRIDE_GFX_VERSION={primary.hsa_override}"] if primary.hsa_override else []
        return {"variant": v, "image": "ollama/ollama:rocm", "env": env, "devices": ["/dev/kfd", "/dev/dri"], "gpus": None}
    if v == "vulkan":
        return {"variant": v, "image": f"ollama/ollama:{ollama_tag}", "env": ["OLLAMA_VULKAN=1"], "devices": ["/dev/dri"], "gpus": None}
    return {"variant": "cpu", "image": f"ollama/ollama:{ollama_tag}", "env": [], "devices": [], "gpus": None}

def detect(devs, kfd_gfx=None, ram_gb=8.0, vram_gb=None, branches=None):
    gpus = [g for g in (classify(d, kfd_gfx, branches) for d in devs) if g]
    real = [g for g in gpus if g.vendor in ("nvidia", "amd", "intel")]
    prim = pick_primary(real)
    model, eff = pick_model(vram_gb, ram_gb, prim.compute if prim else "cpu")
    return {
        "gpus": [asdict(g) for g in gpus],
        "primary": asdict(prim) if prim else None,
        "nvidia_driver": nvidia_branch_for(real, branches),
        "admin_gpu_marker": ("nvidia" if prim and prim.compute == "cuda" else
                             "amd" if prim and prim.compute == "rocm" else "none"),
        "amd_gfx": prim.gfx if prim and prim.vendor == "amd" else None,
        "kernel_params": sorted({p for g in real for p in g.kernel_params}),
        "ollama": ollama_runtime(prim),
        "default_model": model, "model_budget_gb": round(eff, 1),
        "warnings": [n for g in real for n in g.notes],
    }

# ---------------------------------------------------------------- SDR
def load_sdr():
    return {(r[0].lower(), r[1].lower()): {"device": r[2], "soapy": r[3], "online_only": r[4] == "1",
            "notes": r[5] if len(r) > 5 else ""} for r in _rows("sdr-usb.tsv")}
SDR = load_sdr()

def scan_usb(sysroot="/"):
    base = os.path.join(sysroot, "sys/bus/usb/devices"); out = []
    if not os.path.isdir(base):
        return out
    for n in sorted(os.listdir(base)):
        d = os.path.join(base, n)
        try:
            v = open(os.path.join(d, "idVendor")).read().strip(); p = open(os.path.join(d, "idProduct")).read().strip()
        except OSError:
            continue
        ser = ""
        try:
            ser = open(os.path.join(d, "serial")).read().strip()
        except OSError:
            pass
        out.append({"bus": n, "vid": v.lower(), "pid": p.lower(), "serial": ser})
    return out

def detect_sdr(usb):
    found = []
    for u in usb:
        s = SDR.get((u["vid"], u["pid"]))
        if s:
            found.append({**u, **s})
    rtl = [f for f in found if f["soapy"] == "rtlsdr"]
    kraken = len(rtl) >= 5 and sum(1 for f in rtl if f["serial"] in {"1000", "1001", "1002", "1003", "1004"}) >= 5
    return {"sdrs": found, "count": len(found), "krakensdr": kraken,
            "needs_online_install": sorted({f["soapy"] for f in found if f["online_only"]}),
            "soapy_drivers": sorted({f["soapy"] for f in found})}

def kfd_gfx_targets(sysroot="/"):
    """Map PCI slot -> gfx target from /sys/class/kfd topology (authoritative when amdgpu is bound)."""
    out = {}
    base = os.path.join(sysroot, "sys/class/kfd/kfd/topology/nodes")
    if not os.path.isdir(base):
        return out
    for n in os.listdir(base):
        try:
            props = dict(l.split() for l in open(os.path.join(base, n, "properties")) if len(l.split()) == 2)
        except OSError:
            continue
        v = int(props.get("gfx_target_version", "0"))
        if not v:
            continue
        major, minor, step = v // 10000, (v // 100) % 100, v % 100
        gfx = f"gfx{major}{minor:x}{step:x}" if major < 10 else f"gfx{major}{minor}{step:x}"
        loc = int(props.get("location_id", "0"))
        dom = int(props.get("domain", "0"))
        slot = f"{dom:04x}:{(loc >> 8) & 0xff:02x}:{(loc >> 3) & 0x1f:02x}.{loc & 7}"
        out[slot] = gfx
    return out

# ---------------------------------------------------------------- Wi-Fi (hotspot)
def parse_iw_list(text):
    """`iw list` -> [{phy, ap, modes, bands: {"2.4": [ch...], "5": [ch...]}}]. A channel counts for AP use only
    when it is not disabled, not no-IR and not radar (DFS) - the kernel refuses to beacon there."""
    phys, cur, band, in_modes, in_freqs = [], None, None, False, False
    for raw in text.splitlines():
        line = raw.strip()
        if raw.startswith("Wiphy "):
            cur = {"phy": raw.split()[1], "ap": False, "modes": [], "bands": {}}
            phys.append(cur); band = None; in_modes = in_freqs = False
            continue
        if cur is None:
            continue
        indent = len(raw) - len(raw.lstrip("\t"))
        if indent == 1:
            in_modes = line.startswith("Supported interface modes")
            in_freqs = False
            m = re.match(r"Band (\d+):", line)
            band = m.group(1) if m else None
            continue
        if in_modes and indent == 2 and line.startswith("* "):
            cur["modes"].append(line[2:].strip())
            cur["ap"] = cur["ap"] or line[2:].strip() == "AP"
            continue
        if band and indent == 2:
            in_freqs = line.startswith("Frequencies")
            continue
        if band and in_freqs and indent >= 3:
            m = re.match(r"\* (\d+)(?:\.\d+)? MHz \[(\d+)\](.*)", line)
            if not m:
                continue
            mhz, ch, rest = int(m.group(1)), int(m.group(2)), m.group(3)
            if any(x in rest for x in ("disabled", "no IR", "radar", "no-IR")):
                continue
            key = "2.4" if 2400 <= mhz < 2500 else "5" if 5000 <= mhz < 5900 else "6" if mhz >= 5925 else None
            if key:
                cur["bands"].setdefault(key, []).append(ch)
    return phys

def scan_wifi(sysroot="/", iw_text=None):
    """AP-capable Wi-Fi cards: phy + netdev + driver from sysfs, AP support/channels from `iw list`."""
    if iw_text is None:
        try:
            import subprocess
            iw_text = subprocess.run(["iw", "list"], capture_output=True, text=True, timeout=10).stdout
        except Exception:
            iw_text = ""
    parsed = {p["phy"]: p for p in parse_iw_list(iw_text)}
    base = os.path.join(sysroot, "sys/class/ieee80211")
    cards = []
    for phy in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        d = os.path.join(base, phy)
        nets = sorted(os.listdir(os.path.join(d, "device/net"))) if os.path.isdir(os.path.join(d, "device/net")) else []
        drv = os.path.basename(os.path.realpath(os.path.join(d, "device/driver"))) if os.path.exists(os.path.join(d, "device/driver")) else ""
        mac = ""
        try:
            mac = open(os.path.join(d, "macaddress")).read().strip()
        except OSError:
            pass
        p = parsed.get(phy, {"ap": False, "modes": [], "bands": {}})
        bus = "usb" if "/usb" in os.path.realpath(os.path.join(d, "device")) else "pci" if "/pci" in os.path.realpath(os.path.join(d, "device")) else "virtual"
        cards.append({"phy": phy, "iface": nets[0] if nets else "", "driver": drv, "mac": mac, "bus": bus,
                      "ap": p["ap"], "bands": p["bands"], "modes": p["modes"]})
    return cards

def detect_wifi(cards):
    ap = [c for c in cards if c["ap"] and c["iface"]]
    # prefer a built-in (PCI) card over USB dongles and virtual radios
    ap.sort(key=lambda c: ({"pci": 0, "usb": 1}.get(c["bus"], 2), c["phy"]))
    return {"count": len(cards), "cards": cards, "ap_capable": bool(ap), "hotspot": ap[0] if ap else None}
