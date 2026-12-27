# P2 02 Max · HUD와 도구의 기대 출력

[공개 관측과 주문 인계 계약](p2-contract.ko.md) · [기대값 JSON](p2-expected.json) · [기존 동작](p2-analysis.ko.md) · [개발 계획](development.ko.md#p2-표현과-도구)

이 문서의 명령·도구·출력은 [03에서 구현해 대조한 규격](progress.ko.md#p2-03-구현-결과)이다. JSON은 여러 시험의 기대값을 모은 검증 자료다. 각 호출은 그 안에서 해당 주체와 사례에 지정한 값 하나만 받는다. 파일 전체를 플레이어·도우미·시험 에이전트에게 전달하지 않는다.

## 연결과 연산

호스트가 이미 인증한 로컬 연결을 HUD와 두 도구에 각각 제공한다. 세 클라이언트가 같은 소유자를 보도록 03 예제에서는 호스트가 CLI 자식 프로세스와 MCP 서버에 별도의 상속된 통신 채널을 연결한다. 표준 입출력은 각 도구 프로토콜에 그대로 쓴다. 채널마다 주체·연결 번호·허용 연산을 호스트가 고정하고 호출마다 현재 정책을 검사한다. 연결이 없으면 `interface.unavailable`로 끝낸다. 입력 파일·패킷·방·다른 프로세스로 대체하거나 새 게임을 시작하지 않는다.

| 의미 | HUD 동작 | CLI · `everlight` 뒤에 입력 | 로컬 MCP · `tools/call`의 이름과 인자 |
| --- | --- | --- | --- |
| 공개 실행과 요청 찾기 | 대상·진행 중인 요청 선택 | `get interfaces` | `everlight.interface_list` · `{}` |
| 현재 관측과 행동 설명 | 상태·행동·도움말 표시 | `inspect interface shop-a4` | `everlight.interface_read` · `{"id":"shop-a4"}` |
| 기존 결과 읽기 | 주문 상세 열기·새로고침 | `inspect interface shop-a4 --ref R1` | `everlight.interface_read` · `{"id":"shop-a4","ref":"R1"}` |
| 공개 사건 읽기 | 알림 이력 열기 | `inspect interface scout-a1 --events` | `everlight.interface_read` · `{"id":"scout-a1","events":true}` |
| 새 직접 입력 | 물약 버튼 활성화 | `run interface scout-a1 --basis S0 --input-id in-H1 --action potion --value 1` | `everlight.interface_run` · `{"id":"scout-a1","basis":"S0","inputId":"in-H1","action":"potion","value":1}` |
| 원래 영수증 대조와 정산 | 확인 권한이 있는 도우미의 명시적 처리 | `resolve interface shop-a4 --ref R1` | `everlight.interface_resolve` · `{"id":"shop-a4","ref":"R1"}` |

- **호출 모양.** `interface`와 복수 별칭 `interfaces`를 하나의 새 리소스로 등록한다. 표에 적은 입력은 모두 필수이며 추가 게임 인자는 거절한다. `inspect`에서 `ref`와 `events`는 함께 쓸 수 없다. 식별자는 의미를 해석하지 않는 문자열이다. 새 직접 입력 ID는 `in-` 뒤에 한 글자 이상을 붙인다. `R1`을 새 입력 ID로 보내면 `interface.argument`다. `value`는 기본값 없는 정수다. `--request-id`는 호출 상관관계에만 쓰고 [예약 옵션](../../../packages/cli/src/options.ts#L23) `--request`를 재정의하지 않는다.
- **호환성.** `get api`는 작성용 API, `get capabilities`는 제작 기능을 나열한다. [`get actions`와 `describe action`](../../../packages/cli/src/action-discovery.ts#L34)은 도메인·세션·방·네트워크·패킷에 따른 의미를 유지한다. `run action`, [`confirm room`](../../../packages/cli/src/room-delivery.ts#L100), Intent v1, `everlight.observe`도 그대로 둔다. 기존 저장 방의 순번을 `R1`에 연결하지 않는다.
- **프로세스 권한.** CLI의 앞 네 행은 `read`, 뒤 두 행은 `read`와 `control`이 필요하다. [`--read-only`](../../../packages/cli/src/service.ts#L17)에서는 뒤 두 행이 `permission.denied`로 끝난다. 플레이어용 연결은 표의 연산과 그 공개 도움말만 허용한다. 파일·저장 방·출력 대기열을 읽는 제작용 명령에는 연결을 제공하지 않는다. 호스트용 CLI에서 `--read-only`만 켜면 [출력 대기열도 읽을 수 있다](p2-analysis.ko.md#저장한-방에서는-원래-결과를-찾을-수-있다).
- **MCP.** `everlight-mcp --interface`에서만 위 네 도구를 제공한다. `--interface --read-only`면 `interface_list`와 `interface_read` 두 개만 등록하고 쓰기 도구 호출은 미등록 오류 `-32602`로 끝낸다. 어느 쪽에도 제작용 도구를 섞지 않는다. `--interface`가 없는 [기존 stdio 모드](../../../tests/multi-world-interfaces.mjs#L176)는 일반 13개·읽기 전용 6개를 유지한다. 등록 목록은 도구의 종류만 알리고 구체적인 행동·기본값을 열거하지 않는다.
- **읽기 전용의 효과.** 이미 열린 실행의 허용 결과만 읽는다. 쓰기 세션 생성, 게임 시간 전진, 원래 요청 전송·확인, 예약 변경·정산, 저장, 사건 발행·수신 확인과 소비 위치 이동은 모두 0건이다. 읽기 캐시와 계측값은 게임 상태와 분리한다.

### 결과를 대조하는 방법

같은 호출에서 HUD가 받은 공개 데이터, CLI `--json`의 본문, MCP의 구조화·텍스트 본문을 비교한다. 문자열로 렌더링한 단어만 비교하면 누락과 비공개 필드 유출을 잡을 수 없다.

1. **공통 결과**는 [Result](../../../packages/engine/src/result.ts#L34) 형태다. 읽기·명령 접수에 성공하면 `{ok:true,value}`다. `value`가 요청 기록이면 처리 결과는 `status`가 결정한다. 접수 뒤 도메인이 거절한 경우에도 기록을 읽는 호출은 성공한다. `ok=true` 또는 기존 `client.buy`의 반환값만으로 구매 성공을 표시하지 않는다.
2. **CLI**는 [기존 응답](../../../packages/cli/src/command-schema.ts#L8)에 따라 공통 결과에 `protocolVersion:"1"`과 호출별 `requestId`를 붙인다. 성공은 종료 코드 0, 호출 거절·실패는 1이다. 플레이어 오류에 `locations`·`observed`를 덧붙이지 않는다.
3. **MCP**의 정상 도구 응답은 `structuredContent`가 공통 결과이고 `JSON.parse(content[0].text)`도 동일해야 한다. `isError`는 `!ok`다. 미등록 도구의 JSON-RPC 오류에는 도구 결과가 없다.
4. **비교에서 제외하는 것**은 위 통신용 봉투, 매체별 표현과 호스트 발급 ID의 실제 철자뿐이다. 예시 ID는 시험 시작 시 대응을 고정해 동일성·변경·폐기를 검사한다. 확정 순번, 원본 시각, 권한 판본, 함께 묶은 근거, 누락된 키와 명시적 `null`은 비교 대상이다. 허용되지 않은 키가 하나라도 있으면 실패다.

### 공개와 실행의 네 단계

| 단계 | 판단 근거 |
| --- | --- |
| 등록 | 설치된 API·제작 기능·연산 설명을 찾을 수 있다. 실행 중인 대상이나 플레이어 권한을 증명하지 않는다. |
| 공개 | `catalog`는 현재 연결에서 볼 수 있는 대상과 원요청의 참조 목록이다. `views.*.actions`는 해당 주체에게 공개한 행동만 담는다. 도메인 원본을 조회하지 않는다. |
| 요청 가능 | `canSubmit`이 참이고 현재 행동 목록에 있으며 쓰기 권한과 입력 기준이 유효해야 직접 요청할 수 있다. `canResolve`는 원요청 대조 권한이다. 두 권한은 독립적이며 읽기 전용에서는 모두 거짓이다. |
| 실행 가능 | `readiness`는 해당 관측 시점의 공개 가능한 견적이다. `ready`·`blocked`·`unchecked`를 구분한다. 주문은 수량에 따라 비용이 달라지므로 `unchecked`다. 실행 시 소유자가 실제 조건을 다시 검사한다. |

`catalog.ada`는 두 대상이 열리고 `R1`을 접수한 뒤의 예다. `refs`는 열람 가능한 현재 보존 기록만 나열한다. `catalog.bo`는 관전자, `catalog.helper`는 확인을 위임받은 도우미다. 직접 입력이 접수되면 해당 주체의 `refs`에 입력 ID도 들어간다. helper는 자기 요청의 참조로 상태만 읽으며 일반 상점 관측과 사건 이력을 열지 못한다. 읽기 전용의 목록은 동일한 읽기 정책에서 두 권한만 거짓으로 바꾼다.

## 세 경로의 기대 출력

아래 `views`·`results` 등은 [기대값 JSON](p2-expected.json)의 키다. CLI 열은 `--json`의 `value`, MCP 열은 `structuredContent.value` 기준이다. HUD 열에는 기본 한국어 표시를 적었다. 세 경로가 같은 기준을 전달하면 배치와 문구는 바꿀 수 있다. 단위와 조건 설명은 공개 선언에서 가져오며 클라이언트가 문구를 해석해 조건을 계산하지 않는다.

| 상황 | HUD | CLI | 로컬 MCP |
| --- | --- | --- | --- |
| 정찰병 799/1,000, 물약 2병 | 80% · 미달, 막대 0.799. 물약과 마법의 비용·회복량 안내 | `views.scout799`, `potion` 1병·`spell` 1회 | `views.scout799`, 기준 `hpRatio ≥ 0.8`과 거짓 |
| 같은 실행에서 `change(1)` | 80% · 달성, 막대 0.8 | 같은 형태에서 `hp=800, commit=1, condition=true`, 새 기준 | CLI와 같은 값, 물약 2병 그대로 |
| 별도 799 표본에서 물약 1병 사용 | 83% · 달성, 막대 0.829, 물약 1병 | `results.direct`. 다시 읽으면 HP 829, 확정본 1 | 같은 입력 재전달도 `results.direct`, 새 소비 0건 |
| 구매 확정 직후 | 구매 완료 · 보유 2개 · 잔액 12코인 | `views.shop20`에서 `timeUs=0`, 요청은 `results.applied` | 동일한 관측과 결과를 별도 조회 |
| 20ms, 복제본의 보유량은 0 | 구매 완료 · 보유 2개. 상세에서 1회·8코인, 목표 달성 | `views.shop20`, `results.applied` | 동일. `buy`는 정수 1~3개, `items ≥ 2` 참 |
| 50ms, 복제본도 2개 | 같은 보유량과 판정, 새 알림 없음 | `timeUs=50000`, 확정본 1, `R1`은 그대로 | 같은 값을 읽고 추가 주문 0건 |
| 응답 유실, 보유량은 이미 2 | 보유 2개 · 주문 결과 대기 · 8코인 예약 | `views.shop20`과 `results.pending`. 지출은 `null` | 수량 조건 참, 비용과 종합 판정 대기. 조회로 정산하지 않음 |
| helper가 대기 주문을 확인 | Ada가 다시 열면 구매 완료 · 8코인 사용 | helper에게 `results.helper`, Ada에게 `results.applied`의 `recordRevision=3` | 같은 역할에 같은 결과. helper에게 비용·잔액·수량은 없음 |
| 50ms에 Ada→Bo | 재고 6개만 표시. 구매·주문·목표·계좌 영역 제거 | `views.bo50`, `R1` 조회는 `denied` | 같은 관측. 거절은 텍스트·구조화 양쪽에 `denied` |
| 별도 상점에서 잔액 20, 단가를 21로 올린 뒤 1개 요청 | 자원 부족 · 구매되지 않음 | `results.insufficient`. `buy`는 계속 공개 | 같은 결과. 단가·내부 판정은 생략 |
| 2개 주문 접수 뒤 재고 소진 | 구매 거절. 사유를 지어내지 않음 | `rejected / none`, `network.actionRejected` | 같은 공개 코드만 제공. 재고 0은 관측에서 따로 보임 |
| 같은 경고 2건과 첫 건의 재전달 | 경고 2건, 아래의 접근성 경로 사용 | `events`의 서로 다른 키 두 개 | `events`가 같은 순서, 재조회로 확인·재생 0건 |

### 요청 기록과 오류의 경계

- `revision`은 현재 공개 정책 판본, `intentRevision`은 위임한 의도의 판본이다. `recordRevision`은 요청별로 접수 시 1, 확정 또는 응답 유실을 기록하면 2, 대기 해소 시 3이다. 재조회로 늘지 않는다. `throughUs`는 위임 시작부터의 판정 기한이다. `commit`과 `atUs`는 실제 적용을 입증할 때만 요청 결과에 넣는다.
- 직접 명령은 `results.direct`처럼 행동·수량·단위와 결과를 돌려준다. 거절되면 `results.insufficient`처럼 적용 지점을 생략하고 공개 코드만 넣는다. 물약이 0이면 `potion`은 남고 `readiness=blocked`다. 사용 시 `rejected / none`과 공개 코드 `supply.insufficient`를 반환한다. 호스트 오류 `empty`를 그대로 전달하지 않는다.
- 위임은 Ada에게 `results.applied`의 주문 횟수·한도·비용과 판정을 포함한다. `accepted`와 `pending`은 `spent=null`, `reserved=8`이다. `cancelled`·`rejected`는 둘 다 0이다. 미확정 상태에서 이력이 만료되면 `unknown`, `spent=null`, `reserved=8`이 되고 수량이 이미 충족된 사례의 비용과 종합 판정은 `unknown`이다. 승인한 주문을 접수한 뒤 실행하기 전에는 수량·비용·종합 판정이 `pending`이고 횟수는 `met`이다. 알림 실패는 적용 결과에서 `delivery=failed`만 달라진다. 모든 판정은 [원래 기록](p2-contract.ko.md#주문을-여는-절차)을 따른다. helper에게는 `results.helper`의 네 키만 공개한다. 도우미가 위임을 잃으면 이 응답도 `denied`로 바뀐다.
- **호출 자체의 실패**는 `denied`와 같은 닫힌 오류 형태다. 미허용 대상·행동·참조와 존재하지 않는 참조는 `interface.denied`, 충돌은 `interface.conflict`, 폐기된 기준은 `interface.stale`다. 허용된 행동의 잘못된 값은 `interface.argument`, 읽기 실패는 `interface.unavailable`이다. 마지막 두 경우는 각각 `rejection/validation`과 `failure/runtime`을 사용한다. 나머지는 `rejection/runtime`이다. 경로는 빈 배열, 문맥은 빈 객체다. 기존 명령 파서의 문법 오류와 프로세스 권한 거절은 기존 코드를 유지하며 비공개 값을 붙이지 않는다.
- **관측 근거가 없을 때** 원격 패킷에 있는 0을 주문 미달이나 잔액으로 표시하지 않는다. 원래 결과만 확인할 수 있다면 그 결과만 표시하고 현재 관측은 ‘확인 중’으로 둔다. 두 조회가 다른 확정본을 가리키면 시점을 구분한다. 원주문으로 받은 수량을 이후의 선물과 합쳐 귀속하지 않는다.

### 알림과 접근성

정찰병 실행의 공개 알림 스트림에 [R2의 종 두 번과 첫 수신 응답 유실](representation.ko.md#r2--똑같은-경고-두-건과-같은-경고의-재전달을-구분한다)을 연결한다. 최초 `Alerts.1.0`은 한국어 경고 ‘위험’과 소리·섬광을 각각 한 번 전달한다. 그 뒤 언어를 영어로 바꾸고 24px·음소거·동작 줄이기를 적용한다. 기존 표시의 번역은 가능하나 기존 경고를 다시 읽거나 재생하지 않는다.

같은 키를 재전달한 뒤 `Alerts.2.0`을 보낸다. 두 번째 사건은 ‘Danger’ 자막과 보조기기용 텍스트 알림을 각각 한 번 전달하며 소리·섬광은 0회다. `events.entries`에는 발생 순서대로 두 건이 남는다. 동일 키를 다시 읽어도 장치로 전송하지 않는다. 이력이 비면 빈 목록이고, 앞부분이 누락됐으면 `gap=true`로 구분한다. 시험용 수신자 도달과 실제 장치 재생·사용자 인지는 별도 증거로 남긴다.

## 기대값의 원자료 확인

저장소 루트에서 다음 블록을 `node --import tsx --input-type=module`의 표준 입력으로 실행한다. [첫 회차 예제](../../../examples/interface-intent/)가 실제로 반환하는 필드와 단위, 처리 기록을 대조한다. CLI 의존성을 빌드한 사본에서 13개 예시 응답이 기존 응답 형식에 맞는지도 검사한다. 새 연결과 권한 검사는 [통합 시험](../../../tests/interface-channels.mjs)에서 검증한다. 기기 전달은 시험 수신자까지 확인했다.

<details>
<summary>현재 소유자의 값과 기대값 대조</summary>

```js
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileScout, scoutSpec } from './examples/interface-intent/scout.ts'
import { openShop, shopInterface } from './examples/interface-intent/shop.ts'
import { openCounter, value } from './examples/interface-intent/shop-network.ts'
import { errorSchema } from './packages/engine/src/result.ts'
import { responseSchema } from './packages/cli/src/command-schema.ts'

const file = 'docs/features/interface-intent/p2-expected.json'
const { catalog, views, results, events, denied } = JSON.parse(readFileSync(file, 'utf8'))
assert.deepEqual(errorSchema.parse(denied.error), denied.error)

const payloads = [...Object.values(catalog), ...Object.values(views), ...Object.values(results), events]
for (const response of [denied, ...payloads.map((value) => ({ ok: true, value }))]) {
  const envelope = { protocolVersion: '1', requestId: 'case-1', ...response }
  assert.deepEqual(responseSchema.parse(envelope), envelope)
}
assert.deepEqual(Object.keys(results.helper).sort(), ['id', 'recordRevision', 'ref', 'status'])
assert.deepEqual(catalog.bo[0].refs, [])
assert.equal(events.entries.length, 2)
assert.equal(new Set(events.entries.map(({ key }) => key)).size, 2)

function compare(sample, expected, spec) {
  const { actions, ...observed } = sample
  const { id, basis, criterion, units, actions: listed, ...fields } = expected
  assert.deepEqual(observed, fields)
  assert.deepEqual(Object.keys(units).sort(), Object.keys(observed.values).sort())
  for (const [key, unit] of Object.entries(units)) assert.equal(unit, spec.fields[key].unit)
  assert.deepEqual(Object.keys(actions).sort(), Object.keys(listed).sort())
  for (const [key, { min, max }] of Object.entries(actions)) {
    const input = listed[key].input
    assert.deepEqual([input.kind, input.min, input.max], ['integer', min, max])
  }
  if (criterion) {
    const v = observed.values
    const measured = criterion.metric === 'hpRatio' ? v.hp / v.maxHp : v.items
    assert.equal(measured >= criterion.minimum, observed.condition)
  }
}

const plan = compileScout({ initial: 799, maxHp: 1000, potions: 2 })
for (const mode of ['change', 'potion', 'spell']) {
  const scout = plan.open('threshold')
  try {
    const first = scout.port.observe()
    compare(first, views.scout799, scoutSpec)
    if (mode === 'change') scout.change(1)
    else assert.equal(scout.port.invoke('in-H1', mode, 1), true)
    const { values, condition, commit } = scout.port.observe()
    const hp = { change: 800, potion: 829, spell: 839 }[mode]
    assert.deepEqual([values.hp, condition, commit], [hp, true, 1])
    assert.equal(values.potions, mode === 'potion' ? 1 : 2)
    assert.equal(values.mana, mode === 'spell' ? 0 : 1)
  } finally {
    scout.close()
  }
}

for (const loseReply of [false, true]) {
  const shop = openShop({ loseReply })
  try {
    const viewer = shop.viewer('Ada')
    const order = shop.propose()
    assert.ok(order.approval.approve('Ada'))
    assert.equal(order.submit('helper', 'R1').status, 'accepted')
    order.execute('helper', 'R1')
    assert.equal(shop.counter.poll(20_000).items, 0)
    compare(viewer.client.observe(), views.shop20, shopInterface)
    const first = order.report()
    const expected = loseReply ? results.pending : results.applied
    assert.deepEqual(first.evaluation, expected.evaluation)
    assert.equal(first.delivery, expected.delivery)
    assert.equal(first.ledger.reserved.coin, expected.cost.reserved)
    assert.equal(first.ledger.request, expected.ref)
    assert.equal(first.ledger.revision, expected.intentRevision)
    assert.equal(first.ledger.status, loseReply ? 'unknown' : 'applied')
    assert.equal(order.confirm('helper', 'R1'), results.helper.status)
    const final = order.report()
    assert.deepEqual(final.evaluation, results.applied.evaluation)
    assert.equal(final.result.commit, results.applied.commit)
    assert.equal(final.result.atUs, results.applied.atUs)
    assert.equal(final.ledger.spent.coin, results.applied.cost.spent)
    assert.equal(final.ledger.reserved.coin, 0)
    assert.equal(final.ledger.requests, 1)
    assert.equal(shop.counter.poll(50_000).items, 2)
    const late = viewer.frame()
    viewer.authenticate('Bo')
    assert.equal(late(), false)
    compare(viewer.client.observe(), views.bo50, shopInterface)
    assert.deepEqual(shop.counter.outputs, [2])
  } finally {
    shop.close()
  }
}

const market = openCounter()
try {
  value(market.host.send('reprice', 21, 'Counter'))
  const result = market.order(1).receipt.result
  assert.equal(result.error.code, results.insufficient.code)
  assert.equal(result.error.context.committed, false)
  assert.deepEqual(market.state(), { stock: 8, cash: 20, items: 0 })
  assert.deepEqual(market.outputs, [])
} finally {
  market.close()
}
```

</details>
