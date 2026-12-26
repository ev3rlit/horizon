# 계획을 미리 실행한 뒤 실제 월드에 적용하는 조건

[전체 분석](analysis.ko.md) · [원문](proposal.ko.md) · [회복 판정](evaluation.ko.md) · Execution 계약(`docs/features/execution/contract.ko.md`)

**01 Ultra 분석 · 2026-12-26** — 원문 18~21·31·39~41·47·51절을 두 실행 방식에서 확인했다. 저장소 루트에서 각 JavaScript 블록을 `node --import tsx --input-type=module`로 독립 실행한다.

## W1 · 체력과 틱이 그대로인데 미리보기 결과가 바뀐다

현재 체력 50, 최대 체력 100인 정찰병에게 물약 한 병과 마나 한 점이 있다. “체력을 80% 이상으로 회복하되 마나를 쓰지 않는다”는 요청을 가정했다. 목표 식은 하나만 연결하고 [같은 저장본에서 분기](../../../packages/engine/src/worlds/runtime.ts)한 월드들에 후보 입력을 각각 보냈다.

| 시작 시 대기 입력 | 실행한 후보 | 종료 체력 | 마나 / 물약 | 80% 이상 | `healed`에 실린 값 |
| --- | --- | ---: | --- | --- | ---: |
| 없음 | 물약 | 80 | 1 / 0 | 충족 | 50 |
| 없음 | 회복 마법 | 90 | 0 / 1 | 충족 | 50 |
| 없음 | 물약, 회복 뒤 순차 출력 | 80 | 1 / 0 | 충족 | 80 |
| 피해 15 | 물약 | 65 | 1 / 0 | 미달 | 35 |

- **목표와 제약.** 앞의 두 후보 모두 회복 목표에 도달한다. 마법은 마나 제약을 위반한다. 여기서는 격리한 실행의 결과를 비교했다. 실제 주체의 마나 사용을 금지하는 권한 검사나 플래너는 설치하지 않았다. 마나 소비를 금지하는 규칙은 나중에 마나를 돌려줘도 처음부터 지출할 수 없도록 적용 시점에 검사해야 한다.
- **출력의 의미.** [같은 단계에 있는 효과](../../guides/language/composition.ko.md)는 실행 전 값을 함께 읽는다. 체력을 올리고 같은 단계에서 `emit('healed', hp)`를 호출하면 출력에는 회복 전 체력이 실린다. 두 효과를 `sequence`로 연결하니 출력이 80으로 바뀌었다. 이름만으로 출력이 최종 체력을 담는다고 가정할 수 없다.
- **계획의 유효성.** [입력 대기열](../../../packages/engine/src/worlds/instance.ts)은 스텝 전에 바뀐다. 피해를 게시한 직후 표시 체력, 대상 세대, 시뮬레이션 틱은 같고 대기 입력 수만 0에서 1로 늘었다. 같은 후보를 재평가하자 목표에 미달했다. 비교를 위해 실제 월드에서도 그대로 실행하니 물약이 소모됐다. 모든 미리보기 동안 실제 월드 구독은 0건, 실제 실행에서는 1건이었다.

**제안.** 미리보기에서 사용한 상태와 입력 순서를 함께 보존한다. 실행 시 소유자가 순서를 확정하는 지점에서 선행 입력을 반영해 전제와 비용을 다시 확인한다. 결과가 바뀌면 이전 예측을 폐기한다. 사용자가 물약 사용을 직접 요청했는지, 목표 달성을 조건으로 수단을 맡겼는지에 따라 미달이 예상되는 행동을 계속할지 결정한다. 대기열 길이는 이 실험에서 차이를 보여 줄 뿐이다. 길이가 같아도 내용과 순서는 달라질 수 있다.

<details>
<summary>W1 · 재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { game, entity, component, event, when, ensure, atLeast, increment,
  emit, ref, divide, sequence } from './packages/engine/src/composition/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'

