# 게임 신호에 맞춰 음악 전환하기

`everlight-engine/audio`의 [음악 선언](../../schemas/music.schema.json)은 어떤 출력에 어떤 음원을 들려줄지 정한다. [재생 기록](../../schemas/soundtrack.schema.json)에는 선언과 게임이 확정한 출력이 함께 들어간다. 소리를 낼 장치가 없어도 전환 과정과 특정 시각의 게인을 계산할 수 있다.

## 첫 음원과 전환 규칙

처음에는 일상 음악을 듣는다. 망루가 적을 발견하면 2초에 걸쳐 전투 음악으로, 상황이 끝나면 5초에 걸쳐 일상 음악으로 돌아온다. 항구에서는 경보를 추가하고 일상 복귀만 3초로 단축한다. 아래 표준 출력을 `port.music.json`으로 저장한다.

```js
import { seconds } from 'everlight-engine/composition'
import { music, stem, onOutput, crossfade, replaceRoute } from 'everlight-engine/audio'

const combat = music('Combat',
  stem('ambient'), stem('battle'),
  onOutput('engage', crossfade('battle', seconds(2)), 'Watch'),
  onOutput('clear', crossfade('ambient', seconds(5))),
)
const port = music('Port',
  combat,
  stem('siren'),
  onOutput('alarm', crossfade('siren', seconds(1))),
  replaceRoute(onOutput('clear', crossfade('ambient', seconds(3)))),
)
console.log(JSON.stringify(port, null, 2))
```

- `stem`은 같은 시계로 진행하는 음원 하나다. 편집 후 남은 첫 음원의 게인은 1, 나머지는 0에서 시작한다. 다른 음원으로 넘어가도 각 음원의 재생 위치는 함께 전진한다.
- `onOutput`은 출력 이름으로 한 번만 선언한다. 세 번째 인자로 지정한 엔티티에서 온 출력만 받는다. 생략하면 같은 이름의 모든 발신자를 받는다. 출력의 숫자 값은 볼륨으로 해석하지 않는다.
- `removeRoute('alarm')`으로 경보를 제거하고 `removeStem('siren')`으로 그 음원을 빼도 된다. 같은 종류에서 이름이 충돌하거나 남은 규칙이 빠진 음원을 찾으면 컴파일에 실패한다. 출력과 음원은 같은 이름을 쓸 수 있다. `steps`에서 편집과 원본 위치를, `routes[].target`에서 `stems`의 0부터 시작하는 인덱스를 확인한다.
- `musicResult`와 `soundtrackResult`는 앞선 단계의 성공·실패를 그대로 합성한다. `compileMusicResult`와 `compileSoundtrackResult`는 외부 문서도 검사한다. `music.target`, `music.precision` 등의 오류는 중첩한 선언의 원문 경로를 포함한다.

## 확정된 출력만 재생하기

다음 예제에서는 경보를 취소한 뒤 실제 경보를 발령한다. `onEmit`으로 이미 확정한 출력만 모은다. 게임의 `when`, `atomic`과 `fail`은 그대로 사용한다. 이 예제의 표준 출력을 `watch.soundtrack.json`으로 저장한다.

```js
import assert from 'node:assert/strict'
import {
  atomic, compileGame, emit, entity, event, fail, game, seconds, when,
} from 'everlight-engine/composition'
import { music, stem, onOutput, crossfade, soundtrack, compileSoundtrack } from 'everlight-engine/audio'

const theme = music('Watch',
  stem('ambient'), stem('battle'), stem('siren'),
  onOutput('engage', crossfade('battle', seconds(2))),
  onOutput('alarm', crossfade('siren', seconds(1))),
  onOutput('clear', crossfade('ambient', seconds(5))),
)
const watch = entity('Watch',
  when(event('mistake'), atomic(emit('alarm'), fail('watch.empty'))),
  when(event('spot'), emit('engage')),
  when(event('ring'), emit('alarm')),
  when(event('leave'), emit('clear')),
)
const reports = []
const run = compileGame(game(watch)).create({ onEmit: report => reports.push(report) })
assert.equal(run.trySend('mistake').ok, false)
assert.equal(reports.length, 0)
run.send('spot')
run.advanceTo(1)
run.send('ring')
run.advanceTo(1.5)
run.send('leave')

const take = soundtrack(theme, reports)
const plan = compileSoundtrack(take)
const halfway = plan.read(1.5)
assert.ok(halfway.ok)
const [ambient, battle, siren] = halfway.value.gains
assert.ok(Math.abs(ambient - 0.5) < 1e-12)
assert.ok(Math.abs(battle - 0.5) < 1e-12)
assert.ok(Math.abs(siren - Math.SQRT1_2) < 1e-12)
const edit = plan.branch(1)
assert.ok(edit.ok)
assert.deepEqual(edit.value.read(2).value.gains, [0, 0, 1])
assert.deepEqual(plan.read(6.5).value.gains, [1, 0, 0])
console.log(JSON.stringify(take, null, 2))
```

