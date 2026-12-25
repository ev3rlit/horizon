# 충격의 순간부터 입자를 재생하기

`everlight-engine/vfx`로 충격 효과를 조립한다. [효과 선언](../../schemas/vfx.schema.json)에 무엇을 방출할지 기록하고, [발생 기록](../../schemas/emission.schema.json)에 공간·위치·법선과 난수 시드를 담는다. 같은 효과를 서로 다른 충격에 여러 번 쓸 수 있다. 판정 결과를 바꾸거나 시간을 전진시키는 연산은 이 선언에 없다.

## 기본 효과에서 필요한 부분 바꾸기

금속 표면에서는 먼지와 섬광을 빼고 불꽃을 여섯 개로 줄인다. 아래 표준 출력을 `metal.vfx.json`으로 저장한다.

```js
import {
  vfx, impactVfx, removeLayer, replaceLayer, sparks,
} from 'everlight-engine/vfx'

const metal = vfx('Metal',
  impactVfx(),
  removeLayer('dust'),
  removeLayer('flash'),
  replaceLayer(sparks('sparks', 6)),
)
console.log(JSON.stringify(metal, null, 2))
```

`impactVfx()`는 `vfx('Impact', parallel(sparks(), dust(), lightFlash(), shockwave(), decal()))`과 같다. `parallel`은 원문 경로를 남기는 그룹이다. 중첩한 그룹과 효과는 같은 이름 공간을 공유한다. 교체한 층은 기존 그리기 순서를 유지한다. 제거한 뒤 같은 ID를 다시 추가하면 맨 끝으로 간다. 모든 층을 제거해도 유효하며 이 경우 수명과 필요한 입자 슬롯 수는 0이다.

충격이 갑판 위에서 발생했다고 하자. 아래 출력을 `hit.emission.json`으로 저장한다.

```js
import { emission, space } from 'everlight-engine/vfx'

const hit = emission(space('Deck', 'm'), [2, 0.03, -1], [0, 1, 0], 1234)
console.log(JSON.stringify(hit, null, 2))
```

```sh
everlight-inspect metal.vfx.json
everlight-inspect metal.vfx.json --emission=hit.emission.json --at=100ms
everlight-inspect metal.vfx.json --ir
everlight-inspect --schema=vfx
everlight-inspect --schema=emission
```

첫 명령은 실행 순서 `order`, 편집 이력 `steps`, 층별 시작·종료 시각과 슬롯 `layers`, 총 슬롯 `capacity`를 출력한다. 100 ms에는 불꽃 여섯 개와 충격파·자국 한 개씩이 남아 있다. 입자의 위치와 속도는 `frame.layers[].points`에서 확인한다. `--at`은 발생 후 경과 시간이다. 생략하면 0초다. 원본이나 발생 기록에 오류가 있으면 `error`와 해당 파일의 `locations`를 함께 읽는다.

## 방출 속도와 수명 직접 만들기

갑판에서 물방울이 수직으로 튄 뒤 10 ms 후에 작은 파문이 번지게 한다. 의존하는 층을 먼저 써도 된다. 아래 예제에서 `read`에 넘기는 값은 초 단위다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { track, keyframe } from 'everlight-engine/animation'
import { quantity } from 'everlight-engine/units'
import {
  after, delay, appearance, particles, spray, shockwave, vfx,
  compileVfxResult, emission, space,
} from 'everlight-engine/vfx'

