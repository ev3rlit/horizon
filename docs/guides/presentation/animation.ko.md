# 시간에 따른 값의 변화

[Game Algebra](../language/algebra.ko.md) · [단위 계산](../language/units.ko.md) · [키프레임 스키마](../../schemas/track.schema.json) · [클립 스키마](../../schemas/clip.schema.json) · [블렌드 트리 스키마](../../schemas/blendTree.schema.json) · [재생 시계 스키마](../../schemas/playhead.schema.json) · [관절 계층](../../schemas/skeleton.schema.json) · [동작 연결](../../schemas/rig.schema.json)

`everlight-engine/animation`의 `track`은 시간을 입력받아 한 단위의 값을 내는 선언이다. 같은 트랙을 임의의 시각에서 읽고, 게임의 파생 값으로 연결하고, JSON이나 YAML로 저장할 수 있다.

## 승강대가 오르내리는 높이

1초 동안 4 m 오르고 같은 경로로 돌아온다. `smoothStep()`은 출발과 도착에서 속도가 0인 곡선을 만든다. 250 ms 지점에서 0.625 m다. `loop`와 `pingPong`은 원래 키를 바꾸지 않고 재생 방식만 바꾼다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { quantity, convert } from 'everlight-engine/units'
import { compileTrackResult, keyframe, track, pingPong, smoothStep } from 'everlight-engine/animation'

const lift = pingPong(track('m',
  keyframe(seconds(0), quantity('m', 0), smoothStep()),
  keyframe(seconds(1), convert(quantity('cm', 400), 'm')),
))
const made = compileTrackResult(lift)
if (!made.ok) assert.fail(JSON.stringify(made.error))
const plan = made.value
assert.deepEqual(plan.read(0.25), { ok: true, value: quantity('m', 0.625) })
assert.deepEqual(plan.read(1.75), plan.read(0.25))
assert.deepEqual(plan.read(2), plan.read(0))
console.log(JSON.stringify(lift))
```

첫 코드 블록을 `lift.mjs`로 저장한 뒤 다음처럼 실행한다.

```sh
node lift.mjs > lift.track.json
everlight-inspect lift.track.json --at=250ms
everlight-inspect lift.track.json --ir
everlight-inspect --schema=track
```

## 접촉 순간에 시작하기

착지할 때 `gameTime()`을 한 번 기록한다. `sampleTrack`은 현재 시각과 기록한 시각의 차를 사용한다. `when`의 조건은 물리 스텝에서 값이 바뀔 때 판정한다. 반경은 그 사이의 어떤 시각에서도 계산할 수 있다. 첫 접촉 전에는 `started`가 0이므로 항상 첫 키를 읽는다.

```js
import assert from 'node:assert/strict'
import {
  above, add, compileGame, component, derive, entity, frequency, game, gameTime,
  multiply, ref, restoreGame, seconds, set, when,
} from 'everlight-engine/composition'
import { accelerationRange, quantity, range } from 'everlight-engine/units'
import { compileMotion, floorAt, verticalBody, withFloor } from 'everlight-engine/domains'
import { cadence } from 'everlight-engine/signals'
import { keyframe, track, sampleTrack } from 'everlight-engine/animation'

const m = n => quantity('m', n)
const stone = compileMotion(withFloor(
  verticalBody('Stone', cadence('physics', frequency(60)), {
    height: m(2), gravity: quantity('m/s2', 4), accepts: accelerationRange(0, 10),
  }),
  floorAt(m(0), range('m', -10, 10), 'land'),
))
const swell = track('m', keyframe(seconds(0), m(0)), keyframe(seconds(0.5), m(2)))
const ripple = track(swell, keyframe(seconds(1), m(0)))
const elapsed = multiply(ref('started'), add(gameTime(), multiply(-1, ref('origin'))))
const ring = entity('Ring',
  component('origin', 0),
  component('started', 0),
  derive('radius', sampleTrack(ripple, elapsed)),
  when(above(stone.grounded.source.ref, 0), set('origin', gameTime()), set('started', 1)),
)
const run = compileGame(game(stone.entity, ring)).create()
run.advanceTo(1.25)
assert.equal(run.read(ref('Ring', 'origin')), 1)
assert.equal(run.read(ref('Ring', 'radius')), 1)
const copy = restoreGame(run.snapshot())
copy.advanceTo(1.5)
assert.equal(copy.read(ref('Ring', 'radius')), 2)
copy.advanceTo(2)
assert.equal(copy.read(ref('Ring', 'radius')), 0)
copy.dispose()
run.dispose()
```

## 움직이는 바닥과 물체 연결하기

[신호](../language/signals.ko.md)의 `animate`는 초 단위 입력을 받아 키프레임의 단위로 돌려준다. 입력 시계는 그대로 유지한다. `atTick`으로 물리 틱에 맞춘 뒤 `bind`로 물체의 바닥에 연결한다. 물체가 바닥에 실려 올라가다가 1초에 바닥이 하강하기 시작한다. 1.25초에 바닥은 3.375 m, 자유 낙하하는 물체는 3.75 m에 있다.

```js
import assert from 'node:assert/strict'
import { derive, entity, frequency, game, gameTime, ref, seconds } from 'everlight-engine/composition'
import { compileMotion, floorAt, verticalBody, withFloor } from 'everlight-engine/domains'
import { accelerationRange, quantity, range } from 'everlight-engine/units'
import { keyframe, pingPong, smoothStep, track } from 'everlight-engine/animation'
import { animate, atTick, bind, cadence, compileSignalsResult, expose, signal, signals } from 'everlight-engine/signals'

const physics = cadence('physics', frequency(4))
const time = signal(ref('Stage', 'elapsed'), range('s', 0, 86400), 'simulation')
const stage = expose(entity('Stage', derive('elapsed', gameTime())), time)
const m = n => quantity('m', n)
const lift = pingPong(track('m',
  keyframe(seconds(0), m(0), smoothStep()),
  keyframe(seconds(1), m(4)),
))
const stone = compileMotion(withFloor(
  verticalBody('Stone', physics, {
    height: m(0), gravity: quantity('m/s2', 8), accepts: accelerationRange(0, 20),
  }),
  floorAt(m(0), range('m', 0, 4)),
))
const ride = signals('Ride', game(stage, stone.entity),
  bind(stone.floor, atTick(physics, animate(lift, time))))
