#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

namespace {

// Self-contained SHA-256 for deterministic crystal provenance hashing.
struct Sha256 {
    uint32_t state[8];
    uint64_t bitlen = 0;
    uint8_t data[64];
    size_t datalen = 0;

    static constexpr uint32_t K[64] = {
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    };

    static inline uint32_t rotr(uint32_t x, uint32_t n) { return (x >> n) | (x << (32 - n)); }

    void transform() {
        uint32_t m[64];
        for (int i = 0, j = 0; i < 16; ++i, j += 4)
            m[i] = (uint32_t(data[j]) << 24) | (uint32_t(data[j + 1]) << 16) | (uint32_t(data[j + 2]) << 8) | uint32_t(data[j + 3]);
        for (int i = 16; i < 64; ++i) {
            uint32_t s0 = rotr(m[i - 15], 7) ^ rotr(m[i - 15], 18) ^ (m[i - 15] >> 3);
            uint32_t s1 = rotr(m[i - 2], 17) ^ rotr(m[i - 2], 19) ^ (m[i - 2] >> 10);
            m[i] = m[i - 16] + s0 + m[i - 7] + s1;
        }
        uint32_t a = state[0], b = state[1], c = state[2], d = state[3];
        uint32_t e = state[4], f = state[5], g = state[6], h = state[7];
        for (int i = 0; i < 64; ++i) {
            uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            uint32_t ch = (e & f) ^ ((~e) & g);
            uint32_t temp1 = h + S1 + ch + K[i] + m[i];
            uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            uint32_t temp2 = S0 + maj;
            h = g; g = f; f = e; e = d + temp1;
            d = c; c = b; b = a; a = temp1 + temp2;
        }
        state[0] += a; state[1] += b; state[2] += c; state[3] += d;
        state[4] += e; state[5] += f; state[6] += g; state[7] += h;
    }

    Sha256() {
        state[0] = 0x6a09e667; state[1] = 0xbb67ae85; state[2] = 0x3c6ef372; state[3] = 0xa54ff53a;
        state[4] = 0x510e527f; state[5] = 0x9b05688c; state[6] = 0x1f83d9ab; state[7] = 0x5be0cd19;
    }

    void update(const uint8_t* in, size_t len) {
        for (size_t i = 0; i < len; ++i) {
            data[datalen++] = in[i];
            if (datalen == 64) {
                transform();
                bitlen += 512;
                datalen = 0;
            }
        }
    }

    std::string final_hex() {
        size_t i = datalen;
        if (datalen < 56) {
            data[i++] = 0x80;
            while (i < 56) data[i++] = 0x00;
        } else {
            data[i++] = 0x80;
            while (i < 64) data[i++] = 0x00;
            transform();
            std::memset(data, 0, 56);
        }
        bitlen += datalen * 8;
        for (int j = 0; j < 8; ++j) data[63 - j] = uint8_t((bitlen >> (j * 8)) & 0xff);
        transform();
        std::ostringstream oss;
        for (int j = 0; j < 8; ++j)
            oss << std::hex << std::setw(8) << std::setfill('0') << state[j];
        return oss.str();
    }
};

struct VoiceFrame {
    float energy = 0.5f;
    float sharpness = 0.5f;
    float warmth = 0.5f;
    float pause = 0.0f;
    float pitch_drop = 0.0f;
    float hiss = 0.05f;
};

struct SimParams {
    int grid_size = 256;
    int steps = 2000;
    float rho = 0.52f;
    float beta = 1.65f;
    float alpha = 0.14f;
    float theta = 0.025f;
    float kappa = 0.015f;
    float mu = 0.055f;
    float gamma = 0.0001f;
    float sigma = 0.00003f;
    bool emit_grid = false;
    std::vector<VoiceFrame> voice_curve;
};

// Lightweight helpers to extract numeric fields and voice_curve objects from JSON.
double extract_number(const std::string& s, const std::string& key, double fallback) {
    std::string pat = "\"" + key + "\"";
    size_t pos = s.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = s.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < s.size() && (s[pos] == ' ' || s[pos] == '\t' || s[pos] == '\n' || s[pos] == '\r')) ++pos;
    char* endptr = nullptr;
    double val = std::strtod(s.c_str() + pos, &endptr);
    if (endptr == s.c_str() + pos || !std::isfinite(val)) return fallback;
    return val;
}

