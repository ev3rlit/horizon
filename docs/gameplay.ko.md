# 능력의 조건과 결과 조합하기

[입력과 효과](algebra.ko.md) · [충돌과 도메인 명령](domains.ko.md) · [플러그인](plugins.ko.md)

누가 자원을 쓰는지, 어느 개체가 피해를 받는지, 언제 다시 쓸 수 있는지를 각각 지정합니다. `everlight-engine/gameplay`의 함수는 [일반 효과](../src/engine/gameplay/ability.ts)를 조립합니다. 결과는 `game`에 그대로 저장되며 배포한 게임을 실행하는 데 게임플레이 등록소가 필요하지 않습니다.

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

`spend`와 `damage`는 각 단계에 도달했을 때 비용과 피해량을 한 번씩 계산합니다. 변동 수식은 [`withValue`](algebra.ko.md#여러-단계에서-같은-값-쓰기)로 펼쳐집니다. 지출을 거부할 때 `required`에도 검사에 사용한 가격이 들어갑니다. 대상 체력이 0이면 피해량을 계산하지 않습니다. 가격과 피해가 같은 기준값을 써야 한다면 호출하는 쪽에서 한 번 묶으세요.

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

이 값들은 [일반 오류 선언](algebra.ko.md#거부한-순간의-값을-남기기)으로 만듭니다. `errorDetails(error)`는 해당 오류에서 이름과 수치의 쌍을 읽습니다. 수치 묶음이 없거나 형식이 다르면 `undefined`를 돌려줍니다. 공개한 네트워크 명령에서 오류 코드 전송을 허용해도 내부 비용과 대기 정보는 전송하지 않습니다.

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

[공개한 조각](../src/engine/gameplay/combat.ts)에서 `vitality(7)`과 `energyPool(5)`만 꺼내 자신의 개체에 붙일 수도 있습니다. 기본 휴식을 바꾸려면 사본에 `override(rule('rest', when(targeted(event('rest')), increment('energy', 1))))`를 합성합니다. `gameResult`나 `domainResult`는 `combatant`와 `strike`의 오류를 그대로 전달합니다. 여러 사용자가 접속할 때는 [허용된 명령](network.ko.md)만 공개하세요. 체력 변경, 방패 변경과 에너지 보충은 각각 권한을 정해야 합니다.
