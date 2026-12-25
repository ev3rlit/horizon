# 권한과 상태 복제

`everlight-engine/network`는 기존 게임과 숫자 신호에 복제 정책을 합성한다. 서버가 실행하는 규칙과 각 클라이언트에 보이는 상태를 분리한다. 서버, 복제본과 전송 어댑터를 만들어도 연결이 열리지 않는다.

```js
import assert from 'node:assert/strict'
import {entity, component, when, event, set, increment, payload, ref, seconds} from 'everlight-engine/composition'
import {network, replicate, serverOnly, clientInput, visibleTo, hz, linear, quantize,
  compileNetwork, replica, remote} from 'everlight-engine/network'

const x = ref('Lift', 'x')
const count = ref('Lift', 'count')
const motion = network(
  entity('Lift', component('x', 0), component('count', 0),
    when(event('move'), set('x', payload())),
    when(event('switch'), increment('count', 1))),
  replicate(x, serverOnly(), hz(20), linear(), quantize(0.01)),
)
const spec = network(motion, replicate(count, clientInput('Ada', 'switch'), visibleTo('Ada')))
const host = compileNetwork(spec).server('ride1')
const ada = replica('Ada'), bo = replica('Bo')
const connect = client => remote(client, async message => host.exchange(client.id, message))
const left = connect(ada), right = connect(bo)
assert.ok((await left.join()).ok && (await right.join()).ok)
assert.equal(ada.command(x, 40).error.code, 'network.authority')
assert.equal(bo.read(count), undefined)
host.advanceTo(0.05)
host.send('move', 5.002, 'Lift')
const input = ada.command(count, 1, 2).value
assert.ok((await left.send(input)).value.result.ok)
assert.ok((await left.send(input)).value.result.ok)
const corrections = (await left.sync()).value.corrections
await right.sync()
assert.deepEqual(corrections, [{field: 'Lift.count', predicted: 2, actual: 1}])
assert.equal(ada.read(count), 1)
assert.equal(ada.tick, bo.tick)
assert.equal(bo.read(x), 5)
assert.equal(bo.sample(x, seconds(0.025)), 2.5)
assert.equal(host.read(x), 5.002)
await left.leave()
await right.leave()
host.dispose()
```

## 서버와 복제본

- `network`에 게임 조각과 `replicate`를 조합한다. `compileNetworkResult`가 엔티티와 필드, 중복된 정책, 쓰기 경로를 검사한다. 서버는 `host.send`와 `host.advanceTo`로 기존 실행기를 구동한다. 서버 세션 ID는 서버 재시작마다 새로 지정한다.
- `serverOnly()` 필드에 대한 원격 입력은 거부한다. `clientInput(peer, event)`는 지정한 사용자가 그 엔티티에 보내는 숫자 입력 하나만 허용한다. 이벤트의 직접 쓰기 대상은 모두 같은 사용자·이벤트를 허용해야 한다. 실제 갱신은 서버 규칙이 계산한다. 후속 반응은 서버 규칙으로 실행된다. 값의 의미와 허용 범위는 `ensure`와 `atomic` 등으로 선언한다.
- 지정하지 않은 필드는 전송하지 않는다. `visibleTo` 생략 시 복제 대상으로 명시한 필드는 모두 볼 수 있다. 클라이언트는 서버 IR 없이 시작한다. `replica.read`는 로컬 예측을 포함하고 `authoritative`는 마지막으로 수신한 값을 준다. `sample`은 두 시점 사이의 선형 보간을 지원한다. 자동 외삽은 없다.
- `hz`는 필드별 발행 빈도의 상한이다. 폴링 시 서버 실행 시각을 기준으로 갱신한다. 승인된 쓰기의 보정은 다음 동기화에서 즉시 반영한다. `quantize`는 전송 값에만 적용한다. 시각은 정수 마이크로초다.
- 최근에 발행한 커서를 요청하면 차이를, 커서가 맞지 않으면 전체를 보낸다. 이전 프레임은 무시한다. 잘못된 메시지는 전체 적용 전에 거부한다. 최초 접속과 재접속에는 전체 상태를 받고 이전 세대 패킷을 거부한다.
- `command`는 사용자가 예측할 값을 세 번째 인수로 받는다. `send`의 바깥 결과는 요청 처리 여부, 안쪽 `receipt.result`는 규칙 실행 여부다. `sync`로 확정 상태와 보정 목록을 받는다. 응답을 잃으면 같은 명령을 전송한다. 같은 번호로 다른 값을 보내거나 중간 번호를 건너뛰면 거부한다. 서버는 상대별 최근 64개 결과를 캐시하고 그보다 오래된 요청은 재실행하지 않는다. 연결이 끊겨도 처리한 마지막 번호를 같은 서버 세션에 보존한다. 클라이언트의 미확정 입력도 64개까지다.

