# P3-B · 정찰병을 회복할 수단은 누가 고르는가

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[공동 편집과 위임](bound-development.ko.md#p3-공동-편집과-위임) · [위임 범위 제안](proposal-v2.ko.md#사람과-ai-사이의-위임) · [P3 01 Ultra](bound-prompt.ko.md#p3-01-ultra)

**2026-12-26 · 01 분석 완료.** 현재 정찰병 예제에서는 Ada가 검토한 물약 한 병을 Helper가 한 번 쓸 수 있다. 마법은 예측할 수 있지만 마나 한도가 0이어서 실행할 수 없다. **최초 차이는 승인할 범위를 적을 때 생긴다.** [승인에 묶는 값](../../../packages/engine/src/interface/approval.ts#L9)은 한 행동과 한 판본이다. 같은 물약이라도 계획 판본만 바꾸면 기존 승인으로 제출할 수 없다. P3-B의 허용 범위 안에서 수단을 바꾸는 시험과 누락된 선행 단계의 자동 검사는 아직 완료할 수 없다.

| 경계 | 현행 동작과 근거 | 03에서 확인할 차이 |
| --- | --- | --- |
| 제안만 허용 | [예제 소유자](../../../examples/interface-intent/scout.ts#L89)는 복원한 게임에서 두 후보를 예측한다. [공개 접속](../../../examples/interface-intent/bound-live.ts#L78)에서 읽기 전용 Ada는 두 행동을 볼 수 있고 실행은 거절된다. [호출 스키마](../../../packages/engine/src/interface/public.ts#L5)에 후보 작성 요청은 없다. | 제안만 가능한 주체가 후보를 작성하고도 실행·재위임할 수 없는지 확인한다. |
| 특정 단계 승인 | [정찰병의 고정 단계](../../../examples/interface-intent/scout.ts#L110)는 대상 Scout, 단계 `heal`, 수임자 `Helper`, 기한 1,000,000µs다. [호스트](../../../packages/engine/src/interface/approval.ts#L137)는 소유자와 수임자를 구별하고 제출 원문을 대조한다. | 다른 사람의 제출과 수임자 변경은 거절됐다. 위임 사슬을 발급하고 재위임 권한을 검사하는 경로는 없다. |
| 범위와 수단 | [실제 회복 수단](../../../examples/interface-intent/scout-domain.ts#L25)은 물약과 마법이다. 무료 회복소는 제안 사례다. 한도 안의 두 수단으로 승인 하나를 공유하는 경로가 없다. | 허용한 교체 한 건과 금지된 교체를 구분해야 한다. 현재 고정 승인으로 모두 막은 결과만으로는 허용 사례를 입증할 수 없다. |
| 선행 결과 | [승인과 재검사](../../../packages/engine/src/interface/approval.ts#L100)에서 `step`은 단계 이름이다. 소유자가 `inspect().allowed`에 반영해야 선행 근거의 유효성을 검사한다. | 어떤 단계가 빠졌는지 선언만으로 식별하고 승인 전에 멈추는 경로가 없다. |

## 제안과 고정 승인

워크트리 루트에서 기존 P2 빌드와 Node.js 24.18.0을 사용했다. 아래 두 `js` 블록을 각각 `node --import tsx --input-type=module`의 표준 입력으로 실행한다. 시드와 외부 지급은 없고 게임 시각은 0µs다.

1. 읽기 전용 Ada는 소유자가 받은 제출 근거까지 전달해도 `permission.denied`였다. `propose`는 미지원 여부를 확인하기 위해 넣은 입력으로 `schema.invalid`였다.
2. 평가자가 소유자 쪽에서 두 후보를 만들자 체력 50/100에서 물약은 80, 마법은 90을 예측했다. 승인 전 물약 제출은 `conflict`였다. Ada가 마법 단계를 승인해도 마나 1점이 필요해 제출은 `rejected`였다. 이때 원장은 `approved`로 남고 접수 횟수는 0이다.
3. 승인한 물약을 두 번 확정해도 영수증은 1건이었다. 체력 80, 물약 0병, 마나 1점이 남았다. 이 예제의 `Helper`는 정찰병의 수임자이며 [상점 주문을 확인하는 접속](../../../examples/interface-intent/bound-live.ts#L117)의 `helper`와 별개다.

```js
import assert from 'node:assert/strict'
import { openExample } from './examples/interface-intent/bound-live.ts'

const game = openExample({ potions: 1 })
const reader = game.connect('Ada', false)
const { scout } = game
try {
  const target = reader.call({ op: 'get', id: 'scout' }).value
  assert.equal(target.canSubmit, false)
  assert.equal('basis' in target, false)
  assert.deepEqual(Object.keys(target.view.actions).sort(), ['potion', 'spell'])
  assert.equal(reader.call({ op: 'propose', id: 'scout' }).error.code, 'schema.invalid')
  const owner = game.connect('Ada', true)
  const basis = owner.call({ op: 'get', id: 'scout' }).value.basis
  const denied = reader.call({
    op: 'run', id: 'scout', action: 'potion', value: 1, basis, inputId: 'in-reader',
  })
  assert.equal(denied.error.code, 'permission.denied')
  assert.equal(game.stats().submissions, 0)

  const before = scout.port.observe()
  const potion = scout.propose('potion')
  const spell = scout.propose('spell')
  assert.deepEqual([potion.forecast.hp, spell.forecast.hp], [80, 90])
  assert.equal(potion.approve('Helper'), false)
  assert.equal(potion.submit('Helper', 'early').status, 'conflict')
  assert.equal(potion.read().status, 'proposed')
  assert.equal(spell.approve('Ada'), true)
  assert.equal(spell.submit('Helper', 'cast').status, 'rejected')
  assert.deepEqual([spell.read().status, spell.read().requests], ['approved', 0])
  assert.deepEqual(scout.port.observe(), before)
  assert.equal(scout.receipts.length, 0)

  assert.equal(potion.approve('Ada'), true)
  assert.equal(potion.submit('Other', 'forward').status, 'conflict')
  assert.equal(potion.submit('Helper', 'drink').status, 'accepted')
  const result = potion.commit('drink')
  assert.equal(result.status, 'applied')
  assert.deepEqual(potion.commit('drink'), result)
  assert.equal(potion.submit('Helper', 'again').status, 'conflict')
  assert.deepEqual(result.spent, { potions: 1, mana: 0 })
  assert.deepEqual(scout.port.observe().values, { hp: 80, maxHp: 100, potions: 0, mana: 1 })
  assert.equal(scout.receipts.length, 1)
  console.log(target.canSubmit, denied.error.code, result.status, result.spent)
} finally {
  game.close()
}
```

## 단계 이름과 선행 근거

아래는 [공개 승인 호스트](../../../packages/engine/src/interface/approval.ts#L74)와 [정찰병의 실제 행동](../../../packages/engine/src/interface/ports.ts#L255)을 연결한 대조 실험이다. 평가자가 ‘검사 결과가 유효할 때만 회복’이라는 전제를 주었다. `requires`와 `methods`는 스키마가 받는지 확인한 임시 입력이다. 두 필드 모두 거절됐다. 별도로 정상 승인에서 계획 판본·대상·수임자·수량·효과·수단을 각각 바꿨을 때 여섯 건 모두 `conflict`였고 접수는 0건이었다.

세 경우 모두 `approve('Ada')`는 성공했다. 승인 시점에는 `inspect`가 호출되지 않는다. 아래 표는 이후 원래 단계의 제출과 확정 결과다.

| 소유자가 검사한 조건 | 제출 | 확정 호출 | 접수 / 물약 소비 | 최종 체력 |
| --- | --- | --- | --- | --- |
| `unchecked` · 검사 결과가 없지만 소유자가 선행 조건을 검사하지 않음 | accepted | applied | 1 / 1 | 80 |
| `missing` · 제출할 때 이미 근거가 없음 | rejected | conflict | 0 / 0 | 50 |
| `revoked` · 접수 뒤 확정 전에 근거 효력이 사라짐 | accepted | rejected | 1 / 0 | 50 |

첫 행에서 호스트가 받은 허용값은 참이었다. 소유자가 외부 조건을 알려 주지 않으면 호스트는 이 단계가 혼자 실행돼도 되는지 구분할 수 없다. 둘째 행의 `conflict`는 접수되지 않은 요청을 확정해 본 결과다. 셋째 행에서 접수 횟수는 남고 예약은 해제됐다.

```js
import assert from 'node:assert/strict'
import { createApprovalHost, planBindingSchema } from 'everlight-engine/interface'
import { compileScout, scoutSpec } from './examples/interface-intent/scout.ts'

const scenario = compileScout()
const cases = {
  unchecked: ['accepted', 'applied', 1, 1, 80, 1],
  missing: ['rejected', 'conflict', 0, 0, 50, 1],
  revoked: ['accepted', 'rejected', 1, 0, 50, 1],
}
for (const [mode, expected] of Object.entries(cases)) {
  const scout = scenario.open('battle')
  try {
    const { generation } = scout.port.observe()
    const binding = {
      intent: 'recover', revision: 1, plan: 'rescue', planRevision: 1, step: 'heal',
      scope: 'battle', generation, clock: 'battle', actor: 'Scout', delegate: 'Helper',
      target: 'Scout', action: 'potion', version: 1, value: 1, effects: scoutSpec.actions.potion.effects,
    }
    assert.ok(planBindingSchema.safeParse(binding).success)
    for (const extra of [{ requires: ['inspect'] }, { methods: ['potion', 'rest'] }])
      assert.equal(planBindingSchema.safeParse({ ...binding, ...extra }).success, false)
    const valid = new Set(mode === 'revoked' ? ['inspect'] : [])
    let inspections = 0
    const host = createApprovalHost({
      owner: 'Ada', binding, limits: { potions: 1, mana: 0 }, expiresUs: 1_000_000,
      inspect() {
        inspections++
        const { timeUs, condition } = scout.port.observe()
        return {
          binding, timeUs, satisfied: condition, cost: { potions: 1 },
          allowed: mode === 'unchecked' || valid.has('inspect'),
        }
      },
    })
    assert.ok(host.approve('Ada'))
    assert.equal(inspections, 0)
    for (const change of [
      { planRevision: 2 }, { target: 'Ally' }, { delegate: 'Other' }, { value: 2 },
      { effects: [] }, { action: 'spell', effects: scoutSpec.actions.spell.effects },
    ]) {
      assert.equal(host.submit('Helper', 'try', { ...binding, ...change }).status, 'conflict')
    }
    assert.equal(host.read().requests, 0)
    const submitted = host.submit('Helper', 'heal', binding)
    valid.clear()
    const result = host.commit('heal', () => ({
      status: scout.port.invoke('heal', 'potion', 1) ? 'applied' : 'rejected',
    }))
    const facts = [submitted.status, result.status, host.read().requests, scout.receipts.length,
      scout.port.observe().values.hp, scout.port.observe().values.mana]
    assert.deepEqual(facts, expected)
    assert.equal(inspections, mode === 'missing' ? 1 : 2)
    assert.deepEqual(host.read().reserved, { potions: 0, mana: 0 })
    assert.deepEqual(host.read().spent, { potions: scout.receipts.length, mana: 0 })
    console.log(mode, facts)
  } finally {
    scout.close()
  }
}
```

[기존 승인](../../../tests/interface-approval.test.ts)·[정찰병](../../../tests/interface-scout.test.ts)·[회복 대조](../../../tests/interface-bound-recovery-crosscheck.test.ts)도 함께 실행했다. `node --import tsx --test tests/interface-approval.test.ts tests/interface-scout.test.ts tests/interface-bound-recovery-crosscheck.test.ts`에서 27건 모두 통과했다.
