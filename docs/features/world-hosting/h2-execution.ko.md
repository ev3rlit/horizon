# H2-01 Execution의 요청 재개와 복원 경계

[H2-D·E](development.ko.md#h2) · [기존 실험 ④](verification.ko.md#다섯-대조-실험) · [Execution의 확정 규칙](../execution/contract.ko.md#5-한-번의-확정과-실패)

**확정 횟수 0인 소유자도 이미 요청을 받았을 수 있다.** 예산 0으로 100 ms를 요청한 뒤 저장·복원하면 자동 스케줄러 등록에는 성공한다. 첫 50 ms에서 요청 충돌이 드러난다. 동일 저장본에 기존 요청을 직접 이어 주면 12회 모두 확정된다.

조사한 [Execution](../../../packages/engine/src/execution/index.ts)과 [월드 연결](../../../packages/engine/src/worlds/execution.ts#L103), [스케줄러](../../../packages/engine/src/worlds/execution-scheduler.ts#L141)는 `world-hosting`의 미커밋 소스다. `c469fac6`만으로 이 문서의 명령을 실행할 수 없다. 아래 예제는 게임의 고정 주기 월드와 분리한 소유자에서 실행했다. 난수나 벽시계는 사용하지 않았다.

<a id="request"></a>

## D. 100 ms에 작업 19회와 확정 12회

매 실행에서 새 소유자 A, 세대 1, `sim` 시계의 `seq=1`, `through=100000`, 빈 `inputs`와 `cuts`를 사용했다. 물리·판정·결정은 각각 120·60·10 Hz다. 각 작업은 자기 횟수를 1 높이고 물리 작업만 `score` 사건을 하나 만든다. 점수 사건은 입력을 몇 번 처리했는지 관찰하기 위한 예제다.

| 조건 | 첫 호출의 마지막 확정 | 다음 호출 | 최종 결과 |
| --- | --- | --- | --- |
| 예산 12 | 100,000 µs, 12회 | 완료 원문 재전달, 통지 0개 | 12·6·1회, 점수 사건 12개 |
| 예산 1 | 8,333 µs, 1회, `waiting=budget` | 원 요청의 예산 제한만 풀면 11회 | 위와 같은 상태, 확정 시각·통지 상태·출력 수 및 점수 사건 시각·순번 일치 |

독립 계산은 주기마다 `round(k × 1,000,000 / Hz)`를 구해 100,000 이하를 센다. 60 Hz는 120 Hz의 짝수 번째 시각, 10 Hz는 마지막 시각과 겹친다. 따라서 `WorldCommit.tick=12`, `at=100000`이다. 12는 시각 확정 횟수다. 내부 출력 순번 `revision`과 방의 영속 저장 버전은 별개다.

- [세션](../../../packages/engine/src/execution/session.ts#L121)은 `maxTurns`를 떼고 소유 범위·시계를 확인한다. [원문 대조](../../../packages/engine/src/execution/lane.ts#L93)에서 미완료 중 2번을 보내면 `execution.pending`, 1번의 목표 시각을 100,001로 바꾸면 `execution.request`다. 완료 후에도 1번의 원문을 바꾸면 거절된다.
- 완료 원문 재전달은 통지와 구독 출력을 더 만들지 않았다. 결과를 잃은 외부 호출자에게 최초 통지를 다시 보여 주려면 호스트가 응답을 보관해야 한다. H1의 참여자별 1번과 여기서 시계에 발급한 1번을 같은 번호로 취급할 근거는 없다.

<a id="owner"></a>

### 자동 등록과 직접 재개

[현재 등록 검사](../../../packages/engine/src/worlds/execution-scheduler.ts#L150)는 등록 목록의 중복 ID, 확정 횟수, 중단 상태를 본다. 같은 요청의 예산만 달리해 저장하고 원 소유자를 닫은 뒤 세대 2로 복원했다. 자동 실험을 마치고 닫은 다음 동일 저장본을 따로 열어 직접 재개했다.

| 저장 시 상태 | 자동 등록 결과 | 별도 직접 재개 시 통지 수 |
| --- | --- | --- |
| 12회 완료 | `world.owner` | 0 |
| 1회 완료, 예산 대기 | `world.owner` | 11 |
| 0회 완료, 예산 대기 | 등록 성공. 가상 시간 50 ms 공급 시 `failures=[execution.request]`, 통지 0, 지급 시간·확정 시각 0 | 12 |

**첫 차이는 등록 시점**이다. 한 번이라도 확정한 소유자는 거절하지만 0회 복원본은 새 소유자와 구별되지 않았다. 같은 50 ms로 빈 소유자는 6회 확정한다. [저장 조건](../../../packages/engine/src/execution/snapshot.ts#L34)은 단순 예산 대기를 저장할 수 있게 하고, [자동 시계](../../../packages/engine/src/worlds/execution-scheduler.ts#L51)는 순번과 입력 위치를 다시 0으로 둔다. 첫 공급에서 1번을 `through=50000`으로 보내면 저장된 1번의 `through=100000`과 충돌한다. 외부 `Result.ok`만 읽으면 이 실패를 놓친다.

H2에서는 자동 경로가 새로 연 소유자인지 등록 전에 확인해야 한다. 저장본을 다시 자동 진행하는 조건은 H3의 복구 검증에 남긴다. 직접 재개 실험만으로 벽시계 잔여 시간이나 외부 지급 이력의 복구까지 확인되지는 않는다.

<a id="failure"></a>

## E. 두 번째 시각에서 작업 하나가 실패하면

16,667 µs에 60 Hz 작업만 실패하도록 했다. [월드의 준비·확정](../../../packages/engine/src/worlds/execution.ts#L173)과 [거절 시 폐기](../../../packages/engine/src/execution/lane.ts#L312)를 외부 구독 기록과 대조했다.

| 관측 위치 | A | B |
| --- | --- | --- |
| 직접 진행 | `advance`는 보고서를 반환했다. 8,333 µs에 성공 1건·출력 1건, 16,667 µs는 실패·출력 0건. 상태 (1,0,0), 재요청 `execution.failed` | 직접 대조는 A만 실행 |
| 두 방에 가상 시간 100 ms | `world.prepare`. 지급 100,000 µs, 마지막 확정 8,333 µs. 구독자는 첫 결과만 관측. 실패 뒤 저장은 `execution.pending` | 100,000 µs, 12회 확정 |
| 다음 100 ms | 신규 통지 0건, 이전 1회 유지 | 200,000 µs, 누적 24회 확정 |

[자동 실행](../../../packages/engine/src/worlds/execution-scheduler.ts#L118)은 실패 통지를 남기고 해당 소유자를 멈춘다. 다음 호출에 오류가 다시 없더라도 첫 실패가 해결된 것은 아니다. 마지막 성공과 처음 실패한 시각, 그때의 오류와 미완료 요청을 함께 남겨야 한다.

<a id="zero"></a>

## 시각 0의 누름을 옮길 때

시각 0·8,333·8,334·16,667 µs, 순번 1~4의 네 사건을 사용했다. 외부 입력이 같은 별도 소유자 둘에서 각 사건을 읽은 횟수만큼 점수를 올렸다.

| 읽기 방법 | 시각별로 실제 읽은 입력 | 최종 점수 |
| --- | --- | --- |
| 120 Hz `windowOf` | 8,333에서 [8,333], 16,667에서 [8,334,16,667] | 3 |
| `event`의 `cause` | 0, 8,333, 8,334, 16,667에서 각각 그 사건 | 4 |

[구간 읽기](../../../packages/engine/src/execution/lane.ts#L246)는 앞 경계를 제외한 `(last, t]`이고 초기 `last=0`이다. 첫 차이는 시각 0의 사건이다. [기존 계약](../execution/contract.ko.md#L139)대로 동작했으며, H1의 시각 0 누름을 구간에만 넣으면 첫 누름을 놓친다. 초기 상태, 개별 누름과 구간 집계를 구별해야 한다. 두 경로 모두 완료 요청 재전달의 통지는 0개였다. 2번 요청에 이미 닫은 16,667 µs의 새 순번 5를 넣으면 [`execution.lateInput`](../../../packages/engine/src/execution/lane.ts#L144)으로 거절했다.

<a id="run"></a>

## 재현

저장소 루트에서 Node.js 24.18.0으로 각 블록을 실행했다. 두 블록 모두 종료 코드 0이었다. 자동 실험은 기본 출처 `virtual`을 쓰고, 요청 실험은 소유자에 직접 `advance`한다.

### 예산, 복원, 실패와 격리

```sh
node --import tsx --input-type=module <<'JS'
import { z } from 'zod'
import { frequency } from './packages/engine/src/composition/index.ts'
import { compileExecution } from './packages/engine/src/execution/index.ts'
import { openExecutionWorld, createExecutionScheduler } from './packages/engine/src/worlds/index.ts'
const get = r => { if (!r.ok) throw r.error; return r.value }
const rates = [120,60,10]
const each = f => Object.fromEntries(rates.map(hz => ['step'+hz, f('step'+hz)]))
const plan = get(compileExecution({version:1, sources:{}, maps:{}, root:{
  kind:'group', id:'arena', pause:'inherit', inputs:{}, outputs:{},
  children:rates.map(hz => ({kind:'unit',id:'step'+hz,when:frequency(hz),
    work:'step'+hz,clock:'sim',reads:{}}))
}}, {contracts:{event:'event'}, work:each(key => ({
  inputs:{}, outputs:key==='step120' ? {score:'event'} : {}, writes:[key], effects:[], executor:'cpu'
}))}))
const open = (id, fail=false, saved) => get(openExecutionWorld(plan, {
  scope:{id,generation:saved ? 2 : 1}, state:each(() => 0), schema:z.strictObject(each(() => z.int())),
  work:each(key => (s,j) => {
    if (fail && key==='step60' && j.ticket.at===16667) throw Error('stop')
    return {state:{...s,[key]:s[key]+1},outputs:key==='step120' ? ['score'] : []}
  })
},saved))
const q = {clock:'sim',seq:1,through:100000,inputs:[],cuts:{}}
const register = (...owners) => createExecutionScheduler(owners.map(world => ({world,clock:'sim'})))
const row = n => [n.turn[0].ticket.at,n.receipt.status,n.outputs.length]
function direct(limit) {
  const w = open('A'), scores = []
  w.subscribe(c => scores.push(...c.outputs.map(o => [o.at,o.revision])))
  try {
    const head = get(w.advance({...q,maxTurns:limit}))
    const early = w.read()
    const other = limit < 12 ? w.advance({...q,seq:2}).error.code : '-'
    const changed = w.advance({...q,through:100001}).error.code
    const tail = get(w.advance(q))
    const again = get(w.advance(q))
    const {tick,at,state} = w.read()
    console.log('budget',limit,head.notices.length,early.at,head.waiting[0]?.reason,
      other,changed,tail.notices.length,again.notices.length,tick,at,state,scores.length)
    return JSON.stringify([state,scores,[...head.notices,...tail.notices].map(row)])
  } finally { w.dispose() }
}
console.log('same',direct(12)===direct(1))
const fresh = open('A')
try {
  const s = get(register(fresh)), r = get(s.advance(.05))
  console.log('fresh',r.failures.length,r.notices.length,get(s.inspect('A')))
} finally { fresh.dispose() }
for (const limit of [12,1,0]) {
  const w = open('A')
  const first = get(w.advance({...q,maxTurns:limit}))
  const saved = get(w.snapshot())
  w.dispose()
  const restored = open('A',false,saved)
  try {
    const linked = register(restored)
    console.log('restored',saved.tick,first.waiting[0]?.reason,linked.ok ? 'linked' : linked.error.code)
    if (linked.ok) {
      const s = linked.value, r = get(s.advance(.05))
      console.log('fund',r.failures.map(f => f.code),r.notices.length,get(s.inspect('A')))
    }
  } finally { restored.dispose() }
  const manual = open('A',false,saved)
  try {
    const r = get(manual.advance(q))
    console.log('resume',saved.tick,r.notices.length,manual.read().at,manual.read().state)
  } finally { manual.dispose() }
}
const x = open('X',true)
try {
  const r = get(x.advance(q))
  console.log('direct failure',r.notices.map(row),x.read().state,x.advance(q).error.code)
} finally { x.dispose() }
const a = open('A',true), b = open('B'), seen = []
a.subscribe(c => seen.push([c.at,c.state,c.outputs.length]))
try {
  const s = get(register(a,b))
  for (let i=0; i<2; i++) {
    const r = get(s.advance(.1))
    console.log('pair', r.notices.filter(n => n.turn[0].ticket.scope.id==='A').map(row),
      r.failures.map(f => f.code),seen,get(s.inspect('A')),get(s.inspect('B')),a.snapshot().error?.code)
  }
} finally { a.dispose(); b.dispose() }
JS
```

### 시각 0과 닫힌 구간

```sh
node --import tsx --input-type=module <<'JS'
import { frequency } from './packages/engine/src/composition/index.ts'
import { compileExecution } from './packages/engine/src/execution/index.ts'
import { openExecutionWorld } from './packages/engine/src/worlds/index.ts'
const get = r => { if (!r.ok) throw r.error; return r.value }
for (const event of [false,true]) {
  const scope = {id:'arena',generation:1}, from = {port:'press'}
  const p = get(compileExecution({
    version:1, maps:{}, sources:{press:{clock:'sim',contract:'hit'}},
    root:{kind:'group',id:'root',inputs:{press:from},outputs:{},pause:'inherit',children:[{
      id:'shot',kind:'unit',clock:'sim',work:'hit',
      when:event ? {kind:'event',from} : frequency(120),
      reads:event ? {} : {entries:{mode:'windowOf',from}}
    }]}
  },{contracts:{hit:'event'},work:{hit:{executor:'cpu',
    inputs:event ? {} : {entries:'hit'},outputs:{},writes:['score'],effects:[]}}}))
  const w = get(openExecutionWorld(p,{
    scope,state:0,sources:{press:{scope,source:['press']}},
    work:{hit:(score,j) => ({state:score+(event ? 1 : j.reads.entries.length)})}
  }))
  try {
    const stamp = (at,i) => ({at,clock:'sim',scope,source:['press'],revision:i+1})
    const inputs = [0,8333,8334,16667].map(stamp)
    const q = {seq:1,clock:'sim',through:16667,inputs}
    const r = get(w.advance(q))
    const rows = r.notices.flatMap(n => n.turn.map(j =>
      [j.ticket.at, (event ? [j.cause] : j.reads.entries).map(x => x.at)]))
    const retry = get(w.advance(q))
    const late = w.advance({...q,seq:2,inputs:[stamp(16667,4)]})
    console.log(event ? 'event' : 'windowOf', JSON.stringify(rows), w.read().state,
      retry.notices.length, late.error?.code)
  } finally { w.dispose() }
}
JS
```
