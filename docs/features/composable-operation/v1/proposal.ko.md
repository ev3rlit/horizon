# Composable Operation & Execution Plan Architecture

**한 번 선언한 계산을 여러 방식으로 합성하고, 한 번 컴파일한 계획을 서로 다른 세계에서 독립적으로 실행한다.**

> 2026-12-26 · 검토용 RFC · 엔진 핵심 피처
>
> 이전 감사 기준 `f0f9fe4`와 조사 시점 `main`의 HEAD `f0f9fe44cb1e311a54f6f6ed62ac24d3c7316c55`가 일치한다. 소스 링크는 기존 미커밋 변경을 포함한 작업 트리를 기준으로 한다. **현행**은 확인한 구현, **제안**과 **후보**는 도입할 계약이다. 별도 표시가 없는 설계와 수용 기준도 제안이다.

[설계 헌법](../../../../rules/constitution/README.md) · [결정 이력](../../../records/history.ko.md) · [피처 목록](../../README.md) · [선언형 집계](../../aggregation/README.md) · [멀티 월드](../../multi-world-runtime/README.md) · [Gameplay Ability System](../../gameplay-ability-system/README.md)

## 1. 목표와 비목표

항로에 살아 있는 함선의 체력을 합산한다. 전투 AI는 매 의사결정 시점에, HUD는 값이 바뀔 때, 밸런스 도구는 저장된 편성표를 열 때 이 계산을 쓴다. 세 곳이 공유하는 것은 **어떤 함선을 골라 무엇을 더하는가**다. 어느 세계를 읽고 언제 다시 계산하며 누구에게 알릴지는 소비자마다 다르다.

### 목표

- `filter → map → sum`을 입력이 없는 상태에서도 작성·저장·검증할 수 있게 한다. 중간 컬렉션, 집계한 숫자, 실패를 다루는 선언을 다음 합성의 입력으로 쓸 수 있어야 한다.
- 직접 호출, 범용 함수 합성, JSON·YAML에서 동일한 계산은 동일한 의미 IR로 만든다. 원본 위치와 합성 경로는 별도로 보존한다.
- 실행 계획은 재사용하고 월드의 값·권한·시간·난수·구독·통계는 격리한다. 실행 전략이 달라져도 결과, 실패, 순서와 외부 효과를 보존한다.
- 새 도메인이 기존 타입과 실행기를 연결하는 비용을 줄인다. 첫 증거는 기존 집계와의 차등 테스트, 두 번째 증거는 식생과 능력치의 재사용이다.

### 비목표와 중복 금지

기존 record 실행기, 게임 링커, 스케줄러, GAS 집계기, 모델 컴파일러를 유지한다. 공통 인터프리터를 하나 더 만들거나 모든 도메인의 저장 형식을 일괄 교체하지 않는다. 컬렉션 전용 `pipe`·커링·체인 객체, 같은 연산의 즉시 계산판, 두 번째 수기 함수 목록도 추가하지 않는다. GPU 지원이나 속도 향상을 전제하지 않는다. [헌법 §5.1·§15.1](../../../../rules/constitution/README.md)에 따라 기존 합성으로 표현되지 않는 의미부터 입증한다.

## 2. 전체 아키텍처와 상태의 소유자

```text
TS / JSON / YAML / Editor / AI
        │  Declaration<T>         작성한 표현과 출처
        ▼
    Semantic IR                  타입, 참조, 의존성과 효과가 있는 DAG
        │  Compiler               검증, 분석, 변환, 기존 실행기에 연결
        ▼
    ExecutionPlan<T> ──────┬───────────────┐
                           ▼               ▼
                      Context A       Context B
                           │               │
                      Execution A     Execution B
                           ▼               ▼
                      Result A        Result B
```

| 경계 | 받아서 만드는 것 | 가변 상태의 수명 |
| --- | --- | --- |
| Declaration | 입력 참조와 함수 본문으로 불변 선언을 작성한다. | 빌더의 임시 변수는 작성 완료와 함께 소멸한다. |
| IR | 서로 다른 표기를 같은 노드·슬롯·범위로 표현한다. | 원본과 분리한 데이터만 남긴다. |
| Compiler | 등록된 스키마와 대상 역량으로 실행 계획 또는 진단을 만든다. | 해석 표와 분석 작업 공간은 컴파일 단위다. |
| Plan | 검증된 레이아웃, 실행 순서, 커널과 세션 생성 방법을 담는다. | 특정 세계의 현재 값을 보유하지 않는다. |
| Context | 권한이 있는 입력·서비스와 버전을 공급한다. | 월드 인스턴스 또는 독립 평가 세션에 귀속된다. |
| Execution | 특정 판본을 읽고 실행한 뒤 결과와 허용된 효과를 확정한다. | 프레임과 임시 버퍼는 호출 단위, 증분 인덱스와 구독은 세션 단위다. |

목표 호출 순서는 `declaration → compile(declaration, target) → plan → execute(plan, context)`다. 아래는 성공·실패를 [기존 Result](../../../../packages/engine/src/result.ts)로 전달하는 목표 문법이다. `target`은 입력 스키마와 실행 역량을 제공하고 `battle`과 `preview`는 각각 실제 입력을 제공한다.

```ts
const compiled = operation.compile(reused, target) // 5.4절의 선언
if (compiled.ok) {
  const inBattle = operation.execute(compiled.value, battle)
  const inPreview = operation.execute(compiled.value, preview)
}
```

