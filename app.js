/* 파동 레이더 (Wave Radar) — 프런트엔드
 * 외부 라이브러리 없이 HTML5 Canvas로 캔들스틱·수요 구간·피보나치·예측 파동 경로를 직접 그립니다.
 * 데이터: data/markets.json (scripts/fetch-and-analyze.mjs가 Yahoo Finance 주봉으로 생성)
 */

const FONT = '"Pretendard Variable", Pretendard, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", "Noto Sans CJK KR", "Malgun Gothic", sans-serif';
const TF_COUNTS = { '1y': 52, '3y': 156, '5y': 260, 'all': Infinity };
const TF_NAMES = { '1y': '1년', '3y': '3년', '5y': '5년', 'all': '전체' };
const SC_COLORS = { base: '#fb923c', bull: '#34d399', bear: '#fb7185' };
const SC_NAMES = { base: '기본', bull: '강세', bear: '약세' };
const STAGE_NAMES = { decline: '하락', accumulation: '매집', recovery: '회복', expansion: '확장' };
const STAGE_EN = { decline: 'Decline', accumulation: 'Accumulation', recovery: 'Recovery', expansion: 'Expansion' };
const UP = '#2dd4a7';
const DOWN = '#f6465d';
const WEEK = 7 * 24 * 3600;

const $ = (sel) => document.querySelector(sel);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ───────────────────────────── 포맷 도우미 ───────────────────────────── */
function fmtPrice(p) {
  if (p == null || !Number.isFinite(p)) return '—';
  const sign = p < 0 ? '-' : '';
  const a = Math.abs(p);
  if (a >= 10000) return sign + '$' + Math.round(a).toLocaleString('en-US');
  if (a >= 1000) return sign + '$' + a.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 1 });
  if (a >= 100) return sign + '$' + a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (a >= 1) return sign + '$' + a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return sign + '$' + a.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}
