#!/usr/bin/env python3
"""Assemble CryoNote's 1080p30 Apple-style hardware-GPU demo film with rhythmic crystalline pulse + real NASA voices."""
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
XF = 0.45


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
    words = text.strip().split()
    chunks, cur, cur_len = [], [], 0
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
    t, out = start_s, []
    for i, chunk in enumerate(chunks):
        dur_c = span * (len(chunk) / total_chars)
        t_end = end_s if i == len(chunks) - 1 else t + dur_c
        out.append((t, t_end, chunk))
        t = t_end
    return out


def make_apple_pulse_bed(total_sec: float, out_wav: Path):
    """Energetic, modern Apple-ad-inspired soft sub-pulse + crystalline pentatonic plucks."""
    sr = 48000
    n = int(sr * total_sec)
    t = np.linspace(0, total_sec, n, endpoint=False, dtype=np.float32)

    # Warm sub-bass pad with gentle rhythmic 112 BPM breathing pulse
    bpm = 112.0
    beat_phase = (t * (bpm / 60.0)) % 1.0
    kick_env = np.exp(-beat_phase * 14.0)
    sub_pulse = np.sin(2 * math.pi * (55.0 + 38.0 * np.exp(-beat_phase * 28.0)) * t) * kick_env * 0.24

    pad = (
        0.22 * np.sin(2 * math.pi * 110.0 * t)
        + 0.16 * np.sin(2 * math.pi * 164.81 * t + 0.15 * np.sin(0.3 * t))
        + 0.12 * np.sin(2 * math.pi * 220.0 * t)
        + 0.08 * np.sin(2 * math.pi * 246.94 * t)
    ) * (0.68 + 0.32 * np.sin(2 * math.pi * t / 8.0))

    # Gentle crystalline pentatonic plucks (A major / F# minor shimmer)
    notes = [440.0, 554.37, 659.25, 880.0, 739.99, 659.25, 554.37, 493.88]
    plucks = np.zeros(n, dtype=np.float32)
    step_s = 60.0 / bpm / 2.0  # 8th notes
    total_steps = int(total_sec / step_s)
    for k in range(total_steps):
        if k % 4 == 3:
            continue  # leave airy Apple-style negative space
        freq = notes[k % len(notes)]
        start_i = int(k * step_s * sr)
        length = min(int(0.45 * sr), n - start_i)
        if length <= 0:
            break
        lt = np.arange(length, dtype=np.float32) / sr
        env = np.exp(-lt * 7.5) * (1.0 - np.exp(-lt * 90.0))
        plucks[start_i:start_i + length] += (np.sin(2 * math.pi * freq * lt) + 0.25 * np.sin(4 * math.pi * freq * lt)) * env * 0.065

    mix = (sub_pulse + pad * 0.42 + plucks) * 0.55
    fade = int(sr * 1.6)
    mix[:fade] *= np.linspace(0, 1, fade, dtype=np.float32)
    mix[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)
    pcm16 = (np.clip(mix, -1.0, 1.0) * 32767).astype(np.int16)
    with wave.open(str(out_wav), "w") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm16.tobytes())


def fmt_ass(sec: float) -> str:
    cs = int(round(sec * 100))
    hh = cs // 360000; cs %= 360000
    mm = cs // 6000; cs %= 6000
    ss = cs // 100; cs %= 100
    return f"{hh}:{mm:02d}:{ss:02d}.{cs:02d}"


