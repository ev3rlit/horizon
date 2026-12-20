# 사례 D · 길드 가입, 스킬 숙련도와 퀘스트

[실행 선언](guild.ts) · [관계 규칙](../../relations.ko.md) · [실행 방법](../character/README.md)

Membership의 직급, Learned의 숙련도, Progress의 단계는 각각 연결에 저장한다. Nearby는 Living을 `refine`으로 확장한다. 길드에 속하고 주 무기를 장착한 개체 가운데 월드 원점에서 5 m 이내를 고른다. (3, 4, 0)에 있는 Rowan은 경계에 포함되고 (4, 4, 0)에 있는 Mira는 제외된다.

```js
import assert from 'node:assert/strict'
import { compileGame, despawn, restoreGame } from 'everlight-engine/composition'
import { guild, train, advance } from './guild/guild.ts'

const run = compileGame(guild).create()
assert.ok(run.edit(train, advance).ok)
assert.deepEqual(run.select('Nearby'), ['Rowan'])
const copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
assert.deepEqual(copy.rows('Nearby'), run.rows('Nearby'))
assert.ok(copy.edit(despawn('Sun')).ok)
assert.deepEqual(copy.relations('Sun', 'members'), [])
assert.deepEqual(copy.select('Nearby'), [])
assert.deepEqual(['Rowan', 'Mira'].map(id => [
  copy.relations(id, 'Learned')[0].fields.proficiency,
  copy.relations(id, 'Progress')[0].fields.stage,
]), [[0.7, 2], [0, 0]])
```

동시 가입과 중복 습득은 거부된다. 길드 해산은 가입 관계를 끊고 개체와 학습·진행 상태를 보존한다. 습득한 스킬의 삭제는 `restrict`에 따라 거부된다.
