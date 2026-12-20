# 게임의 서로 다른 신호 연결하기

음악이 커질수록 중력이 강해지는 규칙을 선언해 보자. 음악의 진폭과 플레이어의 긴장도는 0~1로 정규화한 수치다. 물리는 매초 60번 중력 가속도를 읽는다. `gravityFrom`에 어느 신호를 넣어도 같은 식을 쓸 수 있다.

아래 예제의 오디오와 행동 입력은 ECS에 저장한 최근 값이다. 첫 번째 예제의 표준 출력을 `gravity.signals.yaml`에 저장하면 검사기에서도 실행할 수 있다.

```js
import assert from 'node:assert/strict'
import { game, entity, component, ref, frequency, when, emit } from 'everlight-engine/composition'
import { normalized, range, accelerationRange } from 'everlight-engine/units'
import { signal, inlet, cadence, atTick, remap, bind, signals, compileSignalsResult } from 'everlight-engine/signals'
import { declarationWriter } from 'everlight-engine/authoring'

const physics = cadence('physics', frequency(60))
const audioAmplitude = () => signal(ref('Audio', 'level'), normalized(), 'audio')
const playerTension = () => signal(ref('Player', 'tension'), normalized(), 'behavior')
const gravityMagnitude = () => inlet(ref('Body', 'gravity'), accelerationRange(0, 20), physics)
const atPhysicsTick = input => atTick(physics, input)
const gravityFrom = intensity =>
  remap(atPhysicsTick(intensity), range(0, 1), accelerationRange(2, 20))

const scene = game(
  entity('Audio', component('level', 0.5)),
  entity('Player', component('tension', 0.75)),
  entity('Body', component('gravity', 2),
    when(physics.trigger, emit('sample', ref('gravity')))),
)
const link = input => signals('Link', scene, bind(gravityMagnitude(), gravityFrom(input)))

for (const [input, expected] of [[audioAmplitude(), 11], [playerTension(), 15.5]]) {
  const compiled = compileSignalsResult(link(input))
  assert.ok(compiled.ok)
  const samples = []
  const run = compiled.value.game.create({ onEmit: row => samples.push(row.value) })
  run.advanceTo(1)
  assert.deepEqual(samples, Array(60).fill(expected))
  run.dispose()
}

const file = declarationWriter('yaml')(link(audioAmplitude()))
assert.ok(file.ok)
console.log(file.value)
```

`signal`은 읽을 컴포넌트, 값의 범위와 단위, 시간 기준, 좌표계를 받는다. `inlet`은 쓸 컴포넌트의 같은 정보를 받는다. 양쪽 모두 소유자를 넣은 `ref('Body', 'gravity')`가 필요하다. 이름만 있는 시간 기준은 외부에서 갱신하는 저장값을 나타낸다. `atTick`으로 그 값을 읽을 주기를 지정한다. 주기가 같은 신호와 입력은 바로 연결할 수 있다.

TypeScript에서는 `Signal<Normalized>`로 서로 다른 출처를 받는 함수를 선언할 수 있다. `gravityFrom`의 반환 타입을 추론하게 두면 `Signal<'m/s2', typeof physics, 'scalar'>`에 단위, 주기 이름, 좌표계가 함께 남는다. 파일에는 입력과 변환만 기록한다. 컴파일러가 결과를 다시 계산한다.

## 기능이 공개한 입출력 지키기

`expose`는 신호를 내보내는 쪽과 받아들이는 쪽의 조건을 해당 ECS 컴포넌트에 기록한다. `audioMeter`와 `verticalBody`는 각각 진폭 출력과 중력 입력을 이미 공개한다. 직접 만든 기능도 같은 방식으로 사용할 수 있다.