function fmtPct(x, d = 1) {
  if (x == null || !Number.isFinite(x)) return '—';
  return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%`;
}
function fmtVol(v) {
  if (!Number.isFinite(v) || v <= 0) return '—';
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return v.toFixed(0);
}
function dUTC(tSec) {
  const d = new Date(tSec * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
function dUTCShort(tSec) {
  const d = new Date(tSec * 1000);
  return `${String(d.getUTCFullYear()).slice(2)}.${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
function dUTCFull(tSec) {
  const d = new Date(tSec * 1000);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
}
function kstShort(iso) {
  const d = new Date(iso);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} KST`;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ───────────────────────────── 상태 ───────────────────────────── */
const state = {
  data: null,
  assets: [],
  byId: new Map(),
  group: 'all',
  assetId: 'BTC',
  tf: '5y',
  scenario: 'base',
  overlays: { sma: true, zone: true, fib: true, labels: true, forecast: true },
  view: { count: 260, offset: 0 },
  hover: null,
  drag: null,
  pointers: new Map(),
  pinch: null,
};

const el = {
  cards: $('#cards'),
  groupTabs: $('#groupTabs'),
  asofBadge: $('#asofBadge'),
  sourceBadge: $('#sourceBadge'),
  chartSection: $('#chartSection'),
  canvasWrap: $('#canvasWrap'),
  canvas: $('#chart'),
  tooltip: $('#tooltip'),
  assetIcon: $('#assetIcon'),
  assetTitle: $('#assetTitle'),
  assetSub: $('#assetSub'),
  assetPrice: $('#assetPrice'),
  assetChange: $('#assetChange'),
  assetStage: $('#assetStage'),
  assetConf: $('#assetConf'),
  tfControls: $('#tfControls'),
  scControls: $('#scControls'),
  overlayControls: $('#overlayControls'),
  chartLegend: $('#chartLegend'),
  scenarioNote: $('#scenarioNote'),
  narrative: $('#narrative'),
  timeline: $('#timeline'),
  timelineSub: $('#timelineSub'),
  indicatorCards: $('#indicatorCards'),
  cycleBox: $('#cycleBox'),
  disclaimerText: $('#disclaimerText'),
  methodText: $('#methodText'),
};
const ctx = el.canvas.getContext('2d');

/* ───────────────────────────── 초기화 ───────────────────────────── */
async function boot() {
  try {
    const res = await fetch('data/markets.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    state.data = await res.json();
  } catch (err) {
    el.cards.innerHTML = `<p style="grid-column:1/-1;color:#fca5a5">데이터를 불러오지 못했습니다: ${escapeHtml(err.message)}</p>`;
    return;
  }
  state.assets = state.data.assets;
  state.byId = new Map(state.assets.map((a) => [a.id, a]));
  if (!state.byId.has(state.assetId)) state.assetId = state.assets[0].id;
  // 모바일은 기본 기간을 3년으로 (봉 폭 가독성)
  if (window.innerWidth < 640) state.tf = '3y';

  const m = state.data.meta;
  el.asofBadge.textContent = `데이터 기준 ${m.asOfKst}`;
  el.sourceBadge.textContent = `출처: Yahoo Finance 주봉 15년 · ${m.count}종`;
  el.disclaimerText.textContent = m.disclaimer;

  // 자산별 기준 시각이 다를 수 있어 가장 이른/늦은 기준을 함께 표기
  const times = state.assets.map((a) => a.asOfSec);
  const minT = Math.min(...times), maxT = Math.max(...times);
  if (dUTC(maxT) !== dUTC(minT)) el.asofBadge.textContent = `데이터 기준 ${kstShort(new Date(minT * 1000).toISOString())} ~ ${kstShort(new Date(maxT * 1000).toISOString())}`;

  el.methodText.textContent = `방법: ${m.methodology.indicators} · ${m.methodology.swings} · ${m.methodology.fib} · 구간: ${m.methodology.zone} · ${m.methodology.scenarios}`;

  bindEvents();
  resizeCanvas();
  renderCards();
  selectAsset(state.assetId, { initial: true });
  new ResizeObserver(() => { resizeCanvas(); render(); }).observe(el.canvasWrap);
}

function currentAsset() {
  return state.byId.get(state.assetId) || state.assets[0];
}

/* ───────────────────────────── 카드 그리드 ───────────────────────────── */
function renderCards() {
  const list = state.assets.filter((a) => state.group === 'all' || a.group === state.group);
  el.cards.innerHTML = '';
  for (const a of list) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card' + (a.id === state.assetId ? ' active' : '');
    card.dataset.id = a.id;
    card.setAttribute('aria-pressed', a.id === state.assetId ? 'true' : 'false');
    const baseFinal = a.scenarios.base.points[a.scenarios.base.points.length - 1];
    card.innerHTML = `
      <div class="card-top">
        <span class="dot" style="background:${a.accent};color:${a.accent}"></span>
        <span class="card-name">${escapeHtml(a.nameKo)}</span>
        <span class="card-ticker">${escapeHtml(a.ticker)}</span>
      </div>
      <div class="card-price">${fmtPrice(a.price)}</div>
      <div class="card-sub">
        <span class="${a.changePct >= 0 ? 'up' : 'down'}">${fmtPct(a.changePct)}</span>
        <span>고점대비 ${fmtPct(a.cycle.ddCycle)}</span>
      </div>
      <canvas class="spark" aria-hidden="true"></canvas>
      <div class="card-foot">
        <span class="stage-badge ${a.stage}">${STAGE_NAMES[a.stage] || a.stage}</span>
        <span class="card-target">기본 <b>${fmtPrice(baseFinal.price)}</b> <span style="color:${baseFinal.pct >= 0 ? '#34d399' : '#fb7185'}">${fmtPct(baseFinal.pct, 0)}</span></span>
      </div>`;
    el.cards.appendChild(card);
  }
  // 스파크라인 (레이아웃 후 크기 확보를 위해 다음 프레임)
  requestAnimationFrame(() => {
    for (const cv of el.cards.querySelectorAll('canvas.spark')) {
      const id = cv.closest('.card').dataset.id;
      const a = state.byId.get(id);
      if (a) drawSpark(cv, a);
    }
  });
}

function drawSpark(cv, a) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = cv.clientWidth || 170, h = cv.clientHeight || 46;
  if (!w || !h) return;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);

  const N = Math.min(78, a.bars.length);
  const slice = a.bars.slice(-N);
  const closes = slice.map((b) => b[4]);
  const fut = a.scenarios.base.points.map((p) => p.price);
  const vals = [...closes, ...fut, a.price];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.12 || hi * 0.05 || 1;
  lo -= pad; hi += pad;
  const y = (p) => h - 5 - ((p - lo) / (hi - lo)) * (h - 10);
  const pastW = w * 0.68, futW = w * 0.32;
  const xPast = (i) => (i / Math.max(1, N - 1)) * pastW;
  const xFut = (idx) => pastW + ((idx + 1) / fut.length) * futW;

  // 과거 종가 라인 + 그라데이션
  const up = closes[closes.length - 1] >= closes[0];
  const col = up ? UP : DOWN;
  const grad = c.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, up ? 'rgba(45,212,167,0.28)' : 'rgba(246,70,93,0.28)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  c.beginPath();
  closes.forEach((v, i) => (i ? c.lineTo(xPast(i), y(v)) : c.moveTo(xPast(i), y(v))));
  c.lineTo(xPast(N - 1), h);
  c.lineTo(0, h);
  c.closePath();
  c.fillStyle = grad;
  c.fill();

  c.beginPath();
  closes.forEach((v, i) => (i ? c.lineTo(xPast(i), y(v)) : c.moveTo(xPast(i), y(v))));
  c.strokeStyle = col; c.lineWidth = 1.6; c.lineJoin = 'round'; c.lineCap = 'round';
  c.stroke();

  // 예측 점선 (기본 시나리오)
  c.beginPath();
  c.setLineDash([3, 3]);
  c.moveTo(xPast(N - 1), y(closes[closes.length - 1]));
  fut.forEach((p, idx) => c.lineTo(xFut(idx), y(p)));
  c.strokeStyle = SC_COLORS.base; c.lineWidth = 1.5; c.stroke();
  c.setLineDash([]);

  // 예측 끝점
  const lastFut = fut[fut.length - 1];
  c.beginPath();
  c.arc(xFut(fut.length - 1), y(lastFut), 2.4, 0, Math.PI * 2);
  c.fillStyle = SC_COLORS.base; c.fill();

  // 현재 점
  c.beginPath();
  c.arc(xPast(N - 1), y(a.price), 3, 0, Math.PI * 2);
  c.fillStyle = '#0b0e14'; c.fill();
  c.lineWidth = 1.8; c.strokeStyle = col; c.stroke();
}

/* ───────────────────────────── 상세 패널 ───────────────────────────── */
function selectAsset(id, opts = {}) {
  if (!state.byId.has(id)) return;
  state.assetId = id;
  for (const card of el.cards.querySelectorAll('.card')) {
    const on = card.dataset.id === id;
    card.classList.toggle('active', on);
    card.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (!opts.keepView) resetViewForTf();
  renderDetail();
  render();
  if (!opts.initial && window.innerWidth <= 900) {
    const topbar = document.querySelector('.topbar');
    const offset = (topbar ? topbar.getBoundingClientRect().height : 0) + 8;
    const y = el.chartSection.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  }
}

function countForTf(tf, n) {
  const c = TF_COUNTS[tf];
  return c === Infinity ? n : Math.min(c, n);
}

function resetViewForTf() {
  const a = currentAsset();
  state.view.count = countForTf(state.tf, a.bars.length);
  state.view.offset = 0;
}

function updateTFButtons() {
  const a = currentAsset();
  const preset = countForTf(state.tf, a.bars.length);
  const matches = state.view.count === preset && state.view.offset === 0;
  for (const b of el.tfControls.querySelectorAll('button')) {
    b.classList.toggle('active', matches && b.dataset.tf === state.tf);
  }
}

function renderDetail() {
  const a = currentAsset();
  const ind = a.indicators;

  el.assetIcon.textContent = a.ticker.slice(0, 2);
  el.assetIcon.style.background = hexToRgba(a.accent, 0.14);
  el.assetIcon.style.borderColor = hexToRgba(a.accent, 0.45);
  el.assetIcon.style.color = a.accent;

  el.assetTitle.innerHTML = `${escapeHtml(a.nameKo)} <span class="ticker">${escapeHtml(a.ticker)}</span> <span class="name-en">${escapeHtml(a.nameEn)}</span>`;
  el.assetSub.textContent = `Yahoo Finance · ${a.symbol} · 주봉 ${a.barCount}개 (${dUTCShort(a.firstBarTime)}~${dUTCShort(a.lastBarTime)}) · 기준 ${kstShort(a.asOf)}`;
  el.assetPrice.textContent = fmtPrice(a.price);
  el.assetChange.textContent = `이번 주 ${fmtPct(a.changePct)}`;
  el.assetChange.className = 'change ' + (a.changePct >= 0 ? 'up' : 'down');
  el.assetStage.className = 'stage-badge ' + a.stage;
  el.assetStage.textContent = `${STAGE_NAMES[a.stage]} · ${STAGE_EN[a.stage]}`;
  el.assetConf.textContent = `판정 신뢰도 ${a.stageConfidence}%`;

  // 현재 위치 해석 3줄
  el.narrative.innerHTML = a.narrative.map((line) => `<li>${escapeHtml(line)}</li>`).join('');

  renderTimeline();
  renderScenarioNote();
  renderLegend();

  // 기술 지표 카드
  const rsiClass = ind.rsi14 < 30 ? 'down' : ind.rsi14 > 70 ? 'warn' : '';
  const vsClass = ind.vs200 < 0 ? 'down' : 'up';
  el.indicatorCards.innerHTML = `
    <div class="ind-card">
      <span class="ind-label">RSI (14주)</span>
      <span class="ind-value ${rsiClass}">${ind.rsi14.toFixed(1)}</span>
      <span class="ind-sub">${escapeHtml(ind.rsiWord)} · 최근 12주 ${fmtPct(ind.ret12)}</span>
    </div>
    <div class="ind-card">
      <span class="ind-label">200주선 괴리</span>
      <span class="ind-value ${vsClass}">${fmtPct(ind.vs200)}</span>
      <span class="ind-sub">200주선 <b>${fmtPrice(ind.sma200)}</b> ${ind.vs200 < 0 ? '아래' : '위'} · ${escapeHtml(ind.alignWord)}</span>
    </div>
    <div class="ind-card">
      <span class="ind-label">52주 고가 / 저가</span>
      <span class="ind-value" style="font-size:0.98rem">${fmtPrice(ind.high52)} <span style="color:#64748b">/</span> ${fmtPrice(ind.low52)}</span>
      <span class="ind-sub">고가 대비 ${fmtPct(ind.dd52)} · 저가 대비 ${fmtPct(ind.offLow52)}</span>
    </div>
    <div class="ind-card">
      <span class="ind-label">주간 변동성 (ATR 14)</span>
      <span class="ind-value">${(ind.atrPct * 100).toFixed(1)}%</span>
      <span class="ind-sub">주봉 ATR <b>${fmtPrice(ind.atr14)}</b> · 20주선 ${fmtPrice(ind.sma20)}</span>
    </div>`;

  // 사이클 박스
  const scores = a.stageScores || {};
  const maxScore = Math.max(1, ...Object.values(scores));
  const order = ['expansion', 'recovery', 'accumulation', 'decline'];
  const bars = order.map((k) => {
    const v = scores[k] ?? 0;
    const win = k === a.stage;
    return `<div class="sb-row ${win ? 'win' : ''}">
      <span>${STAGE_NAMES[k]}</span>
      <span class="sb-track"><span class="sb-fill ${win ? 'win-' + k : ''}" style="width:${Math.round((v / maxScore) * 100)}%"></span></span>
      <span class="sb-val">${Math.round(v)}</span>
    </div>`;
  }).join('');
  const cyc = a.cycle;
  el.cycleBox.innerHTML = `
    <div class="cycle-top">
      <div class="cycle-cell"><span>사이클 고점</span><b>${fmtPrice(cyc.high)}</b><small>${dUTCFullYear(cyc.highTime)}</small></div>
      <div class="cycle-arrow">→</div>
      <div class="cycle-cell"><span>사이클 저점</span><b>${fmtPrice(cyc.low)}</b><small>${dUTCFullYear(cyc.lowTime)}</small></div>
      <div class="cycle-cell"><span>고점 대비</span><b class="down">${fmtPct(cyc.ddCycle)}</b><small>저점 대비 ${fmtPct(cyc.offLow)}</small></div>
    </div>
    <div class="stage-bars">${bars}</div>
    <div class="stage-reasons"><b>${STAGE_NAMES[a.stage]}(${STAGE_EN[a.stage]}) 판정 근거</b> · ${escapeHtml(a.stageReasons.join(', ') || '추세 혼합')} <span style="color:#64748b">(점수: ${order.map((k) => `${STAGE_NAMES[k]} ${Math.round(scores[k] ?? 0)}`).join(' · ')})</span></div>`;

  updateTFButtons();
}

function dUTCFullYear(tSec) {
  const d = new Date(tSec * 1000);
  return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}

function renderTimeline() {
  const a = currentAsset();
  const sc = a.scenarios[state.scenario];
  const colorClass = state.scenario;
  el.timelineSub.textContent = `${SC_NAMES[state.scenario]} 시나리오 · ${sc.horizonWeeks}주(약 ${Math.round(sc.horizonWeeks / 52 * 10) / 10}년)`;
  const parts = [];
  parts.push(`<div class="tl-item now">
      <div class="tl-when"><span>현재</span><span>${dUTCShort(a.lastBarTime)}</span></div>
      <div class="tl-label">현재가</div>
      <div class="tl-price">${fmtPrice(a.price)}</div>
      <div class="tl-pct" style="color:#94a3b8">0.0%</div>
    </div>`);
  for (const p of sc.points) {
    parts.push(`<span class="tl-arrow">→</span>
      <div class="tl-item ${p.kind === 'target' ? 'target' : ''} ${colorClass}">
        <div class="tl-when"><span>+${p.week}주</span><span>${dUTCShort(p.t)}</span></div>
        <div class="tl-label">${escapeHtml(p.label)}</div>
        <div class="tl-price">${fmtPrice(p.price)}</div>
        <div class="tl-pct ${p.pct >= 0 ? 'up' : 'down'}" style="color:${p.pct >= 0 ? 'var(--up)' : 'var(--down)'}">${fmtPct(p.pct)}</div>
      </div>`);
  }
  el.timeline.innerHTML = parts.join('');
}

function renderScenarioNote() {
  const a = currentAsset();
  const sc = a.scenarios[state.scenario];
  el.scenarioNote.className = 'scenario-note ' + state.scenario;
  const final = sc.points[sc.points.length - 1];
  el.scenarioNote.innerHTML = `<b>${SC_NAMES[state.scenario]} 시나리오</b> (${sc.horizonWeeks}주 지평선 · 최종 ${fmtPrice(final.price)}, ${fmtPct(final.pct)}) — ${escapeHtml(sc.summary)}. <span style="color:#64748b">실제 과거 주봉 가격으로 계산한 기술적 시나리오이며 미래 가격을 보장하지 않습니다.</span>`;
}

function renderLegend() {
  const a = currentAsset();
  const ind = a.indicators;
  const items = [];
  if (state.overlays.sma) {
    items.push(legendItem('#f59e0b', `20주선 ${fmtPrice(ind.sma20)}`));
    items.push(legendItem('#38bdf8', `50주선 ${fmtPrice(ind.sma50)}`));
    items.push(legendItem('#a78bfa', `200주선 ${fmtPrice(ind.sma200)}`));
  }
  if (state.overlays.forecast) {
    items.push(`<span class="legend-item"><i class="legend-swatch dash" style="color:${SC_COLORS[state.scenario]}"></i><b>${SC_NAMES[state.scenario]}</b> 예측 경로 (${a.scenarios[state.scenario].horizonWeeks}주 점선)</span>`);
  }
  if (state.overlays.zone) {
    items.push(`<span class="legend-item"><i class="legend-swatch" style="background:rgba(52,211,153,0.65)"></i>${escapeHtml(a.demandZone.label)} ${fmtPrice(a.demandZone.low)}~${fmtPrice(a.demandZone.high)}</span>`);
  }
  if (state.overlays.fib) {
    items.push(`<span class="legend-item"><i class="legend-swatch" style="background:#94a3b8"></i>피보나치 되돌림 0.236~0.786 · 확장 1.272</span>`);
  }
  if (state.overlays.labels) {
    items.push(`<span class="legend-item"><i class="legend-swatch" style="background:#e2e8f0"></i>ZigZag 스윙(고점·저점 ${(ind.threshold * 100).toFixed(1)}% 임계)</span>`);
  }
  items.push(`<span class="legend-item"><i class="legend-swatch" style="background:linear-gradient(90deg,${UP} 50%,${DOWN} 50%)"></i>주봉 캔들 (${TF_NAMES[state.tf]})</span>`);
  el.chartLegend.innerHTML = items.join('');
}
function legendItem(color, text) {
  return `<span class="legend-item"><i class="legend-swatch" style="background:${color}"></i>${escapeHtml(text)}</span>`;
}
function hexToRgba(hex, alpha) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/* ───────────────────────────── 차트 캔버스 ───────────────────────────── */
let canvasW = 0, canvasH = 0, dpr = 1;

function resizeCanvas() {
  const w = el.canvasWrap.clientWidth;
  if (!w) return;
  const isMobile = w < 640;
  const h = isMobile ? 470 : Math.max(500, Math.min(640, Math.round(w * 0.45)));
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.canvas.style.height = h + 'px';
  el.canvas.width = Math.round(w * dpr);
  el.canvas.height = Math.round(h * dpr);
  canvasW = w; canvasH = h;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function getGeom() {
  const W = canvasW, H = canvasH;
  const axisW = W < 520 ? 56 : 66;
  const left = 8, right = W - axisW;
  const top = 8, bottom = H - 22;
  const plotH = bottom - top;
  const rsiH = Math.round(plotH * 0.17);
  const volH = Math.round(plotH * 0.105);
  const gap = 7;
  const rsiBottom = bottom, rsiTop = rsiBottom - rsiH;
  const volBottom = rsiTop - gap, volTop = volBottom - volH;
  const priceTop = top, priceBottom = volTop - gap;
  return { W, H, axisW, left, right, top, bottom, priceTop, priceBottom, volTop, volBottom, rsiTop, rsiBottom };
}

function futFracFor(count, horizon) {
  const narrow = canvasW && canvasW < 560;
  return narrow
    ? clamp(horizon / (count + horizon), 0.2, 0.44)
    : clamp(horizon / (count + horizon), 0.14, 0.36);
}

function getView(a) {
  const n = a.bars.length;
  const count = clamp(Math.round(state.view.count), 24, n);
  const offset = clamp(Math.round(state.view.offset), 0, n - count);
  const endIdx = n - 1 - offset;
  const startIdx = endIdx - count + 1;
  return { n, count, offset, startIdx, endIdx };
}

function computeModel(a) {
  const g = getGeom();
  const v = getView(a);
  const HOR = a.scenarios.base.horizonWeeks || 78;
  const futFrac = futFracFor(v.count, HOR);
  const totalW = g.right - g.left;
  const pastW = totalW * (1 - futFrac);
  const futW = totalW * futFrac;
  const barW = pastW / v.count;
  const xIdx = (i) => g.left + (i - v.startIdx + 0.5) * barW;
  const anchorX = xIdx(v.n - 1);
  const xFut = (week) => anchorX + (week / HOR) * futW;

  const bars = a.bars;
  let lo = Infinity, hi = -Infinity;
  for (let i = v.startIdx; i <= v.endIdx; i++) {
    if (bars[i][3] < lo) lo = bars[i][3];
    if (bars[i][2] > hi) hi = bars[i][2];
  }
  if (lo === Infinity) { lo = a.price * 0.9; hi = a.price * 1.1; }

  if (state.overlays.sma) {
    for (const key of ['sma20', 'sma50', 'sma200']) {
      const arr = a.series[key];
      for (let i = v.startIdx; i <= v.endIdx; i++) {
        const val = arr[i];
        if (val != null) { if (val < lo) lo = val; if (val > hi) hi = val; }
      }
    }
  }
  if (state.overlays.zone) {
    const z = a.demandZone;
    if (z.low < lo) lo = Math.min(lo, z.low);
    if (z.high > hi) hi = Math.max(hi, z.high);
  }
  if (state.overlays.forecast && v.offset === 0) {
    for (const p of a.scenarios[state.scenario].points) {
      if (p.price < lo) lo = p.price;
      if (p.price > hi) hi = p.price;
    }
  }
  // 급격한 이상치 방지: 현재가 기준 ±85% 범위 밖이면 클램프하지 않고 그대로 두되, 최소한 현재가는 포함
  lo = Math.min(lo, a.price); hi = Math.max(hi, a.price);
  const span = hi - lo || hi * 0.1 || 1;
  const yMin = lo - span * 0.06;
  const yMax = hi + span * 0.06;
  const yToPx = (p) => g.priceBottom - ((p - yMin) / (yMax - yMin)) * (g.priceBottom - g.priceTop);
  const pxToY = (y) => yMin + ((g.priceBottom - y) / (g.priceBottom - g.priceTop)) * (yMax - yMin);

  return { a, g, v, HOR, futFrac, pastW, futW, barW, xIdx, anchorX, xFut, yMin, yMax, yToPx, pxToY };
}

function rr(c, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

function pill(c, text, x, y, opts = {}) {
  // x,y = 기준점. align: 'left'|'right'|'center', baseline: 'top'|'bottom'|'middle'
  const { align = 'left', baseline = 'middle', font = `600 11px ${FONT}`, color = '#e2e8f0', bg = 'rgba(11,14,20,0.86)', border = 'rgba(71,85,105,0.7)', padX = 5, padY = 3, radius = 5 } = opts;
  c.save();
  c.font = font;
  const tw = c.measureText(text).width;
  const th = parseInt(font.match(/(\d+(?:\.\d+)?)px/)?.[1] || '11', 10);
  const w = tw + padX * 2, h = th + padY * 2 + 1;
  let bx = x;
  if (align === 'right') bx = x - w;
  else if (align === 'center') bx = x - w / 2;
  let by = y;
  if (baseline === 'bottom') by = y - h;
  else if (baseline === 'middle') by = y - h / 2;
  if (bg) {
    rr(c, bx, by, w, h, radius);
    c.fillStyle = bg; c.fill();
    if (border) { c.strokeStyle = border; c.lineWidth = 1; c.stroke(); }
  }
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(text, bx + padX, by + h / 2 + 0.5);
  c.restore();
  return { x: bx, y: by, w, h };
}

function niceStep(range, target) {
  const raw = range / Math.max(1, target);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  const s = n < 1.5 ? 1 : n < 3.2 ? 2 : n < 7 ? 5 : 10;
  return s * mag;
}

function render() {
  if (!canvasW || !state.data) return;
  const a = currentAsset();
  const m = computeModel(a);
  const { g } = m;
  occluders.length = 0;
  ctx.clearRect(0, 0, canvasW, canvasH);

  // 배경
  const bg = ctx.createLinearGradient(0, 0, 0, canvasH);
  bg.addColorStop(0, '#0d1420');
  bg.addColorStop(0.65, '#0b1019');
  bg.addColorStop(1, '#0a0e16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  drawGrid(m);
  if (state.overlays.zone) drawZone(m);
  if (state.overlays.fib) drawFib(m);
  drawVolume(m);
  drawRsi(m);
  drawCandles(m);
  if (state.overlays.sma) drawSma(m);
  if (state.overlays.labels) drawSwings(m);
  if (state.overlays.forecast) drawForecast(m);
  drawRightAxis(m);
  drawCurrentPrice(m);
  drawCrosshair(m);
  updateTooltip(m);
}

/* ── 그리드 & 시간축 ── */
function drawGrid(m) {
  const { g, v, a } = m;
  ctx.save();
  ctx.font = `500 11px ${FONT}`;
  const priceRange = m.yMax - m.yMin;
  const step = niceStep(priceRange, 6);
  const first = Math.ceil(m.yMin / step) * step;
  ctx.textBaseline = 'middle';
  for (let p = first; p <= m.yMax; p += step) {
    const y = Math.round(m.yToPx(p)) + 0.5;
    if (y < g.priceTop || y > g.priceBottom) continue;
    ctx.strokeStyle = 'rgba(38,52,74,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(g.left, y); ctx.lineTo(g.right, y); ctx.stroke();
    ctx.fillStyle = '#7d8ba1';
    ctx.textAlign = 'left';
    const label = step < 1 ? '$' + p.toFixed(step < 0.1 ? 3 : 2) : fmtPrice(p);
    ctx.fillText(label, g.right + 7, y);
  }

  // 세로 시간 그리드 + 날짜 눈금 (과거·미래 합쳐 최소 간격 유지)
  const steps = [4, 8, 13, 26, 52, 104, 208, 416];
  const tStep = steps.find((s) => v.count / s <= 6.5) || 416;
  const lastT = a.lastBarTime;
  const ticks = [];
  for (let i = v.endIdx; i >= v.startIdx; i -= tStep) {
    const t = a.bars[i][0];
    const lbl = v.count <= 70
      ? dUTCShort(t) + '.' + String(new Date(t * 1000).getUTCDate()).padStart(2, '0')
      : dUTCShort(t);
    ticks.push({ x: Math.round(m.xIdx(i)) + 0.5, label: lbl, future: false });
  }
  for (const w of [13, 26, 39, 52, 65, 78]) {
    if (w >= m.HOR) continue;
    const x = Math.round(m.xFut(w)) + 0.5;
    if (x > g.right - 14 || x < m.anchorX + 6) continue;
    ticks.push({ x, label: dUTCShort(lastT + w * WEEK), future: true });
  }
  ticks.sort((p, q) => p.x - q.x);
  const minGap = canvasW < 560 ? 38 : 52;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let lastLblX = -999;
  for (const tk of ticks) {
    if (tk.x - lastLblX < minGap) continue;
    ctx.strokeStyle = tk.future ? 'rgba(56,80,115,0.35)' : 'rgba(38,52,74,0.42)';
    ctx.lineWidth = 1;
    if (tk.future) ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(tk.x, g.priceTop); ctx.lineTo(tk.x, g.rsiBottom); ctx.stroke();
    if (tk.future) ctx.setLineDash([]);
    ctx.fillStyle = tk.future ? '#7387a4' : '#6b7a90';
    ctx.fillText(tk.label, clamp(tk.x, g.left + 22, g.right - 22), g.bottom + 5);
    lastLblX = tk.x;
  }
  ctx.restore();

  // 패널 구분선 + 라벨
  ctx.save();
  ctx.strokeStyle = 'rgba(42,58,82,0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(g.left, g.volTop - 3.5); ctx.lineTo(g.right, g.volTop - 3.5); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(g.left, g.rsiTop - 3.5); ctx.lineTo(g.right, g.rsiTop - 3.5); ctx.stroke();
  ctx.font = `600 10px ${FONT}`;
  ctx.fillStyle = '#5f6f86';
  ctx.textAlign = 'left'; ctx.textBaseline = 'top';
  ctx.fillText('거래량', g.left + 4, g.volTop - 1);
  ctx.fillText('RSI 14', g.left + 4, g.rsiTop - 1);
  ctx.restore();
}

/* ── 수요·매집 구간 ── */
function drawZone(m) {
  const { g, a, v } = m;
  const z = a.demandZone;
  const yTop = clamp(m.yToPx(z.high), g.priceTop + 1, g.priceBottom - 1);
  const yBot = clamp(m.yToPx(z.low), g.priceTop + 1, g.priceBottom - 1);
  if (yBot - yTop < 3) return;
  const startI = clamp(z.startIdx, v.startIdx, v.endIdx);
  const x0 = Math.max(g.left + 1, m.xIdx(startI));
  const x1 = g.right - 1;

  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop); ctx.clip();
  const grad = ctx.createLinearGradient(0, yTop, 0, yBot);
  grad.addColorStop(0, 'rgba(52,211,153,0.16)');
  grad.addColorStop(1, 'rgba(52,211,153,0.045)');
  ctx.fillStyle = grad;
  ctx.fillRect(x0, yTop, x1 - x0, yBot - yTop);
  ctx.strokeStyle = 'rgba(52,211,153,0.55)';
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(Math.round(x0) + 0.5, Math.round(yTop) + 0.5, Math.round(x1 - x0), Math.round(yBot - yTop));
  ctx.setLineDash([]);

  // 구간 라벨 (가운데)
  const midX = (Math.max(x0, g.left + 40) + x1) / 2;
  const midY = (yTop + yBot) / 2;
  const text = `${z.shortLabel} ${fmtPrice(z.low)} ~ ${fmtPrice(z.high)}`;
  ctx.font = `700 11px ${FONT}`;
  const tw = ctx.measureText(text).width;
  const fits = tw + 14 < (x1 - x0);
  let zbox;
  if (fits) {
    zbox = pill(ctx, text, midX, midY, {
      align: 'center', baseline: 'middle', color: '#a7f3d0', bg: 'rgba(6,34,24,0.72)', border: 'rgba(52,211,153,0.35)',
      font: `700 11px ${FONT}`,
    });
  } else {
    zbox = pill(ctx, z.shortLabel, midX, midY, {
      align: 'center', baseline: 'middle', color: '#a7f3d0', bg: 'rgba(6,34,24,0.72)', border: 'rgba(52,211,153,0.35)',
      font: `700 11px ${FONT}`,
    });
  }
  addOcc(zbox);
  ctx.restore();
}

/* ── 피보나치 ── */
function drawFib(m) {
  const { g, a, v } = m;
  const fib = a.fib;
  const lines = [];
  for (const f of fib.ret) lines.push({ ratio: f.ratio, price: f.price, kind: 'ret' });
  if (fib.extDown && fib.extDown[0]) lines.push({ ratio: fib.extDown[0].ratio, price: fib.extDown[0].price, kind: 'ext' });
  if (fib.extDown && fib.extDown[1]) {
    // 1.618 확장은 화면 가격 범위 안에 들어올 때만 표시
    const y = m.yToPx(fib.extDown[1].price);
    if (y > g.priceTop + 4 && y < g.priceBottom - 4) lines.push({ ratio: fib.extDown[1].ratio, price: fib.extDown[1].price, kind: 'ext' });
  }
  const anchorI = Math.max(fib.highIdx, fib.lowIdx);
  const xStart = anchorI >= v.startIdx && anchorI <= v.endIdx ? m.xIdx(anchorI) : g.left;
  const x0 = Math.max(g.left + 1, xStart);
  const x1 = g.right - 1;

  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop); ctx.clip();
  const placed = [];
  ctx.font = `600 10.5px ${FONT}`;
  for (const ln of lines) {
    const y = m.yToPx(ln.price);
    if (y < g.priceTop + 3 || y > g.priceBottom - 3) continue;
    const major = ln.kind === 'ext' || ln.ratio === 0.5 || ln.ratio === 0.618;
    ctx.strokeStyle = ln.kind === 'ext' ? 'rgba(248,113,113,0.6)' : major ? 'rgba(148,163,184,0.62)' : 'rgba(148,163,184,0.4)';
    ctx.lineWidth = 1;
    ctx.setLineDash(ln.kind === 'ext' ? [4, 3] : [2, 4]);
    ctx.beginPath(); ctx.moveTo(x0, Math.round(y) + 0.5); ctx.lineTo(x1, Math.round(y) + 0.5); ctx.stroke();
    ctx.setLineDash([]);

    // 왼쪽 라벨 (예측 라벨과 겹치지 않도록 왼쪽 여백에 배치, 겹치면 아래로 밀기)
    let ly = y - 7;
    for (const py of placed) if (Math.abs(ly - py) < 20) ly = py - 20;
    ly = clamp(ly, g.priceTop + 8, g.priceBottom - 8);
    if (placed.some((py) => Math.abs(ly - py) < 19)) continue;
    placed.push(ly);
    const txt = `${ln.ratio.toFixed(3).replace(/0$/, '')} · ${fmtPrice(ln.price)}`;
    ctx.font = `600 10.5px ${FONT}`;
    const fbw = ctx.measureText(txt).width + 10, fbh = 17;
    if (!isFree({ x: g.left + 4, y: ly - fbh / 2, w: fbw, h: fbh }, [], 1)) continue;
    const fbox = pill(ctx, txt, g.left + 4, ly, {
      align: 'left', baseline: 'middle',
      color: ln.kind === 'ext' ? '#fca5a5' : '#cbd5e1',
      bg: 'rgba(11,14,20,0.72)', border: ln.kind === 'ext' ? 'rgba(248,113,113,0.3)' : 'rgba(100,116,139,0.35)',
      font: `600 10.5px ${FONT}`, padX: 4, padY: 1.5,
    });
    addOcc(fbox);
  }
  ctx.restore();
}

/* ── 거래량 ── */
function drawVolume(m) {
  const { g, v, a } = m;
  let maxV = 0;
  for (let i = v.startIdx; i <= v.endIdx; i++) maxV = Math.max(maxV, a.bars[i][5] || 0);
  if (!maxV) return;
  const h = g.volBottom - g.volTop;
  const bw = Math.max(1, Math.min(m.barW * 0.66, 14));
  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.volTop - 1, g.right - g.left, h + 2); ctx.clip();
  for (let i = v.startIdx; i <= v.endIdx; i++) {
    const b = a.bars[i];
    const x = m.xIdx(i);
    const bh = ((b[5] || 0) / maxV) * h;
    const up = b[4] >= b[1];
    ctx.fillStyle = up ? 'rgba(45,212,167,0.42)' : 'rgba(246,70,93,0.42)';
    ctx.fillRect(x - bw / 2, g.volBottom - bh, bw, bh);
  }
  // 거래량 20주 평균
  const vs = a.series.volSma20;
  ctx.beginPath();
  let started = false;
  for (let i = v.startIdx; i <= v.endIdx; i++) {
    const val = vs[i];
    if (val == null) continue;
    const x = m.xIdx(i), y = g.volBottom - (val / maxV) * h;
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(148,163,184,0.7)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.restore();
}

/* ── RSI ── */
function drawRsi(m) {
  const { g, v, a } = m;
  const h = g.rsiBottom - g.rsiTop;
  const yR = (val) => g.rsiBottom - (clamp(val, 0, 100) / 100) * h;
  ctx.save();
  // 30~70 밴드
  ctx.fillStyle = 'rgba(148,163,184,0.055)';
  ctx.fillRect(g.left, yR(70), g.right - g.left, yR(30) - yR(70));
  ctx.setLineDash([3, 4]);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(248,113,113,0.4)';
  ctx.beginPath(); ctx.moveTo(g.left, Math.round(yR(70)) + 0.5); ctx.lineTo(g.right, Math.round(yR(70)) + 0.5); ctx.stroke();
  ctx.strokeStyle = 'rgba(52,211,153,0.4)';
  ctx.beginPath(); ctx.moveTo(g.left, Math.round(yR(30)) + 0.5); ctx.lineTo(g.right, Math.round(yR(30)) + 0.5); ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath(); ctx.rect(g.left, g.rsiTop - 1, g.right - g.left, h + 2); ctx.clip();
  const arr = a.series.rsi14;
  ctx.beginPath();
  let started = false;
  for (let i = v.startIdx; i <= v.endIdx; i++) {
    const val = arr[i];
    if (val == null) continue;
    const x = m.xIdx(i), y = yR(val);
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = '#c084fc'; ctx.lineWidth = 1.6; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = `600 10px ${FONT}`;
  ctx.fillStyle = '#7d8ba1'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText('70', g.right + 7, yR(70));
  ctx.fillText('30', g.right + 7, yR(30));
  ctx.restore();

  // 현재 RSI 값 pill
  const cur = a.indicators.rsi14;
  const py = clamp(yR(cur), g.rsiTop + 8, g.rsiBottom - 8);
  pill(ctx, cur.toFixed(1), g.right + 3, py, {
    align: 'left', baseline: 'middle', color: '#fff', bg: '#6d28d9', border: 'rgba(192,132,252,0.7)', font: `700 10.5px ${FONT}`, padX: 5, padY: 2,
  });
}

/* ── 캔들 ── */
function drawCandles(m) {
  const { g, v, a } = m;
  const bw = Math.max(1, Math.min(m.barW * 0.68, 14));
  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop); ctx.clip();
  for (let i = v.startIdx; i <= v.endIdx; i++) {
    const b = a.bars[i];
    const up = b[4] >= b[1];
    const col = up ? UP : DOWN;
    const x = m.xIdx(i);
    const yO = m.yToPx(b[1]), yH = m.yToPx(b[2]), yL = m.yToPx(b[3]), yC = m.yToPx(b[4]);
    if (m.barW < 3) {
      ctx.fillStyle = col;
      ctx.fillRect(x - 0.5, yH, 1, Math.max(1, yL - yH));
      continue;
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, yH); ctx.lineTo(x, yL); ctx.stroke();
    const top = Math.min(yO, yC);
    const bodyH = Math.max(1, Math.abs(yC - yO));
    ctx.fillStyle = col;
    ctx.fillRect(x - bw / 2, top, bw, bodyH);
    if (i === v.n - 1) {
      // 진행 중인 이번 주 봉 표시
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.setLineDash([2, 2]);
      ctx.strokeRect(x - bw / 2 - 1.5, top - 1.5, bw + 3, bodyH + 3);
      ctx.setLineDash([]);
    }
  }
  ctx.restore();
}

/* ── 이동평균선 ── */
function drawSma(m) {
  const { g, v, a } = m;
  const defs = [
    { key: 'sma20', color: '#f59e0b', width: 1.4 },
    { key: 'sma50', color: '#38bdf8', width: 1.4 },
    { key: 'sma200', color: '#a78bfa', width: 1.8 },
  ];
  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop); ctx.clip();
  for (const d of defs) {
    const arr = a.series[d.key];
    ctx.beginPath();
    let started = false;
    for (let i = v.startIdx; i <= v.endIdx; i++) {
      const val = arr[i];
      if (val == null) continue;
      const x = m.xIdx(i), y = m.yToPx(val);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = d.color; ctx.lineWidth = d.width; ctx.lineJoin = 'round'; ctx.globalAlpha = 0.92;
    ctx.stroke();
  }
  ctx.restore();
}

/* ── 스윙(지그재그) 라벨 ── */
function drawSwings(m) {
  const { g, v, a } = m;
  const piv = a.pivots.filter((p) => p.i >= v.startIdx - 1 && p.i <= v.endIdx);
  if (piv.length < 2) return;
  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop); ctx.clip();

  // 지그재그 연결선 (보이는 구간만)
  ctx.beginPath();
  ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop);
  ctx.clip();
  ctx.beginPath();
  let started = false;
  for (const p of piv) {
    const x = m.xIdx(p.i), y = m.yToPx(p.price);
    if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = 'rgba(226,232,240,0.42)';
  ctx.lineWidth = 1.3; ctx.lineJoin = 'round';
  ctx.stroke();

  // 라벨 대상: 사이클·고점/저점 역할 우선 + 진폭 큰 스윙 최대 4개
  const threshold = a.indicators.threshold || 0.06;
  const vis = piv.filter((p) => p.i >= v.startIdx && p.i <= v.endIdx && !p.live);
  const rolePiv = vis.filter((p) => p.role).sort((p, q) => p.i - q.i);
  const otherPiv = vis
    .filter((p) => !p.role && p.amp != null && Math.abs(p.amp) >= threshold * 1.8)
    .sort((p, q) => Math.abs(q.amp) - Math.abs(p.amp))
    .slice(0, 4)
    .sort((p, q) => p.i - q.i);
  const target = [...rolePiv, ...otherPiv];
  const boxes = [];
  ctx.font = `600 10.5px ${FONT}`;
  for (const p of target) {
    const x = m.xIdx(p.i);
    const y = m.yToPx(p.price);
    if (y < g.priceTop - 10 || y > g.priceBottom + 10) continue;
    const isHigh = p.type === 'H';
    // 점
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0e14'; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = isHigh ? '#fb7185' : '#60a5fa'; ctx.stroke();

    let txt;
    if (p.role === 'cycle-high') txt = `사이클 고점 ${fmtPrice(p.price)}`;
    else if (p.role === 'cycle-low') txt = `사이클 저점 ${fmtPrice(p.price)}`;
    else if (p.role === 'high52') txt = `52주 고점 ${fmtPrice(p.price)}`;
    else if (p.role === 'low52') txt = `52주 저점 ${fmtPrice(p.price)}`;
    else txt = `${isHigh ? '고점' : '저점'} ${fmtPrice(p.price)}`;

    const strong = !!p.role;
    const col = isHigh ? '#fda4af' : '#93c5fd';
    const border = isHigh ? 'rgba(248,113,113,0.45)' : 'rgba(96,165,250,0.45)';
    const w = ctx.measureText(txt).width + 10;
    const h = 17;
    const bx = clamp(x - w / 2, g.left + 2, g.right - w - 2);
    let by = isHigh ? y - 10 - h : y + 10;
    if (by < g.priceTop + 1) by = y + 10;
    if (by + h > g.priceBottom - 1) by = y - 10 - h;
    // 충돌 시 반대쪽/바깥으로
    for (let k = 0; k < 5 && !isFree({ x: bx, y: by, w, h }, boxes); k++) {
      by = isHigh ? by - (h + 2) : by + (h + 2);
      if (by < g.priceTop + 1) by = y + 10;
      if (by + h > g.priceBottom - 1) break;
    }
    if (by < g.priceTop + 1 || by + h > g.priceBottom - 1) continue;
    const box = { x: bx, y: by, w, h };
    if (!isFree(box, boxes)) continue;
    const done = pill(ctx, txt, bx, by, {
      align: 'left', baseline: 'top', font: `${strong ? 700 : 600} 10.5px ${FONT}`,
      color: col, bg: strong ? 'rgba(11,14,20,0.9)' : 'rgba(11,14,20,0.72)', border, padX: 5, padY: 2.5, radius: 4,
    });
    boxes.push(done); addOcc(done);
  }
  ctx.restore();
}

function intersect(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
const occluders = [];
function addOcc(box) { if (box) occluders.push(box); }
function isFree(box, local = [], pad = 0) {
  const q = pad ? { x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2 } : box;
  for (const b of occluders) if (intersect(b, q)) return false;
  for (const b of local) if (intersect(b, q)) return false;
  return true;
}

/* ── 예측 파동 경로 ── */
function drawForecast(m) {
  const { g, a, v } = m;
  const sc = a.scenarios[state.scenario];
  const color = SC_COLORS[state.scenario];

  // 현재 봉이 화면 안에 있을 때만 표시 (과거로 많이 이동한 경우 생략)
  if (m.anchorX > g.right + 6 || m.anchorX < g.left - 20) return;

  const pts = [{ week: 0, price: a.price, label: '현재', kind: 'now', pct: 0 }, ...sc.points];
  const xs = pts.map((p, idx) => (idx === 0 ? m.anchorX : m.xFut(p.week)));
  const ys = pts.map((p) => m.yToPx(p.price));

  ctx.save();
  ctx.beginPath(); ctx.rect(g.left, g.priceTop, g.right - g.left, g.priceBottom - g.priceTop); ctx.clip();

  // 미래 구간 옅은 배경
  const fx0 = Math.max(g.left, m.anchorX);
  const grad = ctx.createLinearGradient(fx0, 0, g.right, 0);
  grad.addColorStop(0, 'rgba(148,163,184,0.075)');
  grad.addColorStop(1, 'rgba(148,163,184,0.02)');
  ctx.fillStyle = grad;
  ctx.fillRect(fx0, g.priceTop, g.right - fx0, g.priceBottom - g.priceTop);

  // 현재 구분선
  ctx.strokeStyle = 'rgba(148,163,184,0.55)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(Math.round(m.anchorX) + 0.5, g.priceTop); ctx.lineTo(Math.round(m.anchorX) + 0.5, g.rsiBottom); ctx.stroke();
  ctx.setLineDash([]);

  // 발광 점선 경로
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 12;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([8, 5]);
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
  ctx.restore();

  // 흰색 얇은 중심선 (가독성)
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 0.8;
  ctx.setLineDash([8, 5]);
  ctx.beginPath();
  ctx.moveTo(xs[0], ys[0]);
  for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
  ctx.stroke();
  ctx.setLineDash([]);

  // 경유지 마커 + 가격/% 라벨 (간결한 2줄: 가격 / 등락률)
  const boxes = [];
  const isMobile = canvasW < 560;
  const fPrice = `800 ${isMobile ? 10.5 : 11.5}px ${FONT}`;
  const fPct = `700 ${isMobile ? 10 : 10.5}px ${FONT}`;
  // 모든 경유지 마커 자리(라벨 배치 시 마커도 장애물로 취급)
  const markerBoxes = pts.slice(1).map((_, k) => ({ x: xs[k + 1] - 6, y: ys[k + 1] - 6, w: 12, h: 12 }));

  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    const x = xs[i], y = ys[i];
    // 마커
    ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0e14'; ctx.fill();
    ctx.lineWidth = 2.2; ctx.strokeStyle = color; ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 1.7, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
    if (p.kind === 'target') {
      ctx.beginPath(); ctx.arc(x, y, 8.5, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(color, 0.45); ctx.lineWidth = 1.2; ctx.stroke();
    }

    const priceTxt = fmtPrice(p.price);
    const pctTxt = fmtPct(p.pct);
    ctx.font = fPrice;
    const w1 = ctx.measureText(priceTxt).width;
    ctx.font = fPct;
    const w2 = ctx.measureText(pctTxt).width;
    const bw = Math.max(w1, w2) + 12;
    const bh = isMobile ? 27 : 30;
    const rising = p.price >= pts[i - 1].price;
    const prefOrder = rising ? [true, false] : [false, true];
    const xOpts = [
      clamp(x - bw / 2, g.left + 2, g.right - bw - 2),
      clamp(x + 9, g.left + 2, g.right - bw - 2),
      clamp(x - bw - 9, g.left + 2, g.right - bw - 2),
    ];

    let picked = null;
    for (const extra of [0, bh + 3, (bh + 3) * 2, (bh + 3) * 3, (bh + 3) * 4]) {
      for (const above of prefOrder) {
        const by = above ? y - 11 - bh - extra : y + 11 + extra;
        if (by < g.priceTop + 1 || by + bh > g.priceBottom - 1) continue;
        for (const bx of xOpts) {
          const box = { x: bx, y: by, w: bw, h: bh };
          if (isFree(box, [...boxes, ...markerBoxes], 2)) { picked = box; break; }
        }
        if (picked) break;
      }
      if (picked) break;
    }
    if (!picked) continue;
    boxes.push(picked);
    addOcc(picked);

    ctx.save();
    rr(ctx, picked.x, picked.y, picked.w, picked.h, 6);
    ctx.fillStyle = 'rgba(9,13,20,0.92)'; ctx.fill();
    ctx.strokeStyle = hexToRgba(color, 0.65); ctx.lineWidth = 1; ctx.stroke();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.font = fPrice; ctx.fillStyle = '#fff';
    ctx.fillText(priceTxt, picked.x + picked.w / 2, picked.y + 3);
    ctx.font = fPct; ctx.fillStyle = p.pct >= 0 ? '#34d399' : '#fb7185';
    ctx.fillText(pctTxt, picked.x + picked.w / 2, picked.y + 3 + (isMobile ? 11.5 : 13));
    ctx.restore();
  }

  // "현재" 태그
  const tagX = clamp(m.anchorX, g.left + 22, g.right - 22);
  const tagBox = pill(ctx, '현재', tagX, g.priceTop + 4, {
    align: 'center', baseline: 'top', color: '#e2e8f0', bg: 'rgba(30,41,59,0.95)', border: 'rgba(100,116,139,0.7)',
    font: `700 10px ${FONT}`, padX: 6, padY: 2,
  });
  addOcc(tagBox);
  ctx.restore();
}

/* ── 오른쪽 가격축 (현재가 pill 포함) ── */
function drawRightAxis(m) {
  // (그리드 라벨은 drawGrid에서 그림) 현재가 pill은 drawCurrentPrice에서
}

function drawCurrentPrice(m) {
  const { g, a } = m;
  const y = m.yToPx(a.price);
  if (y < g.priceTop || y > g.priceBottom) return;
  ctx.save();
  ctx.strokeStyle = a.changePct >= 0 ? 'rgba(45,212,167,0.55)' : 'rgba(246,70,93,0.55)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(g.left, Math.round(y) + 0.5); ctx.lineTo(g.right, Math.round(y) + 0.5); ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  pill(ctx, fmtPrice(a.price), g.right + 3, clamp(y, g.priceTop + 9, g.priceBottom - 9), {
    align: 'left', baseline: 'middle', color: '#fff',
    bg: a.changePct >= 0 ? '#0f8f6f' : '#c9364f', border: 'rgba(255,255,255,0.25)',
    font: `700 10.5px ${FONT}`, padX: 5, padY: 2.5,
  });
}

/* ── 십자선 ── */
function drawCrosshair(m) {
  const h = state.hover;
  if (!h || state.drag) return;
  const { g, v, a } = m;
  const inside = h.x >= g.left && h.x <= g.right && h.y >= g.priceTop && h.y <= g.rsiBottom;
  if (!inside) return;

  ctx.save();
  ctx.strokeStyle = 'rgba(148,163,184,0.45)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);

  // 과거 캔들 영역
  if (h.x < g.right && h.x <= Math.max(m.anchorX, g.left) && v.offset >= 0) {
    const rel = (h.x - g.left) / m.barW;
    const i = clamp(Math.floor(v.startIdx + rel), v.startIdx, v.endIdx);
    const x = Math.round(m.xIdx(i)) + 0.5;
    const y = Math.round(clamp(h.y, g.priceTop, g.priceBottom)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, g.priceTop); ctx.lineTo(x, g.rsiBottom); ctx.stroke();
    if (h.y < g.volTop) {
      ctx.beginPath(); ctx.moveTo(g.left, y); ctx.lineTo(g.right, y); ctx.stroke();
      // 종가 점
      const cy = m.yToPx(a.bars[i][4]);
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x, cy, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = '#0b0e14'; ctx.lineWidth = 1.2; ctx.stroke();
      // 가격 축 표시
      pill(ctx, fmtPrice(m.pxToY(clamp(h.y, g.priceTop, g.priceBottom))), g.right + 3, y, {
        align: 'left', baseline: 'middle', color: '#fff', bg: '#334155', border: 'rgba(148,163,184,0.4)',
        font: `600 10px ${FONT}`, padX: 4, padY: 2,
      });
    } else if (h.y >= g.volTop && h.y <= g.volBottom) {
      const vv = a.bars[i][5] || 0;
      pill(ctx, fmtVol(vv), g.right + 3, clamp(h.y, g.volTop + 9, g.volBottom - 9), {
        align: 'left', baseline: 'middle', color: '#cbd5e1', bg: '#1e293b', border: 'rgba(100,116,139,0.5)',
        font: `600 10px ${FONT}`, padX: 4, padY: 2,
      });
    }
  } else if (state.overlays.forecast && h.x > Math.max(m.anchorX, g.right + 1)) {
    // 미래 영역: 세로선만
    const x = Math.round(h.x) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, g.priceTop); ctx.lineTo(x, g.rsiBottom); ctx.stroke();
  }
  ctx.restore();
}

/* ── 툴팁 ── */
function updateTooltip(m) {
  const h = state.hover;
  const tt = el.tooltip;
  if (!h || state.drag) { tt.hidden = true; return; }
  const { g, v, a } = m;
  const inside = h.x >= g.left && h.x <= g.right && h.y >= g.priceTop && h.y <= m.g.rsiBottom;
  if (!inside) { tt.hidden = true; return; }

  let html = '';
  if (h.x <= Math.max(m.anchorX, g.left) && h.x < g.right) {
    const rel = (h.x - g.left) / m.barW;
    const i = clamp(Math.floor(v.startIdx + rel), v.startIdx, v.endIdx);
    const b = a.bars[i];
    const prev = i > 0 ? a.bars[i - 1][4] : b[1];
    const ch = b[4] / prev - 1;
    const rsi = a.series.rsi14[i];
    const sma20 = a.series.sma20[i], sma50 = a.series.sma50[i], sma200 = a.series.sma200[i];
    const wksAgo = v.n - 1 - i;
    html = `<div class="tt-date">${dUTC(b[0])} 주봉 <small>${i === v.n - 1 ? '진행 중' : `${wksAgo}주 전`}</small></div>
      <div class="tt-row"><span>시가</span><b>${fmtPrice(b[1])}</b></div>
      <div class="tt-row"><span>고가</span><b>${fmtPrice(b[2])}</b></div>
      <div class="tt-row"><span>저가</span><b>${fmtPrice(b[3])}</b></div>
      <div class="tt-row"><span>종가</span><b>${fmtPrice(b[4])}</b></div>
      <div class="tt-row"><span>등락</span><b class="${ch >= 0 ? 'up' : 'down'}">${fmtPct(ch)}</b></div>
      <div class="tt-row"><span>거래량</span><b>${fmtVol(b[5])}</b></div>
      <div class="tt-sep"></div>
      <div class="tt-row"><span>RSI 14</span><b>${rsi == null ? '—' : rsi.toFixed(1)}</b></div>
      <div class="tt-row"><span>20 / 50 / 200주선</span><b>${sma20 == null ? '—' : fmtPrice(sma20)} · ${sma50 == null ? '—' : fmtPrice(sma50)} · ${sma200 == null ? '—' : fmtPrice(sma200)}</b></div>`;
  } else if (state.overlays.forecast) {
    const HOR = m.HOR;
    const week = ((h.x - m.anchorX) / m.futW) * HOR;
    const sc = a.scenarios[state.scenario];
    let near = null;
    for (const p of sc.points) if (Math.abs(m.xFut(p.week) - h.x) < 34 && Math.abs(m.yToPx(p.price) - h.y) < 26) near = p;
    if (near) {
      html = `<div class="tt-date">${dUTC(near.t)} <small>+${near.week}주 · ${SC_NAMES[state.scenario]} 시나리오</small></div>
        <div class="tt-note">${escapeHtml(near.label)}</div>
        <div class="tt-row"><span>목표가</span><b>${fmtPrice(near.price)}</b></div>
        <div class="tt-row"><span>현재가 대비</span><b class="${near.pct >= 0 ? 'up' : 'down'}">${fmtPct(near.pct)}</b></div>
        <div class="tt-row"><span>가격</span><b>${fmtPrice(m.pxToY(clamp(h.y, g.priceTop, g.priceBottom)))}</b></div>`;
    } else {
      const t = a.lastBarTime + week * WEEK;
      const pAtY = m.pxToY(clamp(h.y, g.priceTop, g.priceBottom));
      html = `<div class="tt-date">${week >= 0 ? dUTC(t) : dUTC(a.lastBarTime)} <small>${week >= 0 ? `+${Math.round(week)}주 (예측)` : '현재'}</small></div>
        <div class="tt-row"><span>${SC_NAMES[state.scenario]} 시나리오</span><b>${fmtPrice(pAtY)}</b></div>
        <div class="tt-row"><span>현재가 대비</span><b class="${pAtY >= a.price ? 'up' : 'down'}">${fmtPct(pAtY / a.price - 1)}</b></div>
        <div class="tt-row"><span>가격</span><b>${fmtPrice(pAtY)}</b></div>`;
    }
  } else {
    tt.hidden = true; return;
  }

  tt.innerHTML = html;
  tt.hidden = false;
  const tw = tt.offsetWidth, th = tt.offsetHeight;
  let left = h.x + 16, top = h.y + 14;
  if (left + tw > canvasW - 4) left = h.x - tw - 16;
  if (top + th > canvasH - 4) top = h.y - th - 10;
  tt.style.left = Math.max(4, left) + 'px';
  tt.style.top = Math.max(4, top) + 'px';
}

/* ───────────────────────────── 이벤트 ───────────────────────────── */
function bindEvents() {
  // 그룹 탭
  el.groupTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-group]');
    if (!btn) return;
    state.group = btn.dataset.group;
    for (const b of el.groupTabs.querySelectorAll('button')) b.classList.toggle('active', b === btn);
    renderCards();
  });

  // 카드 선택
  el.cards.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (card) selectAsset(card.dataset.id);
  });

  // 기간
  el.tfControls.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tf]');
    if (!btn) return;
    state.tf = btn.dataset.tf;
    resetViewForTf();
    updateTFButtons();
    renderDetail(); // 범례의 기간 표시 갱신
    render();
  });

  // 시나리오
  el.scControls.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-sc]');
    if (!btn) return;
    state.scenario = btn.dataset.sc;
    for (const b of el.scControls.querySelectorAll('button')) b.classList.toggle('active', b === btn);
    el.tooltip.hidden = true;
    renderDetail();
    render();
  });

  // 오버레이
  el.overlayControls.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-ov]');
    if (!btn) return;
    const k = btn.dataset.ov;
    state.overlays[k] = !state.overlays[k];
    btn.classList.toggle('on', state.overlays[k]);
    renderLegend();
    render();
  });

  // 캔버스 상호작용
  const cv = el.canvas;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.pointers.size === 2) {
      const [p1, p2] = [...state.pointers.values()];
      state.pinch = { dist: Math.max(10, Math.hypot(p1.x - p2.x, p1.y - p2.y)), count: state.view.count, offset: state.view.offset };
      state.drag = null;
      el.canvasWrap.classList.add('dragging');
    } else {
      state.drag = { startX: e.clientX, startOffset: state.view.offset };
      el.canvasWrap.classList.add('dragging');
    }
    state.hover = null;
  });
  cv.addEventListener('pointermove', (e) => {
    if (state.pointers.has(e.pointerId)) state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const a = currentAsset();
    const n = a.bars.length;
    if (state.pointers.size === 2 && state.pinch) {
      const [p1, p2] = [...state.pointers.values()];
      const d = Math.max(10, Math.hypot(p1.x - p2.x, p1.y - p2.y));
      const ratio = state.pinch.dist / d;
      const newCount = clamp(Math.round(state.pinch.count * ratio), 24, n);
      state.view.count = newCount;
      state.view.offset = clamp(state.pinch.offset, 0, n - newCount);
      updateTFButtons();
      render();
      return;
    }
    if (state.drag) {
      const dx = e.clientX - state.drag.startX;
      const v = getView(a);
      const totalW = canvasW - 8 - (canvasW < 520 ? 56 : 66);
      const pastW = totalW * (1 - futFracFor(v.count, a.scenarios.base.horizonWeeks || 78));
      const barW = pastW / v.count;
      const delta = Math.round(dx / barW);
      state.view.offset = clamp(state.drag.startOffset + delta, 0, Math.max(0, n - v.count));
      updateTFButtons();
      render();
      return;
    }
    const rect = cv.getBoundingClientRect();
    state.hover = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    render();
  });
  const endPointer = (e) => {
    state.pointers.delete(e.pointerId);
    if (state.pointers.size < 2) state.pinch = null;
    if (state.pointers.size === 0) {
      state.drag = null;
      el.canvasWrap.classList.remove('dragging');
    }
  };
  cv.addEventListener('pointerup', endPointer);
  cv.addEventListener('pointercancel', endPointer);
  cv.addEventListener('pointerleave', () => {
    if (!state.drag) { state.hover = null; render(); }
  });

  // 휠 확대/축소 (커서 기준)
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const a = currentAsset();
    const g = getGeom();
    const v = getView(a);
    const rect = cv.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const totalW = g.right - g.left;
    const pastW = totalW * (1 - futFracFor(v.count, a.scenarios.base.horizonWeeks || 78));
    const frac = clamp((mx - g.left) / pastW, 0, 1);
    const anchorIdx = v.startIdx + frac * v.count;
    const factor = Math.exp(e.deltaY * 0.0012);
    const newCount = clamp(Math.round(v.count * factor), 24, v.n);
    const newStart = anchorIdx - frac * newCount;
    const newEnd = newStart + newCount - 1;
    state.view.count = newCount;
    state.view.offset = clamp(Math.round((v.n - 1) - newEnd), 0, Math.max(0, v.n - newCount));
    updateTFButtons();
    render();
  }, { passive: false });

  cv.addEventListener('dblclick', () => {
    resetViewForTf();
    updateTFButtons();
    render();
  });

  // 키보드: 좌우 자산 이동
  window.addEventListener('keydown', (e) => {
    if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const list = state.assets.filter((a) => state.group === 'all' || a.group === state.group);
    if (!list.length) return;
    const idx = list.findIndex((a) => a.id === state.assetId);
    const next = list[(idx + (e.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length];
    if (next) selectAsset(next.id);
  });
}

boot();
