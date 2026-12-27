# Semantic & Spatial Interface · 리뷰 사례 재현

[제안서 보강본](proposal-revised.ko.md) · [후속 인수 시험](proposal-revised.ko.md#첫-마일스톤의-인수-시험) · [선행 구매·판정 검증](../interface-intent/verification.ko.md) · [실행 방법](#실행-방법)

2026-12-26, 기준 커밋 `91235e0b238c`의 작업 트리에서 Node.js 22.16.0과 TypeScript 7.0.2를 사용했다. 각 예제는 저장소의 소스를 직접 읽는다. **여기서 단언하는 값은 리뷰 시점의 동작**이다. 입력 교체로 주문 수량이 달라지는 현상까지 재현하므로 제품의 합격 기준은 [보강본](proposal-revised.ko.md#입력-확정-규칙)에서 따로 확인한다.

## 구매와 버튼 교체

[상점](../../../tests/network-counter.ts)에 [React 렌더러](../../../packages/game-ui/src/react.tsx#L231)와 [메모리 화면](../../../packages/engine/src/ui/index.ts#L199)을 연결했다. 매 행에서 상점과 플레이어를 새로 만든다. 보유량만 20Hz로 복제하고 전체 스냅샷을 받는다. 실제 지급은 서버의 보유량·잔액·재고와 출력 수로 대조한다.

| 입력 | 포인터 해제 처리 | 실제 주문 수량 | 서버 보유량 / 잔액 | 20ms 화면 | 50ms 화면 |
| --- | --- | ---: | --- | --- | --- |
| 1개를 눌렀다가 그대로 놓음 | 참 | 1 | 1 / 16 | 0 / 16 | 1 / 16 |
| 처음부터 2개를 선택 | 참 | 2 | 2 / 12 | 0 / 12 | 2 / 12 |
| 1개를 누른 채 같은 ID로 2개로 교체 | 참 | **2** | 2 / 12 | 0 / 12 | 2 / 12 |
| 1개를 누른 채 다른 ID로 교체 | 거짓 | 0 | 0 / 20 | 0 / 20 | 0 / 20 |
| `onPress`가 있던 트리를 JSON으로 복원 | 참 | **0** | 0 / 20 | 0 / 20 | 0 / 20 |
| 명령 ID가 있는 트리를 복원하고 호스트에 재연결 | 참 | 1 | 1 / 16 | 0 / 16 | 1 / 16 |

둘째와 셋째 행의 최종 결과는 같다. 세 번째 경우를 잡으려면 입력 시작 시점의 수량까지 대조해야 한다. 다섯째와 여섯째 행은 각각 자기 원본과 복원한 화면의 트리·배치가 일치했지만 실제 주문 여부는 달랐다. Bo의 공개 범위는 별도 복제본에서 확인했다. 이 실험은 역할 전환 중 늦은 콜백 폐기나 위임에 의한 주문을 검증하지 않는다.

<details>
<summary>상점과 포인터 입력 6가지</summary>

```js
import assert from 'node:assert/strict'
import { createElement as el } from 'react'
import { gameRoot, Panel, Button, Text } from './packages/game-ui/src/react.tsx'
import { Screen, stateValue } from './packages/engine/src/ui/index.ts'
import { compileNetwork, hz, replica } from './packages/engine/src/network/index.ts'
import { counter, items, cash, stock } from './tests/network-counter.ts'
import { evaluate } from './packages/engine/src/time.ts'
import boreal from './examples/studio/works/01-boreal.ts'

const ok = r => { assert.ok(r.ok, r.error?.code); return r.value }
const frame = evaluate(boreal, 0)
for (const [mode, expected] of [
  ['one', 1], ['two', 2], ['same-id', 2], ['new-id', 0],
  ['restore-callback', 0], ['restore-command', 1],
]) {
  const spec = counter()
  spec.fields.find(f => f.signal.component === 'items').policies.push(hz(20))
  const emitted = [], orders = [], errors = []
  const host = compileNetwork(spec).server('Shop', { onEmit: o => emitted.push(o.value) })
  const ada = replica('Ada'), bo = replica('Bo')
  function order(count) {
    orders.push(count)
    const request = ok(ada.act('buy', count))
    ok(ok(host.receive('Ada', request)).result)
  }
  const onError = error => errors.push(error.code)
  const screen = new Screen({ onError })
  screen.resize(400, 360)
  const root = gameRoot(screen, { onError })
  function render(n, id = 'buy') {
    const action = mode === 'restore-command' ? { command: 'buyOne' } : { onPress: () => order(n) }
    root.render(el(Panel, { id: 'main' },
      el(Button, { id, label: 'Buy ' + n, ...action }, el(Text, { value: 'Buy ' + n })),
      el(Text, { id: 'cash', value: stateValue(cash) }),
      el(Text, { id: 'qty', value: stateValue(items) })))
  }
  try {
    ok(ada.accept(ok(host.join('Ada'))))
    ok(bo.accept(ok(host.join('Bo'))))
    assert.deepEqual([bo.read(stock), bo.read(cash), bo.read(items), bo.actions()],
      [8, undefined, undefined, []])
    assert.equal(bo.act('buy', 1).error.code, 'network.authority')
    render(mode === 'two' ? 2 : 1)
    const { x, y } = screen.item('buy').rect
    let display = screen
    if (mode.startsWith('restore-')) {
      display = new Screen({ onError, command(id) { if (id === 'buyOne') order(1) } })
      display.resize(400, 360)
      display.commit(JSON.parse(JSON.stringify(screen.tree)))
      assert.deepEqual(display.tree, screen.tree)
      assert.deepEqual(display.items, screen.items)
    }
    assert.ok(display.pointer('down', x + 5, y + 5))
    if (mode === 'same-id') render(2)
    if (mode === 'new-id') render(2, 'buyTwo')
    assert.deepEqual(orders, [])
    assert.equal(display.pointer('up', x + 5, y + 5), mode !== 'new-id')
    const actual = [host.read(items), host.read(cash)]
    assert.deepEqual(actual, [expected, 20 - 4 * expected])
    assert.equal(host.read(stock), 8 - expected)
    const samples = []
    for (const t of [0.02, 0.05]) {
      ok(host.advanceTo(t))
      const snapshot = ok(host.exchange('Ada', ada.poll(true)))
      assert.equal(snapshot.kind, 'snapshot')
      assert.equal(snapshot.fields.find(f => f.field === 'Counter.items').tick,
        t === 0.02 ? 0 : 50000)
      ok(ada.accept(snapshot))
      display.present(frame, { read: field => ada.read(field) })
      samples.push([Number(display.item('qty').text), Number(display.item('cash').text)])
    }
    assert.deepEqual(samples, [[0, actual[1]], actual])
    assert.deepEqual(orders, expected ? [expected] : [])
    assert.deepEqual(emitted, orders)
    assert.deepEqual(errors, [])
    console.log(mode, orders, actual, samples)
  } finally {
    root.dispose()
    host.dispose()
  }
}
```

</details>

## 체력의 표시와 판정

[선행 체력 실험](../interface-intent/representation.ko.md#r1--체력이-80로-보이는데-목표는-아직-미달이다)에 진행 막대의 단위 대조를 더했다. 75를 최대값 없이 넘기면 비율이 1이 된다. 최대값 100을 지정하거나 비율 0.75를 넘기면 각각 0.75다. 799와 800의 백분율 표시는 같아도 80% 이상 조건의 참거짓은 달라진다. 앞선 상점 실험과 마찬가지로 Boreal은 `present`에 필요한 프레임만 제공한다.

<details>
<summary>진행 막대와 원본 조건식</summary>

```js
import assert from 'node:assert/strict'
import { Screen, stateValue } from './packages/engine/src/ui/index.ts'
import { atLeast, compileGame, component, derive, divide, entity, event, game, increment,
  ref, when } from './packages/engine/src/composition/index.ts'
import { evaluate } from './packages/engine/src/time.ts'
import boreal from './examples/studio/works/01-boreal.ts'

const hud = new Screen()
for (const [input, expected] of [
  [{ value: 75 }, 1], [{ value: 75, max: 100 }, 0.75], [{ value: 0.75 }, 0.75],
]) {
  hud.commit([{ kind: 'panel', id: 'hud', children: [
    { kind: 'progress', id: 'p', label: '체력', ...input },
  ] }])
  assert.equal(hud.item('p').ratio, expected)
}
const ratio = ref('Scout', 'healthRatio')
const plan = compileGame(game(entity('Scout',
  component('hp', 799), component('capacity', 1000),
  derive('healthRatio', divide(ref('hp'), ref('capacity'))),
  when(event('heal'), increment('hp', 1)))))
const reached = plan.predicate('Scout', atLeast(ratio, 0.8))
assert.ok(reached.ok)
const run = plan.create()
const frame = evaluate(boreal, 0)
try {
  hud.commit([{ kind: 'panel', id: 'vitals', children: [
    { kind: 'text', id: 'hp', value: stateValue(ratio), format: 'percent' },
    { kind: 'progress', id: 'bar', label: '체력', value: stateValue(ratio) },
  ] }])
  for (const expected of [false, true]) {
    if (expected) run.send('heal')
    hud.present(frame, run)
    const decision = reached.value.evaluate(run)
    assert.ok(decision.ok)
    const result = [hud.item('hp').text, hud.item('bar').ratio, decision.value]
    assert.deepEqual(result, ['80%', expected ? 0.8 : 0.799, expected])
    console.log(result)
  }
} finally {
  run.dispose()
}
```

</details>

## 실행과 카메라

두 실행에서 생성한 `Knight`의 직렬화 결과가 같아도 [다른 런타임의 핸들](../../../packages/engine/src/worlds/runtime.ts#L57)은 거절된다. 분기에서는 직접 읽기가 가능하고 구독과 뷰 연결은 거절된다. 별도의 계산에서는 카메라 정면 5단위에 고정한 점을 [카메라 행렬](../../../packages/rendering/src/scene/camera.ts#L140)과 [화면 좌표 변환](../../../packages/engine/src/ui/navigation.ts#L106)에 통과시킨다. 네 프레임의 X는 960, 959.5, 960.5, 959.25이고 안정화된 좌표는 모두 (960, 540)이다. GPU 출력, 가림, 포인터 일치는 후속 통합 시험에 남는다.

<details>
<summary>동명 월드, 격리 분기, 카메라 4프레임</summary>

```js
import assert from 'node:assert/strict'
import { component, entity, game, ref } from './packages/engine/src/composition/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
import { projectMarker } from './packages/engine/src/ui/index.ts'
import { cameraValues } from './packages/rendering/src/scene/camera.ts'
import { transform } from './packages/rendering/src/scene/math.ts'

const worlds = compileWorlds({ version: 1, definitions: [
  { id: 'battle', game: game(entity('Knight', component('hp', 100))) },
] })
const a = worlds.create(), b = worlds.create()
try {
  const av = a.instantiate('battle', 'preview', 71), bv = b.instantiate('battle', 'preview', 71)
  assert.equal(JSON.stringify(a.entity(av, 'Knight')), JSON.stringify(b.entity(bv, 'Knight')))
  const hp = ref('Knight', 'hp')
  assert.throws(() => a.read(bv, hp), /world.stale/)
  a.start(av)
  const preview = a.fork(a.snapshot(av), 'branch')
  assert.equal(a.read(preview, hp), 100)
  assert.throws(() => a.subscribe(preview, () => {}), /world.isolated/)
  await assert.rejects(a.openView(preview,
    { id: 'map', camera: 'top', target: 'display', assets: [] },
    () => assert.fail('unexpected mount')), /world.isolated/)
} finally {
  a.close()
  b.close()
}

const camera = { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: Math.PI / 3, near: 0.1 }
const viewport = { left: 0, top: 0, width: 1920, height: 1080 }
const xs = []
for (let i = 0; i < 4; i++) {
  const { values } = cameraValues(camera, {
    render: [960, 540], output: [1920, 1080], frame: i,
    time: i / 60, delta: 1 / 60, jitter: true, previous: null,
  })
  const project = (matrix, z) => projectMarker(transform(matrix, [0, 0, z, 1]), viewport)
  xs.push(project(values.viewProjection, -5).x)
  assert.deepEqual(project(values.stableViewProjection, -5), { x: 960, y: 540 })
  assert.equal(project(values.stableViewProjection, 5), undefined)
}
assert.deepEqual(xs, [960, 959.5, 960.5, 959.25])
console.log(xs)
```

</details>

## 실행 방법

저장소 루트에서 다음 명령을 실행한다. 위의 JavaScript 블록 세 개는 각각 새 프로세스에서 실행한다. 이어서 원문 6.2절과 보강본의 첫 TSX 예제를 임시 타입 선언에 연결해 검사한다. 원문은 `inventory`의 초기화 중 자기 참조로 `TS2448`이 발생하고 보강본은 통과해야 한다. 이 검사는 예제의 이름·타입과 JSON 문법을 확인한다. 제안한 패키지나 JSX 변환기, IR 동등성은 검증하지 않는다.

```sh
python3 - <<'PY'
import json, re, subprocess, tempfile
from pathlib import Path
root = Path('docs/features/semantic-spatial-interface')
def blocks(file, lang):
    doc = (root / (file + '.ko.md')).read_text()
    fence = chr(96) * 3
    return re.findall('^' + fence + lang + r'\n(.*?)\n' + fence + '$', doc, re.M | re.S)

cases = blocks('verification', 'js')
assert len(cases) == 3
for name, code in zip(['shop', 'health', 'worlds-camera'], cases):
    subprocess.run(['node', '--import', 'tsx', '--input-type=module'],
                   input=code, text=True, check=True)
    print(name, 'OK', flush=True)

original = blocks('proposal', 'typescript')[0]
revised, = blocks('proposal-revised', 'tsx')
button, = map(json.loads, blocks('proposal-revised', 'json'))
assert button['action'] == {'id': 'inventory.equip', 'version': 1, 'target': 'shield-7'}
with tempfile.TemporaryDirectory() as tmp:
    src, stub = Path(tmp) / 'case.tsx', Path(tmp) / 'types.d.ts'
    stub.write_text("""
declare module '@everlight/ui' {
  type Action = { id: string, version: number, target: string }
  type Props = { id?: string, action: Action }
  export function Panel(p: { id?: string, children?: unknown }): any
  export function Text(p: { children?: unknown }): any
  export function Button(p: Props & { children?: unknown }): any
  export const ui: {
    panel(p: { id: string }, ...children: unknown[]): unknown
    text(value: string): unknown
    button(p: Props, label: string): unknown
  }
}
declare module '@everlight/ui/jsx-runtime' {
  export function jsx(type: unknown, props: unknown): any
  export function jsxs(type: unknown, props: unknown): any
}
""")
    command = ['node_modules/.bin/tsc', '--ignoreConfig', '--noEmit', '--strict',
               '--skipLibCheck', '--jsx', 'react-jsx', '--jsxImportSource', '@everlight/ui', stub, src]
    src.write_text(original)
    result = subprocess.run(command, capture_output=True, text=True)
    assert result.returncode != 0 and 'TS2448' in result.stdout + result.stderr
    src.write_text(revised)
    subprocess.run(command, check=True)
    print('original TS2448, revised TSX and JSON OK')
PY
```

### 관련 회귀 시험

같은 환경에서 아래 세 명령은 각각 57건, 58건, 91건으로 **206건이 통과**했다. 위 실험과 제안 API의 인수 시험은 이 집계에서 제외했다.

```sh
npm run test:ui
npm run test:context
node --import tsx --test --test-reporter=tap \
  tests/composition-network*.test.ts tests/multi-world-fork.test.ts \
  tests/composition-observation*.test.ts tests/multi-world-portals.test.ts \
  tests/multi-world-execution.test.ts tests/multi-world-snapshot.test.ts \
  packages/rendering/tests/scene-camera.test.ts packages/editor/tests/canvases.test.ts
```
