# 01 Ultra · 한 자세를 두 화면에서 읽을 때

[전체 분석](analysis.ko.md) · [C1과 D1](verification.ko.md) · [C2~C6 검산](analysis-camera.probe.mjs) · [실제 화면과 제출](analysis.ko.md#screen) · [원자료](evidence/01/probes.txt)

**45초의 장착점 변경과 108초의 연속 이동은 서로 다른 전환이다.** 현재 Passage는 둘 다 구간 번호가 바뀌므로 컷으로 보낸다. 또한 눈 위치를 계산하는 호출 안에서 배우나 다음 제출이 읽을 값이 바뀐다. 관전 화면을 붙일 때는 무엇을 읽고 무엇을 보존하는지부터 나눠야 한다.

## C1·C2 · 위치와 렌즈는 누가 해석하나

| 경로 | 입력에서 화면까지 | 한계와 대조 |
| --- | --- | --- |
| [엔진 투영](../../../packages/engine/src/projection.ts) → [장면 카메라](../../../packages/scene/src/camera.ts) | `everlight-engine/core`의 `perspective`는 세로 화각을 도로, `orthographic`은 세로 높이를 받는다. `compileProjection`이 종횡비와 절단면으로 경계를 계산한다. `everlight-engine/scene`의 `camera`를 스키마로 읽고 내부 어댑터로 투영했다. | C1에서 1080줄의 앞·뒤 표적은 돌리 540·180 px, 줌 540·270 px, 돌리 줌 270·90 px였다. C2의 직교 높이 8 m에서 2 m는 270 px다. 직교 객체에 원근 계획 적용은 거절됐다. |
| [월드의 키](../../../packages/engine/src/time.ts) → [경로 검사](../../../packages/engine/src/survey.ts) | `cameraAt`은 초 단위 키로 위치와 목표를 보간하고 화각을 도로 준다. `surveyCamera`는 24 Hz와 끝점을 조사한다. | 키의 궤적을 검사해도 두 표본 사이의 경로와 근평면 전체가 안전하다는 보장은 없다. |
| [Passage의 렌즈](../../../examples/passage/scene.ts) → [렌더러 검사](../../../packages/rendering/src/scene/validate.ts) → [행렬](../../../packages/rendering/src/scene/camera.ts) | 미터, Y 위, 기본 전방 −Z. `lookAt`으로 위치·목표·상방을 회전으로 바꾸고 `near=0.04`와 세로 화각을 라디안으로 준다. | 현행 호스트 카메라에 직교 투영만 넣거나 46을 넘기면 거절한다. 46°를 0.802851… rad로 바꾸면 통과한다. 1°의 숫자 1을 그대로 넘겨도 검사에 통과해 약 57.30°가 된다. 범위 검사로는 단위를 복구할 수 없다. |
| [Spellimals](../../../examples/spellimals/view.ts)의 고정 보드 | 작품이 Three의 `OrthographicCamera`를 직접 만들고 화면 여백과 가용 크기에 따라 확대율과 경계를 맞춘다. | 소스에서 확인한 직교 사용처다. C2는 엔진 장면 어댑터를 시험했다. 이 보드의 브라우저나 Passage 호스트의 직교 지원은 검증하지 않았다. |

[장면 패키지](../../../packages/scene/package.json)의 진입점은 [scene.ts](../../../packages/scene/src/scene.ts)의 `mountScene`·`webglScene`이다. C2의 `createCamera`·`applyProjection`·`pixelScale`은 내부 계산을 확인하는 용도다. [렌더링 패키지](../../../packages/rendering/package.json)의 `@everlight/rendering/host`가 공개하는 `validateCamera`를 소스 경로에서 불렀다. 엔진 루트 내보내기는 로컬 빌드, 작품은 [Vite 설정](../../../examples/passage/vite.config.ts) 경유다.

## C3·C4 · 보행·탑승과 가림

- [입력](../../../examples/passage/input.ts)과 [플레이어](../../../examples/passage/main.ts)가 이동·회전·휠과 탑승을 받는다. [보행](../../../examples/passage/walk.ts)의 `orbit`은 시선과 희망 거리를 바꾸고 `tick`은 보행과 팔 길이·높이의 복귀를 진행한다. `follow`는 어깨에서 지면과 바위를 확인해 높이를 올리거나 거리를 당긴다.
- [인트로의 차량](../../../examples/passage/bike.ts)은 횡방향 경로·속도·기울기와 조사한 지면에서 차체와 두 장착점을 계산한다. 40~55초에 이 경로를 쓰며 45초에 전후 구도가 바뀐다. [조작 차량](../../../examples/passage/vehicle.ts)의 `travel`은 진행 시간을 제한하고 작은 단계로 나눈다. `chase`는 좌석 전환 중 도보 자세와 차체 구도를 혼합한다. 인트로를 재표본화하는 일과 주행 시뮬레이션을 되돌리는 일은 서로 다른 입력을 요구한다.
- **C3.** 같은 배우, 방향 0, 틱 진행 0회. 평지 8 m만 본 대조군의 눈높이는 9.629493 m였다. 먼저 `z > 2`에서 11 m인 지면을 보자 배우의 `lift`만 0에서 1.081895로 바뀌었다. 바로 평지를 보아도 16.77 m였다. 1/60초 진행 뒤 `lift`는 0.978939였다. 탑승 전 `chase`도 차체를 유지한 채 이 값을 바꿨다. 관찰 순서가 다음 화면에 영향을 준다.
- **C4.** 평지에서 6.6 m 구간을 33번 읽었다. `z=3.1`을 중심으로 폭 0.05 m, 높이 12 m인 능선을 넣어도 표본이 빗나가 평지와 같은 자세가 나왔다. 해당 깊이에서 목표와 눈 사이 선분은 9.391126 m다. 합성 지형에서 만든 반례다. 작품의 실제 지형에서 관통을 관찰한 결과로 쓰지 않는다.

## C5 · 기다리는 화면의 입력이 바뀐다

[제작 함수](../../../examples/passage/scene.ts)의 `lens`는 차체·배우·관절·이동량을 계산해 닫힌 변수에 남긴다. `cast.bike` 등은 실행할 때 그 변수를 읽는다. `drawAt`은 렌즈를 구한 후 `view.update` 완료를 기다리고 `view.render`를 부른다.

| 순서 | 화면 A · 45초 | 화면 B · 108초 |
| --- | --- | --- |
| 1 | 평지에서 장착점과 차체 `[−32, 8.780720, 149, −0.066129]`를 얻고 갱신 대기 | 아직 요청하지 않음 |
| 2 | 계속 대기 | 같은 `production()`에서 정차한 차체 `[3.05, 8.49, −1.45, 0.3]`로 바꿈 |
| 3 | 갱신을 풀면 제출 시각은 45초인데 입력 함수가 B의 차체를 반환 | 이미 종료 |
| 대조군 | 두 제작 인스턴스를 쓰면 1번의 차체 유지 | 같은 순서로 실행 |

지연을 제어하는 기록 뷰에서 재현했다. 현행 단일 플레이어는 앞 요청을 기다리며, 실기에서는 한 뷰씩 검사했다. 같은 배우를 두 제작 인스턴스가 공유하면 C3은 여전히 남는다. 02에서는 뷰별 리그 상태와 요청별 확정 입력을 나눴을 때의 수명·비용을 단순 직렬화와 비교해야 한다.

## C6 · 시간 차만으로 알 수 없는 탐색

[구간 선택](../../../examples/passage/sequence.ts)은 `start ≤ time`인 마지막 구간을 택한다. [제출](../../../examples/passage/scene.ts)은 최초·역행·0.3초 초과 진행 또는 인트로 구간 변경에서 `cut=true, delta=0`을 보낸다. [이력 정책](../../../packages/rendering/src/features/temporal/policy.ts)에 같은 범위·투영·배율과 명시적 의도를 넣어 대조했다.

| 이전 → 현재(초) | 호출자의 의도 | 작품의 cut | 정책의 cut |
| --- | --- | --- | --- |
| 107.983333… → 108 | 연속 | true | false |
| 108 → 108.1 | 탐색 | false | true |
| 108 → 108.1 | 연속 | false | false |
| 108 → 108.4 | 연속, 큰 시간 간격 | true | false |

두 번째와 세 번째의 작품 입력은 완전히 같다. 108초 한 곳의 예외로는 이 차이를 표현할 수 없다. [호스트](../../../packages/rendering/src/host/view.ts)는 제출의 컷과 월드·표면 변경을 이력 판정에 사용한다. 일반 정책을 별도로 호출한 값과 실제 `drawAt`이 전달한 값을 구별했다.

## 재현

```sh
node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-camera.probe.mjs
```

C2~C6 다섯 건 통과. C5·C6은 실제 작품 함수에 기록 뷰를 넘긴다. [실기 검산](analysis-browser.mjs)은 실제 뷰에 들어간 요청과 호출 전후의 제출·채택 수를 대조한다. 이력 버퍼의 모든 바이트나 디스플레이 주사 시점을 직접 읽지는 않았다.