const plan = compileSignalsResult(ride)
if (!plan.ok) assert.fail(JSON.stringify(plan.error))
const run = plan.value.game.create()
run.advanceTo(1.25)
assert.equal(run.read(ref('Stone', 'floor')), 3.375)
assert.equal(run.read(ref('Stone', 'height')), 3.75)
run.dispose()
console.log(JSON.stringify(ride))
```

예제 출력을 `ride.signals.json`에 저장한 뒤 `everlight-inspect ride.signals.json --at=1250ms`로 확인할 수 있다. 연결을 검사할 때 모든 키의 값이 입력 포트에 들어가야 한다. 상수 트랙은 한 점을 출력 범위로 가진다.

`animate`의 입력은 시간이 줄어들어도 된다. `animate(lift, animate(warp, time))`에서 안쪽 트랙의 단위는 초다. [음량계](../language/domains.ko.md)처럼 시간이 아닌 입력을 쓰려면 `remap(meter.amplitude, normalized(), range('s', 0, 1))`으로 명시적으로 구간을 지정한다. 이 경우 진폭 0.25가 가리키는 위치는 트랙의 0.25초다.

## 발 높이와 관절 각도를 함께 읽기

`clip`은 이름을 붙인 트랙을 한 시각에 읽는다. 먼저 발 높이를 만들고 발목 각도를 추가해 하나의 자세로 묶는다. 앞서 만든 클립을 다른 클립에 넣어도 채널의 이름과 순서는 유지된다.

```js
import assert from 'node:assert/strict'
import { component, derive, entity, frequency, game, gameTime, ref, seconds } from 'everlight-engine/composition'
import { channel, clip, compileClipResult, keyframe, pingPong, track } from 'everlight-engine/animation'
import { atTick, bind, cadence, compileSignals, inlet, signal, signals } from 'everlight-engine/signals'
import { quantity, range } from 'everlight-engine/units'

const step = clip(channel('clearance', pingPong(track('m',
  keyframe(seconds(0), quantity('m', 0)),
  keyframe(seconds(0.25), quantity('m', 0.16)),
))))
const stride = clip(step, channel('pitch', track('deg',
  keyframe(seconds(0), quantity('deg', -20)),
  keyframe(seconds(0.5), quantity('deg', 30)),
)))
const result = compileClipResult(stride)
if (!result.ok) assert.fail(JSON.stringify(result.error))
const plan = result.value
const pose = plan.read(0.25)
if (!pose.ok) assert.fail(JSON.stringify(pose.error))
assert.deepEqual(pose.value.clearance, quantity('m', 0.16))
assert.deepEqual(pose.value.pitch, quantity('deg', 5))
const time = signal(ref('Stage', 'elapsed'), range('s', 0, 86400), 'simulation')
const outputs = plan.signals(time)
const tick = cadence('rig', frequency(4))
const angle = ref('Ankle', 'pitch')
const foot = inlet(angle, range('deg', -20, 30), tick)
const scene = game(entity('Stage', derive('elapsed', gameTime())), entity('Ankle', component('pitch', 0)))
const linked = compileSignals(signals('Step', scene, bind(foot, atTick(tick, outputs.pitch))))
const run = linked.game.create()
run.advanceTo(0.25)
assert.equal(run.read(angle), 5)
run.dispose()
console.log(JSON.stringify(stride))
```

- 클립은 채널 1~128개를 가진다. 같은 이름을 두 번 쓰면 컴파일할 때 `animation.duplicate`가 두 번째 위치와 첫 번째 채널 번호를 알려 준다. `clipResult`는 부품을 조립하는 중의 오류를 전파한다.
- `read(t)`는 초를 한 번만 반올림한다. 각 트랙은 자기 길이와 재생 방식을 따른다. `duration`은 가장 늦은 키의 시각이다. 위 예제에서 0.75초의 높이는 0.16 m이고 각도는 30°다.
- `plan.signals(time)`의 각 채널은 입력 시계와 트랙의 단위를 보존한다. `bind`로 필요한 채널만 선택할 수 있다. 예제 출력을 `stride.clip.json`에 저장하면 `everlight-inspect stride.clip.json --at=250ms`로 각 채널의 값과 단위를 확인할 수 있다.

## 이동 속도에 맞춰 동작 섞기

정지·걷기·달리기를 각각 0, 3, 7 m/s에 둔다. 속도가 5 m/s라면 같은 시각의 걷기와 달리기를 절반씩 섞는다. 걷기의 기준 속도는 원자료의 km/h를 유지하고, 비교할 때 m/s로 변환한다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { quantity, convert } from 'everlight-engine/units'
import {
  blendAt, blendTree, compileBlendTreeResult, clip, channel, track, keyframe, pingPong,
} from 'everlight-engine/animation'

const speed = value => quantity('m/s', value)
const motion = (height, tilt) => clip(
  channel('heel', pingPong(track('m',
    keyframe(seconds(0), quantity('m', 0)),
    keyframe(seconds(0.5), quantity('m', height)),
  ))),
  channel('angle', track('deg',
    keyframe(seconds(0), quantity('deg', tilt)),
    keyframe(seconds(1), quantity('deg', tilt)),
  )),
)
const stroll = blendTree('m/s',
  blendAt(speed(0), motion(0, -10)),
  blendAt(convert(quantity('km/h', 10.8), 'm/s'), motion(0.125, 20)),
)
const gait = blendTree(stroll, blendAt(speed(7), motion(0.375, 60)))
const result = compileBlendTreeResult(gait)
if (!result.ok) assert.fail(JSON.stringify(result.error))
const pose = result.value.read(0.5, speed(5))
if (!pose.ok) assert.fail(JSON.stringify(pose.error))
assert.equal(pose.value.heel.value, 0.25)
assert.equal(pose.value.angle.value, 40)
console.log(JSON.stringify(gait))
```

저장한 선언은 `everlight-inspect gait.blendTree.json --at=500ms --driver=5`로 읽는다. `--driver`는 축의 단위를 따르며 생략하면 첫 기준점을 선택한다. `--ir`은 원래 단위 변환식을 보존한다.

