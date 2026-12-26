# H2-02 같은 입력으로 비교한 진행 방식

[H2-01의 결정 질문](h2-analysis.ko.md#decision) · [완료 시험](development.ko.md#h2) · [재현 명령](#run)

**100 ms를 이미 지급한 방이 한 스텝만 마쳤을 때 다음 구매는 언제 실행해야 하는가?** 기존 수신함에 곧바로 넣으면 8,333 µs에 실행된다. 밀린 시간을 처리한 뒤 넣으면 100,000 µs에 실행된다. 두 실행 모두 13스텝 뒤 잔액은 8이다. 최종 상태만 비교하면 91,667 µs의 차이를 놓친다.

2026-12-26 · `world-hosting`의 `937bdd0b`와 기존 미커밋 Execution 소스를 사용했다. 아래 관측은 기존 공개 기능과 작은 선언 조합으로 얻었다. H2의 새 마감·응답 정책은 H2-03에서 구현할 설계안이다.

<a id="fund"></a>

## 1. 방 수와 처리 예산을 바꾼 상점

시드 71, 120 Hz, [같은 상점](../../../tests/network-counter.ts) A·B에서 각각 시각 0에 2개를 산다. 단가 4이므로 (재고, 잔액, 물품)은 (8,20,0)에서 (6,12,2)가 된다. 두 번째로 1개를 사면 (5,8,3)이다. 이 실험의 입력은 호스트 `post`다. 실제 v2의 접수·재전송과 v1 영수증은 [H1의 비교](h1-verification.ko.md#purchase)를 함께 사용한다.

| 같은 100 ms 표본을 쓰는 방법 | 두 방의 결과 | 판단 |
| --- | --- | --- |
| 방마다 공유 런타임을 호출 | 첫 호출 각 12회, 두 번째 호출 각 24회. 잔액은 여전히 12 | 두 번째 호출에서 이미 지급한 100 ms가 다시 더해졌다. 제외한다. |
| 각 방의 수동 스텝을 직접 계산 | 한 스텝씩 실행하면 원하는 입력 경계에 멈출 수 있다. 해당 방의 진행량과 순서를 호출자가 정한다. | 수동 대조로 사용한다. 실시간에도 이 방식을 쓰려면 [기존 순회·우선권·예산](../../../packages/engine/src/worlds/scheduler.ts#L72)을 다시 구현해야 한다. |
| 같은 런타임과 출처에 한 번 공급 | 각 12회, 100,000 µs, 잔액 12. 방 생성 순서나 관전 횟수를 바꿔도 [같은 결과](h2-observations.ko.md#sample) | 실시간 공급에 채택한다. 실제 입력 마감은 호출 내부의 각 스텝 직전이다. |

**예산 반례.** 공유 한도를 두 스텝으로 두면 두 방에 100,000 µs씩 지급됐지만 각각 하나만 확정된다. 각 방에서 91,667 µs가 남는다. 두 번째 구매를 게시하는 위치만 바꾸고 총 108,333 µs까지 진행했다.

| 조건 | 1개를 게시한 시점 | 두 번째 공급 시각 | 각 방의 최종 스텝·잔액 |
| --- | --- | --- | --- |
| `manual` | 수동 1회 뒤 | 8,333 µs | 13·8 |
| `budget` | 100 ms를 지급한 직후 밀린 스텝보다 앞서 게시 | 8,333 µs | 13·8 |
| `after` | 100 ms 한 번에 처리한 뒤 | 100,000 µs | 13·8 |
| `after-drain` | 100 ms를 지급하고 0초 호출로 나머지 11회까지 처리한 뒤 | 100,000 µs | 13·8 |

[기존 수신함](../../../packages/engine/src/worlds/instance.ts#L180)이 쓰는 `steps + 1`은 수동에서 맞지만, 실시간에서는 이미 시간이 지급된 구간으로 새 입력을 소급시킬 수 있다. 따라서 **접수 시에는 서버가 배정한 구간을 보존하고, 실제로 실행될 때에는 해당 구간만 소비**한다. 별도 `pause` 조건에서 A를 멈춘 채 두 번째 100 ms를 주고 재개 후 0초로 밀린 양을 처리하면 A는 누적 12회, B는 24회였다.

<a id="pair"></a>

## 2. 상대도 발사한 경우와 방패가 있는 경우

각자 체력 4, 에너지 7, 비용 3, 피해 6, 대기 250 ms다. `contact`의 값은 피해량과 구별되는 **피격 후 체력**이다.

| 방식 | 방패 없음 | Bo만 방패 사용 |
| --- | --- | --- |
| [기존 명령 두 번](h2-observations.ko.md#duel) | 처음 맞은 쪽의 다음 공격은 `actor.depleted`다. 도착 순서를 바꾸면 생존자가 바뀐다. | 기존 한 발 규칙은 보호된 대상을 거절한다. |
| 양쪽 검사를 하나의 `ability` 안에 넣기 | 두 생존 검사를 먼저 하면 양쪽 (체력 0, 에너지 4), 명중 2건 | `target.shielded`로 전체가 취소되고 양쪽 (4,7)이다. 유효한 Bo의 공격까지 사라진다. |
| 같은 직전 상태에서 유효한 후보만 함께 반영 | 두 후보가 모두 유효하다. 양쪽 (0,4), 각각 다음 준비 250,000 µs | Ada의 공격만 거절하고 Bo의 유효한 한 발을 적용한다. Ada (0,7), Bo (4,4), 명중 1건 |

세 번째 행은 **선택한 기대값**이다. [아래 실험](#pair-run)은 양쪽이 유효할 때의 합성과 방패가 있을 때 Bo만 발사한 직접 결과를 각각 확인한다. 후보를 자동 선별한 호스팅 실험은 아직 실행하지 않았다. 이 차이 때문에 공동 행동의 구조·권한 검증과 게임 규칙상 한 발의 거절을 구분한다.

<a id="resume"></a>

## 3. 완료 응답을 다시 얻을 수 있는가

[기존 다중 주기 예제](h2-execution.ko.md#request)에서 물리 작업마다 점수 사건을 하나 내보냈다. 같은 게임 시간 100 ms를 세 방식으로 처리했다.

| 입력 | 호출별 새 통지 수 | 최종 물리·판정·결정 | 완료 원문을 다시 보낸 뒤 |
| --- | --- | --- | --- |
| 1번 목표 100,000 µs | 12 | 12·6·1 | 새 통지 0 |
| 같은 1번, `maxTurns=1`로 12회 | 매번 1 | 12·6·1 | 새 통지 0 |
| 1~10번, 목표를 10,000 µs씩 증가 | 1·1·1·1·2·1·1·1·1·2 | 12·6·1 | 마지막 요청의 새 통지 0 |

세 실행의 `(at, revision)` 열은 (8,333,1)부터 (100,000,12)까지 모두 같았다. [예산 1회와 11회](h2-execution.ko.md#request)도 같은 결과였다. 한 요청을 재개할 때는 번호와 목표를 유지한다. 열 개의 새 목표를 주는 대조는 각 앞 요청을 완료한 뒤 새 번호를 썼다.

응답을 잃었다고 원 요청을 다시 실행하면 새 통지 0건이다. `read().outputs`도 마지막 시각의 1건만 담는다. 처음 12건을 담은 응답을 돌려주려면 호스트가 매 확정 결과를 모아 **전송 전에 응답을 보관**해야 한다. 점수 사건은 다시 발행하지 않는다.

**등록 검사에서 처음 드러나는 차이.** 예산 0으로 `through=1000`을 주면 아직 실행할 시각이 없어 요청은 완료된다. `through=100000`이면 예산 대기다. 둘 다 `tick=0`이고 복원 후 현행 자동 등록을 통과한다. 첫 50 ms에서 두 경우 모두 `execution.request`, 신규 통지 0건이었다. 대기 여부까지 검사해도 첫 번째 복원본을 잘못 받는다. [자동 시계의 첫 번호](../../../packages/engine/src/worlds/execution-scheduler.ts#L86)는 항상 1이다. 자동 진행을 열 때는 생성 이력을 확인해야 한다.

<a id="run"></a>

## 재현 명령

저장소 루트, Node.js 24.18.0에서 아래 네 블록을 각각 실행했다. 모두 종료 코드 0이었다. 세 번째 블록은 해당 워크트리의 미커밋 Execution이 필요하다.

### 두 방과 처리 예산

방별 배열은 완료 스텝·지급 µs·밀린 µs·잔액 순이다. 출력은 방 ID·발생 초·수량이다.

```sh
node --import tsx --input-type=module <<'JS'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
import { counter, cash } from './tests/network-counter.ts'
const make = source => compileWorlds({version:1,definitions:[
  {id:'Store',game:counter().game,clock:{source,hz:120}}
]}).create()
for (const mode of ['per-room','once','budget','manual','pause','after','after-drain']) {
  const live = make(mode === 'manual' ? 'manual' : 'realtime')
  const hs = ['A','B'].map(id => live.instantiate('Store',id,71))
  const events = []
  const post = (h,n) => live.post(h,'purchaseItem',n,live.entity(h,'Counter'))
  const report = () => hs.map(h => {
    const {steps,elapsed,lag} = live.inspect(h)
    return [steps,elapsed,lag,live.read(h,cash)]
  })
  const advance = (seconds,limits) => {
    const issues = live.advance(seconds,'realtime',limits)
    if (issues.length) throw issues
  }
  try {
    for (const h of hs) {
      live.start(h)
      live.subscribe(h,({output:o}) => events.push([h.id,o.time,o.value]))
      post(h,2)
    }
    if (mode === 'manual') {
      for (const h of hs) live.step(h)
    } else if (['budget','pause','after-drain'].includes(mode)) advance(.1,{maxSteps:2})
    else advance(.1)
    console.log(mode,'first',report())
    if (mode === 'per-room') advance(.1)
    if (mode === 'budget' || mode === 'manual') {
      for (const h of hs) post(h,1)
      if (mode === 'manual') for (const h of hs) live.step(h,12)
      else { advance(0); advance(.008333) }
    }
    if (mode === 'after' || mode === 'after-drain') {
      if (mode === 'after-drain') advance(0)
      for (const h of hs) post(h,1)
      advance(.008333)
    }
    if (mode === 'pause') {
      live.pause(hs[0])
      advance(.1)
      live.resume(hs[0])
      advance(0)
    }
    console.log(mode,'end',report(),JSON.stringify(events))
  } finally { live.close() }
}
JS
```

<a id="pair-run"></a>

### 동시 발사의 두 후보가 모두 유효한 경우와 한쪽만 유효한 경우

첫 두 값은 Bo의 방패 유무와 두 발을 함께 시도했는지다. 마지막 두 배열은 Ada와 Bo의 체력·에너지·다음 준비 시각이다.

```sh
node --import tsx --input-type=module <<'JS'
import { gameResult, entity, when, event, ensure, above, equals, compileGame, ref, seconds, emit }
  from './packages/engine/src/composition/index.ts'
import { combatant, strike, ability, damage, spend, cooldown } from './packages/engine/src/gameplay/index.ts'
for (const shielded of [false,true]) {
  const duel = gameResult(
    combatant({id:'Ada', health:4, energy:7}), combatant({id:'Bo', health:4, energy:7, shielded}),
    strike({id:'rightOnly',actor:'Bo',cost:3,damage:6,cooldown:'250ms'}),
    entity('Round', when(event('both'), ability(
      ensure(above(ref('Ada','health'),0),'actor.depleted'),
      ensure(above(ref('Bo','health'),0),'actor.depleted'),
      ensure(equals(ref('Bo','shield'),0),'target.shielded'),
      ensure(equals(ref('Ada','shield'),0),'target.shielded'),
      cooldown(ref('Ada','readyAt'),seconds(.25)), spend(ref('Ada','energy'),3),
      cooldown(ref('Bo','readyAt'),seconds(.25)), spend(ref('Bo','energy'),3),
      damage(ref('Bo','health'),6), damage(ref('Ada','health'),6),
      emit('contact',ref('Bo','health')), emit('contact',ref('Ada','health'))
    )))
  )
  if (!duel.ok) throw duel.error
  for (const pair of shielded ? [true,false] : [true]) {
    const s = compileGame(duel.value).create({seed:71})
    try {
      const result = pair ? s.trySend('both',1,'Round') : s.trySend('rightOnly',1,'Ada')
      console.log(shielded, pair, result.ok ? result.value.map(o => [o.time,o.name,o.value]) : result.error.code,
        ['Ada','Bo'].map(id => ['health','energy','readyAt'].map(k => s.read(ref(id,k)))))
    } finally { s.dispose() }
  }
}
JS
```

### 재개와 등록

[H2-01 명령](h2-execution.ko.md#run)에서 같은 계획과 생성 함수만 읽는다. `all`, `limited`, `slices`는 각각 새 소유자에서 출발한다.

```sh
{
sed -n '/^import { z } from /,/^const row = n =>/p' docs/features/world-hosting/h2-execution.ko.md
cat <<'JS'
for (const mode of ['all','limited','slices']) {
  const w = open('A'), stamps = [], sizes = []
  w.subscribe(c => stamps.push(...c.outputs.map(o => [o.at,o.revision])))
  try {
    const count = mode === 'all' ? 1 : mode === 'limited' ? 12 : 10
    let request
    for (let i=1;i<=count;i++) {
      request = mode === 'slices' ? {...q,seq:i,through:i*10000} :
        mode === 'limited' ? {...q,maxTurns:1} : q
      const r = get(w.advance(request))
      sizes.push(r.notices.length)
    }
    const replay = get(w.advance(request))
    console.log(mode,sizes.join('+'),JSON.stringify(stamps),w.read().state,
      replay.notices.length,w.read().outputs.length)
  } finally { w.dispose() }
}
for (const through of [1000,100000]) {
  const x = open('A')
  const r = get(x.advance({...q,through,maxTurns:0}))
  const save = get(x.snapshot())
  x.dispose()
  const y = open('A',false,save)
  try {
    const first = get(get(register(y)).advance(.05))
    console.log('restore',through,save.tick,r.waiting[0]?.reason ?? 'done',
      first.failures.map(e => e.code),first.notices.length)
  } finally { y.dispose() }
}
JS
} | node --import tsx --input-type=module
```

### 기준 시각 계산

엔진 함수를 호출하지 않고 정수 비율로 양수의 반올림을 계산했다. `rx`는 제안한 실시간 배정 경계의 산술 예다. 첫 출력 열의 대기량은 첫 발사 직후 준비 시각 250,000 µs를 기준으로 한다.

```sh
node --import tsx --input-type=module <<'JS'
const end = (k,hz) => Math.floor((2*k*1_000_000+hz)/(2*hz))
for (const step of [1,2,12,13,29,30,31]) {
  const start = end(step-1,120)
  console.log(step,start,end(step,120),Math.max(0,250000-start))
}
const deadlines = [120,60,10].map(hz => Array.from({length:hz/10},(_,i) => end(i+1,hz)))
console.log(JSON.stringify(deadlines),deadlines.flat().length,new Set(deadlines.flat()).size)
for (const t of [0,8332,8333,99999,100000,241667,249999,250000]) {
  const k = Array.from({length:32},(_,i) => i+1).find(j => t < end(j,120))
  console.log('rx',t,'step',k,'input',end(k-1,120))
}
JS
```
