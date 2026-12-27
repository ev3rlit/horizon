# 능력의 조건과 결과 조합하기

[입력과 효과](../language/algebra.ko.md) · [충돌과 도메인 명령](../language/domains.ko.md) · [플러그인](../language/plugins.ko.md)

반복 시전, 중단 환불, 화상과 광역 폭발을 조합하려면 [불사조의 심판 작성하기](#불사조의-심판-작성하기)에서 시작하세요.

누가 자원을 쓰는지, 어느 개체가 피해를 받는지, 언제 다시 쓸 수 있는지를 각각 지정합니다. `everlight-engine/gameplay`의 동기 함수는 [일반 효과](../../../packages/engine/src/gameplay/ability.ts)를 조립합니다. 결과는 `game`에 그대로 저장되며 배포한 게임을 실행하는 데 게임플레이 등록소가 필요하지 않습니다.

## 발사와 다음 발사 사이

사수는 두 표적을 번갈아 겨냥해도 같은 에너지와 대기 시간을 사용합니다. `targeted`는 수신자를 지정하게 하고, `ability`는 지정한 효과를 순서대로 실행합니다. 앞 단계에서 계산한 값이 다음 단계에 보입니다. 뒤에서 거부하거나 실패하면 이번 사용으로 발생한 상태 변경, 예약, 반응, 출력이 함께 취소됩니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, ref, emit, event, targeted,
  when, deadline, duration, gameTick, and, compose, errorDetails,
} from 'everlight-engine/composition'
import {
  ability, cooldown, damage, spend, affords, ready, remainingTicks,
} from 'everlight-engine/gameplay'

const energy = ref('Ranger', 'energy')
const next = ref('Ranger', 'readyAt')
const useBow = compose(cooldown(next, duration('250ms')), spend(energy, 3))
const target = id => entity(id, component('health', 10),
  when(targeted(event('arrow')), ability(
    useBow, damage(ref('health'), 6), emit('contact', ref('health')),
  )),
)
const plan = compileGame(game(
  entity('Ranger', component('energy', 6), component('readyAt', 0),
    when(deadline(next), emit('ready', gameTick()))),
  target('North'), target('South'),
))
const canFire = plan.predicate('Ranger', and(ready(next), affords(energy, 3))).value
const remaining = plan.formula('Ranger', remainingTicks(next)).value
const run = plan.create()
assert.equal(run.send('arrow', 1, 'North')[0].value, 4)
run.advanceToTick(249999)
assert.equal(remaining.evaluate(run).value, 1)
const early = run.trySend('arrow', 1, 'South')
assert.equal(early.error.code, 'ability.cooldown')
assert.deepEqual(errorDetails(early.error), {readyAt: 250000, remainingTicks: 1})
assert.equal(early.error.context.committed, false)
assert.equal(run.read(energy), 3)
run.advanceToTick(250000)
assert.equal(canFire.evaluate(run).value, true)
assert.equal(run.send('arrow', 1, 'South')[0].value, 4)
assert.equal(run.read(energy), 0)
run.dispose()
```

`readyAt`에는 게임 시작 이후의 정수 마이크로초가 들어갑니다. `cooldown`은 `Seconds`를 받아 정수 틱으로 변환합니다. 값이 0인 열은 처음부터 준비된 상태입니다. 종료 시각에 알림이 필요하면 사수에 `deadline`을 한 번만 선언합니다. 알림을 생략해도 `ready`와 `remainingTicks`로 같은 열을 읽을 수 있습니다. 서로 다른 기술이 대기 시간을 공유하려면 같은 열을 넘기고, 독립적이면 열을 나눕니다.

| 효과 | 규칙과 오류 |
| --- | --- |
| `spend(balance, price)` | 가격이 0 이하이면 `ability.cost`, 잔액이 모자라면 `ability.resource`입니다. 무료 기술에는 비용 단계를 넣지 않습니다. |
| `cooldown(until, delay)` | 재사용이 이르면 `ability.cooldown`, 정수 틱으로 반올림한 간격이 0이면 `ability.duration`입니다. |
| `damage(health, amount)` | 체력이 이미 0 이하면 `target.depleted`, 피해량이 0 이하면 `ability.damage`입니다. 체력은 0까지만 줄어듭니다. |

`spend`와 `damage`는 각 단계에 도달했을 때 비용과 피해량을 한 번씩 계산합니다. 변동 수식은 [`withValue`](../language/algebra.ko.md#여러-단계에서-같은-값-쓰기)로 펼쳐집니다. 지출을 거부할 때 `required`에도 검사에 사용한 가격이 들어갑니다. 대상 체력이 0이면 피해량을 계산하지 않습니다. 가격과 피해가 같은 기준값을 써야 한다면 호출하는 쪽에서 한 번 묶으세요.

```js
import assert from 'node:assert/strict'
import {
  compileGame, component, entity, event, game, local, multiply, ref, when, withValue,
} from 'everlight-engine/composition'
import { ability, damage, spend } from 'everlight-engine/gameplay'

