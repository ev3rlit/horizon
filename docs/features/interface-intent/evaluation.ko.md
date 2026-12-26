# 목표를 판정하는 시점과 근거

[전체 분석](analysis.ko.md) · [원문](proposal.ko.md) · [회복과 건설 주문 실험](README.md#회복-실험)

**01 Ultra · 2026-12-26.** 목표의 조건식에 **언제 검사하는지**, **어떤 기록이 있어야 달성을 인정하는지**를 더할 것을 제안한다. 체력이 80점이어도 직전 입력에서 60점으로 떨어졌을 수 있다. 누가 회복시켰는지는 또 다른 증거가 필요하다.

## 기존 엔진이 판정하는 범위

| 원문 | 현재 가능한 일 | 제안서에 명시할 경계 |
| --- | --- | --- |
| 10~13, 38절 · 의도 선언 | [Intent 스키마](../../../packages/engine/src/intent/schema.ts)는 시나리오에 시각별 값·허용 오차, 출력 수, 오류 수와 변경 후보를 붙인다. [평가와 탐색](../../../packages/engine/src/intent/index.ts)은 재생한 결과를 검사한다. | 기존 문서는 시나리오를 포함한다. 실행 중인 다른 대상에도 적용할 목표 정의와 특정 요청의 상태는 별도로 식별한다. |
| 13~17, 37절 · 목표와 제약 | [관측식](../../../packages/engine/src/composition/observation.ts)의 `predicate`는 조건을 연결해 읽기 의존성을 구하고, `evaluate`는 실행 상태에서 참·거짓 또는 오류를 돌려준다. [테스트 선언](../../../packages/engine/src/testing/schema.ts)은 시각·입력·불변식 검사를 구분한다. | 판정식은 공유한다. 어떤 시점의 값을 몇 번 판정하고 언제 종료할지는 목표가 정한다. 사후 테스트에 통과해도 실행 중 제약 위반을 막았다는 보장은 없다. |
| 18~19, 42절 · 계획과 실패 | `solveIntent`는 허용된 후보를 탐색하고 성공 시 수정안·역수정안과 재생 검증 결과를 돌려준다. | `intent.unsatisfied`는 검토한 후보로 달성하지 못한 결과다. 다른 수단까지 불가능하다고 단정할 수 없다. `intent.budget`은 탐색을 중단한 이유다. |
| 17, 41, 46절 · 결과의 출처 | [실행 원인 분석](../../../packages/engine/src/composition/telemetry.ts)은 기록된 변경·읽기·실행 재개를 연결하고 기록 범위를 표시한다. | 목표가 특정 요청의 완료를 요구하면 해당 요청과 확정 결과를 연결할 증거를 보존한다. 선택적 진단 기록에만 맡기면 복원 뒤 판정 근거를 잃을 수 있다. |

## 실험 1 · 같은 시각에 두 번 바뀐 체력

초기 체력은 80점이다. 1초에 두 입력을 보내고 순서만 바꿨다. [시나리오](../../../packages/engine/src/scenario.ts)는 시각이 같을 때 선언 순서를 보존한다.

| 입력 순서 | 입력 직후 체력 | 시각별 80점 검사 | 1초 시점 80점 이상 | 매 입력 후 80점 이상 |
| --- | --- | --- | --- | --- |
| 피해 후 회복 | 60 → 80 | 통과 | 통과 | 첫 입력에서 위반 |
| 회복 후 피해 | 100 → 80 | 통과 | 통과 | 통과 |

[월드 테스트 실행기](../../../packages/engine/src/testing/world.ts)는 `expectAt`에서 해당 시각의 마지막 처리가 끝날 때까지 기다린다. `invariant`는 각 입력 뒤의 값도 확인한다. 아래 사례는 **한 시각의 최종 상태와 입력별 상태**를 구분한다. 개별 명령 내부의 모든 연산이나 연속 시간 전체를 검사한 결과로 확대할 수 없다.

<details>
<summary>시나리오 하나를 두 평가기에 전달하는 재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { atLeast, component, defineFeature, entity, event, increment, library,
  payload, ref, seconds, when } from './packages/engine/src/composition/index.ts'
import { clock, instant } from './packages/engine/src/chrono/index.ts'
import { scenario, cueAt, compileScenario } from './packages/engine/src/scenario.ts'
import { intent, expectValue, evaluateIntent } from './packages/engine/src/intent/index.ts'
import { worldTest, expectAt, invariant, runTests, suite } from './packages/engine/src/testing/index.ts'

const hp = ref('Scout', 'hp'), safe = atLeast(hp, 80), at = seconds(1)
const features = library({
  scout: defineFeature(z.strictObject({}), () => entity('Scout', component('hp', 80),
    when(event('change'), increment('hp', payload())))),
})
for (const first of [-20, 20]) {
  const source = scenario({ clock: clock(instant('2026-12-26T00:00:00Z')) },
    features.use('scout', {}), cueAt(at, 'change', first), cueAt(at, 'change', -first))
  const point = evaluateIntent(intent(source, expectValue(at, hp, 80)), { features })
  assert.ok(point.ok && point.value.passed)
  const { ir } = compileScenario(source, { features })
  const check = rule => runTests(suite(worldTest('hp', ir.game,
    { through: 1, inputs: ir.inputs }, rule))).cases[0]
  assert.equal(check(expectAt(at, safe)).status, 'passed')
  const result = check(invariant(safe))
  assert.deepEqual(result.trace.filter(f => f.tick === 1_000_000)
    .map(f => [f.cursor, f.values['Scout.hp']]), [[1, 80 + first], [2, 80]])
  assert.equal(result.status, first < 0 ? 'failed' : 'passed')
  assert.deepEqual(result.failures.map(f => f.cursor), first < 0 ? [1] : [])
  console.log(first, point.value.passed, result.status)
}
```

</details>

## 실험 2 · 복원 후 원인 보고서에서 요청을 구분할 수 없다

같은 회복 명령을 두 독립 실행에서 호출했다. 11과 22는 구분을 위해 입력값으로 전달한 표식이다. 엔진이 발급한 요청 ID는 아니다. 명령은 즉시 성공하지만 체력은 50점이다. 1초 뒤에 30점이 회복되도록 예약한 상태를 JSON으로 왕복해 복원했다.

| 1초 뒤 [explainCause](../../../packages/engine/src/composition/simulation.ts) 결과 | 체력 | 기록 범위 | 원래 입력 표식 | 재개 연결 |
| --- | --- | --- | --- | --- |
| 원래 실행 | 80 | `recorded` | 각각 11, 22 | 있음 |
| 복원한 실행 | 80 | `partial` | 두 경우 모두 없음 | 없음 |

두 복원 실행의 원인 보고서는 모든 필드가 같았다. 이 보고서만으로는 어느 요청이 체력을 회복시켰는지 판정할 수 없다. 반면 대기 중인 효과를 저장한 시점에는 두 스냅샷에 서로 다른 입력 표식이 남아 있었다. 실험 3에서는 효과가 완료될 때 그 표식을 외부로 전달했다.

<details>
<summary>지연 회복 도중 저장한 두 실행의 원인 보고서 대조</summary>

```js
import assert from 'node:assert/strict'
import { after, compileGame, component, entity, event, game, increment, ref, seconds, when }
  from './packages/engine/src/composition/index.ts'

const hp = ref('Scout', 'hp')
const plan = compileGame(game(entity('Scout', component('hp', 50),
  when(event('heal'), after(seconds(1), increment('hp', 30))))),
  { telemetry: { level: 'detail' } })
const reports = []
for (const id of [11, 22]) {
  const live = plan.create()
  assert.ok(live.trySend('heal', id).ok)
  assert.equal(live.read(hp), 50)
  const saved = JSON.parse(JSON.stringify(live.snapshot()))
  assert.ok(saved.flow.nodes.some(node => node.payload === id))
  const restored = plan.restore(saved)
  try {
    for (const run of [live, restored]) {
      run.advanceTo(1)
      const result = run.explainCause(hp)
      assert.ok(result.ok)
      const report = result.value
      const inputs = report.entries.filter(e => e.data.kind === 'input').map(e => e.data.value)
      assert.equal(report.value, 80)
      assert.equal(report.coverage, run === live ? 'recorded' : 'partial')
      assert.deepEqual(inputs, run === live ? [id] : [])
      assert.equal(report.edges.some(e => e.kind === 'resume'), run === live)
      if (run === restored) reports.push(report)
      console.log(id, report.value, report.coverage, inputs)
    }
  } finally {
    live.dispose()
    restored.dispose()
  }
}
assert.deepEqual(reports[0], reports[1])
```

</details>

## 실험 3 · 실행 결과에 요청 표식을 명시한다

같은 지연 회복에 기존 [순차 효과와 출력](../../../packages/engine/src/composition/dsl.ts)을 합성했다. 체력을 올린 뒤 입력 표식을 `healed`에 실었다. 두 경우 모두 저장·복원 후 체력은 80점이었고, 구독한 출력은 각각 `healed(11)`, `healed(22)` 한 건이었다. 이 범위에서는 기존 선언만으로 요청을 구분할 수 있다.

이 표식은 호출자가 보낸 숫자다. 실제 주문의 증거로 쓰려면 신뢰할 수 있는 실행 주체가 요청과 결과의 대응을 확인하고 보존해야 한다. 출력 이전에 취소되거나 출력 전달이 실패했을 때는 아직 확인되지 않은 상태로 남을 수 있다. 전송 중복 제거와 저장 기간도 [별도 검사](authority.ko.md)가 필요하다.

<details>
<summary>원래 입력 표식을 지연 효과의 출력에서 확인하기</summary>

```js
import assert from 'node:assert/strict'
import { after, compileGame, component, emit, entity, event, game, increment,
  payload, ref, seconds, sequence, when } from './packages/engine/src/composition/index.ts'

const plan = compileGame(game(entity('Scout', component('hp', 50),
  when(event('heal'), after(seconds(1), sequence(
    increment('hp', 30), emit('healed', payload())))))))
for (const id of [11, 22]) {
  const live = plan.create()
  const receipts = []
  try {
    assert.ok(live.trySend('heal', id).ok)
    const saved = JSON.parse(JSON.stringify(live.snapshot()))
    const restored = plan.restore(saved, {onEmit: e => receipts.push([e.name, e.value])})
    try {
      assert.deepEqual(receipts, [])
      restored.advanceTo(1)
      assert.equal(restored.read(ref('Scout', 'hp')), 80)
      assert.deepEqual(receipts, [['healed', id]])
    } finally { restored.dispose() }
  } finally { live.dispose() }
}
```

</details>

## 원문에 보강할 판정 규칙

다음은 12~19, 37~38, 42, 51절의 검토안이다. 현재 API로 명시된 범위를 넘어서는 내용이다.

1. **조건과 판정 방식을 분리한다.** 12절의 불리언 식은 한 시점의 조건을 나타낸다. 38.1절처럼 이 조건에 도달·유지·회피와 관측 범위를 붙인다. 최소화·최대화는 수치식, 후보 범위, 비교 방향과 종료 예산을 요구한다. 비교한 후보 중 최선이라는 결과와 달성 여부는 별도로 보고한다.
2. **기한과 입력 순서를 함께 적는다.** 예를 들어 전투 시계의 0~1초 양 끝을 포함하고 각 입력 직후 검사하는 유지 목표라면 실험 1의 첫 순서만 실패해야 한다. 도달은 첫 충족으로 끝낼 수 있지만 유지는 구간이 닫히고 필요한 관측이 모두 있을 때 성공한다. 위반을 확인했다면 관측 일부가 빠져도 그 위반은 유효하다.
3. **판정과 생명주기를 분리한다.** 관측 전에는 대기한다. 조건이 거짓이어도 도달 기한이 남았으면 계속 평가할 수 있다. 읽기 오류나 관측 공백이 남아 결론을 못 내리면 판정 불가와 원인을 남긴다. 취소·만료·탐색 한도는 실행이 끝난 이유다. 판정 불가를 근거로 이미 적용한 명령을 다시 실행하지 않는다.
4. **필요한 증거만 저장한다.** 실험 2의 상태 목표는 두 복원 실행 모두 성공이다. 특정 요청 완료가 목표라면 요청 식별자, 대상 실행과 세대, 확정된 결과의 대응을 보존하거나 해당 요청의 완료를 입증할 수 없다고 보고한다. 같은 규칙이 같은 값을 만들었다는 이유만으로 다른 요청의 결과를 가져오지 않는다.
5. **목표 합성과 행동 선택을 구분한다.** 15절의 “회복하거나 도주한다”는 둘 중 하나가 성립하면 목표가 충족된다. 그러나 달성 방법을 선택할 때 두 행동을 모두 시도해도 된다는 뜻은 아니다. 회복 뒤 응답을 잃었다면 회복 효과를 확인하기 전에는 다른 자원을 소비할 수 있는 도주를 자동으로 시작하지 않는 정책을 선택할 수 있어야 한다.

**51절의 인수 기준.** 같은 조건식을 물약과 회복 마법에 재사용하고, 명령 접수·효과 확정·기한 내 달성을 따로 검사한다. 마나 소비 금지 조건을 붙였을 때는 마나를 쓰는 계획을 실행 전에 거부하고 마나와 체력이 그대로인지 확인한다. [두 계획의 미리보기](execution.ko.md)와 위 실험은 시점과 기록의 차이를 검증했다. 의도 인스턴스, 제약 강제, 취소와 재계획은 구현하거나 검증하지 않았다.

## 검증 방법

저장소 루트에서 각 JavaScript 블록을 독립적으로 `node --import tsx --input-type=module`의 표준 입력으로 실행했다. Node.js 22.16.0에서 세 블록의 단언이 통과했다. 아래 관련 테스트 17개도 통과했다.

```sh
node --import tsx --test tests/composition-intent.test.ts tests/testing-world.test.ts tests/testing-time.test.ts tests/composition-telemetry.test.ts tests/composition-observation.test.ts
```