bool extract_bool(const std::string& s, const std::string& key, bool fallback) {
    std::string pat = "\"" + key + "\"";
    size_t pos = s.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = s.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    ++pos;
    while (pos < s.size() && (s[pos] == ' ' || s[pos] == '\t' || s[pos] == '\n' || s[pos] == '\r')) ++pos;
    if (s.compare(pos, 4, "true") == 0) return true;
    if (s.compare(pos, 5, "false") == 0) return false;
    return fallback;
}

std::vector<VoiceFrame> extract_voice_curve(const std::string& s) {
    std::vector<VoiceFrame> out;
    size_t pos = s.find("\"voice_curve\"");
    if (pos == std::string::npos) return out;
    size_t arr_start = s.find('[', pos);
    if (arr_start == std::string::npos) return out;
    size_t arr_end = s.find(']', arr_start);
    if (arr_end == std::string::npos) return out;
    size_t cur = arr_start + 1;
    while (cur < arr_end) {
        size_t obj_start = s.find('{', cur);
        if (obj_start == std::string::npos || obj_start >= arr_end) break;
        size_t obj_end = s.find('}', obj_start);
        if (obj_end == std::string::npos || obj_end > arr_end) break;
        std::string obj = s.substr(obj_start, obj_end - obj_start + 1);
        VoiceFrame vf;
        vf.energy = float(extract_number(obj, "energy", 0.5));
        vf.sharpness = float(extract_number(obj, "sharpness", 0.5));
        vf.warmth = float(extract_number(obj, "warmth", 0.5));
        vf.pause = float(extract_number(obj, "pause", 0.0));
        vf.pitch_drop = float(extract_number(obj, "pitch_drop", 0.0));
        vf.hiss = float(extract_number(obj, "hiss", 0.05));
        out.push_back(vf);
        cur = obj_end + 1;
    }
    return out;
}

SimParams parse_input(const std::string& json_str) {
    SimParams p;
    p.grid_size = std::clamp(int(extract_number(json_str, "grid_size", 256)), 64, 512);
    p.steps = std::clamp(int(extract_number(json_str, "steps", 2000)), 100, 15000);
    p.rho = std::clamp(float(extract_number(json_str, "rho", 0.52)), 0.30f, 0.80f);
    p.beta = std::clamp(float(extract_number(json_str, "beta", 1.65)), 0.80f, 3.00f);
    p.alpha = std::clamp(float(extract_number(json_str, "alpha", 0.14)), 0.02f, 0.60f);
    p.theta = std::clamp(float(extract_number(json_str, "theta", 0.025)), 0.005f, 0.20f);
    p.kappa = std::clamp(float(extract_number(json_str, "kappa", 0.015)), 0.001f, 0.20f);
    p.mu = std::clamp(float(extract_number(json_str, "mu", 0.055)), 0.005f, 0.30f);
    p.gamma = std::clamp(float(extract_number(json_str, "gamma", 0.0001)), 0.0f, 0.01f);
    p.sigma = std::clamp(float(extract_number(json_str, "sigma", 0.00003)), 0.0f, 0.001f);
    p.emit_grid = extract_bool(json_str, "emit_grid", false);
    p.voice_curve = extract_voice_curve(json_str);
    return p;
}

inline void hex_neighbors(int r, int c, int N, std::array<int, 6>& nb) {
    if ((r & 1) == 0) {
        nb[0] = r * N + (c - 1);
        nb[1] = r * N + (c + 1);
        nb[2] = (r - 1) * N + (c - 1);
        nb[3] = (r - 1) * N + c;
        nb[4] = (r + 1) * N + (c - 1);
        nb[5] = (r + 1) * N + c;
    } else {
        nb[0] = r * N + (c - 1);
        nb[1] = r * N + (c + 1);
        nb[2] = (r - 1) * N + c;
        nb[3] = (r - 1) * N + (c + 1);
        nb[4] = (r + 1) * N + c;
        nb[5] = (r + 1) * N + (c + 1);
    }
}