처음 두 음원이 절반씩 전환된 1초에 경보가 들어온다. 이어서 1.5초에 복귀가 시작된다. 이때 세 음원의 현재 게인에서 출발한다. 시작점과 도착점을 단위 구면에서 일정한 각속도로 잇는다. 전환 중 게인 제곱의 합은 1이다. 같은 음을 겹치거나 반대 위상의 신호를 합치면 실제 출력 레벨은 달라질 수 있다.

동일한 경로의 반복 출력은 진행 중인 전환을 연장하지 않는다. 다른 경로로 같은 대상에 즉시 전환하려면 `seconds(0)`을 쓴다. 같은 틱에서는 출력 배열 순서를 따른다. `branch(time, ...outputs)`는 그 시각까지 기록된 출력을 남기고 이후 출력만 교체한다. 같은 시각의 새 출력은 이전 출력 뒤에 들어간다. 실패한 편집은 원본 재생에 영향을 주지 않는다.

선언에는 최대 32개 음원과 기록당 4,096개 출력을 허용한다. 출력 시각과 전환 길이는 0~86,400초 구간의 정수 마이크로초로 표현해야 한다. `read`에는 초를 넘긴다. 가장 가까운 마이크로초에서 조회하고 음수 시각에는 첫 음원을 돌려준다. 마지막 틱에 시작한 전환은 24시간을 지나도 끝까지 읽을 수 있다.

## 편집한 지점 찾기

```js
import { inspector, readout, valueAt } from 'everlight-engine/inspection'

const monitor = inspector('Listening',
  readout('signals', '출력 기록', valueAt('outputs'), '회'),
  readout('finish', '전환 종료', valueAt('duration'), '초'),
)
console.log(JSON.stringify(monitor, null, 2))
```

위의 표준 출력을 `listening.inspector.json`으로 저장한다.

```sh
everlight-inspect port.music.json
everlight-inspect watch.soundtrack.json --at=1s500ms
everlight-inspect watch.soundtrack.json --inspector=listening.inspector.json
everlight-inspect watch.soundtrack.json --ir
everlight-inspect --schema=music
everlight-inspect --schema=soundtrack
```

`frame.gains`의 순서는 `music.stems`와 같다. `frame.output`은 현재 전환을 일으킨 `outputs` 인덱스다. `soundtrack.transitions`에는 게인의 출발점과 목표, 시각과 길이(마이크로초)가 있다. Inspector에는 출력 3회와 전환 종료 6.5초가 표시된다. 진단은 `error`, 파일의 위치는 `locations`에서 읽는다.

```sh
node --import tsx --test tests/composition-music*.test.ts
npm run test:schemas
npm run test:consumer
```

## 재생 기록을 PCM으로 듣기

`pcm(sampleRate, ...channels)`에는 채널마다 한 개의 `Float32Array`를 전달한다. 소스와 결과 버퍼의 샘플링 주파수, 채널 수, 길이가 같아야 한다. `mixInto`의 첫 인자는 블록 첫 프레임의 절대 번호다. 초를 지정하는 `read`와 단위가 다르다. 각 소스에도 같은 위치에서 시작하는 구간을 준다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { music, stem, onOutput, crossfade, soundtrack, compileSoundtrack, pcm } from 'everlight-engine/audio'

