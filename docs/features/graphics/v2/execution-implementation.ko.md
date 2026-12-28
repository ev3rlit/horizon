# Graphics v2 · 03 Ultra 공용 렌더링 실행

2026-12-27 · [02 설계](execution-contract.ko.md) · [인수 기준](execution-acceptance.ko.md) · [화면별 반례](execution-validation.ko.md)

데모 병합 직후 `b2a160d0`에서 `feat/graphics-v2-execution`을 열었다. 공용 엔진과 예제 통합판 `5bba5cb1`을 먼저 고정했다. `2def5937`에서 D01과 D20을 같은 입력으로 비교했고 이후 별도 진단용 [픽셀 추적](../../../../packages/rendering/src/host/pixel.ts)을 추가했다.

**두 데모에서 처리 시간은 줄었다.** [8개 실기 비교](#paired) 모두에서 GPU 완료까지의 프레임당 평균이 17.9~25.5% 감소했다. 4K에서도 51~56ms가 걸린다. [D01 표시 색차](#pixels), WebGL 2 쿼리 유효성 및 아래 기술별 잔여 범위 때문에 전체 인수 조건은 미충족이다. 04 Persistent의 반복 실험과 05의 독립 판정은 진행하지 않았다.

## 엔진에 들어간 변경

호출자는 `render.define`, `render.override`와 기존 피처 함수를 그대로 쓴다. `createRenderer`에 `execution`을 주면 정해진 해상도와 실행 방법을 검사한다. `trace: 'counters'`는 제출된 프레임의 집계만, `'detail'`은 생략 사유와 호출 순서, 자원 복사본 및 읽기 범위까지 남긴다. `'off'`는 이 상세 기록을 만들지 않는다.

```ts
const renderer = createRenderer({
  device,
  modules: [sceneHost()],
  execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
})
// 기존 문서의 lighting.deferred를 대체할 때 사용한다.
const lights = render.override(deferredLighting({ tiles: true }))
```

[실행 정책 시험](../../../../packages/rendering/tests/execution-work.test.ts)에서 같은 선언의 `plan.work.ops`를 찾아 `mode: 'forced'`와 `force: { work: op.key, route: 'direct' }`로 실행 방법을 지정한다. 컴퓨트와 간접 그리기를 지원하는 장치에서는 `tiles`를 선택할 수 있다. `reference`와 명시적인 예산을 준 기본 경로에서는 선언된 직접 계산과 하드웨어 경로를 우선한다. `reference`는 04A용 공통 보정본을 만드는 작업 중 일부다. 모든 최적화를 역으로 푸는 기능은 남아 있다.

| 문제 | 적용한 코드와 소비자 | 확인한 경계 |
| --- | --- | --- |
| 01 절차 재질 | [재질 식](../../../../packages/rendering/src/features/material/node.ts)과 [격자](../../../../packages/rendering/src/features/material/lattice.ts)가 버전, 인수, 정수 시드를 유지한다. D08은 최대 4개의 32³ 격자를 쓴다. | 인덱스와 시드가 맞는 정수 모서리만 읽는다. 영역 밖에서는 같은 식을 직접 계산한다. 보간, 미분, 워프는 각 표본에서 유지한다. |
| 02 체적광·그림자 | [안개](../../../../packages/rendering/src/features/fog/march.ts)는 평평한 층 위로 빠져나간 광선과 기여가 0인 표본을 거른다. [그림자](../../../../packages/rendering/src/features/shadow/bounds.ts)의 밝기 상한 판정을 사용한다. | D01·04·19 등의 대기 경로에서 유효한 표본 순서와 필터를 보존한다. 임의의 산악 매질에는 평면 가정을 적용하지 않는다. |
| 03 면광원 | [LTC](../../../../packages/rendering/src/features/lighting/area.ts)의 바탕·코트 변환을 표면과 시선이 같은 광원 묶음에서 재사용한다. | 개별 광원 적분과 누적 순서는 유지한다. D05 실기에서의 절감량은 별도 측정 대상이다. |
| 04 월드 동기화 | [장면 변경](../../../../packages/rendering/src/scene/changes.ts)과 [월드 게시](../../../../packages/rendering/src/integration/binding.ts)가 같은 부모 판을 검증한다. D09·19·20은 정적 배치와 이동 배치를 나눠 게시한다. | [1만 행 시험](../../../../packages/rendering/tests/scene-pack.test.ts)에서 1행 이동, 정지, 유지의 인스턴스 전송은 192, 192, 0 B였다. 순서·참조가 바뀌면 전체 검증과 패킹으로 돌아간다. |
| 05 캐시 정책 | [변경 영역](../../../../packages/rendering/src/features/field/raster.ts)은 분기한 편집을 구별한다. [구름](../../../../packages/rendering/src/features/cloud/weather.ts)의 고정 격자를 월드에서 공유한다. | [D04와 D08](../../../../examples/rendering/demos/gallery.test.ts)은 4프레임에 각 격자 생산이 1회다. 구름 이동, 시점별 광선과 시간 의존 그림자는 계속 갱신한다. |
| 06 원본 해상도 | [공통 타일](../../../../packages/rendering/src/features/common/tiles.ts)이 현재 깊이에 표면이 있는 16×16 타일을 수집한다. [직접광과 환경광](../../../../packages/rendering/src/features/lighting/deferred.ts)이 한 목록을 사용한다. | 목록 용량은 화면의 전체 타일 수다. FHD 8,160개, 4K 32,400개다. WebGL 2는 같은 조명 함수로 전체 화면을 처리한다. |
| 07 가시성·LOD | [메시와 지형](../../../../packages/rendering/src/scene/cull.ts)이 경계 검사를 공유한다. [기하](../../../../packages/rendering/src/features/geometry/index.ts)에서 기존 조기·후기 가림 검사와 가상 계층을 함께 쓴다. | 화면 밖 그림자를 카메라 목록으로 지우지 않는다. [깊이 시험](../../../../packages/rendering/tests/frame-contract.test.ts)은 64조합에서 첫 쓰기만 초기화한다. |
| 08 전용 래스터 | [가상 래스터](../../../../packages/rendering/src/features/geometry/raster.ts)가 투영 범위로 타일을 모으고 필요한 깊이·소유자만 비운다. [복원](../../../../packages/rendering/src/features/geometry/resolve.ts)과 디버그 표시는 간접 그리기를 사용한다. | 영역 상한 초과 시 하드웨어 목록으로 넘긴다. 초기화한 논리 바이트는 활성 타일 수 × 256 × 8이다. 전체 프레임 대역폭은 별도다. |
| 09 Passage | [공용 광선 범위](../../../../packages/rendering/src/features/frame/hit.ts)를 [D13](../../../../examples/passage/landscape.wgsl)과 독립 해석 표면에서 사용한다. 돌문 재질과 하늘색은 최종 적중 후 평가한다. | 여행자 깊이로 지형·돌문·바이크 탐색을 제한한다. 원래 지형 경계의 6회 세분화, 셔터와 구도를 보존한다. 내장 프로파일은 실제 카메라·시각·입력·크기를 기록한다. |
| 10 관측 | [제출 관측](../../../../packages/rendering/src/device/display.ts)과 [갤러리](../../../../examples/rendering/demos/player.ts)가 공유 작업과 A·B 카메라를 묶는다. | WebGPU는 같은 큐 구간의 합집합을 쓴다. WebGL 2는 중첩 없이 한 경과 쿼리로 묶는다. 최대 128묶음, 5초다. 누락과 늦은 응답을 0 ms로 바꾸지 않는다. |

## 일곱 공용 기술의 연결 범위

| 기술 | 실행에 사용한 지점 | 남은 범위 |
| --- | --- | --- |
| T1 의존 그래프 | `propagate`가 편집 영역을 겹치지 않게 만든다. `requiredInput`은 격자 이동·간격·경계·필터 반경에서 필요한 읽기 범위를 계산한다. | 지형과 필드에는 실제 부분 갱신을 쓴다. 임의 패스의 역방향 수요는 상세 추적에 사용하며, 투영을 증명하지 못하면 전 영역을 유지한다. |
| T2 가시성 | `selectVisible`과 기존 조기 깊이, 현재 깊이 재검사, 가상 페이지 선택을 결합했다. | 가상 계층의 모든 페이지 요청에 현재 프레임 깊이 증명을 적용하는 경로와 가림 해제 전수 검산이 남았다. |
| T3 캐시 | `planReuse`가 변경·재사용 범위를 분리한다. 필드 판은 제출 승인 후 설치한다. [저장소](../../../../packages/rendering/src/host/storage.ts)는 장치에 속한 풀의 슬롯·복사본과 크기 변경 시 겹치는 할당을 센다. | 논리 장치 자원 기준이다. 드라이버 내부 보유량, 외부 에셋 전송 중인 바이트와 모든 캐시의 통합 퇴거는 추가 작업이다. |
| T4 재질 | `partitionSurface`, `Material.graph`, `defineMaterialOperation`과 슬롯으로 동일 표본과 고정 격자를 구분한다. | 사용자 정의 식의 전역 자동 분할과 화면 전역의 재질별 미분 검증이 남았다. |
| T5 작업 배정 | 계획에서 간접 그리기·일반 패스·직접 복귀를 결정한다. `lowerWork`는 제출된 작업과 선언 경로를 연결한다. | 실제 비용 기반의 자동 진입·이탈 기준은 04에서 측정한다. 모든 장면에 희소 실행을 강제하지 않는다. |
| T6 증분 동기화 | `prepareDelta`와 `instancePublisher`가 판, 순서, 마지막 이동과 정지를 보존한다. `FrameInputs.apply`는 고정한 게시 판을 확인한다. | 이동 시 참조 배열의 얕은 복사 비용은 남아 있다. 모든 표에 대한 페이지 단위 갱신과 물리 배치 비용의 분리 계측이 필요하다. |
| T7 관측 | `displayTrace`와 `timingBook`이 제출 번호에 시간을 연결한다. `ViewReport.work`가 실행·보존·생략과 읽기 범위를 기록한다. | `inspectPixels`로 선택한 픽셀의 중간값, 가상 후보, 생산자와 재사용 상태를 역추적한다. 하드웨어의 최종 객체 ID, 전체 캐시 이력과 장치별 강제 경로의 실기 증거는 일부 빠져 있다. |

## 검증과 재현

Node 24.18.0에서 렌더링 [682건](verification/03-native/rendering.tap.gz), 갤러리 [78건과 빌드](verification/03-native/gallery-final.log.gz), Passage 44건의 [시험 로그](verification/03-native/gallery-passage.log.gz)를 보관했다. 이전 정적 glTF 시험은 병합판에서도 지원하지 않는 속성 두 개의 경고를 빠뜨렸다. 로더를 그대로 두고 경고 5종을 명시해 애니메이션 좌표 108개까지 비교했다.

[80개 조건](verification/03-native/matrix.json)은 각 데모의 시작 선언을 기록 장치에서 확인한 결과다. `compute=true`는 WGSL, `false`는 GLSL이다. D04는 한 화면에 두 카메라가 각각 반 폭을 쓴다. D07은 배율 변경 요청도 확인한다. D13은 실제 Passage 모듈을 불러온다. 브라우저의 사진 텍스처와 스트리밍 암석은 D01·D20 별도 실기에서 읽는다. Naga 29.0.0은 가상 형상 시험 장면을 포함한 서로 다른 WGSL 154개를 검사했다. 별도의 가상 래스터 GPU 단위 시험은 선행 브라우저 때문에 실행 전에 차단되어 재시도하지 않았다.

```sh
npm run build:core
node_modules/.bin/tsc --noEmit -p packages/rendering
node_modules/.bin/tsc --noEmit -p examples/rendering
node_modules/.bin/tsc --noEmit -p examples/passage
(cd packages/rendering && node --import tsx --test --test-concurrency=3 --test-reporter=tap tests/*.test.ts)
npm run test:graphics
npm run build:graphics
(cd examples/passage && node --import tsx --test --test-concurrency=2 *.test.ts)
mkdir -p artifacts/v2
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx examples/rendering/demos/native/matrix.mts artifacts/v2/matrix.json --naga
```

<a id="paired"></a>
## D01·D20 실기 비교

2026-12-27 KST에 Apple M1 Max, macOS 26.2, Chrome 159.0.8154.113에서 실행했다. FHD 1920×1080과 4K 3840×2160의 내부·출력·캔버스 크기와 카메라·시각·노출·화각을 대조했다. [초기 예약](verification/03-native/blocked/ledger.ndjson)은 동시 작업이 GPU를 점유해 실행 전에 중단했다. 해제를 확인한 다음 [별도 예약](verification/03-native/paired/reservation.json)에서 [16회 실행](verification/03-native/paired/ledger.ndjson)을 마쳤다. FHD에서는 기준판, 4K에서는 구현판을 먼저 실행했다.

[원자료 재계산표](verification/03-native/paired/verdict.json)의 단위는 ms다. 관측 시간은 이동 24장 제출 시작부터 마지막 GPU 완료까지를 24로 나눴다. CPU는 장면 입력부터 제출까지, GPU는 해당 제출 구간의 합집합이다. 중첩 실행하므로 CPU와 GPU를 더하지 않는다. 값은 병합 직후 → 구현판 순이다.

| 장면 | API | 격자 | 관측 시간 | 감소율 | CPU p50 | GPU p50 | GPU p95 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| D01 | WebGPU | FHD | 21.73 → 17.62 | 18.9% | 3.645 → 3.595 | 21.04 → 16.65 | 22.48 → 17.50 |
| D01 | WebGPU | 4K | 68.71 → 51.20 | 25.5% | 3.570 → 3.765 | 67.83 → 50.40 | 71.50 → 51.90 |
| D20 | WebGPU | FHD | 20.31 → 15.69 | 22.7% | 10.960 → 4.020 | 19.33 → 15.01 | 20.77 → 15.99 |
| D20 | WebGPU | 4K | 70.81 → 55.61 | 21.5% | 10.905 → 4.445 | 69.93 → 56.10 | 74.32 → 58.72 |
| D01 | WebGL 2 | FHD | 22.37 → 18.37 | 17.9% | 8.395 → 8.575 | 보류 | 보류 |
| D01 | WebGL 2 | 4K | 69.09 → 54.23 | 21.5% | 9.030 → 9.080 | 보류 | 보류 |
| D20 | WebGL 2 | FHD | 21.80 → 17.48 | 19.8% | 10.810 → 3.760 | 보류 | 보류 |
| D20 | WebGL 2 | 4K | 66.87 → 51.57 | 22.9% | 11.070 → 3.915 | 보류 | 보류 |

- D01 WebGPU의 마지막 회신에서 상주 40페이지와 선택 삼각형은 전후 같았다. FHD는 431,113개, 4K는 508,736개다. 활성 타일 중앙값은 636/8,160개와 1,258/32,400개다. 전용 가시성 버퍼의 논리 초기화량은 16,588,800 → 1,302,528 B, 66,355,200 → 2,576,384 B다. 지연 회신 23개씩에서 목록 초과는 없었다. 양쪽에 남은 상위 페이지 대체 11건과 27건은 LOD 예산 검토 대상이다.
- D20은 CPU p50이 59~65% 줄었다. WebGPU 조명 타일 중앙값은 FHD 7,774/8,160개와 4K 30,714/32,400개다. 대부분의 타일이 활성 상태다. 각 개선의 개별 기여도는 이 통합 전후 비교만으로 분리할 수 없다.
- D01의 CPU p50은 WebGPU 4K와 WebGL 2 두 조건에서 증가했다. WebGL 2 4K의 CPU p95도 10.735 → 12.665ms로 늘었다.
- WebGPU 시간은 측정 구간 192/192개가 유효했다. WebGL 2의 경과 쿼리는 190/192개가 `range`였다. D01 FHD 구현판 제출 26에서 64.241208ms를 보고했지만 수집까지 35.75ms였다. [시계 검사](../../../../packages/rendering/src/device/shared/timing.ts)를 유지하고 유효한 2개도 비교에서 제외했다. 04에서 [v1 직렬 진단](../v1/recovery.ko.md)의 재사용 가능성을 확인하고, 그 결과를 일반 비동기 재생과 분리한다.

<a id="pixels"></a>
## 표시 색차와 원인 범위

같은 입력의 마지막 프레임에서 각 픽셀의 세 채널 중 가장 큰 절대차를 구했다. 평균은 모든 RGB 채널 기준이다. 0~255 단위에서 [표시 기준](execution-acceptance.ko.md#quality)은 평균 0.10 이하, p99 1 이하, 최대 2 이하다. 캡처 한 장으로 움직임이나 모든 영역의 합격을 판정할 수 없다.

| 장면 | API | FHD 평균 / p99 / 최대 | 4K 평균 / p99 / 최대 | 최대 2 초과 픽셀 FHD / 4K |
| --- | --- | ---: | ---: | ---: |
| [D01 계단](verification/03-native/paired/webgpu-D01-1080-after.png) | WebGPU | 0.00312 / 0 / 5 | 0.00357 / 1 / 7 | 14 / 21 |
| [D20 항구](verification/03-native/paired/webgpu-D20-1080-after.png) | WebGPU | 0.00002 / 0 / 1 | 0.00002 / 0 / 2 | 0 / 0 |
| [D01 계단](verification/03-native/paired/webgl2-D01-1080-after.png) | WebGL 2 | <0.00001 / 0 / 1 | 0.00001 / 0 / 1 | 0 / 0 |
| [D20 항구](verification/03-native/paired/webgl2-D20-1080-after.png) | WebGL 2 | 0.00002 / 0 / 1 | 0.00002 / 0 / 2 | 0 / 0 |

[D01 전후 진단](verification/03-native/pixels/verdict.json)에서는 색차가 2를 넘은 **모든 35개 좌표**를 보존한 채 같은 입력을 재생했다. 성능과 분리해 두 판 모두 `retain:true`로 중간 자원을 유지했다. 시각과 렌즈가 같고, 좌표별 RGB 35쌍은 첫 캡처와 모두 일치했다. 4K 양쪽의 전체 PNG 지문은 각각 처음과 같았다. FHD는 각 판에서 재생 간 전체 PNG 지문이 달랐다.

해당 좌표에서 같은 프레임의 `scene.color`, 역깊이, 법선, 재질, 알베도, 모션과 가상 래스터 후보는 전후 같았다. `scene.resolved`와 표시 RGB는 35곳 모두 달랐다. FHD (422, 138)의 복원 전 빨강은 양쪽 1005.5, 복원 후 2128 → 2368, 표시 후 125 → 130이다. 이 좌표 밖의 이웃 표본과 과거 프레임이 복원에 들어간다. 다음 검사는 최초로 차이가 생긴 프레임의 이력 좌표·가림 해제·주변 색 범위와 결합 가중치를 함께 보존하는 것이다. 현재 증거만으로 특정 셰이더를 원인으로 확정하지 않는다.

`trace:'detail'`로 만든 정지 진단 뷰에서 [공용 API](../../../../packages/rendering/src/host/pixel.ts)를 호출하면 여러 좌표를 자원당 한 번의 읽기로 확인할 수 있다. 가상 삼각형 소유자는 최종 깊이와의 일치 여부를 함께 표시한다. 선언 경로는 기여 가능한 생산자 목록이다. 뷰가 바뀌거나 타일 슬롯이 일치하지 않으면 중단한다.

```ts
const result = await inspectPixels(view, [[422, 138], [439, 122]], { virtual: true })
```

## 비교 방법과 재현

기준판과 구현판을 같은 [측정 진입점](../../../../examples/rendering/demos/native/probe.mjs)으로 빌드한다. D01은 스캔 에셋과 암석 페이지를 사용하고 D20은 기존 항구를 걷는다. 원본 캔버스로 18프레임 예열한 뒤 60Hz 입력으로 전진하는 24프레임을 제출한다. 동시 대기 상한은 2개다. GPU 시간은 제출 번호별 원응답으로 계산한다. 벽시계 처리량은 마지막 GPU 완료까지의 시간에 따른 값으로 모니터 표시 FPS와 다르다. 마지막 프레임의 RGB는 압축 손실 없는 화면 캡처에서 채널별 0~255 단위로 비교한다.

다음 명령은 새 검사용 체크아웃에서 사용한다. 같은 이름의 예약을 덮어쓰지 않는다. 실기 잠금과 [중단 규칙](execution-acceptance.ko.md#stop)을 적용한다.

```sh
mkdir -p artifacts/v2/original
git archive b2a160d0 examples/rendering examples/passage examples/procedural-modeling examples/interface-intent docs/features/procedural-modeling/armor.source.json docs/features/character-animation/triangle.mts packages package.json tsconfig.json | tar -x -C artifacts/v2/original
ln -s "$PWD/node_modules" artifacts/v2/original/node_modules
ln -s "$PWD/dist" artifacts/v2/original/dist
node examples/rendering/demos/native/build.mjs
node --import tsx examples/rendering/demos/native/run.mjs artifacts/v2/smoke --smoke
node --import tsx examples/rendering/demos/native/run.mjs artifacts/v2/paired
node examples/rendering/demos/native/verdict.mjs artifacts/v2/paired
node examples/rendering/demos/native/build.mjs --pixels
node --import tsx examples/rendering/demos/native/run.mjs artifacts/v2/pixels --pixels artifacts/v2/paired
node examples/rendering/demos/native/explain.mjs artifacts/v2/paired artifacts/v2/pixels
```

브라우저 없이 커밋한 프레임과 원응답에서 두 결과를 다시 계산할 수 있다. 재계산한 JSON을 저장본과 대조했다.

```sh
proof=docs/features/graphics/v2/verification/03-native
node examples/rendering/demos/native/verdict.mjs "$proof/paired" | cmp - "$proof/paired/verdict.json"
node examples/rendering/demos/native/explain.mjs "$proof/paired" "$proof/pixels" | cmp - "$proof/pixels/verdict.json"
```

이 비교는 03의 짧은 작동 관찰이다. 표본이 짧고 실행 순서와 페이지 도착 시각의 영향이 있다. 04에서 기준판을 보정하고, 정지·이동·변경·복귀가 있는 반복 입력으로 GPU 시간, CPU 시간, 원본 화면의 차이와 시간축 오차를 함께 판정한다.

<a id="handoff"></a>
## 2026-12-28 병합 시점의 남은 작업

`a10c8b79`까지의 03 구현과 진단 자료를 병합한다. 아래 실기 수치는 [12월 27일의 두 판 비교](#paired)에 한정한다. 80개 조건은 기록 장치에서 시작 선언을 검사한 결과다. 04 반복 측정과 05 독립 검증은 미실행이다.

### 엔진과 실기 검증

| 순서 | 현재 확인한 문제 | 다음 검증 |
| --- | --- | --- |
| 1. 시간축 복원 | [D01 WebGPU](#pixels)에서 표시 채널 차이 2를 넘은 좌표가 FHD 14개, 4K 21개다. 해당 좌표의 현재 입력은 같고 `scene.resolved`부터 다르다. FHD 전체 PNG는 재생 간 일치하지 않았다. | 35개 좌표에서 처음 갈라지는 프레임까지 이력 좌표, 가림 해제, 이웃 색 범위와 가중치를 역추적한다. FHD 전체 화면의 반복성도 따로 확인한다. D20도 이동·정지·복귀 구간을 [화질 기준](execution-acceptance.ko.md#quality)으로 검사한다. |
| 2. GPU 시간 | WebGL 2 쿼리 192개 중 190개가 `range`로 무효다. 두 장면의 WebGL 2 GPU 시간 비교는 보류한다. | 시계 검사를 유지하고 [v1 직렬 진단](../v1/recovery.ko.md)과 정상 비동기 재생을 분리한다. 제출 번호별 원응답, 회수 시각과 무효 사유를 남긴다. |
| 3. 비용과 가시성 | 4K 평균 처리 시간은 여전히 51~56ms다. D01 CPU 중앙값은 WebGPU 4K와 WebGL 2 두 조건에서 증가했다. D20은 조명 타일 대부분이 활성화된다. | 원본 FHD·4K에서 D01 상위 페이지 대체와 CPU 복사, D20 조명 작업량을 각각 분리 계측한다. [비용 기준](execution-acceptance.ko.md#cost)으로 경로 전환의 이득을 판정한다. |
| 4. 공용 기술 | [T1~T7 잔여 범위](#일곱-공용-기술의-연결-범위)가 있다. 가상 래스터 GPU 단위 시험은 실행 전 차단됐다. | 수요 투영과 페이지별 가림 증명, 캐시 퇴거, 사용자 재질 분할, 비용 기반 배정, 증분 복사, 객체 ID·캐시 이력을 각각 검증한다. 차단된 시험의 실행 여부도 별도로 남긴다. |

04는 [측정 한도와 중단 조건](execution-acceptance.ko.md#stop)에 따라 기준판 하나와 통합 후보 최대 둘을 총 36묶음 안에서 평가한다. 잠금 충돌·자료 유실·기준 불안정 시 해당 실기를 중단한다. 05에서는 남은 미실행 조건을 표시하고 보관한 원자료로 판정을 독립 재계산한다.

### 병합 호환성과 빌드

`6493ad43`의 직교 카메라 지원과 통합하면서 갤러리의 화각·선택·가상 형상에는 원근 카메라를 명시하고, 위치와 회전만 바꾸는 뷰어는 두 투영을 모두 받도록 타입을 맞췄다. 수정한 네 파일의 JavaScript 변환 결과는 동일했다.

`npm run build:graphics`는 성공했지만 가장 큰 JS 파일이 30,848.13 kB(압축 21,610.06 kB)다. 초기 진입과 장면 전환에서 실제로 내려받는 양을 분리 측정한 뒤 분할 여부를 판단한다. [갤러리 설정](../../../../examples/rendering/demos/vite.config.ts)의 확장자 없는 상대 경로에 대해서도 Vite의 네이티브 설정 로더 호환성 경고가 남았다.

### 갤러리에서 목적이 드러나지 않는 장면

사용자는 [선택 HUD](../../../../examples/rendering/demos/hud.ts) 두 번째·세 번째 줄의 일부 예제가 무엇을 보여 주는지 이해하기 어렵다고 했다. 아래는 당시 표시 순서다. 개별 장면에 대한 사용자 평가는 아직 구분되지 않았다.

| 위치 | 왼쪽부터 | 후속 점검 |
| --- | --- | --- |
| [두 번째 줄 · 렌더링 비교](../v1/demos/showcase.ko.md#렌더링을-비교하는-여섯-장면) | D04, D07, D02, D09, D10, D16 | D07의 철망이 다시 드러날 때의 잔상, D02의 젖음 보존처럼 비교 전후에 시선이 닿아야 할 곳이 화면에 보이는지 확인한다. |
| [세 번째 줄 · 엔진 기능 시험](../v1/demos/showcase.ko.md#엔진-기능-시험-일곱-장면) | D03, D11, D12, D14, D15, D17, D18 | 운반인의 발 접촉, 주문 중복 처리, 재접속 등 기능 시험을 그래픽 쇼케이스와 분리해 제시할지 검토한다. 비슷한 원경과 단순한 지형·재질·식생이 장면을 구분하기 어렵게 하는지도 살핀다. |

후속 개선에서도 전체 화면과 이미지 HUD를 유지한다. 설명과 계측을 숨긴 첫 화면에서 관객이 직접 조작한 뒤 무엇이 바뀌었는지 말할 수 있는지 확인한다. [기술 데모 기준](../../../../rules/technical-demos/README.md)에 따라 관객 경험, 표현, 엔진 재사용, 움직임과 성능을 따로 판정한다. 이번에는 위 사용자 의견을 기록했고 장면 개편, 편집기에서 같은 선언의 변경·복원과 재사용 확인, 두 API의 재평가는 진행하지 않았다.
