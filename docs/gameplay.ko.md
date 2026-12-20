# 능력의 조건과 결과 조합하기

[입력과 효과](algebra.ko.md) · [충돌과 도메인 명령](domains.ko.md) · [플러그인](plugins.ko.md)

누가 자원을 쓰는지, 어느 개체가 피해를 받는지, 언제 다시 쓸 수 있는지를 각각 지정합니다. `everlight-engine/gameplay`의 함수는 [일반 효과](../src/engine/gameplay/ability.ts)를 조립합니다. 결과는 `game`에 그대로 저장되며 배포한 게임을 실행하는 데 게임플레이 등록소가 필요하지 않습니다.

## 발사와 다음 발사 사이

사수는 두 표적을 번갈아 겨냥해도 같은 에너지와 대기 시간을 사용합니다. `targeted`는 수신자를 지정하게 하고, `ability`는 지정한 효과를 순서대로 실행합니다. 앞 단계에서 계산한 값이 다음 단계에 보입니다. 뒤에서 거부하거나 실패하면 이번 사용으로 발생한 상태 변경, 예약, 반응, 출력이 함께 취소됩니다.

```js
import assert from 'node:assert/strict'
import {
  compileGame, game, entity, component, ref, emit, event, targeted,
  when, deadline, duration, gameTick, and, compose,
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

잔액과 체력은 일시 효과를 씌우지 않은 이산 값으로 두고, 하한은 0 또는 무제한으로 둡니다. 할인이나 증폭은 비용·피해량 수식에 적용합니다. `readyAt`은 범위 제한 없이 쓰는 전용 시각 열입니다. 입력이 잘못된 경우와 사용이 거부된 경우는 오류 코드와 발생 위치로 구분합니다. `affords`와 `ready`는 AI나 화면이 미리 확인할 수 있는 조건이며, 실행할 때에도 같은 상태를 검사합니다.

`ability(a, b)`는 `atomic(sequence(a, b))`로 펼쳐집니다. `wait`와 난수 추첨, 일시 효과의 추가·해제처럼 원자적 범위에서 허용하지 않는 연산이 있으면 컴파일 단계에서 `atomic.unsupported`를 받습니다. 피격 표시는 `emit`이나 `decreased`로 알리고, 실제 재생은 확정된 결과를 받는 호스트가 담당합니다. 외부 장치 오류와 다른 수신 규칙까지 되돌리지는 않습니다.
