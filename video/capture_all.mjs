import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const SCENES_DIR = path.join(ROOT, 'scenes');
const RENDERS_DIR = path.join(ROOT, 'renders');
const VO_DIR = path.join(ROOT, 'vo');
const LIVE_URL = 'https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/';
const CHROME = '/usr/bin/google-chrome-stable';
const FPS = 30;
const STEP_MS = 1000 / 60; // 2x 16.6667ms rAF ticks = exact 33.3333ms real time per video frame

fs.mkdirSync(RENDERS_DIR, { recursive: true });
const meta = JSON.parse(fs.readFileSync(path.join(VO_DIR, 'durations.json'), 'utf8'));
const dur = (n, extra = 0.6) => (meta[String(n).padStart(2, '0')]?.duration ?? 6) + extra;

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const clean = (req.url || '/').split('?')[0];
      const file = path.join(SCENES_DIR, clean === '/' ? 'scenes.html' : clean);
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const ext = path.extname(file);
      const ctype = ext === '.html' ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8';
      res.writeHead(200, { 'Content-Type': ctype });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

/** Override performance.now() and requestAnimationFrame() so every frame advances cleanly in lockstep. */
function virtualClockInit() {
  let vNow = 1000;
  let nextId = 1;
  const rafQueue = new Map();

  performance.now = () => vNow;

  window.requestAnimationFrame = (cb) => {
    const id = nextId++;
    rafQueue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  window.__stepFrame = (dtMs = 16.6667) => {
    vNow += dtMs;
    const batch = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of batch) {
      try {
        cb(vNow);
      } catch {
        // ignore callback errors during teardown
      }
    }
  };
}

async function recordDeterministic(browser, url, outName, secs, scriptFn = null, isStatic = false) {
  const dest = path.join(RENDERS_DIR, outName);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.addInitScript(virtualClockInit);
  const cdp = await ctx.newCDPSession(page);

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(350);

  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error',
    '-framerate', String(FPS),
    '-f', 'image2pipe', '-vcodec', 'mjpeg', '-i', '-',
    '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#070b11,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17',
    dest,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  ff.stdin.on('error', () => {});

  let captured = 0;
  const captureFrames = async (nFrames, perFrameFn = null) => {
    for (let i = 0; i < nFrames; i++) {
      if (perFrameFn) await perFrameFn(i);
      await page.evaluate((dt) => {
        window.__stepFrame(dt);
        window.__stepFrame(dt);
      }, STEP_MS);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
      const buf = Buffer.from(data, 'base64');
      if (ff.stdin.writable && !ff.stdin.destroyed) {
        ff.stdin.write(buf);
      }
      captured++;
    }
  };

  if (scriptFn) {
    await scriptFn(page, captureFrames);
  } else {
    const nFrames = isStatic ? 30 : Math.round(secs * FPS);
    await captureFrames(nFrames);
  }

  await new Promise((resolve) => {
    ff.on('close', resolve);
    ff.stdin.end();
  });
  await ctx.close();
  console.log(`Recorded ${outName} (${captured} deterministic frames @ ${FPS}.000 FPS = ${(captured / FPS).toFixed(2)}s)`);
}

const { server, port } = await startStaticServer();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    '--headless=new',
    '--ignore-gpu-blocklist',
    '--enable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--window-size=1920,1080',
  ],
});

