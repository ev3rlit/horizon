# 선언형 절차적 머티리얼 · 01 Ultra 전체 시스템 분석

**카탈로그 확장** · 구현 이후의 878개 개별 재질과 추가 재료군 조사는 [후속 01 Ultra 분석](catalog/analysis.ko.md)에 정리했다.

2026-12-27 · [제안서 원문](proposal.ko.md) · [MapSynth 분석](mapsynth.ko.md) · [재현 코드](verification/analysis.probe.mts) · [검증 기록](#checks)

**기존 엔진에서 함수 호출을 저장하고, 콘크리트 두 층을 합성하고, 강우량에 따라 재질을 바꾸는 경로까지 연결됐다.** 기존 `rendering.source`와 `composition.library`가 제작 원본을 맡고, `Surface`를 반환하는 함수가 재질을 만들며, `defineMaterial`과 렌더 그래프가 실행을 맡을 수 있다. 지금 가장 큰 공백은 원본의 기공 하나를 선택했을 때 그 기공이 만든 **색·높이·거칠기의 출처를 함께 찾고, 같은 의미로 직접 그리거나 굽고, 품질 차이를 설명하는 기능**이다.

이번 분석은 [개발 모드 01](../../../rules/development-mode/README.md) 범위다. 실제 실행한 사례, 소스에서 확인한 경로, 02에서 판단할 대안을 구분했다. 아래의 `wall@1`은 분석용으로 등록한 함수다. 제품에 새 API나 머티리얼을 설치하지 않았다.

| 궁금한 점 | 근거와 반례 |
| --- | --- |
| 기존 함수로 어떻게 선언하고 다시 조합하는가? | [공통 함수 합성](analysis-composition.ko.md) · 등록부, 부분 적용, 질의, 컨텍스트, MapSynth 집계 |
| 저장하면 어디가 달라지는가? | [재질과 표면](analysis-material.ko.md) · 콘크리트 대조군, 중복 생성, 높이·경사·분산, 색 공간 |
| 언제 굽고 다시 생성하는가? | [실행과 베이킹](analysis-execution.ko.md) · 두 장치 프로필, 경계 기울기, 분기 편집의 전송 누락 |
| 클릭한 면에서 편집 원본과 배포 파일까지 이어지는가? | [제작과 배포](analysis-authoring.ko.md) · 표면 주소와 역할, CLI·편집기, GLB 손실과 거절 |

## 1. 기존 함수만 연결한 콘크리트 실험

[원문 46장](proposal.ko.md#46-콘크리트-재질-전체-선언-예시)의 API는 목표 사용법이다. 현행 함수를 써서 실제로 읽힌 원본은 아래와 같다. 방과 재질이 각각 독립된 호출이므로 같은 조명 아래 재질 입력만 바꿀 수 있다.

```json
{
  "kind": "rendering.source",
  "version": 1,
  "id": "study",
  "program": {
    "version": 1,
    "compose": [
      { "use": "room@1", "options": {} },
      { "use": "wall@1", "options": { "seed": 7, "gain": 0.9, "top": 27 } }
    ]
  }
}
```

1. **호출을 읽는다.** 공통 [`defineFeature`](../../../packages/engine/src/composition/dsl.ts#L70-L82)와 [`library`](../../../packages/engine/src/composition/library.ts#L160-L256)에 방과 벽을 등록했다. [`expandSource`](../../../packages/rendering/src/ir/source.ts#L105-L155)는 호출을 검사하고 전개해 `document`와 `origins`를 분리한다. `concrete`의 출처는 `program.compose[1].options`다. `gain=1.2`는 그 아래 `gain`에서 거절됐다. 이 범위는 실험의 스키마가 정했다.
2. **표면을 합성한다.** [`study`](verification/analysis.probe.mts#L42-L57)는 기존 `concrete`의 색과 거칠기를 바꾼 뒤, 낮은 부분을 골라 다른 시드의 콘크리트를 덮고 마지막에 비를 적용한다. 결과는 매번 다시 `Surface`다. 마지막에만 [`defineMaterial`](../../../packages/rendering/src/features/material/define.ts#L15-L39)로 프로그램을 만들어 [기존 방](../../../examples/rendering/materials/studio.ts)의 피처들과 합친다.
3. **계획을 만든다.** [`compileSource`](../../../packages/rendering/src/ir/source.ts#L192-L222)로 장치별 계획을 확인하고 전개한 문서를 뷰에 전달했다. 기존 근접 시점에서 가로세로 1.15 m인 수평면과 빈 텍스처 목록을 주고 128 × 128 출력으로 명령을 기록했다. 이 조건은 선언과 제출을 확인하기 위한 것이다.
4. **값을 갱신한다.** [컨텍스트와 호스트를 연결한 시험](verification/analysis.probe.mts#L310-L365)에서 `rain`의 확정값을 `weather.rain`으로 읽었다. 두 프로필에서 각각 0 → 0.5 → 1이 명령의 유니폼에 들어갔고, 뷰를 연 뒤 파이프라인 추가 생성은 0건이었다. 반면 `gain`은 셰이더에 들어가는 상수여서 0.9 → 0.7 편집 시 모듈 ID가 바뀌었다.

**편집 원본을 고르는 근거.** 공통 등록부에 깊은 표면 그래프를 그대로 반환하면 이 시편에서 `declaration.limit`에 걸렸다. 등록 함수 안에서 완성된 `Material`로 변환하면 통과했다. 호출 내부까지 편집하려면 중간 표현을 별도로 볼 수 있어야 한다. 같은 층을 두 번 읽는 시편을 중첩 JSON으로 저장하자 1,144,820 B가 됐고 왕복 후 셰이더의 층 합성문이 1개에서 2개로 늘었다. 참조표 24,729 B와 호출 원본 176 B에서는 각각 원래 프로그램을 복원했다. 두 방식이 포함하는 정보와 필요한 외부 코드는 다르다. [시편별 크기와 원인](analysis-material.ko.md#2-같은-선언의-네-가지-저장-크기)

## 2. 같은 이름을 가진 연산의 실제 의미

[원문 5~13장](proposal.ko.md#5-핵심-추상화-field)과 [55장](proposal.ko.md#55-기존-everlight-시스템과의-통합)의 재사용 여부는 값의 종류, 좌표와 단위, 표본 폭, 미분, 실패 동작을 기준으로 살폈다.

| 목적 | 이미 있는 선언과 실행 | 재질에서 쓸 수 있는 범위 |
| --- | --- | --- |
| 후보·측정값 계산 | [`operation.math`](../../../packages/engine/src/operation/math.ts), [`collection`](../../../packages/engine/src/operation/collection.ts), `lambda/partial/invoke` | 후보 매개변수와 재료별 통계를 계산한다. `operation.field('x')`는 행의 열을 읽는다. 화면의 미분과 필터 폭이 없다. |
| 단위가 있는 지면과 부피 | [`everlight-engine/field`](../../../packages/engine/src/field/index.ts), [`field.scalar/vector/gradient/advect/signedDistance`](../../../packages/engine/src/field/volume.ts#L351-L418) | XZ 격자의 수분, 미터 단위 볼륨, 거리와 기울기의 CPU 대조값에 쓴다. 반지름 1인 구에서 중심과 중심으로부터 1, 2만큼 떨어진 점의 부호 거리는 차례로 −1, 0, 1이었다. |
| CPU와 셰이더가 읽는 공간 함수 | [`fields`](../../../packages/rendering/src/features/field/fields.ts#L137-L190) → [`lowerField`](../../../packages/rendering/src/features/field/node.ts#L118-L166) → [`FieldRecord`](../../../packages/rendering/src/ir/field-record.ts) | 1~4성분, 위치 변환과 선행 단계 번호가 명시된다. `x+x`를 JSON으로 다시 읽어도 `coordinate` 한 번과 같은 결과를 두 번 참조하는 `add` 한 번으로 변환됐다. x=0.25의 CPU 결과는 0.5다. 공통 부분식과 위치를 함께 추적하는 선례다. |
| 렌더링 표면과 광학 | [`point/field/mask`](../../../packages/rendering/src/features/material/index.ts) → [`color/slope/surface/layer`](../../../packages/rendering/src/features/material/surface.ts) → [`Matter`](../../../packages/rendering/src/features/material/shaders/matter.ts) | 픽셀 폭, 경사, 필터에서 사라진 미세 경사의 분산, 층 순서를 보존한다. [노드](../../../packages/rendering/src/features/material/node.ts#L6-L30)에 WGSL 식이 들어간다. 현재 `defineMaterial`이 만든 모듈에는 CPU용 필드 프로그램이 없다. |
| 표면 배치와 조립 | [`render.compose/override/remove`](../../../packages/rendering/src/ir/compose.ts#L33-L107), [`modelWorld`](../../../packages/rendering/src/scene/model.ts#L29-L71) | 피처와 프로그램을 ID로 배치·교체한다. `surface.layers`는 한 프로그램 안에서 표면을 순서대로 합친다. 두 층을 같은 ID로 등록하면 합성된다는 가정은 성립하지 않는다. |

**산술도 바로 치환할 수 없는 예가 있다.** [나눗셈 실험](verification/analysis.probe.mts#L395)에서 `1/0`은 일반 Operation 실행 시 `operation.failed`, [공간 필드 CPU](../../../packages/rendering/src/features/field/operators.ts#L257)는 `Infinity`였다. `1/10⁻⁸`은 양쪽 모두 10⁸이다. [재질 WGSL](../../../packages/rendering/src/features/material/shaders/field.ts#L38-L49)은 분모 절댓값의 하한이 10⁻⁶이라 식으로 계산하면 두 경우 모두 10⁶이다. 마지막 값은 셰이더 소스 해석이다. 연산을 통합할 때는 0 부근의 처리와 미분 결과가 같은지 확인해야 한다.

**노이즈 역시 기본값부터 다르다.** [공간 `fields.fbm`](../../../packages/rendering/src/features/field/fields.ts#L68-L134)은 기본 지면·gradient·6옥타브·주파수 배율 2이며 옥타브별 회전을 바꾼다. [재질 `field.fbm`](../../../packages/rendering/src/features/material/field.ts#L34-L109)은 기본 월드·simplex·5옥타브·2.03이고 [픽셀에 안 보이는 대역](../../../packages/rendering/src/features/material/shaders/noise.ts#L139-L171)을 분산에 더한다. 시드만 같게 두고 CPU와 GPU의 픽셀 차이를 오차로 세면 서로 다른 함수를 비교하게 된다. [독립 CPU 구현](../../../packages/rendering/tests/material-reference.ts)과 [기존 GPU 대조 시험](../../../packages/rendering/tests/gpu/material.test.ts#L14-L59)은 같은 생성기·격자·배율을 맞춘 비교의 선례다.

## 3. 제안서 전체에서 재사용할 경로

[51장의 작업 영역](proposal.ko.md#51-개발-로드맵) 기준이다. [17장의 채널 우선순위](proposal.ko.md#17-pbr-material-contract)는 별도 축이다. 예컨대 이방성은 기존 셰이딩에 들어 있고, 다양한 물리 재질을 검증하는 과제는 P4에 남아 있다.

| 영역 | 현재 사용할 수 있는 경로 | 기존 합성으로 풀리지 않은 사례 |
| --- | --- | --- |
| P0 수학·무늬·공간 | `point.world/object/uv/stretch/warp`, `cells/tiles/stripes/waves`, `line/smoothMinimum/curve`. [모델링 거리장](../../../packages/engine/src/modeling/volume.ts)과 [보장 수준 시험](../../../tests/modeling-distance-volume.test.ts#L26-L77) | 구의 정확한 거리와 달리 CSG 결합·비균일 확대는 `signOnly`가 될 수 있다. [`distanceToZero`](../../../packages/rendering/src/features/material/shaders/field.ts#L97-L112)는 절댓값 기반 1차 근사다. 안팎 판별과 일정한 mm 폭 베벨에는 서로 다른 보장이 필요하다. |
| P0 컴파일·채널 출력 | [`sourceField`](../../../packages/rendering/src/features/field/source.ts), `declareField`, `defineMaterial`, [지형의 중간 `Matter` 평가](../../../packages/rendering/src/features/terrain/projected.ts), 이미지 패스와 읽기 | 위치별 값과 경사·분산을 함께 보존한 다중 채널 굽기가 비어 있다. `bakeField`의 지면 출력을 물체 공간에 그대로 쓸 수 없다. 높이로 실제 형상을 움직이는 경로와 법선만 바꾸는 효과를 구별해야 한다. |
| P1 제작·자산·관측 | [`createSourceEditor`](../../../packages/rendering/src/ir/source.ts#L220-L262)와 [최신 편집 게시 시험](../../../packages/rendering/tests/source.test.ts#L136-L179), [선택과 편집](analysis-authoring.ko.md), [`frameEvidence`](../../../packages/rendering/src/integration/evidence.ts#L34-L68) | `origins`는 호출 옵션까지, 제출 기록은 피처와 패스까지다. 기공 반경을 선택해 그 계산과 영향 채널·품질·비용을 한꺼번에 추적할 주소는 없다. 자산 판본과 실행 장치 세대를 분리해야 한다. |
| P1 참조와 평가 | [입력 식별값](verification/inputs.sha256), [측정 행](verification/result.csv), [기존 질의 집계](analysis-composition.ko.md#mapsynth-결과를-기존-질의로-검산), [렌더러 판독](analysis-execution.ko.md#캐시와-측정의-경계) | 참조와 시편을 같은 조건에서 측정하는 평가기, 기공·균열 통계, 축 오류 검출과 사람 평가에 의한 점수 보정이 필요하다. |
| P2 필터와 배치 | [`blurRaster/skyRaster`](../../../packages/rendering/src/features/terrain/flow.ts#L183-L220), [`scatter`](../../../packages/rendering/src/features/scatter.ts#L129-L201)의 `jitteredGrid → collection.map → keyedRandom` 및 주변 후보 비교 | 단일 지면 높이의 흐림과 지면 인스턴스 배치는 각각 재사용할 수 있다. 경사를 따라 표본 위치가 바뀌는 흐림, 타일 너머 연결 성분, 임의 모양의 순서 있는 퇴적에는 다른 접근 범위가 필요하다. |
| P2 역탐색과 AI | 등록부 스키마와 검색, `collection`의 후보·측정 행, [`metrics`](../../../packages/engine/src/metrics/query.ts), [기존 탐색 결과](verification/replay.ko.md#fit) | [기존 최소제곱 해법](../../../packages/engine/src/solver/index.ts#L146-L185)은 [공간 제약의 잔차](../../../packages/engine/src/constraints/index.ts#L12-L47)를 사용한다. dB·색 분포·GPU 비용과 함수 구조 교체를 직접 처리하는 목적함수는 확인되지 않았다. |
| P3 동적·분할 실행 | [`linkRendering/publish/pin`](../../../packages/rendering/src/integration/binding.ts), [갱신 주기와 부분 전송](analysis-execution.ko.md), [텍스처 예산 계산](../../../packages/engine/src/texture-budget.ts) | `once`로 구운 수분은 입력이 바뀌어도 유지됐다. 같은 버전의 두 편집 분기 사이에서 전송 누락도 재현됐다. 페이지 선택·퇴거·저해상도 대체와 여러 채널의 동시 교체는 별도 검증이 필요하다. |
| P4 물리·광학 | [침식과 퇴적](../../../packages/rendering/src/features/terrain/erosion.ts), [지면 마스크](../../../packages/rendering/src/features/ground-masks.ts), [눌림과 회복](../../../packages/terrain-deformation/src/field.ts), [코트·이방성·표면하 산란·얇은 면](../../../packages/rendering/src/features/material/surface.ts#L201-L232) | 지면 배수장의 습윤 가능성과 실제 수분량은 다르다. `surface.wet`은 현재 값에 반응한다. 흡수·건조 이력, 임의 곡면에서의 확산과 다중 광학층의 독립 응답은 추가 설계가 필요하다. |

**확장 경계.** [`defineFieldOperator`](../../../packages/rendering/src/features/field/index.ts#L16-L26)는 CPU 실행과 셰이더 출력을 등록한다. [`sourceField`의 읽기 경로](../../../packages/rendering/src/features/field/source.ts#L38-L72)는 알려진 생성자로 다시 검증하고 미등록 어휘를 거절한다. 등록한 함수가 파일·편집기·다른 장치에 자동 배포되지는 않는다. 제작자가 같은 공개 수단으로 만든 함수가 다시 열리고 편집되는지 확인할 필요가 있다. [엔진과 예제의 경계](../../records/history.ko.md#엔진과-예제의-경계)에 따라 완성 재질은 예제에, 여러 재질에 공통인 연산과 검증은 엔진에 두는 방향이 맞는다.

## 4. MapSynth 실험으로 좁힌 첫 품질 검증

[MapSynth의 120개 프리셋](mapsynth.ko.md)은 네 종류의 생성 방식과 공통 마감을 공유한다. 3차원 물체 표면을 계산하는 `solid::look`과 원래 돌의 윤곽을 보존하는 `trace`도 서로 다른 작업이다. Everlight에서 같은 종류의 표면을 새로 만드는 능력을 평가하려면 **함수 선택, 수치 보정, 원본 배치 복원**의 결과를 구분해야 한다.

| 기존 실험에서 얻은 증거 | Everlight의 확인 방법과 남은 질문 |
| --- | --- |
| 콘크리트 보정에 쓰지 않은 시드 8~11의 평균 색상 거리는 82.43465 → 5.99175로 줄었다. 평균 기울기 거리는 양쪽 6.4884 dB였다. [기존 Operation으로 재집계](analysis-composition.ko.md#mapsynth-결과를-기존-질의로-검산) | A는 원래 `concrete`, B는 생성 규칙을 고정한 색·거칠기 보정, C는 박리·노출 골재·오염 경로까지 바꾼 후보로 비교한다. B에 비해 C에서 기공 크기·면적·깊이와 방향별 반사가 개선됐는지 본다. 이번 실행의 L·W는 합성 시험용이다. |
| [법선 Y 반전](mapsynth.ko.md#콘크리트-한-장에서-확인한-차이)은 색과 기울기 통계를 통과했지만 조명 아래 선형 RGB 평균 절대 오차는 0.033102였다. | 좌표계와 접선 부호를 먼저 확인한다. 높이 미분의 방향, 독립 노멀, 정면·사광의 응답을 본다. 음영 차폐를 껐을 때 바탕색 원본이 달라지면 오염과 차폐를 분리해 추적한다. |
| 진흙의 물리 폭을 2 m에서 1.3 m로 바꾸자 기울기 거리가 8.68 → 9.32 dB로 달라졌다. [기본 네 종 비교](mapsynth.ko.md#네-가지-기본-재질-재현) | Concrete Wall 005는 1.15 m를 고정한다. 1,024²의 텍셀 간격은 약 1.123 mm다. 0.4 mm 균열은 한 텍셀보다 좁다. 한 장의 1K 사진에서 그 폭이나 0.05 mm 기공의 실제 깊이를 확정할 수 없다. [보존한 입력](verification/inputs.sha256)에 이 콘크리트의 변위 맵도 없다. |
| [암벽은 대역 거리가 줄고 결은 악화됐다. 모래는 후보군에 따라 선택이 달라졌다.](verification/replay.ko.md#fit) | 후보 함수와 제외 사유, 고정한 변수, 탐색에 쓴 시드·평가 횟수, 각 지표의 전후 값을 남긴다. 구조를 고른 뒤 수치를 조정하는 경우와 그 반대의 경우를 같은 비용으로 비교한다. |

**점수의 근거.** [40장의 일곱 항목](proposal.ko.md#40-material-similarity-score) 중 색 분포·주파수·법선·거칠기의 일부만 기존 자료로 진단할 수 있다. 평균색 하나는 분포 전체를 나타내지 않는다. 구조·패턴과 지각적 유사도·다중 조명 일관성도 별도로 측정해야 한다. 동일 배치의 회귀에는 픽셀 오차를, 배치가 달라지는 시드에는 물리 크기를 맞춘 패치와 분포를 비교하는 방법이 적합하다. 현재 거리값을 EMSS로 환산할 근거는 없다. 예시 91.2점, 종합 90점·항목별 80점과 블라인드 평가는 검증할 목표로 남는다.

**비교 단위.** [41장](proposal.ko.md#41-multi-condition-rendering-benchmark)의 조건을 모두 교차하면 재질당 해상도 5 × 조명 3 × 거리 4 × 형상 4 × 각도 3 × 시드 5 × 실행 경로 3으로 최소 10,800조합이다. 두 API와 후보 교체, 반복 측정은 별도다. 기울기 부호·스케일·타일 이음·재현성에 실패한 후보를 일찍 가려내면 본 비교가 줄어든다. 전체 조합과 대표 조합 중 어디까지 요구할지는 02에서 정할 문제다. 동일 스캔의 새 시드는 [미사용 재질 시험](proposal.ko.md#45-benchmark-dataset-분리)을 대신할 수 없다. 개발·보정용 자료와 미사용 스캔, 회귀·극한 조건을 분리하고 참조 원본 없이 재생되는지도 별도로 확인한다.

### 다른 재질에서 같은 함수를 다시 쓸 수 있는가

[52장의 열 종류](proposal.ko.md#52-초기-벤치마크-대상)를 생성 원리에 따라 비교했다. 아래 후보는 표현력 확인에 쓸 조합이다. 각 재질을 참조 품질로 재현한 결과는 아직 없다.

| 대상 | 먼저 다시 쓸 함수 | 차이를 드러내는 관찰 |
| --- | --- | --- |
| 콘크리트 · 벽돌 | [기공·균열](../../../examples/rendering/materials/concrete.ts), `field.tiles`의 행 이동과 줄눈 거리, `layer` | 크기만 바꿀 때 실제 줄눈 폭과 기공 위치가 의도한 대로 유지되는가 |
| 대리석 · 목재 | [`point.warp/stretch`](../../../packages/rendering/src/features/material/point.ts), `waves/stripes`, 물체 좌표와 거리 | 절단면의 맥과 나이테가 내부까지 이어지는가. 옹이나 파단을 넣어도 기준틀이 보존되는가 |
| 모래 · 암석 | [바람 방향과 파문](../../../examples/rendering/materials/sand.ts), [층리와 균열](../../../examples/rendering/materials/rock.ts), 지면의 침식 연산 | 방향을 돌리면 결도 도는가. 교차하는 절리의 종료 순서가 필요할 때 점별 마스크로 충분한가 |
| 브러시드 메탈 · 녹슨 금속 | [`steel → rust → metal`](../../../examples/rendering/materials/metal.ts), `shading.anisotropic`, 아래층을 읽는 마스크 | 홈과 반사가 같은 축을 따르는가. 산화 면적이 늘 때 금속성·거칠기·패임이 함께 변하는가 |
| 직물 · 숲 바닥 | 교차 줄무늬와 경사, [지면 배치 시험](../../../packages/rendering/tests/scatter.test.ts#L37-L87), [이끼](../../../examples/rendering/materials/moss.ts) | 위아래 실의 교차, 낙엽의 겹침·실루엣·그림자가 실제 형상을 요구하는 지점을 구분할 수 있는가 |

## 5. 02 Max에서 비교할 설계 쟁점

[헌법 14장과 15.1절](../../../rules/constitution/README.md#L701-L788)에 따라 기존 조합으로 빠진 의미와 그 차이를 관찰할 사례를 먼저 적었다. 새 패키지나 원시 연산, 최종 인수 수치를 이 단계에서 확정하지 않는다.

| 쟁점 | 비교할 선택지 | 판별할 입력 |
| --- | --- | --- |
| 함수의 재편집 범위 | 등록 함수의 노출된 옵션만 편집하거나, 내부의 공유 연산과 입력까지 이름으로 참조한다. 후자는 [공간 필드의 검증된 선행 참조](../../../packages/rendering/src/ir/field-record.ts)와 모델링의 원본 추적을 출발점으로 삼을 수 있다. | 박리 하나를 여러 채널에서 공유한다. 저장·복원, 호출 순서 변경, 한 인스턴스만 재정의한 뒤에도 같은 인수를 찾고 의존하지 않는 층의 배치가 유지되는지 본다. |
| 표면의 굽기 지점 | 한 원본에서 필터 전의 채널을 추출하거나, 공간적으로 고정된 원인만 굽고 화면 폭·시점·수분은 직접 계산한다. | 전 구간 직접 평가를 대조군으로 삼아 근접 법선, 먼 거리 반사 폭, 높이 영점과 [경계 기울기](analysis-execution.ko.md#경계와-분기-편집)를 대조한다. 화면 미분이 필요한 곡률에 메시 표본을 대신 쓴 경우 차이를 기록한다. |
| 시점과 자원 소유 | 미리보기 값은 컨텍스트에서 읽을 수 있다. 시뮬레이션과 공유할 때는 [동일한 월드 확정본을 고정](../../../packages/rendering/src/integration/binding.ts#L232-L273)하는 대안이 있다. `fieldRaster`는 [정해진 단일 채널 격자](../../../packages/rendering/src/integration/binding.ts#L55-L86)만 받는다. | 한 틱에 두 뷰를 열고 강우와 마스크를 함께 바꾼다. 이전 후보의 늦은 완료와 새 후보의 한 채널 거절이 현재 화면을 오염시키는지 본다. |
| 지역·전역 연산과 장치 차이 | 점별 합성, 이웃 여유를 둔 타일, 전역 전처리, 이전 판을 읽는 반복 패스를 구분한다. [두 API 지원 결정](../../records/history.ko.md#webgpu-webgl-2와-이후의-렌더링)에 따라 이미지 패스·분할 출력·사전 굽기 가능성을 대조한다. | 한 칸 차분, 여러 번의 흐림, 경계를 넘는 연결 성분과 발자국을 각각 전체 재계산과 비교한다. 장치 한도를 넘는 출력은 실제 선택한 대체 경로나 거절 원인을 남긴다. |
| 배포와 검증 | [Graphics v2와 모델링 v4의 연결표](../graphics/v2/contract.ko.md)를 공유한다. 재질 원본은 `finish`가 가리키는 마감에 연결하고 `part/chart/assemblyBake`, 시드, 원본 판을 이어받는 안을 검토한다. | 하나의 승인 판에서 화면·선택·GLB를 대조한다. 굽기 어려운 방향성·동적 효과와 변위는 승인된 손실과 거절을 구분한다. [공동 광학 시험](../graphics/v2/acceptance.ko.md#L19-L28)의 조명·노출 조건을 활용한다. |

<a id="checks"></a>

## 6. 실행 근거와 재개 위치

**01 Ultra 분석 완료.** Node 22.16.0, TypeScript 7.0.2. `main`의 `ae3583aa`에서 조사를 시작했고 `9c1b89ac`까지 해당 엔진·재질 예제·시험 소스의 변경이 없음을 대조했다. 근거는 소스, 기존 CLI 색인, CPU와 기록 장치다. [이전 Rust 실험](verification/replay.ko.md)은 저장된 결과를 사용했고 아래 합계에서 제외했다.

| 실행한 범위 | 통과 |
| --- | ---: |
| [새 분석 시험](verification/analysis.probe.mts) · 호출, 저장, 단위, 대조군, 두 장치의 입력 제출 | 15 |
| 재질, 렌더 문서·합성·원본·통합, 배치 | 54 |
| 모델링 거리·부피, 지면 침식과 마스크 | 23 |
| [공통 합성·질의·컨텍스트](analysis-composition.ko.md#재현과-검증-범위) | 43 |
| [실행 계획·베이킹·갱신·관측](analysis-execution.ko.md#기존-회귀-시험) | 121 |
| [제작·선택·배포와 두 피처의 연결](analysis-authoring.ko.md#4-재현-범위) | 14 |
| **합계** | **270** |

저장소 루트에서 처음 세 묶음과 분석 코드의 타입을 확인한다. 나머지 명령은 표의 링크에 있다. 반례를 관측하는 시험의 통과는 현재 동작이 재현됐다는 뜻이다. 중복 생성과 분기 전송 누락은 제품에 남아 있다.

```sh
node_modules/.bin/tsc --noEmit -p docs/features/procedural-material/verification/tsconfig.json
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test docs/features/procedural-material/verification/analysis.probe.mts
(cd packages/rendering && node --import tsx --test tests/material.test.ts tests/compose.test.ts tests/source.test.ts tests/source-contract.test.ts tests/integration.test.ts tests/scatter.test.ts tests/document.test.ts)
node --import tsx --test tests/modeling-distance-volume.test.ts packages/rendering/tests/terrain.test.ts packages/rendering/tests/ground-masks.test.ts
```

**남은 범위.** 다음 설계의 첫 판단은 동일한 표면 함수를 어디까지 펼쳐 편집하고, 그 결과에서 어느 값을 보존해 굽느냐다. 전체 제품 빌드, 실기 WebGPU·WebGL 2 영상과 시간, 512²~8K 다중 채널 굽기, 실제 박리 후보의 적합, EMSS·블라인드·미사용 재질 평가는 실행하지 않았다.
