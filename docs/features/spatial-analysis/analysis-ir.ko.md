# Spatial Analysis · 01 Ultra 선언형 IR 실행 검산

[전체 분석](analysis.ko.md) · [실행 구조](analysis-architecture.ko.md) · [검산 목록](analysis-evidence.ko.md) · [제안한 합성 방식](proposal.ko.md#profiles) · [실행 코드](ir.probe.mjs)

**결론**　두 스칼라장을 읽는 좌표 계산부터 표본 집계, 결과를 다시 입력하는 비교식까지 기존 공개 IR로 연결했다. 같은 영역 집계식을 절차적 배치와 게임 월드에서 실행했다. 어떤 두 입력이 비교 가능한지, 어떤 결과를 저장해도 되는지, 한 셀이 바뀌면 어디까지 다시 계산할지는 관측 방식에 따라 별도로 정해야 한다.

<a id="declaration"></a>

## 1. 한 번 선언한 분석식을 어디까지 재사용했나

4 m × 4 m 바닥에 X와 Z가 각각 0.5, 1.5, 2.5, 3.5 m인 셀 중심 16개를 둔다. 높이 `h`는 X 방향으로 0, 1, 0, 1 m가 반복된다. 수분율 `w`는 원본에서 같은 순서이고 후보에서는 1, 0, 1, 0이다. 두 채널은 동일한 위치에서 읽으며 모든 셀의 면적은 1 m²다. −Z를 북쪽으로 두었다. 외부 이미지나 미리 계산한 행을 입력하지 않았다.

[공개 모듈](../../../packages/engine/src/operation/index.ts#L10)의 [람다 선언과 호출](../../../packages/engine/src/composition/functional.ts#L187), [행을 만드는 함수](../../../packages/engine/src/operation/authoring.ts#L54), [컬렉션 전개](../../../packages/engine/src/operation/collection.ts#L64)와 [그룹 집계](../../../packages/engine/src/operation/collection.ts#L289)를 사용했다. 호스트의 JS 함수는 합성 표현식을 작성하고 검사한다. 식을 실행할 때 표본을 순회하는 주체는 엔진이다.

| 요청한 기능 | 실행한 선언과 관측 결과 | 보장 범위와 남은 일 |
| --- | --- | --- |
| 1. 프로파일 선언·재합성 | [표본을 받는 `operation.lambda`](ir.probe.mjs#L66)를 JSON 왕복한 뒤 `operation.invoke`로 두 입력에 적용했다. [`plan.document` 재컴파일](ir.probe.mjs#L140) 결과도 원본과 일치했다. | 입력 필드가 들어간 문서와 표본에만 의존하는 람다를 구별한다. 재사용할 부분은 람다다. |
| 2. 조건부 분석 | [`operation.collection.filter`](ir.probe.mjs#L75)로 높이 0.5 m 초과 셀을 골랐다. 해당 8셀의 평균 수분율은 1에서 0으로 바뀌었다. | 빈 영역·불균일 면적은 [기존 검산](verification.ko.md#plane)에 별도 대조가 있다. |
| 3. 지역별 분석 | [북서쪽 선택식](ir.probe.mjs#L68)으로 `x < 2`이고 `z < 2`인 셀 4개를 셌다. | 격자 원점과 축은 입력이 정한다. 이 식은 0부터 4 m까지의 바닥에서만 해당 사분면을 뜻한다. |
| 4. 다중 스케일 | [`operation.collection.groupBy`](ir.probe.mjs#L50)로 1·2·4 m 블록별 평균의 최솟값과 최댓값을 구했다. | 같은 원점에 정렬된 사각 블록 평균이다. 임의 비율 재표본화와 필터 선택은 검증하지 않았다. |
| 5. 여러 필드 간 관계 | [`field.sampleField`](ir.probe.mjs#L34)로 각 지점에서 높이와 수분율을 읽고 `평균(hw) − 평균(h) × 평균(w)`를 계산했다. 모집단 공분산은 +0.25 m에서 −0.25 m로 바뀌었다. | 격자 정렬·시각·유효 영역이 같은 대조다. 병렬로 변하는 입력은 [4절](#limits)을 본다. |
| 6. Descriptor 생성·직렬화 | [`operation.fields`](ir.probe.mjs#L95)로 출처·공간 조건·프로파일·특징을 묶고 값의 [JSON 왕복 동등성](ir.probe.mjs#L139)을 확인했다. | `descriptor-demo`는 검산용 구조다. JSON 인코딩, 입력의 Zod 스키마와 상수 메타데이터는 호스트가 제공했다. |
| 7. Fingerprint 구성 | [평균 높이를 1 m로 나눈 값과 평균 수분율](ir.probe.mjs#L162)을 선택했다. 양쪽 모두 (0.5, 0.5)였다. | 이 정규화는 높이 범위를 0~1 m로 아는 경우에 한한다. 특성이 같은 두 요약을 식별자로 쓰면 원본과 후보를 구분하지 못한다. |
| 8. 특징별 비교 | [비교식](ir.probe.mjs#L170)에서 공분산의 부호 있는 차이는 −0.5 m, 높은 셀의 평균 수분율 절대 오차는 1이었다. | 후보에서 원본을 뺀 값과 절댓값을 따로 반환한다. 각 특징에는 단위와 비교 함수가 필요하다. |
| 9. 원본 없는 목표 | [후보 한 개를 받는 평가식](ir.probe.mjs#L185)이 높은 셀의 평균 수분율에서 0.75~1 안의 가장 가까운 값을 뺐다. 각 입력의 위반량은 0과 −0.75였다. | 목표 구간은 검산을 위해 골랐다. 분석기가 목표나 생성 함수 변경을 결정하지 않는다. |
| 10. Metrics·Query 연계 | [동일한 사각형 집계](#transfer)가 배치 후보에서는 4, 월드에서는 이동 전 1, 이동 후 2였다. | `query.rows`가 참조하는 월드와 측정 주체는 실행 환경에서 제공해야 한다. |
| 11. 분석 결과 재사용 | [저장 가능한 두 값](ir.probe.mjs#L180)만 별도 계획에 다시 넣었다. 평가 입력에는 원본 필드가 없다. | 같은 프로세스에서 JSON으로 넘겼다. 영속 저장, 권한별 캐시 적중과 변경 무효화는 검증하지 않았다. |
| 12. 중간 계산 공유 | [공유 설정 대조](#updates)에서 동일 결과를 얻으면서 첫 실행의 누적 `scanned`가 315에서 187로 감소했다. | 한 번의 평가에서 선택한 중간 뷰를 공유했다. 다음 전체 평가에는 같은 양의 작업이 다시 발생했다. |
| 13. 변경 영역 증분 재평가 | [한 표, 두 계획](ir.probe.mjs#L327)에서 변경 한 건에 타일 평균의 `scanned`는 1, 순차 이웃차 합은 8 늘었다. | 행의 기여도를 분리할 수 있는 집계에 증분이 적용됐다. 유한 이웃 연산도 선언 방식에 따라 전체 재평가된다. |

[블록별 검산](ir.probe.mjs#L126)에서 1 m 블록은 16개이고 평균 범위가 0~1 m였다. 2 m 블록 4개, 4 m 블록 1개에서는 평균이 모두 0.5 m였다. 넓은 블록에서는 높은 셀과 낮은 셀이 섞여 원래 줄무늬의 대비가 사라진다. **대략적인 평균이 일치해도 더 세밀한 스케일이나 채널 관계의 일치를 보증하지 않는다.** 초기 평가로 후보를 제외하려면 측정한 범위의 한계와 미측정 특징을 함께 알려야 한다.

<a id="transfer"></a>

## 2. 하나의 영역 집계식을 두 실행 환경에 옮겼다

[직렬화한 람다](ir.probe.mjs#L253)의 입력은 `x, z` 열을 가진 행이다. `0 ≤ x < 2`, `−2 ≤ z < 0`을 만족하는 행만 센다. 상한을 제외하므로 경계점 (0, 0)은 집계되지 않는다.

- **식생 배치 후보**　[`modeling.jitteredGrid`](../../../packages/engine/src/modeling/placement.ts#L18)로 한 변이 4 m인 영역에 간격 1 m, 시드 73으로 16개 지점을 생성했다. [독립 실행 계획](ir.probe.mjs#L269)에서 관심 영역에 속한 점은 4개였다. 이 결과는 배치 후보 위치만 검증한다. 수종과 수관은 입력에 없다.
- **게임플레이**　[월드 선언](ir.probe.mjs#L283)에 위치 컴포넌트가 있는 엔티티 4개와 관측 주체를 두었다. [`query.select`·`query.rows`](../../../packages/engine/src/declaration/query.ts#L11)가 각 위치를 `x, z`로 노출한다. 같은 람다를 [`metrics.define` · 02 작업본](baseline.ko.md#L9) (`../../../packages/engine/src/metrics/expression.ts#L26`)으로 공개하고 [측정 프로세서 · 02 작업본](baseline.ko.md#L12) (`../../../packages/engine/src/metrics/measurement-processor.ts#L106`)에서 읽었다. 서쪽 엔티티의 X를 −1에서 1.5 m로 옮겼다. [권한에 고정한 이전 측정 · 02 작업본](baseline.ko.md#L13) (`../../../packages/engine/src/metrics/measurement-access.ts#L96`)은 1을 유지하고 새 고정값은 2로 바뀌었다. 권한 철회 뒤 이전 고정값의 유효성은 거짓이었다.
- **경로를 바꾼 대조**　[독립 `operation.compile`에 월드 식을 그대로 전달](ir.probe.mjs#L296)하면 `operation.failed`와 `Unknown name queryRows`가 발생했다. [월드 의존성 판독 · 02 작업본](baseline.ko.md#L14) (`../../../packages/engine/src/metrics/expression-read.ts#L53`)과 [측정식 연결 · 02 작업본](baseline.ko.md#L15) (`../../../packages/engine/src/metrics/expression-plan.ts#L60`)이 있어야 원본을 찾는다. 정적 Descriptor는 [`operation.inputs`](../../../packages/engine/src/operation/plan.ts#L39)로 직접 주입할 수 있다. 조회 조건을 월드 가시성·접근 권한과 함께 취급해야 하는 이유다.

<a id="updates"></a>

## 3. 실행 중 어떤 작업을 생략할 수 있나

### 분기, 중간값 공유, 결과 재사용

[공유를 켜고 끈 검산](ir.probe.mjs#L205)은 같은 입력에서 각각 새 계획과 세션을 만든다. [계획의 최적화 설정](../../../packages/engine/src/operation/plan.ts#L160) 중 `share`만 바꿨다. 표의 값은 세션 누계다. `scanned`에는 중간 행의 반복 순회가 포함된다. 물리 표본 수, 메모리 접근 횟수, 실행 시간으로 환산하지 않는다.

| 설정 | `explain().optimizations.shared` 키 | 세션을 열 때 `scanned / groups` | 두 번 `read()` 직후 | 한 번 `refresh()` 직후 |
| --- | ---: | ---: | ---: | ---: |
| 공유 끔 | 0 | 315 / 80 | 315 / 80 | 630 / 160 |
| 공유 켬 | 6 | 187 / 36 | 187 / 36 | 374 / 72 |

[공유 뷰의 보관 범위](../../../packages/engine/src/composition/record-plan.ts#L265)는 한 번의 평가다. [세션의 읽기와 갱신](../../../packages/engine/src/operation/session.ts#L286)에서는 기존 결과를 읽는 동안 새 계산이 없었고 강제 갱신 때 전체 평가 횟수가 1에서 2가 됐다.

[지연 평가 대조](ir.probe.mjs#L400)에는 잘못된 좌표를 읽는 식을 넣었다. [`operation.logic.choose`](../../../packages/engine/src/operation/logic.ts#L22)의 실행 시점 조건이 거짓이면 0, 참이면 `field.outside`였다. `operation.fields`에 유효한 `wanted`와 같은 잘못된 식 `other`를 함께 넣고 `operation.lookup`으로 `wanted`만 꺼내도 경로 `args[0].fields.other`에서 실패했다. [레코드 구성](../../../packages/engine/src/composition/record-plan.ts#L287)은 각 필드를 평가한다. 먼저 요청된 특징만 포함하는 식을 합성하거나 명시적으로 분기해야 비용과 오류를 건너뛸 수 있다.

### 한 셀을 바꾼 대조

[추적 가능한 표](../../../packages/engine/src/composition/change-set.ts#L270)에 높이 `[0,1,0,1,0,1,0,1]` m를 주고 인접한 두 행씩 같은 타일로 묶었다. 세 번째 행을 0에서 3 m로 바꿨다. 같은 변경을 받은 두 계획 모두 새 배열을 통째로 넣은 독립 실행과 같았다.

| 계획 | 변경 전 → 후 | 실행 방식 | 누적 `scanned` |
| --- | --- | --- | ---: |
| 타일별 평균 | [0.5, 0.5, 0.5, 0.5] → [0.5, 2, 0.5, 0.5] m | `incremental` | 8 → 9 |
| 왼쪽 경계 높이를 0으로 둔 인접 절대차의 합 | 7 → 9 m | `full` | 8 → 16 |

[순차 누적식](ir.probe.mjs#L340)에서 바뀌는 이웃쌍은 둘뿐이다. 그래도 [증분 인덱스의 제한](../../../packages/engine/src/composition/materialized.ts#L204) 때문에 `An arbitrary fold needs an ordered snapshot`으로 분류됐다. [입력 오류 대조](ir.probe.mjs#L380)에서 문자열 높이를 커밋하면 거부되며 직전 리비전 1과 두 결과를 보존했다. 이 검산은 행 단위의 변경 신호를 사용한다. Progressive IR 편집과 필드 창 무효화까지 연결하는 실험은 별도다.

<a id="limits"></a>

## 4. 계약이 더 필요한 지점과 최소 반례

| 대조 | 실제 동작 | 02 Max에서 결정할 사항 |
| --- | --- | --- |
| [다른 공간·경계 밖 좌표](ir.probe.mjs#L228) | 같은 m 단위여도 공간 이름을 바꾸면 컴파일에서 `field.space`로 거부했다. 셀 중심 X 최솟값이 0.5 m인 격자에 X=0을 주면 실행에서 `field.outside`가 났다. | 표본 중심의 유효 범위와 셀이 덮는 영역을 구분하고 경계 규칙·외곽 표본·결측의 의미를 기록한다. |
| [같은 값, 다른 단위](ir.probe.mjs#L234) | [필드 계획의 직접 읽기](../../../packages/engine/src/field/index.ts#L67)는 1 m라는 물리량을 반환한다. [`field.sampleField`](../../../packages/engine/src/field/operations.ts#L12)로 m와 kg 필드를 각각 읽으면 둘 다 숫자 1이다. | 채널 단위와 스케일을 숫자로 변환하기 전에 확인하고 특징의 단위를 명시한다. |
| [입력 메타데이터의 불일치](ir.probe.mjs#L192) | 폭 선언만 4 m에서 8 m로 바꾸면 [검산자가 제공한 스키마](ir.probe.mjs#L141)가 `schema.invalid`로 거부한다. | 프로파일 버전·정렬·정규화·측도·허용 오차를 비교해야 한다. 스키마로는 입력에 붙인 값의 진위를 보증할 수 없다. |
| [큰 격자](ir.probe.mjs#L245) | 257×256개 인라인 값을 담은 `field.compileField`는 [65,536개 상한](../../../packages/engine/src/field/scalar.ts#L16)을 넘겨 Zod 예외를 던졌다. | 큰 원본은 창 단위로 읽고 경계 이웃·영역별 요약 병합·전역 재평가 조건을 함께 설계한다. |
| [두 개의 독립 변경 원본](ir.probe.mjs#L384) | 두 표의 개수만 구해도 한 세션에 각각 추적 표를 넣으면 [`operation.source`](../../../packages/engine/src/operation/session.ts#L123)로 거부한다. | 같은 시점으로 고정한 입력을 쓰거나 채널을 하나의 표에 결합한다. 실시간 다중 입력에는 일관된 시점과 접근 권한을 누가 보장할지 정한다. |

기존 람다·선택·집계·비교·발행 경로는 그대로 쓸 수 있다. 공통 기반을 확장할 우선 후보는 **단위와 공간이 확인된 표본 읽기, 의존하는 이웃 범위, 부분 결과를 합치는 규칙**이다. 예를 들어 인접 차의 합은 각 구간 안의 합과 첫값·끝값을 저장해야 경계를 지나는 차를 정확히 한 번 더할 수 있다. 입력 순서나 결측 정책이 달라지면 같은 규칙을 함부로 적용할 수 없다. 전역 연산에는 먼저 전체 재계산 기준값을 마련하고, 부분 갱신이 기준과 일치하는 경우에만 허용한다.

<a id="commands"></a>

## 5. 재현

저장소 루트에서 Node.js v22.16.0과 저장소의 `tsx`로 실행했다. 제품 코드는 수정하지 않았다.

```sh
node --import tsx docs/features/spatial-analysis/ir.probe.mjs
node --import tsx --test tests/operation-execution.test.ts tests/operation-multi.test.ts tests/operation-domains.test.ts tests/metric-expression-projection.test.ts tests/metric-expression-publication.test.ts
```

독립 검산의 정상값과 거부 사례 단언이 모두 통과했다. 기존 [실행](../../../tests/operation-execution.test.ts), [다중 측정](../../../tests/operation-multi.test.ts), [도메인 연계](../../../tests/operation-domains.test.ts), [월드 질의 · 02 작업본](baseline.ko.md#L16) (`../../../tests/metric-expression-projection.test.ts`), [발행 · 02 작업본](baseline.ko.md#L17) (`../../../tests/metric-expression-publication.test.ts`) 다섯 파일은 25건 통과, 실패·건너뜀 0건이었다. 이 검산은 CPU 실행에서의 값·진단·계수에 한정한다. GPU, 처리 시간, 대용량 영속 캐시와 실제 머티리얼의 시각 품질은 이 결과로 판정하지 않는다.