VoiceFrame sample_voice(const std::vector<VoiceFrame>& curve, float progress) {
    if (curve.empty()) return VoiceFrame{};
    if (curve.size() == 1) return curve[0];
    float pos = std::clamp(progress, 0.0f, 1.0f) * float(curve.size() - 1);
    size_t i0 = size_t(pos);
    size_t i1 = std::min(i0 + 1, curve.size() - 1);
    float t = pos - float(i0);
    auto lerp = [t](float a, float b) { return a + (b - a) * t; };
    VoiceFrame out;
    out.energy = lerp(curve[i0].energy, curve[i1].energy);
    out.sharpness = lerp(curve[i0].sharpness, curve[i1].sharpness);
    out.warmth = lerp(curve[i0].warmth, curve[i1].warmth);
    out.pause = lerp(curve[i0].pause, curve[i1].pause);
    out.pitch_drop = lerp(curve[i0].pitch_drop, curve[i1].pitch_drop);
    out.hiss = lerp(curve[i0].hiss, curve[i1].hiss);
    return out;
}

std::string classify_morphology(float branching_index, float radius_ratio, float mean_rho, float mean_beta) {
    if (branching_index < 20.0f && mean_beta > 2.0f) return "Faceted Plate";
    if (branching_index < 32.0f && mean_rho < 0.48f) return "Sectored Plate";
    if (branching_index < 48.0f) return "Stellar Plate";
    if (radius_ratio > 0.55f && branching_index >= 62.0f) return "Fernlike Stellar Dendrite";
    return "Radiating Dendrite";
}

}  // namespace

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::ostringstream input_buf;
    input_buf << std::cin.rdbuf();
    SimParams p = parse_input(input_buf.str());

    auto t0 = std::chrono::steady_clock::now();

    const int N = p.grid_size;
    const int total = N * N;
    const int mid = N / 2;

    std::vector<uint8_t> a(total, 0);
    std::vector<float> d(total, p.rho);
    std::vector<float> d_next(total, p.rho);
    std::vector<float> b(total, 0.0f);
    std::vector<float> c(total, 0.0f);

    const int seed = mid * N + mid;
    a[seed] = 1;
    c[seed] = 1.0f;
    d[seed] = 0.0f;
    d_next[seed] = 0.0f;

    int min_r = mid, max_r = mid, min_c = mid, max_c = mid;
    uint32_t rng = 0x9e3779b9u;
    auto next_rand_bit = [&rng]() -> uint32_t {
        rng ^= rng << 13;
        rng ^= rng >> 17;
        rng ^= rng << 5;
        return rng & 1u;
    };

    struct PhaseEntry {
        int pct;
        int step;
        int frozen;
        float radius_ratio;
        float rho_eff;
        float beta_eff;
        std::string phase;
    };
    std::vector<PhaseEntry> phase_log;
    int next_checkpoint = 20;

    int frozen_count = 1;
    int actual_steps = 0;
    float rho_sum = 0.0f;
    float beta_sum = 0.0f;
    std::vector<int> attach_list;
    attach_list.reserve(1024);

    const int max_half = mid - 4;
    const int pad = 34;

    for (int step = 1; step <= p.steps; ++step) {
        float progress = float(step) / float(p.steps);
        VoiceFrame vf = sample_voice(p.voice_curve, progress);

        float rho_t = std::clamp(p.rho + (vf.energy - 0.5f) * 0.22f - vf.pause * 0.12f, 0.34f, 0.74f);
        float beta_t = std::clamp(p.beta - (vf.sharpness - 0.5f) * 0.65f, 1.05f, 2.70f);
        float kappa_t = std::clamp(p.kappa + (vf.warmth - 0.5f) * 0.025f, 0.002f, 0.09f);
        float mu_t = std::clamp(p.mu + vf.pause * 0.06f, 0.008f, 0.16f);
        float alpha_t = std::clamp(p.alpha - vf.pitch_drop * 0.06f, 0.04f, 0.40f);
        float sigma_t = std::clamp(p.sigma * (0.5f + vf.hiss * 2.0f), 0.0f, 0.0002f);

        rho_sum += rho_t;
        beta_sum += beta_t;
        ++actual_steps;

        const int r0 = std::max(1, min_r - pad);
        const int r1 = std::min(N - 2, max_r + pad);
        const int c0 = std::max(1, min_c - pad);
        const int c1 = std::min(N - 2, max_c + pad);

        // Maintain ambient vapor boundary just outside the active box.
        if (r0 > 1) {
            for (int cc = c0; cc <= c1; ++cc) d[(r0 - 1) * N + cc] = rho_t;
        }
        if (r1 < N - 2) {
            for (int cc = c0; cc <= c1; ++cc) d[(r1 + 1) * N + cc] = rho_t;
        }
        if (c0 > 1) {
            for (int rr = r0; rr <= r1; ++rr) d[rr * N + (c0 - 1)] = rho_t;
        }
        if (c1 < N - 2) {
            for (int rr = r0; rr <= r1; ++rr) d[rr * N + (c1 + 1)] = rho_t;
        }

        // 1. Diffusion (with reflective boundary at frozen neighbors).
        std::array<int, 6> nb;
        for (int r = r0; r <= r1; ++r) {
            const int row_off = r * N;
            for (int col = c0; col <= c1; ++col) {
                const int idx = row_off + col;
                if (a[idx]) {
                    d_next[idx] = 0.0f;
                    continue;
                }
                hex_neighbors(r, col, N, nb);
                const float dx = d[idx];
                float sum = dx;
                for (int k = 0; k < 6; ++k) {
                    const int nidx = nb[k];
                    sum += a[nidx] ? dx : d[nidx];
                }
                d_next[idx] = sum * (1.0f / 7.0f);
            }
        }

        // 2 & 3. Freezing & Attachment checks inside crystal bounding box (+2).
        const int br0 = std::max(1, min_r - 2);
        const int br1 = std::min(N - 2, max_r + 2);
        const int bc0 = std::max(1, min_c - 2);
        const int bc1 = std::min(N - 2, max_c + 2);

        attach_list.clear();
        for (int r = br0; r <= br1; ++r) {
            const int row_off = r * N;
            for (int col = bc0; col <= bc1; ++col) {
                const int idx = row_off + col;
                if (a[idx]) continue;

                hex_neighbors(r, col, N, nb);
                int n_frozen = 0;
                float nb_d_sum = 0.0f;
                for (int k = 0; k < 6; ++k) {
                    const int nidx = nb[k];
                    if (a[nidx]) {
                        ++n_frozen;
                    } else {
                        nb_d_sum += d_next[nidx];
                    }
                }
                if (n_frozen == 0) continue;

                // Freezing sub-step
                const float dv = d_next[idx];
                b[idx] += (1.0f - kappa_t) * dv;
                c[idx] += kappa_t * dv;
                d_next[idx] = 0.0f;

                // Attachment condition (GG2008)
                bool do_attach = false;
                if (n_frozen == 1 || n_frozen == 2) {
                    do_attach = (b[idx] >= beta_t);
                } else if (n_frozen == 3) {
                    do_attach = (b[idx] >= 1.0f) || (nb_d_sum < p.theta && b[idx] >= alpha_t);
                } else {
                    do_attach = true;
                }

                if (do_attach) {
                    attach_list.push_back(idx);
                } else {
                    // 4. Melting sub-step for remaining boundary cells
                    d_next[idx] += mu_t * b[idx] + p.gamma * c[idx];
                    b[idx] *= (1.0f - mu_t);
                    c[idx] *= (1.0f - p.gamma);
                }
            }
        }

        // Apply synchronous attachments and expand active bounding box.
        for (int idx : attach_list) {
            a[idx] = 1;
            c[idx] += b[idx];
            b[idx] = 0.0f;
            ++frozen_count;
            const int r = idx / N;
            const int col = idx % N;
            if (r < min_r) min_r = r;
            if (r > max_r) max_r = r;
            if (col < min_c) min_c = col;
            if (col > max_c) max_c = col;
        }

        // 5. Optional stochastic noise
        if (sigma_t > 0.0f) {
            for (int r = r0; r <= r1; ++r) {
                const int row_off = r * N;
                for (int col = c0; col <= c1; ++col) {
                    const int idx = row_off + col;
                    if (!a[idx]) {
                        d_next[idx] *= (next_rand_bit() ? (1.0f + sigma_t) : (1.0f - sigma_t));
                    }
                }
            }
        }

        d.swap(d_next);

        int cur_rad = std::max({mid - min_r, max_r - mid, mid - min_c, max_c - mid});
        int pct_done = (step * 100) / p.steps;
        if (pct_done >= next_checkpoint) {
            std::string ph = (rho_t > 0.56f) ? "dendritic_extension" : ((beta_t > 1.75f) ? "faceted_plate" : "sectored_growth");
            phase_log.push_back({next_checkpoint, step, frozen_count, float(cur_rad) / float(max_half), rho_t, beta_t, ph});
            next_checkpoint += 20;
        }

        // Stop early if crystal approaches domain boundary
        if (cur_rad >= max_half - 2) {
            break;
        }
    }

    // Compute morphology metrics: perimeter, radius_ratio, symmetry_score
    int perimeter = 0;
    float max_phys_r = 0.0f;
    std::array<int, 6> nb;
    for (int r = std::max(1, min_r); r <= std::min(N - 2, max_r); ++r) {
        for (int col = std::max(1, min_c); col <= std::min(N - 2, max_c); ++col) {
            const int idx = r * N + col;
            if (!a[idx]) continue;
            hex_neighbors(r, col, N, nb);
            for (int k = 0; k < 6; ++k) {
                if (!a[nb[k]]) ++perimeter;
            }
            float dx = float(col - mid) + ((r & 1) ? 0.5f : 0.0f) - ((mid & 1) ? 0.5f : 0.0f);
            float dy = float(r - mid) * 0.8660254f;
            float dist = std::sqrt(dx * dx + dy * dy);
            if (dist > max_phys_r) max_phys_r = dist;
        }
    }

    float radius_ratio = std::min(1.0f, max_phys_r / float(max_half));
    float branching_index = (frozen_count > 0) ? (float(perimeter) * float(perimeter)) / (4.0f * 3.14159265f * float(frozen_count)) : 1.0f;

    // 6-fold axial symmetry score via 60-degree cube-coordinate rotation check
    int sym_matches = 0;
    int sym_total = 0;
    for (int r = std::max(1, min_r); r <= std::min(N - 2, max_r); ++r) {
        for (int col = std::max(1, min_c); col <= std::min(N - 2, max_c); ++col) {
            if (!a[r * N + col]) continue;
            // Odd-r offset relative to center -> cube coordinates (q, r_ax, s)
            int dr = r - mid;
            int dc = col - mid;
            // Convert offset (dc, dr) to axial (q, r_ax) matching mid parity
            int q = ((mid & 1) == 0) ? (dc - ((dr - (dr & 1)) >> 1)) : (dc - ((dr + (dr & 1)) >> 1));
            int r_ax = dr;
            int s_ax = -q - r_ax;
            // Rotate 60 deg clockwise in cube coords: (q, r, s) -> (-r, -s, -q)
            int rq = -r_ax;
            int rr = -s_ax;
            int r_out = mid + rr;
            int c_out;
            if ((mid & 1) == 0) {
                c_out = mid + rq + ((rr - (rr & 1)) >> 1);
            } else {
                c_out = mid + rq + ((rr + (rr & 1)) >> 1);
            }
            ++sym_total;
            if (r_out >= 0 && r_out < N && c_out >= 0 && c_out < N && a[r_out * N + c_out]) {
                ++sym_matches;
            }
        }
    }
    float symmetry_score = (sym_total > 0) ? float(sym_matches) / float(sym_total) : 1.0f;

    float mean_rho = rho_sum / float(std::max(1, actual_steps));
    float mean_beta = beta_sum / float(std::max(1, actual_steps));
    std::string morph = classify_morphology(branching_index, radius_ratio, mean_rho, mean_beta);

    // Deterministic SHA-256 hash of parameters + crystal mask
    Sha256 hasher;
    std::ostringstream param_sig;
    param_sig << N << ":" << actual_steps << ":" << p.rho << ":" << p.beta << ":" << p.alpha << ":" << p.theta << ":" << p.kappa << ":" << p.mu << ":" << p.gamma << ":" << p.sigma;
    std::string psig = param_sig.str();
    hasher.update(reinterpret_cast<const uint8_t*>(psig.data()), psig.size());
    hasher.update(a.data(), a.size());
    std::string crystal_hash = hasher.final_hex().substr(0, 16);

    auto t1 = std::chrono::steady_clock::now();
    double elapsed_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();

    std::cout << std::fixed << std::setprecision(4);
    std::cout << "{\n";
    std::cout << "  \"crystal_hash\": \"" << crystal_hash << "\",\n";
    std::cout << "  \"grid_size\": " << N << ",\n";
    std::cout << "  \"steps\": " << actual_steps << ",\n";
    std::cout << "  \"frozen_count\": " << frozen_count << ",\n";
    std::cout << "  \"perimeter\": " << perimeter << ",\n";
    std::cout << "  \"radius_ratio\": " << radius_ratio << ",\n";
    std::cout << "  \"branching_index\": " << branching_index << ",\n";
    std::cout << "  \"symmetry_score\": " << symmetry_score << ",\n";
    std::cout << "  \"morphology_class\": \"" << morph << "\",\n";
    std::cout << "  \"elapsed_ms\": " << elapsed_ms << ",\n";
    std::cout << "  \"params\": {\"rho\": " << p.rho << ", \"beta\": " << p.beta << ", \"alpha\": " << p.alpha
              << ", \"theta\": " << p.theta << ", \"kappa\": " << p.kappa << ", \"mu\": " << p.mu
              << ", \"gamma\": " << p.gamma << ", \"sigma\": " << std::setprecision(6) << p.sigma << std::setprecision(4) << "},\n";
    std::cout << "  \"phase_log\": [";
    for (size_t i = 0; i < phase_log.size(); ++i) {
        const auto& ph = phase_log[i];
        if (i > 0) std::cout << ", ";
        std::cout << "{\"pct\": " << ph.pct << ", \"step\": " << ph.step << ", \"frozen\": " << ph.frozen
                  << ", \"radius_ratio\": " << ph.radius_ratio << ", \"rho\": " << ph.rho_eff
                  << ", \"beta\": " << ph.beta_eff << ", \"phase\": \"" << ph.phase << "\"}";
    }
    std::cout << "]";
    if (p.emit_grid) {
        // Emit compact run-length or quantized 8-bit heightfield in bounding box
        std::cout << ",\n  \"bbox\": [" << min_r << ", " << min_c << ", " << max_r << ", " << max_c << "]";
        std::cout << ",\n  \"heightfield\": [";
        bool first = true;
        for (int r = min_r; r <= max_r; ++r) {
            for (int col = min_c; col <= max_c; ++col) {
                if (!first) std::cout << ",";
                first = false;
                const int idx = r * N + col;
                int val = a[idx] ? std::clamp(int(std::round(c[idx] * 100.0f)), 1, 255) : 0;
                std::cout << val;
            }
        }
        std::cout << "]";
    }
    std::cout << "\n}\n";
    return 0;
}