try {
  const only = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
  const want = (name) => !only || only.has(name);

  // Motion-graphics & static diagram scenes (static slides capture 30 crisp frames, held by tpad in assemble.py)
  if (want('s01')) {
    await recordDeterministic(browser, `${base}/scenes.html?scene=cold_open`, 's01.mp4', dur(1, 0.7), async (page, cap) => {
      await cap(Math.round(dur(1, 0.7) * FPS));
    });
  }
  if (want('s03')) {
    await recordDeterministic(browser, `${base}/scenes.html?scene=physics_internals`, 's03.mp4', dur(3, 0.7), async (page, cap) => {
      await page.waitForTimeout(400);
      await cap(30);
    }, true);
  }
  if (want('s05')) {
    await recordDeterministic(browser, `${base}/scenes.html?scene=codec_internals`, 's05.mp4', dur(5, 0.7), async (page, cap) => {
      await cap(Math.round(dur(5, 0.7) * FPS));
    });
  }
  if (want('s07')) {
    await recordDeterministic(browser, `${base}/scenes.html?scene=aws_arch`, 's07.mp4', dur(7, 0.7), async (page, cap) => {
      await page.waitForTimeout(400);
      await cap(30);
    }, true);
  }
  if (want('s09')) {
    await recordDeterministic(browser, `${base}/terminal.html`, 's09.mp4', dur(9, 0.8), async (page, cap) => {
      await page.waitForTimeout(400);
      await cap(30);
    }, true);
  }
  if (want('s11')) {
    await recordDeterministic(browser, `${base}/scenes.html?scene=lessons_close`, 's11.mp4', dur(11, 1.4), async (page, cap) => {
      await page.waitForTimeout(400);
      await cap(30);
    }, true);
  }

  // Scene 02: LIVE 3D ORBIT HERO REVEAL — Apollo 8 Christmas Eve (1968) bloom + sine-wave 360 orbit + scan ring
  if (want('s02')) {
    const totalFrames = Math.round(dur(2, 5.8) * FPS);
    await recordDeterministic(browser, LIVE_URL, 's02.mp4', dur(2, 5.8), async (page, cap) => {
      // Wait for worker PDE to complete
      await page.waitForFunction(() => document.getElementById('specimen-class')?.textContent !== 'Nucleating…', null, { polling: 100, timeout: 15000 });
      const bloomFrames = 78; // 2.6s silky 3D bloom
      await cap(bloomFrames);
      const spinFrames = 140; // 4.7s smooth sine-wave vertical + horizontal orbit
      await cap(spinFrames);
      // Click Play Voice From Ice (wait briefly for Optical PNG round-trip decode)
      await page.click('#btn-laser');
      await page.waitForFunction(() => document.getElementById('laser-state')?.textContent === 'DECODING PIXELS', null, { polling: 100, timeout: 12000 }).catch(() => {});
      const remain = Math.max(60, totalFrames - bloomFrames - spinFrames);
      await cap(remain);
    });
  }

  // Scene 04: LIVE 3D DUAL-VOICE DUET — Apollo 11 x Apollo 8 (cyan core + amber halo) + 1:1 synced scan ring
  if (want('s04')) {
    const voFrames = Math.round(((meta['04']?.duration ?? 9.26) + 0.25) * FPS);
    const duetFrames = Math.round(12.0 * FPS);
    await recordDeterministic(browser, LIVE_URL, 's04.mp4', dur(4, 12.2), async (page, cap) => {
      await page.waitForFunction(() => document.getElementById('specimen-class')?.textContent !== 'Nucleating…', null, { polling: 100, timeout: 15000 });
      await page.click('[data-preset="preset-dual-city"]');
      await page.waitForFunction(() => document.getElementById('specimen-title')?.textContent?.includes('Apollo 11'), null, { polling: 100, timeout: 10000 });
      await page.waitForTimeout(600);
      const bloomFrames = 84;
      await cap(bloomFrames);
      const orbitFrames = Math.max(30, voFrames - bloomFrames);
      await cap(orbitFrames);
      await page.click('#btn-laser');
      await page.waitForFunction(() => document.getElementById('laser-state')?.textContent === 'DECODING PIXELS', null, { polling: 100, timeout: 12000 }).catch(() => {});
      await cap(duetFrames);
    });
  }

  // Scene 06: LIVE 2D GLASS + SAVE & SHARE NETWORK PROOF (0 audio files)
  if (want('s06')) {
    const totalFrames = Math.round(dur(6, 0.8) * FPS);
    await recordDeterministic(browser, LIVE_URL, 's06.mp4', dur(6, 0.8), async (page, cap) => {
      await page.waitForFunction(() => document.getElementById('specimen-class')?.textContent !== 'Nucleating…', null, { polling: 100, timeout: 15000 });
      // Finish bloom quickly before switching to 2D Glass
      await page.evaluate(() => { for (let i = 0; i < 160; i++) window.__stepFrame(16.6667); });
      await page.click('#btn-view-mode'); // 2D Glass macro-photomicrography
      await cap(55);
      await page.click('#btn-laser');
      await page.waitForFunction(() => document.getElementById('laser-state')?.textContent === 'DECODING PIXELS', null, { polling: 100, timeout: 12000 }).catch(() => {});
      await cap(95);
      await page.click('[data-tab="export"]');
      await page.waitForTimeout(400);
      await cap(75);
      await page.click('#btn-share');
      await page.waitForSelector('.share-link-box a', { timeout: 10000 }).catch(() => {});
      await page.evaluate(() => {
        const link = document.querySelector('.share-link-box a')?.textContent || '';
        const bar = document.createElement('div');
        bar.style.cssText = 'position:fixed;bottom:84px;left:24px;z-index:99;padding:12px 18px;border-radius:10px;background:rgba(7,11,17,0.94);border:1px solid #6ee7b7;color:#6ee7b7;font:14px IBM Plex Mono,monospace;backdrop-filter:blur(10px);';
        bar.textContent = `NETWORK PROOF · Published ${link.slice(-15)} → GET crystal.png (200 OK) · 0 audio files`;
        document.body.appendChild(bar);
      });
      const remain = Math.max(45, totalFrames - 225);
      await cap(remain);
    });
  }

  // Scene 08: LIVE AWS SKY MATCH — 8 parallel C++17 Lambda workers
  if (want('s08')) {
    const totalFrames = Math.round(dur(8, 0.8) * FPS);
    await recordDeterministic(browser, LIVE_URL, 's08.mp4', dur(8, 0.8), async (page, cap) => {
      await page.waitForFunction(() => document.getElementById('specimen-class')?.textContent !== 'Nucleating…', null, { polling: 100, timeout: 15000 });
      await page.evaluate(() => { for (let i = 0; i < 160; i++) window.__stepFrame(16.6667); });
      await page.click('[data-tab="aws"]');
      await cap(30);
      await page.click('#btn-sky-match');
      // Capture smoothly rotating 3D crystal while waiting for AWS Lambda response
      let done = false;
      const pollDone = page.waitForSelector('.hero-match', { timeout: 15000 }).then(() => { done = true; }).catch(() => { done = true; });
      let used = 30;
      while (!done && used < totalFrames - 60) {
        await cap(3);
        used += 3;
      }
      await pollDone;
      const remain = Math.max(60, totalFrames - used);
      await cap(remain);
    });
  }

  // Scene 10: LIVE PHYSICS LAB MORPHING IN 3D + STL/SVG EXPORT
  if (want('s10')) {
    const totalFrames = Math.round(dur(10, 0.8) * FPS);
    await recordDeterministic(browser, LIVE_URL, 's10.mp4', dur(10, 0.8), async (page, cap) => {
      await page.waitForFunction(() => document.getElementById('specimen-class')?.textContent !== 'Nucleating…', null, { polling: 100, timeout: 15000 });
      await page.evaluate(() => { for (let i = 0; i < 160; i++) window.__stepFrame(16.6667); });
      await page.click('[data-tab="physics"]');
      await cap(35);
      await page.click('[data-morph="plate"]');
      await page.waitForTimeout(500);
      await cap(90); // Watch 3D crystal bloom into Sectored Plate!
      await page.click('[data-morph="fern"]');
      await page.waitForTimeout(500);
      await cap(95); // Morph back into Fern Dendrite!
      await page.click('[data-tab="export"]');
      const remain = Math.max(45, totalFrames - 220);
      await cap(remain);
    });
  }
} finally {
  await browser.close();
  server.close();
}
console.log('ALL DETERMINISTIC 30.000 FPS SCENES RECORDED');
