# Game Algebra와 오류 처리

[합성 사용법](composition.ko.md) · [오류 스키마](../../schemas/error.schema.json) · [게임 스키마](../../schemas/game.schema.json)

## 함수를 데이터로 만들고 나누어 적용하기

`lambda`는 매개변수와 본문을 JSON으로 남깁니다. `partial`은 앞의 인수를 먼저 채운 새 함수를, `curry`는 인수를 하나씩 받는 함수를 만듭니다. 남은 인수까지 모두 채우는 `invoke`는 기존 수식, 조건 또는 효과로 펼칩니다. 실행기는 직접 작성한 선언과 같은 데이터를 받습니다.

```js
import assert from 'node:assert/strict'
import {
  lambda, partial, curry, invoke, maximum, multiply, subtract, payload,
  game, entity, component, when, event, set, compileGame, ref,
} from 'everlight-engine/composition'

const damage = lambda(['armor', 'scale', 'attack'], ({ armor, scale, attack }) =>
  maximum(0, subtract(multiply(attack, scale), armor)))
const againstKnight = partial(damage, 3)
assert.deepEqual(againstKnight.parameters, ['scale', 'attack'])
assert.deepEqual(againstKnight.bound, { armor: 3 })

const critical = curry(againstKnight)(2)
const run = compileGame(game(entity('Knight', component('taken', 0),
  when(event('hit'), set('taken', critical(payload())))))).create()
run.send('hit', 10)
assert.equal(run.read(ref('Knight', 'taken')), 17)
run.dispose()
```

- 본문 콜백은 `lambda`를 부를 때 한 번 실행됩니다. 결과에는 콜백이 남지 않으므로 저장하거나 네트워크로 보낼 수 있습니다. 받은 쪽은 `readFunction`으로 검사합니다. 기능의 옵션 스키마에는 `functionSchema`를 사용합니다.
- 인수로는 수식만 받습니다. 본문은 매개변수를 `local(이름)`으로 읽으며, 선언하지 않은 이름이 있으면 `function.unbound`로 거부합니다. 본문의 `withValue`가 호출자의 지역 값과 같은 이름을 쓰면 안쪽 이름을 바꾸어 서로 섞이지 않게 합니다.
- `partial(add, 1)`처럼 TypeScript 함수와 `primitive`에도 사용할 수 있습니다. 이때 결과는 데이터가 아닌 작성용 함수입니다. `sequence`처럼 인수 개수가 정해지지 않은 함수에는 `curry(sequence, 2)`로 개수를 지정합니다.
- 같은 매개변수를 본문에서 여러 번 읽으면 인수의 수식도 그만큼 복제됩니다. 비용이 큰 수식은 `withValue`로 한 번 계산한 뒤 넘기세요.

### 게임 JSON에서 함수를 정의하고 호출하기

게임의 `functions`에 이름을 붙여 정의하고, 수식·조건·효과 자리에서 `invoke` 노드로 호출합니다. TypeScript 없이 JSON만으로 작성할 수 있습니다.

```json
{
  "version": 1,
  "functions": {
    "scaled": {
      "kind": "function",
      "parameters": ["amount", "rate"],
      "body": { "kind": "multiply", "left": { "kind": "local", "id": "amount" }, "right": { "kind": "local", "id": "rate" } }
    },
    "critical": {
      "kind": "function",
      "parameters": ["amount"],
      "bound": { "rate": 2 },
      "body": { "kind": "invoke", "function": "scaled", "args": [{ "kind": "local", "id": "amount" }, { "kind": "local", "id": "rate" }] }
    }
  },
  "entities": [{
    "kind": "entity",
    "id": "Knight",
    "components": [{ "kind": "component", "id": "taken", "initial": 0 }],
    "rules": [{
      "kind": "when",
      "trigger": { "kind": "event", "name": "hit" },
      "effects": [{
        "kind": "set",
        "target": { "kind": "ref", "component": "taken" },
        "value": { "kind": "invoke", "function": "critical", "args": [{ "kind": "payload" }] }
      }]
    }]
  }],
  "systems": []
}
```

TypeScript에서는 `functions({ critical: partial(damage, 3) })`를 `game(...)`에 합성하고 `invoke('critical', payload())`처럼 이름으로 호출합니다. 만들어지는 데이터는 같습니다. 여러 조각이 같은 이름을 정의하면 내용도 같아야 하며, 다르면 `composition.duplicate`로 거부합니다.

- **부분 적용도 데이터입니다.** 미리 채운 인수는 `bound`에 적습니다. `bound`의 수식에서는 바깥 지역 값을 읽을 수 없습니다.
- **호출할 수 있는 곳은 수식·조건·효과를 적는 모든 자리입니다.** 규칙, 파생 값, 타입의 `initialize`·`computed`·`constraints`, 질의의 `where`·`orderBy`, 실행 중에 추가하는 엔티티와 관찰식이 포함됩니다.
- **효과 목록을 반환하는 함수는 호출한 자리에 그 목록을 이어 붙입니다.** 직접 적은 것과 읽는 상태가 같습니다. 앞 효과의 결과를 뒤 효과가 읽어야 하면 본문을 `sequence`로 적습니다.
- **컴파일할 때 기존 선언으로 펼칩니다.** 실행 비용은 직접 적은 선언과 같습니다. `plan.ir`, 세이브와 스냅샷은 정의와 호출을 그대로 보존합니다.
- **오류는 작성한 위치를 가리킵니다.** 본문의 실수는 `functions.이름.body...`로, 인수의 실수는 호출한 자리로 보고합니다. 거쳐 온 호출은 `context.calls`에 담습니다. `plan.graph`와 실행 중 오류의 경로는 펼친 선언을 기준으로 하므로 `plan.declarationOf(path)`로 작성 위치를 찾습니다.

| 오류 코드 | 뜻 |
| --- | --- |
| `function.missing` | 정의하지 않은 함수를 호출했습니다. |
| `function.arity` | 인수의 개수가 다릅니다. |
| `function.result` | 수식 자리에서 조건 함수를 호출하는 등 결과의 종류가 다릅니다. |
| `function.cycle` | 함수가 자기 자신을 다시 호출합니다. 재귀는 지원하지 않습니다. |
| `function.unbound`, `function.duplicateParameter` | 선언하지 않은 지역 값을 읽거나 매개변수 이름이 겹칩니다. |
| `function.limit` | 펼친 결과가 선언의 크기·깊이 한도나 한 목록의 효과 64개를 넘습니다. |

플러그인은 자신의 조각에 정의한 함수만 호출할 수 있고, 본문의 읽기와 쓰기도 계약으로 검사합니다. 애니메이션 `marker`의 효과 자리에서는 함수를 호출할 수 없습니다(`animation.functionCall`). 본문이 재생 시계를 바꾸는지 그 단계에서 확인할 수 없기 때문입니다. 값 자리의 호출은 사용할 수 있습니다.

### 조건, 논리와 상태를 합성하는 함수

| 함수 | 펼친 의미 |
| --- | --- |
| `unless(c, ...effects)` | `guard(not(c), ...effects)` |
| `xor(a, b)`, `none(...cs)`, `atMost(v, max)` | `and`, `or`, `not`, `above`의 조합 |
| `match(guard(...), ..., otherwise(...))` | 처음으로 참인 경우 하나만 실행합니다. |
| `transition(state, from, to, ...effects)` | `state`가 `from`일 때만 `to`로 바꾸고 효과를 차례로 실행합니다. |
| `toggle(state)` | 0과 1을 서로 바꿉니다. |
| `subtract`, `negate`, `absolute`, `clampTo(v, bounds)` | `add`, `multiply`, `minimum`, `maximum`의 조합 |
| `easeIn`, `easeOut`, `smoothstep` | 0~1로 제한한 진행률에 곡선을 적용합니다. |

`sequence(guard(c, a), guard(not(c), b))`에서는 `a`가 `c`를 바꾸면 `b`까지 실행될 수 있습니다. `match`는 모든 조건을 같은 상태에서 판정하므로 한 경우만 실행합니다.

## 조건에 따라 값 고르기

`choose(조건, 참일 때의 값, 거짓일 때의 값)`은 수식입니다. 파생 값, 효과의 값, 질의의 정렬 기준처럼 수식을 적는 모든 자리에서 사용합니다. 실행할 효과를 고르는 `guard`, `match`와 달리 값만 고릅니다.

```js
import assert from 'node:assert/strict'
import {
  above, choose, compileGame, component, derive, divide, entity, equals, event, game, payload, ref, set, when,
} from 'everlight-engine/composition'

const world = compileGame(game(entity('Hero',
  component('hp', 100), component('done', 3), component('total', 0),
  derive('tier', choose(above(ref('hp'), 60), 3, choose(above(ref('hp'), 20), 2, 1))),
  derive('ratio', choose(equals(ref('total'), 0), 0, divide(ref('done'), ref('total')))),
  when(event('hp'), set('hp', payload())),
  when(event('total'), set('total', payload())),
))).create()

assert.equal(world.read(ref('Hero', 'tier')), 3)
assert.equal(world.read(ref('Hero', 'ratio')), 0)
world.send('hp', 50)
world.send('total', 4)
assert.equal(world.read(ref('Hero', 'tier')), 2)
assert.equal(world.read(ref('Hero', 'ratio')), 0.75)
```

```json
{ "kind": "choose", "condition": { "kind": "above", "left": { "kind": "ref", "component": "hp" }, "right": 60 }, "value": 3, "otherwise": 1 }
```

- 고른 쪽의 값만 계산합니다. 위 예처럼 0으로 나누는 경우를 피할 수 있습니다.
- 두 값은 모두 컴파일할 때 검사하고 의존성에 포함합니다. 단위가 있으면 서로 같아야 합니다.

## 난수로 값과 효과 고르기

난수는 `withValue`로 이름을 붙여야만 얻을 수 있습니다. 블록에 들어갈 때 한 번 뽑으며, 이름을 여러 번 읽거나 `wait` 뒤에 읽어도 같은 값입니다. 수식 안에는 직접 적을 수 없어서 파생 값이나 함수 인수에서 모르는 사이에 다시 뽑히지 않습니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, component, emit, entity, event, game, increment, local, negate, randomInteger, ref, when, withValue,
} from 'everlight-engine/composition'

const world = compileGame(game(entity('Hero', component('hp', 100),
  when(event('attack'), withValue('damage', randomInteger(8, 12),
    increment('hp', negate(local('damage'))),
    emit('hit', local('damage')),
  )),
))).create({ seed: 7 })

const [hit] = world.send('attack')
assert.ok(hit.value >= 8 && hit.value <= 12)
assert.equal(world.read(ref('Hero', 'hp')), 100 - hit.value)
```

| 함수 | 결과 |
| --- | --- |
| `randomBetween(min, max)` | `min` 이상 `max` 미만의 실수 |
| `randomInteger(min, max)` | `min`부터 `max`까지의 정수. 양 끝을 포함합니다. |
| `weighted(weight(70, ...), weight(30, ...))` | 가중치에 따라 효과 하나를 실행합니다. |
| `withWeighted(이름, [weight(1, 10), weight(2, 30)], ...effects)` | 가중치에 따라 고른 값에 이름을 붙입니다. |

```js
import assert from 'node:assert/strict'
import {
  compileGame, component, emit, entity, event, game, increment, weight, weighted, when,
} from 'everlight-engine/composition'

const world = compileGame(game(entity('Chest', component('gold', 0),
  when(event('open'), weighted(
    weight(70, emit('common', 1)),
    weight(25, [increment('gold', 5), emit('rare', 1)]),
    weight(5, emit('legend', 1)),
  )),
))).create({ seed: 7 })

const found = Array.from({ length: 1000 }, () => world.send('open')[0].name)
assert.ok(found.filter((name) => name === 'common').length > 600)
assert.ok(found.filter((name) => name === 'legend').length < 100)
```

- 범위와 가중치에는 수식을 적을 수 있습니다. 가중치는 다른 항목과의 비율이며 합이 100일 필요는 없습니다. 효과가 여럿이면 배열로 묶고, 적은 순서대로 실행합니다.
- `weighted`와 `withWeighted`는 난수 하나와 `guard`, `choose`를 합성한 선언입니다. 항목이 몇 개든 난수는 한 번 뽑습니다.
- 난수는 `chance`처럼 게임의 `seed`와 규칙별 난수열에서 나옵니다. 같은 시드와 입력은 같은 결과를 내고, 다른 규칙을 추가해도 기존 규칙의 결과가 바뀌지 않습니다. 세이브에는 뽑은 값과 난수열의 위치가 함께 남습니다.
- 되돌릴 수 없으므로 `atomic` 안에서는 뽑을 수 없습니다. `withValue`로 먼저 뽑고 그 안에 `atomic`을 적습니다.
- 범위가 비었거나 정수 범위가 2³²개를 넘으면 `random.range` 오류입니다. 상태에서 읽은 가중치가 모두 0 이하일 때도 같습니다. 난수를 뽑기 전에 실패하며 `recover`로 처리할 수 있습니다. 상수로 적은 가중치가 잘못되면 선언할 때 `weight.invalid`로 거부합니다.

## 같은 실패를 데이터로 처리하기

`compileGameResult`, `compileScenarioResult`, `run.trySend`와 `run.tryAdvanceTo`는 `{ok:true, value}` 또는 `{ok:false, error}`를 반환합니다. 기존 `compileGame`, `send`, `advanceTo`의 호출 방식은 유지됩니다. 예외를 받는 호스트는 `asIssue(error)`로 같은 데이터를 읽습니다. 실행 도중 이미 확정된 출력까지 받아야 하면 `onEmit`을 사용하세요. 직접 보낸 입력의 즉시 출력과 `onEmit`을 같은 장치에 중복 연결하지 마세요.

```js
import assert from 'node:assert/strict'
import {
  game, entity, component, compileGame, rule, when, event, sequence, emit,
  ref, payload, divide, atLeast, increment, set, ensure, atomic, recover, onError,
} from 'everlight-engine/composition'

