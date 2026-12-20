#!/usr/bin/env python3
"""Synthesize 11 energetic Apple-keynote Polly Neural narration tracks (Danielle) + vo/durations.json."""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
VO = ROOT / "vo"
VO.mkdir(exist_ok=True)
AWS = "/home/blue/.local/bin/aws"

CRYO = '<phoneme alphabet="ipa" ph="ˈkraɪoʊnoʊt">CryoNote</phoneme>'
GG = '<phoneme alphabet="ipa" ph="ˈɡrævnər ˈɡrɪfiθ">Gravner-Griffeath</phoneme>'

LINES = [
    (
        1,
        f"Voice notes get buried. Servers shut down. <break time=\"160ms\"/> "
        f"What if a real human voice lived inside the pixels of a single snowflake, playable forever, even offline? "
        f"Meet {CRYO}.",
        "Voice notes get buried. Servers shut down. What if a real human voice lived inside the pixels of a single snowflake, playable forever, even offline? Meet CryoNote.",
    ),
    (
        2,
        "Watch Apollo 8's 1968 Christmas Eve greeting bloom straight into sculpted, double-sided 3D ice. "
        "No fake noise. Rotate it, press Play, and listen right out of the crystal.",
        "Watch Apollo 8's 1968 Christmas Eve greeting bloom straight into sculpted, double-sided 3D ice. No fake noise. Rotate it, press Play, and listen right out of the crystal.",
    ),
    (
        3,
        f"Under the hood sits a real {GG} vapor-diffusion PDE on a hexagonal lattice. "
        "Loudness drives supersaturation, sharp consonants carve spikes, and breath noise breaks six-fold symmetry so every voice is unrepeatable.",
        "Under the hood sits a real Gravner-Griffeath vapor-diffusion PDE on a hexagonal lattice. Loudness drives supersaturation, sharp consonants carve spikes, and breath noise breaks six-fold symmetry so every voice is unrepeatable.",
    ),
    (
        4,
        "Now blend two legends into one ornament. "
        "Neil Armstrong grows the inner cyan core. Frank Borman blooms the outer amber halo. Listen.",
        "Now blend two legends into one ornament. Neil Armstrong grows the inner cyan core. Frank Borman blooms the outer amber halo. Listen.",
    ),
    (
        5,
        f"Here is the breakthrough. {CRYO} does not hide an MP3 behind a thumbnail. "
        "It encodes 8 kilohertz mu-law audio straight into the blue and red channels of 152,000 lossless ice pixels. "
        "28.3 decibels SNR, zero truncation, 100 percent playable offline.",
        "Here is the breakthrough. CryoNote does not hide an MP3 behind a thumbnail. It encodes 8 kHz mu-law audio straight into the blue and red channels of 152,000 lossless ice pixels. 28.3 dB SNR, zero truncation, 100% playable offline.",
    ),
    (
        6,
        "Switch to 2D Glass to inspect every dendritic rib, verify zero truncation, and publish a single crystal.png link to S3. "
        "Check the network tab: zero audio files stored.",
        "Switch to 2D Glass to inspect every dendritic rib, verify zero truncation, and publish a single crystal.png link to S3. Check the network tab: zero audio files stored.",
    ),
    (
        7,
        "The cloud pipeline is real serverless AWS. "
        "API Gateway triggers Step Functions Distributed Map across 8 parallel C++17 Lambda workers, grounded in live Open-Meteo winter soundings, DynamoDB, and S3.",
        "The cloud pipeline is real serverless AWS. API Gateway triggers Step Functions Distributed Map across 8 parallel C++17 Lambda workers, grounded in live Open-Meteo winter soundings, DynamoDB, and S3.",
    ),
    (
        8,
        "Click Match Against Live Skies. "
        "Eight parallel workers race in under two seconds to find the exact winter cloud deck where your voice would have fallen as snow.",
        "Click Match Against Live Skies. Eight parallel workers race in under two seconds to find the exact winter cloud deck where your voice would have fallen as snow.",
    ),
    (
        9,
        "Every metric is backed by live AWS logs and automated tests. "
        "Zero-noise six-fold symmetry proof, watertight STL winding checks, and 28.32 decibels Optical Ice round-trip SNR.",
        "Every metric is backed by live AWS logs and automated tests. Zero-noise six-fold symmetry proof, watertight STL winding checks, and 28.32 dB Optical Ice round-trip SNR.",
    ),
    (
        10,
        "Open the Physics lab to inspect branching and symmetry, morph live from a sectored plate to a fern dendrite, and export watertight STL or laser-cut SVG files ready to print.",
        "Open the Physics lab to inspect branching and symmetry, morph live from a sectored plate to a fern dendrite, and export watertight STL or laser-cut SVG files ready to print.",
    ),
    (
        11,
        f"{CRYO}. Physics you can hold. Memories etched in pixels. "
        "Try the live AWS app, drop in your own voice, and freeze a keepsake that plays forever.",
        "CryoNote. Physics you can hold. Memories etched in pixels. Try the live AWS app, drop in your own voice, and freeze a keepsake that plays forever.",
    ),
]


def probe_dur(path: Path) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        text=True,
    )
    return float(out.strip())


def main():
    meta = {}
    total = 0.0
    for idx, ssml_body, caption in LINES:
        key = f"{idx:02d}"
        out = VO / f"{key}.mp3"
        ssml = f'<speak><prosody rate="108%">{ssml_body}</prosody></speak>'
        subprocess.run(
            [
                AWS, "polly", "synthesize-speech",
                "--engine", "neural",
                "--voice-id", "Danielle",
                "--output-format", "mp3",
                "--text-type", "ssml",
                "--text", ssml,
                "--region", "ap-southeast-2",
                "--profile", "winterhacks",
                str(out),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        d = probe_dur(out)
        total += d
        meta[key] = {"duration": round(d, 3), "caption": caption}
        print(f"vo/{key}.mp3 -> {d:.2f}s (Danielle)")
    (VO / "durations.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Total narration speech: {total:.2f}s")


if __name__ == "__main__":
    main()
