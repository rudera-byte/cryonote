#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

// Fast 384x384 Gravner-Griffeath (2008) keyframe dumper for 30 FPS macro video rendering.
int main(int argc, char** argv) {
    const std::string mode = (argc > 1) ? argv[1] : "solo";
    const std::string out_path = (argc > 2) ? argv[2] : "frames.bin";
    const int N = 384;
    const int total = N * N;
    const int mid = N / 2;
    const int steps = 2800;
    const int dump_every = 18; // ~155 frames

    std::vector<uint8_t> a(total, 0), origin(total, 0);
    std::vector<float> d(total, 0.58f), d_next(total, 0.58f), b(total, 0.0f), c(total, 0.0f);

    const int seed = mid * N + mid;
    a[seed] = 1; origin[seed] = 1; c[seed] = 1.0f; d[seed] = 0.0f; d_next[seed] = 0.0f;
    int min_r = mid, max_r = mid, min_c = mid, max_c = mid;
    uint32_t rng = 0x9e3779b9u;
    std::vector<int> attach_list;
    attach_list.reserve(2048);

    std::ofstream out(out_path, std::ios::binary);
    uint32_t n32 = N;
    out.write(reinterpret_cast<const char*>(&n32), 4);
    uint32_t frame_count = 0;
    out.write(reinterpret_cast<const char*>(&frame_count), 4); // placeholder

    auto nb_fill = [N](int r, int col, std::array<int, 6>& nb) {
        if ((r & 1) == 0) {
            nb[0] = r * N + col - 1; nb[1] = r * N + col + 1;
            nb[2] = (r - 1) * N + col - 1; nb[3] = (r - 1) * N + col;
            nb[4] = (r + 1) * N + col - 1; nb[5] = (r + 1) * N + col;
        } else {
            nb[0] = r * N + col - 1; nb[1] = r * N + col + 1;
            nb[2] = (r - 1) * N + col; nb[3] = (r - 1) * N + col + 1;
            nb[4] = (r + 1) * N + col; nb[5] = (r + 1) * N + col + 1;
        }
    };

    const int pad = 34;
    const int max_half = mid - 4;
    std::vector<uint8_t> packed(total * 3);

    for (int step = 1; step <= steps; ++step) {
        float prog = float(step) / float(steps);
        // Multi-syllable burst modulation for dramatic dendritic side-branches
        float burst = 0.5f + 0.5f * std::sin(prog * 25.13f);
        float rho_t = (mode == "dual" && prog > 0.5f) ? (0.58f + burst * 0.08f) : (0.55f + burst * 0.09f);
        float beta_t = 1.32f - burst * 0.16f;
        float kappa_t = 0.022f;
        float mu_t = 0.044f;
        float sigma_t = 0.00003f;
        uint8_t cur_orig = (mode == "dual" && prog > 0.5f) ? 2 : 1;

        int r0 = std::max(1, min_r - pad), r1 = std::min(N - 2, max_r + pad);
        int c0 = std::max(1, min_c - pad), c1 = std::min(N - 2, max_c + pad);
        if (r0 > 1) for (int col = c0; col <= c1; ++col) d[(r0 - 1) * N + col] = rho_t;
        if (r1 < N - 2) for (int col = c0; col <= c1; ++col) d[(r1 + 1) * N + col] = rho_t;
        if (c0 > 1) for (int r = r0; r <= r1; ++r) d[r * N + c0 - 1] = rho_t;
        if (c1 < N - 2) for (int r = r0; r <= r1; ++r) d[r * N + c1 + 1] = rho_t;

        std::array<int, 6> nb;
        for (int r = r0; r <= r1; ++r) {
            for (int col = c0; col <= c1; ++col) {
                int idx = r * N + col;
                if (a[idx]) { d_next[idx] = 0.0f; continue; }
                nb_fill(r, col, nb);
                float dx = d[idx], sum = dx;
                for (int k = 0; k < 6; ++k) sum += a[nb[k]] ? dx : d[nb[k]];
                d_next[idx] = sum * (1.0f / 7.0f);
            }
        }

        int br0 = std::max(1, min_r - 2), br1 = std::min(N - 2, max_r + 2);
        int bc0 = std::max(1, min_c - 2), bc1 = std::min(N - 2, max_c + 2);
        attach_list.clear();
        for (int r = br0; r <= br1; ++r) {
            for (int col = bc0; col <= bc1; ++col) {
                int idx = r * N + col;
                if (a[idx]) continue;
                nb_fill(r, col, nb);
                int nf = 0; float nbd = 0.0f;
                for (int k = 0; k < 6; ++k) {
                    if (a[nb[k]]) ++nf; else nbd += d_next[nb[k]];
                }
                if (!nf) continue;
                float dv = d_next[idx];
                b[idx] += (1.0f - kappa_t) * dv;
                c[idx] += kappa_t * dv;
                d_next[idx] = 0.0f;
                bool att = (nf <= 2) ? (b[idx] >= beta_t) : (nf == 3 ? (b[idx] >= 1.0f || (nbd < 0.025f && b[idx] >= 0.14f)) : true);
                if (att) attach_list.push_back(idx);
                else {
                    d_next[idx] += mu_t * b[idx] + 0.0001f * c[idx];
                    b[idx] *= (1.0f - mu_t); c[idx] *= 0.9999f;
                }
            }
        }
        for (int idx : attach_list) {
            a[idx] = 1; origin[idx] = cur_orig; c[idx] += b[idx]; b[idx] = 0.0f;
            int r = idx / N, col = idx % N;
            min_r = std::min(min_r, r); max_r = std::max(max_r, r);
            min_c = std::min(min_c, col); max_c = std::max(max_c, col);
        }
        for (int r = r0; r <= r1; ++r) {
            for (int col = c0; col <= c1; ++col) {
                int idx = r * N + col;
                if (!a[idx]) {
                    rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5;
                    d_next[idx] *= (rng & 1u) ? (1.0f + sigma_t) : (1.0f - sigma_t);
                }
            }
        }
        d.swap(d_next);

        if (step % dump_every == 0 || step == steps) {
            for (int i = 0; i < total; ++i) {
                packed[i * 3] = a[i] ? 255 : 0;
                packed[i * 3 + 1] = uint8_t(std::clamp(int(c[i] * 110.0f), 0, 255));
                packed[i * 3 + 2] = origin[i];
            }
            out.write(reinterpret_cast<const char*>(packed.data()), packed.size());
            ++frame_count;
        }
        int cur_rad = std::max({mid - min_r, max_r - mid, mid - min_c, max_c - mid});
        if (cur_rad >= max_half - 4) break;
    }
    out.seekp(4);
    out.write(reinterpret_cast<const char*>(&frame_count), 4);
    std::cout << "Dumped " << frame_count << " frames to " << out_path << "\n";
    return 0;
}