const cast = atomic(sequence(
  ensure(atLeast(ref('mana'), 3), 'combat.insufficientMana'),
  increment('mana', -3),
  emit('sound'),
  set('damage', divide(10, payload())),
))
const action = recover(cast,
  onError({kind:'rejection', code:'combat.insufficientMana'}, emit('hint')))
const plan = compileGame(game(entity('Player',
  component('mana', 5), component('damage', 0), rule('cast', when(event('cast'), action)))))
const run = plan.create()
const attempt = run.trySend('cast', 0)
assert.equal(attempt.error.code, 'math.divideByZero')
assert.equal(run.read(ref('Player','mana')), 5)
assert.deepEqual(run.send('cast', 2).map(x => x.name), ['sound'])
assert.deepEqual(run.send('cast', 2).map(x => x.name), ['hint'])
```

| 표현 | 동작 |
| --- | --- |
| `guard(condition, ...body)` | 거짓이면 본문만 생략합니다. |
| `ensure(condition, code)`, `reject(code)` | 조건이 거짓일 때 또는 명시적으로 게임 규칙이 행동을 거부합니다. |
| `fail(code)` | 연산 실패를 알립니다. |
| `sequence(a,b)` | 먼저 확정한 a는 b가 실패해도 남습니다. 실패 단계에서 아직 확정하지 않은 출력과 대기 예약은 버립니다. |
| `atomic(sequence(a,b))` | 쓰기 대상과 연쇄 규칙이 바꿀 파생 값, 조건 진입 기록과 출력까지 한꺼번에 확정하거나 되돌립니다. |
| `recover(body, onError(selector, ...effects))` | 첫 일치 처리기가 성공하면 다음 단계로 진행합니다. 처리기도 실패하면 최초 원인이 `cause`에 연결됩니다. |
| `onError(error, handling)` 실행 관찰 옵션 | 처리기가 선택되면 `handled`, 호출자로 전파되면 `unhandled`를 받습니다. 선택한 처리기 자체가 실패할 수 있습니다. |

원자적 범위는 현재 틱의 수치 연산, 판정과 출력 요청을 지원합니다. `wait`, `chance`, `boost` 같은 예약 및 난수 사용은 간접 반응과 복구 경로까지 찾아 거부합니다. `emit`은 호스트 호출을 예약합니다. 호스트가 요청을 소비하는 시점은 확정 이후입니다. 구독자와 출력 수신기 중 하나가 실패해도 나머지 전달은 진행합니다. `delivery.failed`의 `context.committed`가 참이면 행동은 이미 확정되었습니다. 다시 시전하면 중복 처리됩니다.

`kind`는 `rejection`, `failure`, `cancelled`, `invariant`입니다. `phase`는 `validation`, `compile`, `runtime`, `effect`입니다. `code`와 `kind`로 분기하고 `message`는 표시용으로 사용합니다. 엔진 불변식 위반은 복구할 수 없으며 해당 실행을 중단합니다. `path`는 선언 경로, `context`는 틱·엔티티·규칙 등의 직렬화 가능한 정보입니다. `everlight-engine/result`의 `issue`, `ok`, `err`와 `pipe(input, map(f), flatMap(g))`는 그래픽 장치 없이 사용할 수 있습니다.

### 거부한 순간의 값을 남기기

반죽을 시작할 때 곡물 2를 따로 둡니다. 주문 수량과 수수료를 합쳐 5가 더 필요하지만, 그 시점에는 4만 남았습니다. 거래가 취소되면 재고는 6으로 돌아갑니다. 호출자는 거부 직후의 재고에서 원인을 추측할 필요 없이 `context.details`를 읽을 수 있습니다.

```js
import assert from 'node:assert/strict'
import {
  game, entity, component, compileGame, when, event, ref, payload, add,
  compose, detail, reason, atLeast, ensure, atomic, sequence, increment,
} from 'everlight-engine/composition'

const stock = ref('Mill', 'grain')
const price = add(payload(), 1)
const amounts = compose(detail('available', stock), detail('required', price))
const shortage = reason('mill.short', amounts, detail('ordered', payload()))
const sale = atomic(sequence(
  increment(stock, -2),
  ensure(atLeast(stock, price), shortage),
))
const plan = compileGame(game(entity('Mill', component('grain', 6), when(event('bake'), sale))))
const run = plan.create()
const result = run.trySend('bake', 4)
assert.equal(result.error.code, 'mill.short')
assert.deepEqual(result.error.context.details, {available: 4, required: 5, ordered: 4})
assert.equal(result.error.context.committed, false)
assert.equal(run.read(stock), 6)
run.dispose()
```

- `reason(code, ...details)`을 `ensure`, `reject`, `fail`에 전달합니다. `onError(shortage, ...)`로 같은 코드를 고를 수 있습니다. 정보를 주지 않으면 기존 문자열 선언과 같은 형태로 저장합니다.
- `detail(id, expression)`은 거부나 실패가 발생할 때만 수치식을 읽습니다. 32개까지 선언할 수 있으며 중복 이름은 두 번째 이름에서 `error.duplicateDetail`로 보고합니다. 플러그인은 이 수치식에 쓰는 열도 `reads`로 공개해야 합니다. `plan.graph.rules`의 `detailReads`는 `reads`에도 포함되며, 해당 관측 때문에 반응 순서나 깨우는 조건이 달라지지 않습니다.
- 정보를 계산하다가 실패하면 그 앞의 값까지만 보존합니다. `context.failedDetail`은 계산하지 못한 항목이고 `cause`는 그 원인입니다. 복구 규칙은 원래 코드로 선택합니다. 취소 또는 엔진 불변식 위반이 발생하면 그 오류가 우선하며 원래 사유는 원인 사슬 끝에 남습니다.
- 원문에 표현식을 넣으면 검증기와 컴파일러가 다른 식과 같은 방식으로 검사합니다. 저장한 실행을 다시 열거나 기록을 재생해도 당시 값이 유지됩니다. 네트워크 명령 응답은 허용한 코드와 확정 여부만 공개하며 관측한 수치를 보내지 않습니다.

### 복구 규칙에서 부족한 양 계산하기

`reported(id)`는 가장 가까운 `onError`가 잡은 오류의 `detail`을 읽습니다. 아래 제분소는 곡물 6개 중 2개를 먼저 배정하고 7개 주문을 검사합니다. 거절된 뒤 재고가 6으로 돌아가도 부족분은 3개입니다.

```js
import assert from 'node:assert/strict'
import {
  game, entity, component, compileGame, when, event, ref, payload, add,
  multiply, reason, detail, atLeast, ensure, atomic, sequence, increment,
  recover, onError, reported, emit,
} from 'everlight-engine/composition'

const stock = ref('Mill', 'grain')
const shortage = reason('mill.short',
  detail('available', stock), detail('ordered', payload()))
const reserve = atomic(sequence(
  increment(stock, -2),
  ensure(atLeast(stock, payload()), shortage),
))
const needed = add(reported('ordered'), multiply(-1, reported('available')))
const bake = recover(reserve, onError(shortage, emit('missing', needed)))
const run = compileGame(game(entity('Mill', component('grain', 6),
  when(event('bake'), bake)))).create()

assert.deepEqual(run.send('bake', 7).map(x => [x.name, x.value]), [['missing', 3]])
assert.equal(run.read(stock), 6)
run.dispose()
```

- `reported('available', 0)`은 관측값이 없을 때만 대체식 `0`을 사용합니다. 실제 값이 0이라면 그 값이 우선입니다. 대체식의 컴포넌트와 연산도 컴파일 단계에서 검사합니다. `payload()`는 계속 원래 입력을 읽습니다.
- 대체식 없이 이름이 빠지면 `recovery.missingDetail`이 그 이름을 가리키고, 처리하던 오류는 `cause`로 남습니다. `cause`나 엔진의 `tick` 같은 내부 필드는 자동으로 검색하지 않습니다. 처리기 밖에서 읽으면 컴파일 단계에서 `recovery.scope`가 발생합니다.
- `wait` 이후와 저장한 실행을 다시 연 뒤에도 같은 오류를 읽습니다. 중첩 복구가 끝나면 바깥 처리기의 값으로 돌아갑니다. `plan.graph.rules`의 `reported` 배열에는 각 참조의 이름, 경로, 처리기 경로와 대체식 여부가 들어갑니다. `failurePaths()`는 대체식이 없는 참조가 실패할 수 있는 경로를 보여 줍니다.

### 조립하는 동안 생기는 오류

`entityResult`와 `systemResult`는 선언을 조립하고 각 스키마로 검사합니다. 성공과 실패를 담은 결과를 그대로 `gameResult`에 넘기세요. 게임 안의 참조 관계와 실행 순서는 조립 후 `flatMap(compileGameResult)`에서 검사합니다.

```js
import assert from 'node:assert/strict'
import {
  entityResult, systemResult, gameResult, composeResult, component, when,
  matching, frequency, increment, ref, pipe, flatMap, compileGameResult,
} from 'everlight-engine/composition'

const meter = entityResult('Dock', component('ticks', 0))
const pulse = systemResult('Pulse', matching('ticks'),
  when(frequency(60), increment('ticks', 1)))
const harbor = gameResult(composeResult(meter, pulse))
const compiled = pipe(harbor, flatMap(compileGameResult))
assert.ok(compiled.ok)
const run = compiled.value.create()
run.advanceTo(1)
assert.equal(run.read(ref('Dock', 'ticks')), 60)
run.dispose()

const duplicate = entityResult('Dock', meter, component('ticks', 1))
const rejected = gameResult(duplicate, pulse)
assert.equal(rejected.error.code, 'composition.duplicate')
assert.deepEqual(rejected.error.path, ['parts', 1, 'id'])
```

`composeResult`는 부품과 결과, 한 단계의 배열을 입력 순서대로 묶습니다. `batchResult`, `worldResult`, 도메인의 `domainResult`와 네트워크의 `networkResult`도 같은 규칙을 따릅니다. 실패한 부품을 만나면 뒤의 부품을 검사하기 전에 그 오류를 전달합니다. 성공한 부품의 값만 최종 선언에 들어갑니다. `options` 안의 `ok` 같은 게임 데이터는 해석하지 않습니다.

조립 중 중복, 교체 대상 누락, 대상이 여럿인 경우는 각각 `composition.duplicate`, `composition.missing`, `composition.ambiguous`입니다. `parts` 다음 숫자는 배열을 펼친 뒤 0부터 센 순번입니다. 스키마 오류는 조립된 선언의 필드를 가리킵니다. 시나리오가 표에서 만든 부품을 교체하다 실패하면 `compose`의 조회 행과 함께 `cause`에 조립 오류가 남습니다.

함수의 인수는 호출 전에 평가됩니다. 예외를 던지는 기존 생성자나 외부 코드를 함께 쓸 때는 `attempt(() => buildPart(), 'validation')`으로 감싼 결과를 넘기세요.

### 참조 오류의 위치 읽기

게임을 컴파일할 때 참조를 연결할 수 없으면 `composition.invalid`의 `path`가 잘못된 `entity`, `relation` 또는 `component`에서 끝납니다. 예를 들어 `increment(ref('Store', 'fuel'), -1)`에서 창고가 없으면 마지막 두 항목이 `target`과 `entity`가 됩니다. 창고는 있지만 연료 열이 없으면 `target`과 `component`입니다.

여러 개체를 조회하는 시스템에는 같은 규칙을 사용해도 특정 개체에서만 실패하는 경우가 있습니다. 이때 `context.entity`는 규칙을 적용하던 개체, `context.subject`는 연결에 실패한 이름입니다. `access`는 `read` 또는 `write`이며 `reason`은 이름이 없으면 `missing`, 파생 값을 변경하려 하면 `readOnly`입니다. 경로는 중첩된 식과 복구 분기 안에서도 유지됩니다.

첫 참조 오류가 발생하면 다른 읽기와 쓰기, 관계 대상도 살펴봅니다. 한 번에 여러 위치를 고칠 수 있도록 `referenceReport`가 각 위치를 독립적으로 반환합니다. 오류가 한 곳에만 있어도 같은 함수로 읽을 수 있습니다.

```js
import assert from 'node:assert/strict'
import {
  compileGameResult, game, entity, derive, ref, referenceReport,
} from 'everlight-engine/composition'

const result = compileGameResult(game(entity('Mill',
  derive('remaining', ref('grain')),
  derive('pending', ref('orders')),
)))
assert.equal(result.ok, false)
const problem = JSON.parse(JSON.stringify(result.error))
const report = referenceReport(problem)
assert.equal(report.complete, true)
assert.deepEqual(report.sites.map(site => site.examples[0].subject),
  ['Mill.grain', 'Mill.orders'])
