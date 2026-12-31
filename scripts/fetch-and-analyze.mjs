#!/usr/bin/env node
/**
 * 파동 레이더 (Wave Radar) — 데이터 수집 + 기술적 파동 분석 엔진
 *
 * 1) Yahoo Finance Chart API에서 12개 자산의 실제 주봉 OHLCV(최근 15년)를 받아온다.
 * 2) 지표(SMA 20/50/200, RSI 14, ATR 14), ZigZag 스윙, 피보나치, 수요/매집 구간,
 *    사이클 단계(하락/매집/회복/확장), 3가지 예측 시나리오(기본/강세/약세)를 계산한다.
 * 3) 웹앱이 읽는 정적 JSON `data/markets.json`으로 저장한다.
 *
 * 사용법: node scripts/fetch-and-analyze.mjs
 * (외부 라이브러리 없음 — Node 18+ 내장 fetch만 사용)
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'markets.json');

export const ASSETS = [
  // 크립토 대표 6종
  { id: 'BTC', symbol: 'BTC-USD', nameKo: '비트코인', nameEn: 'Bitcoin', group: 'crypto', ticker: 'BTC', accent: '#f7931a' },
  { id: 'ETH', symbol: 'ETH-USD', nameKo: '이더리움', nameEn: 'Ethereum', group: 'crypto', ticker: 'ETH', accent: '#627eea' },
  { id: 'SOL', symbol: 'SOL-USD', nameKo: '솔라나', nameEn: 'Solana', group: 'crypto', ticker: 'SOL', accent: '#14f195' },
  { id: 'XRP', symbol: 'XRP-USD', nameKo: '리플', nameEn: 'XRP', group: 'crypto', ticker: 'XRP', accent: '#00aae1' },
  { id: 'BNB', symbol: 'BNB-USD', nameKo: 'BNB', nameEn: 'BNB', group: 'crypto', ticker: 'BNB', accent: '#f3ba2f' },
  { id: 'DOGE', symbol: 'DOGE-USD', nameKo: '도지코인', nameEn: 'Dogecoin', group: 'crypto', ticker: 'DOGE', accent: '#c2a633' },
  // 원자재 대표 6종
  { id: 'GOLD', symbol: 'GC=F', nameKo: '금', nameEn: 'Gold', group: 'commodity', ticker: 'GOLD', accent: '#ffd166' },
  { id: 'SILVER', symbol: 'SI=F', nameKo: '은', nameEn: 'Silver', group: 'commodity', ticker: 'SILVER', accent: '#c0c8d8' },
  { id: 'COPPER', symbol: 'HG=F', nameKo: '구리', nameEn: 'Copper', group: 'commodity', ticker: 'COPPER', accent: '#d97757' },
  { id: 'WTI', symbol: 'CL=F', nameKo: '원유(WTI)', nameEn: 'Crude Oil WTI', group: 'commodity', ticker: 'WTI', accent: '#4f8cff' },
  { id: 'NATGAS', symbol: 'NG=F', nameKo: '천연가스', nameEn: 'Natural Gas', group: 'commodity', ticker: 'NG', accent: '#60d3d9' },
  { id: 'PLATINUM', symbol: 'PL=F', nameKo: '플래티넘', nameEn: 'Platinum', group: 'commodity', ticker: 'PL', accent: '#9fb4c7' },
];

export const DISCLAIMER =
  '실제 과거 가격 기반의 기술적 파동 시나리오이며, 미래 수익이나 가격을 보장하지 않습니다. 투자 판단의 참고 자료로만 활용하세요.';

const WEEK = 7 * 24 * 3600;
const STAGE_KO = { decline: '하락', accumulation: '매집', recovery: '회복', expansion: '확장' };
const STAGE_EN = { decline: 'Decline', accumulation: 'Accumulation', recovery: 'Recovery', expansion: 'Expansion' };

/* ────────────────────────────── 유틸 ────────────────────────────── */
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sig = (x, d = 6) => (x == null || !Number.isFinite(x) ? null : Number(x.toPrecision(d)));
const pctStr = (v, d = 1) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(d)}%`;

function fmtPricePlain(p) {
  if (!Number.isFinite(p)) return '-';
  const abs = Math.abs(p);
  if (abs >= 10000) return `$${Math.round(p).toLocaleString('en-US')}`;
  if (abs >= 1000) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
  if (abs >= 100) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  if (abs >= 1) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 3 })}`;
  return `$${p.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
}

function isoDate(tSec, withTime = false) {
  const d = new Date(tSec * 1000);
  if (!withTime) return d.toISOString().slice(0, 10);
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function kstString(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} KST`;
}