def write_ass(ass_path: Path, ass_events: list):
    header = """[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Slide,Noto Sans,28,&H00F4F8FC,&H000000FF,&H00000000,&H9605080D,0,0,0,0,100,100,0,0,4,0,0,2,120,120,38,1
Style: WebFooter,Noto Sans,20,&H00EEF4FA,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,2,400,750,7,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    ass_path.write_text(header + "\n".join(ass_events) + "\n", encoding="utf-8")


def main():
    meta = json.loads((VO / "durations.json").read_text())
    tails = {1: 0.5, 2: 5.6, 3: 0.5, 4: 12.0, 5: 0.5, 6: 0.6, 7: 0.5, 8: 0.6, 9: 0.6, 10: 0.6, 11: 1.2}
    web_scenes = {2, 4, 6, 8, 10}
    clips = []
    srt_lines = []
    ass_events = []
    srt_idx = 1
    cursor = 0.0

    for n in range(1, 12):
        key = f"{n:02d}"
        vo_mp3 = VO / f"{key}.mp3"
        src_mp4 = RENDERS / f"s{key}.mp4"
        vo_dur = meta[key]["duration"]
        secs = round(vo_dur + 0.2 + tails[n], 2)
        out_mp4 = BUILD / f"a{key}.mp4"

        if n == 2:
            # Play real Apollo 8 Christmas Eve clip right after narration cues "listen"
            extra = VOICES_DIR / "apollo8_christmas.wav"
            delay_ms = int((vo_dur + 0.25) * 1000)
            run([
                "-i", str(src_mp4), "-i", str(vo_mp3), "-i", str(extra),
                "-filter_complex",
                f"[1:a]adelay=150|150,apad=whole_dur={secs}[n];"
                f"[2:a]atrim=6.2:11.6,asetpts=PTS-STARTPTS,volume=1.35,adelay={delay_ms}|{delay_ms},apad=whole_dur={secs}[e];"
                f"[n][e]amix=inputs=2:normalize=0[a]",
                "-map", "0:v", "-map", "[a]", "-t", str(secs),
                "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=#070b11,fps={FPS},tpad=stop_mode=clone:stop_duration=30,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "17",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(out_mp4),
            ])
        elif n == 4:
            # Play real Apollo 11 x Apollo 8 two-voice duet right after "Listen."
            extra = VOICES_DIR / "apollo_duet.wav"
            delay_ms = int((vo_dur + 0.25) * 1000)
            run([
                "-i", str(src_mp4), "-i", str(vo_mp3), "-i", str(extra),
                "-filter_complex",
                f"[1:a]adelay=150|150,apad=whole_dur={secs}[n];"
                f"[2:a]atrim=0.0:11.8,asetpts=PTS-STARTPTS,volume=1.35,adelay={delay_ms}|{delay_ms},apad=whole_dur={secs}[e];"
                f"[n][e]amix=inputs=2:normalize=0[a]",
                "-map", "0:v", "-map", "[a]", "-t", str(secs),
                "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=#070b11,fps={FPS},tpad=stop_mode=clone:stop_duration=30,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "17",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(out_mp4),
            ])
        else:
            run([
                "-i", str(src_mp4), "-i", str(vo_mp3),
                "-filter_complex", f"[1:a]adelay=150|150,apad=whole_dur={secs}[a]",
                "-map", "0:v", "-map", "[a]", "-t", str(secs),
                "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=#070b11,fps={FPS},tpad=stop_mode=clone:stop_duration=30,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "17",
                "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
                str(out_mp4),
            ])

        clips.append(out_mp4)
        start_s = cursor + 0.12
        end_s = cursor + vo_dur + 0.2
        is_web = n in web_scenes
        style = "WebFooter" if is_web else "Slide"
        max_ch = 54 if is_web else 48
        for c_start, c_end, c_text in split_caption_cues(meta[key]["caption"], start_s, end_s, max_chars=max_ch):
            srt_lines.append(f"{srt_idx}\n{fmt_srt(c_start)} --> {fmt_srt(c_end)}\n{c_text}\n")
            ass_text = c_text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
            ass_events.append(f"Dialogue: 0,{fmt_ass(c_start)},{fmt_ass(c_end)},{style},,0,0,0,,{ass_text}")
            srt_idx += 1
        cursor += secs - XF
        print(f"Muxed scene {key}: {secs:.2f}s")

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
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        str(cat),
    ])

    total = dur(cat)
    bed = BUILD / "apple_pulse_bed.wav"
    make_apple_pulse_bed(total + 1.0, bed)

    # Write compact SRT (for YouTube CC) and dual-style ASS (Slide bottom-center, WebRight bottom-right)
    captions_dir = ROOT / "captions"
    captions_dir.mkdir(exist_ok=True)
    srt_out = captions_dir / "cryonote_demo.srt"
    srt_out.write_text("\n".join(srt_lines), encoding="utf-8")
    legacy_srt = ROOT / "cryonote_demo.srt"
    if legacy_srt.exists():
        legacy_srt.unlink()

    ass_out = BUILD / "cryonote_demo.ass"
    write_ass(ass_out, ass_events)
    ass_esc = str(ass_out).replace("\\", "\\\\").replace(":", "\\:").replace("'", "\\'")
    sub_filter = f"ass='{ass_esc}'"

    out_final = ROOT / "cryonote_demo.mp4"
    run([
        "-i", str(cat), "-i", str(bed),
        "-filter_complex",
        f"[1:a]atrim=0:{total},loudnorm=I=-21:LRA=8:TP=-2,afade=t=in:d=1.0,afade=t=out:st={max(0, total-2.4)}:d=2.4[m];"
        f"[0:a]asplit=2[v1][v2];"
        f"[m][v2]sidechaincompress=threshold=0.015:ratio=6:attack=45:release=900:makeup=1[md];"
        f"[v1][md]amix=inputs=2:weights=1 0.55:normalize=0,alimiter=limit=0.95[a];"
        f"[0:v]{sub_filter},fade=t=in:d=0.5,fade=t=out:st={max(0, total-0.9)}:d=0.9[v]",
        "-map", "[v]", "-map", "[a]",
        "-shortest", "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart", str(out_final),
    ])

    print(f"DONE: {out_final} ({dur(out_final):.2f}s) | captions: {srt_out} ({srt_idx - 1} cues)")


if __name__ == "__main__":
    main()
