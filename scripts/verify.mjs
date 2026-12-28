#!/usr/bin/env node
/**
 * 파동 레이더 데이터·앱 무결성 검증 (외부 의존성 없음)
 * 사용법: node scripts/verify.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_FILE = path.join(ROOT, 'data', 'markets.json');

const EXPECTED = {
  BTC: ['BTC-USD', 'crypto'], ETH: ['ETH-USD', 'crypto'], SOL: ['SOL-USD', 'crypto'],
  XRP: ['XRP-USD', 'crypto'], BNB: ['BNB-USD', 'crypto'], DOGE: ['DOGE-USD', 'crypto'],
  GOLD: ['GC=F', 'commodity'], SILVER: ['SI=F', 'commodity'], COPPER: ['HG=F', 'commodity'],
  WTI: ['CL=F', 'commodity'], NATGAS: ['NG=F', 'commodity'], PLATINUM: ['PL=F', 'commodity'],
};
const DISCLAIMER = '실제 과거 가격 기반의 기술적 파동 시나리오이며, 미래 수익이나 가격을 보장하지 않습니다. 투자 판단의 참고 자료로만 활용하세요.';

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) pass++;
  else { fail++; failures.push(msg); }
}
function approx(a, b, tol = 1e-3) { return Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)); }

const raw = fs.readFileSync(DATA_FILE, 'utf8');
ok(raw.length < 3.5 * 1024 * 1024, `markets.json 크기 ${(raw.length / 1024).toFixed(0)}KB < 3.5MB`);
const data = JSON.parse(raw);
const meta = data.meta;
const assets = data.assets;

ok(assets.length === 12, `자산 12종 (실제 ${assets.length})`);
ok(meta.count === 12, 'meta.count === 12');
ok(meta.disclaimer === DISCLAIMER, '면책 문구가 요구 문구와 정확히 일치');
ok(typeof meta.asOf === 'string' && !Number.isNaN(Date.parse(meta.asOf)), 'meta.asOf 유효');
ok(Array.isArray(meta.sources) && meta.sources.length === 12, 'meta.sources 12개');
ok(meta.generatedAt && !Number.isNaN(Date.parse(meta.generatedAt)), 'meta.generatedAt 유효');

const nowSec = Date.now() / 1000;
for (const [id, [symbol, group]] of Object.entries(EXPECTED)) {
  const a = assets.find((x) => x.id === id);
  if (!a) { ok(false, `${id}: 자산 누락`); continue; }
  ok(a.symbol === symbol, `${id}: symbol ${a.symbol} === ${symbol}`);
  ok(a.group === group, `${id}: group ${a.group} === ${group}`);
  ok(a.price > 0 && Number.isFinite(a.price), `${id}: 현재가 유효 (${a.price})`);

  // 봉 데이터
  ok(Array.isArray(a.bars) && a.bars.length >= 120, `${id}: 주봉 ${a.bars?.length}개 ≥ 120`);
  let sorted = true, spacingOk = true, ohlcOk = true, finite = true;
  const diffs = [];
  for (let i = 0; i < a.bars.length; i++) {
    const [t, o, h, l, c, v] = a.bars[i];
    if (![t, o, h, l, c, v].every(Number.isFinite)) { finite = false; break; }
    const d = new Date(t * 1000);
    const negAllowed = id === 'WTI' && d.getUTCFullYear() === 2020 && d.getUTCMonth() === 3; // 2020-04-20 WTI 음수 가격(실제 역사)
    if ((o <= 0 || h <= 0 || l <= 0 || c <= 0) && !negAllowed) ohlcOk = false;
    if (h < Math.max(o, c) - 1e-9 || l > Math.min(o, c) + 1e-9) ohlcOk = false;
    if (i > 0) {
      if (a.bars[i][0] <= a.bars[i - 1][0]) sorted = false;
      diffs.push((a.bars[i][0] - a.bars[i - 1][0]) / 86400);
    }
  }
  diffs.sort((x, y) => x - y);
  const med = diffs[Math.floor(diffs.length / 2)];
  if (Math.abs(med - 7) > 0.01) spacingOk = false;
  ok(finite, `${id}: 모든 캔들 값 유한(유한수)`);
  ok(ohlcOk, `${id}: 고가≥시·종가, 저가≤시·종가 (양수 가격 — WTI 2020-04 음수 가격은 실제 기록으로 허용)`);
  ok(sorted, `${id}: 시간 오름차순`);
  ok(spacingOk, `${id}: 주봉 간격 중앙값 ${med}일 === 7일`);
  const lastT = a.bars[a.bars.length - 1][0];
  ok(Math.abs(nowSec - lastT) / 86400 <= 14, `${id}: 최신 봉이 현재 기준 14일 이내 (${((nowSec - lastT) / 86400).toFixed(1)}일 전)`);
  ok(approx(a.bars[a.bars.length - 1][4], a.price, 1e-6), `${id}: 마지막 봉 종가 === 현재가 (${a.price})`);
  ok(Math.abs(a.bars[a.bars.length - 1][4] / a.price - 1) < 1e-4, `${id}: 현재가-종가 연속`);
  ok(a.asOfSec * 1000 <= Date.now() + 60_000, `${id}: 기준 시각이 미래가 아님`);

  // 지표
  const ind = a.indicators;
  ok(ind.rsi14 >= 0 && ind.rsi14 <= 100, `${id}: RSI 0~100 (${ind.rsi14})`);
  ok(ind.atrPct > 0 && ind.atrPct < 0.6, `${id}: ATR% 타당 (${ind.atrPct})`);
  ok(ind.sma200 > 0 && ind.sma50 > 0 && ind.sma20 > 0, `${id}: 이동평균 양수`);
  ok(ind.high52 >= ind.low52, `${id}: 52주 고가 ≥ 저가`);
  ok(['decline', 'accumulation', 'recovery', 'expansion'].includes(a.stage), `${id}: stage 유효 (${a.stage})`);
  ok(a.stageConfidence >= 1 && a.stageConfidence <= 100, `${id}: stageConfidence 1~100`);
  for (const k of ['sma20', 'sma50', 'sma200', 'rsi14', 'volSma20']) {
    const arr = a.series[k];
    ok(Array.isArray(arr) && arr.length === a.bars.length, `${id}: series.${k} 길이 일치`);
    ok(arr[arr.length - 1] != null, `${id}: series.${k} 최신 값 존재`);
  }
  ok(approx(a.series.sma20[a.bars.length - 1], ind.sma20, 1e-4), `${id}: sma20 마지막 값 일치`);
  ok(approx(a.series.rsi14[a.bars.length - 1], ind.rsi14, 1e-2), `${id}: rsi14 마지막 값 일치`);

  // 피보나치
  ok(a.fib.ret.length === 5, `${id}: 피보나치 되돌림 5단계`);
  ok(a.fib.extDown.length === 2 && a.fib.extUp.length === 1, `${id}: 확장 레벨`);
  let fibInc = true;
  for (let i = 1; i < a.fib.ret.length; i++) if (a.fib.ret[i].price <= a.fib.ret[i - 1].price) fibInc = false;
  ok(fibInc && a.fib.ret.every((f) => f.price > 0), `${id}: 피보나치 가격 오름차순·양수`);
  ok(a.fib.extDown.every((f) => f.price > 0) && a.fib.extDown[0].price <= a.fib.extBase + 1e-9, `${id}: 하락 확장 양수·저점 이하`);

  // 수요/매집 구간
  const z = a.demandZone;
  ok(z.low > 0 && z.high > z.low, `${id}: 수요 구간 low<high (${z.low}~${z.high})`);
  ok(z.high <= a.price * 1.12, `${id}: 구간 상단이 현재가의 112% 이하`);
  ok(z.low >= a.cycle.low * 0.5, `${id}: 구간 하단이 사이클 저점의 50% 이상`);
  ok(typeof z.label === 'string' && z.reason.length > 0, `${id}: 구간 라벨·근거`);

  // 스윙
  ok(Array.isArray(a.pivots) && a.pivots.length >= 4, `${id}: 스윙 피벗 ${a.pivots.length}개 ≥ 4`);
  let alt = true, iAsc = true;
  for (let i = 0; i < a.pivots.length; i++) {
    const p = a.pivots[i];
    if (!Number.isFinite(p.price) || !['H', 'L'].includes(p.type)) alt = false;
    if (i > 0 && (p.i <= a.pivots[i - 1].i)) iAsc = false;
  }
  ok(alt, `${id}: 피벗 가격·유형 유효`);
  ok(iAsc, `${id}: 피벗 인덱스 오름차순`);

  // 시나리오
  const HOR = a.scenarios.base.horizonWeeks;
  ok(HOR === 78, `${id}: 지평선 78주`);
  for (const key of ['base', 'bull', 'bear']) {
    const sc = a.scenarios[key];
    ok(sc && Array.isArray(sc.points) && sc.points.length >= 4, `${id}.${key}: 경유지 4개 이상`);
    let wInc = true, positive = true, pctOk = true, tOk = true;
    for (let i = 0; i < sc.points.length; i++) {
      const p = sc.points[i];
      if (i > 0 && p.week <= sc.points[i - 1].week) wInc = false;
      if (!(p.price > 0)) positive = false;
      if (!approx(p.pct, p.price / a.price - 1, 2e-3)) pctOk = false;
      if (p.t !== a.lastBarTime + p.week * 7 * 86400) tOk = false;
    }
    ok(wInc, `${id}.${key}: 주차 오름차순`);
    ok(positive, `${id}.${key}: 목표가 양수`);
    ok(pctOk, `${id}.${key}: 변동률 계산 일치`);
    ok(tOk, `${id}.${key}: 예측 시각 = 마지막 봉 + 주차`);
    ok(sc.points[sc.points.length - 1].week === HOR, `${id}.${key}: 마지막 경유지 = ${HOR}주`);
    ok(typeof sc.summary === 'string' && sc.summary.length > 10, `${id}.${key}: 시나리오 요약 존재`);
  }
  const baseF = a.scenarios.base.points.at(-1).price;
  const bullF = a.scenarios.bull.points.at(-1).price;
  const bearF = a.scenarios.bear.points.at(-1).price;
  ok(bearF < baseF, `${id}: 약세 끝(${bearF}) < 기본 끝(${baseF})`);
  ok(bullF > baseF, `${id}: 강세 끝(${bullF}) > 기본 끝(${baseF})`);
  ok(bullF >= baseF * 1.15, `${id}: 강세 끝 ≥ 기본 끝 × 1.15`);
  ok(bearF <= baseF * 0.85, `${id}: 약세 끝 ≤ 기본 끝 × 0.85`);
  ok(bullF <= a.price * 6.5 + 1e-6 && bearF >= a.price * 0.15 - 1e-6, `${id}: 목표가 범위(현재가 15%~650%)`);

  ok(a.narrative.length === 3, `${id}: 해석 3줄`);
  ok(a.timeline.length === a.scenarios.base.points.length + 1, `${id}: 타임라인 = 현재 + 기본 경유지`);
}

// 정적 파일
for (const f of ['index.html', 'styles.css', 'app.js', 'README.md', 'scripts/fetch-and-analyze.mjs', '.github/workflows/update-markets.yml']) {
  ok(fs.existsSync(path.join(ROOT, f)), `파일 존재: ${f}`);
}
const html = fs.existsSync(path.join(ROOT, 'index.html')) ? fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8') : '';
const appJs = fs.existsSync(path.join(ROOT, 'app.js')) ? fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8') : '';
ok(html.includes('파동 레이더') && html.includes('Wave Radar'), 'index.html 제목 파동 레이더');
ok(html.includes('크립토 6') && html.includes('원자재 6'), 'index.html 그룹 탭');
ok(html.includes('data/markets.json') || appJs.includes("fetch('data/markets.json'"), 'app.js가 data/markets.json 로드');
ok(appJs.includes('sma20') && appJs.includes('sma50') && appJs.includes('sma200') && appJs.includes('rsi14'), 'app.js 지표 렌더링');
ok(!/https?:\/\/(cdn|unpkg|cdnjs)/.test(html + appJs), '외부 CDN 스크립트 없음(로컬 렌더링)');

console.log(`\n검증 결과: PASS ${pass} · FAIL ${fail}`);
if (fail) {
  console.log('\n실패 항목:');
  for (const f of failures.slice(0, 60)) console.log('  ✗ ' + f);
  process.exit(1);
} else {
  console.log('✅ 12종 자산 데이터·시나리오·정적 파일 무결성 모두 통과');
}
