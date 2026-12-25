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

멀리서 구의 가장자리를 스칠 때는 전체 이동 비율만으로 표면의 방향을 되살릴 수 없다. 엔진은 정지 구의 중심 근처에서 선분의 좌표를 보정하고 그곳에서 접촉점과 법선을 구한다. 표시나 반응에는 반환한 `point`와 `normal`을 사용한다. 정지 구의 표면에 있는 `point`에서 `radius * normal`만큼 더한 위치가 첫 접촉 시 이동 구의 중심이다. 시작부터 겹친 경우에는 이 식이 겹침을 해소한 위치를 준다.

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

`act('buy')`는 세 기본값을 그대로 사용한다. 값을 주면 공개 필드를 모두 채워야 한다. 일부만 채우거나 단가를 추가하면 상태를 바꾸기 전에 거부한다. 컴파일러는 중복 필드, 빠진 기본값, 이벤트보다 넓은 범위와 정수 필드에 허용한 실수 범위를 각각 원래 선언 위치에 보고한다. `sweep`, [AI 행동](../gameplay/ai.ko.md), [스트리밍 구역](../gameplay/streaming.ko.md)도 같은 검사와 기본값을 사용한다.

## 출력 전달과 시간

- 단발성 명령은 성공 결과의 `presentation`을 소비하면 된다. 각 항목은 확정된 `output`과 `route`를 갖는다. 코어가 장치를 열지 않는다.
- 지연 출력과 일반 순차 실행의 중간 확정까지 관측하려면 `run`의 `onEmit` 또는 Player의 `runtime.subscribeOutput`에서 `plan.present([output])`을 소비한다. 이 방식과 단발 결과를 함께 재생하면 같은 소리를 두 번 내므로 한 경로만 선택한다. 전달 실패의 `context.committed`를 확인하고 게임 입력을 재시도하지 않는다.
- `runtime.recording()`은 기존 큐와 승인된 형식의 실시간 입력을 마이크로초 순으로 합친다. 같은 시각이면 월드에 작성한 입력이 먼저다. 게임 규칙이 거부한 입력도 기록한다. 되감은 뒤 새 입력을 보내면 미래의 실시간 입력만 교체한다. 입력은 월드 입력을 포함해 4096개까지다.
- 같은 재생 세대에서 `runtime.recordingRevision`은 실시간 입력을 저장하거나 재시작할 때 한 번씩 증가한다. 같은 길이의 기록을 교체하거나 저장한 입력을 게임이 거부해도 증가한다. 유효하지 않은 입력, 탐색, 자동 재생은 값을 바꾸지 않는다. 출력 수신자는 이미 새 번호를 본다. [충돌 표시](../presentation/vfx.ko.md#충돌-판정과-연결하기)에서 새 명령을 기준으로 미래 효과를 잘라낼 때 사용할 수 있다. 재생 세대가 바뀌면 0에서 시작한다.
- `runtime.frameAt`과 정지 상태의 탐색은 과거 소리를 재생하지 않는다. `runtime.restartSimulation()`은 실시간 기록과 시뮬레이션을 초기화한다. 일시 정지 중에는 입력 후 `runtime.draw()`로 다음 화면을 그린다. 월드를 교체하면 이전 출력 구독이 해제된다.
- `runtime.subscribeSimulationError((error, handling) => …)`는 게임 진행과 실시간 명령에서 발생한 오류를 받는다. `runtime.inspectSimulation()?.diagnostics`는 초기화와 탐색까지 포함한 [현재 재생 이력](algebra.ko.md#거부된-입력이-포함된-월드-재생)을 돌려준다. 이 구독은 출력과 함께 실행 선언을 교체할 때 해제된다. 전달 중에 월드를 교체하거나 종료하면 `timeline.reentrant`가 발생한다. 장치 호출이 끝난 뒤 교체한다.

`runtime.load(source, true)`와 `runtime.update(source)`에서 시드와 시뮬레이션 선언이 같으면 재질을 바꿔도 실시간 기록과 출력 구독이 이어진다. 입력, 규칙, 바인딩 등 실행 선언을 변경하면 새 타임라인을 시작한다. `subscribeFrame`의 `generation`이 바뀌는 시점에 새 출력 경로를 연결한다.

## 녹음의 진폭으로 중력 바꾸기

음성이나 음악에서 얻은 PCM은 호스트에 남기고 게임에는 구간이 끝날 때 측정한 값만 전달한다. 아래 코드는 처음 0.5초에 양쪽 위상이 반대인 소리를 입력한다. 첫 구간의 실효값은 0.5다. 다음 물리 틱에서 이를 중력 11 m/s²로 읽는다. 이후 구간은 무음이다. 시간 기준을 연결하는 자세한 방법은 [신호 연결](signals.ko.md)을 참고한다.

```js
import assert from 'node:assert/strict'
import { frequency, game, ref } from 'everlight-engine/composition'
import { audioMeter, rms, compileMeter, verticalBody, compileMotion } from 'everlight-engine/domains'
import { quantity, normalized, accelerationRange, per } from 'everlight-engine/units'
import { cadence, atTick, remap, bind, signals, compileSignals } from 'everlight-engine/signals'

const music = compileMeter(audioMeter('Music', cadence('audio', frequency(2)), rms()))
const physics = cadence('physics', frequency(60))
const stone = compileMotion(verticalBody('Stone', physics, {
  height: quantity('m', 100),
  gravity: per(quantity('N', 12), quantity('kg', 3)),
  accepts: accelerationRange(0, 20),
}))
const gravityFrom = level =>
  remap(atTick(physics, level), normalized(), accelerationRange(2, 20))
const linked = compileSignals(signals('Link', game(music.entity, stone.entity),
  bind(stone.gravity, gravityFrom(music.amplitude))))

const left = Float32Array.of(0.5, -0.5, 0, 0)
const right = Float32Array.of(-0.5, 0.5, 0, 0)
const recording = music.read(4, left, right)
assert.ok(recording.ok)
const run = linked.game.create({ inputs: recording.value.inputs })
run.advanceTo(0.5)
assert.equal(run.read(ref('Stone', 'gravity')), 2)
run.advanceTo(1)
assert.equal(run.read(ref('Stone', 'gravity')), 11)
assert.ok(Math.abs(run.read(ref('Stone', 'height')) - 97.875) < 1e-9)
run.advanceTo(1.1)
assert.equal(run.read(ref('Stone', 'gravity')), 2)
run.dispose()
```

- `compileMeterResult`와 `compileMotionResult`는 실패를 데이터로 받는다. [음량계](../../schemas/meter.schema.json)와 [수직 운동](../../schemas/motion.schema.json) 선언은 JSON·YAML로 보관할 수 있다. `everlight-inspect --schema=meter`와 `--schema=motion`으로 같은 스키마를 얻는다. 각각의 선언에 `--ir`을 붙이면 독립적인 게임을 출력한다. 음량계는 `--replay`로 측정값을 재생할 수 있다.
- `rms()`는 모든 채널과 프레임의 제곱 평균에 제곱근을 취한다. `peak()`는 절댓값의 최댓값을 구한다. 입력은 초당 프레임 수와 같은 길이의 `Float32Array` 채널 1~32개다. 각 값은 −1 이상 1 이하의 유한수여야 한다. 출력은 0~1이다. 구간마다 최소 한 프레임이 있어야 한다.
- `music.read(rate, ...channels)`는 한 번에 처리한다. 여러 묶음이라면 `music.stream(rate, channelCount)`의 성공값에서 `push(...channels)`를 호출한다. 반환값의 `frames`는 지금까지 읽은 프레임 수, `pending`은 다음 구간으로 넘길 프레임 수다. `inputs`는 이번에 끝난 구간에 대한 입력만 포함한다. 새 묶음이 실패하면 그 묶음을 읽기 전 상태가 유지된다. 잘못된 샘플은 `audio.sample`, 채널과 묶음 안의 위치는 `path`, 전체 프레임 번호는 `context.frame`으로 확인한다.
- 구간의 프레임 번호와 입력 시각은 같은 시작점에서 각각 가장 가까운 프레임과 마이크로초로 반올림한다. 중간 구간에 무음을 덧붙이지 않는다. 게임 시간은 24시간까지이며 묶음 하나와 게임 입력 기록 하나에 각각 최대 4,096개 이벤트를 넣을 수 있다. 저장 파일에는 게임 입력과 진행 상태가 들어간다. 처리 중인 원음과 끝나지 않은 구간의 합계는 음량계 스트림의 수명에 속한다.
- `verticalBody`의 위쪽이 양수다. 각 단계의 중력 크기 `g`는 0 이상이고 `accepts` 범위 안에 있어야 한다. 스텝 `dt`는 주기 구간을 횟수로 나눈 값이다. 한 단계 동안 가속도가 일정하다고 보고 `높이 + 속도 × dt − g × dt² / 2`, `속도 − g × dt`를 함께 반영한다. 지면을 지정하지 않으면 높이가 음수가 되어도 계속 낙하한다. 공기 저항은 계산하지 않는다.
- 동시각에는 신호를 읽고 물리 스텝을 처리한 뒤 녹화 입력을 받는다. 첫 측정 전의 진폭은 0이다. 신호가 연결되면 첫 틱에서 중력의 초기값이 변환값으로 갱신된다. 위의 예제는 0.5초씩 차례로 2와 11 m/s²를 적용한다.

저장소에서 FFmpeg와 FFprobe가 있는 환경으로 `npm run test:domains:audio`를 실행하면 기존 `examples/studio/assets/field-audio/water.ogg`와 `wind.ogg`를 사용한다. 0.1초별 실효값을 FFmpeg `astats`와 대조하고, 60 Hz 자유 낙하의 최종 위치와 속도, 임의 크기 입력, 중간 복원 및 CLI 재생을 비교한다. `artifacts/audio-motion`에 신호 선언, 두 입력 기록과 비교 결과를 남긴다.

## 지면에 착지하고 속도를 내보내기

`withFloor`로 수직 운동에 한 가지 제약을 더한다. `floorAt`에는 초기 고도, 지면이 움직일 수 있는 범위와 선택적인 출력 이름을 넣는다. 아래 물체는 2 m를 낙하해 1초에 지면에 닿는다. 1초 직전의 저장 파일에서 다시 시작해도 출력은 한 번이다.

```js
import assert from 'node:assert/strict'
import { compileGame, frequency, game, ref, restoreGame } from 'everlight-engine/composition'
import { compileMotion, floorAt, verticalBody, withFloor } from 'everlight-engine/domains'
import { cadence } from 'everlight-engine/signals'
import { accelerationRange, quantity, range } from 'everlight-engine/units'

const step = cadence('physics', frequency(60))
const falling = verticalBody('Rock', step, {
  height: quantity('m', 102),
  gravity: quantity('m/s2', 4),
  accepts: accelerationRange(0, 20),
})
const ledge = floorAt(quantity('m', 100), range('m', 0, 500), 'land')
const rock = compileMotion(withFloor(falling, ledge))
const run = compileGame(game(rock.entity)).create()
run.advanceTo(0.99)
const hits = []
const copy = restoreGame(run.snapshot(), { onEmit: hit => hits.push(hit) })
copy.advanceTo(3)
assert.equal(copy.read(ref('Rock', 'height')), 100)
assert.equal(copy.read(rock.grounded.source.ref), 1)
assert.deepEqual(hits.map(({ time, name }) => [time, name]), [[1, 'land']])
assert.ok(Math.abs(hits[0].value - 4) < 1e-9)
copy.dispose()
run.dispose()
```

- `rock.floor`는 m 단위의 입력이다. 상수 외에 [공간 필드](../world/field.ko.md)의 `sample`을 초기값으로 쓰거나 [신호](signals.ko.md)의 `bind(rock.floor, atTick(step, lookup(terrain, east, south)))`로 매 스텝 갱신할 수 있다. 시작 위치가 초기 고도보다 낮으면 `motion.penetration`이 `height`에서 발생한다. 고도 자체의 단위와 범위 오류는 `floor.height`에서 확인한다.
- 한 스텝 동안 지면 고도를 고정한다. 지면이 갑자기 올라오면 시작 위치를 새 고도까지 올리고 기존 속도로 계산한다. 정지한 물체를 올리는 일만으로는 충돌 출력을 보내지 않는다. 지면이 내려가면 다시 낙하할 수 있다. 경사면을 따라 미끄러지거나 바닥의 수평 운동량이 전달되지는 않는다.
- 내려오는 동안 한 스텝 안에 닿으면 해당 스텝 끝에 높이를 지면과 일치시키고 수직 속도를 0으로 만든다. 경계에서 부동소수점 오차로 한 틱 늦어지는 문제를 줄이기 위해, 물리 스텝 끝을 지난 **0.5 µs 미만**도 같은 시점의 접촉으로 처리한다. `land`에는 실제 접촉 속력 `√(v² + 2g × 시작 간격)`을 m/s로 담는다. 정지 중에는 다시 내보내지 않는다. 출력 이름을 생략해도 제약은 동작한다.
- `rock.grounded`는 접촉해 멈춘 상태 1과 비행 중인 상태 0을 내는 정규화 신호다. 같은 시계의 신호는 스텝 직전에 함께 읽으므로 다음 스텝부터 다른 입력에 반영된다. `domainFeatures.verticalBody`의 옵션과 독립 `motion` 문서에서도 같은 `floor`를 받는다. `npm run test:field:survey`는 지형 6개의 원본 고도와 1·7·30·60·120·240 Hz의 착지 시각과 속도를 대조한다.
