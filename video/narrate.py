#!/usr/bin/env python3
"""Synthesize 11 energetic Apple-keynote Polly Neural narration tracks (Danielle) with developer-accurate SSML."""
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).parent
VO = ROOT / "vo"
VO.mkdir(exist_ok=True)
AWS = "/home/blue/.local/bin/aws"

CRYO = '<phoneme alphabet="ipa" ph="ˈkraɪoʊnoʊt">CryoNote</phoneme>'
GG = '<phoneme alphabet="ipa" ph="ˈɡrævnər ˈɡrɪfiθ">Gravner-Griffeath</phoneme>'
LIVE = '<phoneme alphabet="ipa" ph="laɪv">live</phoneme>'
LIVE_CAP = '<phoneme alphabet="ipa" ph="laɪv">Live</phoneme>'
CPP17 = '<sub alias="C plus plus seventeen">C++17</sub>'
PDE = '<say-as interpret-as="characters">PDE</say-as>'
AWS_T = '<say-as interpret-as="characters">AWS</say-as>'
API_T = '<say-as interpret-as="characters">API</say-as>'
S3_T = '<sub alias="S three">S3</sub>'
MP3_T = '<sub alias="M P three">MP3</sub>'
MULAW = '<phoneme alphabet="ipa" ph="ˈmjuː lɔː">mu-law</phoneme>'
SNR_T = '<say-as interpret-as="characters">SNR</say-as>'
STL_T = '<say-as interpret-as="characters">STL</say-as>'
SVG_T = '<say-as interpret-as="characters">SVG</say-as>'
D2 = '<sub alias="two D">2D</sub>'
D3 = '<sub alias="three D">3D</sub>'
CRYSTAL_PNG = '<sub alias="crystal dot P N G">crystal.png</sub>'
DYNAMO = '<sub alias="Dynamo D B">DynamoDB</sub>'
OPEN_METEO = '<sub alias="Open Meteo">Open-Meteo</sub>'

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
        f"Watch Apollo 8's 1968 Christmas Eve greeting bloom straight into sculpted, double-sided {D3} ice. "
        f"No fake noise. Rotate it, press Play, and listen right out of the crystal.",
        "Watch Apollo 8's 1968 Christmas Eve greeting bloom straight into sculpted, double-sided 3D ice. No fake noise. Rotate it, press Play, and listen right out of the crystal.",
    ),
    (
        3,
        f"Under the hood sits a real {GG} vapor-diffusion {PDE} on a hexagonal lattice. "
        f"Loudness drives supersaturation, sharp consonants carve spikes, and breath noise breaks six-fold symmetry so every voice is unrepeatable.",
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
        f"Here is the breakthrough. {CRYO} does not hide an {MP3_T} behind a thumbnail. "
        f"It encodes 8 kilohertz {MULAW} audio straight into the blue and red channels of 152,000 lossless ice pixels. "
        f"28.3 decibels {SNR_T}, zero truncation, 100 percent playable offline.",
        "Here is the breakthrough. CryoNote does not hide an MP3 behind a thumbnail. It encodes 8 kHz mu-law audio straight into the blue and red channels of 152,000 lossless ice pixels. 28.3 dB SNR, zero truncation, 100% playable offline.",
    ),
    (
        6,
        f"Switch to {D2} Glass to inspect every dendritic rib, verify zero truncation, and publish a single {CRYSTAL_PNG} link to {S3_T}. "
        f"Check the network tab: zero audio files stored.",
        "Switch to 2D Glass to inspect every dendritic rib, verify zero truncation, and publish a single crystal.png link to S3. Check the network tab: zero audio files stored.",
    ),
    (
        7,
        f"The cloud pipeline is real serverless {AWS_T}. "
        f"{API_T} Gateway triggers Step Functions Distributed Map across 8 parallel {CPP17} Lambda workers, "
        f"grounded in {LIVE} {OPEN_METEO} winter soundings, {DYNAMO}, and {S3_T}.",
        "The cloud pipeline is real serverless AWS. API Gateway triggers Step Functions Distributed Map across 8 parallel C++17 Lambda workers, grounded in live Open-Meteo winter soundings, DynamoDB, and S3.",
    ),
    (
        8,
        f"Click Match Against {LIVE_CAP} Skies. "
        f"Eight parallel workers race in under two seconds to find the exact winter cloud deck where your voice would have fallen as snow.",
        "Click Match Against Live Skies. Eight parallel workers race in under two seconds to find the exact winter cloud deck where your voice would have fallen as snow.",
    ),
    (
        9,
        f"Every metric is backed by {LIVE} {AWS_T} logs and automated tests. "
        f"Zero-noise six-fold symmetry proof, watertight {STL_T} winding checks, and 28.32 decibels Optical Ice round-trip {SNR_T}.",
        "Every metric is backed by live AWS logs and automated tests. Zero-noise six-fold symmetry proof, watertight STL winding checks, and 28.32 dB Optical Ice round-trip SNR.",
    ),
    (
        10,
        f"Open the Physics lab to inspect branching and symmetry, morph {LIVE} from a sectored plate to a fern dendrite, "
        f"and export watertight {STL_T} or laser-cut {SVG_T} files ready to print.",
        "Open the Physics lab to inspect branching and symmetry, morph live from a sectored plate to a fern dendrite, and export watertight STL or laser-cut SVG files ready to print.",
    ),
    (
        11,
        f"{CRYO}. Physics you can hold. Memories etched in pixels. "
        f"Try the {LIVE} {AWS_T} app, drop in your own voice, and freeze a keepsake that plays forever.",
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
