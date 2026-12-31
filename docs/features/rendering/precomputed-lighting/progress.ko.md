# Precomputed Lighting & Hybrid Rendering · 03 Ultra와 04 Persistent

2026-12-31 · [제안서](../precomputed-lighting.ko.md) · [계약과 설계 벡터](contract.ko.md#checks) · [개발 계획](development.ko.md) · [사용 가이드](../../../guides/rendering/hybrid-lighting.ko.md) · [04 인계](#handoff)

**04에서는 여섯 번째 변경안 B6까지 사용했다.** [04 실행과 남은 범위](#quality-review) · [원본 비교](evidence/04/compare.html) · [측정과 재현](measurements.ko.md). 기존 장면 선언을 공유하며 네이티브 해상도를 유지한다. 사용자가 화면과 편집 품질을 우선해 달라고 요청한 뒤 B3~B6의 장시간 처리율 반복은 보류했다. 04의 동시 통과를 선언하지 않는다.

**03에서 H0~H7을 연결한 실행본이 B0다.** 두 장면을 에디터와 독립 실행본에서 연다. A를 먼저 보여 주고 비동기로 B를 연결한다. 별도 베이크나 수동 프로브, 미리 저장한 조명·기준 영상이 필요 없다. 실제 표시 시각과 전체 화질 판정은 미확인이고, 60 fps와 2초 수렴은 통과하지 못했다. 아래 시험의 통과와 피처의 최종 승인을 구분한다.

## 03에서 검증한 실행본

- 시작 시 HEAD는 `3d8fe0cf`였다. 01과 02의 문서·입력·기존 수정은 워크트리에 있었다. 첫 미완료 항목은 H0의 제품 관측 및 비교용 A였다. 새 브랜치·커밋·푸시 없이 같은 워크트리에서 작업했다. [소스 지문](evidence/03/b0/source.sha256)과 [실행본별 SHA-256 및 원시 기록 요약](evidence/03/b0/summary.json)을 함께 본다.
- [A01](evidence/01/raster/)은 보존했다. 이번 A와 B는 동일한 고정 입력, 카메라, 변위 메시, 물리 재질, 시각, 하늘, 태양, 3단 직접 그림자, 스캔과 표시 변환을 쓴다. A는 셀 공급자가 없다. B는 A에 런타임 캐시를 합성한다. 원본 필름의 관측 키를 바꾸지 않았다. 이전 A01을 이번 A의 측정값으로 섞지 않는다.
- 색이 날아간 초기 캡처를 확인한 뒤 두 장면과 A·B에 공통으로 `colorGrading({ exposure: -3.75, contrast: 1.24 })`를 적용했다. 조명과 품질 측정은 색 보정 전 선형 RGB다. [구조물](evidence/03/b0/standalone-webgpu-tower-fhd-B-1-ui-open.png)과 [사막](evidence/03/b0/standalone-webgl2-basin-fhd-B-1-ui-open.png)은 브라우저의 UI 확인용 캔버스 캡처다. CSS 여백을 포함하며 측정 격자나 수렴 영상으로 쓰지 않는다.

## 단계별 작업과 시험

경로는 저장소 루트 기준이다. 아래 명령의 변수와 공통 회귀 목록은 [재현 절차](#replay)에 있다. 기록 장치는 계획과 명령 순서, GPU 실기는 셰이더와 제출 완료까지 확인한다.

| 단계 | 연결한 코드와 시험 | 확인한 동작과 한계 |
| --- | --- | --- |
| H0 | [관측과 시각](../../../../examples/rendering/spatial-scan/hybrid-observations.ts) · [집계](../../../../packages/rendering/src/lighting/metrics.ts) · `h0.test.ts` | 원본 3개 및 FHD 2개 × 4구간 × 720개 관측, 정지 7.68초, 9개 영역, 원복 키 통과. 격자 축소·중복 완료·잘못된 시각·미완성 정책을 거부한다. [R의 실행 입력](evidence/03/b0/reference.jsonl)은 다섯 정지와 이동 편집 한 건이다. 전체 R 렌더는 미실행이다. |
| H1 | [정책](../../../../packages/rendering/src/lighting/policy.ts) · `h1.test.ts` · `tests/composition-units.test.ts` | `defineFeature → compose → define`으로 만든 결과를 다시 합성한다. 기본 가시성 제공자 하나의 교체·제거·복원, 저장/파싱, 두 장치 계획, 불완전 생산자·잘못된 매개변수 거부 통과. 02의 엄격 단위 실패는 `lx`, `cd/m^2`, `m^2` 등록 후 해소했다. |
| H2 | [셀과 게시](../../../../packages/rendering/src/lighting/cache.ts) · [수요](../../../../packages/rendering/src/lighting/cache-demand.ts) · `h2.test.ts` | 음수 월드 좌표, 두 뷰의 4요청·3생산, 교체 주소와 이전 요청, 피복·판 혼합 거부, 마지막 독자와 GPU 핀 반환을 검사했다. 셀 중심은 2·4·8 m 격자에 고정한다. |
| H3 | [캡처](../../../../packages/rendering/src/features/lighting/probes.ts) · [투영](../../../../packages/rendering/src/lighting/projection.ts) · `h3.test.ts` | 16×16 여섯 면의 선형 입사광과 정규화 거리를 9개 SH 계수와 96개 거리 분포로 줄인다. WebGPU 계산 패스와 WebGL 2 래스터 패스의 균일광·방향·벽·혼합·빈 표본·HDR 시험 결과는 [실기 기록](evidence/03/b0/projection.json)에 있다. |
| H4 | [호스트](../../../../packages/rendering/src/lighting/host.ts) · [선형 레이어](../../../../packages/rendering/src/lighting/layers.ts) · `h4.test.ts`, `h4-layers.test.ts` | 게시 전 지원 0, 하늘의 간접광 0, 반구별 하늘·표면 분리, 서로 다른 기여 공급자와 잘못된 읽기 거부 통과. 기존 `probe.irradiance`와 `environment.probes`를 쓰고 빈 지지율만큼 하늘로 채운다. 선형 I는 하늘을 뺀 별도 진단 투영으로 읽으며 D는 전체−E−I 잔차다. 합산 일치는 독립적인 에너지 검증이 아니다. |
| H5 | [세션 투영](../../../../packages/rendering/src/lighting/project.ts) · [편집 영향](../../../../packages/rendering/src/lighting/cache-edits.ts) · `h5.test.ts` | 12개 편집의 기여별 영향 집합, 이동 전후·통과 영역, 순환 의존, 원래 완료 판의 재사용과 늦은 완료 거부 통과. 실제 두 장면의 값 편집에서 변위 메시와 프로그램을 유지한다. 영향 범위를 확정하지 못하면 월드 단위로 무효화한다. |
| H6 | [예산](../../../../packages/rendering/src/lighting/cache-budget.ts) · `h6.test.ts`, `h6-session.test.ts` | 주 화면을 먼저 제출한다. 같은 논리 프레임 안에서 여유가 있을 때만 다음 면·투영·필터 중 하나를 보낸다. 두 뷰 공유·해제, 장치 상실 뒤 늦은 완료, 큐 과부하·회복, 타이머 부재, 메모리 압박 통과. 손실과 압박은 기록 장치와 합성 입력으로 검증했다. |
| H7 | [공통 실행본](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts) · [조작 화면](../../../../examples/rendering/spatial-scan/hybrid-view.tsx) · `h7.test.ts` | 에디터와 독립 실행본 × 두 API에서 이동, 편집·원복, A/B 전환, 촬영 화면 복귀·재진입, 실시간 화면 복귀 통과. 독립 실행본 양쪽에서 픽셀별 선형 기여·신뢰도 읽기를 검사했다. 실제 모니터 표시와 관객 검증은 미실행이다. |

### 실패에서 고친 부분

1. 처음에는 직접광 첫 프레임 다음에 B 준비를 기다렸다. 구조물의 짧은 실행에서 약 4.38초의 완료 간격이 생겼다. B를 연결하는 동안 A로 조작을 받게 바꾸고 `preparing`과 최초 B 프레임을 기록했다. 준비 중 끝난 64프레임 × 4 시험은 `policy.incomplete`로 거부했다. 시작 지연을 워밍업으로 제외하지 않는다.
2. Chrome과 Node의 사인 계산 차이로 구조물 6개 이동 위치의 키가 달랐다. 02 입력에 대응하는 [720개 이동 값](../../../../examples/rendering/spatial-scan/hybrid-travel.ts)을 고정하고 원래 14,400개 키와 이동열 지문을 재검사했다.
3. 한 번의 비싼 투영이 다른 모든 작업의 허용량을 계속 0으로 만들었다. 작업마다 비용을 따로 추정하고, 측정된 주 화면 30개가 지난 오래된 예측을 폐기한다. 전체 비용 이력에는 초과도 남긴다. 여유가 없는 프레임의 갱신은 여전히 0이며 대기 시간은 계속 쌓인다.
4. 고정 광원과 이동하는 신호가 섞이지 않게 실시간으로 교체하는 근접 광원을 캡처에서 제외했다. [예제 바인딩](../../../../examples/rendering/spatial-scan/offline.ts)에서 스캔과 틈의 주변 반응은 각 8개 광원으로 근사한다. 이는 발광면의 경로 추적과 같은 결과를 보장하지 않는다. UI 클릭은 진단 패스를 붙이므로 처리율 시험과 분리한다.

<a id="replay"></a>
## 재현 절차

### 계약·제품·회귀

저장소 루트에서 Node 22.16.0과 설치된 의존성을 사용했다. `O`는 관측, `G`는 판정기, `C`는 선언, `L`은 수명, `P`는 광량, `T`는 제품 회귀다. 01 래스터 검사는 보관된 A01 기록을 다시 읽는다.

```sh
p=docs/features/rendering/precomputed-lighting
f="$p/fixtures/02"
e="$p/evidence/03"
x=examples/rendering/spatial-scan
out=$(mktemp -d)
node --import tsx "$f/observations.mjs"
node "$f/gates.mjs"
node_modules/.bin/tsc -p "$f/tsconfig.json"
node --import tsx "$f/composition.mts" --require-units
node "$f/lifecycle.mjs"
node "$f/light.mjs"
node "$p/evidence/01/raster/verify.mjs"
node "$p/evidence/01/raster/reject.mjs"
node "$p/evidence/01/raster/compare.mjs"
node --import tsx --test --test-concurrency=1 packages/rendering/tests/hybrid-lighting/h*.test.ts packages/rendering/tests/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts examples/rendering/spatial-scan/{trace-policy,offline,trace-shutter,scans}.test.ts tests/composition-units.test.ts
node --import tsx --test --test-concurrency=1 packages/rendering/tests/{device-recording,host,submission-timing,offline-*,tracing*}.test.ts
node_modules/.bin/tsc --noEmit -p packages/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit -p "$x/tsconfig.json"
npm run build
npm run check:public-api
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#progressive'
node_modules/.bin/vite build --config "$x/vite.config.ts" --outDir "$out/scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$out/editor"
```

**검사 결과.** 02 계약 명령과 A01 원시 검사·거부·비교는 모두 통과했다. 첫 제품·회귀 명령 166건과 추가 장치·호스트·오프라인·추적 명령 186건이 각각 실패·건너뜀 0건으로 끝났다. 두 명령에는 겹치는 회귀가 있다. 선택형 H3 실기는 WebGPU 7/7, WebGL 2 7/7이다. 새 조명 코드·시험·예제와 03 스크립트의 서식 검사 및 관련 경로의 `git diff --check`도 통과했다.

`npm run build`는 `npm run check`, 코어 빌드와 공개 함수 색인을 실행한다. 타입 검사·코어·CLI·두 Vite 빌드는 통과했다. **저장소 전체 `npm run check:public-api`는 실패했다.** `everlight-engine/spatial`, `weights`, 기존 장치 시간 측정 API 등 428건이 남았다. 이번 조명 모듈, `HostModule.releaseView`, `Encoder.submitPending`은 미분류 목록에 없다. 무관한 공개 이름을 일괄 분류하지 않았다. [가이드](../../../guides/rendering/hybrid-lighting.ko.md)의 코드 두 블록을 타입 검사하고 두 기록 장치로 재생했다.

### 실기

GPU 작업은 하나씩 실행했다. [단일 작업 잠금](../../../../packages/rendering/tools/gpu-guard.ts)과 실행기당 90초 제한을 유지한다. 아래 출력 폴더는 비어 있어야 한다. 같은 식별자를 다시 쓰면 거부하므로 재실행할 때는 새 폴더나 새 `--run`을 쓴다. UI와 진단은 처리율 실행에 포함하지 않는다.

```sh
for api in webgpu webgl2; do
  EVERLIGHT_H3_GPU=$api node --import tsx --test packages/rendering/tests/hybrid-lighting/h3.test.ts
done
measure_lighting() {
  root="$out/scan"
  if [ "$1" = editor ]; then root="$out/editor"; fi
  host="$1"; api="$2"; view="$3"; policy="$4"; shift 4
  node --import tsx "$e/run.mjs" --root "$root" --host "$host" --api "$api" \
    --observation "$view" --policy "$policy" --run 1 --out "$out/runs" "$@"
}
measure_lighting standalone webgpu tower-fhd B --ui --pixel
measure_lighting standalone webgl2 basin-fhd B --ui --pixel
measure_lighting editor webgpu detail B --ui
measure_lighting editor webgl2 tower-fhd B --ui
for policy in A B; do
  measure_lighting standalone webgpu tower-fhd "$policy" --frames 720
  measure_lighting standalone webgl2 basin-fhd "$policy" --frames 720
done
measure_lighting standalone webgpu basin-fhd A --layers
measure_lighting standalone webgpu basin-fhd B --layers
measure_lighting standalone webgl2 tower-fhd B --layers
measure_lighting standalone webgpu tower-fhd B --layers
measure_lighting standalone webgpu basin-fhd B --frames 720
measure_lighting standalone webgl2 tower-fhd B --frames 720
measure_lighting standalone webgl2 tower-fhd A --frames 720
measure_lighting standalone webgpu basin-fhd A --frames 720
measure_lighting standalone webgl2 basin-fhd B --layers
```

**보관한 원시 기록 검산**은 GPU가 필요 없다. `summary.mjs`는 격자와 관측, 완료 시계, UI 키, 보관된 캡처 지문을 검사한다. `verify.mjs`의 기본 모드는 60개 전수 기록이 없으면 실패한다. `--partial`은 누락 목록을 돌려주며 통과 판정을 만들지 않는다. 실제 보관분은 17개 기록으로, 처리율 8개 세션의 23,040개 행을 포함한다. 지문 52개와 요약·누락 목록 재계산이 일치했다. 전수 모드는 52개 세션이 빠진 자료를 `Incomplete matrix`로 거부했다.

```sh
shasum -a 256 -c "$e/b0/source.sha256"
node --import tsx "$e/summary.mjs" "$e/b0" > "$out/summary.json"
cmp "$out/summary.json" "$e/b0/summary.json"
node --import tsx "$e/verify.mjs" "$e/b0" --partial
```

### 256 SPP 기준 R

`--render` 없이 [기준 실행기](evidence/03/reference.mjs)를 다섯 정지 관측과 구조물 편집 101번 프레임에 실행했다. 각 시드가 네이티브 모든 픽셀에 `[0, 256)` 경로를 요구한다. FHD 한 시드는 530,841,600경로다. **계획 파일에 256이 적혀 있어도 표본 수 검증은 끝나지 않는다.** 실제 렌더에서는 원본 키, 픽셀별 표본 수, 두 실행 키와 게시물, 파일 해시를 확인한다. 전체 R 렌더와 마지막 두 품질 명령은 아직 실행하지 않았다. 01에서 검산한 6,520,832경로는 영역 자료다.

```sh
for view in tower-fhd basin-fhd tower basin detail; do
  node --import tsx "$e/reference.mjs" --observation "$view"
done
node --import tsx "$e/reference.mjs" --observation tower-fhd --segment edit --index 101
node --import tsx "$e/reference.mjs" --observation basin-fhd --render --out "$out/R"
node --import tsx "$e/score.mjs" --observation basin-fhd \
  --a "$out/runs/standalone-webgpu-basin-fhd-A-1-layers.json" \
  --b "$out/runs/standalone-webgpu-basin-fhd-B-1-layers.json" \
  --reference "$out"/R/basin-fhd/cold/still/pair-*.json --out "$out/basin-fhd.json"
# 다섯 관측의 동일 API·빌드 결과가 모이면 전체/보호 영역을 합산한다.
node --import tsx "$e/score.mjs" --summary "$out"
```

동일한 출력 경로에 중단된 계산의 체크포인트가 있으면 이어서 계산한다. `pair-*.json`이 여러 개면 실제 검증할 한 쌍의 파일명만 지정한다. 대용량 선형 파일은 `--layers`로 다시 생성하며 저장소에는 실행 메타데이터와 집계, UI 대표 캡처 및 프레임별 원시 행을 보존했다.

<a id="device"></a>
## B0 실기 결과

2026-12-31 KST · Apple M1 Max 32 GiB · Darwin 25.2.0 · Chrome 159.0.8154.113 headless · ANGLE Metal. 소프트웨어 어댑터는 거부했다. 브라우저 `canvas`의 활성 크기와 가시성·깊이·표면·조명·합성·출력 격자를 확인했다. 전원 상태, 패널 주사율과 물리 표시 ID는 수집하지 않았다.

| 호스트 | API | 관측과 조작 | 결과 |
| --- | --- | --- | --- |
| 독립 실행본 | WebGPU | [거대 구조물 1080×1920](evidence/03/b0/standalone-webgpu-tower-fhd-B-1-ui-open.png) · gain 1→0→1 | 첫 직접광, B 연결, 이동·원복 키, 출력 전환·복귀, 픽셀 읽기 통과 |
| 독립 실행본 | WebGL 2 | [검은 사막 1920×1080](evidence/03/b0/standalone-webgl2-basin-fhd-B-1-ui-open.png) · sunSide 1→−1→1 | 같은 절차와 픽셀 읽기 통과 |
| 에디터 | WebGPU | [사막 근접 1400×1960](evidence/03/b0/editor-webgpu-detail-B-1-ui-open.png) · seam 6500→0→6500 | 이동·원복 키, 출력 전환, 재진입과 실시간 복귀 통과 |
| 에디터 | WebGL 2 | [거대 구조물 1080×1920](evidence/03/b0/editor-webgl2-tower-fhd-B-1-ui-open.png) · gain 1→0→1 | 같은 조작 통과. 조작 성공과 셀 갱신 성공은 별도다. |

두 API에서 합성 입력을 실제 투영·수신 셰이더에 넣은 H3 시험의 균일광 최대 상대 오차는 0.03453%였다. 얇은 벽 뒤 누설률은 기본 모멘트 0.01304%, 거리 평균만 쓰는 역할 0%였다. 혼합 깊이에서 앞쪽 가시성은 각각 0.96154와 0이었다. 거리만 쓰면 누설과 함께 보이는 빛도 잃는다. 두 역할의 캡처·투영 아틀라스는 같았다. 이 수치는 실제 사막·구조물의 화질 판정에 사용하지 않는다.

### 처리율과 지연

독립 실행본, 조건당 새 세션 1회, 각 구간 720개 고유 관측이다. 각 칸은 **초당 GPU 완료 횟수 / 완료 간격 p95(ms)** 다. 시뮬레이션 시각은 `i/60`이고 처리율 실행은 고정 60 Hz로 대기하지 않는다. 한 번에 최대 두 제출이 진행되므로 완료가 한꺼번에 통지될 수 있다. 평균이 60을 넘더라도 p95가 16.67 ms를 넘으면 미달이다. 화면에 실제로 표시된 fps는 네 조건 모두 미측정이다.

| B 조건 | 첫 실행 | 재방문 | 편집 | 원복 | 누적 게시 / 재사용 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 구조물 WebGPU | 62.43 / 34.74 | 60.13 / 34.48 | 63.57 / 32.58 | 59.89 / 34.49 | 34 / 29 |
| 구조물 WebGL 2 | 59.19 / 34.81 | 60.40 / 34.20 | 61.15 / 33.63 | 61.04 / 33.64 | **0 / 0** |
| 사막 WebGPU | 113.46 / 18.94 | 104.30 / 19.72 | 108.57 / 19.24 | 103.58 / 19.61 | 28 / 16 |
| 사막 WebGL 2 | 102.05 / 17.82 | 134.07 / 10.28 | 116.91 / 18.89 | 108.27 / 22.90 | 32 / 16 |

- 구조물 WebGPU·WebGL 2, 사막 WebGPU·WebGL 2 순서로 B의 첫 장치 완료는 1.28 / 1.75 / 8.79 / 7.83초였다. 각각 처음 306 / 115 / 328 / 286개 입력은 B를 준비하는 동안 A로 처리했다. **첫 캐시 준비 대기는 없지만 최초 장면 구성과 파이프라인 준비는 느리다.** 첫 실행 구간에서 이 비용을 누락하지 않도록 첫 완료와 B 전환을 별도 기록했다. 실제 조작 가능 표시까지의 시간은 미확인이다.
- WebGPU의 주 화면 / 갱신 p95는 구조물 12.71 / 7.21 ms, 사막 6.95 / 4.33 ms였다. 같은 타이머 표본을 한 번만 쓰고 겹친 패스 구간은 합집합으로 계산했다. 갱신 비용은 실제 갱신 표본이 있는 경우만 집계했다. WebGL 2는 전체 GPU p95만 유효했다. 구조물 19.88 ms, 사막 12.43 ms다. 패스별 측정치는 미확인이다.
- 구조물 WebGL 2는 여유가 없어 모든 갱신이 거부됐고 가장 오래 기다린 셀은 45.75초에 달했다. `policy=hybrid`는 계획이 연결됐다는 뜻이다. 이 행은 **갱신 기아로 미달**이다. 다른 세 행도 전체 구간 기준을 통과하지 못했다.


### 비용과 기여를 해석하는 범위

| 독립 실행 조건 | 전체 GPU p95 A → B | 렌더러가 집계한 풀 최고값 A → B (바이트) | B 진단에서 약 2초 후 게시 셀 | 신뢰도 0 초과 표면 / 현재 표면 | 최고 신뢰도 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 구조물 WebGPU | 11.67 → 13.24 ms | 135,390,724 → 135,988,812 | 2 | 23,590 / 2,043,465 | 0.2031 |
| 구조물 WebGL 2 | 19.53 → 19.88 ms | 129,780,236 → 130,378,324 | 0 | 0 / 2,043,465 | 0 |
| 사막 WebGPU | 5.96 → 7.01 ms | 200,676,356 → 201,274,444 | 4 | 73,645 / 879,975 | 0.7261 |
| 사막 WebGL 2 | 10.94 → 12.43 ms | 195,106,892 → 195,704,980 | 0 | 0 / 879,975 | 0 |

- 네 행에서 측정한 자원 풀 차이는 각각 598,088바이트다. 기기 내부 할당, CPU 대기열, 기기 교체 중 중복 상주를 포함한 물리 메모리 최고값은 미측정이다. `128 MiB` 전체 목표 달성을 판정하지 않는다.
- 정지 비교는 첫 진단 프레임 제출부터 약 2초간 실행했다. 진단용 렌더 타깃과 투영이 추가되며 준비 시간은 따로 기록했다. WebGPU에서 구조물 58,429픽셀, 사막 110,017픽셀의 I가 0보다 컸다. 사막 A의 I는 전부 0이었다. WebGL 2는 진단 부하에서 두 장면 모두 2초간 게시가 없었다. 사막의 일반 처리율 실행과 다르다.
- 모든 B 진단에서 신뢰도 0.8 이상이 **0픽셀**이었다. 이 결과는 현재 화면 마스크로 확인한 미달 징후다. 최종 분모는 [계약의 독립 마스크](contract.ko.md#quality)인 R 두 시드의 중심 광선이다. 비교용 R과 전 영역 검증이 없으므로 2초 90%와 간접광 오차 20% 개선을 승인하지 않는다.
- 실행본의 8개 처리율 세션 외에 UI 4개와 진단 5개가 있다. 초기 실험에는 빌드·회귀 작업과 시간이 겹친 구간이 있고 A·B의 순서도 혼재한다. 이 기록을 통제된 성능 비교나 A 대비 개선율의 근거로 확대하지 않는다.

<a id="handoff"></a>
## 03 종료 시점의 04 인계 내용

[입력](fixtures/02/observations.json) · [실행 요약](evidence/03/b0/summary.json) · [누락 세션 목록](evidence/03/b0/matrix.json) · [04 프롬프트와 중단 조건](prompt.ko.md#measure)

1. **B0 유지 및 재현.** 독립 실행 빌드 `44bd19659d3a`와 에디터 `a39f9d86ec28`의 전체 지문은 요약에 있다. A·B 두 API × 다섯 관측 × 3회 중 8/60회만 기록했다. 원본 세 관측의 처리율과 다회 검증이 남았다. 04에서는 전원·주사율·부하와 실행 순서를 통제하고, 새 빌드 지문과 기존 기록을 섞지 않는다.
2. **처음 손볼 항목은 구조물 WebGL 2다.** 주 화면 전체의 p95가 14 ms를 넘으면 갱신 기회가 없다. `present.show`까지의 재질·그림자·직접광 비용을 분리하고, 큐에서 완료 통지가 묶이는 구간을 확인한다. WebGPU는 면별 캡처와 투영 비용부터 확인한다. 해상도 축소, 갱신 영구 정지, 반복 표시를 개선으로 세지 않는다.
3. **제품 경로의 한계.** B0는 기하 경계 상자로 수요를 추정하고 동시에 16셀, 셀당 두 뱅크, 반사 32·16·8 세 수준을 유지한다. 12,288셀 상한까지 확장하는 페이지 구현과는 차이가 있다. 과도한 수요를 버리지 않도록 현재의 상한 밖 수요와 실제 표면 분포를 비교한다. 거리·주변광·반사는 한 묶음으로 게시한다. 국소 편집 영향 계산기와 달리 제품은 독립 재사용이 입증되지 않은 편집에서 더 넓게 무효화한다. 스캔과 틈의 광원 근사에는 고정 발광면의 별도 단위 응답 아틀라스가 없다. 진단용 I는 하늘을 제외하고 계산한다. 전 기여의 독립 광량 보존, 이동 중 피복이 바뀌는 임의 재질의 재사용 범위는 추가 검증이 필요하다.
4. **실기와 독립 검증.** 동일 조건 A·B·R, 9개 고정 영역, 이동·정지 품질, 실제 표시 ID와 관객 확인, 물리 최고 메모리, 실기 손실·복구를 남긴다. `evidence/03/verify.mjs` 전수 모드와 `score.mjs`를 실행한다. [04 계획](development.ko.md#measure)의 중단 조건에 따라 기각·원복을 포함해 개선안은 최대 6개다. 목표 달성 여부와 미완료 항목은 05에서 별도 재현한다.


<a id="persistent"></a>
<a id="quality-review"></a>
## 04 Persistent · 네이티브 실기 측정

[측정표·재현 절차·채택 이력](measurements.ko.md) · [후보별 지문과 결과](evidence/04/)

03을 시작점으로 비교본 A와 두 시드의 R을 고정했다. 기존 수정이 있는 같은 작업 트리를 사용한다. 03의 빠른 확인과 04의 새 3회 측정을 합치지 않는다. 실제 GPU 완료와 물리 표시를 구분한다. 헤드리스 Chrome에는 고유 표시 ID가 없어 실제 표시 통과를 선언하지 않는다.

| 순서 | 실행 및 상태 | 결과 |
| --- | --- | --- |
| 04A | B0, 독립 실행본 60세션, 양쪽 호스트 20조건, 조작 480건, 정지 10조건, 이동 240표본과 추가 2표본 | [기준표](evidence/04/b0/result.json). 처리율·간격 동시 통과 0/120. 표시 미확인, 수렴 0/10. |
| 04B 1/6 | B0 → B1 → B0. 타입·픽스처, 170 + 238개 시험 통과. 독립 실행본 60세션과 대조 30세션, 조작 480건, 검토 20조건, 이동 240표본과 28,800시각 검사 완료 | **기각**. [직접광 측정 음수 4건](evidence/04/b1/invalid.json). [정밀도 검산](evidence/04/quantization.mjs)과 [편집 시험](evidence/04/b1/edits.json)을 같은 실행본으로 별도 수행. WebGL 2 격리실의 첫 셀 게시 실패. |
| 04B 2/6 | B0 → B2 → B0. 작은 광량의 측정 정밀도와 표시 노출 분리. 픽스처의 단순 톤 매핑 패스 이름을 교정하고 집중 13개, 타입·픽스처, 172 + 238개 회귀 시험, 두 제품·진단 번들 빌드 통과 | [독립 실행본 60세션](evidence/04/b2/measurements.json), [대조 30세션](evidence/04/b2/previous.json), 480건의 조작과 20개 화면 검토 완료. 처리율과 간격 동시 통과 3/120. 고리의 흰색 포화 때문에 화면 보강을 진행했다. |
| 04B 3/6 | [합성](../../../../examples/rendering/spatial-scan/aerial.ts)에서 발광을 분리하고 표면의 상태와 대기를 적용했다. 합성·거부 시험 3건, 셰이더와 네이티브 정지 5건 통과. | [고리·벽·다리와 사막](evidence/04/b3/stills.json). 발광 포화가 줄었으나 하늘과 지형 사이의 대비가 부족했다. |
| 04B 4/6 | CPU 광선 질의와 인스턴스·입력 읽기, 편집 선언을 재사용했다. 집중 7건, 두 타입 검사와 기존 [7,210개 순서 대조](evidence/04/b4/requests.json) 통과. | [CPU 분리](evidence/04/b4/edit-cpu.json) · [독립 실행본 240회 조작](evidence/04/b4/edits.json). 최초 편집과 원복의 비용을 분리했다. |
| 04B 5/6 | 두 장면에 공통으로 발광선 응답·대기 원근·원경을 적용했다. 집중 7건과 네이티브 정지 5건 통과. | [PNG 수치](evidence/04/b5/stills.json). [격리실 관측](evidence/04/b5/admission.json)에서 240회 동안 게시 0건, 유효한 독립 시간 표본 30개를 확인했다. |
| 04B 6/6 | 타이머 결과와 완료 지연을 분리했다. 집중 17건, 타입, 02와 A01 픽스처, 회귀 181건 및 238건, 두 제품·진단 빌드를 통과했다. | [양쪽 장치의 차폐·복구](evidence/04/b6/chamber/) 통과. 격리실과 제품 장면의 수렴을 따로 판정한다. |

### 후보 검증 명령

아래는 변경 후 기기 작업에 앞서 사용한 고정 검사다. 각 회차의 회귀 수는 명령별 실행 건수다. 두 회귀 집합에는 일부 공통 파일이 있다. 실제 장치 명령과 추가 시각 선택은 [04 측정 기록](measurements.ko.md)에 따른다.

```sh
p=docs/features/rendering/precomputed-lighting
f=$p/fixtures/02
x=examples/rendering/spatial-scan
node_modules/.bin/tsc --noEmit -p packages/rendering/tsconfig.json && node_modules/.bin/tsc --noEmit -p "$x/tsconfig.json"
node --import tsx "$f/observations.mjs"
node "$f/gates.mjs"
node_modules/.bin/tsc -p "$f/tsconfig.json"
node --import tsx "$f/composition.mts" --require-units
node "$f/lifecycle.mjs"
node "$f/light.mjs"
node "$p/evidence/01/raster/verify.mjs"
node "$p/evidence/01/raster/reject.mjs"
node "$p/evidence/01/raster/compare.mjs"
node --import tsx --test --test-concurrency=1 packages/rendering/tests/hybrid-lighting/h*.test.ts packages/rendering/tests/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts examples/rendering/spatial-scan/{trace-policy,offline,trace-shutter,scans}.test.ts tests/composition-units.test.ts
node --import tsx --test --test-concurrency=1 packages/rendering/tests/{frame-contract,geometry,material,scene-camera,host-parts,device-recording,host,submission-timing,offline-*,tracing*}.test.ts
node --import tsx "$p/evidence/04/quantization.mjs" /private/tmp/everlight04/scan1 "$p/evidence/04/b1"
```

### 04 재현과 검증 범위

이전 명령에서 `test.ts` 회귀 목록 첫 묶음에 `"$x/aerial.test.ts"`를 추가했다. B6의 회귀 수는 각각 181건, 238건이며 두 목록에는 중복이 있다. [조립본 파일 60개의 지문](evidence/04/b6/assembled.sha256)은 B0와 이후 번호별 [변경 파일](evidence/04/b6/source.sha256)을 순서대로 겹쳐 대조한 결과다. 측정 스크립트와 문서는 이 소스 지문과 별도로 관리한다.

- **통과** · 타입, 픽스처, 집중 17건, 두 회귀 목록, `npm run build`, 독립 실행본과 에디터, 진단 번들, 네이티브 셰이더 8개씩의 링크와 WGSL Naga 검증. [가이드 검증](evidence/04/guide.mjs)은 현재 문서에서 코드 두 블록을 추출해 타입을 검사하고 양쪽 기록 장치에서 8개 정책과 A → B → A를 실행했다. CLI로 `horizon`과 `horizonExposure`를 모두 조회했다.
- **실패** · `npm run check:public-api`에 03과 같은 428건이 남았다. 조명 모듈 미분류는 0건이다. 이번 두 선언만 [공개 API 분류](../../declaration-api/public-api.json)에 추가했다.
- **실행 중 잠금** · 실제 장치가 필요한 검사는 한 번에 하나씩 진행한다. 기기 잠금 대기 만료는 GPU 시험의 성공이나 실패 표본으로 세지 않는다. 실패 기록과 같은 실행본의 재시도 결과를 구분했다.
- **미실행** · B3~B6에서 60세션 처리율과 대조 30세션의 전수 반복, 실제 디스플레이의 고유 표시 시각과 모든 할당의 물리 메모리 최고점. 장치 완료 통지와 일부 자원 합계로 이를 추정하지 않는다.

```sh
p=docs/features/rendering/precomputed-lighting
e=$p/evidence/04
x=examples/rendering/spatial-scan
work=/private/tmp/everlight04
shasum -a 256 -c "$e/b6/assembled.sha256"
node --import tsx --test --test-concurrency=1 packages/rendering/tests/hybrid-lighting/{h4,h6,h6-session}.test.ts "$x/aerial.test.ts"
node --import tsx "$e/shaders.mjs" "$work/linked6-check"
node --import tsx "$e/guide.mjs"
npm run build
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#horizon'
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/lighting#horizonExposure'
npm run check:public-api
```

다음은 [공통 제품·진단 빌드](measurements.ko.md)에 이어 실행하는 화질·조작 검사다. 경로 예시는 원래 워크트리의 경로다. 새 실행에는 별도 빈 출력 경로를 쓴다. B2의 선형 비교용 A와 두 시드의 기준 R 생성법은 [기준 영상](#replay)을 따른다. B6에서 원본과 일치하는 A는 B0의 정지 선형 채널로 재검산한다.

```sh
node_modules/.bin/vite build --config "$x/vite.config.ts" --outDir "$work/scan6"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$work/editor6"
node --import tsx "$e/requests.mjs"
node --import tsx "$e/edit-cpu.mjs"
node "$e/replay-build.mjs" "$work/chamber6" chamber
node "$e/replay-build.mjs" "$work/cal6" calibration
node --import tsx "$e/chamber-run.mjs" "$work/chamber6" "$e/b6/chamber"
node --import tsx "$e/calibration-run.mjs" "$work/cal6" "$e/b6/chamber"
node --import tsx "$e/admission.mjs" "$work/admit6" "$e/b6/admission.json"
node "$e/suite.mjs" "$work" 6 review tower,basin,detail,tower-fhd,basin-fhd
node "$e/suite.mjs" "$work" 6 edits tower,basin,detail
node "$e/matrix.mjs" "$work/scan6" "$work/layers6" AB 1 all webgl2,webgpu layers
node "$e/review.mjs" "$work/native6" > "$e/b6/review.json"
node "$e/publication.mjs" "$work/native6" "$e/b6/review.json" > "$e/b6/publication.json"
node "$e/edits.mjs" "$work/native6" > "$e/b6/edits.json"
node "$e/signals.mjs" "$work/layers6" "$work/layers0" > "$e/b6/signals.json"
```

아래 단계는 GPU가 계산한 선형 자료와 원본 PNG를 따로 대조한다. 실행할 때 `--out` 파일이 이미 있으면 쓰기를 거부한다. 정지 신뢰도 검사는 처리율 측정과 독립적으로 2.5초까지 기록한다. `audit0`은 04A에서 기록한 B0의 동일 진단이다.

```sh
ref=artifacts/hybrid-lighting/04/reference
node "$e/replay-build.mjs" "$work/sweep6" sweep
node --import tsx "$e/sweep-run.mjs" "$work/sweep6" "$work/audit6" all webgl2,webgpu B still 720
for api in webgl2 webgpu; do
  dir="$e/b6/$api"
  mkdir -p "$dir"
  for o in tower-fhd basin-fhd tower basin detail; do
    file="$work/layers6/standalone-$api-$o"
    node --import tsx "$p/evidence/03/score.mjs" --observation "$o" --a "$file-A-1-layers.json" --b "$file-B-1-layers.json" --reference "$ref/$o/cold/still/pair.json" --out "$dir/$o.json"
  done
  node --import tsx "$p/evidence/03/score.mjs" --summary "$dir" > "$dir/summary.json"
done
node "$e/still-check.mjs" "$work/sweep6" "$work/audit0" "$work/audit6" "$e/b6" > "$e/b6/still.json"
for o in tower-fhd basin-fhd tower basin detail; do
  cp "$work/native6/standalone-webgpu-$o-review-still.png" "$e/b6/$o.png"
done
node "$e/quality.mjs" "$e" > "$e/b6/quality.json"
node --import tsx "$e/compare-check.mjs"
```

- [B2 장시간 결과](evidence/04/b2/result.json)와 [이동 검사](evidence/04/b2/audit.json)에서 28,800시각의 오류 0건, 별도 240표본의 선형 회귀 0건을 확인했다. 동일 B2에서 WebGL 2는 3개 격리 시험의 첫 게시가 모두 실패했다. 마지막 후보의 장시간 결과로 전용하지 않는다.
- [B6 양쪽 호스트](evidence/04/b6/review.json)에서 원래 20조건의 60개 사진과 정책·뷰·장면의 키를 확인했다. [조명 연결과 호스트 차이](evidence/04/b6/publication.json)에는 사진을 찍을 때의 셀 수와 양쪽 정지 화면의 RGB 차이가 있다. [비교 화면](evidence/04/compare.html)의 세 구도에서 이전 실행본 선택, 좌우 이동, 키보드, 원본 크기, 모바일 폭 390과 360을 검사했다. 콘솔 오류가 없었다.
- **지문 재확인** · 측정용 B6 조립 당시 60개 파일은 일치했다. 이후 공용 `tsconfig.json`에 조명과 무관한 `everlight-engine/input`, `device`, `pattern`, `feedback` 경로가 추가됐다. 이 변경을 보존했다. 59개 파일은 그대로 일치하고 네 항목을 제외해 별도로 읽은 설정은 조립 당시 지문과 일치한다. 현재 설정으로 렌더링 패키지·예제·02 타입 검사와 집중 17건을 다시 통과했다. 이 네 항목이 남은 워크트리에서 앞의 `shasum` 명령은 공용 설정 파일 하나의 차이를 보고한다.

### 04 판정과 재개 위치

**04 미완료 · 6/6 사용.** 장시간 비교를 시작한 B0를 복원 기준으로 보존했다. B2가 장시간 전수 재측정까지 마친 마지막 후보이고, 현재 워크트리는 [B6](measurements.ko.md)의 화면과 캐시 구현이다. B1은 기각했다. B3~B6은 사용자가 우선한 항목을 검증했으며 전체 동시 통과를 근거로 채택한 변경안은 없다. [중단 조건](development.ko.md#measure)에 따라 새 변경안을 추가하지 않는다.

| 범위 | 판정 | 근거 |
| --- | --- | --- |
| 조명과 화면 | **정지 비교 통과** | [광량과 20조건의 사진](evidence/04/b6/quality.json). 같은 래스터 A의 선형 채널 지문은 B0와 일치했다. 두 API의 지정 영역에서 간접광 오차 개선이 20%를 넘었다. 화면 합성은 이 수치에 들어가지 않는다. |
| 입력·복구 | **동작 통과, 지연 미달** | [편집·원복 480건](evidence/04/b6/edits.json)과 두 API의 가림·복구를 확인했다. 24개 지연 항목 중 8개만 33.33 ms 이내였다. WebGL 2의 1초 이상 지연도 보존했다. |
| 정지 수렴 | **미달** | [2초 확인](evidence/04/b6/still.json). 신뢰도 0.8 이상인 표면 90%를 충족한 조건은 0/10이다. 진단의 표면·발광·제어값은 B0와 일치했다. |
| 처리량과 표시 | **미확인** | B6의 60세션과 대조 30세션, 이동 중 720시각 전수 재검사와 256 SPP 이동 표본 재대조는 미실행이다. 실물 표시와 드라이버를 포함한 메모리 최고점도 미확인이다. |
| 엔진 기여와 재사용 | **검증한 동작 통과** | 같은 장면 선언에 `lighting.horizon()`과 `lighting.horizonExposure()`를 합성했다. 예제의 `aerial()`을 두 장면과 두 API에서 사용했다. 합성 역할의 제거·복원과 에디터 및 독립 실행본의 선언별 조작을 확인했다. |
| 관객 경험과 연속 동작 | **미실행** | 정지 화면과 이동 후 조작은 확인했다. 두 편의 12초 정속 무음 구간을 처음 접한 사람이 광원과 가림, 스캔 방향을 어떻게 읽는지는 조사하지 않았다. 기술 데모 완성 판정은 보류한다. |

**다음에 확인할 원인** · 정지 품질에는 두 제약이 있다. 구조물에서 주 화면이 예산을 넘으면 셀 갱신이 대기한다. [격자 상한 검산](measurements.ko.md#격자-상한-검산)에서는 모든 셀이 준비돼도 뒤쪽 후보를 빼는 현 가중치로 90%를 얻기 어렵다. 먼저 수신면과 월드 셀 배치의 관계를 확인하고 차폐·빛샘 검사와 함께 평가한다. 첫 편집과 간헐적 WebGL 2 지연은 장면 생성, GPU 제출, 완료 통지 시각을 분리해 조사한다. 단순 대기 시간 증가나 임계값 완화로 수렴을 대신하지 않는다.

같은 후보에서 재현할 때는 독립 실행본 `fb090281eb40`와 에디터 `5694ae247821`로 시작하는 빌드 지문을 확인한다. [가이드](../../../guides/rendering/hybrid-lighting.ko.md)와 [측정표](measurements.ko.md)를 함께 사용한다. `artifacts/hybrid-lighting/04/raw/`의 로컬 기록에는 실행본, 원시 검토·입력, 원래 래스터와 현재 후보의 선형 채널, 정지 진단과 지문 비교 자료가 있다. 해당 폴더는 버전 관리에서 제외하며 실행 시 읽지 않는다.

## 2026-12-31 · 거대 구조물에서 첫 셀이 게시되지 않은 원인과 수정

사용자가 요청한 두 영상의 비교다. 위 04의 B6 측정과 종료 판정은 보존한다. [실기 기록](evidence/cache/results.json)은 M1 Max, Chrome 159에서 얻은 이동 실험(`experiments`), 영상(`films`), 고정 화면(`controls`), 비교용 A의 지문(`direct`)을 구분한다.

**기존 영상에서 구조물은 캐시 작업 자체를 한 번도 시작하지 못했다.** 720프레임 동안 구조물은 0단계, 사막은 160단계를 제출했다. 이전 영상에는 GPU 구간이 없어 같은 카메라 경로의 첫 140시각을 따로 재생했다. 양쪽 모두 매번 16셀을 요청했고 취소·메모리 압박 등으로 버린 작업은 없었다. 구조물은 정지 구도에서 약 99%가 표면이고 사막은 약 42%다. 구조물에서 태양 그림자와 지역광을 계산할 픽셀이 훨씬 많았다.

| WebGPU 이동 실험 · 140시각 | 주 화면 GPU 중앙값 | p95 | 제출 단계 | 게시 셀 |
| --- | ---: | ---: | ---: | ---: |
| 구조물 · 수정 전 | 15.79 ms | 17.83 ms | 1 | 0 |
| 사막 · 수정 전 | 8.65 ms | 9.18 ms | 46 | 4 |
| 구조물 · 지역광 목록만 | 14.94 ms | 15.60 ms | 1 | 0 |
| 구조물 · 태양 기여 검사만 | 13.57 ms | 14.35 ms | 1 | 0 |
| 구조물 · 두 변경 함께 | 11.80 ms | 12.39 ms | 42 | 4 |

표의 p95는 각 실험을 요약한 값이다. 실행 중에는 [예산 함수](../../../../packages/rendering/src/lighting/cache-budget.ts)가 최근 주 화면 표본 최대 60개의 p95로 `max(0, min(2, 14 − p95))` ms를 배정한다. 첫 작업 예상치는 0.25 ms다. 여섯 면, 투영, 필터 세 단계를 모두 마치고 GPU 완료 통지를 받아야 다음 화면에 게시할 수 있다. 한 면만 끝난 구조물의 결과를 사용하지 않은 것은 정상이다.

- [공통 조명 선언](../../../../examples/rendering/spatial-scan/hybrid-renderer.ts)에서 A와 B 양쪽에 `clusteredLights`를 합성해 해당 공간에 닿을 수 있는 지역광을 추린다. 목록 범위 밖의 광원도 평가한다. [직접광 패스](../../../../packages/rendering/src/features/lighting/deferred.ts)는 태양 기여가 0인 표면에서 그림자 조회를 건너뛴다. 얇은 재질과 표면하 산란, 지역광의 그림자는 유지한다. 장면별 분기와 예산 완화는 없다.
- [검사기](../../../guides/rendering/hybrid-lighting.ko.md)에서 `budget.reason`과 판단 당시 비용을 본다. 갱신이 가능한 프레임과 실제 작업이 제출된 프레임은 분리했다. 큐가 찼거나 완료 표본이 없을 때 쉬는 동작도 유지했다.

### 영상과 화면에서 확인한 범위

| WebGPU 영상 · 720시각 | 캐시를 읽은 프레임 전 → 후 | 제출 단계 전 → 후 | 수정 후 첫 연결 | 수정 후 게시 누계 |
| --- | ---: | ---: | ---: | ---: |
| 거대 구조물 1280×1920 | 0 → 671 | 0 → 180 | 50번째 | 17 |
| 검은 사막 2582×1080 | 671 → 671 | 160 → 160 | 50번째 | 16 |

두 버전의 장면 키, 프레임별 카메라 키, 시각 `i/60`을 대조했다. 셰이더를 준비하며 직접광만 표시한 구간은 영상에서 제외했고 첫 하이브리드 화면은 빈 캐시다. 새 MP4는 각각 H.264, 12초, 서로 다른 720프레임이며 프레임 생성과 해상도 변경은 없다. 60 Hz는 파일의 재생 속도다. 671은 하나 이상의 완료 셀이 연결된 프레임 수다.

[고정 화면 검사](evidence/cache/inspect.mjs)는 7.68초의 같은 카메라에서 출력을 세 번 읽는다. 진단 빌드에서만 캐시를 읽는 쪽에 빈 목록 → 실제 목록 → 빈 목록을 건넨다. 양 끝 화면의 차이는 모두 0픽셀이었다. 240회 실행 뒤 중간 화면에서 RGB가 달라진 픽셀은 WebGPU 구조물 141,952개, 사막 87,297개, WebGL 2 구조물 134,938개, 사막 128,598개였다. 비교용 A의 표면·신뢰도·발광·직접광·간접광·총량은 두 API와 두 장면의 24개 파일 모두 기존 B6와 바이트가 일치했다.

**남은 범위.** 추가 버퍼를 사용하는 선형 진단은 별도 실행이다. WebGPU 구조물은 간접광 86,298픽셀이 변했고 신뢰도가 양수인 표면은 126,220 / 2,433,110이었다. 신뢰도 0.8 이상은 0개였다. WebGL 2 구조물은 240회에 5단계만 진행해 첫 게시에 실패했고, 독립된 720회 실행에서는 175번째에 첫 연결, 간접광 89,406픽셀 변화를 확인했다. 모든 선형 대조에서 발광 차이는 0이었다. 부하가 높으면 여전히 게시가 늦어진다. 2초 내 표면 90% 수렴과 60 fps 실시간 표시, 256 SPP 대비 오차 개선율은 이번에 다시 판정하지 않았다. 다음 검사는 표면과 셀 사이의 가중치·가림 분포와 측정용 패스 비용을 분리한다.

### 검증 명령

관련 회귀 182건, 렌더링·예제 타입 검사, 독립 실행본·에디터 빌드가 통과했다. 첫 장치 복구 시험은 대기 중 Node가 단언 메시지를 만들기 위해 소스를 반복 파싱하면서 시간 초과됐다. 대기 단언에 메시지를 지정하고 같은 조건과 10초 제한으로 재검증했다. 아래 실기 명령은 매번 새 출력 경로를 쓴다. 선형 검사에서 셀을 못 받으면 기록을 남기고 실패한다.

추가 WebGPU 1회차 거부 검사는 공용 GPU 사용 대기 시간을 초과해 실행되지 않았다. 대신 `check.mjs --verify`로 실제 출력 9건에 같은 판정 함수를 적용했다. 캐시가 적용된 8건은 통과했고, 캐시가 빈 WebGL 2 구조물의 240회 선형 기록은 예상대로 종료 코드 1로 거부했다.

```sh
p=docs/features/rendering/precomputed-lighting
x=examples/rendering/spatial-scan
d=$(mktemp -d)
node --import tsx --test --test-concurrency=1 packages/rendering/tests/hybrid-lighting/h*.test.ts packages/rendering/tests/{lighting,schedule,group,offline-reframe,tracing-native,source,shadow-cascades,shadow-host,sky-lighting}.test.ts "$x"/{aerial,trace-policy,offline,trace-shutter,scans}.test.ts tests/composition-units.test.ts
node_modules/.bin/tsc --noEmit -p packages/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit -p "$x/tsconfig.json"
node_modules/.bin/vite build --config "$x/vite.config.ts" --outDir "$d/build-scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$d/build-editor"
node "$p/evidence/04/matrix.mjs" "$d/build-scan" "$d/reference" A 1 tower,basin webgl2,webgpu layers
node --import tsx "$p/evidence/cache/check.mjs" "$d/compare" webgpu,webgl2 display 240
node --import tsx "$p/evidence/cache/check.mjs" "$d/linear" webgpu,webgl2 linear 240
node --import tsx "$p/evidence/cache/check.mjs" "$d/linear-long-gl" webgl2 linear 720 tower
node --import tsx "$p/evidence/cache/check.mjs" --verify "$d/compare/"*.json "$d/linear/"*.json "$d/linear-long-gl/"*.json
```
