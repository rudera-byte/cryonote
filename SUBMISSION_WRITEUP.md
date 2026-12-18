# CryoNote — Voice-Encoded Snowflake Physics & Playable Ornaments

> **Live AWS Deployment (`ap-southeast-2`):** https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/  
> **Local / Offline Mode (Zero AWS Account Required):** `cd cryonote && make test && make local`

---

## 1. Idea & Impact

Every real snowflake is a physical tape recorder of the winter cloud it fell through: shifting temperature and humidity carve unique facets and dendritic side-branches into its six arms as it falls. **CryoNote** turns that physics into a tactile, shareable seasonal artifact—replacing generic AI images or random SVGs with a real **Gravner–Griffeath (2008)** hexagonal vapor-diffusion cellular automaton sculpted by a spoken holiday greeting.

- **Who it is for:** Friends, families, and long-distance loved ones sending holiday greetings, plus makers and educators who want a physical, playable keepsake rather than a disposable message.
- **What makes it uniquely seasonal and shareable:**
  - **Voice-to-Physics Crystal Growth:** A ≤10s spoken greeting (live microphone, audio upload, or 1-click festive presets) is analyzed into 48 acoustic frames (`energy`, `sharpness`, `warmth`, `pause`, `pitch_drop`, `hiss`) that modulate supersaturation ($\rho$), attachment ($\beta$), freezing ($\kappa$), melting ($\mu$), and symmetry-breaking noise ($\sigma$) step-by-step as the crystal grows.
  - **Dual-Voice Interference Crystals:** Two people in different cities record one line each—Voice A sculpts the cyan inner hexagonal core and Voice B sculpts the amber outer halo.
  - **Playable Light & Sound:** A rotating radial laser sweeps across the crystal's **Polar Energy Oscilloscope** ring, playing back the matched audio alongside real-time Web Audio crystal harmonics driven by the frozen contour `r(θ)`.
  - **Physical Keepsakes:** Export watertight 2.5D binary **`.STL`** ornaments (with a 2-cell morphological dilation clamp and integrated hanging eyelet for 3D printing), laser-cut **`.SVG`** files, or permanent share links.

---

## 2. Built on AWS

CryoNote runs **100% serverless and scale-to-zero** in **`ap-southeast-2`** (`aws/template.yaml`):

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
   │                               │     └──► 8× CryoNoteSolverWorker (Python 3.12 + static C++17 cryo_solver)
   │                               └──► CryoNoteNarrator
   │                                     ├── Amazon Bedrock (Converse: apac.amazon.nova-lite-v1:0) + deterministic physics fallback
   │                                     ├── Amazon DynamoDB (CryoNoteCrystals)
   │                                     └── Amazon S3 (CryoNoteBucket: crystals/{id}/provenance.json)
   └──► POST /api/share & GET /api/gallery ──► Amazon DynamoDB (CryoNoteCrystals) + Amazon S3 (ornament.svg)
