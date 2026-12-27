# Everlight Interface & Intent

**[05 Ultra 완료 · 최종 검증](integrated-05.ko.md)** · [B01~B14와 검증 경계](integrated-05.ko.md#원문-시나리오별-검증-범위) · [04 Persistent 통과](integrated-04.ko.md) · [03의 29개 조건](integrated-03.ko.md#조건별-대조) · [새벽 능선 실행](integrated-03.ko.md#새벽-능선-실행)

**[워크트리 통합 결과와 재현 방법](integration.ko.md)** · [전체 설계 확인표](development.ko.md#전체-설계-확인표) · [후속 피처와의 선후 관계](../semantic-spatial-interface/development.ko.md#두-피처의-선후-관계)

회복·구매와 공동 편집은 같은 공개 패키지에서 실행한다. [정책별 연결](p2-contract.ko.md)과 [연결별 공개 설명](p2-implementation.ko.md)을 함께 유지한다.

[제안서 보강본](proposal-v2.ko.md) · [제안서 원문](proposal.ko.md) · [게임 UI](../ui/README.md) · [기존 Intent 가이드](../../guides/language/intent.ko.md) · [결정 이력](../../records/history.ko.md#인터페이스와-의도)

정찰병의 물약과 마법을 비교하고 승인한 행동 하나를 실행한다. HUD·월드 마커·CLI는 같은 관측을 사용한다. [위젯을 교체하고 배치를 복원하는 예제](../../../examples/interface-intent/lookout/consumer.ts)와 [응답을 잃은 주문을 다른 매체에서 확인하는 예제](../../../examples/interface-intent/compared-shop.ts)는 [29개 조건과 회귀](integrated-03.ko.md#검증-명령)를 통과했다. 통합본의 [일곱 입력](integrated-04.ko.md#통합본에서-잰-값)에서 초과 작업 K=0과 p95 상한을 확인했다.

[개발 계획과 완료 조건](development.ko.md) · [04 Persistent 최적화와 개선](prompt.ko.md#04-persistent-최적화와-개선) · [05 Ultra 최종 검증](prompt.ko.md#05-ultra-최종-검증)

**[P3 03 구현 통과](progress.ko.md#p3-03-구현-결과)** — [편집기에서 계획을 검토하고 수정](#계획-검토와-실행)할 수 있다. [패널 이동 8회](../../measurements/interface-intent/p3-03/panels.json)에서 계획 재생성은 0회, 수량 변경에서는 1회였다. [SQLite 복원](../../measurements/interface-intent/p3-03/restart.json) 뒤에도 구매 한 건의 비용은 처음 승인한 판본에 한 번만 남았다. [같은 입력](progress.ko.md#p3-04a-인계)의 본측정에서 패널 이동 4,000회에 따른 [재생성은 0회](integrated-04.ko.md#어떤-작업을-셌나)였다.

**[P3 02 설계 완료](progress.ko.md#p3-02-설계-결과)** — [승인 판본과 교체 조건](p3-contract.ko.md), [두 계획의 예산과 복원 순서](p3-settlement.ko.md)를 정했다. 한도 8에 6을 두 번 요청하면 첫 접수만 허용한다.

**[P3 01 공동 편집과 위임 분석 완료](p3-analysis.ko.md)** — [수량 수정이 승인에 반영되는 시점](p3-analysis.ko.md#편집기에서-주문까지)을 추적했다. 01의 기존 경로에서는 [두 계획](p3-analysis.ko.md#한도-8을-두-계획이-쓸-때)이 각각 6을 예약해 합계가 12가 됐다. [방 복원](p3-analysis.ko.md#재접속과-저장본-복원의-차이)으로 영수증을 되찾아도 어느 위임이 지출했는지 구별할 수 없었다.

**[P2 완료 · 05 교차 검증 통과](progress.ko.md#p2-05-교차-검증-결과)** — 같은 정찰병과 상점의 상태를 [HUD](../../../examples/interface-intent/hud.ts), [CLI](../../../packages/cli/src/interface.ts), [로컬 MCP](../../../scripts/runtime-mcp.mjs)가 읽는다. 주문 응답을 잃어도 세 경로 모두 보유 2개와 비용 대기를 함께 표시한다. 위임받은 도우미가 원래 영수증을 대조하면 8코인이 한 번만 정산된다.

[03 구현과 검증](progress.ko.md#p2-03-구현-결과) · [16회 조회와 공개 값 구성 4회](../../measurements/interface-intent/p2-03/repeat.json) · [독립 에이전트의 실제 호출 27건](../../measurements/interface-intent/p2-05/player.json) · [03과 05의 탐색 비교](progress.ko.md#p2-d-실제-탐색과-재생) · [B01~B14의 현재 범위](progress.ko.md#p2-완료-시점의-시나리오별-검증-범위)

**[P2 04A 기준 측정](progress.ko.md#p2-04a-기준-측정-결과)**에서 8,000건을 조회해 공개 값을 2,000회 구성했다. 초과 구성은 0건이다. 16건을 한 표본으로 잰 p95 중앙값은 3,149.7825ms였다.

[04B](progress.ko.md#p2-04b-재검증-결과)는 변경안 0개로 종료했고 [05에서 원자료를 재검산](progress.ko.md#p2-성능-원자료와-종료-판정)했다.

## 계획 검토와 실행

저장소 루트에서 Node.js 24.18.0으로 `npm --prefix packages/editor run dev`를 실행하고 **도구 추가 → 계획 검토**를 연다. 이 패널은 편집기 세션 안의 [로컬 예제 두 개](../../../examples/interface-intent/plan-editor.ts)를 사용한다. 패널을 두 개 열면 같은 의도와 서로 다른 초안을 볼 수 있다.

1. **해안 도시**에서 해안 영역을 `east-coast`, 엔티티 한도를 8,000으로 바꾸고 차이를 검토한 뒤 **수정 확정**을 누른다. 의도는 3판에서 4판으로 한 번 바뀐다. 다른 패널에서 **다시 읽기**로 새 값을 확인한다.
2. **물품 구매**에서 **실행 동의**를 누른다. 패널을 옮겨도 동의는 유지된다. 수량을 2에서 1로 바꾸고 **수정 확정**을 누르면 이전 승인이 무효가 된다. 다시 동의하고 **주문 실행**을 누르면 4코인을 쓴 내역과 함께 승인한 효과와 실제 효과가 표시된다.
3. [회복 수단 교체](../../../examples/interface-intent/delegated-scout.ts)와 [저장형 상점](../../../examples/interface-intent/delegated-shop.ts)은 아래 명령으로 시험한다. 저장형 예제는 임시 SQLite 파일을 사용한다. 편집기의 배치 파일에는 위임 기록을 저장하지 않는다.

```sh
node --import tsx --test tests/interface-{delegated-scout,shared-budget,delegation-room}.test.ts
node --import tsx scripts/interface-intent/p3-panels.mjs
node --import tsx scripts/interface-intent/p3-restart.mjs
```

[공개 모듈](../../../packages/engine/src/interface/index.ts)의 `createDelegationHost`는 위임 하나의 계획·접수·예약·정산을 관리한다. 영속 실행에는 `openDelegationRoom`으로 게임과 원장을 함께 저장한다. 두 호스트와 원본 저장 기록은 신뢰하는 소유자만 보관한다. 사용자 입력에 있는 이름을 인증 주체로 쓰지 않는다.

## 같은 실행에서 직접 확인하기

저장소 루트에서 Node.js 24.18.0으로 실행한다. [로컬 콘솔](../../../scripts/interface-intent/player.mjs)은 다섯 과제를 순서대로 열고 소유자가 지정한 주체로만 도구를 연결한다. 외부 결제나 네트워크 서비스는 사용하지 않는다.

```sh
npm run build
npm --prefix packages/cli run build
node --import tsx scripts/interface-intent/player.mjs
```

콘솔에 `cli --help` 또는 `mcp list`를 입력한다. `cli get interfaces`에서 `Counter`의 `id`와 `refs`를 찾는다. 아래 예의 `<id>`와 `<ref>`를 실제 값으로 바꾼다. 첫 결과를 확인하고 `next`를 입력하면 도우미가 확인한 뒤 같은 주문을 다시 열 수 있다. `quit`로 종료한다.

```text
cli inspect interface <id>
mcp everlight.interface_read {"id":"<id>","ref":"<ref>"}
```

일반 셸에서 따로 실행한 CLI에는 이 연결이 없다. 같은 실행에서 [화면·CLI·MCP를 함께 검사](../../../tests/interface-channels.mjs)하려면 빌드 뒤 `node --import tsx --test tests/interface-channels.mjs`를 실행한다.

## 구현 기준

**[P3 02 Max · 공동 편집과 위임 계약](p3-contract.ko.md)** — [승인이 고정하는 값](p3-contract.ko.md#승인이-고정하는-값)과 [회복·구매 허용표](p3-contract.ko.md#회복과-구매의-허용표), [공동 예산과 복원 순서](p3-settlement.ko.md)를 03 구현 기준으로 정했다. 의도 수정과 계획 교체, 화면 배치 변경을 구분한다. [판정 사례와 수치 검산](p3-cases.ko.md)에서 두 번째 접수부터 비교한다.

**[P2 02 Max · 공개 관측과 주문 인계 계약](p2-contract.ko.md)** — 같은 권한의 HUD·CLI·로컬 MCP가 소유자의 공개 결과를 공유한다. [권한 변경 시 무효화](p2-contract.ko.md#권한-변경-시-무효화)와 [원래 주문을 이어받는 절차](p2-contract.ko.md#원래-주문-인계)를 구현 기준으로 정했다.

[HUD·CLI·로컬 MCP 기대 출력](p2-outputs.ko.md) · [대조용 JSON](p2-expected.json) · [P2-A~D 완료 조건](development.ko.md#p2-표현과-도구) · [설계 검증 기록](progress.ko.md#p2-02-설계-결과)

**[P2 01 Ultra 분석](p2-analysis.ko.md)** — 구매 20ms 뒤 Ada의 관측은 보유량 2, 복제본은 0이다. [HUD·CLI·로컬 MCP에서 확인한 내용과 누락](p2-analysis.ko.md#구매-한-건을-세-경로에서-열기)과 [사용자 전환 후 남는 정보](p2-analysis.ko.md#사용자를-바꾼-뒤-남는-정보)를 확인했다.

**[첫 회차 P0·P1 통과](progress.ko.md#05-교차-검증-결과)** — 회복과 구매의 [13개 조건](progress.ko.md#13개-조건의-독립-대조)을 독립적으로 확인했다. [04A·04B 원자료 검산](progress.ko.md#성능-원자료-독립-검산)에서도 초과 평가가 각각 4,000건에서 0건으로 줄고 두 p95 중앙값이 상한을 지켰다. [B01~B14의 확인 범위와 남은 항목](progress.ko.md#원문-시나리오별-검증-범위)을 기록했다.

**[회복과 구매 실행 방법](progress.ko.md#05-실행-기록)** — 저장소 루트에서 `npm run sample:interface`로 두 결과를 보고 `npm run test:interface`로 기능 시험을 실행한다. `node scripts/interface-intent/verify-examples.mjs`는 두 예제를 따로 실행해 통합 실행·직접 호출·저장본과 대조한다.

[정찰병과 HUD](../../../examples/interface-intent/scout.ts) · [상점과 Network v1](../../../examples/interface-intent/shop.ts) · [직접 호출](../../../examples/interface-intent/direct.ts) · [공개 API](../../../packages/engine/src/interface/index.ts) · [통합 구현 지시문](prompt.ko.md#03-ultra-통합-구현)

[단계별 개발 계획과 완료 시험](development.ko.md) · [모드별 프롬프트](prompt.ko.md) · [Persistent 완료와 중단 조건](development.ko.md#persistent-완료와-중단)

**[02 Max 설계 · 2026-12-26](proposal-v2.ko.md)** — “물품 두 개를 사 줘”는 행동을 지정한다. “8코인 안에서 두 개 이상 갖게 해 줘”는 목표와 한도를 지정한다. 이미 두 개를 가지고 있거나 구매가 진행 중일 때 두 요청에 어떻게 답할지 정한다.

| 보강본 | 설계 기준 |
| --- | --- |
| [Interface의 관측과 행동](proposal-v2.ko.md#관측과-행동) | 어떤 변경까지 반영한 값인지 확인한다. 요청을 처리한 결과와 출력 전달을 구별한다. |
| [Intent의 달성 판정](proposal-v2.ko.md#달성-판정) | 도달·유지·특정 작업 완료에 필요한 시점과 증거를 정한다. |
| [사람과 AI 사이의 위임](proposal-v2.ko.md#사람과-ai-사이의-위임) | 누가 수단을 선택하고 승인할 수 있는지, 계획 변경·취소 뒤에 무엇이 남는지 정한다. |

[첫 구현의 합격 조건](proposal-v2.ko.md#첫-구현의-합격-조건) · [실제 상점 재현과 판정 모형](verification.ko.md) — 보강본의 새 계약과 JSON 형식은 구현 전 제안이다.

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

## 후속 제안

[Semantic & Spatial Interface Architecture v2 보강본](../semantic-spatial-interface/proposal-revised.ko.md#두-피처의-관계)은 이 피처의 P0·P1에서 검증한 회복·구매 결과를 게임 UI와 공간형 작업 환경에 연결한다. 이 피처의 [P2](development.ko.md#p2-표현과-도구)는 HUD·CLI·MCP가 같은 관측과 행동을 공개하는지 확인한다. [후속 P0](../semantic-spatial-interface/proposal-revised.ko.md#첫-마일스톤의-인수-시험)는 그중 HUD를 React, Everlight JSX, 함수 DSL로 각각 작성해 실제 효과와 판정을 대조한다.

[후속 제안서 원문](../semantic-spatial-interface/proposal.ko.md) · [리뷰 사례 재현](../semantic-spatial-interface/verification.ko.md)

예를 들어 [회복 시험 P0-B](development.ko.md#p0-관측과-직접-행동)를 세 HUD에 적용해 볼 수 있다. 체력이 799/1,000에서 800/1,000으로 오를 때 화면에는 두 값 모두 80%로 보일 수 있다. 세 HUD에서 ‘체력 80% 이상’의 판정은 모두 미달에서 달성으로 바뀌어야 한다.

## 기존 엔진에서 이어 갈 부분

| 질문 | 현재 코드에서 확인한 것 | 설계 제안 |
| --- | --- | --- |
| 누가 무엇을 요청할 수 있나? | [API 색인](../../../packages/capability/src/schema.ts)은 함수와 타입을 설명한다. [네트워크](../../../packages/engine/src/network/actions.ts)는 접속자별 명령을 공개하고 요청을 검사한다. | 기능의 존재, 주체의 권한, 현재 상태에서의 실행 가능 여부를 나눈다. 예를 들어 물약이 없으면 사용 불가 사유를 표시하되, 관전자에게는 사용 권한을 주지 않는다. |
| 행동을 어디에 연결하나? | [UI 흐름](../../../packages/engine/src/ui/flow.ts)은 호스트에 명령을 제출한다. [AI 행동](../../../packages/engine/src/ai/index.ts)은 [도메인 명령](../../../packages/engine/src/domains/execution.ts)을 호출한다. | 두 경로가 같은 도메인 규칙과 거부 사유를 쓰게 한다. UI의 `accepted`만으로 목표 달성을 결정하지 않는다. |
| 목표를 어떻게 판정하나? | [현재 Intent](../../../packages/engine/src/intent/schema.ts)는 시나리오의 특정 시각에 값·출력·오류를 검사한다. [solveIntent](../../../packages/engine/src/intent/index.ts)는 허용된 옵션을 바꿔 시나리오를 재생한다. | 실행 중인 대상은 [기존 관측식](../../../packages/engine/src/composition/observation.ts)으로 평가한다. 실행한 명령, 관측한 상태와 시각, 목표 판정을 따로 기록한다. 관측 실패와 목표 미달도 구별한다. |
| 계획을 언제 다시 검사하나? | [규칙 분석](../../../packages/engine/src/composition/plan.ts)은 읽기·쓰기·출력을 수집한다. [Execution](../../../packages/engine/src/execution/types.ts)은 입력의 범위·세대·시각·변경 번호를 구분한다. | 의도의 수정 번호와 대상 상태의 변경 번호를 따로 확인한다. 미리보기 뒤 대상이나 권한이 바뀌면 효과를 적용하기 전에 다시 검사한다. |

## 첫 구현에서 확인할 것

원문 51절의 회복 사례에 **같은 목표를 두 가지 방법으로 달성하는 시험**을 더하길 권한다. 물약과 회복 마법을 명시적으로 선택해도 목표 판정식은 같아야 한다. 마나 소비를 금지하면 마법은 실행 전에 거부해야 한다. 이때 물약을 직접 쓰는 기존 경로는 의도 인스턴스 없이도 동작해야 한다.

두 번째 기준은 **다른 주체가 먼저 목표를 달성한 경우**다. Saltwake의 상태 목표라면 이미 달성됐다는 사실을 알려 주고 중복 지출을 막는다. 특정 주문의 완료가 목표라면 그 주문의 거부 사유를 돌려준다. 이 차이를 UI와 화면 없는 실행에서 같은 선언으로 설명할 수 있을 때 인터페이스 확장의 가치가 드러난다.