const stat = name => ref('Scout', name)
const hp = stat('hp'), mana = stat('mana'), potions = stat('potions')
const heal = (method, cost, amount, ordered = false) => {
  const effects = [ensure(atLeast(cost, 1), 'empty'), increment(cost, -1),
    increment(hp, amount), emit('healed', hp)]
  return when(event(method), ordered ? sequence(effects) : effects)
}
const battle = game(entity('Scout',
  component('hp', 50), component('maxHp', 100),
  component('mana', 1), component('potions', 1),
  heal('drink', potions, 30), heal('cast', mana, 40), heal('ordered', potions, 30, true),
  when(event('hit'), increment(hp, -15))))
const plan = compileWorlds({version: 1, definitions: [
  {id: 'battle', game: battle, clock: {source: 'manual', hz: 10}},
]})
const goal = plan.definition('battle').plan.predicate('Scout',
  atLeast(divide(hp, stat('maxHp')), 0.8))
assert.ok(goal.ok)
const r = plan.create()
try {
  const main = r.instantiate('battle', 'main', 73)
  const sent = []
  r.subscribe(main, ({output}) => sent.push(output.value))
  r.start(main)
  const observe = h => {
    const read = field => r.read(h, field)
    const result = goal.value.evaluate({read})
    assert.ok(result.ok)
    return [read(hp), read(mana), read(potions), result.value]
  }
  const preview = (source, method) => {
    const h = r.fork(source, method)
    try {
      r.post(h, method)
      r.step(h)
      assert.deepEqual(r.requests(h).map(x => x.output.name), ['healed'])
      return [...observe(h), r.requests(h)[0].output.value]
    } finally { r.dispose(h) }
  }
  const before = r.snapshot(main)
  assert.deepEqual(preview(before, 'drink'), [80, 1, 0, true, 50])
  assert.deepEqual(preview(before, 'cast'), [90, 0, 1, true, 50])
  assert.deepEqual(preview(before, 'ordered'), [80, 1, 0, true, 80])
  assert.deepEqual(r.snapshot(main), before)
  r.post(main, 'hit')
  const queued = r.snapshot(main)
  assert.equal(before.simulation.tick, queued.simulation.tick)
  assert.deepEqual(observe(main), [50, 1, 1, false])
  assert.deepEqual([before.inbox.length, queued.inbox.length], [0, 1])
  assert.deepEqual(preview(queued, 'drink'), [65, 1, 0, false, 35])
  assert.deepEqual(sent, [])
  r.post(main, 'drink')
  r.step(main)
  assert.deepEqual(observe(main), [65, 1, 0, false])
  assert.deepEqual(sent, [35])
} finally { r.close() }
```

</details>

## W2 · 두 번 회복해도 출력 번호는 그대로다

작업 트리의 Execution 월드(`packages/engine/src/worlds/execution.ts`)에서 10 Hz로 체력을 10씩 올린다. 체력이 100에 도달할 때만 출력한다. 이 경로의 저장 데이터에 있는 `revision`은 발행한 출력 수에 따라 증가한다.

| 전투 시각 | 확정 횟수 `tick` | 체력 | 출력 번호 `revision` |
| --- | ---: | ---: | ---: |
| 시작 | 0 | 70 | 0 |
| 100 ms | 1 | 80 | 0 |
| 200 ms | 2 | 90 | 0 |
| 300 ms | 3 | 100 | 1 |

세 번째 확정 때 화면 구독자가 실패했다. 결과는 `committed`와 경고 1건이었다. 같은 실행 요청을 다시 제출했을 때 새 통지는 0건이었다. 상태 목표는 100 ms에 이미 충족됐다. 출력 번호가 달라질 때만 목표를 평가하면 200 ms 늦게 발견한다.

**제안.** 상태 관측에는 대상 세대와 확정 순서를 사용하고, 사건 소비는 해당 스트림의 발행 위치를 사용한다. bindWorldOperation(`packages/engine/src/worlds/operation.ts`)은 같은 세대·확정 틱의 계산을 여러 소비자가 재사용할 때 참고할 수 있다. [방의 저장 번호](authority.ko.md)와 [선언 편집 번호](../../../packages/engine/src/declaration/state.ts)도 증가 조건이 다르다. 모든 번호에 한 종류의 최신성 검사를 적용할 수 없다.

<details>
<summary>W2 · 재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { frequency } from './packages/engine/src/composition/index.ts'
import { compileExecution } from './packages/engine/src/execution/index.ts'
import { openExecutionWorld } from './packages/engine/src/worlds/index.ts'

const get = r => { assert.ok(r.ok, r.error?.code); return r.value }
const plan = get(compileExecution({
  version: 1, sources: {}, maps: {},
  root: { kind: 'group', id: 'team', pause: 'inherit', inputs: {}, outputs: {},
    children: [{ kind: 'unit', id: 'regen', work: 'heal', clock: 'sim',
      when: frequency(10), reads: {} }] }
}, { contracts: { notice: 'event' }, work: {
  heal: { executor: 'cpu', inputs: {}, outputs: { full: 'notice' },
    writes: ['hp'], effects: [] }
}}))
const options = {
  scope: { id: 'arena', generation: 1 },
  state: { hp: 70 }, schema: z.strictObject({ hp: z.int() }),
  work: { heal: ({ hp }) => ({
    state: { hp: hp + 10 }, outputs: hp === 90 ? ['full'] : []
  }) }
}
const w = get(openExecutionWorld(plan, options))
try {
  const read = () => {
    const s = get(w.snapshot())
    return [s.tick, s.at, s.state.hp, s.revision]
  }
  const q = seq => ({ clock: 'sim', seq, through: 100000 * seq })
  const commits = []
  w.subscribe(c => commits.push(c.state.hp))
  assert.deepEqual(read(), [0, 0, 70, 0])
  get(w.advance(q(1)))
  assert.deepEqual(read(), [1, 100000, 80, 0])
  get(w.advance(q(2)))
  assert.deepEqual(read(), [2, 200000, 90, 0])
  w.subscribe(() => { throw Error('display offline') })
  const last = get(w.advance(q(3))).notices[0]
  assert.equal(last.receipt.status, 'committed')
  assert.equal(last.receipt.warnings.length, 1)
  assert.deepEqual(read(), [3, 300000, 100, 1])
  assert.equal(get(w.advance(q(3))).notices.length, 0)
  assert.deepEqual(commits, [80, 90, 100])
} finally { w.dispose() }
```