assert.deepEqual(report.sites[0].path, problem.path)
assert.equal(problem.cause, undefined)
```

- 첫 위치는 컴파일러가 막힌 곳입니다. 나머지는 선언을 순회한 순서입니다. `site.access`는 `read`, `write`, `relation` 가운데 하나입니다. 관계의 대상이 존재하지 않으면 선언의 `to`를 가리키며 그 관계를 사용하는 식에서는 같은 오류를 반복하지 않습니다.
- 한 위치가 여러 개체에서 잘못되면 `affected`에 개체 수를 기록합니다. `examples`에는 `missing`과 `readOnly` 각각에 대해 첫 개체, 대상 이름, 해당 개체 수를 남깁니다. 대상이 없는 동적 시스템은 행이 생길 때 검사합니다.
- `total`은 확인한 위치 수이고, `sites`에는 처음 200개까지 담습니다. `omitted`는 확인했지만 생략한 수입니다. 행과 참조를 대조하는 도중 작업 한도에 닿으면 `complete`가 `false`이며 아직 살피지 못한 위치가 있을 수 있습니다. 원문 진단에는 첫 항목의 `referenceIncomplete`로도 표시합니다.
- 이 검사는 참조 연결에 실패했을 때만 동작합니다. 작성한 식의 연산을 평가하거나 등록한 함수를 다시 바인딩하지 않습니다. 스키마, 중복 이름이나 다른 컴파일 오류로 먼저 중단된 경우 해당 오류부터 고치세요.

### 원인을 연결할 때의 한도

`causedBy(outer, cause)`는 첫 오류의 기존 원인 뒤에 두 번째 원인 체인을 붙입니다. JSON에서 읽은 입력도 검사한 뒤 분리된 데이터를 돌려주므로 호출자가 보유한 객체는 편집할 수 있습니다. 순환 참조나 잘못된 오류는 `engine.invalidCause`의 `context.side`로 어느 쪽에서 왔는지 알려 줍니다. 연결 후 56개를 넘으면 `engine.causeDepth`에 실제 개수를, 전체 데이터 한도를 넘으면 `engine.causeLimit`에 두 코드만 남깁니다. 모두 `invariant`로 분류합니다.

### 실행 경계에서 오류를 어떻게 읽나요?

`plan.tryPrepare()`는 입력을 검사하고 아직 0초의 규칙을 실행하지 않은 실행기를 돌려줍니다. `plan.tryCreate()`는 0초까지 실행합니다. `run.tryRead(ref)`와 `run.trySnapshot()`도 결과를 반환합니다. 기존 예외 방식의 `prepare`, `create`, `read`, `snapshot`은 계속 사용할 수 있습니다.

```js
import assert from 'node:assert/strict'
import { compileGame, game, entity, when, event, recover, onError, fail, cue, seconds }
  from 'everlight-engine/composition'

const shop = compileGame(game(entity('Counter', when(event('ship'),
  recover(fail('store.closed'), onError('store.closed', fail('route.lost')))))))
const errors = []
const prepared = shop.tryPrepare({
  inputs: [cue(seconds(2), 'ship')],
  onError: (error, handling) => errors.push([error.code, handling]),
})
assert.ok(prepared.ok)
const run = prepared.value
const result = run.tryAdvanceTo(2)
assert.equal(result.error.code, 'route.lost')
assert.equal(result.error.cause.code, 'store.closed')
assert.equal(result.error.context.committed, false)
assert.equal(run.replayCursor, 1)
assert.deepEqual(errors, [['store.closed', 'handled'], ['route.lost', 'unhandled']])
assert.ok(run.tryAdvanceTo(2).ok)
assert.equal(errors.length, 2)
run.dispose()
```

`runtime.seed`는 시드, `input.event`는 연결되지 않은 입력, `input.value`는 유한하지 않은 입력값, `ecs.component`는 찾을 수 없는 슬롯을 가리킵니다. 전달 중에 실행기를 다시 변경하면 `runtime.busy`가 반환됩니다. `schedule.limit`는 한 번의 진행으로 처리할 타이머 수가 한도를 초과했다는 의미입니다. 진행 폭을 줄일 수 있습니다. `schedule.waitLimit`는 동시에 대기 가능한 작업 수를 초과한 경우입니다.

### 어느 시점에 값이 확정되나요?

입력 처리 중의 오류는 `context.committed`로 이전 단계나 앞선 수신자가 확정한 쓰기·출력·대기·난수 소비가 있는지 알려줍니다. `false`이면 이 입력에서 남은 변경이 없습니다. `true`이면 앞서 확정한 행동이 있으므로 자동으로 대체 행동을 실행하지 마세요. 원자적 범위 안의 쓰기는 되돌린 후에 판정합니다. 이 필드가 없는 외부 응답의 경우 확정 여부를 추측하지 않습니다.

`context.source`는 중단된 작업을 구분합니다. `input`은 실시간 입력과 재생 입력에 동일합니다. `run.replayCursor`는 다음 재생 입력의 번호이며 거부된 입력도 소비합니다. `timer`와 `continuation`에서 `context.consumed`가 참이면 예약 작업은 큐에서 꺼낸 상태입니다. 상태 변경이 전혀 남지 않아도 예약을 자동 재시도하지 않습니다. `clock`은 시간 갱신이나 처리 한도 검사에서 중단된 경우입니다. 한 번의 `advanceTo`로 진행한 이전 작업은 그대로 남습니다.

한 단계가 바꾼 값에서 파생값과 조건 진입 규칙까지 계산할 수 있어야 그 단계가 끝납니다. 예를 들어 `derive('eta', divide(10, ref('speed')))`가 있을 때 속도를 0으로 바꾸는 단계는 `math.divideByZero`로 실패합니다. 이때 이전 속도와 도착 예정 시간, 효과 목록을 유지하고 그 단계에서 예약한 소리와 대기를 폐기합니다. 앞 단계의 지불까지 함께 취소하려면 두 단계를 `atomic`에 넣으세요.

효과 만료나 시간 함수 계산이 실패하면 시계도 직전에 확정한 시점에 머뭅니다. 실패를 일으킨 시각은 `error.context.tick`에서 마이크로초로 읽습니다. 값을 고친 뒤 같은 시각까지 다시 진행할 수 있습니다. 자동 재생은 추가 입력 없이 같은 실패를 반복하지 않도록 해당 프레임을 남기고 끝납니다. 산술식이 수의 범위를 넘으면 상한을 적용하기 전에 `math.nonFinite`와 해당 식의 경로를 보고합니다.

### 병행 분기의 실패 확인하기

`parallel`의 분기는 같은 단계의 값을 읽습니다. 여러 분기에서 준비 중 실패하면 `parallel.failed`를 보고합니다. 모두 게임 규칙의 거부라면 묶음의 종류도 `rejection`입니다. 한 분기에서만 실패하면 원래 코드와 경로를 유지하므로 기존 처리기가 동작합니다. 엔진 불변식 위반은 즉시 실행을 중단합니다.

`parallelReport`는 선언 순서대로 분기 결과를 반환합니다. `ready`는 계산을 마쳤지만 아직 확정되지 않은 분기, `pending`은 대기 또는 후속 단계가 필요한 분기, `failed`는 오류가 있는 분기, `skipped`는 실행하지 않은 분기입니다. 독립적인 원인은 각각 `branch.error`에 있고 복구 도중 일어난 실패는 그 오류의 `cause`로 이어집니다. 중첩된 분기는 `parallelReport(branch.error)`로 읽습니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, when, event, parallel, parallelReport,
  reject, fail, emit, after, seconds,
} from 'everlight-engine/composition'

const cycle = parallel(
  reject('suit.missing'), after(seconds(1), emit('open')), fail('pump.offline'),
)
const run = compileGame(game(entity('Airlock', when(event('cycle'), cycle)))).create()
const result = run.trySend('cycle')
assert.equal(result.error.code, 'parallel.failed')
const report = parallelReport(JSON.parse(JSON.stringify(result.error)))
assert.deepEqual(report.branches.map(b => b.status), ['failed', 'pending', 'failed'])
assert.deepEqual(report.branches.filter(b => b.status === 'failed').map(b => b.error.code),
  ['suit.missing', 'pump.offline'])
assert.equal(run.inspect().waiting, 0)
```

여러 분기가 대기를 끝내고 같은 틱에 실패해도 선언 순서대로 모아 한 번 보고합니다. 이미 끝난 분기는 `completed`, 이전 틱에 보고한 실패는 `previousFailure`로 표시합니다. 각 단계에서 확정한 변경은 유지합니다. 같은 시각에 예약된 다른 입력과 이후 시각의 독립 분기는 계속 실행할 수 있습니다. 실패한 묶음 다음의 성공 단계는 실행하지 않습니다.

묶음에 적용한 `recover`가 일치하면 해당 범위에 남은 대기를 정리하고 대체 행동을 한 번 실행합니다. 처리기가 일치하지 않으면 실패를 상위로 전달합니다. 조건 진입으로 시작한 다른 규칙의 대기는 그 규칙의 수명을 따릅니다. `snapshot()`은 분기별 완료 여부와 합류 지점을 함께 저장합니다.

## 실패가 전달되는 위치 확인하기

`plan.failurePaths()`로 규칙별 복구 경로를 분석합니다. `plan.failurePaths('Ferry#leave')`는 해당 규칙만 반환합니다. 등록한 연산을 평가하거나 게임 시계를 진행하지 않습니다. [보고서 스키마](../../schemas/failures.schema.json)의 `handled`는 각 오류와 처음 일치하는 처리기의 경로를, `unhandled`는 해당 범위 밖으로 전달될 수 있는 오류를 담습니다. 컴파일된 게임 IR 기준이며 시스템은 엔티티별로 구분합니다.

```js
import assert from 'node:assert/strict'
import {
  game, entity, rule, when, event, recover, reject, onError, fail, emit,
  compileGame, failureReportSchema,
} from 'everlight-engine/composition'
const plan = compileGame(game(entity('Ferry', rule('leave', when(event('depart'),
  recover(
    recover(reject('dock.closed'),
      onError({kind:'rejection', code:'dock.closed'}, fail('dock.closed'))),
    onError({kind:'failure', code:'dock.closed'}, emit('reverse')),
  ),
)))))
const report = plan.failurePaths('Ferry#leave')
assert.equal(report.ok, true)
const [row] = failureReportSchema.parse(JSON.parse(JSON.stringify(report.value))).rules
assert.deepEqual(row.handled.map(site => site.kind), ['rejection', 'failure'])
assert.deepEqual(row.unhandled, [])
const run = plan.create()
assert.equal(run.send('depart')[0].name, 'reverse')
run.dispose()
```

복구 중 발생한 오류는 같은 처리기 목록을 건너뛰고 바깥으로 전달됩니다. 쓰기가 파생값 계산이나 조건 진입을 통해 일으킨 오류에는 `via`로 최초 쓰기 위치와 대상이 붙습니다. 다른 규칙의 후속 단계는 독립적으로 실행되며, `atomic`의 확정 전에 처리하는 후속 단계는 원자적 범위의 책임입니다.

이 보고서는 각 오류가 발생했을 때 지나갈 수 있는 경로를 보여 줍니다. 실제 입력에서 어느 분기가 실행되는지, 여러 분기가 같은 시각에 실패하는지까지 예측하지 않습니다. 따라서 병행 분기의 개별 경로와 동시 실패 경로가 함께 표시될 수 있습니다. 등록한 연산이 코드만 선언하면 네 가지 종류의 경로가 모두 남습니다. 코드와 종류를 함께 선언하면 그 종류의 경로만 남습니다. 불변식 위반은 처리기가 가로채지 않습니다. 장치 전달 실패, 호스트 입출력, 별도의 시계 진행 중 효과 만료 등은 규칙 내부의 정적 분석 범위 밖입니다. 동작을 재현할 때는 `--trace`와 `--verify`를 사용하세요.

```sh
everlight-inspect works/orchard.scenario.yaml --plugins=works/orchard.plugins.yaml --failures --rule='Harvest/Pear#0'
everlight-inspect examples/studio/worlds/01-boreal.json --failures
everlight-inspect --schema=failures
```

분석은 요청할 때만 수행합니다. 동일한 공유 값에 수백 개 규칙과 파생값이 연결되어 전체 보고서가 분석 한도에 이르면 `analysis.limit`를 반환합니다. `--rule`로 하나를 지정해 다시 검사할 수 있습니다. 실행 계획에 없는 규칙은 `analysis.rule`로 거부합니다.

## 반복 횟수와 간격