모든 작성 함수는 선언만 만든다. 작성 중 콜백을 호출해 본문 데이터를 만드는 일과 실제 행을 순회해 본문을 평가하는 일을 구분한다. 컴파일은 월드를 열거나 구독하지 않는다. 상수의 등가 치환은 12장의 제한을 따른다. 현행 [compileGame과 GamePlan](../../../../packages/engine/src/composition/simulation.ts#L191), [WorldPlan.create](../../../../packages/engine/src/worlds/plan.ts)가 이 분리의 선례다.

## 3. 패키지와 네임스페이스

[공개 경로](../../../../package.json)와 [엔진 폴더 결정](../../../records/history.ko.md)을 유지한다. 아래 왼쪽은 **의미별 이름 후보**다. 별도 npm 패키지나 같은 이름의 공개 경로가 모두 존재한다는 뜻은 아니다. 먼저 `packages/engine` 안에서 현행 모듈에 위임한다.

| 이름 | 현행 근거 | 맡을 일과 경계 |
| --- | --- | --- |
| `operation` | [composition 공개면](../../../../packages/engine/src/composition/index.ts), [declarations](../../../../packages/engine/src/declarations.ts), [result](../../../../packages/engine/src/result.ts) | 공통 선언 계약, 컴파일·실행 진입점과 진단. 구체적인 월드나 메시를 가져오지 않는다. |
| `collection` | [aggregation](../../../../packages/engine/src/composition/aggregation.ts), [record-language](../../../../packages/engine/src/composition/record-language.ts) | source-first 질의와 집계를 기존 행 언어에 연결한다. |
| `math` | [dsl](../../../../packages/engine/src/composition/dsl.ts), [algebra](../../../../packages/engine/src/composition/algebra.ts) | 산술·보간과 등록한 순수 수치 연산을 재노출한다. |
| `logic`, `compare` | [조건 선언](../../../../packages/engine/src/composition/dsl.ts), [레코드 식](../../../../packages/engine/src/composition/record-language.ts) | 논리·비교의 형식과 단락 평가, 동등성 규칙이 같은 경우에만 대응시킨다. |
| `vector`, `spatial` | [magnitude·coordinates](../../../../packages/engine/src/composition/algebra.ts#L292), [space](../../../../packages/engine/src/space.ts), [units](../../../../packages/engine/src/units/index.ts) | 차원·좌표계·길이 단위를 보존한다. 점, 방향, 법선은 별개다. |
| `field` | [FieldPlan](../../../../packages/engine/src/field/index.ts), [surface](../../../../packages/engine/src/field/surface.ts) | 기존 격자·높이·법선 읽기를 점 또는 배치 입력에 연결한다. |
| `geometry` | [modeling](../../../../packages/engine/src/modeling/index.ts), [woodland](../../../../packages/engine/src/woodland.ts) | 형상, 배치, 인스턴스의 연결을 제공한다. 식생 규칙은 사용 측이 합성한다. |
| `gameplay`, `worlds` | [abilities](../../../../packages/engine/src/gameplay/abilities/index.ts), [worlds](../../../../packages/engine/src/worlds/index.ts) | 도메인이 소유한 상태에 대한 읽기와 실행 기회를 제공한다. |

의존 방향은 도메인 어댑터가 공통 타입과 기존 실행기를 참조하는 쪽이다. 조립 지점이 어댑터를 주입한다. [@everlight/compose](../../../../packages/compose/src/index.ts)는 이미 `rows`를 `aggregation`으로 공개한다. 이 진입점은 호환 계층으로 유지한다. 이름이 겹치는 `map`(Result), `count`(관계), `field`(레코드 열과 공간 필드)는 루트에서 하나로 덮어쓰지 않는다.

## 4. 불변 Operation과 직렬화 가능한 DAG

### 타입과 데이터

다음은 제안하는 최소 타입의 윤곽이다. `SchemaRef<T>`는 버전이 있는 스키마 식별자와 타입 인자를 연결한다. `JsonOf<T>`는 그 스키마가 허용한 JSON 표현이다. 노드의 인자별 타입은 등록된 시그니처에서 생성하고, 이질적인 인자 배열은 저장 단계에서만 넓힌다.

```ts
type Operand<T> =
  | { readonly kind: 'literal', readonly value: JsonOf<T> }
  | { readonly kind: 'reference', readonly scope: 'input' | 'local' | 'resource',
      readonly path: readonly string[], readonly type: SchemaRef<T> }
  | Operation<T>

type Operation<T> = {
  readonly kind: 'operation'
  readonly id: string
  readonly version: number
  readonly args: readonly Operand<unknown>[]
  readonly options: JsonObject
  readonly output: SchemaRef<T>
}
```

- `T`는 실행 성공 시의 값이다. `Operation<number>`를 JavaScript 숫자로 암묵 변환하지 않는다. 원시 값을 받는 편의 호출은 literal로 감싼다. 문자열 리터럴과 이름 참조는 태그로 구별한다.
- 공개 경계에서 입력을 분리하고 중첩 데이터까지 동결한다. [checkTree·freeze](../../../../packages/engine/src/declarations.ts)를 활용해 비유한 수, 순환 객체, 함수, 런타임 핸들, 깊이·크기 초과를 거부한다. 선언에 함수 본문을 넣을 때는 매개변수, 바인딩과 본문 데이터만 저장한다.
- TypeScript 타입이 사라진 뒤에도 스키마·단위·좌표계·시간 기준을 검사한다. 로더는 `output`을 신뢰하지 않고 연산 계약에서 추론한 결과와 대조한다. 예를 들어 미터 단위 높이와 정규화한 적합도는 명시적인 변환 없이 합산할 수 없다.

### 공유와 순서

작성자는 중첩 표현과 이름 붙인 중간값을 자유롭게 섞는다. 저장 시 문서 버전, 루트 목록, 노드 표를 기록하고 중첩 연산은 노드 ID를 가리키는 간선으로 인코딩한다. 이 간선은 외부 입력을 읽는 `reference`와 구별한다. 노드 ID 중복·미해결 간선·순환은 경로와 함께 거부한다. 피드백은 이전 확정 시점의 상태를 명시적으로 읽는다.

같은 행 범위와 입력에서 공유한 순수 식은 여러 소비자가 참조할 수 있다. 서로 다른 행·분기·시점에 있는 식은 텍스트가 같아도 같은 평가가 아니다. 난수 한 번을 공유하려면 명시적으로 값에 바인딩한다. 두 번 요청한 난수나 효과를 객체 동일성만으로 합치지 않는다. 노드 번호·지역 변수 철자는 정규화하되 평가 순서와 공개 열 이름은 유지한다. 작성 위치는 의미 키에서 분리한 다대다 출처 표에 남긴다.

## 5. rows에서 collection으로

### 5.1. 작성 방식과 실행 의미를 분리한다

현행 [rows](../../../../packages/engine/src/composition/record-rules.ts)는 레코드 읽기·집계·명령을 함께 공개한다. [Step](../../../../packages/engine/src/composition/aggregation.ts#L15)은 `Value → Value`인 작성 함수이고 `Metric`은 집계 명세다. `rows.sum(hp)` 자체는 소스를 받지 않는다. `rows.reduce(rows.sum(hp))(input)`이 스칼라를 산출할 선언이다. 새 `collection`은 이 중 읽기와 변환을 source-first로 제공한다. 쓰기와 호스트 호출은 명시적인 효과로 남긴다.

| 목표 문법 | 실행 성공 시 결과 | 현행으로 내리는 방법 |
| --- | --- | --- |
| `filter(source, predicate)` | 순서와 중복을 보존한 부분열 | `rows.where(test)(from)` 또는 `select('filter', …)` |
| `map(source, selector)` | 원소당 한 값 | 일반 값은 `select('map', …)`, 레코드면 `rows.project(columns)(from)` |
| `flatMap(source, selector)` | 입력 순서, 이어서 내부 순서로 펼친 열 | `rows.flatMap(items)(from)` |
| `reduce(source, initial, step)` | 입력 순서로 누적한 값. 비면 초깃값 | 누적자와 행의 범위를 분리해 `rows.reduce(rows.fold(initial, body, 'acc'))(from)` |
| `groupBy(source, keys, measures)` | 키별 한 행. 최초 등장 순서 | 키와 지표를 `rows.groupBy(keys, metrics)(from)`으로 변환 |
| `summarize(source, measures)` | 전체를 요약한 한 레코드 | `rows.summarize(metrics)(from)` |
| `sum(source, selector)`, `avg(source, selector)` | 합계 또는 평균 | `rows.reduce(rows.sum(expr))(from)`, `rows.reduce(rows.avg(expr))(from)` |
| `count(source)` | 조건을 이미 만족한 행의 개수 | `rows.reduce(rows.count())(from)` |
| `min`, `max`, `distinct` | 극값 또는 첫 등장 순서의 고유값 | 같은 이름의 현행 지표를 reduce에 연결 |
| `sortBy(source, orders)`, `limit(source, n)`, `first(source)` | 안정 정렬, 앞부분, 첫 값 또는 null | 기존 정렬·제한·선택 연산을 적용 |

**전부 지연 선언이다.** 마지막 `sum`과 `count`도 각각 `Operation<number>`를 만든다(무단위 숫자 예). 지표 묶음의 `measures`는 그룹을 소스로 받는 동일한 연산을 가리킨다. 그룹별로 사용자 코드를 실행하지 않는다. 숫자열에 대한 선택자 생략은 항등 투영으로 정규화한다. 빈 입력에서 count와 sum은 0, avg·min·max는 null, distinct와 그룹 목록은 빈 배열이다. 물리량 합계의 빈 결과도 현행은 숫자 0이므로 타입에서 `Quantity<U> | 0`을 드러낸다. 단위 있는 영으로 바꾸려면 별도 변환을 선언한다.

### 5.2. 범용 합성의 실제 계약

| 확인한 함수 | 현재 의미와 사용 원칙 |
| --- | --- |
| [pipe](../../../../packages/engine/src/result.ts#L112) | 첫 값을 왼쪽부터 단항 함수에 넘긴다. 작성 시 전달하는 값은 선언이다. |
| [curry·partial](../../../../packages/engine/src/composition/functional.ts#L177) | 둘 다 **왼쪽부터** 바인딩한다. curry는 한 개씩 모으고 partial은 선행 인자들을 한꺼번에 고정한다. 일반 함수는 기본적으로 함수 길이, primitive는 옵션 한 자리와 매개변수 수, Lambda는 남은 매개변수 수를 쓴다. 선택·가변 인자는 필요한 개수를 명시한다. |
| [lambda·invoke](../../../../packages/engine/src/composition/functional.ts#L123) | lambda 빌더는 한 번 실행되어 데이터 본문을 만든다. Lambda에 대한 invoke는 남은 인자를 모두 받아 이름 포획을 피하며 전개한다. 문자열 이름은 호출 참조로 남는다. 현행 본문은 Expression·Condition·Effect 또는 효과 배열이고 인자는 Expression이다. 임의의 레코드 Value를 그대로 받을 수 없다. |
| [compose](../../../../packages/engine/src/composition/dsl.ts#L54) | `everlight-engine/composition`에서는 부품과 목록을 한 단계 펼쳐 순서를 보존한 동결 목록을 만든다. [@everlight/compose의 동명 함수](../../../../packages/compose/src/module.ts#L58)는 모듈을 만든다. 함수 적용 순서는 pipe로 표현한다. |

`filter(source, predicate)`의 첫 인자는 반드시 source다. 미리 정해 둔 조건을 여러 입력에 쓰려면 `source => filter(source, alive)`로 선언한다. 범용 `partial`에 **조건을 먼저 받도록 직접 선언한** 함수의 첫 인자를 고정해도 된다. 컬렉션 전용 커링 규칙이나 인자 순서 추측은 금지한다.

### 5.3. 현행 소스로 실행 가능한 대조 예

저장소 루트에서 `node --import tsx --input-type=module`의 표준 입력으로 아래 두 JavaScript 블록을 순서대로 함께 실행할 수 있다. 지역 함수는 현행 문법과 목표 호출 순서의 대응을 보이기 위해서만 쓴다.

```js
import { rows, pipe, curry, partial, lambda, invoke, multiply, compose }
  from './packages/engine/src/composition/index.ts'

const input = rows.read('input')
const hp = rows.field('hp')
const alive = rows.op('lt', 0, hp)
const column = rows.fields({ hp })

// 현행 Value를 만드는 지역 함수다. 모두 고정 인자 수를 가진다.
const filter = (source, test) => rows.select('filter', source, 'row', test)
const map = (source, by) => rows.select('map', source, 'row', by)
const sum = (source, by) => rows.reduce(rows.sum(by))(source)

const selected = filter(input, alive)
const direct = sum(map(selected, column), hp)

const piped = pipe(input,
  source => filter(source, alive),
  source => map(source, column),
  source => sum(source, hp))

const living = source => curry(filter)(source)(alive)
const projectHP = source => partial(map, source)(column)
const totalHP = source => pipe(source, living, projectHP, rows.reduce(rows.sum(hp)))
const reused = totalHP(input)

const scaled = lambda(['factor', 'value'], ({ factor, value }) => multiply(factor, value))
const twice = partial(scaled, 2)
const expressions = compose(invoke(twice, 3), curry(scaled)(2)(3))
```

`expressions`의 두 항목은 모두 `{ kind: 'multiply', left: 2, right: 3 }`이다. 6을 계산하지 않는다. `compose`는 이 두 선언을 묶는다. `direct`, `piped`, `reused`는 **현재도 동일한 레코드 Value**다. 다음 블록에서 명시적으로 컴파일한 뒤 `read` 또는 `materialize`로 평가한다.

```js
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
assert.deepEqual(direct, piped)
assert.deepEqual(direct, reused)
assert.deepEqual(expressions[0], expressions[1])
assert.deepEqual(parse(stringify(direct)), direct)
assert.deepEqual(JSON.parse(JSON.stringify(direct)), direct)
const data = [{ id: 'a', hp: 12 }, { id: 'b', hp: 0 }, { id: 'c', hp: 8 }]
for (const fuse of [false, true]) {
  const query = rows.compileQuery({ value: direct }, { fuse })
  assert.equal(query.read(data), 20)
  assert.equal(query.read([]), 0)
  const table = rows.track(data)
  const view = query.materialize(table)
  assert.equal(view.read(), 20)
  table.commit([{ id: 'b', patch: { hp: 4 } }])
  assert.equal(view.read(), 24)
  assert.equal(query.read([data[0], { id: 'b', hp: 4 }, data[2]]), view.read())
  assert.equal(query.analysis.fused, fuse ? 2 : 0)
  assert.equal(view.statistics().scanned, 4)
  view.dispose()
  table.dispose()
}
```

### 5.4. 목표 공개 문법과 정규형

다음 블록은 **신규 후보**다. `fleet`은 `{ id: string, hp: number }[]` 타입의 외부 입력 참조다. `ship`은 행 스키마, `alive`와 `column`은 행 범위에서 작성한 직렬화 가능한 조건과 투영이다. 초기 어댑터는 위 예의 `rows.op`, `rows.field`, `rows.fields`를 검증해 사용한다. 일반 함수 데이터가 필요하면 기존 Lambda의 타입·치환 규칙을 공통으로 확장한다.

```ts
const fleet = operation.input('input', collection.of(ship))
const hp = rows.field('hp')
const alive = rows.op('lt', 0, hp)
const column = rows.fields({ hp })

const selected = collection.filter(fleet, alive)
const projected = collection.map(selected, column)
const direct = collection.sum(projected, hp)

const piped = pipe(fleet,
  source => collection.filter(source, alive),
  source => collection.map(source, column),
  source => collection.sum(source, hp))

const living = source => collection.filter(source, alive)
const projectHP = source => collection.map(source, column)
const sumHP = source => collection.sum(source, hp)
const livingHP = source => pipe(source, living, projectHP, sumHP)
const reused = livingHP(fleet)
```

세 루트의 정규형을 아래처럼 비교한다. 표현을 짧게 하려고 타입과 버전은 생략했다. 각 `$0`은 해당 연산이 도입한 행 범위의 첫 슬롯이다.

```text
n0 = reference(input)
n1 = collection.filter(n0, row => lt(0, lookup($0, "hp")))
n2 = collection.map(n1, row => fields({hp: lookup($0, "hp")}))
n3 = collection.sum(n2, row => lookup($0, "hp"))
root = n3
```

작성용 화살표는 저장되지 않는다. 위 표기의 `row =>`는 지역 바인딩을 뜻한다. 비교 대상은 최적화 **전** 노드 표와 루트다. 공개 표기만 다른 세 입력을 동일한 노드 표로 만들고, 기존 실행기에는 `get(aggregate(group=null, metrics.result=sum(hp), from=map(filter(input))), "result")` 형태의 Value를 준다. 이때 투영 후의 hp는 원본 행을 다시 읽지 않는다.

### 5.5. 실행 경로와 이름 충돌

현행 [rows.compileQuery](../../../../packages/engine/src/composition/aggregate-query.ts#L23)는 `{ value, data?, views? }`를 검사하고 `result` 뷰를 붙여 [compileRecords](../../../../packages/engine/src/composition/record-plan.ts#L100)를 호출한다. 따라서 `result`라는 사용자 뷰는 거부한다. 필터·투영·펼치기와 [aggregatePlan](../../../../packages/engine/src/composition/aggregation-plan.ts#L111)을 그대로 쓴다. 게임 내부에서는 [rows.rules](../../../../packages/engine/src/composition/record-rules.ts)가 같은 컴파일러에 명령과 포트를 연결한다. 임의 콜백을 직렬화하거나 포트를 순수 질의 안으로 옮기지 않는다.

기존 [everlight-engine/collections](../../../../packages/engine/src/collections.ts)의 `map(key, value, options)`과 `array(element, options)`는 **저장 타입 스키마**다. 이름, 반환 타입, 기존 JSON과 import 경로를 유지한다. 새 단수형 `collection.map(source, selector)`은 값 변환 선언이다. 자동 단복수 별칭과 루트 와일드카드 재수출을 피하고, 같은 파일에서 두 이름을 가져오는 타입 검사와 카탈로그의 정확한 경로 조회를 수용 조건으로 둔다.

## 6. 기존 primitive·algebra·카탈로그를 잇는 레지스트리

현행 [primitive](../../../../packages/engine/src/composition/algebra.ts#L100)는 옵션과 수치 인자를 받아 버전이 있는 Call을 선언한다. 호스트가 제공한 bind는 컴파일 시 수치 평가기를 준비한다. [algebra](../../../../packages/engine/src/composition/algebra.ts#L181)는 ID 중복을 거부하고 resolve와 catalog를 제공한다. 내부 `Operation`은 바인더를 가진 구현 명세이므로 4장의 공개 데이터 타입과 분리한다.

| 정보 | 재사용하거나 보강할 원천 | 소비자 |
| --- | --- | --- |
| ID, 의미 버전, 매개변수 순서, 옵션 JSON Schema, 실패 코드·종류, 순수성 | 수치 연산은 `algebra.catalog()`에서 가져온다. | 참조 해석, 옵션 검증, 진단 |
| 모듈 경로, 시그니처, 별칭, 설명, 예시, 소스 | [capability 인덱스](../../../../packages/capability/src/compile.ts)와 [스키마](../../../../packages/capability/src/schema.ts)를 연결한다. | 작성 도구, CLI, AI |
| 제네릭 입출력, 단위·좌표계, null·빈 입력, 지역 범위, 순서 | 기존 도메인 스키마와 대조한 어댑터 메타데이터 후보 | 타입 추론, lowering |
| 읽기·쓰기 집합, 효과, 실패 가능성, 결정성, 비용 단서, 증분 전제 | 등록 시 선언하고 합성 시 자식의 속성과 합친다. | 최적화·배치·관측 |
| 지원 대상, 구현 버전, 바인더와 실행기 연결 | 신뢰한 호스트가 별도로 제공한다. 직렬화 대상에서 제외한다. | 링크와 캐시 무효화 |

예를 들어 `collection.sum`은 수치 primitive를 새로 등록하지 않고 합계 지표와 전체 집계의 조합으로 펼친다. `pure: true`만으로 무실패·결합법칙·GPU 호환을 추론하지 않는다. 등록 ID가 충돌하거나 요구 버전이 다르면 경로와 후보를 보고하고 중단한다. 기존·외부 패키지에 같은 계약을 적용한다. 카탈로그에 설명이 있어도 실행 권한이나 구현이 생기지는 않는다.

## 7. 컴파일러의 일곱 단계

| 단계 | 수행할 일 | 산출물과 중단 조건 |
| --- | --- | --- |
| normalize | 문서 버전과 크기를 확인하고 편의 함수, 기본 인자, 행 별칭, literal을 정규화한다. | 노드 표와 출처 표. 순환·중복 ID를 거부한다. |
| resolve | 연산 ID·버전, 명명 함수, 지역 슬롯, 입력·리소스 스키마를 연결한다. | 참조 표. 미정의·모호한 이름과 잘못된 포획은 실패다. |
| validate | 인자 수, 옵션, 타입, 단위, 좌표계, 시간 기준, 효과 허용 범위를 검사한다. | 정형 IR. 동적 행 검사가 필요하면 검사 위치를 남긴다. |
| analyze | 루트에서 의존성, 분기별 읽기·쓰기, 실패와 순서 제약, 키, 변경 전파 범위를 구한다. | 그래프와 실행 가능 정책. 확정할 수 없는 의존성은 보수적으로 넓힌다. |
| optimize | 증명 가능한 등가 변환만 적용하고 변경 전후 노드의 대응과 제외 사유를 기록한다. | 원본과 비교할 수 있는 최적화 IR. 변환을 끌 수 있다. |
| lower | 부분 그래프별로 레코드 Value, 게임 식, 필드 배치 또는 모델 입력을 생성한다. | 대상별 프로그램과 경계 타입. 의미가 다른 변환은 거부한다. |
| link | 기존 링커·검증된 바인더를 연결하고 슬롯과 세션 생성 방법을 고정한다. | 불변 계획 또는 실패. 실제 입력 스캔과 구독은 실행 시점까지 보류한다. |

[게임 함수 연결](../../../../packages/engine/src/composition/function-link.ts), [linkGame](../../../../packages/engine/src/composition/plan.ts#L1680), [레코드 컴파일](../../../../packages/engine/src/composition/record-plan.ts)을 호출하는 논리 단계다. 기존 컴파일러가 이미 하는 검사를 독립 구현으로 반복하지 않는다. 두 대상 사이에 값이 오갈 때만 표시 형식·소유권·평가 시점을 명시하는 어댑터를 둔다.

진단에는 기존 EngineIssue의 코드, 단계, 경로와 원인에 노드 ID와 원본 호출 경로를 연결한다. 예를 들어 투영에서 hp를 제거한 뒤 합산하면 알려진 열은 컴파일에서, 동적 행은 해당 행을 읽을 때 실패한다. 최적화 뒤에도 사용자는 작성한 선택자와 문제가 생긴 행을 찾을 수 있어야 한다.

## 8. 불변 계획의 재사용과 무효화

계획에는 출력 스키마, 입력 슬롯, 의존성과 실행 순서, 대상별 프로그램, 순수하게 준비한 구현 참조, 세션 생성 방법과 설명 자료가 있다. 직렬화·이식의 기준은 선언과 의미 IR이다. 연결된 함수, 프로세스 주소, GPU 핸들을 가진 계획을 다른 프로세스에 그대로 보내지 않는다. 수신 측에서 호환성을 확인하고 다시 연결한다.

**현행 경계에서 필요한 변경**이 있다. `rows.compileQuery`는 내부에서 곧바로 `plan.open(...)`을 호출하며, 반환한 `statistics`는 [open 안의 counters](../../../../packages/engine/src/composition/record-plan.ts#L485)를 가리킨다. 현재 반환 객체를 통째로 전역 캐시에 넣으면 다른 월드의 통계가 섞인다. 제안은 검증·`compileRecords`까지의 준비 결과를 공유하고, 각 세션에서 그 결과의 `open`을 호출하는 것이다. 기존 `compileQuery`는 같은 준비 경로로 자기 세션 하나를 여는 호환 진입점으로 둔다. 읽기 전용 포트 차단, 입력 검증과 `materialize` 연결도 유지한다.

| 층 | 키에 포함할 정보 | 다시 만들 때 |
| --- | --- | --- |
| 의미 IR | 문서·IR 버전, 정규화한 루트와 그래프, 상수와 옵션, 참조한 타입·함수 정의의 판본 | 의미나 스키마가 달라지면 영향받은 부분부터 다시 분석한다. |
| 연결된 계획 | 의미 키, 컴파일러·어댑터·등록 구현 버전, 입력 레이아웃, 대상 역량, 수치 모드, 최적화·계측 설정, 특수화한 정책 | 레이아웃, 구현 또는 대상 가정이 바뀌면 다시 링크한다. |
| 세션 결과 | 계획 키, 월드 ID와 세대, 권한 범위, 바인딩·리소스 판본, 실제 의존한 시간·입력 | 해당 값이나 가시성이 변하면 결과만 폐기하거나 증분 갱신한다. |

해시가 같은 경우 정규 표현도 비교한다. 순서가 의미 있는 배열, 지표 평가 순서와 분기 순서를 보존한다. 호출별 출처는 계획과 별도로 연결해 캐시 적중 시에도 올바른 파일을 가리킨다. 바인더 버전이 없으면 인스턴스 범위로 캐시를 제한한다. 런타임 값은 상수로 특수화한 경우에만 계획 키에 올린다.

[createGameCompiler](../../../../packages/engine/src/composition/simulation.ts#L282)가 마지막 성공본을 보존하는 방식을 따른다. 실패한 준비 결과는 성공본을 교체하지 않는다. 사용 중인 세션은 기존 계획을 끝까지 쓰고, 새 세션부터 새 계획을 사용한다. 오래된 계획을 다른 요청에 몰래 적용하지 않는다. 캐시에는 용량 한도와 참조 해제 규칙을 두고 계측으로 적중·재연결 이유를 확인한다.

## 9. Context와 실행 상태 격리

실행 컨텍스트는 [사용자 설정을 상속하는 context 모듈](../../../../packages/engine/src/context/index.ts)과 역할이 다르다. 언어·테마를 계산이 읽는다면 그 설정의 유효값과 버전을 바인딩으로 전달한다.

| 입력 | 계약 |
| --- | --- |
| bindings | 슬롯별로 타입을 검사한 스냅숏이나 변경 소스, 소유자, 판본, 가시성 범위를 제공한다. 필수 슬롯이 비면 실행 전에 거부한다. |
| resources | 읽기·쓰기 권한과 수명을 가진 테이블, FieldPlan, 모델, 호스트 포트를 제공한다. 이름을 아는 것만으로 접근할 수 없다. |
| clock | 월드의 확정 tick, 시간 기준과 필요한 간격을 공급한다. 프로파일러의 실제 경과 시간과 구분한다. |
| random | 재현 가능한 시드, 스트림 ID와 커서를 공급한다. 분기 또는 셀별 난수가 필요하면 분할 규칙을 명시한다. |
| observer | 시작·완료, 행 수, 실패와 확정 결과를 구독한다. 관측이 실행 순서나 난수 소비를 바꾸지 않는다. |
| execution state | 컨텍스트가 소유한 세션에 누적값, 인덱스, 캐시, 구독 해제 함수와 통계를 둔다. 호출마다 별도 locals, 임시 버퍼, 후보 쓰기 목록을 사용한다. |

실행은 권한과 판본을 고정하고 입력을 검증한 뒤 준비·평가·확정·발행 순으로 진행한다. 같은 세션에서 변경 중 재진입은 거부하고 독립 세션은 동시에 열 수 있다. 반환값은 분리된 불변 값 또는 수명이 표시된 읽기 전용 뷰다. 세션 종료 시 구독·대여 자원을 한 번만 해제한다. 월드 복원이나 같은 ID의 재생성 때 세대를 바꾸고 이전 비동기 응답을 폐기한다.

[rows.fromQuery와 fromCatalog](../../../../packages/engine/src/composition/aggregate-query.ts#L60)는 호출자가 가시성을 정하도록 한다. 숨은 행과 관계 끝점을 투영 전에 제거한다. 원본 데이터를 공유하더라도 권한이 다른 두 소비자의 캐시·진단·행 수는 공유하지 않는다.

## 10. 실행 정책과 기존 스케줄러

정책은 실행을 요청하는 시점, 갱신 방법, 배치, 재사용을 나눠 지정한다. 예를 들어 HUD는 reactive + incremental, 미리보기는 on demand + cached를 선택한다. 정책 기본값은 명시적 실행 요청 시 동기 전체 평가다.

| 정책 | 발동과 처리 | 제한 |
| --- | --- | --- |
| immediate | 호출자가 execute를 호출한 자리에서 한 번 평가한다. | 선언 함수나 compile에서 실행하지 않는다. |
| on demand | 소비자가 결과를 요청할 때 해당 루트의 필요한 부분만 평가한다. | 미사용 분기의 실패·효과를 앞당기지 않는다. |
| reactive | 관련 입력의 확정 알림을 같은 판본 단위로 합친다. | 이전 값과 다를 때 발행하고 구독 종료 시 분리한다. |
| fixed rate | 월드의 지정된 틱 간격마다 평가한다. | 일시정지·배속·따라잡기는 월드 시계와 예산을 따른다. |
| incremental | 변경 집합으로 이전 인덱스와 결과를 갱신한다. | 13장의 적격성 검사와 전체 재평가 경로가 필요하다. |
| parallel | 독립 구간을 분할하고 정해진 순서로 결과를 합친다. | 배치 힌트다. 쓰기 충돌·난수 순서·실패 우선순위를 보존해야 한다. |
| cached | 동일한 의존 판본의 성공 결과를 세션에서 재사용한다. | 버전 없는 읽기, 쓰기·외부 효과, 스트림 소비는 제외한다. |

[월드 스케줄러](../../../../packages/engine/src/worlds/scheduler.ts)는 한 번에 완전한 시뮬레이션 스텝을 진행하고 지연·우선순위·ID와 예산을 고려한다. [게임 타이머](../../../../packages/engine/src/composition/schedule.ts)와 [레코드 규칙의 clock](../../../../packages/engine/src/composition/record-rules.ts)은 월드 내부의 실행 시점을 맡는다. 해당 지점에 작업을 연결하고 별도 전역 타이머를 두지 않는다. 예산이 부족하면 확정 경계에서 미룬다. 같은 틱의 필수 효과를 임의로 생략하지 않는다.

요청 정책이 선택 사항이면 실제 선택과 배제 사유를 explain에 남긴다. 필수 정책을 만족할 수 없으면 실행 전에 진단한다. 기존 DSL의 `parallel`은 같은 시점의 효과 분기와 [분기별 실패 정보](../../../../packages/engine/src/composition/parallel.ts)를 표현한다. CPU 워커 사용 여부는 별도로 결정한다.

## 11. 효과 분류와 결정성

| 분류 | 드러낼 정보 | 허용되는 이동과 공유 |
| --- | --- | --- |
| pure | 입력, 수치 규약, 실패 가능성 | 동일한 평가 범위에서 결과와 실패가 보존될 때만 공유한다. |
| read | 자원, 필드, 가시성, 판본, 시계 | 같은 스냅숏 안에서만 공유한다. 앞선 쓰기를 가로지르지 않는다. |
| write | 대상 키·범위, 충돌 정책, 트랜잭션 | 읽기 이후 쓰기, 쓰기 이후 읽기, 쓰기 사이의 선후 관계를 고정한다. |
| effect | 이벤트·명령의 대상과 순번, 확정 조건 | 선언된 순서로 한 번씩 발행한다. 결과를 안 써도 제거하지 않는다. |
| IO | 포트, 권한, 실패·재시도·멱등성 | 외부 경계로 격리한다. 자동 재실행이나 취소 가능성을 가정하지 않는다. |
| random | 생성 방식, 시드·스트림, 소비 순번 또는 명시적 키 | 상태를 소비하는 추출은 순서를 고정한다. 키 기반 함수는 모든 입력이 명시된 경우에만 순수 식으로 다룬다. |

노드는 여러 분류를 함께 가질 수 있다. 합성한 선언은 자식의 읽기·쓰기와 발생 가능한 실패를 전파한다. 별칭이 불명확하면 같은 자원 전체가 충돌한다고 본다. 의존 간선과 명시한 순서를 먼저 적용하고 동률이면 선언 순번과 안정적인 행 키를 사용한다. 조건이 거짓이면 선택되지 않은 가지의 난수와 효과를 소비하지 않는다.

예를 들어 체력을 읽고 피해를 쓴 뒤 다시 읽는 규칙에서 두 읽기를 합치면 피격 후 값이 사라진다. 기존 실행기의 순차·원자 경계를 보존하고 중간 읽기가 어느 판본을 보는지 표시한다. 원자 구간의 준비 실패는 후보 값과 미발행 효과를 폐기한다. 이미 확정한 결과 뒤의 관측 실패는 확정 여부와 함께 보고한다. 되돌릴 수 없는 IO는 별도 전달 단계로 두고, 응답이 불명확할 때 임의 재시도하지 않는다. 결정적 재생에는 입력 순서, 시간, 난수 상태와 외부 응답 기록이 필요하다.

## 12. 최적화 단계와 부동소수점

현행 [게임 최적화 옵션](../../../../packages/engine/src/composition/optimization.ts)에는 `foldConstants`, `prunePredicates`, `reuseOperands`, `fuseArithmetic`이 있다. [레코드 stream](../../../../packages/engine/src/composition/record-plan.ts#L201)은 필터·투영·펼치기를 소비자와 결합할 수 있고 `fuse: false`로 끌 수 있다. 아래는 공통 계획에 적용할 순서다.

| 단계 | 허용 근거와 중단선 |
| --- | --- |
| 기준 실행 | 변환을 끈 기존 실행기를 비교 기준으로 둔다. 값, 순서, 최초 실패, 이벤트와 소비한 난수까지 기록한다. |
| 상수 접기와 DCE | 리터럴만 입력인 검증된 무실패 식을 같은 수치 규약의 상수로 치환한다. 도달하지 않는 가지나 관측되지 않는 무실패 순수 노드만 제거한다. 호스트 평가·월드 읽기를 컴파일로 당기지 않는다. |
| 공통 부분식 제거(CSE) | ID·버전·인자·옵션·타입·지역 범위·판본이 같고 평가 지점이 안전한 식만 공유한다. 별개인 오류 위치를 잃지 않는다. |
| 루프 결합(fusion) | 순서·행 별칭·오류 우선순위를 보존하는 구간만 한 번 순회한다. 정렬, 이름 붙인 뷰, 재사용하는 중간 결과는 경계 후보로 둔다. |
| 증분 실행 | 키와 의존 열을 알고 이전 기여를 제거할 수 있을 때만 인덱스를 유지한다. 작은 입력에서는 전체 실행 비용과 비교한다. |
| worker | 분할 가능한 순수 구간부터 시도한다. 직렬화·복사·합치기 비용과 실패 정렬 비용을 포함해 측정한다. |
| GPU | 배치된 수치·필드·기하 연산 중 정밀도와 기능을 충족하는 구간만 내린다. 전송·동기화·읽기 비용을 포함한다. 미지원 시 CPU 경로를 남긴다. |

루프 결합은 첫 오류를 바꿀 수 있다. 예를 들어 두 번째 행의 투영과 첫 행의 집계가 모두 실패한다면 단계별 실행과 행별 실행에서 먼저 만나는 오류가 다르다. 오류 순서를 증명하지 못하면 결합하지 않거나 기준 순서로 오류를 선택한다. 이 사례는 기존 경로에도 차등 검사한다.

[aggregate-sum](../../../../packages/engine/src/composition/aggregate-sum.ts)은 안전한 정수 경로를 사용하고 필요하면 binary64 값을 2⁻¹⁰⁷⁴ 단위의 정수로 합친 뒤 반올림한다. [집계기](../../../../packages/engine/src/composition/aggregation-plan.ts#L98)는 평균에서 반올림한 합계를 개수로 나눈다. 일반 좌측 fold, 임의 재결합, f32 누적으로 대체하면 상쇄·범위 오류가 달라질 수 있다. 기본 모드는 이 의미를 보존한다. 완화 모드는 허용 연산, 절대·상대 오차, 비유한 수 처리와 대상 장치를 명시적으로 선택한 경우에만 검토한다. 임계값 분기나 게임 규칙이 바뀌면 허용하지 않는다.

## 13. materialize와 변경 집합에 의한 증분 평가

### 현행 경로

1. [rows.track과 ChangeSet](../../../../packages/engine/src/composition/change-set.ts)은 안정적인 문자열 또는 안전한 정수 ID별로 전후 행, 순서, 변경 필드와 revision을 전달한다. [레코드 저널](../../../../packages/engine/src/composition/record-changes.ts)과 [ECS 변경 투영](../../../../packages/engine/src/composition/entity-changes.ts)도 확인할 대상이다.
2. `rows.compileQuery({ value }).materialize(source)`로 실행 세션을 연다. `compileQuery` 옵션에 `incremental`을 넣는 방식은 현재 거부된다. [compileIndex](../../../../packages/engine/src/composition/materialized.ts#L110)는 input에서 시작하는 행 지역 filter·map·flatMap, 그룹 또는 전체 집계와 허용된 정렬·고정 제한·첫 값 형태를 검사한다. 임의 fold와 숨은 비지역 읽기는 제외한다.
3. [materialize](../../../../packages/engine/src/composition/materialized.ts#L230)는 최초 기여와 그룹 인덱스를 만들고 변경 시 이전 기여를 뺀 뒤 새 기여를 더한다. 그룹 이동은 두 그룹을 갱신한다. 삭제는 저장된 기여를 사용한다. 동일 순서와 무관한 열만 바뀐 행은 생략할 수 있다.
4. 모든 참여자가 prepare를 마친 뒤 install하고 그 다음 notify한다. 준비 실패는 이전 판본을 유지한다. `statistics()`의 scanned·updated·affected·groups와 `dispose()`를 세션에서 다룬다. [rows.derive](../../../../packages/engine/src/composition/aggregate-query.ts)는 스냅숏을 commit하고 값이 달라지면 통지하는 별도 경로다.

### 제안하는 대체 경로

| 상황 | 처리 |
| --- | --- |
| 정적 분석에서 임의 fold·동적 제한·비지역 뷰 등으로 부적격 | 정책이 허용하면 동일한 순서의 승인된 전체 스냅숏에 `read(input, tick)`을 사용하고 원인을 기록한다. 증분 필수면 거부한다. |
| 초회 실행, 판본 누락, 키 정책·가시성·세대 변경 | 이전 기여를 사용하지 않는다. 새 판본의 전체 입력과 후속 변경을 일관되게 확보한 뒤 새 인덱스로 교체한다. |
| 변경 집합에 잘못된 키, 단위, 값 또는 권한 위반 | 데이터 오류를 그대로 보고한다. 전체 재계산으로 오류를 숨기지 않는다. |
| 전체 스냅숏을 제공할 수 없음 | 계산 불가와 필요한 바인딩을 보고한다. 부분 결과를 최신 값으로 발행하지 않는다. |

현행 `ChangeSource`에는 키 조회와 구독이 있으나 전체 순회 API는 없다. 따라서 대체 실행에는 같은 권한과 판본으로 정렬된 스냅숏을 주는 별도 바인딩이 필요하다. 기존 materialize가 자동으로 대체 실행한다고 가정하지 않는다. 초기화 중 변경이 도착하면 기준 판본 뒤의 변경만 순서대로 이어 붙이거나 일관된 새 판본에서 재시작한다.

## 14. PCG·기하·통계·모델링에서의 합성

### 식생 배치

현행 [treeHabitat와 conifers](../../../../packages/engine/src/woodland.ts)는 물 높이, 경사, 배수와 수목 한계선을 고려하고 구간별 격자와 시드로 배치한다. [SurfacePoint](../../../../packages/engine/src/field/surface.ts)는 공간, 위치와 법선을 제공한다. 이들을 근거로 적합도와 위치 생성을 분리한다. `distribute`와 `instancesFrom`은 현재 공개 함수로 확인되지 않은 **후보**다.

아래에서 `model`·`translate`·`cylinder`·`cone`은 [현행 모델링 선언](../../../../packages/engine/src/modeling/schema.ts#L79)이다. 나머지 연결은 목표 문법이다. `forestSurface`는 미터 단위의 Y축 위쪽 공간을 가진 표면 참조다. `site`는 각 후보점의 지역 참조다.

```ts
const pine = model(
  translate(0, 1, 0, cylinder({ radius: 0.12, height: 2 })),
  translate(0, 3, 0, cone({ radius: 1.2, height: 4 })),
)

const candidates = geometry.distribute(forestSurface, {
  method: 'jitteredGrid', spacing: meters(6), seed: 73, tile: tileId,
})
const suitable = logic.and(
  compare.above(site.height, waterLevel),
  compare.atLeast(site.normalY, 0.8),
  compare.atLeast(field.sample(habitat, spatial.toXZ(site.position)), 0.6),
)
const sites = collection.filter(candidates, suitable)
const forest = geometry.instancesFrom(sites, pine)
const treeCount = collection.count(sites)
const meanHeight = collection.avg(sites, site.height)
```

`distribute → filter → instancesFrom`을 실행하면 먼저 셀마다 후보점을 만들고 표면의 위치·법선을 읽는다. 경계 셀은 반열린 타일 구간에 한 번만 귀속시킨다. 세계 격자 좌표와 시드, 규칙 버전으로 점의 안정적인 키를 만들고 필터를 통과해도 키를 유지한다. 표면의 3차원 위치를 평면 필드의 x·z로 읽는 변환은 공간이 일치할 때만 허용한다. 다른 좌표계는 변환 선언이 필요하다.

`instancesFrom`은 [compileModel](../../../../packages/engine/src/modeling/compile.ts#L99)로 준비한 모델의 형상과 지역 변환을 재사용한다. 사이트의 위치·방향·배율을 모델의 지역 행렬과 합성해 인스턴스 배치를 만든다. 모델링 단위와 월드 길이 단위의 대응을 바인딩에서 확인한다. 원뿔과 줄기는 별도 형상이므로 나무 수는 형상 인스턴스 수가 아니라 통과한 사이트 수다. 같은 사이트를 바위나 표지판 배치에도 쓸 수 있어야 한다.

### 통계와 검증

`treeCount`와 `meanHeight`는 동일한 sites를 공유하는 별도 루트다. 여기서 평균은 나무 키가 아닌 **지면 고도의 평균**이다. 지면 고도 10m, 14m의 두 점만 통과하면 개수는 2, 평균 고도는 12m다. 통과한 점이 없으면 0과 null이다. 먼저 승인한 좌표·시드로 전체 타일과 분할 타일의 키 집합, 행 순서, 변환과 통계를 대조한다. 영역 필드가 바뀌면 표본을 읽는 이웃 범위까지 무효화한다. 영향 범위를 모르면 타일 전체를 다시 평가한다.

[Saltwake의 threatByLane](../../../../examples/saltwake/game.ts#L225)은 실제로 도착 예정 편성과 함종 카탈로그를 결합해 항로별 개수·합·평균·최댓값을 구한다. 같은 집계에 현재 함선 스냅숏을 연결하면 남은 체력을 구할 수 있다. 출항 체력과 현재 체력의 차이는 바인딩과 열의 의미에 남겨 둔다.

## 15. GAS의 기존 집계기와 능력치 읽기

[aggregate와 AttributeModel.stage](../../../../packages/engine/src/gameplay/abilities/attributes.ts)는 능력치 계산의 단일 기준이다. Add를 기본값에 더하고 MultiplyAdditive와 DivideAdditive의 기준 1에 대한 편차를 각각 누적한다. 이어 Multiply의 곱과 AddFinal을 적용하고 마지막 Override가 있으면 그 값이 우선한다. 유효하지 않은 제수 등은 Override가 있어도 검사한다. 동적 최댓값의 의존 순서, KeepRatio, 기본값과 현재값의 범위 제한도 이 모델이 소유한다. 일반 sum과 reduce로 이 규칙을 재작성하지 않는다.

[AbilitySystem.readBase·read](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L2317)는 기본값과 현재값을 분리한다. [활성화 중 readAttribute](../../../../packages/engine/src/gameplay/abilities/runtime.ts#L4700)는 활성화 핸들을 검사하고 Result로 능력치 정보를 준다. 사용 가능한 범위 안에서만 이 읽기를 어댑터에 연결한다.

```ts
// 목표 선언. actors는 같은 판본에서 읽을 수 있는 대상 목록이다.
const hp = gameplay.attribute(actor, 'Health', 'current')
const base = gameplay.attribute(actor, 'Health', 'base')
const living = collection.filter(actors, compare.above(hp, 0))
const partyHP = collection.sum(living, hp)
const buffDelta = collection.map(actors, math.subtract(hp, base))
```

`actor`는 각 행의 대상 참조다. 의존 키에는 월드 세대, 대상, 능력치 ID와 읽기 종류를 넣는다. 변경 판본을 얻지 못하면 확정 시점에 투영한 스냅숏을 사용한다. 효과 적용·중첩·만료·해제 후 현재값이 바뀌면 해당 읽기를 무효화한다. 없는 능력치와 만료된 핸들을 0으로 처리하지 않는다. 메타 능력치나 아직 확정하지 않은 수정값을 일반 입력으로 노출하지 않는다. 능력치 쓰기와 태그·이벤트 처리는 기존 게임플레이 명령 경계에 남긴다.

## 16. AI와 CLI의 탐색·검증·설명·측정

현행 [함수 조회](../../../../packages/cli/src/functions.ts)는 빌드한 API 인덱스를 읽는다. [CLI 리소스 탐색](../../../../packages/cli/src/discovery.ts)은 등록한 동사와 스키마, 효과, 권한을 설명한다. CLI 명령의 operation과 계산 노드를 별개 ID 공간으로 관리한다. 저장소 루트에서 다음 조회로 기존 계약을 확인할 수 있다.

```sh
node --import tsx packages/cli/src/main.ts get function
node --import tsx packages/cli/src/main.ts get function --module composition
node --import tsx packages/cli/src/main.ts describe function pipe,curry,partial,lambda,invoke,compose,rows.compileQuery --json
```

제안하는 네 동작은 동일한 버전의 등록 정보와 컴파일 결과를 소비한다. 아래 이름은 목표 인터페이스이며 현재 CLI에 이 조합의 명령이 있다고 전제하지 않는다.

| 동작 | 사람과 AI에게 반환할 내용 | 실행 경계 |
| --- | --- | --- |
| describe | 정규 ID, 모듈과 별칭, 타입·제약·효과·실패, 소스 예시와 합성 전개 | 카탈로그만 조회한다. |
| validate | 스키마·단위·지역 범위·권한 요구, 경로별 오류, 남은 동적 검사 | 실제 세계를 읽거나 바꾸지 않는다. |
| explain | 루트부터 노드와 원본 위치, 읽기·쓰기, lowering 대상, 최적화 전후, 예상 정책과 대체 사유 | [GamePlan.explain](../../../../packages/engine/src/composition/simulation.ts#L217)과 질의 analysis를 연결한다. |
| profile | 입력 규모·판본, 준비 시간, 실행 분포, 스캔·갱신 행, 그룹, 캐시 적중과 대상별 비용 | 호출자가 제공한 격리 입력으로 명시적으로 실행한다. 외부 쓰기와 IO는 기본 차단한다. |

예를 들어 5장의 선언에 대해 explain은 `filter → map → aggregate`와 결합한 두 단계를 보여 주고 profile은 첫 세 행과 수정 한 행을 분리해 측정한다. 예상 비용을 실측 필드에 넣지 않는다. 오류에는 안정적인 코드, 원문 위치, 기대와 실제 타입을 제공하되 비공개 행과 포트 인자는 제외한다. 인덱스가 없거나 버전이 맞지 않으면 조회 실패로 보고한다. AI가 이를 기능 부재로 오인해 중복 함수를 만들지 않도록 한다.

## 17. 재사용, 마이그레이션과 호환성

| 기존 자산 | 유지하는 계약 | 옮기는 순서 |
| --- | --- | --- |
| [@everlight/compose의 where·project](../../../../packages/compose/src/module.ts#L195), `rows.pipe`와 Step | 함수의 인자 순서와 기존 Value 직렬화 | 같은 select로 내리는지 먼저 비교한 뒤 새 작성 예를 추가한다. |
| `rows.compileQuery`, `rows.rules`, `aggregation` 별칭 | 읽기·명령·오류·통계·뷰의 공개 형태 | 준비와 open의 공유 지점을 추출하고 기존 진입점으로 회귀 검사한다. |
| 기존 JSON·YAML, 저장된 게임, `collections` 스키마 | 기존 버전으로 읽고 쓰는 경로와 데이터 의미 | 새 문서 버전은 명시적으로 선택한다. 표현할 수 없는 노드는 역변환을 거부한다. |
| 게임·월드·시그널 | [게임 계획](../../../../packages/engine/src/composition/simulation.ts), [월드 생성](../../../../packages/engine/src/worlds/plan.ts), 기존 발행 경계 | 먼저 읽기 전용 소비자를 연결하고 이후 반응형 세션을 연결한다. |
| 수치·GAS·field·modeling | 각 도메인의 검증, 단위, 실패, 수명 | 읽기 어댑터부터 검증하고 새 primitive의 필요성은 따로 심사한다. |

기존 선언을 새 문법으로 강제 변환하지 않는다. 기존 편의 함수는 단계적으로 같은 하위 표현을 생성하게 한다. 옛 선언과 새 선언을 같은 스냅숏에서 비교하되 부수 효과는 중복 실행하지 않는다. 차이가 나면 새 경로의 도입을 중단하고 원본 선언과 기존 실행기를 사용한다. 폐기·저장 형식 변경은 사용자 범위와 이전 도구를 제시한 별도 결정이 필요하다. Studio 호환성 예외는 엔진 API와 기존 게임 데이터에 확대하지 않는다.

## 18. M0–M6 단계별 도입

| 단계 | 구현 범위 | 다음 단계의 진입 근거 |
| --- | --- | --- |
| M0 감사 | 현행 공개 경로·카탈로그·함수 바인딩·기존 스키마·실행 상태의 소유자를 기록한다. Saltwake와 5장 예시를 기준 자료로 고정한다. | 중복 후보별 기존 대안, 의미 차이, 수정 없이 실행할 대조군이 있다. |
| M1 core | Operation·Operand, 버전, 정규화·출처, 레지스트리 연결, compile과 execute의 최소 경계를 구현한다. | 단일 입력과 순수 식의 직렬화, 잘못된 참조 거부, 재사용과 상태 격리가 통과한다. |
| M2 collection | filter·map·sum으로 첫 경로를 완성한 뒤 count·avg·reduce·groupBy·정렬 등으로 넓힌다. | 세 작성법의 동일 IR, 현행 스냅숏과 오류 동등성, 두 세션의 통계 격리가 확인된다. |
| M3 inspection / optimization | describe·validate·explain·profile, 기준 실행 모드, 안전한 접기·CSE·DCE·결합을 연결한다. | 적용 및 보류 사유를 조회하고 변환별 차등 검사를 통과한다. |
| M4 reactive / multiworld | 기존 변경 소스와 스케줄러, GAS 읽기, 세대·권한·해제, 전체 재계산 경로를 연결한다. | 변경마다 전체 결과와 일치하고 월드 복원·종료 후 교차 통지가 없다. |
| M5 geometry | 필드 표본, 결정적 배치, 인스턴스, 통계 루트를 연결한다. | 분할 방식에 따른 경계 중복·누락이 없고 모델과 통계가 동일한 사이트를 가리킨다. |
| M6 advanced | [기존 월드 워커 풀](../../../../packages/engine/src/worlds/pool.ts)의 전달·취소 경험을 검토하고 연산 배치, SIMD·GPU 후보를 측정한다. | 기준 결과와 정밀도·실패 계약을 지키고 전송비 포함 실측 이득이 있는 대상만 채택한다. |

단계는 의존 순서다. M2 결과만으로 읽기 전용 질의를 사용할 수 있어야 한다. M6의 장치별 구현과 병렬 성능은 앞 단계의 성립 조건에 넣지 않는다.

## 19. 테스트와 수용 기준

기준 구현은 [함수 합성 테스트](../../../../tests/composition-functional.test.ts), [집계 테스트](../../../../tests/composition-aggregation.test.ts), [변경 집합 테스트](../../../../tests/composition-change-set.test.ts)다. 아래 명령은 **현행 대조군**을 검증한다. 제안 API의 검증은 구현 단계에서 아래 행별로 추가한다.

```sh
node --import tsx --test tests/composition-functional.test.ts tests/composition-aggregation.test.ts tests/composition-change-set.test.ts
```

| 검증할 불변식 | 재현 방법과 합격 기준 |
| --- | --- |
| 지연성 | 읽기, 시계, 난수 추출, 구독, 포트 호출에 계수를 붙인다. 선언·직렬화·컴파일까지 모두 0이고 실행 시 필요한 경로만 증가한다. |
| 직렬화와 합성 | 5장의 세 가지 작성법과 JSON·YAML 왕복으로 정규 노드 표를 비교한다. 공개 이름·공유 간선·스키마와 루트가 같고 함수 객체가 남지 않는다. |
| 타입과 참조 | 미정의 ID, 순환, 지역 변수 포획, 잘못된 버전·단위·공간, 누락 열과 잘못된 인자 수를 넣는다. 검출 가능한 최초 단계와 원문 경로가 맞아야 한다. |
| 계획 재사용 | 같은 타입의 입력값만 바꿔 100회 실행한다. 링크는 한 번이며 스키마·바인더 버전이나 수치 모드를 바꾸면 다시 준비한다. 실패한 변경은 성공본을 오염시키지 않는다. |
| 상태 격리 | 같은 계획으로 A와 B를 교차 실행한다. A의 수정·난수·구독·통계·종료가 B에 영향을 주지 않는다. 같은 ID의 새 세대에 늦은 응답이 도착해도 폐기한다. |
| 기존 동작 동등성 | 빈 입력, 중복·정렬 동률, 복합 키, null과 누락, 단위 변환, 임의 fold, Saltwake 편성표를 양쪽에서 읽는다. 값·순서·오류 코드와 경로를 대조한다. |
| 최적화 동등성 | 각 변환을 단독·조합으로 켜고 끈다. `[1e16, 1, -1e16]`의 합은 1이다. 분기 미실행, 복수 오류의 우선순위, 난수 소비와 효과 순서도 같아야 한다. |
| 증분과 대체 실행 | 고정 시드로 삽입·삭제·재삽입·그룹 이동·무관 열 변경을 섞는다. 매 확정 뒤 전체 read와 대조한다. 무관한 열의 추가 스캔은 0이고 부적격 fold는 대체 이유 또는 필수 정책 오류를 낸다. |
| 실패와 정리 | 준비 중 단위 오류, 중복 키, 구독자 예외, 취소·재진입·해제 후 읽기를 주입한다. 준비 실패로 판본이 변하지 않으며 확정 뒤 전달 오류로 재적용하지 않는다. |
| 도메인 연결 | GAS의 기본값·현재값·효과 만료·최댓값 변화를 기존 읽기와 비교한다. 식생은 동일 시드의 타일별 키, 개수, 위치와 고도를 전체 결과와 비교한다. |

성능 검증에서는 입력 행 수, 그룹 수, 수정 비율, 실행 환경, 시드, 예열과 반복 횟수를 고정한다. 컴파일, 첫 실행, 반복 실행, 갱신, 종료 비용을 나눠 중앙값·상위 지연·할당량을 보고한다. 기준 결과가 다른 측정은 채택하지 않는다. 결합 횟수와 스캔 감소만으로 속도 향상을 주장하지 않는다.

## 20. 헌법 추가 후보

[헌법 제14장](../../../../rules/constitution/README.md)의 합성 폐쇄성, 명시적 의존성과 효과, 통합 의미, 표현 독립성, 결정성과 관측 가능성을 실제 리뷰에서 판정하기 위한 문안이다. **헌법 변경은 이 RFC의 범위 밖이다.** 기존 조문으로 판단할 수 있는 항목은 검토 질문으로만 남긴다.

| 후보 문안 | 리뷰에서 요구할 증거 |
| --- | --- |
| 선언을 구성하는 동안 세계를 평가하거나 변경하지 않는다. | 입력이 없는 작성, 실행 이전 읽기·효과 0회 |
| 같은 의미의 합성은 작성 방식과 표기법이 달라도 같은 의미 표현으로 검증할 수 있어야 한다. | 직접 호출·pipe·재사용 함수의 정규형 대조, 원문 추적 |
| 실행 계획을 재사용할 때 독립 실행의 상태와 권한을 공유하지 않는다. | 두 세계의 교차 실행, 폐기와 복원 테스트 |
| 실행 전략을 바꾸어도 선언한 값·오류·효과·시간의 의미를 보존한다. | 기준 실행과 최적화·증분 실행의 차등 기록 |
| 새로운 어휘를 도입하기 전에 기존 합성으로 표현할 수 없는 의미를 보인다. | 기존 대안과 반례, 두 번째 사용처, §5.1의 일곱 기준 |

## 21. 최종 구조와 최초의 수직 구현 범위

```text
작성     기존 pipe / curry / partial / lambda / invoke / compose
         + source-first collection + 기존 도메인 선언
의미     Operation<T> / Operand<T> → 버전이 있는 DAG + 출처 표
준비     공통 검증·분석 → 도메인별 lowering → 기존 링커
공유     불변 ExecutionPlan<T> + 실행 세션 생성 방법
실행     Context별 open → 기존 실행기 → Result<T>와 확정된 효과
관측     동일한 ID로 카탈로그, 설명, 실행 통계를 연결
```

첫 구현은 **생존 함선의 체력 합계 하나를 두 세계에서 읽는 일**로 닫는다.

1. 5장의 현행 Value와 기대 결과를 먼저 고정한다. `input` 참조, 행의 hp 읽기, 0과의 비교, filter·map·sum만 지원한다. 사용자 정의 primitive와 새 실행기는 필요 없다.
2. 세 가지 작성법을 동일 IR로 만들고 JSON으로 저장했다가 읽는다. 각 원본 위치가 같은 논리 노드로 연결되는지 확인한다.
3. 기존 record 프로그램으로 내리고 한 번 준비한다. 두 컨텍스트가 별도 세션을 열게 한다. A의 체력 `[12, 0, 8]`은 20, B의 `[5]`는 5다.
4. A의 두 번째 값을 4로 바꾸고 다시 실행한다. A는 24, B는 5이며 B의 통계는 A의 실행으로 증가하지 않는다. A를 종료한 뒤에도 B를 실행할 수 있어야 한다.
5. 필수 열이 빠진 입력을 거부하고 직전 성공 결과와 진단의 출처를 확인한다. 기본 경로는 전체 평가다. M4에서 같은 사례를 변경 집합으로 반복해 최초 3행과 변경 1행만 스캔하는지 검증한다.

이 범위가 끝났다는 판단에는 동일 IR 비교, 기존 실행기와의 차등 결과, 링크 횟수와 세션별 읽기 기록이 필요하다. 그런 다음 같은 입력에 항로별 집계와 새 소비자를 붙여 코어 변경 없이 합성 범위가 넓어지는지 확인한다.
