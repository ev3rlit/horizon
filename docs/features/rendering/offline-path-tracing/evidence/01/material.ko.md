# 01 · 표면을 다시 편집할 때와 광선이 표면을 읽을 때

[검사 코드](material.mjs) · [실행값](material.json) · [제안서 A~J](../../../offline-path-tracing.ko.md#acceptance) · [개발 계획](../../development.ko.md#reuse)

**가장 큰 차이는 표면점의 입력이다.** 이미 계산한 재질을 편집하고 평면의 한 점에서 읽을 수 있다. 같은 XY를 가진 두 면이 서로 다른 깊이에 있을 때는 추가 정보가 필요하다. 기존 메시를 움직이는 공개 함수도 있다. 다만 삼각형 내부의 홈을 보여 줄 정점은 호출자가 준비해야 한다.

저장소 루트에서 Node.js 22.16.0, `489a4c71`로 실행했다. 공개 패키지와 메모리에 만든 표면·평면만 사용한다. 첫 명령 묶음은 관찰한 거부까지 일치해야 성공한다. 지원 범위가 바뀌면 실패한 단언과 원본을 검토한다.

```sh
set -o pipefail
dir=docs/features/rendering/offline-path-tracing/evidence/01
node --import tsx "$dir/material.mjs" | cmp - "$dir/material.json"
node --import tsx --test packages/rendering/tests/procedural-domain-state.test.ts
```

재실행 값이 일치했고 [기존 정점·상태 시험](../../../../../../packages/rendering/tests/procedural-domain-state.test.ts) 6건도 통과했다. 이 검사에서 편집기는 공개 모델인 `createMaterialGraph`를 뜻한다. UI, GPU, 실제 광선 교차는 실행하지 않았다.

## B·H·J — 어느 원본을 보존해야 할까

[첫 검사](material.mjs#L29)는 `cells@1.random → pigment@1 → surface@1.color`를 연결한다. 앞의 두 호출을 `coating@1`으로 추출하고, 저장한 정의를 새 세션의 같은 함수 목록으로 연다. [그래프의 원본 해석](../../../../../../packages/rendering/src/features/material/graph.ts#L289)과 [materialSource.resolve](../../../../../../packages/rendering/src/features/material/source.ts#L294)의 경로를 대조했다.

- 추출 전과 후, 재개방, [createGraphEvaluator.sample](../../../../../../packages/rendering/src/features/material/graph-evaluation.ts#L134)의 4×4 격자 결과가 모두 같다. 4×4 cm 영역의 표본이다. `finish.grain.random`은 4번 단계, `finish.coat.value`와 `finish.coat` 출력은 같은 5번 단계를 가리킨다. `trace('finish')`로 `plate`의 색 채널까지 추적했다.
- 거칠기 2를 입력하면 `schema.invalid`와 `body.compose[1].options.roughness`가 나온다. 이 초안은 유효하지 않지만 직전 정상 계획은 유지된다. 실행기는 초안의 `valid`와 `lastGoodDigest`를 함께 확인해야 한다. 실행 계획이 남아 있다는 사실만으로 새 값의 적용을 판정할 수 없다.
- [defineMaterial](../../../../../../packages/rendering/src/features/material/define.ts#L17)이 만든 선언을 저장·복원해도 렌더 문서 해시는 같다. 그러나 [recordSurface](../../../../../../packages/rendering/src/features/material/operation.ts#L8)의 13개 단계 중 11개는 `material.expression@1`로 기록된다. 이 표면의 원본 계획은 그중 `rgb`, `colorMix`, `surface` 등을 구분해 CPU에서 실행했다. 표현식 수만으로 CPU 지원 여부를 판단하면 이 경우를 놓친다. 장면 재개방 시에도 함수·정의 판과 호출 경로를 복원할 수 있는지 별도로 시험해야 한다.

## B·G·I — 평면의 표본과 공간상의 적중점

[두 번째 검사](material.mjs#L88)는 `roughness = clamp((z + 1) / 2)`로 둔다. [공간 필드 평가](../../../../../../packages/rendering/src/features/field/evaluate.ts#L70)는 세 좌표를 받는다. [sampleMaterial](../../../../../../packages/rendering/src/features/material/planning.ts#L164)은 XY와 표본 폭을 받고 [내부 CPU 평가](../../../../../../packages/rendering/src/features/material/sample.ts#L343)는 위치를 `[x,y,0]`으로 만든다. 아래는 XY가 원점인 세 표면점에서 0.5 mm 폭으로 비교한 결과다.

| 월드 z 좌표(m) | 식의 기대값 | 같은 재질에 XY만 전달 | 제작 시 point.warp로 z 이동을 명시 |
| ---: | ---: | ---: | ---: |
| −0.5 | 0.25 | 0.5 | 0.25 |
| 0 | 0.5 | 0.5 | 0.5 |
| 0.5 | 0.75 | 0.5 | 0.75 |

마지막 열은 매 위치마다 이동값을 넣은 표면을 재구성한 양성 대조다. 이 실험은 자유로운 적중점·인스턴스 변환·법선·UV·필터 폭의 일괄 전달까지 입증하지 않는다.

| 거칠기 입력 | 한 점과 [격자 베이크](../../../../../../packages/rendering/src/features/material/bake.ts#L61)에서 관찰한 결과 | 02 결정에 필요한 차이 |
| --- | --- | --- |
| `field.input('survey.front')`에 0.35 주입 | 0.35와 약 0.349999999 | 위치에 무관한 스칼라는 직접 평가 가능 |
| `field.slot('survey.front')`에 같은 이름의 스칼라 공급 | 양쪽 모두 `render.material.unsupported`, 경로 `field` | [공간 슬롯](../../../../../../packages/rendering/src/features/material/field.ts#L282)은 위치를 받아야 한다. 스칼라 사전만으로 공급할 수 없다. |
| `mask.curvature(0.02)` | 양쪽 모두 같은 오류·경로 | [화면상 위치와 법선의 미분](../../../../../../packages/rendering/src/features/material/shaders/field.ts#L234)을 쓴다. 변위 전 메시 속성으로 대체하려면 마모 위치와 오차를 검산해야 한다. |

현재 [CPU 거부 지점](../../../../../../packages/rendering/src/features/material/sample.ts#L320)은 마지막 두 원인을 같은 경로로 보고한다. [실행값](material.json)의 `rejected[].record`에는 서로 다른 식과 의존성이 남는다. 02에서는 이 정보와 원본 호출 경로를 연결해 누락된 공급자와 평가 불가 연산을 언제 진단할지 결정해야 한다.

## C·A — 중심이 4 mm 파인 평면

[세 번째 검사](material.mjs#L132)는 한 변 1 m의 정사각형에 `wear = clamp(1 − 4(x² + y²))`를 적용했다. [surface.displace](../../../../../../packages/rendering/src/features/material/surface.ts#L414)의 중심 높이 `heightM − depth/2`는 −0.004 m였다. 생성된 모듈은 `material.surface`만 채웠다. [material.offset](../../../../../../packages/rendering/src/features/material/contract.ts#L192)의 기본 이동은 0이며 [렌더 단계의 displacement](../../../../../../packages/rendering/src/features/geometry/draw.ts#L24)는 공급한 이동량을 제한한다.

[materialMeshAttributes](../../../../../../packages/rendering/src/features/material/geometry.ts#L32)로 변위 전 경계를 확인하고, 각 정점에서 얻은 `relief`와 공통 `depth`를 [displaceMaterialMesh](../../../../../../packages/rendering/src/features/material/geometry.ts#L282)에 명시적으로 넘겼다. 두 면에서 공통 변은 정사각형 대각선이다.

| 입력 기하 | 삼각형 수 전후 | 변위 후 중심 z(m) |
| --- | --- | ---: |
| 모서리 네 점 | 2 → 2 | 0 |
| 중심 정점 하나를 먼저 추가 | 4 → 4 | −0.00400000019 |

원래 메시의 위치 배열은 유지됐다. 두 삼각형만 있으면 대각선 양 끝의 높이가 모두 0이므로 선형 보간한 중앙도 0이다. 수동으로 정점을 추가하면 홈이 생긴다. 이는 기존 정점 이동의 검산이다. 적응 분할·반사 전용 면·경계 틈과 그림자 시험은 P2에서 확인해야 한다.

**02에서 결정할 질문** · 원본 계획을 다시 열 때 어떤 버전과 의존성을 식별값에 넣을까. 마모와 스캔에 각각 어떤 좌표·폭을 공급하고, 어느 오차까지 베이크를 허용할까. 분할 전에 어느 속성을 고정하고, 분할 뒤 래스터와 CPU가 같은 교차면을 읽도록 어느 단계에서 변위를 한 번 적용할까. 비용 측정은 그래프 해석·격자 계산·정점 속성 추출·분할·가속 구조 준비와 적중점당 평가를 나눠야 한다.
