# P3-D · 저장한 방에서 주문과 승인을 어디까지 찾을 수 있는가

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[공동 편집과 위임 P3-D](bound-development.ko.md#p3-공동-편집과-위임) · [위임과 복원 기준](proposal-v2.ko.md#사람과-ai-사이의-위임) · [P2의 주문 인계 대조군](bound-progress.ko.md#p2-05-구매와-회복)

**2026-12-26 · 현행 경로 분석.** 방을 다시 연 뒤에는 원래 명령과 현재 조회 권한이 있고 영수증이 이력에 남아 있어야 구매의 적용 여부를 확인할 수 있다. 그 주문을 어떤 승인으로 접수했고 몇 코인을 정산했는지는 방만으로 알 수 없다. **최초 차이는 승인 호스트가 `R1`을 접수한 순간**이다. 예약 8코인과 사용한 요청 횟수 1이 원장에 생겨도 방에 저장된 바이트는 접수 전과 같다.

## 재접속과 복원 대조

[기존 상점](../../../examples/interface-intent/shop-network.ts#L101)은 `shopPlan.server`로 연다. [같은 호스트에서 재접속](../../../examples/interface-intent/shop.ts#L361)하면 Ada의 연결 번호가 바뀌지만 [기존 원장과 주문 원본](../../../examples/interface-intent/shop.ts#L183)이 살아 있다. 2개를 구매한 뒤 응답을 잃고 재접속했다. 승인 만료 시각 900,000µs에 현재 의도를 3판에서 4판으로 바꾸어도 [원요청 확인](../../../examples/interface-intent/shop.ts#L253)은 원래 3판에 귀속됐다. Ada는 도우미의 정산을 대신할 수 없었다. 도우미가 두 번 확인한 뒤 공급은 한 번, 예약은 8→0, 사용액은 0→8이었다.

저장형 실험은 같은 [상점 선언](../../../examples/interface-intent/shop-network.ts#L68)을 `shopPlan.rooms(memoryStore())`로 열었다. [승인 호스트](../../../packages/engine/src/interface/approval.ts#L74)는 동기식이고 [방 저장](../../../packages/engine/src/network/room.ts#L90)은 비동기식이다. 아래 검산에서 둘을 연결한 부분은 실험용이다. 승인 호스트의 변경 콜백에서 방에 주문을 보내고 즉시 `unknown`을 반환한다. 방이 저장을 끝내면 응답을 원장에 반영하거나 남겨 둔다.

| 중단 시점 | 중단 직전 승인 원장 · 요청 수 / 예약 / 사용 | 방 저장 번호 · 닫기 전 → 재개 후 | 복원한 재고 / 잔액 / 보유 | 새 접속으로 원래 명령 확인 |
| --- | --- | --- | --- | --- |
| 승인 접수 뒤, 방에 전송 전 | `accepted` · 1 / 8 / 0 | 2 → 3 | 8 / 20 / 0 | `network.unprocessed`. 해당 순번을 처리하지 않았다. |
| 방 확정 뒤, 정산 전 | `unknown` · 1 / 8 / 0 | 3 → 4 | 6 / 12 / 2 | 원래 세션의 성공 영수증 |
| 원장 정산 뒤 | `applied` · 1 / 0 / 8 | 3 → 4 | 6 / 12 / 2 | 원래 세션의 같은 성공 영수증 |
| 방 확정 뒤, 원장 미정산 상태에서 64개 후속 거절 | `unknown` · 1 / 8 / 0 | 68 → 69 | 6 / 12 / 2 | `network.expired`. 처리 이력에서 원래 영수증이 밀려났다. |

- **방에 남는 근거.** [저장 형식](../../../packages/engine/src/network/room-state.ts#L36)은 네트워크 정책, 게임 스냅샷, 상대별 최근 64개 명령과 영수증, 미전달 출력을 담는다. 세 구매 사례의 출력 대기열에는 모두 `supplied(2)` 한 건이 남았다. 마지막 사례에서는 가격을 13으로 올려 잔액 12로는 살 수 없게 하고 64개 주문을 거절시켰다. 수량이나 출력이 남아도 이를 특정 위임의 성공으로 판정할 근거는 부족하다.
- **방에 없는 근거.** 방 확정 후 미정산과 정산 완료의 저장 바이트가 같았다. [승인 원본과 만료 시각, 실제 청구액](../../../packages/engine/src/interface/approval.ts#L74)은 호스트가 보관한다. 방의 시계는 150,000µs로 복원되지만 남은 750,000µs는 실험자가 유지한 원래 기한이 있어야 계산된다. 같은 정책으로 새 호스트를 만들어도 `proposed`와 0 / 0 / 0부터 시작한다. `settle('R1', 'applied')`은 `conflict`다. 이 값으로 과거 사용량이 0이었다고 판단할 수 없다.
- **두 세대의 구분.** [방을 재개](../../../packages/engine/src/network/room.ts#L263)하면 새 세션을 얻는다. 이전 쓰기는 모두 `network.epoch`로 거절됐다. [새 접속의 확인](../../../packages/engine/src/network/server.ts#L155)은 원래 명령 전체와 현재 권한을 대조한다. 승인 대상의 `generation`은 별도 값이다. 실험자가 4→5를 명시하자 접수만 한 기존 호스트의 늦은 변경은 거절됐고 호출 0회, 예약 0, 요청 수 1이었다.
- **미확인 처리의 한계.** 실험자는 원장과 원래 명령의 연결을 대조용으로 유지했다. 원본이 있으면 성공 영수증으로 3판에 한 번 정산할 수 있다. 만료되면 기존 원장은 예약 8을 유지했다. 저장된 방만 받은 새 호스트에는 승인과 네트워크 명령을 잇는 증거, 미확인 예약과 기한을 복구하는 경로가 없다. P3-D의 이전 쓰기 차단은 확인했지만 위임 전체 복원은 미지원이다.

## 재현 명령

워크트리 루트의 Node.js 24.18.0과 P2 05 빌드에서 실행했다. 매 경우 별도 메모리 저장소로 시작하며 같은 `bay` 슬롯을 닫고 다시 연다. 방의 저장과 재개, 새 연결을 검증한다. 프로세스 강제 종료, 디스크 장애와 외부 지급은 이 실험에 포함하지 않았다. 별도의 [SQLite 프로세스 시험](../../../tests/network-room-http.test.ts)은 네트워크 저장 경계를 다룬다.

아래 블록을 `node --import tsx --input-type=module`의 표준 입력으로 실행한다.

```js
import assert from 'node:assert/strict'
import { createApprovalHost } from 'everlight-engine/interface'
import { memoryStore } from 'everlight-engine/persistence'
import { replica } from 'everlight-engine/network'
import { approveOrder, openShop } from './examples/interface-intent/shop.ts'
import { shopPlan, cash, items, stock, value } from './examples/interface-intent/shop-network.ts'

const row = ({ status, revision, requests, reserved, spent }) =>
  [status, revision, requests, reserved.coin, spent.coin]
const paid = ['applied', 3, 1, 0, 8]
const held = ['unknown', 3, 1, 8, 0]
const shop = openShop({ loseReply: true })
try {
  const order = approveOrder(shop)
  assert.deepEqual(row(order.approval.read()), held)
  const epoch = shop.counter.epoch
  shop.counter.reconnect()
  assert.notEqual(shop.counter.epoch, epoch)
  shop.counter.poll(900_000)
  order.current.revision++
  assert.equal(order.confirm('Ada', 'R1'), undefined)
  assert.deepEqual(row(order.approval.read()), held)
  assert.equal(order.confirm('helper', 'R1'), 'applied')
  assert.equal(order.confirm('helper', 'R1'), 'applied')
  assert.deepEqual(row(order.approval.read()), paid)
  assert.deepEqual(shop.counter.outputs, [2])
} finally {
  shop.close()
}

async function join(room) {
  const ada = replica('Ada')
  value(ada.accept(value(await room.exchange('Ada', { kind: 'join', version: 1 }))))
  return ada
}
async function cut(phase) {
  const store = memoryStore()
  const saved = () => value(store.read('network/rooms/bay')).text
  const room = value(await shopPlan.rooms(store).create('bay'))
  value(await room.advanceToTick(150_000))
  const ada = await join(room)
  const before = saved()
  const binding = {
    scope: room.session, generation: 4, clock: 'shop', intent: 'I7', revision: 3,
    plan: 'P2', planRevision: 1, step: 'S1', actor: 'Ada', delegate: 'helper',
    target: 'Counter', action: 'buy', value: 2,
    effects: ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit'],
  }
  let active = binding
  let clock = room
  const policy = {
    owner: 'Ada', binding, limits: { coin: 8 }, expiresUs: 900_000,
    inspect: () => ({ binding: active, allowed: true, satisfied: false,
      timeUs: clock.tick, cost: { coin: 8 } }),
  }
  const original = createApprovalHost(policy)
  assert.ok(original.approve('Ada'))
  assert.deepEqual(row(original.submit('helper', 'R1', binding)), ['accepted', 3, 1, 8, 0])
  assert.equal(saved(), before)
  const write = value(ada.act('buy', 2))
  const sent = phase !== 'accepted'
  if (sent) {
    let pending
    original.commit('R1', () => {
      pending = room.exchange('Ada', write)
      return { status: 'unknown' }
    })
    assert.ok(value(await pending).result.ok)
    assert.deepEqual(row(original.read()), held)
    const committed = saved()
    if (phase === 'applied') {
      assert.deepEqual(row(original.settle('R1', 'applied')), paid)
      assert.equal(saved(), committed)
    }
    if (phase === 'expired') {
      value(await room.send('reprice', 13, 'Counter'))
      value(ada.accept(value(await room.exchange('Ada', ada.poll(true)))))
      for (let i = 0; i < 64; i++) {
        const denied = value(await room.exchange('Ada', value(ada.act('buy', 1))))
        assert.equal(denied.result.error.code, 'supply.insufficient')
      }
      assert.deepEqual(row(original.read()), held)
    }
  }
  const bytes = saved()
  const prior = JSON.parse(bytes)
  await room.close()
  const restored = value(await shopPlan.rooms(store).resume('bay'))
  try {
    const fresh = await join(restored)
    active = { ...binding, generation: 5 }
    clock = restored
    assert.notEqual(restored.session, write.session)
    assert.equal(restored.revision, prior.revision + 1)
    assert.equal(restored.tick, 150_000)
    assert.equal(policy.expiresUs - restored.tick, 750_000)
    assert.equal(prior.history[0]?.processed ?? 0, phase === 'expired' ? 65 : Number(sent))
    assert.deepEqual(restored.archive().history, prior.history)
    assert.deepEqual(restored.outbox(), prior.outbox)
    assert.deepEqual([stock, cash, items].map(x => restored.read(x)),
      sent ? [6, 12, 2] : [8, 20, 0])
    assert.deepEqual(restored.outbox().map(x => [x.output.name, x.output.value]),
      sent ? [['supplied', 2]] : [])
    const resumed = saved()
    assert.equal((await restored.exchange('Ada', write)).error.code, 'network.epoch')
    const result = await restored.exchange('Ada', fresh.confirm(write))
    if (phase === 'accepted' || phase === 'expired') {
      assert.equal(result.error.code, sent ? 'network.expired' : 'network.unprocessed')
      if (sent) assert.deepEqual(row(original.read()), held)
    } else {
      const receipt = value(result).receipt
      assert.deepEqual(receipt, prior.history[0].deliveries[0].receipt)
      assert.equal(receipt.session, write.session)
      assert.ok(receipt.result.ok)
      assert.deepEqual(row(original.settle('R1', 'applied')), paid)
      assert.deepEqual(row(original.settle('R1', 'applied')), paid)
    }
    if (phase === 'accepted') {
      let writes = 0
      const late = original.commit('R1', () => { writes++; return { status: 'applied' } })
      assert.deepEqual(row(late), ['rejected', 3, 1, 0, 0])
      assert.equal(writes, 0)
    }
    const other = createApprovalHost(policy)
    assert.equal(other.settle('R1', 'applied').status, 'conflict')
    assert.deepEqual(row(other.read()), ['proposed', 3, 0, 0, 0])
    assert.equal(saved(), resumed)
    console.log(phase, prior.revision, restored.revision, result.ok ? 'ok' : result.error.code)
    return bytes
  } finally {
    await restored.close()
  }
}
await cut('accepted')
assert.equal(await cut('unknown'), await cut('applied'))
await cut('expired')
```

실행 결과는 다음과 같다. 두 번째와 세 번째 행의 전체 저장 문자열도 일치했다.

```text
accepted 2 3 network.unprocessed
unknown 3 4 ok
applied 3 4 ok
expired 68 69 network.expired
```

[저장형 방](../../../tests/composition-network-room.test.ts) · [명령 확인](../../../tests/composition-network-confirm.test.ts) · [승인](../../../tests/interface-approval.test.ts) · [기존 인계와 이력 만료](../../../tests/interface-bound-live.test.ts)의 회귀 24건도 통과했다.

```sh
node --import tsx --test tests/composition-network-room.test.ts tests/composition-network-confirm.test.ts tests/interface-bound-live.test.ts tests/interface-approval.test.ts
```
