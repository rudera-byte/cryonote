#!/usr/bin/env python3
"""Local development server mirroring CryoNote's AWS API Gateway + Step Functions Map + DynamoDB."""

import base64
import concurrent.futures
import json
import os
import subprocess
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
SOLVER = os.path.join(ROOT, "engine", "cryo_solver")

DECEMBER_SOUNDINGS = [
    {"name": "Shimla Dendritic Cloud", "location": "Shimla", "temp_c": -15, "rho": 0.62, "beta": 1.28, "kappa": 0.028, "mu": 0.040, "sigma": 0.00003},
    {"name": "Gulmarg Fernlike Storm", "location": "Gulmarg", "temp_c": -13, "rho": 0.59, "beta": 1.36, "kappa": 0.024, "mu": 0.045, "sigma": 0.00002},
    {"name": "Sapporo Sector Plate", "location": "Sapporo", "temp_c": -5, "rho": 0.46, "beta": 1.65, "kappa": 0.015, "mu": 0.055, "sigma": 0.00001},
    {"name": "Tromso Arctic Plate", "location": "Tromso", "temp_c": -8, "rho": 0.43, "beta": 2.05, "kappa": 0.008, "mu": 0.075, "sigma": 0.0},
    {"name": "Leh High-Altitude Ice", "location": "Leh", "temp_c": -18, "rho": 0.50, "beta": 1.50, "kappa": 0.020, "mu": 0.050, "sigma": 0.00002},
    {"name": "Spiti Sublimation Rim", "location": "Spiti", "temp_c": -16, "rho": 0.54, "beta": 1.44, "kappa": 0.022, "mu": 0.048, "sigma": 0.00003},
    {"name": "Reykjavik Coastal Sleet", "location": "Reykjavik", "temp_c": -3, "rho": 0.48, "beta": 1.78, "kappa": 0.012, "mu": 0.065, "sigma": 0.00001},
    {"name": "Banff Alpine Flurry", "location": "Banff", "temp_c": -11, "rho": 0.57, "beta": 1.39, "kappa": 0.025, "mu": 0.044, "sigma": 0.00002},
]

EXECUTIONS = {}
CRYSTALS = {}
PNG_BLOBS = {}
SVG_BLOBS = {}


