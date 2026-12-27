# P3 02 Max · 판정 사례와 수치 검산

[승인과 재계획](p3-contract.ko.md) · [예약과 정산](p3-settlement.ko.md) · [01 실행 기록](progress.ko.md#p3-01-실행-기록) · [03 시험 기준](development.ko.md#p3-공동-편집과-위임)

**03에서는 첫 차이가 난 시점의 기록을 비교한다.** 예를 들어 상점의 목표를 보유 2개로 낮추면 지금도 최종 지출은 6이다. 두 번째 접수 직후에는 12를 예약하므로 이 결과로 공동 예산이 지켜졌다고 판정할 수 없다.

## 판정에서 빠뜨리기 쉬운 차이

| 시험 | 두 실행을 구분하는 입력 | 관측할 첫 차이와 대조군 |
| --- | --- | --- |
| [P3-A](p3-contract.ko.md#p3-a--사람과-도우미가-같은-판본을-편집하는-절차) | 편집 전 실행 검토를 만들고 ① 패널만 이동 ② 같은 값 다시 저장 ③ 수량 변경 ④ 옛 값으로 되돌리기를 차례로 실행한다. ②와 ③ 사이에 3판 주문을 접수한다. | ①·②는 3판을 유지한다. ③은 4판이 발행되는 즉시 3판의 미전송 예약 8이 풀린다. 실행 직전까지 기다리면 실패다. ④는 5판이다. 변경 후 옛 승인으로 추가 접수·실행한 건수는 0이다. 별도 해안 예제에서 수정 권한이 한 경로에만 있으면 두 값 모두 유지한다. |
| [P3-B](p3-contract.ko.md#회복과-구매의-허용표) | 무료 회복소가 닫히는 시점을 첫 접수 전후로 바꾼다. 양쪽 모두 물약이 있고 마법의 예상 체력은 90이다. | 허용된 교체로 계획 1판이 2판으로 바뀐다. 새 `check` 성공 뒤 물약 1병을 예약한다. 1판의 `check`를 복사한 경우 실행 0건이다. 회복소 접수 후에는 닫혀도 물약·마나 소모 0이다. 위임을 끈 별도 직접 마법은 마나 1을 쓴다. |
| [P3-C](p3-settlement.ko.md#66과-44의-양쪽-순서) | 두 계획에 각각 유효한 승인을 주고 먼저 두 번 제출한다. 같은 위임에서 공존을 명시한 범위 동의로도 반복한다. 단가 3과 2, 제출 순서 A→B와 B→A를 조합한다. | 각 접수·취소·변경·정산 직후 원장을 읽는다. 두 번째 접수 직후 예약은 각각 6과 8이다. 승인 하나에 두 번호를 쓰는 별도 시험은 두 번째가 충돌이다. 이때는 단가 2에서도 한 번만 접수한다. |
| [P3-D](p3-settlement.ko.md#재접속과-복원-순서표) | 접수 직후·적용 후 대조 전·정산 직후에 각각 프로세스 내 참조를 버린다. 같은 방만 저장한 대조군과 비교한다. | 새 소유자의 첫 읽기에서 기한·횟수·금액을 대조한다. 미전송 인수 때 새 접수 0건, 미확인 때 예약 해제 0건, 정산 뒤 재확인 때 지출·지급 추가 0건이다. 원주문·비용을 잃은 저장본에는 확인된 사용액을 표시하지 않는다. |

### 같은 저장 번호에서 두 작업을 시작하는 경우

[두 계획에 변경과 복원이 겹칠 때](p3-settlement.ko.md#두-계획에-변경과-복원이-겹칠-때)의 순서를 고정하려면 지연 시간에 의존하지 않는다. 두 후보가 같은 저장 번호를 읽은 뒤 먼저 성공시킬 쓰기만 통과시킨다. 다음 쓰기가 충돌할 때 임시 출력이 노출되지 않았는지, 최신 확정본에서 다시 판단했는지 확인한다.

- **취소 또는 편집 대 구매.** 취소·편집이 먼저면 미전송 예약만 해제하고 구매는 0건이다. 구매가 먼저면 잔액과 출력이 이미 바뀌었다. 미확인 여부에 따라 정산 또는 대조만 남는다.
- **인수 대 구매.** 인수가 먼저면 이전 처리기의 후보를 버린다. 구매가 먼저면 새 소유자의 첫 조회부터 결과가 남아야 한다. 양쪽 모두 옛 연결로 다시 제출한 주문은 0건이다.
- **저장 직전·직후의 예외.** 전송하지 못했다는 사실을 증명하기 전에는 실행하지 않는다. 확정본을 다시 열어 성공한 마지막 쓰기를 기준으로 판정한다. 새 저장 형식의 합계·세대·비용 근거를 하나씩 누락시켜 재실행과 무근거 정산이 생기지 않는지 확인한다.

## 01의 실행값과 02의 계산을 대조하는 방법

저장소 루트에서 [01과 같은 빌드](p3-analysis.ko.md#재현-방법)를 사용한다. 아래 명령은 이 문서의 JavaScript를 실행한다. 01의 여섯 재현 입력은 기준 커밋 `0965a4fa`의 동작을 확인한다. 02의 경합표는 단가·수량·한도에서 별도로 계산한다. 03의 실제 제품 시험은 위 표를 새 경로로 실행해 판정한다. 향후 01의 공백이 해소된 뒤에는 과거 동작까지 유지할 필요가 없다.

```sh
awk '/^```js$/ {show=1; next} /^```$/ {show=0} show' docs/features/interface-intent/p3-cases.ko.md | node --input-type=module
```

<details>
<summary>고정 입력과 경합표 검산</summary>

```js
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

function run(name) {
  const args = ['--import', 'tsx', 'scripts/interface-intent/p3-' + name + '.mjs']
  return JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }))
}

const edit = run('edit')
assert.deepEqual(edit.coast.edited, {
  revision: 4,
  arguments: { targetRegion: 'east-coast', entityBudget: 8000 },
})
for (const x of [edit.detached, edit.ownerUpdated]) {
  assert.equal(x.edited.arguments.quantity, 1)
  assert.equal(x.beforeCommit.reserved.coin, 8)
}
assert.deepEqual([edit.detached.state.cash, edit.ownerUpdated.state.cash], [12, 20])
const { recovery: heal, binding } = run('delegation')
assert.deepEqual(heal.forecasts.map((x) => [x.method, x.hp]), [['potion', 80], ['spell', 90]])
assert.deepEqual(heal.applied.spent, { potions: 1, mana: 0 })
assert.equal(binding.acceptsRequires, false)

const budget = run('budget')
assert.equal(budget.limit, 8)
for (const { trace, goal } of [budget.ab, budget.ba]) {
  assert.equal(goal, 4)
  assert.equal(trace.findIndex((x) => x.reserved + x.spent > budget.limit), 1)
  assert.equal(trace[1].reserved, 12)
  assert.equal(trace.at(-1).cash, 8)
}
assert.deepEqual([budget.goalMet.trace[1].reserved, budget.goalMet.trace.at(-1).spent], [12, 6])

const doc = readFileSync('docs/features/interface-intent/p3-settlement.ko.md', 'utf8')
const rows = doc.split('\n').filter((s) => /^\| [23], /.test(s))
assert.equal(rows.length, 3)
for (const unit of [3, 2]) {
  for (const order of ['A→B', 'B→A']) {
    const row = rows.find((s) => s.startsWith('| ' + unit + ', ') && s.includes(order))
    assert.ok(row)
    const q = unit * 2
    const n = Math.min(2, Math.floor(8 / q))
    const triples = Array.from(row.matchAll(/(\d+) \/ (\d+) \/ (\d+)/g),
      ([, a, b, c]) => [Number(a), Number(b), Number(c)])
    assert.deepEqual(triples, [
      [1, q, 0], [n, q * n, 0], [n, q * (n - 1), q], [n, 0, q * n],
      [20 - q * n, 2 * n, 8 - 2 * n],
    ])
    assert.ok(row.includes(JSON.stringify(Array(n).fill(2))))
    if (n === 1) {
      const [first, second] = order.split('→')
      assert.ok(row.split('|')[2].includes(first))
      assert.ok(row.split('|')[3].includes(second + ' 예산 거절'))
    }
  }
}

const order = run('order')
assert.deepEqual(order.reconnect.map((x) => [x.timeUs, x.after.spent]), [[899999, 8], [900000, 0]])
assert.deepEqual(order.late[0].unresolved, order.late[1].unresolved)
assert.deepEqual(order.late.map((x) => x.price), [3, 4])
for (const { request, price, trace, outputs, confirmedAtUs } of order.late) {
  assert.deepEqual([request.id, request.revision, confirmedAtUs], ['R1', 3, 1000001])
  assert.deepEqual(outputs, [2])
  const cost = price * outputs[0]
  assert.deepEqual(trace.map(({ owner, cash, displayedSpend }) =>
    [owner.reserved, owner.spent, cash, displayedSpend]), [
    [8, 0, 20, null], [8, 0, 20 - cost, null], [0, cost, 20 - cost, cost],
  ])
}

const { accepted, applied } = run('recovery')
for (const stage of [accepted, applied]) {
  assert.equal(stage.sameBytesAsUndelegated, true)
  assert.deepEqual(stage.runs.map((r) => r.history.request), ['R1', 'R2'])
  for (const { restored } of stage.runs) assert.equal(restored.stale, 'network.epoch')
}
assert.deepEqual([applied.snapshot.cash, applied.snapshot.confirm], [12, 'network.unprocessed'])
const room = run('room')
assert.deepEqual([room.paid.cash, room.repeated.cash], [12, 4])
console.log('P3 02: 6 baseline runs, 4 budget cases, 2 late costs')
```

</details>
