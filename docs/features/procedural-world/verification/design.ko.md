# 02 설계 검증 · 기존 엔진으로 어디까지 연결되는가

2026-12-28 · `main@5123b631fc897809082cde9aa5f7af32451a2534` · macOS 26.2 · Node.js 24.18.0 · [검사 소스](design.probe.mts) · [실행 결과](design-observed.json) · [01 반례](reproduction.ko.md)

01의 비교 6건을 다시 실행해 저장된 결과와 일치함을 확인했다. 아래는 설계 선택에 영향을 주는 추가 CPU 검사 5개다. 실행한 범위는 기존 엔진과 TALUS 원본이다. 아직 월드 로더, 주행 모델, 새 장면이나 장치상의 프레임을 시험한 결과는 없다.

## 설계를 바꾼 다섯 가지 관측

| 기존 경로 | 고정 입력과 관측 | 설계에 반영할 경계 |
| --- | --- | --- |
| [Execution](../../../../packages/engine/src/execution/types.ts) | 120Hz로 12,000,000µs까지 한 번에 요청한 때와 7개 불규칙 구간으로 나눈 때 모두 1,440개 마감 시각이 일치했다. 첫 세 시각은 8,333 / 16,667 / 25,000µs. 잘못된 시도와 중복 완료는 `execution.staleCompletion`, 정상 게시 1회, 폐기 1회였다. | 스케줄러의 반올림된 시각과 차량 적분의 고정 간격 1/120초를 구분한다. 승인된 대기표를 써도 입력 판과 장치 세대는 별도 확인해야 한다. |
| [GroundWindow](../../../../packages/rendering/src/features/terrain/window.ts) | 4m 간격 2,049² 렌더 바탕과 **같은** 격자에서 65²를 떼어 0.125m 간격 241² 상세 격자의 잔차를 계산했다. (−0.001, 1024.123)은 (−0.125, 1024)에 정렬됐다. 보호 반경 13m 안 33,949점에서 복원 오차 0m, 14m는 `render.groundWindow`다. | 광역 바탕은 Raster로 유지한다. 작은 Field로 잔차를 계산해도 바탕과 원점·간격·표본이 일치해야 한다. 이 시험은 이진수로 정확히 표현되는 평면과 +0.0625m 변위다. 일반 지형의 삼각형 오차, GPU 정밀도, 화면 게시를 입증하지 않는다. |
| [Geometry](../../../../packages/engine/src/geometry/index.ts#L237-L280) | 같은 XZ에서 높이 4m와 0m인 두 면을 각각 질의했다. 같은 위상의 면을 0.25m 올리자 기존 앵커가 4.25m를 따랐다. 위상을 바꾸면 `geometry.topology`로 거부됐다. | 층 후보 선택과 범위 제한은 상위 질의에 둔다. 선택된 면 안의 대응과 추적은 `geometry.raycast/anchor/follow`를 쓴다. 서로 다른 층의 충돌을 자동 해결했다고 볼 수 없다. |
| [배치 판정](../../../../packages/engine/src/modeling/distribution.ts#L78-L139) | 0.75m 간격의 4개 후보 중 첫 후보를 금지하고 최소 간격 1m, 예산 1개를 적용했다. 정순·역순 모두 금지, 당선, 간격 탈락, 예산 탈락 순이다. 필수 영역 하나를 빼면 `model.incomplete`다. | 대상 영역 명단을 카메라와 분리한다. 금지된 후보는 주변의 적합한 후보를 억누르지 않는다. 이 실험은 01의 ‘명단 자체를 축소한 경우’와 조건이 다르다. |
| [TALUS 모델](../../../../examples/procedural-modeling/pickup/talus/runninggear.json#L20-L137)과 [projectElement](../../../../packages/engine/src/modeling/project-output.ts#L34-L51) | 두 적재함 길이 × 두 정밀도 × 네 위치 모두 `axle_dark` 하나에 출처 키 59개가 들어 있다. 생성식 끝 번호 2·9·12의 삼각형 수는 상세 224·672·312, 미리보기 112·672·24다. | 같은 마감 아래의 축·회전판에 붙은 표식·캘리퍼 쪽 고정부가 다른 운동을 한다. 소스에 묶인 운동 역할 표로 분리하고 삼각형 순번으로 영속 선택하지 않는다. |

바탕 전체를 엔진의 단일 `FieldPlan`으로 변환하면 표본 한도 65,536을 넘는다. [렌더 바인딩](../../../../packages/rendering/src/integration/binding.ts#L25-L90)의 입력은 수치·수치열 또는 `FieldPlan`이다. 검사에서는 [공개 groundDocument](../../../../packages/rendering/src/features/terrain/index.ts#L244-L270)를 만들고 렌더 호스트가 쓰는 **내부** 격자 검사를 호출했다. 실제 연결에는 [fieldHost](../../../../packages/rendering/src/features/field/host.ts#L39-L79)와 같은 프레임에 고정된 래스터 두 장을 사용한다. 내부 검사를 샘플 전용 API로 가져가지 않는다.

## 재현

저장소 루트에서 의존성을 설치한 상태로 zsh에서 실행한다. `cmp`는 각 JSON 파일과의 바이트 일치를 확인한다. 02 검사도 두 번 실행해 같은 결과를 얻었다.

```sh
set -e
v=docs/features/procedural-world/verification
out=$(mktemp -d)
node --import tsx "$v/probe.mts" > "$out/01.json"
cmp "$v/observed.json" "$out/01.json"
node --import tsx "$v/design.probe.mts" > "$out/02.json"
cmp "$v/design-observed.json" "$out/02.json"

node --import tsx --test --test-concurrency=2 \
  tests/{execution-clock,operation-execution,camera}.test.ts \
  tests/operation-{curve,surface,domains}.test.ts tests/modeling-distribution.test.ts \
  tests/model-project-{plan,source,budgets,document,operation,output}.test.ts \
  tests/composition-streaming{,-contacts,-route}.test.ts \
  packages/rendering/tests/{terrain,terrain-window,scatter,ground-masks,virtual-world,virtual-host,cloud,atmosphere,execution-work,geometry}.test.ts \
  examples/procedural-modeling/pickup/project-cache.test.ts
```

기존 27개 파일의 **193건 통과**, 실패·취소·건너뜀 각 0건. 이 수에는 01에서 실행했던 시험이 포함된다. 두 설계 검사 파일은 별도다. 저장소 `tsconfig.json`을 상속한 임시 설정으로 두 `.mts` 파일과 의존 소스를 `noEmit` 검사했다. 렌더링 시험에는 기록 장치가 포함된다. 실기 속도나 실제 관찰자 판정을 대신하지 않는다.

## 실행 경계의 추가 회귀

주행 상태와 화면을 연결할 때 [Execution 월드](../../../../packages/engine/src/worlds/execution.ts)와 [렌더 통합](../../../../packages/rendering/src/integration/index.ts)을 함께 쓰기로 했다. 서로 다른 파일 5개를 아래와 같이 추가 실행했다.

```sh
node --import tsx --test --test-concurrency=2 tests/multi-world-execution{,-inputs,-restore,-scheduler}.test.ts packages/rendering/tests/integration.test.ts
```

34건 통과, 실패·취소·건너뜀 0건이다. 위 193건과 합하면 **기존 시험 32개 파일, 227건 통과**다. 생산자와 표시의 서로 다른 시계, 같은 요청의 재개, 저장·복원, 같은 판의 여러 소비자와 잘못된 입력을 검사한다. 새 장면을 통한 동시 게시 시험은 03의 대상이다.

## 선언과 수치 대조

[기준 선언](red-mesa.world.json)과 [독립 검사](contract.check.mts)로 고정된 입력의 연결과 수치를 확인한다. 이 검사는 11개 노드의 참조와 입출력, 잘못된 연결 4건, 모델 파일 요약, 곡선·배치·저속 조향의 기대값을 검사한다. 완전한 월드 스키마 검사나 지형·차량 생성은 수행하지 않는다.

```sh
v=docs/features/procedural-world/verification
out=$(mktemp)
node --import tsx "$v/contract.check.mts" > "$out" && cmp "$v/contract-expected.json" "$out"
```

[결과](contract-expected.json)에서 노선 길이는 기존 `curve.length`와 별도로 1,024개 현을 더한 값으로 대조했다. 세 경우의 차이는 모두 0.03mm 이내다. 고개의 보호 시야와 건물 외곽을 비교해 최초 부지의 간섭을 발견하고 +X 40m 이동 후 다시 측정했다. `flat`은 지정한 수식으로 구한 기대값이다. 03의 주행 솔버는 이 파일을 읽어 상태를 결정할 수 없다. 세 `.mts` 모두 같은 설정으로 타입 검사를 통과했다.

### 12초 입력의 독립 기대값

[명령 9개](drive-input.json)는 `seq`와 적용 틱이 고정된 입력이다. [검사](contract.check.mts)는 시각과 조향·기어·페달을 먼저 검증한 뒤 축거 3.4m, 평지·무슬립 조건에서 곡률 반경 120m, 원호 하나당 거리 13.5m를 사용한다. 우측 이동은 `2 × 120 × (1 − cos(13.5/120))`이다. 반대 방향의 두 원호가 이를 상쇄한다. 직진과 네 원호의 전방 성분, 1초 등감속과 이후 1초 등속을 더하면 전진 172.386165810m와 종료 속도 12m/s를 얻는다. 이는 [P0 평지 시험](../acceptance.ko.md)의 독립 기댓값이다. 고개·경사·자갈에 대한 실제 차량 응답은 아직 측정하지 않았다.
