# 새 게임 시작하기

작은 게임 하나를 규칙, 테스트, 화면까지 처음부터 만듭니다. 등불지기가 기름을 써서 나방에게 불꽃을 쏘고, 우물가에 있는 동안에만 기름을 뜰 수 있습니다. 아래 파일을 `examples/lantern/`에 그대로 저장하면 실행됩니다.

다른 이름을 쓰려면 폴더는 소문자, `standalone`은 같은 철자에 첫 글자만 대문자로 맞춥니다. 포트는 다른 예제와 겹치지 않게 바꿉니다.

## 1. 프로젝트 파일

`package.json`

```json
{
  "name": "everlight-lantern",
  "standalone": "Lantern",
  "private": true,
  "type": "module",
  "scripts": {
    "prepare-engine": "node ../../scripts/web-game.mjs",
    "predev": "npm run prepare-engine",
    "dev": "vite --host 127.0.0.1 --port 5199 --strictPort",
    "build": "node ../../scripts/web-game.mjs build",
    "pretest": "npm run prepare-engine",
    "test": "node --import tsx --test *.test.ts",
    "check": "tsc --noEmit"
  }
}
```

`prepare-engine`은 빼지 않습니다. 저장소의 엔진을 컴파일해 이 게임의 `node_modules/everlight-engine`에 넣는 명령입니다. `test`와 `dev`는 먼저 이 명령을 실행하고 `build`에는 같은 과정이 들어 있습니다. `check`는 실행하지 않으므로 새 게임에서는 `test`를 먼저 실행합니다. 엔진을 고친 뒤 `check`만 다시 할 때는 `npm --prefix examples/lantern run prepare-engine`을 실행합니다.

`tsconfig.json`

```json
{ "extends": "../../tsconfig.json", "include": ["*.ts"] }
```

`index.html`

```html
<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>Lantern</title>
    <link rel="stylesheet" href="./style.css" />
  </head>
  <body>
    <canvas id="view"></canvas>
    <p id="hud"></p>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

`style.css`

```css
body { margin: 0; overflow: hidden; background: #10141c; color: #fff; font: 16px sans-serif }
canvas { width: 100vw; height: 100vh; display: block }
#hud { position: fixed; top: 0; left: 16px }
```

## 2. 규칙

규칙은 화면을 모릅니다. `gameplay`에 속성, 효과와 능력을 데이터로 선언하고 `compileGame`으로 한 번 컴파일합니다. `create`는 부를 때마다 독립된 게임을 만듭니다.

`rules.ts`

```ts
import { compileGame } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  gameplay,
  type Result,
} from 'everlight-engine/gameplay'

const processor = AbilityRuntime.processor()
const plan = compileGame(
  gameplay({
    definitions: [
      attributeSet('Body', { id: 'Health', base: 60, min: 0 }, { id: 'Oil', base: 20, min: 0, max: 40 }),
      contribution('Burn', 'Health', -15),
      contribution('Refill', 'Oil', 5),
      cast(
        'Flare',
        { costs: [{ attribute: 'Oil', amount: 10 }] },
        { op: 'commit', key: 'Flare' },
        { op: 'apply', effect: 'Burn', to: 'target' },
      ),
      cast('Draw', {}, { op: 'apply', effect: 'Refill', to: 'owner' }),
    ],
    actors: [
      { id: 'Keeper', attributes: ['Body'], grants: ['Flare'] },
      { id: 'Moth', attributes: ['Body'] },
    ],
  }),
  { processors: [processor] },
)
export type Actor = ReturnType<AbilityRuntime['actor']>

function must<T>(result: Result<T>) {
  if (result.status !== 'Succeeded') throw Error(JSON.stringify(result))
  return result.value
}
export function play() {
  const run = plan.create()
  const abilities = run.processor(processor)
  const keeper = abilities.actor('Keeper')
  const moth = abilities.actor('Moth')
  /** 자원이 모자라면 오류가 아니라 거부로 끝난다. */
  function use(id: string, target?: Actor) {
    const [ability] = keeper.readGrants({ definition: id })
    return !!ability && keeper.tryActivate(ability, target).status === 'Succeeded'
  }
  return {
    keeper,
    moth,
    flare: () => use('Flare', moth),
    draw: () => use('Draw'),
    /** 우물가에 있는 동안에만 기름을 뜰 수 있다. */
    nearWell(near: boolean) {
      const [held] = keeper.readGrants({ definition: 'Draw' })
      if (near && !held) must(keeper.grant('Draw'))
      if (!near && held) must(keeper.revoke(held))
    },
    advanceTo: (seconds: number) => run.advanceTo(seconds),
    dispose: () => run.dispose(),
  }
}
```

`rules.test.ts`

```ts
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { play } from './rules'

