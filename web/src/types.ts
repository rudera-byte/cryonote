export interface VoiceFrame {
  energy: number;      // 0..1 -> drives rho (ambient vapor density)
  sharpness: number;   // 0..1 -> drives beta (attachment threshold)
  warmth: number;      // 0..1 -> drives kappa (direct freezing fraction)
  pause: number;       // 0..1 -> drives mu (melting/stripping)
  pitch_drop: number;  // 0..1 -> drives alpha (knife-edge instability)
  hiss: number;        // 0..1 -> drives sigma (symmetry breaking)
}

export interface SyllableMarker {
  label: string;
  progress: number; // 0..1 along the simulation
  voice: 'A' | 'B';
}

export interface VoiceProfile {
  id: string;
  title: string;
  subtitle: string;
  dualVoice: boolean;
  splitRatio: number; // 0..1 where Voice A transitions to Voice B
  durationSec: number;
  frames: VoiceFrame[];
  syllables: SyllableMarker[];
  audioPath?: string;
  pcm?: Float32Array;
  sampleRate?: number;
}

export interface SimParams {
  gridSize: number;
  steps: number;
  rho: number;
  beta: number;
  alpha: number;
  theta: number;
  kappa: number;
  mu: number;
  gamma: number;
  sigma: number;
}

export interface CrystalMetrics {
  frozenCount: number;
  radiusRatio: number;
  branchingIndex: number;
  symmetryScore: number;
  morphologyClass: string;
  step: number;
  totalSteps: number;
  done: boolean;
  crystalHash: string;
}

export interface CrystalGridSnapshot {
  gridSize: number;
  mask: Uint8Array;
  heightfield: Float32Array;
  origin: Uint8Array; // 1 = Voice A (core), 2 = Voice B (outer halo)
  birth: Uint8Array;  // 0 = vapor, 1..255 = normalized attachment step
  metrics: CrystalMetrics;
}

export interface SkyMatchCandidate {
  regime_name: string;
  location: string;
  temp_c: number;
  morphology_class: string;
  branching_index: number;
  radius_ratio: number;
  symmetry_score: number;
  score: number;
  elapsed_ms: number;
  aws_request_id?: string;
}

export interface SkyMatchResult {
  execution_id: string;
  execution_arn?: string;
  state_machine_arn?: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  crystal_id?: string;
  crystal_hash?: string;
  s3_key?: string;
  matched_sounding?: SkyMatchCandidate;
  candidates?: SkyMatchCandidate[];
  cloud_biography?: string;
  narrative_source?: 'bedrock' | 'deterministic_physics';
  bedrock_model?: string;
  weather_source?: string;
  total_elapsed_ms?: number;
  error?: string;
}

export interface GalleryItem {
  crystal_id: string;
  title: string;
  crystal_hash: string;
  morphology_class: string;
  branching_index?: string;
  created_at?: string;
  dual_voice?: boolean;
}
