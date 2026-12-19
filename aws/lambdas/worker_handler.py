import json
import os
import subprocess
import time

SOLVER_PATH = os.path.join(os.path.dirname(__file__), "cryo_solver")


def lambda_handler(event, context):
    """Run one candidate December atmospheric sounding through the native C++ Gravner-Griffeath solver."""
    t0 = time.perf_counter()
    regime = event.get("regime", {})
    payload = {
        "grid_size": int(event.get("grid_size", 224)),
        "steps": int(event.get("steps", 1600)),
        "rho": float(regime.get("rho", 0.54)),
        "beta": float(regime.get("beta", 1.55)),
        "alpha": float(regime.get("alpha", 0.14)),
        "theta": float(regime.get("theta", 0.025)),
        "kappa": float(regime.get("kappa", 0.02)),
        "mu": float(regime.get("mu", 0.05)),
        "gamma": float(regime.get("gamma", 0.0001)),
        "sigma": float(regime.get("sigma", 0.00002)),
        "emit_grid": False,
        "voice_curve": event.get("voice_curve", []),
    }
    proc = subprocess.run(
        [SOLVER_PATH],
        input=json.dumps(payload),
        text=True,
        capture_output=True,
        timeout=20,
        check=True,
    )
    sim = json.loads(proc.stdout)

    target_branch = float(event.get("target_branching", 40.0))
    target_rad = float(event.get("target_radius", 0.55))
    dist = abs(sim["branching_index"] - target_branch) / max(10.0, target_branch) + abs(sim["radius_ratio"] - target_rad)
    score = round(1.0 / (1.0 + dist), 4)

    return {
        "regime_name": regime.get("name", "Unknown Regime"),
        "location": regime.get("location", "Himalayas"),
        "temp_c": regime.get("temp_c", -12),
        "crystal_hash": sim["crystal_hash"],
        "morphology_class": sim["morphology_class"],
        "branching_index": sim["branching_index"],
        "radius_ratio": sim["radius_ratio"],
        "symmetry_score": sim["symmetry_score"],
        "frozen_count": sim["frozen_count"],
        "phase_log": sim.get("phase_log", []),
        "score": score,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000, 2),
        "aws_request_id": getattr(context, "aws_request_id", "local"),
    }
