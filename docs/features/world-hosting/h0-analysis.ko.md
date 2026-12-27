# H0-01 Ultra · 같은 상점을 누가 실행하고 누가 읽는가

[진행 기록과 다음 프롬프트](progress.ko.md) · [H0 완료 시험](development.ko.md#h0) · [설계 제안서](proposal.ko.md#2-누가-무엇을-소유하는가) · [기존 대조 실험](verification.ko.md#다섯-대조-실험)

**2026-12-26 · 현행 동작 분석.** 같은 게임으로 서버를 하나 더 열면 상점도 하나 더 생긴다. 기존 플레이어 이름으로 한 번 더 접속하면 기존 접속의 권한이 바뀐다. H0에서 관전자를 추가할 때는 **원래 게임의 진행과 원래 플레이어의 접속 모두 그대로 유지**해야 한다. 아래 A~E는 현재 코드로 관측한 현상이다. H0-A~D는 앞으로 구현해 판정할 완료 시험이다.

## 1. 첫 차이는 구매가 처리되는 순간이다

[상점 선언](../../../tests/network-counter.ts#L32)은 재고 8, 잔액 20, 보유 0, 단가 4에서 시작한다. `buy(2)` 한 번의 기대값은 재고 6, 잔액 12, 보유 2다. [기존 실험 ①](verification.ko.md#다섯-대조-실험)을 그대로 재현한 뒤 [추가 관측 A](#a)에서는 두 실행 모두 시드 71로 맞추고 선언 세션을 사용했다.

| 관측한 경계 | 독립 Network 서버 | 별도로 연 월드 | 근거 |
| --- | ---: | ---: | --- |
| 같은 이름 `shop`으로 시작 | 20 | 20 | 게임 선언과 초기값이 같다. |
| Ada의 1번 구매 요청이 성공한 직후 | **12** | **20** | 첫 차이. 서버는 시각 0에서 즉시 판정했다. 월드에는 입력이 없다. |
| 같은 Network 요청 재전송 | 12 | 20 | 실험 ①에서 기존 영수증과 같았다. 같은 번호에 다른 값은 `network.conflict`였다. |
| 월드에 `purchaseItem(2)` 한 건 게시 | 12 | 20 | 월드의 수신함에 한 건이 대기한다. |
| 월드 첫 스텝 종료 | 12 | 12 | 월드도 자체 입력을 시각 0에서 소비했다. 종료 시각은 8,333 µs다. |
| 월드에 다시 게시하고 한 스텝 진행 | 12 | 4 | 실험 ①의 대조군이다. 내부 사건 두 건에는 원래 구매 번호가 없다. |

실험 ①에서 서버에는 기본 시드를 쓰고 직접 생성한 월드에만 71을 준다. 이 상점의 구매는 난수를 쓰지 않는다. A에서 양쪽 시드를 같게 해도 첫 차이가 남았다. 구매 직후에 이미 실행 상태가 나뉘었으므로 **나중에 잔액이 같아졌다는 사실만으로 상태를 공유했다고 판단할 수 없다.**

## 2. 생성·시작·해제 책임

| 실행 경로 | 상태를 만드는 곳 | 시각 0과 이후의 진행 | 종료 책임과 관전 시 주의점 |
| --- | --- | --- | --- |
| 직접 연 [`NetworkHost`](../../../packages/engine/src/network/index.ts#L31) | `compileNetwork`가 계획을 연결하고 [`server → createHost`](../../../packages/engine/src/network/server.ts#L49)가 자체 `Simulation`을 만든다. | [`game.create`](../../../packages/engine/src/composition/simulation.ts#L198)가 준비 후 `advanceTo(0)`을 호출한다. `join`은 공개 상태를 만든다. 이후 호스트가 [시간을 진행](../../../packages/engine/src/network/server.ts#L234)한다. | 생성자가 [`dispose`](../../../packages/engine/src/network/server.ts#L265)한다. 연결 종료는 해당 peer에만 적용한다. 관전용으로 `server`를 다시 부르면 상태가 늘어난다. |
| 저장형 [`Room`](../../../packages/engine/src/network/room.ts#L263) | 새 방은 초기 후보를 저장한 뒤 공개한다. 복구 시 저장본을 사용한다. | 명령과 진행을 직렬화한다. [쓰기 후보](../../../packages/engine/src/network/room.ts#L177)는 저장본에서 시작한다. [접속·조회](../../../packages/engine/src/network/room.ts#L213)는 현재 공개한 호스트를 사용한다. | 방 소유자가 `await room.close()`를 수행한다. 비공개 쓰기 후보와 관전 때문에 추가로 생기는 실행을 구별해 센다. |
| 직접 연 [`WorldRuntime`](../../../packages/engine/src/worlds/plan.ts#L9) | `create()`는 빈 런타임을 연다. [`instantiate`](../../../packages/engine/src/worlds/runtime.ts#L275)가 세대를 발급하고 [인스턴스](../../../packages/engine/src/worlds/instance.ts#L64)가 `WorldClock`과 `plan.prepare`로 상태를 준비한다. | `ready`에서 [`start`](../../../packages/engine/src/worlds/runtime.ts#L409)가 본체와 배치를 0까지 진행한다. 이후 `step`은 한 월드, `advance`는 해당 출처의 월드들을 진행한다. | 소유자가 [`dispose(h)` 또는 `close()`](../../../packages/engine/src/worlds/runtime.ts#L509)를 호출한다. 재시작과 관전 해제는 별개다. |
| 선언 세션 [`runtime.run`](../../../packages/engine/src/declaration/state.ts#L95) | `Live`는 `WorldRuntime`을 계승한다. 세션당 한 런타임에서 인스턴스를 만들고 구독과 경로를 설치한다. | 각 인스턴스를 한 번 시작한다. 초기 정지 설정도 시작 뒤에 적용한다. 이후 실제 진행자는 이 런타임이다. | 세션을 연 쪽이 [`runtime.close(session)`](../../../packages/engine/src/declaration/state.ts#L120)으로 세션 등록과 런타임을 함께 정리한다. |
| 이미 열린 세션에서 [`runtime.host(session)`](../../../packages/engine/src/declaration/index.ts#L42)를 빌림 | 기존 `Live`를 그대로 반환한다. 같은 세션에서 두 번 조회한 객체는 동일하다. | 새 생성·시작·시간 지급은 0회다. 반환 객체에는 여전히 쓰기·진행·종료 권한이 있다. | 관전자는 [구독 해제 함수](../../../packages/engine/src/worlds/runtime.ts#L387)와 자신의 캐시만 반납한다. 빌린 호스트에서 `close`를 호출하면 다른 월드까지 닫힌다. |
| [`ExecutionWorld<S>`](../../../packages/engine/src/worlds/execution.ts#L103) | [`compileExecution`](../../../packages/engine/src/execution/plan.ts#L9)은 계획을 연결한다. 월드를 열면 입력 상태 `S`를 분리하고 [세션이 시계별 진행 위치](../../../packages/engine/src/execution/session.ts#L53)를 만든다. | 새 월드의 `at=0, tick=0`은 초기 상태다. 직접 요청 또는 스케줄러가 진행한다. [같은 시각의 작업 확정](../../../packages/engine/src/worlds/execution.ts#L197) 때 `current`를 교체한 뒤 구독자에게 알린다. | 관전자는 구독만 해제하고 소유자는 [`dispose`](../../../packages/engine/src/worlds/execution.ts#L250)한다. 종료 후에도 마지막 `read()`가 가능했다. 조회 성공만으로 연결 수명을 판단할 수 없다. |

[추가 관측 B](#b)에서 시작 횟수를 세는 작은 게임을 사용했다. 서버에서 상대 둘이 접속해도 `ready`는 1건이었다. 직접 만든 월드는 `start` 전 0, 후 1이며 두 번째 시작은 `world.transition`으로 거절됐다. 선언 세션에서 열 번 읽기 전후 저장본이 같았고, 구독 해제 뒤에도 원래 세션은 세 번째 스텝까지 진행했다. **관찰한 것은 이 예제의 저장본 동일성**이다. 난수 소비와 미처리 입력을 가진 모든 게임에 대한 H0-A 검증은 남아 있다.

## 3. 상점 선언에서 클라이언트까지

[`Counter` 원문](../../../tests/network-counter.ts#L28) → [`network`와 복제 정책](../../../tests/network-counter.ts#L58) → [`linkNetwork`](../../../packages/engine/src/network/link.ts#L11) → [필드 검사](../../../packages/engine/src/network/contracts.ts#L53)와 [행동 검사](../../../packages/engine/src/network/actions.ts#L18) → [상대별 공개](../../../packages/engine/src/network/server.ts#L81) → [복제본의 수신 검사](../../../packages/engine/src/network/client.ts#L41) 순서로 추적했다.

| 원본 | 선언의 의미 | Ada의 첫 상태 → 구매 후 | Bo의 첫 상태 → 구매 후 |
| --- | --- | --- | --- |
| `Counter.stock` | `serverOnly()`, 읽는 상대 제한 없음 | 8 → 6 | 8 → 6 |
| `Counter.cash` | `serverOnly()`, `visibleTo('Ada')` | 20 → 12 | 필드 없음 |
| `Counter.items` | `serverOnly()`, `visibleTo('Ada')` | 0 → 2 | 필드 없음 |
| `Counter.unitPrice` | 복제 계약의 `localOnly` | 필드 없음 | 필드 없음 |
| `buy` | Ada에게만 부여한 도메인 명령. 수량은 정수 1~3이다. | 행동 목록에 있다. | 목록에 없고 직접 제출도 `network.authority`다. |

**읽을 수 있는 필드, 직접 쓸 수 있는 필드, 요청할 수 있는 행동은 세 가지 권한이다.** [추가 관측 C](#c)에서 Ada의 세 필드는 모두 `writable=false`였지만 `buy`는 성공했다. Bo는 구매 이후 차이 패킷과 잘못된 기준으로 재요청한 전체 패킷 모두 재고만 받았다. 현재 정적 정책의 결과이며 관전 역할 전환이나 새 시간 지정 프로토콜을 시험한 결과는 아니다.

### 재사용할 경로와 빠진 검사

| 현행 동작 | H0에서 구분해야 할 일 |
| --- | --- |
| [`bindFields`](../../../packages/engine/src/network/contracts.ts#L12)가 공개 상대와 전송 정책을 해석한다. [`publish`](../../../packages/engine/src/network/server.ts#L93)는 권한을 검사한 뒤 표본을 읽고 상대별 `last`와 `cursor`를 갱신한다. | 같은 게임·세대·공개 시점에서 얻은 값만 새 표본으로 사용한다. 이전 표본을 유지하면 원래 시각을 유지한다. 현재 [읽기 함수](../../../packages/engine/src/network/server.ts#L51)는 해당 서버의 실행에 묶인다. `readSample`과 일반 숫자 읽기를 구별하고 연결할 수 없는 표본은 지원 여부를 표시해야 한다. |
| [`join`](../../../packages/engine/src/network/server.ts#L122)은 같은 peer의 접속 번호를 올리고 이력은 이어받는다. | Ada의 읽기 범위로 관전하더라도 기존 플레이어의 접속·결과 이력과 관전 연결의 수명·커서를 구분해야 한다. 실제로 같은 Ada로 두 번 접속하면 첫 구매 요청은 `network.epoch`였다. |
| [`exchange`](../../../packages/engine/src/network/server.ts#L194)는 현재 peer의 권한으로 명령과 확인을 처리한다. | 관전용 응답에서 행동·쓰기 권한을 빼고 서버에서도 명령, 타인의 결과 확인, 관리·시간 조작을 차단해야 한다. [전송 진입점](../../../packages/engine/src/network/transport.ts#L17)처럼 신뢰하는 호스트가 읽기 주체와 연결을 확인해야 한다. |
| [`replica.accept`](../../../packages/engine/src/network/client.ts#L47)는 상대·세션·접속 번호·기준을 확인하고 전체 상태로 필드·행동 목록을 교체한다. | 권한 축소 시 대기 패킷과 예측도 폐기해야 한다. 같은 접속 번호의 전체 패킷만으로는 [미처리 예측](../../../packages/engine/src/network/client.ts#L79)이 남을 수 있다. 다른 서버 세션에는 같은 복제본을 그대로 쓸 수 없다. |
| [`runtime.observe`](../../../packages/engine/src/declaration/observe.ts#L7)는 전체 월드 검사 결과를 제공한다. [`projectRoom`](../../../packages/engine/src/network/room-inspect.ts#L30)은 저장 사본에 새 호스트를 연다. | 전자는 A에서 원본 핸들과 단가 4까지 반환했다. 후자는 저장본을 검산하는 대조군이다. 둘 모두 실행 중인 월드에서 권한을 제한해 관전하는 경로로 바로 전달할 수 없다. |

별도로 연결한 계획도 확인해야 한다. 현재 [필드 검사](../../../packages/engine/src/network/contracts.ts#L53)는 전달한 게임에서 신호가 존재하는지 검증한다. 다른 게임의 월드에 같은 이름의 필드가 있을 때 그 월드에 대한 공개 권한까지 증명하는 검사는 아니다. 기존 소유자의 게임과 공개 정책이 맞는지, 필요한 저장·표본 읽기를 지원하는지, 선언을 합칠 때 기존 권한을 넓히지 않는지도 H0-C에서 검증해야 한다.

## 4. 한 번의 읽기가 안전하려면

| 대조 | 직접 관측한 결과 | 판단할 제약 |
| --- | --- | --- |
| [A. 선언 버전](#a) | 구매 전후 `runtime.observe(session).revision`이 모두 0이다. 교체 후 세대는 1에서 2로 바뀌고 옛 핸들은 `world.stale`이다. | [선언 변경 버전](../../../packages/engine/src/declaration/state.ts#L67)과 [세대 검사](../../../packages/engine/src/worlds/runtime.ts#L57)만으로 같은 세대의 연속된 게임 상태를 구분하지 못한다. |
| [C. 같은 시각의 두 상태](#c) | 일부러 구매 전에 잔액, 구매 뒤에 물품을 읽었더니 시각은 모두 0인데 조합은 `(20, 2)`였다. 실제 두 상태는 `(20, 0)`과 `(12, 2)`다. | 여러 읽기 사이에 변경을 끼운 대조군이다. 기존 `publish`가 혼합 패킷을 보냈다는 뜻은 아니다. 시각만 재검사하는 방식으로는 이 조합을 가릴 수 없다. |
| [D. 완료 전 출력](#d) | 100 ms 스텝 중 10 ms에 점수 1을 읽을 수 있었다. 그때 저장은 `world.busy`였다. 20 ms에 실패했고 `failed`, 완료 0스텝이지만 읽은 점수는 여전히 1이다. | [`read`와 `snapshot`](../../../packages/engine/src/worlds/runtime.ts#L341)의 허용 시점이 다르다. [출력 통지](../../../packages/engine/src/worlds/instance.ts#L65)는 [스텝 확정](../../../packages/engine/src/worlds/instance.ts#L201) 전에 발생할 수 있다. 마지막 성공 상태를 실패한 월드에서 사후에 복원할 수 있다고 가정하면 안 된다. |
| [E. 진행 주체](#e) | 한 스케줄러에 같은 월드를 두 번 넣으면 `world.owner`다. 별도 스케줄러 두 개는 모두 생성됐다. 첫 스케줄러는 12회 진행했고 둘째는 `failures`에 `execution.request`가 있었다. 이후 직접 진행으로 월드는 24회가 됐지만 첫 스케줄러는 12회였다. | [등록 검사](../../../packages/engine/src/worlds/execution-scheduler.ts#L141)는 생성 호출의 지역 목록을 본다. [직접 진행](../../../packages/engine/src/worlds/execution.ts#L224)과의 전역 배타성을 보장하지 않는다. 두 스케줄러가 같은 작업을 두 번 확정했다는 증거는 아니다. |

**읽기 경로별 후보.** 현행 Network에서 직접 연 방은 완료된 쓰기와 기존 공개 처리를 대조군으로 삼을 수 있다. 월드는 소유자가 성공을 확인한 시점에서 지정한 값만 읽어야 한다. 한 번의 `advance`에 여러 스텝이 포함될 때 각 스텝을 따로 공개할지 호출 완료 후 마지막 상태만 공개할지는 아직 미정이다. Execution 월드에는 이미 불변인 [`WorldCommit`](../../../packages/engine/src/worlds/execution.ts#L18)이 있다. 같은 판을 [연산 세션](../../../packages/engine/src/worlds/operation.ts#L9)에 재사용할 수 있지만, 임의의 `S`에서 어떤 값을 공개할지 별도로 검증해야 한다.

## 5. H0-02 Max에 넘길 질문

**기존 실행자가 완료한 한 판을 어느 시점에 어떤 식별자로 고정하고, 그 판의 허용된 값만 독립된 관전 연결에 빌려줄 것인가?**

두 후보를 같은 상점으로 비교한다. 첫째는 새 Network 서버에 상태를 복사하는 방식이다. 복사 전후 승인된 쓰기의 주체와 시각 0 재실행, 두 상태의 차이를 설명해야 한다. 둘째는 기존 소유자가 완료 시점에 제공한 읽기 결과에 기존 공개 정책을 적용하는 방식이다. 이때는 값의 유효 기간, 세대와 역할이 바뀌는 순간, 관전 종료 책임과 읽기 비용을 설명해야 한다. H0-01에서는 새 공개 API를 정하지 않았다.

<a id="probes"></a>

## 6. 재현 자료

[기존 검토의 셸 블록](verification.ko.md#다섯-대조-실험)을 그대로 실행한 후 아래 블록을 각각 **새 워크트리 루트**에서 실행했다. Node.js 24.18.0과 tsx 4.23.15를 사용했다. A~E는 관측용 명령이며 제품 코드와 회귀 시험 파일은 변경하지 않았다. 결과의 필드 순서는 실제 실행에서 관측한 순서다.

<a id="a"></a>

### A. 같은 이름, 시드 71의 독립 서버와 선언 세션

처음 네 행은 순서대로 서버 잔액, 월드 잔액, 검사 화면의 잔액, 선언 버전, 원본 핸들 동일성, 내부 단가다. 마지막 초기화는 기존 실행자가 수행하는 세대 교체의 대조군이다.

```sh
node --import tsx --input-type=module <<'JS'
import {counter, cash} from './tests/network-counter.ts'
import {runtime,world,random} from './packages/engine/src/public.ts'
import {compileNetwork} from './packages/engine/src/network/index.ts'
const spec = counter(), launch = {version:1,
  definitions:[{id:'Store',game:spec.game,clock:{source:'manual',hz:120}}]}
const session = runtime.run(runtime.from(launch,world.instance('shop','Store',random.seed(71))))
const live = runtime.host(session), h = live.list()[0]
const server = compileNetwork(spec).server('shop',{seed:71})
const row = label => {
  const view = runtime.observe(session), a = view.worlds[0]
  console.log(label, server.read(cash), live.read(h,cash), a.values['Counter.cash'],
    view.revision, a.handle === h, a.values['Counter.unitPrice'])
}
try {
  const {session:id,epoch} = server.join('Ada').value
  row('before')
  const receipt = server.exchange('Ada',
    {kind:'act',version:1,session:id,epoch,sequence:1,id:'buy',value:2})
  if(!receipt.ok || !receipt.value.result.ok) throw Error('buy')
  row('server')
  live.post(h,'purchaseItem',2,live.entity(h,'Counter'))
  row('queued')
  live.step(h)
  row('step')
  const next = live.reset(h)
  console.log('generations',h.generation,next.generation)
  try { live.read(h,cash) } catch(e) { console.log(e.message) }
} finally { server.dispose(); runtime.close(session) }
JS
```

관측 결과

```text
before 20 20 20 0 true 4
server 12 20 20 0 true 4
queued 12 20 20 0 true 4
step 12 12 12 0 true 4
generations 1 2
world.stale
```

<a id="b"></a>

### B. 생성, 시각 0과 빌린 구독의 반납

네트워크 상점과 달리 시작 사건을 명시한 작은 게임을 사용한다. 10 ms 출력 뒤 구독 하나를 해제하고 20 ms 출력을 원래 세션에서 확인한다.

```sh
node --import tsx --input-type=module <<'JS'
import { runtime, world, random } from './packages/engine/src/public.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
import { compileNetwork, network, replicate, serverOnly } from './packages/engine/src/network/index.ts'
import { entity, component, ref, when, at, seconds, emit, increment, sequence } from './packages/engine/src/composition/index.ts'
const n = ref('Gate','starts')
const spec = network(entity('Gate', component('starts',0),
  when(at(seconds(0)), sequence(increment('starts',1), emit('ready',1))),
  when(at(seconds(0.01)), emit('open',1)),
  when(at(seconds(0.02)), emit('end',1))), replicate(n,serverOnly()))
const model = {version:1, definitions:[{id:'Store', game:spec.game, clock:{source:'manual',hz:120}}]}
const events = []
const net = compileNetwork(spec).server('shop',{seed:71,onEmit:e=>events.push(e.name)})
try {
  net.join('Ada'); net.join('Bo')
  console.log('network', net.read(n), events)
} finally { net.dispose() }
const raw = compileWorlds(model).create()
try {
  const h = raw.instantiate('Store','shop',71)
  console.log('prepared',raw.read(h,n))
  raw.start(h)
  console.log('started',raw.read(h,n))
  try { raw.start(h) } catch(e) { console.log('twice',e.message) }
} finally { raw.close() }
const seen = []
const session = runtime.run(runtime.from(model,world.instance('shop','Store',random.seed(71))),
  {onOutput:({output})=>seen.push(output.name)})
try {
  const live = runtime.host(session), h = live.list()[0]
  const saved = JSON.stringify(live.snapshot(h))
  const local = []
  const detach = live.subscribe(h,({output})=>local.push(output.name))
  for(let i=0;i<10;i++) live.read(h,n)
  console.log('borrow', live === runtime.host(session), live.read(h,n), seen.slice(),
    saved === JSON.stringify(live.snapshot(h)))
  live.step(h,2)
  detach()
  live.step(h)
  console.log('after', local, seen, live.inspect(h).steps, live.read(h,n))
} finally { runtime.close(session) }
JS
```

관측 결과

```text
network 1 [ 'ready' ]
prepared 0
started 1
twice world.transition
borrow true 1 [ 'ready' ] true
after [ 'open' ] [ 'ready', 'open', 'end' ] 3 1
```

<a id="c"></a>

### C. 공개 필드, 접속 교체와 혼합 읽기

첫 상태는 필드명·값·직접 쓰기 가능 여부 순이다. 같은 Ada로 다시 접속해서 옛 요청을 보내고, 새 접속으로 한 번 구매한다. 구매 앞뒤의 읽기는 의도적으로 분리했다.

```sh
node --import tsx --input-type=module <<'JS'
import { counter, stock, cash, items } from './tests/network-counter.ts'
import { compileNetwork, replica } from './packages/engine/src/network/index.ts'
import { ref } from './packages/engine/src/composition/index.ts'
const ok = r => { if (!r.ok) throw Error(r.error.code); return r.value }
const status = r => r.ok ? 'ok' : r.error.code
const host = compileNetwork(counter()).server('shop', {seed:71})
const projection = p => ({
  fields:p.fields.map(f => [f.field, f.value, f.writable]),
  actions:p.actions?.map(a => a.id) ?? [], cursor:p.cursor, epoch:p.epoch
})
const buy = p => ({kind:'act', version:1, session:p.session, epoch:p.epoch,
  sequence:1, id:'buy', value:2})
try {
  const before = host.snapshot()
  const a = ok(host.join('Ada')), b = ok(host.join('Bo'))
  const client = replica('Bo')
  ok(client.accept(b))
  console.log(JSON.stringify({Ada:projection(a), Bo:projection(b)}))
  console.log('Bo', client.read(stock), client.read(cash), client.read(items),
    client.read(ref('Counter','unitPrice')), status(host.exchange('Bo', buy(b))))
  const original = buy(a)
  const a2 = ok(host.join('Ada'))
  console.log('join', a.epoch, a2.epoch, status(host.exchange('Ada', original)),
    'sameGame', JSON.stringify(host.snapshot()) === JSON.stringify(before))
  const t0 = host.tick, oldCash = host.read(cash)
  const result = ok(host.exchange('Ada', buy(a2)))
  console.log('split', t0, host.tick, oldCash, host.read(items), 'applied', result.result.ok)
  const delta = ok(host.frame('Bo', b.cursor))
  ok(client.accept(delta))
  const full = ok(host.frame('Bo', 999))
  console.log('Bo', delta.kind, delta.fields.map(f=>f.field), client.read(stock),
    full.kind, full.fields.map(f=>f.field))
  console.log('Ada', ok(host.frame('Ada')).fields.map(f=>[f.field,f.value]))
} finally { host.dispose() }
JS
```

관측 결과

```text
{"Ada":{"fields":[["Counter.stock",8,false],["Counter.cash",20,false],["Counter.items",0,false]],"actions":["buy"],"cursor":1,"epoch":1},"Bo":{"fields":[["Counter.stock",8,false]],"actions":[],"cursor":1,"epoch":1}}
Bo 8 undefined undefined undefined network.authority
join 1 2 network.epoch sameGame true
split 0 0 20 2 applied true
Bo delta [ 'Counter.stock' ] 6 snapshot [ 'Counter.stock' ]
Ada [
  [ 'Counter.stock', 6 ],
  [ 'Counter.cash', 12 ],
  [ 'Counter.items', 2 ]
]
```

<a id="d"></a>

### D. 실패한 스텝 안의 값

출력 구독 중 읽기와 저장을 각각 시도한다. 점수를 관전자에게 전송하지 않고 호스트에서만 관측한다.

```sh
node --import tsx --input-type=module <<'JS'
import {compileWorlds} from './packages/engine/src/worlds/index.ts'
import {game, entity, component, ref, at, seconds, sequence, increment, emit, fail, when} from './packages/engine/src/composition/index.ts'
const gate = game(entity('Gate', component('score',0),
  when(at(seconds(0.01)), sequence(increment('score',1), emit('point',1))),
  when(at(seconds(0.02)), fail('gate.jam'))))
const live = compileWorlds({version:1,definitions:[{
  id:'Gate',game:gate,clock:{source:'manual',hz:10}
}]}).create()
try {
  const h = live.instantiate('Gate','A',71)
  const score = () => live.read(h,ref('Gate','score'))
  live.start(h)
  console.log('start',score())
  live.subscribe(h,()=>{
    console.log('during',score(),live.inspect(h).steps)
    try { live.snapshot(h) } catch(e) { console.log('snapshot',e.message) }
  })
  try { live.step(h) } catch(e) { console.log('step',e.message) }
  console.log('after',live.inspect(h).status,live.inspect(h).steps,score())
} finally { live.close() }
JS
```

관측 결과

```text
start 0
during 1 0
snapshot world.busy
step definitions.0.game.entities.0.rules.1.effects.0 · gate.jam
after failed 0 1
```

<a id="e"></a>

### E. 시간 공급자를 둘 이상 등록하는 대조군

기존 실험 ④의 주기별 카운터다. 서로 다른 스케줄러를 모두 진행 전에 만든다. 두 번째 호출은 바깥 결과와 내부 실패 목록을 구별한다.

```sh
node --import tsx --input-type=module <<'JS'
import {z} from 'zod'
import {frequency} from './packages/engine/src/composition/index.ts'
import {compileExecution} from './packages/engine/src/execution/index.ts'
import {openExecutionWorld, createExecutionScheduler} from './packages/engine/src/worlds/index.ts'
const get = r => { if (!r.ok) throw Error(r.error.code); return r.value }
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
try {
  const entry = {world:w, clock:'sim'}
  console.log('same list',createExecutionScheduler([entry,entry]).error?.code)
  const a = get(createExecutionScheduler([entry]))
  const b = get(createExecutionScheduler([entry]))
  console.log('A',get(a.advance(.1)).notices.length)
  console.log('B',get(b.advance(.2)).failures.map(f=>f.code))
  const more = get(w.advance({clock:'sim',seq:2,through:200000}))
  console.log('direct',more.notices.length,'ticks',w.read().tick,'A steps',get(a.inspect('A')).steps)
} finally { w.dispose() }
console.log('last',w.read().at)
JS
```

관측 결과

```text
same list world.owner
A 12
B [ 'execution.request' ]
direct 12 ticks 24 A steps 12
last 200000
```
