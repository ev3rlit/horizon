# Composable Operation

[버전 안내](../README.md) · [v2 기술 제안](../v2/proposal.ko.md)

**엔진 핵심 피처 · M0–M5 구현, M6 측정** · [피처 목록](../../README.md) · [RFC](proposal.ko.md) · [선언형 집계](../../aggregation/README.md) · [설계 헌법](../../../../rules/constitution/README.md)

계산을 한 번 선언해 저장하고, 한 번 컴파일한 계획을 여러 월드에서 따로 실행한다. 전투 AI, HUD와 밸런스 도구가 "살아 있는 함선의 체력 합계"를 각자 다시 작성하지 않는다. 어느 월드를 읽고 언제 갱신할지만 소비자마다 정한다.

```ts
import { z } from 'zod'
import { pipe, inputs, compile, execute, collection, compare, field } from 'everlight-engine/operation'
import { rows } from 'everlight-engine/composition'

const schemas = { fleet: z.array(z.object({ id: z.string(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const hp = field('hp')

// 아직 아무것도 계산하지 않는다. 결과는 JSON으로 저장할 수 있는 데이터다.
const livingHP = pipe(
  fleet,
  (ships) => collection.filter(ships, compare.above(hp, 0)),
  (ships) => collection.sum(ships, hp),
)

const compiled = compile(livingHP, { inputs: schemas })
if (!compiled.ok) throw Error(compiled.error.message)
const plan = compiled.value

// 저장된 편성표를 한 번 읽는다.
execute(plan, { inputs: { fleet: [{ id: 'd', hp: 5 }] } }) // { ok: true, value: 5 }

// 같은 계획으로 바뀌는 표를 따라간다. 두 번째 실행은 첫 번째와 상태를 공유하지 않는다.
const table = rows.track([{ id: 'a', hp: 12 }, { id: 'b', hp: 0 }, { id: 'c', hp: 8 }])
const opened = plan.open({ inputs: { fleet: table } })
if (opened.ok) {
  opened.value.subscribe((now, before) => console.log(before, '→', now)) // 20 → 24
  table.commit([{ id: 'b', patch: { hp: 4 } }])
  opened.value.dispose()
}
```

## 선언, 계획, 실행

| 단계 | 하는 일 | 공유 범위 |
| --- | --- | --- |
| 선언 | `collection`, `math`, `compare`, `logic`이 계산할 내용을 데이터로 만든다. 월드를 읽거나 숫자를 계산하지 않는다. | 저장하고 어디서나 합성한다. |
| 계획 | `compile`이 참조, 인자 수, 연산 버전과 열 이름을 검사하고 기존 실행기에 연결한다. 잘못된 식의 위치를 `Result`로 돌려준다. | 여러 월드가 함께 쓴다. 입력·시각·통계를 갖지 않는다. |
| 실행 | `plan.open(context)`가 독립된 실행을 연다. 한 번만 필요하면 `execute`를 쓴다. | 실행마다 입력, 결과, 구독과 통계가 따로 있다. |

- 세 가지 작성법(직접 호출, `pipe`, `lambda`·`partial`·`curry`·`invoke`)과 JSON·YAML은 같은 계산이면 같은 문서가 된다. 문서는 `plan.document`에 있다.
- 행을 읽는 식은 `field('hp')`처럼 쓰거나 `(ship) => lookup(ship, 'hp')`처럼 받는다. 화살표 함수는 선언할 때 한 번만 실행되고 저장되지 않는다. 안쪽 식에서 바깥 행을 읽을 때는 화살표 함수가 분명하다.
- 게임 규칙에 쓰던 수식 함수도 그대로 행에 적용한다. `collection.map(numbers, partial(damage, 2))`처럼 미리 채운 함수를 선택자로 쓸 수 있다.
- 실패에는 작성한 식의 경로와 행 번호가 들어 있다. `path`가 `['by', 'args', 0]`이고 `context.rows`가 `[3]`이면 네 번째 행을 처리하던 그 식이 실패한 것이다.

## 갱신 방법

입력마다 값, 값을 읽는 함수, 변경을 알리는 표 중 하나를 준다. 표는 `rows.track`, 레코드 규칙의 `session.track`, ECS 투영에서 얻는다.

