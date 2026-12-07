#!/usr/bin/env python3
"""Host-side Waypoint OS tests: radio controller (nomad-radio) and the :8099 status page.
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

class BackupCtl(unittest.TestCase):
    """nomad-backup with a fake USB mount: archive contents, rotation, restore round-trip, and refusal of bad input."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); t = self.tmp.name
        self.b = load("nomad_backup", os.path.join(LIB, "nomad-backup"))
        self.b.MNT = os.path.join(t, "usb"); os.makedirs(self.b.MNT)
        self.b.STATE_DIR = os.path.join(t, "state"); self.b.LOG = os.path.join(t, "backup.log")
        self.src = {}
        for k in self.b.FILES:
            d = os.path.join(t, "host", k); os.makedirs(d); self.b.FILES[k] = d; self.src[k] = d
        self.write("radio-etc/config.yaml", "station: {callsign: KF0ABC}\n")
        self.write("books-inbox/mybook.epub", "book")
        self.write("kb_uploads/note.txt", "kb")
        class Usb:
            def __enter__(s):
                s.dir = os.path.join(self.b.MNT, self.b.SUBDIR); return s
            def __exit__(s, *a): pass
        self.b.Usb = Usb
        self.b.dump_db = lambda dest: open(dest, "w").write("-- sql\n")
        self.sql = []
        real = self.b.subprocess.run
        def fake_run(cmd, **kw):
            if cmd[:2] == ["docker", "exec"]:
                self.sql.append(kw["stdin"].read())
                class R: returncode = 0; stdout = ""; stderr = ""
                return R()
            return real(cmd, **kw)
        self.b.subprocess.run = fake_run

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, rel, text):
        p = os.path.join(self.tmp.name, "host", rel); os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, "w").write(text)

    def state(self):
        return json.load(open(os.path.join(self.b.STATE_DIR, "state.json")))

    def _auto_setup(self, ctl):
        self.calls = []
        self.b.backup = lambda pw=None: self.calls.append(("backup", pw)) or 0
        if ctl is not None:
            os.makedirs(self.b.STATE_DIR, exist_ok=True)
            open(os.path.join(self.b.STATE_DIR, "auto.json"), "w").write(ctl)

    def test_auto_does_nothing_unless_enabled(self):
        for ctl in (None, "{}", '{"enabled": false}', '{"enabled": "true"}', '{"enabled": 1}', "not json"):
            self._auto_setup(ctl)
            self.assertEqual(self.b.auto(), 0)
            self.assertEqual(self.calls, [], ctl)

    def test_auto_backs_up_unencrypted_when_enabled_then_rate_limits(self):
        self._auto_setup('{"enabled": true}')
        self.assertEqual(self.b.auto(), 0)
        self.assertEqual(self.calls, [("backup", None)])
        self.b.auto()  # drive re-plugged straight away
        self.assertEqual(len(self.calls), 1)
        self.b.AUTO_MIN_GAP = 0
        self.b.auto()
        self.assertEqual(len(self.calls), 2)

    def test_auto_skips_while_another_run_is_in_progress(self):
        self._auto_setup('{"enabled": true}')
        self.b.write_state(phase="running")
        self.b.auto()
        self.assertEqual(self.calls, [])

    def test_backup_then_restore_round_trip(self):
        self.assertEqual(self.b.backup(), 0)
        st = self.state(); self.assertEqual(st["phase"], "done"); self.assertEqual(len(st["archives"]), 1)
        name = st["archives"][0]["name"]
        import tarfile
        names = tarfile.open(os.path.join(self.b.MNT, self.b.SUBDIR, name)).getnames()
        for want in ("manifest.json", "database.sql", "radio-etc/config.yaml", "books-inbox/mybook.epub", "kb_uploads/note.txt"):
            self.assertIn(want, names)
        os.remove(os.path.join(self.src["radio-etc"], "config.yaml")); os.remove(os.path.join(self.src["kb_uploads"], "note.txt"))
        self.assertEqual(self.b.restore(name), 0)
        self.assertTrue(os.path.exists(os.path.join(self.src["radio-etc"], "config.yaml")))
        self.assertTrue(os.path.exists(os.path.join(self.src["kb_uploads"], "note.txt")))
        self.assertEqual(self.sql, ["-- sql\n"])

    def test_encrypted_round_trip_and_wrong_password(self):
        import shutil as _sh
        if not _sh.which("gpg"):
            self.skipTest("gpg not installed")
        pwf = os.path.join(self.b.STATE_DIR, "password"); os.makedirs(self.b.STATE_DIR, exist_ok=True)
        open(pwf, "w").write("correct horse battery")
        self.assertEqual(self.b.backup(self.b.take_password()), 0)
        self.assertFalse(os.path.exists(pwf))  # one-shot file removed
        name = self.state()["archives"][0]["name"]
        self.assertTrue(name.endswith(".tar.gz.gpg"))
        raw = open(os.path.join(self.b.MNT, self.b.SUBDIR, name), "rb").read()
        self.assertNotIn(b"KF0ABC", raw); self.assertNotEqual(raw[:2], b"\x1f\x8b")
        os.remove(os.path.join(self.src["radio-etc"], "config.yaml"))
        self.assertEqual(self.b.run(self.b.restore, name, None), 1)
        self.assertIn("password-protected", self.state()["error"])
        self.assertEqual(self.b.run(self.b.restore, name, "wrong password"), 1)
        self.assertIn("Wrong password", self.state()["error"])
        self.assertFalse(os.path.exists(os.path.join(self.src["radio-etc"], "config.yaml")))
        self.assertEqual(self.b.restore(name, "correct horse battery"), 0)
        self.assertTrue(os.path.exists(os.path.join(self.src["radio-etc"], "config.yaml")))
        self.assertNotIn("correct horse", open(self.b.LOG).read() + json.dumps(self.state()))

    def test_rotation_keeps_newest(self):
        d = os.path.join(self.b.MNT, self.b.SUBDIR); os.makedirs(d)
        for i in range(7):
            open(os.path.join(d, f"nomad-backup-2026010{i+1}-000000.tar.gz"), "w").write("x")
        self.b.backup()
        left = [a["name"] for a in self.b.list_archives(d)]
        self.assertEqual(len(left), self.b.KEEP)

    def test_bad_names_refused_and_reported(self):
        for bad in ("../x.tar.gz", "/etc/passwd", "nomad-backup-1.tar.gz", None):
            self.assertEqual(self.b.run(self.b.restore, bad), 1)
            self.assertEqual(self.state()["phase"], "error")
        os.makedirs(self.b.STATE_DIR, exist_ok=True)
        json.dump({"action": "restore", "archive": "../../etc/shadow"}, open(os.path.join(self.b.STATE_DIR, "control.json"), "w"))
        self.assertEqual(self.b.apply(), 1)

    def test_malicious_archive_rejected(self):
        import tarfile, io
        d = os.path.join(self.b.MNT, self.b.SUBDIR); os.makedirs(d)
        name = "nomad-backup-20260101-000000.tar.gz"
        with tarfile.open(os.path.join(d, name), "w:gz") as t:
            ti = tarfile.TarInfo("../evil"); ti.size = 1; t.addfile(ti, io.BytesIO(b"x"))
        self.assertEqual(self.b.run(self.b.restore, name), 1)
        self.assertFalse(os.path.exists(os.path.join(self.tmp.name, "evil")))
        self.assertIn("Unsafe", self.state()["error"])

    def test_no_usb_message(self):
        self.b.Usb = type("U", (), {"__enter__": lambda s: (_ for _ in ()).throw(RuntimeError("No USB drive")), "__exit__": lambda s, *a: None})
        self.assertEqual(self.b.run(self.b.backup), 1)
        self.assertIn("No USB", self.state()["error"])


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
        os.unlink(f.name)

if __name__ == "__main__":
    unittest.main(verbosity=1)
