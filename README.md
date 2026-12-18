# CryoNote — Voice-Encoded Snowflake Physics & Playable Ornaments

**Built for:** Winter Hacks (WeMakeDevs Bharat Builds Tour, Event 03 — Dec 17–20, 2026)  
**Live AWS Deployment (`ap-southeast-2`):** https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/

---

## What CryoNote Does

Real snowflakes are physical tape recorders: as an ice crystal falls through a winter cloud, changing temperature and humidity carve distinct facets and side-branches into its six arms. **CryoNote** replaces fake generative art with a real **Gravner–Griffeath (2008)** vapor-diffusion hexagonal cellular automaton, growing an unrepeatable snowflake sculpted by a spoken holiday greeting:

1. **Voice-to-Physics Mapping:** Captures a ≤10s greeting (live microphone, audio upload, or 1-click festive presets) and extracts 48 acoustic frames (`energy`, `sharpness`, `warmth`, `pause`, `pitch_drop`, `hiss`) that modulate supersaturation ($\rho$), attachment ($\beta$), freezing ($\kappa$), melting ($\mu$), and symmetry-breaking noise ($\sigma$) as the crystal grows.
2. **Dual-Voice Interference Crystals:** Two people in different cities record one phrase each—Voice A sculpts the cyan inner core and Voice B sculpts the amber outer halo.
3. **Polar Laser & Crystal Chime Playback:** A rotating radial laser sweeps across the crystal's **Polar Energy Oscilloscope** ring while playing the matched audio track and real-time Web Audio crystal harmonics modulated by the frozen contour `r(θ)`.
4. **2D / 3D Ornament Relief Preview & Export:** Toggle between the subpixel-accurate **2D Cryomicrograph** (with syllable callout ticks) and a tilted isometric **3D Ornament Relief** preview before exporting watertight 2.5D binary **`.STL`** (with 2-cell morphological dilation clamp + hanging eyelet) and laser-cut **`.SVG`**.
5. **AWS Inverse Sky Matching & Live DynamoDB Archive:** Fans out 8 December atmospheric soundings in parallel via **AWS Step Functions `Map` + C++ Lambda workers**, displays full **AWS Execution Provenance** (Step Functions ARN, DynamoDB ID, S3 key, Lambda Request ID), and populates a **Live DynamoDB Crystal Archive** for 1-click reloading.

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

## AI Coding Tools Disclosure (Winter Hacks Requirement)

- Built with **Antigravity** (Google DeepMind) for architecture planning, C++/TypeScript implementation, AWS CloudFormation authoring, automated testing, and live browser QA.
