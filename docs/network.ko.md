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