const size = track('m',
  keyframe(seconds(0), quantity('m', 0.03)),
  keyframe(seconds(0.25), quantity('m', 0.08)),
)
const fade = track('normalized',
  keyframe(seconds(0), quantity('normalized', 1)),
  keyframe(seconds(0.5), quantity('normalized', 0)),
)
const water = particles('water',
  spray(3, quantity('m/s', 3), quantity('deg', 0), quantity('m/s2', -9.81)),
  appearance('disc', '#ddeeff', size, fade),
)
const wave = after('water', delay(seconds(0.01), shockwave('ripple')))
const plan = compileVfxResult(vfx('Spray', wave, water))
assert.ok(plan.ok)
const run = plan.value.spawn(emission(space('Deck', 'm'), [2, 0.03, -1], [0, 1, 0], 1234))
assert.ok(run.ok)
const late = run.value.read(0.51)
assert.ok(late.ok)
assert.equal(late.value.layers[0].id, 'ripple')
const early = run.value.read(0.25)
assert.ok(early.ok)
const y = 0.03 + 3 * 0.25 - 4.905 * 0.25 ** 2
assert.ok(Math.abs(early.value.layers[0].points[0].position[1] - y) < 1e-15)
const out = plan.value.createBuffer()
assert.ok(run.value.readInto(out, 0.25).ok)
assert.deepEqual([...out.ages], [-1, 0.25])
```

- `spray`는 입자 수, 초속(`quantity` 또는 `range('m/s', min, max)`), 법선부터 잰 원뿔 반각(0~180도 또는 대응하는 라디안), 위쪽 Y축의 가속도를 받는다. `stationary()`는 위치가 고정된 한 점을 만든다. 형상은 `disc`, `streak`, `cloud`, `glow`, `ring`, `mark` 중 하나다. 색은 `#RRGGBB`로 기록한다. 빛을 비추거나 표면에 투영하는 방법은 화면을 그리는 쪽에서 정한다.
- `appearance`의 두 [곡선](animation.ko.md)은 한 번만 재생한다. 반경은 음수가 될 수 없고 불투명도는 0~1이다. 더 긴 곡선의 끝에서 층이 사라진다. 짧은 곡선은 마지막 값을 유지한다.
- `after`를 겹치면 지정한 모든 층이 끝날 때까지 기다린다. `delay`들을 더한 만큼 더 기다린다. 시작은 포함하고 끝은 제외한다. 정수 마이크로초로 표현할 수 있는 키와 대기만 허용하며, 전체 종료 시각은 86,400초 이내다. 편집 후 사라진 의존성은 `vfx.dependency`, 순환은 `vfx.cycle`로 거부한다.
- 발생 기록은 미터 단위, XYZ 순서다. 법선은 길이 0을 거부하고 정규화한다. 부호 없는 32비트 시드와 층 ID로 난수열을 정한다. 원뿔의 입체각과 속력 구간에 균일하게 표본을 배치한다. 다른 층의 순서나 개수는 이 표본을 바꾸지 않는다. 다른 장치에서 초월함수의 마지막 비트까지 같다는 보장은 없다.
- `read`는 불변 프레임을 돌려준다. 발생 전이나 수명이 끝난 시각에는 빈 배열을 돌려준다. `readInto`는 같은 계획의 발생 기록끼리 버퍼를 재사용할 수 있다. `positions`와 `velocities`는 슬롯당 XYZ 세 칸씩, `ages`·`radii`·`opacities`는 층마다 한 칸씩이다. 비활성 층은 나이 -1, 나머지 열 0이다. 계획당 16,384점까지 허용한다. 잘못된 버퍼, 시각 또는 수치 범위 오류가 생기면 이전 출력이 보존된다.

## 팀 전용 검사 항목

계획에서 이름과 슬롯 수만 뽑는다. 아래 출력을 `parts.inspector.json`으로 저장하고 `everlight-inspect metal.vfx.json --inspector=parts.inspector.json`을 실행하면 `Metal · 8개`가 표시된다.

```js
import { inspector, readout, valueAt } from 'everlight-engine/inspection'
console.log(JSON.stringify(inspector('Budget',
  readout('count', '입자 슬롯', valueAt('id'), ' · ', valueAt('capacity'), '개'),
)))
```

## 여러 충격을 같은 기록에서 탐색하기

`vfxSequence`는 하나의 조립된 효과와 시각순 발생 기록을 묶는다. `burstAt`의 시각은 게임 시작부터의 시간이다. 기록의 마지막에 도착한 뒤에도 입자가 사라질 때까지 살펴볼 수 있다. 아래 출력을 `ricochet.vfxSequence.json`으로 저장한다.

```js
import { seconds } from 'everlight-engine/composition'
import { vfx, sparks, emission, space, burstAt, vfxSequence } from 'everlight-engine/vfx'

const brass = vfx('Brass', sparks('hot', 12))
const wall = space('Wall', 'm')
const first = burstAt(seconds(0.25), emission(wall, [0, 2, 7], [0, 0, -1], 41))
const next = burstAt(seconds(0.4), emission(wall, [1, 2, 6], [-1, 0, 0], 42))
console.log(JSON.stringify(vfxSequence(vfxSequence(brass, first), next), null, 2))
```

```sh
everlight-inspect ricochet.vfxSequence.json
everlight-inspect ricochet.vfxSequence.json --at=500ms
```

500 ms에 `frames`는 두 건이다. 첫 입자들은 250 ms, 다음 입자들은 100 ms 움직였다. `index`는 선언 순서이고 `at`은 발생 시각이다. `sequence.peak`는 동시에 필요한 최대 슬롯 수 24를 나타낸다. 시각이 같으면 기록 순서대로 그린다. 전체 발생 횟수는 4,096건, 동시에 유지할 슬롯은 16,384개까지다. 지연 중에도 해당 발생의 자리를 예약하며 같은 틱에 앞선 효과가 끝나면 그 자리를 즉시 쓸 수 있다.

## 충돌 판정과 연결하기