const energy = ref('Archer', 'energy')
const health = ref('Target', 'health')
const power = local('power')
const shot = withValue(power, multiply(energy, 0.5),
  ability(spend(energy, power), damage(health, power)),
)
const run = compileGame(game(
  entity('Archer', component('energy', 8), when(event('fire'), shot)),
  entity('Target', component('health', 9)),
)).create()
run.send('fire')
assert.deepEqual([run.read(energy), run.read(health)], [4, 5])
run.send('fire')
assert.deepEqual([run.read(energy), run.read(health)], [2, 3])
```

잔액과 체력은 일시 효과를 씌우지 않은 이산 값으로 두고, 하한은 0 또는 무제한으로 둡니다. 할인이나 증폭은 비용·피해량 수식에 적용합니다. `readyAt`은 범위 제한 없이 쓰는 전용 시각 열입니다. 입력이 잘못된 경우와 사용이 거부된 경우는 오류 코드와 발생 위치로 구분합니다. `affords`와 `ready`는 AI나 화면이 미리 확인할 수 있는 조건이며, 실행할 때에도 같은 상태를 검사합니다.

`ability(a, b)`는 `atomic(sequence(a, b))`로 펼쳐집니다. `wait`와 난수 추첨, 일시 효과의 추가·해제처럼 원자적 범위에서 허용하지 않는 연산이 있으면 컴파일 단계에서 `atomic.unsupported`를 받습니다. 피격 표시는 `emit`이나 `decreased`로 알리고, 실제 재생은 확정된 결과를 받는 호스트가 담당합니다. 외부 장치 오류와 다른 수신 규칙까지 되돌리지는 않습니다.

## 실행 중에 능력을 주고 빼앗기
<!-- everlight {"key":"gather","exampleRefs":["deskwar/gather"],"apiRefs":["everlight-engine/gameplay#AbilitySystem.readGrants@instance","everlight-engine/gameplay#AbilitySystem.grant@instance","everlight-engine/gameplay#AbilitySystem.revoke@instance"]} -->

`actors`의 `grants`는 시작할 때 주는 능력입니다. 어떤 장소에 있는 동안에만 쓰는 능력은 실행 중에 `grant`로 주고 `revoke`로 회수합니다. `grant`를 두 번 부르면 능력도 두 개가 되므로 `readGrants`로 먼저 확인합니다.

```js
import assert from 'node:assert/strict'
import { compileGame } from 'everlight-engine/composition'
import { AbilityRuntime, attributeSet, cast, contribution, gameplay } from 'everlight-engine/gameplay'

const abilities = AbilityRuntime.processor()
const plan = compileGame(gameplay({
  definitions: [
    attributeSet('Bag', { id: 'Paper', base: 0, min: 0 }),
    contribution('Sheet', 'Paper', 1),
    cast('Gather', {}, { op: 'apply', effect: 'Sheet', to: 'owner' }),
  ],
  actors: [{ id: 'Clip', attributes: ['Bag'] }],
}), { processors: [abilities] })
const run = plan.create()
const clip = run.processor(abilities).actor('Clip')
const near = inside => {
  const [held] = clip.readGrants({ definition: 'Gather' })
  if (inside && !held) return clip.grant('Gather').status
  if (!inside && held) return clip.revoke(held).status
}

near(true)
near(true)
const [gather] = clip.readGrants({ definition: 'Gather' })
assert.equal(clip.readGrants().length, 1)
assert.equal(clip.tryActivate(gather).status, 'Succeeded')
near(false)
assert.equal(clip.tryActivate(gather).failures[0].code, 'RemovedAbility')
assert.equal(clip.read('Paper'), 1)
run.dispose()
```

사용 중인 능력을 회수하면 그 자리에서 취소합니다. 쓰던 것까지는 마치게 하려면 `revoke(held, 'RemoveOnEnd')`를 씁니다. 실행 중에 개체를 만들려면 `run.processor(abilities).createSystem(['Bag'])`을 부르고, 돌려받은 `value`를 보관해 능력을 직접 줍니다.

[DESK WAR의 채집](../../../examples/deskwar/battle.ts)에서는 Clip이 채집 명령을 받고 자원 지점과의 거리가 1.27 미만일 때만 `Gather`를 보유합니다. 처음 들어갈 때 부여하고, 머무는 동안 같은 핸들로 사용합니다. 다른 곳으로 이동하라는 명령을 받으면 즉시 회수합니다. 다시 들어가면 새 핸들이 생깁니다. 첫 핸들로 사용을 시도하면 `RemovedAbility`로 거부됩니다.

조건부 부여와 반복 지급은 따로 확인하세요. [효과 선언](../../../examples/deskwar/arsenal.ts)에서 채집에 성공하면 `Bundle`이 본부 `Stock`에 6을 더합니다. 대기 중에도 `Budget`은 4초마다 2를 더합니다. [명령군과 무명령군 비교](../../../examples/deskwar/gather.test.ts)에서 20Hz의 40틱부터 80틱까지 명령군 재고는 71에서 79로, 무명령군은 65에서 67로 증가합니다. 증가분 8에서 기본 수입 2를 빼면 채집으로 받은 양은 6입니다.

## 선택 파일과 시나리오

프로젝트에서 `gameplay.abilities` 1판을 선택하면 `combatant`와 `strike`가 제공됩니다. Studio의 선언 검사에서 선택 파일과 시나리오를 함께 열거나 아래 명령으로 확인할 수 있습니다. 플러그인 선택 없이 기본 기능만 사용하는 프로젝트의 목록은 그대로 유지됩니다.

`range.plugins.yaml`에 사용할 기능 묶음을 지정합니다.

```yaml
kind: plugins
version: 1
requires:
  - { id: gameplay.abilities, version: 1 }
```

`range.scenario.yaml`은 방패를 내리고 250 ms 간격으로 두 번 발사합니다. 두 번째 화살은 체력을 4에서 0으로 줄입니다. 사수에게는 에너지 1이 남고, 게임 시각 0.5초에 마지막 대기 시간이 끝납니다.

```yaml
kind: scenario
version: 1
clock:
  version: 1
  origin: { at: '2026-12-20T00:00:00Z', steps: [] }
  rate: { game: 1s, elapsed: 1s }
