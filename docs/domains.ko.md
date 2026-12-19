# 하나의 실행에 충돌, 상태, 화면, 소리 연결하기

`everlight-engine/domains`의 `domain`은 게임, 공간 질의, 명령, 출력 경로와 프레임 바인딩을 묶는다. 조각을 다시 합성한 뒤 `compileDomainResult`로 연결을 검사한다. 아래 전등은 정면 센서가 닿을 때 한 번 켜진다.

```js
import assert from 'node:assert/strict'
import {entity, component, when, event, atomic, sequence, ensure, equals, ref, set, emit, seconds, bind} from 'everlight-engine/composition'
import {domain, sphere, sweep, tone, flash, compileDomainResult} from 'everlight-engine/domains'

const light = ref('Lamp', 'glow')
const lamp = domain(
  entity('Lamp', component('glow', 0),
    when(event('light'), atomic(sequence(
      ensure(equals(light, 0), 'lamp.alreadyOn'),
      set(light, 0.25),
      emit('click'),
    )))),
  sphere('Lamp', [0, 0, 6], 1),
)
const source = domain(
  lamp,
  sweep('touch', 'light', {from: [0,0,0], to: [0,0,10]}),
  bind('render.exposure', light),
  tone('click', {frequency: 440, gain: 0.06, duration: seconds(0.08)}),
  flash('click', {color: '#eecc88', duration: seconds(0.15)}),
)
const result = compileDomainResult(JSON.parse(JSON.stringify(source)))
assert.ok(result.ok)
const {run, act} = result.value.create()
const first = act('touch')
assert.ok(first.ok)
assert.equal(first.value.contact.fraction, 0.5)
assert.deepEqual(first.value.presentation.map(p => p.route.kind), ['tone', 'flash'])
assert.equal(run.read(light), 0.25)
assert.equal(act('touch').error.code, 'lamp.alreadyOn')
run.dispose()
```

`sweepSphere(from, to, radius, center, bodyRadius)`만으로도 게임 없이 이동 구와 정지 구의 첫 접촉을 구할 수 있다. 길이 단위는 호출자가 통일한다. 접촉은 닫힌 구간의 비율, 정지 구 표면의 점, 바깥쪽 단위 법선을 반환한다. 시작부터 겹치면 0, 중심도 일치하면 이동 반대 방향, 정지 중 중심이 일치하면 +X를 사용한다. 선언 질의는 같은 레이어에서 가장 이른 접촉을 고른다. 같은 거리에서는 엔티티 ID의 코드 순서를 따른다. 좌표 자리에 `ref('Lamp', 'x')`처럼 현재 신호를 연결할 수 있다. 동시 이동이나 반발력을 계산하지 않는다.

`plan.attach(world)`는 기존 입력과 재생 설정을 보존하면서 월드 선언을 합성한다. `plan.connect(runtime).act('touch')`가 물리 질의와 입력을 처리한다. `command(id, event, entity, value)`는 공간 검사 없이 입력을 연결한다. 중복 채널, 끊어진 신호, 이벤트, 출력 경로를 검사한다. `domain.schema.json`은 직렬화 형식이며 연결 검사는 컴파일러가 맡는다.

## 명령에 값을 전달하기

`command`의 네 번째 인수는 값을 생략했을 때 사용하는 기본값이다. 다섯 번째 인수로 `integerInput(min, max)` 또는 `numberInput(min, max)`을 선언하면 호출할 때 값을 지정할 수 있다. 양 끝을 포함하고 정수는 안전한 정수만 허용한다. `sweep`에서는 같은 선언을 `input`에 넣는다. 기존의 고정 명령에는 값 재지정을 허용하지 않는다.

```js
import assert from 'node:assert/strict'
import { component, entity, event, increment, payload, ref, when } from 'everlight-engine/composition'
import { command, compileDomain, domain, integerInput } from 'everlight-engine/domains'
import { behavior, compileBehavior, perform } from 'everlight-engine/ai'

const store = compileDomain(domain(
  entity('Crate', component('amount', 0), when(event('load'), increment('amount', payload()))),
  command('pack', 'load', 'Crate', 1, integerInput(1, 3)),
))
const { run, act } = store.create()
try {
  assert.equal(act('pack', 1.5).error.code, 'domain.argument')
  assert.ok(act('pack').ok)
  const bot = compileBehavior(behavior('Crate', perform('pack', 3)), store)
  assert.ok(bot.connect(run).step().ok)
  assert.equal(run.read(ref('Crate', 'amount')), 4)
} finally {
  run.dispose()
}
```

컴파일 시 범위와 기본값을 검사하고, `act`는 공간 질의와 게임 입력 전에 전달값을 검사한다. 범위를 벗어난 호출의 결과에는 `kind: 'rejection'`과 `context.committed: false`가 남는다. AI에 잘못된 값을 선언하면 해당 노드의 `value` 위치에서 `behavior.argument`로 진단한다.

## 손님이 정할 수 있는 주문 항목

