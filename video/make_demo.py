#!/usr/bin/env python3
"""Render CryoNote's 1080p 30 FPS macro-glass cinematic demo video with eerie sound design + Polly narration."""

import math
import os
import struct
import subprocess
import wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont

DIR = os.path.dirname(os.path.abspath(__file__))
W, H = 1920, 1080
FPS = 30


def load_frames(path):
    with open(path, "rb") as f:
        n, count = struct.unpack("<II", f.read(8))
        raw = np.frombuffer(f.read(), dtype=np.uint8)
    arr = raw.reshape((count, n, n, 3))
    return n, arr


def get_font(size, mono=False):
    candidates = (
        [
            "/usr/share/fonts/noto/NotoSansMono-Regular.ttf",
            "/usr/share/fonts/TTF/JetBrainsMono-Regular.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        ]
        if mono
        else [
            "/usr/share/fonts/noto/NotoSans-Bold.ttf",
            "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
    )
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


FONT_TITLE = get_font(64, mono=False)
FONT_SUB = get_font(28, mono=True)
FONT_CAP = get_font(24, mono=True)
FONT_SMALL = get_font(18, mono=True)


def make_bokeh_bg():
    y, x = np.mgrid[0:H, 0:W].astype(np.float32)
    cx, cy = W * 0.5, H * 0.5
    dist = np.hypot((x - cx) / (H * 0.55), (y - cy) / (H * 0.55))
    grad = np.clip(1.0 - dist * 0.65, 0.0, 1.0)
    bg = np.zeros((H, W, 3), dtype=np.float32)
    bg[..., 0] = 8 + grad * 14
    bg[..., 1] = 11 + grad * 20
    bg[..., 2] = 15 + grad * 29

    rng = np.random.default_rng(42)
    for _ in range(28):
        bx = rng.uniform(80, W - 80)
        by = rng.uniform(60, H - 60)
        rad = rng.uniform(18, 68)
        d = np.hypot(x - bx, y - by)
        ring = np.clip((rad - d) / 14.0, 0, 1) * (0.35 + 0.65 * np.clip(d / rad, 0, 1))
        mask = d < rad
        bg[mask, 0] += ring[mask] * 14
        bg[mask, 1] += ring[mask] * 22
        bg[mask, 2] += ring[mask] * 30
    return np.clip(bg, 0, 255).astype(np.uint8)


BG_BASE = make_bokeh_bg()


def shade_crystal_frame(frame_u8, zoom=1.0, dual=False, laser_angle=None):
    """Render 384x384 hex crystal into a 1080p macro-glass frame with dark TIR ribs + white specular edges."""
    n = frame_u8.shape[0]
    m = (frame_u8[..., 0] > 128).astype(np.float32)
    h = frame_u8[..., 1].astype(np.float32) / 110.0
    orig = frame_u8[..., 2]

    # Odd-r hex shift via half-pixel roll on odd rows
    h_hex = h.copy()
    m_hex = m.copy()
    h_hex[1::2, 1:] = 0.5 * h[1::2, 1:] + 0.5 * h[1::2, :-1]
    m_hex[1::2, 1:] = 0.5 * m[1::2, 1:] + 0.5 * m[1::2, :-1]

    gx = np.zeros_like(h_hex)
    gy = np.zeros_like(h_hex)
    gx[:, 1:-1] = (h_hex[:, 2:] - h_hex[:, :-2]) * 3.6
    gy[1:-1, :] = (h_hex[2:, :] - h_hex[:-2, :]) * 3.6

    lap = np.zeros_like(h_hex)
    lap[1:-1, 1:-1] = (
        h_hex[1:-1, :-2] + h_hex[1:-1, 2:] + h_hex[:-2, 1:-1] + h_hex[2:, 1:-1] - 4.0 * h_hex[1:-1, 1:-1]
    )

    nz = np.full_like(h_hex, 0.38)
    norm_len = np.sqrt(gx * gx + gy * gy + nz * nz) + 1e-6
    nx, ny, nzv = -gx / norm_len, -gy / norm_len, nz / norm_len

    # Key light + rim light
    diff = np.clip(nx * 0.55 - ny * 0.65 + nzv * 0.72, 0, 1) * 0.85 + np.clip(-nx * 0.7 + ny * 0.5 + nzv * 0.45, 0, 1) * 0.35
    hx, hy, hz = 0.32, -0.38, 0.86
    spec = np.power(np.clip(nx * hx + ny * hy + nzv * hz, 0, 1), 36.0)

    # Edge highlight & dark total-internal-reflection ribs
    m_avg = np.zeros_like(m_hex)
    m_avg[1:-1, 1:-1] = 0.25 * (m_hex[1:-1, :-2] + m_hex[1:-1, 2:] + m_hex[:-2, 1:-1] + m_hex[2:, 1:-1])
    edge = np.clip(1.0 - m_avg, 0, 1) * m_hex
    rib = np.clip(np.abs(lap) * 2.2, 0, 0.65)

    is_b = (orig == 2) if dual else np.zeros_like(orig, dtype=bool)
    rgb = np.zeros((n, n, 3), dtype=np.float32)

    # Voice A: silver-cyan glass; Voice B: luminous amber-gold glass
    base_r = np.where(is_b, 248.0, 168.0)
    base_g = np.where(is_b, 192.0, 228.0)
    base_b = np.where(is_b, 112.0, 255.0)

    deep_r = np.where(is_b, 70.0, 24.0)
    deep_g = np.where(is_b, 42.0, 56.0)
    deep_b = np.where(is_b, 16.0, 88.0)

    t = np.clip(0.38 + diff * 0.62, 0, 1)
    rgb[..., 0] = (deep_r * (1 - t) + base_r * t) * (1 - rib) + spec * 245.0 + edge * 135.0
    rgb[..., 1] = (deep_g * (1 - t) + base_g * t) * (1 - rib) + spec * 250.0 + edge * 140.0
    rgb[..., 2] = (deep_b * (1 - t) + base_b * t) * (1 - rib) + spec * 255.0 + edge * 145.0

    # Composite onto 1080p bokeh background preserving 0.866 hex aspect
    img = Image.fromarray(BG_BASE.copy())
    c_img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))
    a_img = Image.fromarray((np.clip(m_hex, 0, 1) * 255).astype(np.uint8))

    dw = int(920 * zoom)
    dh = int(dw * 0.8660254)
    c_res = c_img.resize((dw, dh), Image.Resampling.BILINEAR)
    a_res = a_img.resize((dw, dh), Image.Resampling.BILINEAR)
    img.paste(c_res, ((W - dw) // 2, (H - dh) // 2), a_res)

    if laser_angle is not None:
        draw = ImageDraw.Draw(img, "RGBA")
        cx, cy = W // 2, H // 2
        r_len = int(470 * zoom)
        ang = laser_angle - math.pi / 2
        x1 = cx + math.cos(ang) * r_len
        y1 = cy + math.sin(ang) * r_len
        draw.line([(cx, cy), (x1, y1)], fill=(245, 185, 113, 235), width=4)
        draw.ellipse([cx - r_len, cy - r_len, cx + r_len, cy + r_len], outline=(124, 232, 255, 65), width=2)

    return img


def draw_hud(img, title_top, subtitle_bot, step_text=""):
    draw = ImageDraw.Draw(img, "RGBA")
    draw.rectangle([48, 36, 640, 108], fill=(8, 11, 15, 185), outline=(124, 232, 255, 80), width=1)
    draw.text((66, 48), title_top, font=FONT_CAP, fill=(238, 244, 250, 255))
    draw.text((66, 78), subtitle_bot, font=FONT_SMALL, fill=(124, 232, 255, 230))
    if step_text:
        draw.rectangle([W - 410, 36, W - 48, 92], fill=(8, 11, 15, 185), outline=(245, 185, 113, 80), width=1)
        draw.text((W - 390, 54), step_text, font=FONT_SMALL, fill=(245, 185, 113, 255))
    return img


def make_aws_card(progress):
    img = Image.fromarray(BG_BASE.copy())
    draw = ImageDraw.Draw(img, "RGBA")
    draw.text((120, 90), "SERVERLESS ON AWS · AP-SOUTHEAST-2", font=FONT_SUB, fill=(124, 232, 255, 255))
    draw.text((120, 134), "Parallel Inverse Sky Matching in < 2 Seconds", font=FONT_TITLE, fill=(238, 244, 250, 255))

    nodes = [
        ("API Gateway HTTP API", "HTTPS + Same-Origin Static Bundle (18 KB gz)"),
        ("Step Functions Map (8x)", "CryoNoteSkyMatch · MaxConcurrency: 8"),
        ("C++17 Lambda Workers", "Static Gravner-Griffeath Solver · 57-474 ms"),
        ("Open-Meteo + DynamoDB + S3", "Live Winter Temps + CryoNoteCrystals Provenance"),
    ]
    for i, (t, sub) in enumerate(nodes):
        x = 120 + i * 430
        y = 260
        lit = progress > (i * 0.2)
        col = (124, 232, 255, 220) if lit else (90, 110, 130, 120)
        draw.rectangle([x, y, x + 390, y + 145], fill=(14, 19, 25, 230), outline=col, width=2)
        draw.text((x + 22, y + 26), t, font=FONT_CAP, fill=(238, 244, 250, 255))
        draw.text((x + 22, y + 68), sub[:36], font=FONT_SMALL, fill=(142, 161, 181, 255))
        if len(sub) > 36:
            draw.text((x + 22, y + 94), sub[36:], font=FONT_SMALL, fill=(142, 161, 181, 255))

    # 8-sounding live telemetry table
    rows = [
        ("Spiti (-8.1 C)", "Stellar Plate", "32.9", "239 ms"),
        ("Leh (-12.7 C)", "Stellar Plate", "19.5", "177 ms"),
        ("Sapporo (-3.2 C)", "Stellar Plate", "4.3", "147 ms"),
        ("Gulmarg (-1.6 C)", "Fernlike Dendrite", "342.9", "533 ms"),
        ("Banff (-4.3 C)", "Fernlike Dendrite", "347.3", "471 ms"),
        ("Shimla (2.9 C)", "Fernlike Dendrite", "348.6", "384 ms"),
    ]
    draw.rectangle([120, 455, W - 120, 960], fill=(10, 14, 20, 230), outline=(218, 234, 250, 40), width=1)
    draw.text((155, 480), "LIVE STEP FUNCTIONS EXECUTION: sky-cd2baaa31c77 · SUCCEEDED (1,039 ms) · WEATHER: open-meteo-live", font=FONT_CAP, fill=(245, 185, 113, 255))
    for idx, (loc, cls, br, ms) in enumerate(rows):
        if progress < 0.25 + idx * 0.08:
            continue
        ry = 540 + idx * 62
        c = (124, 232, 255, 255) if idx == 0 else (210, 224, 238, 230)
        draw.text((160, ry), f"{loc:<22}  {cls:<22}  P2/4piA={br:<8}  {ms}", font=FONT_SUB, fill=c)
    return img


def get_dur(path):
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", path],
        text=True,
    )
    return float(out.strip())


def generate_eerie_soundbed(total_sec, out_wav):
    sr = 22050
    n = int(sr * total_sec)
    t = np.linspace(0, total_sec, n, endpoint=False, dtype=np.float32)

    # 1. Deep glacial sub-bass drone (55 Hz + 55.35 Hz beating + 82.4 Hz fifth)
    drone = (
        0.38 * np.sin(2 * math.pi * 55.0 * t)
        + 0.28 * np.sin(2 * math.pi * 55.35 * t)
        + 0.20 * np.sin(2 * math.pi * 82.41 * t + 0.4 * np.sin(0.3 * t))
    )
    # 2. Eerie high crystalline glass resonance swells
    shimmer_env = np.power(0.5 + 0.5 * np.sin(2 * math.pi * t / 7.5 - 1.2), 2.0)
    shimmer = shimmer_env * (
        0.18 * np.sin(2 * math.pi * 1046.5 * t)
        + 0.14 * np.sin(2 * math.pi * 1567.98 * t + 0.5 * np.sin(1.2 * t))
        + 0.10 * np.sin(2 * math.pi * 2349.32 * t)
    )
    # 3. Subtle cold wind hiss
    rng = np.random.default_rng(7)
    noise = rng.normal(0, 0.035, n).astype(np.float32)
    # Simple moving average low-pass on noise
    noise = np.convolve(noise, np.ones(12, dtype=np.float32) / 12.0, mode="same")

    mix = (drone + shimmer + noise) * 0.34
    # Fade in/out
    fade = int(sr * 1.2)
    mix[:fade] *= np.linspace(0, 1, fade, dtype=np.float32)
    mix[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)
    pcm = np.clip(mix, -1.0, 1.0)
    pcm16 = (pcm * 32767).astype(np.int16)
    with wave.open(out_wav, "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm16.tobytes())


def main():
    _, solo = load_frames(os.path.join(DIR, "solo_frames.bin"))
    _, dual = load_frames(os.path.join(DIR, "dual_frames.bin"))

    nars = [os.path.join(DIR, f"nar_{i}.mp3") for i in range(6)]
    durs = [get_dur(p) + 0.9 for p in nars]
    total_sec = sum(durs)
    print(f"Segment durations: {[round(d, 2) for d in durs]}, total={total_sec:.2f}s")

    # Concat narration with 0.9s breathing gaps
    nar_wav = os.path.join(DIR, "narration_full.wav")
    filter_parts = []
    inputs = []
    for i, p in enumerate(nars):
        inputs.extend(["-i", p])
        filter_parts.append(f"[{i}:a]apad=pad_dur=0.9[a{i}]")
    concat_in = "".join(f"[a{i}]" for i in range(len(nars)))
    filter_str = ";".join(filter_parts) + f";{concat_in}concat=n={len(nars)}:v=0:a=1[out]"
    subprocess.run(
        ["ffmpeg", "-y", *inputs, "-filter_complex", filter_str, "-map", "[out]", "-ar", "22050", "-ac", "1", nar_wav],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    soundbed_wav = os.path.join(DIR, "soundbed.wav")
    generate_eerie_soundbed(total_sec + 0.5, soundbed_wav)

    mixed_wav = os.path.join(DIR, "final_audio.wav")
    subprocess.run(
        [
            "ffmpeg", "-y", "-i", soundbed_wav, "-i", nar_wav,
            "-filter_complex", "[0:a]volume=0.55[bg];[1:a]volume=1.15[fg];[bg][fg]amix=inputs=2:duration=shortest[m]",
            "-map", "[m]", "-ar", "22050", mixed_wav,
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # Stream 1080p 30 FPS frames directly into ffmpeg libx264
    out_mp4 = os.path.join(DIR, "cryonote_demo.mp4")
    ff = subprocess.Popen(
        [
            "ffmpeg", "-y", "-f", "rawvideo", "-vcodec", "rawvideo",
            "-s", f"{W}x{H}", "-pix_fmt", "rgb24", "-r", str(FPS), "-i", "-",
            "-i", mixed_wav,
            "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "160k", "-shortest", out_mp4,
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # Segment boundaries in frames
    seg_frames = [int(round(d * FPS)) for d in durs]
    s0, s1, s2, s3, s4, s5 = seg_frames

    # Seg 0: Cold Open (macro close-up nucleus blooming slowly)
    for f in range(s0):
        t = f / max(1, s0 - 1)
        idx = min(len(solo) - 1, int(t * 28))
        img = shade_crystal_frame(solo[idx], zoom=1.45 - 0.25 * t, dual=False)
        draw = ImageDraw.Draw(img, "RGBA")
        draw.text((W // 2 - 210, H // 2 - 24), "CRYONOTE", font=FONT_TITLE, fill=(238, 244, 250, int(230 * min(1, t * 2))))
        draw.text((W // 2 - 285, H // 2 + 54), "VOICE-ENCODED SNOWFLAKE PHYSICS", font=FONT_SUB, fill=(124, 232, 255, int(220 * min(1, t * 2))))
        ff.stdin.write(img.tobytes())

    # Seg 1: Solo Physics Growth ("Happy New Year, Ma")
    for f in range(s1):
        t = f / max(1, s1 - 1)
        idx = min(len(solo) - 1, int(28 + t * (len(solo) - 29)))
        img = shade_crystal_frame(solo[idx], zoom=0.92 + 0.14 * t, dual=False)
        draw_hud(img, "GRAVNER-GRIFFEATH (2008) · 384x384 PDE", "SPECIMEN: Happy New Year, Ma", f"GROWTH: {int(t * 100)}%")
        ff.stdin.write(img.tobytes())

    # Seg 2: Dual-Voice Interference + Polar Laser Sweep
    for f in range(s2):
        t = f / max(1, s2 - 1)
        if t < 0.55:
            idx = min(len(dual) - 1, int((t / 0.55) * (len(dual) - 1)))
            laser = None
        else:
            idx = len(dual) - 1
            laser = ((t - 0.55) / 0.45) * 2.0 * math.pi
        img = shade_crystal_frame(dual[idx], zoom=0.96, dual=True, laser_angle=laser)
        draw_hud(img, "DUAL-VOICE INTERFERENCE · DELHI x LONDON", "CORE: Voice A (Cyan) | HALO: Voice B (Amber)", "POLAR LASER SWEEP" if laser is not None else "DUAL NUCLEATION")
        ff.stdin.write(img.tobytes())

    # Seg 3: AWS Serverless Architecture & Live Telemetry
    for f in range(s3):
        t = f / max(1, s3 - 1)
        img = make_aws_card(t)
        ff.stdin.write(img.tobytes())

    # Seg 4: Physical Ornament Export & Local Mode
    for f in range(s4):
        t = f / max(1, s4 - 1)
        img = shade_crystal_frame(solo[-1], zoom=0.88 + 0.1 * math.sin(t * math.pi), dual=False, laser_angle=t * math.pi)
        draw_hud(img, "2.5D WATERTIGHT .STL + LASER .SVG EXPORT", "2-Cell Morphological Wall Clamp · 23.6 ms Export", "make local | make test OK")
        ff.stdin.write(img.tobytes())

    # Seg 5: Closing Pullback
    for f in range(s5):
        t = f / max(1, s5 - 1)
        img = shade_crystal_frame(dual[-1], zoom=1.05 - 0.18 * t, dual=True)
        draw = ImageDraw.Draw(img, "RGBA")
        draw.rectangle([W // 2 - 420, H - 140, W // 2 + 420, H - 55], fill=(8, 11, 15, 200), outline=(124, 232, 255, 110), width=1)
        draw.text((W // 2 - 365, H - 114), "CRYONOTE · BUILT ON AWS (AP-SOUTHEAST-2)", font=FONT_SUB, fill=(238, 244, 250, 255))
        ff.stdin.write(img.tobytes())

    ff.stdin.close()
    ff.wait()
    print(f"Rendered {out_mp4} ({sum(seg_frames)} frames @ {FPS} fps)")


if __name__ == "__main__":
    main()
