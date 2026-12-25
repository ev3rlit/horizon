# 플레이어가 이동하는 동안 구역을 바꾸기

[구역 선언 스키마](../../schemas/streaming.schema.json) · [저장소와 이어 하기](persistence.ko.md) · [규칙과 실행 상태](../language/algebra.ko.md)

`everlight-engine/streaming`은 플레이어의 수평 위치에 따라 활성화할 게임을 선택합니다. 구역마다 ECS와 시계가 독립적입니다. 부두에서 배를 예약하고 다른 구역에 다녀오면 **부두에서 남은 시간부터** 예약이 진행됩니다. 언제나 흘러야 하는 세계 시계와 이동하는 플레이어의 소지품은 항상 활성인 실행기에 두세요.

## 부두의 배가 도착할 때까지

```js
import assert from 'node:assert/strict'
import {
  after, component, emit, entity, event, game, increment, ok, ref, seconds, when,
} from 'everlight-engine/composition'
import { memoryStore } from 'everlight-engine/persistence'
import { asset, chunk, compileStreaming, grid, meters, streaming } from 'everlight-engine/streaming'

function value(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const harbor = game(entity('Pier', component('boats', 0),
  when(event('call'), after(seconds(2), increment('boats', 1), emit('arrival')))))
const coast = streaming('Coast', grid(meters(64)),
  chunk('west', -1, 0, asset('harbor')),
  chunk('east', 0, 0, game(entity('Village', component('houses', 4)))))
const plan = compileStreaming(JSON.parse(JSON.stringify(coast)))
assert.deepEqual(value(plan.inspect()).streaming.deferred, [{chunk: 'west', asset: 'harbor'}])
assert.equal(value(plan.inspect(1)).entities, 1)
const store = memoryStore()
const world = plan.open(store, { seed: 7, load: async name => {
  assert.equal(name, 'harbor')
  return ok(harbor)
} })

value(await world.focus(-1, 2))
const west = value(world.get('west'))
value(west.send('call'))
value(west.advanceTo(0.75))
value(await world.focus(0, 2))
assert.equal(west.read(ref('Pier', 'boats')).error.code, 'stream.stale')
value(value(world.get('east')).advanceTo(20))
assert.deepEqual(value(await world.focus(-1, 2)).resumed, ['west'])
const returned = value(world.get('west'))
assert.equal(value(returned.snapshot()).tick, 750000)
assert.deepEqual(world.drain(), [])
value(returned.advanceTo(2))
assert.equal(value(returned.read(ref('Pier', 'boats'))), 1)
assert.deepEqual(world.drain().map(e => [e.chunk, e.output.name]), [['west', 'arrival']])
assert.deepEqual(world.query('boats'), [{chunk: 'west', entity: 'Pier'}])
value(await world.suspend())
```

## 선언과 실행

Studio의 **선언 검사**에서 `coast.streaming.yaml`을 열면 파일 안에 선언한 게임을 구역마다 독립적으로 실행합니다. `plan.inspect()`로는 연결 정보만 읽습니다. `plan.inspect(1)`과 `everlight-inspect coast.streaming.yaml --at=1s`는 각 게임의 시작부터 1초까지 검사합니다. 검사기의 시각 기본값은 0초이고 `--ir`은 검증한 선언을 돌려줍니다.

검사는 플레이어 위치를 바꾸거나 저장소를 열지 않습니다. `streaming.deferred`에는 불러오지 않은 외부 에셋과 구역 이름이 남습니다. 해당 에셋의 게임과 물체 연결은 실제로 방문할 때 검증합니다. 인라인 게임의 오류는 `stream.unhandled`와 원인으로 이어지며, 다른 구역과 규칙 이름이 같아도 문제가 난 구역 안의 선언을 가리킵니다.

- `grid(meters(64), 1)`의 첫 값은 한 변의 길이입니다. 두 번째 값은 x·z 각 축에 추가할 칸 수입니다. 0이면 현재 칸, 1이면 주변까지 최대 9칸입니다. `plan.select(x, z)`는 미터 좌표를 변 길이로 나누고 내림해 선언 순으로 ID를 반환합니다. 예를 들어 x가 −64 이상 0 미만이면 −1번 열입니다. 빈 영역으로 이동하면 모든 구역을 내립니다.
- `chunk(id, x, z, game(...))`은 연결 시 게임을 검사하고 실행 계획을 보관합니다. `asset(id)`는 방문할 때만 호스트의 `load(id, signal)`에서 선언을 받아 검사합니다. 선언에는 경로, URL, 콜백을 넣지 않습니다. 같은 칸에 여러 구역을 놓거나 ID를 재사용하면 컴파일이 실패합니다. 배열과 `compose`로 구역을 묶을 수 있습니다.
- `focus(x, z, signal?)`은 `active`, 새로 연 `entered`, 그중 저장 상태를 읽은 `resumed`, 떠난 `left`를 반환합니다. 범위에 계속 남은 구역의 실행기와 구독은 유지합니다. 한 번 떠난 구역의 예전 뷰는 다시 방문해도 `stream.stale`을 반환합니다.
- `world.get(id)`의 뷰에는 `read`, `subscribe`, `send`, `snapshot`, `advanceTo`가 있습니다. 시간은 그 구역의 절대 초입니다. 호스트가 활성 구역의 시간을 진행합니다. 처음에는 시드로 시작하고 복원 시 기존 난수 스트림을 이어 갑니다. 구역 간 참조와 구조 변경은 지원하지 않습니다.
- `world.drain()`으로 활성화와 실행 중 확정한 `output`, 복구 규칙이 받은 `recovered`와 처리되지 않은 `unhandled`를 한 번씩 꺼냅니다. 복구 규칙 자체가 실패하면 이전 원인과 최종 실패를 각각 관측합니다. 호스트는 각 처리 뒤 큐를 비워야 합니다. 실행 오류가 있어도 이미 확정된 출력이 남을 수 있습니다. 이 큐는 메모리에만 있습니다.
- 저장 키는 `stream.<월드 ID>/<구역 ID>`입니다. 여러 프로필은 저장소나 월드 ID를 구분하세요. 메모리 저장소는 같은 프로세스에서만 유지됩니다. 장치를 다시 열어도 이어지려면 SQLite나 IndexedDB 어댑터를 사용하세요. 같은 키에 다른 게임이 있으면 `snapshot.plan`으로 거부합니다.