## 서버가 실행하는 행동

`grant`는 특정 상대가 요청할 수 있는 [도메인 명령](../language/domains.ko.md)을 지정한다. 이 예제에서 Ada는 한 번에 1~3개를 살 수 있다. 서버가 비공개 단가를 읽고, 잔액을 확인하고, 차감과 지급을 함께 확정한다. 상대는 잔액이나 소유 수량에 직접 쓸 수 없다.

```js
import assert from 'node:assert/strict'
import { component, entity, event, when, payload, ref, atLeast, ensure, atomic, sequence,
  increment, multiply } from 'everlight-engine/composition'
import { domain, command, integerInput } from 'everlight-engine/domains'
import { network, grant, replicate, visibleTo, serverOnly, compileNetwork, replica, remote }
  from 'everlight-engine/network'

const cash = ref('Counter', 'cash'), items = ref('Counter', 'items')
const cost = multiply(payload(), ref('price'))
const market = domain(
  entity('Counter', component('cash', 20), component('items', 0), component('price', 4),
    when(event('purchase'), atomic(sequence(
      ensure(atLeast(ref('cash'), cost), 'supply.insufficient'),
      increment('cash', multiply(-1, cost)),
      increment('items', payload()),
    )))),
  command('buy', 'purchase', 'Counter', 1, integerInput(1, 3)),
)
const plan = compileNetwork(network(market,
  grant('Ada', 'buy', 'supply.insufficient'),
  replicate(cash, serverOnly(), visibleTo('Ada')),
  replicate(items, serverOnly(), visibleTo('Ada')),
))
const host = plan.server('shop1')
const ada = replica('Ada')
const link = remote(ada, async message => host.exchange('Ada', message))
try {
  assert.ok((await link.join()).ok)
  assert.deepEqual(ada.actions().map(a => a.id), ['buy'])
  assert.equal(ada.command(cash, 100).error.code, 'network.authority')
  assert.equal(ada.act('buy', 3.5).error.code, 'network.argument')
  const order = ada.act('buy', 3).value
  assert.ok((await link.send(order)).value.result.ok)
  assert.ok((await link.send(order)).value.result.ok)
  const refused = await link.send(ada.act('buy', 3).value)
  assert.equal(refused.value.result.error.code, 'supply.insufficient')
  assert.ok((await link.sync()).ok)
  assert.equal(ada.read(cash), 8)
  assert.equal(ada.read(items), 3)
  assert.ok((await link.join()).ok)
  assert.equal((await link.send(order)).error.code, 'network.epoch')
  const original = (await link.confirm(order)).value
  assert.ok(original.result.ok)
  assert.equal(original.epoch, 1)
  assert.equal(ada.epoch, 2)
} finally {
  host.dispose()
}
```

