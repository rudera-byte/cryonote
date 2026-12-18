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


if __name__ == "__main__":
    unittest.main()
