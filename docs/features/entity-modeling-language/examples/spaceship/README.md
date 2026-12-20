# 사례 E · 함선과 승무원

[실행 선언](spaceship.ts) · [공통 Damage](../character/encounter.ts) · [실행 방법](../character/README.md)

Ship은 Health와 Propulsion을 조합한다. Piloting은 한 사람에게 함선 하나를 허용하고 `target + seat` 조합을 유일하게 만든다. 다른 배에는 같은 번호의 좌석을 배정할 수 있다.

```js
import assert from 'node:assert/strict'
import { compileGame, despawn, ref } from 'everlight-engine/composition'
import { fleet, board } from './spaceship/spaceship.ts'

const run = compileGame(fleet).create()
assert.equal(run.edit(board('Bea', 'One', 0)).ok, false)
assert.ok(run.edit(board('Bea', 'Two', 0)).ok)
assert.equal(run.send('hit', { amount: 110 }, 'One')[0].value, 0)
assert.equal(run.read(ref('Two', 'Health', 'current')), 100)
assert.deepEqual(run.relations('One', 'crew').map(e => e.from), ['Ana'])
assert.ok(run.edit(despawn('One')).ok)
assert.deepEqual(run.relations('Ana', 'Piloting'), [])
assert.deepEqual(run.query('CrewMember'), ['Ana', 'Bea'])
```

함선 One의 체력이 0이 되어도 Ana의 탑승 관계는 유지된다. One을 삭제하면 해당 탑승 관계만 사라진다.
