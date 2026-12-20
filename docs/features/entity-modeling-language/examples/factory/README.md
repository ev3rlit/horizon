# 사례 F · 공장의 순환 연결

[실행 선언](factory.ts) · [실행 방법](../character/README.md)

Feed는 양의 정수 용량을 갖는다. Network는 A에서 출발해 각 개체를 한 번 방문하고 ID 순으로 반환한다. 아래에서 B를 삭제하면 B에 닿은 연결만 사라진다.

```js
import assert from 'node:assert/strict'
import { compileGame, compileGameResult, despawn } from 'everlight-engine/composition'
import { factory, instantCycle } from './factory/factory.ts'

const run = compileGame(factory).create()
assert.deepEqual(run.select('Network'), ['A', 'B', 'C'])
assert.ok(run.edit(despawn('B')).ok)
assert.deepEqual(run.select('Network'), ['A'])
assert.deepEqual(run.relations('A', 'suppliedBy').map(e => [e.from, e.fields.capacity]), [['C', 10]])
const failure = compileGameResult(instantCycle)
assert.equal(failure.ok, false)
assert.match(failure.error.message, /A\.output.*B\.output|B\.output.*A\.output/)
```

`instantCycle`은 같은 시점의 A.output이 B.output을 읽고 B.output이 A.output을 읽도록 선언한다. 이 경우에는 계산할 순서를 정할 수 없어 컴파일이 순환 경로를 보고한다.