```js
import assert from 'node:assert/strict'
import { component, entity, frequency, game, ref, attach, detach, despawn, event, when, emit } from 'everlight-engine/composition'
import { normalized, accelerationRange } from 'everlight-engine/units'
import { signal, inlet, cadence, expose, exposeResult, requiresPortsResult, remap, bind, signals, compileSignalsResult } from 'everlight-engine/signals'

const physics = cadence('physics', frequency(60))
const tension = signal(ref('Pilot', 'tension'), normalized(), physics)
const gravity = inlet(ref('Suit', 'gravity'), accelerationRange(0, 20), physics)
const pilot = expose(entity('Pilot', component('tension', 0.5)), tension)
const suit = exposeResult(entity('Suit', component('gravity', 2)), gravity)
if (!suit.ok) assert.fail(JSON.stringify(suit.error))
const scene = game(pilot, suit.value)
const connect = (input, output) =>
  compileSignalsResult(signals('Link', scene, bind(input, output)))

const correct = connect(gravity, remap(tension, normalized(), accelerationRange(2, 20)))
assert.ok(correct.ok)
const run = correct.value.game.create()
run.advanceTo(1)
assert.equal(run.read(ref('Suit', 'gravity')), 11)
const replace = [detach('Suit', 'gravity'), attach('Suit', component('gravity', 1))]
const before = run.snapshot()
const changed = run.edit(replace)
assert.equal(changed.ok, false)
assert.equal(changed.error.code, 'signal.unpublished')
assert.deepEqual(changed.error.path, ['changes', 1, 'component', 'port'])
assert.deepEqual(run.snapshot(), before)
assert.ok(run.edit(despawn('Link'), replace).ok)
run.dispose()

const reading = requiresPortsResult(when(event('inspect'), emit('stress', ref('Pilot', 'tension'))), tension)
assert.ok(reading.ok)
assert.equal(reading.value.ports[0].direction, 'output')

const incorrect = connect(inlet(ref('Suit', 'gravity'), normalized(), physics), tension)
assert.equal(incorrect.ok, false)
assert.equal(incorrect.error.code, 'unit.mismatch')
assert.deepEqual(incorrect.error.path, ['bindings', 0, 'target', 'range', 'unit'])
```

입출력 조건에는 방향, 단위와 범위, 좌표계, 시계가 포함된다. `signal`은 출력, `inlet`은 입력을 공개한다. 같은 칸에 양쪽을 공개하면 중간값을 저장하고 다음 규칙에서 읽을 수 있다. 파생 값에는 출력만 허용한다. 변환한 신호를 다시 공개하려면 저장할 칸에 연결하고 그 칸의 출력을 공개한다. `exposeResult`는 잘못된 주소나 충돌을 오류 데이터로 돌려준다.

이 조건은 신호 연결을 검사한다. 내부 게임 규칙에서 직접 값을 다루는 권한과 수치 제한은 그대로다. `bounds`가 있으면 포트 범위가 그 안에 들어가야 한다. 출력이 범위를 벗어난 상태에서 신호를 읽으면 해당 연결 묶음의 쓰기가 거부된다. 입출력 조건을 별도로 공개하지 않은 기존 칸은 처음 연결할 때 제시한 조건을 사용한다.

### 연결 규칙과 부품을 교체할 때

`compileSignals`는 사용한 공개 포트의 조건을 규칙의 `ports`에 기록한다. 배포한 게임과 저장 파일을 다시 열 때도 이 조건을 확인한다. 같은 이름의 부품을 갈아 끼우면 연결 규칙은 새 부품이 기존 조건을 지키는지 확인한 뒤 실행된다. 하나라도 맞지 않으면 구조 편집 전체가 실패하고 기존 타이머, 구독과 값이 유지된다. 연결을 없애고 부품을 바꾸려면 한 번의 `edit`에서 처리한다.

직접 만든 규칙에도 `requiresPorts(rule, ...ports)` 또는 `requiresPortsResult`로 필요한 포트를 선언할 수 있다. 출력은 규칙이 읽는 칸, 입력은 규칙이 쓰는 칸이어야 한다. 읽거나 쓰지 않는 포트를 요구하면 `signal.unused`가 발생한다. 같은 방향과 주소의 요구 사항은 한 번만 기록한다. 한 규칙은 최대 64개를 사용한다. 단위 변환이나 시각 정렬이 필요한 경우 `bind`와 변환 함수를 사용한다.

## 값을 변환하는 방법

| 함수 | 의미 |
| --- | --- |
| `atTick(physics, input)` | 물리 틱에 가장 최근까지 저장된 값 읽기 |
| `convert(input, 'm')` | 길이를 미터로 환산하기 |
| `convert(input, 'K')` | 섭씨 측정값과 도달 가능한 구간의 양 끝에 273.15를 더해 켈빈으로 환산하기 |
| `reframe(input, 'up', 'down', quantity('m', 5), -1)` | 위쪽이 양인 축에서 아래쪽이 양인 축으로 `5 m − 입력` 적용 |
| `remap(input, range(0, 1), accelerationRange(2, 20))` | 정규화한 값 0~1을 가속도 2~20 m/s²로 선형 변환 |

