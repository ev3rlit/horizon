# Collections v3 기술 제안서

**기술 제안과 구현 결정 · 2026-12-26** · [현재 API 예제](README.md) · [단계별 구현 계획](development.ko.md) · [재현 실험](verification.ko.md)

[구현 기록](progress.ko.md)과 [측정 결과](measurements.ko.md)에 각 후보의 적용 범위를 정리했다. 자동 필터 이동과 정렬 후 상위 일부만 유지하는 최적화는 보류했다.

## 1. 해결할 두 가지 문제

**작성할 때** 함선 한 척을 HUD 카드로 바꾸고, 생존 여부로 나누고, 출전 가능한 함선 ID만 남기는 작업에 매번 반복문과 임시 배열을 작성할 필요가 없어야 한다. 함수 하나를 꺼내 다른 식에 붙이거나 내부 구성을 펼쳐 일부만 바꿀 수 있어야 한다.

**실행할 때** 생존 수·총 체력·최대 체력을 세 사람이 따로 만든 경우와 한 사람이 집계로 묶은 경우의 처리 비용이 크게 다르다. [v2에서 다시 실행한 결과](verification.ko.md)에서 첫 행을 변경하면 독립식은 59,997건의 집계 입력을 처리하고 `summarize`는 원본 한 행의 기여분을 다시 계산했다. 같은 조건과 입력을 증명할 수 있다면 컴파일러가 두 표현을 같은 집계로 연결해야 한다.

두 문제는 함께 풀 수 있다. **제작자는 작은 함수를 조합하고, 저장 문서에는 계산의 의미를 남기며, 실행기는 안전한 범위에서 여러 계산을 묶는다.** 범용 쿼리 언어나 두 번째 실행기를 추가할 필요는 없다.

### 원자료에서 가져온 것

