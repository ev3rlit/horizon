# P3-A · 패널을 옮기거나 주문 수량을 바꾸면 이전 승인은 어떻게 될까

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[공동 편집과 위임](bound-development.ko.md#p3-공동-편집과-위임) · [편집과 충돌의 기준](proposal-v2.ko.md#사람과-ai-사이의-위임) · [P2 05 인계](bound-progress.ko.md#p3-01-ultra로-인계)

**2026-12-26 · P3 01 현행 분석.** 편집기는 배치와 게임 문서의 판본을 따로 센다. 의도 인자를 수정하는 함수도 판본을 검사한다. **최초 차이는 사람이 바꾼 의도 4판을 저장해 도우미와 실행 소유자가 함께 읽는 단계**다. [원문 28절](proposal.ko.md#28-인간과-ai의-양방향-편집)의 이 연결은 아직 없다.

| 고정 입력 | 실제 결과 | 확인한 경계 |
| --- | --- | --- |
| 검토 후 패널 위치만 8회 이동 | 배치 0→8판, 게임 0판 유지, 월드 설치 0회. 게임만 바꾸는 기존 검토도 `revision.conflict` | 검토 기준에 배치가 포함된다. 편집기의 설치 횟수로 위임 계획 재생성 횟수를 알 수 없다. |
| 서부 해안·한도 10,000을 동부 해안·8,000으로 함께 수정 | 의도 3→4판, 원본 유지. 4판에 3판 수정을 재전달하면 `intent.conflict` | 함수 호출자는 새 값을 받는다. 편집기와 도우미가 이 값을 공유하는 경로는 없다. |
| 2개 구매를 승인하고 접수한 뒤 수량을 1개로 수정 | 새 값만 만들면 실행 소유자가 보는 수량은 2개 그대로다. 이전 요청이 8코인을 쓰고 2개를 공급했다. | 수정본을 계산한 것만으로 기존 승인에 영향을 주지 않는다. |
| 같은 입력에 소유자도 새 판본과 수량을 보도록 직접 설정 | 이전 요청이 거절되고 8코인 예약이 해제됐다. 사용 0, 공급 0, 원장은 3판에 남았다. | 실행 직전 재검사는 작동한다. 소유자에 대한 수동 대입은 시험용 대조다. |

## 현재 연결된 경로

1. [명령 검토 화면](../../../packages/editor/src/ui/Project.tsx#L34)이 JSON과 선택 단계를 [검토 함수](../../../packages/editor/src/model/commands.ts#L147)에 보낸다. 호스트가 배치·게임 권한을 제공한다. 선행 단계가 빠지면 적용 전에 거절한다. [편집기](../../../packages/editor/src/model/editor.ts#L885)는 검토 객체를 원래 계획과 함께 메모리에 보관한다. 적용을 시작할 때 객체를 꺼내 삭제하고 [문서·게임·배치 기준](../../../packages/editor/src/model/commands.ts#L130)을 다시 검사한다. 취소·복제·재사용한 검토는 실행할 수 없다.
2. [월드 편집 명령](../../../packages/editor/src/model/edit.ts#L46)은 월드의 필드·규칙·선언 등을 수정한다. [시나리오 Intent v1](../../../packages/engine/src/intent/edit.ts#L39)은 호출 위치와 기능 이름, 이전 옵션 값을 대조한다. [실행 선언 패치](../../../packages/engine/src/declaration/schema.ts#L47)는 인스턴스의 상태와 시계 경로만 받는다. 이들 경로는 위임받은 의도의 인자를 편집하는 기능을 제공하지 않는다.
3. [의도 인자 수정](../../../packages/engine/src/interface/approval.ts#L189)은 현재 판본, 허용된 경로, 기존 키와 값의 타입을 검사해 새 값을 반환한다. [기존 P1-H 시험](../../../tests/interface-approval.test.ts#L238)도 수정한 판본을 소유자에게 직접 넘긴다. [상점의 실행 직전 검사](../../../examples/interface-intent/shop.ts#L227)는 소유자가 유지한 현재 값과 승인 시점의 값을 비교한다. [P2의 공개 호출](../../../packages/engine/src/interface/public.ts#L5)과 [도우미 접속](../../../examples/interface-intent/bound-live.ts#L70)에서 주문 결과를 확인할 권한이 있어도 의도 인자를 조회·교체할 수는 없다.

## 재현 방법

워크트리 루트에서 Node.js 24.18.0과 P2 05의 코어 빌드를 사용한다. 각 블록은 독립 실행한다. 에디터는 실제 모델에 월드 설치 횟수만 세는 함수를 연결한다. 브라우저에서 패널을 조작하거나 주문 검토 화면을 새로 만들지 않았다.

### A1 · 배치 변경과 일회성 검토

[에디터 명령 시험](../../../packages/editor/tests/commands.test.ts)과 같은 월드를 연다. 검토 대상은 동쪽 첨탑 높이 470→510m다. 8회 이동 뒤 새로 검토한 원본만 한 번 적용된다.

```js
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defineWorld } from './packages/engine/src/world.ts'
import { Editor } from './packages/editor/src/model/editor.ts'
import { baseOf } from './packages/editor/src/model/commands.ts'
import { defineWorkspace } from './packages/editor/src/model/workspace.ts'

const read = file => JSON.parse(readFileSync(file, 'utf8'))
const desk = defineWorkspace(read('docs/features/spatial-editor/boreal.workspace.json'))
const world = defineWorld(read('examples/studio/worlds/01-boreal.json'))
let installs = 0
const e = new Editor(desk, world, async () => { installs++ })
const review = () => e.review({
  kind: 'everlight.commands', version: 1, id: 'east', base: baseOf(e),
  steps: [{ id: 'raise', kind: 'game.edit', change: {
    kind: 'field', document: 'world', revision: 0, id: 'east-guard',
    property: 'height', unit: 'm', value: 510,
  }}],
}, { workspace: false, game: true })
const height = () => e.game.world.architecture.features.find(f => f.id === 'east-guard').height
assert.equal(height(), 470)
const old = review()
assert.ok(old.ok)
for (let i = 1; i <= 8; i++) {
  assert.ok(e.layout([{ kind: 'place', id: 'view', position: [8 * i, 8] }]).ok)
  assert.deepEqual([e.layoutRevision, e.game.revision, installs], [i, 0, 0])
}
const apply = async ticket => {
  const r = await e.applyReview(ticket)
  return r.ok ? 'ok' : r.error.code
}
assert.equal(await apply(old.value), 'revision.conflict')
assert.equal(await apply(old.value), 'commands.approval')
assert.deepEqual([height(), installs], [470, 0])
const fresh = review()
assert.ok(fresh.ok)
assert.equal(await apply(structuredClone(fresh.value)), 'commands.approval')
assert.equal(await apply(fresh.value), 'ok')
assert.equal(await apply(fresh.value), 'commands.approval')
assert.deepEqual([e.layoutRevision, e.game.revision, installs], [8, 1, 1])
assert.equal(height(), 510)
console.log('layout 8, game 0 → 1, installs 1')
```

### A2 · 해안과 한도, 접수한 주문 수량

해안 편집과 구매는 서로 다른 사례다. 구매에서는 실제 상점 두 개를 독립적으로 열고, 인자 수정 결과를 [예제의 소유자 상태](../../../examples/interface-intent/shop.ts#L183)에 반영하는지만 바꾼다. 두 번 모두 승인 당시의 3판 원장을 조회한다. 4판으로 새 주문을 내지는 않는다.

```js
import assert from 'node:assert/strict'
import { editIntentArguments } from 'everlight-engine/interface'
import { openExample } from './examples/interface-intent/bound-live.ts'
import { patchSchema } from './packages/engine/src/declaration/schema.ts'
import { worldCommand } from './packages/editor/src/model/edit.ts'

const source = { revision: 3, arguments: { targetRegion: 'west-coast', entityBudget: 10000 } }
const keys = Object.keys(source.arguments)
const change = { revision: 3, replace: { targetRegion: 'east-coast', entityBudget: 8000 } }
const edited = editIntentArguments(source, change, keys)
assert.deepEqual(edited, { ok: true, value: { revision: 4, arguments: change.replace } })
assert.equal(source.arguments.targetRegion, 'west-coast')
assert.equal(editIntentArguments(edited.value, change, keys).error.code, 'intent.conflict')
assert.equal(editIntentArguments(source, change, ['targetRegion']).error.code, 'intent.target')
assert.equal(worldCommand.safeParse(change).success, false)
const replace = path => patchSchema.safeParse({
  baseRevision: 3, patch: [{ op: 'replace', path, value: 8000 }],
}).success
assert.equal(replace('/arguments/entityBudget'), false)
assert.equal(replace('/instances/Shop/clock/hz'), true)
for (const reflect of [false, true]) {
  const game = openExample()
  const helper = game.connect('helper', true)
  try {
    const order = game.shop.propose()
    assert.ok(order.approval.approve('Ada'))
    const accepted = order.submit('helper', 'R1')
    assert.deepEqual([accepted.status, accepted.reserved.coin], ['accepted', 8])
    const { revision, value: quantity } = order.current
    const edit = editIntentArguments({ revision, arguments: { quantity } },
      { revision, replace: { quantity: 1 } }, ['quantity'])
    assert.deepEqual(edit, { ok: true, value: { revision: 4, arguments: { quantity: 1 } } })
    assert.deepEqual([order.current.revision, order.current.value], [3, 2])
    if (reflect) {
      order.current.revision = edit.value.revision
      order.current.value = edit.value.arguments.quantity
    }
    assert.deepEqual(helper.call({ op: 'list' }), { ok: true, value: { targets: [] } })
    assert.equal(helper.call({ op: 'get', id: 'I7' }).error.code, 'interface.unavailable')
    const r = order.execute('helper', 'R1')
    const trace = [r.status, r.revision, r.reserved.coin, r.spent.coin, game.shop.counter.outputs]
    assert.deepEqual(trace, reflect ? ['rejected', 3, 0, 0, []] : ['applied', 3, 0, 8, [2]])
    const final = game.shop.counter.state()
    assert.deepEqual([final.cash, final.items], reflect ? [20, 0] : [12, 2])
    console.log(reflect ? 'owner updated' : 'detached edit', trace)
  } finally {
    helper.close()
    game.close()
  }
}
```

### 실행 명령

```sh
python3 -B - <<'PY'
from pathlib import Path
import re, subprocess
doc = Path('docs/features/interface-intent/p3-editing.ko.md').read_text()
cases = re.findall(r'^```js\n(.*?)\n```$', doc, re.M | re.S)
assert len(cases) == 2
for code in cases:
    subprocess.run(['node', '--import', 'tsx', '--input-type=module'], input=code,
                   text=True, check=True)
PY
node --import tsx --test --test-concurrency=2 packages/editor/tests/commands.test.ts \
  packages/editor/tests/edit.test.ts packages/editor/tests/composer.test.ts \
  tests/interface-approval.test.ts tests/composition-intent.test.ts
```

두 블록과 기존 시험 26건이 통과했다. 위 입력에서 **P3-A는 일부만 지원**한다. 편집된 의도를 도우미가 읽고 실행 소유자가 그 판본을 기준으로 재검사하는 통합 동작과 패널 이동 시 계획 재생성 계수는 아직 검증할 수 없다.