`when(frequency(60), increment('samples', 1))`은 초마다 60회 실행합니다. `frequency(3, seconds(2))`로 2초에 3회도 표현할 수 있습니다. `every(milliseconds(20))`은 20밀리초마다 실행합니다. [시간 선언과 복원 예제](time-and-data.ko.md#구간에-맞춰-일정한-횟수로-실행하기)에서 두 방식의 반올림과 중간 저장 동작을 확인할 수 있습니다.

## 한 이벤트에서 여러 값 읽기

수량과 단가를 함께 받아야 하는 입고 규칙입니다. `field`로 이름과 허용 범위를 정하고 `payload`로 값을 읽습니다. 같은 필드 선언을 여러 규칙에서 재사용할 수 있습니다.

```js
import assert from 'node:assert/strict'
import {
  game, entity, component, compileGame, when, event, field, integerInput, numberInput,
  payload, ref, atomic, sequence, increment, multiply, emit, cue, seconds,
} from 'everlight-engine/composition'

const quantity = field('quantity', integerInput(1, 80))
const price = field('price', numberInput(0, 100))
const received = event('receive', '입고', quantity, price)
const plan = compileGame(game(entity('Shop',
  component('stock', 0), component('paid', 0),
  when(received, atomic(sequence(
    increment('stock', payload(quantity)),
    increment('paid', multiply(payload('quantity'), payload(price))),
    emit('receipt', ref('paid')),
  ))),
)))
const order = { quantity: 3, price: 2.5 }
const run = plan.create()
assert.equal(run.send('receive', order)[0].value, 7.5)
const refused = run.trySend('receive', { ...order, quantity: 1.5 })
assert.equal(refused.error.code, 'input.field')
assert.deepEqual(refused.error.path, ['value', 'quantity'])
assert.equal(run.read(ref('Shop', 'stock')), 3)

const replay = plan.replay({ inputs: [cue(seconds(1), 'receive', order)], through: 1 })
assert.equal([...replay.value].at(-1).outputs[0].value, 7.5)
```

필드는 이벤트마다 1~32개이며 모두 필수입니다. `integerInput`은 안전한 정수, `numberInput`은 유한한 숫자를 받고 양 끝값을 포함합니다. 필드를 생략한 `event('refund')`는 기존처럼 `payload()`로 숫자 하나를 읽습니다. 값을 보내지 않으면 1입니다. `plan.accepts(name, entity)`로 대상을 확인한 후 `plan.fieldsFor(name)`으로 필드 배열을 얻습니다. 숫자 하나를 받는 이벤트는 `undefined`를 반환합니다.

같은 이벤트 이름을 쓰는 모든 수신자의 대상 지정 방식과 필드 이름·종류·범위가 일치해야 합니다. 순서는 자유입니다. 규칙의 필드 참조가 잘못되면 `input.unknownField`, 수신자 선언이 다르면 `input.contract`로 컴파일에 실패합니다. 선언과 다른 형태의 입력은 `input.value`, 누락·추가·범위 오류는 `input.field`로 거부합니다. 검증은 첫 규칙 전에 끝납니다. 예약된 입력의 오류 경로에는 `inputs`의 위치가, `cuesFrom`으로 가져온 행에는 원래 쿼리 안의 순번도 들어갑니다.

`wait`, `parallel`, `recover`는 최초 입력을 저장과 복원 이후에도 유지합니다. 시간과 신호 변화로 시작된 독립 규칙은 이 값을 이어받지 않습니다. 시나리오의 `cueAt`, 월드 타임라인, 활성 구역과 네트워크 방 호스트의 `send`도 같은 형식을 받습니다. 클라이언트에서 여러 필드를 전송하려면 [`recordInput`으로 공개 필드를 선언한 도메인 명령](domains.ko.md#손님이-정할-수-있는-주문-항목)을 사용합니다. `clientInput`은 단일 신호에 숫자 한 개를 보냅니다.

## 수신자를 한 개체로 제한하기

`event('deliver')`에 대상을 지정하지 않으면 모든 수신자에게 전달됩니다. 창고 한 곳에만 물건을 보내려면 `targeted`로 목적지 지정을 입력 계약에 넣습니다. 수신 가능한 창고가 하나여도 목적지는 필수입니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, when, event, targeted, increment, payload, ref,
} from 'everlight-engine/composition'

const receive = targeted(event('deliver'))
const store = id => entity(id, component('stock', 0), when(receive, increment('stock', payload())))
const plan = compileGame(game(store('Quay'), store('Depot')))
assert.equal(plan.requiresTarget('deliver'), true)
assert.equal(plan.accepts('deliver'), false)
assert.equal(plan.accepts('deliver', 'Quay'), true)
const run = plan.create()
assert.equal(run.trySend('deliver', 3).error.code, 'input.targetRequired')
run.send('deliver', 3, 'Quay')
assert.equal(run.read(ref('Quay', 'stock')), 3)
assert.equal(run.read(ref('Depot', 'stock')), 0)
run.dispose()
```

저장되는 선언은 `{ "kind": "event", "name": "deliver", "target": "required" }`입니다. 같은 개체에 속한 수신 규칙은 기존 순서로 실행됩니다. 여러 규칙을 한꺼번에 되돌려야 한다면 한 규칙 안에 `atomic`으로 묶으세요. 대상 없이 보낸 입력은 첫 규칙 실행 전에 거부되며 오류가 `entity` 위치를 가리킵니다. [도메인 명령](domains.ko.md)은 개체를 지정하거나 충돌 검사로 첫 접촉 대상을 선택합니다. 이미 선택한 대상에 대한 권한은 [네트워크 명령](../gameplay/network.ko.md)에서 별도로 검사합니다.

## 한 틱의 여러 명령을 처리하기

`message`로 입력을 하나 만들고 `batch`로 묶습니다. 중첩한 묶음은 앞에서부터 펼쳐집니다. `cues(seconds(2), orders)`로 같은 시각의 녹화 입력으로 만들거나, 현재 실행의 `eventBuffer`에 넣어 처리할 수 있습니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, when, event, increment, payload, ref,
  reject, message, batch, cues, seconds, deliveryReportSchema,
} from 'everlight-engine/composition'

const plan = compileGame(game(entity('Pier',
  component('stock', 0),
  when(event('unload'), increment('stock', payload())),
  when(event('sail'), reject('port.closed')),
)))
const orders = batch(
  message('unload', 4),
  batch(message('sail'), message('unload', 3)),
)
const run = plan.create()
const queue = run.eventBuffer(32).value
assert.equal(queue.append(orders).value, 3)
const first = deliveryReportSchema.parse(queue.drain().value)
assert.equal(first.items[1].error.code, 'port.closed')
assert.equal(first.remaining, 1)
assert.equal(run.read(ref('Pier', 'stock')), 4)
assert.deepEqual(queue.pending().value, batch(message('unload', 3)))
assert.equal(queue.drain().value.remaining, 0)
assert.equal(run.read(ref('Pier', 'stock')), 7)

const replay = plan.replay({ through: 2, inputs: cues(seconds(2), orders) })
assert.equal([...replay.value].at(-1).state.values['Pier.stock'], 7)
```

- `eventBuffer(capacity)`의 기본 용량은 256건이고 1~4,096건을 지원합니다. `push(event, value, entity)`와 `append(batch)`는 성공하면 대기 건수를 돌려줍니다. `append`는 모든 대상을 확인하고 전부 넣습니다. 빈자리가 모자라면 `buffer.full`이 반환되고 기존 내용은 유지됩니다.
- `drain()`은 호출한 시각에 입력을 한 건씩 실행합니다. 각 입력마다 구독과 확정된 출력이 전달됩니다. `items[i].outputs`에는 뒤 단계에서 실패해도 살아남은 출력이 들어갑니다. 이미 `onEmit`에서 재생한 소리를 보고서로 다시 재생하지 마세요. 녹화 입력 `cues`의 구독 알림은 기존 재생 규칙에 따라 같은 틱 단위로 합쳐집니다.
- `drain`의 바깥 `Result`는 처리 시작 여부입니다. 시작했다면 각 명령의 `error`를 확인하세요. 기본은 첫 미처리 오류에서 중단합니다. 실패한 입력도 소비하므로 다시 `drain`하면 다음 명령에서 시작합니다. `{onError:'continue'}`는 실행기가 중단되지 않은 한 계속합니다. `atomic`의 경계는 각 규칙에 지정합니다.
- `maxItems`로 프레임당 처리 건수를 지정할 수 있습니다. `signal`로 취소하면 시작 전에는 `buffer.cancelled`가, 처리 도중에는 이미 끝난 항목과 함께 `cancelled`가 반환됩니다. 처리 중 재진입하면 `runtime.busy`입니다. `clear()`는 대기 중인 건만 버립니다.
- 대상 지정은 입력 당시 엔티티의 세대를 기억합니다. 같은 이름으로 다시 생성된 대상은 `ecs.stale`로 거부합니다. 전체 전송은 실행 시점의 수신자를 사용합니다. 구조가 바뀌면 연결을 다시 검사합니다. `rollback`과 `dispose`는 기존 버퍼를 분리합니다. 아직 보내지 않은 명령은 시뮬레이션 체크포인트에 들어가지 않으므로 저장할 때는 `pending()`으로 별도 보관하세요.

숫자는 이벤트별 1 KiB 페이지의 필드 열에 저장하고, 원래 순서는 별도 배열에 기록합니다. `stats().reservedBytes`는 재사용 대기 중인 페이지를 포함한 숫자 저장 공간만 셉니다. `npm run test:buffer`는 직접 전송과 상태·알림·실패를 대조하고 참조 해제를 검사합니다. `npm run bench:buffer`는 직접 호출, 한 건씩 추가, 같은 불변 묶음 재사용 비용을 구분합니다. [입력 스키마](../../schemas/batch.schema.json)와 [처리 보고서](../../schemas/delivery.schema.json)는 `everlight-inspect --schema=batch`와 `--schema=delivery`로도 확인할 수 있습니다.

## 게임 상태를 읽는 식

`plan.formula`와 `plan.predicate`는 엔티티 하나를 기준으로 수치식과 조건식을 컴파일합니다. 파생값과 같은 기본 연산, 관계, 단락 평가를 따릅니다. 성공한 계획의 `reads`, `operations`, `failures`로 사용 중인 의존성을 검사할 수 있습니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, relation, related, ref, magnitude, below,
} from 'everlight-engine/composition'

const plan = compileGame(game(
  entity('Drone', component('x', 3), relation('beacon', 'Tower')),
  entity('Tower', component('y', 4)),
))
const range = magnitude(ref('x'), related('beacon', 'y'))
const nearby = plan.predicate('Drone', below(range, 6))
assert.ok(nearby.ok)
assert.deepEqual(nearby.value.reads, ['Drone.x', 'Tower.y'])
const run = plan.create()
const before = run.snapshot()
assert.deepEqual(nearby.value.evaluate(run), { ok: true, value: true })
assert.deepEqual(run.snapshot(), before)
```

`evaluate`는 `read(ref)`가 있는 호스트에서도 동작합니다. 시간식은 실행의 `time` 또는 두 번째 인수로 제공한 시각(초)을 읽습니다. 시간 정보가 없으면 `observation.clock`입니다. 관찰식에서는 입력 전용 `payload()`를 사용할 수 없습니다. 구조 편집으로 대상 관계가 바뀐 실행에서 `observation.stale`이 오면 현재 `run.ir`과 사용하던 연산 등록소로 계획을 다시 만드세요. 그래프를 제공하지 않는 호스트는 연결된 선언이 그대로인지 직접 확인해야 합니다.

## 여러 단계에서 같은 값 쓰기

재고의 절반을 발송합니다. `divide(stock, 2)`를 두 단계에서 각각 읽으면 차감 직전에는 50이고 차감 후에는 25입니다. `withValue`에 계산식을 넘기면 주문이 들어올 때마다 한 번만 계산합니다. `local`은 그 주문에서 정한 값을 읽습니다.

```js
import assert from 'node:assert/strict'
import {
  atomic, compileGame, component, divide, entity, event, game, increment,
  local, multiply, ref, sequence, when, withValue,
} from 'everlight-engine/composition'

