# 관찰한 값으로 행동 고르기

[도메인 명령](../language/domains.ko.md) · [조건과 오류 처리](../language/algebra.ko.md) · [행동 선언 스키마](../../schemas/behavior.schema.json)

[입력 범위를 지정한 명령](../language/domains.ko.md#명령에-값을-전달하기)은 `perform('pack', 3)`처럼 호출합니다. 컴파일러가 명령의 정수·실수 범위를 확인합니다. 지정한 값은 판단 기록에 남고, 생략하면 명령의 기본값을 사용합니다.

[여러 필드를 받는 주문](../language/domains.ko.md#손님이-정할-수-있는-주문-항목)은 `perform('buy', { quantity: 3, freight: 2.5 })`처럼 작성합니다. 단가는 상점이 정합니다. 수량이 허용 범위를 벗어나면 `value.quantity` 위치에 `behavior.argument`가 남습니다.

`everlight-engine/ai`의 `behavior`는 한 엔티티를 기준으로 조건을 읽고, 플레이어와 같은 도메인 명령을 실행합니다. 아래 승강기는 문이 열려 있어 첫 출발 요청이 거부되면 문을 닫습니다. 다음 판단 시점에 출발합니다.

```js
import assert from 'node:assert/strict'
import {
  entity, component, ref, when, event, atomic, sequence, ensure, equals, below,
  increment, set, emit,
} from 'everlight-engine/composition'
import { domain, command, compileDomain } from 'everlight-engine/domains'
import {
  behavior, consider, selector, perform, onRejection, compileBehaviorResult,
} from 'everlight-engine/ai'

const lift = compileDomain(domain(
  entity('Lift', component('closed', 0), component('floor', 0),
    when(event('depart'), atomic(sequence(
      ensure(equals(ref('closed'), 1), 'door.open'),
      increment('floor', 1),
      emit('bell'),
    ))),
    when(event('secure'), set('closed', 1)),
  ),
  command('up', 'depart', 'Lift'), command('close', 'secure', 'Lift'),
))
const driver = behavior('Lift', selector(
  consider(below(ref('floor'), 1),
    onRejection(perform('up'), 'door.open', perform('close'))),
))
const plan = compileBehaviorResult(JSON.parse(JSON.stringify(driver)), lift)
assert.ok(plan.ok)
const { run } = lift.create()
const agent = plan.value.connect(run)
const first = agent.step()
assert.ok(first.ok)
assert.deepEqual(first.value.attempts.map(a => a.command), ['up', 'close'])
assert.equal(first.value.attempts[0].error.code, 'door.open')
assert.equal(run.read(ref('Lift', 'floor')), 0)
run.advanceTo(1)
assert.equal(agent.step().value.receipt.outputs[0].name, 'bell')
assert.equal(run.read(ref('Lift', 'floor')), 1)
assert.equal(agent.step().error.code, 'behavior.idle')
run.dispose()
```

- `consider`는 조건이 맞을 때만 하위 행동을 평가합니다. `selector`는 건너뛴 후보 다음으로 진행하고 실행한 명령의 결과를 돌려줍니다. 어떤 후보도 적용되지 않으면 `behavior.idle`입니다.
- `onRejection`은 지정한 명령 거부에만 대체 행동을 시도합니다. `phase`가 `runtime`이고 `kind`가 `rejection`이며 `context.committed`가 명시적으로 거짓이어야 합니다. 취소, 전달 오류, 부분 결제, 확정 여부를 알 수 없는 응답에서는 멈춥니다. 대체 행동이 실패하면 원래 거부가 `cause`에 남습니다.
- `step()` 한 번은 한 번의 판단입니다. 시간을 진행하는 주체는 기존 실행기입니다. 시각을 따로 전달하면 관찰식에서만 사용합니다. 결과의 `checks`, `attempts`, `receipt`로 판정과 명령, 확정된 출력 경로를 구분합니다.
- `compileBehaviorResult`는 선택되지 않은 후보까지 명령과 참조를 검사합니다. `plan.value.reads`와 `commands`는 필요한 상태와 명령 목록입니다. 조건의 연산 실패에는 행동 선언의 경로가, 실행한 명령의 오류에는 게임 규칙의 경로와 `context.behavior`가 남습니다.

`everlight-inspect platform.json --behavior=driver.yaml --at=500ms --trace`는 도메인과 행동 파일을 각각 읽어 지정 시각까지 진행한 후 한 번 판단합니다. `--replay=inputs.json`을 추가하면 같은 시각까지 기록된 입력을 먼저 적용합니다. `--schema=behavior`로 스키마를 얻을 수 있습니다. `--ir`은 연결을 검사한 행동 선언을 출력합니다.

## 통로가 바뀔 때 다시 길 찾기

`passage`는 한 방향의 통로입니다. 양방향 통로라면 각 방향의 명령과 비용을 따로 선언합니다. 지점 번호는 부호 없는 32비트 정수입니다. 비용의 기본값은 1이고 0도 허용합니다. `open`이 거짓인 통로의 비용은 읽지 않습니다. 활성 통로의 비용이 음수이면 그 위치를 가리키는 `navigation.cost`로 실패합니다.

```js
import assert from 'node:assert/strict'
import { entity, component, ref, when, event, set, payload, above, emit } from 'everlight-engine/composition'
import { compileDomain, domain, command } from 'everlight-engine/domains'
import {
  navigation, passage, navigate, compileNavigation, compileBehavior,
  behavior, selector, perform,
} from 'everlight-engine/ai'

const depot = compileDomain(domain(
  entity('Drone', component('at', 0), component('gate', 1),
    when(event('move'), set('at', payload())),
    when(event('close'), set('gate', 0)),
    when(event('dock'), emit('arrived'))),
  command('bridge', 'move', 'Drone', 1), command('bypass', 'move', 'Drone', 2),
  command('base', 'move', 'Drone', 3), command('land', 'dock', 'Drone'),
))
const paths = navigation(
  passage(0, 1, 'bridge'), passage(1, 3, 'base', { open: above(ref('gate'), 0) }),
  passage(1, 2, 'bypass'), passage(2, 3, 'base'),
)
const home = navigate(paths, ref('at'), 3)
const { run } = depot.create()
const route = compileNavigation(home, depot, 'Drone').find(run)
assert.deepEqual(route.value.waypoints, [0, 1, 3])
const flight = behavior('Drone', selector(home, perform('land')))
const pilot = compileBehavior(flight, depot).connect(run)
assert.equal(pilot.step().value.receipt.command, 'bridge')
run.send('close')
const next = pilot.step()
assert.deepEqual(next.value.routes[0].route.waypoints, [1, 2, 3])
assert.equal(next.value.receipt.command, 'bypass')
assert.equal(pilot.step().value.receipt.command, 'base')
assert.equal(pilot.step().value.receipt.outputs[0].name, 'arrived')
run.dispose()
```

`find`는 경로와 총비용, 통로 번호 및 명령을 반환하며 게임 상태는 바꾸지 않습니다. 탐색은 다익스트라 알고리즘을 사용합니다. 비용이 같으면 선언 순서로 탐색해 먼저 찾은 경로를 유지합니다. 지점이 없는 경우는 `navigation.waypoint`, 도달할 수 없는 경우는 `navigation.unreachable`입니다. 후자는 `onRejection`으로 처리할 수 있습니다.

`step`은 매 판단 시점에 다시 길을 찾고 첫 번째 이동 명령만 요청합니다. 실제로 위치를 바꿀지는 게임 규칙이 결정합니다. 이미 목적지라면 다음 후보를 검사합니다. 현재 입력은 명시적인 통로 그래프입니다. 지형에서 이동 가능 영역을 자동으로 추출하는 작업은 별도로 수행해야 합니다.
