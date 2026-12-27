# Widget과 UI Authoring · 현행 엔진에서 확인한 경계

[Semantic & Spatial Interface v3](proposal.ko.md) · [위젯 계약과 편집](authoring.ko.md) · [제품 인수 기준](acceptance.ko.md) · [v2 재현 기록](../verification.ko.md)

2026-12-27, `main`의 `c2e5538e` 기준 소스, Node.js 24.18.0. 아래 실험은 **v3 구현 전**에 실행했다. 에디터의 React 정적 마크업, 메모리 화면, 카메라 행렬을 대조한다. 실제 창의 픽셀·접근성 트리, GPU 그리기·깊이 판독, 새 편집기의 동작은 이 결과로 판정할 수 없다.

이 기록은 기존 기능의 재사용 가능성과 한계를 다룬다. 웹 예제와 엔진 회귀 시험의 통과 여부는 [공개 기반과 기본 파운데이션의 완성 여부](acceptance.ko.md#두-산출물의-검증)와 구분한다. [디자인 시스템과 작업 도구를 각각 검증한 결과](foundations.ko.md#실행과-검증)에는 현재 공개 API로 구현한 범위와 별도의 재현 명령을 기록했다.

## 같은 이름을 붙여도 결과가 달라지는 곳

| 입력 | 현행 결과 | v3에서 필요한 결정 |
| --- | --- | --- |
| [체력 실험실](../../../../packages/editor/examples/vitals.library.yaml)의 `vitals` | `readKit`과 `rowsOf`로 읽힌다. 진행 막대는 `parts[2]`의 `Health.ratio`다. 편집기의 게임 UI 파일에 패널을 그대로 넣으면 거절한다. | 공통으로 꺼낼 표현과 에디터 전용 초기값 수정·재시작을 구분한다. 두 문서의 수명과 저장 위치는 유지한다. |
| 슬라이더 | [에디터 표시기](../../../../packages/editor/src/ui/ControlField.tsx)는 범위 입력을 만든다. [게임 UI 파일](../../../../packages/editor/src/model/widgets.ts)은 거절하고 기존 판본을 유지한다. | 제작기가 대상별 지원 여부를 게시 전에 알려 준다. |
| 진행 막대에 값 75만 설정 | 에디터는 75/100, [게임 화면](../../../../packages/engine/src/ui/index.ts)은 최대값 기본 1에 맞춰 비율 1을 만든다. 최대값을 명시하면 75/100과 0.75/1이 같다. | 가져올 때 원래 규격의 기본값을 먼저 확정한다. 새 선언은 비율과 원 단위를 구분한다. |
| 서로 다른 두 패널의 자식에 같은 `bar` ID 사용 | [readUI](../../../../packages/engine/src/ui/schema.ts)가 두 번째 자식의 ID를 거절한다. 두 자식의 ID를 구분하면 성공한다. | 위젯 원본에 있는 키와 화면 안에서 인스턴스를 찾는 키를 분리한다. |
| 월드 위젯 폭 96을 기존 화면 패널의 폭으로 지정 | 패널의 최소 폭이 120이어서 검증에 실패한다. | 표식의 내용 크기를 기존 화면 패널의 폭과 구별한다. |
| 같은 버튼에서 누른 뒤 명령만 교체하고 놓기 | `first`를 눌렀지만 `second`가 1회 전달된다. [v2 상점 실험](../verification.ko.md#구매와-버튼-교체)과 같은 문제가 주문 없이도 생긴다. | 행동이 바뀌면 해당 입력을 취소한다. 새 빌드의 합격값은 두 명령 모두 0회다. |
| 표시 영역 (100, 50, 800, 600), 내부 800×600, 출력 1600×1200 | 안정화 행렬로 투영한 정면의 기준점은 네 프레임 모두 CSS 좌표 (500, 350)이다. 카메라 뒤의 점은 없다. | 위치 계산을 재사용한다. 가림, 표면 좌표, 그린 프레임의 입력 검증은 별도로 구현한다. |

## 재현

저장소 루트에서 실행한다. 에디터 TSX를 읽기 위해 해당 패키지의 설정을 지정한다. 내부 모듈을 직접 여는 **기준 실험**이므로 외부 패키지 사용성 시험과는 분리한다. `second` 단언은 수정 전의 반례를 보존한다. 새 제품 회귀에서는 이전 판본으로 이 반례를 확인한 후 새 판본에서 [입력 교체 시험](acceptance.ko.md#공통-인수표)을 적용한다.

```sh
TSX_TSCONFIG_PATH=packages/editor/tsconfig.json node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { declarationReader, declarationWriter } from './packages/engine/src/authoring.ts'
import { pipe } from './packages/engine/src/result.ts'
import { Screen, readUI, projectMarker } from './packages/engine/src/ui/index.ts'
import { readKit } from './packages/editor/src/panels/library.ts'
import { rowsOf, validateControl } from './packages/editor/src/panels/controls.ts'
import { ControlField } from './packages/editor/src/ui/ControlField.tsx'
import { WidgetFile } from './packages/editor/src/model/widgets.ts'
import { cameraValues } from './packages/rendering/src/scene/camera.ts'
import { transform } from './packages/rendering/src/scene/math.ts'

const kit = declarationReader(readKit).yaml(
  readFileSync('packages/editor/examples/vitals.library.yaml', 'utf8'))
const panel = kit.panels.find(p => p.id === 'vitals')
const rows = rowsOf(panel).rows
const health = rows.find(r => r.item.kind === 'progress')
assert.equal(health.item.binding.source, 'runtime')
assert.deepEqual(health.item.binding.path, ['ratio'])
const file = new WidgetFile()
assert.equal(file.commit(0, [panel]).ok, false)

const row = { kind: 'progress', id: 'fill', label: '체력' }
const slider = { kind: 'slider', id: 'size', label: '크기', min: 1, max: 8 }
const mark = (row, value) => {
  validateControl(row)
  return renderToStaticMarkup(createElement(ControlField, { row, value }))
}
const wrap = child => [{ kind: 'panel', id: 'card', children: [child] }]
assert.match(mark(slider, 3), /type="range"/)
assert.equal(file.commit(0, wrap(slider)).ok, false)
assert.equal(file.current.revision, 0)
const screen = new Screen()
const meter = (value, max) => max === undefined ? { ...row, value } : { ...row, value, max }
assert.match(mark(row, 75), /<progress[^>]*max="100"/)
screen.commit(wrap(meter(75)))
assert.equal(screen.item('fill').ratio, 1)
assert.match(mark({ ...row, max: 100 }, 75), /<progress[^>]*value="75"[^>]*max="100"/)
const tree = pipe(meter(75, 100), wrap, readUI)
assert.ok(file.commit(0, tree).ok)
for (const format of ['json', 'yaml']) {
  const saved = declarationWriter(format)(file.current.tree)
  assert.ok(saved.ok)
  const restored = declarationReader(readUI)[format](saved.value)
  assert.deepEqual(restored, tree)
  screen.commit(restored)
  assert.equal(screen.item('fill').ratio, 0.75)
}
screen.commit(wrap(meter(0.75, 1)))
assert.equal(screen.item('fill').ratio, 0.75)
console.log('vitals', health.source, 'defaults: editor 75/100, Screen 1, explicit 0.75')

const card = (id, bar = 'bar') => ({
  kind: 'panel', id, children: [{ ...meter(75, 100), id: bar }],
})
const rejectsAt = (tree, code, path) => assert.throws(() => readUI(tree), error => {
  assert.equal(error.issues[0].code, code)
  assert.deepEqual(error.issues[0].path, path)
  return true
})
rejectsAt([card('vehicleA'), card('vehicleB')], 'custom', [1, 'children', 0, 'id'])
assert.equal(readUI([card('vehicleA', 'a-bar'), card('vehicleB', 'b-bar')]).length, 2)
rejectsAt([{ ...card('vehicleA'), width: 96 }], 'too_small', [0, 'width'])
console.log('two panels: duplicate bar rejected, distinct IDs accepted, width 96 rejected')

const sent = []
const live = new Screen({ command: id => sent.push(id) })
const button = command => wrap({ kind: 'button', id: 'choose', command,
  label: '선택', children: [{ kind: 'text', value: '선택' }] })
live.commit(button('first'))
const { x, y, width, height } = live.item('choose').rect
const at = kind => live.pointer(kind, x + width / 2, y + height / 2, 7)
assert.ok(at('down'))
live.commit(button('second'))
at('up')
assert.deepEqual(sent, ['second'])
console.log('before v3: released after replacement', sent)

const camera = { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: Math.PI / 3, near: 0.1 }
const viewport = { left: 100, top: 50, width: 800, height: 600 }
for (let i = 0; i < 4; i++) {
  const { values } = cameraValues(camera, {
    render: [800, 600], output: [1600, 1200], frame: i, time: i / 60,
    delta: 1 / 60, jitter: true, previous: null,
  })
  const anchor = z => projectMarker(transform(values.stableViewProjection, [0, 0, z, 1]), viewport)
  assert.deepEqual(anchor(-5), { x: 500, y: 350 })
  assert.equal(anchor(5), undefined)
}
console.log('four frames: (500, 350) CSS pixels, behind: hidden')
NODE
```

## React DOM과 CSS 예제

[컴포넌트](web/VehicleStatus.tsx), [레이아웃](web/layout.css), [테마](web/theme.css), [호스트 연결](web/placements.tsx)은 이 문서의 실행 예제다. 저장소의 React DOM과 `everlight-engine/ui`를 사용했다. 앱 진입점에서 두 CSS를 읽고 다음처럼 연결한다.

```tsx
import { createRoot } from 'react-dom/client'
import { MountedStatus, hud, vehicleStore } from './web/placements'
import './web/layout.css'
import './web/theme.css'

const reading = (current: number) => ({
  title: '탐사차 A',
  amount: { unit: 'durability' as const, current, max: 100 },
})
const store = vehicleStore(reading(75))
const host = { store, inspect: () => console.log('탐사차 A 선택') }
const root = createRoot(document.getElementById('root')!)
root.render(<MountedStatus placement={hud} host={host} />)
// 게임이 새 값을 확정하면 store.publish(reading(40))으로 갱신한다.
```

2026-12-27 Node.js 24.18.0에서 다음 타입 검사와 React 정적 렌더링을 실행했다. 유효한 0과 값 없음, 단위 불일치, 범위 초과, 잘못된 분모를 구분했다. 비활성 버튼과 숫자 표시 교체도 확인했다.

```sh
node_modules/.bin/tsc --ignoreConfig --noEmit --strict --skipLibCheck --moduleResolution bundler --module esnext --target es2023 --jsx react-jsx docs/features/semantic-spatial-interface/v3/web/placements.tsx
```

브라우저에서는 임시 시험 페이지에 `Views`를 열었다. 제목과 값이 같은 호스트 세 개를 한 저장소에 연결하고 화면마다 선택 기록을 따로 받았다. 세 포털의 `article` 마크업이 같았다. 버튼에 포커스를 두고 HUD 폭을 488→180→488px로 변경하자 CSS 열 수가 3→1→3으로 바뀌었다. 색 테마를 바꾼 뒤에도 버튼 객체와 포커스가 유지됐고 구독은 3개였다. 값 75→40이 모두 반영됐고 명령은 0건이었다. 표식의 버튼을 한 번 활성화했을 때 해당 선택만 1회였다.

표식에는 클립 좌표 (0, 0, 0, 1)과 원점이 (0, 0)인 400×400 영역을 주어 (200, 200)에 놓였다. 호스트가 가림을 알려 주자 표식이 제거돼 구독이 2개, 전체를 닫자 0개였다. 화면 밖 판정과 호스트가 알려 준 가림을 처리한 예다. 실제 깊이 판독, GPU 표면, 외부 위젯의 자동 이식, 완성된 제작기와 W01~W13 전체는 검증하지 않았다.

## 현행 회귀 명령

아래 검사는 화면 트리와 값 연결, 패널 편집과 재사용, 화면 이동, 공개 관측과 입력 회수를 다룬다. 이 판본에서 78건이 통과했고 실패와 건너뛴 시험은 각각 0건이었다. 새 위젯의 배포·시각 편집·실기 검증은 [제품 인수 기준](acceptance.ko.md)에 따로 둔다.

```sh
node --import tsx --test --test-concurrency=3 --test-reporter=spec \
  tests/ui-*.test.tsx tests/interface-hud.test.ts tests/interface-bound-hud.test.ts \
  tests/interface-lookout.test.ts tests/interface-spatial.test.ts \
  packages/editor/tests/special.test.ts packages/editor/tests/composer.test.ts \
  packages/editor/tests/panels.test.ts packages/editor/tests/project-tools.test.ts \
  packages/editor/tests/plan-review.test.ts
```

### 작업 공간의 파생과 재사용

[함수 합성 예제](authoring.ko.md#이미-있는-합성을-어디까지-이어-갈까)의 근거로 에디터의 캔버스 시험 12건과 구성 파생 시험 3건을 추가로 실행해 모두 통과했다. 원본을 유지한 채 구성 변경을 합성하고, JSON·YAML로 저장한 뒤 다시 합성하며, 인스턴스마다 대상 선택과 편집 이력을 분리하는 기존 동작을 확인했다. 이 시험은 저장소 내부의 작업 공간을 대상으로 한다. 외부에서 독립적인 파운데이션을 만들어 설치하는 시험은 [W13](acceptance.ko.md#공통-인수표)에 남아 있다.

```sh
node --import tsx --test --test-reporter=spec \
  packages/editor/tests/canvases.test.ts packages/editor/tests/recipes.test.ts
```
