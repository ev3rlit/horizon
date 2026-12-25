# 화면 노드와 React TSX

이 문서는 현재 엔진 UI의 사용법을 설명합니다. 창을 열고 닫는 순서는 [화면 흐름 선언](#화면-흐름을-선언하기)을, 이후 계획은 [게임 UI 피처 설계](../../features/ui/README.md)를 참고하세요.

`everlight-engine/ui`는 게임 엔진의 메모리 화면입니다. 헤드리스에서도 배치·값 참조·버튼 탐색과 명령을 검사할 수 있습니다. TSX 연결부는 저장소의 [별도 어댑터](../../../packages/game-ui/src/react.tsx)에 있습니다. 엔진 코어를 설치할 때 React를 가져오지 않습니다.

```tsx
import { useState } from 'react'
import { Screen, frameValue } from 'everlight-engine/ui'
import { gameRoot, Panel, Button, Text, Progress } from './packages/game-ui/src/react'

function Weather() {
  const [open, toggle] = useState(false)
  return <Panel id="forecast" anchor="top-right">
    <Button id="details" label="날씨" expanded={open} onPress={() => toggle(v => !v)}>
      <Text value={open ? '날씨 접기' : '날씨 보기'} />
    </Button>
    {open && <Progress id="clouds" label="구름량" value={frameValue('environment.clouds')} />}
  </Panel>
}

const screen = new Screen()
const root = gameRoot(screen)
root.render(<Weather />)
const stop = runtime.subscribeFrame(({ frame }) => screen.present(frame))
screen.press('details')
// 화면이 끝날 때
stop()
root.dispose()
```

`Runtime.subscribeFrame`은 드로우에 성공한 바로 그 프레임을 건넵니다. 추가 구독 시 보이는 프레임이 있으면 즉시 전달합니다. `generation`이 바뀔 때 화면을 교체하고, 실패한 교체 도중에는 기존 화면을 유지합니다. 프레임은 읽기 전용으로 사용합니다. 전달 실패는 두 번째 인수로 받은 오류 처리기에서 `delivery.frame`으로 처리합니다. 게임 동작과 렌더링을 다시 실행하지 않습니다.

`screen.tree`는 JSON으로 저장할 수 있습니다. `screen.commit(data)`은 동일한 UI 스키마를 사용합니다. `onPress`는 해당 마운트에만 유효합니다. 재생 가능한 입력은 `command` 식별자를 선언하고 `new Screen({command})`에서 처리하세요. `stateValue(ref('Visitor', 'hp'))`는 `present(frame, values)`의 성분 값에 연결됩니다. React 상태와 콜백, 캔버스는 저장하지 않습니다.

`react-reconciler`는 [React 공식 안내](https://github.com/facebook/react/blob/main/packages/react-reconciler/README.md)에서 실험적 API로 분류됩니다. 설치한 React와 React DOM은 19.3.1, 렌더러는 0.34.0, 타입은 0.34.1입니다. 변경할 때 `npm run test:ui`로 키 재배열·구독 해제·포커스·오류 경계와 메모리 프레임을 확인하세요. 이 경로는 화면 좌표의 패널과 스택, 버튼, 텍스트, 진행 막대와 벡터 아이콘을 지원합니다. 월드 공간과 DOM·CSS 호환, 포털 및 Suspense는 지원 범위 밖입니다.

## 화면 흐름을 선언하기

어떤 입력이 어떤 창을 여는지, 확인한 결과를 어떤 명령으로 보낼지를 데이터로 선언합니다. 화면을 그리는 방법은 게임이 정합니다. 아래는 도서 대출 창입니다. 완성된 사례는 [Saltwake의 주문과 도움말](../../../examples/saltwake/voyage.ts)입니다.

```ts
import { z } from 'zod'
import {
  command, confirmed, flow, input, layer, linkFlow, on, open, screen, start, submit,
} from 'everlight-engine/ui'

const lending = flow(
  screen('Loan', { layer: 'desk', params: 'Book', result: 'Loan' }),
  input('BookPicked', 'Book'),
  command('lend', 'Loan'),
  on('InspectBook', 'BookPicked', open('Loan')),
  on('LendBook', confirmed('Loan'), submit('lend')),
)
const library = flow(
  layer('hall', { order: 0 }),
  layer('desk', { order: 10, hold: true }),
  screen('Hall', { layer: 'hall' }),
  start('Hall'),
  lending,
)
const run = linkFlow(library, {
  types: {
    Book: z.strictObject({ book: z.int() }),
    Loan: z.strictObject({ book: z.int(), days: z.int().positive() }),
  },
  commands: { lend: (loan: { book: number; days: number }) => loan.days <= 14 },
  onError: console.error,
})
run.send('BookPicked', { book: 2 }, { focus: 'shelf-2' })
run.confirm(run.top().key, { book: 2, days: 7 })
```

- **합성** — `flow`의 결과는 JSON이며 다른 `flow`의 조각으로 다시 쓸 수 있습니다. `replacePart(library, 'rules', 'LendBook')`은 원본을 두고 대출 규칙만 뺀 선언을 만듭니다. 새 조각을 함께 넘기면 같은 자리에서 교체합니다.
- **연결** — `linkFlow`는 없는 이름, 겹치는 레이어 순서, 서로 다른 입력 타입, 빠진 명령을 선언 경로와 함께 거부합니다. 입력값과 결과는 실행할 때 `types`의 스키마로 검사합니다.
- **창** — 화면마다 창은 하나입니다. 같은 입력으로 다시 열면 유지하고, 다른 입력이면 새 `key`를 가진 창으로 교체합니다. `back()`은 맨 위 창 하나를 닫고, 닫을 창이 없으면 `false`를 돌려줍니다.
- **입력과 시간** — `input: 'exclusive'`인 레이어의 창이 열려 있으면 아래 창의 확인과 새 입력을 거부합니다. `hold: true`인 창이 보이는 동안 `read().held`가 참입니다. 게임은 이 값을 보고 틱 진행을 보류합니다.
- **확인** — `confirm(key, result)`은 창을 먼저 닫고 명령을 보냅니다. 같은 `key`로 다시 확인하면 `ui.flow.stale`로 거부합니다. 게임이 명령을 거절하면 `commands`의 `accepted`가 `false`입니다.
- **표시** — `subscribe`에서 `read()`를 그립니다. 그리기가 실패해도 창과 명령은 이미 확정된 상태입니다. `onError`로 원인을 받고 `refresh()`로 화면만 다시 그리세요. `onError`가 없으면 예외가 발생합니다.
- **포커스** — `focus`에는 입력을 보낸 컨트롤의 이름을 넣습니다. 창이 닫히면 `read().focus`에서 돌아갈 컨트롤을 읽습니다. 실제 포커스 이동은 게임이 맡습니다.

게임 상태에 따라 유지되는 화면, 페이지 이동, 플레이어별 범위는 아직 지원하지 않습니다.

## 회전과 상태를 같은 프레임에서 읽기

`Icon`의 `rotation`에 `quantity('deg', 45)`, `quantity('rad', Math.PI / 4)` 또는 각도를 내는 [신호](../language/signals.ko.md#쓰기-없이-신호-읽기)를 넣습니다. 회전 중심은 아이콘의 중앙입니다. 화면에서는 시계 방향이 양수이며 배치와 버튼의 입력 범위는 유지됩니다. 신호가 길이·시간을 내거나 `scalar` 이외의 좌표계를 쓰면 연결할 때 해당 위치로 오류가 돌아옵니다.

다음 코드는 설치한 SDK와 Node.js만 사용합니다. 체력이 실제로 줄어든 뒤 0.1초가 지나면 바늘이 30도 움직입니다.

```js
import assert from 'node:assert/strict'
import source from 'everlight-engine/worlds/01-boreal.json' with { type: 'json' }
import { evaluate, parseWorld } from 'everlight-engine/core'
import { game, entity, compileGame, component, decreased, event, increment, ref, when, seconds } from 'everlight-engine/composition'
import { compilePlayhead, playhead, playWhen, keyframe, track } from 'everlight-engine/animation'
import { animate } from 'everlight-engine/signals'
import { quantity } from 'everlight-engine/units'
import { Screen, stateValue } from 'everlight-engine/ui'

const hp = ref('Tower', 'health')
const tower = entity('Tower', component('health', 100),
  when(event('hit'), increment('health', -25)))
const head = compilePlayhead(playhead('Kick', playWhen(decreased(hp))))
const turn = track('deg',
  keyframe(seconds(0), quantity('deg', 0)),
  keyframe(seconds(0.1), quantity('deg', 30)),
  keyframe(seconds(0.2), quantity('deg', 0)))
const plan = compileGame(game(tower, head.entity))
const screen = new Screen({ game: plan })
const rotation = animate(turn, head.time)
const tree = [{kind:'panel', id:'Status', children:[
  {kind:'icon', id:'needle', path:'M12 2V22', rotation, motion:'decorative'},
  {kind:'text', id:'hp', value:stateValue(hp)}
]}]
assert.ok(screen.tryCommit(JSON.parse(JSON.stringify(tree))).ok)
const run = plan.create()
run.advanceTo(1)
run.send('hit')
run.advanceTo(1.1)
const frame = evaluate(parseWorld(JSON.stringify(source)), run.time)
assert.ok(screen.tryPresent(frame, run).ok)
assert.equal(screen.item('hp').text, '75')
assert.ok(Math.abs(screen.item('needle').radians - Math.PI / 6) < 1e-12)
run.dispose()
screen.clear()
```

- TSX에서도 `<Icon id="needle" path="M12 2V22" rotation={rotation} motion="decorative" />`로 같은 선언을 사용합니다. Canvas는 동작 줄이기를 켜면 장식용 신호의 회전만 0으로 되돌립니다. 방향을 전달하는 나침반 등은 `motion="essential"`을 사용하거나 생략하세요. 고정 각도는 그대로 유지됩니다.
- `screen.tryPresent(frame, run)`은 `read(ref)`가 있는 게임에서 필요한 열을 각각 한 번만 읽습니다. `screen.tryPresent(frame, values)`로 `{'Tower.health': 75, 'Kick.elapsed': 0.1}`처럼 이미 수집한 열을 전달해도 됩니다. 트리를 교체하거나 화면 크기를 조정할 때 게임을 따로 실행하지 않습니다.
- `readUIResult`는 선언 구조를 검사합니다. `screen.tryCommit`은 각도와 공개 포트까지 확인한 뒤 트리를 교체합니다. 값을 읽다 실패하면 이전 프레임을 유지합니다. 그리기 장치가 실패하면 `ui.paint`의 `context.committed`가 `true`이고 새 표시값과 입력은 이미 유효합니다. 장치가 복구되면 `screen.invalidate()`로 화면만 다시 그리세요.

## 실제 Player에서 날씨 확인하기

```sh
npm --prefix examples/studio run build
npm start -- --player --paused --world=01-boreal.json --ui=weather --replay=sunbreak
```

오른쪽 위 날씨 버튼을 누르고 J 키로 프레임 120을 입력하면 5초의 구름량을 볼 수 있습니다. 입력 기록을 빼면 약 44%, 적용하면 약 31%입니다. 192프레임에서는 두 경우 모두 약 34%입니다. Tab으로 버튼을 선택하고 Enter나 Space로 누릅니다. Escape로 초점을 해제하면 기존 카메라와 재생 키를 사용합니다. 키보드와 패드 입력은 같은 명령을 사용합니다. 게임패드 탐색은 메모리에서 검사했고 실제 컨트롤러는 확인하지 않았습니다.

`npm --prefix examples/studio run test:ui:player`는 브라우저에서 입력·되감기·창 크기 변경·실패한 월드 교체와 실제 픽셀 비율을 검사합니다. `npm run package` 후 `ASAR=artifacts/everlight-engine-0.2.0.asar npm --prefix examples/studio run test:ui:player`로 Electron 코드를 검사할 수 있습니다. 기본 Player에서는 `--ui` 옵션을 생략하면 커스텀 렌더러와 React를 불러오지 않습니다.

날씨 검사는 0초와 1초마다 거부되는 원자적 변경 직후 정상 입력이 오는 월드도 엽니다. 기준 구름량 47%에서 매번 12.5%p만 증가합니다. 되감은 뒤에도 59.5%, 72% 순으로 변하는지 표시값과 실제 진행 막대의 픽셀 수를 비교합니다. 화면에서 오류 원인을 읽는 방법은 [월드 재생 진단](../language/algebra.ko.md#거부된-입력이-포함된-월드-재생)에 있습니다.

## 피격을 화면과 소리로 확인하기

```sh
npm --prefix examples/studio run build
npm start -- --player --paused --world=01-boreal.json --ui=impact
```

기존 월드에 [사격 훈련 규칙](../../../works/impact.ts)을 합성합니다. 별도 좌표계의 구형 표적을 사용하며 산악 지형에 대한 사격 판정은 포함하지 않습니다. 방어막을 켠 상태에서 발사하면 `target.shielded`로 거부됩니다. 방어막을 해제하고 두 번 맞히면 50이 됩니다. 세 번째에는 발사기 오류 `emitter.fault`가 발생해 체력과 열이 함께 복원됩니다. 냉각한 뒤 두 번 더 맞히면 훈련을 마칠 수 있습니다. 다시 시작하면 체력, 열, 방어막, 입력 기록과 음원이 초기화됩니다.

체력은 `stateValue`로 표시하고 장면의 노출은 [도메인 합성](../language/domains.ko.md)의 `bind`로 연결합니다. 확정된 피격만 `runtime.subscribeOutput`을 통해 소리와 짧은 화면 효과를 냅니다. 동작 줄이기가 켜져 있으면 순간 효과를 생략합니다. `Text`에 `id`와 `announce="polite"`를 함께 주면 상태 변경을 접근성 트리에도 표시합니다.

체력이 내려가면 `playWhen(decreased(health))`가 피격 시계를 시작합니다. 체력 왼쪽 조준점이 80ms에 42도, 160ms에 −15도를 지나 250ms에 돌아옵니다. 일시 정지 중 첫 명중 후 J로 2·4·6프레임을 차례로 확인하세요. 2프레임으로 되돌려도 소리가 반복되지 않습니다. 진행 중에 발사기가 고장 나면 이전 명중의 시계가 유지됩니다.

`npm --prefix examples/studio run test:ui:impact`는 헤드리스 실행과 실제 클릭 12회의 상태를 비교합니다. 검사 페이지에서 오디오 신호를 별도 스트림으로 받아 레벨을 측정하고, Canvas의 조준점 픽셀로 각도를 측정합니다. 스피커와 운영체제 볼륨은 조작하지 않습니다. 패키징 후 `ASAR=artifacts/everlight-engine-0.2.0.asar npm --prefix examples/studio run test:ui:impact`로 Electron을 검사합니다.

### 충격 표시와 입력 기록

[입자 기록](vfx.ko.md#여러-충격을-같은-기록에서-탐색하기)은 `Range` 공간에서 충돌한 표적이 직접 내보낸 `contact`만 받습니다. 카메라는 원점에서 +Z를 바라보고 세로 화각은 48도입니다. 표적의 중심은 `[0, 0, 8]`, 첫 충돌점은 `[0, 0, 7]`입니다. 불꽃은 순간 속도 방향으로 선을 긋고 원은 접촉면의 법선에 맞춥니다. 배경 지형의 깊이 가림, 광원이나 표면 재질 변경은 포함하지 않습니다.

- `npm start -- --player --paused --world=01-boreal.json --ui=impact --vfx=off`로 열면 섬광과 충격 입자를 끕니다. 브라우저에서는 `&vfx=off`를 사용합니다. 이때도 발사 조건, 노출, 조준점, 효과음은 유지됩니다. 운영체제의 동작 줄이기를 켜면 입자와 순간 섬광, 장식용 조준점 회전까지 생략합니다.
- 한 번 맞힌 뒤 J로 2·4·6·24프레임을 살펴보세요. 원이 커진 뒤 입자와 자국이 사라집니다. 다시 2프레임으로 돌아가면 처음 그린 위치로 복원됩니다. 탐색으로 소리를 새로 내지 않습니다.
- `recordingRevision`이 바뀐 명령만 충격 기록에 반영합니다. 과거로 돌아가 다른 명령을 내리면 이후 효과가 사라집니다. 방어막에 막혀도 입력 자체가 기록되면 같은 기준을 적용합니다. 장치가 그리기에 실패하면 `presentation.vfx`에 `phase: "effect"`, `context.committed: true`와 원인을 담습니다. 다음 프레임은 확정된 기록에서 다시 그립니다. 게임 명령을 재시도하지 않습니다.

```sh
npm --prefix examples/studio run test:ui:impact
GL=1 npm --prefix examples/studio run test:ui:impact
VFX_OFF=1 npm --prefix examples/studio run test:ui:impact
ASAR=artifacts/everlight-engine-0.2.0.asar npm --prefix examples/studio run test:ui:impact
```

검사는 `bursts.json`에 128방향으로 읽은 충격파 반경과 표시 범위를, `branch.json`에 시간 이동·입력 교체·장치 오류 전후의 체력과 재생 횟수를 기록합니다. `OUT`으로 실행별 저장 경로를 바꿀 수 있습니다.
