# H2-01 두 방의 경과 시간과 발사 판정

[H2 완료 시험](development.ko.md#h2) · [H1의 수동 기준](h1-verification.ko.md#purchase) · [기존 대조 실험 ②](verification.ko.md#다섯-대조-실험)

**한 번의 `advance`는 여러 방을 진행하고, 한 번의 `step`도 여러 입력 시점을 지날 수 있다.** 외부 호출이 반환됐을 때만 입력을 받으면 첫 구매 결과가 같아도 두 번째 구매의 배정이 2번에서 13번 스텝으로 바뀐다. 아래는 `c469fac6`의 워크트리에서 시드 71로 실행한 조사다. H2 자동 입력 마감은 아직 구현 전이다.

<a id="sample"></a>

## A. 같은 100 ms가 두 번 들어가면

[상점](../../../tests/network-counter.ts) 두 개를 한 런타임에 열었다. 각 방에 `purchaseItem(2)`를 한 번씩 게시하고 Bo가 [기존 세션에 연결한 방](../../../tests/world-hosting.test.ts#L348)을 읽었다. 경과 시간은 초 단위의 인자로 주입했다.

| 방 생성 순서와 조건 | A와 B의 완료 스텝 | 각 방이 마지막으로 공개한 시각 | 관측 결과 |
| --- | --- | --- | --- |
| A·B 또는 B·A, 100 ms 한 번 | 12, 12 | 100,000 µs | A, B 순으로 각각 시각 0에 공급 2개. 잔액 각 12 |
| A·B, 같은 100 ms를 방 수만큼 전달 | 24, 24 | 200,000 µs | 두 번째 호출에서 최초 차이. 공급은 여전히 각 1건 |
| B·A, 10 ms 열 번 | 12, 12 | 100,000 µs | 매번 관전하거나 마지막 한 번만 관전해도 잔액과 공급 순서 동일 |

[스케줄러](../../../packages/engine/src/worlds/scheduler.ts#L38)는 실행 중인 같은 출처의 적격 월드에 시간을 각각 더한다. [호출 한도](../../../packages/engine/src/worlds/scheduler.ts#L78)를 1스텝으로 낮추면 A가 먼저 진행한다. `carry`일 때 A와 B의 미처리 시간은 91,667·100,000 µs다. 두 번째 100 ms 동안 A만 멈추고 재개한 뒤 0초를 공급하면 A는 원래 남은 분량만 처리한다. 누계는 12·24스텝이다. `discard`면 첫 표본의 같은 두 값을 버려 누계가 1·12스텝이다.

### 수동 호출을 한 번에 묶은 대조군

H1의 `buy(2)` 1번을 접수하고 첫 출력 구독자 안에서 2번을 제출하니 `hosting.busy`였다. 호출이 끝난 직후 1번을 재조회하고 Bo가 첫 공개본을 읽은 다음 2번을 다시 제출했다. 총 13스텝으로 맞췄다.

| 첫 호출 | 1번 소비 → 확정 µs | Bo가 처음 읽은 시각 µs | 2번 배정 | 2번 소비 → 확정 µs |
| --- | --- | --- | --- | --- |
| `step(h,1)` | 0 → 8,333 | 8,333 | 스텝 2 | 8,333 → 16,667 |
| `step(h,12)` | 0 → 8,333 | 100,000 | 스텝 13 | 100,000 → 108,333 |

첫 차이는 관전자에게 보인 지점과 두 번째 접수의 `step`이다. [변경 중 재진입](../../../packages/engine/src/worlds/runtime.ts#L45)은 호출이 끝날 때까지 막히고, [접수](../../../packages/engine/src/worlds/instance.ts#L180)는 그때의 완료 스텝 수에 1을 더한다. 이 실험은 호출 반환에 맞춰 입력을 보낸 경우다. 같은 마감 기록을 재생하려면 호출 안의 각 스텝에서 별도로 그 경계를 알아야 한다.

`realtime`과 `virtual`에 v2 명령을 연결하면 모두 `project.definitions.0.clock.source`에서 `hosting.unsupported`, `supports=manual`이었다. 따라서 위 자동 경로의 입력은 신뢰된 호스트의 사건이고, 참여자 권한과 번호를 검사한 결과는 수동 경로에서만 얻었다.

<a id="combat"></a>

## B. 같은 체력으로 끝나도 발사한 스텝이 다르다

[전투 시험의 선언](../../../tests/network-gameplay.test.ts#L34)을 그대로 읽어 직접 실행과 수동 호스팅에 사용했다. Ranger의 에너지 7, Tower의 체력 10, 비용 3, 피해 6, 대기 250 ms다. 첫 발사 앞에서 호스트가 방패를 내린다. [기존 네트워크 시험](../../../tests/network-gameplay.test.ts#L147)은 249,999 µs에 거절하고 250,000 µs에 허용한다. 249,999 µs는 준비 직전의 독립 검사점이다.

120 Hz에서 기준점이 0이면 스텝 n의 입력은 `round((n−1) × 1,000,000 / 120)`, 종료는 `round(n × 1,000,000 / 120)`이다. 매번 8,333을 더하면 30번째 종료가 249,990 µs로 어긋난다. 각 원문은 판정 전 두 번, 판정 뒤 한 번 제출했다.

| 스텝 | 입력 µs | 직접 실행과 v2의 판정 | 확정 및 관전 tick µs | 에너지·체력 | 이 스텝에 전달된 출력 |
| --- | --- | --- | --- | --- | --- |
| 1 | 0 | 성공 | 8,333 | 4·4 | `contact(4)`, 시각 0 |
| 30 | 241,667 | `ability.cooldown`, 직접 실행에서 8,333 µs 남음 | 250,000 | 4·4 | `ready(250000)`, 0.25초 |
| 31 | 250,000 | 성공 | 258,333 | 1·0 | `contact(0)`, 0.25초 |

30번째 종료와 31번째 시작의 출력 시각이 같다. 출력 순서와 어느 스텝에서 공개했는지를 함께 봐야 한다. 첫 발사를 0에 고정하고 다음 두 발사만 종료 시각 250,000·258,333 µs에 직접 판정하면 **30번째가 먼저 성공하고 31번째는 241,667 µs가 남아 거절된다.** 최종 에너지·체력·다음 준비 시각은 두 경우 모두 (1,0,500000)이다.

31번째 종료 후 새 4번에 `step: 30`을 넣으면 `schema.invalid`였다. 그 필드를 빼고 같은 4번을 보내면 32번째에 접수됐다. [현재 원문](../../../packages/engine/src/hosting/commands.ts#L17)은 과거 구간을 지정할 수 없다. 서버가 이미 닫은 묶음에 속하는 새 입력을 식별해 거절하는 기능은 이 검사만으로 입증할 수 없다.

<a id="duel"></a>

## C. 같은 시각에 서로를 공격하면

양쪽 체력을 4로 맞추고 각자 상대에게만 피해 6을 주는 명령을 허용했다. 동일 스텝에서 순서만 바꿨다. [실제 공격](../../../packages/engine/src/gameplay/combat.ts#L146)은 매번 시전자 생존을 검사한다. [현재 수신함](../../../packages/engine/src/worlds/instance.ts#L227)은 앞선 명령을 적용한 상태에서 다음 명령을 판정한다.

| 도착 순서 | 첫 스텝 결과 | Ada 체력·에너지 | Bo 체력·에너지 | 명중 |
| --- | --- | --- | --- | --- |
| Ada → Bo | 성공, `actor.depleted` | 4·4 | 0·7 | 1건 |
| Bo → Ada | 성공, `actor.depleted` | 0·7 | 4·4 | 1건 |
| Ada 정상, Bo가 Ada의 명령 제출 | Ada 접수, Bo는 `network.authority`. 호스트가 진행하면 1스텝 완료 | 4·4 | 0·7 | 1건 |

수신 순서대로 실행하는 H1의 현재 동작이다. H2의 동시 공격 기준으로 두 후보를 같은 직전 상태에서 계산하면 양쪽 모두 (0,4), 명중 2건이어야 한다. 수동 공동 행동에서 하나가 잘못되면 목표 진행량은 0이다. 개별 명령 거절만으로는 나머지 입력과 진행 요청까지 막을 수 없다.

<a id="run"></a>

## 재현

저장소 루트에서 Node.js 24.18.0으로 두 블록을 각각 실행했다. 모두 종료 코드 0이다. 사건의 `time`은 초, `inputUs`·`positionUs`·관전 `tick`은 µs다.

### A의 경과 표본과 재진입

자동 실행에서 각 방의 배열은 스텝, 지급된 시간, 밀린 시간, 버린 시간, 관전 시각, 잔액 순서다. 수동 실행은 첫 호출 길이, 첫 소비·확정, 관전 시각, 두 번째 배정·소비·확정과 출력 중 재진입 결과를 남긴다.

```sh
node --import tsx --input-type=module <<'JS'
import { counter, cash } from './tests/network-counter.ts'
import { hosting, random, runtime, world } from './packages/engine/src/public.ts'
const take = r => { if (!r.ok) throw r.error; return r.value }
const sale = counter()
function link(source, write, catchUp = 'carry') {
  const project = { version: 1, definitions: [
    { id: 'Store', game: sale.game, clock: { source, hz: 120 }, execution: { catchUp } }
  ] }
  const spec = hosting.roomFragment('store', { version: 1, rooms: [{
    id: 'shop', world: 'Store', owner: 'worldRuntime', driver: { kind: source, source },
    publish: { replication: 'sale', after: 'step' }, recovery: 'volatile',
    ...(write && { commands: { version: 2, boundary: 'beforeStep', history: 64 } })
  }] })
  return [project, hosting.compileHosting(spec, project, { sale })]
}
for (const source of ['realtime', 'virtual']) {
  const { error } = link(source, true)[1]
  console.log(source, error.code, error.path, error.context)
}
function real(ids, samples, catchUp = 'carry', limit = false, pollEach = true) {
  const [project, result] = link('realtime', false, catchUp)
  const plan = take(result)
  const session = runtime.run(runtime.from(project,
    ...[...ids].map(id => world.instance(id, 'Store', random.seed(71)))))
  const live = runtime.host(session), events = []
  try {
    const rooms = live.list().map(h => {
      const room = take(plan.attach('shop', h.id, session, h))
      const viewer = take(room.watch('guest', 'Bo'))
      live.subscribe(h, ({ output: o }) => events.push([h.id, o.time, o.name, o.value]))
      live.post(h, 'purchaseItem', 2, live.entity(h, 'Counter'))
      return { h, room, viewer }
    }).sort((a,b) => a.h.id.localeCompare(b.h.id))
    const read = () => rooms.map(({h,viewer}) => {
      const { steps, elapsed, lag, discarded } = live.inspect(h)
      return [steps, elapsed, lag, discarded, take(viewer.poll()).point.positionUs, live.read(h, cash)]
    })
    function fund(dt, budget) {
      const errors = live.advance(dt, 'realtime', budget)
      if (errors.length) throw errors
      return pollEach ? read() : undefined
    }
    const rows = samples.map(dt => fund(dt, limit ? { maxSteps: 1 } : {}))
    if (!pollEach) rows.push(read())
    if (limit) {
      live.pause(rooms[0].h)
      rows.push(fund(.1))
      live.resume(rooms[0].h)
      rows.push(fund(0))
    }
    console.log(ids, samples.length, catchUp, pollEach,
      JSON.stringify([rows.filter(Boolean)[0], rows.at(-1), events]))
    for (const { room } of rooms) take(room.close())
  } finally { runtime.close(session) }
}
real('AB', [.1])
real('BA', [.1])
real('AB', [.1, .1])
real('BA', Array(10).fill(.01))
real('BA', Array(10).fill(.01), 'carry', false, false)
for (const mode of ['carry','discard']) real('BA', [.1], mode, true)
for (const n of [1, 12]) {
  const { room,session } = take(take(link('manual', true)[1]).open('shop','A',{ seed: 71 }))
  try {
    const live = runtime.host(session), [h] = live.list()
    const c = take(room.commands.join('left','Ada')), bo = take(room.watch('right','Bo'))
    const buy = sequence => c.exchange({ kind:'submit', version:2, scope:c.scope, epoch:c.epoch,
      id:'buy', value:2, sequence })
    const events = []
    live.subscribe(h, ({ output:o }) => events.push([o.time, buy(2).error?.code]))
    take(buy(1))
    live.step(h,n)
    const first = take(buy(1)), seen = take(bo.poll()).point, next = take(buy(2))
    live.step(h,13-n)
    const last = take(buy(2))
    console.log(n, first.inputUs, first.point.positionUs, seen.positionUs, next.step,
      last.inputUs, last.point.positionUs, events)
  } finally { take(room.close()) }
}
JS
```

### B와 C의 발사와 순서 반전

기존 시험에서 전투 선언 부분만 가져온다. 두 번째 전투는 이름과 대상이 고정된 명령으로 도착 순서를 바꾼다. 마지막 `-1`은 Bo가 권한 없는 명령을 보낸 경우다.

```sh
{
cat <<'JS'
import { ref } from './packages/engine/src/composition/index.ts'
import { combatant, strike } from './packages/engine/src/gameplay/index.ts'
import { compileDomain, domainResult, sphere, sweep, command } from './packages/engine/src/domains/index.ts'
import { network, replicationContract, replicate, serverOnly, visibleTo, localOnly,
  replicatedFields, grant } from './packages/engine/src/network/index.ts'
import { hosting, runtime } from './packages/engine/src/public.ts'
const read = r => { if (!r.ok) throw r.error; return r.value }
JS
sed -n '/^const energy = ref/,/^const arena = network/p' tests/network-gameplay.test.ts
cat <<'JS'
function session(sale, run) {
  const spec = hosting.roomFragment('probe', { version:1, rooms:[{
    id:'range', world:'Duel', owner:'worldRuntime', driver:{kind:'manual',source:'manual'},
    publish:{replication:'sale',after:'step'}, recovery:'volatile',
    commands:{version:2,boundary:'beforeStep',history:64}
  }] })
  const project = { version:1, definitions:[{id:'Duel',game:sale.game,clock:{source:'manual',hz:120}}] }
  const p = read(hosting.compileHosting(spec, project, {sale})), out = []
  const opened = read(p.open('range','arena',{
    seed:71, onOutput:({output:o}) => out.push([o.time,o.name,o.value])
  }))
  const live = runtime.host(opened.session), [h] = live.list(), room = opened.room
  const join = name => read(room.commands.join(name,name))
  try { run({live,h,room,join,out}) } finally { read(room.close()) }
}
const q = ({scope,epoch},sequence,id='fire') => ({kind:'submit',version:2,scope,epoch,sequence,id})
for (const times of [[0,241667,249999,250000], [0,250000,258333]]) {
  const solo = compileDomain(plan).create({seed:71})
  try {
    solo.run.send('shield',{up:0},'Tower')
    for (const t of times) {
      solo.run.advanceToTick(t)
      const s = solo.act('fire')
      console.log('direct',t,s.ok ? 'hit' : s.error.context.details.remainingTicks,
        [energy,health,until].map(f => solo.run.read(f)))
    }
  } finally { solo.run.dispose() }
}
session(arena, ({live,h,room,join,out}) => {
  const a = join('Ada'), view = read(room.watch('left','Ada'))
  live.post(h,'shield',{up:0},live.entity(h,'Tower'))
  for (const [sequence,step] of [[1,1],[2,30],[3,31]]) {
    if (step === 30) live.step(h,28)
    const order = q(a,sequence)
    const accepted = read(a.exchange(order)), retry = read(a.exchange(order))
    live.step(h)
    const result = read(a.exchange(order)), frame = read(view.poll())
    console.log('step',step,accepted.step,retry.step,result.inputUs,result.code ?? result.status,
      result.point.positionUs,frame.packet.tick,[energy,health,until].map(f => live.read(h,f)),
      out.splice(0))
  }
  console.log(a.exchange({...q(a,4),step:30}).error.code,read(a.exchange(q(a,4))).step)
})
const names = ['Ada','Bo']
const duel = read(domainResult(...names.flatMap((id,i) => [
  combatant({id,health:4,energy:7}),
  strike({id:'hit'+id,actor:id,cost:3,damage:6,cooldown:'250ms'}),
  command('fire'+id,'hit'+id,names[1-i])
])))
const fight = network(duel,...names.flatMap(id => [
  grant(id,'fire'+id,'actor.depleted'), replicate(ref(id,'health'),serverOnly())
]))
for (const order of [[0,1],[1,0],[0,-1]]) session(fight, ({live,h,join,out}) => {
  const players = names.map(join)
  const send = i => players[i].exchange(q(players[i],1,'fire'+names[i]))
  const results = order.map(i => i < 0 ? players[1].exchange(q(players[1],1,'fireAda')) : send(i))
  live.step(h)
  const state = names.map(id => ['health','energy'].map(k => live.read(h,ref(id,k))))
  const final = order.filter(i => i >= 0).map(i => read(send(i))).map(r => r.code ?? r.status)
  console.log(order,results.map(r => r.value?.kind ?? r.error.code),state,out,final,live.inspect(h).steps)
})
JS
} | node --import tsx --input-type=module
```