| 입력 | 갱신 |
| --- | --- |
| 값이나 함수 | `refresh()`를 호출할 때 전체를 다시 계산한다. 실패하면 마지막 성공 결과를 유지한다. |
| 표, 행별로 나눌 수 있는 집계 | 바뀐 행만 계산한다. |
| 표, 그 밖의 계산 | 확정할 때마다 전체를 다시 계산한다. 이유는 `session.mode.reason`과 `plan.explain()`에 있다. |

두 방법의 결과는 같다. 새 행이 스키마에 맞지 않거나 계산이 실패하면 표의 변경 자체를 거부하므로 표와 결과가 어긋나지 않는다. 한 실행은 표 하나만 따라간다.

`plan.explain()`은 읽는 값, 적용한 최적화와 갱신 방법을 보여 준다. `profile(plan, context)`는 별도 실행을 열어 시간을 재므로 진행 중인 월드에 영향을 주지 않는다. CLI에서는 `get function --module operation`과 `describe function collection.groupBy`로 전체 함수를 조회한다.

## 도메인 연결

핵심 모듈은 월드나 메시를 모른다. 각 도메인이 읽기를 연산으로 제공한다.

| 도메인 | 제공하는 연산 | 계산을 맡는 기존 코드 |
| --- | --- | --- |
| 능력치 | `gameplay.readAttribute(actor, 'Health')`, 기본값은 세 번째 인자에 `'base'` | [능력 런타임](../../../../packages/engine/src/gameplay/record-ports.ts). 수정값의 합산과 만료를 다시 구현하지 않는다. |
| 필드와 지형 | `sampleField`, `readSurface`, `surfacePort` | [필드](../../../../packages/engine/src/field/operations.ts)와 컴파일한 표면 |
| 배치 | `jitteredGrid(area, { spacing, seed })` | [기존 연산의 합성](../../../../packages/engine/src/modeling/placement.ts) |
| 모델 | `instancesFrom(modelPlan, placements)` | [모델 컴파일러](../../../../packages/engine/src/modeling/compile.ts)의 형상과 행렬 |
| 직접 만든 수식 | `math.apply(primitive)` | `algebra`에 등록한 구현 |

[숲 예제](../../../../tests/operation-domains.test.ts)는 한 계획으로 나무 위치, 그루 수와 평균 고도를 함께 구한다. 후보 위치는 한 번만 계산한다. 월드를 어떻게 나누어 실행해도 나무의 키, 위치와 수가 같다.

## RFC와 다르게 구현한 부분

기존 엔진의 단순성을 우선해 다음을 바꿨다.

| RFC | 구현 | 이유 |
| --- | --- | --- |
| `kind: 'operation'`인 별도 노드 IR | 기존 레코드 식에 출력 타입만 붙였다. | 이미 지연 평가되고 저장할 수 있는 식이다. 두 번째 IR과 실행기가 생기지 않으며 `rows`의 식과 섞어 쓸 수 있다. |
| 노드 표와 노드 ID | 여러 곳에서 쓰는 컬렉션만 `views`에 한 번 적는다. | 기존 뷰가 공유를 표현한다. 나머지 식은 읽기 쉬운 중첩 구조로 남는다. |
| 정책 이름을 고르는 옵션 | 입력의 종류로 정하고 선택한 방법과 이유를 알려 준다. | 옵션과 입력이 모순되는 조합이 생기지 않는다. |
| 전역 계획 캐시와 키 | 없음. 계획 객체를 보관해 재사용한다. | 컴파일이 약 0.2ms이고 버전을 비교할 키가 필요 없다. |
| `geometry.distribute`의 방식 이름 | `jitteredGrid` 함수 | 다른 배치 방식은 새 함수로 합성한다. |
| 워커와 GPU | 도입하지 않음 | 아래 측정에서 이득을 확인하지 못했다. |

새로 추가한 기본 연산은 둘이다. `range`는 입력에 따라 길이가 달라지는 번호 목록을 만들고, `random.keyed`는 두 정수와 시드로 난수를 정한다. 기존 연산을 합성해서는 둘 다 만들 수 없다.

## M0 감사: 다시 만들지 않은 것

