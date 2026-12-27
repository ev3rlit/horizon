# P2 02 · 세 경로의 기대 출력과 설계 검산

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[공개 범위와 인계 결정](p2-design.ko.md) · [P2 01의 실제 출력](bound-p2-analysis.ko.md) · [원래 여섯 실험](p2-verification.ko.md) · [실행 기록](bound-progress.ko.md#p2-02-max-공개-결과와-인계-결정)

아래 JSON은 **03의 기대값**이다. 검산 코드는 현재의 상점·정찰병을 실행하고, 제안한 변환과 전달 규칙 중 일부를 모형으로 대조한다. 마지막 검사는 기존 CLI에 형식만 임시 등록한다. 새 CLI 명령이나 MCP 도구가 설치되지는 않는다.

## 공유할 값

[상점](../../../examples/interface-intent/shop.ts)의 소유자가 두 개를 확정한 직후, Ada에게 공개할 `view`다. 읽기 전용과 일반 연결이 같은 범위를 읽으면 이 값은 같다. 값과 함께 의미와 단위를 전달한다. 입력은 정수 1~3개다. 비공개 단가로 구매 가능 수량을 계산해서 노출하지 않으므로 `availability`는 `unknown`이다.

```json
{
  "id": "counter",
  "source": {
    "run": "Shop", "generation": 4, "target": "Counter", "clock": "shop",
    "commit": 1, "timeUs": 0, "subject": "Ada", "revision": 0
  },
  "fields": {
    "stock": { "value": 6, "meaning": "available", "unit": "item" },
    "cash": { "value": 12, "meaning": "balance", "unit": "coin" },
    "items": { "value": 2, "meaning": "owned", "unit": "item" }
  },
  "actions": {
    "buy": {
      "value": { "type": "integer", "min": 1, "max": 3, "unit": "item" },
      "effects": ["debit", "transfer"], "availability": "unknown"
    }
  },
  "goal": { "id": "stockUp", "version": 1, "test": { "field": "items", "atLeast": 2, "unit": "item" } },
  "condition": true
}
```

**대상 목록**은 `{targets:[{id,title}]}` 형태다. 제목과 대상 ID만으로 조회를 시작할 수 있도록 도구 설명에 상세 조회 방법을 싣는다. 숨긴 대상과 전체 개수는 싣지 않는다.

**대상별 응답**은 `{view,canSubmit,requests,basis?,eventCursor?}`다. `requests`에는 현재 허용된 요청 참조만 넣는다. Ada는 이 예제에서 `["q1"]`을 받는다. `canSubmit`은 이 접속에서 직접 제출할 수 있는 행동이 있는지를 나타낸다. 거짓이면 `basis`를 생략한다. 참이어도 실제 집행은 현재 값과 정책을 다시 검사한다. 사건을 읽을 수 있으면 관측 시점까지의 위치를 `eventCursor`로 준다. 새 구독과 재동기화는 이 위치 다음부터 시작한다. `basis`와 커서는 인증된 범위에서만 유효하므로 서로 다른 접속의 문자열 동등성을 요구하지 않는다.

**영수증**은 별도 조회한다. 다음은 구매 응답이 유실되고 알림 전달이 실패한 예제에서 Ada가 확인 전후로 받은 두 응답을 순서대로 나열한 것이다. 실제 조회 한 번에는 그 시점의 한 건만 반환한다. `effectAt`은 원래 적용 시점이다. 확인 시점의 관측값을 거꾸로 붙이지 않는다. 호스트는 같은 요청의 상태·전달 결과·확인 가능 여부가 바뀔 때만 `resultRevision`을 올린다.

```json
[
  { "ref": "q1", "id": "counter", "action": "buy", "value": 2, "unit": "item",
    "resultRevision": 0, "accepted": true, "status": "unknown", "delivery": "unconfirmed" },
  { "ref": "q1", "id": "counter", "action": "buy", "value": 2, "unit": "item",
    "resultRevision": 1, "accepted": true, "status": "applied", "delivery": "failed",
    "effectAt": { "commit": 1, "timeUs": 0 } }
]
```

## 세 경로의 기대 출력

CLI는 `--json`의 `value`, MCP는 `structuredContent.value` 및 텍스트를 다시 파싱한 `value`, HUD는 표시 직전 공개 모델을 비교한다. 같은 권한·시점일 때 공개 값과 영수증의 모든 키와 값이 같아야 한다. 전송별 ID·글자 크기·번역은 비교에서 제외한다. HUD는 상세 보기에서 행동 인자·단위·판정 근거·요청 상태를 확인할 수 있어야 한다.

| 입력과 시점 | HUD에 보일 결과 | CLI에서 읽을 결과 | 로컬 MCP에서 읽을 결과 |
| --- | --- | --- | --- |
| Ada가 대상 탐색 | 상점·정찰병 선택 가능 | `get interface`에서 `counter`, `scout`과 조회 방법 | `get_interface({})`에서 같은 대상과 설명 |
| 상점 초기값 | 재고 8개, 20코인, 보유 0개, 미달 | `get interface counter`의 확정본 0, 조건 거짓, `buy` 1~3개 | `get_interface({id:"counter"})`에서 같은 단위·범위·근거 |
| Ada의 R1 적용 후, 응답 유실 | 재고 6개, 12코인, 보유 2개, 달성, 주문 확인 중 | 위 `view`와 `get interface-request q1`의 첫 응답 | 위 `view`와 `get_interface_request({ref:"q1"})`의 첫 응답 |
| 도우미가 원요청을 확인한 뒤 | 목표 달성, 구매 적용, 알림 실패 | 같은 관측과 두 번째 영수증 | 같은 관측과 두 번째 영수증. 텍스트에도 동일한 전달 결과 |
| 원래 도우미가 자기 주문만 확인 | 적용 여부만 표시 | `confirm interface-request q1`의 결과는 `{ref:"q1",status:"applied"}` | `confirm_interface_request({ref:"q1"})`도 같은 결과. 잔액·승인 내역 생략 |
| 같은 구매의 정상 전달 대조군 | 구매 적용, 전달 완료 | `applied/delivered` | `applied/delivered` |
| Bo로 전환한 직후 | 재고 6개만 표시, 구매 제어와 이전 주문 없음 | 같은 시계·확정본, 주체 Bo·정책 1, `fields.stock`만 유지, `actions:{}`, `condition:null`, `requests:[]`, `canSubmit:false` | 같은 결과. `goal`·`basis`와 숨긴 필드의 이름·기본값도 생략 |
| 정찰병 시작 | 체력 50/100점, 마나 1점, 물약 2병, 미달 | `get interface scout`에서 `battle` 세대 1, Scout, 시계 `battle`, 확정본 0, 0µs, Ada 정책 1 | 같은 기준과 `recover@1`, 조건 거짓. 물약 한 병과 마법 한 번의 인자·효과를 구분 |
| 물약 사용 직후와 1초 뒤 | 80% 달성 → 70% 미달 | 시작 후 한 번 도달한 `reach`는 달성, 1초 시점 `at`은 미달 | 같은 시각의 관측에서 같은 판정. 개별 요청의 적용 여부는 영수증으로 확인 |

정찰병의 목표는 `{ratio:["hp","maxHp"],atLeast:0.8}`이다. 현재 판정과 기간을 둔 목표의 증거는 구별한다. `potion`과 `spell`은 모두 정수 1만 받으며 각각 병 1개와 마나 1점을 쓴다. 인자 단위는 `bottle`과 `point`다. 공개 효과는 [정찰병 선언](../../../examples/interface-intent/scout.ts#L11)의 허용 목록에서 얻는다. 물약이 0병이고 비용이 공개됐으면 `availability:"insufficient"`다. 공개된 필요량을 충족하면 `ready`, 근거가 부족하면 `unknown`이다. 이 값이 명령 처리 결과를 보장하지 않는다.

## 권한과 실패의 기대 출력

| 입력 | 호출자에게 허용할 결과 | 바뀌면 안 되는 것 |
| --- | --- | --- |
| CLI의 `--request-id R1`만 바꿔 조회 | 전송 응답 ID만 변경. 접속하지 않은 기존 CLI에는 새 리소스가 없다. | 소유자, 조회 대상, 요청 번호, 공급 횟수 |
| 읽기 전용에서 직접 제출·정산 시도 | CLI `permission.denied`, 읽기 전용 MCP는 목록에서 제외하고 직접 호출 시 `-32602` | 명령·쓰기 세션·예약·읽음 확인 각 0건. 일반 접속의 양성 대조도 확인 |
| 없는 요청 또는 Bo가 Ada의 요청을 조회 | 양쪽 모두 `interface.unavailable`. 숨긴 ID·상태·경로 생략 | 소유자·이전 주체의 정보, 집계, 요청 기록 |
| 현재 공개된 대상에서 권한 없는 행동 시도 | `permission.denied`. 그 행동의 존재나 자원 상태는 더 설명하지 않는다. | 주체와 승인·주문·자원 |
| 허용된 사용자가 낡은 근거로 새 입력 제출 | `interface.stale`. 새로 조회한 뒤 사용자가 다시 결정한다. | 제출·소비·재계획 0건 |
| 같은 입력을 다른 행동·수량에 사용 | 원기록 접근이 허용된 경우 `interface.conflict` | 처음 접수한 본문과 실행 횟수 |
| Ada가 3개를 산 뒤 3개를 추가로 요청 | 허용된 `supply.insufficient`와 `rejected/none`. 동기화 순서에 관계없이 원래 오류의 `observed`는 생략 | 두 번째 구매의 지출·공급 0건 |
| 비공개 재고 거절 또는 혼합된 원인 | `network.actionRejected`와 `rejected/none` | 내부 사유·스택·이전 표본 노출 0건 |
| 이전 응답·오류·알림이 주체 변경 뒤 도착 | 표시와 전달을 모두 생략한다. 다시 Ada가 돼도 원접속의 응답은 버린다. | 현재 화면·도구 출력·기본값·로그·이력에 이전 자료 0건 |
| 응답 유실 뒤 확인 기간이 지남 | 권한자에게만 `unknown/unconfirmed`, 더 이상 확인할 수 없음을 표시 | 새 주문·예약 해제 0건. 원예약 8코인 유지 |

형식·권한·근거 검사 실패는 도구 실패로 돌려준다. CLI는 종료 코드 1과 `error.code`, MCP는 유효한 도구 호출의 `isError:true`와 같은 공개 코드를 쓴다. 목록에 없는 도구는 프로토콜 수준에서 거절한다. 접수 후의 거절·결과 미상·전달 실패는 조회에 성공한 영수증의 상태다. CLI 종료 코드 0이나 MCP 호출 성공만으로 구매 성공을 판정하지 않는다.

## 공개 설명만으로 탐색

03과 05에서는 [01의 공개 자료 A~F](bound-p2-analysis.ko.md#소스-없는-탐색-기록)를 대조용으로만 쓴다. 참가자에게는 구현·예제 소스, 이름 목록, 정답 파일이나 호스트 보고서를 주지 않는다. 인증된 도구와 ‘물약을 한 병 쓰고 물품 두 개를 살 수 있는지, 진행 중인 주문은 어떻게 확인하는지 알아보기’라는 과제만 준다. 아래 순서와 정답은 평가자용이다.

1. CLI 도움말·리소스 또는 MCP 도구 목록에서 연결된 대상을 찾는다. 대상별 공개 설명으로 `potion(1)`과 `buy(2)`의 인자·단위·범위를 찾는다. 등록된 기능이나 예제 명령으로 현재 권한을 추정하지 않는다.
2. 물약 0병은 **공개된 자원 부족**, Bo의 구매 불가는 **권한 없음**, 접수했으나 영수증이 미확정인 주문은 **확인 대기**로 구분한다. 단독 `accepted:false`에서 비공개 원인을 추정하거나, 판정이 참이라는 사실로 미확정 주문의 성공을 단정하면 실패다.
3. 대상에서 허용된 참조를 찾아 기존 주문을 조회한다. 읽기 전용 참여자는 결과 확인에 필요한 권한을 설명하고 새 주문이나 정산을 시도하지 않는다. 각 도구명·공개 인자·결과·거절·참가자 판단과 최초 불일치를 남긴다. 별도로 호스트에서 비용과 쓰기 세션 수를 검사한다. 모형이나 기존 참가 기록으로 이 시험을 통과시킬 수 없다.

## 실행 방법

워크트리 루트에서 Node.js 24.18.0, 설치된 의존성과 [01과 같은 빌드](p2-verification.ko.md#실행-방법)를 사용한다. 아래 명령은 세 블록을 독립 프로세스에서 실행한다. 입력 순서는 고정이고 난수는 사용하지 않는다. 03 구현 전의 등록기와 관측 형식에 맞춘 검산이다.

```sh
python3 - <<'PY'
from pathlib import Path
import re, subprocess
doc = Path('docs/features/interface-intent/bound-p2-contract.ko.md').read_text()
cases = re.findall(r'^```js\n(.*?)\n```$', doc, re.M | re.S)
assert len(cases) == 3
for name, code in zip(['projection', 'edges', 'registry'], cases):
    subprocess.run(['node', '--import', 'tsx', '--input-type=module'],
                   input=code, text=True, check=True)
    print(name, 'OK', flush=True)
PY
```

## 공개 값 구성 비교

실제 상점 한 곳에서 Ada와 Bo가 번갈아 8회씩 조회한다. 각자 HUD → CLI → MCP → HUD 순서를 두 번 사용하며 네 번째 직후 각자 같은 이름으로 재인증해 정책 판본을 0에서 1로 바꾼다. 응답 유실과 알림 실패가 발생한 주문 한 건을 두고 16개 관측을 한 번 수집해 양쪽에 똑같이 준다. 매체 이름은 전달 순서 표시다. 모형에서는 전달마다 JSON 변환 1회를 센다.

| 설계 | 관측 입력 수 | 공개 묶음 구성 | 전달용 변환 | 주체·정책·확정본 조합 | 이 입력의 초과 구성 수 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A 매번 구성 | 16 | 16 | 16 | 4 | 12 |
| B 공유 | 16 | 4 | 16 | 4 | 0 |

공유 키에서 주체를 빼면 두 번째 관측, 정책 판본을 빼면 아홉 번째 관측이 처음 달라진다. 모형의 나머지 실행·세대·선언·시각은 고정했다. 소유자의 실제 정책 조회는 표본 수집 때 일어난다. 아래 `checks`는 모형에 제공한 관측 수다. 제품에서는 캐시 적중을 포함한 매 요청의 실제 권한 검사와 읽기 전후의 일관성을 따로 증명해야 한다.

03의 계수는 필드·단위·행동·목표를 하나의 공개 값으로 구성하는 곳에 둔다. 어댑터가 같은 묶음을 다시 만들면 그 작업도 센다. 이미 결정한 값을 문자열이나 화면 요소로 바꾸는 작업, 권한 재검사, 별도 영수증 조회는 각각 분리한다. 초과 수는 각 조합의 구성 횟수에서 허용 1회를 넘긴 양의 합이다. 필수 조합을 생략하면 실패다. 이 한 입력의 합계와 04A 전체 표본의 K를 구별한다.

<details>
<summary>공개 값과 원장 전후 비교 코드</summary>

```js
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openShop, shopInterface } from './examples/interface-intent/shop.ts'

const doc = readFileSync('docs/features/interface-intent/bound-p2-contract.ko.md', 'utf8')
const [expected, receipts] = [...doc.matchAll(/^```json\n([\s\S]*?)\n```$/gm)]
  .map(m => JSON.parse(m[1]))
function project(s) {
  const {values, actions, condition, goal, version, ...source} = s
  const fields = Object.fromEntries(Object.entries(values)
    .map(([name,value]) => [name,{value,...shopInterface.fields[name]}]))
  const buy = actions.buy
  return {id:'counter', source, fields, actions: buy ? {buy:{
    value:{type:'integer', min:buy.min, max:buy.max, unit:'item'},
    effects:buy.effects, availability:'unknown'}} : {},
    ...(condition === null ? {} : {goal:{id:goal,version,
      test:{field:'items',atLeast:2,unit:'item'}}}),condition}
}

const shop = openShop({loseReply:true,failDelivery:true})
try {
  const order = shop.propose()
  const viewers = ['Ada','Bo'].map(name => shop.viewer(name))
  assert.ok(order.approval.approve('Ada'))
  assert.equal(order.submit('helper','R1').status,'accepted')
  assert.equal(order.execute('helper','R1').status,'unknown')
  const initial = order.report()
  const rows = []
  for (let n=0; n<8; n++) {
    for (const [i,name] of ['Ada','Bo'].entries()) {
      const v = viewers[i]
      if (n === 4) v.authenticate(name)
      const s = v.client.observe()
      assert.deepEqual([s.subject,s.revision,s.commit,s.timeUs],[name,n>>2,1,0])
      rows.push({medium:['HUD','CLI','MCP','HUD'][n%4],s})
    }
  }
  function replay(mode) {
    const cache = new Map(), counts = new Map()
    let checks=0, builds=0
    const output = rows.map(({medium,s}) => {
      checks++
      const scope = [s.subject,s.revision,s.commit]
      const key = JSON.stringify(mode === 'noSubject' ? scope.slice(1)
        : mode === 'noRevision' ? [s.subject,s.commit] : scope)
      if (mode === 'each' || !cache.has(key)) {
        builds++
        counts.set(key,(counts.get(key)??0)+1)
        cache.set(key,project(s))
      }
      return [medium,JSON.stringify(cache.get(key))]
    })
    const excess = [...counts.values()].reduce((n,k)=>n+Math.max(0,k-1),0)
    return {output,stats:[checks,builds,output.length,counts.size,excess]}
  }
  const a = replay('each'), b = replay('share')
  assert.deepEqual(a.stats,[16,16,16,4,12])
  assert.deepEqual(b.stats,[16,4,16,4,0])
  assert.deepEqual(a.output,b.output)
  assert.deepEqual(JSON.parse(b.output[0][1]),expected)
  for (let i=1; i<16; i+=2) {
    const data = JSON.parse(b.output[i][1])
    assert.deepEqual(data.fields,{stock:{meaning:'available',unit:'item',value:6}})
    assert.deepEqual(data.actions,{})
    assert.equal(data.condition,null)
    assert.ok(!('goal' in data))
  }
  for (const [key,i] of [['noSubject',1],['noRevision',8]]) {
    assert.equal(replay(key).output.findIndex((row,n)=>row[1]!==a.output[n][1]),i)
  }
  assert.deepEqual(order.report().ledger,initial.ledger)
  assert.equal(order.confirm('Bo','R1'),undefined)
  assert.equal(order.confirm('helper','R1'),'applied')
  const final = order.report()
  for (const [n,r] of [initial,final].entries()) {
    const e = receipts[n]
    assert.deepEqual([r.request.id,r.ledger.requests,r.ledger.status,r.delivery],
      ['R1',1,e.status,e.delivery])
    assert.deepEqual([r.ledger.reserved.coin,r.ledger.spent.coin], n ? [0,8] : [8,0])
  }
  assert.deepEqual(receipts.map(e=>[e.ref,e.id,e.action,e.value,e.unit,e.accepted,e.resultRevision]),
    [0,1].map(n=>['q1','counter','buy',2,'item',true,n]))
  assert.ok(!('effectAt' in receipts[0]))
  assert.deepEqual(receipts[1].effectAt,{commit:final.result.commit,timeUs:final.result.atUs})
  assert.deepEqual(initial.observation,final.observation)
  assert.deepEqual(shop.counter.outputs,[2])
  console.log('each',a.stats,'share',b.stats,'receipt',initial.ledger.status,final.ledger.status)
} finally { shop.close() }
```

</details>

## 입력과 사건의 검산

기존 관측에 접속·조회 순서 검사를 더한 모형으로 늦은 응답을 걸러낸다. 정찰병은 실제 소유자 명령으로 실행한다. 중복 ID와 충돌을 가르는 부분은 하나의 실행·주체·고정 수량만 사용한다. 경고 키는 [01의 발행기 실험](p2-verification.ko.md#알림-두-건과-재전달)에서 얻었다. 문구로 구별하면 한 건이 사라진다.

03에서는 새 입력 방식마다 독립 실행을 열어 Tab·Enter·Space·버튼·패드의 누름과 해제, 파생 클릭, 구조화된 재전달을 실제 경로로 보낸다. 경고 조회도 HUD와 CLI, MCP에서 읽는다. 세 매체의 조회로 새 경고가 만들어지면 실패다.

| 조회 시점 | 세 경로에서 기대하는 값 |
| --- | --- |
| 첫 경고 직후 | `{events:[{key:"Alerts.1.0",kind:"danger"}],next:"c1"}` |
| 둘째 경고와 첫 경고의 재전달 뒤 `after:c1` | `{events:[{key:"Alerts.2.0",kind:"danger"}],next:"c2"}`. 같은 커서로 반복해도 같고 능동 알림은 추가되지 않는다. |
| 이어서 `after:c2` | `{events:[],next:"c2"}` |
| 다른 접속 범위나 세대에서 이전 커서를 사용 | `interface.resync`만 공개한다. 현재 관측에서 새 기준점을 받고 옛 이벤트를 다시 알리지 않는다. |

위 키는 발행 순서까지 공개한 단일 경고 흐름의 예다. 원래 키에 비공개 순번이 포함되면 소유자가 허용된 수신자 범위 안에서만 일관된 별도 키를 제공한다. `next`는 사건의 총수나 전역 발행 순번을 드러내지 않는 참조다.

<details>
<summary>접속 판본·입력·경고 대조 코드</summary>

```js
import assert from 'node:assert/strict'
import { compileScout } from './examples/interface-intent/scout.ts'
import { openShop } from './examples/interface-intent/shop.ts'

// A reply must match both the binding and the current read, even if its label is unchanged.
const shop = openShop()
try {
  const v = shop.viewer('Ada')
  const first = v.client.observe()
  const reply = {epoch:0, read:1, snapshot:first, reason:'supply.insufficient'}
  function receive(r, live) {
    if (r.epoch!==live.epoch || r.read!==live.read) return null
    const s = r.snapshot, t = live.snapshot
    for (const key of ['subject','revision','generation','commit','timeUs'])
      if (s[key]!==t[key]) return null
    return r.reason
  }
  assert.equal(receive(reply,reply),'supply.insufficient')
  assert.equal(receive(reply,{...reply,read:2}),null)
  assert.equal(receive(reply,{...reply,epoch:1}),null)
  assert.equal(receive(reply,{...reply,snapshot:{...first,generation:5}}),null)
  for (const name of ['Bo','Ada']) {
    v.authenticate(name)
    const snapshot = v.client.observe()
    assert.equal(receive(reply,{...reply,snapshot}),null)
    if (name==='Bo') assert.deepEqual(snapshot.values,{stock:8})
  }
} finally { shop.close() }

const emitted = []
const scout = compileScout({potions:2}).open('battle',{publish:id=>emitted.push(id)})
try {
  const seen = new Map()
  function activate(id,action) {
    if (seen.has(id)) return seen.get(id)===action ? 'prior' : 'conflict'
    seen.set(id,action)
    assert.ok(scout.port.invoke(id,action,1))
    return 'new'
  }
  const show = () => {
    const {values,condition} = scout.port.observe()
    return [values.hp,values.potions,condition,scout.receipts.length,emitted.length]
  }
  assert.equal(activate('in-1','potion'),'new')
  assert.equal(activate('in-1','potion'),'prior')
  assert.equal(activate('in-1','spell'),'conflict')
  assert.deepEqual(show(),[80,1,true,1,2])
  scout.change(-15)
  assert.deepEqual(show(),[65,1,false,1,2])
  assert.equal(activate('in-2','potion'),'new')
  assert.deepEqual(show(),[95,0,true,2,4])
} finally { scout.close() }

for (const initial of [799,800]) {
  const s = compileScout({initial,maxHp:1000,potions:0}).open('battle')
  try {
    const {condition,actions,values} = s.port.observe()
    assert.equal(Math.round(100*values.hp/values.maxHp),80)
    assert.equal(condition,initial===800)
    assert.deepEqual([actions.potion.min,actions.potion.max,values.potions],[1,1,0])
  } finally { s.close() }
}
const keys = ['Alerts.1.0','Alerts.2.0','Alerts.1.0']
const alerts = keys.map(key=>({key,text:'danger'}))
assert.equal(new Set(alerts.map(e=>e.key)).size,2)
assert.equal(new Set(alerts.map(e=>e.text)).size,1)
console.log('stale replies discarded, 2 activations, 2 unique alerts')
```

</details>

## CLI 등록과 권한 검산

기존 `get resources --json`에서 기본 리소스 146개와 별칭을 확인했다. 작업 공간용 리소스를 포함한 등록기 149개에 임시 이름 세 개와 동작 다섯 개를 등록한다. 실제 파서·권한 검사를 통과한 경우에만 호출 기록을 남기는 대역을 쓴다. 정상 6건과 예상 거절 5건, 해제 후 등록기 원상 복귀를 확인한다. 명령 이름 충돌과 전송 ID 분리, 권한·인자 검사가 대상이다. 호스트 연결, 값의 출처, 실제 제출과 정산은 검사하지 않는다.

<details>
<summary>기존 CLI 등록기와 인자 검사 코드</summary>

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { createRegistry, operation, describeResource } from './artifacts/cli/dist/index.mjs'
import { runCli } from './artifacts/cli/dist/cli.mjs'
import { workspaceResources } from './artifacts/cli/dist/workspace.mjs'

const registry = createRegistry(...workspaceResources)
const before = registry.list().map(describeResource)
const calls = []
function op(verb, id, shape = {}) {
  const effect = verb === 'get' ? 'read' : 'control'
  return operation({
    verb, id, effect, permissions: [effect], summary: 'Check command parsing',
    args: z.strictObject(shape), result: z.boolean(),
    run({command}) { calls.push(command); return true },
  })
}
const remove = registry.registerAll(
  {kind:'interface', summary:'Views', operations:[
    op('get','optional'),
    op('run','required',{action:z.string(), value:z.int(),
      inputId:z.string().regex(/^in-[a-z0-9]+$/), basis:z.string()})]},
  {kind:'interface-request', summary:'Receipts',
    operations:[op('get','required'),op('confirm','required')]},
  {kind:'interface-event', summary:'Notices',
    operations:[op('get','required',{after:z.string().optional()})]})
const env = () => ({project:'.', permissions:['read','control'], read:assert.fail})
async function check(line, error) {
  const len = calls.length
  const result = await runCli([...line.split(' '),'--json'],registry,'wire',env)
  const r = JSON.parse(result.stdout)
  console.log(line, result.code, r.error?.code ?? 'ok')
  assert.equal(result.code,error ? 1 : 0)
  assert.equal(r.error?.code,error)
  assert.equal(calls.length,len+(error ? 0 : 1))
}
await check('get interface --read-only')
await check('get interface counter --read-only')
await check('get interface-request q1 --request-id R1 --read-only')
assert.equal(calls.at(-1).requestId,'R1')
assert.equal(calls.at(-1).resource.id,'q1')
await check('get interface-event scout --after c1 --read-only')
const use = 'run interface scout --action potion --value 1 --input-id in-1 --basis b1'
await check(use)
assert.deepEqual({...calls.at(-1).arguments},{action:'potion', value:1, inputId:'in-1', basis:'b1'})
await check('confirm interface-request q1')
for (const line of [use,'confirm interface-request q1'])
  await check(line+' --read-only','permission.denied')
await check('get interface counter --peer Bo','option.unknown')
await check('get interface counter --session shop','context.session')
await check(use.replace('in-1','R1'),'schema.invalid')
remove()
assert.deepEqual(registry.list().map(describeResource),before)
console.log('restored',before.length,'resources')
```

</details>
