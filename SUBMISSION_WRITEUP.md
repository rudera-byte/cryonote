# CryoNote — Optical Ice Record & Voice-Encoded Snowflake Physics

**Live AWS Deployment (`ap-southeast-2`):** https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/  
**GitHub Repository:** https://github.com/rudera-byte/cryonote  
**Demo Video (`≤ 3:00`):** `<INSERT_PUBLIC_OR_UNLISTED_YOUTUBE_URL>`

---

## 1. Idea & Impact (*Winter and the festive season*)

Holiday voice notes from loved ones get buried in chat threads, expire on cloud links, and disappear when servers shut down. **CryoNote** freezes a spoken greeting inside an unrepeatable **Optical Ice Record** snowflake `.PNG`—an image that literally *is* the playable audio file.

- **Real Physics, Not AI Slop:** Vocal loudness, consonant sharpness, pauses, and breath noise modulate a **Gravner–Griffeath (2008)** vapor-diffusion hexagonal PDE, growing a unique 6-fold crystal.
- **Real Audio Inside the Pixels:** Downsamples speech to **8 kHz mono** ($\mu$-law companded, $\mu=127$, **28.32 dB SNR**) and etches an 80-bit `"CRYO"` header + samples along a deterministic **outward square-spiral** over `is_ice` pixels inside a `1024×1024` lossless `.PNG` via Clean Refraction Mode (`R = v − Δ`, `G = v`, `B = v + Δ`).
- **Auto-Crop Capacity:** Tightly crops and scales the crystal to fill ~86% of the `1024×1024` frame so **100% of every built-in keepsake preset and ≤10s mic recording fits with zero truncation**.
- **Works Forever Offline:** Download `cryonote-record-*.png`, disconnect Wi-Fi, drag it onto the stage, and press Play—the voice decodes straight from the PNG pixels with zero database lookup.

---

## 2. Built on AWS (`ap-southeast-2`, 100% Scale-to-Zero)

- **Amazon API Gateway HTTP API (`CryoNoteHttpApi`):** Single HTTPS entry point with throttling (`Burst: 20`, `Rate: 10`) serving the static bundle and `/api/*`.
- **AWS Lambda (`CryoNoteSolverWorker`, `CryoNoteNarrator`, `CryoNoteApiHandler`):**
  - `CryoNoteSolverWorker` bundles a **statically compiled C++17 `cryo_solver`** (zero external dependencies) running Gravner–Griffeath simulations in `57–474 ms`.
  - `CryoNoteApiHandler` serves static assets, validates PNG magic bytes (`\x89PNG\r\n\x1a\n`), enforces CSP sandbox + attachment headers on SVG downloads, and checks `os.path.commonpath` for path-traversal safety.
- **AWS Step Functions (`CryoNoteSkyMatch`, `Map` `MaxConcurrency: 8`):** Fans out 8 winter cloud-deck soundings (Open-Meteo live humidity/temperature data + climatology) across parallel C++17 Lambda workers with automatic `Retry` policies, completing in **~1.0–1.9s**.
- **Amazon DynamoDB (`CryoNoteCrystals`) & Amazon S3 (`CryoNoteBucket`):** Stores provenance records (`PITR` enabled) and **only `crystal.png`** + `ornament.svg` + `provenance.json` (zero `.wav`/`.mp3`/`.webm` audio files uploaded!). Opening a shared `#crystal=<id>` link fetches `crystal.png` directly from S3 and decodes the voice in the browser.
- **Amazon Bedrock (`Converse`, `apac.amazon.nova-lite-v1:0`):** Scoped IAM policy (`foundation-model/amazon.nova-*` & `inference-profile/*amazon.nova-*`) authors a grounded 3-sentence "Cloud Biography" from the exact PDE phase transitions. *(Honest disclosure: on accounts where Bedrock model access is gated pending AWS verification, `CryoNoteNarrator` logs the `ClientError` and falls back cleanly to a deterministic physics narrator, explicitly reporting `narrative_source: "deterministic_physics"`.)*
- **Amazon Polly Neural (`ap-southeast-2`):** Used offline to synthesize the demo video narration (`Danielle`, with developer-accurate SSML pronunciations). Built-in app presets are real **NASA Public Domain** recordings (`Apollo 8: Christmas Eve (1968)`, `Apollo 11: One Small Step (1969)`, and the `Apollo 11 × Apollo 8` two-voice duet).

---

## 3. Design & Usability

- **60 FPS WebGL2 Macro-Glass CryoStage:** Custom GLSL fragment shader renders odd-r hex interpolation, Sobel/Laplacian dark internal refractive ribs, crisp white specular edges, and macro frost-droplet bokeh on a HiDPI-scaled HUD canvas.
- **Interactive WebGL2 3D Orbit Viewer (Default View) & Exports:** Opens directly into a symmetric, radially tapered snow-glass **3D Orbit** ornament with smooth sine-wave camera motion, 3D birth-time growth, a `vBirth`-locked audio scan ring, and verified outward CCW normals (`signedVol > 0`). Toggle `3D Orbit | 2D Glass` (or press `3`) without interrupting playback, and export watertight **`.STL`** (`~23 ms` for `224×224`) and laser-cut **`.SVG`**.
- **Dual-Voice Duet:** Record Voice A (cyan inner core) and Voice B (amber outer halo) sequentially to fuse two voices into one crystal.
- **Zero-Alert Toast UX & XSS Hygiene:** All dynamic text is HTML-escaped, non-blocking toasts replace `alert()`, and keyboard shortcuts (`Space`, `R`, `3`) make judging effortless.

---

## 4. Execution & Automated Testing

```bash
cd cryonote
make test    # C++ NaN/symmetry tests, API/PNG contract, template safety, STL signedVol > 0, Optical Ice SNR
make local   # Local C++ API (:8787) + Vite dev server (:5173) — zero AWS account required
```

---

## 5. Credits & AI Coding Tools Disclosure (Winter Hacks Rule)

- **AI Coding Tool:** Built with **Antigravity** (Google DeepMind) for architecture planning, C++/TypeScript implementation, AWS CloudFormation authoring, security/UX audits, and automated testing.
- **Third-Party Credits:** Gravner & Griffeath (2008) *Physica D* snow crystal lattice model, **Open-Meteo** live weather API, **NASA Public Domain** audio recordings (`Apollo 8`, `Apollo 11`) via Wikimedia Commons, and **Amazon Polly Neural** (`Danielle`) for demo video narration.