const stock = ref('Store', 'stock')
const sent = ref('Store', 'sent')
const batch = local('batch')
const ship = withValue(batch, divide(stock, 2),
  atomic(sequence(
    increment(stock, multiply(-1, batch)),
    increment(sent, batch),
  )),
)
const plan = compileGame(game(entity('Store',
  component('stock', 100), component('sent', 0), when(event('ship'), ship),
)))
const run = plan.create()
run.send('ship')
assert.deepEqual([run.read(stock), run.read(sent)], [50, 50])
run.send('ship')
assert.deepEqual([run.read(stock), run.read(sent)], [25, 75])
assert.equal(plan.graph.rules[0].bindings[0].uses.length, 2)
```

- `withValue('batch', value, ...effects)`도 같은 선언입니다. 계산에 실패하면 본문을 시작하지 않습니다. `guard`가 막은 본문 안의 선언은 계산하지 않습니다. 같은 선언의 여러 효과는 `when`과 마찬가지로 한 단계에서 준비합니다. 순서나 일괄 취소가 필요하면 `sequence`와 `atomic`을 합성하세요.
- `local('batch')`는 가장 가까운 같은 이름의 선언을 따릅니다. 초기값은 바깥 범위에서 계산하므로 `withValue(batch, add(batch, 1), …)`는 바깥 값을 하나 더한 새 값을 사용합니다. 본문 밖의 읽기나 바깥 선언이 없는 자기 참조는 `binding.scope`로 거부하고 잘못된 `id`를 가리킵니다. 아직 개체가 없는 동적 시스템에서도 검사합니다.
- 읽기 전용 수치이므로 컴포넌트가 생기지 않습니다. `graph.rules[].bindings`에 선언과 사용 위치가 있고, 초기값에서 읽는 컴포넌트는 규칙의 `reads`에 포함됩니다. `wait` 전후, 병렬 분기, 오류 처리기와 그 안의 `reported`에서 함께 쓸 수 있습니다.
- 대기 중인 주문은 스냅샷의 `flow.nodes`에 선언 위치와 계산값을 보관합니다. 복원할 때 같은 경로와 범위인지 확인합니다. 과거 가격을 다시 계산하지 않으므로 신뢰할 수 있는 저장소에서 스냅샷을 읽으세요.

## 상수 계산과 오류 시점

입력과 연산 옵션, 등록 연산의 인수와 결과, 저장된 열과 대기 값에서는 `-0`을 `0`으로 통일합니다. 따라서 일반 JSON을 거쳐 복원해도 사용자 연산이 받는 0의 부호가 바뀌지 않습니다. 방향처럼 부호에 의미가 있으면 별도의 수치로 선언하세요. `plan.formula`로 산술식 자체를 관찰하면 `0 × -1`은 JavaScript의 `-0`입니다. 원문을 쓰는 `declarationWriter`도 입력의 `-0` 표기를 보존합니다.

기본 사칙 연산, 최솟값·최댓값과 조건식에서 모든 피연산자가 고정되어 있으면 컴파일할 때 유한한 결과를 계산합니다. `plan.graph.folded`에서 전체 계획을, `plan.formula`와 `plan.predicate`의 성공 결과에서 각 식의 `folded`를 확인합니다. `expressions`와 `predicates`는 연결된 식과 조건 중 미리 계산한 연산 수입니다. 원문과 `plan.ir`, 복구 경로, 시드와 입력은 그대로 유지됩니다.

```js
import assert from 'node:assert/strict'
import {
  add, multiply, divide, payload, emit, event, when, entity, game, compileGameResult,
} from 'everlight-engine/composition'
const weigh = units => compileGameResult(game(entity('Mill',
  when(event('weigh'), emit('crates', divide(payload(), units))),
)))
const invalid = weigh(add(6, multiply(-2, 3)))
assert.equal(invalid.error.code, 'math.divideByZero')
assert.equal(invalid.error.phase, 'compile')
assert.deepEqual(invalid.error.path, ['entities', 0, 'rules', 0, 'effects', 0, 'value'])
const plan = weigh(add(6, multiply(2, 3))).value
assert.equal(plan.graph.folded.expressions, 2)
const run = plan.create()
assert.equal(run.send('weigh', 48)[0].value, 4)
run.dispose()
```

분모가 확정된 0이면 원래 나눗셈 위치에서 컴파일이 실패합니다. 입력·관계·시각이나 등록된 함수에 의존하면 실행 중 검사합니다. 곱하는 수가 0이어도 다른 식이 실패할 수 있으므로 생략하지 않습니다. 계산 결과가 유한하지 않은 경우 `math.nonFinite`는 해당 분기를 실제로 실행하는 시점에 발생합니다. 이렇게 해야 조건의 단락 평가와 `recover`가 유지됩니다.

`npm run bench:composition`은 대상별 이벤트 처리를 검사합니다. 코어 빌드 후 `node tests/composition-fold-bench.mjs`는 설정값과 수량으로 출하 대금을 계산합니다. 준비 실행 두 번과 측정 일곱 번 모두 최종 잔액을 대조합니다.

## 수량이 정수인지 확인하기

`isSafeInteger(value)`는 소수 부분이 없고 절댓값이 `2⁵³ − 1` 이하인지 확인하는 조건입니다. 음수도 범위에 포함합니다. 주문처럼 양수만 허용하면 `and(above(count, 0), isSafeInteger(count))`로 합성하세요. 수치 자체는 변경하지 않습니다. 입력 형식이 처음부터 정수로 정해진 이벤트에는 `integerInput`을 사용합니다.

```js
import assert from 'node:assert/strict'
import {
  above, and, compileGame, emit, ensure, entity, event, game, isSafeInteger,
  local, multiply, payload, when, withValue,
} from 'everlight-engine/composition'

const crates = local('crates')
const count = withValue(crates, multiply(payload(), 0.5),
  ensure(and(above(crates, 0), isSafeInteger(crates)), 'packing.incomplete'),
  emit('packed', crates),
)
const run = compileGame(game(entity('Dock', when(event('pair'), count)))).create()
assert.equal(run.send('pair', 8)[0].value, 4)
assert.equal(run.trySend('pair', 7).error.code, 'packing.incomplete')
```

## 크기와 제곱근

`squareRoot(value)`는 음수에서 `math.negativeRoot`를 돌려줍니다. `magnitude(x, y)`는 두 수의 제곱합에 제곱근을 적용한 값입니다. `interpolate(from, to, amount)`는 0과 1에서 각각 원래 끝값을 돌려주고 그 구간 밖에서는 외삽합니다. 유한한 두 끝값 사이의 차가 수치 범위를 넘어가면 크기를 절반으로 줄여 계산하고 결과를 원래 크기로 복원합니다.

`magnitude`와 `interpolate`의 결과 자체를 유한한 수로 표현할 수 없으면 `math.nonFinite`입니다. 두 오류는 모두 `failure` 종류입니다. 원래 연산의 입력은 `cause.context`에 있습니다.

`blend(from, to, weight)`는 두 값 사이만 사용합니다. 가중치가 0~1 밖이면 `math.weight` 거부로 전달합니다. `onError({ code: 'math.weight', kind: 'rejection' }, ...)`에서 처리할 수 있습니다. `math.blend`는 가까운 끝값 기준으로 계산해 크기 차이가 큰 값도 섞을 수 있습니다. 기존 `math.interpolate` 연산의 반올림과 외삽 방식은 유지됩니다. 단위와 시계가 있는 신호는 [속도에 따라 걷기와 달리기 섞기](signals.ko.md#속도에-따라-걷기와-달리기-섞기)를 참고하세요.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, when, event, set, squareRoot, magnitude,
  payload, recover, onError, emit, ref,
} from 'everlight-engine/composition'

const plan = compileGame(game(entity('Meter', component('speed', 0),
  when(event('energy'),
    recover(set('speed', magnitude(3, squareRoot(payload()))),
      onError('math.negativeRoot', emit('invalid')))))))
const run = plan.create()
assert.equal(run.send('energy', -1)[0].name, 'invalid')
assert.equal(run.read(ref('Meter', 'speed')), 0)
run.send('energy', 16)
assert.equal(run.read(ref('Meter', 'speed')), 5)
run.dispose()
```

## 경계가 있는 수치 변환

`mapRange(input, bounds(0, 1), bounds(2, 20))`은 입력값을 선형 변환하는 순수 연산 `math.remap`이다. 두 구간은 양의 유한한 폭을 가져야 한다. 구간 밖의 값은 `math.outOfRange` 오류를 반환하며 원인에 값과 구간을 담는다. 물리량과 좌표계, 서로 다른 갱신 주기를 함께 검사하려면 [신호 연결](signals.ko.md)을 쓴다.

[공간 필드](../world/field.ko.md)에서 읽은 기온이나 고도도 수치 식으로 쓸 수 있습니다. `sampleAt(air, coordinates(ridge, ref('x'), ref('z')))`는 두 좌표를 읽는 기본 연산 `field.sample`입니다. 해당 좌표가 영역 밖이면 `rejection` 종류의 `field.outside`를 돌려줍니다. 경계로 제한하는 필드는 가장자리 값을 돌려줍니다.

## 기본 연산을 등록하기

`defineFeature`는 여러 선언을 조합할 때 사용합니다. 새 수치 계산이 필요하면 `primitive`에 이름, 버전, 인수 순서, 옵션 스키마, 실패 가능 코드와 순수한 구현을 등록합니다. `bind`는 호출 위치별로 컴파일할 때 실행됩니다. 실행 시 함수에는 수치만 전달합니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  primitive, algebra, magnitude, compileGame, game, entity, derive, ref,
} from 'everlight-engine/composition'

const gain = primitive({
  id: 'speaker.gain', version: 2, parameters: ['sample'],
  options: z.strictObject({ db: z.number().min(-80).max(12) }),
  bind: ({db}) => {
    const scale = Math.pow(10, db / 20)
    return sample => sample * scale
  },
})
const effects = algebra(gain)
const source = game(entity('Mixer', derive('volume', gain({db: -20}, magnitude(3,4)))))
const plan = compileGame(JSON.parse(JSON.stringify(source)), {algebra: effects})
assert.equal(plan.create().read(ref('Mixer', 'volume')), 0.5)
assert.equal(effects.catalog()[0].version, 2)
```

`algebra(a, b)`는 여러 등록 묶음을 합칩니다. 기본 `math.magnitude`와 `math.interpolate`도 같은 규약입니다. `compileGame`과 `compileScenario`의 `algebra`에 **사용자가 추가한 묶음**을 넘깁니다. 동일한 이름은 두 번 등록할 수 없습니다. JSON에는 연산 이름, 버전, 옵션과 인수 식만 남습니다. 실행할 호스트는 같은 버전의 구현을 등록해야 합니다. 외부 문서에서 임의의 코드를 불러오지 않습니다. 구현은 호스트가 신뢰하는 순수 함수여야 하며, 호스트 구현 자체를 격리하는 기능은 제공하지 않습니다.

호스트 함수는 유한한 수 또는 그 수를 담은 `Result`를 반환합니다. `failures`에 명시한 코드로 `err`을 반환하면 게임이 처리할 수 있습니다. 미등록 오류 코드, 예외와 유한하지 않은 값은 구현 계약 위반입니다. `plan.graph.operations`, `rules[].failures`, `rules[].handlers`에서 연산과 복구 경로를 찾을 수 있습니다.

```sh
npm run -s game:inspect -- --operations
npm run -s game:inspect -- --schema=error
npm run test:composition
npm run test:consumer
```

## 엔티티 수명과 기간 효과

`edit`은 합성된 변경을 한 번에 검사한 뒤 그래프를 재연결합니다. 변경 도중의 불완전한 그래프는 관찰되지 않습니다. 자주 변하는 수치는 기존 규칙에서 처리하고 생성·제거·컴포넌트·관계 변경은 `spawn`, `despawn`, `attach`, `detach`, `connect`, `disconnect`로 묶습니다. `dynamic(system(...))`은 첫 일치 행이 나중에 생길 수 있는 시스템입니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, event, when, boost, ref, seconds,
  effect, stack, ownedBy, cancel, spawn, despawn
} from 'everlight-engine/composition'

const speed = ref('Cart', 'speed')
const wheel = entity('Wheel',
  when(event('mud'), effect('drag', boost(speed, -2, seconds(3)), stack(2), ownedBy('source'))),
  when(event('clear'), cancel(speed, 'drag')))
const events = []
const sim = compileGame(game(entity('Cart', component('speed', 10))))
  .create({onEffect: change => events.push(change.kind)})
assert.ok(sim.edit(spawn(wheel)).ok)
const previous = sim.handle('Wheel')
for (let i = 0; i < 3; i++) sim.send('mud', 1, previous)
assert.equal(sim.read(speed), 6)
assert.ok(sim.edit(despawn('Wheel'), spawn(wheel)).ok)
assert.equal(sim.read(speed), 10)
assert.equal(sim.alive(previous), false)
assert.deepEqual(events, ['apply','apply','evict','apply','ownerRemoved','ownerRemoved'])
```

효과 묶음은 대상 컴포넌트와 이름으로 구분합니다. `stack(n)`은 오래된 것부터 밀어내며 `refresh()`는 기존 세기와 소유자를 유지한 채 기간을 다시 시작합니다. `replace()`는 새 세기와 소유자를 적용합니다. 각 묶음의 정책은 일치해야 합니다. 기본 소유자는 발생시킨 엔티티이며 `ownedBy('target')`이면 대상이 사라질 때까지 원본 규칙과 독립해 유지됩니다. `cancel`은 현재 발생자와 세대가 같은 층만 취소하고 `dispel`은 해당 묶음 전체를 지웁니다. `immuneWhen`은 조건이 참일 때 `effect.immune`으로 거부하므로 `recover`로 처리할 수 있습니다.

`onEffect`는 확정된 수명 이벤트를, `onChange`는 실제 수치 변화를 전달합니다. `everlight-inspect --trace`에서도 둘을 구분합니다. 수명 변경과 대기 예약은 현재 원자적 범위 밖에서 선언하세요. 구조 편집은 전체 그래프를 다시 검증하므로 매 프레임 호출하는 비용을 따로 고려해야 합니다.

## 저장, 복원과 재생 비교

`plan.prepare`는 시각 0의 예약과 입력을 처리하기 직전 준비를 끝냅니다. `plan.create`는 시각 0까지 실행합니다. `snapshot()`은 안정된 경계에서 동결된 JSON 데이터를 돌려줍니다. 시각과 예약은 정수 마이크로초 단위이고 게임 API의 `advanceTo`는 초 단위입니다. 원본 IR, 입력 커서, 세대, 기초 값, 효과, 난수 스트림, 타이머와 중단된 실행 경로가 남습니다. 콜백과 렌더러는 저장하지 않습니다.

