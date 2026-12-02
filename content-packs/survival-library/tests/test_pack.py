"""Offline round-trip test: pack -> fetch --from-pack -> import (local calibredb).
Run: LIBRARY=/workspace/nomad-content/library PACK=<tar> CALIBREDB=<path> python3 -m unittest tests/test_pack.py"""
import json, os, shutil, subprocess, sys, tempfile, unittest
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(os.path.dirname(HERE))
PACK = os.environ.get("PACK"); CALIBREDB = os.environ.get("CALIBREDB") or shutil.which("calibredb")

class PackRoundTrip(unittest.TestCase):
    def test_manifest_valid(self):
        c = json.load(open(os.path.join(REPO, "collections", "survival-library.json")))
        self.assertGreaterEqual(len(c["items"]), 40)
        ids = [i["id"] for i in c["items"]]; self.assertEqual(len(ids), len(set(ids)))
        for i in c["items"]:
            for k in ("title", "license", "sha256", "source_url", "path", "size_bytes"): self.assertTrue(i.get(k), (i["id"], k))
            if i.get("personal_use_only"):
                self.assertFalse(i["redistributable"]); self.assertFalse(i.get("commercial_use_ok", False))
            else:
                self.assertRegex(i["license"], r"^(Public domain|CC BY-SA)")
                self.assertTrue(i.get("redistributable", True))
            self.assertIn(i.get("tier"), ("essentials", "full"))
            self.assertIn(i["category"], c["category_labels"])
            self.assertEqual(len(i["sha256"]), 64)
        self.assertEqual(c["default_tier"], "essentials")
        self.assertLess(c["tiers"]["essentials"]["size_bytes"], c["total_size_bytes"])

    @unittest.skipUnless(PACK and CALIBREDB, "needs PACK and calibredb")
    def test_pack_fetch_import(self):
        c = json.load(open(os.path.join(REPO, "collections", "survival-library.json")))
        by = {}
        for i in c["items"]:
            if i.get("redistributable", True): by.setdefault(i["category"], []).append(i)
        cat = min(by, key=lambda k: (len(by[k]), k)); n = len(by[cat])
        t = tempfile.mkdtemp()
        lib = os.path.join(t, "library"); books = os.path.join(t, "books"); os.makedirs(books)
        shutil.copy(os.path.join(REPO, "install", "calibre-empty-library", "metadata.db"), books)
        r = subprocess.run([sys.executable, os.path.join(HERE, "nomad-library-fetch"), "--catalog",
                            os.path.join(REPO, "collections", "survival-library.json"), "--dest", lib, "--from-pack", PACK,
                            "--category", cat, "--no-personal-use"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        env = dict(os.environ, CALIBREDB=CALIBREDB)
        r = subprocess.run([sys.executable, os.path.join(HERE, "nomad-library-import"), "--library", lib, "--mode", "local",
                            "--calibre-library", books], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr); self.assertIn(f"{n} added", r.stdout)
        os.remove(os.path.join(lib, ".imported.json"))   # dedupe must work from the library itself
        r = subprocess.run([sys.executable, os.path.join(HERE, "nomad-library-import"), "--library", lib, "--mode", "local",
                            "--calibre-library", books], capture_output=True, text=True, env=env)
        self.assertIn(f"0 added, {n} already present", r.stdout)
        shutil.rmtree(t)

if __name__ == "__main__": unittest.main()
