# Graphics v2 · 03 Ultra 공용 렌더링 실행

2026-12-27 · [02 설계](execution-contract.ko.md) · [인수 기준](execution-acceptance.ko.md) · [화면별 반례](execution-validation.ko.md)

데모 병합 직후 `b2a160d0`에서 `feat/graphics-v2-execution`을 열었다. 03의 공용 엔진과 예제 통합판은 `5bba5cb1`이다. 구현을 먼저 고정하고 D01과 D20을 같은 입력으로 비교한다. 04 Persistent의 반복 실험과 05의 독립 판정은 별도로 남긴다.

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
| T7 관측 | `displayTrace`와 `timingBook`이 제출 번호에 시간을 연결한다. `ViewReport.work`가 실행·보존·생략과 읽기 범위를 기록한다. | 픽셀에서 소유자·캐시·원래 선언까지의 대화형 역추적과 모든 강제 경로의 장치별 채택 증거가 남았다. |

## 검증과 재현

Node 24.18.0에서 렌더링 [680건](verification/03-native/rendering.tap.gz), 갤러리 78건과 Passage 44건의 [시험·빌드 로그](verification/03-native/gallery-passage.log.gz)를 보관했다. 이전 정적 glTF 시험은 병합판에서도 지원하지 않는 속성 두 개의 경고를 빠뜨렸다. 로더를 그대로 두고 경고 5종을 명시해 애니메이션 좌표 108개까지 비교했다.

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

## D01·D20 비교 방법

기준판과 구현판을 같은 [측정 진입점](../../../../examples/rendering/demos/native/probe.mjs)으로 빌드한다. D01은 스캔 에셋과 암석 페이지를 사용하고 D20은 기존 항구를 걷는다. 원본 캔버스로 18프레임 예열한 뒤 60Hz 입력으로 전진하는 24프레임을 제출한다. 동시 대기 상한은 2개다. GPU 시간은 제출 번호별 원응답으로 계산한다. 벽시계 처리량은 마지막 GPU 완료까지의 시간에 따른 값으로 모니터 표시 FPS와 다르다. 마지막 프레임의 RGB는 압축 손실 없는 화면 캡처에서 채널별 0~255 단위로 비교한다.

다음 명령은 새 검사용 체크아웃에서 사용한다. 같은 이름의 예약을 덮어쓰지 않는다. 실기 잠금과 [중단 규칙](execution-acceptance.ko.md#stop)을 적용한다.

```sh
mkdir -p artifacts/v2/original
git archive b2a160d0 examples/rendering examples/passage examples/procedural-modeling examples/interface-intent docs/features/procedural-modeling/armor.source.json docs/features/character-animation/triangle.mts packages package.json tsconfig.json | tar -x -C artifacts/v2/original
ln -s "$PWD/node_modules" artifacts/v2/original/node_modules
ln -s "$PWD/dist" artifacts/v2/original/dist
node examples/rendering/demos/native/build.mjs
node --import tsx examples/rendering/demos/native/run.mjs artifacts/v2/smoke --smoke
node --import tsx examples/rendering/demos/native/run.mjs artifacts/v2/observation
node examples/rendering/demos/native/verdict.mjs artifacts/v2/observation
```

이 비교는 03의 짧은 작동 관찰이다. 표본이 짧고 실행 순서와 페이지 도착 시각의 영향이 있다. 04에서 기준판을 보정하고, 정지·이동·변경·복귀가 있는 반복 입력으로 GPU 시간, CPU 시간, 원본 화면의 차이와 시간축 오차를 함께 판정한다.
