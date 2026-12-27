# Everlight Interface & Intent

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[제안서 보강본](proposal-v2.ko.md) · [제안서 원문](proposal.ko.md) · [게임 UI](../ui/README.md) · [기존 Intent 가이드](../../guides/language/intent.ko.md) · [결정 이력](../../records/history.ko.md#인터페이스와-의도)

**[P3 01 공동 편집과 위임 분석 완료](bound-p3-analysis.ko.md)** — 주문 수량을 바꿔도 실행 소유자가 새 판본을 받기 전에는 기존 주문이 적용된다. 두 승인에 같은 한도 8을 넘기면 합계 12를 예약할 수 있다. [편집](p3-editing.ko.md) · [위임](p3-delegation.ko.md) · [예산과 취소](p3-budget.ko.md) · [저장과 복원](p3-recovery.ko.md) · [다음 단계 P3 02 Max](bound-prompt.ko.md#p3-02-max)

**[P2 05 교차 검증 완료](bound-progress.ko.md#p2-05-ultra-교차-검증)** — HUD·CLI·로컬 MCP에서 같은 구매와 회복을 확인했다. 주체를 바꾸면 공개 범위도 바뀌며, 경고는 다시 받아도 한 번만 알린다. 소스 없이 접속한 새 참가자가 [공개 도구로 15회 탐색](p2-05-discovery.jsonl)했다.

**[P2 04B 변경안 0개로 완료](bound-progress.ko.md#p2-04b-persistent-개선-판정)** — 실제 조회 순서와 계수가 04A 본측정 500개와 일치했다. 초과 구성 0건, 시간 상한과 P2-A~D를 모두 충족해 기존 구현을 유지했다.

**[P2 04A 기준 측정 완료](bound-progress.ko.md#p2-04a-persistent-기준-측정)** — 상점 조회 8,000회에서 매번 권한을 확인했다. 공개 값은 주체·정책 판본·확정본별 한 번씩 구성해 초과 0건이었다. 16회 조회 묶음의 p95 중앙값은 5.462초, 상한은 8.653초다. [원자료 집계](../../measurements/interface-intent/bound/p2-04a/summary.json)

**[P2 03 표현과 도구 구현 완료](p2-implementation.ko.md)** — HUD에서 시작한 주문을 같은 실행의 CLI와 로컬 MCP에서 열고 확인했다. 공급은 한 번이었다. [빌드와 실행](p2-implementation.ko.md#시작하기) · [P2-A~D 검증](bound-progress.ko.md#p2-03-ultra-표현과-도구-구현)

**[P2 02 공개 결과와 인계 설계](p2-design.ko.md)** — 상점에서 물품 두 개를 보유해도 특정 주문의 응답은 확인 중일 수 있다. HUD·CLI·로컬 MCP는 허용된 관측과 행동을 공유하고, 영수증과 전달 상태는 따로 읽는다. [세 경로의 기대 출력과 검산](bound-p2-contract.ko.md) · [설계 결정 기록](bound-progress.ko.md#p2-02-max-공개-결과와-인계-결정)

**[P2 01 표현과 도구 분석](bound-p2-analysis.ko.md)** — 구현 전에는 결제한 상점의 잔액이 12코인이어도 CLI의 `inspect network --request-id R1`은 새 상점의 20코인을 보여 줬고 로컬 MCP에서는 기존 주문을 열 수 없었다. [당시의 재현 실험](p2-verification.ko.md) · [P2-A~D별 차이](bound-progress.ko.md#p2-01-ultra-표현과-도구-분석)

**[첫 구현 05 교차 검증 완료](bound-progress.ko.md#첫-구현-05-교차-검증)** — P0·P1의 13개 조건이 모두 통과했다. 정찰병은 회복 직후 80에 도달했지만 1초 뒤에는 70이었다. 상점에서는 보유량 표시가 늦어도 주문 한 건에 8코인만 썼다.

저장소 루트에서 `npm run sample:interface`로 두 결과를 보고 `npm run test:interface`로 자동 시험을 실행한다. `node scripts/interface-bound/verify-examples.mjs`는 두 예제를 새 프로세스에서 실행하고 직접 호출 및 저장된 대조군과 비교한다.

**[첫 구현 04B 개선 결과](bound-progress.ko.md#첫-구현-04b-개선-결과)** — 회복과 구매에서 확정 결과를 8번 다시 읽을 때 조건식 호출은 [04A의 9회](bound-progress.ko.md#첫-구현-04a-기준-측정)에서 1회로 줄었다. 권한과 필드 값은 계속 확인한다. `node --test tests/interface-bound-results-crosscheck.test.mjs`로 두 단계의 원자료에서 초과 평가 횟수와 시간 상한을 검산한다.

[정찰병과 HUD](../../../examples/interface-intent/scout.ts) · [상점과 Network v1](../../../examples/interface-intent/shop.ts) · [직접 호출](../../../examples/interface-intent/direct.ts) · [공개 API](../../../packages/engine/src/interface/index.ts) · [첫 구현 03 Ultra 지시문](bound-prompt.ko.md#첫-구현-03-ultra)

[단계별 개발 계획과 완료 시험](bound-development.ko.md) · [모드별 프롬프트](bound-prompt.ko.md) · [Persistent 완료와 중단 조건](bound-development.ko.md#persistent-완료와-중단)

**[02 Max 설계 · 2026-12-26](proposal-v2.ko.md)** — “물품 두 개를 사 줘”는 행동을 지정한다. “8코인 안에서 두 개 이상 갖게 해 줘”는 목표와 한도를 지정한다. 이미 두 개를 가지고 있거나 구매가 진행 중일 때 두 요청에 어떻게 답할지 정한다.

| 보강본 | 설계 기준 |
| --- | --- |
| [Interface의 관측과 행동](proposal-v2.ko.md#관측과-행동) | 어떤 변경까지 반영한 값인지 확인한다. 요청을 처리한 결과와 출력 전달을 구별한다. |
| [Intent의 달성 판정](proposal-v2.ko.md#달성-판정) | 도달·유지·특정 작업 완료에 필요한 시점과 증거를 정한다. |
| [사람과 AI 사이의 위임](proposal-v2.ko.md#사람과-ai-사이의-위임) | 누가 수단을 선택하고 승인할 수 있는지, 계획 변경·취소 뒤에 무엇이 남는지 정한다. |

[첫 구현의 합격 조건](proposal-v2.ko.md#첫-구현의-합격-조건) · [실제 상점 재현과 판정 모형](verification.ko.md) — 보강본의 JSON은 설계 예시다. P0·P1에서 사용할 수 있는 타입과 함수는 [`everlight-engine/interface`](../../../packages/engine/src/interface/index.ts)에 있다.

### 첫 구현에서 무엇을 읽을까

| 확인할 내용 | 실행 경로 |
| --- | --- |
| 같은 체력이 HUD와 도우미에게 어떻게 보이는가 | [`compileInterface`](../../../packages/engine/src/interface/ports.ts)의 실행별 연결에서 `observe()`와 `subscribe()`를 쓴다. `condition: null`은 판단에 필요한 관측을 얻지 못한 경우다. |
| 1초 안에 도달했는가, 1초까지 유지했는가 | [`judgeGoal`](../../../packages/engine/src/interface/goals.ts)에 소유자의 순서 있는 관측 기록을 전달한다. [정찰병](../../../examples/interface-intent/scout.ts)의 `reach`와 `at`은 같은 기록을 서로 다른 기준으로 읽는다. |
| 도우미가 어디까지 쓸 수 있는가 | [`createApprovalHost`](../../../packages/engine/src/interface/approval.ts)로 특정 단계만 승인한다. [상점](../../../examples/interface-intent/shop.ts)의 직접 주문은 `client.buyResult()`로 접수·적용·전달을 구분하고 위임한 주문은 `order.report()`에서 예약·실제 지출·영수증·목표 판정을 확인한다. |

## 후속 제안과의 순서

[첫 회차](bound-progress.ko.md#첫-구현-05-교차-검증)와 [P2](bound-progress.ko.md#p2-05-ultra-교차-검증)를 마쳤다. Interface & Intent는 [P3 공동 편집과 위임](bound-development.ko.md#p3-공동-편집과-위임)으로 이어진다. Semantic & Spatial Interface의 순서는 `docs/features/semantic-spatial-interface/development.ko.md`에 있다.

- 첫 회차를 마치면 후속 P0-A(React)와 P0-B(JSX·함수 DSL)를 병행할 수 있다.
- 후속 P0-C에서 세 HUD를 연결하려면 P0-A·B의 05와 선행 P2 03이 필요하다.
- 후속 P0-D의 선행 조건 중 P2 05를 충족했다. 후속 P0-C의 05도 통과해야 P0-D를 시작할 수 있다.

후속 HUD에서도 [P0-B](bound-development.ko.md#p0-관측과-직접-행동)의 799/1,000과 800/1,000은 모두 80%로 표시될 수 있다. React, Everlight JSX, 함수 DSL 세 경로에서 소유자의 미달→달성 판정이 같아야 한다.

## 설계 근거

**[01 Ultra 분석 · 2026-12-26](analysis.ko.md)** — 서버가 구매를 확정했지만 아직 화면에는 물품이 없을 때, 같은 요청을 확인한 경우와 새로 구매한 경우 모두 목표를 달성했다. 지출은 두 배 차이가 났다. [통합 실험과 보강 의견](analysis.ko.md#구매-직후의-세-가지-선택) · [B01~B14 검증 범위](analysis.ko.md#원문-53절의-검증-범위) · [재현 방법](analysis.ko.md#재현-방법)

| 분석 | 확인한 질문 |
| --- | --- |
| [표현과 관측](representation.ko.md) | 체력이 80%로 표시되면 목표도 달성했는가? 같은 경고의 재전달을 어떻게 구별하는가? |
| [기능과 권한](authority.ko.md) | 구매가 허용됐는데도 주문이 거부되는 이유는 무엇인가? |
| [목표와 판정](evaluation.ko.md) | 끝까지 체력을 유지했는가? 복원 후에도 어떤 요청으로 회복했는지 알 수 있는가? |
| [계획과 실행](execution.ko.md) | 같은 틱에 같은 체력을 읽었는데 물약 사용 결과가 왜 달라지는가? |

아래는 제안서를 처음 검토할 때의 의견과 기초 실험 두 건이다. [원문](proposal.ko.md)은 그대로 보존했다.

## 무엇을 공유할까

플레이어가 “물약을 한 병 마셔”라고 지정하면 다른 회복 수단으로 바꿀 재량은 없다. “마나를 쓰지 않고 체력을 80% 이상으로 회복해”라고 맡기면 수단을 고를 수 있다. 두 요청을 같은 버튼에서 시작하더라도 사용자가 위임한 범위는 다르다.

- **인터페이스**는 이 주체가 지금 무엇을 볼 수 있고 어떤 행동을 요청할 수 있는지 공개한다. HUD는 체력 막대와 물약 버튼으로, 에이전트는 체력 비율과 호출할 명령으로 같은 의미를 받는다. 포커스·배치·애니메이션은 [게임 UI](../ui/README.md)가 맡는다.
- **의도**는 원하는 결과와 제약, 판정 시점을 선언할 때 선택한다. 물약을 직접 쓰는 경로는 그대로 두고, 회복 목표를 맡긴 경우에만 계획과 달성 여부를 추적한다.

원문 4절의 14개 개념은 책임을 점검하는 목록으로 유용하다. [헌법 15.1절](../../../rules/constitution/README.md#151-새로운-기능의-도입-절차)에 따라 기존 연산으로 표현할 수 없는 의미를 먼저 찾는 편이 좋다.

## 회복 실험

원문 10절은 최대 체력의 **80%**, 51절은 체력 **80점**을 예로 든다. 둘을 구별하기 위해 목표를 `현재 체력 / 최대 체력 ≥ 0.8`로 고정했다. 물약은 30점을 회복하고 매초 10점의 피해를 받는다.

| 시작 체력 / 최대 체력 | 물약 사용 | 직후 체력과 목표 판정 | 1초 뒤 체력과 목표 판정 |
| --- | --- | --- | --- |
| 40 / 100 | 성공 | 70 · 미달 | 60 · 미달 |
| 50 / 100 | 성공 | 80 · 달성 | 70 · 미달 |
| 50 / 120 | 성공 | 80 · 미달 | 70 · 미달 |

각 조건에서 UI 흐름의 입력, AI 행동, 직접 호출을 독립 실행했다. 아홉 번 모두 같은 명령과 판정식을 사용했고 세 경로의 결과가 일치했다. UI와 도메인 명령은 호스트에서 직접 연결했다. 화면 렌더링, 자동 계획 수립, 실행 중인 의도 인스턴스의 관리는 이 실험에 포함하지 않았다.

**두 번째 행이 설계의 분기점이다.** 한 번 도달하면 끝나는 목표는 직후에 성공한다. 1초 뒤에 검사하는 목표는 실패한다. 1초 동안 계속 유지하는 목표라면 중간에 기준 아래로 떨어졌다가 회복하는 경우도 잡아야 한다. 두 시점의 표본만으로는 유지를 증명할 수 없다.

<details>
<summary>현재 공개 API로 아홉 경우 재현하기</summary>

코어를 빌드한 저장소 루트에서 실행한다. 각 경우의 명령 성공, 체력, 두 시점의 판정이 표와 다르면 단언문에서 중단한다.

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { atLeast, component, divide, entity, event, every, increment, ref, seconds, when } from 'everlight-engine/composition'
import { command, compileDomain, domain } from 'everlight-engine/domains'
import { behavior, compileBehavior, perform } from 'everlight-engine/ai'
import * as ui from 'everlight-engine/ui'

const hp = ref('Scout', 'hp')
const recovered = atLeast(divide(hp, ref('Scout', 'maxHp')), 0.8)
const hud = ui.flow(
  ui.layer('main', { order: 0 }), ui.screen('HUD', { layer: 'main' }), ui.start('HUD'),
  ui.input('Drink'), ui.command('potion'), ui.on('UsePotion', 'Drink', ui.submit('potion')),
)

for (const [initial, maxHp, expected, reached] of [
  [40, 100, 70, false], [50, 100, 80, true], [50, 120, 80, false],
]) {
  const world = compileDomain(domain(
    entity('Scout', component('hp', initial), component('maxHp', maxHp),
      when(event('heal'), increment('hp', 30)),
      when(every(seconds(1)), increment('hp', -10))),
    command('potion', 'heal', 'Scout'),
  ))
  const goal = world.game.predicate('Scout', recovered)
  assert.ok(goal.ok)
  for (const via of ['UI', 'AI', 'direct']) {
    const { run, act } = world.create()
    try {
      if (via === 'UI') {
        const input = ui.linkFlow(hud, { commands: { potion: () => act('potion').ok } })
        const step = input.send('Drink')
        assert.ok(step.ok && step.value.commands[0].accepted)
      } else if (via === 'AI') {
        const bot = compileBehavior(behavior('Scout', perform('potion')), world)
        assert.ok(bot.connect(run).step().ok)
      } else {
        assert.ok(act('potion').ok)
      }
      assert.equal(run.read(hp), expected)
      assert.deepEqual(goal.value.evaluate(run), { ok: true, value: reached })
      run.advanceTo(1)
      assert.equal(run.read(hp), expected - 10)
      assert.deepEqual(goal.value.evaluate(run), { ok: true, value: false })
    } finally {
      run.dispose()
    }
  }
}
NODE
```

</details>

## 건설 주문 실험

[Saltwake](../../../examples/saltwake/game.ts)에서는 반대의 경우도 재현했다. **내 요청이 거부돼도 원하는 상태는 이미 성립할 수 있다.**

1. [주문 화면](../../../examples/saltwake/voyage.ts)에서 2번 암초를 선택했다. [작살탑](../../../examples/saltwake/content.ts)의 견적은 은화 42개, 잔액은 98개였다.
2. 창을 열어 둔 사이에 같은 항구에 직접 명령을 보내 그 자리에 작살탑을 지었다. 잔액은 56개가 됐다.
3. 원래 창에서 주문을 확정했다. UI는 입력을 처리했고(`ok: true`), 게임은 주문을 거부했다(`accepted: false`). 포탑은 이미 있었고 잔액은 56개 그대로였다.

“2번 암초에 작살탑이 있어야 한다”는 상태 목표는 충족됐다. “내 주문으로 작살탑을 지어라”는 요청은 실패했다. 후자를 판정하려면 그 주문과 연결된 건설 사건까지 확인해야 한다. 최종 상태만 보면 어느 주문이 성공했는지 알 수 없고, 거부 응답만 보면 이미 달성한 목표를 다시 시도할 수 있다.

<details>
<summary>같은 항구에 두 경로로 주문하기</summary>

저장소 루트에서 실행한다. 한 프로세스에서 확정 순서를 정해 재현했다. 네트워크 동시성이나 서로 다른 사용자의 권한은 검사하지 않는다.

```sh
node --import tsx --input-type=module <<'NODE'
import assert from 'node:assert/strict'
import { linkFlow } from 'everlight-engine/ui'
import { harbor } from './examples/saltwake/game.ts'
import { voyage, types } from './examples/saltwake/voyage.ts'

const h = harbor()
try {
  const order = { op: 'build', spot: 2, kind: 'bolt' }
  const flow = linkFlow(voyage, { types, commands: { order: h.order } })
  assert.ok(flow.send('TargetSelected', { spot: 2 }).ok)
  const key = flow.top().key
  const quote = h.quote(order)
  const before = h.light.read('Silver')
  assert.equal(quote.reason, undefined)
  assert.equal(quote.price, 42)
  assert.equal(h.order(order), true)
  const afterFirst = h.light.read('Silver')
  const second = flow.confirm(key, order)
  assert.ok(second.ok)
  assert.equal(second.value.commands[0].accepted, false)
  assert.equal(second.value.commands[0].error, undefined)
  assert.equal(h.towerAt(2).kind, 'bolt')
  assert.equal(afterFirst, before - quote.price)
  assert.equal(h.light.read('Silver'), afterFirst)
  assert.deepEqual([before, afterFirst, h.light.read('Silver')], [98, 56, 56])
} finally {
  h.run.dispose()
}
NODE
```

</details>

## 기존 엔진에서 이어 갈 부분

| 질문 | 현재 코드에서 확인한 것 | 설계 제안 |
| --- | --- | --- |
| 누가 무엇을 요청할 수 있나? | [API 색인](../../../packages/capability/src/schema.ts)은 함수와 타입을 설명한다. [네트워크](../../../packages/engine/src/network/actions.ts)는 접속자별 명령을 공개하고 요청을 검사한다. | 기능의 존재, 주체의 권한, 현재 상태에서의 실행 가능 여부를 나눈다. 예를 들어 물약이 없으면 사용 불가 사유를 표시하되, 관전자에게는 사용 권한을 주지 않는다. |
| 행동을 어디에 연결하나? | [UI 흐름](../../../packages/engine/src/ui/flow.ts)은 호스트에 명령을 제출한다. [AI 행동](../../../packages/engine/src/ai/index.ts)은 [도메인 명령](../../../packages/engine/src/domains/execution.ts)을 호출한다. | 두 경로가 같은 도메인 규칙과 거부 사유를 쓰게 한다. UI의 `accepted`만으로 목표 달성을 결정하지 않는다. |
| 목표를 어떻게 판정하나? | [현재 Intent](../../../packages/engine/src/intent/schema.ts)는 시나리오의 특정 시각에 값·출력·오류를 검사한다. [solveIntent](../../../packages/engine/src/intent/index.ts)는 허용된 옵션을 바꿔 시나리오를 재생한다. | 실행 중인 대상은 [기존 관측식](../../../packages/engine/src/composition/observation.ts)으로 평가한다. 실행한 명령, 관측한 상태와 시각, 목표 판정을 따로 기록한다. 관측 실패와 목표 미달도 구별한다. |
| 계획을 언제 다시 검사하나? | [규칙 분석](../../../packages/engine/src/composition/plan.ts)은 읽기·쓰기·출력을 수집한다. Execution(`f3e3d7e7:packages/engine/src/execution/types.ts`)은 입력의 범위·세대·시각·변경 번호를 구분한다. | 의도의 수정 번호와 대상 상태의 변경 번호를 따로 확인한다. 미리보기 뒤 대상이나 권한이 바뀌면 효과를 적용하기 전에 다시 검사한다. |

## 첫 구현에서 확인할 것

원문 51절의 회복 사례에 **같은 목표를 두 가지 방법으로 달성하는 시험**을 더하길 권한다. 물약과 회복 마법을 명시적으로 선택해도 목표 판정식은 같아야 한다. 마나 소비를 금지하면 마법은 실행 전에 거부해야 한다. 이때 물약을 직접 쓰는 기존 경로는 의도 인스턴스 없이도 동작해야 한다.

두 번째 기준은 **다른 주체가 먼저 목표를 달성한 경우**다. Saltwake의 상태 목표라면 이미 달성됐다는 사실을 알려 주고 중복 지출을 막는다. 특정 주문의 완료가 목표라면 그 주문의 거부 사유를 돌려준다. 이 차이를 UI와 화면 없는 실행에서 같은 선언으로 설명할 수 있을 때 인터페이스 확장의 가치가 드러난다.
