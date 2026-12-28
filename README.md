# 파동 레이더 (Wave Radar)

크립토 대표 6종과 원자재 대표 6종의 **실제 주봉(OHLCV) 가격**으로 사이클 위치, 수요/매집 구간, 피보나치, 향후 3가지 파동 시나리오(기본·강세·약세)를 그려 주는 정적 웹앱입니다.

- 빌드 도구 없음: `index.html` + `styles.css` + `app.js` + `data/markets.json`
- 차트는 외부 CDN 없이 **HTML5 Canvas 직접 구현** (캔들스틱, 거래량, RSI, 이동평균, 지그재그 스윙, 수요 구간, 피보나치, 발광 점선 예측 경로, 호버 툴팁, 휠/핀치 확대·드래그 이동)
- 모바일(390px)~데스크톱(1440px) 반응형, TradingView풍 다크 테마

## 대상 자산 12종

| 구분 | 자산 | Yahoo Finance 심볼 |
|---|---|---|
| 크립토 | 비트코인(BTC), 이더리움(ETH), 솔라나(SOL), 리플(XRP), BNB, 도지코인(DOGE) | `BTC-USD`, `ETH-USD`, `SOL-USD`, `XRP-USD`, `BNB-USD`, `DOGE-USD` |
| 원자재 | 금(GOLD), 은(SILVER), 구리(COPPER), 원유(WTI), 천연가스(NG), 플래티넘(PL) | `GC=F`, `SI=F`, `HG=F`, `CL=F`, `NG=F`, `PL=F` |

> 모든 가격은 Yahoo Finance Chart API에서 받은 **실제 주봉 15년 데이터**(`range=15y&interval=1wk`)입니다. 가상·임의의 숫자는 없습니다.
> 진행 중인 마지막 주봉은 Yahoo의 실시간 현재가(`regularMarketPrice`)로 갱신하며, 화면 상단·카드·차트에 **데이터 기준 시각(KST)·출처·최종가**를 표시합니다.

## 데이터 갱신

```bash
npm run update     # = node scripts/fetch-and-analyze.mjs → data/markets.json 생성
npm run verify     # = node scripts/verify.mjs → 데이터·시나리오·정적 파일 무결성 검증
```

- 외부 패키지 없이 Node 18+ 내장 `fetch`만 사용합니다.
- 실행하면 12종의 주봉을 받아 검증(봉 개수, 주간 간격 7일, 현재가-종가 괴리, 최신 봉 신선도) 후 `data/markets.json`(약 0.9MB)을 덮어씁니다.
- `.github/workflows/update-markets.yml`이 **매일 07:30 KST**(UTC 22:30) 자동 실행해 데이터를 갱신하고, 변경이 있으면 커밋·푸시합니다(수동 실행 `workflow_dispatch` 가능).

## 분석 엔진 (`scripts/fetch-and-analyze.mjs`)

실제 주봉 가격만으로 아래를 결정론적으로 계산합니다.

1. **지표**: SMA 20/50/200주, RSI(14, Wilder), ATR(14, Wilder), 52주 고저, 12주 수익률, 50주선 기울기.
2. **스윙(ZigZag)**: 최근 3년 주간 ATR% 중앙값 × 2.2(4~12%로 제한) 임계값으로 고점·저점 피벗을 검출 → 추세 구조(HH/HL vs LH/LL) 판정.
3. **사이클 단계(4단계)**: 하락(Decline) · 매집(Accumulation) · 회복(Recovery) · 확장(Expansion).
   - 각 단계별 규칙 점수(이동평균 배열, 고점 대비 낙폭, 저점 근접도, RSI, 모멘텀, 변동성 수축, 저점 유지 등)를 합산해 최고점 단계를 채택하고, 4단계 점수와 판정 근거·신뢰도를 함께 저장·표시합니다.
4. **피보나치**: 5년 사이클 고점→저점 범위의 되돌림 0.236/0.382/0.5/0.618/0.786, 그리고 마지막 하락 다리(직전 스윙 고점→최근 스윙 저점) 기준 확장 1.272/1.618.
5. **수요/매집 구간**: 최근 3년 스윙 저점 밀집(±10%) + 달러 거래대금(close×volume) 거래량 프로파일의 최대 지지 노드 → 구간 상·하단, 근거 문자열.
6. **3가지 시나리오(78주 ≈ 1년 6개월 지평선)**:
   - **기본(Base)**: 현재 단계에 맞는 반등 → 매집 구간 → 회복 경로 (피보나치 0.382·0.5, 이동평균, 스윙 저항/지지를 경유지로 사용)
   - **강세(Bull)**: 저항 돌파 → 리테스트 → 0.5/0.618/0.786 → 사이클 고점 회복·확장
   - **약세(Bear)**: 구간 하단 이탈 → 반등 실패 → 1.272 확장 → 최종 목표
   - 각 경유지는 `가격 · 현재가 대비 % · 주차/시각 · 라벨`을 가지며, 스윙 피벗 간격으로 추정한 파동 길이를 사용합니다.
