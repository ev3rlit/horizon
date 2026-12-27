# Graphics v1 · 03 Ultra 구현과 통합

> 후속 [04 재개 결과](recovery.ko.md)에서 WebGL 2 계측, 시간축 복원과 화면 품질 옵션을 검증했다. 엔진의 공통 기본값은 그대로다.

[결정 이력](../../../records/history.ko.md#graphics-v1) · [실행할 통합 검사](contract.check.mjs) · [수치 입력과 기대값](contract.cases.json) · [공개 API 분류](../../declaration-api/public-api.json) · [05 독립 검증과 미완료 항목](final.ko.md)

한 장면을 세 번 조립한다. 먼저 메시·지형·광선 교차 표면이 깊이와 재질 정보를 공유하게 한다. 여기에 하늘·구름·그림자·안개와 주변광 가림을 더한다. 마지막으로 공간 보간을 시간축 복원으로 교체하고 모션 블러를 붙인다. [통합 테스트](../../../../packages/rendering/tests/graphics.test.ts)가 이 세 구성을 WGSL과 GLSL 기록 장치에서 실행한다.

03은 엔진에 필요한 1~4순위의 구현과 결합을 다룬다. Passage 인트로와 주행 장면은 대조용으로 유지한다. 5~7순위 구현과 새 데모는 별도 작업이다.

## 어떤 부품을 조합하는가

| 순위 | 선언과 실행 경계 | 검증한 동작 |
| --- | --- | --- |
| 1 · 깊이, 표면, HDR | [`opaqueHit`](../../../../packages/rendering/src/features/frame/hit.ts), [`checkFrame`](../../../../packages/rendering/src/features/frame/check.ts), [`compileSource`](../../../../packages/rendering/src/ir/source.ts) | 메시, 지형과 수식 형상이 역깊이와 네 G-buffer를 공유한다. 연속된 선형 HDR, 복원, 색 보정과 표시 변환 경로를 검사한다. |
| 2 · 근경, 재질, 산포 | [`planGround`와 `moveGroundWindow`](../../../../packages/rendering/src/features/terrain/window.ts), [`groundDocument`](../../../../packages/rendering/src/features/terrain/index.ts), [`deriveGroundMasks`](../../../../packages/rendering/src/features/ground-masks.ts), [`compileScatter`](../../../../packages/rendering/src/features/scatter.ts) | 고정 지면과 움직이는 차이 높이를 함께 게시한다. 두 카메라가 같은 접지 영역을 유지한다. 같은 마스크를 지면, 일반 메시와 인스턴스 배치에 쓴다. |
| 3 · 시간축, 해상도 | [`historyStep`과 `chooseScale`](../../../../packages/rendering/src/features/temporal/policy.ts), [`createTemporalView`와 `temporalGroup`](../../../../packages/rendering/src/host/temporal.ts) | 화면별 이력, 지터와 복원, 컷, 지연된 비용을 분리한다. 출력 해상도를 유지하고 다음 요청의 내부 비율만 조절한다. |
| 4 · 하늘, 조명, 그림자 | [`skyLighting`](../../../../packages/rendering/src/features/lighting/sky.ts), [`ambientOcclusion`](../../../../packages/rendering/src/features/lighting/occlusion.ts), [주기별 실행 순서](../../../../packages/rendering/src/compile/frequency.ts) | 표면과 안개에서 하나의 태양광 계산을 사용한다. 표면, 안개와 공중 원근이 같은 구름 그림자 완성본을 읽는다. AO는 주변광에만 적용한다. |

### 선언을 저장하고 교체하기

`@everlight/rendering/features`에서 부품을 가져와 `render.define`으로 합성한다. 완성된 문서는 `checkFrame(document, caps)`로 검사한다. 저장할 때는 등록된 함수 이름과 옵션을 호출 원본에 남긴다. `kind: 'rendering.source'`, `version: 1`, `contract: 'frame'`을 지정하면 `compileSource`와 `linkRendering`도 같은 완성 화면 검사를 사용한다. 중간 문서는 `contract`를 생략할 수 있다. [실제 등록표와 호출 원본](contract.check.mjs)에 셰이더, 옵션 스키마와 포트까지 들어 있다.

- `opaqueHit`의 조각 셰이더는 빗나간 픽셀을 버리고 전방 거리 `z`에 대해 `near / z`를 깊이로 쓴다. 닫힌 구 안에서 출발하면 다음 교차점을 사용한다. `frame_motion`에 지터 없는 현재·직전 클립 좌표의 `xyw`를 전달한다. 대응점이 없으면 모션을 0, 반응도를 1로 쓴다. 공통 깊이를 읽으면서 다시 쓰거나 화면 전체 패스에서 깊이 출력을 생략하면 거절한다.
- `bilinearResolve`를 빼고 `temporalResolve`를 추가한다. 시간축 복원이 끝난 뒤 `motionBlur`를 붙일 수 있다. `autoExposure`, `colorGrading`, `toneMapping`과 `present`는 출력 단계에 둔다. HDR은 내부 선형 색이며 표시 대상은 sRGB다.
- `defineFeature(skyLightingSchema, skyLighting)`으로 하늘 묶음을 등록하고 `sourceFeature(ambientOcclusion)`으로 AO를 독립 등록한다. 하늘에는 대기 산란, 구름과 투영, 환경광, 캐스케이드 및 접촉 그림자, 지면 안개와 체적 적분이 들어 있다. `terrainShadows`의 단수는 하늘의 `cascades`와 맞춘다. 수식 형상은 공통 그림자를 받으며, 그림자를 드리우려면 광원 시점의 별도 투사자나 대체 메시가 필요하다.

### 이동하는 근경을 게시하기

1. `groundDocument({size:[9,9], quads:8, refinement:3, relief:1}, window)`에 `terrainMaterial`과 필요하면 `terrainShadows`를 합성한다. 검사에서 `window`는 8셀, 간격 0.125 m, 테두리 1셀, 보호 반경 0.2 m다. 실제 장면에서는 이동 속도와 준비 지연에 맞춰 보호 반경과 격자 크기를 정한다.
2. `moveGroundWindow`로 위치를 격자에 맞추고 게임이 같은 원본 규칙을 새 영역에서 평가한다. `planGround({base, fine, window, relief:1})`가 같은 공간, 단위, 정렬과 허용 변위를 확인하고 `fine − linear(base)`를 계산한다. `bed → terrain.heights`와 `detail → ground.offset`을 동일한 월드 틱으로 게시한다. 두 래스터 중 하나라도 잘못되면 이전 게시본이 남는다.
3. 게임은 정밀 원본으로 접지를 질의한다. 렌더러는 보호 원판 안에서 세부 패치를 유지하고 외곽에서 변위를 0으로 줄인다. 선택 예산이 부족하면 먼저 먼 곳의 허용 오차를 높이고 그래도 부족하면 `render.terrainPatches`를 반환한다. `shadowHost({changes:['terrain.casters.changes']})`는 떠난 위치와 도착 위치 모두를 무효화한다.
4. [재질 시험](../../../../packages/rendering/tests/ground-masks.test.ts)처럼 전체 유역 높이에서 경사, 곡률, 지형 습윤 지수와 선택한 퇴적량을 정규화한다. 습윤 지수는 지정한 범위에서 0~1로 제한한 뒤 실제 수분을 곱한다. `groundMaskDocument`와 `fieldHost`를 이용해 `ground.masks`를 공급한다. 같은 `environment.wetness`에 상수와 래스터 생산자를 중복 등록하지 않는다. `mapping.triplanar`, `surface.layers`, `surface.wet`으로 표면을 조합한다.
5. [산포 시험](../../../../packages/rendering/tests/scatter.test.ts)은 `compileScatter(rule)`의 결과에 지면과 수분 질의를 넘긴다. 전역 셀에서 후보를 생성하고 타일 경계 건너의 이웃까지 최소 간격을 검사한다. `place`의 반환값을 기존 `RenderWorld.instances`에 넣어 동일 메시와 재질의 인스턴싱을 사용한다.

한 지형에는 한 개의 보호 영역이 있다. 서로 멀리 떨어진 두 플레이어가 독립적으로 상세 영역을 소유하는 경우와 지속 지면 변형은 03 범위 밖이다. 보호 영역에 0이 아닌 영구 변형을 선언하면 검증 단계에서 거절한다. 기존 보호 영역 없는 지형에서는 기존 변형 공급자를 사용할 수 있다.

### 표시 요청과 비용 귀속

`@everlight/rendering/host`의 `createTemporalView(view, {targetMs, deviceGeneration:view.deviceGeneration})`로 각 뷰의 제어기를 만든다. 단일 뷰는 `await controller.render(request)`가 수락된 표본을 반환한다. 여러 뷰에서는 다음 순서를 사용한다.

1. 뷰별 `prepare`에 순번, 표시 시각(초), 전환 사유를 넘긴다. `temporalGroup(frames)`으로 같은 순번과 시각을 확인한다. 한 카메라의 컷은 그 뷰에만 적용한다.
2. [`openPresentation`](../../../../packages/rendering/src/integration/presentation.ts)의 `render`에 뷰, 장면, `committedThrough`(생산자 µs)와 준비한 요청을 보낸다. `extracted`를 함께 전달하면 월드 참조·세대·틱·시각과 원본 판을 검사한다. 제출 전 거절된 뷰만 같은 요청으로 재시도할 수 있다. 수락 여부가 불명확한 경우 재제출하지 않는다.
3. 성공한 그룹에 `controller.accept(result.group)`를 호출한다. [`presentationSamples`와 `frameEvidence`](../../../../packages/rendering/src/integration/evidence.ts)는 해당 입력 시점, 뷰별 크기, 등록 경로, 선택한 구현, 실제 실행한 패스와 제출 번호를 연결한다. 원본을 전달할 때는 해당 요청을 컴파일한 결과를 보관한다. 공유 작업의 소유자는 `null`이다.
4. `controller.poll(ticket)`으로 해당 뷰의 장치 측정값을 읽는다. 아직 도착하지 않은 경우 `undefined`다. 별도 측정기가 있으면 해당 표본에 귀속된 GPU 시간(ms) 또는 결측 `null`을 `observe`에 넘긴다. 공유 제출과 CPU 실행 시간을 뷰별 비용에 더하지 않는다. 중복·역순·이전 비율의 표본은 무시한다. 장치 교체 시 새 세대의 제어기를 만들고 뷰와 제어기를 각각 해제한다.

최초 정책은 1, ⅔, 10/17, ½의 연속 구간에서 유효 표본 12회 이상 체류한 뒤 예산 105% 초과가 3회 연속이면 한 단계 낮춘다. 80% 미만이 30회 연속이면 한 단계 높인다. 결측은 연속 횟수를 지운다. 측정할 수 없는 환경은 `minLevel`과 `maxLevel`을 같은 값으로 두어 비율을 고정할 수 있다.

## 검증 기록

2026-12-27 · Node 22.16.0. 저장소 루트에서 실행한다.

```sh
node --import tsx docs/features/graphics/v1/contract.check.mjs
node --import tsx --test --test-concurrency=4 --test-reporter=spec packages/rendering/tests/*.test.ts
npm --prefix packages/rendering run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm --prefix packages/compose run prebuild
npm run build:core
npm run check:public-api
node --import tsx packages/cli/src/main.ts describe api opaqueHit,checkFrame,planGround,groundDocument,deriveGroundMasks,compileScatter,historyStep,chooseScale,createTemporalView,skyLighting,ambientOcclusion,frameEvidence,presentationSamples
```

| 검사 | 관측 결과 |
| --- | --- |
| [표면과 출력](../../../../packages/rendering/tests/frame-contract.test.ts) | 두 계획에서 메시·지형·구가 같은 5개 첨부를 쓴다. 색상 첨부 한도를 3으로 낮추면 `geometry.draw → mesh@1 → program.compose[1].options`로 오류가 이어진다. 깊이 누락과 이중 복원을 거절한다. |
| [지형과 게시](../../../../packages/rendering/tests/terrain-window.test.ts) | 0, −190, 500, 1000, 2800 m의 평면에서 세 질의가 모두 1.125 m를 반환했다. 통합 검사에서 1번 틱 뒤 2번의 초과 격자를 거절하고 3번에 중심을 (2, 2) m로 옮겼다. 이전 고정본과 계획 해시는 유지됐다. |
| [시간축](../../../../packages/rendering/tests/temporal-policy.test.ts) | 출력 1393×601에서 내부 929×401로 전환했다. 색·표면 이력 유효 비트는 각각 0·1·1·0·1이었다. 가상 비용 9 ms 9회와 11 ms 3회를 순서대로 전달해 다음 요청에서 하향을 확인했다. |
| [조명과 분할 갱신](../../../../packages/rendering/tests/sky-lighting.test.ts) | `cycleOrder:'dependency'`로 1초 예열 후 10초간 60 Hz/3조각, 30 Hz/5조각, 24 Hz/6조각에서 구름 그림자·하늘·구름 돔·환경광이 각각 80·80·80·20회 완성됐다. 60 Hz/2조각에서는 예산 부족을 검출했다. |
| [게시·재시도](../../../../packages/rendering/tests/integration.test.ts) | 공유 작업과 첫 뷰가 성공한 뒤 두 번째 뷰의 제출을 거절해도 기존 제출을 반복하지 않는다. 이전 월드 세대에서 온 입력과 다른 렌더러의 동명 뷰가 발급한 제출 기록을 거절한다. 취소한 편집이 늦게 준비된 경우 해당 뷰를 한 번만 해제한다. |
| 자원 추정 | 출력 1392×600에서 내부 1 → ⅔로 바꾸면 `scene.color` 한 장이 6,681,600 → 2,969,600 B로 바뀐다. 두 기록 장치 모두 종료 후 잔존 장치 객체가 0개였다. |
| 회귀와 조회 | 렌더링 테스트 498건 통과. 별도 워크트리에 원래 Passage의 테스트와 소스를 임시로 가져와 실행한 기존 테스트 20건 통과. 두 타입 검사와 코어 빌드 통과. CLI로 13개 공개 함수를 조회했고 공개 API 95개 진입점의 분류를 확인했다. |

문서 전역 검사도 따로 실행했다. `node --import tsx --test --test-reporter=spec tests/docs.test.ts tests/ta-docs.test.mjs`에서 6건 중 4건이 통과했고 상대 링크 검사와 색인 도달성 검사는 실패했다. 기준 커밋 `8368ed77`의 파일 목록과 변경 전 색인을 사용해 같은 규칙으로 대조했다. 깨진 링크 139개와 색인에서 접근할 수 없는 문서 4개의 목록은 변경 전후가 동일했다.

## 04 실기 평가의 경계

[04 결과와 선택 설정](results.ko.md)에서 실제 장치로 확인한 범위와 미달한 조건을 확인할 수 있다. [실기 입력과 판정](measurement.ko.md)에 같은 조건으로 실행하는 방법을 정리했다.

기록 장치는 계획, 업로드, 명령, 실행 순서와 수명을 검증한다. 실제 드라이버의 셰이더 수락, 고스팅, 노출, GPU 시간, 점유 메모리에는 실기 결과가 필요하다. [AO와 직접광 픽셀 비교](../../../../packages/rendering/tests/gpu/lighting-visibility.test.ts)는 실기용으로 준비했다.

04에서는 장치 잠금 하나로 API를 하나씩 실행한다. 소형 입력과 320×180 검사를 선행하고 720p 통과 뒤에 1080p를 연다. 60프레임 예열 후 정지·46 m/s 이동·정지 240프레임을 비교한다. 기준 조합별 5회, 개선안은 최대 2개씩 5회다. GPU 시간 p95의 5회 중앙값과 정지 휘도 변동, 가림 해제 오차, 접점과 갱신 주기를 함께 기록한다. 필수 측정이 빠지면 성능 판정을 보류한다. 소형 25초, 장면 시작 55초, 한 프레임 15초 초과나 장치 손실·정지 징후가 있으면 즉시 중단하고 자동 재시도하지 않는다.