- `blendTree`에 한 단위로 계산되는 기준점 2~128개를 오름차순으로 넣는다. 범위를 벗어나면 양끝 클립 중 가까운 쪽을 선택한다. 같은 위치가 두 번 나오거나 순서가 뒤집히면 `animation.stopOrder`에 해당 기준점의 경로를 담는다. `blendTreeResult`는 합성 중에 받은 실패도 보존한다.
- 첫 클립의 채널 이름과 단위가 출력 계약이다. 다음 클립의 채널 순서는 달라도 된다. 빠진 이름은 `animation.channelMissing`, 추가된 이름은 `animation.channelUnknown`, 단위가 다르면 `unit.mismatch`다. 각 트랙의 반복과 재생 시간은 그대로 유지된다. 회전도 선언한 각도 값을 선형 보간한다.
- `plan.signals(time, speed)`는 같은 시계의 초 신호와 축 신호를 받는다. 필요한 채널을 `bind`로 골라 연결한다. 각 채널에는 `animation.blend` 연산 하나와 두 입력이 남는다. 실행할 때는 기준점을 이진 탐색하고 이웃한 트랙을 최대 두 개 읽는다. `npm run bench:animation`은 8개 기준점과 4개 채널을 3,600틱 동안 직접 합성한 `blend` 연쇄와 대조한다.

## 동작 하나만 멈추고 이어서 재생하기

`playhead`로 만든 시계는 게임 시각과 별도로 재생 위치를 기억한다. 다음 승강대는 게임 시작과 함께 움직이고 250 ms에 멈춘다. 750 ms에 다시 출발한다. 게임이 1초에 도달했을 때 승강대가 움직인 시간은 0.5초다.

```js
import assert from 'node:assert/strict'
import { at, compileGame, event, game, payload, seconds } from 'everlight-engine/composition'
import {
  compilePlayheadResult, playhead, playWhen, pauseWhen, resumeWhen, stopWhen, seekWhen,
} from 'everlight-engine/animation'

const ride = playhead('Lift',
  playWhen(at(seconds(0))),
  pauseWhen(at(seconds(0.25))),
  resumeWhen(at(seconds(0.75))),
)
const manual = playhead(ride,
  seekWhen(event('scrub'), payload()),
  stopWhen(event('reset')),
)
const result = compilePlayheadResult(manual)
if (!result.ok) assert.fail(JSON.stringify(result.error))
const head = result.value
const run = compileGame(game(head.entity)).create()
run.advanceTo(1)
assert.equal(run.read(head.position), 500_000)
assert.equal(run.read(head.time.source.ref), 0.5)
assert.equal(run.trySend('scrub', -1).error.code, 'time.duration')
assert.equal(run.read(head.position), 500_000)
run.send('scrub', 2)
run.advanceTo(1.25)
assert.equal(run.read(head.time.source.ref), 2.25)
run.send('reset')
assert.equal(run.read(head.playing.source.ref), 0)
run.dispose()
console.log(JSON.stringify(manual))
```

`everlight-inspect lift.playhead.json --at=1s`로 확인한다. `--replay`는 게임과 같은 입력 배열을 받는다. `--ir`로 얻은 게임에는 실행에 필요한 ECS 열과 규칙이 들어 있다. `playheadResult`로 기존 선언과 제어 명령의 `Result`를 합성할 수 있다.

| 명령 | 재생 위치와 상태 |
| --- | --- |
| `playWhen(trigger)` | 매번 0에서 시작한다. |
| `pauseWhen(trigger)` | 현재 위치를 보존한다. 이미 멈췄으면 그대로 둔다. |
| `resumeWhen(trigger)` | 보존한 위치부터 이어서 재생한다. 이미 재생 중이면 그대로 둔다. |
| `stopWhen(trigger)` | 0으로 돌아가 정지한다. |
| `seekWhen(trigger, seconds)` | 정지·재생 상태를 유지하고 초 단위 식의 결과로 이동한다. |