compose:
  - use: combatant
    options: { id: Ranger, health: 7, energy: 7 }
  - use: combatant
    options: { id: Tower, health: 10, shielded: true }
  - use: strike
    options: { id: arrow, actor: Ranger, cost: 3, damage: 6, cooldown: 250ms }
inputs:
  - { at: 0s, event: shield, entity: Tower, value: { up: 0 } }
  - { at: 0s, event: arrow, entity: Tower }
  - { at: 250ms, event: arrow, entity: Tower }
```

```sh
everlight-inspect --plugins=range.plugins.yaml --catalog
everlight-inspect range.scenario.yaml --plugins=range.plugins.yaml --at=500ms
everlight-inspect range.scenario.yaml --plugins=range.plugins.yaml --ir > range.json
everlight-inspect range.json --at=500ms --verify
```

`combatant`에는 양의 정수 체력과 방패가 있습니다. `shield` 입력의 `up`은 0이나 1입니다. 양의 정수 `energy`를 지정하면 에너지, 재사용 시각, 에너지를 가득 채우는 `rest` 명령과 대기가 끝날 때 보내는 `ready` 출력이 생깁니다. 휴식은 재사용 시각을 바꾸지 않습니다. `strike`의 `id`가 이벤트 이름입니다. `rest`와 `shield`는 이미 사용 중입니다. `cost`와 `damage`는 양의 정수이고 `cooldown`은 `1µs` 이상 `24h` 이하의 Go 시간 간격입니다.

판정 순서는 사수 생존, 재사용 가능 시각, 비용, 방패, 대상 생존과 피해입니다. 각 사수의 여러 공격이 한 대기 시간을 공유합니다. `contact`에는 남은 체력이 담깁니다. 데이터를 편집할 때 비용을 8로 올리면 첫 발에서 `ability.resource`, 두 번째 발을 249 ms로 앞당기면 `ability.cooldown`이 발생합니다. 검사기는 각각 `cost`와 `cooldown`에 입력한 값을 가리킵니다. 등록하지 않은 사수는 `actor`에서 찾을 수 있습니다.

### 거부한 이유를 확인하기

`cost: 8`로 고친 뒤 실행하면 Studio는 `8`을 선택하고, `available` 7과 `required` 8을 보여 줍니다. 같은 값이 `everlight-inspect`의 `error.context.details`와 해당 `locations` 항목에 들어 있습니다. 상태를 다시 읽지 않아도 당시의 판정을 확인할 수 있습니다.

| 코드 | 판정 당시의 수치 |
| --- | --- |
| `ability.resource` | 사수의 `available`과 해당 공격의 `required` |
| `ability.cooldown` | 다시 쓸 수 있는 절대 시각 `readyAt`과 남은 시간 `remainingTicks`. 둘 다 마이크로초 단위입니다. |
| `actor.depleted`, `target.depleted` | 생존을 검사한 개체의 `health` |
| `target.shielded` | 수신자의 `shield` |
| `ability.cost`, `ability.damage`, `ability.duration` | 비용·피해·대기 효과에서 거부한 `required`, `damage` 또는 `seconds` |

이 값들은 [일반 오류 선언](../language/algebra.ko.md#거부한-순간의-값을-남기기)으로 만듭니다. `errorDetails(error)`는 해당 오류에서 이름과 수치의 쌍을 읽습니다. 수치 묶음이 없거나 형식이 다르면 `undefined`를 돌려줍니다. 공개한 네트워크 명령에서 오류 코드 전송을 허용해도 내부 비용과 대기 정보는 전송하지 않습니다.

## 충돌로 대상 고르기

직접 이벤트를 보내면 지정한 개체가 대상입니다. 실제 사격에는 `sweep`이 처음 접촉한 개체만 사용하도록 합니다. 공격 범위, 아군 구분과 자기 자신을 맞힐 수 있는지는 호스트가 구성한 충돌 레이어에 따릅니다. 방패가 공격을 막으면 뒤 표적으로 통과하지 않습니다.

```js
import assert from 'node:assert/strict'
import { combatant, strike } from 'everlight-engine/gameplay'
import { compileDomainResult, domainResult, sphere, sweep } from 'everlight-engine/domains'
import { flatMap, ref } from 'everlight-engine/composition'

const scene = flatMap(compileDomainResult)(domainResult(
  combatant({ id: 'Ranger', health: 7, energy: 5 }),
  combatant({ id: 'Near', health: 10 }),
  combatant({ id: 'Far', health: 10 }),
  strike({ id: 'arrow', actor: 'Ranger', cost: 3, damage: 6, cooldown: '250ms' }),
  sphere('Far', [0, 0, 7], 1),
  sphere('Near', [0, 0, 4], 1),
  sweep('fire', 'arrow', { from: [0, 0, 0], to: [0, 0, 10] }),
))
assert.ok(scene.ok)
const host = scene.value.create()
assert.equal(host.act('fire').value.contact.entity, 'Near')
assert.equal(host.run.read(ref('Far', 'health')), 10)
assert.equal(host.run.read(ref('Ranger', 'energy')), 2)
host.run.dispose()
```

[공개한 조각](../../../packages/engine/src/gameplay/combat.ts)에서 `vitality(7)`과 `energyPool(5)`만 꺼내 자신의 개체에 붙일 수도 있습니다. 기본 휴식을 바꾸려면 사본에 `override(rule('rest', when(targeted(event('rest')), increment('energy', 1))))`를 합성합니다. `gameResult`나 `domainResult`는 `combatant`와 `strike`의 오류를 그대로 전달합니다. 여러 사용자가 접속할 때는 [허용된 명령](network.ko.md)만 공개하세요. 체력 변경, 방패 변경과 에너지 보충은 각각 권한을 정해야 합니다.

## 독립적인 출처와 중단 가능한 시전

장비가 나누어 지급한 보너스, 분리된 비용 영수증, 취소할 수 있는 대기는 `gameplay` 선언으로 조합합니다. 이 경로에는 `AbilityRuntime.processor()`를 컴파일할 때 명시해야 합니다. 링크를 생략하면 `processor.missing`을 받습니다. 실행 계획에 등록한 구현만 쓰며 저장 데이터에 함수나 모듈 경로를 넣지 않습니다.

아래 예는 투입할 때 연료를 차감하고, 남은 제작 시간은 저장했다가 새 실행기에서 마칩니다. `run`이 소유한 상태와 명령 큐를 사용합니다. 별도로 갱신할 시계는 없습니다.

```js
import assert from 'node:assert/strict'
import { compileGame } from 'everlight-engine/composition'
import { AbilityRuntime, attributeSet, contribution, cast, gameplay } from 'everlight-engine/gameplay'

