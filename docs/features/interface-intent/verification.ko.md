# 02 Max · 구매와 회복의 판정 사례

[제안서 보강본](proposal-v2.ko.md) · [01 분석의 실험 10건](analysis.ko.md#재현-방법) · [실행 방법](#실행-방법)

**2026-12-26** · 첫 번째 검사는 기존 엔진의 상점 예제, 네트워크 호스트와 복제본을 사용한다. 두 번째와 세 번째는 설계의 예상 결과를 확인하기 위한 작은 모형이다. 실행 중인 목표 관리와 위임은 아직 설계 단계다.

세 검사가 모두 통과했다. 상점에서는 정상·재고 소진·출력 오류를 재현했다. 판정 모형은 108가지 기록, 위임 모형은 48가지 처리 순서와 예약 중인 경우 한 건을 확인했다. [01의 실험과 회귀 검사](analysis.ko.md#재현-방법)도 다시 실행해 실험 10건, 기존 기초 실험 2건, 테스트 33개 파일 189건, 별도 CLI·에디터·MCP 통합 검사가 통과했다.

## 구매 확정과 표시 지연

[기존 구매 실험](analysis.ko.md#구매-직후의-세-가지-선택)에서 한 단계 더 확인했다. 보유량만 20Hz로 갱신한다. 명령 결과를 다시 조회하고 같은 요청을 재전송한다. 이어서 차이만 보내는 경로를 배제하기 위해 `poll(true)`로 **전체 스냅샷**을 받는다. 표의 시간은 수동으로 진행한 게임 시각이다.

| 주문 경로 | 영수증 | 직후 상점의 보유량 / 잔액 | 20ms 복제본의 보유량 / 잔액 | 50ms 복제본의 보유량 / 잔액 | 출력 콜백 |
| --- | --- | --- | --- | --- | ---: |
| 정상 | 성공 | 2 / 12 | 0 / 12 | 2 / 12 | 1회 |
| 접수 전 재고 소진 | 오류 · `committed: false` | 0 / 20 | 0 / 20 | 0 / 20 | 0회 |
| 출력 콜백에서 오류 | 오류 · `committed: true` | 2 / 12 | 0 / 12 | 2 / 12 | 1회 |

세 경우 모두 `processed`는 1이다. 20ms에 받은 보유량의 표본 시각은 0이고 50ms에는 50,000µs였다. [`Replica.authoritative`](../../../packages/engine/src/network/client.ts#L168)도 복제본이 마지막으로 받은 서버 표본을 읽는다. 따라서 **오류 여부만으로 재구매하거나, 전체 패킷 도착만으로 목표를 다시 판단할 수 없다.** 재전송과 확인은 첫 결과를 그대로 반환했다.

보강본의 [목표 정의](proposal-v2.ko.md#정의와-실행을-나눈다)와 [승인](proposal-v2.ko.md#권한과-승인)에서 조건식과 계획의 첫 명령을 읽어 현재 엔진에 전달했다. 새 정의 전체는 기존 시나리오 스키마가 받지 않는 것도 검사한다. 출력 오류 경로에서 [판정 기록 예시](proposal-v2.ko.md#주문-한-건의-판정-기록)의 참조를 대조하고 보유량·소비액·재고·출력 수를 실측값과 비교한다.

실험에서는 Ada가 직접 호출한다. 도우미의 신원과 승인, 확정 순번은 예시 안에서만 대조한다. `host.read` 직전에는 상태를 바꿀 다른 명령을 끼우지 않았다. v1의 검사 범위는 기존 명령과 결과, 상태 복제까지다.

<details>
<summary>상점에서 세 경로 실행</summary>

```js
import assert from 'node:assert/strict'
import { compileNetwork, hz, replica } from './packages/engine/src/network/index.ts'
import { compileDomain } from './packages/engine/src/domains/index.ts'
import { intentSchema } from './packages/engine/src/intent/index.ts'
import { atLeast } from './packages/engine/src/composition/index.ts'
import { trading, counter, items, cash, stock } from './tests/network-counter.ts'

const ok = r => { assert.ok(r.ok, r.error?.code); return r.value }
assert.equal(intentSchema.safeParse(definition).success, false)
const { target, goal: { condition } } = definition
assert.deepEqual(condition, atLeast(items, 2))
const goal = ok(compileDomain(trading).game.predicate(target, condition))
assert.deepEqual(goal.reads, ['Counter.items'])
const step = approval.plan.steps[0]
for (const path of ['ok', 'rejected', 'lostAck']) {
  const spec = counter()
  spec.fields.find(f => f.signal.component === 'items').policies.push(hz(20))
  const outputs = []
  const host = compileNetwork(spec).server('Shop', {onEmit(o) {
    outputs.push(o.value)
    if (path === 'lostAck') throw Error('no acknowledgement')
  }})
  const ada = replica('Ada')
  try {
    ok(ada.accept(ok(host.join('Ada'))))
    if (path === 'rejected') ok(host.send('emptyStock', 0, 'Counter'))
    const before = [cash, items, stock].map(f => host.read(f))
    const buy = ok(ada.act(step.action, step.value))
    const receipt = ok(host.receive('Ada', buy))
    const confirmed = ok(host.exchange('Ada', ada.confirm(buy)))
    assert.deepEqual(confirmed.receipt, receipt)
    assert.deepEqual(ok(host.receive('Ada', buy)), receipt)
    const applied = path !== 'rejected'
    assert.equal(receipt.result.ok, path === 'ok')
    if (!receipt.result.ok) {
      assert.equal(receipt.result.error.context.committed, applied)
      assert.equal(receipt.result.error.code,
        applied ? 'network.actionFailed' : 'network.actionRejected')
    }
    assert.deepEqual([host.read(items), host.read(cash)], applied ? [2, 12] : [0, 20])
    assert.equal(ok(goal.evaluate({read: f => host.read(f)})), applied)
    if (path === 'lostAck') {
      const { request, result, observation, evaluation, delivery } = evidence
      for (const k of ['scope', 'intent', 'target']) assert.deepEqual(evidence[k], approval[k])
      assert.equal(evidence.clock, definition.goal.window.clock)
      assert.deepEqual([request.approval, request.step, request.caller],
        [approval.id, step.id, approval.delegate])
      assert.deepEqual([result.request, delivery.request], [request.id, request.id])
      assert.deepEqual([result.status, delivery.status], ['applied', 'failed'])
      assert.equal(observation.commit, result.commit)
      assert.deepEqual([observation.atUs, result.atUs, receipt.tick], [0, 0, 0])
      assert.equal(observation.quality, 'confirmed')
      assert.equal(observation.values['Counter.items'], host.read(items))
      const debit = before[0] - host.read(cash)
      assert.deepEqual(result.effects, {
        'cash.debit': debit, 'items.add': host.read(items) - before[1],
        'stock.remove': before[2] - host.read(stock), 'supplied.emit': outputs.length
      })
      assert.deepEqual(evaluation.evidence, [observation.id, request.id])
      assert.deepEqual(evaluation.usage, {requests: 1, coin: debit})
      assert.ok(debit <= definition.limits.coin)
      assert.deepEqual([evaluation.goal, evaluation.verdict], ['met', 'met'])
    }
    for (const t of [0.02, 0.05]) {
      ok(host.advanceTo(t))
      const frame = ok(host.exchange('Ada', ada.poll(true)))
      ok(ada.accept(frame))
      const sample = frame.fields.find(f => f.field === 'Counter.items')
      assert.equal(frame.kind, 'snapshot')
      assert.equal(ada.processed, buy.sequence)
      assert.equal(ada.read(cash), applied ? 12 : 20)
      const visible = t === 0.05 && applied
      assert.equal(sample.tick, t === 0.05 ? 50000 : 0)
      assert.equal(ada.authoritative(items), visible ? 2 : 0)
      assert.equal(ok(goal.evaluate({read: f => ada.read(f)})), visible)
    }
    assert.deepEqual(outputs, applied ? [2] : [])
  } finally { host.dispose() }
}
```

</details>

## 도달과 유지의 반례

[같은 시각에 피해와 회복이 일어난 사례](evaluation.ko.md)에서 시작·첫 입력 뒤·둘째 입력 뒤의 세 경계를 본다. 조건은 체력 80점 이상이다. 누락을 `null`로 표현한다.

| 관측한 체력 | 구간을 닫은 뒤 도달 | 구간을 닫은 뒤 유지 |
| --- | --- | --- |
| 80 → 60 → 80 | 달성 | 미달 |
| 80 → 누락 → 80 | 달성 | 판정 불가 |
| 60 → 누락 → 70 | 판정 불가 | 미달 |

세 경계에 참·거짓·누락을 배치한 27가지 기록에 도달과 유지, 진행 중과 종료를 조합한다. 각 기록에서 누락을 참과 거짓으로 모두 채운 다음, 구간이 열려 있으면 미래의 경계가 참인 경우와 거짓인 경우를 추가한다. **가능한 기록이 모두 같은 결론인지** 직접 세어 [판정 규칙](proposal-v2.ko.md#판정과-종료를-분리한다)과 대조한다. 총 108개 조합이다. 별도 비용 제약과 여러 시계의 변환은 포함하지 않는다.

<details>
<summary>증거를 이용한 판정과 가능한 기록의 전수 비교</summary>

```js
import assert from 'node:assert/strict'

// null은 읽지 못한 필수 경계다. closed이면 더 복구할 수 없다고 가정한다.
function judge(mode, seen, closed) {
  const witness = mode === 'reach'
  if (seen.includes(witness)) return witness ? 'met' : 'missed'
  if (!closed) return 'pending'
  if (seen.includes(null)) return 'unknown'
  return witness ? 'missed' : 'met'
}
const rows = (n, alphabet) => n === 0 ? [[]] :
  rows(n - 1, alphabet).flatMap(row => alphabet.map(x => [...row, x]))
const complete = rows(3, [true, false])
let checked = 0
for (const mode of ['reach', 'maintain']) {
  for (const seen of rows(3, [true, false, null])) {
    const possible = complete.filter(row => seen.every((v, i) => v === null || v === row[i]))
    for (const closed of [false, true]) {
      const histories = closed ? possible : possible.flatMap(row => [[...row, true], [...row, false]])
      const results = new Set(histories.map(row =>
        mode === 'reach' ? row.some(Boolean) : row.every(Boolean)))
      const expected = results.size === 1 ? (results.has(true) ? 'met' : 'missed') :
        (closed ? 'unknown' : 'pending')
      assert.equal(judge(mode, seen, closed), expected)
      checked++
    }
  }
}
assert.equal(checked, 108)
assert.equal(judge('maintain', [true, false, true], true), 'missed')
assert.equal(judge('maintain', [true, null, true], true), 'unknown')
assert.equal(judge('reach', [false, null, true], true), 'met')
```

</details>

## 위임이 바뀌는 순서

[승인 예시 `A9`](proposal-v2.ko.md#권한과-승인) 한 건에 두 요청이 도착한다. 호스트가 요청을 순서대로 처리한다고 가정한다. 취소와 권한 회수, 승인 만료, 가격 상승, 목표가 이미 충족된 상황, 의도 수정, 세대 교체, 계획 수정, 수량 변경, 수임자 교체, 대상 교체, 효과 추가를 각각 적용한다.

| 확정과 변경 순서 | 예상 결과 |
| --- | --- |
| 두 요청이 들어오고 변경을 확정한 뒤 구매를 시도 | 첫 요청만 접수된다. 적용 0건, 지출 0, 예약 해제 |
| 첫 구매 확정 뒤 변경, 이어서 두 번째 요청 | 적용 1건, 지출 8, 추가 지출 0 |
| 확정 소식이 아직 없음 | 적용 결과를 추정하지 않는다. 예약액 8 유지 |

처음 두 행은 12가지 변경 × 두 도착 순서 × 두 확정 순서로 48개 경우다. 마지막 행은 별도로 확인한다. 예약으로 8을 잡아 둔 구매의 가격이 10으로 바뀌면 상한을 넘기므로 차단한다. 수량을 2에서 1로 줄여도 사용자가 승인한 행동이 달라져 차단한다.

아래 코드는 **한 승인과 한 단계에 한정한 순차 모형**이다. `now.binding`은 호스트가 현재 실행하려는 내용을 승인 당시와 같은 형식으로 정리한 값이다. 인증·권한 결정은 외부 입력으로 가정한다. 실제 동시 요청, 영속 저장, 권한 제공자, 네트워크 장애 복구를 구현하거나 검증하지 않는다.

<details>
<summary>접수, 확정 전 재검사와 지출 대조</summary>

```js
import assert from 'node:assert/strict'
import { isDeepStrictEqual as same } from 'node:util'

assert.equal(approval.intent.definition, [definition.id, definition.version].join('@'))
assert.equal(approval.target, definition.target)
assert.deepEqual(approval.limits, definition.limits)
assert.equal(approval.limits.requests, 1)
assert.ok(definition.methods.includes(approval.plan.steps[0].action))
assert.equal(approval.expires.clock, definition.goal.window.clock)
assert.ok(approval.expires.atUs < definition.goal.window.throughUs)

// 호스트가 보관하는 승인과 현재 집행 조건을 분리한다.
function replay(order, update) {
  const now = { binding: structuredClone(approval), allowed: true, stopped: false,
    time: 0, price: 4, satisfied: false }
  const cap = approval.limits.coin
  const cost = () => now.binding.plan.steps[0].value * now.price
  const permitted = () => now.allowed && !now.stopped && !now.satisfied &&
    now.time < approval.expires.atUs && same(now.binding, approval)
  let accepted, held = 0, spent = 0, applied = 0, closed = false
  for (const event of order) {
    if (event === 'change') update(now)
    if (event === 'submit1' || event === 'submit2') {
      if (!accepted && permitted() && cost() <= cap) {
        accepted = event
        held = cost()
      }
    }
    if (event === 'commit' && accepted && !closed) {
      if (permitted() && cost() <= held) {
        spent += cost()
        applied++
      }
      held = 0
      closed = true
    }
    assert.ok(held + spent <= cap && applied <= 1)
  }
  return [accepted, applied, spent, held]
}
const changes = [
  n => { n.stopped = true }, n => { n.allowed = false },
  n => { n.time = approval.expires.atUs }, n => { n.price = 5 },
  n => { n.satisfied = true }, n => { n.binding.intent.revision++ },
  n => { n.binding.scope.generation++ }, n => { n.binding.plan.revision++ },
  n => { n.binding.plan.steps[0].value = 1 }, n => { n.binding.delegate = 'other' },
  n => { n.binding.target = 'other' }, n => { n.binding.effects.push('extra') }
]
for (const change of changes) {
  for (const [first, second] of [['submit1', 'submit2'], ['submit2', 'submit1']]) {
    assert.deepEqual(replay([first, second, 'change', 'commit', 'commit'], change),
      [first, 0, 0, 0])
    assert.deepEqual(replay([first, 'commit', 'change', second, 'commit'], change),
      [first, 1, 8, 0])
  }
}
assert.deepEqual(replay(['submit1', 'submit2']), ['submit1', 0, 0, 8])
```

</details>

## 실행 방법

Node.js 22.16.0, 기준 커밋 `708aa0f936d4`와 2026-12-26 작업 트리에서 확인했다. 저장소 루트에서 아래 명령을 실행한다. 보강본의 목표·승인·판정 기록을 파싱해 각 블록에 넣는다. 엔진 코드를 수정하거나 생성하지 않는다.

```sh
python3 - <<'PY'
import json, re, subprocess
from pathlib import Path
root = Path('docs/features/interface-intent')
def blocks(name, language):
    doc = (root / (name + '.ko.md')).read_text()
    return re.findall(r'^```' + language + r'\n(.*?)\n```$', doc, re.M | re.S)
definition, approval, evidence = map(json.loads, blocks('proposal-v2', 'json'))
data = 'const [definition, approval, evidence] = ' + json.dumps([definition, approval, evidence]) + '\n'
cases = blocks('verification', 'js')
assert len(cases) == 3
for label, code in zip(['shop', 'goals', 'approval'], cases):
    subprocess.run(['node', '--import', 'tsx', '--input-type=module'],
                   input=data + code, text=True, check=True)
    print(label, 'OK', flush=True)
PY
```
