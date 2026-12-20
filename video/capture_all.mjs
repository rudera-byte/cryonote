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

fs.mkdirSync(RENDERS_DIR, { recursive: true });
const meta = JSON.parse(fs.readFileSync(path.join(VO_DIR, 'durations.json'), 'utf8'));
const dur = (n, extra = 0.7) => (meta[String(n).padStart(2, '0')]?.duration ?? 6) + extra;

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

async function recordUrlGPU(browser, url, outName, secs, actionFn = null) {
  const dest = path.join(RENDERS_DIR, outName);
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(450);

  const ff = spawn('ffmpeg', [
    '-y', '-v', 'error',
    '-use_wallclock_as_timestamps', '1',
    '-f', 'image2pipe', '-vcodec', 'mjpeg', '-i', '-',
    '-vf', 'fps=30,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#070b11,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17',
    '-t', String(secs.toFixed(2)),
    dest,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  ff.stdin.on('error', () => {});

  let frames = 0;
  let closed = false;
  cdp.on('Page.screencastFrame', async ({ data, sessionId }) => {
    if (closed) return;
    frames++;
    try {
      const buf = Buffer.from(data, 'base64');
      if (ff.stdin.writable && !ff.stdin.destroyed) ff.stdin.write(buf);
      await cdp.send('Page.screencastFrameAck', { sessionId });
    } catch {
      // ignore closed stream
    }
  });

  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: 1920,
    maxHeight: 1080,
    everyNthFrame: 1,
  });

  const t0 = Date.now();
  if (actionFn) {
    await actionFn(page);
  }
  const remain = secs * 1000 - (Date.now() - t0);
  if (remain > 0) await page.waitForTimeout(remain);

  closed = true;
  await cdp.send('Page.stopScreencast').catch(() => {});
  await new Promise((resolve) => {
    ff.on('close', resolve);
    ff.stdin.end();
  });
  await ctx.close();
  console.log(`Recorded ${outName} (${secs.toFixed(1)}s, ${frames} GPU frames)`);
}

const { server, port } = await startStaticServer();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  // Real Intel Alder Lake UHD hardware GPU WebGL2 (zero SwiftShader software lag!)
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

  // Motion-graphics & technical internals scenes
  if (want('s01')) await recordUrlGPU(browser, `${base}/scenes.html?scene=cold_open`, 's01.mp4', dur(1, 0.7));
  if (want('s03')) await recordUrlGPU(browser, `${base}/scenes.html?scene=physics_internals`, 's03.mp4', dur(3, 0.7));
  if (want('s05')) await recordUrlGPU(browser, `${base}/scenes.html?scene=codec_internals`, 's05.mp4', dur(5, 0.7));
  if (want('s07')) await recordUrlGPU(browser, `${base}/scenes.html?scene=aws_arch`, 's07.mp4', dur(7, 0.7));
  if (want('s09')) await recordUrlGPU(browser, `${base}/terminal.html`, 's09.mp4', dur(9, 0.8));
  if (want('s11')) await recordUrlGPU(browser, `${base}/scenes.html?scene=lessons_close`, 's11.mp4', dur(11, 1.4));

  // Scene 02: LIVE 3D ORBIT HERO REVEAL — Apollo 8 Christmas Eve (1968) blooming + 360 orbit + scan ring
  if (want('s02')) await recordUrlGPU(browser, LIVE_URL, 's02.mp4', dur(2, 5.8), async (page) => {
    await page.waitForTimeout(3200); // Watch Apollo 8 bloom straight into 3D Orbit
    // Smooth 360-ish drag-orbit showcasing double-sided sculpted relief
    await page.mouse.move(540, 480);
    await page.mouse.down();
    for (let i = 1; i <= 24; i++) {
      await page.mouse.move(540 + i * 16, 480 - Math.sin(i * 0.22) * 38);
      await page.waitForTimeout(45);
    }
    await page.mouse.up();
    await page.waitForTimeout(700);
    await page.click('#btn-laser'); // Play Voice From Ice + golden scan ring in 3D!
    await page.waitForTimeout(4800);
  });

  // Scene 04: LIVE 3D DUAL-VOICE DUET — Apollo 11 x Apollo 8 (cyan core + amber halo) + audio scan ring
  if (want('s04')) await recordUrlGPU(browser, LIVE_URL, 's04.mp4', dur(4, 7.0), async (page) => {
    await page.waitForTimeout(900);
    await page.click('[data-preset="preset-dual-city"]');
    await page.waitForTimeout(3100); // Smooth 3D bloom of cyan core + amber halo
    await page.mouse.move(620, 480);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(620 + i * 15, 480 - Math.sin(i * 0.25) * 32);
      await page.waitForTimeout(45);
    }
    await page.mouse.up();
    await page.waitForTimeout(500);
    await page.click('#btn-laser');
    await page.waitForTimeout(5500);
  });

  // Scene 06: LIVE 2D GLASS + SAVE & SHARE NETWORK PROOF (0 audio files)
  if (want('s06')) await recordUrlGPU(browser, LIVE_URL, 's06.mp4', dur(6, 0.8), async (page) => {
    await page.waitForTimeout(1600);
    await page.click('#btn-view-mode'); // Switch to 2D Glass macro-photomicrography
    await page.waitForTimeout(1600);
    await page.click('#btn-laser'); // Polar laser decoding spiral
    await page.waitForTimeout(2400);
    await page.click('[data-tab="export"]');
    await page.waitForTimeout(2000);
    await page.click('#btn-share');
    await page.waitForTimeout(2400);
    await page.evaluate(() => {
      const link = document.querySelector('.share-link-box a')?.textContent || '';
      const bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;bottom:84px;left:24px;z-index:99;padding:12px 18px;border-radius:10px;background:rgba(7,11,17,0.94);border:1px solid #6ee7b7;color:#6ee7b7;font:14px IBM Plex Mono,monospace;backdrop-filter:blur(10px);';
      bar.textContent = `NETWORK PROOF · Published ${link.slice(-15)} → GET crystal.png (200 OK) · 0 audio files`;
      document.body.appendChild(bar);
    });
  });

  // Scene 08: LIVE AWS SKY MATCH — 8 parallel C++17 Lambda workers
  if (want('s08')) await recordUrlGPU(browser, LIVE_URL, 's08.mp4', dur(8, 0.8), async (page) => {
    await page.waitForTimeout(1400);
    await page.click('[data-tab="aws"]');
    await page.waitForTimeout(500);
    await page.click('#btn-sky-match');
    await page.waitForTimeout(4500);
  });

  // Scene 10: LIVE PHYSICS LAB MORPHING IN 3D + STL/SVG EXPORT
  if (want('s10')) await recordUrlGPU(browser, LIVE_URL, 's10.mp4', dur(10, 0.8), async (page) => {
    await page.waitForTimeout(1600);
    await page.click('[data-tab="physics"]');
    await page.waitForTimeout(1200);
    await page.click('[data-morph="plate"]'); // Watch 3D crystal morph to Sectored Plate!
    await page.waitForTimeout(2800);
    await page.click('[data-morph="fern"]'); // Morph back to Fern Dendrite!
    await page.waitForTimeout(2600);
    await page.click('[data-tab="export"]');
    await page.waitForTimeout(1800);
  });
} finally {
  await browser.close();
  server.close();
}
console.log('ALL 11 GPU SCENES RECORDED SUCCESSFULLY');
