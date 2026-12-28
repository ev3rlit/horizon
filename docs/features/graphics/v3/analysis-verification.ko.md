# Graphics v3 01 · 기존 엔진에서 재현한 결과

[전체 분석](analysis.ko.md) · [진단 입력과 단언](verification/inspect.mts) · [관측값](verification/observed.json) · [80개 실행 계획 요약](verification/matrix.json) · [기존 테스트 TAP 원본](verification/rendering.tap.gz)

2026-12-28 · 저장소 `9f386c7b`의 엔진·렌더링·해당 예제 소스 · Node.js 24.18.0 · 설치된 `tsx` · Naga 29.0.0. 작업 중이던 문서 변경은 그대로 뒀다. 저장소 루트에서 실행했다. 문서와 함께 둔 진단은 기존 함수의 반환값과 제출 기록만 읽는다. **실기 GPU·브라우저·새 월드의 화면과 속도는 이번 검사의 대상 밖이다.**

<a id="far"></a>
## 1. 멀리 있는 물체가 없어지는 순서

[시험용 구](verification/inspect.mts#L103)는 반지름 5m, 정면 거리 10km, 수직 화각 60°, 화면비 16:9다. 원근 카메라, 첫 프레임, 최대 거리 1,000km, 오차 1px로 고정하고 최소 지름과 임포스터 문턱만 바꿨다. 구는 여섯 번 모두 절두체 안에 있다. [선택기](../../../../packages/rendering/src/scene/cull.ts#L89)는 최대 거리 → 최소 지름 → 임포스터 → 일반 메시 오차 순으로 검사한다. [기본 최소 지름](../../../../packages/rendering/src/features/geometry/index.ts#L55)은 1px이다.

| 최소 지름 / 임포스터 문턱 | FHD 지름 약 0.94px | 4K 지름 약 1.87px |
| --- | --- | --- |
| 1px / 사용 안 함 | 없음 · 코드 15 | 메시 레벨 1 · 삼각형 120개 |
| 1px / 24px | 없음 · 코드 15 | 임포스터 · 코드 14 |
| 0px / 24px | 임포스터 · 코드 14 | 임포스터 · 코드 14 |

최소값을 0으로 바꾸면 선택 목록에 남길 수 있음을 확인했다. 이 대조는 작은 메시 전부를 제출했을 때의 비용, 실제로 표본을 덮었는지, 나무 사이 빈 공간이 보존되는지를 설명하지 못한다. **작은 기여를 집계할 시점은 개별 배치가 제거되기 전**이다. 반대로 확대했을 때는 [페이지 선택 반례](analysis-geometry.ko.md#replay)처럼 FHD에서는 허용된 부모도 4K에서는 오차를 넘는다. 자식 누락 시 부모가 보였다는 사실과 허용 오차를 만족했다는 판정을 분리해야 한다.

<a id="field"></a>
## 2. 암석 10만 개가 들어 있는 현재 장면

[기존 입력](../../../../packages/rendering/tests/gpu/geometry-lit.scene.ts#L28)과 [배치 생성](../../../../packages/rendering/tests/gpu/geometry.world.ts#L55)을 재사용했다. 암석 100,000개, 벽 143개, 지면 1개다. CPU 선택은 [독립 호출](verification/inspect.mts#L46)로 각 행의 이력을 비웠다. 최소 지름 1px, 거리 1,000km, 메시 오차 1px, 여유 폭 0과 동일한 카메라를 썼다. 각 해상도에서 임포스터 0과 최대 16쌍·24px를 비교했다.

| 격자 | 절두체 안 | 크기 등으로 사라짐¹ | 절두체 안 선택 | 그중 임포스터 | 그중 일반 메시² | 일반 메시 삼각형 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| FHD · 끔 | 49,427 | 5,950 | 43,655 | 0 | 43,655 | 846,510 |
| FHD · 켬 | 49,427 | 5,950 | 43,655 | 43,389 | 266 | 72,886 |
| 4K · 끔 | 49,427 | 0 | 49,427 | 0 | 49,427 | 1,722,402 |
| 4K · 켬 | 49,427 | 0 | 49,427 | 48,365 | 1,062 | 384,406 |

¹ [countCulling](../../../../packages/rendering/src/scene/cull.ts#L289)의 `vanished`는 전체 활성 배치를 센다. FHD에서 절두체 안에서만 줄어든 수는 49,427 − 43,655 = **5,772개**다. ² 이력이 없는 첫 선택에서 `seen − cards`로 계산했다. 가림, 실제 깊이 시험, 임포스터의 래스터·텍스처 비용은 이 표에 들어 있지 않다. 직접 보인 원본 수나 프레임 향상률로 환산할 수 없다.

[장면 패킹](../../../../packages/rendering/src/scene/pack.ts#L522)의 슬롯 용량은 131,072개, 실제 인스턴스 행은 192B였다. 처음 `scene.instances`에 19,227,648B, `scene.members`에 4,001,152B를 썼다. 같은 버퍼 세대로 변경 없이 다시 `flush`한 결과는 빈 쓰기 목록이다. 이 수치는 CPU가 쓰기를 요청한 범위다. 전체 프레임의 전송량이나 물리 메모리 사용량을 재지 않았다.

<a id="tree"></a>
## 3. 상주 페이지 수와 순회 준비 비용은 다르게 증가한다

[실험](verification/inspect.mts#L151)은 같은 이진 트리를 1·128·4,096번 배치하고 루트에만 슬롯을 줬다. 자산 데이터 다운로드나 실제 메시 생성 없이 [패킹 함수](../../../../packages/rendering/src/virtual/hierarchy.ts#L10)의 콜백 호출과 반환 버퍼를 관측했다. 9개 조합 모두 `방문 수 = 배치 수 × 전체 페이지 수`, `노드와 범위 바이트 = 배치 수 × (48 × 전체 페이지 수 + 8)`이었다.

| 배치 수 | 자산당 전체 페이지 | 배치당 상주 | 방문 수 | 노드와 범위 합계 | 피드백 워드 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 4,096 | 1 | 1 | 4,096 | 229,376 B | 5 |
| 4,096 | 7 | 1 | 28,672 | 1,409,024 B | 11 |
| 4,096 | 31 | 1 | 126,976 | 6,127,616 B | 35 |

이는 **계층을 만드는 시점**의 비용이다. 프레임마다 새로 만든다고 단정할 수 없다. GPU 순회 이력, 장면 슬롯, 정점·인덱스, 실제 전송은 별도다. 피드백 크기는 이 입력의 고유 페이지 수를 따라갔다. 따라서 피드백 바이트만으로 반복되는 노드 비용을 파악할 수 없다.

<a id="record"></a>
## 4. 합성, 캐시와 1:1 출력의 경계

[같은 100,144개 장면](verification/inspect.mts#L196)에 기존 `temporalResolve()`를 추가만 하면 두 출력 작성자가 충돌해 두 장치 모두 `render.ambiguousOrder`가 난다. `render.remove('resolve.bilinear', 'feature')`로 교체하고 직렬화·파싱한 문서의 해시는 원래 합성과 같았다. [기록 장치](../../../../packages/rendering/src/device/recording.ts#L228)의 compute 가능 WGSL과 불가 GLSL 각각에서 FHD와 4K를 두 프레임씩 제출했다.

- 네 조합 모두 `geometry.impostorBake`와 `geometry.impostorDraws`가 첫 프레임 `ran`, 다음 프레임 `fresh`였다. `geometry.drawImpostors`와 `temporal.prepare / accumulate / sharpen`은 두 번 모두 `ran`이었다. 자료를 재사용해도 현재 화면에 그리는 단계는 남는다. `ran`은 스케줄 상태다. 개별 삼각형이나 픽셀의 실행을 증명하지 않는다.
- 두 화면 모두 `scene.depth`, `scene.color`, `scene.resolved`, `temporal.color`, `temporal.surface`가 원본 크기였다. `scale: [2,3]` 변경은 거부됐고 마지막 작업의 제출 번호는 그대로였다. 두 이력 자원의 추정 합계는 FHD 66,355,200B, 4K 265,420,800B다. `geometry.impostorDepth`는 양쪽 모두 2,048²에 16,777,216B다. 화면과 독립적인 아틀라스의 정확도는 시점별로 따로 판정해야 한다.
- [전이 검사](verification/inspect.mts#L184)는 같은 범위·투영·1:1 배율에서 시각을 1초 전진시켰다. `continuous`와 `handoff`는 유지, `cameraCut`·`seek`·`worldReplaced`는 초기화였다. 이는 정책 함수의 결과이며 국소 편집에 따른 과거 표본의 정확도는 [시간축 분석](analysis-temporal.ko.md)에서 따로 다룬다.

<a id="old"></a>
## 5. 기존 20개 데모와 과거 실기 기록

[실행 계획 검사](../../../../examples/rendering/demos/native/matrix.mts#L55)를 새로 두 번 수행하고 Naga 검사까지 포함해 한 번 더 실행했다. **세 번의 JSON이 바이트 단위로 일치**했다. D01~D20 × 해상도 2 × 장치 프로필 2의 80개에서 모두 첫 제출이 생겼고 해당 뷰포트의 내부와 출력이 일치했다. D04는 좌우 카메라 하나당 폭이 절반이고, D07은 동작 전환도 검사하며, D13은 Passage 제작 경로를 직접 연다. Naga로 이 검사와 별도 가상 래스터 입력에서 모은 중복 제외 WGSL 154개를 정적 검증했다. GLSL 드라이버 컴파일이나 실기 렌더는 포함하지 않는다.

[v2의 80개 기록](../v2/verification/03-native/matrix.json)과 [이번 기록](verification/matrix.json)의 ID·프로필·크기·상태별 패스 수가 전부 일치했다. 계획 지문은 D13 네 조합을 제외한 **76개가 달랐다.** 패스 수가 같더라도 과거 계획과 지금 계획의 동치나 같은 화질을 주장할 수 없다.

과거 원자료로 [비교 판정](../v2/verification/03-native/paired/verdict.json)과 [픽셀 진단](../v2/verification/03-native/pixels/verdict.json)을 다시 계산해 보관본과 각각 바이트 단위로 대조했다. 둘 다 일치했다. [기존 결과](../v2/execution-implementation.ko.md#pixels)의 D01 WebGPU 차이 좌표 FHD 14개·4K 21개와 WebGL 2 측정 쿼리 192개 중 190개의 `range` 문제를 계속 추적한다. 두 판정은 당시 입력에만 유효하다.

## 6. 재현 명령

저장소 루트의 Bash 또는 Zsh에서 실행한다. 진단 JSON은 두 번 실행해 일치했고, 이 진단 파일의 엄격한 타입 검사도 통과했다. 전체 저장소 빌드는 하지 않았다.

```sh
set -o pipefail
v3=docs/features/graphics/v3/verification
node --import tsx "$v3/inspect.mts" | cmp - "$v3/observed.json"
node_modules/.bin/tsc --ignoreConfig --strict --noEmit --skipLibCheck \
  --target esnext --module esnext --moduleResolution bundler --allowImportingTsExtensions \
  --lib esnext,dom,dom.iterable --types node "$v3/inspect.mts"

out=$(mktemp -d)
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json \
  node --import tsx examples/rendering/demos/native/matrix.mts "$out/matrix.json" --naga
cmp "$out/matrix.json" "$v3/matrix.json"

proof=docs/features/graphics/v2/verification/03-native
node examples/rendering/demos/native/verdict.mjs "$proof/paired" | cmp - "$proof/paired/verdict.json"
node examples/rendering/demos/native/explain.mjs "$proof/paired" "$proof/pixels" | cmp - "$proof/pixels/verdict.json"
```

회귀 검사는 다음 27파일에서 **228건 통과, 실패·건너뜀 0건**이었다. TAP에는 실행별 시간이 있으므로 시험 이름·결과·건수를 비교한다. [형상](analysis-geometry.ko.md#replay), [산포](analysis-landscape.ko.md#산포를-실제로-나눠-본-결과), [밉 생성](analysis-appearance.ko.md#probe)의 추가 재현 명령은 각 문서에 있다. 서로 겹치는 시험 수를 더하지 않았다.

```sh
cd packages/rendering
node --import tsx --test --test-reporter=tap --test-concurrency=2 \
  tests/{source,frame-contract,execution-work,scene-pack,geometry,virtual-archive,virtual-selection,virtual-residency,virtual-world,virtual-host,virtual-raster,virtual-resolve,terrain-window,terrain,scatter,field,material,temporal,temporal-policy,graphics-final-temporal-light,graphics-final-temporal-light-receipts,shadow-bounds,shadow-cascades,shadow-host,shadow-tiles,sky-lighting,integration}.test.ts
```
