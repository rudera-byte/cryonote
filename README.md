# CryoNote — Voice-Encoded Snowflake Physics & Playable Ornaments

**Built for:** Winter Hacks (WeMakeDevs Bharat Builds Tour, Event 03 — Dec 17–20, 2026)  
**Live AWS Deployment (`ap-southeast-2`):** https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/

---

## What CryoNote Does

**CryoNote** freezes a loved one's spoken greeting into an unrepeatable **Optical Ice Record** snowflake `.PNG` that plays back forever directly from the ice pixels—no servers, no expiring links, no separate audio file:

1. **Voice-to-Physics Macro Growth:** Real spoken keepsakes (live microphone, audio upload, or 3 iconic NASA Public Domain recordings) drive a **Gravner–Griffeath (2008)** vapor-diffusion hexagonal PDE (`rho`, `beta`, `kappa`, `mu`, `sigma`), growing a unique 6-fold macro-glass snowflake rendered at 60 FPS in WebGL2.
2. **Optical Ice Record (Real Audio Etched in PNG Pixels):** Downsamples the voice to **8 kHz mono** ($\mu$-law companded, $\mu=127$, ~28.3 dB SNR) and etches an 80-bit `"CRYO"` header + speech samples along a deterministic **outward square-spiral** of `is_ice` pixels inside a `1024×1024` lossless `.PNG` via Clean Refraction Mode (`R = v - Δ`, `G = v`, `B = v + Δ`). Auto-crops and scales the crystal to fill ~86% of the PNG so 100% of every preset and ≤10s mic recording fits with zero truncation.
3. **100% Offline Drag-and-Drop Playback:** Dropping any `cryonote-record-*.png` onto the stage—or opening a shared `#crystal=<id>` link, which fetches **only `crystal.png`** from S3 with zero `.wav`/`.mp3`/`.webm` files—decodes the real voice straight out of the PNG pixels while animating the outward spiral scanner.
4. **Dual-Voice Interference & 3D Orbit Relief:** Two voices fuse into one crystal (cyan inner core + amber outer halo — e.g. the built-in **Apollo 11 × Apollo 8** duet), rendered by default in a 60 FPS WebGL2 **3D Orbit** viewer with symmetric double-sided sculpted snow-glass relief, sine-wave camera motion, 3D growth, and a `vBirth`-locked audio scan ring. Export watertight **`.STL`** and laser-cut **`.SVG`** ornaments.
5. **AWS Inverse Sky Matching:** Fans out 8 live winter atmospheric soundings (Open-Meteo + December climatology) in parallel via **AWS Step Functions `Map` + C++ Lambda workers**, logs provenance in **DynamoDB + S3**, and authors a grounded **Cloud Biography** via **Amazon Bedrock** (with deterministic physics fallback).

---

## AWS Architecture (`ap-southeast-2`, 100% Scale-to-Zero)

```text
Browser (Optical Cryomicroscopy Lab + Web Worker)
   │ HTTPS (same-origin)
   ▼
Amazon API Gateway HTTP API (CryoNoteHttpApi)
   │
   ▼
AWS Lambda (CryoNoteApiHandler) ──► Serves static Vite bundle + /api/*
   ├──► POST /api/sky-match ──► AWS Step Functions (CryoNoteSkyMatch)
   │                               ├── Map (MaxConcurrency: 8)
   │                               │     └──► 8× CryoNoteSolverWorker (Python + static C++17 cryo_solver)
   │                               └──► CryoNoteNarrator
   │                                     ├── Amazon Bedrock (Converse) / Physics Fallback
   │                                     ├── Amazon DynamoDB (CryoNoteCrystals)
   │                                     └── Amazon S3 (crystals/{id}/provenance.json)
   └──► POST /api/share ──► DynamoDB + S3 (ornament.svg)
```

---

## Run Locally (Zero AWS Account Required)

```bash
cd cryonote
make test    # Compile C++ solver & run physics + API contract tests
make local   # Start local C++ API server (:8787) + Vite dev server (:5173)
```

---

## AI Coding Tools Disclosure & Credits (Winter Hacks Requirement)

- Built with **Antigravity** (Google DeepMind) for architecture planning, C++/TypeScript implementation, AWS CloudFormation authoring, automated testing, and live browser QA.
- Credits: Gravner & Griffeath (2008) *Physica D* snow crystal model, **Open-Meteo** live weather API, **NASA Public Domain** audio recordings (`Apollo 8: Christmas Eve (1968)`, `Apollo 11: One Small Step (1969)`, `Apollo 11 × Apollo 8` duet via Wikimedia Commons), and **Amazon Polly Neural** (`Danielle`) for the demo video narration.
