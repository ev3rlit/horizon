# 01 Ultra · Interface & Intent 제안서 보강 분석

[제안서 원문](proposal.ko.md) · [첫 검토와 두 실험](README.md) · [결정 이력](../../records/history.ko.md#인터페이스와-의도) · [재현 방법](#재현-방법)

**2026-12-26 · 분석 결과와 설계 제안** — 플레이어가 화면을 닫고 CLI로 옮기거나 AI에게 일을 넘겨도, 지금 보이는 정보와 이미 일어난 일을 구별할 수 있어야 한다. 첫 검증 과제로 **구매 결과가 아직 화면에 보이지 않을 때 추가 지출을 막는 것**을 권한다.

원문 51절의 회복 사례는 기존 명령과 관측식만으로 상당 부분 재현된다. [기존 시나리오 Intent](../../guides/language/intent.ko.md)도 목표를 검사하고 후보를 탐색한다. 새 설계에서 먼저 풀 문제는 **한 요청의 실행 결과를 어느 시점의 관측과 연결해야 다음 행동을 결정할 수 있는가**다.

## 구매 직후의 세 가지 선택

기존 [상점 규칙](../../../tests/network-counter.ts)과 [UI 흐름](../../../packages/engine/src/ui/flow.ts), [네트워크 복제본](../../../packages/engine/src/network/client.ts)을 연결했다. Ada의 잔액은 20, 단가는 4다. 목표는 물품 2개 이상 보유다. UI에서 두 개를 구입한 뒤 서버가 수락한 시점에 서버의 보유량은 2, 아직 새 프레임을 받지 않은 Ada의 보유량은 0이었다.

| 다음 행동 | 최종 보유량 | 잔액 | ‘2개 이상’ 판정 |
| --- | ---: | ---: | --- |
| 원래 요청을 같은 번호로 재전송 | 2 | 12 | 충족 |
| 이전 관측을 보고 새 번호로 재주문 | 4 | 4 | 충족 |
| 최신 상태를 받은 뒤 다시 판단 | 2 | 12 | 충족 |

세 경우 모두 목표식은 참이다. **최종 수량 검사만으로는 불필요하게 지출한 8을 발견하지 못한다.** 서버는 같은 번호의 재전송에 기존 영수증을 돌려줬다. 추가 지출은 실험 코드가 이전 관측을 근거로 새 번호를 발급했을 때만 생겼다. 세 경로 모두 같은 주체를 사용했으며 실제 AI와 통신하지 않았다.

**새 프레임을 한 번 받으면 충분할까?** 세 번째 경로에서 보유량만 20Hz로 갱신해 봤다. 구매 20ms 뒤에는 요청이 처리됐고 잔액도 12로 줄었지만, 복제본의 보유량은 여전히 0이었다. 50ms에 받은 프레임에서 2가 됐다. [복제 서버](../../../packages/engine/src/network/server.ts#L82)는 필드마다 갱신 주기를 적용한다. 따라서 요청 처리 번호(`processed`)만으로는 목표를 판정하는 데 쓰는 값까지 갱신됐다고 보장할 수 없다.

여기서 “두 개를 한 번 주문해”, “두 개 이상 보유해”, “8 이내로 두 개 이상 확보해”는 각각 다른 요청이다. 첫 요청에는 한 번의 주문과 그 영수증이 필요하다. 둘째는 이미 누군가 물품을 줬다면 구매 없이 달성될 수 있다. 셋째는 지출 한도가 추가된다. 목표에 명시하지 않은 구매 횟수나 예산을 시스템이 임의로 정해서는 안 된다.

<details>
<summary>통합 실험 · UI에서 승인된 구매와 복제본에서의 목표 판정</summary>

```js
import assert from 'node:assert/strict'
import { atLeast } from './packages/engine/src/composition/index.ts'
import { compileDomain } from './packages/engine/src/domains/index.ts'
import { compileNetwork, hz, replica } from './packages/engine/src/network/index.ts'
import * as ui from './packages/engine/src/ui/index.ts'
import { trading, counter, items, cash } from './tests/network-counter.ts'

const get = r => { assert.ok(r.ok, r.error?.code); return r.value }
const goal = get(compileDomain(trading).game.predicate('Counter', atLeast(items, 2)))
const shop = ui.flow(
  ui.layer('main', {order: 0}), ui.screen('Shop', {layer: 'main'}), ui.start('Shop'),
  ui.input('BuyTwo'), ui.command('buy'), ui.on('Submit', 'BuyTwo', ui.submit('buy')))
for (const mode of ['repeat', 'new', 'wait', 'slow']) {
  const spec = counter()
  if (mode === 'slow') spec.fields.find(f => f.signal.component === 'items').policies.push(hz(20))
  const host = compileNetwork(spec).server('Shop')
  const ada = replica('Ada')
  try {
    get(ada.accept(get(host.join('Ada'))))
    const meetsGoal = () => get(goal.evaluate({read: field => ada.read(field)}))
    let request
    const hud = ui.linkFlow(shop, {commands: {buy() {
      request = get(ada.act('buy', 2))
      return get(host.receive('Ada', request)).result.ok
    }}})
    assert.ok(get(hud.send('BuyTwo')).commands[0].accepted)
    assert.deepEqual([host.read(items), ada.read(items), meetsGoal()], [2, 0, false])
    const refresh = () => get(ada.accept(get(host.frame('Ada', ada.cursor))))
    if (mode === 'slow') {
      get(host.advanceTo(0.02))
      refresh()
      assert.deepEqual([ada.processed, ada.read(cash), ada.read(items), meetsGoal()],
        [request.sequence, 12, 0, false])
      get(host.advanceTo(0.05))
    }
    if (mode === 'wait' || mode === 'slow') refresh()
    if (!meetsGoal()) {
      const next = mode === 'repeat' ? request : get(ada.act('buy', 2))
      assert.ok(get(host.receive('Ada', next)).result.ok)
    }
    refresh()
    assert.equal(meetsGoal(), true)
    assert.deepEqual([ada.read(items), ada.read(cash)],
      mode === 'new' ? [4, 4] : [2, 12])
  } finally { host.dispose() }
}
```

</details>

**보강 의견.** 재구매를 결정하기 전에 원래 요청의 결과와 보유량이 그 요청까지 반영했는지 확인한다. 확인할 수 없으면 목표 판정을 보류하고 그 이유를 남긴다. 50ms는 이 설정에서 관측한 값이다. 갱신 주기나 통신 지연이 달라져도 동작하려면 고정 시간만큼 기다리는 대신, 각 관측값이 어느 요청까지 반영했는지 확인할 수 있어야 한다.

## 원문을 보강할 네 지점

| 절 | 실험에서 확인한 사실 | 추가할 규칙 |
| --- | --- | --- |
| 7·9·22~26·33·48 | [표현과 관측](representation.ko.md). 체력 799와 800이 모두 80%로 표시됐다. 경고 두 건과 같은 경고의 재전달은 본문만으로 구별되지 않았다. | 의미·단위·대상·관측 시각을 보존한다. 반올림과 요약은 매체가 맡는다. 상태는 최신값을 사용해도 되지만 사건은 순서와 재전달을 구분한다. |
| 8·25·28·30~31·36·43~44 | [기능과 권한](authority.ko.md). 재고가 소진돼도 구매 권한은 남았다. 관전자는 재고만 읽었고 구매할 수 없었다. | 등록 여부, 주체가 볼 수 있는 범위, 요청 권한, 실행 시점의 허용 조건을 각각 검사한다. 거부 사유와 추적 기록에도 공개 범위를 적용한다. |
| 10~19·37~38·41~42·46 | [목표와 판정](evaluation.ko.md). 같은 시각의 최종 체력 80으로는 중간에 60까지 떨어졌던 경로를 가리지 못했다. 복원 후 원인 보고서는 달랐던 요청을 구별하지 못했지만 명시적인 결과 출력은 구별했다. | 조건식에 검사 경계, 기한, 필요한 증거를 붙인다. 관측 오류를 미달로 바꾸거나 계획 완료를 달성으로 기록하지 않는다. |
| 18~21·31·39~40·47 | [계획과 실행](execution.ko.md). 같은 체력·틱에서 대기 입력 하나로 물약 예측이 80에서 65로 달라졌다. 출력 번호가 0인 채로 두 번의 상태 확정도 일어났다. | 미리보기가 참조한 입력 순서와 상태를 함께 확인한다. 편집 판본, 월드 세대, 상태 확정 순서, 명령 번호와 사건 발행 위치를 용도별로 비교한다. |

## 기존 개념으로 어디까지 표현할 수 있나

원문 4절의 14가지 책임을 [설계 헌법 5.1절과 15.1절](../../../rules/constitution/README.md#151-새로운-기능의-도입-절차)에 따라 분류했다. 아래 구분은 새 패키지나 공통 IR의 확정안이 아니다.

| 원문의 책임 | 가져다 쓸 수 있는 것 | 기존 합성만으로 아직 설명되지 않는 점 |
| --- | --- | --- |
| Subject · Target · State | [월드와 엔티티의 참조·세대](../../../packages/engine/src/worlds/instance.ts), [네트워크 상대](../../../packages/engine/src/network/actions.ts), [에디터 권한](../../../packages/editor/src/model/commands.ts) | 사람을 대신한 에이전트가 어느 권한으로 어느 실행을 대상으로 삼는가. 요청자와 게임 안의 행동 주체는 다를 수 있다. |
| Semantics · Observation · Representation | [신호 포트](../../../packages/engine/src/composition/ports.ts), [관측식](../../../packages/engine/src/composition/observation.ts), [컨텍스트](../../../packages/engine/src/context/runtime.ts), 화면·소리·구조화 데이터 | 단위가 같은 체력 비율과 마나 비율의 의미를 구별하고, 서로 다른 시점에 읽은 값이 한 상태처럼 보이지 않게 하는 규칙. |
| Capability · Action · Authority | [도메인 명령](../../../packages/engine/src/domains/execution.ts), [AI 행동](../../../packages/engine/src/ai/index.ts), [GAS 활성화 검사](../../../packages/engine/src/gameplay/abilities/runtime.ts), 명령 허용과 결과 | 같은 행동을 새 매체로 전달해도 숨겨진 입력과 내부 사유가 노출되지 않고, 승인한 범위만 실행되는 연결. |
| Intent · Constraint · Preference | [시나리오 목표](../../../packages/engine/src/intent/schema.ts), [테스트 불변식](../../../packages/engine/src/testing/world.ts), 기존 조건·수치식 | 직접 지정한 행동과 위임 범위, 필수 조건을 강제할 단계, 허용된 후보 사이의 선호 순서, 기한과 취소의 의미. |
| Plan · Outcome | [실행 전 분석](../../../packages/engine/src/declaration/operations.ts), [Execution](../../../packages/engine/src/execution/types.ts), [명령 영수증](../../../packages/engine/src/network/server.ts), [발행 기록](../../../packages/engine/src/composition/publication.ts) | 선택한 행동과 전제가 담긴 계획, 그 계획의 실행 시도, 확정한 효과와 실제로 관측한 결과 사이의 대응. |

**권장하는 분리.** 화면을 열거나 물약 하나를 쓰는 호출은 지금처럼 직접 수행한다. 목표를 위임할 때는 목표와 제약을 직렬화 가능한 선언으로 보관하고, 누가 무엇을 맡겼는지와 그 진행 상태는 실행별로 관리한다. 조건 평가와 실행 시점은 기존 계산·실행 계획을 재사용한다. 계획이 바뀌어도 원래 목표의 식별과 수정 이력을 잃지 않아야 한다.

예를 들어 원문 15절의 “회복 또는 도주”에서 `or`는 만족 조건을 합성한다. 먼저 시도할 행동과 실패 후 다음 행동을 허용하는 규칙은 별도다. [기존 AI의 대체 행동](../../../tests/composition-behavior.test.ts)은 명시적으로 미확정된 거부에만 반응한다. 이미 물약을 썼는데 표시만 실패했다면 화면을 갱신한다. 회복 명령을 반복하거나 자동으로 도주하지 않는다.

## 제작 도구와 플레이 중 명령의 경계

- **CLI**에서 [`get api`](../../../packages/cli/src/api.ts)는 소스 색인을, [`get capabilities`](../../../packages/cli/src/discovery.ts)는 제작 기능을, [`get actions`](../../../packages/cli/src/action-discovery.ts)는 주어진 도메인이나 상대에게 공개된 명령을 다룬다. [`validate/test/solve intent`](../../../packages/cli/src/intents.ts)는 시나리오 문서를 대상으로 한다. 원문 43절의 같은 이름을 실행 중 목표 조회에 그대로 배정하면 기존 의미가 겹친다.
- **MCP**의 [현재 서버](../../../scripts/runtime-mcp.mjs)는 일반 13개, 읽기 전용 6개 도구를 노출한다. 읽기 전용에서는 세션을 열지 않는다. [기존 통합 시험](../../../tests/multi-world-interfaces.mjs)으로 선언, 실행 요청, 변경 번호와 관측 결과의 일치를 확인했다. 게임 상대별 허용 명령을 MCP에 노출하는 기능은 이 시험에 포함되지 않았다.
- **에디터**에는 [선택 승인·의존 단계·기준 판본 검사](../../../packages/editor/tests/commands.test.ts)와 [패널 미리보기 격리](../../../packages/editor/tests/composer.test.ts)가 있다. 원문 27~31·45절에는 사용자가 승인한 단계와 대상, 인자, 효과 상한을 기록하는 예를 넣는다. 승인한 뒤 사람이 수량을 수정하면 이전 승인으로 실행하지 않는다. 패널을 편집할 권한과 게임을 변경할 권한은 따로 검사한다.

## 첫 구현의 범위를 정하기 위한 비교

| 대안 | 기존 직접 호출 | 미확인 주문과 뒤늦은 관측 | 두 매체에서 재사용할 때의 비용 |
| --- | --- | --- | --- |
| 각 화면·에이전트가 자체 판단 | 유지 | 각각 따로 해결한다. 새 주문이 중복될 수 있다. | 권한, 재시도, 판정 로직을 매체마다 맞춰야 한다. |
| 모든 동작에 의도 인스턴스 생성 | 단순 동작에도 생성·종료 규칙이 필요하다. | 인스턴스를 만들어도 명령과 관측의 연결이 추가로 필요하다. | 표현만 필요한 프로그램과 고빈도 입력까지 의존성이 늘어난다. |
| **관측·행동을 공유하고 목표 관리는 선택** | 유지 | 행동 결과와 그 결과가 반영된 관측을 연결하고, 필요할 때 목표를 판단한다. | 매체별 표현을 자유롭게 유지한다. 각 실행 방식이 확정 시점과 공개 범위를 제공해야 한다. |

세 번째 방안을 권한다. 원문 49~51절의 P0·P1을 검토할 때 P2의 **서로 다른 두 사용 경로**와 P3의 **역할별 권한·판본 검사**를 함께 시험한다. 이를 먼저 확인해야 단순한 직접 호출을 유지하면서도 인터페이스가 공통 계약으로 기능하는지 판단할 수 있다. 자동 플래너와 전체 위젯 체계는 이 판단에 필요하지 않다.

## 원문 53절의 검증 범위

기존 실험이 보여 준 사실과 새 제안의 인수 조건을 구분했다. **부분 근거**는 원문의 통합 시나리오 전체를 통과했다는 뜻이 아니다.

| 번호 | 현재 확인한 범위 | 제안서에 추가할 합격 조건 |
| --- | --- | --- |
| B01 | 부분 근거. 같은 비율을 막대·문자·조건식으로 읽었다. | HUD, 월드 마커, CLI가 같은 대상·확정 시점을 가리키고 반올림해도 판정이 같다. |
| B02 | 부분 근거. [UI 입력·AI 행동·직접 호출](README.md#회복-실험)이 일치했다. | 같은 권한의 버튼·게임패드·에이전트 요청이 같은 명령을 한 번씩 실행한다. |
| B03 | 부분 근거. 두 분기에서 한 회복 조건을 평가했다. | 하나의 목표 인스턴스에서 수단을 교체할 수 있고 마나 금지 조건은 실제 소비 전에 적용된다. |
| B04 | 재현. 물약 사용은 성공했지만 체력이 70에 그쳤다. | 결과 기록에서 명령 성공·계획 완료·목표 미달을 독립 조회한다. |
| B05 | 부분 근거. 에디터에서 승인할 단계를 선택하고 오래된 변경을 거부한다. | 사람이 목표 영역을 수정하면 AI가 새 판본을 읽고 이전 승인은 실행에 쓸 수 없다. |
| B06 | 부분 근거. 관전자의 구매를 거부했다. | 요청 후 권한을 회수해도 확정 전 재검사로 변경·출력 0건을 보장한다. |
| B07 | 부분 근거. [Saltwake의 두 주문](README.md#건설-주문-실험) 중 하나만 적용됐다. | 같은 자원을 쓰는 두 계획이 어느 전제에서 충돌했는지 설명하고 중복 차감을 막는다. |
| B08 | 재현. 같은 저장본에서 물약과 마법을 비교했고 원본이 유지됐다. | 미리보기 뒤 대기열이 바뀌면 예측을 다시 확인한다. 지원하지 않는 저장 방식도 진단한다. |
| B09 | 부분 근거. 기존 시나리오 평가와 분기 실험은 화면 없이 동작했다. | 실행 중 의도의 제출·조회·종료가 화면 없이 가능하다. |
| B10 | 재현. 의도 인스턴스 없이 화면 흐름과 주문이 동작했다. | 기능을 끈 채 기존 직접 호출의 상태·출력·실패가 유지된다. 성능은 따로 측정한다. |
| B11 | 미검증. 기존 위젯 조합만 사용했다. | 사용자가 공개된 기능만으로 포커스·키 입력·접근성·상태를 가진 위젯을 만들고 일부만 교체한다. |
| B12 | 부분 근거. 분기 출력은 원래 월드의 구독자에게 도달하지 않았다. | 파일·네트워크·지급 어댑터를 계수해 실제 호출 0건을 확인하고 미상 효과는 사전에 격리하거나 거부한다. |
| B13 | 미검증. 시나리오 편집과 실행 중 재계획은 별개다. | 수정·취소 전 확정된 효과는 보존하고 늦게 도착한 옛 계획의 결과를 새 계획에 귀속하지 않는다. |
| B14 | 부분 근거. 실제 CLI와 복제본의 허용 명령 목록이 일치했다. | 소스 접근 없이 AI가 공개 의미로 명령을 찾고 권한 없음·자원 부족·관측 지연을 구분한다. |

**54~55절 측정 제안.** 기존 직접 호출과 기능을 사용하지 않는 새 빌드에 같은 입력을 재생해 상태·출력부터 대조한다. 이후 동일 장치에서 준비 시간과 반복 실행 비용을 분리하고 분포와 표본 수를 남긴다. 1%와 p95 목표는 아직 측정하지 않았다. [지속 평가 방식](../benchmark/contract.ko.md)으로 같은 예산에서 AI가 최초로 통과한 시점과 최종 제출을 따로 채점한다. 구매 과제에서는 최종 수량만 채점하지 않고 총지출, 중복 명령 수, 권한 밖 정보 노출도 확인한다.

## 02 Max에서 결정할 사항

아래 세 질문에 대한 설계안은 [02 Max 제안서 보강본](proposal-v2.ko.md)에 정리했다. [구매 재현과 판정 예제](verification.ko.md)에서 현재 동작과 제안한 규칙을 구분한다.

1. **이전 관측으로 재실행할 수 있는가.** 요청 전 상태와 명령 반영 후 상태를 가르는 증거를 각 실행 방식이 어떻게 제공할지 정한다. 어느 결과까지 반영했는지 모르면 재시도·대기·확인 중 무엇을 허용할지 구분한다.
2. **무엇을 달성으로 인정할 것인가.** 상태 달성, 특정 요청 완료, 구간 유지를 같은 관측식에 어떻게 연결할지 정한다. 요청과 결과를 연결할 수 없을 때의 판정도 포함한다.
3. **위임의 한계는 어디까지인가.** 계획 변경 시 승인한 수단·비용·대상이 달라졌는지 검사할 위치를 정한다. 기존 시나리오 문서와 CLI의 의미를 보존할 방법도 함께 검토한다.

첫 판단은 위 구매 실험의 세 경로에 같은 정책을 적용해서 검증할 수 있다. 목표 판정이 모두 참인 상황에서 **이미 결제된 요청을 확인하는 동안에는 새로운 지출을 만들지 않는다**는 조건을 통과해야 한다. 이 분석에서 API 이름, 패키지 경계, 헌법 변경이나 제품 구현을 확정하지 않았다.

## 재현 방법

2026-12-26, Node.js 22.16.0, 기준 커밋 `708aa0f936d4`와 분석 당시 작업 트리에서 실행했다. W2와 일부 테스트는 아직 커밋되지 않은 [Execution](../../../packages/engine/src/execution/index.ts)과 [월드 연결](../../../packages/engine/src/worlds/execution.ts)이 필요하다. 저장소 루트에서 다음 명령으로 이번 분석의 **10개 실험**을 각각 새 프로세스에서 실행한다. 기존 README의 두 실험은 이 수에 포함하지 않았다.

```sh
python3 - <<'PY'
from pathlib import Path
import re, subprocess
root = Path('docs/features/interface-intent')
for name, count in [('analysis', 1), ('representation', 2), ('authority', 2),
                    ('evaluation', 3), ('execution', 2)]:
    doc = (root / (name + '.ko.md')).read_text()
    cases = re.findall(r'^```js\n(.*?)\n```$', doc, re.M | re.S)
    assert len(cases) == count, name
    for i, case in enumerate(cases, 1):
        subprocess.run(['node','--import','tsx','--input-type=module'],
                       input=case, text=True, check=True)
        print(name, i, 'OK', flush=True)
PY
```

<details>
<summary>관련 테스트 33개 파일 189건과 별도 통합 검사</summary>

```sh
node --import tsx --test \
  tests/composition-intent.test.ts tests/testing-world.test.ts \
  tests/testing-time.test.ts tests/composition-telemetry.test.ts \
  tests/composition-observation.test.ts tests/composition-network-actions.test.ts \
  tests/composition-network-room.test.ts tests/composition-network-confirm.test.ts \
  tests/composition-plugins.test.ts packages/cli/tests/action-discovery.test.ts \
  packages/cli/tests/service.test.ts tests/context-impact.test.ts \
  tests/context-presentation.test.ts tests/ui-navigation.test.tsx \
  tests/ui-signal.test.tsx tests/composition-domain.test.ts \
  tests/ui-impact.test.tsx tests/composition-signal-observation.test.ts \
  tests/composition-publication.test.ts tests/multi-world-fork.test.ts \
  tests/multi-world-execution.test.ts tests/execution-clock.test.ts \
  tests/multi-world-declaration-operations.test.ts tests/multi-world-snapshot.test.ts \
  tests/multi-world-declaration-reconcile.test.ts tests/multi-world-declaration-behavior.test.ts \
  packages/editor/tests/commands.test.ts packages/editor/tests/composer.test.ts \
  packages/editor/tests/live-world.test.ts tests/composition-behavior.test.ts \
  tests/ui-flow.test.tsx packages/cli/tests/intent-locations.test.ts \
  examples/saltwake/defenses.test.ts
node --import tsx tests/multi-world-interfaces.mjs
```

33개 파일에서 189건이 통과했고 실패·건너뜀은 0건이었다. 개별 문서의 테스트 수는 이 집계와 겹친다. 마지막 통합 검사는 별도로 통과했다. 기존에 빌드된 코어와 CLI, 소스의 에디터 모델과 로컬 MCP 서버를 사용했다. 원격 MCP 연결이나 브라우저 렌더링은 검사하지 않았다. 저장·분기 범위는 [멀티 월드 재현 문서](../multi-world-runtime/simulation-verification.ko.md) 1절의 세 시험도 별도로 재실행했다.

</details>