복원할 때 분기 위치, 대기의 소유 규칙과 합류 횟수, 가능한 재개 시각, 효과의 출처·곡선·중첩 한도, 난수 사용 여부를 컴파일한 계획과 대조합니다.

처리기 안에서 기다리는 경우 저장된 오류 코드와 종류로 첫 번째 일치 처리기를 다시 찾습니다. 예를 들어 같은 코드에 대해 거부만 받는 처리기가 먼저 있고 나머지 종류를 받는 처리기가 뒤에 있으면, 거부 기록으로 두 번째 처리기의 대기를 재개할 수 없습니다. 보호 본문·병렬 분기·처리기 연결이 다르거나 다른 분기에만 있는 대기 시간을 사용하면 `runtime.continuation`이 발생합니다. 이 검사는 조건식을 다시 실행하거나 난수를 소비하지 않습니다.

`run.rollback(saved)`가 오류를 반환하면 현재 구독과 진행 중인 게임을 유지합니다. 생성자가 사라져도 대상에 남는 효과나 다른 규칙이 갱신한 기간은 유효할 수 있습니다. 저장 데이터의 일관성 검사는 과거에 모든 행동이 실제로 일어났다는 증명이나 네트워크 쓰기 권한을 제공하지 않습니다.

```js
import assert from 'node:assert/strict'
import {
  game, entity, component, event, when, sequence, wait, seconds, increment, emit,
  compileGame, cue, verifyReplay, restoreGame, ref
} from 'everlight-engine/composition'

const source = game(entity('Bell', component('rings', 0),
  when(event('pull'), sequence(wait(seconds(1)), increment('rings', 1), emit('ring')))))
const inputs = [cue(seconds(0.2), 'pull')]
const run = compileGame(source).create({seed: 9, inputs})
run.advanceTo(0.5)
const saved = JSON.parse(JSON.stringify(run.snapshot()))
const heard = []
const copy = restoreGame(saved, {onEmit: e => heard.push(e.name)})
copy.advanceTo(1.2)
assert.equal(copy.read(ref('Bell', 'rings')), 1)
assert.deepEqual(heard, ['ring'])
assert.equal(run.read(ref('Bell', 'rings')), 0)
const replay = verifyReplay(source, {seed: 9, inputs, through: 2})
assert.ok(replay.ok)
assert.equal(replay.value.outputs, 1)
copy.dispose()
run.dispose()
```

### 같은 기록을 여러 번 실행하기

`plan.withInputs({seed, inputs})`는 입력과 시드를 한 번 검사해 보관합니다. 여기에 `replay({through, step, samples})`를 합성하면 관측 시각이 정해집니다. 한 번에 지정할 때는 `plan.replay({seed, inputs, through, step, samples})`를 사용합니다. 두 방식 모두 `Result`를 반환합니다. `through`는 프레임 반복의 종료 시각입니다. 직접 만든 실행기의 수명은 호출자가 관리합니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, compareReplays, component, cue, entity, event, frequency, game, increment,
  payload, seconds, when,
} from 'everlight-engine/composition'

const depot = compileGame(game(entity('Depot', component('stock', 3),
  when(event('deliver'), increment('stock', payload())))))
const inputs = [cue(seconds(0.25), 'deliver', 4)]
const orders = depot.withInputs({ seed: 9, inputs })
if (!orders.ok) assert.fail(orders.error.code)
const shift = orders.value.replay({ through: 1, step: 0.5 })
if (!shift.ok) assert.fail(shift.error.code)
inputs[0].value = 40
assert.deepEqual([...shift.value].map(f => f.state.values['Depot.stock']), [3, 7, 7, 7])
const restored = depot.replay(JSON.parse(JSON.stringify(shift.value.ir)))
if (!restored.ok) assert.fail(restored.error.code)
assert.ok(compareReplays(shift.value, restored.value).ok)

const measured = orders.value.replay({ through: 1, step: frequency(60) })
if (!measured.ok) assert.fail(measured.error.code)
const frames = [...measured.value]
assert.equal(frames.length, 61)
assert.equal(frames[2].tick, 33333)
assert.equal(frames[15].state.values['Depot.stock'], 7)
```

`step`에 숫자를 넣으면 초 단위 간격을 마이크로초로 한 번 반올림해 더합니다. `1/60`은 16,667µs 간격이므로 두 번째 관측은 33,334µs입니다. `step: frequency(60)`은 매 시각을 구간 내 순번에 맞춰 16,667µs, 33,333µs, 50,000µs로 정합니다. `when(frequency(60), …)`과 같은 원점에서 시작하면 두 시각이 일치합니다. `frequency(60000, duration('1001s'))`처럼 구간을 지정해도 됩니다. 구간은 정수 마이크로초로 표현 가능해야 하고 평균 간격은 1ms 이상입니다. 숫자 간격에는 기존 1µs 하한을 적용합니다.

각 반복자는 별도의 시계와 커서, 난수, 대기 작업을 갖습니다. `prepare`와 `tryPrepare`는 첫 입력 직전에, `create`와 `tryCreate`는 0초 처리 후에 실행기를 돌려줍니다. `step`과 `samples`가 예약 시각에 겹치면 한 번 관측합니다. 오류로 중단됐다가 같은 시각에 다음 명령을 처리하면 프레임이 나뉩니다. 시간에 의존하는 판정은 관측 간격의 영향을 받을 수 있으므로 결과 대조에는 같은 간격을 사용하세요.

`shift.value.ir`은 [기록 스키마](../../schemas/recording.schema.json)를 따릅니다. 게임은 별도로 제공해야 합니다. `everlight-inspect --schema=recording`과 `everlight-engine/schemas/recording.json`에서 구조를 읽을 수 있습니다. `--replay`에는 기존처럼 [입력 배열](../../schemas/replay.schema.json)을 전달합니다. 준비 비용은 `npm run build:core` 후 `node tests/composition-recording-bench.mjs`로 대조할 수 있습니다.

### 거부된 입력이 포함된 월드 재생

`timeline`은 0초부터 입력을 순서대로 처리합니다. 이미 처리한 입력이나 타이머, 대기 후 이어진 작업이 거부되거나 실패하면 그 오류를 기록하고 다음 작업으로 진행합니다. 같은 시각의 명령도 원래 순서를 지킵니다. `tryPlayTo`는 요청한 시각까지 진행했는지 알려 줍니다. 특정 입력의 성공 여부는 `subscribeError`와 `inspect(t).diagnostics`에서 확인하세요.

```js
import assert from 'node:assert/strict'
import {
  game, entity, component, event, when, reject, increment, seconds, cue, ref, timeline,
} from 'everlight-engine/composition'

const harbor = game(entity('Dock', component('stock', 0),
  when(event('closed'), reject('pier.closed')),
  when(event('unload'), increment('stock', 1))))
const inputs = [cue(seconds(1), 'closed'), cue(seconds(1), 'unload')]
const player = timeline({ game: harbor, inputs, bindings: [] }, 7)
const seen = []
const stop = player.subscribeError((error, handling) => seen.push([error.code, handling]))
assert.ok(player.tryPlayTo(1).ok)
assert.equal(player.read(1, ref('Dock', 'stock')), 1)
assert.deepEqual(seen, [['pier.closed', 'unhandled']])
assert.equal(player.inspect(1).diagnostics.entries[0].tick, 1000000)
assert.equal(player.inspect(0).diagnostics.total, 0)
assert.equal(player.inspect(1).diagnostics.total, 1)
assert.equal(seen.length, 1)
stop()
player.dispose()
```

각 진단에는 시각을 마이크로초로 적은 `tick`, 처리 여부 `handling`과 오류 데이터 `error`가 있습니다. 현재 재생 이력의 최근 200건이 `entries`에 남고 `total`과 `omitted`가 전체 수와 빠진 수를 표시합니다. 0초 초기화와 수동 탐색은 구독자에게 소리나 알림을 보내지 않습니다. 뒤로 이동하면 이력을 다시 계산합니다. 이후 앞으로 재생할 때는 재생한 구간의 출력을 다시 전달합니다.

진행하지 못한 시계, 취소, 엔진 불변식 위반과 외부 전달 실패는 멈춘 위치에서 `tryPlayTo`가 실패를 반환합니다. 장치 전달이 실패했을 때는 `context.committed`와 `cause`를 확인하세요. 이미 소비한 명령을 다시 보내면 중복 적용될 수 있습니다.

### 구독과 복원

`run.subscribe(ref, listener)`는 해제 함수를 돌려줍니다. 같은 슬롯에 같은 함수를 중복 등록하면 한 번만 호출합니다. 해제 함수를 여러 번 호출해도 이후에 새로 등록한 구독에는 영향이 없습니다. 구독을 해제하거나 슬롯을 제거하거나 실행기를 폐기하면 해제 함수를 보관해도 이전 리스너와 실행기를 붙잡지 않습니다.

`plan.tryRestore`와 `run.rollback`은 현재 선언과 일치하는 저장 데이터만 받아들입니다. `rollback` 성공 시 기존 읽기 핸들과 슬롯 구독은 해제됩니다. 생성 당시 지정한 관찰자는 앞으로 확정될 사건을 계속 받습니다. 구조가 바뀐 상태는 `restoreGameResult`로 별도 인스턴스에 복원하고 교체하세요. 직접 등록한 연산에는 이전과 동일한 구현을 세 번째 인수 `{algebra}`로 제공합니다. 저장 상태의 소유권·진위는 애플리케이션에서 확인해야 합니다.

`verifyReplay`는 독립적으로 컴파일한 두 실행에서 각 예약 시각과 마지막 시각의 값·판정·출력·오류를 대조합니다. `step`을 주면 일정한 간격으로 추가 검사합니다. 동일한 거부도 재현에 성공한 것이므로 복구된 진단을 포함한 오류 개수는 `value.errors`에서, 실행이 중단된 횟수는 `value.interruptions`에서 봅니다. 다른 구현과의 비교에는 `compareReplays(replayFrames(a, spec), replayFrames(b, spec))`를 사용합니다. `replay.diverged`는 처음 다른 마이크로초 시각, 경로와 두 값을 알려줍니다. 일괄 검사 한도는 프레임 20만 개입니다.

```sh
everlight-inspect meridian --at=3 --snapshot > saved.json
everlight-inspect saved.json --at=7 --trace
everlight-inspect meridian --at=7 --verify
```

## 외부 작업의 기한과 해제

`everlight-engine/tasks`의 정책은 JSON으로 전달하고, 실제 읽기·쓰기 구현은 신뢰하는 호스트가 연결합니다. `timeout`은 첫 시도부터 지연과 재시도를 포함한 전체 작업에 적용됩니다. `retry(3, ...)`은 최초 시도를 합쳐 최대 세 번입니다. `failure` 중 나열한 코드만 다시 시도합니다. `using`은 획득한 자원을 시도마다 한 번씩 해제하고, `finalize`는 역순으로 뒷정리를 마칩니다.

```js
import assert from 'node:assert/strict'
import {open} from 'node:fs/promises'
import {task, runTask, timeout, retry, backoff, using} from 'everlight-engine/tasks'
import {seconds, milliseconds} from 'everlight-engine/time'
import {ok} from 'everlight-engine/result'

const policy = task('world.read', timeout(seconds(5)), retry(2,'file.busy'), backoff(milliseconds(20)))
const world = new URL(import.meta.resolve('everlight-engine/worlds/01-boreal.json'))
const result = await runTask(policy, {
  mode: 'read',
  run: using(
    () => open(world, 'r'),
    async (file, {signal}) => ok(JSON.parse(await file.readFile({encoding:'utf8', signal})).name),
    file => file.close()
  )
})
assert.deepEqual(result, ok('Boreal Reach'))
```

호스트의 `mode: 'write'`는 자동 재시도를 거부합니다. 요청 ID로 중복 수행을 차단하는 수신자에만 `mode: 'idempotentWrite'`를 사용하세요. `request('save.slot.1')`의 동일한 ID가 모든 시도에 전달됩니다. ID를 기록하고 이미 끝난 작업의 결과를 반환하는 책임은 수신자에게 있습니다.

`runTask`의 세 번째 인수 `{signal}`로 취소합니다. 실제 I/O에 작업 컨텍스트의 `signal`을 전달해야 기저 작업을 멈출 수 있습니다. 기한까지 획득하지 못했다면 호출자는 먼저 실패를 받고, 나중에 자원을 받더라도 본문을 실행하지 않고 즉시 해제합니다. 늦은 해제 실패는 `onLateError`로 받습니다. 일반 해제 실패는 `task.release`이고 선행 오류가 있으면 `cause`에 남습니다. 해제 함수가 끝날 때까지 기다리므로 반환 시간은 기한을 넘길 수 있습니다.

`everlight-engine/authoring`의 `loadDeclaration(url, 'yaml', interpret, policy, {signal})`은 호스트가 지정한 주소에서 최대 4 MiB를 읽고, HTTP 408·502·503·504는 `http.unavailable`로 반환합니다. 문법과 참조 검사는 재시도 범위 밖에서 한 번 실행합니다. `npm run test:tasks`로 파일과 실제 루프백 서버의 검사를 실행할 수 있습니다.

## 플러그인이 반환한 실패와 호출 위치

장비 가방처럼 여러 게임에 끼워 쓰는 기능에 선언만으로 판단할 수 있는 거부 규칙이 있다면 `defineFeatureResult`로 작성합니다. 옵션은 등록한 스키마로 읽고 결과는 엔진의 `Result` 계약으로 검사합니다. 안전하게 처리할 수 없는 결과는 `feature.invalidResult` 불변식 오류입니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  defineFeatureResult, library, ok, err, issue, entity, component, errorSchema,
} from 'everlight-engine/composition'

const pack = defineFeatureResult(z.strictObject({
  id: z.string(), load: z.number().nonnegative(), capacity: z.number().positive(),
}), ({ id, load, capacity }) =>
  load > capacity
    ? err(issue('pack.overweight', {
        kind: 'rejection', phase: 'compile', path: ['load'], context: { load, capacity },
      }))
    : ok(entity(id, component('carried', load))))
const gear = library({ pack })
const result = gear.expandResult({ version: 1, compose: [
  gear.use('pack', { id: 'Scout', load: 5, capacity: 10 }),
  gear.use('pack', { id: 'Guide', load: 12, capacity: 10 }),
] })
assert.equal(result.ok, false)
const error = errorSchema.parse(JSON.parse(JSON.stringify(result.error)))
assert.deepEqual(error.path, ['compose', 1, 'options'])
assert.equal(error.context.use, 'pack')
assert.equal(error.cause.code, 'pack.overweight')
assert.deepEqual(error.cause.path, ['load'])
```