const ridge = music('Ridge',
  stem('air'), stem('river'),
  onOutput('approach', crossfade('river', seconds(2))),
)
const walk = compileSoundtrack(soundtrack(ridge, {
  time: 1, rule: 'Bridge.near', entity: 'Bridge', name: 'approach', value: 1,
}))
const block = v => pcm(48000, new Float32Array(128).fill(v))
const output = block(0)
const mixed = walk.mixInto(96000, { air: block(0.4), river: block(0.2) }, output)
assert.ok(mixed.ok)
assert.equal(mixed.value.frames, 128)
assert.ok(Math.abs(output.channels[0][0] - 0.6 * Math.SQRT1_2) < 1e-7)
```

엔진은 프레임 번호를 기준으로 전환 시점을 계산한다. 44.1 kHz처럼 샘플 간격이 정수 마이크로초로 표현되지 않을 때도 게임 틱 사이의 위치를 유지한다. 블록 크기나 호출 순서를 바꿔도 같은 위치에 같은 입력을 주면 출력이 같다.

입력은 −1부터 1까지의 유한한 값이다. `sampleRate`는 1~1,000,000 Hz 정수, 채널은 1~32개, 블록은 1~65,536프레임이다. 공유 메모리, 분리된 버퍼, 겹치는 출력 채널, 입력과 출력의 메모리 중첩을 거부한다. 여러 음원이 같은 입력 버퍼를 읽을 수는 있다. 음소거 상태의 입력도 검사한다. 검사나 혼합 도중 실패하면 결과 버퍼를 갱신하지 않는다.

| 네 번째 인자 | 혼합 결과가 ±1을 넘을 때 |
| --- | --- |
| `'reject'` (기본) | `audio.overload`에 채널, 블록 내 위치, 절대 프레임과 값을 남긴다. |
| `'clip'` | ±1로 자른다. `clipped`에서 실제로 잘린 샘플 수를 읽는다. |
| `'float'` | 범위를 넘긴 값을 유지한다. [레벨 계측기](../language/domains.ko.md)로 넘기기 전에 범위를 확인한다. |

`peak`는 자르기 전 절댓값의 최댓값이며 `overloads`는 범위를 넘긴 샘플 수다. 음원 디코딩과 반복 구간은 호스트가 결정한다. 아래 검사는 기존 바람과 물소리 녹음을 각각 9초씩 사용한다. [FFmpeg afade](https://ffmpeg.org/ffmpeg-filters.html#afade)의 `qsin` 곡선과 [amix](https://ffmpeg.org/ffmpeg-filters.html#amix)로 별도의 기준 신호를 만들고 두 채널의 샘플과 100 ms 단위 ECS 계측값을 비교한다.

```sh
npm run test:audio:mix
```

FFmpeg가 필요하다. `artifacts/music` 아래에 `foothills.soundtrack.json`, 44.1 kHz 및 48 kHz WAV 파일과 `comparison.json`을 남긴다. `OUT`으로 경로를 바꿀 수 있다.

## 전환을 만든 원문 확인하기

Studio의 **선언 검사**에서 위의 `watch.soundtrack.json`을 열고 검사 시각을 1.5초로 입력한다. `ambient`, `battle`, `siren`의 게인이 각각 0.5, 0.5, 약 0.7071로 보인다. 음원 버튼은 정의로, 전환 규칙은 마지막으로 교체한 대상 이름으로, 전환 시점 옆의 출력 이름은 실제 신호로 이동한다. 앞뒤 화살표는 전환 시작과 실제 종료 지점으로 이동한다. 중간에 다른 신호로 전환을 바꾸면 취소된 종료 시각은 건너뛴다.

같은 원문을 `everlight-engine/review`로 읽을 수 있다. `validate`는 연결과 원문 위치를 돌려준다. `preview`는 지정한 시각의 게인을 추가한다. `music.outputs`는 입력한 출력 수다. 새 게임 출력을 실행하지 않으므로 최상위 `outputs`는 0이다. 게임 마지막 초에 시작한 전환은 다음 날까지 조회할 수 있다.

```js
import assert from 'node:assert/strict'
import { seconds } from 'everlight-engine/composition'
import { music, stem, onOutput, crossfade, soundtrack } from 'everlight-engine/audio'
import { reviewer, musicReviewSchema } from 'everlight-engine/review'

