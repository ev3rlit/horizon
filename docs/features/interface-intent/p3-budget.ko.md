# P3-C · 같은 예산에 두 주문이 들어오면

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[분석과 실행 방법](bound-p3-analysis.ko.md#재현-방법) · [공동 예산과 취소 제안](proposal-v2.ko.md#언제-다시-검사하는가) · [P3-C 시험](bound-development.ko.md#p3-공동-편집과-위임)

**2026-12-26 · 최초 차이는 두 번째 예약이다.** 한 호스트에서 승인한 단계는 한 번만 접수된다. 두 단계에 각각 호스트를 만들면 같은 한도 객체를 전달해도 각자 6코인을 예약한다. 두 요청을 모두 실행하기 전 이미 합계 12가 한도 8을 넘는다. 이 차이는 직렬 실행에서도 생긴다.

## 두 계획과 한도 8

[기본 상점](../../../examples/interface-intent/shop.ts)은 `propose()`를 다시 호출해도 같은 주문을 돌려준다. 이 예제에는 두 계획을 한 위임에 등록하는 입력이 없다. 다음 실험은 [실제 상점의 Network v1 명령](../../../examples/interface-intent/shop-network.ts)과 [공개된 1회 승인](../../../packages/engine/src/interface/approval.ts#L74)을 조합했다. 같은 실행·계정·의도·판본에 계획 A와 B를 두고 각각 한 번씩 승인했다. 두 승인이 한 위임의 예산을 쓴다는 조건은 실험에서 부여했다.

- 잔액 20, 재고 8에서 단가를 3으로 변경한다. 두 계획은 각각 2개를 주문한다. 목표를 보유 4개로 두어 첫 주문 뒤에도 둘째 주문이 필요한 상태를 유지했다.
- `limits`에는 두 번 모두 같은 `{ coin: 8 }`을 넘긴다. [호스트의 한도와 원장](../../../packages/engine/src/interface/approval.ts#L74)은 각 호출 안에 남는다. 같은 호스트에 다른 계획이나 다른 요청 번호를 넣으면 `conflict`이고 기존 예약은 유지된다.
- 비교를 위해 `checkPeer=true`일 때만 실험의 소유자가 상대의 예약·사용액을 `inspect().allowed`에 포함한다. [접수와 변경 직전 검사](../../../packages/engine/src/interface/approval.ts#L101)가 이 조건을 읽는다. 자기 예약은 다시 더하지 않는다.

| 시점 | 각 호스트가 자기 한도만 검사 | 상대 원장도 읽는 대조군 |
| --- | --- | --- |
| 첫 접수 | 예약 6, 사용 0, 잔액 20 | 예약 6, 사용 0, 잔액 20 |
| 둘째 접수 시도 | **예약 12**, 사용 0, 잔액 20 | 거절. 예약 6, 사용 0, 잔액 20 |
| 첫 확정 | 예약 6, 사용 6, 잔액 14 | 예약 0, 사용 6, 잔액 14 |
| 마지막 | 예약 0, 사용 12, 잔액 8, 공급 2회 | 다시 제출해도 거절. 사용 6, 잔액 14, 공급 1회 |

A→B와 B→A 모두 같은 결과였다. 대조군에서 둘째 `submit`의 반환값은 `rejected`지만 접수 전이므로 원장은 `approved`에 머물고 횟수는 0이다. 소유자가 두 원장을 동시에 볼 수 있는 단일 프로세스에서만 실험했다. 다른 프로세스의 동시 쓰기, 복원 후의 한도, 자동으로 공유되는 예산까지 보장한다는 근거는 없다.

<details>
<summary>C1 · 같은 상점에 두 승인 연결</summary>

```js
import assert from 'node:assert/strict'
import { createApprovalHost } from 'everlight-engine/interface'
import { openCounter, outcome, value } from './examples/interface-intent/shop-network.ts'

for (const [sequence, checkPeer] of [
  ['AB', false], ['BA', false], ['AB', true], ['BA', true]
]) {
  const counter = openCounter()
  try {
    value(counter.host.send('reprice', 3, 'Counter'))
    const limits = { coin: 8 }
    const steps = []
    for (const plan of sequence) {
      const binding = {
        scope: counter.host.session, generation: 4, clock: 'shop',
        intent: 'stockFour', revision: 3, plan, planRevision: 1, step: 'buyTwo',
        delegate: 'helper', actor: 'Ada', target: 'Counter',
        action: 'buy', value: 2,
        effects: ['cash.debit', 'stock.remove', 'items.add', 'supplied.emit']
      }
      const host = createApprovalHost({
        owner: 'Ada', binding, limits, expiresUs: 900_000,
        inspect() {
          const coin = counter.unitPrice() * binding.value
          const permitted = counter.ada.actions().some(a => a.id === binding.action)
          const other = checkPeer && steps.find(s => s.host !== host).host.read()
          const fits = !other || other.reserved.coin + other.spent.coin + coin <= limits.coin
          return {
            binding, timeUs: counter.host.tick, cost: { coin },
            allowed: permitted && fits,
            satisfied: counter.state().items >= 4
          }
        }
      })
      assert.ok(host.approve('Ada'))
      steps.push({ host, binding, request: 'R' + plan })
    }
    function totals() {
      const records = steps.map(s => s.host.read())
      const sum = key => records.reduce((n, r) => n + r[key].coin, 0)
      return [sum('reserved'), sum('spent'), counter.state().cash]
    }
    const [one, two] = steps
    const send = (s, via = s.host) => via.submit('helper', s.request, s.binding).status
    assert.equal(send(one), 'accepted')
    assert.deepEqual(totals(), [6, 0, 20])
    assert.equal(send(two, one.host), 'conflict')
    assert.equal(one.host.submit('helper', two.request, one.binding).status, 'conflict')
    assert.deepEqual(totals(), [6, 0, 20])
    assert.equal(send(two), checkPeer ? 'rejected' : 'accepted')
    const trace = [totals()]
    for (const { host, binding, request } of steps) {
      if (host.read().status !== 'accepted') continue
      const result = host.commit(request, () => ({
        status: outcome(counter.order(binding.value).receipt)
      }))
      assert.equal(result.status, 'applied')
      trace.push(totals())
    }
    if (checkPeer) {
      assert.equal(send(two), 'rejected')
      assert.deepEqual([two.host.read().status, two.host.read().requests], ['approved', 0])
      assert.deepEqual(trace, [[6, 0, 20], [0, 6, 14]])
      assert.deepEqual(counter.outputs, [2])
    } else {
      assert.deepEqual(trace, [[12, 0, 20], [6, 6, 14], [0, 12, 8]])
      assert.deepEqual(counter.state(), { stock: 4, cash: 8, items: 4 })
      assert.deepEqual(counter.outputs, [2, 2])
    }
    console.log(sequence, checkPeer, trace)
  } finally {
    counter.close()
  }
}
```

</details>

## 접수 전후와 변경 직전

[상점의 기본 승인](../../../examples/interface-intent/shop.ts#L227)으로 돌아간다. 단가 4, 수량 2, 승인 기한 900,000µs, 목표 기한 1,000,000µs다. 각 행은 새 게임에서 시작한다. [취소와 회수](../../../packages/engine/src/interface/approval.ts#L122)는 같은 함수를 거쳐 중단 원인을 따로 남기지 않는다.

| 순서 | 원장 상태 | 접수 횟수 | 예약 / 사용 | 공급 |
| --- | --- | ---: | ---: | ---: |
| 승인 → 취소 → 제출 시도 | `cancelled`, 제출은 `conflict` | 0 | 0 / 0 | 0 |
| 접수 → 취소 → 실행 시도 | `cancelled` | 1 | 0 / 0 | 0 |
| 접수 → 권한 회수 → 실행 시도 | `cancelled` | 1 | 0 / 0 | 0 |
| 접수 → 계획 판본 변경 → 실행 시도 | `rejected` | 1 | 0 / 0 | 0 |
| 접수 → 재접속 → 900,000µs에 실행 시도 | `rejected` | 1 | 0 / 0 | 0 |
| 접수 → 재접속 → 899,999µs에 실행 → 취소 시도 | `applied`, 취소는 거절 | 1 | 0 / 8 | 1 |

재접속은 500,000µs에 했다. 연결의 `epoch`가 바뀌어도 승인 호스트는 같았다. 기한과 계획 판본은 [변경 직전](../../../packages/engine/src/interface/approval.ts#L157)에 대조한다. 만료 시각에 도달한 직후에도 예약은 8이었다. 이 입력에서는 실행 시도가 거절될 때 해제됐다.

<details>
<summary>C2 · 취소·회수·기한의 경계 여섯 가지</summary>

```js
import assert from 'node:assert/strict'
import { openShop } from './examples/interface-intent/shop.ts'

for (const [event, expected, count, paid] of [
  ['before', 'cancelled', 0, 0],
  ['after', 'cancelled', 1, 0],
  ['revoke', 'cancelled', 1, 0],
  ['edit', 'rejected', 1, 0],
  ['expires', 'rejected', 1, 0],
  ['lastTick', 'applied', 1, 8],
]) {
  const shop = openShop()
  try {
    const order = shop.propose()
    const a = order.approval
    assert.ok(a.approve('Ada'))
    if (event === 'before') assert.ok(a.cancel('Ada'))
    const receipt = order.submit('helper', 'R1')
    assert.equal(receipt.status, count ? 'accepted' : 'conflict')
    assert.equal(a.read().reserved.coin, 8 * count)
    if (event === 'after') assert.ok(a.cancel('Ada'))
    if (event === 'revoke') assert.ok(a.revoke('Ada'))
    if (event === 'edit') order.current.planRevision++
    if (event === 'lastTick' || event === 'expires') {
      const epoch = shop.counter.epoch
      shop.counter.poll(500_000)
      shop.counter.reconnect()
      assert.notEqual(shop.counter.epoch, epoch)
      shop.counter.poll(event === 'expires' ? 900_000 : 899_999)
      assert.equal(shop.propose(), order)
      assert.equal(a.read().reserved.coin, 8)
    }
    order.execute('helper', 'R1')
    const r = a.read()
    assert.deepEqual([r.status, r.requests, r.reserved.coin, r.spent.coin],
      [expected, count, 0, paid])
    assert.equal(shop.counter.state().cash, 20 - paid)
    assert.deepEqual(shop.counter.outputs, paid ? [2] : [])
    assert.equal(a.cancel('Ada'), false)
    console.log(event, r.status, r.requests, r.reserved.coin, r.spent.coin)
  } finally {
    shop.close()
  }
}
```

</details>

## 원요청을 넘기던 중 취소

[P2의 인계](../../../examples/interface-intent/bound-live.ts#L117)는 승인과 제출, 실제 주문을 마친 뒤 영수증 참조를 발급한다. 응답을 잃은 시점에 이미 상점 잔액은 12다. 이때 취소와 회수는 모두 거절되고 원장은 예약 8·사용 0을 유지한다. P2에 노출된 [호출](../../../packages/engine/src/interface/public.ts)은 취소를 제공하지 않아 평가자가 원래 소유자의 승인 객체로 중단을 요청했다.

의도 3판에서 4판으로, 계획 P2에서 P3으로 바꾼 뒤 재접속하고 두 기한을 지났다. [공개 조회와 정산의 권한 검사](../../../packages/engine/src/interface/host.ts#L193)에서 제어 권한이 있는 Ada도 재접속 전후에 자기 영수증을 읽을 수 있었지만 정산은 거절됐다. 원래 도우미가 두 번 확인해도 실제 정산 호출은 한 번이었다. **지출 8은 기존 3판·계획 P2에 남고 공급은 1회**다. 현재 예제는 원래 주문 객체를 계속 보유한다. [방만 다시 여는 경우](p3-recovery.ko.md)와 구분해야 한다.

<details>
<summary>C3 · 응답 유실, 원장 중단 시도, 판본 변경, 재접속과 늦은 확인</summary>

```js
import assert from 'node:assert/strict'
import { openExample } from './examples/interface-intent/bound-live.ts'

const game = openExample({ loseReply: true })
try {
  const ref = game.delegate()
  const order = game.shop.propose()
  const { counter } = game.shop
  const ada = game.connect('Ada', true)
  const helper = game.connect('helper', true)
  const read = { op: 'request', ref }
  const settle = { op: 'confirm', ref }
  function ledger() {
    const r = order.approval.read()
    return [r.revision, r.status, r.requests, r.reserved.coin, r.spent.coin]
  }
  const pending = [3, 'unknown', 1, 8, 0]
  assert.deepEqual(ledger(), pending)
  assert.equal(counter.state().cash, 12)
  assert.equal(ada.call(read).value.status, 'unknown')
  assert.equal(ada.call(settle).error.code, 'permission.denied')
  assert.equal(order.approval.cancel('Ada'), false)
  assert.equal(order.approval.revoke('Ada'), false)
  order.current.revision++
  order.current.plan = 'P3'
  counter.reconnect()
  counter.poll(1_100_000)
  assert.equal(ada.call(read).value.status, 'unknown')
  assert.equal(ada.call(settle).error.code, 'permission.denied')
  assert.deepEqual(ledger(), pending)
  assert.equal(game.stats().confirmations, 0)
  for (let i = 0; i < 2; i++)
    assert.deepEqual(helper.call(settle), { ok: true, value: { ref, status: 'applied' } })
  assert.equal(game.stats().confirmations, 1)
  assert.equal(ada.call(read).value.status, 'applied')
  const original = order.report().request
  assert.deepEqual([original.revision, original.plan], [3, 'P2'])
  assert.deepEqual(ledger(), [3, 'applied', 1, 0, 8])
  assert.equal(order.submit('helper', 'R2').status, 'conflict')
  assert.deepEqual(counter.outputs, [2])
  assert.deepEqual(counter.state(), { stock: 6, cash: 12, items: 2 })
  console.log(pending, ledger(), game.stats().confirmations)
} finally {
  game.close()
}
```

</details>

여기서 확인한 중단 시점은 접수 전, 접수 후 변경 전, 변경 후 응답 미확인이다. 쓰기 도중 다른 프로세스가 권한을 회수하거나 인계를 가로채는 시험은 하지 않았다.
