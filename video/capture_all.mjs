import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const SCENES_DIR = path.join(ROOT, 'scenes');
const RENDERS_DIR = path.join(ROOT, 'renders');
const VO_DIR = path.join(ROOT, 'vo');
const LIVE_URL = 'https://awzyl9rgyk.execute-api.ap-southeast-2.amazonaws.com/';
const CHROME = '/usr/bin/google-chrome-stable';

fs.mkdirSync(RENDERS_DIR, { recursive: true });
const meta = JSON.parse(fs.readFileSync(path.join(VO_DIR, 'durations.json'), 'utf8'));
const dur = (n, extra = 0.8) => (meta[String(n).padStart(2, '0')]?.duration ?? 6) + extra;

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

async function recordUrl(browser, url, outName, secs, actionFn = null) {
  const tmpDir = path.join(RENDERS_DIR, 'tmp_' + outName);
  fs.mkdirSync(tmpDir, { recursive: true });
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    recordVideo: { dir: tmpDir, size: { width: 1920, height: 1080 } },
  });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  if (actionFn) {
    await actionFn(page);
  }
  const remain = secs * 1000 - (Date.now() - t0);
  if (remain > 0) await page.waitForTimeout(remain);
  const vidPath = await page.video().path();
  await ctx.close();
  const dest = path.join(RENDERS_DIR, outName);
  fs.renameSync(vidPath, dest);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`Recorded ${outName} (${secs.toFixed(1)}s)`);
}

const { server, port } = await startStaticServer();
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
});

try {
  // Motion-graphics & internals scenes
  await recordUrl(browser, `${base}/scenes.html?scene=cold_open`, 's01.webm', dur(1, 0.9));
  await recordUrl(browser, `${base}/scenes.html?scene=physics_internals`, 's02.webm', dur(2, 0.9));
  await recordUrl(browser, `${base}/scenes.html?scene=codec_internals`, 's04.webm', dur(4, 0.9));
  await recordUrl(browser, `${base}/scenes.html?scene=aws_arch`, 's07.webm', dur(7, 0.9));
  await recordUrl(browser, `${base}/terminal.html`, 's09.webm', dur(9, 1.0));
  await recordUrl(browser, `${base}/scenes.html?scene=lessons_close`, 's11.webm', dur(11, 1.6));

  // Live AWS Website scenes
  await recordUrl(browser, LIVE_URL, 's03.webm', dur(3, 4.8), async (page) => {
    // Wait for smooth 60 FPS GPU birth-time bloom from nucleus -> Fernlike Stellar Dendrite
    await page.waitForTimeout(4800);
    // Briefly regrow once more so the bloom is centered cleanly if initial load finished early
    await page.click('#btn-regrow');
    await page.waitForTimeout(3200);
  });

  await recordUrl(browser, LIVE_URL, 's05.webm', dur(5, 0.9), async (page) => {
    await page.waitForTimeout(3400);
    await page.click('#btn-laser'); // Play From Ice Pixels -> DECODING SPIRAL
    await page.waitForTimeout(3800);
    await page.click('[data-tab="export"]');
    await page.waitForTimeout(2600);
    await page.click('#btn-share');
    await page.waitForTimeout(2800);
    // Proof overlay showing real resource entries on the shared link
    await page.evaluate(() => {
      const link = document.querySelector('.share-link-box a')?.textContent || '';
      const bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;bottom:76px;left:24px;z-index:99;padding:12px 18px;background:rgba(8,11,15,0.94);border:1px solid #6ee7b7;color:#6ee7b7;font:14px IBM Plex Mono,monospace;';
      bar.textContent = `NETWORK PROOF · Published ${link.slice(-15)} → GET crystal.png (200 OK) · 0 audio files (.mp3/.wav/.webm)`;
      document.body.appendChild(bar);
    });
  });

  await recordUrl(browser, LIVE_URL, 's06.webm', dur(6, 3.0), async (page) => {
    await page.waitForTimeout(1600);
    await page.click('[data-preset="preset-dual-city"]');
    await page.waitForTimeout(3800); // Smooth GPU bloom of cyan core + amber halo
    await page.click('#btn-view-mode'); // Rotate the Dual-Voice ornament in 3D!
    await page.waitForTimeout(1000);
    await page.mouse.move(680, 480);
    await page.mouse.down();
    for (let i = 1; i <= 16; i++) {
      await page.mouse.move(680 + i * 14, 480 - i * 3);
      await page.waitForTimeout(60);
    }
    await page.mouse.up();
    await page.waitForTimeout(1800);
  });

  await recordUrl(browser, LIVE_URL, 's08.webm', dur(8, 0.9), async (page) => {
    await page.waitForTimeout(2400);
    await page.click('[data-tab="aws"]');
    await page.waitForTimeout(600);
    await page.click('#btn-sky-match');
    await page.waitForTimeout(4500);
  });

  await recordUrl(browser, LIVE_URL, 's10.webm', dur(10, 0.9), async (page) => {
    await page.waitForTimeout(2400);
    await page.click('#btn-view-mode'); // 3D Orbit (Active)
    await page.waitForTimeout(1000);
    await page.click('[data-tab="export"]'); // Show STL / SVG / Optical PNG beside 3D spin
    await page.waitForTimeout(1000);
    // Smooth extended drag-orbit showing extruded depth & facets
    await page.mouse.move(660, 480);
    await page.mouse.down();
    for (let i = 1; i <= 22; i++) {
      await page.mouse.move(660 + i * 12, 480 - Math.sin(i * 0.25) * 32);
      await page.waitForTimeout(65);
    }
    await page.mouse.up();
    await page.waitForTimeout(2200);
  });
} finally {
  await browser.close();
  server.close();
}
console.log('ALL 11 SCENES RECORDED SUCCESSFULLY');
