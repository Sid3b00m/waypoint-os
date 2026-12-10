import os, sys, unittest, json, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import nomad_hw as hw

def dev(pid, cls="0300", slot="0000:01:00.0"):
    v, d = pid.split(":")
    return hw.PciDev(slot, int(v, 16), int(d, 16), int(cls, 16) << 8)

def fixtures():
    for line in open(os.path.join(HERE, "fixtures_pci.tsv")):
        if line.startswith("#") or not line.strip():
            continue
        yield line.rstrip("\n").split("\t")

class TestGpuTable(unittest.TestCase):
    def test_fixture_table(self):
        n = 0
        for pid, cls, label, comp, pkg, fam, extra in fixtures():
            with self.subTest(label):
                g = hw.classify(dev(pid, cls))
                self.assertIsNotNone(g, label)
                self.assertEqual(g.compute, comp, f"{label}: {g}")
                self.assertEqual(g.driver_pkg or "-", pkg, label)
                self.assertIn(fam, (g.family, g.gfx, g.generation), f"{label}: {g}")
                if extra.startswith("warn:"):
                    self.assertTrue(any(extra[5:] in hw.note_text(n_) for n_ in g.notes), g.notes)
                if extra.startswith("param:"):
                    self.assertIn(extra[6:], g.kernel_params)
                if extra.startswith("hsa:"):
                    self.assertEqual(g.hsa_override or "none", extra[4:])
                n += 1
        self.assertGreaterEqual(n, 55)

    def test_coverage_2011_2026(self):
        """Broad consumer/workstation/datacenter sample, 2011-2026: right compute path and a named generation."""
        n = 0
        for line in open(os.path.join(HERE, "fixtures_coverage_2011_2026.tsv")):
            if line.startswith("#") or not line.strip():
                continue
            pid, cls, label, comp = line.rstrip("\n").split("\t")
            with self.subTest(label):
                g = hw.classify(dev(pid, cls))
                self.assertIsNotNone(g, label)
                self.assertEqual(g.compute, comp, f"{label}: {g}")
                if "future" not in label and g.vendor in ("nvidia", "amd", "intel"):
                    self.assertNotIn(g.family.lower(), ("unknown", "intel gpu"), f"{label}: {g}")
                    self.assertNotIn(g.generation, ("?", "unknown"), f"{label}: {g}")
                n += 1
        self.assertGreaterEqual(n, 85)

    def test_fermi_and_terascale_are_display_only(self):
        g = hw.classify(dev("10de:1087")); self.assertEqual((g.family, g.compute, g.kernel_driver), ("Fermi", "cpu", "nouveau"))
        g = hw.classify(dev("1002:9900")); self.assertEqual((g.family, g.compute, g.kernel_driver), ("TERASCALE", "cpu", "radeon"))
        self.assertEqual(g.kernel_params, [])

    def test_virtual_display_is_cpu(self):
        for pid in ("1234:1111", "1af4:1050", "1b36:0100", "1a03:2000"):
            g = hw.classify(dev(pid))
            self.assertEqual(g.compute, "cpu")
        r = hw.detect([dev("1234:1111")], ram_gb=4)
        self.assertIsNone(r["primary"]); self.assertEqual(r["ollama"]["variant"], "cpu")
        self.assertEqual(r["admin_gpu_marker"], "none")

    def test_non_display_ignored(self):
        self.assertIsNone(hw.classify(dev("10de:10f0", cls="0403")))  # NVIDIA HDMI audio
        self.assertIsNone(hw.classify(dev("8086:a0ed", cls="0c03")))  # Intel USB

    def test_server_aspeed_plus_4x_v100(self):
        devs = [dev("1a03:2000", slot="0000:02:00.0")] + [dev("10de:1db4", "0302", f"0000:{i:02x}:00.0") for i in range(3, 7)]
        r = hw.detect(devs, ram_gb=256, vram_gb=16)
        self.assertEqual(r["nvidia_driver"], "nvidia-580"); self.assertEqual(r["admin_gpu_marker"], "nvidia")
        self.assertEqual(r["ollama"]["gpus"], "all"); self.assertEqual(r["default_model"], "qwen3:8b")

    def test_mixed_maxwell_and_ampere_uses_closed(self):
        r = hw.detect([dev("10de:13c0", slot="0000:01:00.0"), dev("10de:2204", slot="0000:02:00.0")])
        self.assertEqual(r["nvidia_driver"], "nvidia-580")

    def test_turing_plus_uses_open(self):
        r = hw.detect([dev("10de:2684")], vram_gb=24)
        self.assertEqual(r["nvidia_driver"], "nvidia-580-open"); self.assertEqual(r["default_model"], "qwen3:14b")

    def test_kepler_cpu_fallback(self):
        r = hw.detect([dev("10de:102d", "0302")], ram_gb=32)
        self.assertIsNone(r["primary"]); self.assertIsNone(r["nvidia_driver"])
        self.assertEqual(r["ollama"]["variant"], "cpu"); self.assertTrue(any("470" in hw.note_text(w) for w in r["warnings"]))
        self.assertEqual(r["default_model"], "qwen3:8b")  # 32 GB RAM * 0.5 = 16 GB budget

    def test_igpu_plus_dgpu_prefers_cuda(self):
        r = hw.detect([dev("8086:3e92", slot="0000:00:02.0"), dev("10de:1eb8", "0302", "0000:01:00.0")])
        self.assertEqual(r["primary"]["vendor"], "nvidia")

    def test_intel_igpu_plus_arc_prefers_arc(self):
        r = hw.detect([dev("8086:46a6", slot="0000:00:02.0"), dev("8086:56a0", slot="0000:03:00.0")])
        self.assertEqual(r["primary"]["pci_id"], "8086:56a0"); self.assertEqual(r["ollama"]["env"], ["OLLAMA_VULKAN=1"])

    def test_amd_rocm_runtime(self):
        r = hw.detect([dev("1002:15bf")], ram_gb=32)
        self.assertEqual(r["ollama"]["image"], "ollama/ollama:rocm")
        self.assertIn("HSA_OVERRIDE_GFX_VERSION=11.0.0", r["ollama"]["env"])
        self.assertEqual(r["admin_gpu_marker"], "amd"); self.assertEqual(r["amd_gfx"], "gfx1103")

    def test_kfd_overrides_table(self):
        g = hw.classify(dev("1002:73bf"), {"0000:01:00.0": "gfx1030"})
        self.assertEqual(g.gfx, "gfx1030")

    def test_newer_than_pool_goes_online(self):
        only615 = [d for d, s in hw.NV_IDS.items() if s == {"b615open"}]
        self.assertTrue(only615)
        g = hw.classify(dev(f"10de:{only615[0]:04x}"))
        self.assertEqual(g.driver_source, "online"); self.assertEqual(g.compute, "cuda")

    def test_branch_coverage_counts(self):
        kepler = [d for d, s in hw.NV_IDS.items() if s == {"b470"}]
        legacy = [d for d, s in hw.NV_IDS.items() if "b580" in s and "b580open" not in s]
        openm = [d for d, s in hw.NV_IDS.items() if "b580open" in s]
        self.assertGreater(len(kepler), 50); self.assertGreater(len(legacy), 100); self.assertGreater(len(openm), 200)

    def test_lspci_parser(self):
        txt = ("00:02.0 VGA compatible controller [0300]: Intel Corporation CometLake-S GT2 [UHD Graphics 630] [8086:9bc5] (rev 05)\n"
               "01:00.0 3D controller [0302]: NVIDIA Corporation TU104GL [Tesla T4] [10de:1eb8] (rev a1)\n"
               "01:00.1 Audio device [0403]: NVIDIA Corporation Device [10de:10f9]\n")
        d = hw.parse_lspci_nn(txt)
        self.assertEqual(len(d), 3); self.assertEqual(d[1].device, 0x1eb8); self.assertEqual(d[1].pci_class, 0x030200)

    def test_kfd_gfx_naming(self):
        import tempfile
        root = tempfile.mkdtemp(); n = os.path.join(root, "sys/class/kfd/kfd/topology/nodes/1"); os.makedirs(n)
        open(os.path.join(n, "properties"), "w").write("gfx_target_version 90010\nlocation_id 256\ndomain 0\n")
        self.assertEqual(hw.kfd_gfx_targets(root), {"0000:01:00.0": "gfx90a"})
        open(os.path.join(n, "properties"), "w").write("gfx_target_version 110003\nlocation_id 50432\ndomain 0\n")
        self.assertEqual(list(hw.kfd_gfx_targets(root).values()), ["gfx1103"])