const kiln = gameplay({
  definitions: [
    attributeSet('Stock', { id: 'Fuel', base: 4, min: 0 }, { id: 'Pots', base: 0 }),
    contribution('Finish', 'Pots', 1, { cue: 'Kiln.Bell' }),
    cast('Fire', { costs: [{ attribute: 'Fuel', amount: 3 }] },
      { op: 'commit', key: 'Load' },
      { op: 'wait', until: { mode: 'all', conditions: [{ kind: 'delay', seconds: 1 }] } },
      { op: 'apply', effect: 'Finish', to: 'owner' }),
  ],
  actors: [{ id: 'Workshop', attributes: ['Stock'], grants: ['Fire'] }],
  random: 'simulation',
})
const engine = AbilityRuntime.processor()
const plan = compileGame(kiln, { processors: [engine] })
const run = plan.create({ seed: 317 })
const shop = run.processor(engine).actor('Workshop')
const start = shop.tryActivate(shop.readGrants({ definition: 'Fire' })[0])
assert.equal(start.status, 'Succeeded')
assert.deepEqual(start.notificationErrors, [])
run.advanceTo(0.4)
const saved = JSON.parse(JSON.stringify(run.snapshot()))
run.dispose()
const copy = plan.restore(saved)
const workshop = copy.processor(engine).actor('Workshop')
assert.equal(workshop.read('Fuel'), 1)
assert.equal(workshop.read('Pots'), 0)
copy.advanceTo(1)
assert.equal(workshop.read('Pots'), 1)
copy.dispose()
```

- `contribution`은 한 속성에 부호 있는 값을 더합니다. 즉시 효과는 기본값을 바꾸며, 기간이 있는 효과는 기여를 회수합니다. 주기를 지정하면 해당 시각마다 실행합니다. 만료와 겹친 주기도 실행합니다. `effect`는 여러 변경, 조건, 스택, 후속 효과를 묶습니다. [휴대용 정의 스키마](../../schemas/gameplay/definition.schema.json)의 두 문자열 형식은 `tag`와 `extensionId`로 판정합니다. 기존 정의와의 호환성을 위해 스키마 식별자를 유지합니다. 참조와 확장 매개변수는 링크 단계에서 추가로 검사합니다.
- `deriveAbility(content, {kind:'Effect', id:'Finish'}, 'Double', {op:'replace', path:['modifiers',0,'magnitude','value'], value:2})`는 원본과 파생본을 함께 담은 선언을 반환합니다. 경로는 정의의 `data`부터 시작합니다. `add`, `remove`, `replace`를 순서대로 실행하고 `inspectAbility`에서 부모와 변경 경로를 확인합니다. 후보가 여러 개면 ID가 필요합니다.
- 화면을 그리거나 복원한 소유자의 기여를 확인할 때는 `read('Health')`, `readTagCount('State')`, `readGrants({ definition: 'Fire' })`를 사용합니다. 명령 번호와 난수 위치는 그대로입니다. 태그 수에는 자식 태그가 포함됩니다. 핸들은 부여한 순서로 반환하며, 아직 회수 대기 중인 능력의 활성화 가능 여부는 별도로 검사합니다. 명령 결과가 필요하면 `getTagCount`, `findAbilities`를 사용합니다.
- `addCue`로 켠 지속 연출은 저장 후에도 구분됩니다. 새 실행기에서 `readManualCues('FX.Lamp')`의 `state.parameters`로 원하는 대상을 골라 같은 항목의 `handle`로 갱신하거나 제거하세요. 효과에 연결된 연출은 효과가 관리하며 일회성 신호는 복원 시 다시 울리지 않습니다.
- `selectTargets`는 진영, 생존 속성, 반경과 구체 이동 검사를 조합합니다. `confirmTarget`이 최신 후보, 현재 실행기의 소유권과 활성화 조건을 다시 확인합니다. 이름은 선언의 식별자입니다. 동적 개체의 숫자 ID는 실행기 안에서만 유효합니다. 복원 뒤에는 새 실행기에서 핸들을 다시 조회합니다.
- 시전 수락과 지불 확정은 분리됩니다. `commit`의 키마다 실제 소비와 쿨다운 기여를 한 번만 기록합니다. `refund`는 선언한 보상 정책과 잔액 범위 안에서 동작합니다. 지불 이후 대상 소멸로 취소되어도 이미 낸 비용은 자동으로 반환되지 않습니다. 명령 결과의 `status`, `stateCommitted`, `failures`, `notificationErrors`를 구분하세요. 여러 시점에 걸친 전체 시전을 소급 취소하지 않습니다. 영수증과 보상 키는 개체를 폐기할 때까지 남습니다.
- 진행 중 저장하려면 `cast`의 `wait` 또는 `AbilityRegistration.continuation`을 사용합니다. 활성 시전마다 대기 정보가 필요한 확장은 `continuation.requiresWait`를 지정하세요. 이 경우 대기 정보가 없으면 저장과 복원을 거절합니다. 개체의 속성 규칙은 원래 속성 집합과 장비에서 다시 연결하고 변경한 범위와 기본값만 저장합니다. 조건은 지연·태그·속성·입력·이벤트·통지·효과 종료이며 `all`은 완료한 항목을 유지합니다. `any`가 끝나면 나머지는 해제합니다. 같은 개체의 타이머는 등록 순으로 처리합니다. 시전에서 외부 리소스를 소유하거나 콜백 타이머·미결 호스트 완료·외부 난수열이 남으면 저장을 거절합니다. 외부 구독은 저장하지 않습니다. 복원한 화면은 `cues.subscribeWithSnapshot`의 지속 신호를 만든 뒤 `resume()`을 호출합니다.
- `cast`에서 `to: 'target'`을 쓰면 `requiresTarget`이 자동으로 켜집니다. 명시적으로 끈 선언은 링크할 수 없습니다. `TagDictionary`를 선언하면 `cue`, 입력·이벤트·태그 대기와 `apply.values`의 키도 사전에서 찾습니다. 결제 키는 시전 안에서만 쓰입니다. 속성 대기는 전체 정의에서 속성 이름을 먼저 확인하고, 대기를 시작할 때 소유자의 실제 속성을 확인합니다.
- 확장의 `validate(parameters, definitions)`는 읽기 전용 `definitions.effect(id)`, `checkTag(value)`, `hasAttribute(id)`, `requiresTarget`을 사용해 내장 시전과 같은 문맥에서 인자를 검사할 수 있습니다.
- `plan.processors`에서 실행 전에 등록한 선언의 `reads`, `writes`, `emits`를 확인할 수 있습니다. 읽기 목록에는 중첩된 태그 조건, 후속 효과, 비용 정책과 출처에서 캡처하는 값도 포함됩니다. `Source.Heat`는 출처 속성, `Source.Tag.Fed`는 소유 태그, `Source.Stack.Forge.Count`는 스택입니다. 아직 지급하지 않은 장비도 포함한 전체 선언의 합집합입니다. 외부 코드가 보고하지 않은 접근은 추론하지 않습니다.
- 호스트 확장은 신뢰하는 코드로 한정합니다. `AbilityRuntime.processor({ 'studio.bell': registration })`처럼 ID로 연결합니다. 버전 1의 `AbilityRegistration`은 `validate`로 매개변수와 참조를 검사하고 `execute`에서 제한된 시전 컨텍스트를 사용합니다. `dependencies`의 읽기·쓰기·발행 목록은 검사 정보입니다. 임의의 호스트 함수를 격리하는 보안 경계로 쓰지 마세요. 계산 확장과 내장 프로파일은 같은 등록 검사를 거치며 `profiles`에 명시한 것만 사용합니다.
- 시간 입력은 초에서 가장 가까운 정수 마이크로초 틱으로 변환합니다. `advanceToTick`으로 정수 시각을 직접 지정할 수도 있습니다. `advance`는 한 틱보다 짧은 진행도 누적해 저장합니다. `correction`은 반올림된 시각에서 누적 요청 시각을 뺀 초 단위 보정량입니다. 예를 들어 0.25 µs를 요청하면 시계는 0틱에 머물고 보정량은 −0.25 µs입니다. 이때 저장하고 복원한 뒤 0.25 µs를 더 요청하면 1틱으로 반올림됩니다. 개체별 시각은 배율과 정지 기간을 반영합니다. 동일 선언과 등록, 시드, 초기값, 명령 순서와 진행 구간에서 재현합니다. 큰 구간 하나를 작은 여러 구간으로 나누면 효과별 처리 순서와 관측 시각이 달라질 수 있습니다. 안전한 틱 범위를 벗어나는 진행은 거절합니다.
- 원본 0.5.0과 달라진 시간 경계가 두 곳 있습니다. `advance(1e16)`은 정수 마이크로초 범위를 초과해 `TimeResolutionExceeded`로 거절합니다. 유한한 `Number.MAX_VALUE`초짜리 효과와 예약은 0.125초 진행해도 남습니다. 원본은 허용 오차를 계산하면서 오버플로가 발생해 이때 효과를 만료시키고 예약을 실행했습니다. [시계 회귀 검사](../../../tests/gameplay/time.test.ts)에서 긴 기한과 실제로 배율 때문에 범위를 넘는 경우를 나눠 확인합니다.
- `samples`에 `{ signal: ref('Kiln','fuel'), actor:'Workshop', attribute:'Fuel' }`을 추가하면 `run.readSample`로 확정된 값을 읽을 수 있습니다. 일반 구성요소와 서로 다른 이름 공간을 쓰세요. [네트워크](network.ko.md)의 `compileNetwork`에도 같은 등록을 넘기고 `replicate`, `serverOnly`, `visibleTo`로 전송 범위를 제한합니다. 입력 승인과 그 입력이 촉발한 시전의 성공 여부는 다릅니다. 영수증과 전체 저장본은 서버에 보관하세요.

## 불사조의 심판 작성하기

불사조의 심판은 한 번에 마나 10을 지불하고 1초 동안 시전합니다. 그 사이에 피격되거나 침묵에 걸리면 이번 지불만 돌려받습니다. 세 번 모두 적중하면 8초 동안 재사용을 막고 5초짜리 화상을 세 겹 남깁니다. 고대판은 타격을 다섯 번으로 늘리고 직접 피해를 1.5배로 바꾼 뒤, 끝까지 시전한 경우에만 폭발합니다.

아래 TypeScript 예제는 설치한 패키지로 실행할 수 있습니다. `everlight-engine/gameplay`의 `spells`와 `everlight-engine/gameplay/spells`는 같은 작성 함수를 내보냅니다.

```ts
import { compileGame, restoreGame } from 'everlight-engine/composition'
import { AbilityRuntime, attributeSet, gameplay, spells } from 'everlight-engine/gameplay'
import {
  ability, after, append, apply, compose, cooldown, cue, currentPayment, damage,
  duration, effect, every, explosion, grantTag, interrupt, mana, modify, multiply,
  name, onComplete, onEvent, onInterrupt, onTag, pay, race, radius, refund, repeat,
  repeatCount, replace, seconds, sequence, source, stack, target, transaction, whileCasting,
} from 'everlight-engine/gameplay/spells'

