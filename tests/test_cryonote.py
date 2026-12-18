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

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/crystal/{cid}") as r:
            self.assertEqual(r.status, 200)
            fetched = json.loads(r.read())
            self.assertEqual(fetched["crystal_id"], cid)
            for key, val in share_payload.items():
                self.assertEqual(fetched[key], val)

        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/gallery") as r:
            self.assertEqual(r.status, 200)
            gallery = json.loads(r.read())
            self.assertIn("items", gallery)
            matching = [item for item in gallery["items"] if item.get("crystal_id") == cid]
            self.assertEqual(len(matching), 1)
            for key, val in share_payload.items():
                self.assertEqual(matching[0][key], val)


if __name__ == "__main__":
    unittest.main()
