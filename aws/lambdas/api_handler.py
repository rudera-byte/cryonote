import base64
import json
import mimetypes
import os
import time
import urllib.request
import uuid
import boto3

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
STATE_MACHINE_ARN = os.environ.get("STATE_MACHINE_ARN", "")
TABLE_NAME = os.environ.get("CRYSTALS_TABLE", "CryoNoteCrystals")
BUCKET_NAME = os.environ.get("ARTIFACTS_BUCKET", "")
STATIC_DIR = os.path.join(os.path.dirname(__file__), "static")

sfn = boto3.client("stepfunctions", region_name=REGION)
ddb = boto3.resource("dynamodb", region_name=REGION)
s3 = boto3.client("s3", region_name=REGION)

DECEMBER_SOUNDINGS = [
    {"name": "Shimla Dendritic Cloud", "location": "Shimla", "lat": 31.10, "lon": 77.17, "temp_c": -15, "rho": 0.62, "beta": 1.28, "kappa": 0.028, "mu": 0.040, "sigma": 0.00003},
    {"name": "Gulmarg Fernlike Storm", "location": "Gulmarg", "lat": 34.05, "lon": 74.38, "temp_c": -13, "rho": 0.59, "beta": 1.36, "kappa": 0.024, "mu": 0.045, "sigma": 0.00002},
    {"name": "Sapporo Sector Plate", "location": "Sapporo", "lat": 43.06, "lon": 141.35, "temp_c": -5, "rho": 0.46, "beta": 1.65, "kappa": 0.015, "mu": 0.055, "sigma": 0.00001},
    {"name": "Tromso Arctic Plate", "location": "Tromso", "lat": 69.65, "lon": 18.96, "temp_c": -8, "rho": 0.43, "beta": 2.05, "kappa": 0.008, "mu": 0.075, "sigma": 0.0},
    {"name": "Leh High-Altitude Ice", "location": "Leh", "lat": 34.15, "lon": 77.58, "temp_c": -18, "rho": 0.50, "beta": 1.50, "kappa": 0.020, "mu": 0.050, "sigma": 0.00002},
    {"name": "Spiti Sublimation Rim", "location": "Spiti", "lat": 32.25, "lon": 78.03, "temp_c": -16, "rho": 0.54, "beta": 1.44, "kappa": 0.022, "mu": 0.048, "sigma": 0.00003},
    {"name": "Reykjavik Coastal Sleet", "location": "Reykjavik", "lat": 64.15, "lon": -21.94, "temp_c": -3, "rho": 0.48, "beta": 1.78, "kappa": 0.012, "mu": 0.065, "sigma": 0.00001},
    {"name": "Banff Alpine Flurry", "location": "Banff", "lat": 51.18, "lon": -115.57, "temp_c": -11, "rho": 0.57, "beta": 1.39, "kappa": 0.025, "mu": 0.044, "sigma": 0.00002},
]

_WEATHER_CACHE = {"ts": 0.0, "soundings": None, "source": "december-climatology"}


def get_live_soundings():
    now = time.time()
    if _WEATHER_CACHE["soundings"] and (now - _WEATHER_CACHE["ts"]) < 900:
        return _WEATHER_CACHE["soundings"], _WEATHER_CACHE["source"]
    try:
        lats = ",".join(str(s["lat"]) for s in DECEMBER_SOUNDINGS)
        lons = ",".join(str(s["lon"]) for s in DECEMBER_SOUNDINGS)
        url = f"https://api.open-meteo.com/v1/forecast?latitude={lats}&longitude={lons}&current=temperature_2m,relative_humidity_2m"
        with urllib.request.urlopen(url, timeout=1.8) as r:
            data = json.loads(r.read())
        entries = data if isinstance(data, list) else [data]
        updated = []
        for base, wx in zip(DECEMBER_SOUNDINGS, entries):
            cur = wx.get("current", {})
            t_c = round(float(cur.get("temperature_2m", base["temp_c"])), 1)
            rh = float(cur.get("relative_humidity_2m", 75.0))
            rho_adj = max(0.38, min(0.68, base["rho"] + (rh - 75.0) * 0.0012))
            item = dict(base)
            item["temp_c"] = t_c
            item["rho"] = round(rho_adj, 4)
            updated.append(item)
        if len(updated) == len(DECEMBER_SOUNDINGS):
            _WEATHER_CACHE.update({"ts": now, "soundings": updated, "source": "open-meteo-live"})
            return updated, "open-meteo-live"
    except Exception:
        pass
    return DECEMBER_SOUNDINGS, "december-climatology"