## 실패했을 때 무엇이 남는가

새 구역을 모두 준비하고 떠날 구역을 하나씩 조건부 저장합니다. 새 구역의 첫 출력은 교체가 확정된 뒤에만 공개합니다. 로드·저장·취소가 실패해도 이전 구역에서 계속 플레이할 수 있습니다. 새 구역의 첫 실행이 실패하면 `error.context.committed`는 `false`입니다. 외부 선언이나 저장 파일 내부 위치는 `error.context.detailPath`에서 찾을 수 있습니다. 이미 저장한 구역은 `error.context.saved`에서 확인합니다. 저장소는 구역마다 쓰기를 확정하므로 앞선 쓰기를 되돌리지 않습니다. 저장 성공 여부가 불명확하면 저장소를 먼저 확인하세요. 오래된 번호로 다시 덮어쓰면 `save.conflict`가 반환됩니다.

전환 중의 추가 전환이나 변경은 `stream.busy`로 거부합니다. `suspend()`는 모든 활성 구역을 저장하고 내립니다. `discard()`는 호스트가 현재 메모리 상태를 명시적으로 포기할 때만 사용합니다. 이미 저장한 기록은 삭제하지 않습니다.

## 구역 경계에서 첫 접촉 찾기

`chunk`에는 게임 뒤에 [도메인의 구](../language/domains.ko.md)를 여러 개 붙일 수 있습니다. 구의 중심은 **구역 기준 미터 좌표**입니다. x와 z의 원점은 칸 번호에 변 길이를 곱한 위치이고 y의 원점은 월드와 같습니다. 중심이 경계에 있거나 반지름이 다음 칸까지 뻗어도 됩니다. `sweep`의 시작과 끝은 **월드 기준 미터 좌표**로 지정합니다.

```js
import assert from 'node:assert/strict'
import { bounds, component, entity, game, increment, payload, ref, when, event }
  from 'everlight-engine/composition'
import { sphere, sweep, integerInput } from 'everlight-engine/domains'
import { memoryStore } from 'everlight-engine/persistence'
import { streaming, grid, meters, chunk, compileStreaming } from 'everlight-engine/streaming'

const post = game(entity('Gate', component('x', 0.5, bounds(0, 10)), component('passes', 0),
  when(event('enter'), increment('passes', payload()))))
const plan = compileStreaming(streaming('Pass', grid(meters(10), 1),
  chunk('road', -1, 0, game()),
  chunk('east', 0, 0, post, sphere('Gate', [ref('Gate', 'x'), 0, 3], 0.75))))
const world = plan.open(memoryStore())
assert.ok((await world.focus(-1, 0)).ok)
const arrival = sweep('visit', 'enter', {
  from: [-2, 0, 3], to: [5, 0, 3], radius: 0.25, input: integerInput(1, 3),
})
const seen = world.probe(arrival)
assert.deepEqual(seen.value.point, [-0.25, 0, 3])
const gate = world.get('east').value
assert.equal(gate.read(ref('Gate', 'passes')).value, 0)
assert.deepEqual(world.act(arrival, 2), seen)
assert.equal(gate.read(ref('Gate', 'passes')).value, 2)
assert.ok((await world.suspend()).ok)
```

- `world.probe(sweep)`은 상태를 읽고 첫 접촉 또는 `null`을 돌려줍니다. `world.act(sweep, value?)`는 현재 위치에서 다시 판정해 딱 한 대상에 이벤트를 보냅니다. 빗나간 동작은 `physics.miss`로 거부합니다. 입력으로 보낼 수 있는 동작은 호스트가 선택해야 합니다. 이 API로 원격 사용자의 권한을 확인하지 않습니다.
- 충돌 시점이 같으면 구역 ID, 엔티티 ID, 같은 엔티티 안의 선언 순서로 결정합니다. `fraction`은 시작부터 끝까지의 비율입니다. 표면의 점과 법선은 월드 기준입니다.
- x와 z를 신호로 연결하려면 0부터 구역의 변 길이 안에 드는 `bounds`를 선언합니다. y와 마찬가지로 명시적인 엔티티 참조가 필요합니다. 후보를 좁힐 때 구역이 비활성이어도 보장되는 범위만 사용합니다. 실행기가 있는 구역은 실제 신호를 읽고 접촉을 검사합니다.
- 먼저 닿을 가능성이 있는 구역의 상태가 없으면 `stream.unloaded`와 `context.chunk`을 돌려줍니다. 정적 구는 실제 교차한 경우에만 해당합니다. 움직일 수 있는 구는 저장된 위치를 확인하지 못했으므로 보수적으로 거부할 수 있습니다. 해당 구역과 시작 지점이 함께 활성화되도록 시야를 조정하고 다시 판정하세요. `probe`와 `act`는 임의로 파일을 읽거나 구역을 바꾸지 않습니다.