test('등불은 기름을 쓰고 우물가에서만 채운다', () => {
  const game = play()
  assert.ok(game.flare() && game.flare())
  assert.equal(game.moth.read('Health'), 30)
  assert.equal(game.flare(), false, '기름이 없다')
  assert.equal(game.draw(), false, '우물에서 멀다')
  game.nearWell(true)
  assert.ok(game.draw())
  assert.equal(game.keeper.read('Oil'), 5)
  game.nearWell(false)
  assert.equal(game.draw(), false)
  game.dispose()
})
```

## 3. 화면

장면도 데이터로 선언합니다. 개수나 위치가 계속 바뀌는 것은 `instances`로 자리를 잡아 두고, 프레임마다 `clear`한 뒤 `push`로 다시 채웁니다.

`view.ts`

```ts
import { perspective } from 'everlight-engine/core'
import { box, cylinder, model } from 'everlight-engine/modeling'
import {
  background,
  camera,
  compileScene,
  directional,
  geometry,
  hemisphere,
  instances,
  mesh,
  pbr,
  scene,
} from 'everlight-engine/scene'
import { webglScene } from '../../packages/scene/src/scene'

const plan = compileScene(
  scene(
    background('#10141c'),
    camera('eye', perspective(40), {
      near: 0.1,
      far: 60,
      position: [0, 6, 9],
      rotation: [-0.58, 0, 0],
    }),
    hemisphere('sky', { color: '#dfe8ff', ground: '#30281e', intensity: 1.2 }),
    directional('moon', { position: [4, 9, 3], color: '#ffffff', intensity: 2 }),
    geometry('block', model(box())),
    geometry('ring', model(cylinder({ radius: 0.8, height: 0.3 }))),
    pbr('stone', { color: '#6d7787', roughness: 0.9 }),
    pbr('paint', { color: '#ffffff', roughness: 0.6 }),
    mesh('floor', 'block', 'stone', { position: [0, -0.1, 0], scale: [12, 0.2, 7] }),
    mesh('well', 'ring', 'stone', { position: [-3.5, 0.15, 1] }),
    instances('actors', 'block', 'paint', 8, { colors: true }),
  ),
)
export function view(canvas: HTMLCanvasElement) {
  const stage = webglScene(canvas, plan, 'eye')
  const actors = stage.state.batch('actors')
  const resize = () => stage.resize(innerWidth, innerHeight, Math.min(devicePixelRatio, 2))
  addEventListener('resize', resize)
  resize()
  return (x: number, health: number) => {
    actors.clear()
    actors.push(x, 0.5, 1, 0.6, 1, 0.6, 0, 0, 0, '#ffd27a')
    const size = health / 60
    if (size > 0) actors.push(3, size / 2, -1, size, size, size, 0, 0, 0, '#c96bff')
    stage.draw()
  }
}
```

`main.ts`

```ts
import { play } from './rules'
import { view } from './view'

const game = play()
const draw = view(document.querySelector('canvas')!)
const hud = document.getElementById('hud')!
const keys = new Set<string>()
let x = 0,
  time = 0,
  last = performance.now()