const Burning = effect(
  'Fire.Burn',
  duration(seconds(5)),
  every(seconds(1), damage(3)),
  stack({ by: source, maximum: 3 }),
  grantTag('State.Burning'),
  cue('Fire.Flame'),
)

const FireRitual = ability(
  'Fire.Ritual',
  name('불사조의 심판'),
  whileCasting(grantTag('State.Channeling')),
  sequence(
    cue('Fire.Raise'),
    repeat(3, transaction(
      pay(mana(10)),
      race(after(seconds(1)), interrupt(onEvent('Hit')), interrupt(onTag('State.Silenced'))),
      onInterrupt(refund(currentPayment())),
      damage(target(), 12, { cue: 'Fire.Impact' }),
    )),
    cooldown(seconds(8)),
    apply(target(), Burning, { stacks: 3 }),
  ),
)

const AncientFireRitual = compose(
  FireRitual,
  'Fire.Ancient',
  name('고대 불사조의 심판'),
  replace(repeatCount(3), repeatCount(5)),
  modify(damage, multiply(1.5)),
  append(onComplete(explosion(radius(5), damage(100), { cue: 'Fire.Burst' }))),
)

const body = (side: string, x: number) => ({
  side, center: [x, 0, 0] as const, radius: 0.5, alive: 'Health',
})
const content = spells.install({
  definitions: [attributeSet('Stats',
    { id: 'Mana', base: 60, min: 0 },
    { id: 'Health', base: 300, min: 0 },
  )],
  actors: [
    { id: 'Mage', attributes: ['Stats'], body: body('Blue', 0),
      grants: [FireRitual.id, AncientFireRitual.id] },
    { id: 'Ogre', attributes: ['Stats'], body: body('Red', 10) },
    { id: 'Scout', attributes: ['Stats'], body: body('Red', 14) },
    { id: 'Ally', attributes: ['Stats'], body: body('Blue', 11) },
  ],
}, FireRitual, AncientFireRitual)

