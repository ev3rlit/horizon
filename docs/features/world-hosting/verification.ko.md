# World Hosting 제안의 근거와 재현 절차

[설계 제안서](proposal.ko.md) · [기존 Network 가이드](../../guides/gameplay/network.ko.md) · [Execution 확정 규칙](../execution/contract.ko.md#5-한-번의-확정과-실패) · [멀티 월드 시뮬레이션 검토](../multi-world-runtime/simulation-verification.ko.md)

**2026-12-26 · 기존 동작 검증.** 저장소 루트, Node.js 24.18.0, 설치된 의존성으로 실행했다. 기준 커밋은 `708aa0f9`이며 작업 트리의 미커밋 [Execution](../../../packages/engine/src/execution/index.ts), [월드 연결](../../../packages/engine/src/worlds/execution.ts), [스케줄러](../../../packages/engine/src/worlds/execution-scheduler.ts)와 관련 시험을 포함한다. 커밋만 받은 사본에서는 먼저 이 파일들의 존재와 내보내기를 확인한다.

## 관측한 차이

| 대조 | 고정한 입력과 관측값 | 설계에 미치는 영향 |
| --- | --- | --- |
| ① 같은 상점의 두 실행 | 잔액 20, 단가 4, 수량 2. 같은 구매 요청을 서버에 두 번 보내도 잔액은 12다. 별도로 연 월드의 잔액은 20이다. 같은 구매 사건을 월드에 한 번 게시하면 첫 스텝의 입력 처리 중 시각 0에 `supplied`를 내고 8,333 µs에 잔액 12로 끝난다. 한 번 더 게시하고 진행하면 4가 된다. | 같은 게임 선언에서 시작한 두 인스턴스는 상태를 공유하지 않는다. 명령의 중복 확인은 내부 사건으로 바꾸기 전에 한다. |
| ② 같은 시계를 쓰는 방 둘 | 120 Hz인 두 방에 공유 런타임이 100 ms를 받으면 각각 12스텝이다. 같은 경과 시간을 방 수만큼 두 번 주면 각각 24스텝이다. | 호스트가 같은 시간을 중복 지급한 대조군이다. 런타임의 경과 시간 호출을 방 순회 밖에 둔다. |
| ③ 같은 잔액, 다른 복원 | 게임 저장과 방 저장 모두 잔액 12다. 새 게임 서버의 확인은 `network.unprocessed`다. 복원한 방은 옛 연결의 쓰기를 거절하지만 새 연결에서 원래 영수증을 찾는다. 미확인 출력 1건이 남고 Bo는 재고만 본다. | 게임 상태만으로 명령의 실행 여부를 추론할 수 없다. 재접속 후 원래 명령과 결과를 연결해야 한다. |
| ④ 예산으로 끊긴 100 ms | 첫 호출은 8,333 µs까지 1회 확정한다. 새 번호는 `execution.pending`이다. 같은 요청으로 11회 더 확정하면 120·60·10 Hz 작업은 12·6·1회다. 완료 요청의 재전달은 새 통지 0건이다. 새 세대의 복원은 성공하고 진행 이력이 있는 월드의 스케줄러 등록은 `world.owner`로 거절된다. | 12번의 시각 확정, 작업 19회, 외부 요청 한 건을 구분한다. 응답 보관과 스케줄러 재연결은 별도로 필요하다. |
| ⑤ 출력 뒤 같은 스텝의 실패 | 100 ms 스텝 도중 10 ms에 `passed`가 구독자에게 도착한 뒤 20 ms에 실패한다. 상태는 `failed`, 완료 스텝은 0이고 저장은 거절된다. | 구독 알림을 받은 시점에 영구 보상이나 네트워크 최종 응답을 발행하면 안 된다. |

①은 [상점 규칙과 공개 정책](../../../tests/network-counter.ts)을 그대로 쓴다. 월드에서 `purchaseItem`을 직접 게시하는 부분은 두 내부 사건을 의도적으로 만든 대조군이다. 라이브 클라이언트는 `buy` 권한만 가져야 한다. ③은 메모리 저장소에서 방을 다시 연다. 실제 프로세스 종료와 디스크 복원은 아래 별도 HTTP 시험이 다룬다.

④는 주기별로 카운터만 증가시키는 순수 작업을 쓴다. 시각 배분과 확정 횟수를 검사하며 물리나 전투 로직의 동등성은 이 실험에서 다루지 않는다.

## 다섯 대조 실험

다음 블록은 기존 소스만 사용한다. 경로를 보존하기 위해 저장소 루트의 표준 입력에서 실행한다. 관측값과 다르면 해당 검사가 실패한다.

```sh
node --import tsx --input-type=module <<'JS'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { counter, cash, stock, items } from './tests/network-counter.ts'
import { compileNetwork } from './packages/engine/src/network/index.ts'
import { memoryStore } from './packages/engine/src/persistence/index.ts'
import { frequency, entity, game, component, when, at, seconds, emit, fail } from './packages/engine/src/composition/index.ts'
import { compileExecution } from './packages/engine/src/execution/index.ts'
import { compileWorlds, openExecutionWorld, createExecutionScheduler } from './packages/engine/src/worlds/index.ts'

function get(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function fails(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}
const spec = counter()
const net = compileNetwork(spec)
const worlds = source => compileWorlds({ version: 1, definitions: [
  { id: 'Store', game: spec.game, clock: { source, hz: 120 } }
] }).create()
const join = { kind: 'join', version: 1 }
const buy = ({session, epoch}) => ({
  kind: 'act', version: 1, session, epoch, sequence: 1, id: 'buy', value: 2
})
const confirm = ({session, epoch}, request) => ({
  kind: 'confirm', version: 1, session, epoch, request
})

test('같은 게임의 서버와 월드에 서로 다른 시점과 중복 규칙이 있다', () => {
  const host = net.server('shop')
  const live = worlds('manual')
  try {
    const h = live.instantiate('Store', 'shop', 71)
    live.start(h)
    const order = buy(get(host.exchange('Ada', join)))
    const receipt = get(host.exchange('Ada', order))
    assert.equal(receipt.tick, 0)
    assert.equal(receipt.result.ok, true)
    assert.deepEqual(get(host.exchange('Ada', order)), receipt)
    fails(host.exchange('Ada', {...order, value: 1}), 'network.conflict')
    assert.deepEqual([host.read(cash), live.read(h, cash)], [12, 20])
    const target = live.entity(h, 'Counter')
    const supplied = []
    live.subscribe(h, ({output}) => { if (output.name === 'supplied') supplied.push(output.time) })
    live.post(h, 'purchaseItem', 2, target)
    assert.deepEqual([live.inspect(h).pending, live.read(h, cash)], [1, 20])
    live.step(h)
    assert.deepEqual([live.snapshot(h).simulation.tick, live.read(h, cash)], [8333, 12])
    assert.deepEqual(supplied, [0])
    live.post(h, 'purchaseItem', 2, target)
    live.step(h)
    assert.deepEqual([live.read(h, cash), live.read(h, stock), live.read(h, items)], [4, 4, 4])
    assert.equal(host.read(cash), 12)
    const reset = live.reset(h)
    assert.notEqual(reset.generation, h.generation)
    assert.throws(() => live.read({...reset}, cash), /world\.stale/)
  } finally { live.close(); host.dispose() }
})

test('공유 런타임을 방마다 진행하면 두 방에 시간이 중복 지급된다', () => {
  const live = worlds('realtime')
  try {
    const handles = ['A', 'B'].map(id => live.instantiate('Store', id, 71))
    handles.forEach(h => live.start(h))
    const steps = () => handles.map(h => live.inspect(h).steps)
    assert.deepEqual(live.advance(0.1, 'realtime'), [])
    assert.deepEqual(steps(), [12, 12])
    assert.deepEqual(live.advance(0.1, 'realtime'), [])
    assert.deepEqual(steps(), [24, 24])
  } finally { live.close() }
})

test('게임 저장과 방 저장은 유실된 응답을 다르게 처리한다', async () => {
  const rooms = net.rooms(memoryStore())
  const room = get(await rooms.create('store'))
  const order = buy(get(await room.exchange('Ada', join)))
  const paid = get(await room.exchange('Ada', order))
  const snapshot = room.snapshot()
  await room.close()
  const gameOnly = get(net.resume('standalone', snapshot))
  const next = get(await rooms.resume('store'))
  try {
    const plain = get(gameOnly.exchange('Ada', join))
    const restored = get(await next.exchange('Ada', join))
    assert.deepEqual([gameOnly.read(cash), next.read(cash)], [12, 12])
    fails(gameOnly.exchange('Ada', confirm(plain, order)), 'network.unprocessed')
    fails(await next.exchange('Ada', order), 'network.epoch')
    const before = next.revision
    assert.deepEqual(get(await next.exchange('Ada', confirm(restored, order))).receipt, paid)
    assert.equal(next.revision, before)
    assert.equal(next.outbox().length, 1)
    assert.equal(next.outbox()[0].output.name, 'supplied')
    const spectator = get(await next.exchange('Bo', join))
    assert.deepEqual(spectator.fields.map(f => f.field), ['Counter.stock'])
  } finally { gameOnly.dispose(); await next.close() }
})

test('Execution은 일부만 확정한 요청을 이어가며 원래 응답을 보관하지 않는다', () => {
  const rates = [120, 60, 10]
  const bindings = make => Object.fromEntries(rates.map(hz => ['step' + hz, make('step' + hz)]))
  const plan = get(compileExecution({
    version: 1, sources: {}, maps: {},
    root: { kind: 'group', id: 'arena', pause: 'inherit', inputs: {}, outputs: {},
      children: rates.map(hz => ({
        kind: 'unit', id: 'step' + hz, when: frequency(hz), work: 'step' + hz, clock: 'sim', reads: {}
      })) }
  }, { contracts: {}, work: bindings(key => ({
    inputs: {}, outputs: {}, writes: [key], effects: [], executor: 'cpu'
  })) }))
  const options = generation => ({
    scope: {id: 'A', generation}, state: bindings(() => 0),
    schema: z.strictObject(bindings(() => z.int())),
    work: bindings(key => state => ({state: {...state, [key]: state[key] + 1}}))
  })
  const w = get(openExecutionWorld(plan, options(1)))
  const request = {clock: 'sim', seq: 1, through: 100000}
  try {
    const part = get(w.advance({...request, maxTurns: 1}))
    assert.equal(part.waiting[0].reason, 'budget')
    assert.deepEqual([part.notices.length, w.read().at], [1, 8333])
    fails(w.advance({...request, seq: 2}), 'execution.pending')
    const tail = get(w.advance(request))
    assert.equal(tail.notices.length, 11)
    assert.deepEqual([w.read().at, w.read().tick], [100000, 12])
    assert.deepEqual(w.read().state, {step120: 12, step60: 6, step10: 1})
    assert.equal(get(w.advance(request)).notices.length, 0)
    const saved = get(w.snapshot())
    const restored = get(openExecutionWorld(plan, options(2), saved))
    try {
      assert.deepEqual(restored.read().state, w.read().state)
      fails(createExecutionScheduler([{world: restored, clock: 'sim'}]), 'world.owner')
    } finally { restored.dispose() }
  } finally { w.dispose() }
})

test('월드의 출력이 보였어도 해당 스텝 전체가 성공한 것은 아니다', () => {
  const gate = game(entity('Gate', component('open', 0),
    when(at(seconds(0.01)), emit('passed', 1)),
    when(at(seconds(0.02)), fail('gate.jam'))))
  const live = compileWorlds({version: 1, definitions: [
    {id: 'Gate', game: gate, clock: {source: 'manual', hz: 10}}
  ]}).create()
  const seen = []
  try {
    const h = live.instantiate('Gate', 'A')
    live.subscribe(h, ({output}) => seen.push(output.name))
    live.start(h)
    assert.throws(() => live.step(h), /gate\.jam/)
    assert.deepEqual(seen, ['passed'])
    assert.deepEqual([live.inspect(h).status, live.inspect(h).steps], ['failed', 0])
    assert.throws(() => live.snapshot(h), /world\.transition/)
  } finally { live.close() }
})
JS
```

## 관련 회귀 시험

```sh
npm run test:network
npm run test:world-runtime
node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts
```

| 실행 | 통과 | 확인한 범위 |
| --- | ---: | --- |
| 위 대조 실험 | 5 | 입력 시점, 중복, 시간 배분, 복구, 부분 확정과 출력 |
| `test:network` | 47 | [권한과 공격 판정](../../../tests/network-gameplay.test.ts), [저장 중단과 소유권 경쟁](../../../tests/composition-network-room.test.ts), [SQLite 기록 직후 프로세스 종료와 HTTP 재접속](../../../tests/network-room-http.test.ts) 등 |
| `test:world-runtime` | 106 | [경로 전달](../../../tests/multi-world-messages.test.ts), [월드 격리](../../../tests/multi-world.test.ts), [워커](../../../tests/multi-world-workers.test.ts), [Execution 월드](../../../tests/multi-world-execution.test.ts)와 [스케줄러](../../../tests/multi-world-execution-scheduler.test.ts) 등 |
| 별도 두 파일 | 27 | [실행 요청·소비·재시도](../../../tests/execution-clock.test.ts), [컨텍스트 복제](../../../tests/context-network.test.ts) |

첫 네트워크 실행에서는 샌드박스가 `127.0.0.1` 수신을 거절해 HTTP 시험 5개가 `listen EPERM`으로 실패했다. 같은 명령을 루프백 수신이 가능한 환경에서 다시 실행한 결과를 표에 적었다. 위 네 묶음의 최종 실패·건너뜀은 모두 0건이다.

### 브라우저 전송

위 180개 회귀 시험과 5개 대조 실험 외에 [브라우저 시험](../../../tests/network-browser.mjs)을 별도로 실행했다. macOS에 설치된 Chrome과 로컬 서버를 사용했다. 결과는 임시 폴더에 쓴다.

```sh
OUT="$(mktemp -d /private/tmp/everlight-hosting-XXXXXX)" CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run test:network:browser
```

**WebSocket과 로컬 WebRTC 데이터 채널 모두 통과했다.** 두 경로에서 최초 상태를 세 조각으로 받았고 `ship`에 서버 전용 인자 `unitCost`를 넣으면 클라이언트가 `network.argument`로 거절했다. 구매를 확인한 뒤 잔액 12와 보유 수량 2가 일치했다. 예측한 위치 8은 서버 값 5로 정정됐고 종료 후 처리 중인 요청은 0건이었다.

**검증 한계.** 이 기록은 현재 따로 동작하는 구성 요소의 결과다. [제안서의 통합 인수 시험](proposal.ko.md#acceptance), 실제 계정 인증과 공개망, gRPC 학습, 워커 간 라이브 이전, 처리량과 운영 비용은 이번 검증 범위에서 제외했다.

<a id="recovery-probe"></a>

## 저장형 방을 구현하기 전의 대조 · 2026-12-27

[H3 복원 설계](architecture.ko.md#h3)에서 미래 예약을 어디에 둘지 확인했다. 기준은 `da7c6369`의 제품 코드와 이 워크트리의 기존 Execution 소스다. 위 ①~⑤를 재실행해 모두 통과했다. 아래 시험은 Node.js 24.18.0에서 시드 71과 120 Hz를 쓴다.

상점과 결투의 게임 선언을 사용하고 13번째 스텝에 **동작이 없는 명령 한 건**을 예약한다. 여섯 경우 모두 예약 직후와 12번째 완료 뒤에 `world.unsupported`다. 13번째를 닫고 원래 소유자를 종료하면 JSON으로 왕복한 저장본을 새 런타임에서 읽어 다시 연결할 수 있다. 진행한 자동 시계 4개에서 기존 신규 등록은 `hosting.unsupported`, 예측 분기 6개에서 읽기 연결은 `world.isolated`다. 실제 구매와 유지 행동의 영속 복원은 [H3-D](development.ko.md#h3)에서 검증한다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { duel } from './tests/world-hosting/duel.ts'
import { counter } from './tests/network-counter.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
import { bindWorldInputs, captureWorld } from './packages/engine/src/worlds/capture.ts'
import { createTime } from './packages/engine/src/hosting/time.ts'

for (const [id, game] of [['Shop', counter().game], ['Duel', duel().game]]) {
  for (const source of ['manual', 'virtual', 'realtime']) {
    const plan = compileWorlds({ version: 1, definitions: [{ id, game, clock: { source, hz: 120 } }] })
    const hooks = { source, batch() {}, commit() {}, fail() {} }
    const owner = plan.create()
    let save
    try {
      const h = owner.instantiate(id, 'A', 71)
      owner.start(h)
      captureWorld(owner, h, [], () => {})
      const binding = bindWorldInputs(owner, h, hooks)
      binding.enqueue(1, 13)
      assert.throws(() => owner.snapshot(h), /world.unsupported/)
      if (source === 'manual') owner.step(h, 12)
      else owner.advance(0.1, source)
      assert.equal(owner.inspect(h).steps, 12)
      assert.throws(() => owner.snapshot(h), /world.unsupported/)
      if (source === 'manual') owner.step(h)
      else owner.advance(0.008333, source)
      save = owner.snapshot(h)
      assert.deepEqual([save.clock.steps, save.simulation.tick, save.clock.elapsed], [13, 108333, 108333])
    } finally { owner.close() }

    const restored = plan.create()
    try {
      const h = restored.restore(JSON.parse(JSON.stringify(save)), 'A')
      assert.deepEqual(restored.snapshot(h), save)
      captureWorld(restored, h, [], () => {})
      bindWorldInputs(restored, h, hooks)
      if (source !== 'manual')
        assert.throws(() => createTime(restored, [h], source, () => 0), /hosting.unsupported/)
      const fork = restored.fork(save, 'B')
      assert.throws(() => captureWorld(restored, fork, [], () => {}), /world.isolated/)
      console.log(id, source, save.clock.steps, save.simulation.tick, save.clock.elapsed)
    } finally { restored.close() }
  }
}
JS
```

출력 열은 게임·시계·완료 스텝·게임 시각(µs)·공급 시각(µs)이다.

```text
Shop manual 13 108333 108333
Shop virtual 13 108333 108333
Shop realtime 13 108333 108333
Duel manual 13 108333 108333
Duel virtual 13 108333 108333
Duel realtime 13 108333 108333
```

다음 두 명령은 각각 44개와 7개를 통과했다. 종료 코드 0, 건너뜀 0개다. 두 번째 명령에는 루프백 수신이 필요하다. v1 SQLite 재시작, 평가 워커와 H2의 시험은 이번 [통합 구현](prompt.ko.md#03-ultra-통합-구현)의 대조군이다.

```sh
node --import tsx --test tests/composition-network-room.test.ts tests/multi-world-{snapshot,fork,execution,execution-scheduler}.test.ts tests/world-hosting-{shop-acceptance,ingress-order,replay-boundary,execution-acceptance,manual-reference}.test.ts
node --import tsx --test tests/network-room-http.test.ts tests/multi-world-workers.test.ts tests/world-hosting-combat-acceptance.test.ts
```