- `network`는 도메인에서 게임, 충돌체, 명령을 가져온다. 바인딩과 연출 경로는 로컬 도메인에 남는다. `sweep`의 충돌 대상은 서버가 현재 위치로 판단한다. 고정 명령의 값과 대상, 이벤트, 규칙을 원격 요청에서 지정할 수 없다.
- `grant(peer, action, ...rejections)`를 생략하면 명령이 공개되지 않는다. 전체 상태 패킷에는 허용된 명령 ID와 공개한 입력의 이름·수치 범위가 들어간다. `clientInput`이 같은 대상과 이벤트를 열면 `network.actionConflict`를 보고한다.
- [`recordInput` 주문 예제](../language/domains.ko.md#손님이-정할-수-있는-주문-항목)처럼 `ada.act('buy', {quantity: 3, freight: 2.5})`로 여러 필드를 전송할 수 있다. 호스트가 고정한 필드와 기본값은 명령 목록에서 제외한다. 재전송과 `confirm`은 키 순서가 달라도 같은 값으로 처리한다. 같은 요청 번호의 값을 바꾸면 `network.conflict`가 된다.
- `act`와 필드 입력은 번호와 최근 64개 응답 기록을 공유한다. 전송이 실패하면 원래 요청 객체를 재사용한다. `act`를 다시 호출하면 새 요청이 된다. 값 예측은 필드 입력에만 적용한다. 행동으로 변한 서버 전용 필드도 `hz`가 지정되면 그 시각에 맞춰 발행한다.
- `receipt.result`는 명시한 거부 코드만 보존한다. 그 밖의 거부는 `network.actionRejected`, 다른 실행 오류는 `network.actionFailed`다. 오류 종류·발생 단계와 알려진 확정 여부는 보존한다. 원인·메시지·게임 내부 경로는 전달하지 않는다. 확정 후 출력 실패에 새 번호로 같은 행동을 요청하면 중복될 수 있다.

## 응답을 잃은 뒤 결과 확인

구매 버튼을 누른 시점에 `ada.act('buy', 3)`으로 만든 원래 요청 객체를 보관한다. 응답을 받지 못한 채 재접속하면 `await link.confirm(order)`로 같은 상대의 처리 기록을 조회한다. 조회는 명령, 소리, 구독 알림을 실행하지 않고 현재 패킷 커서도 바꾸지 않는다. 서버 상태는 `sync`로 받는다.

| 조회 결과 | 의미 |
| --- | --- |
| `ok: true` | 원래 `receipt`를 찾았다. `receipt.result`에서 성공과 규칙의 거부·실패를 확인한다. |
| `network.unprocessed` | 이 서버의 마지막 처리 번호보다 크다. 아직 도착하지 않은 요청이 뒤늦게 실행될 수도 있다. |
| `network.expired` | 처리 번호는 지났고 해당 결과는 최근 64건 밖에 있다. |
| `network.conflict` | 같은 번호에 기록된 원래 세션·접속 세대·종류·대상·값 중 다른 부분이 있다. |
| `network.authority` | 접속 주체에게 허용되지 않은 요청이다. |

`send`는 현재 연결에서만 허용한다. `confirm`은 현재 연결에서 과거 요청을 조회하며, 응답의 원래 세션·세대·번호·수신자가 일치해야 한다. 게임만 저장하는 `host.snapshot()`과 `plan.resume`에는 처리 기록이 들어 있지 않다. 새 서버에서 결과를 찾지 못한 것만으로 이전 구매가 실패했다고 판단하면 안 된다.

## 전송과 확인

`remote(client, transport)`의 전송 함수는 메시지와 `AbortSignal`을 받아 `Result<Reply>`를 비동기로 반환한다. 위 예제는 같은 프로세스에서 메시지를 주고받는다. 실제 HTTP는 `httpTransport(url, headers)`를 사용한다. 서버의 HTTP 처리기가 접속 주체를 확인한 뒤 `networkResponse(host, peer, request)`를 호출한다. 인증은 호스트의 책임이다. 요청 본문의 이름을 접속 주체로 사용하지 않는다. `remote`는 기본적으로 5초 내에 네트워크 연결 실패에 한해 같은 명령과 조회를 최대 3회 시도한다. 세션 생성과 종료는 자동 재시도하지 않는다.

`npm run test:network`에서 `composition-network.test.ts`는 시뮬레이션한 유실·재정렬·중복과 권한을 검증한다. `network-http.test.ts`는 실제 루프백 서버를 열어 두 클라이언트의 지연, 응답 연결 종료, 재전송과 재접속을 확인한다. 테스트 전용 헤더는 연결 신원 대역이다. 공개망 접속과 실제 계정 인증은 검사하지 않는다. `everlight-inspect network.json --peer=Ada --at=1s`는 연결 없이 해당 상대가 받는 상태만 출력한다. `--schema=network`는 선언, `--schema=protocol`은 요청과 응답을 설명한다.

## WebSocket과 WebRTC 데이터 채널

`channelTransport(channel)`과 `serveChannel(host, peer, channel)`은 이미 열린 연결을 받는다. [WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)과 [RTCDataChannel](https://developer.mozilla.org/en-US/docs/Web/API/RTCDataChannel)의 메시지 이벤트, 전송 대기량과 연결 상태를 이용한다. WebRTC는 [데이터 채널 협상](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/createDataChannel)을 마친 양 끝을 사용한다. 연결 생성과 인증, 소켓 닫기는 호스트가 맡는다.

```ts
const receiver = serveChannel(host, 'Ada', serverChannel)
const sender = channelTransport(clientChannel, {timeout: seconds(1)})
const session = remote(replica('Ada'), sender.transport)
try {
  const joined = await session.join()
  if (joined.ok) await session.sync()
} finally {
  sender.dispose()
  receiver.dispose()
}
```

각 요청의 응답을 같은 번호로 모은다. 전송 단위는 최대 8192문자, 응답 하나는 최대 512조각이다. 순서가 바뀌거나 같은 조각이 여러 번 도착해도 모두 받아야 적용한다. 제한 시간 초과와 취소는 해당 요청의 조각과 대기를 해제한다. 같은 연결에서 대기 중인 요청은 64개까지다. `npm run test:network:browser`는 실제 Chrome에서 [ws](https://github.com/websockets/ws) 로컬 테스트 서버와 브라우저 안의 WebRTC 피어 두 개에 같은 검사를 수행한다. 외부 신호 서버나 장거리 회선은 사용하지 않는다.

## 플러그인의 복제 조건

플러그인 작성자는 `replicationContract`로 상태를 공개할 때 필요한 조건을 명시합니다. 호스트는 계약을 검사에 넣고 전송할 필드를 따로 선택합니다. `replicatedFields`는 기본 정책으로 공개할 수 있는 필드만 꺼냅니다. `localOnly` 필드는 어떤 클라이언트에게도 보낼 수 없습니다. `serverOnly`는 쓰기 권한을 나타내므로 다른 조건 없이 복제하면 모든 클라이언트가 읽을 수 있습니다.

```js
import assert from 'node:assert/strict'
import { component, entity, ref, when, event, increment } from 'everlight-engine/composition'
import {
  network, replicate, visibleTo, serverOnly, replicationContract, replicatedFields,
  localOnly, compileNetwork, compileNetworkResult,
} from 'everlight-engine/network'

const count = ref('Pack', 'rations')
const inventory = entity('Pack', component('rations', 4), component('serial', 75),
  when(event('eat'), increment('rations', -1)))
const contract = replicationContract('expedition.pack', 1,
  replicate(count, serverOnly(), visibleTo('Ada')),
  localOnly(ref('Pack', 'serial')))
const base = network(entity('Sled', component('x', 0)),
  replicate(ref('Sled', 'x'), serverOnly()))

const incomplete = compileNetworkResult(network(base, inventory, contract))
assert.equal(incomplete.error.code, 'network.missingReplication')
assert.deepEqual(incomplete.error.path, ['contracts', 0, 'fields', 0, 'signal'])

const run = compileNetwork(network(base, inventory, contract, replicatedFields(contract))).server('camp')
try {
  const names = peer => run.join(peer).value.fields.map(row => row.field)
  assert.deepEqual(names('Bo'), ['Sled.x'])
  assert.deepEqual(names('Ada'), ['Sled.x', 'Pack.rations'])
} finally {
  run.dispose()
}
```

계약과 호스트의 쓰기 주체, 입력 이벤트, 공개 대상 집합이 일치해야 합니다. 지정한 전송 빈도, 양자화 간격, 선형 보간 설정도 지켜야 합니다. 계약에 없는 전송 옵션은 호스트가 선택할 수 있습니다. 같은 계약 ID를 한 프로그램에 두 번 설치할 수 없습니다. 버전은 작성자가 명시하고 컴파일 오류 맥락에 보존합니다. 이 과정은 패키지를 다운로드하거나 버전을 협상하지 않습니다.

`network.contractScope`처럼 두 선언이 충돌하는 경우 `error.path`는 호스트의 설정을, `error.cause.path`는 플러그인이 선언한 조건을 가리킵니다. Studio의 **선언 검사**와 `everlight-inspect storage.yaml --peer=Ada` 모두 이 두 위치를 제공합니다. 복제 계약은 호스트의 선언에만 있고 전송 패킷에는 포함되지 않습니다.

## 재시작할 수 있는 서버

`plan.rooms(store)`는 [저장소](persistence.ko.md)의 조건부 쓰기를 사용한다. 각 요청의 게임 상태, 상대별 최근 64개 처리 결과, 미전달 출력을 [하나의 기록](../../schemas/room.schema.json)에 저장한다. 서버가 구매를 반영한 직후 끊겨도 새 연결에서 원래 결과를 조회할 수 있다. 아래 예제는 같은 메모리 저장소에서 서버를 교체한다. 프로세스를 재시작하려면 SQLite나 IndexedDB 같은 영속 저장소를 사용한다.

```js
import assert from 'node:assert/strict'
import { component, entity, event, when, increment, emit, ref } from 'everlight-engine/composition'
import { command } from 'everlight-engine/domains'
import { memoryStore } from 'everlight-engine/persistence'
import { network, replicate, serverOnly, grant, compileNetwork, remote, replica,
  inspectRoom, projectRoom } from 'everlight-engine/network'

const stock = ref('Store', 'stock')
const plan = compileNetwork(network(
  entity('Store', component('stock', 5),
    when(event('dispatch'), increment('stock', -1), emit('parcel'))),
  command('order', 'dispatch', 'Store'),
  grant('Ada', 'order'),
  replicate(stock, serverOnly()),
))
const rooms = plan.rooms(memoryStore())
const first = (await rooms.create('north')).value
const player = replica('Ada')
const link = remote(player, m => first.exchange('Ada', m))
assert.ok((await link.join()).ok)
const request = player.act('order').value
await first.exchange('Ada', request) // 응답을 잃었다고 가정한다.
await first.close()

const next = (await rooms.resume('north')).value
try {
  const client = replica('Ada')
  const session = remote(client, m => next.exchange('Ada', m))
  assert.ok((await session.join()).ok)
  assert.equal(client.read(stock), 4)
  const received = (await session.confirm(request)).value
  assert.ok(received.result.ok)
  assert.equal(received.session, first.session)
  const archive = next.archive()
  const summary = inspectRoom(archive).value
  assert.equal(summary.room.pending, 1)
  assert.equal(summary.outputs, 0)
  assert.equal(projectRoom(archive, 'Ada').value.processed, 1)
  const pending = next.outbox()
  assert.deepEqual(pending.map(p => p.output.name), ['parcel'])
  // 해당 저장 번호까지 모든 출력을 처리한 다음 확인한다.
  assert.ok((await next.acknowledge(pending[0].revision)).ok)
  assert.equal(next.outbox().length, 0)
} finally {
  await next.close()
}
```

- `create(slot, { seed, inputs })`는 새 슬롯에서만 성공한다. `resume(slot)`은 저장 기록과 같은 게임·권한 선언을 사용한다. 슬롯은 영문자로 시작하는 52자 이하의 식별자다. 열 때마다 저장 번호를 한 단계 올리고 해당 슬롯과 번호로 새 세션을 만든다. 이전 세션의 패킷을 실행할 수 없다. 새 `replica`로 접속해서 `confirm`으로 처리 결과를 확인한다.
- 서버와 저장하는 방 모두 `advanceToTick(tick)`으로 [절대 정수 마이크로초](../language/algebra.ko.md#정수-시각으로-두-사건의-간격-재기)를 지정할 수 있다. 스냅샷·수신증·패킷에는 같은 정수 시각을 사용한다. 호스트 입력이 실패했고 실행 상태와 대기 출력에 변화가 없으면 저장 번호를 올리지 않는다. 이미 소비한 타이머나 입력, 확정한 변경·출력은 실패해도 저장한다. 원격 규칙의 거부는 재전송에 응답할 수 있도록 수신증에 남긴다.
- `exchange`, `send`, `advanceTo`, `advanceToTick`, `acknowledge`는 비동기로 순서대로 처리한다. `networkResponse`와 `serveChannel`은 같은 서버를 받는다. `read`와 `snapshot`은 마지막으로 확정된 게임을 반환한다. 한 번에 처리 중인 요청과 대기 중인 요청을 합해 최대 64건이다. `close`는 접수한 요청이 끝날 때까지 기다린다. 저장소 연결은 호출자가 닫는다.
- 새 입력은 복제한 실행기에서 계산하고 저장에 성공한 뒤 공개한다. 기존 처리 결과 조회와 패킷 발행은 저장하지 않는다. 쓰기가 충돌하거나 결과가 불확실하면 해당 서버의 추가 처리를 멈춘다. 상대에게는 `network.storage`, 호스트의 `room.error`에는 원래 원인이 남는다. 다시 열어 이전 명령을 확인한다. 이전 서버는 다음 쓰기 때 충돌을 발견하므로 운영자는 동시에 여러 서버에서 같은 슬롯을 서비스하지 않도록 연결을 관리한다.
- 호스트는 `outbox()`를 앞에서부터 처리하고 **한 저장 번호의 출력 전체를 전달한 뒤** `acknowledge(revision)`으로 그 번호까지 지운다. 외부 효과를 처리한 뒤 확인 전에 중단되면 같은 출력이 남는다. 전달 대상은 `(slot, revision, index)`로 중복을 제거할 수 있다. 출력이 4096건을 넘는 요청은 `network.outboxFull`로 거부하고 처리 번호도 소비하지 않는다. 클라이언트가 이 대기열을 읽거나 지울 수 없다.
- 이 방식은 쓰기마다 전체 게임과 처리 기록을 복사하고 저장한다. 턴·거래처럼 저장 직후 결과가 필요한 경우에 적합하다. 고빈도 위치 갱신은 `plan.server`에서 별도로 측정한다. 저장소는 신뢰하는 호스트가 관리한다. 형식·참조와 공개 범위 검사는 저장 파일의 작성자를 증명하지 않는다.

`npm run test:network`의 `network-room-http.test.ts`는 SQLite 확정 직후 HTTP 응답 전에 별도 프로세스를 종료한다. 이어서 새 서버로 동일 주문을 확인하고 데이터베이스의 수량과 출력 기록을 대조한다. `npm run test:network:browser`는 WebRTC로 주문한 다음 IndexedDB를 닫았다가 열어 확인한다.

## 저장 파일을 다시 실행하기 전에 검사하기

`room.archive()`에는 비공개 상태와 처리 기록이 들어 있다. 호스트가 보관할 파일이며 클라이언트로 보내면 안 된다. `inspectRoom(archive, through?)`은 저장소에 접근하지 않고 기록된 상대, 처리 결과, 미전달 출력 개수를 확인한다. `through`는 절대 시각(초)이다. `outputs`에는 저장된 시각 이후 **새로** 실행된 출력만 센다. `projectRoom(archive, peer, through?)`은 같은 원본에서 지정한 상대의 전체 패킷을 만든다. 두 함수는 입력을 수정하거나 실제 방을 열지 않는다.

```sh
everlight-inspect market.json
everlight-inspect market.json --at=2s
everlight-inspect market.json --peer=Ada
```

Studio **선언 검사**에서 같은 JSON 또는 YAML 파일을 연다. 영수증의 번호·수신자·시각이 잘못됐으면 해당 필드로 이동한다. 플러그인의 공개 범위와 충돌한 정책은 `policy` 안의 두 원문 위치를 제공한다. 저장소 자체의 기록 번호와 슬롯 일치는 `resume`에서 추가로 확인한다.