직접 `pack(options)`를 호출하면 플러그인의 결과를 그대로 받습니다. 라이브러리는 `feature.expand`에 호출 위치와 기능 이름을 담고 원래 오류와 그 하위 원인을 `cause`에 보존합니다. 원인의 경로는 옵션을 기준으로 읽습니다. 카탈로그 쿼리에서 펼쳐졌다면 `compose, 호출 번호, from, 행 번호` 순서로 추적할 수 있습니다. 행 번호는 0부터 시작하는 **조회 결과 내 순서**입니다.

등록한 함수가 예외를 던져도 같은 경계에서 변환합니다. 입력 검증에서 발견한 여러 스키마 문제는 `schema.invalid`의 `context.issues`에 남습니다. 호출 번호를 얻기 위해 플러그인을 다시 실행하지 않습니다.

## 원본 선언에서 오류 위치 찾기

일반 객체, 빈칸 없는 배열, 문자열, 유한한 수, 불리언, `null`을 조합하세요. `compileGameResult`로 직접 전달해도 `declarationWriter`와 같은 순회 규칙을 적용합니다. 접근자·숨김 속성·심벌·추가 배열 속성은 `declaration.value`, 순환 참조는 `declaration.cycle`로 거부합니다. 단일 게임에서 루트까지 합쳐 250,000개 값을 허용하고 루트 아래 깊이는 64로 제한합니다. 초과하면 `declaration.limit`입니다. 같은 객체를 여러 위치에서 참조하면 JSON으로 펼쳤을 때처럼 각 위치에서 한 번씩 셉니다.

예를 들어 재생 입력 세 번째 항목의 `event`에 getter를 넣으면 `tryPrepare`는 함수를 호출하기 전에 `path: ['inputs', 2, 'event']`와 `committed: false`를 반환합니다. 검사는 일반 데이터 객체를 위한 것입니다. 외부 프로그램의 Proxy나 실행 코드를 격리하는 기능은 제공하지 않습니다.

잘못된 항목이 많아도 `schema.invalid` 오류 하나에 담기는 상세 진단은 처음 200건입니다. 나머지가 있으면 `context.totalIssues`와 `context.omittedIssues`를 함께 반환합니다. `context.issues`의 각 경로는 검증한 문서를 기준으로 합니다. `plan.tryPrepare({inputs})`의 경우 배열 번호 앞에 `inputs`가 붙습니다.

`declarationSource(...).diagnose(error)`의 첫 항목에는 생략한 건수 `omitted`가 있습니다. 원인이나 분기가 여러 개인 경우 `everlight-engine/authoring`의 `diagnosticPage(locations)`가 그룹별 생략 수와 최종 표시 한도를 합산합니다. `entries`는 표시할 진단, `total`은 원인까지 포함한 전체 수, `causes`는 그중 원인 수, `omitted`는 표시되지 않은 수입니다.

`everlight-engine/authoring`의 `declarationSource`로 파일마다 하나의 원문을 엽니다. `read()` 결과의 값을 컴파일하고 `diagnose(error)`로 위치를 찾습니다. 편집할 때마다 원문을 다시 여세요.

```js
import assert from 'node:assert/strict'
import { declarationSource } from 'everlight-engine/authoring'
import { compileGameResult } from 'everlight-engine/composition'

const text = '{"version":1,"entities":[{"kind":"entity","id":"?","components":[],"rules":[]}],"systems":[]}'
const source = declarationSource(text, 'json', 'camp.json')
const doc = source.read()
const result = doc.ok ? compileGameResult(doc.value) : doc
assert.equal(result.ok, false)
const [diagnostic] = source.diagnose(result.error)
assert.equal(diagnostic.file, 'camp.json')
assert.equal(text.slice(diagnostic.start.offset, diagnostic.end.offset), '"?"')
```

일반 게임은 `compileGameResult`를 사용합니다. 기능을 합성한 문서는 `expandGame(features, doc.value, source.trace)`로 펼칩니다. 시나리오에서는 `compileScenarioResult(doc.value, { features, data, traceSource: source.trace })`로 작성 위치를 기록합니다. 이 정보는 저작 도구만 보관합니다. 원본 문서, 중간 표현, 스냅샷, 오류 자체에는 추가되지 않습니다.

`everlight-inspect`는 실패 시 `error`와 함께 `locations`를 내보냅니다. `--trace`로 진단을 수집하면 `diagnosticLocations`가 각 `diagnostics` 항목의 위치를 같은 순서로 제공합니다.

| 필드 | 의미 |
| --- | --- |
| `path` | 엔진 또는 플러그인에서 보고한 원래 경로 |
| `source` | 실제 원문에서 선택할 수 있는 경로. 키에 마침표가 있어도 분리하지 않습니다. |
| `origin` | 기능이 생성한 엔티티나 시스템의 원래 옵션 경로입니다. 쿼리 결과의 행 번호와 필드 이름을 포함할 수 있습니다. |
| `projectionError` | 위치를 계산하는 호스트 코드가 실패한 경우에만 추가하는 오류입니다. |
| `match` | `exact`는 값, `ancestor`는 누락된 필드의 가장 가까운 상위 선언, `generated`는 생성한 호출, `syntax`는 잘못된 토큰입니다. |
| `start`, `end` | 행과 열은 1부터, UTF-16 오프셋은 0부터 셉니다. 끝 위치는 선택 범위에서 제외합니다. |
| `parent`, `branch` | 원인이 붙은 상위 진단의 배열 인덱스와 병행 분기의 선언 인덱스입니다. 둘 다 0부터 셉니다. |

```sh
node --import tsx --test tests/composition-{locations,inspect,plugin,feature-source}.test.ts
```

### 합성한 기능의 옵션으로 이동하기

점포마다 영업이 끝나는 시각을 선언합니다. 마감 이후의 주문이 거부되면 그 점포의 마감 시각을 원문에서 바로 찾도록 `sourcePath`를 등록합니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  at, compileGame, component, defineFeature, entity, equals, event, expandGame,
  guard, library, ref, reject, seconds, set, when,
} from 'everlight-engine/composition'
import { declarationSource } from 'everlight-engine/authoring'

const market = defineFeature(
  z.strictObject({ closes: z.array(z.number().nonnegative()).min(1) }),
  ({ closes }) => closes.map((end, i) =>
    entity('Shop' + i, component('open', 1),
      when(at(seconds(end)), set('open', 0)),
      when(event('order'), guard(equals(ref('open'), 0), reject('market.closed'))))),
  { sourcePath: (path, part) => path[2] === 'rules' ? ['closes', part] : undefined },
)
const features = library({ market })
const order = features.use('market', { closes: [8, 3] })
const text = JSON.stringify({ version: 1, compose: [order] })
const source = declarationSource(text, 'json', 'day.json')
const day = expandGame(features, source.read().value, source.trace)
const run = compileGame(day).create()
run.advanceTo(4)
assert.ok(run.trySend('order', 1, 'Shop0').ok)
const result = run.trySend('order', 1, 'Shop1')
assert.equal(result.error.code, 'market.closed')
assert.deepEqual(result.error.path.slice(0, 2), ['entities', 1])
assert.deepEqual(source.diagnose(result.error)[0].source, ['compose', 0, 'options', 'closes', 1])
run.dispose()
```

`defineFeatureResult`도 같은 세 번째 인수를 받습니다. `part`는 한 번의 호출에서 나온 조각의 순번이고 `path`는 해당 조각 안의 경로입니다. 엔티티 하나를 반환했다면 조각 안의 엔티티 번호는 항상 0입니다. 게임 하나를 반환했다면 그 안에서의 엔티티 또는 시스템 번호입니다. `override`로 교체한 경우 새 조각을 따릅니다.

반환한 경로는 `options`를 기준으로 해석합니다. `undefined`면 호출 위치를 선택합니다. 데이터 조회로 만든 행은 `origin`에 행 번호와 필드를 기록하고 `source`에는 실제 파일의 조회문을 남깁니다. 기능을 다시 펼치거나 실행 계획에 위치 계산 함수를 저장하지 않습니다.

출력 순서가 설정에 따라 달라진다면 `sourcePath(path, part, options)`의 세 번째 인수를 사용합니다. 표준 `library`는 원문을 추적할 때 호출마다 입력 설정을 한 번 복사하고 동결합니다. [재생 마커](../presentation/animation.ko.md#재생-위치에-효과-놓기)는 앞에 생성한 마커 규칙 수를 읽어 그 뒤의 제어 명령을 원래 순번에 연결합니다.

위치 계산기가 예외를 던지거나 잘못된 경로를 반환하면 원래 오류를 유지합니다. 원문 진단에는 `projectionError.code`로 `source.invalidProjection`이 남습니다. 시나리오에서 신호 연결 중 이미 위치가 필요한 경우에는 `error.context.projectionError`에 기록합니다.

## 편집 중 검사와 실행 미리보기

[언어 서버](../tools/language-server.ko.md)는 문서가 바뀔 때 같은 검사를 실행하고 스키마에 등록된 이름과 옵션을 자동 완성합니다.

`everlight-engine/review`의 `reviewer({features, data})`에 호스트의 기능 라이브러리와 카탈로그를 주입할 수 있습니다. 닫힌 게임 선언과 저장된 스냅샷은 `reviewer()`로 검사합니다. `validate`는 파싱, 참조 연결, 초기 수치 계산과 복원 일관성을 검사합니다. 입력과 타이머는 처리하지 않습니다. `preview`는 독립된 실행기를 지정한 시각까지 진행하고 출력과 복구 건수를 돌려줍니다. 두 경로 모두 실패하면 `error`와 원문 위치 `locations`를 함께 반환합니다.

```js
import assert from 'node:assert/strict'
import { reviewer } from 'everlight-engine/review'
import { game, entity, at, when, seconds, fail } from 'everlight-engine/composition'