def run_worker(regime, voice_curve, target_branching, target_radius):
    t0 = time.perf_counter()
    payload = {
        "grid_size": 200,
        "steps": 1400,
        "rho": regime["rho"],
        "beta": regime["beta"],
        "kappa": regime["kappa"],
        "mu": regime["mu"],
        "sigma": regime["sigma"],
        "voice_curve": voice_curve,
    }
    proc = subprocess.run([SOLVER], input=json.dumps(payload), text=True, capture_output=True, check=True)
    sim = json.loads(proc.stdout)
    dist = abs(sim["branching_index"] - target_branching) / max(10.0, target_branching) + abs(sim["radius_ratio"] - target_radius)
    return {
        "regime_name": regime["name"],
        "location": regime["location"],
        "temp_c": regime["temp_c"],
        "crystal_hash": sim["crystal_hash"],
        "morphology_class": sim["morphology_class"],
        "branching_index": sim["branching_index"],
        "radius_ratio": sim["radius_ratio"],
        "symmetry_score": sim["symmetry_score"],
        "frozen_count": sim["frozen_count"],
        "phase_log": sim.get("phase_log", []),
        "score": round(1.0 / (1.0 + dist), 4),
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send(200, {"ok": True})

    def do_GET(self):
        if self.path.startswith("/crystals/") and self.path.endswith("/crystal.png"):
            cid = self.path.split("/")[2]
            png_bytes = PNG_BLOBS.get(cid)
            if not png_bytes:
                return self._send(404, {"error": "PNG not found"})
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(png_bytes)))
            self.end_headers()
            self.wfile.write(png_bytes)
            return
        if self.path.startswith("/crystals/") and self.path.endswith("/ornament.svg"):
            cid = self.path.split("/")[2]
            svg_bytes = SVG_BLOBS.get(cid)
            if not svg_bytes:
                return self._send(404, {"error": "SVG not found"})
            self.send_response(200)
            self.send_header("Content-Type", "image/svg+xml; charset=utf-8")
            self.send_header("Content-Security-Policy", "default-src 'none'; sandbox")
            self.send_header("Content-Disposition", 'attachment; filename="ornament.svg"')
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(svg_bytes)))
            self.end_headers()
            self.wfile.write(svg_bytes)
            return
        if self.path == "/api/health":
            return self._send(200, {"ok": True, "mode": "local", "region": "local-cpp"})
        if self.path.startswith("/api/sky-match/"):
            eid = self.path.rsplit("/", 1)[-1]
            res = EXECUTIONS.get(eid)
            return self._send(200 if res else 404, res or {"error": "Not found"})
        if self.path.startswith("/api/crystal/"):
            cid = self.path.rsplit("/", 1)[-1]
            res = CRYSTALS.get(cid)
            return self._send(200 if res else 404, res or {"error": "Not found"})
        if self.path == "/api/gallery":
            items = [
                {
                    "crystal_id": it.get("crystal_id", ""),
                    "title": it.get("title", "Crystal"),
                    "crystal_hash": it.get("crystal_hash", ""),
                    "morphology_class": it.get("morphology_class", ""),
                    "branching_index": str(it.get("branching_index", "")),
                    "created_at": it.get("created_at", ""),
                    "dual_voice": bool(it.get("dual_voice", False)),
                }
                for it in list(CRYSTALS.values())[-12:][::-1]
            ]
            return self._send(200, {"items": items})
        self._send(404, {"error": "Not found"})

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length) or b"{}")
        if self.path == "/api/sky-match":
            t0 = time.perf_counter()
            eid = f"local-{uuid.uuid4().hex[:10]}"
            voice_curve = body.get("voice_curve", [])[:48]
            target_b = float(body.get("params", {}).get("rho", 0.55)) * 120.0
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
                candidates = list(ex.map(lambda r: run_worker(r, voice_curve, target_b, 0.58), DECEMBER_SOUNDINGS))
            ranked = sorted(candidates, key=lambda c: c["score"], reverse=True)
            w = ranked[0]
            bio = (
                f"Sculpted from '{body.get('title', 'Voice Crystal')}', this {w['morphology_class'].lower()} mirrors "
                f"December winter air over {w['location']} ({w['temp_c']}°C). It locked {w['frozen_count']:,} lattice cells "
                f"with branching index {w['branching_index']:.1f} and D6 symmetry {w['symmetry_score']:.3f}."
            )
            EXECUTIONS[eid] = {
                "execution_id": eid,
                "execution_arn": f"local:sfn:CryoNoteSkyMatch:{eid}",
                "state_machine_arn": "local:sfn:CryoNoteSkyMatch",
                "status": "SUCCEEDED",
                "crystal_id": f"cryo-{uuid.uuid4().hex[:8]}",
                "crystal_hash": w["crystal_hash"],
                "s3_key": f"crystals/local-{eid}/provenance.json",
                "matched_sounding": w,
                "candidates": ranked,
                "cloud_biography": bio,
                "narrative_source": "deterministic_physics",
                "total_elapsed_ms": round((time.perf_counter() - t0) * 1000, 1),
            }
            return self._send(202, {"execution_id": eid})
        if self.path == "/api/share":
            cid = f"cryo-{uuid.uuid4().hex[:8]}"
            png_b64 = body.pop("png_b64", "")
            svg_text = body.pop("svg_text", "")
            if png_b64:
                PNG_BLOBS[cid] = base64.b64decode(png_b64)
                body["has_optical_png"] = True
            if svg_text:
                SVG_BLOBS[cid] = svg_text.encode("utf-8")
            body["crystal_id"] = cid
            body["record_type"] = "shared_crystal"
            body["created_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            CRYSTALS[cid] = body
            return self._send(200, {
                "crystal_id": cid,
                "share_url": f"http://localhost:5173/#crystal={cid}",
                "png_url": f"http://localhost:8787/crystals/{cid}/crystal.png",
                "svg_url": f"http://localhost:8787/crystals/{cid}/ornament.svg",
            })
        self._send(404, {"error": "Not found"})

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8787"))
    print(f"CryoNote local server listening on http://localhost:{port}")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
