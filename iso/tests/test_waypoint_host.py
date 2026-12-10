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

if __name__ == "__main__":
    unittest.main(verbosity=1)