const bridge = game(entity('Bridge', when(at(seconds(0)), fail('bridge.closed'))))
const file = {name: 'bridge.json', format: 'json', text: JSON.stringify(bridge)}
const tools = reviewer()
assert.equal(tools.validate(file).ok, true)
const result = tools.preview(file)
assert.equal(result.error.code, 'bridge.closed')
const {start, end} = result.locations[0]
assert.equal(JSON.parse(file.text.slice(start.offset, end.offset)).code, 'bridge.closed')
```

## Studio에서 같은 위치 확인하기

상단의 파일 모양 **선언 검사**를 열면 현재 편집 중인 월드를 복사합니다. **파일 열기**로 JSON이나 YAML을 선택하거나 원문을 붙여넣고 형식을 고릅니다. 시각을 비우면 마지막 입력 시각까지 실행합니다. 입력이 없으면 0초까지만 실행합니다. 예를 들어 `works/expedition.scenario.yaml`을 열고 5.5초를 입력한 후 **검사 실행**을 누르면 엔티티 2개, 규칙 6개와 출력 1건이 표시됩니다.

- 게임, 기능 합성, 월드, 시나리오, 도메인과 [네트워크](../gameplay/network.ko.md)를 검사합니다. 네트워크 선언은 복제 정책과 게임을 연결해 검증하며 외부에 연결하지 않습니다. 시나리오에는 동봉한 `works/data/catalog.json`을 사용합니다. 다른 카탈로그는 CLI의 `--data`로 지정하세요.
- [단위 계산](units.ko.md)은 값과 단위를 함께 표시합니다. [신호 연결](signals.ko.md)에서는 연결 수, 서로 다른 갱신 주기 수, 실행 시각의 수신값을 확인합니다. 처음 8개 값과 나머지 개수를 표시합니다. 엔티티 수에는 자동으로 추가한 연결 제어 엔티티가 포함됩니다.
- [플러그인 선택 파일](plugins.ko.md)은 **플러그인 연결**로 엽니다. `works/orchard.scenario.yaml`과 `works/orchard.plugins.yaml`을 함께 끌어 놓아도 됩니다. 3초에 검사하면 연결된 버전 세 개와 출력 두 건이 보입니다. 시나리오에서 처음 심는 나무 수를 20으로 바꿔 검사하고 `grove.capacity`를 누르면 숫자 20이 선택됩니다. 플러그인 이름에 오류가 있으면 선택 파일로 이동합니다. **사본 저장**은 지금 보고 있는 탭에 적용합니다. 선택 파일 옆 ×를 누르면 기본 기능 목록으로 돌아갑니다.
- [게임 저장 파일](../gameplay/persistence.ko.md)과 실행 스냅샷은 시각을 비우면 저장된 시각에서 검사합니다. 이후 시각을 입력하면 복원 뒤 발생하는 출력과 복구만 집계합니다. 앞선 시각은 `runtime.time`으로 거부합니다. 현재 시각은 `context.currentTick`에 마이크로초로 남습니다.
- 오른쪽 목록의 오류나 원인을 누르면 편집기에서 그 위치가 선택됩니다. 시뮬레이션은 별도 작업에서 실행하고 출력을 개수로만 집계합니다. 열린 월드와 실행 취소 기록은 유지됩니다.
- 같은 참조가 여러 개체에서 실패하면 읽기·쓰기·관계 연결 중 어떤 작업이 영향을 받는지와 개체 수가 보입니다. 예를 들어 세 개체에 `coins`를 쓰다가 두 개체에 열이 없고 한 개체에서 읽기 전용이면 두 사유의 대표 개체와 건수를 나눠 보여 줍니다. 한도를 만나면 일부만 확인했다는 문구가 붙습니다.
- 원문이나 검사 시각을 바꾸면 기존 결과를 지웁니다. `Ctrl / ⌘ + Enter`로 다시 검사하고, **사본 저장**으로 수정한 파일을 내려받습니다. 창을 닫으면 저장하지 않은 사본은 사라집니다.
- Studio의 입력 한도는 파일당 4 MiB이고 한 번의 검사는 12초 뒤 취소됩니다. 처음 200건의 진단을 화면에 표시합니다. **검사 중지**나 창 닫기에서도 작업을 해제합니다.

```sh
npm --prefix examples/studio run test:studio:source
GL=1 npm --prefix examples/studio run test:studio:source
npm run package
ASAR=artifacts/everlight-engine-0.2.0.asar npm --prefix examples/studio run test:studio:source
```

### 설정과 실행 단계에서 서로 다른 오류 다루기

`bind`는 계산 함수나 그 함수를 담은 `ok`, 설정 문제를 담은 `err`을 반환할 수 있습니다. `operation.tryBind(options)`로 설정만 검사할 때는 경로가 옵션에서 시작합니다. 게임을 컴파일하면 오류 경로 앞에 호출 위치와 `options`를 붙이고, 원래 오류는 `cause`에 보존합니다. 스키마 위반은 `operation.options`, 구현이 던진 예외나 잘못된 오류 데이터는 `operation.bind`입니다.

옵션에 스키마 오류가 여러 개 있으면 `operation.options`의 원인에 각 필드의 위치와 메시지가 담깁니다. 원인 하나당 200건까지 보존하고, 넘친 개수는 `omittedIssues`로 표시합니다. `tryBind`는 접근자나 숨긴 속성이 들어 있는 객체를 스키마에 전달하기 전에 거부합니다.

`failures`에는 실행 도중 생길 수 있는 오류를 씁니다. `{code, kind}`로 선언하면 `catalog()`의 `failureKinds`와 `plan.failurePaths()`에 반영됩니다. 구현이 약속한 종류를 어기면 `operation.contract` 불변식 위반이 됩니다. 기존 문자열 코드는 실행 때 종류를 결정합니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  compileGame, compileGameResult, game, entity, primitive, algebra, when, event,
  emit, recover, onError, payload, ok, err, issue,
} from 'everlight-engine/composition'

const fraction = primitive({
  id: 'pump.fraction', version: 1, parameters: ['litres'],
  options: z.strictObject({ capacity: z.number() }),
  failures: [{ code: 'pump.overflow', kind: 'rejection' }],
  bind: ({capacity}) => capacity <= 0
    ? err(issue('pump.capacity', {path:['capacity'], context:{capacity}}))
    : ok(litres => litres > capacity
      ? err(issue('pump.overflow', {kind:'rejection', path:['litres'], context:{litres, capacity}}))
      : litres / capacity),
})
const options = { algebra: algebra(fraction) }
const tank = capacity => game(entity('Tank', when(event('fill'),
  recover(emit('level', fraction({capacity}, payload())), onError('pump.overflow', emit('stop'))),
)))
const invalid = compileGameResult(tank(0), options)
assert.equal(invalid.error.code, 'pump.capacity')
assert.deepEqual(invalid.error.path.slice(-2), ['options','capacity'])
const run = compileGame(tank(20), options).create()
assert.equal(run.send('fill', 8)[0].value, 0.4)
assert.equal(run.send('fill', 21)[0].name, 'stop')
run.dispose()

const open = game(entity('Tank', when(event('fill'), emit('level', fraction({capacity:20}, payload())))))
const pump = compileGame(open, options).create()
const overflow = pump.trySend('fill', 21)
assert.equal(overflow.error.context.argument, 0)
assert.deepEqual(overflow.error.cause.path, ['litres'])
pump.dispose()
```

실행 중 하나의 인수가 문제라면 원인 오류의 `path`에 매개변수 이름 하나를 넣습니다. 예제의 `litres`는 첫 번째 인수이므로 바깥 오류에서 `context.argument`는 0입니다. [원문 진단](#원본-선언에서-오류-위치-찾기)에서 바깥 오류는 호출식, 그 원인은 `args[0]`의 입력식을 선택합니다. 매개변수 한 개로 특정할 수 없는 원인은 호출식 전체를 선택합니다.

`npm run build:core` 뒤 `node tests/primitive-options-bench.mjs`로 256×256 필드의 컴파일 시간을 비교할 수 있습니다. 두 경우 모두 같은 격자를 읽고 최종 높이를 검사합니다. 하나는 외부 등록을 통해 공개 옵션 검사를 다시 거치고, 하나는 선언 전체를 검사한 뒤 내부에서 연산의 옵션 스키마만 검증합니다.

## 조건이 바뀐 순간의 게임 시각

`gameTime()`은 시뮬레이션이 시작한 뒤 지난 초를 마이크로초 단위로 읽는다. 같은 틱의 여러 규칙은 같은 시각을 받는다. `wait` 뒤에는 재개 시각을 읽고, 저장한 시점으로 돌아가면 해당 게임의 시계를 따른다. 벽시계와 장치 속도는 개입하지 않는다.

```js
import assert from 'node:assert/strict'
import {
  above, add, compileGame, component, derive, entity, event, game, gameTime,
  multiply, ref, rule, set, when,
} from 'everlight-engine/composition'

const pad = entity('Pad',
  component('touch', 0),
  component('since', 0),
  derive('elapsed', add(gameTime(), multiply(-1, ref('since')))),
  when(event('land'), set('touch', 1)),
  rule('start', when(above(ref('touch'), 0), set('since', gameTime()))),
)
const plan = compileGame(game(pad))
const start = plan.graph.rules.find(r => r.id === 'Pad#start')
assert.deepEqual(start.watches, ['Pad.touch'])
assert.ok(start.reads.includes('$time'))
const run = plan.create()
run.advanceTo(1.25)
run.send('land')
run.advanceTo(1.75)
run.send('land')
assert.equal(run.read(ref('Pad', 'since')), 1.25)
assert.equal(run.read(ref('Pad', 'elapsed')), 0.5)
run.dispose()
```

반응 규칙의 `reads`는 조건과 효과의 전체 읽기 집합이다. `watches`는 조건을 다시 평가할 입력이다. `Pad.touch`가 바뀌어 조건이 거짓에서 참이 될 때만 `since`를 덮어쓴다. 시간이나 진폭을 효과에서만 읽으면 그 순간까지 계산된 값을 얻는다. 관련 없는 쓰기는 이 규칙의 실패 경로나 `atomic`의 복원 대상에 포함되지 않는다. 시간 자체에 대한 판정은 `when(frequency(60), guard(above(gameTime(), 1), …))`처럼 표본 시각을 정해야 한다.

## 정수 시각으로 두 사건의 간격 재기

`gameTick()`과 `gameTime()`은 같은 시뮬레이션 시계를 읽는다. 전자는 정수 마이크로초, 후자는 초다. 둘 다 그래프의 `$time`을 읽고 타이머나 입력이 발생한 시점에서 평가된다. 시간 자체는 반응 조건의 깨우기 신호로 사용할 수 없다.

```js
import assert from 'node:assert/strict'
import { game, entity, component, derive, compileGame, event, gameTick,
  when, ref, set, add, multiply, restoreGame } from 'everlight-engine/composition'

const watch = entity('Relay',
  component('start', 0),
  when(event('start'), set('start', gameTick())),
  derive('elapsed', add(gameTick(), multiply(-1, ref('start')))),
)
const run = compileGame(game(watch)).create()
run.advanceToTick(1_000_001)
run.send('start')
const copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
assert.deepEqual(copy.tryAdvanceToTick(1_000_004), { ok: true, value: 1_000_004 })
assert.equal(copy.read(ref('Relay', 'elapsed')), 3)
assert.equal(run.tick, 1_000_001)
run.dispose()
copy.dispose()
```

`advanceToTick`과 `tryAdvanceToTick`의 인자는 절대 시각이다. 현재 틱부터 `Number.MAX_SAFE_INTEGER - 86_400_000_000`까지 정수만 받는다. 상한은 24시간 뒤 예약을 안전하게 표현할 여유를 남긴다. 거부하면 `runtime.time`과 `committed: false`를 받는다. 같은 틱에 남은 예약은 재시도할 수 있다.

긴 실행에서는 정수 틱 둘이 초로 환산했을 때 같은 값일 수 있다. `run.advanceTo(run.time)`은 현재 틱을 유지한다. 정확한 시각을 옮길 때는 `run.tick`과 `advanceToTick`을 사용한다. 읽기 전용 수식에 시각을 직접 지정하지 않으면 `ObservationPort.tick`을 먼저 읽고, 없으면 `time`을 마이크로초로 반올림한다. 한 번의 평가에서 시계는 한 번만 읽는다.

## 값이 달라진 순간에 반응하기

체력이 이미 0이면 피해 명령을 한 번 더 보내도 피격음을 내지 않습니다. `decreased`는 체력 열이 실제로 줄어든 때만 실행합니다. 아래에서 세 번의 피해 명령으로 발생한 소리는 두 번입니다. 두 번째 피해량은 남아 있던 체력 5입니다.

```js
import assert from 'node:assert/strict'
import {
  add, bounds, compileGame, component, decreased, emit, entity, event,
  game, increased, increment, multiply, payload, ref, when,
} from 'everlight-engine/composition'

const health = ref('Beacon','health')
const change = add(payload('before'), multiply(-1, payload('after')))
const target = entity('Beacon', component('health', 30, bounds(0, 30)),
  when(event('adjust'), increment('health', payload())))
const monitor = entity('Panel',
  when(decreased(health), emit('hit', change)),
  when(increased(health), emit('recover', payload('after'))))
const run = compileGame(game(target, monitor)).create()
const send = amount => run.send('adjust', amount, 'Beacon').map(o => [o.name, o.value])
assert.deepEqual(send(-25), [['hit',25]])
assert.deepEqual(send(-25), [['hit',5]])
assert.deepEqual(send(-25), [])
assert.deepEqual(send(10), [['recover',10]])
run.dispose()
```

- `changed(ref('health'))`은 양방향, `increased`와 `decreased`는 각각 증가와 감소를 관찰합니다. 다른 엔티티의 `ref`, `related`로 찾은 열과 이산 파생값도 사용할 수 있습니다. `playWhen(decreased(health))`로 [재생 시계](../presentation/animation.ko.md#재생-위치에-효과-놓기)를 다시 시작할 수 있습니다.
- 한 단계에서는 이전 값과 파생 계산 및 연쇄 반응이 끝난 값을 비교합니다. 동시에 더한 값과 뺀 값이 상쇄되면 실행하지 않습니다. `sequence`는 각 단계에서 새로 비교합니다. `atomic`이 거부되면 내부에서 시작한 연쇄 변경, 화면·소리 출력과 재생 예약을 함께 되돌립니다.
- `payload('before')`와 `payload('after')`는 이 규칙이 관찰한 전후 값입니다. 입력 이벤트가 보낸 값은 입력 규칙에서 읽습니다. 이미 시작한 `after`가 기다리는 동안 값이 다시 바뀌거나 저장·복원해도 최초의 두 값을 유지합니다. 복원 시 방향이나 범위가 맞지 않으면 `runtime.continuation`을 반환합니다.
- 초기화·복원·구조 변경으로 기준값을 잡을 때는 변경 이벤트가 없습니다. `hold` 효과는 적용과 만료에 반응할 수 있습니다. `gameTime()`·`gameTick()`·`pulse`에 연속적으로 의존하는 열에는 `reactive.continuous`가 발생합니다. `frequency`로 정한 시각에 별도 열에 기록한 값을 관찰하세요.