손님은 수량과 배송료를 고른다. 상점은 단가를 정한다. `event`가 받는 세 필드 중 두 개만 `recordInput`으로 공개한다. 게임에서 수량을 12개까지 처리하더라도 한 번에 주문할 수 있는 수량은 4개로 좁힐 수 있다.

```js
import assert from 'node:assert/strict'
import { add, component, entity, event, field, increment, multiply, payload, ref, when }
  from 'everlight-engine/composition'
import { command, domain, integerInput, numberInput, recordInput } from 'everlight-engine/domains'
import { compileNetwork, grant, network, replica, replicate, serverOnly } from 'everlight-engine/network'

const sales = ref('Shop', 'sales')
const shipping = field('freight', numberInput(0, 8))
const signed = event('orderSigned',
  field('quantity', integerInput(1, 12)), shipping, field('unitCost', integerInput(1, 100)))
const bill = add(multiply(payload('quantity'), payload('unitCost')), payload('freight'))
const options = recordInput(field('quantity', integerInput(1, 4)), shipping)
const store = domain(
  entity('Shop', component('sales', 0), when(signed, increment('sales', bill))),
  command('buy', 'orderSigned', 'Shop', { quantity: 1, freight: 0, unitCost: 7 }, options),
)
const host = compileNetwork(network(store, grant('Ada', 'buy'), replicate(sales, serverOnly())))
  .server('shop1')
const customer = replica('Ada')
try {
  assert.ok(customer.accept(host.join('Ada').value).ok)
  assert.deepEqual(customer.actions(), [{ id: 'buy', input: options }])
  const order = { quantity: 3, freight: 2.5 }
  assert.equal(customer.act('buy', { ...order, unitCost: 1 }).error.code, 'network.argument')
  const request = customer.act('buy', order).value
  const receipt = host.receive('Ada', request)
  assert.ok(receipt.value.result.ok)
  assert.deepEqual(host.receive('Ada', { ...request, value: { freight: 2.5, quantity: 3 } }), receipt)
  assert.equal(host.read(sales), 23.5)
} finally {
  host.dispose()
}
```

`act('buy')`는 세 기본값을 그대로 사용한다. 값을 주면 공개 필드를 모두 채워야 한다. 일부만 채우거나 단가를 추가하면 상태를 바꾸기 전에 거부한다. 컴파일러는 중복 필드, 빠진 기본값, 이벤트보다 넓은 범위와 정수 필드에 허용한 실수 범위를 각각 원래 선언 위치에 보고한다. `sweep`, [AI 행동](ai.ko.md), [스트리밍 구역](streaming.ko.md)도 같은 검사와 기본값을 사용한다.

## 출력 전달과 시간

- 단발성 명령은 성공 결과의 `presentation`을 소비하면 된다. 각 항목은 확정된 `output`과 `route`를 갖는다. 코어가 장치를 열지 않는다.
- 지연 출력과 일반 순차 실행의 중간 확정까지 관측하려면 `run`의 `onEmit` 또는 Player의 `runtime.subscribeOutput`에서 `plan.present([output])`을 소비한다. 이 방식과 단발 결과를 함께 재생하면 같은 소리를 두 번 내므로 한 경로만 선택한다. 전달 실패의 `context.committed`를 확인하고 게임 입력을 재시도하지 않는다.
- `runtime.recording()`은 기존 큐와 승인된 형식의 실시간 입력을 마이크로초 순으로 합친다. 같은 시각이면 월드에 작성한 입력이 먼저다. 게임 규칙이 거부한 입력도 기록한다. 되감은 뒤 새 입력을 보내면 미래의 실시간 입력만 교체한다. 입력은 월드 입력을 포함해 4096개까지다.
- `runtime.frameAt`과 정지 상태의 탐색은 과거 소리를 재생하지 않는다. `runtime.restartSimulation()`은 실시간 기록과 시뮬레이션을 초기화한다. 일시 정지 중에는 입력 후 `runtime.draw()`로 다음 화면을 그린다. 월드를 교체하면 이전 출력 구독이 해제된다.
- `runtime.subscribeSimulationError((error, handling) => …)`는 게임 진행과 실시간 명령에서 발생한 오류를 받는다. `runtime.inspectSimulation()?.diagnostics`는 초기화와 탐색까지 포함한 [현재 재생 이력](algebra.ko.md#거부된-입력이-포함된-월드-재생)을 돌려준다. 이 구독은 출력과 함께 실행 선언을 교체할 때 해제된다. 전달 중에 월드를 교체하거나 종료하면 `timeline.reentrant`가 발생한다. 장치 호출이 끝난 뒤 교체한다.

`runtime.load(source, true)`와 `runtime.update(source)`에서 시드와 시뮬레이션 선언이 같으면 재질을 바꿔도 실시간 기록과 출력 구독이 이어진다. 입력, 규칙, 바인딩 등 실행 선언을 변경하면 새 타임라인을 시작한다. `subscribeFrame`의 `generation`이 바뀌는 시점에 새 출력 경로를 연결한다.