addEventListener('keyup', ({ code }) => keys.delete(code))
addEventListener('keydown', ({ code }) => {
  keys.add(code)
  if (code === 'Space') game.flare()
  if (code === 'KeyE') game.draw()
})
function frame(now: number) {
  const step = Math.min(0.1, (now - last) / 1000)
  last = now
  x += (Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))) * step * 4
  game.nearWell(Math.abs(x + 3.5) < 1.2)
  game.advanceTo((time += step))
  draw(x, game.moth.read('Health'))
  hud.textContent = `기름 ${game.keeper.read('Oil')} · 나방 ${game.moth.read('Health')} · ←→ 이동, Space 불꽃, 우물가에서 E`
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
```

## 4. 실행

```sh
npm --prefix examples/lantern test
npm --prefix examples/lantern run check
npm --prefix examples/lantern run dev     # http://127.0.0.1:5199/
npm --prefix examples/lantern run build   # artifacts/lantern/Lantern.html
```

## 5. 자주 막히는 곳

- **엔진을 찾지 못함** — `Cannot find package 'everlight-engine'`이 나오면 `package.json`에 `prepare-engine`과 `pretest`, `predev`가 있는지 보고 `npm --prefix examples/lantern run prepare-engine`을 실행합니다. 따로 설치할 패키지는 없습니다.
- **능력 쓰기** — `grant`는 `Result<Handle<'Ability'>>`를 돌려줍니다. `status`가 `Succeeded`일 때만 `value`에 핸들이 있고, `tryActivate`와 `revoke`에는 이 핸들을 넘깁니다. 핸들을 보관하지 않았다면 `readGrants({ definition: 'Draw' })`로 다시 찾습니다.
- **거부와 오류** — 비용이 모자라면 `Rejected`입니다. 정상적인 결과이므로 예외로 다루지 않습니다. `Error`는 선언이나 호출이 잘못됐다는 뜻입니다.
- **능력의 단계** — `cast`에는 `{ op: 'commit', key }` 같은 데이터를 넘깁니다. `everlight-engine/gameplay/spells`의 `commit`, `apply`는 `spells.ability`로 합성하는 별도의 작성 방식이므로 섞어 쓰지 않습니다.
- **비용** — `costs`를 선언하는 것만으로는 빠져나가지 않습니다. `commit` 단계에서 차감합니다.
- **시간** — 규칙의 시계는 `advanceTo`에 넘긴 초까지만 갑니다. 재사용 대기와 지속 시간도 이때 진행됩니다.
- **인스턴스 색** — `push`에 색을 넘기려면 `instances`에 `colors: true`를 선언합니다. 선언하지 않으면 `scene.colors` 오류가 납니다.
- **카메라** — `near`와 `far`는 생략할 수 없습니다. 각도는 라디안입니다.

## 6. 다음에 필요한 것 찾기

소스를 열기 전에 아래 순서로 찾습니다. 저장소 루트에서 실행합니다.

```sh
everlight() { node --import tsx packages/cli/src/main.ts "$@"; }
everlight get guide                              # 가이드 목록
everlight find guide 'vegetation placement'      # 영어 기술어로 시작하고 결과가 적으면 원문으로 재검색
everlight describe guide scene                   # 가이드 읽기. 길면 목차와 절 번호를 보여 준다
everlight get api                                # 모듈마다 무엇을 하는지
everlight get api --module gameplay              # 한 모듈의 함수, 메서드가 있는 객체, 타입
everlight find api grant --module gameplay       # 이름이나 영어 낱말로 검색
everlight describe api AbilitySystem.grant,cast  # 시그니처, 관련 타입, 실제 호출 예
```

| 만들고 싶은 것 | 모듈 | 가이드 |
| --- | --- | --- |
| 값, 사건과 조건으로 된 규칙 | `composition` | `language/composition` |
| 능력, 비용, 효과, 태그 | `gameplay` | `gameplay/gameplay` |
| 적의 판단과 길 찾기 | `ai` | `gameplay/ai` |
| 벽과 이동 | `physics` | `gameplay/physics` |
| 모델과 3D 장면 | `modeling`, `everlight-engine/scene` | `presentation/modeling`, `presentation/scene` |
| 시간에 따라 변하는 값 | `animation` | `presentation/animation` |
| 입자 | `vfx` | `presentation/vfx` |
| 음악과 소리 | `everlight-engine/audio` | `presentation/audio` |
| HUD와 메뉴 | `ui` | `presentation/game-ui` |
| 저장과 이어 하기 | `persistence` | `gameplay/persistence` |
| 여러 명이 함께 하기 | `network` | `gameplay/network` |
