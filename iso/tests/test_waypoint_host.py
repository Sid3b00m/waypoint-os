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

if __name__ == "__main__":
    unittest.main(verbosity=1)
