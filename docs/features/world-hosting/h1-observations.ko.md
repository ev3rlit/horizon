# H1-01 구매와 출력의 재현 기록

**재전송을 처음 구별할 수 없게 되는 곳은 월드에 사건을 넣기 전이다.** v1에서 한 요청을 두 번 전송하면 잔액은 12다. 명령 번호를 버리고 사건을 두 번 넣으면 잔액은 4다. 월드에 게시된 두 사건만으로는 실제 구매가 두 번이었는지 알 수 없다.

2026-12-26, `world-hosting`의 `2cc15059`에서 [기존 상점](../../../tests/network-counter.ts)과 수동 시계를 사용했다. 아래 다섯 블록은 저장소 루트에서 Node.js 24.18.0으로 각각 실행한 관찰 명령이다. 시드 71을 사용했고 각 종료 코드는 0이다. 출력값은 게임이 실제로 한 일을 나타낸다. H1의 시간 지정 명령 API는 아직 없다. 표의 세 숫자는 재고·잔액·물품 순서다.

## 기존 대조 실험을 다시 실행한 결과

[기존 다섯 대조 실험](verification.ko.md#다섯-대조-실험)의 셸 블록 전체를 그대로 실행했다. 이 명령은 현재 워크트리의 미커밋 Execution 경로도 사용한다. 5개 통과, 실패·건너뜀 0개, 종료 코드 0이다. 아래 추가 실험은 기존 블록과 따로 실행했다.

| 실험 | 확인한 입력과 결과 |
| --- | --- |
| ① | 같은 구매 2개를 v1에 재전송해도 원래 시각 0 영수증과 잔액 12다. 별도 월드는 게시 직후 잔액 20, 대기 1건이다. 첫 진행 후 잔액 12, 재게시하고 다시 진행하면 4다. |
| ③ | 잔액 12인 저장본 두 종류를 복원했다. 게임만 복원하면 `network.unprocessed`, 방을 복원하면 옛 쓰기는 `network.epoch`, 새 접속의 확인은 원래 영수증이다. |
| ⑤ | 10 Hz에서 10 ms의 `passed`가 전달된 뒤 20 ms에 `gate.jam`이 났다. 상태는 `failed`, 완료 0스텝, 저장 시도는 `world.transition`이다. |

<a id="receipt"></a>

## A. v1의 같은 번호와 새 번호

서버 자체의 판정을 관찰하기 위해 `exchange`에 명시적인 메시지를 전달했다. 접속 주소는 각 `join`에서 가져왔다. 같은 프로세스 안에서 비교한 영수증은 동일 객체였다. 전송 후에는 영수증 내용으로 비교한다.

| 입력 | 관측값 |
| --- | --- |
| 1번에 target 추가 / Bo 구매 / 값 4 / 첫 번호 2 | 차례로 `schema.invalid` / `network.authority` / `network.argument` / `network.order`. Ada의 처리 번호는 0이다. |
| Ada 1번 구매 2개, 같은 요청 재전송 | 시각 0, 성공, 같은 영수증, (6,12,2), 출력 1건 |
| 1번을 3개로 변경 / 4개로 변경 | `network.conflict` / `network.argument`. 인자 검사가 이력 대조보다 앞선다. |
| 같은 Ada 재가입 후 옛 쓰기 / 새 접속으로 1번 재작성 / 새로 쓴 원문 확인 / 옛 원문 확인 / Bo의 옛 원문 확인 | `network.epoch` / `network.expired` / `network.conflict` / 1번 영수증 / `network.authority` |
| 새 접속 2번에 구매 2개, 3번도 구매 2개 | 2번 성공으로 (4,4,4), 출력은 총 2건이다. 3번은 `supply.insufficient`이며 재전송과 확인 모두 그 거절 영수증을 받는다. |
| 4~65번도 구매 2개씩 | 64번 처리 뒤 1번 조회 가능. 65번 처리 뒤 1번은 `network.expired`, 2번은 조회 가능, 66번은 `network.unprocessed`. 출력은 여전히 2건이다. |
| 새 서버에서 인자 생략 후 같은 번호로 명시적 1 | 첫 결과 (7,16,1), 두 번째는 `network.conflict`다. |
| 새 서버의 출력 수신자가 예외를 던짐 | 1번은 `network.actionFailed`와 `committed=true`를 담은 영수증이다. (6,12,2), 재전송해도 수신자 호출은 총 1회다. |

```sh
node --import tsx --input-type=module <<'JS'
import { counter, stock, cash, items } from './tests/network-counter.ts'
import { compileNetwork } from './packages/engine/src/network/index.ts'
const net = compileNetwork(counter())
const state = s => [stock, cash, items].map(f => s.read(f))
const stamp = ({session, epoch}) => ({version: 1, session, epoch})
const send = (s, peer, msg) => {
  const r = s.exchange(peer, msg)
  return r.ok ? r.value : r.error.code
}
for (const mode of ['normal', 'default', 'throw']) {
  const outputs = []
  const host = net.server('store', {seed: 71, onEmit(o) {
    outputs.push([o.time, o.name, o.value])
    if (mode === 'throw') throw Error('observer')
  }})
  const ada = stamp(host.join('Ada').value)
  const q = {kind: 'act', ...ada, sequence: 1, id: 'buy'}
  const act = p => send(host, 'Ada', {...q, ...p})
  if (mode === 'default') {
    console.log(mode, act({}).result, state(host), act({value: 1}))
  } else {
    const bo = stamp(host.join('Bo').value)
    const a = {...q, value: 2}
    console.log('before', act({...a, target: 'Counter'}), send(host, 'Bo', {...a, ...bo}),
      act({value: 4}), act({sequence: 2, value: 2}), host.frame('Ada').value.processed)
    const first = act(a)
    console.log(mode, first.tick, first.result.ok, first.result.error?.code,
      first.result.error?.context, act(a) === first, state(host), outputs.length)
    if (mode === 'normal') {
      console.log('change', act({value: 3}), act({value: 4}))
      const back = stamp(host.join('Ada').value)
      const confirm = request => send(host, 'Ada', {kind: 'confirm', ...back, request})
      console.log('back', act(a), act({...a, ...back}), confirm({...a, ...back}),
        confirm(a).receipt === first,
        send(host, 'Bo', {kind: 'confirm', ...bo, request: a}))
      const next = sequence => ({...a, ...back, sequence})
      const second = act(next(2))
      const third = act(next(3))
      console.log('more', state(host), outputs, third.result.error.code,
        act(next(3)) === third, confirm(next(3)).receipt === third)
      for (let n = 4; n <= 64; n++) act(next(n))
      console.log('64', confirm(a).receipt === first)
      act(next(65))
      console.log('65', confirm(a), confirm(next(2)).receipt === second,
        confirm(next(66)), host.frame('Ada').value.processed, outputs.length)
    }
  }
  host.dispose()
}
JS
```

<a id="mail"></a>

## B. 같은 스텝에 들어온 사건과 도메인 인자

직접 실행한 `buy`는 인자 생략·1·2·3에서 각각 잔액 16·16·12·8을 남겼다. 숫자 4·1.5·0과 문자열 `"2"`는 `domain.argument`다. 아래 월드 행은 별도 실행이다. 숫자는 `purchaseItem`의 값이고 `empty`는 호스트가 직접 보낸 `emptyStock(1)`이다.

첫 구매를 게시한 직후 수신함에는 `{event:'purchaseItem', value:2, target:{id:'Counter', generation:1}}`가 있었다. 기록된 재생 입력은 `{step:0, event:'purchaseItem', value:2, target:'Counter'}`다. 모든 행의 시작 상태는 (8,20,0), 게시 직후 대기 건수는 입력 개수와 같았다. 첫 스텝 뒤에는 8,333 µs, 대기 0건이다.

| 게시 순서 | 종료 상태 | 시각 0의 supplied 수량 순서 | 진단 |
| --- | --- | --- | --- |
| 2 | (6,12,2) | 2 | 없음 |
| 2, 2 | (4,4,4) | 2, 2 | 없음 |
| 3, 3, 1 | (4,4,4) | 3, 1 | 두 번째 구매에 필요한 12보다 잔액 8이 작다. `supply.insufficient`가 나고 세 번째는 실행된다. |
| 4 | (4,4,4) | 4 | 없음. 원시 사건은 구매 인자의 상한 3을 검사하지 않는다. |
| empty, 2 | (0,20,0) | 없음 | `internal.inventory` |
| 2, empty | (−2,12,2) | 2 | 없음. 상점의 emptyStock은 현재 재고에서 8을 뺀다. |

두 거절 진단은 모두 `consumed=true, committed=false`였다. 원격에 공개할 수 있는 거절 사유는 별도로 제한된다.

```sh
node --import tsx --input-type=module <<'JS'
import { counter, trading, stock, cash, items } from './tests/network-counter.ts'
import { compileDomain } from './packages/engine/src/domains/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
const rules = compileDomain(trading)
const defs = compileWorlds({version: 1, definitions: [
  {id: 'Store', game: counter().game, clock: {source: 'manual', hz: 120}}
]})
for (const n of [undefined, 1, 2, 3, 4, 1.5, '2', 0]) {
  const d = rules.create({seed: 71})
  const r = d.act('buy', n)
  console.log(typeof n, n, r.ok ? d.run.read(cash) : r.error.code)
  d.run.dispose()
}
for (const batch of [[2], [2,2], [3,3,1], [4], ['empty',2], [2,'empty']]) {
  const w = defs.create()
  const h = w.instantiate('Store', 'store', 71)
  const out = []
  w.subscribe(h, ({output: o}) => out.push([o.time, o.name, o.value]))
  w.start(h)
  const log = w.record(h)
  const t = w.entity(h, 'Counter')
  for (const n of batch) {
    if (n === 'empty') w.post(h, 'emptyStock', 1, t)
    else w.post(h, 'purchaseItem', n, t)
  }
  const before = w.snapshot(h).inbox
  const read = () => [stock, cash, items].map(f => w.read(h, f))
  const pending = [w.inspect(h).pending, ...read()]
  w.step(h)
  const {replay} = log.finish()
  if (batch.length === 1 && batch[0] === 2) console.log(before, replay.inputs)
  console.log(batch, pending, w.inspect(h).steps, w.snapshot(h).simulation.tick,
    w.inspect(h).pending, read(), out,
    w.diagnostics().map(d => [d.code, d.context.consumed, d.context.committed]))
  w.close()
}
JS
```

<a id="restore"></a>

## C. 잔액은 같고 확인 결과는 다른 두 복원

저장형 방의 첫 구매 후 저장 버전은 2, Ada의 처리 번호와 이력 개수는 각각 1, 미확인 출력도 1개였다. 게임만 복원한 서버와 저장형 방을 별도로 열어 재가입과 옛 요청의 처리 결과를 비교했다. 이전 쓰기는 양쪽 모두 거절했다.

| 복원 대상 | 잔액 | 재가입 후 처리 번호 | 원래 쓰기 확인 |
| --- | ---: | ---: | --- |
| 게임 스냅샷 | 12 | 0 | `network.unprocessed` |
| 저장형 방 | 12 | 1 | 원래 1번, 시각 0, 성공 영수증. 인수 후 저장 버전 3, 미확인 출력은 여전히 (버전 2, 순번 0, supplied) 하나다. |

```sh
node --import tsx --input-type=module <<'JS'
import { counter, cash } from './tests/network-counter.ts'
import { compileNetwork } from './packages/engine/src/network/index.ts'
import { memoryStore } from './packages/engine/src/persistence/index.ts'
const net = compileNetwork(counter()), rooms = net.rooms(memoryStore())
const get = async (r, msg = {version: 1, kind: 'join'}) => {
  const a = await r.exchange('Ada', msg)
  return a.ok ? a.value : a.error.code
}
const room = (await rooms.create('store', {seed: 71})).value
const {session, epoch} = await get(room)
const q = {version: 1, kind: 'act', id: 'buy', session, epoch, sequence: 1, value: 2}
const paid = await get(room, q)
const saved = room.snapshot()
console.log(room.revision, room.archive().history, room.outbox().length)
await room.close()
const plain = net.resume('game', saved).value
const back = (await rooms.resume('store')).value
for (const r of [plain, back]) {
  const fresh = await get(r)
  const c = await get(r, {version: 1, kind: 'confirm', session: fresh.session,
    epoch: fresh.epoch, request: q})
  console.log(r.read(cash), fresh.processed, await get(r, q), c.receipt ?? c)
}
console.log(paid, back.revision, back.outbox().map(o => [o.revision, o.index, o.output.name]))
plain.dispose()
await back.close()
JS
```

<a id="frame"></a>

## D. 성공한 구매 사건과 실패한 스텝

실제 H0 방에서 원래 소유자가 2개를 게시했다. 세 경우 모두 직후 잔액 20·대기 1건, 시각 0에 `supplied(2)` 한 번, 콜백 내 조회는 `hosting.busy`였다. 진행 시도 후 원본 잔액 12·대기 0건도 같았다. 마지막 두 행은 10 Hz에서 20 ms 실패 규칙만 바꿨다.

| 주기와 주입 조건 | 원본 | 완료 스텝 / µs | Ada의 첫 전체 상태 | Bo |
| --- | --- | --- | --- | --- |
| 120 Hz | running | 1 / 8,333 | live (6,12,2) | 재고 6 |
| 10 Hz | running | 1 / 100,000 | live (6,12,2) | 재고 6 |
| 10 Hz, gate.jam | failed | 0 / 0 | halted (8,20,0) | 재고 8 |

이 순서로 실행한 방은 모두 `store`이고 소유 기간 1·2·3, 세대 1이다. 각 접속의 첫 패킷은 커서 1·처리 번호 0이다. 실패한 행에서 원본 잔액과 마지막 공개 잔액은 달랐다.

```sh
node --import tsx --input-type=module <<'JS'
import { counter, cash } from './tests/network-counter.ts'
import { hosting, runtime } from './packages/engine/src/public.ts'
import { at, entity, fail, seconds, when } from './packages/engine/src/composition/index.ts'
import { network } from './packages/engine/src/network/index.ts'
const roomType = hosting.roomFragment('shop', {version: 1, rooms: [{
  id: 'shop', world: 'Store', owner: 'worldRuntime',
  driver: {kind: 'manual', source: 'manual'},
  publish: {replication: 'sale', after: 'step'}, recovery: 'volatile'
}]})
for (const [hz, jam] of [[120, false], [10, false], [10, true]]) {
  const sale = !jam ? counter() :
    network(counter(), entity('Gate', when(at(seconds(0.02)), fail('gate.jam'))))
  const project = {version: 1, definitions: [
    {id: 'Store', game: sale.game, clock: {source: 'manual', hz}}
  ]}
  const plan = hosting.compileHosting(roomType, project, {sale}).value
  const {room, session} = plan.open('shop', 'store', {seed: 71}).value
  const w = runtime.host(session), h = w.list()[0]
  const a = room.watch('left', 'Ada').value, b = room.watch('right', 'Bo').value
  w.subscribe(h, ({output: o}) => console.log(o.time, o.name, o.value, a.poll().error?.code))
  w.post(h, 'purchaseItem', 2, w.entity(h, 'Counter'))
  console.log(hz, jam, 'pre', w.read(h, cash), w.inspect(h).pending)
  try { w.step(h) } catch (e) { console.log(e.message) }
  console.log('raw', w.read(h, cash), w.inspect(h).status, w.inspect(h).pending)
  for (const c of [a, b]) {
    const {state, point, packet} = c.poll().value
    console.log(packet.peer, state, point, packet.cursor, packet.processed,
      packet.fields.map(f => [f.field, f.value]))
  }
  room.close()
}
JS
```

<a id="effect"></a>

## E. 스텝이 닫히기 전에 전달된 출력

10 Hz에서 10 ms에 점수를 1 늘리고 `paid(1)`을 냈다. 첫 구독자는 예외를 던지고 두 번째는 시간을 기록한다. 20 ms의 실패 유무와 Bank 연결 유무를 바꿨다. 별도로 같은 Gate를 기존 저장형 Room에서 진행했다.

| 20 ms 실패 | Gate 상태 / 완료 스텝 | Bank 미연결 → 연결 시 대기 건수 / 다음 스텝 합계 | 저장형 Room의 진행 결과 / 시각(µs) |
| --- | --- | --- | --- |
| 없음 | running / 1 | 0 / 0 → 1 / 1 | 성공 / 100,000 |
| 있음 | failed / 0 | 0 / 0 → 1 / 1 | gate.jam / 20,000 |

모든 월드 실행에서 원본 점수 1, 두 번째 구독자의 출력 시각 0.01초, `world.observer`의 `committed=true`가 관측됐다. 저장형 Room은 두 경우 모두 저장 버전 2에 순번 0의 paid 출력 1건을 보관했다. Bank는 같은 프로세스의 다른 월드다. 실제 지급 서비스는 호출하지 않았다.

```sh
node --import tsx --input-type=module <<'JS'
import { at, component, emit, entity, event, fail, game, increment, payload, ref,
  seconds, sequence, when } from './packages/engine/src/composition/index.ts'
import { compileNetwork, network, replicate, serverOnly } from './packages/engine/src/network/index.ts'
import { memoryStore } from './packages/engine/src/persistence/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
const score = ref('Gate', 'score'), total = ref('Bank', 'total')
const bank = game(entity('Bank', component('total', 0),
  when(event('pay'), increment('total', payload()))))
const clock = {source: 'manual', hz: 10}
for (const jam of [false, true]) {
  const p = network(entity('Gate', component('score', 0),
    when(at(seconds(0.01)), sequence(increment('score', 1), emit('paid', 1))),
    ...(jam ? [when(at(seconds(0.02)), fail('gate.jam'))] : [])),
    replicate(score, serverOnly()))
  for (const wired of [false, true]) {
    const w = compileWorlds({version: 1, definitions: [
      {id: 'Gate', game: p.game, clock}, {id: 'Bank', game: bank, clock}
    ], routes: [{id: 'payout', from: 'Gate', to: 'Bank', output: 'paid', event: 'pay'}]}).create()
    const a = w.instantiate('Gate', 'a', 71), b = w.instantiate('Bank', 'b', 71)
    w.start(a)
    w.start(b)
    if (wired) w.connect('payout', a, b)
    const seen = []
    w.subscribe(a, () => { throw Error('observer') })
    w.subscribe(a, ({output}) => seen.push(output.time))
    try { w.step(a) } catch (e) { console.log(e.message) }
    const queued = w.inspect(b).pending
    w.step(b)
    console.log(jam, wired, w.inspect(a).status, w.inspect(a).steps, w.read(a, score),
      seen, w.diagnostics().map(d => [d.code, d.context.committed]), queued, w.read(b, total))
    w.close()
  }
  const r = (await compileNetwork(p).rooms(memoryStore()).create('gate', {seed: 71})).value
  const result = await r.advanceToTick(100000)
  console.log('room', result.ok ? 'ok' : result.error.code, r.tick, r.revision,
    r.outbox().map(o => [o.revision, o.index, o.output.time, o.output.name]))
  await r.close()
}
JS
```