class TestSdr(unittest.TestCase):
    def u(self, vid, pid, ser=""):
        return {"bus": "1-1", "vid": vid, "pid": pid, "serial": ser}
    def test_known_sdrs(self):
        cases = {("0bda", "2838"): "rtlsdr", ("1d50", "6089"): "hackrf", ("1d50", "60a1"): "airspy",
                 ("03eb", "800c"): "airspyhf", ("1df7", "3000"): "sdrplay", ("0403", "601f"): "lime",
                 ("0456", "b673"): "plutosdr", ("2500", "0020"): "uhd",
                 ("2500", "0021"): "uhd", ("0bda", "2832"): "rtlsdr", ("1df7", "3060"): "sdrplay",
                 ("2cf0", "5250"): "bladerf", ("1d50", "6108"): "lime", ("0456", "b672"): "plutosdr"}
        for (v, p), soapy in cases.items():
            r = hw.detect_sdr([self.u(v, p)])
            self.assertEqual(r["soapy_drivers"], [soapy])
        self.assertEqual(hw.detect_sdr([self.u("1df7", "3000")])["needs_online_install"], ["sdrplay"])
    def test_udev_rule_covers_every_sdr_vendor(self):
        rules = open(os.path.join(HERE, "..", "..", "overlay/etc/udev/rules.d/90-nomad-sdr.rules")).read()
        for vid, _pid in hw.SDR:
            self.assertRegex(rules, rf'ID_VENDOR_ID}}=="[^"]*\b{vid}\b', vid)
    def test_none(self):
        r = hw.detect_sdr([self.u("046d", "c52b")]); self.assertEqual(r["count"], 0)
    def test_kraken(self):
        r = hw.detect_sdr([self.u("0bda", "2838", str(1000 + i)) for i in range(5)])
        self.assertTrue(r["krakensdr"])

