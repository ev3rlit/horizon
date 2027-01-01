# Composable Learning 개정안 리뷰 · AI가 Poly Haven 재질을 개선하려면

2027-01-01 · [개정 제안서](proposal.ko.md) · [수정 원문](revised.ko.txt) · [재현 명령과 검산 코드](verification-revised.ko.md) · [초안 리뷰](review.ko.md)

**외부 AI가 가설을 고르고 Everlight가 선언을 검증·실행하는 [§4의 역할 분담](proposal.ko.md#responsibilities)을 유지할 것을 권한다.** 지금도 저장소를 읽고 TypeScript를 실행할 수 있는 에이전트는 실제 참조에 맞춰 그래프를 고치고, 다른 재질에 함수를 옮기고, 결과를 재측정할 수 있다. 프로젝트 CLI만 쓰는 에이전트는 같은 후보를 만들어도 **무엇이 얼마나 좋아졌는지** 확인하는 단계에서 막혔다.

가장 먼저 보강할 엔진 역량은 **참조와 후보를 같은 물리 기준으로 관측하고, 지표와 실제 출력을 함께 돌려주는 기능**이다. 그다음은 관측한 차이를 설명할 호출을 좁히고 여러 조건에서 가설을 반증하는 능력이다. 이번에 시험한 편집에는 새 재질 연산, 학습 전용 IR, 탐색기나 월드가 필요하지 않았다.

| 우선순위와 제안서 | 재현한 문제 | 기존 기능을 활용한 보완과 판정 기준 |
| --- | --- | --- |
| P0 · [§12.3](proposal.ko.md#L290) 물리 기준 | 같은 단위(m)로 기록된 두 높이의 영점이 달랐다. CLI가 음수 이동을 검출하지 못했다. | 참조의 영점·배율·측정 분해능과 후보의 표현 기준을 확인한 뒤 같은 기준으로 비교한다. 아래 음수 이동을 검출하고, 기준을 모르면 해당 판정을 보류한다. |
| P0 · [§9](proposal.ko.md#interface), [§16](proposal.ko.md#L381) 결과 접근 | CLI에서 조명 비교는 미완료였고, 캡처까지 넣은 128² 참조 JSON은 입력 한도를 넘었다. | 기존 시편·타일·캡처를 파일로 전달하고 CLI는 조건, 지문, 위치, 요약과 누락 사유를 반환한다. 같은 후보를 TypeScript와 CLI에서 열었을 때 채널과 판정이 일치해야 한다. |
| P1 · [§11](proposal.ko.md#L226) 가설 검증 | 시드 하나에서 오른 총점이 다른 두 시드에서는 떨어졌다. 높이만 바꿔도 픽셀 변화 없이 총점이 올랐다. | 기준과 후보의 조건을 짝지어 지표별 차이와 실제 출력 차이를 확인한다. 보존할 채널과 실패 조건은 실험 전에 고른다. |
| P1 · [§12.4](proposal.ko.md#L309), [§22](proposal.ko.md#L526) 재사용 | 함수 연결에 성공한 콘크리트 벽에서 기존 계수를 복사하자 오차가 커졌다. | 재사용할 함수, 다시 추정할 값, 적용할 수 없는 조건을 분리한다. 같은 예산에서 재사용 유무를 비교해야 효과를 주장할 수 있다. |

## 1. 실제 원본에서 어떤 판단이 달라졌나

[초안 검산](verification.ko.md)은 직접 만든 정답을 대상으로 연결 변경과 복원을 확인했다. 이번에는 **기존 카탈로그가 이미 사용한 Poly Haven 개발 원본 세 개**의 색·거칠기·법선·높이 파일을 [기록된 SHA-256](../procedural-material/catalog/improvement/source.jsonl)과 대조했다. 기존 1K 자료에서 만든 128² 표본과 현재 그래프를 같은 실측 범위로 비교했다. 평면과 구체의 조명은 [CPU로 합성한 세 조건](../procedural-material/catalog/improvement/light.mjs)이다. 이 결과로 미사용 재질, 1K 원본 대역이나 GPU의 시각 품질을 판정할 수는 없다.

### 1.1 같은 변경을 CLI가 놓친 이유

`concrete_debris`의 한 변은 2 m다. 시드 7에서 참조 높이 중앙값은 −1.703 mm, 후보는 −0.366 mm였다. 반올림 전 중앙값 차이로 **표면 전체를 −1.336 mm 이동해 본다**는 가설을 세웠다. 참조와 평가식은 그대로 두고 `displace@1`의 `gain = 1`, `amplitudeM = 0`, `datumM = -0.001336`으로 후보만 변경했다.

| 동일한 두 그래프를 비교한 경로 | 기준 | 보정 후 | 판단 |
| --- | ---: | ---: | --- |
| 프로젝트 CLI의 높이 오차 | 55.0365 mm | 55.0365 mm | 변화가 관측되지 않음 |
| 중립면을 맞춘 높이 오차, 캡처 없음 | 1.4446 mm | 0.3151 mm | 높이 분포가 가까워짐 |
| 중립면과 조명을 맞춘 평면 EMSS | 95.06192 | 95.53165 | 구조·요철 점수 상승 |
| 같은 조건의 구체 EMSS | 95.21742 | 95.68715 | 같은 방향의 변화 |
| 평면 외관 / 조명 점수 | 98.24436 / 99.49219 | 98.24436 / 99.49219 | 외관 변화 없음 |

여기서 높이 오차는 [두 분포의 19개 분위수 차이의 절댓값을 평균한 `heightQ`](../../../packages/rendering/src/features/material/research-samples.ts#L109)다. 같은 위치의 픽셀 오차나 입자 모양의 일치율로 해석할 수 없다.

- [베이크](../../../packages/rendering/src/features/material/bake.ts#L104)는 `relief × depth`를 저장하고 [materialSamples](../../../packages/rendering/src/features/material/bake.ts#L184)는 그 값을 읽는다. 이 표면의 중립면은 `relief = 0.5`다. [카탈로그 측정기](../procedural-material/catalog/improvement/observations.mts#L27)는 픽셀마다 저장 높이에서 깊이의 절반을 뺀다. 참조는 [제작 파일에서 확인한 영점과 배율](../procedural-material/catalog/improvement/reference.mjs#L100)을 적용한다.
- [변위 계산](../../../packages/rendering/src/features/material/sample.ts#L307)은 이 설정에서 부호 있는 높이에 이동량 `δ`를 더하고, 저장 범위를 `2 × |δ|`만큼 늘린다. 따라서 저장값의 변화는 `δ + |δ|`다. 음수 이동에서는 0이 된다. **참조와 저장값의 기준을 명시하면 이 문제를 재현하고 검출할 수 있다.** 모든 표면에 일괄적으로 0.5를 빼는 처리는 다른 높이 표현을 훼손할 수 있다.
- [프로젝트 벤치마크](../../../examples/rendering/materials/tool.ts#L326)는 `materialSamples`를 바로 비교한다. 기준과 후보 모두 조명 캡처가 부족해 `incomplete`와 `emss = null`을 반환했다. 이는 [비교 함수](../../../packages/rendering/src/features/material/research-quality.ts#L186)가 누락을 표시한 올바른 결과다. 캡처 없이도 기준면만 정렬하면 위 표의 높이 오차가 달라진다.

**채택 판단**　물리 기준을 다루는 검증 사례로 남긴다. 절대 높이를 맞추는 것이 실제 목표일 때에만 이 보정에 의미가 있다. 색·거칠기·금속도·법선 배열과 두 시편의 세 조명 픽셀은 전후에 정확히 같았다. 이 조명 계산은 높이로 메시를 변형하지 않는다. 실제 변위가 보인다는 주장은 변위가 적용된 시편에서 실루엣과 가림을 따로 확인해야 한다.

### 1.2 안료와 요철이 같은 무늬를 쓰면 더 비슷해지는가

[§12.2의 제안](proposal.ko.md#L270)대로 [두 호출](../../../examples/rendering/materials/catalog/art-detail.ts#L203)이 쓰는 신호를 비교했다. `inline(material)`만 한 대조군의 표본은 원본과 같았다. 이어 `pores.amount`의 참조 하나를 `reliefGrain.value`에서 `pigmentGrain.value`로 교체했다. 각 시드에서 두 후보의 색 배열은 일치했다.

| 시드 | 분리한 평면 EMSS | 공유한 평면 EMSS | 공유 − 분리 |
| ---: | ---: | ---: | ---: |
| 7 | 95.06192 | 95.07906 | +0.01714 |
| 8 | 94.93583 | 94.89402 | −0.04181 |
| 9 | 94.80532 | 94.76896 | −0.03636 |

**채택 판단**　현재 분리 구조를 유지한다. 세 시드로 일반적인 우열을 결정할 수 없고 모두 공유했을 때 외관과 주파수 점수가 낮아졌다. 시드 7에서는 [참조 높이의 하위 20% 경계 아래 연결 성분](../../../packages/rendering/src/features/material/research-metrics.ts#L143)이 참조 212개, 분리 40개, 공유 43개였다. 이 수치는 특정 높이에서 분리된 영역을 세며 실제 돌의 개수와는 구별해야 한다.

**다음 가설**　작은 홈의 개수가 부족한지, 높이 영점 때문에 적게 검출되는지 구분한다. 절대 기준과 각 표면의 동일 면적 비율 기준에서 성분 수·크기 분포를 함께 본다. 높이를 평행 이동했을 뿐인데도 위 후보의 성분 수가 40개에서 48개로 바뀌었다. 차이가 계속 남으면 `normalSizeM`만 바꾸고 `normalDepthM`과 안료를 고정한다. 128²에서 한 픽셀은 15.625 mm이고 현재 `normalSizeM`은 약 6.45 mm다. [기존 확대 검사](../procedural-material/catalog/microstructure.ko.md#L89)처럼 1K 동일 영역에서도 변화의 방향을 확인한다.

### 1.3 무엇을 다른 머티리얼에 옮길 수 있는가

높이 변경을 `extract`로 묶어 표면과 미터 단위 `deltaM`을 받는 `offsetHeight@1`을 만들었다. 이 이름은 검산에서 만든 그래프 내부 정의다. 다른 그래프에서는 `define → add → output`으로 같은 정의를 호출했다. [재현 코드](verification-revised.ko.md)에서 상수를 그대로 복사한 경우와 새 참조에서 중앙값 차이를 다시 구한 경우를 비교한다.

| 재질 | 기준 평면 EMSS | −1.336 mm 복사 | 각 재질의 중앙값 차이로 재시도 |
| --- | ---: | ---: | --- |
| concrete_debris | 95.06192 | 95.53165 | −1.336 mm를 구한 개발 시편 |
| concrete_wall_009 | 91.73689 | 66.29873 | 0 mm로 91.73689, 이동할 근거가 없음 |
| aerial_beach_03 | 92.75464 | 92.74733 | −30.056 mm는 이 함수에 선언한 ±10 mm를 벗어나 검증 거부 |

**채택 판단**　함수의 재합성은 가능했다. 첫 재질의 상수를 그대로 쓰는 방식은 기각했다. 범위를 초과한 값은 임의로 잘라서 재시도하지 않았다. ±10 mm는 검산을 위해 정한 범위다. 이미 적절한 입력이 노출된 그래프에서는 `set`으로 충분하다. 별도 정의 추출의 이점은 독립 시편에서 제작 비용이나 품질이 유리할 때 인정한다.

## 2. 외부 에이전트가 실제로 쓸 수 있는 역량

[§20.1](proposal.ko.md#L474)의 열 항목을 **재질 실험 한 건**에 한정해 검토했다. TypeScript를 작성할 수 있는 에이전트, 프로젝트 CLI에만 접근하는 에이전트, 기본 CLI만 보는 에이전트의 작업 범위가 다르다.

| 역량 | 현재 확인한 경로 | 남은 제약과 권고 |
| --- | --- | --- |
| Function Discovery | [기본 CLI](../../../packages/cli/src/index.ts#L173)의 API 조회와 [프로젝트의 재질 등록](../../../examples/rendering/materials/cli.ts#L10)이 분리돼 있다. 후자의 `get material`은 함수 113개, 이번 `request`는 그래프 정의를 포함해 118개를 제공했다. | 기본 CLI의 `installed: false`를 보고 멈추기 쉽다. §16에 프로젝트 진입점과 실행 가능 조건을 연결한다. 선택한 노드의 타입·단위·주변 호출부터 읽고 요청 시 전체 목록을 펼친다. |
| IR Inspection | [graph material](../../../packages/cli/src/material.ts#L219)로 호출, 정의, 의존성, 영향 범위와 선택 포트의 최대 128² 미리보기를 조회한다. | 정적 연결만으로 픽셀 기여를 알 수 없다. 같은 위치와 대역에서 해당 입력을 중립화한 결과를 비교한다. |
| IR Editing | [request → review](../../../packages/rendering/src/features/material/graph.ts#L669)가 원본 식별자, 선언, 함수 목록과 응답 스키마를 제공한다. `set`, `inline`, `connect`, `extract`, `define`으로 앞의 실험을 구성했다. | [author material --dry-run](../../../packages/cli/src/material.ts#L300)의 후보를 별도 파일로 실행할 수 있다. 적용 시 파일의 `--expected-revision`과 검토한 후보의 `--reviewed-digest`를 함께 검사한다. |
| IR Validation | 단위 불일치는 `w.offsetM.0`, 범위 초과는 `body.compose.1.options.deltaM`으로 돌아왔다. | [마지막 성공 계획](../../../packages/rendering/src/features/material/graph.ts#L332)이 초안에 남을 수 있다. 요청 성공과 그래프 유효성을 구분하고 `valid && plan && digest === lastGoodDigest`일 때만 측정한다. |
| Execution | [bakeMaterial과 materialTiles](../../../packages/rendering/src/features/material/bake.ts#L117)로 CPU에서 정적 표면과 부분 영역을 평가할 수 있다. [GPU 시편을 읽는 예제](../../../examples/rendering/materials/sphere/device.ts#L82)도 있다. | 이 리뷰에서 실행한 경로는 CPU다. 실제 GPU에서 참조와 후보의 변위·법선·조명 반응을 비교하는 검증이 남았다. |
| Experiment Control | `propose`와 `review`가 기준 그래프를 유지한다. 이번에는 같은 기준에서 조건마다 새 후보를 만들었다. | 시드, 물리 범위, 해상도, 카메라, 조명, 평가 함수 버전과 비용 한도를 함께 고정한다. [§10](proposal.ko.md#L204)의 월드 복제는 젖음·침식 이력처럼 시간 상태가 결과에 관여할 때 검토한다. |
| Observation | [compareMaterial](../../../packages/rendering/src/features/material/research-quality.ts#L148)은 총점이 없어도 계산 가능한 항목과 누락 사유를 반환한다. [기존 분석 함수](../procedural-material/catalog/improvement/structure.mjs#L43)는 균열망, 주기와 방향도 측정한다. | 참조와 후보의 영점, 대역, 색 공간, 법선 방향을 같은 기준으로 검증한다. 조명 변화와 표면 자체의 변화는 따로 관측한다. |
| Custom Evaluation | [기존의 조건별 집계](../../../packages/rendering/src/features/material/research-benchmark.ts#L54)는 `operation.collection.groupBy`, `sum`, `count`, `map`을 합성해 컴파일하고 실행한다. 이번 비교도 기존 분석 함수와 표본을 재사용했다. | 외부 AI가 가설별 측정과 보존 조건을 조합한다. CLI만 쓰는 경우 원시 표본과 선택한 평가 설정을 연결할 경로가 필요하다. |
| Batch Execution | [materialConditions와 gradeMaterialMatrix](../../../packages/rendering/src/features/material/research-benchmark.ts#L28)는 조건을 열거하고 중복·미측정 결과를 검사한다. [프로젝트 도구](../../../examples/rendering/materials/tool.ts#L178)에 단일 실행 예산도 있다. | 조건 열거와 실제 실행은 별개다. AI가 실행 순서와 한도를 선택하고 조건별 성공·실패·취소·비용을 남긴다. 다중 GPU 실행이나 처리량은 확인하지 않았다. |
| Result Access | [에디터](../../../packages/editor/src/material-session.ts#L127)는 타일을 받지만 [CLI 응답](../../../packages/cli/src/material.ts#L101)은 미리보기 크기와 배열 길이만 남긴다. [번들 저장과 복원](../../../packages/rendering/src/features/material/bundle.ts#L27)은 동작했다. | CLI에서 원본·후보·차분 시편과 근거 파일을 조건별로 열 수 있도록 한다. 그래프와 측정 자료의 지문은 분리해 기록한다. |

### 2.1 이미 가능한 선언과 함수 합성

[수정안의 암석 실험](proposal.ko.md#L270)에서 좌표를 먼저 변형하고 결정 경계와 작은 입자를 섞는 부분을 다음처럼 구성했다. 아래는 [검산 코드](verification-revised.ko.md)의 데이터 흐름이다.

```text
point@1 ─→ noise@1(한 옥타브) → distance@1(미터) → warp@1의 x 변위
   │                                                ↓
   │                                         cells@1.edge ─┐
   └→ noise@1(네 옥타브) → remap@1 ─────────────────────────┤
                                                     blend@1(0.35)
                                                           ↓
                                                pigment@1 → surface@1
```

[재질 기본 함수](../../../packages/rendering/src/features/material/primitives.ts#L76)는 월드·객체·UV 좌표와 미터 단위 크기를 받는다. 이 검산에서는 예시의 4·8·24를 2 m 폭당 횟수로 가정해 `sizeM`을 각각 0.5, 0.25, 2/24로 놓았다. [혼합 함수](../../../packages/rendering/src/features/material/operators.ts#L91)를 포함해 32²로 실행했다. 무차원 노이즈를 그대로 미터 변위에 연결하는 실수도 잡았다. **가설을 실행할 표현력은 확보돼 있다.** 특정 암석의 결정 형태가 이 식으로 재현됐다는 근거는 아직 없다.

기존 재질에서는 바꾸려는 의미에 맞춰 가장 작은 편집을 고른다. 크기·세기는 공개 입력을 바꾸고, 두 채널이 같은 무늬를 써야 하는지는 연결을 바꾼다. 반복해서 쓰이는 부분은 입력의 단위·범위·의존성을 유지해 기존 정의로 추출한다. 그래프 출력과 관계없는 호출이 남는다면 제거 전후의 표본과 실행 비용도 확인한다. 여러 표면에서 같은 관계를 표현하지 못하는 반례가 남으면 그때 새 기본 연산을 제안한다.

### 2.2 CLI에서 실제로 막힌 지점

저장소 루트에서 다음 명령으로 두 환경을 구별할 수 있다.

```sh
node --import tsx packages/cli/src/main.ts get api --module @everlight/rendering/material
node --import tsx packages/cli/src/main.ts get material --json
node --import tsx examples/rendering/materials/cli.ts get material --json
node --import tsx examples/rendering/materials/cli.ts list material --query concrete_debris --json
```

- [기존 요청 형식](../../../packages/rendering/src/features/material/graph.ts#L669)은 선택을 `material` 하나로 좁혀도 전체 카탈로그를 함께 보냈다. 이번 JSON 응답은 234,419바이트였다. 프로젝트가 등록한 함수만 쓰는 경계를 유지하고 필요한 부분부터 조회할 수 있으면 된다.
- `graph material`로 표본을 읽을 수 있었다. 8²에서 선택한 포트의 `linearRgba`는 256개 값이었다. 같은 크기의 `run material --action bake`는 네 배열 길이 `[256, 256, 256, 256]`만, `render`는 미리보기의 폭과 높이만 돌려줬다. [이 프로젝트의 출력](../../../examples/rendering/materials/tool.ts#L331)에서 PNG·EXR·KTX2 단일 맵은 밑색이고, `profile`의 GPU 시간은 `null`이었다.
- [참조 JSON 입력](../../../packages/cli/src/material.ts#L455)은 조명 없이 2,637,947바이트였다. 세 조건의 평면 캡처를 더한 5,557,506바이트는 [기본 4 MiB 한도](../../../packages/cli/src/node.ts#L31)를 초과했다. 호스트가 한도를 조절할 수 있지만 이 경로는 여전히 후보 쪽 캡처를 만들지 않는다.
- 따라서 **현재 가능한 경로**는 프로젝트 CLI로 변경안을 검토하고, 외부 에이전트가 기존 TypeScript 함수로 같은 그래프의 타일·조명·차이를 측정하는 것이다. **보완할 경로**는 기존 프로젝트 도구가 같은 측정을 실행하고, 크기가 큰 결과를 물리 범위·채널·단위·표본 간격·지문이 붙은 별도 산출물로 제공하는 것이다. 텍스트 응답에서는 요약을 먼저 확인하고 필요할 때 특정 채널이나 영역을 연다.

## 3. 에이전트가 다음 실험에서 입증해야 할 능력

개정안의 [§20.2 제외 범위](proposal.ko.md#L489)를 유지한다. 후보 생성·평가 기준 선택·중단 판단은 에이전트가 맡는다. 이 리뷰에서 부족하다고 판단한 역량을 다음과 같이 시험할 수 있다.

1. **참조를 해석하고 비교 가능성을 판단한다.** [참조 스키마와 파일 검증](../../../packages/rendering/src/features/material/research-reference.ts#L11)으로 출처, 파일 지문, 단위, 누락 사유를 고정한다. 이번 세 재질만 해도 참조 영점이 0.5, 0.8, 0.52로 달랐다. [기존 기록](../procedural-material/catalog/improvement/source.jsonl)의 878개 중 물리 높이를 확인한 항목은 861개다. 나머지 17개의 높이 오차는 미확인으로 남기고 측정 가능한 채널만 비교한다.
2. **관측 차이를 편집 가설로 바꾼다.** 예를 들어 “홈이 너무 넓다”면 물리 크기별 분포와 해당 필드를 확인한다. “빛을 비스듬히 비추면 무늬가 사라진다”면 법선 기울기·거칠기·표본 대역부터 분리한다. 에이전트는 고칠 호출, 예상 변화, 유지할 채널과 가설을 버릴 조건을 먼저 남긴다. 엔진은 선택 포트의 값, 의존성, 실행 오류와 조건별 결과를 제공한다.
3. **나아진 항목과 나빠진 항목을 함께 판정한다.** 이번에는 공유 연결과 상수 전이를 채택하지 않았다. 원본, 전개만 한 대조군, 한 가지를 바꾼 후보를 같은 시드·시편·조명에서 비교한다. 평가식을 바꾸면 양쪽을 다시 측정한다. §12.3의 SSIM은 위치가 대응하는 시편에 한정하고, 무작위로 입자를 배치한 시편은 크기·방향·주기 분포를 먼저 비교한다. 실제 입체감은 변위가 보이는 근경과 사광에서 확인하고 [독립 평가](../../../packages/rendering/src/features/material/research-benchmark.ts#L193)를 자동 점수와 분리한다.
4. **발견한 규칙의 유효 범위를 확인한다.** 이번 후보를 직렬화하고 복원했을 때 정의 순서가 달라져 그래프 식별자는 바뀌었고 네 베이크 배열은 모두 일치했다. 기준·검토 후보·번들·복원 그래프의 식별자를 연결하고, 원본 파일 접근 없이 실행되는지와 출력이 보존되는지를 각각 확인한다. 실험 이미지와 실패 기록은 재질 IR 밖에 둔다.
5. **비용과 종료 근거를 남긴다.** [기존 카탈로그의 품질 기준](../procedural-material/catalog/quality.ko.md)을 사용하고, 처음 보는 시편에서는 정답 계수와 해당 원본용 보정을 제거한다. 함수 재사용, 처음부터 합성, 수동 제작을 같은 조건으로 비교한다. 목표까지의 실행 수·시간·AI 사용 비용·IR 규모·CPU/GPU 비용을 기록한다. 목표와 보존 조건을 모두 만족하면 종료하고, 사전에 정한 횟수·시간·비용 한도에 먼저 도달하면 미완료로 기록한다. 시드 변경은 같은 원본의 반복 검사다. 원본 분리는 [출처와 계보](../procedural-material/catalog/quality.ko.md#L7)를 기준으로 한다.

**리뷰 판정**　[§21의 첫 두 검증 과제](proposal.ko.md#validation) 중 정적 재질의 조회·편집·실행·재측정과 재합성 가능성을 확인했다. [검산과 기존 회귀 시험 61개](verification-revised.ko.md)가 통과했다. 위 근거는 현재 작업 폴더와 개발 시편에 한정된다. 목표만 받은 다른 에이전트의 독립 수행, 전 카탈로그 개선, 블라인드 재질의 일반화, 수작업 대비 비용 절감, 실제 GPU 조명 및 다른 도메인의 검증은 남아 있다.