```

- **Amazon API Gateway HTTP API (`CryoNoteHttpApi`):** Serves as the single same-origin HTTPS entrypoint (`https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/`).
- **AWS Lambda + Static C++17 Solver:**
  - `CryoNoteApiHandler` serves the compiled Vite frontend and handles `/api/health`, `/api/sky-match`, `/api/share`, `/api/gallery`, and `/crystals/{id}/ornament.svg`.
  - `CryoNoteSolverWorker` wraps a statically compiled C++17 `cryo_solver` binary inside Python 3.12 to evaluate full Gravner–Griffeath grids at native speed.
  - `CryoNoteNarrator` ranks the parallel sweep results, authors the Cloud Biography, and writes provenance.
- **AWS Step Functions (`CryoNoteSkyMatch`):** Uses a `Map` state (`MaxConcurrency: 8`) to fan out **8 December atmospheric soundings** (Shimla, Gulmarg, Sapporo, Tromso, Leh, Spiti, Reykjavik, Banff) across 8 parallel `CryoNoteSolverWorker` invocations, matching the voice-sculpted crystal against real winter regimes.
- **Amazon DynamoDB (`CryoNoteCrystals`):** On-demand (`PAY_PER_REQUEST`) table persisting crystal metadata, matched sounding, Cloud Biography, and share records for the **Live DynamoDB Gallery** and 1-click crystal reloading.
- **Amazon S3 (`CryoNoteBucket`):** Stores immutable simulation provenance (`crystals/{id}/provenance.json`) and shared laser-cut `ornament.svg` artifacts.
- **Amazon Bedrock (`Converse` API) with Deterministic Physics Fallback:** `CryoNoteNarrator` calls `apac.amazon.nova-lite-v1:0` grounded strictly in the simulation's frozen cell count, branching index, D6 symmetry score, and phase log—automatically falling back to a deterministic physics-grounded biography generator if Bedrock is unavailable or throttled so the pipeline never fails.

---

## 3. Design & Usability

CryoNote is designed as an **Optical Cryomicroscopy Lab** that anyone can pick up in seconds with zero setup:

- **Zero-Friction Entry:** Click any festive preset (e.g., *"Happy New Year, Ma"*), use a live microphone, or upload an audio clip to watch the hexagonal crystal bloom in real time on a subpixel-accurate **2D Cryomicrograph** with syllable callout ticks.
- **Polar Laser & Crystal Chime:** One click on **▶ Polar Laser Sweep** rotates a radial laser beam 360° around the crystal's **Polar Energy Oscilloscope** ring while synchronizing voice playback and Web Audio crystal harmonics.
- **2D / 3D Ornament Relief Preview:** Toggle directly on the main stage between the 2D Cryomicrograph and a tilted isometric **3D Ornament Relief** preview before downloading `.STL` or `.SVG`.
- **Transparent AWS Provenance & Live Gallery:** Switching to the **AWS Sky** tab runs the live Step Functions sweep, surfaces the 8-sounding comparison table, Cloud Biography, and an **AWS Execution Provenance** card (Step Functions execution ARN, DynamoDB crystal ID, S3 provenance key, and Lambda Request ID), while the **Live DynamoDB Gallery** lets visitors reload any published or Dual-Voice crystal in one click.

---

## 4. Execution

- **Real Physics, End-to-End:** Both the browser Web Worker (for interactive real-time growth) and the C++17 `cryo_solver` on AWS Lambda implement the Gravner–Griffeath (2008) vapor-diffusion model with deterministic crystal hashing and phase logging.
- **Manufacturing-Ready Exports:** The `.STL` exporter generates a watertight 2.5D binary mesh with a 2-cell morphological dilation clamp (preventing fragile thin necks during 3D printing) and an integrated hanging eyelet; the `.SVG` exporter outputs clean laser-cut paths.
- **Dual-Mode Parity & Automated Tests:** Everything running on `https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/` also runs completely offline via `make local` (`local_server.py` + Vite dev server) and is verified by `make test` (C++ solver physics + API contract tests in Python `unittest` and Node `.STL`/`.SVG` export tests in `tests/test_export.mjs`).

---

## 5. Demo Video

- **YouTube Demo (`< 3:00`, target 2:40):** `<INSERT_PUBLIC_OR_UNLISTED_YOUTUBE_URL>`
- **What the demo shows:**
  1. Live crystal growth on `https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/` from a spoken greeting preset.
  2. **Polar Laser & Crystal Chime** playback on the **Polar Energy Oscilloscope** ring with syllable callout ticks.
  3. **Dual-Voice Interference** crystal (*Delhi × London*) loaded from the **Live DynamoDB Gallery**, showing the cyan inner core and amber outer halo.
  4. **AWS Sky Match** executing **AWS Step Functions `Map`** across 8 C++ Lambda workers (`RUNNING` → `SUCCEEDED`), displaying the **Cloud Biography**, **AWS Execution Provenance**, and DynamoDB/S3 persistence.
  5. **2D / 3D Ornament Relief** toggle, watertight **`.STL`** & laser-cut **`.SVG`** export, and permanent DynamoDB share link.
  6. Local verification with `make test` and `make local`.

---

## AI Coding Tools Disclosure

In accordance with Winter Hacks rules, the following AI coding tool was used during the Dec 17–20, 2026 event:

- **Antigravity (Google DeepMind):** Used for architecture planning, C++17 / Python / TypeScript implementation, AWS CloudFormation (`aws/template.yaml`) authoring, automated test development, and live browser QA.