function dateKo(tSec) {
  const d = new Date(tSec * 1000);
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

/* ────────────────────────────── 지표 ────────────────────────────── */
function sma(values, p) {
  const out = new Array(values.length).fill(null);
  let s = 0;
  for (let i = 0; i < values.length; i++) {
    s += values[i];
    if (i >= p) s -= values[i - p];
    if (i >= p - 1) out[i] = s / p;
  }
  return out;
}

function rsiWilder(closes, p = 14) {
  const out = new Array(closes.length).fill(null);
  let g = 0, l = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const gain = Math.max(ch, 0), loss = Math.max(-ch, 0);
    if (i <= p) {
      g += gain; l += loss;
      if (i === p) {
        g /= p; l /= p;
        out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
      }
    } else {
      g = (g * (p - 1) + gain) / p;
      l = (l * (p - 1) + loss) / p;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
  }
  return out;
}

function atrWilder(bars, p = 14) {
  const tr = bars.map((b, i) => {
    if (i === 0) return b.h - b.l;
    const pc = bars[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
  const out = new Array(bars.length).fill(null);
  let a = null, sum = 0;
  for (let i = 0; i < bars.length; i++) {
    if (i < p) {
      sum += tr[i];
      if (i === p - 1) { a = sum / p; out[i] = a; }
    } else {
      a = (a * (p - 1) + tr[i]) / p;
      out[i] = a;
    }
  }
  return out;
}

/* ────────────────────────────── ZigZag 스윙 ────────────────────────────── */
function zigzag(bars, th) {
  const pivots = [];
  let dir = 0;
  let extLow = { i: 0, price: bars[0].l };
  let extHigh = { i: 0, price: bars[0].h };
  const push = (p) => {
    const last = pivots[pivots.length - 1];
    if (last && last.type === p.type) {
      if ((p.type === 'H' && p.price > last.price) || (p.type === 'L' && p.price < last.price)) {
        pivots[pivots.length - 1] = p;
      }
    } else if (!last || p.i !== last.i) {
      pivots.push(p);
    }
  };
  for (let i = 1; i < bars.length; i++) {
    const h = bars[i].h, l = bars[i].l;
    if (dir === 0) {
      if (h > extLow.price * (1 + th)) {
        dir = 1;
        push({ ...extLow, type: 'L' });
        extHigh = { i, price: h };
      } else if (l < extHigh.price * (1 - th)) {
        dir = -1;
        push({ ...extHigh, type: 'H' });
        extLow = { i, price: l };
      } else {
        if (l < extLow.price) extLow = { i, price: l };
        if (h > extHigh.price) extHigh = { i, price: h };
      }
    } else if (dir === 1) {
      if (h > extHigh.price) extHigh = { i, price: h };
      if (l <= extHigh.price * (1 - th)) {
        push({ ...extHigh, type: 'H' });
        dir = -1;
        extLow = { i, price: l };
      }
    } else {
      if (l < extLow.price) extLow = { i, price: l };
      if (h >= extLow.price * (1 + th)) {
        push({ ...extLow, type: 'L' });
        dir = 1;
        extHigh = { i, price: h };
      }
    }
  }
  const tail = dir === 1
    ? { ...extHigh, type: 'H', live: true }
    : dir === -1
      ? { ...extLow, type: 'L', live: true }
      : null;
  return { pivots, tail, dir, threshold: th };
}

/* ────────────────────────────── 사이클 단계 판정 ────────────────────────────── */
function classifyStage(f) {
  const s = { expansion: 0, recovery: 0, accumulation: 0, decline: 0 };
  const reasons = [];
  const {
    C, sma20, sma50, sma200, rsi, rsiPrev, ddCycle, lowRef, offLow,
    ret4, ret12, slope50, structure, weeksSinceLow, atrContract, lowHolding,
  } = f;

  const below200 = C < sma200;
  const below50 = C < sma50;
  const below20 = C < sma20;
  const bearAlign = sma50 < sma200;

  // 확장 (Expansion): 이동평균 정배열 + 고점 부근 + 모멘텀 양호
  if (!below200) s.expansion += 20;
  if (sma50 > sma200) s.expansion += 15;
  if (!below50) s.expansion += 12;
  if (!below20) s.expansion += 8;
  if (slope50 > 0.01) s.expansion += 10;
  if (structure === 'up') s.expansion += 15;
  if (ddCycle > -0.20) s.expansion += 15;
  if (rsi > 55) s.expansion += 10;
  if (ret12 > 0.05) s.expansion += 10;

  // 회복 (Recovery): 하락 후 50주선 위로 복귀, 저점 대비 반등, 모멘텀 개선
  if (!below50) s.recovery += 22;
  if (sma20 > sma50) s.recovery += 12;
  if (offLow > 0.15) s.recovery += 12;
  if (ddCycle < -0.15 && ddCycle > -0.65) s.recovery += 8;
  if (rsi > 48 && rsi > rsiPrev) s.recovery += 14;
  if (ret4 > 0.02) s.recovery += 10;
  if (ret12 > 0) s.recovery += 12;
  if (structure !== 'down') s.recovery += 8;
  if (below200) s.recovery += 6;
  if (slope50 > 0) s.recovery += 10;

  // 매집 (Accumulation): 큰 하락 뒤 저점 부근에서 횡보, 변동성 축소, 저점 유지
  if (ddCycle < -0.35) s.accumulation += 18;
  if (lowRef < 0.25) s.accumulation += 20;
  if (weeksSinceLow >= 6) s.accumulation += 12;
  if (rsi >= 30 && rsi <= 58) s.accumulation += 10;
  if (below200) s.accumulation += 6;
  if (Math.abs(sma20 / sma50 - 1) < 0.06) s.accumulation += 12;
  if (atrContract) s.accumulation += 12;
  if (structure !== 'down') s.accumulation += 10;
  if (ret12 > -0.05) s.accumulation += 8;
  if (lowHolding) s.accumulation += 10;

  // 하락 (Decline): 역배열 + 낮아지는 고점/저점 + 약한 모멘텀
  if (below50) s.decline += 22;
  if (below20) s.decline += 8;
  if (bearAlign) s.decline += 14;
  if (structure === 'down') s.decline += 18;
  if (lowRef < 0.10) s.decline += 10;
  if (rsi < 45) s.decline += 10;
  if (ret12 < -0.05) s.decline += 12;
  if (slope50 < -0.01) s.decline += 10;
  if (weeksSinceLow <= 4) s.decline += 10;
  if (below50 && C < sma50 * 0.88) s.decline += 8;

  const order = ['decline', 'accumulation', 'recovery', 'expansion'];
  let stage = order[0];
  for (const k of order) if (s[k] > s[stage]) stage = k;
  const total = order.reduce((a, k) => a + s[k], 0);
  const confidence = total > 0 ? Math.round((s[stage] / total) * 100) : 25;

  // 판정 근거 요약
  if (stage === 'decline') {
    if (below50) reasons.push(`가격이 50주선(${fmtPricePlain(sma50)}) 아래`);
    if (structure === 'down') reasons.push('낮아지는 고점·저점 구조');
    if (lowRef < 0.10) reasons.push('저점 부근');
    if (rsi < 45) reasons.push(`RSI ${rsi.toFixed(1)}로 약세`);
    if (ret12 < -0.05) reasons.push(`최근 12주 ${pctStr(ret12)}`);
  } else if (stage === 'accumulation') {
    if (ddCycle < -0.35) reasons.push(`고점 대비 ${pctStr(ddCycle)} 하락`);
    if (lowRef < 0.25) reasons.push('저점 부근 횡보');
    if (atrContract) reasons.push('변동성 축소');
    if (Math.abs(sma20 / sma50 - 1) < 0.06) reasons.push('20·50주선 수렴');
  } else if (stage === 'recovery') {
    if (!below50) reasons.push('50주선 위로 복귀');
    if (offLow > 0.15) reasons.push(`저점 대비 ${pctStr(offLow)} 반등`);
    if (rsi > 48 && rsi > rsiPrev) reasons.push('RSI 상승 전환');
  } else {
    if (sma50 > sma200) reasons.push('50주선 > 200주선 정배열');
    if (structure === 'up') reasons.push('높아지는 고점·저점');
    if (ddCycle > -0.20) reasons.push('사이클 고점 부근');
  }

  return { stage, stageKo: STAGE_KO[stage], stageEn: STAGE_EN[stage], confidence, scores: s, reasons };
}

/* ────────────────────────────── 수요/매집 구간 ────────────────────────────── */
function volumeProfileNode(bars, lookback, C) {
  const slice = bars.slice(-lookback);
  const lows = slice.map((b) => b.l).filter(Number.isFinite);
  const highs = slice.map((b) => b.h).filter(Number.isFinite);
  if (!lows.length) return null;
  const pMin = Math.min(...lows), pMax = Math.max(...highs);
  if (!(pMax > pMin)) return null;
  const BINS = 32;
  const edge = (i) => pMin * Math.pow(pMax / pMin, i / BINS);
  const logRange = Math.log(pMax / pMin);
  const vols = new Array(BINS).fill(0);
  for (const b of slice) {
    const tp = (b.h + b.l + b.c) / 3;
    const idx = clamp(Math.floor((Math.log(tp / pMin) / logRange) * BINS), 0, BINS - 1);
    // 달러 거래대금(close × 거래량) 기준 — 자산 간·가격대 간 비교 가능
    vols[idx] += (b.v || 0) * b.c;
  }
  if (!vols.some((v) => v > 0)) return null;
  const curIdx = clamp(Math.floor((Math.log(clamp(C, pMin, pMax) / pMin) / logRange) * BINS), 0, BINS - 1);
  const maxVol = Math.max(...vols);
  // 현재 가격 이하 구간에서 가장 거래가 활발했던 가격대 = 가장 강한 지지(수요) 노드
  let topIdx = -1, best = 0;
  for (let i = 0; i <= curIdx; i++) {
    if (vols[i] > best) { best = vols[i]; topIdx = i; }
  }
  if (topIdx < 0 || best <= 0) return null;
  let botIdx = topIdx;
  while (botIdx > 0 && vols[botIdx - 1] >= best * 0.45) botIdx--;
  let hi = topIdx;
  while (hi < curIdx && vols[hi + 1] >= best * 0.45) hi++;
  return { low: edge(botIdx), high: edge(hi + 1), strength: Math.round((best / maxVol) * 100) };
}

function clusterLows(pivots, fromIdx, C) {
  const lows = pivots.filter((p) => p.type === 'L' && p.i >= fromIdx && p.price <= C * 1.04).slice(-5);
  if (!lows.length) return null;
  // 현재 가격과 가장 가까운 저점을 기준으로 ±10% 이내 저점 묶음
  const ref = lows[lows.length - 1].price;
  const grp = lows.filter((p) => Math.abs(p.price / ref - 1) <= 0.10);
  const prices = grp.map((p) => p.price);
  return { low: Math.min(...prices), high: Math.max(...prices), count: grp.length, indices: grp.map((p) => p.i) };
}


/* ────────────────────────────── 봉 유효성 가드 ────────────────────────────── */
// WTI 2020-04 음수 가격은 실제 역사 기록(2020-04-20 종가 -$37.63)이라 예외로 허용한다.
function isNegativePriceException(cfg, tSec) {
  if (cfg?.id !== 'WTI') return false;
  const d = new Date(tSec * 1000);
  return d.getUTCFullYear() === 2020 && d.getUTCMonth() === 3;
}

// 0 이하·비정상 OHLC 봉 방어. Yahoo가 현재 세션 부분 봉을 O=H=L=0, C=현재가로 내려주는 경우가 있어
// (2026-12-31 CME 원자재 6종) 그런 봉은 채택하지 않는다.
export function isValidBar(cfg, t, o, h, l, c) {
  if (![t, o, h, l, c].every((x) => Number.isFinite(x))) return false;
  if (!(o > 0 && h > 0 && l > 0 && c > 0) && !isNegativePriceException(cfg, t)) return false;
  if (h < Math.max(o, c) - 1e-9 || l > Math.min(o, c) + 1e-9) return false;
  return true;
}

/* ────────────────────────────── 메인 분석 ────────────────────────────── */
export function analyzeAsset(cfg, raw) {
  // raw: { symbol, meta, timestamps[], quote{o,h,l,c,v} }
  const bars = [];
  for (let i = 0; i < raw.timestamps.length; i++) {
    const t = raw.timestamps[i];
    const o = raw.quote.open[i], h = raw.quote.high[i], l = raw.quote.low[i], c = raw.quote.close[i], v = raw.quote.volume[i];
    if (!isValidBar(cfg, t, o, h, l, c)) continue;
    bars.push({ t, o, h, l, c, v: Number.isFinite(v) ? v : 0 });
  }
  bars.sort((a, b) => a.t - b.t);
  // 중복 타임스탬프 제거
  for (let i = bars.length - 1; i > 0; i--) if (bars[i].t === bars[i - 1].t) bars.splice(i - 1, 1);
  if (!bars.length) throw new Error(`${cfg.symbol}: 유효한 주봉이 없습니다`);

  const n = bars.length;
  // 현재가도 양의 유한수일 때만 병합하고, 아니면 마지막 유효 봉 종가를 그대로 쓴다.
  const rawLive = raw.meta.regularMarketPrice;
  const livePrice = Number.isFinite(rawLive) && rawLive > 0 ? rawLive : bars[n - 1].c;
  // 진행 중인 마지막 주봉은 현재가로 갱신 (실시간 가격과 캔들 연속성 유지)
  const lastBar = bars[n - 1];
  lastBar.c = livePrice;
  lastBar.h = Math.max(lastBar.h, livePrice);
  lastBar.l = Math.min(lastBar.l, livePrice);
  const weekEnd = lastBar.t + WEEK;
  const nowSec = Math.floor(Date.now() / 1000);
  const lastBarPartial = weekEnd - nowSec > 86400 * 2;

  const closes = bars.map((b) => b.c);
  const sma20A = sma(closes, 20), sma50A = sma(closes, 50), sma200A = sma(closes, 200);
  const rsiA = rsiWilder(closes, 14);
  const atrA = atrWilder(bars, 14);
  const volSmaA = sma(bars.map((b) => b.v), 20);

  const i = n - 1;
  const C = lastBar.c;
  const sma20 = sma20A[i], sma50 = sma50A[i], sma200 = sma200A[i];
  const rsi = rsiA[i] ?? 50, rsiPrev = rsiA[Math.max(0, i - 4)] ?? rsi;
  const atr = atrA[i] ?? (lastBar.h - lastBar.l);
  const atrPct = atr / C;

  // 52주 고저
  const y1 = bars.slice(-52);
  const high52 = Math.max(...y1.map((b) => b.h));
  const low52 = Math.min(...y1.map((b) => b.l));
  const high52Idx = bars.findLastIndex((b) => b.h === high52);
  const low52Idx = bars.findLastIndex((b) => b.l === low52);

  // 전체 기간 고점(ATH) 및 최근 5년 사이클 고점/저점
  const ath = Math.max(...bars.map((b) => b.h));
  const athIdx = bars.findLastIndex((b) => b.h === ath);
  const look5y = Math.min(n, 260);
  let cycleHigh = -Infinity, cycleHighIdx = -1;
  for (let k = n - look5y; k < n; k++) if (bars[k].h > cycleHigh) { cycleHigh = bars[k].h; cycleHighIdx = k; }
  let cycleLow = Infinity, cycleLowIdx = -1;
  if (cycleHighIdx <= n - 20) {
    // 고점 이후 최저점 (하락 사이클)
    for (let k = cycleHighIdx; k < n; k++) if (bars[k].l < cycleLow) { cycleLow = bars[k].l; cycleLowIdx = k; }
  } else {
    // 최근 고점이 가깝다면 상승 사이클: 고점 이전 3년 최저점을 사이클 시작점으로
    for (let k = Math.max(0, cycleHighIdx - 156); k <= cycleHighIdx; k++) if (bars[k].l < cycleLow) { cycleLow = bars[k].l; cycleLowIdx = k; }
  }

  const ddCycle = C / cycleHigh - 1;
  const dd52 = C / high52 - 1;
  const offLow = C / cycleLow - 1;
  const offLow52 = C / low52 - 1;
  const ret4 = i >= 4 ? C / closes[i - 4] - 1 : 0;
  const ret12 = i >= 12 ? C / closes[i - 12] - 1 : 0;
  const ret26 = i >= 26 ? C / closes[i - 26] - 1 : 0;
  const slope50 = i >= 8 && sma50A[i - 8] ? sma50 / sma50A[i - 8] - 1 : 0;
  const slope200 = i >= 16 && sma200A[i - 16] ? sma200 / sma200A[i - 16] - 1 : 0;

  // ATR 변동성 비교 (최근 4주 vs 최근 52주 중앙값)
  const atrPctSeries = bars.map((b, k) => (atrA[k] ? atrA[k] / b.c : null)).filter((x) => x != null);
  const recentAtr = atrPctSeries.slice(-4).reduce((a, b) => a + b, 0) / Math.min(4, atrPctSeries.length);
  const sortedAtr = [...atrPctSeries.slice(-52)].sort((a, b) => a - b);
  const medAtr = sortedAtr[Math.floor(sortedAtr.length / 2)] || atrPct;
  const atrContract = recentAtr < medAtr * 0.9;

  // ZigZag 임계값: 최근 3년 주간 ATR% 중앙값의 2.2배 (4%~12%)
  const atrWindow = atrPctSeries.slice(-156).sort((a, b) => a - b);
  const medAtr3y = atrWindow[Math.floor(atrWindow.length / 2)] || 0.05;
  const zzTh = clamp(medAtr3y * 2.2, 0.04, 0.12);
  const zz = zigzag(bars, zzTh);
  const pivots = zz.pivots;

  // 추세 구조: 최근 고점·저점 비교
  const lastHighs = pivots.filter((p) => p.type === 'H').slice(-2);
  const lastLows = pivots.filter((p) => p.type === 'L').slice(-2);
  let structure = 'mixed';
  if (lastHighs.length === 2 && lastLows.length === 2) {
    const hh = lastHighs[1].price > lastHighs[0].price * 1.01;
    const hl = lastLows[1].price > lastLows[0].price * 1.01;
    const lh = lastHighs[1].price < lastHighs[0].price * 0.99;
    const ll = lastLows[1].price < lastLows[0].price * 0.99;
    if (hh && hl) structure = 'up';
    else if (lh && ll) structure = 'down';
    else if (lowsHold(lastLows)) structure = 'mixed-hold';
  }
  const lowHolding = lastLows.length === 2 && lastLows[1].price >= lastLows[0].price * 0.98;
  const lowRef = Math.min(offLow, offLow52);
  const weeksSinceLow = n - 1 - Math.max(cycleLowIdx, low52Idx);

  const stageInfo = classifyStage({
    C, sma20, sma50, sma200, rsi, rsiPrev, ddCycle, lowRef, offLow, ret4, ret12, slope50,
    structure: structure === 'mixed-hold' ? 'mixed' : structure,
    weeksSinceLow, atrContract, lowHolding,
  });
  const stage = stageInfo.stage;
  const stageScores = stageInfo.scores;

  /* ── 피보나치 ── */
  const isPostPeak = cycleHighIdx <= n - 12 && cycleHigh > C * 1.05;
  const H = cycleHigh, L = cycleLow, range = H - L;
  const fibRet = [0.236, 0.382, 0.5, 0.618, 0.786].map((r) => ({
    ratio: r, price: L + r * range, above: L + r * range > C,
  }));
  // 하락 확장은 '마지막 하락 다리(직전 스윙 고점 → 최근 스윙 저점)' 기준 (표준 A→B 파동 확장)
  const lastLowIdx = (() => { for (let k = pivots.length - 1; k >= 0; k--) if (pivots[k].type === 'L') return k; return -1; })();
  const extLowPivot = lastLowIdx >= 0 ? pivots[lastLowIdx] : null;
  const extBase = extLowPivot ? extLowPivot.price : low52;
  let legHighPivot = null;
  for (let k = (lastLowIdx >= 0 ? lastLowIdx - 1 : pivots.length - 1); k >= 0; k--) {
    if (pivots[k].type === 'H' && pivots[k].price > extBase * 1.02) { legHighPivot = pivots[k]; break; }
  }
  const legDrop = Math.max((legHighPivot ? legHighPivot.price : H) - extBase, 0);
  const fibExtDown = [1.272, 1.618].map((r) => ({ ratio: r, price: Math.max(extBase * 0.45, extBase - (r - 1) * legDrop) }));
  const fibExtUp = [{ ratio: 1.272, price: L + 1.272 * range }];
  const fib = {
    mode: isPostPeak ? 'retracement' : 'extension',
    high: H, highIdx: cycleHighIdx, low: L, lowIdx: cycleLowIdx,
    extBase: sig(extBase, 6), legHigh: legHighPivot ? legHighPivot.price : null, legDrop: sig(legDrop, 5),
    ret: fibRet.map((f) => ({ ratio: f.ratio, price: sig(f.price, 6) })),
    extDown: fibExtDown.map((f) => ({ ratio: f.ratio, price: sig(f.price, 6) })),
    extUp: fibExtUp.map((f) => ({ ratio: f.ratio, price: sig(f.price, 6) })),
  };

  /* ── 수요/매집 구간 ── */
  const lookback = Math.min(n, 156);
  const cluster = clusterLows(pivots, n - lookback, C);
  const volNode = volumeProfileNode(bars, lookback, C);
  let zoneTop, zoneBottom;
  const zoneReasons = [];
  if (cluster) {
    zoneTop = cluster.high * 1.015;
    zoneBottom = cluster.low * 0.95;
    zoneReasons.push(`최근 스윙 저점 ${cluster.count}개 밀집`);
  } else {
    zoneTop = Math.min(L * 0.99, C * 0.97);
    zoneBottom = L * 0.85;
    zoneReasons.push('사이클 저점 기준');
  }
  if (stage === 'decline') {
    zoneTop = Math.min(zoneTop, C * 0.985);
  } else if (stage === 'accumulation') {
    // 현재 가격이 구간 안에 들어오도록 위쪽을 살짝 올림
    zoneTop = Math.max(zoneTop, C * 1.02);
    zoneBottom = Math.min(zoneBottom, C * 0.9);
  } else {
    // 회복/확장: 현재가 아래 지지 구간
    zoneTop = Math.min(zoneTop, C * 0.96);
  }
  if (volNode) {
    zoneReasons.push(`거래량 집중대 ${fmtPricePlain(volNode.low)}~${fmtPricePlain(volNode.high)}`);
    if (volNode.low < zoneTop && volNode.low > zoneBottom * 0.7) zoneBottom = Math.min(zoneBottom, volNode.low * 0.98);
    else if (volNode.high < zoneTop && volNode.high > zoneBottom) zoneTop = Math.max(zoneBottom * 1.05, volNode.high);
  }
  // 폭 제한: 현재가의 6% ~ 28%
  const maxW = C * 0.28, minW = C * 0.06;
  if (zoneTop - zoneBottom > maxW) zoneBottom = zoneTop - maxW;
  if (zoneTop - zoneBottom < minW) zoneBottom = Math.max(C * 0.15, zoneTop - minW);
  if (zoneBottom <= 0 || !(zoneTop > zoneBottom)) { zoneTop = C * 0.93; zoneBottom = C * 0.82; }
  const demandZone = {
    low: sig(zoneBottom, 6), high: sig(zoneTop, 6),
    label: stage === 'decline' || stage === 'accumulation' ? '매집·수요 구간 (Accumulation Zone)' : '수요 구간 (Demand Zone)',
    shortLabel: stage === 'decline' || stage === 'accumulation' ? '매집 구간' : '수요 구간',
    reason: zoneReasons.join(' + '),
    volNode: volNode ? { low: sig(volNode.low, 6), high: sig(volNode.high, 6), strength: volNode.strength } : null,
    startIdx: Math.max(0, n - 26),
  };

  /* ── 스윙 피벗 목록 (차트 라벨용) ── */
  const swingPivots = pivots.map((p, k) => {
    const prev = pivots[k - 1];
    const amp = prev ? (p.price / prev.price - 1) : 0;
    let role = null;
    if (p.i === cycleHighIdx) role = 'cycle-high';
    else if (p.i === cycleLowIdx) role = 'cycle-low';
    else if (p.i === high52Idx) role = 'high52';
    else if (p.i === low52Idx) role = 'low52';
    return { i: p.i, t: bars[p.i].t, price: sig(p.price, 6), type: p.type, amp: sig(amp, 4), role };
  });
  if (zz.tail && zz.tail.i > (pivots[pivots.length - 1]?.i ?? -1)) {
    swingPivots.push({
      i: zz.tail.i, t: bars[zz.tail.i].t, price: sig(zz.tail.price, 6),
      type: zz.tail.type, amp: null, role: null, live: true,
    });
  }

  /* ── 시나리오 빌더 ── */
  const scenarios = buildScenarios({
    C, stage, bars, pivots, sma20, sma50, sma200, rsi, atr, atrPct,
    high52, low52, cycleHigh, cycleLow, cycleHighIdx, cycleLowIdx,
    fibRet, fibExtDown, fibExtUp, demandZone, isPostPeak, n,
  });

  /* ── 서술 · 타임라인 · 지표 요약 ── */
  const rsiWord = rsi < 30 ? '과매도권' : rsi < 45 ? '약세 구간' : rsi < 55 ? '중립 구간' : rsi < 70 ? '강세 구간' : '과매수권';
  const alignWord = sma50 > sma200 ? '정배열' : '역배열';
  const vs200 = C / sma200 - 1;
  const baseFinal = scenarios.base.points[scenarios.base.points.length - 1];
  const bullFinal = scenarios.bull.points[scenarios.bull.points.length - 1];
  const bearFinal = scenarios.bear.points[scenarios.bear.points.length - 1];

  const narrative = [
    `${dateKo(bars[cycleHighIdx].t)} 고점 ${fmtPricePlain(cycleHigh)} 대비 ${pctStr(ddCycle)} 내려온 ${fmtPricePlain(C)}로, 200주 이동평균(${fmtPricePlain(sma200)})보다 ${pctStr(vs200)} ${vs200 < 0 ? '아래' : '위'}에 있습니다.`,
    `20주선(${fmtPricePlain(sma20)})·50주선(${fmtPricePlain(sma50)})은 ${alignWord}이고 최근 12주 흐름은 ${pctStr(ret12)}, 주봉 RSI(14)는 ${rsi.toFixed(1)}로 ${rsiWord}입니다. 판정: ‘${stageInfo.stageKo}(${stageInfo.stageEn})’ — ${stageInfo.reasons.join(', ') || '추세 혼조'}.`,
    `기본 시나리오는 ${scenarios.base.summary}. 강세 시 ${fmtPricePlain(bullFinal.price)}(${pctStr(bullFinal.pct)}), 약세 시 ${fmtPricePlain(bearFinal.price)}(${pctStr(bearFinal.pct)})까지 열어 둡니다.`,
  ];

  const timeline = [
    { label: '현재', price: sig(C, 6), pct: 0, week: 0, t: lastBar.t },
    ...scenarios.base.points.map((p) => ({ label: p.label, price: p.price, pct: p.pct, week: p.week, t: p.t })),
  ];

  const indicators = {
    rsi14: sig(rsi, 4), rsiWord,
    sma20: sig(sma20, 6), sma50: sig(sma50, 6), sma200: sig(sma200, 6),
    vs200: sig(vs200, 4), alignWord,
    high52: sig(high52, 6), low52: sig(low52, 6), dd52: sig(dd52, 4), offLow52: sig(offLow52, 4),
    atr14: sig(atr, 6), atrPct: sig(atrPct, 4),
    ret4: sig(ret4, 4), ret12: sig(ret12, 4), ret26: sig(ret26, 4),
    slope50: sig(slope50, 4), slope200: sig(slope200, 4),
    structure, threshold: sig(zzTh, 3),
  };

  // 차트용 지표 배열 (bars와 같은 길이, null 허용)
  const series = {
    sma20: sma20A.map((x) => sig(x, 5)),
    sma50: sma50A.map((x) => sig(x, 5)),
    sma200: sma200A.map((x) => sig(x, 5)),
    rsi14: rsiA.map((x) => sig(x, 4)),
    atr14: atrA.map((x) => sig(x, 5)),
    volSma20: volSmaA.map((x) => sig(x, 5)),
  };

  const asOfSec = Number.isFinite(raw.meta.regularMarketTime) ? raw.meta.regularMarketTime : lastBar.t;
  const prevClose = n >= 2 ? bars[n - 2].c : C;
  const changePct = C / prevClose - 1;

  return {
    id: cfg.id, symbol: cfg.symbol, ticker: cfg.ticker, nameKo: cfg.nameKo, nameEn: cfg.nameEn,
    group: cfg.group, accent: cfg.accent, currency: raw.meta.currency || 'USD', exchange: raw.meta.fullExchangeName || raw.meta.exchangeName || '',
    price: sig(C, 6), changePct: sig(changePct, 4),
    asOf: new Date(asOfSec * 1000).toISOString(), asOfSec,
    lastBarTime: lastBar.t, lastBarPartial,
    barCount: n, firstBarTime: bars[0].t,
    bars: bars.map((b) => [b.t, sig(b.o, 6), sig(b.h, 6), sig(b.l, 6), sig(b.c, 6), Math.round(b.v || 0)]),
    series,
    cycle: {
      high: sig(cycleHigh, 6), highTime: bars[cycleHighIdx].t, highIdx: cycleHighIdx,
      low: sig(cycleLow, 6), lowTime: bars[cycleLowIdx].t, lowIdx: cycleLowIdx,
      ath: sig(ath, 6), athTime: bars[athIdx].t,
      ddCycle: sig(ddCycle, 4), offLow: sig(offLow, 4), isPostPeak,
    },
    stage: stageInfo.stage, stageKo: stageInfo.stageKo, stageEn: stageInfo.stageEn, stageConfidence: stageInfo.confidence, stageReasons: stageInfo.reasons, stageScores,
    indicators, fib, demandZone, pivots: swingPivots, scenarios, narrative, timeline,
  };
}

function lowsHold(lastLows) {
  return lastLows.length === 2 && lastLows[1].price >= lastLows[0].price * 0.98;
}

/* ────────────────────────────── 시나리오 빌더 ────────────────────────────── */
function buildScenarios(ctx) {
  const { C, stage, bars, pivots, sma20, sma50, sma200, cycleHigh, cycleLow, fibRet, fibExtDown, fibExtUp, demandZone, n } = ctx;

  const lastT = bars[n - 1].t;
  const HORIZON = 78; // 예측 지평선: 78주 (약 1년 6개월)
  const H = cycleHigh;
  const zTop = demandZone.high, zBot = demandZone.low;
  const zoneMid = (zTop + zBot) / 2;
  const f236 = fibRet[0].price, f382 = fibRet[1].price, f500 = fibRet[2].price, f618 = fibRet[3].price, f786 = fibRet[4].price;
  const e1272 = fibExtDown[0].price;
  const u1272 = fibExtUp[0].price;

  // 저항/지지 후보: 피보나치 되돌림 + 이동평균 + 최근 3년 스윙 고점·저점
  const fibAbove = fibRet.map((f) => f.price).filter((p) => p > C * 1.05);
  const fibBelow = fibRet.map((f) => f.price).filter((p) => p < C * 0.95);
  const masAbove = [sma20, sma50, sma200].filter((p) => p > C * 1.04);
  const masBelow = [sma20, sma50, sma200].filter((p) => p < C * 0.96);
  const pivHighAbove = pivots.filter((p) => p.type === 'H' && p.price > C * 1.05 && p.i >= n - 156).map((p) => p.price);
  const pivLowBelow = pivots.filter((p) => p.type === 'L' && p.price < C * 0.95 && p.i >= n - 156).map((p) => p.price);
  const dedupe = (arr) => {
    const sorted = [...arr].sort((a, b) => a - b), out = [];
    for (const v of sorted) if (!out.length || v / out[out.length - 1] > 1.025) out.push(v);
    return out;
  };
  const resistances = dedupe([...fibAbove, ...masAbove, ...pivHighAbove]);
  const supports = dedupe([...fibBelow, ...masBelow, ...pivLowBelow]).reverse(); // 가까운 순(내림차순)
  const resAt = (p, gap = 1.03) => resistances.find((x) => x > p * gap);
  const supAt = (p, gap = 0.97) => supports.find((x) => x < p * gap);

  // 가격 클램프: 현재가의 15% ~ 650% 범위
  const clampP = (p, lo = 0.15, hi = 6.5) => clamp(p, C * lo, C * hi);
  const build = (spec, weekFracs, summary) => {
    const points = spec.map((s, i) => {
      const week = Math.max(2, Math.round(HORIZON * weekFracs[i]));
      const price = sig(clampP(s.price), 6);
      return {
        week, t: lastT + week * WEEK, price, label: s.label, kind: s.kind || 'target',
        pct: sig(price / C - 1, 4),
      };
    });
    return { summary, horizonWeeks: HORIZON, points };
  };
  const setFinal = (sc, price) => {
    const p = sc.points[sc.points.length - 1];
    p.price = sig(clampP(price), 6);
    p.pct = sig(p.price / C - 1, 4);
  };
  const num = (p) => fmtPricePlain(p);

  /* ───────── 하락 (Decline): 반등 → 매집 구간 → 저점 탐색 → 회복 ───────── */
  if (stage === 'decline') {
    const bounce1 = clamp(resAt(C, 1.05) ?? H, C * 1.05, C * 1.7);
    const midBounce = clamp(zTop + 0.28 * (bounce1 - zTop), zTop * 1.02, Math.max(zTop * 1.04, bounce1 * 0.94));
    const rec1 = Math.max(f236, bounce1);
    const baseFinal = clamp(Math.max(f382, rec1 * 1.06), C * 1.1, C * 4.5);
    const base = build([
      { price: bounce1, label: '1차 반등 (저항 확인)', kind: 'pivot' },
      { price: zTop, label: '매집 구간 진입', kind: 'pivot' },
      { price: midBounce, label: '재반등 (눌림 저항)', kind: 'pivot' },
      { price: zBot, label: '매집 구간 하단 · 저점 탐색', kind: 'low' },
      { price: rec1, label: '회복 시도', kind: 'pivot' },
      { price: baseFinal, label: '회복 1차 목표 (피보나치 0.382)', kind: 'target' },
    ], [0.12, 0.26, 0.38, 0.52, 0.68, 1.0],
    `약세 흐름이 이어지며 ${num(bounce1)} 부근 1차 반등 후 ${num(zTop)}~${num(zBot)} 매집 구간에서 저점을 다지고, ${num(rec1)}~${num(baseFinal)}까지 회복을 시도하는 경로`);

    {
      const bu1 = clamp(Math.max(bounce1 * 1.04, resAt(bounce1 * 1.03) ?? f236), C * 1.06, C * 1.9);
      const bu2 = clamp(bu1 * 0.95, C * 1.02, bu1);
      const bu3 = clamp(Math.max(f500, bu1 * 1.2), bu2 * 1.08, C * 3.5);
      const bu4 = clamp(Math.max(f618, f786 * 0.9, H * 0.9), bu3 * 1.06, C * 5);
      const bu5 = Math.max(H * 1.05, f786 * 1.1, bu4 * 1.06);
      const bull = build([
        { price: bu1, label: '저항 돌파 (강세 전환)', kind: 'breakout' },
        { price: bu2, label: '돌파 확인 (리테스트)', kind: 'pivot' },
        { price: bu3, label: '추세 반전 확장', kind: 'pivot' },
        { price: bu4, label: '사이클 고점 회복', kind: 'target' },
        { price: bu5, label: '상방 확장 목표', kind: 'target' },
      ], [0.12, 0.22, 0.42, 0.66, 1.0],
      `${num(bu1)} 저항을 돌파해 추세를 뒤집고 ${num(bu3)}~${num(clampP(bu5))}까지 회복하는 강세 경로`);
      setFinal(bull, Math.max(bull.points.at(-1).price, baseFinal * 1.22));
      if (bull.points.at(-2).price > bull.points.at(-1).price) bull.points.at(-2).price = sig(bull.points.at(-1).price * 0.9, 6), (bull.points.at(-2).pct = sig(bull.points.at(-2).price / C - 1, 4));
      bull.points.forEach((p, k) => { if (k > 0 && p.price < bull.points[k - 1].price * (p.kind === 'pivot' ? 0.9 : 1)) { p.price = sig(bull.points[k - 1].price * (p.kind === 'pivot' ? 0.95 : 1.08), 6); p.pct = sig(p.price / C - 1, 4); } });

      const be1 = zBot * 0.94;
      const be2 = zBot * 0.99;
      const be3 = Math.min(e1272, be1 * 0.87);
      const be4 = clamp(be3 * 0.84, C * 0.15, be3 * 0.9);
      const bear = build([
        { price: be1, label: '매집 구간 하단 이탈', kind: 'breakdown' },
        { price: be2, label: '반등 실패 (저항 확인)', kind: 'pivot' },
        { price: be3, label: '하락 확장 (피보나치 1.272)', kind: 'low' },
        { price: be3 * 1.05, label: '약한 반등', kind: 'pivot' },
        { price: be4, label: '약세 최종 목표', kind: 'target' },
      ], [0.12, 0.24, 0.55, 0.80, 1.0],
      `${num(zBot)} 지지가 무너지면 ${num(be3)}~${num(be4)}(피보나치 확장)까지 추가 하락하는 약세 경로`);
      setFinal(bear, Math.min(bear.points.at(-1).price, baseFinal * 0.85));
      return { base, bull, bear };
    }
  }

  /* ───────── 매집 (Accumulation): 구간 확인 → 돌파 시도 → 회복 ───────── */
  if (stage === 'accumulation') {
    const res1 = clamp(resAt(C, 1.04) ?? f236, C * 1.04, C * 1.6);
    const res2 = clamp(resAt(res1 * 1.03) ?? Math.max(f382, res1 * 1.2), res1 * 1.06, C * 3.5);
    const res3 = clamp(Math.max(resAt(res2 * 1.03) ?? f500, res2 * 1.1), res2 * 1.05, C * 4.5);
    const b1 = Math.max(zTop, C * 1.01);
    const b2 = Math.max(res1, b1 * 1.05);
    const b3 = clamp(zoneMid, zBot * 1.03, b1 * 0.99);
    const b4 = Math.max(res2, b3 * 1.15);
    const b5 = Math.max(res3, b4 * 1.06);
    const b6 = clamp(Math.max(res3 * 1.1, f500, sma200), b5 * 1.03, C * 5);
    const base = build([
      { price: b1, label: '구간 상단 재테스트', kind: 'pivot' },
      { price: b2, label: '저항 돌파 시도', kind: 'breakout' },
      { price: b3, label: '눌림 지지 확인', kind: 'pivot' },
      { price: b4, label: '회복 전환 (피보나치 0.236)', kind: 'pivot' },
      { price: b5, label: '회복 확장 (피보나치 0.382)', kind: 'pivot' },
      { price: b6, label: '기본 시나리오 목표 (0.5 · 200주선)', kind: 'target' },
    ], [0.10, 0.24, 0.36, 0.50, 0.66, 1.0],
    `${num(zBot)}~${num(zTop)} 매집 구간을 지지로 확인한 뒤 ${num(b2)} 저항을 돌파해 ${num(b6)}까지 회복하는 경로`);

    {
      const bu1 = clamp(Math.max(f236, b2 * 1.04), C * 1.08, C * 3.5);
      const bu2 = clamp(bu1 * 0.95, C * 1.03, bu1);
      const bu3 = clamp(Math.max(f500, sma50, bu1 * 1.18), bu2 * 1.08, C * 4.2);
      const bu4 = clamp(Math.max(f618, f786 * 0.9, H * 0.92), bu3 * 1.06, C * 5.5);
      const bu5 = Math.max(H * 1.05, f786 * 1.1, bu4 * 1.06);
      const bull = build([
        { price: bu1, label: '저항 돌파 (강세 전환)', kind: 'breakout' },
        { price: bu2, label: '돌파 확인 (리테스트)', kind: 'pivot' },
        { price: bu3, label: '추세 반전 확장', kind: 'pivot' },
        { price: bu4, label: '사이클 고점 회복', kind: 'target' },
        { price: bu5, label: '상방 확장 목표', kind: 'target' },
      ], [0.12, 0.22, 0.42, 0.66, 1.0],
      `${num(bu1)} 돌파 후 ${num(clampP(bu4))}~${num(clampP(bu5))}까지 확장하는 강세 경로`);
      setFinal(bull, Math.max(bull.points.at(-1).price, baseFinalOf(base) * 1.25));
      if (bull.points.at(-2).price > bull.points.at(-1).price) { const p = bull.points.at(-2); p.price = sig(bull.points.at(-1).price * 0.9, 6); p.pct = sig(p.price / C - 1, 4); }
      bull.points.forEach((p, k) => { if (k > 0 && p.price < bull.points[k - 1].price * (p.kind === 'pivot' ? 0.9 : 1)) { p.price = sig(bull.points[k - 1].price * (p.kind === 'pivot' ? 0.95 : 1.08), 6); p.pct = sig(p.price / C - 1, 4); } });

      const be1 = clamp(zBot * 0.94, C * 0.3, C * 0.98);
      const be2 = clamp(zBot * 0.99, C * 0.3, be1 * 1.06);
      const be3 = Math.min(e1272, be1 * 0.87);
      const be4 = clamp(be3 * 0.84, C * 0.15, be3 * 0.9);
      const bear = build([
        { price: be1, label: '구간 하단 이탈', kind: 'breakdown' },
        { price: be2, label: '반등 실패 (저항 확인)', kind: 'pivot' },
        { price: be3, label: '하락 확장 (피보나치 1.272)', kind: 'low' },
        { price: be3 * 1.05, label: '약한 반등', kind: 'pivot' },
        { price: be4, label: '약세 최종 목표', kind: 'target' },
      ], [0.12, 0.24, 0.55, 0.80, 1.0],
      `${num(zBot)} 이탈 시 ${num(be3)}~${num(be4)}까지 추가 하락하는 약세 경로`);
      setFinal(bear, Math.min(bear.points.at(-1).price, baseFinalOf(base) * 0.85));
      return { base, bull, bear };
    }
  }

  /* ───────── 회복 (Recovery) ───────── */
  if (stage === 'recovery') {
    const p1 = clamp(Math.max(supAt(C) ?? sma20, C * 0.9), C * 0.72, C * 0.98);
    const p2 = clamp(resAt(C, 1.04) ?? Math.max(sma50, f382), C * 1.04, C * 1.5);
    const p3 = clamp(p1 * 1.03, p1, p2 * 0.95);
    const p4 = clamp(Math.max(f618, sma50), p2 * 1.03, C * 2.2);
    const p5 = clamp(Math.max(f786, p4 * 1.08), p4 * 1.03, C * 2.8);
    const p6 = clamp(Math.max(H * 0.98, f786, p5 * 1.06), p5 * 1.03, C * 3.2);
    const base = build([
      { price: p1, label: '눌림목 (지지 확인)', kind: 'pivot' },
      { price: p2, label: '1차 저항 테스트', kind: 'pivot' },
      { price: p3, label: '되돌림 지지', kind: 'pivot' },
      { price: p4, label: '추세 확장', kind: 'pivot' },
      { price: p5, label: '회복 확장', kind: 'pivot' },
      { price: p6, label: '기본 시나리오 목표', kind: 'target' },
    ], [0.12, 0.25, 0.37, 0.55, 0.80, 1.0],
    `${num(p1)} 눌림목을 지지로 삼아 ${num(p2)} 저항을 넘고 ${num(p4)}~${num(p6)}까지 회복을 이어 가는 경로`);

    {
      const bu1 = clamp(p2 * 1.04, C * 1.06, C * 1.7);
      const bu2 = clamp(Math.max(f786, H, p2 * 1.2), bu1 * 1.05, C * 2.8);
      const bu3 = clamp(Math.max(H * 1.1, u1272 * 0.85), bu2 * 1.05, C * 3.6);
      const bu4 = Math.max(u1272, H * 1.25, bu3 * 1.06);
      const bull = build([
        { price: bu1, label: '저항 돌파', kind: 'breakout' },
        { price: clamp(bu1 * 0.97, C * 1.03, bu1), label: '리테스트', kind: 'pivot' },
        { price: bu2, label: '강세 확장', kind: 'pivot' },
        { price: bu3, label: '사이클 고점 회복', kind: 'target' },
        { price: bu4, label: '상방 확장 목표', kind: 'target' },
      ], [0.12, 0.22, 0.46, 0.72, 1.0],
      `${num(bu1)} 돌파 후 ${num(clampP(bu2))}~${num(clampP(bu4))}까지 확장하는 강세 경로`);
      setFinal(bull, Math.max(bull.points.at(-1).price, baseFinalOf(base) * 1.22));

      const be1 = clamp(p1 * 0.93, C * 0.5, C * 0.98);
      const be2 = clamp(supAt(be1 * 0.98) ?? cycleLow, C * 0.35, be1 * 0.95);
      const be3 = clamp(be2 * 1.05, be2, be1);
      const be4 = clamp(be2 * 0.85, C * 0.15, be2 * 0.92);
      const bear = build([
        { price: be1, label: '지지 이탈', kind: 'breakdown' },
        { price: clamp(be2 * 1.03, be1 * 0.97, be2 * 1.1), label: '반등 실패', kind: 'pivot' },
        { price: be2, label: '하락 전환', kind: 'low' },
        { price: be3, label: '약한 반등', kind: 'pivot' },
        { price: be4, label: '약세 최종 목표', kind: 'target' },
      ], [0.12, 0.24, 0.52, 0.78, 1.0],
      `${num(p1)} 이탈 시 ${num(be2)}~${num(be4)}까지 되돌림하는 약세 경로`);
      setFinal(bear, Math.min(bear.points.at(-1).price, baseFinalOf(base) * 0.85));
      return { base, bull, bear };
    }
  }

  /* ───────── 확장 (Expansion): 눌림목 → 전고점 돌파 → 확장 ───────── */
  const p1 = clamp(Math.max(supAt(C) ?? sma20, C * 0.9), C * 0.75, C * 0.98);
  const p2 = clamp(Math.max(H, C * 1.06), C * 1.05, C * 2);
  const p3 = clamp(Math.max(p1 * 1.03, p2 * 0.93), p1, p2 * 0.96);
  const p4 = clamp(p2 * 1.1, p2 * 1.03, C * 2.6);
  const p5 = clamp(Math.max(u1272, p2 * 1.25), p4 * 1.03, C * 3.2);
  const base = build([
    { price: p1, label: '눌림목 (20주선)', kind: 'pivot' },
    { price: p2, label: '전고점 돌파', kind: 'breakout' },
    { price: p3, label: '되돌림 확인', kind: 'pivot' },
    { price: p4, label: '확장 1차', kind: 'pivot' },
    { price: p5, label: '기본 시나리오 목표', kind: 'target' },
  ], [0.12, 0.25, 0.37, 0.58, 1.0],
  `${num(p1)} 눌림목 후 전고점 ${num(p2)}을 돌파해 ${num(p5)}까지 확장하는 경로`);

  const bu1 = clamp(p2 * 1.05, C * 1.08, C * 2);
  const bu2 = clamp(p4 * 1.12, bu1 * 1.05, C * 3);
  const bu3 = clamp(p5 * 1.1, bu2 * 1.05, C * 3.6);
  const bu4 = clamp(p5 * 1.3, bu3 * 1.05, C * 4.5);
  const bull = build([
    { price: bu1, label: '강한 돌파', kind: 'breakout' },
    { price: clamp(bu1 * 0.96, C * 1.03, bu1), label: '리테스트', kind: 'pivot' },
    { price: bu2, label: '추세 가속', kind: 'pivot' },
    { price: clamp(bu2 * 1.05, bu2, bu3), label: '확장 지속', kind: 'pivot' },
    { price: bu4, label: '상방 확장 목표', kind: 'target' },
  ], [0.12, 0.22, 0.46, 0.70, 1.0],
  `${num(p2)} 돌파를 이어 ${num(bu4)} 부근까지 확장하는 강세 경로`);
  setFinal(bull, Math.max(bull.points.at(-1).price, baseFinalOf(base) * 1.22));

  const be1 = clamp(p1 * 0.93, C * 0.6, C * 0.98);
  const be2 = clamp(Math.min(sma50, be1 * 0.95), C * 0.45, be1 * 0.95);
  const be3 = clamp(be2 * 1.05, be2, be1);
  const be4 = clamp(Math.min(sma200, be2 * 0.88), C * 0.3, be2 * 0.92);
  const bear = build([
    { price: be1, label: '20주선 이탈', kind: 'breakdown' },
    { price: clamp(be2 * 1.03, be1 * 0.97, be2 * 1.1), label: '반등 실패', kind: 'pivot' },
    { price: be2, label: '추세 훼손 (50주선)', kind: 'low' },
    { price: be3, label: '약한 반등', kind: 'pivot' },
    { price: be4, label: '약세 최종 목표 (200주선)', kind: 'target' },
  ], [0.12, 0.24, 0.52, 0.78, 1.0],
  `${num(p1)} 이탈 시 ${num(be2)}~${num(be4)}까지 되돌림하는 약세 경로`);
  setFinal(bear, Math.min(bear.points.at(-1).price, baseFinalOf(base) * 0.85));
  return { base, bull, bear };
}

function baseFinalOf(sc) {
  return sc.points[sc.points.length - 1].price;
}


/* ────────────────────────────── 데이터 수집 ────────────────────────────── */
async function fetchYahoo(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=15y&interval=1wk&includePrePost=false`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WaveRadar/1.0)', Accept: 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const r = json?.chart?.result?.[0];
      if (!r || !Array.isArray(r.timestamp) || !r.indicators?.quote?.[0]) throw new Error('empty chart result');
      if (json.chart.error) throw new Error(json.chart.error.description || 'chart error');
      return r;
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1200 * attempt));
    }
  }
  throw new Error(`Yahoo Finance ${symbol} fetch failed: ${lastErr?.message}`);
}

function validateRaw(cfg, r) {
  const ts = r.timestamp, q = r.indicators.quote[0];
  if (ts.length < 120) throw new Error(`${cfg.symbol}: 주봉 데이터가 너무 적습니다 (${ts.length})`);
  const diffs = [];
  for (let i = 1; i < ts.length; i++) diffs.push(Math.round((ts[i] - ts[i - 1]) / 86400));
  diffs.sort((a, b) => a - b);
  const medDiff = diffs[Math.floor(diffs.length / 2)];
  if (medDiff !== 7) throw new Error(`${cfg.symbol}: 주봉 간격이 7일이 아닙니다 (${medDiff}일)`);
  const lastT = ts[ts.length - 1];
  const ageDays = (Date.now() / 1000 - lastT) / 86400;
  if (ageDays > 21) throw new Error(`${cfg.symbol}: 최신 봉이 오래되었습니다 (${Math.round(ageDays)}일 전)`);
  const price = r.meta.regularMarketPrice;
  if (!Number.isFinite(price) || price <= 0) throw new Error(`${cfg.symbol}: 현재가 없음`);
  const lastClose = q.close[ts.length - 1];
  if (!Number.isFinite(lastClose) || lastClose <= 0) throw new Error(`${cfg.symbol}: 마지막 종가 없음`);
  const gap = Math.abs(price / lastClose - 1);
  if (gap > 0.15) throw new Error(`${cfg.symbol}: 현재가(${price})와 마지막 종가(${lastClose}) 괴리 ${(gap * 100).toFixed(1)}%`);
  return { bars: ts.length, medDiff, firstDate: isoDate(ts[0]), lastDate: isoDate(lastT), gap };
}

/* ────────────────────────────── 실행 ────────────────────────────── */
async function main() {
  const results = [];
  const sources = [];
  for (const cfg of ASSETS) {
    process.stdout.write(`• ${cfg.id} (${cfg.symbol}) … `);
    const r = await fetchYahoo(cfg.symbol);
    const v = validateRaw(cfg, r);
    const asset = analyzeAsset(cfg, {
      timestamps: r.timestamp,
      quote: r.indicators.quote[0],
      meta: r.meta,
    });
    results.push(asset);
    sources.push({
      id: cfg.id, symbol: cfg.symbol, name: cfg.nameKo, exchange: asset.exchange,
      currency: asset.currency, bars: v.bars, firstBar: v.firstDate, lastBar: v.lastDate,
      asOf: asset.asOf, price: asset.price, weeklySpacingDays: v.medDiff,
    });
    console.log(`${fmtPricePlain(asset.price)} · ${asset.stageKo}(${asset.stageEn}) · 봉 ${v.bars}개 ${v.firstDate}~${v.lastDate} · 현재가-종가 괴리 ${(v.gap * 100).toFixed(2)}%`);
    await new Promise((r2) => setTimeout(r2, 300));
  }

  const latestAsOf = results.map((a) => a.asOfSec).sort((a, b) => b - a)[0];
  const payload = {
    meta: {
      title: '파동 레이더 (Wave Radar)',
      subtitle: '크립토 6종 · 원자재 6종 실제 주봉 가격 기반 파동 예측',
      generatedAt: new Date().toISOString(),
      generatedAtKst: kstString(new Date()),
      asOf: new Date(latestAsOf * 1000).toISOString(),
      asOfKst: kstString(new Date(latestAsOf * 1000)),
      source: 'Yahoo Finance Chart API — 주봉 OHLCV 15년 (range=15y&interval=1wk)',
      sourceUrl: 'https://finance.yahoo.com/',
      count: results.length,
      disclaimer: DISCLAIMER,
      methodology: {
        indicators: 'SMA 20/50/200주, RSI(14), ATR(14), 52주 고저',
        swings: 'ZigZag 스윙(최근 3년 주간 ATR 중앙값 × 2.2, 4~12% 임계)',
        fib: '사이클 고점→저점 피보나치 되돌림(0.236~0.786)·확장(1.272·1.618)',
        zone: '최근 3년 스윙 저점 밀집 + 거래량 프로파일 집중대',
        scenarios: '기본/강세/약세 3가지 경로, 78주 지평선, 실제 과거 파동 진폭·피보나치·이동평균 기반',
      },
      sources,
    },
    assets: results,
  };

  await fs.mkdir(path.dirname(OUT_FILE), { recursive: true });
  await fs.writeFile(OUT_FILE, JSON.stringify(payload));
  const sizeKb = Math.round((await fs.stat(OUT_FILE)).size / 1024);
  console.log(`\n✅ 저장: ${path.relative(process.cwd(), OUT_FILE) || OUT_FILE} (${sizeKb} KB, 자산 ${results.length}종, 기준 ${payload.meta.asOfKst})`);

  // 요약 표
  console.log('\nID       현재가          단계          고점대비    RSI   기본끝     강세끝     약세끝     매집구간');
  for (const a of results) {
    const b = a.scenarios.base.points.at(-1), bu = a.scenarios.bull.points.at(-1), be = a.scenarios.bear.points.at(-1);
    console.log(
      `${a.id.padEnd(8)} ${fmtPricePlain(a.price).padEnd(14)} ${(a.stageKo + '(' + a.stageEn + ')').padEnd(16)} ${pctStr(a.cycle.ddCycle).padEnd(9)} ${a.indicators.rsi14.toFixed(0).padStart(4)}  ${fmtPricePlain(b.price).padEnd(10)} ${fmtPricePlain(bu.price).padEnd(10)} ${fmtPricePlain(be.price).padEnd(10)} ${fmtPricePlain(a.demandZone.low)}~${fmtPricePlain(a.demandZone.high)}`
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error('❌ 실패:', e);
    process.exit(1);
  });
}
