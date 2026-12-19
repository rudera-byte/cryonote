import json
import os
import subprocess
import threading
import time
import unittest
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOLVER = os.path.join(ROOT, "engine", "cryo_solver")


class TestCryoSolverPhysics(unittest.TestCase):
    def run_solver(self, payload: dict) -> dict:
        proc = subprocess.run(
            [SOLVER],
            input=json.dumps(payload),
            text=True,
            capture_output=True,
            check=True,
        )
        return json.loads(proc.stdout)

    def test_exact_sixfold_symmetry_when_sigma_zero(self):
        out = self.run_solver({
            "grid_size": 256,
            "steps": 1600,
            "rho": 0.46,
            "beta": 1.65,
            "kappa": 0.015,
            "mu": 0.055,
            "sigma": 0.0,
        })
        self.assertEqual(out["symmetry_score"], 1.0)
        self.assertGreater(out["frozen_count"], 500)
        self.assertLess(out["elapsed_ms"], 500.0)

    def test_sigma_breaks_symmetry_and_dendrite_branches(self):
        plate = self.run_solver({"grid_size": 256, "steps": 1800, "rho": 0.42, "beta": 2.20, "sigma": 0.0})
        dendrite = self.run_solver({"grid_size": 256, "steps": 1800, "rho": 0.62, "beta": 1.28, "sigma": 0.00004})
        self.assertLess(dendrite["symmetry_score"], 1.0)
        self.assertGreater(dendrite["branching_index"], plate["branching_index"] * 5.0)
        self.assertIn("Dendrite", dendrite["morphology_class"])

    def test_nan_input_guarded(self):
        out = self.run_solver({"grid_size": 128, "steps": 400, "rho": float("nan") if False else 0.5})
        self.assertGreater(out["frozen_count"], 10)
        # Raw JSON NaN string
        proc = subprocess.run(
            [SOLVER],
            input='{"grid_size":128,"steps":400,"rho":NaN,"beta":Infinity}',
            text=True,
            capture_output=True,
            check=True,
        )
        fuzzed = json.loads(proc.stdout)
        self.assertGreater(fuzzed["frozen_count"], 10)


class TestLocalServerContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.port = 18787
        env = os.environ.copy()
        env["PORT"] = str(cls.port)
        cls.proc = subprocess.Popen(
            ["python3", os.path.join(ROOT, "local_server.py")],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(0.5)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(timeout=3)

    def test_health_and_sky_match_and_share(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/health") as r:
            h = json.loads(r.read())
            self.assertTrue(h["ok"])

        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/sky-match",
            data=json.dumps({"title": "Test Greeting", "params": {"rho": 0.6}, "voice_curve": []}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as r:
            eid = json.loads(r.read())["execution_id"]

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/sky-match/{eid}") as r:
            res = json.loads(r.read())
            self.assertEqual(res["status"], "SUCCEEDED")
            self.assertEqual(len(res["candidates"]), 8)
            self.assertIn("cloud_biography", res)

        import base64
        png_bytes = b"\x89PNG\r\n\x1a\nfake-png-payload"
        share_payload = {
            "title": "Dual Voice Test Duet",
            "crystal_hash": "abc12345",
            "morphology_class": "Stellar Dendrite",
            "branching_index": 3.42,
            "radius_ratio": 0.68,
            "symmetry_score": 0.94,
            "dual_voice": True,
            "split_ratio": 0.5,
            "syllables": [
                {"label": "Peak 1", "progress": 0.12, "voice": "A"},
                {"label": "Peak 2", "progress": 0.38, "voice": "A"},
                {"label": "Peak 3", "progress": 0.64, "voice": "B"},
                {"label": "Peak 4", "progress": 0.88, "voice": "B"},
            ],
            "params": {"gridSize": 224, "steps": 1600, "rho": 0.58},
            "voice_curve": [
                {"energy": 0.72, "sharpness": 0.45, "warmth": 0.31, "pause": 0.1, "pitch_drop": 0.2, "hiss": 0.05}
            ],
            "svg_text": "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
            "png_b64": base64.b64encode(png_bytes).decode("ascii"),
        }
        share_req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/share",
            data=json.dumps(share_payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(share_req) as r:
            self.assertEqual(r.status, 200)
            share_res = json.loads(r.read())
            cid = share_res["crystal_id"]
            self.assertTrue(cid.startswith("cryo-"))
            self.assertIn(cid, share_res["share_url"])

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/crystals/{cid}/crystal.png") as r:
            self.assertEqual(r.status, 200)
            self.assertEqual(r.read(), png_bytes)

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/crystals/{cid}/ornament.svg") as r:
            self.assertEqual(r.status, 200)
            self.assertIn("sandbox", r.headers.get("Content-Security-Policy", ""))

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/crystal/{cid}") as r:
            self.assertEqual(r.status, 200)
            fetched = json.loads(r.read())
            self.assertEqual(fetched["crystal_id"], cid)
            self.assertEqual(fetched["dual_voice"], True)
            self.assertEqual(fetched["split_ratio"], 0.5)
            self.assertEqual(fetched["syllables"], share_payload["syllables"])

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/gallery") as r:
            self.assertEqual(r.status, 200)
            gallery = json.loads(r.read())
            self.assertIn("items", gallery)
            matching = [item for item in gallery["items"] if item.get("crystal_id") == cid]
            self.assertEqual(len(matching), 1)
            self.assertEqual(matching[0]["dual_voice"], True)
            self.assertEqual(matching[0]["title"], share_payload["title"])


if __name__ == "__main__":
    unittest.main()
