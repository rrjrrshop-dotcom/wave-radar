#!/usr/bin/env node
/**
 * 로컬 정적 서버 + Playwright(Chromium)로 데스크톱(1440×900)·모바일(390×844) 스크린샷 검수
 * 사용법: node scripts/screenshot.mjs
 * 결과: work/wave-radar/screenshots/*.png + 콘솔 검수 리포트
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(500); res.end(String(e));
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;

const launchOpts = { args: ['--no-sandbox', '--disable-dev-shm-usage', '--font-render-hinting=none'] };
// 이 작업 환경에 시스템 라이브러리가 없어 로컬에 추출해 둔 라이브러리 경로가 있으면 사용
const extraLib = '/workspace/tmp/syslibs/usr/lib/x86_64-linux-gnu';
if (fs.existsSync(extraLib)) launchOpts.env = { ...process.env, LD_LIBRARY_PATH: [extraLib, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
const browser = await chromium.launch(launchOpts);
const errors = [];
const checks = [];
const shots = [];

function check(name, cond, detail = '') {
  checks.push({ name, ok: !!cond, detail });
  console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

async function openPage(viewport, dpr, mobile = false) {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: dpr, locale: 'ko-KR', timezoneId: 'Asia/Seoul',
    hasTouch: mobile, isMobile: mobile,
  });
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForSelector('.card');
  // 스크린샷 검수용: 요소 캡처 시 고정 헤더가 차트 위를 덮지 않도록 헤더를 일반 흐름으로 전환
  await page.addStyleTag({ content: '.topbar{position:static !important}' });
  await page.waitForTimeout(700);
  return { context, page };
}

async function shot(page, name, opts = {}) {
  const file = path.join(SHOTS, name);
  await page.screenshot({ path: file, ...opts });
  shots.push(name);
  return file;
}

async function canvasStats(page) {
  return page.evaluate(() => {
    const cv = document.getElementById('chart');
    const c = cv.getContext('2d');
    const { width, height } = cv;
    const data = c.getImageData(0, 0, width, height).data;
    let nonBg = 0, forecast = 0, zone = 0, up = 0, down = 0, purple = 0;
    for (let i = 0; i < data.length; i += 4 * 17) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r + g + b > 90) nonBg++;
      if (r > 200 && g > 110 && g < 190 && b < 110) forecast++; // #fb923c
      if (g > 140 && r < 100 && b > 100 && b < 200) zone++;      // green
      if (g > 170 && r < 100 && b > 120 && b < 190) up++;
      if (r > 200 && g < 110 && b < 120) down++;
      if (r > 150 && g > 90 && b > 200) purple++;
    }
    return { width, height, nonBg, forecast, zone, up, down, purple };
  });
}

console.log('▶ 데스크톱 1440×900');
const desktop = await openPage({ width: 1440, height: 900 }, 1);
{
  const page = desktop.page;
  check('카드 12개 렌더', (await page.locator('.card').count()) === 12);
  check('헤더 제목', (await page.locator('h1').innerText()).includes('파동 레이더'));
  check('기준일 배지 표시', /데이터 기준 \d{4}-\d{2}-\d{2}/.test(await page.locator('#asofBadge').innerText()), await page.locator('#asofBadge').innerText());
  await shot(page, 'desktop-overview.png');

  // BTC 상세로 스크롤
  await page.locator('#chartSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const btcTitle = await page.locator('#assetTitle').innerText();
  check('기본 선택 자산 BTC', btcTitle.includes('비트코인') && btcTitle.includes('BTC'), btcTitle);
  let st = await canvasStats(page);
  check('캔버스 렌더(비배경 픽셀)', st.nonBg > 3000, JSON.stringify(st));
  check('예측 경로(주황) 픽셀 존재', st.forecast > 80, `forecast=${st.forecast}`);
  check('수요/매집 구간(녹색) 픽셀 존재', st.zone > 40, `zone=${st.zone}`);
  check('캔들 상승/하락 색 존재', st.up > 30 && st.down > 30, `up=${st.up}, down=${st.down}`);
  check('RSI 보라색 픽셀 존재', st.purple > 10, `purple=${st.purple}`);

  await shot(page, 'desktop-btc.png');
  await page.locator('#chartSection').screenshot({ path: path.join(SHOTS, 'desktop-btc-chart.png') });
  shots.push('desktop-btc-chart.png');
  await shot(page, 'desktop-full.png', { fullPage: true });

  // 호버 툴팁
  const box = await page.locator('#chart').boundingBox();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.35);
  await page.waitForTimeout(250);
  const ttHidden = await page.locator('#tooltip').getAttribute('hidden');
  const ttText = await page.locator('#tooltip').innerText();
  check('호버 툴팁 표시', ttHidden === null && /시가|종가/.test(ttText), ttText.split('\n').slice(0, 2).join(' / '));
  await shot(page, 'desktop-btc-tooltip.png');
  await page.mouse.move(5, 5);

  // 시나리오 전환
  await page.locator('#scControls button[data-sc="bull"]').click();
  await page.waitForTimeout(250);
  const noteBull = await page.locator('#scenarioNote').innerText();
  check('강세 시나리오 전환', noteBull.includes('강세 시나리오'), noteBull.slice(0, 40));
  await shot(page, 'desktop-btc-bull.png');
  await page.locator('#scControls button[data-sc="bear"]').click();
  await page.waitForTimeout(250);
  check('약세 시나리오 전환', (await page.locator('#scenarioNote').innerText()).includes('약세 시나리오'));
  await shot(page, 'desktop-btc-bear.png');
  await page.locator('#scControls button[data-sc="base"]').click();

  // 기간 전환
  for (const tf of ['1y', '3y', 'all', '5y']) {
    await page.locator(`#tfControls button[data-tf="${tf}"]`).click();
    await page.waitForTimeout(200);
    const s = await canvasStats(page);
    check(`기간 ${tf} 렌더`, s.nonBg > 2000, `nonBg=${s.nonBg}`);
  }
  await shot(page, 'desktop-btc-chart.png');
  await page.locator('#chartSection').screenshot({ path: path.join(SHOTS, 'desktop-btc-chart.png') });

  // 오버레이 토글
  const before = await canvasStats(page);
  await page.locator('#overlayControls button[data-ov="zone"]').click();
  await page.waitForTimeout(150);
  const after = await canvasStats(page);
  check('수요 구간 토글 시 녹색 픽셀 감소', after.zone < before.zone, `${before.zone} → ${after.zone}`);
  await page.locator('#overlayControls button[data-ov="zone"]').click();

  // 금
  await page.locator('.card[data-id="GOLD"]').click();
  await page.waitForTimeout(500);
  check('금(GOLD) 선택', (await page.locator('#assetTitle').innerText()).includes('금'));
  st = await canvasStats(page);
  check('금 차트 렌더', st.nonBg > 3000 && st.forecast > 60, JSON.stringify(st));
  await page.locator('#chartSection').screenshot({ path: path.join(SHOTS, 'desktop-gold-chart.png') });
  shots.push('desktop-gold-chart.png');

  // 은
  await page.locator('.card[data-id="SILVER"]').click();
  await page.waitForTimeout(500);
  check('은(SILVER) 선택', (await page.locator('#assetTitle').innerText()).includes('은'));
  st = await canvasStats(page);
  check('은 차트 렌더', st.nonBg > 3000 && st.forecast > 60, JSON.stringify(st));
  await page.locator('#chartSection').screenshot({ path: path.join(SHOTS, 'desktop-silver-chart.png') });
  shots.push('desktop-silver-chart.png');

  // 그룹 탭
  await page.locator('#groupTabs button[data-group="crypto"]').click();
  await page.waitForTimeout(300);
  check('크립토 탭 카드 6개', (await page.locator('.card').count()) === 6);
  await page.locator('#groupTabs button[data-group="commodity"]').click();
  await page.waitForTimeout(300);
  check('원자재 탭 카드 6개', (await page.locator('.card').count()) === 6);
  await shot(page, 'desktop-commodity.png');
  await page.locator('#groupTabs button[data-group="all"]').click();
  await page.waitForTimeout(200);

  await desktop.context.close();
}

console.log('\n▶ 모바일 390×844');
const mobile = await openPage({ width: 390, height: 844 }, 2, true);
{
  const page = mobile.page;
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('모바일 가로 넘침 없음', overflow <= 1, `overflow=${overflow}px`);
  await shot(page, 'mobile-top.png');

  // BTC 상세로 스크롤
  await page.locator('#chartSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const st = await canvasStats(page);
  check('모바일 BTC 차트 렌더', st.nonBg > 1500 && st.forecast > 40, JSON.stringify(st));
  await shot(page, 'mobile-btc.png');
  await page.locator('#chartSection').screenshot({ path: path.join(SHOTS, 'mobile-btc-chart.png') });
  shots.push('mobile-btc-chart.png');

  // 모바일 호버(탭) 툴팁
  const box = await page.locator('#chart').boundingBox();
  await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.3);
  await page.waitForTimeout(250);
  await shot(page, 'mobile-btc-tap.png');

  // 분석 패널
  await page.locator('#indicatorCards').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, 'mobile-analysis.png');

  // 금 차트 모바일
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  await page.locator('.card[data-id="GOLD"]').click();
  await page.waitForTimeout(700);
  const goldTitle = await page.locator('#assetTitle').innerText();
  check('모바일 금 선택', goldTitle.includes('금'), goldTitle);
  await page.locator('#chartSection').screenshot({ path: path.join(SHOTS, 'mobile-gold-chart.png') });
  shots.push('mobile-gold-chart.png');

  await shot(page, 'mobile-full.png', { fullPage: true });
  const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('모바일 가로 넘침 없음(금 선택 후)', overflow2 <= 1, `overflow=${overflow2}px`);
  await mobile.context.close();
}

await browser.close();
server.close();

const failed = checks.filter((c) => !c.ok);
console.log(`\n검수: ${checks.length - failed.length}/${checks.length} 통과 · 페이지 오류 ${errors.length}건 · 스크린샷 ${shots.length}장`);
if (errors.length) {
  console.log('페이지 오류:');
  for (const e of errors.slice(0, 20)) console.log('  ✗ ' + e);
}
if (failed.length) {
  console.log('실패한 검수:');
  for (const f of failed) console.log('  ✗ ' + f.name + (f.detail ? ' — ' + f.detail : ''));
}
console.log('저장 위치: work/wave-radar/screenshots/');
console.log(shots.join(', '));
process.exit(errors.length || failed.length ? 1 : 0);