| 출발점 | 채택할 개념 | Everlight에 맞춘 선택 |
| --- | --- | --- |
| [Lodash의 컬렉션 연산과 지연 체인](https://lodash.com/docs/4.18.1) | 한 가지 일을 하는 짧은 함수, 순서를 보존하는 배열 변환, 가능한 구간의 순회 결합 | 빌더는 선언할 때 식을 만든다. 임의의 JavaScript 콜백을 저장하거나 월드마다 실행하지 않는다 |
| [MongoDB 집계 파이프라인](https://www.mongodb.com/docs/manual/core/aggregation-pipeline/) | 한 단계의 결과를 다음 단계의 입력으로 쓰며 [여러 누산기](https://www.mongodb.com/docs/manual/reference/operator/aggregation/group/)를 한 집계에서 실행 | 기존 `rows.pipe`와 `collection`을 공통 레코드 식으로 연결한다. 독립식에서도 동일한 집계를 찾아낸다 |
| [MongoDB의 단계 최적화](https://www.mongodb.com/docs/manual/core/aggregation-pipeline-optimization/) | 뒤쪽 필터가 어떤 열에 의존하는지 분석하고 필요한 위치까지 앞당김 | 열 의존성 외에 오류 위치, 호출 횟수, 결과 순서와 구독 이력까지 보존될 때만 이동한다 |
| [v2의 8개 기술 비교](../v2/proposal.ko.md) | Ranges·Rust의 필요한 만큼 읽기, Expression Templates·Eigen의 중간값 선택, LINQ·Spark·Polars의 식 분석과 계획 변환, JAX의 실행 경계 | 순회·공유·증분 전략의 변경은 같은 의미를 검증한 뒤 독립적으로 도입한다. 장치별 컴파일은 이번 범위에서 보류한다 |

## 2. 도메인과 실행 계약

| 의미 | 함대 편성 | 창고 출고 |
| --- | --- | --- |
| 상태와 순서 | 도착 순서의 함선, 함선 ID, 체력, 항로 | 접수 순서의 주문, 주문 ID, 수량, 창고 |
| 관계 | 허가된 ID와 현재 생존한 ID의 교집합 | 입고된 품목 중 출고 금지 목록에 없는 품목 |
| 규칙 | 체력이 0보다 크면 생존, 항로마다 수·합·최대 계산 | 잔량이 있으면 출고 후보, 창고마다 건수·수량·최대 계산 |
| 이벤트와 효과 | 한 척의 상태 변경을 확정한 뒤 AI와 HUD에 새 결과를 알림 | 출고 승인 후 작업 목록을 갱신하고 구독자에 통지 |
| 제약 | 같은 시점의 입력만 결합하고 동점은 입력 순서 유지 | 포장 단위는 양의 정수, 주문 순서는 명시적 |

연산은 값을 계산한다. 출격 명령이나 재고 차감은 별도 효과로 선언한다. 수량과 체력이 같은 숫자 타입이라도 서로 더하지 않는다. 단위 변환과 시간 기준 정렬은 명시하며 `zip`으로 서로 다른 시점의 입력을 자동 동기화하지 않는다.

[저장소 원칙](../../../../AGENTS.md)이 지정한 설계 헌법 제3.2·3.9·3.10절에 따라 편의 함수의 구성을 공개하고 외부 제작자도 같은 식으로 만들 수 있게 한다. 제3.12절과 제8장에 따라 계획과 원본 경로를 연결한다. 제14장과 작업본 제14.2절에 따라 월드가 없어도 실행할 수 있으며 시계·포트·입력 버전·구독·해제는 각 세션이 소유한다. 제5.1·15.1절에 따라 기존 합성으로 표현하지 못하는 의미를 확인한 뒤에만 기본 연산을 검토한다.

## 3. 프로젝션과 조건식

### 하나의 레코드와 여러 행

| 현재 표현 | 입력과 출력 | 쓰는 곳 |
| --- | --- | --- |
| `field('hp')` | 현재 행 → 한 값 | 원본 열 읽기 |
| `fields({ health: field('hp') })` | 현재 바인딩 → 레코드 한 개 | 새 열 이름과 값을 구성한다. 행 순회는 포함하지 않는다 |
| `c.map(fleet, fields(columns))` | 행 배열 → 레코드 배열 | 입력 한 행마다 새 레코드를 만든다 |
| `rows.project(columns)` | `Step` | `rows.pipe`에서 앞 단계의 모든 행에 같은 변환을 적용한다 |
| `fields({ n: c.count(fleet), hp: c.sum(fleet, hp) })` | 집계 두 개 → 한 레코드 | 행 바깥에서도 레코드를 구성한다 |

[현재 project 구현](../../../../packages/engine/src/composition/aggregation.ts#L32)은 `select('map', from, as, fields(columns))`를 만든다. [fields](../../../../packages/engine/src/operation/authoring.ts#L54)와 [map](../../../../packages/engine/src/operation/collection.ts#L30)은 그 두 부분을 따로 제공한다. [MongoDB의 $project](https://www.mongodb.com/docs/manual/reference/operator/aggregation/project/)에서 유용한 선택·이름 변경·계산 열을 가져온다. 출력에는 명시한 필드만 넣는다. `id`를 자동으로 유지하지 않고 `0`과 `1`은 숫자 리터럴이다. 누락 열은 기존 오류를 따른다.

**구현** · `c.project(source, columns)`를 `c.map(source, fields(columns))`로 펼친다. `columns`는 `fields`와 같은 이름별 `Operand`를 받고 필드별 결과 타입을 보존한다. `c.map`은 스칼라 반환이나 행 빌더가 필요할 때도 쓸 수 있다. 별도 노드, 포함·제외 문법, 새로운 실행 옵션은 추가하지 않는다. 아래는 **v3 문법**이며 `fleet`은 [현재 예제](README.md)의 입력이다.

```ts
const hp = field<number>('hp')
const ready = compare.above(hp, 0)
const cards = c.project(fleet, {
  ship: field<string>('id'),
  health: hp,
  canSail: ready,
})
const byStatus = c.partition(cards, field<boolean>('canSail'))
const sailing = lookup(byStatus, 'passed')
const batches = c.chunk(sailing, 4)
const allReady = c.every(fleet, ready)
```

`lookup`은 `everlight-engine/operation`의 기존 함수다. 예시의 세 척 N1·S1·N2에서 체력이 12·0·4라면 `sailing`에는 N1·N2 카드가 순서대로 남는다. `batches`에는 카드 두 장짜리 묶음 한 개가 들어가며 `allReady`는 거짓이다. 분할 결과를 호스트로 꺼내지 않고 다시 연산에 연결할 수 있다.

### 조건의 범위

| 형태 | 뜻 | 빈 입력 | 단락 평가 |
| --- | --- | --- | --- |
| `c.some(xs, p)` · 현재 | 하나라도 만족 | 거짓 | 첫 참에서 판정 종료 |
| `c.every(xs, p)` · v3 | 모두 만족 | 참 | 첫 거짓에서 판정 종료 |
| `logic.not(c.some(xs, p))` · 현재 | 하나도 만족하지 않음 | 참 | 첫 참에서 판정 종료 |
| `c.partition(xs, p)` · v3 | 두 목록으로 분리 | `{ passed: [], failed: [] }` | 전체 분류 |

`logic.and`와 `logic.or`는 고정된 조건 여러 개를 결합한다. `some`과 `every`는 입력 길이가 달라지는 목록을 검사한다. `every`는 같은 행 바인딩에서 `not(some(xs, not(p)))`로 펼친다. 빌더나 람다 자체에 `not`을 적용하지 않고 [선택자 해석](../../../../packages/engine/src/operation/authoring.ts)을 거친 본문을 부정한다. 기존 `some`의 참·거짓 판정과 호환한다. 새 예제와 타입은 불리언 선택자를 우선하며 기존 `some`의 허용 범위를 좁히지 않는다.

판정의 단락 평가와 앞 단계의 실행 생략은 다르다. 예를 들어 `every(map(...), p)`에서 첫 판정이 거짓이어도 원래 `map`의 뒤쪽 행이 실패하거나 포트를 읽는 경우 먼저 기존 순회 의미를 보존한다. [v2의 안전성 분석](../../../../packages/engine/src/operation/optimizer.ts#L167)이 허용하는 경우에만 원본 순회까지 멈춘다. 입력 검증은 항상 유지한다.

## 4. 새 연산의 결과와 경계

표에서 `T[]` 등은 실행 결과 타입을 뜻한다. 작성 중에는 `Operation<T[]>`처럼 식으로 감싼다. 입력은 읽기 전용이며 원본 순서와 원본 값을 변경하지 않는다.

### 분할과 위치 대응

| 함수 | 계약 | 경계 사례 |
| --- | --- | --- |
| `partition(xs, p)` → `{ passed: T[], failed: T[] }` | 입력 순서대로 행마다 한 번 판정한다. 중복된 행도 위치별로 한쪽에 정확히 한 번 들어간다 | `[3, 0, 3]`에 양수 조건을 쓰면 `{ passed: [3, 3], failed: [0] }` |
| `chunk(xs, size)` → `T[][]` | 앞에서부터 인접한 원소를 묶고 짧은 마지막 묶음은 유지한다 | `chunk([1,2,3], 2)` → `[[1,2],[3]]`. 빈 입력은 `[]`. 0·음수·소수·안전한 정수 범위 밖은 빈 입력에서도 거부 |
| `zip(left, right)` → `[A, B][]` | 두 입력을 왼쪽부터 한 번씩 평가하고 위치가 같은 항목을 짝짓는다. 짧은 쪽 길이에서 멈춘다 | `zip(['N','S'], [12])` → `[['N',12]]`. 한쪽이 비면 `[]`. 실제 `null`은 값으로 유지 |

- [Lodash partition](https://lodash.com/docs/4.18.1#partition)의 두 갈래에 이름을 붙여 `lookup`으로 재사용한다. 판정식과 원본을 담은 행을 만들고 [rows.facet](../../../../packages/engine/src/composition/aggregation.ts#L112)에 넘기면 동일 입력을 두 분기에서 읽을 수 있다. 원본에 `filter(p)`와 `filter(not(p))`를 따로 실행하면 포트가 두 번 호출될 수 있다.
- [Lodash chunk](https://lodash.com/docs/4.18.1#chunk)의 마지막 묶음 규칙을 따른다. 처음에는 크기를 선언 시 정하는 양의 안전한 정수로 제한한다. 실행 시 동적 크기와 오류 시점은 후속 검토 대상이다. 색인 생성은 기존 `range` 상한을 준수하고 마지막 끝점은 `start + min(size, length - start)`로 계산한다.
- [Lodash zip](https://lodash.com/docs/4.18.1#zip)과 달리 [MongoDB $zip 기본값](https://www.mongodb.com/docs/manual/reference/operator/aggregation/zip/)을 채택해 누락 위치에 `undefined`를 만들지 않는다. 무손실 대응이 필요한 작업은 길이를 먼저 검증해야 한다. 키가 같은 행을 연결하는 조인과는 별개다.

### 집합 연산

첫 버전은 두 목록과 [기존 distinct의 스칼라 규칙](../../../../packages/engine/src/composition/aggregation-plan.ts#L19)을 사용한다. 원소는 문자열·불리언·유한 숫자·`null`이다. `1`과 `"1"`은 다르며 `-0`과 `0`은 같은 키다. 객체·배열·단위 값은 ID 등 의미가 맞는 스칼라 열을 명시적으로 선택한 뒤 결합한다. 값 검사는 좌우 입력 모두에 적용하고 오류에는 입력 쪽과 원소 위치를 담는다.

`A = ['B','A','B','C']`, `B = ['C','D','C']`를 기준으로 한다.

| 함수 | 결과 | 순서·중복 규칙 | 기존 합성의 기준식 |
| --- | --- | --- | --- |
| `union(A, B)` | `['B','A','C','D']` | 왼쪽부터 이어 읽고 처음 나온 값만 유지 | `list` → `flatMap` → `distinct` |
| `intersection(A, B)` | `['C']` | 왼쪽 첫 등장 순서, 결과 중복 제거 | `distinct(A)` → `filter`와 오른쪽 `some` |
| `difference(A, B)` | `['B','A','B']` | 오른쪽에 없는 왼쪽 원소를 원래 개수대로 유지 | `filter(A, not(member(B)))` |

[MongoDB $setDifference](https://www.mongodb.com/docs/manual/reference/operator/aggregation/setDifference/)와 달리 [Lodash difference](https://lodash.com/docs/4.18.1#difference)의 왼쪽 중복 보존을 택한다. 주문 두 건을 한 건으로 줄이지 않기 위해서다. 수학적 차집합이 필요하면 `distinct(difference(A, B))`로 만든다. 오른쪽이 비면 `difference`는 왼쪽 그대로, `union`은 왼쪽의 고유값, `intersection`은 빈 목록이다. `intersection(A, A)`는 `distinct(A)`와 같다.

멤버십 검사를 위해 오른쪽을 매 행 다시 계산하지 않는다. `letIn`으로 두 목록을 한 번씩 묶고 양쪽 전체의 스칼라 유효성을 확인한다. 기존 식만으로 검사할 때는 오른쪽 `distinct`와 왼쪽 검증 결과를 명시적으로 평가한다. `difference`는 검증을 마쳐도 원본의 중복을 보존한다. 실행기는 같은 규칙의 멤버십 인덱스를 사용해도 된다. 인덱스의 순회 순서를 출력 순서로 사용하지 않는다.

### 집합 결과를 다음 단계에 연결하기

다음은 **v3 문법**이다. 생존 ID 중 출전이 허가된 함선을 구하고 우선 출전 명단 순으로 정렬한다. 허가 여부를 다시 확인하고 정비 대상을 제외한 뒤 사용 가능한 도크에 순서대로 배정한다. 모든 목록은 같은 시점의 스냅숏이다.

```ts
const activeIds = c.map(sailing, field<string>('ship'))
const authorized = c.intersection(activeIds, permittedIds)
const queue = c.union(priorityIds, authorized)
const dispatch = c.difference(c.intersection(queue, authorized), maintenanceIds)
const assignments = c.zip(dispatch, availableDocks)
```

예를 들어 생존·허가 목록이 모두 `['N1','N2']`, 우선 목록이 `['N2','S1']`, 정비 목록이 `['N1']`, 도크가 `['D1','D2']`라면 결과는 `[['N2','D1']]`이다. 우선권은 순서만 바꾸며 허가를 부여하지 않는다. 도크가 부족할 때 남는 함선을 처리할 규칙은 호출자가 별도로 선언한다.

### 키로 찾기

`keyBy(xs, key)`의 결과는 문자열 키의 사전인 `Operation<Partial<Record<string, T>>>`다. 처음에는 문자열 키만 받는다. 숫자를 문자열로 강제 변환하지 않는다. 중복 키는 [Lodash keyBy](https://lodash.com/docs/4.18.1#keyBy)처럼 입력 순서상 마지막 행을 선택한다. 중복을 허용하지 않는 원본 표의 ID 규칙은 별도로 유지한다.

```ts
// 두 척이 north에 있으면 입력 순서상 마지막 함선을 선택한다.
const lastShip = c.keyBy(fleet, field<string>('lane'))
const north = lookup(lastShip, 'north')
```

- 빈 입력은 `{}`다. `lookup`으로 없는 키를 읽으면 기존 누락 오류를 반환한다. 출력 사전의 열거 순서에는 의미를 부여하지 않는다. 순서가 필요한 질의는 입력 목록을 사용한다.
- 키가 누락됐거나 문자열이 아니거나 `__proto__`이면 해당 행에서 거부한다. 사전 생성과 조회는 자체 속성만 다룬다. `constructor`와 `toString`은 실제 데이터가 있을 때만 조회 가능해야 한다. 마지막 행을 삭제하면 그 직전의 같은 키가 다시 나타난다.
- [rows.valueFor](../../../../packages/engine/src/composition/aggregation.ts#L95)는 지정한 키를 찾아 한 값을 반환한다. `fields`의 출력 이름은 선언 시 결정된다. 두 방법 모두 실행 중 발견한 모든 키로 새 레코드를 만들기에는 부족하다.

**M5에서 공통 연산 `collection.fromEntries`를 채택했다.** `keyBy`는 `map`에서 행마다 `{ key, value }`를 만들고 `fromEntries`에 전달한다. 공개 함수만으로 같은 문서를 만들 수 있다. [타입과 동작 예제](../../../../tests/operation-keyed.test.ts)에서 두 식을 비교한다.

| 헌법 제5.1절 검토 | `fromEntries`의 통과 조건 |
| --- | --- |
| 원자성·독립성 | 문자열 키와 값의 순서 있는 목록을 사전 하나로 만든다. 함선, 월드, 표 ID를 알지 않는다 |
| 합성 가능성·직교성 | 키 선택은 `map`, 사전 구성은 이 연산, 읽기는 `lookup`이 담당한다. 창고 SKU별 최신 입고 기록에도 재사용한다 |
| 비중복성 | `fields`, `groupBy`, `valueFor`, `reduce` 조합으로 동적 속성 이름을 생성할 수 있는지 먼저 반례로 검증한다 |
| 예측 가능성·분석 가능성 | 중복·누락 정책, 순서 의존성, 출력 타입, 실패 경로를 노출한다. 선택자가 읽는 열과 외부 포트는 원본 식에서 추적한다 |

## 5. 실행 계획

### 기존 의미를 보존하는 변환

1. **작성과 정규화** · 현재 [collection](../../../../packages/engine/src/operation/collection.ts), [rows](../../../../packages/engine/src/composition/aggregation.ts), [함수 바인딩](../../../../packages/engine/src/operation/authoring.ts)을 사용한다. 선택자 빌더는 선언 시 한 번 실행하고 내부 변수는 상위 변수를 가리지 않게 한다. `letIn` 예시의 임시 이름을 공개 도우미에 하드코딩하지 않는다.
2. **검증과 출처** · [normalize](../../../../packages/engine/src/operation/normal.ts)와 [compile](../../../../packages/engine/src/operation/plan.ts)에서 원래 식을 먼저 검증한다. 정규화된 입력·필터·바인딩, 열, 필요 순서, 실패 가능성, 호출과 공유 소비자 정보를 노드별로 모은다. 생략 가능성과 반복 가능성을 구분한다. 모르는 식은 그대로 둔다.
3. **물리 실행 선택** · [기존 분석기](../../../../packages/engine/src/operation/optimizer.ts)의 두 지표 패턴을 같은 입력의 지표 목록으로 일반화한다. [프로젝션 분석](../../../../packages/engine/src/operation/projection.ts)과 순회 결합은 별도 규칙으로 유지한다. 변환 전후를 위한 새 문서 언어를 만들지 않는다.
4. **상태와 통지** · [세션](../../../../packages/engine/src/operation/session.ts)마다 구독과 인덱스를 소유한다. 일반 배열은 전체 계산, 변경 표는 [기존 증분 집계](../../../../packages/engine/src/composition/materialized.ts)가 증명한 경우에만 증분 실행한다. `zip`과 집합 연산의 입력 두 개는 우선 스냅숏으로 시험한다. 독립 변경 표 두 개의 동시 바인딩은 계속 거부한다.
5. **실패와 관찰** · [변경 집합](../../../../packages/engine/src/composition/change-set.ts)의 준비·설치·통지 순서를 유지한다. 한 참여자가 거부하면 모든 참여자의 값과 버전이 유지되고 통지는 없다. 설치 후 구독자 오류는 이미 확정된 값을 취소하지 않는다. 같은 버전의 순수 입력에서만 원래 실행 순서로 실패 위치를 복원한다. 재평가로 포트나 시계를 추가 호출하지 않는다.

### 첫 자동 통합 대상

```ts
// 두 표현 모두 현재 API다. 아래 두 식은 v3에서 같은 집계로 실행된다.
const independent = fields({
  ships: c.count(living),
  health: c.sum(living, hp),
  strongest: c.max(living, hp),
})
const summary = c.summarize(living, {
  ships: c.count,
  health: group => c.sum(group, hp),
  strongest: group => c.max(group, hp),
})
```

처음에는 최상위 레코드의 모든 필드가 같은 단일 입력·동일한 순수 필터를 쓰는 전체 집계일 때만 통합한다. `count`와 필수 유한 숫자 열의 `sum/min/max/avg`가 대상이다. 기존 합산 및 빈 입력 계약을 그대로 사용한다. 평균은 반올림한 소그룹 평균으로 대체하지 않는다. `sum(hp × 2)`는 곱셈의 범위 초과와 오류 순서까지 입증한 뒤 별도 단계로 맡긴다. 조건 분기, 임의 누적, 다른 필터, 포트, 시계, 추가 소비자, 혼합 단위는 첫 규칙에서 제외한다.

| 후보 | 의미 보존 조건 | 비교할 대조군 |
| --- | --- | --- |
| 분할 한 번 순회 | 행마다 원래 순서로 판정 한 번, 양쪽의 상대 순서 유지 | 판정 표식과 `facet` |
| 집합 멤버십 인덱스 | 양쪽 입력과 키의 검증 순서, 중복 개수, 첫 등장 유지 | 스칼라 검증 후 중첩 `some` |
| 위치 순회 | 입력을 한 번씩 읽고 중간 색인 배열만 생략 | `range + lookup` |
| 투영 전 필터 이동 | 읽는 원본 열이 확정되고 건너뛸 계산에 실패·효과가 없음 | 작성 순서로 전체 계산 |
| 정렬 후 상위 일부만 유지 | 동점 순서, 모든 정렬 키의 검증과 오류 순서 보존 | 안정 정렬 후 `limit` |

내부 진단에 적용 규칙, 원래 경로, 읽은 열, 거절 이유와 선택한 실행 방식을 기록한다. 공개 `explain()`은 기존 호환성을 유지하고 실제 변경 표 바인딩 결과는 `session.mode`로 확인한다. 벤치마크에서 이득이 재현되지 않는 후보는 적용하지 않는다.

## 6. 호환성과 범위

- `collection` 이름공간에 추가하는 방식을 우선한다. 기존 함수의 인자 순서·반환 타입·빈값 정책은 유지한다. `rows.facet`은 이미 [여러 파이프라인을 같은 입력에 적용](https://www.mongodb.com/docs/manual/reference/operator/aggregation/facet/)하는 기능이므로 새 이름을 중복 추가하지 않는다.
- `Document.version = 1`을 유지한다. 저장된 `{ fromEntries: ... }` 구문 자체로 새 기능을 식별한다. 이전 판독기는 이를 `schema.invalid`로 거부한다. 구버전과 문서를 교환할 때는 이 연산을 포함하는 `keyBy`와 `fromEntries`를 사용하기 전에 판독기를 갱신한다.
- `partition`, `zip`, `chunk`, 집합, 사전의 첫 구현은 정확한 전체 실행을 허용한다. 변경 행 하나가 뒤쪽 위치나 중복 키의 대표값을 바꿀 수 있다. 별도 증거 없이 증분 실행 가능하다고 설명하지 않는다.
- 다중 변경 표의 범용 조인, 윈도우 집계, 외부 DB 연결, 자동 하드웨어 선택은 이번 제안에서 보류한다. [v2의 공동 확정과 장치 실험](../v2/progress.ko.md)을 계속 대조군으로 쓴다.
