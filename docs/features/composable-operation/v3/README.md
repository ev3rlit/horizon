# Collections v3 · 자주 쓰는 연산을 쉽게 조합하고 같은 계산을 함께 실행하기

**기술 제안 · 2026-12-26** · 기준 `31c3b7b8` · [버전 안내](../README.md) · [설계 헌법](../../../../rule/constitution.md)

항로별 함선 목록으로 HUD에 표시할 카드와 AI가 읽을 전력 지표를 만든다. HUD는 함선의 이름과 체력만 필요하고, AI는 생존 수와 총 체력, 최대 체력을 함께 본다. 두 개발자가 따로 작성한 지표도 같은 입력과 조건을 사용하면 엔진이 함께 계산할 수 있어야 한다.

| 문서 | 읽고 결정할 내용 |
| --- | --- |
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

const cards = c.map(fleet, fields(columns))
const sameCards = rows.pipe(fleet, rows.project(columns))
const health = c.map(fleet, field<number>('hp'))
const summary = fields({ count: c.count(fleet), total: c.sum(fleet, field<number>('hp')) })
```

입력 한 행이 `{ id: "N1", hp: 12, lane: "north" }`일 때의 실행 결과다. 위 코드는 식을 선언하며, [실행 예제](verification.ko.md)에서 컴파일과 입력 바인딩을 확인할 수 있다.

| 선언 | 결과 | 역할 |
| --- | --- | --- |
| `cards`, `sameCards` | `[{ ship: "N1", health: 12 }]` | 두 열을 선택하고 이름을 바꾼다 |
| `health` | `[12]` | 각 행을 숫자로 바꾼다 |
| `summary` | `{ count: 1, total: 12 }` | 두 집계 결과를 레코드 하나로 묶는다 |

`c.project(fleet, columns)`는 **v3 제안**이다. 기존 `map + fields`와 같은 선언을 생성해 검색과 타입 추론을 돕는다. 기존 `rows.project`와 `fields`는 계속 쓴다.

## 적용 범위

- **현재 지원** · `collection.some`, `rows.project`, `rows.facet`, `collection.groupBy`, `collection.summarize` 등을 재사용한다.
- **제안하는 공개 이름 9개** · `project`, `every`, `partition`, `chunk`, `zip`, `keyBy`, `intersection`, `difference`, `union`. 동적 키를 만드는 공통 연산이 추가로 필요한지는 별도 검토한다.
- **코어 우선 과제** · 독립적으로 작성한 세 지표도 명시적 집계처럼 한 번에 계산한다. 그 다음 분할·집합·위치 연산의 중간 결과와 반복 순회를 줄인다.

v3는 문서의 버전이다. 이 제안은 `everlight-engine/operation`과 [기존 집계 모듈](../../aggregation/README.md)을 대상으로 한다. [저장용 컬렉션 스키마](../../../../packages/engine/src/collections.ts), 패키지 버전, 저장 문서의 버전은 변경하지 않았다.