class TestCli(unittest.TestCase):
    def test_cli_write(self):
        import tempfile
        d = tempfile.mkdtemp(); f = os.path.join(d, "lspci.txt")
        open(f, "w").write("01:00.0 VGA compatible controller [0300]: NVIDIA Corporation GA102 [10de:2204]\n")
        env = dict(os.environ, NOMAD_STATE=d, NOMAD_ETC=d)
        subprocess.run([sys.executable, os.path.join(os.path.dirname(HERE), "nomad-hwdetect"), "gpu", "--lspci", f,
                        "--write", "--ram-gb", "16", "--vram-gb", "24"], check=True, env=env, capture_output=True)
        envf = open(os.path.join(d, "gpu.env")).read()
        self.assertIn("NOMAD_NVIDIA_DRIVER=nvidia-580-open", envf); self.assertIn("NOMAD_GPU_MARKER=nvidia", envf)
        self.assertEqual(json.load(open(os.path.join(d, "gpu.json")))["default_model"], "qwen3:14b")

if __name__ == "__main__":
    unittest.main(verbosity=1)

class TestWifi(unittest.TestCase):
    IW = open(os.path.join(HERE, "iw_list_intel8260.txt")).read()

    def test_parse_intel_8260(self):
        (p,) = hw.parse_iw_list(self.IW)
        self.assertTrue(p["ap"])
        self.assertIn(6, p["bands"]["2.4"])
        self.assertNotIn(14, p["bands"]["2.4"])           # disabled
        self.assertNotIn(52, p["bands"]["5"])             # no IR / radar: cannot beacon
        self.assertIn(36, p["bands"]["5"])

    def test_no_ap_mode(self):
        txt = "Wiphy phy1\n\tSupported interface modes:\n\t\t * managed\n\t\t * monitor\n\tBand 1:\n\t\tFrequencies:\n\t\t\t* 2412.0 MHz [1] (20.0 dBm)\n"
        (p,) = hw.parse_iw_list(txt)
        self.assertFalse(p["ap"])

    def _sys(self, tmp, phys):
        for phy, iface in phys:
            d = os.path.join(tmp, "sys/class/ieee80211", phy, "device/net", iface)
            os.makedirs(d)
        return tmp

    def test_detect_and_no_card(self):
        import tempfile
        with tempfile.TemporaryDirectory() as t:
            r = hw.detect_wifi(hw.scan_wifi(self._sys(t, [("phy0", "wlp3s0")]), self.IW))
            self.assertTrue(r["ap_capable"]); self.assertEqual(r["hotspot"]["iface"], "wlp3s0")
        with tempfile.TemporaryDirectory() as t:
            r = hw.detect_wifi(hw.scan_wifi(t, ""))
            self.assertEqual(r, {"count": 0, "cards": [], "ap_capable": False, "hotspot": None})