- 초기 위치는 0이고 정지 상태다. `head.time`은 초 신호, `head.playing`은 0 또는 1인 신호다. 두 신호 모두 `simulation` 시계를 사용한다. `animate(lift, head.time)`, `clipPlan.signals(head.time)` 또는 `treePlan.signals(head.time, speed)`로 연결한다.
- `head.position`은 [정수 마이크로초](../language/algebra.ko.md#정수-시각으로-두-사건의-간격-재기) 위치의 ECS 참조다. 재생 중에는 현재 틱과 시작 틱의 차이를 마지막 위치에 더한다. 시각이 아주 크면 서로 다른 정수 위치가 같은 초로 표시될 수 있다. 초 신호의 상한은 마이크로초로 반올림 가능한 마지막 값 `(Number.MAX_SAFE_INTEGER - 1) / 1e6`이다.
- 탐색 범위는 0~86,400초다. `durationTicks(seconds)`가 가장 가까운 마이크로초로 반올림한다. 정적인 잘못된 위치는 컴파일 때, 동적인 입력은 실행 때 `time.duration`으로 거부한다. 잘못된 탐색은 기존 위치와 시작 시각을 모두 보존한다.
- 같은 이벤트 이름, 마이크로초로 환산한 동일 시각, 주기가 같은 반복, 동일 조건의 중복은 `animation.controlConflict`다. 서로 다른 주기가 특정 시각에 만날 때는 선언 순서로 처리한다. 일반 규칙처럼 같은 시각의 타이머들이 실행된 뒤 예약 입력을 소비한다.
- 시나리오에서는 `library(domainFeatures).use('playhead', { id: manual.id, controls: manual.controls })`로 이 시계를 추가할 수 있다. 다른 엔티티의 접촉 조건 등을 참조했다면 그 엔티티를 함께 조립할 때 참조를 검사한다. 입력 시계와 물리 시계의 주기를 명시적으로 맞추려면 위 승강대 예제처럼 `atTick`을 사용한다.

## 재생 위치에 효과 놓기

승강대가 출발해 0.5초 움직이면 도착음을 내고 0.75초에 문을 연다. 도중에 0.5초간 멈추므로 게임에서 관측한 시각은 각각 1초와 1.25초다.

```js
import assert from 'node:assert/strict'
import { at, compileGame, emit, event, game, gameTick, payload, restoreGame, seconds }
  from 'everlight-engine/composition'
import { compilePlayhead, marker, pauseWhen, playhead, playWhen, resumeWhen, seekWhen }
  from 'everlight-engine/animation'

const ride = playhead('Lift',
  playWhen(at(seconds(0))),
  pauseWhen(at(seconds(0.25))),
  resumeWhen(at(seconds(0.75))),
  seekWhen(event('scrub'), payload()))
const arrival = playhead(ride,
  marker(seconds(0.5), emit('bell', gameTick())),
  marker(seconds(0.75), emit('open', gameTick())))
const lift = compilePlayhead(arrival)
const plan = compileGame(game(lift.entity))
const observed = []
const host = { onEmit: ({ name, value }) => observed.push([name, value]) }
const run = plan.create(host)
run.advanceTo(1)
const resumed = restoreGame(run.snapshot(), host)
resumed.advanceTo(2)
assert.deepEqual(observed, [['bell', 1000000], ['open', 1250000]])
run.dispose()
resumed.dispose()
console.log(JSON.stringify(arrival))
```

각 `marker`는 [예약 규칙](../language/time-and-data.ko.md#ecs-값으로-예약-시각-바꾸기) 하나와 시각을 계산하는 ECS 열 하나로 컴파일된다. 화면을 그리지 않고 2초까지 바로 진행해도 효과는 도착한 시각에 실행된다.

- 재생 위치가 이전 위치보다 크고 현재 위치 이하인 마커를 통과하면 한 번 실행한다. 같은 지점의 효과는 마커 선언 순서로 실행하며 같은 시각에 이 시계에 예약된 정지·탐색보다 앞선다.
- 탐색으로 건너뛴 지점과 탐색 도착점의 효과는 실행하지 않는다. 이전 지점으로 이동한 뒤 다시 통과하면 다시 실행한다. `stopWhen`은 미래의 예약을 해제한다. 이미 실행한 효과가 `after`로 남긴 일은 원래 약속한 시각에 진행한다.
- 마커는 재생 시계의 절대 위치를 쓴다. 연결된 개별 트랙이 반복되거나 왕복해도 자동으로 반복되지 않는다. 0초에 실행할 일은 시작 규칙에 둔다. 위치는 1µs부터 86,400초까지의 정수 마이크로초다. 한 시계의 마커는 최대 123개, 제어 명령과 합쳐 128개까지다.
- `marker(at, ...effects)`는 `chance`, `sequence`, `recover` 같은 효과를 받는다. 다른 엔티티를 변경할 때는 `increment(ref('Door', 'opens'), 1)`처럼 대상을 명시한다. 마커가 자기 시계의 시작 시각이나 재생 상태를 직접 변경하면 `animation.clockWrite`로 거부한다. 효과 자리에서 이름 붙은 함수를 호출하면 본문의 쓰기 대상을 확인할 수 없으므로 `animation.functionCall`로 거부한다. 실패가 발생한 효과의 경로는 `markers[i].effects[j]`로 추적할 수 있다.

## 재생 규칙

- `keyframe(at, value, ease)`의 `at`은 경과 초다. 첫 키는 0초, 다음 키는 앞선 키보다 늦어야 한다. 최소 간격은 1 µs다. 한 트랙에는 키 2~4,096개를 담는다. `track(base, ...keys)`로 뒤에 키를 더한다. `trackResult`는 조립 중 받은 실패를 보존한다.
- 값은 트랙의 단위를 따르는 [계산식](../language/units.ko.md)이다. 길이 단위가 다르면 `convert`로 명시한다. 초기화할 때 한 번 계산한 값과 시간은 별도 열에 저장한다. `bounds`는 키 값들의 최솟값과 최댓값이다.
- 각 키의 보간 방법은 다음 키까지 적용된다. 기본값 `linear()`는 선형 보간이다. `hold()`는 다음 키 직전까지 유지하고 `smoothStep()`은 구간 비율 `u`에 `u²(3−2u)`를 적용한다. 키 시각 자체에서는 그 키의 값을 사용한다.
- `once`는 양끝에서 멈추고 `loop`는 끝에 도달하는 순간 첫 키로 돌아간다. `pingPong`은 끝 키를 지난 뒤 시간을 반대로 읽는다. 음수 시각에는 모두 첫 키를 반환한다. `read`와 `sampleTrack`은 가장 가까운 마이크로초로 반올림한다. 딱 절반이면 뒤의 시각을 택한다.
- `compileTrackResult`는 첫 키의 `animation.origin`, 중복·역순의 `animation.order`, 더 작은 시간 단위의 `animation.precision`과 측정값 오류를 원래 키 경로에 연결한다. 안전한 정수 마이크로초로 표현할 수 없는 조회 시각은 `animation.time`으로 거부한다. `sampleTrack`의 실패는 `recover`와 `onError`로 처리할 수 있다.

## Studio에서 구간 탐색하기

위의 도착음 예제를 `arrival.playhead.json`으로 열어 **검사 시각**을 `0.875`로 두고 실행한다. 재생 위치는 0.375초이고, 다음 마커 위치는 0.5초다. **예약 시각**에서 `1초`를 누르면 게임을 그 시각까지 다시 실행한다. **최근 출력**에 `bell`이 나타나고 다음 예약 시각은 1.25초가 된다. 이때 **다음 위치**의 0.75초는 재생 시계의 위치다. 다음 예약이 향후 제어 명령으로 바뀔 수 있으므로 버튼은 현재 예약된 시각까지 실행한 결과를 보여 준다.

`reviewer().preview`의 `playhead.state.nextMarker`에는 원래 마커 순번 `index`와 마이크로초 단위의 재생 위치 `position` 및 게임 시각 `tick`이 들어 있다. 예약이 없으면 이 필드는 생략된다. 마커가 있는 선언의 `recent`는 실제로 전달한 출력 중 마지막 8건을 발생 순서로 담고 `outputs`는 전체 건수다.

위의 `lift.playhead.json`을 열어 **검사 시각**에 `0.5`를 입력하고 **검사 실행**을 누른다. 실행 시각은 0.5초이고 재생 위치는 0.25초에서 멈춰 있다. `1`을 입력하면 재생 상태가 **재생 중**으로 바뀌고 위치는 0.5초다. `reviewer().validate`는 제어 명령 수와 시계 이름을 돌려준다. `preview`에서만 `playhead.state`를 받는다. `position`은 마이크로초 정수이고 `playing`은 불리언이다.

`.blendTree.yaml`이나 `.blendTree.json`을 열어 검사하면 **검사 시각**에서의 채널별 변화가 표시된다. 위 예제는 0.5초를 입력하고 **다음 기준점**을 눌러 3 m/s와 7 m/s의 발 높이와 각도를 비교할 수 있다.

- 아래 채널 이름을 누르면 해당 채널의 그래프가 표시된다. 마우스로 축을 움직이거나 방향키로 범위의 1%씩 이동한다. Shift와 방향키는 인접한 기준점을, Home과 End는 양끝을 선택한다.
- `plan.preview(time)`이 각 기준점의 자세를 한 번씩 읽는다. 반환된 `stops`와 `channels[i].values`의 같은 색인이 한 쌍이다. Studio는 이 값만으로 축을 탐색한다. 다른 시각이 필요할 때 다시 검사한다.
- 같은 트랙이나 클립을 여러 번 사용했다면 [선언 저장기](../language/algebra.ko.md) `declarationWriter('yaml')`로 저장한다. 엔진에서 읽을 수 있도록 각 위치에 값을 기록하고 YAML 별칭을 만들지 않는다.

`.clip.json`이나 `.clip.yaml`을 열면 채널 수와 마지막 키의 시각이 표시된다. **검사 시각**에 초를 입력하고 검사를 실행하면 같은 시각에 각 채널이 갖는 값과 단위가 보인다. 잘못된 키나 두 번째로 등장한 같은 이름의 채널은 원문에서 바로 찾을 수 있다.

선언 검사에서 `.track.json` 또는 `.track.yaml` 파일을 열고 검사 시각을 지정한다. 위쪽의 **검사 결과**는 선언한 재생 방식으로 계산한 값이다. 아래 **구간 탐색**은 한 번의 정방향 구간을 보여 준다. 반복 트랙도 이 영역에서는 끝 키를 확인할 수 있다.

- 그래프를 클릭하거나 드래그해 값을 읽는다. 이전 키와 다음 키 버튼으로 인접한 키에 맞춘다.
- 방향키는 구간의 1%씩, Shift와 방향키는 1 µs씩 이동한다. Home과 End는 첫 키와 마지막 키를 선택한다.
- 탐색하는 동안 검사 시각과 원본은 그대로 유지된다. `plan.preview(time)`으로 받은 키 시각·값·보간 방식의 복사본을 읽는다. 키 식과 게임 규칙을 다시 실행하지 않는다. `position`은 왕복과 반복을 구간 안으로 접은 시각이며 초 단위다. `ticks` 배열은 정수 마이크로초다. 게임 코드에서 값 하나만 필요할 때는 `plan.read(time)`을 사용한다.

## 관절을 연결해 발끝 위치 구하기

[관절 계층](../../schemas/skeleton.schema.json)은 이름을 가진 좌표계와 관절들의 선언이다. 각 관절은 부모 또는 `null`과 로컬 변환을 선언한다. 클립과 블렌드 트리에서 읽은 자세를 `read`에 넣으면 모든 관절의 위치와 회전을 같은 좌표계에서 구할 수 있다. 여기서는 발목을 16cm 들어 올리고 양의 X축을 중심으로 5도 돌린다.

```js
import assert from 'node:assert/strict'
import { quantity } from 'everlight-engine/units'
import { space, joint, offset, turn, drive, slide, skeleton, compileSkeletonResult } from 'everlight-engine/animation'

const frame = space('Walker', 'm')
const foot = skeleton(frame,
  joint('Toe', 'Ankle', offset('m', 0, -0.08, 0.2)))
const walker = skeleton(foot,
  joint('Ankle', null, offset('m', 0, 0.08, 0),
    slide('y', drive('clearance', 'm')),
    turn('x', drive('pitch', 'deg'))))
const built = compileSkeletonResult(walker)
if (!built.ok) assert.fail(JSON.stringify(built.error))
const plan = built.value
assert.deepEqual(plan.order, ['Ankle', 'Toe'])
assert.deepEqual(plan.rest.joints.Toe.position, [0, 0, 0.2])
const result = plan.read({clearance:quantity('m', 0.16), pitch:quantity('deg', 5)})
if (!result.ok) assert.fail(JSON.stringify(result.error))
const [x,y,z] = result.value.joints.Toe.position
const a = Math.PI / 36
assert.equal(x, 0)
assert.ok(Math.abs(y - (0.24 - 0.08*Math.cos(a) - 0.2*Math.sin(a))) < 1e-12)
assert.ok(Math.abs(z - (0.2*Math.cos(a) - 0.08*Math.sin(a))) < 1e-12)
console.log(JSON.stringify(walker))
```

- `skeleton`으로 만든 조각을 다른 관절이나 같은 좌표계의 조각과 다시 합성할 수 있다. `skeletonResult`는 조립 중 받은 실패를 보존한다. 컴파일할 때 부모를 찾고, 반복되는 이름과 순환을 검출하고, 부모부터 계산할 순서를 정한다. 독립적인 여러 뿌리를 둘 수 있다.
- `offset`은 세 축을 한꺼번에 이동한다. `slide`와 `turn`은 `'x'`, `'y'`, `'z'` 또는 정규화할 3개 성분의 방향을 받는다. 양의 회전은 오른손 법칙을 따른다. 먼저 돌리고 이동하면 회전한 축을 따라 이동한다. 위치는 좌표계가 정한 길이 단위를 쓴다. 회전은 `[x, y, z, w]` 순서의 단위 쿼터니언이다.
- `drive`는 입력 채널의 이름과 단위를 정한다. 길이와 각도는 채널에 선언한 단위로 제공한다. 상수를 계산할 때는 `slide('y', convert(quantity('cm', 16), 'm'))`처럼 변환을 명시할 수 있다. 한 입력을 여러 관절에서 쓰면 `plan.inputs`에 사용 위치가 함께 나타난다.
- `rest`는 동적 입력이 모두 0인 기준 자세다. `read`는 필요한 채널이 없으면 `animation.missingInput`을 반환한다. 같은 클립에 들어 있는 다른 채널은 동작에 영향을 주지 않는다. 실패가 발생해도 먼저 읽은 자세는 유지된다.

```sh
everlight-inspect walker.skeleton.json
everlight-inspect walker.skeleton.json --pose=stride.yaml
everlight-inspect --schema=skeleton
```

`stride.yaml`에는 다음처럼 채널별 물리량을 적는다. 위 보행 클립을 `--at=250ms`로 읽은 결과 중 `pose` 객체를 별도 파일에 저장해도 같은 입력이 된다. 관절 계층이 잘못되면 관절 선언의 위치, 입력의 단위가 다르면 입력 파일의 위치가 `locations`에 들어간다.

```yaml
clearance: { kind: quantity, unit: m, value: 0.16 }
pitch: { kind: quantity, unit: deg, value: 5 }
```

## 이동 속도에서 발끝까지 한 번에 계산하기

`rig(관절, 동작)`은 `clip`이나 `blendTree`의 채널을 관절에 연결한다. 이동 속도가 5 m/s면 3 m/s와 7 m/s의 두 자세가 같은 비율로 섞인다. 250 ms에 발목 높이는 0.1 m에 발을 들어 올린 0.2 m를 더한 0.3 m다. 발끝의 높이에는 발목 회전도 반영된다.

```js
import assert from 'node:assert/strict'
import {
  space, skeleton, joint, drive, slide, offset, turn,
  blendTree, blendAt, clip, channel, track, keyframe, pingPong, rig, compileRigResult,
} from 'everlight-engine/animation'
import { seconds } from 'everlight-engine/composition'
import { quantity } from 'everlight-engine/units'

const limb = skeleton(space('Walker', 'm'),
  joint('Ankle', null, offset('m', 0, 0.1, 0),
    slide('y', drive('heel', 'm')),
    turn('x', drive('angle', 'deg'))),
  joint('Toe', 'Ankle', offset('m', 0, -0.1, 0.2)))
const arc = (unit, value) => pingPong(track(unit,
  keyframe(seconds(0), quantity(unit, 0)),
  keyframe(seconds(0.25), quantity(unit, value))))
const step = (speed, height, tilt) => blendAt(quantity('m/s', speed), clip(
  channel('heel', arc('m', height)),
  channel('angle', arc('deg', tilt))))
const gait = blendTree('m/s', step(0, 0, 0), step(3, 0.12, 10), step(7, 0.28, 30))
const walker = rig(limb, gait)
const result = compileRigResult(walker)
if (!result.ok) assert.fail(JSON.stringify(result.error))
const plan = result.value
const frame = plan.createBuffer()
const preview = plan.read(0.25, quantity('m/s', 5))
if (!preview.ok) assert.fail(JSON.stringify(preview.error))
const update = plan.readInto(frame, 0.25, quantity('m/s', 5))
if (!update.ok) assert.fail(JSON.stringify(update.error))
const toe = frame.order.indexOf('Toe')
assert.equal(frame.positions[3 * toe + 1], preview.value.joints.Toe.position[1])
const angle = 20 * Math.PI / 180
assert.ok(Math.abs(frame.positions[3 * toe + 1] -
  (0.3 - 0.1 * Math.cos(angle) - 0.2 * Math.sin(angle))) < 1e-12)
console.log(JSON.stringify(walker))
```

- `rigResult`는 조각의 실패를 전파한다. `compileRigResult`는 필요한 채널이 없으면 `animation.missingInput`과 해당 `drive`의 위치를, 단위가 다르면 `unit.mismatch`와 해당 트랙의 위치를 돌려준다. `plan.bindings`에서 한 입력을 쓰는 모든 관절과 각 클립의 채널 위치를 찾을 수 있다.
- `plan.read(t)`는 클립을, `plan.read(t, driver)`는 혼합 트리를 재생한다. 시각은 초 단위다. 입력 물리량은 혼합 축과 단위가 맞아야 한다. `convert`를 써서 축 단위로 바꿀 수 있다.
- `createBuffer()`는 기준 자세로 시작한다. `readInto`는 모든 계산에 성공했을 때만 위치와 회전을 함께 쓴다. `order[i]`의 위치는 `positions`에서 `3*i`부터 세 숫자, 회전은 `rotations`에서 `4*i`부터 네 숫자다. 두 배열은 한 `ArrayBuffer`를 공유한다. 다른 계획에서 만든 버퍼나 전송 후 분리된 버퍼는 `animation.buffer`로 거부한다. 보관하거나 직렬화할 자세는 `read`로 얻는다.

예제 출력을 `walker.rig.json`으로 저장하고 다음 명령으로 채널 연결과 자세를 확인한다. CLI에서 입력을 생략하면 첫 기준점을 쓴다. 클립을 연결한 경우 `--driver` 옵션은 받지 않는다.

```sh
everlight-inspect walker.rig.json --at=250ms --driver=5
everlight-inspect --schema=rig
```

저장소에서 `npm run bench:rig`를 실행하면 17개 관절과 14개 채널을 3,600프레임에 걸쳐 대조한다. 매 프레임 클립 혼합 결과를 별도로 전달하는 경로, 직접 연결한 경로, 버퍼를 재사용하는 경로 순으로 측정하고 역순으로 반복한다. 일치 검사는 시간 측정 전에 수행하며 렌더링 시간은 포함하지 않는다.

### Studio에서 보행 자세 확인하기

`선언 검사`에서 관절 파일을 열면 기준 자세가 나타난다. 동작을 연결한 `.rig.json` 또는 `.rig.yaml`을 열고 검사 시각을 지정하면 그 시각의 자세를 볼 수 있다. 혼합 트리를 쓰는 파일은 `혼합 입력`에 원하는 값을 넣고 `적용`을 누른다. 같은 파일에서 검사 시각을 바꿔 다시 실행해도 적용한 입력과 관절 선택은 유지된다.

정면·옆면·윗면은 한 자세를 같은 배율로 투영한다. 점을 누르면 해당 관절의 선언을 선택한다. 여러 점이 겹치면 목록에서 관절을 고른 뒤 `원문`을 누른다. 선택한 관절의 위치는 표시된 좌표계의 길이 단위로 확인한다. 회전을 펼치면 쿼터니언의 네 성분이 보인다.

헤드리스 도구에서는 `reviewer().validate(file)`로 연결을 확인하고 `reviewer().preview({ ...file, through: 0.25, driver: quantity('m/s', 5) })`로 자세와 [원문 위치](../tools/language-server.ko.md#관절에서-선언-위치로-이동하기)를 읽을 수 있다. `posture.sources`는 관절을 선언한 순서이고, `plan.order`는 계산 순서다.

## 두 마디 팔로 움직이는 손잡이 잡기

어깨와 팔꿈치를 돌려 손목을 손잡이에 맞춘다. 손잡이도 한 관절이므로 같은 클립으로 움직일 수 있다. 다음 팔은 위팔과 아래팔 길이가 각각 1 m다. 0.25초에는 손잡이가 1 m 앞에 있고 0.75초에는 3 m 앞에 있다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { quantity } from 'everlight-engine/units'
import { reviewer } from 'everlight-engine/review'
import {
  space, skeleton, joint, offset, slide, drive, clip, channel, track, keyframe,
  rig, constrain, twoBone, reach, compileRigResult,
} from 'everlight-engine/animation'

const body = skeleton(space('Deck', 'm'),
  joint('Shoulder', null),
  joint('Elbow', 'Shoulder', offset('m', 1, 0, 0)),
  joint('Wrist', 'Elbow', offset('m', 1, 0, 0)),
  joint('Handle', null, slide('x', drive('travel', 'm'))))
const motion = clip(channel('travel', track('m',
  keyframe(seconds(0), quantity('m', 0)),
  keyframe(seconds(1), quantity('m', 4)))))
const arm = twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const grab = constrain(rig(body, motion), reach(arm, 'Handle', 'clamp'))
const compiled = compileRigResult(grab)
if (!compiled.ok) assert.fail(JSON.stringify(compiled.error))
const near = compiled.value.trace(0.25)
if (!near.ok) assert.fail(JSON.stringify(near.error))
assert.deepEqual(near.value.pose.joints.Wrist.position, [1, 0, 0])
assert.equal(near.value.constraints[0].status, 'reached')
const far = compiled.value.trace(0.75)
if (!far.ok) assert.fail(JSON.stringify(far.error))
assert.deepEqual(far.value.pose.joints.Wrist.position, [2, 0, 0])
assert.equal(far.value.constraints[0].residual, 1)
const text = JSON.stringify(grab)
const file = { name: 'grab.rig.json', text, format: 'json' }
const review = reviewer().preview({ ...file, through: 0.75, traceConstraints: true })
if (!review.ok) assert.fail(JSON.stringify(review.error))
const [grip] = review.posture.constraints
assert.equal(grip.result.residual, 1)
assert.equal(text.slice(grip.source.start.offset, grip.source.end.offset), '"Handle"')
console.log(text)
```

출력을 `grab.rig.json`으로 저장하고 `everlight-inspect grab.rig.json --at=750ms --trace`로 실행하면 `constraints.steps`에 제약별 읽기·쓰기와 선행 제약 번호가, `constraints.results`에 실제 목표 거리와 남은 거리가 나타난다. 번호는 선언 배열의 0부터 시작하는 인덱스다.

- `twoBone(root, hinge, tip, pole)`은 부모와 자식으로 직접 연결된 세 관절을 지정한다. 마지막 인수는 같은 좌표계에서 팔꿈치를 굽힐 방향이다. 목표 축과 평행하면 그 시각의 원래 팔꿈치 방향을 참고한다. 그래도 평면이 정해지지 않으면 축에 가장 덜 나란한 좌표축을 골라 수직 방향을 구한다. 이전 프레임의 자세는 읽지 않는다.
- 길이가 `a`와 `b`일 때 도달 범위는 `|a − b|`부터 `a + b`까지다. 완전히 폈거나 접었을 때 생기는 반올림 오차는 전체 길이의 `8 × Number.EPSILON`까지 허용한다. 한 마디의 길이가 0이면 `animation.zeroLength`로 거부한다.
- `reach(arm, 'Handle')`은 범위를 벗어나면 `animation.unreachable`과 목표 참조의 위치, 거리와 한계를 반환한다. `'clamp'`를 쓰면 가장 가까운 지점까지 팔을 옮기고 `clamped`와 남은 거리 `residual`을 기록한다. 각 관절에 딸린 물체도 회전한다. 손목 각도는 아래팔 회전을 따른다.
- `constrain`으로 결과를 다시 합성할 수 있다. 앞선 조각의 오류를 전달하려면 `constrainResult`를 쓴다. 한 손에 붙은 물건을 다른 손이 잡을 때는 물건을 먼저 움직인다. 서로의 결과에 의존하면 `animation.constraintCycle`, 같은 관절을 두 제약이 상충하게 돌리면 `animation.constraintConflict`가 된다.
- `plan.rest`와 새 버퍼는 모든 입력이 0인 기준 자세다. `read`, `readInto`, `trace`는 해당 시각의 동작을 계산한 뒤 제약을 적용한다. 뒤쪽 제약이 실패해도 `readInto`에 전달한 기존 자세를 유지한다.

### 손목과 목표 사이의 거리 확인하기

Studio에서 `grab.rig.json`을 열어 0.25초를 검사하면 손목과 목표가 겹쳐 `도달`이 보인다. 0.75초로 옮기면 두 점이 갈라지고 주황색 점선이 남은 거리를 표시한다. `Wrist → Handle` 행을 누르면 손목 좌표가 나타나며 왼쪽 편집기에서 제약의 목표 이름 `Handle`이 선택된다. 손잡이의 관절 선언을 찾아가려면 [정의로 이동](../tools/language-server.ko.md#제약에-쓸-관절-찾기)을 사용한다.

`reviewer().preview`에 `traceConstraints: true`를 전달하면 제약이 있는 자세의 `posture.constraints`에서 계산 순서대로 결과를 얻는다. `result.index`와 `after`는 원래 선언 순서의 번호이며 `source`는 목표가 작성된 위치다. 옵션을 생략하면 자세와 관절 위치만 반환한다. 범위를 벗어난 목표를 거부하도록 선언한 경우 `validate`로 구조를 먼저 확인하고 `preview`에 실제 시각을 전달해 도달 여부를 확인할 수 있다.

## 경사진 지면에서 발바닥 맞추기

`projectOn`은 목표 관절의 X와 Z에 해당하는 [지면](../world/field.ko.md#지면-높이와-기울기를-함께-읽기)을 읽는다. 발목이 발바닥보다 9 cm 위에 있다면 표본 위치에서 법선 방향으로 9 cm 이동한 곳이 발목의 목표다. `alignToNormal`은 선택한 로컬 축이 지면 법선과 일치하도록 발목과 발끝을 함께 돌린다. 이동 채널에 발을 드는 높이를 더할 수도 있다.

```js
import assert from 'node:assert/strict'
import {
  clip, channel, track, keyframe, skeleton, joint, offset, slide, drive, rig, constrain,
  reach, twoBone, projectOn, alignToNormal, footIK, compileRig,
} from 'everlight-engine/animation'
import { space, lattice, axis, scalarField, surface } from 'everlight-engine/field'
import { quantity } from 'everlight-engine/units'
import { seconds } from 'everlight-engine/composition'

const m = value => quantity('m', value)
const stage = space('Dock', 'm')
const samples = lattice(stage, axis(-1, 1, 2), axis(-1, 1, 2))
const ramp = surface(scalarField(samples, 'm', [0, 0.5, 0, 0.5]), m(0.1))
const leg = skeleton(stage,
  joint('Hip', null, offset('m', 0, 1.45, 0)),
  joint('Knee', 'Hip', offset('m', 0, -0.8, 0)),
  joint('Ankle', 'Knee', offset('m', 0, -0.8, 0)),
  joint('Sole', 'Ankle', offset('m', 0, -0.09, 0)),
  joint('Guide', null, slide('x', drive('stride', 'm'))),
)
const step = clip(
  channel('stride', track('m', keyframe(seconds(0), m(-0.34)), keyframe(seconds(1), m(0.34)))),
  channel('lift', track('m', keyframe(seconds(0), m(0.09)),
    keyframe(seconds(0.5), m(0.252)), keyframe(seconds(1), m(0.09)))),
)
const aim = reach(twoBone('Hip', 'Knee', 'Ankle', 'z'), 'Guide')
const goal = projectOn(aim, ramp, drive('lift', 'm'))
const foot = alignToNormal(goal, 'y')
assert.deepEqual(foot, footIK(aim, ramp, drive('lift', 'm')))
const walker = constrain(rig(leg, step), foot)
const plan = compileRig(walker)
const landing = plan.trace(1)
assert.ok(landing.ok)
assert.equal(landing.value.constraints[0].status, 'reached')
const point = landing.value.contacts[0].position
const sole = landing.value.pose.joints.Sole.position
assert.ok(Math.hypot(...point.map((x, i) => x - sole[i])) < 1e-12)
console.log(JSON.stringify(walker, null, 2))
```

표준 출력을 `step.rig.json`으로 저장한다. `everlight-inspect step.rig.json --at=500ms --trace`로 한 걸음의 중간을 확인한다. `contacts`의 항목은 `index`로 원래 제약과 연결된다. `position`은 지면 표본 위치, `normal`은 그 지점의 단위 법선, `clearance`는 발목을 띄울 거리, `goal`은 요청한 발목 위치다. 실제 발목 위치는 `pose.joints.Ankle.position`에 있다.

- `projectOn`까지만 적용하면 기존 두 마디 회전을 따른다. `footIK`의 네 번째 인수로 `'y'` 외의 로컬 축도 지정할 수 있다. 각도·공간·거리 단위가 다르면 먼저 명시적으로 변환한다.
- 위치는 유효한 격자에서 표본으로 구한다. 영역 밖 정책은 지면의 `edge`가 결정한다. 표본을 얻지 못하면 `animation.surface`가 목표 관절을 가리키며 `cause`에 필드의 실패가 남는다. 음수 간격은 `animation.clearance`로 거부한다.
- `reach`의 `'clamp'`는 다리가 닿는 거리만 제한한다. 지면을 실제로 밟았는지는 `status`와 `residual`로 구분한다. 법선에 맞춘 발목을 다른 두 마디 연산의 회전축으로 동시에 쓸 경우 `animation.constraintConflict`가 발생한다.
- 이 연산은 지정한 한 점과 법선을 기준으로 자세를 보정한다. 바위처럼 굴곡이 큰 지형의 발바닥 전체 충돌, 마찰에 의한 미끄러짐 방지, 골반의 동적 균형 조정은 계산하지 않는다.

### 지면 간격에서 원문 찾기

`step.rig.json`을 Studio의 **선언 검사**에서 열고 0.5초로 검사한다. 관절도의 연보라색 점은 지면 표본이다. 짧은 선은 법선과 해당 화면에 투영한 기울기를 나타낸다. 원형 표시는 간격을 더한 목표다. 다리가 닿지 않으면 실제 발목과 목표 사이에 주황색 점선이 나타난다. 기준 관절 `Guide`의 위치는 지면을 읽을 좌표를 정하는 데만 쓴다.

- `Ankle → Guide 지면`을 누르면 원문의 `target`을 선택한다. 그 아래 `지면 0.25 m`, `간격 0.252 m`가 표시된 행을 누르면 `clearance`가 선택된다. 두 이동 모두 관절 자세를 다시 계산하지 않는다.
- `reviewer().preview`에 `traceConstraints: true`를 넣어 같은 내용을 조회할 수 있다. `posture.constraints[i].contact`의 `source`는 간격 원문 위치다. 나머지 값은 `trace.contacts`에 있는 같은 `index`의 값과 같다. 지면을 읽지 않는 제약에서는 `contact`가 생략된다.
