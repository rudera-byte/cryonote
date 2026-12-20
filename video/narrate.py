#!/usr/bin/env python3
"""Synthesize 11 Amazon Polly Neural narration tracks with SSML IPA phonemes + vo/durations.json."""
import json
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
VO = ROOT / "vo"
VO.mkdir(exist_ok=True)
AWS = "/home/blue/.local/bin/aws"

# SSML phoneme tags ensure flawless pronunciation of "CryoNote" and "Gravner-Griffeath".
CRYO = '<phoneme alphabet="ipa" ph="ˈkraɪoʊnoʊt">CryoNote</phoneme>'
GG = '<phoneme alphabet="ipa" ph="ˈɡrævnər ˈɡrɪfiθ">Gravner-Griffeath</phoneme>'

LINES = [
    (
        1,
        "Voice notes from the people you love get buried in chat apps, and expire when servers shut down. "
        "What if a loved one's greeting lived inside the pixels of a single snowflake image — playable forever, even offline?",
        "Voice notes from the people you love get buried in chat apps, and expire when servers shut down. "
        "What if a loved one's greeting lived inside the pixels of a single snowflake image — playable forever, even offline?",
    ),
    (
        2,
        f"{CRYO} replaces fake generative art with a real {GG} vapor-diffusion equation on a hexagonal lattice. "
        "Vocal loudness drives supersaturation, consonant sharpness lowers attachment thresholds, and room breath breaks six-fold symmetry.",
        "CryoNote replaces fake generative art with a real Gravner-Griffeath vapor-diffusion equation on a hexagonal lattice. "
        "Vocal loudness drives supersaturation, consonant sharpness lowers attachment thresholds, and room breath breaks six-fold symmetry.",
    ),
    (
        3,
        "On the live AWS app, a keepsake preset blooms at sixty frames per second in a WebGL two macro-glass shader. Listen.",
        "On the live AWS app, a keepsake preset blooms at 60 FPS in a WebGL2 macro-glass shader. Listen.",
    ),
    (
        4,
        f"Here is how it works. {CRYO} does not stream an MP3 behind a thumbnail. "
        "It auto-crops the snowflake into a 1024-by-1024 lossless PNG, downsamples speech to 8 kilohertz mu-law, "
        "and etches an 80-bit header and every sample along an outward square spiral using Clean Refraction: red minus delta, blue plus delta.",
        "Here is how it works. CryoNote does not stream an MP3 behind a thumbnail. "
        "It auto-crops the snowflake into a 1024x1024 lossless PNG, downsamples speech to 8 kHz mu-law, "
        "and etches an 80-bit header and every sample along an outward square spiral using Clean Refraction: R = v - Δ, B = v + Δ.",
    ),
    (
        5,
        "Press Play From Ice Pixels, and the browser decodes the voice straight back out of the PNG. "
        "Publish a share link, check the Network tab: only crystal-dot-PNG loads from S3 — zero audio files anywhere. "
        "Download it, go offline, drop it on the stage, and it plays back forever.",
        "Press Play From Ice Pixels, and the browser decodes the voice straight back out of the PNG. "
        "Publish a share link, check the Network tab: only crystal.png loads from S3 — zero audio files anywhere. "
        "Download it, go offline, drop it on the stage, and it plays back forever.",
    ),
    (
        6,
        "In Dual-Voice mode, two recordings fuse into one keepsake — Voice A sculpts the cyan inner core, and Voice B shapes the amber outer halo.",
        "In Dual-Voice mode, two recordings fuse into one keepsake — Voice A sculpts the cyan inner core, and Voice B shapes the amber outer halo.",
    ),
    (
        7,
        "Under the hood, everything runs scale-to-zero in Sydney. "
        "A throttled HTTP API triggers a Step Functions Map that fans out eight winter cloud soundings across statically compiled C plus plus 17 Lambda workers, "
        "persisting provenance to DynamoDB with point-in-time recovery and S3 with AES-256 encryption.",
        "Under the hood, everything runs scale-to-zero in Sydney. "
        "A throttled HTTP API triggers a Step Functions Map that fans out eight winter cloud soundings across statically compiled C++17 Lambda workers, "
        "persisting provenance to DynamoDB (PITR) and S3 (AES-256).",
    ),
    (
        8,
        "Click AWS Sky Match, and all eight C plus plus workers finish in under two seconds using live Open-Meteo weather, "
        "returning the closest sub-zero cloud deck, a grounded Cloud Biography — with honest fallback when Bedrock is gated — and full execution provenance.",
        "Click AWS Sky Match, and all eight C++ workers finish in under two seconds using live Open-Meteo weather, "
        "returning the closest sub-zero cloud deck, a grounded Cloud Biography (honest deterministic fallback when Bedrock is gated), and full execution provenance.",
    ),
    (
        9,
        "And this is the real A-P southeast 2 account right now: the live CloudFormation stack, completed Step Functions executions, "
        "and the S3 bucket holding crystal-dot-PNG — with zero MP3 or WAV files anywhere.",
        "And this is the real ap-southeast-2 account right now: the live CloudFormation stack, completed Step Functions executions, "
        "and the S3 bucket holding crystal.png — with zero MP3 or WAV files anywhere.",
    ),
    (
        10,
        "Toggle 3D Orbit to inspect the solid extruded ornament with outward-wound normals and a hanging eyelet, "
        "export a watertight STL in twenty-three milliseconds, and verify every invariant with thirteen automated physics, codec, and IAM safety tests.",
        "Toggle 3D Orbit to inspect the solid extruded ornament with outward-wound normals and a hanging eyelet, "
        "export a watertight STL in 23 ms, and verify every invariant with 13 automated physics, codec, and IAM safety tests.",
    ),
    (
        11,
        "Four lessons from this weekend: auto-cropping quadruples optical pixel capacity, Clean Refraction hides intelligible speech in plain ice, "
        "static C plus plus 17 makes serverless PDEs instant, and a lossless PNG outlives any server. "
        f"{CRYO} — a winter memory you can hold in your hand.",
        "Four lessons from this weekend: auto-cropping quadruples optical pixel capacity, Clean Refraction hides intelligible speech in plain ice, "
        "static C++17 makes serverless PDEs instant, and a lossless PNG outlives any server. "
        "CryoNote — a winter memory you can hold in your hand.",
    ),
]


def dur(path: Path) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        text=True,
    )
    return float(out.strip())


def main():
    meta = {}
    total = 0.0
    for idx, ssml_body, caption in LINES:
        out_mp3 = VO / f"{idx:02d}.mp3"
        ssml = f'<speak><prosody rate="104%">{ssml_body}</prosody></speak>'
        subprocess.run(
            [
                AWS, "polly", "synthesize-speech",
                "--region", "ap-southeast-2",
                "--profile", "winterhacks",
                "--engine", "neural",
                "--voice-id", "Matthew",
                "--text-type", "ssml",
                "--output-format", "mp3",
                "--text", ssml,
                str(out_mp3),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        d = dur(out_mp3)
        total += d
        meta[f"{idx:02d}"] = {"duration": round(d, 3), "caption": caption}
        print(f"vo/{idx:02d}.mp3 -> {d:.2f}s")

    (VO / "durations.json").write_text(json.dumps(meta, indent=2))
    print(f"Total narration speech: {total:.2f}s")


if __name__ == "__main__":
    main()