const score = music('Pier', stem('wind'), stem('water'),
  onOutput('dock', crossfade('water', seconds(2))))
const text = JSON.stringify(soundtrack(score, {
  time: 86400, name: 'dock', entity: 'Skiff', rule: 'landing', value: 1,
}))
const file = { name: 'landing.soundtrack.json', format: 'json', text }
const tools = reviewer()
const checked = tools.validate(file)
assert.ok(checked.ok)
assert.equal(checked.music.frame, undefined)
const heard = tools.preview({ ...file, through: 86401 })
assert.ok(heard.ok)
const { frame, transitions } = musicReviewSchema.parse(heard.music)
assert.equal(frame.progress, 0.5)
const { start, end } = transitions[0].source
assert.equal(text.slice(start.offset, end.offset), '"dock"')
```

```sh
everlight validate source -f watch.soundtrack.json --json
everlight preview source -f watch.soundtrack.json --at 1s500ms --json
```

`preview`가 돌려주는 `music.window.previousTick`과 `nextTick`은 현재 시각을 제외하고 양쪽에서 가장 가까운 전환 경계다. 단위는 마이크로초다. 해당 방향에 이동할 시점이 없으면 키를 생략한다. `transitions[].length`는 원래 전환 길이이며, 중단된 전환에서 더는 들리지 않는 종료 시점은 탐색에서 빠진다.

## 오디오 그래프를 조립하기

[오디오 그래프 선언](../../schemas/audioGraph.schema.json)은 녹음 이름, 신호의 이동 경로, 필터와 제어 단위를 담는다. 같은 음원을 여러 곳에서 사용해도 각 재생 위치는 독립적이다. `looping`은 반복하고 `sampleSource`는 한 번 재생한다. 믹서에 사용하는 `mix`는 입력을 선언한 순서대로 더한다.

다음 예제는 바람이 부는 초지에 물소리를 더한다. 초지 그래프에서 최종 출력을 교체하므로 바람 경로는 다시 작성할 필요가 없다. 표준 출력을 `valley.audioGraph.json`으로 저장한다.

```js
import assert from 'node:assert/strict'
import { milliseconds } from 'everlight-engine/time'
import { range, normalized } from 'everlight-engine/units'
import {
  audioGraph, bus, control, lowpass, pan, gain, looping, mix,
  replaceBus, speaker, compileAudioGraph,
} from 'everlight-engine/audio'

