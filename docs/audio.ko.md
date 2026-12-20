# 게임 신호에 맞춰 음악 전환하기

`everlight-engine/audio`의 [음악 선언](music.schema.json)은 어떤 출력에 어떤 음원을 들려줄지 정한다. [재생 기록](soundtrack.schema.json)에는 선언과 게임이 확정한 출력이 함께 들어간다. 소리를 낼 장치가 없어도 전환 과정과 특정 시각의 게인을 계산할 수 있다.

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
