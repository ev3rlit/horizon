# TA-04 실습 · 사구의 바람과 산악의 물길

[피처 목록](README.md) · [지형 분석](04-analysis.ko.md) · [데이터 계약](29-architecture.ko.md)

같은 지형을 Studio에서 관찰하고 제작용 16비트 마스크로 저장한다. 두 경로 모두 원본 DEM에 월드 설정과 절차적 요철이 적용된 **중앙 32km 지형의 확정 삼각형**을 읽는다. 수면 아래는 바닥을 포함하고 바위, 풀, 건축물의 높이는 제외한다.

## 1. 사구의 풍상면과 풍하면

저장소 루트에서 Node.js 24와 [실행 환경](../../../README.md#실행)을 준비한다.

```sh
npm ci
npm --prefix examples/studio run build
npm start -- --world=04-stokksnes.json --frame=0 --gate
```

1. **M**으로 지형 지도를 열고 **125 m**를 선택한다. 지도의 한 변은 384셀이고 한 셀은 약 0.326m다.
2. 오른쪽 위 **지도 레이어**에서 **바람 노출**을 고른다. 주황색은 바람이 오르막을 타는 면, 파란색은 반대편이다. 풍향은 바람이 진행하는 방향이다.
3. **바람 진행 방향**을 사구 기준 71°에서 251°로 바꾼다. 같은 위치에서 노출값의 부호가 바뀐다. 지도 밖으로 마우스를 옮기면 카메라 아래 셀의 값을 읽는다.
4. **경사**와 **사면향**으로 바꿔 경사가 급한 면과 그 면의 내리막 방향을 비교한다. 아래쪽의 삼각형 경사는 현재 좌표에 닿는 한 면의 값이다. 위의 격자 경사는 이웃 표본까지 사용하므로 두 값은 다를 수 있다.

![Stokksnes의 바람 노출 지도와 Studio 장면](../../stills/ta-wind.jpg)

## 2. 산악의 집수와 유로

```sh
npm start -- --world=05-landmannalaugar.json --frame=0 --gate
```

**M → 8 km → 집수와 유로**를 선택한다. 밝은 물길 위쪽에 포인터를 두면 노란 선이 해당 셀에서 하류로 내려간다. **볼록·오목**에서 계곡 바닥과 능선의 부호가 어떻게 다른지 확인한다. 지도를 클릭하면 기존과 같이 카메라가 이동한다.

![Landmannalaugar 산악 지형의 집수와 포인터에서 이어지는 유로](../../stills/ta-drainage.jpg)

**해석 범위**를 확인한다. 분석은 현재 지도 안에서 끝난다. 외부 유역에서 들어오는 물, 강수, 투수성, 수면 높이와 유속은 계산하지 않는다. 확대하면 셀 크기와 상류 범위가 함께 바뀐다. 노란 선은 지형상 가능한 한 경로이며 강의 실제 위치나 유량을 보증하지 않는다.

## 3. 제작용 마스크 저장

```sh
npm --prefix examples/studio run bake:masks -- examples/studio/worlds/04-stokksnes.json artifacts/masks/dunes --span=125
npm --prefix examples/studio run bake:masks -- examples/studio/worlds/05-landmannalaugar.json artifacts/masks/ridges --span=8000
```

[내보내기 도구](../../../examples/studio/scripts/bake-masks.mjs)는 새 폴더에만 쓴다. 같은 작업을 다시 실행할 때는 새 출력 경로를 선택한다. 마지막에 기록되는 `manifest.json`에 월드 해시, 좌상단 첫 셀 중심, 축, 표본 간격, 방위와 채널별 복원식·체크섬이 있다. 표고 원자료를 쓴 경우 함께 복사한 `NOTICE.txt`를 유지한다.

| 선택 인자 | 기본값과 의미 |
|---|---|
| `--x`, `--z` | 첫 카메라 위치(m). 지도 범위가 중앙 지형을 벗어나면 중심을 안쪽으로 옮긴다. |
| `--span` | 한 변의 길이(m). 기본 32000, 0 초과 32000 이하 |
| `--side` | 한 변의 셀 수. 기본 384, 정수 2~2049 |
| `--heading` | 북쪽 0°, 동쪽 90°. 사구 방위가 없으면 0°로 가정한다. |

PNG 7장은 선형 데이터다. 제작 도구에서 자동 sRGB 변환을 끄고 16비트를 유지한다. 부호가 있는 값은 픽셀 코드 `q`를 0~65535 정수로 읽어 **offset + step × q**로 복원한다. 일정한 채널은 `step = 0`이다. 미리보기의 컬러 범례는 파일에 들어가지 않는다.

| 채널 | 단위와 해석 |
|---|---|
| `heights.png` | 월드 높이(m). 석호 아래의 지면 포함 |
| `slope.png` | 수평면으로부터 경사각(°). 지도에서는 60° 이상 같은 색 |
| `aspect.png` | 내리막 방위(°). 65535는 방향이 정의되지 않은 셀. 0°와 360°가 이어지므로 각도를 선형 보간하지 않는다. |
| `laplacian.png` | 높이 라플라시안(m⁻¹). 양수는 오목, 음수는 볼록. 안장점에서는 두 축이 상쇄될 수 있다. |
| `exposure.png` | 무차원 국소 풍상 노출도. −1~1. 먼 산이나 장애물의 차폐를 포함하지 않는다. |
| `accumulation.png` | 복원값은 log₂(셀 수). 2의 거듭제곱으로 되돌리고 간격의 제곱을 곱하면 근사 집수 면적(m²)이다. 정확한 정수는 코어의 `accumulation`을 쓴다. |
| `downstream.png` | 원시 코드 0은 종착, 1~8은 북·북동·동·남동·남·남서·서·북서다. 최근접 표본을 쓰고 자동 정규화하지 않는다. |

셀 중심은 `firstCenter + [열, 행] × spacing`이다. 외부 제작 도구에서 상하가 바뀌지 않도록 +X는 동쪽, +Z는 남쪽으로 둔다. 같은 지역을 여러 타일로 자르면 경계의 상류 기여가 사라지므로 유역 전체를 먼저 계산하고 자른다.

### 이웃 셀을 포함해 나누기

```sh
npm --prefix examples/studio run bake:masks -- examples/studio/worlds/06-namib.json artifacts/namib-tiles --side=384 --span=3072 --tiles=3
npm --prefix examples/studio run test:mask-tiles
```

빈 출력 경로를 지정한다. `--tiles`는 한 축의 분할 수로 1~16 사이에서 `side`를 나누어떨어지게 정한다. 기본값 1은 단일 영역 포맷 v1을 유지한다. 2 이상은 v2다. 위 예는 전역 384×384를 먼저 분석해 유역·방향·양자화 범위를 확정한 뒤 각 채널을 3×3으로 자른다. 각 파일은 중심 128×128과 상하좌우·대각선 이웃 1셀을 합한 130×130이다. 바깥 테두리는 맨 끝 셀을 반복한다. 합칠 때는 중복 1셀을 버리고 하류 방향은 원래 좌표에 적용한다. 개별 타일에서 유로를 다시 계산하면 상류 면적이 줄어든다.

[검사](../../../examples/studio/tests/mask-tiles.mjs)는 PNG를 직접 풀어 전역 경계, 타일 모서리와 하류 누적을 대조한다. 이 분석 범위 밖의 유입은 여전히 포함하지 않는다. 이 7개 파일과 [재질용 정점 속성](landscape-guide.ko.md)은 입력 격자가 다르다.

## 4. 독립 코어에서 재사용

`npm run build:core` 후 저장소 루트의 ESM 스크립트에서 실행할 수 있다. 아래 예시는 동쪽으로 올라가는 45° 평면이다.

```js
import { analysisRegion, sampleTerrainGrid, analyzeTerrain } from 'everlight-engine/core'

const region = analysisRegion(0, 0, 3)
const grid = sampleTerrainGrid((x, z) => x, region, 3)
const a = analyzeTerrain(grid, 90)
console.log(a.slope[4], a.aspect[4], a.downstream[4], a.accumulation[4])
// 45 270 3 2
```

[분석 코어](../../../packages/engine/src/analysis.ts)는 행 우선 순서로 배열을 반환한다. 입력 높이 배열은 그대로 참조하므로 분석 중에 수정하지 않는다. 사면향이 정의되지 않거나 하류가 없을 때 각 채널의 코어 값은 −1이다. PNG의 인코딩 규칙과 구분한다.

- 내부 셀의 기울기는 중앙 차분, 경계는 단측 차분이다. 라플라시안에는 양쪽 이웃이 모두 존재하는 축만 더한다. 경계의 곡률 해석은 제한적이다.
- 노출도는 `−sin(경사) × cos(내리막 방위 − 바람 진행 방위)`다. 각도는 삼각함수에 넣기 전 라디안으로 바꾼다. 수평면의 노출도는 0이다.
- [D8](../../../packages/engine/src/drainage.ts)은 이웃 8개 중 거리당 낙차가 가장 큰 셀로 간다. 같은 낙차율에서는 북서쪽부터 행 순서로 먼저 만난 이웃을 선택한다. 더 낮은 이웃이 없으면 정지한다. 셀 자신도 집수량 1에 기여한다.
- Studio는 기본 지도의 높이를 재사용한다. 분석 레이어를 처음 열 때 추가 채널을 만들고 방향만 바꾸면 노출도만 다시 계산한다. 범위와 지형이 바뀌면 이전 작업을 중지한다. 새 이미지가 준비되기 전에는 클릭으로 이동할 수 없다.

## 5. 사구의 바람을 풀 배치에 적용하기

지도의 바람 진행 방향은 미리 보기용이다. 실제 배치는 월드에 저장된 사구 방위 `terrain.elevation.dunes.heading`을 사용한다. 지도 표시나 PNG 저장만으로는 배치가 바뀌지 않는다.

1. 1절의 Stokksnes를 0프레임에서 연다. **I → 생성 → 사초 · windward**를 선택한다.
2. **풍상면 밀도 감소**를 0에서 1로 올린다. 같은 화면 오른쪽 아래에서 빛을 받던 풀이 듬성듬성해지는 비탈을 확인한다.
3. **⌘S** 또는 **Ctrl+S**로 새 월드 파일을 저장한다. `npm start -- --open=./windward.json --frame=0 --gate`로 다시 열어 비교한다. 경로는 실제 저장한 위치로 바꾼다.

| 기본 배치 · 0 | 풍상면 밀도 감소 · 1 |
|---|---|
| ![같은 비탈의 원래 풀 배치](../../stills/ta-meadow-original.png) | ![노출된 비탈에서 일부 포기가 사라진 모습](../../stills/ta-meadow-edited.png) |

두 캡처는 1392×580 렌더의 같은 영역을 잘랐다. 좌상단은 (1002, 346), 크기는 390×192 픽셀이다. 이 월드의 `windward` 군락은 6,170포기에서 5,864포기로 줄었다. 전체는 21,075포기에서 20,769포기로 줄었다. 나머지 세 군락의 배치와 살아남은 포기의 ID·위치·크기는 유지됐다.

[배치 코드](../../../packages/engine/src/meadow.ts)는 후보 위치의 동서와 남북으로 각각 ±0.35 m 떨어진 지면을 읽는다. 지도 확대와 무관하게 표본 간격이 고정된다. 기존 조건을 통과한 포기를 제외할 확률은 `windwardThinning × smoothstep(0.02, 0.32, 노출도)`다. 두 임계값은 연출용이다. 1로 올려도 노출이 낮은 곳의 풀은 남는다. 바람에 의한 생장량이나 실제 토사 이동을 예측하지 않는다.

`meadows[].windwardThinning`은 사구가 있는 월드에서만 지정한다. 기본값은 0이다. 사구 설정을 제거할 때 이 필드도 제거한다. [월드 제작](../../guides/world/worlds.ko.md)에 다른 생성 매개변수가 있다.

## 6. 검증

```sh
npm test
npm run package
npm --prefix examples/studio run test:analysis-map
npm --prefix examples/studio run test:map
```

[코어 검사](../../../tests/analysis.test.ts)는 평면, 오목한 분지, 봉우리, 모든 셀을 직접 추적한 누적값을 검증한다. [PNG 검사](../../../examples/studio/tests/mask-png.test.mjs)는 16비트 복원과 방향 코드, [지도 검사](../../../examples/studio/tests/analysis-map.test.ts)는 표본 재사용과 취소를 확인한다. [Electron 검사](../../../examples/studio/tests/analysis-map.mjs)는 두 월드의 레이어 전환, 하류 경로, 바람 반전, 작은 창과 캡처를 확인한다. 원본 결과는 `artifacts/analysis-map/results.json`과 같은 폴더의 PNG에 남는다.

[파일 대조 검사](../../../examples/studio/tests/analysis-export.mjs)는 같은 월드와 범위에서 CLI를 실행한다. 파일별 해시와 비트 깊이, 방위와 좌표, 집수·경사·노출 표시값을 확인하고 지도의 노란 선과 하류 방향 코드를 한 셀씩 대조한다. 같은 출력 경로에 다시 쓰면 실패해야 한다. 아래 측정에서 사구 137셀, 산악 53셀의 경로가 종착점까지 일치했다. 포인터 좌표의 반올림에 따라 시작 셀은 달라질 수 있다.

| 384×384 격자의 0부터 센 (192, 192) 셀 | 경사 | 사면향 | 집수 | 노출도 |
|---|---:|---:|---:|---:|
| Stokksnes · 125 m | 1.1° | 293° | 73셀 | +0.015 |
| Landmannalaugar · 8 km | 13.6° | 73° | 1셀 | −0.068 |

[Studio 측정 기록](../../measurements/ta/analysis-map.json)은 macOS arm64에서 Electron과 WebGPU로 실행한 두 월드의 0프레임을 담는다. 분석 지도를 바꾸기 전후와 식생 설정을 저장해 다시 연 전후 모두 1392×580 캡처의 8비트 RGB 채널 절대 오차 p99가 0이었다. [비교 기준](../../../tests/pixels.mjs)은 평균 0.5 이하, p99 3 이하다. 이 검사는 같은 장면의 재현성을 확인한다.

## 7. 같은 지형을 다시 읽는 비용

`npm --prefix examples/studio run bench:analysis`로 [CPU 실험](../../../examples/studio/tests/bench-analysis.mjs)을 재현한다. 같은 위치에서 **기본 지형 → 경사 → 집수와 유로 → 반대 방향의 바람 노출**까지 네 장을 만든다. 매번 격자를 새로 만드는 대조군과 지도 범위가 같은 동안 표본을 재사용하는 Studio 경로를 번갈아 실행한다. 네 단계 모두 RGBA 배열이 바이트 단위로 같아야 통과한다.

Apple M1 Max, macOS arm64, Node.js 24.18.0에서 월드별로 3회 예열 후 각 방법을 30회씩 측정했다. 표의 시간은 네 장을 만드는 CPU 작업의 합계다. 지형을 읽는 횟수는 589,824회에서 147,456회로 줄었다.

| 위치 | 매번 재계산 p50 / p95 | 표본 재사용 p50 / p95 |
|---|---:|---:|
| Stokksnes · 125 m | 117.52 / 133.16 ms | 44.06 / 52.04 ms |
| Landmannalaugar · 8 km | 128.52 / 139.04 ms | 48.36 / 57.43 ms |

[원시 표본](../../measurements/ta/analysis-cpu.json)과 같은 형태로 `artifacts/analysis-bench/results.json`에 기록한다. 첫 지형 생성, 브라우저 프레임 대기, 캔버스 업로드, 3D 렌더링은 측정에서 제외했다. 실제 Studio는 프레임마다 약 5 ms를 목표로 작업을 나눈다. 위 수치로 실시간 FPS나 사용자 입력부터 표시까지의 시간을 추정할 수 없다.