const air = bus('air', looping('wind'),
  lowpass(control('high', range('Hz', 100, 11300), milliseconds(210)), -3),
  pan(0),
  gain(control('wind', normalized(), milliseconds(190))),
)
const river = bus('river', looping('water'),
  lowpass(control('cutoff', range('Hz', 100, 9500), milliseconds(250)), -3),
  pan(control('side', range('ratio', -1, 1), milliseconds(120))),
  gain(control('water', normalized(), milliseconds(210))),
)
const master = (...inputs) => speaker('main', mix(inputs), 0.84, milliseconds(600), milliseconds(110))
const meadow = audioGraph('Meadow', air, master('air'))
const valley = audioGraph('Valley', meadow, river, replaceBus(master('air', 'river')))
const plan = compileAudioGraph(valley)
assert.deepEqual(plan.assets, ['wind', 'water'])
assert.deepEqual(plan.output.inputs, [0, 1])
const levels = { wind: 0.4, high: 4000, water: 0.7, cutoff: 2150, side: -0.33 }
assert.deepEqual(plan.sample(levels), { ok: true, value: [4000, 0.4, 2150, -0.33, 0.7] })
console.log(JSON.stringify(valley, null, 2))
```

`speaker`에는 입력, 최종 게인, 시작과 종료에 걸리는 시간을 지정한다. 완성된 그래프에는 출력이 하나 있어야 한다. `bus`의 단계들은 순서대로 적용된다. `lowpass`의 차단 주파수는 Hz, 공진은 dB다. `pan`은 −1에서 1 사이의 비율, `gain`은 0에서 1 사이의 값이다. 한 제어값을 여러 단계에서 쓰면 이름·단위·범위가 같아야 한다. 반응 시간 상수 `tau`는 각 단계에서 따로 정하며 생략하면 0이다.

`plan.controls`가 입력 순서를 정한다. `sample`은 새 목표값을 검증하고 그 순서의 배열을 반환한다. 실제 음량이나 필터의 경과 시간에 따른 반응은 장치에서 적용한다. `audio.range`, `audio.missing`, `audio.unknown`은 잘못됐거나 빠진 제어값의 경로를 포함한다. `compileAudioGraphResult`와 `audioGraphResult`는 실패도 다른 결과와 합성할 수 있다.

`mix`에 자기 자신, 순환을 만드는 입력, 같은 버스 두 개나 다른 최종 출력을 넣을 수 없다. `replaceBus`와 `removeBus`가 모두 끝난 다음 연결을 검사한다. `inspectAudioGraph`에서 `steps`로 편집 순서를, `unused`로 출력에 도달하지 않는 버스를 확인할 수 있다. 미사용 버스의 녹음이나 입력은 실행에 필요 없다. `--input`에는 예제의 `levels`에 해당하는 JSON 또는 YAML을 넘긴다.

```sh
everlight-inspect valley.audioGraph.json
everlight-inspect valley.audioGraph.json --input=levels.yaml
everlight-inspect valley.audioGraph.json --ir
```

## 호스트에서 재생하기

`connectAudio`는 컴파일한 그래프와 호스트가 제공한 `AudioPort`, 디코딩을 마친 녹음 묶음을 연결한다. 브라우저에서는 [Web Audio](https://www.w3.org/TR/webaudio-1.0/)의 `AudioContext`와 `OfflineAudioContext`를 그대로 넘긴다. 코어에는 DOM 의존성이 없다. 다음 예제는 두 채널을 2초간 [오프라인으로 렌더링](https://developer.mozilla.org/en-US/docs/Web/API/OfflineAudioContext/startRendering)한다.

```ts
import { milliseconds } from 'everlight-engine/time'
import { normalized } from 'everlight-engine/units'
import { audioGraph, bus, compileAudioGraph, connectAudio, control,
  gain, looping, mix, speaker } from 'everlight-engine/audio'