const engine = AbilityRuntime.processor()
const options = { processors: [engine] }
const run = compileGame(gameplay(content), options).create()
const api = run.processor(engine)
const mage = api.actor('Mage')
const [grant] = mage.readGrants({ definition: AncientFireRitual.id })
const result = mage.tryActivate(grant, api.actor('Ogre'))
if (result.status !== 'Succeeded' || result.notificationErrors.length)
  throw Error(JSON.stringify(result))

run.advanceTo(1.65)
const saved = JSON.stringify(run.snapshot())
run.dispose()

for (const hit of [true, false]) {
  const copy = restoreGame(JSON.parse(saved), {}, options)
  const actors = copy.processor(engine)
  const caster = actors.actor('Mage')
  if (hit) {
    const sent = caster.send({ tag: 'Hit.Physical' })
    if (sent.status !== 'Succeeded' || sent.notificationErrors.length)
      throw Error(JSON.stringify(sent))
  }
  copy.advanceTo(13)
  console.log(JSON.stringify([
    caster.read('Mana'), actors.actor('Ogre').read('Health'),
    actors.actor('Scout').read('Health'), actors.actor('Ally').read('Health'),
  ]))
  copy.dispose()
}
```

피격 분기는 `[50,282,300,300]`, 완주 분기는 `[10,65,200,300]`을 출력합니다. 완주한 주 대상은 직접 피해 90과 폭발 피해 100, 화상 피해 45를 받습니다. 화상은 6초부터 만료 시각인 10초까지 매초 9씩 들어갑니다. 아군은 폭발에 맞지 않습니다.

### 선언을 조합하고 검사하기

- `ability`, `effect`, `compose`에서 ID를 생략할 수 있습니다. 같은 내용에는 같은 로컬 ID를 부여하지만 편집하면 ID가 달라집니다. 저장·배포할 콘텐츠에는 예제처럼 고정 ID를 주고, 번역할 표시 이름은 `name`으로 지정하세요.
- `sequence`는 순서대로 실행합니다. `parallel`은 모든 분기가, `race`는 한 분기가 끝나면 다음 단계로 넘어갑니다. 각 분기에 다시 순차·병렬·경합을 넣을 수 있습니다. 동시에 시작하는 분기는 선언 순서로 실행하며, 같은 시각에 깨어나는 타이머는 등록 순서를 따릅니다. 경합이 끝나면 남은 대기를 취소합니다. 먼저 확정된 기여와 지불은 유지합니다.
- `transaction`은 지불과 보상 범위를 묶습니다. `pay(cost('Paper', 2), cost('Ink', 1))`은 두 자원이 모두 충분할 때만 차감합니다. 첫 지불이 분기 바깥에 있으면 시전 수락 때도 검사합니다. 나중에 비용이 모자라면 그 자리에서 중단합니다. `currentPayment()`는 가장 가까운 지불을 가리킵니다. `interrupt`로 지정한 신호에만 `onInterrupt`가 적용됩니다. 대상 소멸이나 일반 취소는 지불을 되돌리지 않습니다.
- `damage(target(), 12)`는 주 대상의 `Health`를 12 낮춥니다. `change(self(), 'Books', 1)`은 소유자의 `Books`를 1 높입니다. `every`와 `explosion` 안에서는 적용 대상이 이미 정해져 있어 `damage(3)` 또는 `change('Books', 1)`처럼 씁니다.
- `radius(5)`는 주 대상 중심에서 시전자와 진영이 다른 개체를 찾습니다. `radius(5, { center: self(), relation: 'ally', limit: 2 })`처럼 중심과 진영, 최대 수를 바꿀 수 있습니다. `body.center`에 숫자 대신 속성 이름을 쓰면 적중 직전에 현재 좌표를 읽습니다. 두 구체가 접해도 포함하며, 거리와 개체 번호 순으로 고릅니다. `api.selectArea(mage, ogre, { radius: 5, relation: 'enemy' })`로 같은 규칙을 미리 볼 수 있습니다. 시전자와 중심 대상에 `body`가 필요합니다.
- `compose`는 원본을 보존하고 편집을 순서대로 적용합니다. 반복을 펼치기 전의 본문을 검색하며 참조한 효과 안으로 들어가지 않습니다. `modify(damage, multiply(1.5))`는 원본의 직접 피해만 바꿉니다. 대상이 여럿이면 `named('Pulse', damage(target(), 12))`로 이름을 붙이고 `modify(byLabel('Pulse'), multiply(1.5))`로 지정하세요. `remove`, `replace`, `append`도 사용할 수 있습니다.
- `spells.read`와 `spells.readEdit`은 JSON이나 YAML을 파싱한 값을 검사합니다. `spells.schema.toJSONSchema()`와 `spells.editSchema.toJSONSchema()`로 편집기용 스키마를 얻습니다. `spells.libraryResult(...recipes)`는 잘못된 필드와 합성 오류를 `error.code`와 `error.path`로 반환합니다. 외부 효과·속성 참조와 확장 등록은 `compileGameResult`에서 검사합니다.
- `spells.inspect(FireRitual).instructions`의 `cursor`, `path`, `iterations`는 실행 위치를 원본 단계와 0부터 시작하는 반복 번호에 연결합니다. `spells.library`는 일반 `cast`와 `effect` 정의를 만들고, `spells.install`은 기존 콘텐츠에 추가합니다. 부모와 파생본을 함께 등록하면 `inspectAbility(plan.ir, { kind: 'Ability', id: 'Fire.Ancient' })`에서 계보를 볼 수 있습니다. 같은 ID의 동일한 화상은 한 번만 등록합니다.
- 시전 하나의 프로그램은 반복과 중첩 적용을 펼친 뒤 최대 512개 명령입니다. 대기 시간은 1µs에서 24시간 사이의 정수 마이크로초로 지정합니다. `spells.install`은 기본으로 `scheduling: 'deadlines'`를 사용해 가장 이른 작업·효과 예약 시각마다 공통 시계를 진행합니다. 한 게임플레이 프로세서에 설치한 모든 능력에 적용됩니다. 기존 호스트의 갱신 구간에서만 처리하려면 설치할 콘텐츠에 `scheduling: 'sample'`을 지정하세요.

저장소 루트에서 `node --import tsx examples/phoenix/demo.ts`를 실행하면 피격·침묵·완주 여섯 분기를 비교할 수 있습니다. `npm run test:gameplay`는 마나를 지불할 때마다, 그리고 화상 피해가 들어올 때마다 저장하고 복원합니다. `npm run test:consumer`는 별도 설치본에서 위 예제를 실행합니다.

`npm run test:gameplay:browser`는 Node에서 1.65초에 저장한 시전을 오프라인 브라우저에서 6.5초까지 진행하고, 다시 Node에서 13초까지 진행합니다. 같은 시간 동안 Node에서만 실행한 결과와 선언, 알림 순서, 저장 상태를 비교합니다. 기본으로 Playwright의 Chromium 또는 설치된 Chrome을 사용하며 `CHROMIUM_PATH`로 실행 파일을 지정할 수 있습니다. Playwright에 Firefox와 WebKit도 설치되어 있다면 `npm run test:gameplay:browser -- chromium firefox webkit`으로 세 엔진을 함께 검사합니다.

## 네 작품의 능력 조립하기

세로 화면 RTS [도토리 원정대](../../../examples/mossmarch/company.ts)에서 궁수는 다음 번개를 강하게 만드는 표식을 남깁니다. [여우숲 수호전](../../../examples/foxglove/combat.ts)에서는 얼어붙은 적에게 같은 원리로 번개가 두 배의 피해를 줍니다. 아래 예제는 도토리를 지불해 표식을 남기고 세 병사에게 번개를 잇습니다. `chain`은 대상 선택 규칙과 한 번의 타격을 묶고, `chainHits`는 한 번에 한 대상과 배율을 돌려줍니다.

```ts
import { compileGame } from 'everlight-engine/composition'
import { AbilityRuntime, attributeSet, gameplay } from 'everlight-engine/gameplay'
import * as s from 'everlight-engine/gameplay/spells'