[도메인 명령](../language/domains.ko.md)의 성공 결과에서 접촉 대상과 일치하는 출력만 고른다. `onContact`는 입력 순서대로 첫 시드부터 하나씩 증가시키고 32비트 경계에서 0으로 돌아간다. 명령 사이의 시드는 호출자가 정한다.

```js
import assert from 'node:assert/strict'
import { entity, when, event, emit } from 'everlight-engine/composition'
import { compileDomain, domain, sphere, sweep } from 'everlight-engine/domains'
import {
  impactVfx, space, onContact, vfxSequence, compileVfxSequence,
} from 'everlight-engine/vfx'

const target = entity('Plate', when(event('hit'), emit('spark', 1)))
const range = compileDomain(domain(target, sphere('Plate', [0, 0, 8], 1),
  sweep('fire', 'hit', { from: [0, 0, 0], to: [0, 0, 12], radius: 0.2, layer: 'default' }),
))
const { run, act } = range.create()
const view = compileVfxSequence(vfxSequence(impactVfx()))
const record = onContact('spark', space('Range', 'm'), 41)
run.advanceTo(0.3)
const hit = act('fire')
assert.ok(hit.ok)
const cut = view.branch(run.time, record(hit.value))
assert.ok(cut.ok)
assert.deepEqual(cut.value.ir.bursts[0].input.position, [0, 0, 7])
assert.equal(cut.value.ir.bursts[0].at, 0.3)
const restored = compileVfxSequence(JSON.parse(JSON.stringify(cut.value.ir)))
assert.deepEqual(restored.read(0.45), cut.value.read(0.45))
run.dispose()
```

`read(t)`는 기록을 편집하지 않고 해당 시각에 보이는 층만 반환한다. `branch(t, ...추가분)`는 t까지의 발생을 모두 유지하고 이후 기록을 추가분으로 교체한 새 계획을 반환한다. 추가분을 비우면 t 뒤의 기록을 지운다. 현재 시각보다 이른 추가분, 시간 순서가 뒤집힌 기록, 동시 슬롯 초과는 각각 `vfx.past`, `vfx.order`, `vfx.overlap`으로 구별한다. 실패해도 원래 계획을 그대로 쓸 수 있다. `npm run bench:vfx`로 편집 비용과 입자 좌표를 객체·버퍼로 읽는 비용을 따로 측정할 수 있다.

## 발생 위치를 정하기 전 수명과 크기 확인하기

`compileVfx(effect).sample(time)`은 방출 후 경과 시간을 초로 받는다. 활성 구간은 시작을 포함하고 끝을 제외한다. `age`는 해당 층이 시작한 뒤 지난 시간이며 `radius`는 미터, `opacity`는 0부터 1까지다. 이 값과 입자 수는 난수 시드·공간·운동 방향이 없어도 정해진다. 좌표와 속도는 `spawn` 이후에 계산한다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { after, compileVfx, delay, lightFlash, sparks, vfx } from 'everlight-engine/vfx'
import { reviewer, vfxReviewSchema } from 'everlight-engine/review'

const effect = vfx('Pier',
  delay(seconds(0.01), after('flash', sparks('spray', 3))),
  lightFlash(),
)
const plan = compileVfx(effect)
const gap = plan.sample(0.09)
assert.ok(gap.ok)
assert.deepEqual(gap.value.layers, [])
const report = reviewer().preview({
  format: 'json', text: JSON.stringify(effect), name: 'pier.json', through: 0.1,
})
assert.ok(report.ok)
const view = vfxReviewSchema.parse(report.vfx)
assert.deepEqual(view.order, ['flash', 'spray'])
assert.equal(view.layers[0].id, 'spray')
assert.equal(view.frame.particles, 3)
assert.deepEqual(view.window, { previousTick: 90000, nextTick: 450000 })
```

```sh
everlight-inspect metal.vfx.json --profile --at=100ms
everlight preview source -f ricochet.vfxSequence.json --at 500ms --json
```

`--profile`과 `--emission`은 따로 사용한다. `validate`는 층과 원문을 연결하고, `preview`는 선택 시각의 활성 층과 인접한 변화 시점(마이크로초)을 더한다. 기록의 `frame.active[].burst`는 0부터 세는 방출 인덱스다. 같은 시각의 방출도 각각 표시한다. `capacity`는 한 번 방출할 때의 슬롯 수이고 `peak`는 겹친 방출이 동시에 예약하는 최대 슬롯 수다. 두 값 모두 현재 활성 입자 수와 다를 수 있다.

Studio **선언 검사**의 층 정렬에서 그리기 순서와 실행 순서를 바꿀 수 있다. 가로 막대는 한 번 방출한 뒤의 상대 구간을 나타낸다. 층 이름은 실제 적용한 정의로, 방출 이름은 해당 시각의 원문으로 이동한다. 앞뒤 화살표는 기록 전체에서 이웃한 시작·종료 시각을 찾는다.