| 필요한 일 | 사용한 기존 코드 |
| --- | --- |
| 행 필터·투영·집계·정렬, 단계 결합 | [record-plan](../../../../packages/engine/src/composition/record-plan.ts), [aggregation-plan](../../../../packages/engine/src/composition/aggregation-plan.ts) |
| 정확한 합계와 단위 검사 | [aggregate-sum](../../../../packages/engine/src/composition/aggregate-sum.ts) |
| 변경 행만 갱신, 준비 후 확정 | [materialized](../../../../packages/engine/src/composition/materialized.ts), [change-set](../../../../packages/engine/src/composition/change-set.ts) |
| 버전이 있는 수치 연산 | [algebra](../../../../packages/engine/src/composition/algebra.ts) |
| 함수 데이터와 인자 채우기 | [functional](../../../../packages/engine/src/composition/functional.ts). 본문과 인자에 연산을 쓸 수 있게 넓혔다. |
| 게임 수식과 조건 | [dsl](../../../../packages/engine/src/composition/dsl.ts). `math`, `compare`, `logic`은 같은 선언을 레코드 식으로 옮긴다. |

`rows.compileQuery`와 기존 JSON의 동작, 오류와 통계는 그대로다. 내부에서 연결과 실행 시작을 나눠 새 계획과 공유한다.

## 검증

| 확인한 내용 | 테스트 |
| --- | --- |
| 지연성, 작성법별 동일 문서, 잘못된 참조의 위치, 계획 100회 재사용, 이름 충돌 | [operation](../../../../tests/operation.test.ts) |
| 기존 집계와 결과 비교, 최적화 조합 8가지, 무작위 변경 150회, 변경 거부와 해제 | [operation-execution](../../../../tests/operation-execution.test.ts) |
| 능력치 효과와 만료, 월드 복원, 두 월드 격리, 숲 분할 | [operation-domains](../../../../tests/operation-domains.test.ts) |
| 실제 게임의 항로별 전력 | [Saltwake](../../../../examples/saltwake/operation.test.ts) |

### 측정

> **측정 정정(2026-12-26)** — 아래는 당시 기록이다. 생성기가 그룹 수를 16으로 고정 출력했지만 시드 73의 초기 데이터에는 항로가 8개뿐이고 체력 0인 행이 없다. 실제 16개 그룹을 사용한 [재현 절차와 보정 결과](../v2/baseline.ko.md)를 함께 참고한다.

16개 그룹으로 필터·투영·집계한 [측정](../../../../tests/operation-bench.mjs)의 중앙값이다. Apple M1 Max, Node 24.18, 예열 20회, 60회 반복(한 행 변경은 600회)이며 단위는 ms다.

| 입력 행 | 기존 질의 | 새 계획, 전체 | 새 계획, 한 행 변경 |
| ---: | ---: | ---: | ---: |
| 16 | 0.026 | 0.026 | 0.016 |
| 1,000 | 0.68 | 0.36 | 0.017 |
| 20,000 | 14.7 | 7.3 | 0.017 |
| 100,000 | 77.7 | 40.4 | 0.018 |

- 전체 계산이 빨라진 이유는 스키마가 모든 값을 검사할 때 입력을 다시 훑지 않기 때문이다. `z.unknown()`이나 추가 열을 허용하는 스키마에서는 기존과 비슷하다.
- **단계 결합은 이 입력에서 빨라지지 않았다.** 끈 경우와의 차이가 측정 오차 안에 있다.
- 100,000행을 워커로 한 번 복사하는 데 41.6ms가 걸려 계산 시간과 비슷하다. 행 객체를 그대로 보내는 방식으로는 이득이 없다. 숫자 배열로 배치한 입력과 GPU는 측정하지 않았다.

```bash
node --import tsx tests/operation-bench.mjs --rows 20000
```

## 남은 일

- 표 두 개 이상의 변경을 한 실행에서 함께 따라가기
- 능력치 변경을 알림으로 받아 해당 행만 갱신하기. 지금은 `refresh()`로 다시 읽는다.
- CLI에서 저장한 연산을 직접 검증하고 측정하는 명령
- TypeScript 원본의 파일과 줄 번호 표시. 지금은 선언 안의 경로를 알려 준다.
