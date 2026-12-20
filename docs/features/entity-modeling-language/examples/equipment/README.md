# 사례 C · 장착과 참조 수명

[실행 선언](equipment.ts) · [인벤토리와 장비 정의](../inventory/inventory.ts) · [실행 방법](../character/README.md)

장착 슬롯은 `Equipped` 관계의 `slot` 필드다. `source + slot`은 유일하고 각 아이템에는 최대 한 번 연결할 수 있다. 장착에는 Contains가 필요하다. 허용 슬롯과 손 개수는 아이템이 가리키는 카탈로그 행에서 읽는다. 슬롯과 역참조는 같은 관계에서 조회한다.

```js
import assert from 'node:assert/strict'
import { compileGame, despawn, ref } from 'everlight-engine/composition'
import { equipment, equip, exchange } from './equipment/equipment.ts'

const run = compileGame(equipment).create()
const worn = () => run.relations('A', 'Equipped').map(e => [e.fields.slot, e.to])
assert.equal(run.edit(equip('A', 'Axe', 'mainHand')).ok, false)
assert.deepEqual(worn(), [['offHand', 'Shield']])
assert.ok(run.edit(exchange).ok)
assert.deepEqual(worn(), [['mainHand', 'Axe']])
assert.equal(run.read(ref('A', 'Storage', 'usedSlots')), 3)
assert.ok(run.edit(despawn('Axe')).ok)
assert.deepEqual(worn(), [])
assert.deepEqual(run.relations('Axe', 'wearer'), [])
```

방패 해제와 양손 도끼 장착을 한 변경으로 제출하면 수량과 인벤토리 점유가 유지된다. [검사](../verify.test.ts)는 소유하지 않은 아이템, 잘못된 슬롯, 중복 장착을 각각 거부하는지도 확인한다.
