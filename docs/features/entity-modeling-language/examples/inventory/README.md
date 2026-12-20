# 사례 B · 인벤토리와 아이템 이전

[실행 선언](inventory.ts) · [관계 규칙](../../relations.ko.md) · [장비 확장](../equipment/README.md) · [실행 방법](../character/README.md)

ItemDefinition의 고정 데이터는 `catalog(definitions)`에 둔다. S와 T는 각각 Stock의 정의 키, 수량, 내구도, 보정 목록, 라벨 맵을 갖는다. Contains 한 건이 슬롯 한 칸을 사용한다. Storage는 `count(Contains)`로 사용 칸과 남은 칸을 계산한다.

```js
import assert from 'node:assert/strict'
import { compileGame, disconnect, ref } from 'everlight-engine/composition'
import { inventory, transfer } from './inventory/inventory.ts'

const events = []
const run = compileGame(inventory).create({ onEmit: event => events.push(event.name) })
const move = target => transfer(run.generation, 'A', target, 'S')
const before = run.snapshot()
assert.equal(run.edit(move('B')).ok, false)
assert.deepEqual(run.snapshot(), before)
assert.deepEqual(events, [])
assert.ok(run.edit(disconnect('B', 'Contains', 'T')).ok)
const toB = move('B'), toC = move('C')
assert.ok(run.edit(toB).ok)
assert.equal(run.edit(toC).ok, false)
assert.deepEqual(run.relations('S', 'inventory').map(link => link.from), ['B'])
assert.deepEqual(run.relations('A', 'Equipped'), [])
assert.equal(run.read(ref('B', 'Storage', 'remaining')), 0)
assert.deepEqual(events, ['Transferred'])
```

`transfer`는 `atRevision`, `requireLink`, 장착과 소유 해제, 새 소유 관계, 입력 묶음을 `changes`로 합성한다. 기존 `edit`가 후보 전체를 검증하고 한 번에 반영한다. 첫 거부 후 A의 장착과 소유, B의 점유와 양쪽 역참조가 유지된다.

같은 파일의 `moveUnits`는 A 6, B 9, 상한 10에서 4개를 보내면 두 수량과 예약·발행을 모두 보존한다. 한 개를 보내면 5와 10이 되고 즉시 Debited, 1초 뒤 Received가 한 번씩 발행된다. [검사](../verify.test.ts)는 `store`로 맵과 배열을 바꾸고 중복 키를 거부하며 저장 후 복원도 대조한다.