7. **해석 3줄 · 타임라인 · 지표 카드 · 차트용 지표 배열**을 사전 계산해 JSON에 함께 저장합니다.

### 면책

> 실제 과거 가격 기반의 기술적 파동 시나리오이며, 미래 수익이나 가격을 보장하지 않습니다. 투자 판단의 참고 자료로만 활용하세요.

(앱 화면 하단과 `meta.disclaimer`에 동일 문구가 표시됩니다.)

## 화면 구성

- **헤더**: 제목 `파동 레이더 (Wave Radar)`, 데이터 기준일(KST) 배지, 출처 배지, `전체 12 / 크립토 6 / 원자재 6` 탭
- **종합 레이더 카드 12종**: 현재가, 이번 주 등락, 고점 대비, 사이클 단계 배지, 미니 스파크라인(실제 종가 + 기본 시나리오 점선), 기본 목표 — 클릭 시 상세 차트 전환
- **메인 차트**: 주봉 캔들 + 거래량 + RSI 패널, 기간(1년/3년/5년/전체), 시나리오(기본/강세/약세), 오버레이 토글(20/50/200주선·수요/매집 구간·피보나치·파동 라벨·예측 경로), 호버 OHLCV·RSI 툴팁, 휠·핀치 줌, 드래그 팬, 더블클릭 초기화
- **분석 패널**: 현재 위치 해석 3줄, 주요 경유지 타임라인(현재 → 경유지 → 목표), 기술 지표 카드(RSI·200주선 괴리·52주 고저·ATR 변동성), 사이클 고점/저점, 4단계 점수 막대와 판정 근거

## 로컬 실행

```bash
npm run serve          # python3 -m http.server 4173 → http://localhost:4173
# 또는 아무 정적 서버 (예: npx serve .)
```

## 검수 도구

```bash
npm run verify         # 830+ 항목 데이터 무결성 검증 (외부 의존성 없음)
npm run screenshot     # Playwright(Chromium)로 데스크톱 1440×900 / 모바일 390×844 스크린샷 + 동작 검수
```

`screenshot` 스크립트는 `playwright` devDependency와 Chromium이 필요합니다 (`npm i && npx playwright install chromium`).
검수 결과 스크린샷은 `screenshots/`에 저장됩니다: `desktop-btc-chart.png`, `desktop-gold-chart.png`, `desktop-silver-chart.png`, `mobile-btc-chart.png` 등.

## 배포

### GitHub Pages (현재 운영 중)

- 주소: **https://rrjrrshop-dotcom.github.io/wave-radar/**
- `main` 브랜치 루트(`/`)를 그대로 게시합니다. 빌드 없음.
- GitHub Pages(무료)는 공개 저장소에서만 동작하므로 이 저장소는 **public**입니다(시크릿·개인정보 없음). 비공개로 되돌리면 Pages도 꺼집니다.
- `data/markets.json`이 매일 07:30 KST Actions로 갱신·커밋되면 Pages가 자동으로 다시 배포합니다.

### Vercel (Import 대기)

빌드가 없는 정적 사이트입니다. Vercel에서 GitHub 저장소 `rrjrrshop-dotcom/wave-radar`를 Import하면 별도 설정 없이 루트(`index.html`)가 배포됩니다.

- Framework Preset: **Other** · Build Command: 없음 · Output Directory: `.` (루트) · Root Directory: `./`
- `vercel.json`: `cleanUrls`, `data/*` 재검증 캐시 헤더
- `.vercelignore`: `node_modules`, `screenshots`, `scripts`, `raw` 제외
- 원클릭 Import URL: `https://vercel.com/new/import?s=https://github.com/rrjrrshop-dotcom/wave-radar`
- Import 후 **Deploy**를 누르면 Vercel 2단계 인증(인증 앱 6자리 코드)을 한 번 입력해야 프로젝트가 생성됩니다.

## 폴더 구조

```
wave-radar/
├─ index.html                      # 앱 진입점
├─ styles.css                      # 다크 테마·반응형 스타일
├─ app.js                          # 카드·차트(Canvas)·분석 패널·상호작용
├─ data/markets.json               # 12종 주봉 + 분석 결과 (스크립트가 생성)
├─ scripts/
│  ├─ fetch-and-analyze.mjs        # Yahoo Finance 수집 + 파동 분석 엔진
│  ├─ verify.mjs                   # 무결성 검증
│  └─ screenshot.mjs               # Playwright 스크린샷·동작 검수
├─ screenshots/                    # 검수 스크린샷
├─ .github/workflows/update-markets.yml  # 매일 자동 갱신
├─ vercel.json / .vercelignore
└─ README.md
```
