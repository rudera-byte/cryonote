#!/usr/bin/env python3
"""Assemble CryoNote's 1080p30 studio demo film with sidechain-ducked warm pad + real voice clips + .srt."""
import json
import math
import subprocess
import wave
from pathlib import Path
import numpy as np

ROOT = Path(__file__).parent
RENDERS = ROOT / "renders"
VO = ROOT / "vo"
BUILD = ROOT / "build"
BUILD.mkdir(exist_ok=True)
VOICES_DIR = ROOT.parent / "web" / "public" / "voices"

W, H, FPS = 1920, 1080, 30
XF = 0.5


def run(args):
    subprocess.run(["ffmpeg", "-v", "error", "-y", *args], check=True)


def dur(path: Path) -> float:
    out = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        text=True,
    )
    return float(out.strip())


def fmt_srt(sec: float) -> str:
    ms = int(round(sec * 1000))
    hh = ms // 3600000; ms %= 3600000
    mm = ms // 60000; ms %= 60000
    ss = ms // 1000; ms %= 1000
    return f"{hh:02d}:{mm:02d}:{ss:02d},{ms:03d}"


def split_caption_cues(text: str, start_s: float, end_s: float, max_chars: int = 48):
    """Split a paragraph caption into crisp single-line cues (<= max_chars) with proportional timing."""
    words = text.strip().split()
    chunks = []
    cur = []
    cur_len = 0
    for w in words:
        add = len(w) if not cur else len(w) + 1
        if cur and cur_len + add > max_chars:
            chunks.append(" ".join(cur))
            cur = [w]
            cur_len = len(w)
        else:
            cur.append(w)
            cur_len += add
    if cur:
        chunks.append(" ".join(cur))
    if not chunks:
        return []
    total_chars = sum(len(c) for c in chunks)
    span = max(0.5, end_s - start_s)
    t = start_s
    out = []
    for i, chunk in enumerate(chunks):
        dur_c = span * (len(chunk) / total_chars)
        t_end = end_s if i == len(chunks) - 1 else t + dur_c
        out.append((t, t_end, chunk))
        t = t_end
    return out


