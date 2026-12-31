import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSETS, analyzeAsset, isValidBar } from './fetch-and-analyze.mjs';

// 2026-12-31 회귀: Yahoo가 CME 원자재 6종의 현재 세션 부분 봉을
// O=0, H=0, L=0, C=현재가, V=0 으로 내려줘 저점·하락 확장이 0으로 오염됐다.
const WEEK = 7 * 24 * 3600;
const START = Date.UTC(2021, 0, 4, 5) / 1000; // 2021-01-04 05:00 UTC (월요일)
const COUNT = 280;
const GOLD = ASSETS.find((a) => a.id === 'GOLD');
const WTI = ASSETS.find((a) => a.id === 'WTI');
const sig6 = (x) => Number(x.toPrecision(6));

function baseSeries(count = COUNT) {
  const timestamps = [], open = [], high = [], low = [], close = [], volume = [];
  let prev = 100;
  for (let i = 0; i < count; i++) {
    const c = 100 + 18 * Math.sin(i / 9) + 0.05 * i;
    const o = prev;
    timestamps.push(START + i * WEEK);
    open.push(o);
    high.push(Math.max(o, c) * 1.012);
    low.push(Math.min(o, c) * 0.988);
    close.push(c);
    volume.push(1000 + i);
    prev = c;
  }
  return { timestamps, open, high, low, close, volume };
}

function makeRaw({ live, tail = [] }) {
  const s = baseSeries();
  for (const bar of tail) {
    s.timestamps.push(bar.t);
    s.open.push(bar.o);
    s.high.push(bar.h);
    s.low.push(bar.l);
    s.close.push(bar.c);
    s.volume.push(bar.v ?? 0);
  }
  const lastT = s.timestamps[s.timestamps.length - 1];
  return {
    timestamps: s.timestamps,
    quote: { open: s.open, high: s.high, low: s.low, close: s.close, volume: s.volume },
    meta: { regularMarketPrice: live, regularMarketTime: lastT, currency: 'USD', fullExchangeName: 'COMEX' },
  };
}

test('zeros-out current-session bar is dropped and the live price folds into the last valid weekly bar', () => {
  const s = baseSeries();
  const lastClose = s.close[COUNT - 1];
  const live = Number((lastClose * 1.02).toFixed(4));
  const zeroT = START + COUNT * WEEK;
  const raw = makeRaw({ live, tail: [{ t: zeroT, o: 0, h: 0, l: 0, c: live, v: 0 }] });

  const a = analyzeAsset(GOLD, raw);
  assert.equal(a.barCount, COUNT, 'zero-OHLC bar is not counted');
  assert.equal(a.bars.length, COUNT);
  assert.equal(a.lastBarTime, s.timestamps[COUNT - 1], 'last bar stays the last valid weekly bar (not the zero bar)');
  assert.equal(a.bars.at(-1)[0], s.timestamps[COUNT - 1]);

  const last = a.bars.at(-1);
  assert.equal(last[1], sig6(s.open[COUNT - 1]), 'open kept');
  assert.equal(last[2], sig6(Math.max(s.high[COUNT - 1], live)), 'high extended by live price');
  assert.equal(last[3], sig6(Math.min(s.low[COUNT - 1], live)), 'low stays above zero');
  assert.equal(last[4], sig6(live), 'close = live price');
  assert.equal(a.price, sig6(live));

  for (const b of a.bars) {
    assert.ok(b[1] > 0 && b[2] > 0 && b[3] > 0 && b[4] > 0, 'every kept bar has positive OHLC');
    assert.ok(b[2] >= Math.max(b[1], b[4]) - 1e-9 && b[3] <= Math.min(b[1], b[4]) + 1e-9, 'OHLC consistent');
  }
  assert.ok(a.indicators.low52 > 0, 'low52 is not zeroed out');
  assert.ok(a.cycle.low > 0, 'cycle low is not zeroed out');
  assert.ok(a.fib.extDown.every((f) => f.price > 0), 'down extension stays positive');
});

test('inconsistent OHLC bar (high below close) is skipped too', () => {
  const s = baseSeries();
  const live = Number((s.close[COUNT - 1] * 1.01).toFixed(4));
  const badT = START + COUNT * WEEK;
  const raw = makeRaw({ live, tail: [{ t: badT, o: 100, h: 99, l: 98, c: 101, v: 10 }] });
  const a = analyzeAsset(GOLD, raw);
  assert.equal(a.barCount, COUNT);
  assert.equal(a.lastBarTime, s.timestamps[COUNT - 1]);
});

test('a zero or non-finite live price is not merged into the last bar', () => {
  for (const live of [0, -1, NaN]) {
    const s = baseSeries();
    const raw = makeRaw({ live, tail: [{ t: START + COUNT * WEEK, o: 0, h: 0, l: 0, c: 0, v: 0 }] });
    const a = analyzeAsset(GOLD, raw);
    assert.equal(a.barCount, COUNT);
    const last = a.bars.at(-1);
    assert.equal(last[4], sig6(s.close[COUNT - 1]), `close falls back to last valid close (live=${live})`);
    assert.equal(last[3], sig6(s.low[COUNT - 1]), 'low unchanged');
    assert.equal(last[2], sig6(s.high[COUNT - 1]), 'high unchanged');
    assert.equal(a.price, sig6(s.close[COUNT - 1]));
  }
});

test('bar guard keeps the real WTI April 2020 negative-price week and rejects non-positive bars elsewhere', () => {
  const wtiApr2020 = Date.UTC(2020, 3, 20, 4) / 1000; // 2020-04-20 주: 저가 -40.32 (실제 기록)
  assert.equal(isValidBar(WTI, wtiApr2020, 17.73, 18.26, -40.32, 16.94), true);
  assert.equal(isValidBar(GOLD, wtiApr2020, 17.73, 18.26, -40.32, 16.94), false, 'exception is WTI-only');
  assert.equal(isValidBar(WTI, Date.UTC(2026, 11, 31, 6) / 1000, 0, 0, 0, 3576.1), false, '0-OHLC bar rejected even for WTI');
  assert.equal(isValidBar(GOLD, START, 10, 12, 9, 11), true);
  assert.equal(isValidBar(GOLD, START, 0, 12, 9, 11), false);
  assert.equal(isValidBar(GOLD, START, 10, 9.5, 9, 11), false, 'high below max(open, close)');
  assert.equal(isValidBar(GOLD, START, 10, 12, 10.5, 11), false, 'low above min(open, close)');
  assert.equal(isValidBar(GOLD, START, NaN, 12, 9, 11), false);
});