const Mark = s.effect('Star', s.duration(s.seconds(3)), s.grantTag('Marked.Star'))
const Breath = s.effect('Breath', s.duration(s.seconds(2)), s.grantTag('Cooldown.Aim'))
const Aim = s.ability(
  'Aim',
  s.commit('Signal', s.pay(s.cost('Acorn', 1)), { cooldown: Breath }),
  s.apply(s.target(), Mark),
)
const Lightning = s.chain(s.impact, {
  reach: 5, jump: 3, hitsByLevel: [2, 3], alive: 'Health',
  amplify: { tag: 'Marked.Star', multiplier: 1.5 },
})
const bolt = s.readChain(JSON.parse(JSON.stringify(Lightning)))
const bodies = attributeSet('Body', { id: 'Health', base: 30, min: 0 },
  { id: 'Acorn', base: 2, min: 0 })
const engine = AbilityRuntime.processor()
const plan = compileGame(gameplay({
  ...s.catalog(bodies, Aim, bolt.hit),
  actors: [
    { id: 'Mage', attributes: ['Body'], grants: [Aim.id, bolt.hit.id] },
    ...['Front', 'Middle', 'Rear'].map(id => ({ id, attributes: ['Body'] })),
  ],
}), { processors: [engine] })

const run = plan.create()
const api = run.processor(engine)
const mage = api.actor('Mage')
const line = ['Front', 'Middle', 'Rear'].map((id, i) => ({
  actor: api.actor(id), center: [4 + i * 3, 0, 0] as const,
}))
const aim = mage.readGrants({ definition: Aim.id })[0]
const hit = mage.readGrants({ definition: bolt.hit.id })[0]
const cast = () => mage.tryActivate(aim, line[1].actor).status
console.log(JSON.stringify([cast(), cast(), mage.read('Acorn')]))
for (const { target, multiplier } of s.chainHits(bolt, api, 2, [0, 0, 0], line)) {
  const result = mage.tryActivate(hit, target.actor, {
    setByCaller: { 'Impact.Change': -10 * multiplier },
  })
  if (result.status !== 'Succeeded') throw Error(result.status)
}
console.log(JSON.stringify(line.map(({ actor }) => actor.read('Health'))))
run.dispose()
```

첫 줄의 `["Succeeded","Rejected",1]`은 두 번째 표식이 재사용 대기 중에 거절되어 도토리를 한 번만 냈다는 뜻입니다. 두 번째 줄은 `[20,15,20]`입니다. 각 병사가 10씩, 가운데 병사만 표식으로 5를 더 잃었습니다.

- **연쇄 대상**은 첫 접촉에서 `reach`, 그다음부터는 `jump` 이내의 가장 가까운 생존자입니다. 경계는 포함하며 동률이면 후보 목록 순서가 우선합니다. 같은 개체를 두 번 고르지 않습니다. 호출자가 진영과 길에 맞는 후보를 넘깁니다. 위치가 바뀌는 게임은 `center`를 현재 좌표를 읽는 접근자로 제공하세요. 직전 대상을 밀어낸 다음 반복을 재개하면 새 위치에서 이어집니다. 사라진 대상은 마지막 접촉점을 남깁니다. 저장할 데이터는 선언과 전투 상태입니다. 반복자와 개체 참조는 해당 실행에서만 씁니다.
- **기본 공격**인 `s.impact`는 대상의 `State.Invulnerable`을 확인합니다. `Impact.Change`는 체력에 더하는 값이며 양수는 0으로 제한합니다. [소금등대](../../../examples/saltwake/content.ts)의 `Ignite`는 `s.compose(s.impact, 'Ignite', s.append(s.apply(s.target(), Cinder)))`로 화상을 추가합니다. `periodReset: 'Never'`를 써서 같은 포대가 다시 맞혀도 다음 화상 시각은 유지합니다. 효과도 `s.compose(Return, 'WeakTide', s.change('Flow', -1))`처럼 속성 이름으로 편집할 수 있습니다.
- **지불**을 나타내는 `commit`은 지정한 영수증 키로 비용과 재사용 대기를 함께 확정합니다. [접힌 달](../../../examples/inkfold/paper.ts)의 `Fold`는 먹 한 칸을 내고 `self()`에 한 수 동안 접힘을 남깁니다. `target()`은 명시적인 대상이 필요합니다. `recipient()`는 대상을 생략하면 시전자에게 적용하고, 대상이 있으면 그 개체에게 적용합니다. `permanent()`는 직접 제거할 때까지 유지되며 부적과 렌즈에 쓰입니다.
- **정의 순서**를 지정하려면 `s.catalog`에 능력·효과와 `attributeSet`·`abilitySet`을 함께 넣습니다. 직접 넣은 정의의 순서를 보존하고 따로 넣지 않은 내부 효과를 첫 사용 전에 등록합니다. 원본과 파생본을 함께 넣으면 컴파일된 정의에서 바뀐 경로를 계보에 기록합니다. 원래 작성 위치는 `s.inspect`로 확인합니다. `catalog`는 시계 방식을 지정하지 않습니다. 기존 세 게임은 호스트의 진행 구간을 유지하며 도토리 원정대는 `scheduling: 'deadlines'`를 명시합니다. [이전 저장본 대조 절차](../../../examples/README.md#전환-전-저장본과-비교하기)로 호환성을 확인할 수 있습니다.
