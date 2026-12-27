# 기능을 찾고 행동을 승인하는 기준

[전체 분석](analysis.ko.md) · [원문](proposal.ko.md) · 월드 호스팅 제안(`docs/features/world-hosting/proposal.ko.md`)

**01 Ultra 분석 · 2026-12-26** — 원문 8·25·30·43~44절에서 “사용할 수 있다”의 의미를 구분해야 한다. 어떤 구매 명령이 등록돼 있고 그 명령을 보낼 권한이 있어도, 마지막 한 개가 그사이 팔렸다면 실행은 거부된다. 권한이 같은 두 사람도 각자 다른 시점의 재고를 볼 수 있다.

## 세 가지 조회와 실행 시점의 검사

| 질문 | 현재 근거 | 보강할 내용 |
| --- | --- | --- |
| 무엇을 작성할 수 있나? | [`get api`](../../../packages/cli/src/api.ts)는 [빌드한 색인](../../../packages/capability/src/schema.ts)을 읽는다. `describe api grant`에서 능력 부여와 네트워크 허용이 각각 검색됐다. | 이름은 모듈까지 식별한다. 함수 서명에서 실행 권한을 추론하지 않는다. |
| 어떤 기능을 합성할 수 있나? | [`get capabilities`](../../../packages/cli/src/discovery.ts#L203)는 선택한 제작용 기능을 나열한다. 기본 구성에서 8개였고 `describe capability traveller`는 옵션 스키마를 돌려줬다. [플러그인 검사](../../../packages/engine/src/plugins/access.ts)는 생성한 선언의 읽기·쓰기·출력·오류를 계약과 대조한다. | 기존 명령의 뜻을 보존한다. 효과 검색에는 [플러그인 검색](../../../packages/engine/src/plugins/index.ts)과 규칙 분석을 활용하고, 컴파일러가 확인한 내용과 제작자가 선언한 약속을 구분한다. |
| 이 주체에게 무엇을 공개했나? | [`get actions`](../../../packages/cli/src/action-discovery.ts#L34)는 도메인 원본에서 전체 명령을, 네트워크·방·스냅샷에서 상대별 목록을 읽는다. [명령 허용](../../../packages/engine/src/network/actions.ts)과 [필드 공개](../../../packages/engine/src/network/server.ts#L82)는 별개다. | GUI·CLI·MCP가 같은 상대의 공개 결과를 소비하게 한다. 로컬 `--peer`는 조회할 대상을 선택한다. 실제 요청의 주체는 호스트가 인증한 연결에서 얻는다. |
| 지금 실행 가능한가? | [GAS의 `readActivation`](../../../packages/engine/src/gameplay/abilities/runtime.ts#L4385)은 비용과 실패·미평가 항목을 반환한다. [`decision`](../../../packages/compose/src/gameplay.ts#L81)은 견적과 확정에 같은 판정식을 쓴다. | 미평가 항목, 표시 가능한 거부 사유, 관측 시점을 보존한다. 권한과 도메인 조건은 효과를 적용하는 쪽에서 다시 검사한다. |

[CLI 호스트의 파일·실행 권한](../../../packages/cli/src/service.ts#L23)과 [실제 게임의 명령 권한](../../../packages/engine/src/network/server.ts#L164)도 각각 필요하다. 진단에 포함된 대상·기본값·거부 이유는 상대별 공개 정책을 따른다. 예를 들어 상점 내부의 재고 판정 코드를 에이전트의 계획 오류나 추적 로그를 통해 다시 노출하지 않는다.

## A1 · 명령은 보이지만 재고는 소진됐다

[상점 예제](../../../tests/network-counter.ts)의 접속자별 스냅샷을 실제 CLI와 복제본에 전달했다. Ada에게는 구매 요청 권한이 있고 Bo는 재고만 읽는다. Ada가 구매 요청을 만든 뒤 호스트가 재고를 8개에서 0개로 바꿨다. Ada의 주문은 거부됐고 잔액 20, 보유량 0이 유지됐다. 공개된 오류에는 내부 사유가 없었다. Ada가 최신 재고를 받아도 구매 명령은 목록에 남았다.

<details>
<summary>재현 코드 · 저장소 루트에서 node --import tsx --input-type=module로 실행</summary>

```js
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { compileNetwork, replica } from './packages/engine/src/network/index.ts'
import { counter, stock, cash, items } from './tests/network-counter.ts'

const ok = r => { assert.ok(r.ok); return r.value }
const host = compileNetwork(counter()).server('Shop')
const ada = replica('Ada'), bo = replica('Bo')
try {
  for (const [name, client] of [['Ada', ada], ['Bo', bo]]) {
    const packet = ok(host.join(name))
    ok(client.accept(packet))
    const cli = execFileSync(process.execPath, [
      '--import', 'tsx', 'packages/cli/src/main.ts', 'get', 'actions',
      '--stdin', '--peer', name, '--pass-through',
    ], { input: JSON.stringify(packet), encoding: 'utf8' })
    assert.deepEqual(JSON.parse(cli), client.actions())
  }
  assert.deepEqual(ada.actions().map(a => a.id), ['buy'])
  assert.deepEqual(bo.actions(), [])
  assert.deepEqual([bo.read(stock), bo.read(cash)], [8, undefined])
  assert.equal(bo.act('buy').error.code, 'network.authority')
  const request = ok(ada.act('buy', 2))
  assert.equal(host.receive('Bo', request).error.code, 'network.authority')
  ok(host.send('emptyStock', 1, 'Counter'))
  assert.deepEqual([ada.read(stock), host.read(stock)], [8, 0])
  const receipt = ok(host.receive('Ada', request))
  assert.equal(receipt.result.error.code, 'network.actionRejected')
  assert.equal(receipt.result.error.context.committed, false)
  assert.doesNotMatch(JSON.stringify(receipt), /internal\.inventory/)
  assert.deepEqual([host.read(cash), host.read(items)], [20, 0])
  ok(ada.accept(ok(host.frame('Ada', ada.cursor))))
  assert.equal(ada.read(stock), 0)
  assert.deepEqual(ada.actions().map(a => a.id), ['buy'])
} finally {
  host.dispose()
}
```

</details>

## A2 · 같은 시각에 저장 번호가 네 개다

같은 예제를 [저장 가능한 방](../../../packages/engine/src/network/room.ts)에서 실행했다. 모든 행에서 게임 시각은 0이었다. 방의 저장 번호는 영수증이나 미전달 출력 목록을 저장할 때도 바뀐다.

| 조작 | 방의 저장 번호 | 잔액 | 보유량 | 전달 대기 출력 |
| --- | ---: | ---: | ---: | ---: |
| 생성 | 1 | 20 | 0 | 0 |
| 3개 구매 | 2 | 8 | 3 | 1 |
| 같은 번호·원문 재전송 | 2 | 8 | 3 | 1 |
| 같은 번호로 2개 요청 | 2 | 8 | 3 | 1 |
| 새 번호로 3개 요청, 잔액 부족 | 3 | 8 | 3 | 1 |
| 출력 수신 확인 | 4 | 8 | 3 | 0 |

[서버](../../../packages/engine/src/network/server.ts#L155)는 같은 요청에 기존 영수증을 돌려주고 같은 번호의 다른 내용은 거부했다. 상대별 최근 64건의 기록이므로 장기 과제의 영구 중복 방지 수단으로 쓰기에는 부족하다. 방의 저장 번호 하나로 견적의 유효성을 판단하면 출력 수신 확인만으로도 견적이 무효화될 수 있다. 게임 시각만 비교하면 구매에 따른 변경을 놓친다.

<details>
<summary>재현 코드 · 저장소 루트에서 node --import tsx --input-type=module로 실행</summary>

```js
import assert from 'node:assert/strict'
import { compileNetwork, replica } from './packages/engine/src/network/index.ts'
import { memoryStore } from './packages/engine/src/persistence/index.ts'
import { counter, cash, items } from './tests/network-counter.ts'

const ok = r => { assert.ok(r.ok); return r.value }
const room = ok(await compileNetwork(counter()).rooms(memoryStore()).create('Shop'))
const ada = replica('Ada')
const send = async request => ok(await room.exchange('Ada', request))
const state = () => [room.revision, room.tick, room.read(cash), room.read(items), room.outbox().length]
try {
  ok(ada.accept(await send({ kind: 'join', version: 1 })))
  assert.deepEqual(state(), [1, 0, 20, 0, 0])
  const first = ok(ada.act('buy', 3))
  const paid = await send(first)
  assert.ok(paid.result.ok)
  assert.deepEqual(state(), [2, 0, 8, 3, 1])
  assert.deepEqual(await send(first), paid)
  assert.deepEqual(state(), [2, 0, 8, 3, 1])
  const conflict = await room.exchange('Ada', { ...first, value: 2 })
  assert.equal(conflict.error.code, 'network.conflict')
  assert.deepEqual(state(), [2, 0, 8, 3, 1])
  const refused = await send(ok(ada.act('buy', 3)))
  assert.equal(refused.result.error.code, 'supply.insufficient')
  assert.deepEqual(state(), [3, 0, 8, 3, 1])
  ok(await room.acknowledge(2))
  assert.deepEqual(state(), [4, 0, 8, 3, 0])
} finally {
  await room.close()
}
```

</details>

## 원문에 보강할 검증 조건

아래는 **검토안**이다. 현재 [시나리오 편집](../../../packages/engine/src/intent/edit.ts)은 이전 옵션 값을 대조하며 [런타임 패치](../../../packages/engine/src/declaration/schema.ts#L47)는 인스턴스의 상태와 시계 경로만 받는다. 28절의 의도 편집 예시는 별도 검증이 필요하다.

- **8·30·43~44절, B06·B14.** 같은 상점을 조회할 때 주체별로 공개된 행동 ID·입력 범위·거부 사유가 매체 간 일치해야 한다. 관전자에게 구매를 요청해도 상태와 출력은 변하지 않아야 한다. 관측할 수 없는 잔액을 0으로 표시하지 않는다.
- **19·28·31절, B05·B07·B13.** 승인할 때 의도의 판본, 선택한 계획과 인자, 대상의 세대, 허용한 효과와 비용 상한을 고정한다. 사용자가 수량을 수정했으면 이전 승인으로 변경된 주문을 실행할 수 없어야 한다. 재고만 바뀌면 실행 직전에 가격·수량과 필수 조건을 다시 검사한다. 승인 범위를 벗어나면 중단한다.
- **20·36·40절, B12.** 미리보기는 예상 출력만 기록하고 실제 지급·파일 쓰기·외부 발송 횟수가 0이어야 한다. 효과를 알 수 없는 호출은 격리할 수 있을 때만 시험한다. 실거래에서 결과가 불명확하면 원래 요청으로 영수증을 조회한다. 확인 기간을 넘겼다면 별도의 거래 기록을 대조하기 전까지 다시 지급하지 않는다.

A1과 A2는 메모리 안의 상점과 로컬 CLI에서 검증했다. 실제 인증, 권한 회수, 사람의 승인, MCP, 외부 결제 및 격리 실행은 시험하지 않았다.

## 관련 회귀 검사

아래 6개 파일의 테스트 36개가 통과했다. A1과 A2는 이 집계에 포함하지 않았다.

```sh
node --import tsx --test tests/composition-network-actions.test.ts tests/composition-network-room.test.ts tests/composition-network-confirm.test.ts tests/composition-plugins.test.ts packages/cli/tests/action-discovery.test.ts packages/cli/tests/service.test.ts
```
