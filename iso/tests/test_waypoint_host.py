#!/usr/bin/env python3
"""Host-side Waypoint OS tests: radio controller (nomad-radio), hotspot controller (nomad-hotspot) and the :8099 status page.
Run: python3 iso/tests/test_waypoint_host.py   (needs PyYAML, as on the ISO)"""
import importlib.machinery, importlib.util, json, os, sys, tempfile, unittest
HERE = os.path.dirname(os.path.abspath(__file__))
LIB = os.path.join(HERE, "..", "overlay", "usr", "lib", "nomad")

def load(name, path):
    loader = importlib.machinery.SourceFileLoader(name, path)
    spec = importlib.util.spec_from_loader(name, loader)
    mod = importlib.util.module_from_spec(spec); loader.exec_module(mod); return mod

class RadioCtl(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = self.tmp.name
        for k, sub in (("NOMAD_RADIO_STATE", "state"), ("NOMAD_RADIO_ETC", "etc"), ("NOMAD_RADIO_SRC", "src"), ("NOMAD_STORAGE", "storage")):
            os.environ[k] = os.path.join(t, sub); os.makedirs(os.environ[k], exist_ok=True)
        os.makedirs(os.path.join(t, "src", "hardware"))
        with open(os.path.join(t, "src", "hardware", "baofeng-digirig.yaml"), "w") as f:
            f.write("ptt:\n  method: serial_rts\n  serial_port: /dev/null\nsquelch:\n  source: audio\n")
        self.r = load("nomad_radio", os.path.join(LIB, "nomad-radio"))
        self.r.LOG = os.path.join(t, "radio.log")
        self.calls = []
        def fake_sh(*cmd, **kw):
            self.calls.append(list(cmd))
            class R: returncode = 0; stdout = "inactive\n"; stderr = ""
            return R()
        self.r.sh = fake_sh

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, rel, text):
        p = os.path.join(self.tmp.name, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            f.write(text)
        return p

    def test_merged_config_uses_preset_and_override(self):
        self.write("etc/config.yaml", "hardware: hardware/baofeng-digirig.yaml\nstation: {callsign: KF0ABC}\n")
        cfg = self.r.merged_config()
        self.assertEqual(cfg["ptt"]["method"], "serial_rts")
        self.assertEqual(self.r.devices_for(cfg)[-1], "/dev/null")

    def test_preset_path_traversal_ignored(self):
        self.write("evil.yaml", "ptt: {method: rpi_gpio}\n")
        self.write("etc/config.yaml", "hardware: ../evil.yaml\n")
        self.assertNotEqual(self.r.merged_config()["ptt"].get("method"), "rpi_gpio")

    def test_device_paths_validated(self):
        cfg = {"ptt": {"method": "serial_rts", "serial_port": "/dev/../etc/shadow"}, "squelch": {"serial_port": "/etc/passwd"}}
        devs = self.r.devices_for(cfg)
        self.assertNotIn("/dev/../etc/shadow", devs); self.assertNotIn("/etc/passwd", devs)

    def test_docker_args_are_contained(self):
        self.write("etc/config.yaml", "hardware: hardware/baofeng-digirig.yaml\n")
        args = self.r.docker_run_args(self.r.merged_config())
        self.assertIn("--network", args); self.assertNotIn("--privileged", args)
        self.assertIn(f"{os.environ['NOMAD_RADIO_ETC']}:/app/config:ro", args)
        self.assertEqual(args[-4:], [self.r.IMAGE, "run", "-c", "/app/config/config.yaml"])
        self.assertIn("/dev/null:/dev/null", args)

    def test_apply_enable_disable_and_untrusted_values(self):
        self.write("etc/config.yaml", "station: {callsign: KF0ABC}\n")
        self.write("state/control.json", json.dumps({"enabled": True}))
        self.r.apply()
        self.assertIn(["systemctl", "enable", "radio-ai-gateway.service"], self.calls)
        self.assertIn(["systemctl", "restart", "--no-block", "radio-ai-gateway.service"], self.calls)
        st = json.load(open(os.path.join(os.environ["NOMAD_RADIO_STATE"], "state.json")))
        self.assertEqual(st["requested"], "enabled")
        self.calls.clear()
        self.write("state/control.json", json.dumps({"enabled": "yes; rm -rf /"}))   # only a real boolean enables
        self.r.apply()
        self.assertIn(["systemctl", "disable", "--now", "radio-ai-gateway.service"], self.calls)
        self.assertFalse(any("enable" == c[1] for c in self.calls if c[0] == "systemctl"))

    def test_enable_without_config_is_refused(self):
        self.write("state/control.json", json.dumps({"enabled": True}))
        self.assertEqual(self.r.apply(), 1)
        st = json.load(open(os.path.join(os.environ["NOMAD_RADIO_STATE"], "state.json")))
        self.assertEqual(st["phase"], "error")

    def test_prepare_offline_without_image_reports_error(self):
        self.write("etc/config.yaml", "station: {callsign: KF0ABC}\n")
        self.r.image_present = lambda: False
        self.r.online = lambda: False
        self.assertEqual(self.r.prepare(), 1)
        st = json.load(open(os.path.join(os.environ["NOMAD_RADIO_STATE"], "state.json")))
        self.assertIn("NOMAD-DATA", st["error"])

    def test_online_counts_any_http_answer(self):
        class R:
            def __init__(s, rc, out): s.returncode, s.stdout, s.stderr = rc, out, ""
        self.r.sh = lambda *c, **k: R(0, "401")
        self.assertTrue(self.r.online())
        self.r.sh = lambda *c, **k: R(0, "000")
        self.assertFalse(self.r.online())
        self.r.sh = lambda *c, **k: R(6, "000")
        self.assertFalse(self.r.online())

    def test_stopped_explains_missing_sound_card(self):
        self.write("state/control.json", json.dumps({"enabled": True}))
        class R: returncode = 0; stderr = ""; stdout = "ValueError: No input device matching 'All-In-One-Cable'\n"
        self.r.sh = lambda *c, **k: R()
        os.environ["SERVICE_RESULT"] = "exit-code"; os.environ["EXIT_STATUS"] = "1"
        try:
            self.r.stopped()
        finally:
            del os.environ["SERVICE_RESULT"], os.environ["EXIT_STATUS"]
        st = json.load(open(os.path.join(os.environ["NOMAD_RADIO_STATE"], "state.json")))
        self.assertEqual(st["phase"], "error"); self.assertIn("sound card", st["error"])

    def test_heal_removes_control_dir_made_by_old_path_unit(self):
        d = os.path.join(os.environ["NOMAD_RADIO_STATE"], "control.json"); os.makedirs(d)
        self.r.heal()
        self.assertFalse(os.path.exists(d))

    def test_path_unit_does_not_mkdir_the_watched_file(self):
        unit = open(os.path.join(LIB, "..", "systemd", "system", "nomad-radio-ctl.path")).read()
        self.assertNotIn("MakeDirectory=yes", unit)

class BooksGuest(unittest.TestCase):
    """nomad-content books-guest: anonymous view+download, no public sign-up (Calibre-Web app.db)."""
    def test_sets_guest_library_once(self):
        import sqlite3
        c = load("nomad_content", os.path.join(LIB, "nomad-content"))
        with tempfile.TemporaryDirectory() as t:
            os.makedirs(os.path.join(t, "calibreweb", "config"))
            db = os.path.join(t, "calibreweb", "config", "app.db")
            con = sqlite3.connect(db)
            con.execute("create table settings (id integer primary key, config_anonbrowse smallint, config_public_reg smallint)")
            con.execute("insert into settings values (1, 0, 1)")
            con.execute("create table user (id integer primary key, name text, role smallint)")
            con.execute("insert into user values (1, 'admin', 1), (2, 'Guest', 32)")
            con.commit(); con.close()
            calls = []
            c.STORAGE = t; c.log = lambda m: None
            c.sh = lambda *a, **k: calls.append(a)
            self.assertTrue(c.books_guest())
            con = sqlite3.connect(db)
            self.assertEqual(con.execute("select config_anonbrowse, config_public_reg from settings").fetchone(), (1, 0))
            self.assertEqual(con.execute("select role from user where name='Guest'").fetchone()[0], 32 | 2 | 256)
            self.assertEqual(con.execute("select role from user where name='admin'").fetchone()[0], 1)
            con.close()
            self.assertEqual(calls, [("docker", "stop", "nomad_calibreweb"), ("docker", "start", "nomad_calibreweb")])
            calls.clear()
            self.assertTrue(c.books_guest())   # already set: no restart
            self.assertEqual(calls, [])

class HotspotCtl(unittest.TestCase):
    CARD = {"phy": "phy0", "iface": "wlp3s0", "driver": "iwlwifi", "bus": "pci", "mac": "02:00:00:aa:bb:01", "ap": True,
            "bands": {"2.4": list(range(1, 14)), "5": [36, 40, 44, 48, 149]}}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = self.tmp.name
        os.environ.update(NOMAD_HOTSPOT_STATE=os.path.join(t, "state"), NOMAD_HOTSPOT_CONF=os.path.join(t, "dash", "hotspot.json"),
                          NOMAD_WIFI_JSON=os.path.join(t, "hw", "wifi.json"), NOMAD_HOTSPOT_NMCONF=os.path.join(t, "nm", "waypoint-hotspot.nmconnection"),
                          NOMAD_CONF=os.path.join(t, "nomad.conf"))
        self.h = load("nomad_hotspot", os.path.join(LIB, "nomad-hotspot"))
        self.h.LOG = os.path.join(t, "hotspot.log"); self.h.HWDETECT = "/nonexistent"
        self.calls, self.active, self.up_rc, self.existing, self.client = [], False, 0, None, None
        test = self
        def fake_sh(*cmd, **kw):
            cmd = list(cmd); test.calls.append(cmd)
            out, rc = "", 0
            if cmd[:2] == ["nmcli", "-s"]:
                rc = 10 if not test.existing else 0
                out = test.existing or ""
            elif "up" in cmd and "connection" in cmd:
                rc = test.up_rc; test.active = rc == 0
            elif "down" in cmd and "connection" in cmd:
                test.active = False
            elif "--active" in cmd:
                out = "waypoint-hotspot:wlp3s0\n" if test.active else ""
            elif cmd[:4] == ["nmcli", "-t", "-f", "DEVICE,STATE,CONNECTION"]:
                out = f"wlp3s0:connected:{test.client}\n" if test.client else "wlp3s0:disconnected:\n"
            elif cmd[:2] == ["iw", "dev"] and cmd[-1] == "info":
                out = "Interface wlp3s0\n\ttype AP\n\tchannel 6 (2437 MHz)\n" if test.active else "\ttype managed\n"
            elif cmd[-2:] == ["station", "dump"]:
                out = "Station aa:bb:cc:dd:ee:ff (on wlp3s0)\n\tsignal:  \t-41 [-41, -45] dBm\n\tconnected time:\t120 seconds\n"
            class R: pass
            r = R(); r.returncode = rc; r.stdout = out; r.stderr = "boom" if rc else ""
            return r
        self.h.sh = fake_sh
        self.h.socket.gethostname = lambda: "nomad-e81b"

    def tearDown(self):
        self.tmp.cleanup()

    def wifi(self, card):
        os.makedirs(os.path.dirname(os.environ["NOMAD_WIFI_JSON"]), exist_ok=True)
        with open(os.environ["NOMAD_WIFI_JSON"], "w") as f:
            json.dump({"count": 1 if card else 0, "cards": [card] if card else [], "ap_capable": bool(card), "hotspot": card}, f)

    def conf(self):
        return json.load(open(os.environ["NOMAD_HOTSPOT_CONF"]))

    def state(self):
        return json.load(open(os.path.join(os.environ["NOMAD_HOTSPOT_STATE"], "state.json")))

    def control(self, **kw):
        p = os.path.join(os.environ["NOMAD_HOTSPOT_STATE"], "control.json")
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as f:
            json.dump(kw, f)

    def test_no_card_is_safe(self):
        self.wifi(None)
        self.assertEqual(self.h.boot(), 0)
        self.assertEqual(self.state()["phase"], "no-card")
        self.assertFalse(os.path.exists(os.environ["NOMAD_HOTSPOT_CONF"]))
        self.assertFalse([c for c in self.calls if c[:1] == ["nmcli"]])

    def test_first_boot_creates_waypoint_ssid(self):
        self.wifi(self.CARD)
        self.h.boot()
        c = self.conf()
        self.assertEqual(c["ssid"], "Waypoint-e81b"); self.assertEqual((c["band"], c["channel"]), ("bg", 6))
        self.assertTrue(c["enabled"]); self.assertGreaterEqual(len(c["password"]), 12)
        self.assertEqual(oct(os.stat(os.environ["NOMAD_HOTSPOT_CONF"]).st_mode & 0o777), "0o600")
        kf = open(os.environ["NOMAD_HOTSPOT_NMCONF"]).read()
        for line in ("mode=ap", "ssid=Waypoint-e81b", "channel=6", "pmf=1", "method=shared", "interface-name=wlp3s0"):
            self.assertIn(line, kf)
        st = self.state()
        self.assertEqual(st["phase"], "on"); self.assertEqual(st["clients"][0]["signal_dbm"], -41)
        self.assertNotIn(c["password"], json.dumps(st))
        self.assertIn(["iw", "reg", "set", "US"], self.calls)

    def test_adopts_existing_connection(self):
        self.wifi(self.CARD)
        self.existing = ("802-11-wireless.ssid:Waypoint-e81b\n802-11-wireless-security.psk:KeepThisPass99\n"
                         "802-11-wireless.band:bg\n802-11-wireless.channel:6\n")
        self.h.boot()
        self.assertEqual(self.conf()["password"], "KeepThisPass99")

    def test_card_in_client_use_left_off(self):
        self.wifi(self.CARD); self.client = "HomeWiFi"
        self.h.boot()
        self.assertFalse(self.conf()["enabled"])
        self.assertIn("autoconnect=false", open(os.environ["NOMAD_HOTSPOT_NMCONF"]).read())

    def test_apply_validates_and_strips_password(self):
        self.wifi(self.CARD); self.h.boot()
        self.control(request_id="r1", ssid="bad\nssid", channel=6, band="bg")
        self.assertEqual(self.h.apply(), 1)
        self.assertFalse(self.state()["last_request"]["ok"]); self.assertEqual(self.conf()["ssid"], "Waypoint-e81b")
        self.control(request_id="r2", ssid="Camp Net", password="NewPass12345", band="bg", channel=11)
        self.assertEqual(self.h.apply(), 0)
        c = self.conf(); self.assertEqual((c["ssid"], c["password"], c["channel"]), ("Camp Net", "NewPass12345", 11))
        ctl = open(os.path.join(os.environ["NOMAD_HOTSPOT_STATE"], "control.json")).read()
        self.assertNotIn("NewPass12345", ctl)
        self.assertTrue(self.state()["last_request"]["ok"])
        self.control(request_id="r3", band="bg", channel=13)        # US: 1-11 only
        self.assertEqual(self.h.apply(), 1)

    def test_refused_settings_roll_back(self):
        self.wifi(self.CARD); self.h.boot()
        old = self.conf()
        self.up_rc = 4
        self.control(request_id="r4", band="a", channel=36)
        self.assertEqual(self.h.apply(), 1)
        self.assertEqual(self.conf(), old)
        self.assertIn("channel=6", open(os.environ["NOMAD_HOTSPOT_NMCONF"]).read())
        self.assertIn("previous settings were restored", self.state()["last_request"]["error"])

    def test_regenerate_and_disable(self):
        self.wifi(self.CARD); self.h.boot(); old = self.conf()["password"]
        self.control(request_id="r5", regenerate_password=True); self.h.apply()
        self.assertNotEqual(self.conf()["password"], old)
        self.control(request_id="r6", enabled=False); self.h.apply()
        self.assertEqual(self.state()["phase"], "off")
        self.assertIn("autoconnect=false", open(os.environ["NOMAD_HOTSPOT_NMCONF"]).read())

    def test_status_page_never_reads_hotspot_secret(self):
        src = open(os.path.join(LIB, "nomad-status-server")).read()
        self.assertNotIn("hotspot", src)


class Portal(unittest.TestCase):
    def setUp(self):
        self.p = load("nomad_portal", os.path.join(LIB, "nomad-portal"))

    def test_dns_answers_everything_with_gateway(self):
        import struct
        q = b"\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00" + b"\x07example\x03com\x00" + b"\x00\x01\x00\x01"
        r = self.p.dns_answer(q)
        self.assertEqual(r[:2], b"\x12\x34"); self.assertEqual(struct.unpack(">H", r[6:8])[0], 1)
        self.assertEqual(r[-4:], bytes([10, 42, 0, 1]))
        aaaa = q[:-4] + b"\x00\x1c\x00\x01"
        self.assertEqual(struct.unpack(">H", self.p.dns_answer(aaaa)[6:8])[0], 0)

    def test_probe_table(self):
        self.assertEqual(self.p.probe_for("connectivitycheck.gstatic.com", "/generate_204")[0], 204)
        self.assertIn("Success", self.p.probe_for("captive.apple.com", "/hotspot-detect.html")[1])
        self.assertEqual(self.p.probe_for("www.msftconnecttest.com", "/connecttest.txt")[1], "Microsoft Connect Test")
        self.assertIsNone(self.p.probe_for("example.com", "/"))


class AdminCtl(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = self.tmp.name
        os.environ.update(NOMAD_ADMIN_STATE=os.path.join(t, "state"), NOMAD_ADMIN_FILE=os.path.join(t, "dash", "admin.json"),
                          NOMAD_ADMIN_NOTE=os.path.join(t, "root-note.txt"), NOMAD_ADMIN_ISSUE=os.path.join(t, "issue.d", "w.issue"),
                          NOMAD_ADMIN_DRYRUN="1")
        self.a = load("nomad_admin", os.path.join(LIB, "nomad-admin")); self.a.LOG = os.path.join(t, "admin.log")
        self.ran = []
        import time as _time
        self.addCleanup(setattr, self.a.subprocess, "run", self.a.subprocess.run)   # a.subprocess is the real module
        self.addCleanup(setattr, self.a.time, "sleep", _time.sleep)
        self.a.subprocess.run = lambda cmd, **kw: self.ran.append(cmd) or type("R", (), {"returncode": 0})()
        self.a.time.sleep = lambda s: None

    def tearDown(self):
        self.tmp.cleanup()

    def ctl(self, **kw):
        import datetime
        d = {"request_id": "r1", "requested_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")}
        d.update(kw)
        p = os.path.join(os.environ["NOMAD_ADMIN_STATE"], "control.json"); os.makedirs(os.path.dirname(p), exist_ok=True)
        json.dump(d, open(p, "w"))

    def state(self):
        return json.load(open(os.path.join(os.environ["NOMAD_ADMIN_STATE"], "state.json")))

    def test_hash_roundtrip_and_format(self):
        rec = self.a.hash_password("a-long-enough-password")
        self.assertTrue(self.a.verify("a-long-enough-password", rec)); self.assertFalse(self.a.verify("wrong", rec))
        self.assertEqual((rec["alg"], rec["N"], rec["r"], rec["p"]), ("scrypt", 16384, 8, 1)); self.assertNotIn("a-long-enough", json.dumps(rec))

    def test_boot_generates_once_and_set_password_clears_note(self):
        self.a.boot()
        note = open(os.environ["NOMAD_ADMIN_NOTE"]).read().strip()
        self.assertGreaterEqual(len(note), 16)
        self.assertEqual(oct(os.stat(os.environ["NOMAD_ADMIN_NOTE"]).st_mode & 0o777), "0o600")
        self.assertEqual(oct(os.stat(os.environ["NOMAD_ADMIN_FILE"]).st_mode & 0o777), "0o600")
        self.assertTrue(self.a.verify(note, json.load(open(os.environ["NOMAD_ADMIN_FILE"]))))
        self.assertNotIn(note, open(os.environ["NOMAD_ADMIN_ISSUE"]).read())
        before = open(os.environ["NOMAD_ADMIN_FILE"]).read(); self.a.boot()
        self.assertEqual(before, open(os.environ["NOMAD_ADMIN_FILE"]).read())          # second boot keeps it
        import io; sys.stdin = io.StringIO("my-own-new-password\n")
        try:
            self.assertEqual(self.a.set_password(["--stdin"]), 0)
        finally:
            sys.stdin = sys.__stdin__
        self.assertFalse(os.path.exists(os.environ["NOMAD_ADMIN_NOTE"]))
        self.assertTrue(self.a.verify("my-own-new-password", json.load(open(os.environ["NOMAD_ADMIN_FILE"]))))

    def test_short_password_refused(self):
        import io; sys.stdin = io.StringIO("short\n")
        try:
            self.assertEqual(self.a.set_password(["--stdin"]), 1)
        finally:
            sys.stdin = sys.__stdin__
        self.assertFalse(os.path.exists(os.environ["NOMAD_ADMIN_FILE"]))

    def test_apply_whitelist_freshness_and_replay(self):
        self.ctl(action="reboot")
        self.assertEqual(self.a.apply(), 0)
        self.assertEqual(self.state()["dry_run"], "systemctl --no-block reboot")
        self.assertEqual(self.a.apply(), 0)                                           # consumed: no second run
        self.ctl(action="poweroff", request_id="r2"); self.a.apply()
        self.assertEqual(self.state()["dry_run"], "systemctl --no-block poweroff")
        for bad in ("halt", "reboot; rm -rf /", "../x", None, ["reboot"]):
            self.ctl(action=bad, request_id="r3"); self.assertEqual(self.a.apply(), 1)
            self.assertFalse(self.state()["ok"])
        self.ctl(action="reboot", request_id="r4", requested_at="2020-01-01T00:00:00.000Z")
        self.assertEqual(self.a.apply(), 1); self.assertEqual(self.state()["error"], "stale request")
        self.assertEqual(self.ran, [])                                                  # dry run never calls systemctl

    def test_real_path_runs_systemctl_without_shell(self):
        os.environ["NOMAD_ADMIN_DRYRUN"] = "0"
        self.ctl(action="poweroff")
        self.a.apply()
        self.assertEqual(self.ran, [["systemctl", "--no-block", "poweroff"]])

    def test_status_page_never_reads_admin_secret(self):
        self.assertNotIn("admin.json", open(os.path.join(LIB, "nomad-status-server")).read())


class AiCtl(unittest.TestCase):
    """nomad-ai: plan / docker run args / verification / fallback / reboot case, with a fake docker + Ollama."""

    GPU = {"fingerprint": "abc", "primary": {"slot": "0000:01:00.0"}, "default_model": "llama3.2:3b",
           "ollama": {"variant": "vulkan", "image": "ollama/ollama:0.33.3", "env": ["OLLAMA_VULKAN=1"], "devices": ["/dev/dri"]},
           "gpus": [{"slot": "0000:01:00.0", "vendor": "amd", "family": "VI", "generation": "GCN4", "pci_id": "1002:67c7", "gfx": "gfx803",
                     "compute": "vulkan", "discrete": True, "notes": ["gfx803 is not in the ollama:rocm allowlist; using Vulkan (RADV)"],
                     "name": "AMD Radeon Pro WX 5100"}]}
    INSPECT = {"Config": {"Image": "ollama/ollama:0.33.3", "Labels": {"io.project-nomad.managed": "true", "org.opencontainers.image.version": "24.04"},
                          "Env": ["OLLAMA_NO_CLOUD=1", "OLLAMA_KV_CACHE_TYPE=q8_0", "PATH=/usr/bin", "NVIDIA_VISIBLE_DEVICES=all", "OLLAMA_HOST=0.0.0.0:11434"]},
               "HostConfig": {"Binds": ["/opt/project-nomad/storage/ollama:/root/.ollama"], "RestartPolicy": {"Name": "unless-stopped"},
                              "PortBindings": {"11434/tcp": [{"HostIp": "", "HostPort": "11434"}]}, "Devices": None, "DeviceRequests": None},
               "NetworkSettings": {"Networks": {"project-nomad_default": {"Aliases": ["nomad_ollama", "0123456789ab"]}}},
               "State": {"Running": True}}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = self.tmp.name
        os.environ.update(NOMAD_AI_STATE=os.path.join(t, "ai"), NOMAD_AI_HWDIR=os.path.join(t, "hw"), NOMAD_AI_GPUENV=os.path.join(t, "gpu.env"))
        os.makedirs(os.environ["NOMAD_AI_HWDIR"]); os.makedirs(os.environ["NOMAD_AI_STATE"])
        self.a = load("nomad_ai", os.path.join(LIB, "nomad-ai"))
        self.a.HWDETECT = self.a.GPU_APPLY = "/nonexistent"
        self.a.time.sleep = lambda s: None
        json.dump(self.GPU, open(os.path.join(os.environ["NOMAD_AI_HWDIR"], "gpu.json"), "w"))
        open(os.environ["NOMAD_AI_GPUENV"], "w").write('NOMAD_OLLAMA_IMAGE=ollama/ollama:0.33.3\nNOMAD_DEFAULT_MODEL=llama3.2:3b\n')
        self.calls = []; self.container = json.loads(json.dumps(self.INSPECT)); self.gpu_found = True; self.run_ok = True
        a = self.a
        def fake_docker(*args, timeout=0):
            self.calls.append(args)
            if args[0] == "inspect":
                return (0, json.dumps([self.container])) if self.container else (1, "no such")
            if args[0] == "run":
                if not self.run_ok:
                    return 125, "0123abcd\ndocker: Error response from daemon: boom: cannot start\n\nRun 'docker run --help'"
                self.container = json.loads(json.dumps(self.INSPECT)); self.last_run = list(args)
                self.container["Config"]["Image"] = args[-1]
                return 0, "id"
            if args[0] == "logs":
                lib = "cpu" if (not self.gpu_found or "--device" not in getattr(self, "last_run", [])) else "Vulkan"
                line = ('time=x level=INFO msg="inference compute" id=0 library=Vulkan name=Vulkan0 description="AMD Radeon Pro WX 5100 Graphics (RADV POLARIS10)" '
                        'type=discrete total="8.0 GiB"') if lib == "Vulkan" else 'time=x msg="inference compute" id=cpu library=cpu total="15.6 GiB"'
                return 0, 'time=x msg="server config" env=map[]\n' + line + "\n"
            return 0, ""
        a.docker = fake_docker
        a.wait_ready = lambda seconds=0: True
        self.ps = {"models": [{"name": "llama3.1:8b", "size": 6_000_000_000, "size_vram": 6_000_000_000}]}
        def fake_http(method, path, body=None, timeout=0):
            if path == "/api/tags":
                return {"models": [{"name": "llama3.1:8b", "size": 4_900_000_000}, {"name": "nomic-embed-text:v1.5", "size": 274_000_000}]}
            if path == "/api/ps":
                return self.ps
            if path == "/api/generate" and body.get("options", {}).get("num_gpu") == 0:
                return {"eval_count": 64, "eval_duration": 16_000_000_000, "load_duration": 1_000_000_000}
            if path == "/api/generate" and "prompt" in body:
                return {"eval_count": 64, "eval_duration": 3_200_000_000, "load_duration": 1_000_000_000}
            return {}
        a.http = fake_http

    def tearDown(self):
        self.tmp.cleanup()

    def state(self):
        return json.load(open(os.path.join(os.environ["NOMAD_AI_STATE"], "state.json")))

    # ---- pure functions
    def test_plan_wx5100_auto_is_vulkan(self):
        pl = self.a.plan(self.GPU, "auto", None, "ollama/ollama:0.33.3", {})
        self.assertEqual((pl["variant"], pl["devices"], pl["env"]), ("vulkan", ["/dev/dri"], {"OLLAMA_VULKAN": "1", "OLLAMA_IGPU_ENABLE": "1"}))
        self.assertEqual(pl["gpu"], "AMD Radeon Pro WX 5100"); self.assertEqual(pl["image"], "ollama/ollama:0.33.3")

    def test_plan_enables_integrated_gpus_for_vulkan(self):
        pl = self.a.plan(self.GPU, "auto", None, "ollama/ollama:0.33.3", {})
        self.assertEqual(pl["env"].get("OLLAMA_IGPU_ENABLE"), "1")
        cpu = self.a.plan(self.GPU, "cpu", None, "ollama/ollama:0.33.3", {})
        self.assertNotIn("OLLAMA_IGPU_ENABLE", cpu["env"])

    def test_plan_overrides(self):
        cpu = self.a.plan(self.GPU, "cpu", None, "ollama/ollama:0.33.3", {})
        self.assertEqual((cpu["variant"], cpu["devices"], cpu["gpu"]), ("cpu", [], None)); self.assertEqual(cpu["env"]["OLLAMA_VULKAN"], "0")
        rocm = self.a.plan(self.GPU, "rocm", 0, "ollama/ollama:0.33.3", {})
        self.assertEqual((rocm["image"], rocm["devices"], rocm["env"].get("ROCR_VISIBLE_DEVICES")), ("ollama/ollama:rocm", ["/dev/kfd", "/dev/dri"], "0"))
        back = self.a.plan(self.GPU, "vulkan", 0, "ollama/ollama:rocm", {"NOMAD_OLLAMA_IMAGE": "ollama/ollama:0.33.3"})
        self.assertEqual((back["image"], back["env"]["GGML_VK_VISIBLE_DEVICES"]), ("ollama/ollama:0.33.3", "0"))
        cuda = self.a.plan(self.GPU, "cuda", None, "ollama/ollama:0.33.3", {})
        self.assertEqual((cuda["gpus"], cuda["devices"], cuda["env"]["NVIDIA_VISIBLE_DEVICES"]), ("all", [], "all"))
        none = self.a.plan({"gpus": [], "ollama": {"variant": "cpu"}}, "vulkan", None, "x/y:1", {})
        self.assertEqual(none["variant"], "cpu")

    def test_run_args_keep_data_and_replace_gpu_env(self):
        pl = self.a.plan(self.GPU, "auto", None, "ollama/ollama:0.33.3", {})
        args = self.a.build_run_args(self.INSPECT, pl)
        j = " ".join(args)
        for want in ("--name nomad_ollama", "--restart unless-stopped", "--network project-nomad_default", "-p 11434:11434",
                     "-v /opt/project-nomad/storage/ollama:/root/.ollama", "--label io.project-nomad.managed=true",
                     "-e OLLAMA_NO_CLOUD=1", "-e OLLAMA_KV_CACHE_TYPE=q8_0", "-e OLLAMA_VULKAN=1", "--device /dev/dri"):
            self.assertIn(want, j)
        self.assertNotIn("NVIDIA_VISIBLE_DEVICES", j); self.assertNotIn("PATH=", j); self.assertNotIn("org.opencontainers", j)
        self.assertNotIn("0123456789ab", j); self.assertEqual(args[-1], "ollama/ollama:0.33.3")

    def test_log_parsing(self):
        logs = ('msg="server config" a\nmsg="inference compute" id=cpu library=cpu total="15 GiB"\n'
                'msg="server config" b\nmsg="inference compute" id=0 library=Vulkan description="AMD Radeon Pro WX 5100 (RADV)" total="8.0 GiB"\n')
        f = self.a.parse_inference_compute(self.a.current_process_log(logs))
        self.assertEqual(self.a.backend_from(f)[0], "Vulkan"); self.assertEqual(self.a.backend_from(self.a.parse_inference_compute(logs[:logs.rfind("msg=\"server")]))[0], "cpu")

    def test_gpu_names_are_shortened(self):
        sn = self.a.short_name
        self.assertEqual(sn("Advanced Micro Devices, Inc. [AMD/ATI] Ellesmere [Radeon Pro WX 5100]", "amd"), "AMD Radeon Pro WX 5100")
        self.assertEqual(sn("NVIDIA Corporation GP104GL [Quadro P4000]", "nvidia"), "NVIDIA Quadro P4000")
        self.assertEqual(sn("AMD Radeon Pro WX 5100", "amd"), "AMD Radeon Pro WX 5100")
        self.assertEqual(sn("", None), "")

    def test_model_pick_skips_embedding_models(self):
        ms = [{"name": "nomic-embed-text:v1.5", "size": 1}, {"name": "llama3.1:8b", "size": 5}, {"name": "tiny:1b", "size": 2}]
        self.assertEqual(self.a.pick_model(ms, None), "tiny:1b"); self.assertEqual(self.a.pick_model(ms, "llama3.1:8b"), "llama3.1:8b")
        self.assertIsNone(self.a.pick_model([{"name": "nomic-embed-text", "size": 1}], None))

    def test_request_validation(self):
        import datetime
        fresh = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        ok = {"action": "setup", "mode": "vulkan", "gpu": 1, "benchmark": False, "request_id": "r-1", "requested_at": fresh}
        self.assertEqual(self.a.valid_request(ok, None)[0]["mode"], "vulkan")
        self.assertEqual(self.a.valid_request(ok, "r-1")[1], "already handled")
        for k, v in (("mode", "rm -rf"), ("mode", ["cpu"]), ("gpu", 99), ("gpu", "1"), ("gpu", True), ("action", "reboot"), ("benchmark", "yes"),
                     ("request_id", "a b"), ("requested_at", "2020-01-01T00:00:00.000Z")):
            bad = dict(ok, **{k: v}); self.assertIsNone(self.a.valid_request(bad, None)[0], (k, v))

    def test_hardware_changed(self):
        hc = self.a.hardware_changed
        self.assertEqual(hc(self.GPU, None, False), (False, None))                      # fresh install, no AI yet: nothing to warn about
        self.assertTrue(hc(self.GPU, None, True)[0])                                    # AI exists but was never set up for this hardware
        self.assertFalse(hc(self.GPU, {"fingerprint": "abc"}, True)[0])
        ch = hc(self.GPU, {"fingerprint": "old", "gpu": "NVIDIA Quadro"}, True)
        self.assertTrue(ch[0]); self.assertIn("NVIDIA Quadro", ch[1])

    # ---- whole runs
    def test_setup_gpu_success_records_speed_and_clears_banner(self):
        self.assertEqual(self.a.do_setup("auto", None, True), 0)
        s = self.state(); r = s["result"]
        self.assertTrue(s["ok"]); self.assertEqual((r["variant"], r["backend"], r["model"]), ("vulkan", "Vulkan", "llama3.1:8b"))
        self.assertEqual((r["tok_s"], r["tok_s_cpu"], r["offload_pct"]), (20.0, 4.0, 100))
        self.assertIn("--device", self.last_run); self.assertFalse(s["hardware_changed"])
        self.assertEqual(json.load(open(os.path.join(os.environ["NOMAD_AI_STATE"], "configured.json")))["fingerprint"], "abc")
        self.assertIn(("rm", "-f", "nomad_ollama.old"), self.calls)                     # old container removed only after the new one answered
        self.assertEqual([x["state"] for x in s["steps"]].count("failed"), 0)

    def test_setup_falls_back_to_cpu_when_gpu_not_found(self):
        self.gpu_found = False
        self.assertEqual(self.a.do_setup("auto", None, False), 0)
        s = self.state(); r = s["result"]
        self.assertEqual((r["variant"], r["backend"]), ("cpu", "cpu")); self.assertIn("did not find the GPU", r["fallback_reason"])
        self.assertNotIn("--device", self.last_run)                                     # final container is the CPU one
        self.assertTrue(any(x["id"] == "fallback" and x["state"] == "ok" for x in s["steps"]))

    def test_failed_recreate_puts_old_container_back(self):
        self.run_ok = False
        self.assertEqual(self.a.do_setup("auto", None, False), 1)
        s = self.state(); self.assertEqual(s["phase"], "failed"); self.assertIn("old one was put back", s["message"])
        self.assertEqual([x["state"] for x in s["steps"] if x["id"] == "container"], ["failed"])
        self.assertIn(("rename", "nomad_ollama.old", "nomad_ollama"), self.calls); self.assertIn(("start", "nomad_ollama"), self.calls)

    def test_missing_ollama_container_is_explained(self):
        self.container = None
        self.assertEqual(self.a.do_setup("auto", None, False), 1)
        self.assertIn("Install the AI Assistant", self.state()["message"])

    def test_reboot_needed_stops_cleanly_without_touching_the_container(self):
        gpu_apply = os.path.join(self.tmp.name, "gpu-apply"); open(gpu_apply, "w").write("#!/bin/sh\n")
        self.a.GPU_APPLY = gpu_apply
        hw = os.environ["NOMAD_AI_HWDIR"]
        self.a.run = lambda cmd, timeout=0, env=None, input=None: (json.dump({"boot_id": self.a.boot_id()}, open(os.path.join(hw, "reboot-needed"), "w")) or (0, "ok"))
        self.assertEqual(self.a.do_setup("auto", None, False), 0)
        s = self.state(); self.assertTrue(s["needs_reboot"]); self.assertTrue(s["ok"])
        self.assertFalse(any(c[0] in ("run", "rename", "stop") for c in self.calls))
        self.assertTrue(s["reboot_needed"])

    def test_forced_cpu_and_bad_gpu_number(self):
        self.assertEqual(self.a.do_setup("cpu", None, True), 0)
        r = self.state()["result"]; self.assertEqual(r["variant"], "cpu"); self.assertNotIn("tok_s_cpu", r); self.assertEqual(r["tok_s"], 20.0)
        self.assertEqual(self.a.do_setup("auto", 5, False), 1); self.assertIn("no GPU number 5", self.state()["message"])

    def test_boot_flags_unconfigured_hardware_but_changes_nothing(self):
        self.assertEqual(self.a.cmd_boot(), 0)
        self.assertTrue(self.state()["hardware_changed"])
        self.assertFalse(any(c[0] in ("run", "rename", "stop", "rm", "pull") for c in self.calls))

    def test_control_file_replay_and_unknown_action_do_nothing(self):
        import datetime
        fresh = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        ctl = os.path.join(os.environ["NOMAD_AI_STATE"], "control.json")
        json.dump({"action": "setup", "mode": "auto", "gpu": None, "benchmark": False, "request_id": "q1", "requested_at": fresh}, open(ctl, "w"))
        self.assertEqual(self.a.cmd_apply(), 0)
        n = len(self.calls); self.assertEqual(self.a.cmd_apply(), 0); self.assertEqual(len(self.calls), n)   # same id again: ignored
        json.dump({"action": "format", "request_id": "q2", "requested_at": fresh}, open(ctl, "w"))
        self.assertEqual(self.a.cmd_apply(), 1); self.assertEqual(len(self.calls), n)

class ComposeMounts(unittest.TestCase):
    """The admin login gate and the hotspot page read /etc/nomad/dashboard inside the Command Center."""
    ROOT = os.path.join(HERE, "..", "..")

    def test_template_mounts_dashboard_dir_read_only(self):
        import subprocess
        out = subprocess.run([sys.executable, os.path.join(self.ROOT, "iso/scripts/render-compose-template.py"),
                              os.path.join(self.ROOT, "install/management_compose.yaml"),
                              os.path.join(self.ROOT, "iso/config/images.list")],
                             check=True, capture_output=True, text=True).stdout
        self.assertIn("- /etc/nomad/dashboard:/host/nomad-dashboard:ro", out)
        self.assertIn("- /var/lib/nomad/update:/host-update", out)
        self.assertIn("- /var/backups/waypoint-update:/backups", out)

    def test_nomad_stack_adds_mount_to_existing_compose_once(self):
        import subprocess
        with tempfile.TemporaryDirectory() as t:
            c = os.path.join(t, "compose.yml")
            with open(c, "w") as f:
                f.write("services:\n  admin:\n    volumes:\n"
                        "      - /opt/project-nomad/collections:/host/collections:ro  # x\n"
                        "      - /etc/radio-ai-gateway:/host/radio-etc\n")
            fn = subprocess.run(["sed", "-n", "/^ensure_mount(){/,/^}/p", os.path.join(LIB, "nomad-stack")],
                                check=True, capture_output=True, text=True).stdout
            script = (f'COMPOSE={c}; nlog(){{ :; }}\n{fn}\n' +
                      'for i in 1 2; do ensure_mount "/opt/project-nomad/collections:/host/collections" '
                      '"/etc/nomad/dashboard:/host/nomad-dashboard:ro" "/host/nomad-dashboard"; done\n')
            subprocess.run(["bash", "-c", script], check=True)
            text = open(c).read()
            self.assertEqual(text.count("/host/nomad-dashboard"), 1)
            self.assertIn("      - /etc/nomad/dashboard:/host/nomad-dashboard:ro\n      - /etc/radio-ai-gateway", text)
            self.assertTrue(os.path.exists(c + ".pre-mounts"))

class UpdateHost(unittest.TestCase):
    """nomad-update-host installs release host files staged by the updater sidecar, with backups."""
    def run_helper(self, t):
        import subprocess
        env = dict(os.environ, NOMAD_UPDATE_DIR=os.path.join(t, "u"), NOMAD_UPDATE_ROOT=os.path.join(t, "root"),
                   NOMAD_UPDATE_BACKUPS=os.path.join(t, "bk"))
        return subprocess.run(["bash", os.path.join(LIB, "nomad-update-host")], env=env, capture_output=True, text=True)

    def put(self, path, text):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(text)

    def test_installs_staged_files_with_backup(self):
        with tempfile.TemporaryDirectory() as t:
            st, root = os.path.join(t, "u", "staged"), os.path.join(t, "root")
            self.put(os.path.join(st, "root/usr/lib/nomad/nomad-stack"), "new stack\n")
            self.put(os.path.join(st, "root/usr/lib/systemd/system/nomad-new.service"), "[Unit]\n")
            self.put(os.path.join(st, "root/etc/passwd"), "evil\n")
            self.put(os.path.join(st, "nomad.conf.defaults"), "NOMAD_PORT=9999\nNOMAD_NEW_KEY=1\n")
            self.put(os.path.join(st, "request.json"), json.dumps({"tag": "v0.2.0", "timestamp": "20261210-010203"}))
            self.put(os.path.join(root, "usr/lib/nomad/nomad-stack"), "old stack\n")
            self.put(os.path.join(root, "etc/nomad/nomad.conf"), "NOMAD_PORT=8080\n")
            self.put(os.path.join(t, "u", "apply-request"), "")
            r = self.run_helper(t)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertEqual(open(os.path.join(root, "usr/lib/nomad/nomad-stack")).read(), "new stack\n")
            self.assertTrue(os.path.exists(os.path.join(root, "usr/lib/systemd/system/nomad-new.service")))
            self.assertFalse(os.path.exists(os.path.join(root, "etc/passwd")), "only appliance paths")
            bk = os.path.join(t, "bk", "20261210-010203")
            self.assertEqual(open(os.path.join(bk, "files/usr/lib/nomad/nomad-stack")).read(), "old stack\n")
            conf = open(os.path.join(root, "etc/nomad/nomad.conf")).read()
            self.assertIn("NOMAD_PORT=8080", conf); self.assertNotIn("NOMAD_PORT=9999", conf)
            self.assertIn("NOMAD_NEW_KEY=1", conf)
            state = json.load(open(os.path.join(t, "u", "host-state.json")))
            self.assertEqual((state["tag"], state["state"]), ("v0.2.0", "done"))
            self.assertFalse(os.path.exists(st)); self.assertFalse(os.path.exists(os.path.join(t, "u", "apply-request")))

    def test_no_request_does_nothing_and_bad_request_is_refused(self):
        with tempfile.TemporaryDirectory() as t:
            st = os.path.join(t, "u", "staged")
            self.put(os.path.join(st, "root/usr/lib/nomad/x"), "x")
            self.put(os.path.join(st, "request.json"), json.dumps({"tag": "main; reboot", "timestamp": "20261210-010203"}))
            self.assertEqual(self.run_helper(t).returncode, 0)
            self.assertFalse(os.path.exists(os.path.join(t, "u", "host-state.json")))
            self.put(os.path.join(t, "u", "apply-request"), "")
            self.assertEqual(self.run_helper(t).returncode, 0)
            self.assertEqual(json.load(open(os.path.join(t, "u", "host-state.json")))["state"], "failed")
            self.assertFalse(os.path.exists(os.path.join(t, "root", "usr/lib/nomad/x")))

    def test_path_unit_watches_request_file_and_is_enabled(self):
        unit = open(os.path.join(HERE, "..", "overlay/usr/lib/systemd/system/nomad-update-host.path")).read()
        self.assertIn("PathExists=/var/lib/nomad/update/apply-request", unit)
        self.assertNotIn("MakeDirectory", unit)
        for f in ("../scripts/chroot-configure.sh", "../overlay/usr/lib/nomad/nomad-target-finalize"):
            self.assertIn("nomad-update-host.path", open(os.path.join(HERE, f)).read())

class StatusPage(unittest.TestCase):
    def test_books_password_never_on_8099(self):
        with tempfile.NamedTemporaryFile("w", delete=False) as f:
            f.write("BOOKS_URL_PORT=8420\nBOOKS_USER=admin\nBOOKS_PASSWORD=Sup3rS3cret-xyz\n")
        os.environ["NOMAD_CREDENTIALS_FILE"] = f.name
        s = load("nomad_status", os.path.join(LIB, "nomad-status-server"))
        c = s.creds()
        self.assertNotIn("BOOKS_PASSWORD", c); self.assertEqual(c.get("BOOKS_PASSWORD_SET"), "1")
        st = {"host": "nomad-x", "ip": "10.0.0.5", "steps": {}, "content": {}, "gpu": {}, "sdr": {}, "downloads": [],
              "books": c, "content_done": False, "log": []}
        html = s.page(st)
        self.assertNotIn("Sup3rS3cret-xyz", html); self.assertNotIn("Sup3rS3cret-xyz", json.dumps(st))
        self.assertIn("/library", html); self.assertIn("Waypoint OS", html)
        self.assertIn("guest", html); self.assertNotIn("password", html.lower())
        os.unlink(f.name)

class LibraryTier(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = self.tmp.name
        os.environ["NOMAD_LIBRARY_STATE"] = os.path.join(t, "state"); os.makedirs(os.environ["NOMAD_LIBRARY_STATE"])
        os.environ["NOMAD_LIBRARY_ENV"] = os.path.join(t, "library.env")
        os.environ["NOMAD_LIBRARY_MARKER"] = os.path.join(t, "done")
        open(os.environ["NOMAD_LIBRARY_MARKER"], "w").write("x")
        open(os.environ["NOMAD_LIBRARY_ENV"], "w").write("# comment\nNOMAD_LIBRARY_TIER=essentials\nOTHER=1\n")
        self.m = load("nomad_library_tier", os.path.join(LIB, "nomad-library-tier"))
        self.calls = []
        def fake(*cmd):
            self.calls.append(list(cmd))
            class R: returncode = 0; stderr = ""; stdout = ""
            return R()
        self.m.sh = fake

    def tearDown(self):
        self.tmp.cleanup()

    def req(self, obj):
        with open(os.path.join(os.environ["NOMAD_LIBRARY_STATE"], "control.json"), "w") as f:
            json.dump(obj, f)

    def state(self):
        return json.load(open(os.path.join(os.environ["NOMAD_LIBRARY_STATE"], "state.json")))

    def test_full_request_sets_env_clears_marker_starts_unit(self):
        self.req({"tier": "full"}); self.assertEqual(self.m.apply(), 0)
        env = open(os.environ["NOMAD_LIBRARY_ENV"]).read()
        self.assertIn("NOMAD_LIBRARY_TIER=full", env); self.assertNotIn("essentials", env)
        self.assertIn("OTHER=1", env); self.assertIn("# comment", env)
        self.assertFalse(os.path.exists(os.environ["NOMAD_LIBRARY_MARKER"]))
        self.assertIn(["systemctl", "start", "--no-block", "nomad-library-firstboot.service"], self.calls)
        self.assertEqual(self.state()["phase"], "started")

    def test_anything_but_exact_full_is_ignored(self):
        for bad in ({"tier": "full; rm -rf /"}, {"tier": "essentials"}, {"tier": True}, ["full"]):
            self.req(bad); self.m.apply()
        self.assertEqual(self.calls, [])
        self.assertIn("essentials", open(os.environ["NOMAD_LIBRARY_ENV"]).read())
        self.assertTrue(os.path.exists(os.environ["NOMAD_LIBRARY_MARKER"]))

    def test_missing_env_line_is_added_and_bad_json_is_harmless(self):
        open(os.environ["NOMAD_LIBRARY_ENV"], "w").write("X=1\n")
        self.req({"tier": "full"}); self.m.apply()
        self.assertIn("NOMAD_LIBRARY_TIER=full", open(os.environ["NOMAD_LIBRARY_ENV"]).read())
        open(os.path.join(os.environ["NOMAD_LIBRARY_STATE"], "control.json"), "w").write("{not json")
        self.assertEqual(self.m.apply(), 0)

    def test_path_unit_watches_the_control_file(self):
        unit = open(os.path.join(LIB, "..", "systemd", "system", "nomad-library-ctl.path")).read()
        self.assertIn("PathChanged=/var/lib/nomad/library/control.json", unit)
        self.assertNotIn("MakeDirectory", unit)


if __name__ == "__main__":
    unittest.main(verbosity=1)