export async function previewWind(wind: AudioBuffer) {
  const context = new OfflineAudioContext(2, 96000, 48000)
  const plan = compileAudioGraph(audioGraph('Hillside',
    bus('breeze', looping('wind'), gain(control('level', normalized(), milliseconds(80)))),
    speaker('out', mix('breeze'), 0.8, milliseconds(50), milliseconds(150)),
  ))
  const attached = connectAudio(plan, context, { wind })
  if (!attached.ok) return attached
  const session = attached.value
  try {
    const start = session.start({ level: 0.3 }, 0)
    if (!start.ok) return start
    const gust = session.update({ level: 0.7 }, 1)
    if (!gust.ok) return gust
    const tail = session.fade(1.85)
    if (!tail.ok) return tail
    return { ok: true as const, value: await context.startRendering() }
  } finally {
    const closed = session.close()
    if (!closed.ok) console.warn(closed.error)
  }
}
```

시간 인자 `at`은 장치 시계의 절대 초다. 생략하면 현재 시각을 읽는다. `start`에서 초기값을 적용한 뒤, `update`는 시각이 감소하지 않는 순서로 목표값을 설정한다. `tau`가 양수일 때 [`setTargetAtTime`](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/setTargetAtTime)의 지수 반응을 사용한다. `tau`가 0이거나 `update(input, at, true)`를 호출하면 값이 즉시 바뀐다. [저역 통과 필터의 공진](https://developer.mozilla.org/en-US/docs/Web/API/BiquadFilterNode/Q)은 dB, [스테레오 패닝](https://developer.mozilla.org/en-US/docs/Web/API/StereoPannerNode)은 좌우 위치다. 선언한 차단 주파수의 최댓값이 장치 표본율의 절반을 넘으면 연결 전에 `audio.frequency`로 거절한다.

`fade(at, duration)`은 출력의 감쇠를 예약한다. 제어값을 미리 예약한 녹음도 시작 시각 이후라면 앞당겨 끝낼 수 있다. `duration`을 생략하면 `speaker`의 `release`를 사용한다. `close()`는 즉시 정지하고 연결을 해제한다. 감쇠를 끝까지 들으려면 종료 시각까지 기다리거나 오프라인 렌더링이 끝난 뒤 닫는다. 일회 음원의 마지막 표본 뒤에도 연결은 남는다. `state`는 예약 상태(`ready`, `playing`, `fading`, `closed`)를 뜻한다. 장치 시계가 지나도 자동으로 닫히지 않는다. 컨텍스트와 녹음은 호스트가 소유한다.

제어값이나 시각을 거절하면 방금 요청한 변경은 하나도 예약되지 않는다. 같은 세션에서 잘못된 값을 수정할 수 있다. 장치 자체가 실패하면 `audio.device`에 `cause`, 작업 이름, 이미 시작한 음원 수와 정리 실패 수를 남기고 연결을 닫는다. 명시적 종료 중의 실패는 `audio.cleanup`이다. 두 경우 모두 모든 음원과 노드에 대해 정리를 시도한다. 장치가 이미 낸 소리를 되돌릴 수 없으므로 자동으로 재생을 재시도하지 않는다.

[Player의 초지와 계곡](../../../examples/studio/player/ambience.ts)은 이 API로 같은 바람 경로를 공유한다. `npm --prefix examples/studio run test:audio:device`는 재생과 취소, `npm --prefix examples/studio run test:audio:ambience`는 기존 경로와 모든 표본을 비교한다. `npm run package:desktop` 후 `npm --prefix examples/studio run test:alpine-sound`로 두 월드에서 음원을 지연 로드하고 닫는 동작을 검사할 수 있다.

## 장치 없이 연결과 목표값 확인하기

Studio에서 **선언 검사**로 `valley.audioGraph.json`을 연다. 제어값에는 처음에 각 범위의 중앙값이 표시된다. 슬라이더와 숫자 칸에서 조정한 다음 **제어값 검사**를 누르면 각 처리 단계에 목표값이 표시된다. 원문은 바뀌지 않는다. 같은 제어값을 사용하는 단계는 목표값을 공유하고 각자 선언한 시간 상수로 반응한다. 제어 이름은 첫 선언으로, 각 단계의 값은 그 위치의 표현식이나 제어 이름으로, 최종 출력과 입력은 마지막 교체까지 반영한 원문으로 이동한다.

```sh
everlight validate source -f valley.audioGraph.json --json
everlight preview source -f valley.audioGraph.json --controls levels.yaml --json
```

`levels.yaml`에는 앞 예제의 `wind`, `high`, `water`, `cutoff`, `side`를 최상위 키로 쓴다. 잘못된 목표값의 진단에는 제어 파일 이름과 해당 값의 위치가 붙는다. 그래프 자체의 오류는 그래프 원문에서 찾는다. `--controls`와 리그의 `--measure`는 함께 사용할 수 없다.

```js
import assert from 'node:assert/strict'
import { audioGraph, bus, control, gain, looping, mix, speaker } from 'everlight-engine/audio'
import { normalized } from 'everlight-engine/units'
import { reviewer, audioGraphReviewSchema } from 'everlight-engine/review'

const graph = audioGraph('Beach',
  bus('air', looping('wind'), gain(control('level', normalized()))),
  speaker('out', mix('air')),
)
const text = JSON.stringify(graph)
const file = { name: 'beach.audioGraph.json', format: 'json', text }
const inspect = reviewer()
const checked = inspect.validate(file)
assert.ok(checked.ok)
assert.equal(checked.audioGraph.controls[0].value, undefined)
const preview = inspect.preview({ ...file, controls: { level: 0.4 } })
assert.ok(preview.ok)
const route = audioGraphReviewSchema.parse(preview.audioGraph)
const stage = route.buses[0].stages[0]
assert.equal(route.controls[stage.value.slot].value, 0.4)
const { start, end } = route.output.inputs[0].source
assert.equal(text.slice(start.offset, end.offset), '"air"')
```

`reviewer`는 녹음을 불러오지 않는다. 이 미리보기에 시간 진행은 없으며 `time`과 `outputs`는 0이다. `controls`를 생략하면 목표값은 비어 있다. `controls`를 전달하면 모든 활성 제어 이름과 범위를 검증한다. 음향 장치에서 시간이 지나면서 도달할 실제 값은 재생하거나 오프라인으로 렌더링해 확인한다.
