# Collections v3 · 자주 쓰는 연산을 쉽게 조합하고 같은 계산을 함께 실행하기

**M0–M8.4 구현 · 2026-12-26** · 기준 `31c3b7b8` · [버전 안내](../README.md) · [설계 헌법 적용 원칙](../../../../AGENTS.md)

항로별 함선 목록으로 HUD에 표시할 카드와 AI가 읽을 전력 지표를 만든다. HUD는 함선의 이름과 체력만 필요하고, AI는 생존 수와 총 체력, 최대 체력을 함께 본다. 두 개발자가 따로 작성한 지표도 같은 입력과 조건을 사용하면 엔진이 함께 계산할 수 있어야 한다.

| 문서 | 내용 |
| --- | --- |
| [M8 설계](initial-open.ko.md) · [기준 측정](initial-open-baseline.ko.md) · [실행 기록](m8-results.ko.md) | 첫 개설 목표 달성. 일부 변경 p95의 기준 초과와 [병합 결정](../../../records/history.ko.md#연산과-실행-계획) |
| [구현 기록](progress.ko.md) · [측정 결과](measurements.ko.md) | 어떤 규칙을 켰고 어디서 이득이 줄어드는가 |
| [기술 제안서](proposal.ko.md) | 어떤 연산을 제공하고, 빈 입력·중복·순서·오류를 어떻게 다룰 것인가 |
| [단계별 구현 계획](development.ko.md) | 무엇부터 구현하고 어떤 테스트가 통과해야 기본 실행 경로에 넣을 것인가 |
| [실행한 v2 예제와 재현 명령](verification.ko.md) | 기존 함수만으로 어디까지 표현할 수 있고 어느 경우에 전체 계산으로 돌아가는가 |

## 지금 프로젝션을 쓰려면

다음은 **현재 공개 API**다. `rows.project`는 컬렉션의 각 행을 새 레코드로 만드는 단계다. `fields`는 레코드 하나의 각 필드에 들어갈 값을 선언한다. `collection.map`이 그 선언을 행마다 적용한다.

```ts
import { z } from 'zod'
import { rows } from 'everlight-engine/composition'
import { collection as c, field, fields, inputs } from 'everlight-engine/operation'

const schemas = {
  fleet: z.array(z.object({ id: z.string(), hp: z.number(), lane: z.string() })),
}
const { fleet } = inputs(schemas)
const columns = { ship: field<string>('id'), health: field<number>('hp') }

const cards = c.project(fleet, columns)
const expanded = c.map(fleet, fields(columns))
const sameCards = rows.pipe(fleet, rows.project(columns))
const health = c.map(fleet, field<number>('hp'))
const summary = fields({ count: c.count(fleet), total: c.sum(fleet, field<number>('hp')) })
```

입력 한 행이 `{ id: "N1", hp: 12, lane: "north" }`일 때의 실행 결과다. 위 코드는 식을 선언하며, [실행 예제](verification.ko.md)에서 컴파일과 입력 바인딩을 확인할 수 있다.

| 선언 | 결과 | 역할 |
| --- | --- | --- |
| `cards`, `expanded`, `sameCards` | `[{ ship: "N1", health: 12 }]` | 두 열을 선택하고 이름을 바꾼다 |
| `health` | `[12]` | 각 행을 숫자로 바꾼다 |
| `summary` | `{ count: 1, total: 12 }` | 두 집계 결과를 레코드 하나로 묶는다 |

세 가지 프로젝션은 같은 문서를 만든다. 열 전체를 새로 구성할 때는 `c.project`, 행마다 값 하나를 뽑을 때는 `c.map`을 쓴다. `fields`는 집계 결과를 비롯해 행이 없는 곳에서도 쓸 수 있다.

## 출항 편성에 쓰기

위 예제의 `fleet`과 `c`를 그대로 쓴다. 출항 가능한 함선을 골라 두 척씩 묶고 도크를 순서대로 배정한다. 우선 명단은 순서만 결정한다.

```ts
import { compare, list, lookup } from 'everlight-engine/operation'

const ready = compare.above(field<number>('hp'), 0)
const anyReady = c.some(fleet, ready)
const allReady = c.every(fleet, ready)
const duty = c.partition(fleet, ready)
const ids = c.map(lookup(duty, 'passed'), field<string>('id'))
const permitted = c.intersection(ids, list('N1', 'N2', 'S1'))
const first = c.intersection(list('N2'), permitted)
const dispatch = c.difference(c.union(first, permitted), list('S1'))
const waves = c.chunk(dispatch, 2)
const assignments = c.zip(dispatch, list('D1', 'D2'))
const byShip = c.keyBy(fleet, field<string>('id'))
const healthById = c.fromEntries(c.project(fleet, {
  key: field<string>('id'), value: field<number>('hp'),
}))
```

N1·S1·N2의 체력이 각각 12·0·4이면 `waves`는 `[['N2','N1']]`, `assignments`는 `[['N2','D1'],['N1','D2']]`다. [설치한 패키지로 저장하고 다시 여는 예제](../../../../tests/fixtures/operation-consumer.mts)에는 컴파일과 실행, 필드 이름 수정까지 들어 있다.

| 함수 | 계약 |
| --- | --- |
| `some`, `every`, `partition` | 빈 입력에서 각각 거짓·참·빈 목록 두 개다. 분류는 입력 순서와 중복을 지킨다 |
| `chunk`, `zip` | 크기는 양의 안전한 정수다. 마지막 짧은 묶음을 유지하고 두 목록의 대응은 짧은 쪽에서 끝낸다 |
| `union`, `intersection`, `difference` | 스칼라만 받는다. 합집합과 교집합은 첫 등장 순서, 차이는 왼쪽의 중복까지 유지한다 |
| `keyBy`, `fromEntries` | 문자열 키마다 마지막 값이 남는다. `__proto__`는 거부하고 없는 키의 `lookup`은 실패한다 |

## 적용 범위

- 기존 `some`과 `rows.project`를 유지하고 `collection`에 편의 함수 9개와 공통 연산 `fromEntries`를 추가했다.
- 같은 입력과 조건의 호환되는 건수·합계·최솟값·최댓값·평균은 함께 계산한다. 변경 표로 열었을 때 실제 유지 방식은 `session.mode`에서 확인한다. 분할·위치·집합·사전은 변경 시 전체 결과를 다시 만든다.
- `v3`는 기능 문서의 버전이다. 패키지 버전, [저장용 컬렉션 스키마](../../../../packages/engine/src/collections.ts), `Document.version = 1`은 유지했다. **`keyBy`와 `fromEntries`를 저장한 문서는 새 판독기가 필요하다.** 기존 판독기는 새 노드를 거부한다.
