#!/usr/bin/env node
/**
 * 배포된 실제 URL(GitHub Pages)을 Playwright로 열어 동작·렌더를 확인하는 검수 스크립트
 * 사용법: node scripts/verify-live.mjs [url]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'screenshots');
const URL = process.argv[2] || 'https://rrjrrshop-dotcom.github.io/wave-radar/';

const launchOpts = { args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'] };
const extraLib = '/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu';
if (fs.existsSync(extraLib)) launchOpts.env = { ...process.env, LD_LIBRARY_PATH: [extraLib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };

const browser = await chromium.launch(launchOpts);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));

const t0 = Date.now();
const res = await page.goto(URL, { waitUntil: 'networkidle', timeout: 45000 });
await page.waitForSelector('.card', { timeout: 20000 });
await page.waitForTimeout(900);
const status = res.status();
const cards = await page.locator('.card').count();
const title = await page.locator('h1').innerText();
const asof = await page.locator('#asofBadge').innerText();
const price = await page.locator('#assetPrice').innerText();
const stats = await page.evaluate(() => {
  const cv = document.getElementById('chart');
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let nonBg = 0, orange = 0, green = 0;
  for (let i = 0; i < d.length; i += 4 * 17) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (r + g + b > 90) nonBg++;
    if (r > 200 && g > 110 && g < 190 && b < 110) orange++;
    if (g > 140 && r < 100 && b > 100 && b < 200) green++;
  }
  return { w: cv.width, h: cv.height, nonBg, orange, green };
});
await page.locator('#chartSection').scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(SHOTS, 'deployed-github-pages.png') });

console.log(JSON.stringify({ url: URL, status, cards, title, asof, price, stats, errors, tookMs: Date.now() - t0 }, null, 2));
await browser.close();
const ok = status === 200 && cards === 12 && errors.length === 0 && stats.nonBg > 3000 && stats.orange > 60 && stats.green > 40;
console.log(ok ? '✅ 배포 URL 검수 통과' : '❌ 배포 URL 검수 실패');
process.exit(ok ? 0 : 1);
