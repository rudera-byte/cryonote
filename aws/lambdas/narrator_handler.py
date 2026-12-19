import json
import logging
import os
import time
import uuid
import boto3
from botocore.exceptions import ClientError

logger = logging.getLogger()
logger.setLevel(logging.INFO)

REGION = os.environ.get("AWS_REGION", "ap-southeast-2")
TABLE_NAME = os.environ.get("CRYSTALS_TABLE", "CryoNoteCrystals")
BUCKET_NAME = os.environ.get("ARTIFACTS_BUCKET", "")
BEDROCK_MODEL = os.environ.get("BEDROCK_MODEL_ID", "apac.amazon.nova-lite-v1:0")

ddb = boto3.resource("dynamodb", region_name=REGION)
s3 = boto3.client("s3", region_name=REGION)
bedrock = boto3.client("bedrock-runtime", region_name=REGION)


def deterministic_biography(title: str, winner: dict) -> str:
    phases = winner.get("phase_log", [])
    phase_names = " -> ".join(dict.fromkeys(p.get("phase", "growth").replace("_", " ") for p in phases)) or "nucleation -> dendritic extension"
    return (
        f"Sculpted from '{title}', this {winner['morphology_class'].lower()} mirrors winter cloud-deck air over "
        f"{winner['location']} ({winner['temp_c']}°C). Driven across {phase_names}, it locked {winner['frozen_count']:,} "
        f"lattice cells with a branching index of {winner['branching_index']:.1f} and D6 symmetry {winner['symmetry_score']:.3f}."
    )


def try_bedrock_biography(title: str, winner: dict) -> tuple[str, str, str]:
    prompt = (
        "Write a crisp 3-sentence scientific 'Cloud Biography' for a voice-sculpted snowflake crystal. "
        "Stay strictly grounded in these exact simulation metrics:\n"
        f"- Title: {title}\n"
        f"- Matched Winter Cloud Sounding: {winner['location']} ({winner['temp_c']}°C cloud deck)\n"
        f"- Morphology Class: {winner['morphology_class']}\n"
        f"- Frozen Cells: {winner['frozen_count']}, Branching Index: {winner['branching_index']:.2f}, D6 Symmetry: {winner['symmetry_score']:.3f}\n"
        f"- Phase Log: {json.dumps(winner.get('phase_log', []))}\n"
        "No markdown headers, no bullet points, just 3 evocative, accurate sentences."
    )
    try:
        resp = bedrock.converse(
            modelId=BEDROCK_MODEL,
            messages=[{"role": "user", "content": [{"text": prompt}]}],
            inferenceConfig={"maxTokens": 180, "temperature": 0.4},
        )
        text = resp["output"]["message"]["content"][0]["text"].strip()
        if text:
            return text, "bedrock", BEDROCK_MODEL
    except ClientError as exc:
        logger.warning("Bedrock Converse unavailable (%s); using deterministic fallback.", exc)
    except Exception:
        logger.exception("Unexpected Bedrock Converse error; using deterministic fallback.")
    return deterministic_biography(title, winner), "deterministic_physics", "none"


def lambda_handler(event, context):
    """Rank parallel Step Functions Map candidates, author Cloud Biography, and persist provenance."""
    title = str(event.get("title", "Voice Crystal"))[:120]
    weather_source = event.get("weather_source", "december-climatology")
    candidates = event.get("candidates", [])
    ranked = sorted(candidates, key=lambda c: c.get("score", 0), reverse=True)
    winner = ranked[0] if ranked else {
        "location": "Shimla",
        "temp_c": -14,
        "morphology_class": "Stellar Plate",
        "frozen_count": 1200,
        "branching_index": 35.0,
        "symmetry_score": 1.0,
        "crystal_hash": "00000000",
        "phase_log": [],
    }

    biography, narrative_source, model_used = try_bedrock_biography(title, winner)
    crystal_id = f"cryo-{uuid.uuid4().hex[:10]}"
    now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    record = {
        "crystal_id": crystal_id,
        "record_type": "sky_match",
        "title": title,
        "created_at": now_iso,
        "crystal_hash": winner.get("crystal_hash", ""),
        "morphology_class": winner.get("morphology_class", ""),
        "matched_location": winner.get("location", ""),
        "matched_temp_c": str(winner.get("temp_c", "")),
        "branching_index": str(winner.get("branching_index", "")),
        "cloud_biography": biography,
        "narrative_source": narrative_source,
        "weather_source": weather_source,
    }
    ddb_ok = False
    try:
        ddb.Table(TABLE_NAME).put_item(Item=record)
        ddb_ok = True
    except Exception:
        logger.exception("DynamoDB put_item failed for %s", crystal_id)

    s3_key = f"crystals/{crystal_id}/provenance.json"
    s3_ok = False
    if BUCKET_NAME:
        try:
            s3.put_object(
                Bucket=BUCKET_NAME,
                Key=s3_key,
                Body=json.dumps({"record": record, "candidates": ranked}, indent=2),
                ContentType="application/json",
            )
            s3_ok = True
        except Exception:
            logger.exception("S3 put_object failed for %s", s3_key)

    return {
        "crystal_id": crystal_id,
        "crystal_hash": winner.get("crystal_hash", ""),
        "s3_key": s3_key if s3_ok else "",
        "persistence_ok": ddb_ok and (s3_ok or not BUCKET_NAME),
        "weather_source": weather_source,
        "matched_sounding": winner,
        "candidates": ranked,
        "cloud_biography": biography,
        "narrative_source": narrative_source,
        "bedrock_model": model_used,
    }