</details>

## 어떤 실행을 미리 볼 수 있나

| 기존 수단 | 확인할 수 있는 것 | 보강할 경계 |
| --- | --- | --- |
| [runtime.analyze와 execute](../../../packages/engine/src/declaration/operations.ts) | 초기 선언에 대한 참조·접근 분석과 실제 세션의 사전 검사 | 사전 검사 후에도 게임 규칙은 입력을 거부할 수 있다. 예상 영향과 실제로 반영된 범위를 따로 기록한다. |
| [fork와 replay](../../../packages/engine/src/worlds/replay.ts) | 저장 가능한 월드에서 입력 후보별 결과와 발행 요청을 비교한다. | W1에서 분기 출력을 격리했다. 임의의 호스트 호출이나 외부 결제 격리는 증명하지 않았다. 분기 상태를 원본에 덮어쓰지 말고 승인된 행동을 현 상태에 적용한다. |
| [evaluateWorlds](../../../packages/engine/src/worlds/evaluate.ts) | 미리 선언한 입력열을 비교한다. 외부 효과나 공유 자원 충돌은 병렬 배치를 제한한다. | 순차 실행도 외부 효과를 막아 주지는 않는다. 효과가 미상인 경우에는 효과를 차단하거나 모의할 수 있는 경로에서만 미리 실행한다. |
| [저장 프로필 검사](../../../packages/engine/src/worlds/snapshot.ts) | `composition-v1`은 외부 프로세서나 사용자 대수가 포함된 경우를 제한한다. | 기존 GAS 실험 1절(`docs/features/multi-world-runtime/simulation-verification.ko.md`)을 재실행했다. 12틱 실행 후 저장이 `world.unsupported`로 거부됐다. 실행 가능과 미리보기 가능을 별도로 조회해야 한다. |

W1은 기존 `WorldRuntime`, W2는 별도 `openExecutionWorld` 경로에서 실행했다. 두 경로의 저장본 교환, 자동 재계획, 실제 입출력 장치, 원격 거래의 원자성은 검증하지 않았다.