`reframe`은 1차원에서 원점과 축 방향을 바꾼다. 기본 좌표계는 `scalar`이다. 오프셋의 단위는 원래 신호와 일치해야 한다. [온도 측정값](units.ko.md#기온과-온도차)은 축을 반전하거나 이동할 수 없으며 눈금은 `convert`로 바꾼다. 다음 예제에서는 바닥을 기준으로 측정한 높이 200 cm를 수면 기준 깊이 3 m로 읽는다.

```js
import assert from 'node:assert/strict'
import { game, entity, component, ref, frequency } from 'everlight-engine/composition'
import { range, quantity } from 'everlight-engine/units'
import { signal, inlet, atTick, cadence, convert, reframe, bind, signals, compileSignals } from 'everlight-engine/signals'

const tick = cadence('sonar', frequency(4))
const height = signal(ref('Probe', 'height'), range('cm', 0, 500), 'sensor', 'up')
const depth = inlet(ref('Display', 'depth'), range('m', 0, 5), tick, 'down')
const reading = reframe(convert(atTick(tick, height), 'm'), 'up', 'down', quantity('m', 5), -1)
const deck = game(entity('Probe', component('height', 200)), entity('Display', component('depth', 0)))
const run = compileSignals(signals('Link', deck, bind(depth, reading))).game.create()
run.advanceTo(0.25)
assert.equal(run.read(ref('Display', 'depth')), 3)
run.dispose()
```

## 실행과 오류

- `signals(existing, ...more)`로 연결을 덧붙인다. `signalsResult('Link', gameResult(...), ...bindings)`는 조립 중 발생한 오류를 유지한다. `compileSignalsResult`는 선언, 연결과 실행 계획을 검사한다. `plan.ir`은 원본 선언, `plan.game.ir`은 독립적으로 실행·저장할 수 있는 게임이다.
- `plan.links`에 원본 연결 번호, 생성된 규칙 이름, 읽고 쓰는 컴포넌트와 실제 도달 범위가 있다. 선형 변환은 구간의 두 끝을 계산한다. 입력 범위가 변환의 정의역을 벗어나거나 결과가 수신 범위를 넘어가면 `signal.range`로 거부한다. 수신 범위가 컴포넌트의 제한보다 넓으면 `signal.bounds`이다.
- 단위는 [단위 연산](units.ko.md)을 따른다. `unit.mismatch`, `signal.space`, `signal.clock`은 빠뜨린 변환을 확인할 위치를 제공한다. 같은 주기 이름의 횟수와 구간도 일치해야 한다. 동일 컴포넌트를 여러 곳에 선언하면 범위·좌표계·시간 기준을 공유한다. 한 신호 선언에서 같은 대상을 두 번 쓰면 `signal.writer`로 거부한다. 게임의 일반 규칙이나 기간 효과가 해당 값을 바꿀 수 있으므로 읽을 때도 검사한다.
- 주기마다 하나의 규칙을 만든다. 첫 틱은 첫 번째 간격이 지난 시점이다. 한 규칙은 모두 쓰기 전 상태를 읽는다. 하나라도 입력 범위를 벗어나면 `signal.outOfRange`로 그 규칙의 모든 쓰기를 거부한다. 이미 소비한 틱은 재시도하지 않는다. 다음 틱에 올바른 값으로 복구할 수 있다. 오류의 실행 경로를 `plan.sourcePath(error.path)` 또는 `source.diagnoseWith(plan.sourcePath)(error)`로 원본에 대응시킨다.
- 여러 주기가 겹치면 최초 연결 순으로 실행한다. 각 주기가 적용한 값은 다음 주기에서 읽을 수 있다. 그 뒤 기존 게임의 같은 시각 타이머와 녹화 입력이 순서대로 실행된다. 한 변환열에는 `atTick`을 한 번만 넣는다. 여러 단계에서 다른 주기로 값을 유지해야 한다면 중간 컴포넌트에 연결해 다시 읽는다.
- 연결 1개당 변환 16개, 주기 1개당 연결 32개, 선언당 주기 128개가 한도다. 게임의 전체 선언 크기 제한도 적용된다. 연결 그룹은 원본 게임에 없는 이름의 엔티티 1개를 사용한다. 직접 컴포넌트가 없어 기존 시스템 쿼리에 참여하지 않는다.

## 검사기

```sh
everlight-inspect gravity.signals.yaml --at=1s --trace
everlight-inspect gravity.signals.yaml --failures --rule=Link#physics
everlight-inspect gravity.signals.yaml --ir > gravity.game.json
everlight-inspect gravity.game.json --at=1s --verify
```

`--schema=signals`는 [구조 스키마](signals.schema.json)를 출력한다. `--ir`로 내보낸 게임은 `math.remap`을 포함한 [기본 연산](algebra.ko.md)만으로 같은 동작을 재현한다. `--replay`와 `--snapshot`도 일반 게임과 동일하게 쓸 수 있다.
