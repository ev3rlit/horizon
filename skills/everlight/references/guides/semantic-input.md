---
id: guides/semantic-input
kind: guide
parent: guides
title: Semantic Input으로 이동과 점프 처리하기
summary: 키보드와 게임패드를 Move와 Jump에 연결하고 게임 루프에서 현재 값과 한 틱 사이의 발동 사건을 구분한다.
keywords: [semantic input, SemanticInput, everlight-engine/input, 시맨틱 입력, 시맨틱 인풋, 의미 입력, 입력, 키 바인딩, 키바인딩, 매핑, 키 매핑, 키 리매핑, 입력 처리, 입력 매핑, 키보드, 마우스, 게임패드, WASD, 점프, 입력 주입, 입력 추적, 리플레이, input, key binding, input mapping, gamepad, input context, remap, input replay]
related: [fundamentals/execution-boundary]
guideRefs: [gameplay/semantic-input#mapping, gameplay/semantic-input#session]
tests: [tests/everlight-skill.test.mjs, tests/semantic-input.test.ts, tests/semantic-device-browser.test.ts, tests/semantic-query.test.ts, tests/semantic-gas.test.ts, tests/semantic-tools.test.ts, tests/semantic-telemetry.test.ts, packages/editor/tests/semantic-input.mjs]
---

**게임이 읽을 동작부터 정한다.** 이동 방향은 매 틱 `session.state('Move')?.value`로 읽는다. 점프는 틱 사이에 눌렀다 놓아도 처리해야 하므로 `advance`가 반환한 `events`에서 `Jump`의 `triggered`를 순서대로 읽는다. 실제로 점프할 수 있는지는 게임이 결정한다.

## 장치 없이 한 틱 실행하기

저장소 루트에서 그대로 실행한다. W를 누른 채 스페이스바와 게임패드 South를 차례로 짧게 누르는 예다. `input.define`에 동작과 상황별 매핑을 모으고, `compile`과 `open`은 틱 루프 밖에서 한 번 실행한다.

```sh
node --import tsx --input-type=module <<'JS'
import * as device from 'everlight-engine/device'
import * as input from 'everlight-engine/input'
import * as pattern from 'everlight-engine/pattern'

function take(result) {
  if (!result.ok) throw new Error(result.error.code)
  return result.value
}

const move = input.action('Move', { type: 'vector2', aggregate: 'move' })
const jump = input.action('Jump', { type: 'boolean', aggregate: 'any' })
const forward = device.keyboard(device.Key.W)
const space = device.keyboard(device.Key.Space)
const south = device.gamepad(device.GamepadButton.South)
const character = input.context('Character', {
  mappings: [
    input.bind('forward', forward, move, { transform: { direction: [0, 1] } }),
    input.bind('jumpKey', space, jump, pattern.pressed()),
    input.bind('jumpPad', south, jump, pattern.pressed()),
  ],
})
const controls = input.define({ actions: [move, jump], contexts: [character] })
const plan = take(input.compile(controls))
const session = take(input.open(plan))
try {
  function send(sourceId, sequence, atUs, channel, value) {
    take(session.submit({ sourceId, sourceEpoch: 1, sequence, atUs, channel, value }))
  }
  send('Keys', 1, 0, forward, true)
  send('Keys', 2, 1000, space, true)
  send('Keys', 3, 3000, space, false)
  send('Pad', 1, 5000, south, true)
  send('Pad', 2, 7000, south, false)

  const { events } = take(session.advance(10000))
  const requests = events.filter(e => e.actionId === 'Jump' && e.phase === 'triggered')
  console.log(JSON.stringify({
    move: session.state('Move')?.value,
    jumps: requests.map(e => [e.atUs, e.causes[0].channel]),
    held: session.state('Jump')?.value,
  }))
} finally {
  session.close()
}
JS
```

결과에서 `move`는 `[0,1]`, `jumps`는 `[[1000,"keyboard.Space"],[5000,"gamepad.South"]]`다. 10밀리초 시점에는 두 버튼을 모두 놓아서 `held`가 `false`다. 마지막 값만 읽으면 점프 요청 두 건을 모두 놓친다.

## 브라우저 게임 루프에 연결하기

위의 `session`을 연 직후부터 예제 끝까지를 아래 코드로 교체한다. [장치 어댑터](../../../../tests/semantic-device-browser.test.ts)가 키보드 표본을 보내고, 게임은 매 틱 `readInput()`을 한 번 호출해 게임패드까지 읽는다. 마우스도 받으려면 어댑터 옵션에 `pointer: true`를 추가한다.

```js
const devices = device.browser({
  target: window,
  emit: sample => take(session.submit(sample)),
  disconnect: (id, epoch, atUs) => take(session.disconnect(id, epoch, atUs)),
})

function readInput() {
  const nowUs = Math.floor(performance.now() * 1000)
  devices.poll(nowUs)
  const { events } = take(session.advance(nowUs))
  return { move: session.state('Move')?.value, events }
}
```

`readInput()`이 돌려준 `events`에서 위 예제처럼 점프 요청을 고른다. `pattern.hold({ ms: 200 })` 같은 시간 조건은 새 표본이 없는 틱에도 평가해야 한다. [게임 UI에서 키보드만 연결한 예](../../../../examples/the-proving-ground/controls.ts)처럼 종료할 때는 `devices.close()` 후 `session.close()`를 호출한다.

## 조작과 게임 규칙 확장하기

- **WASD와 스틱**은 위 `forward`처럼 A에 `[-1,0]`, S에 `[0,-1]`, D에 `[1,0]`을 각각 고유한 ID로 연결하고 `device.gamepad('LeftStick')`을 `Move`에 바로 연결한다. `aggregate: 'move'`는 합산한 벡터의 크기를 1로 제한한다. 동적으로 받은 키 이름은 `device.source(device.catalog, 'keyboard', name)`의 성공 여부를 확인한 뒤 쓴다.
- **상황별 매핑**은 [차량 탑승 예](../../../../tests/semantic-query.test.ts)처럼 `input.context`의 `active`에 질의 조건을 주고 `input.gameQueries`로 만든 프로세서의 결과를 세션에 연결한다.
- **능력 발동**은 [GAS 연동 예](../../../../tests/semantic-gas.test.ts)처럼 `gameplay.bindInput(owner, session, { Jump: 'Jump' })`로 동작을 입력 태그에 연결한다. 성공한 연결에서 매번 `advance` 후 `drain()`을 호출하고 응답의 `outcomes`로 승인과 거절을 구분한다.

## 매핑 확인과 문제 진단

[가이드의 JSON](../../../../docs/guides/gameplay/semantic-input.ko.md)을 `input.json`으로 저장한 뒤 아래 명령으로 계획과 발동 사건을 확인한다. 파일을 사용한 주입은 매번 독립된 세션에서 끝난다.

```sh
node --import tsx packages/cli/src/main.ts get input-channel --device keyboard
node --import tsx packages/cli/src/main.ts validate input -f input.json
node --import tsx packages/cli/src/main.ts inspect input-plan -f input.json
node --import tsx packages/cli/src/main.ts inject input keyboard.Space --raw --player p1 --value true -f input.json --json
```

- 채널이나 인자가 맞지 않으면 `get schema semantic-input --json`과 `describe api 'everlight-engine/input#compile,everlight-engine/device#keyboard,everlight-engine/input#open'`으로 공개 계약을 확인한다.
- 직접 보낸 표본이 `input.late`로 거절되면 `atUs`가 마지막 `advance` 시각보다 큰지 확인한다. 수집과 평가에 같은 기준 시각의 정수 마이크로초를 쓴다. 출처와 연결 세대별로 `sequence`를 1부터 증가시킨다.
- 실행 중 키를 바꾸거나 추적·재생하려면 `describe guide 'gameplay/semantic-input#session'`을 연다. 소유자가 연결하고 허용한 로컬 세션에만 `--session`과 `--generation`을 지정한다. 편집은 같은 기준판에서 `preview input` 후 `edit input`으로 적용한다. 추적이 켜져 있으면 `trace input`에서 원시 입력, 선택한 매핑, 발동 시각을 대조한다. 원시 재생은 매핑을 다시 평가하고 의미 재생은 기록한 동작의 사건 순서를 확인한다.