def resp(status: int, body: dict):
    return {
        "statusCode": status,
        "headers": {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "*",
            "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        },
        "body": json.dumps(body),
    }


def serve_static(rel_path: str):
    safe_path = os.path.normpath(os.path.join(STATIC_DIR, rel_path.lstrip("/")))
    if not safe_path.startswith(STATIC_DIR) or not os.path.isfile(safe_path):
        return resp(404, {"error": "Asset not found"})
    ctype, _ = mimetypes.guess_type(safe_path)
    if safe_path.endswith(".js"):
        ctype = "application/javascript; charset=utf-8"
    elif safe_path.endswith(".css"):
        ctype = "text/css; charset=utf-8"
    elif safe_path.endswith(".html"):
        ctype = "text/html; charset=utf-8"
    with open(safe_path, "rb") as f:
        raw = f.read()
    headers = {"Content-Type": ctype or "application/octet-stream"}
    if "/assets/" in rel_path or rel_path.startswith("assets/") or "/voices/" in rel_path:
        headers["Cache-Control"] = "public, max-age=31536000, immutable"
    is_bin = safe_path.endswith((".wav", ".png", ".jpg", ".ico"))
    if is_bin:
        return {"statusCode": 200, "headers": headers, "body": base64.b64encode(raw).decode("ascii"), "isBase64Encoded": True}
    return {"statusCode": 200, "headers": headers, "body": raw.decode("utf-8")}


def lambda_handler(event, context):
    rc = event.get("requestContext", {})
    http = rc.get("http", {})
    method = http.get("method", "GET")
    path = http.get("path", "/")
    domain = rc.get("domainName", "")
    base_url = f"https://{domain}" if domain else ""

    if method == "OPTIONS":
        return resp(200, {"ok": True})

    if method == "GET" and path in ("/", "/index.html"):
        return serve_static("index.html")

    if method == "GET" and (path.startswith("/assets/") or path.startswith("/voices/")):
        return serve_static(path)

    if method == "GET" and path.startswith("/crystals/") and path.endswith("/crystal.png"):
        key = path.lstrip("/")
        try:
            obj = s3.get_object(Bucket=BUCKET_NAME, Key=key)
            raw = obj["Body"].read()
            return {
                "statusCode": 200,
                "headers": {"Content-Type": "image/png", "Cache-Control": "public, max-age=86400"},
                "body": base64.b64encode(raw).decode("ascii"),
                "isBase64Encoded": True,
            }
        except Exception:
            return resp(404, {"error": "PNG not found"})

    if method == "GET" and path.startswith("/crystals/") and path.endswith("/ornament.svg"):
        key = path.lstrip("/")
        try:
            obj = s3.get_object(Bucket=BUCKET_NAME, Key=key)
            return {
                "statusCode": 200,
                "headers": {"Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=86400"},
                "body": obj["Body"].read().decode("utf-8"),
            }
        except Exception:
            return resp(404, {"error": "SVG not found"})

    if method == "GET" and path.endswith("/api/health"):
        return resp(200, {"ok": True, "mode": "aws", "region": REGION, "table": TABLE_NAME})

    if method == "POST" and path.endswith("/api/sky-match"):
        body = json.loads(event.get("body") or "{}")
        exec_name = f"sky-{uuid.uuid4().hex[:12]}"
        regimes, wx_source = get_live_soundings()
        sfn_input = {
            "title": body.get("title", "Voice Crystal"),
            "voice_curve": body.get("voice_curve", [])[:48],
            "grid_size": 200,
            "steps": 1400,
            "target_branching": float(body.get("params", {}).get("rho", 0.55)) * 120.0,
            "target_radius": 0.58,
            "regimes": regimes,
        }
        out = sfn.start_execution(
            stateMachineArn=STATE_MACHINE_ARN,
            name=exec_name,
            input=json.dumps(sfn_input),
        )
        return resp(202, {"execution_id": exec_name, "execution_arn": out["executionArn"], "weather_source": wx_source})

    if method == "GET" and "/api/sky-match/" in path:
        exec_id = path.rsplit("/", 1)[-1]
        acct = context.invoked_function_arn.split(":")[4]
        sm_name = STATE_MACHINE_ARN.rsplit(":", 1)[-1]
        exec_arn = f"arn:aws:states:{REGION}:{acct}:execution:{sm_name}:{exec_id}"
        desc = sfn.describe_execution(executionArn=exec_arn)
        status = desc["status"]
        if status == "SUCCEEDED":
            out = json.loads(desc["output"])
            start_dt = desc["startDate"].timestamp()
            stop_dt = desc["stopDate"].timestamp()
            out["execution_id"] = exec_id
            out["execution_arn"] = exec_arn
            out["state_machine_arn"] = STATE_MACHINE_ARN
            out["weather_source"] = _WEATHER_CACHE.get("source", "december-climatology")
            out["status"] = "SUCCEEDED"
            out["total_elapsed_ms"] = round((stop_dt - start_dt) * 1000, 1)
            return resp(200, out)
        if status in ("FAILED", "TIMED_OUT", "ABORTED"):
            return resp(200, {"execution_id": exec_id, "status": "FAILED", "error": desc.get("cause", status)})
        return resp(200, {"execution_id": exec_id, "status": "RUNNING"})

    if method == "POST" and path.endswith("/api/share"):
        body = json.loads(event.get("body") or "{}")
        cid = f"cryo-{uuid.uuid4().hex[:10]}"
        svg_text = body.get("svg_text", "")
        png_b64 = body.get("png_b64", "")
        if BUCKET_NAME and svg_text:
            s3.put_object(
                Bucket=BUCKET_NAME,
                Key=f"crystals/{cid}/ornament.svg",
                Body=svg_text,
                ContentType="image/svg+xml",
            )
        if BUCKET_NAME and png_b64:
            s3.put_object(
                Bucket=BUCKET_NAME,
                Key=f"crystals/{cid}/crystal.png",
                Body=base64.b64decode(png_b64),
                ContentType="image/png",
            )
        item = {
            "crystal_id": cid,
            "title": body.get("title", "Voice Crystal"),
            "crystal_hash": body.get("crystal_hash", ""),
            "morphology_class": body.get("morphology_class", ""),
            "branching_index": str(body.get("branching_index", "")),
            "radius_ratio": str(body.get("radius_ratio", "")),
            "symmetry_score": str(body.get("symmetry_score", "")),
            "dual_voice": bool(body.get("dual_voice", False)),
            "split_ratio": str(body.get("split_ratio", 1.0)),
            "syllables": json.dumps(body.get("syllables", [])),
            "params": json.dumps(body.get("params", {})),
            "voice_curve": json.dumps(body.get("voice_curve", [])),
            "has_optical_png": bool(png_b64),
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        ddb.Table(TABLE_NAME).put_item(Item=item)
        return resp(200, {
            "crystal_id": cid,
            "share_url": f"{base_url}/#crystal={cid}",
            "png_url": f"{base_url}/crystals/{cid}/crystal.png",
            "svg_url": f"{base_url}/crystals/{cid}/ornament.svg",
        })

    if method == "GET" and "/api/crystal/" in path:
        cid = path.rsplit("/", 1)[-1]
        got = ddb.Table(TABLE_NAME).get_item(Key={"crystal_id": cid}).get("Item")
        if not got:
            return resp(404, {"error": "Crystal not found"})
        if isinstance(got.get("voice_curve"), str):
            got["voice_curve"] = json.loads(got["voice_curve"])
        if isinstance(got.get("params"), str):
            got["params"] = json.loads(got["params"])
        if isinstance(got.get("syllables"), str):
            got["syllables"] = json.loads(got["syllables"])
        return resp(200, got)

    if method == "GET" and path.endswith("/api/gallery"):
        items = ddb.Table(TABLE_NAME).scan(Limit=20).get("Items", [])
        items.sort(key=lambda x: x.get("created_at", ""), reverse=True)
        slim = [
            {
                "crystal_id": it.get("crystal_id", ""),
                "title": it.get("title", "Crystal"),
                "crystal_hash": it.get("crystal_hash", ""),
                "morphology_class": it.get("morphology_class", ""),
                "branching_index": it.get("branching_index", ""),
                "created_at": it.get("created_at", ""),
                "dual_voice": bool(it.get("dual_voice", False)),
            }
            for it in items[:12]
        ]
        return resp(200, {"items": slim})

    return resp(404, {"error": f"Unhandled route: {method} {path}"})
