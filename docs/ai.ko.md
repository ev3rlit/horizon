# 관찰한 값으로 행동 고르기

[도메인 명령](domains.ko.md) · [조건과 오류 처리](algebra.ko.md) · [행동 선언 스키마](behavior.schema.json)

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