def make_warm_ambient_bed(total_sec: float, out_wav: Path):
    """Soft, warm, low-passed (< 600 Hz) cinematic winter pad — zero piercing sine whine."""
    sr = 48000
    n = int(sr * total_sec)
    t = np.linspace(0, total_sec, n, endpoint=False, dtype=np.float32)
    # Warm low fifths & major ninth strictly below 500 Hz
    pad = (
        0.38 * np.sin(2 * math.pi * 110.0 * t)
        + 0.28 * np.sin(2 * math.pi * 164.81 * t + 0.2 * np.sin(0.25 * t))
        + 0.20 * np.sin(2 * math.pi * 220.0 * t)
        + 0.14 * np.sin(2 * math.pi * 246.94 * t + 0.3 * np.sin(0.18 * t))
    )
    env = 0.65 + 0.35 * np.sin(2 * math.pi * t / 11.0 - 0.8)
    mix = pad * env * 0.26
    fade = int(sr * 2.0)
    mix[:fade] *= np.linspace(0, 1, fade, dtype=np.float32)
    mix[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)
    pcm16 = (np.clip(mix, -1.0, 1.0) * 32767).astype(np.int16)
    with wave.open(str(out_wav), "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm16.tobytes())


def main():
    meta = json.loads((VO / "durations.json").read_text())
    tails = {1: 0.7, 2: 0.6, 3: 4.6, 4: 0.6, 5: 0.6, 6: 2.8, 7: 0.6, 8: 0.6, 9: 0.8, 10: 0.6, 11: 1.4}
    clips = []
    srt_lines = []
    srt_idx = 1
    cursor = 0.0

    for n in range(1, 12):
        key = f"{n:02d}"
        vo_mp3 = VO / f"{key}.mp3"
        src_webm = RENDERS / f"s{key}.webm"
        vo_dur = meta[key]["duration"]
        secs = round(vo_dur + 0.3 + tails[n], 2)
        out_mp4 = BUILD / f"a{key}.mp4"

        # Scene 3 & 6 play real keepsake WAV snippets right after narration!
        if n == 3:
            extra = VOICES_DIR / "apollo8_christmas.wav"
            delay_ms = int((vo_dur + 0.4) * 1000)
            run([
                "-i", str(src_webm), "-i", str(vo_mp3), "-i", str(extra),
                "-filter_complex",
                f"[1:a]adelay=200|200,apad=whole_dur={secs}[n];"
                f"[2:a]atrim=0:4.2,adelay={delay_ms}|{delay_ms},apad=whole_dur={secs}[e];"
                f"[n][e]amix=inputs=2:normalize=0[a]",
                "-map", "0:v", "-map", "[a]",
                "-t", str(secs),
                "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=#080b0f,fps={FPS},format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(out_mp4),
            ])
        elif n == 6:
            extra = VOICES_DIR / "apollo11_eagle_duet.wav"
            delay_ms = int((vo_dur + 0.4) * 1000)
            run([
                "-i", str(src_webm), "-i", str(vo_mp3), "-i", str(extra),
                "-filter_complex",
                f"[1:a]adelay=200|200,apad=whole_dur={secs}[n];"
                f"[2:a]atrim=0:2.5,adelay={delay_ms}|{delay_ms},apad=whole_dur={secs}[e];"
                f"[n][e]amix=inputs=2:normalize=0[a]",
                "-map", "0:v", "-map", "[a]",
                "-t", str(secs),
                "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=#080b0f,fps={FPS},format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(out_mp4),
            ])
        else:
            run([
                "-i", str(src_webm), "-i", str(vo_mp3),
                "-filter_complex", f"[1:a]adelay=200|200,apad=whole_dur={secs}[a]",
                "-map", "0:v", "-map", "[a]",
                "-t", str(secs),
                "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=#080b0f,fps={FPS},format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(out_mp4),
            ])

        clips.append(out_mp4)
        start_s = cursor + 0.15
        end_s = cursor + vo_dur + 0.25
        for c_start, c_end, c_text in split_caption_cues(meta[key]["caption"], start_s, end_s, max_chars=48):
            srt_lines.append(f"{srt_idx}\n{fmt_srt(c_start)} --> {fmt_srt(c_end)}\n{c_text}\n")
            srt_idx += 1
        cursor += secs - XF
        print(f"Muxed scene {key}: {secs:.2f}s")

    # Chain 0.5s xfade + acrossfade across all 11 scenes
    inputs = []
    for c in clips:
        inputs += ["-i", str(c)]
    lens = [dur(c) for c in clips]
    fc = []
    vp, ap, off = "[0:v]", "[0:a]", 0.0
    for i in range(1, len(clips)):
        off += lens[i - 1] - XF
        vo_tag = f"[v{i}]" if i < len(clips) - 1 else "[vx]"
        ao_tag = f"[a{i}]" if i < len(clips) - 1 else "[ax]"
        fc.append(f"{vp}[{i}:v]xfade=transition=fade:duration={XF}:offset={off:.3f}{vo_tag}")
        fc.append(f"{ap}[{i}:a]acrossfade=d={XF}:c1=tri:c2=tri{ao_tag}")
        vp, ap = vo_tag, ao_tag

    cat = BUILD / "cat.mp4"
    run([
        *inputs, "-filter_complex", ";".join(fc),
        "-map", "[vx]", "-map", "[ax]",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        str(cat),
    ])

    total = dur(cat)
    bed = BUILD / "warm_bed.wav"
    make_warm_ambient_bed(total + 1.0, bed)

    out_final = ROOT / "cryonote_demo.mp4"
    run([
        "-i", str(cat), "-i", str(bed),
        "-filter_complex",
        f"[1:a]atrim=0:{total},loudnorm=I=-23:LRA=9:TP=-2,afade=t=in:d=1.5,afade=t=out:st={max(0, total-3.0)}:d=3.0[m];"
        f"[0:a]asplit=2[v1][v2];"
        f"[m][v2]sidechaincompress=threshold=0.015:ratio=5:attack=60:release=1100:makeup=1[md];"
        f"[v1][md]amix=inputs=2:weights=1 0.5:normalize=0,alimiter=limit=0.95[a];"
        f"[0:v]fade=t=in:d=0.6,fade=t=out:st={max(0, total-1.0)}:d=1.0[v]",
        "-map", "[v]", "-map", "[a]",
        "-shortest", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", str(out_final),
    ])

    # Write captions into a subfolder so local media players don't auto-overlay oversized subtitles
    captions_dir = ROOT / "captions"
    captions_dir.mkdir(exist_ok=True)
    srt_out = captions_dir / "cryonote_demo.srt"
    srt_out.write_text("\n".join(srt_lines), encoding="utf-8")
    legacy_srt = ROOT / "cryonote_demo.srt"
    if legacy_srt.exists():
        legacy_srt.unlink()
    print(f"DONE: {out_final} ({dur(out_final):.2f}s) | captions: {srt_out} ({srt_idx - 1} cues)")


if __name__ == "__main__":
    main()
