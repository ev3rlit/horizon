# 한 상태를 여러 매체로 표현할 때 지켜야 할 것

[전체 분석](analysis.ko.md) · [원문](proposal.ko.md) · [기존 게임 UI](../ui/README.md)

**01 Ultra 분석 · 2026-12-26** — UI와 AI는 같은 체력 비율을 받아도 서로 다른 정밀도로 표시할 수 있다. 두 경로에서 판정이 일치하려면 **원래 값과 판정 규칙**을 공유해야 한다. 위험 경고처럼 한 번씩 발생하는 사건에는 어떤 전달을 다시 시도했는지 구별할 근거도 필요하다.

## R1 · 체력이 80%로 보이는데 목표는 아직 미달이다

[Foxglove의 체력 비율 계산](../../../examples/foxglove/rules.ts)을 작은 게임으로 옮겼다. 체력이 799에서 800으로 바뀔 때 같은 파생 값을 화면의 두 위젯과 [조건식](../../../packages/engine/src/composition/observation.ts)이 읽는다.

| 현재 / 최대 | 진행 막대의 비율 | 백분율 텍스트 | 80% 이상 판정 |
| --- | --- | --- | --- |
| 799 / 1,000 | 0.799 | 80% | 거짓 |
| 800 / 1,000 | 0.8 | 80% | 참 |

[Screen.resolve](../../../packages/engine/src/ui/index.ts)는 백분율을 정수로 반올림한다. [Canvas 어댑터](../../../packages/game-ui/src/canvas.ts)는 진행 막대의 접근성 값에 원래 비율을 쓰고, 알림용 텍스트는 문자열이 바뀔 때 갱신한다. 이 예에서 텍스트 변화만 감시하면 목표 달성 순간을 놓친다. 접근성 구현은 소스에서 확인했고, 실험에서는 메모리의 화면 항목과 조건식만 검사했다.

두 번째 표시 뒤에 읽기 오류도 주입했다. `tryPresent`는 `observation.read`를 반환했고, 화면은 마지막 값인 80%를 유지했다. 일시적인 읽기 실패에는 유용하지만 관측 권한이 사라진 경우까지 이전 값을 계속 보여 주면 안 된다. 마지막에 읽은 시점과 현재 공개해도 되는 범위를 구분해야 한다.

**7·9·22·33절 보강안.** 체력 비율을 한 번 선언하고, 목표에 쓰는 조건식과 반올림 정책을 별도로 합성한다. 목표가 걸린 화면에는 ‘799 / 1,000 · 1 부족’이나 ‘달성’처럼 판정 근거가 보이도록 한다. 음성 알림은 조건이 거짓에서 참으로 바뀐 순간에 연결한다. [메트릭 알림](../../../packages/engine/src/metrics/alerts.ts)에 이미 임계값 통과, 재알림 간격과 세대별 이력이 있다. 일반 관측식에도 이 정책을 적용할 수 있는지는 추가 검증 대상이다.

<details>
<summary>R1 재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { component, entity, game, compileGame, derive, divide, ref, atLeast,
  when, event, increment } from './packages/engine/src/composition/index.ts'
import { Screen, stateValue } from './packages/engine/src/ui/index.ts'
import { evaluate } from './packages/engine/src/time.ts'
import boreal from './examples/studio/works/01-boreal.ts'

const ratio = ref('Scout', 'healthRatio')
const plan = compileGame(game(entity('Scout',
  component('hp', 799), component('capacity', 1000),
  derive('healthRatio', divide(ref('hp'), ref('capacity'))),
  when(event('heal'), increment('hp', 1)))))
const reached = plan.predicate('Scout', atLeast(ratio, 0.8))
assert.ok(reached.ok)
const run = plan.create()
const hud = new Screen()
hud.commit([{ kind: 'panel', id: 'vitals', children: [
  { kind: 'text', id: 'hp', value: stateValue(ratio), format: 'percent' },
  { kind: 'progress', id: 'bar', label: '체력', value: stateValue(ratio) },
] }])
const frame = evaluate(boreal, 0)
function read() {
  hud.present(frame, run)
  const decision = reached.value.evaluate(run)
  assert.ok(decision.ok)
  return [hud.item('hp').text, hud.item('bar').ratio, decision.value]
}
try {
  assert.deepEqual(read(), ['80%', 0.799, false])
  run.send('heal')
  assert.deepEqual(read(), ['80%', 0.8, true])
  const missing = hud.tryPresent(frame, { read() { throw new Error('offline') } })
  assert.ok(!missing.ok && missing.error.code === 'observation.read')
  assert.equal(hud.item('hp').text, '80%')
  assert.equal(hud.item('bar').ratio, 0.8)
} finally {
  run.dispose()
}
```

Boreal은 `Screen.present`에 전달할 프레임만 제공한다. 체력과 판정은 별도의 게임 실행에서 나온다. 두 읽기 사이에 상태를 바꾸지 않았으므로 비동기 소비자가 같은 시점의 값을 읽는다는 보장까지 확인한 것은 아니다.

</details>

## R2 · 똑같은 경고 두 건과 같은 경고의 재전달을 구분한다

한 틱에 종을 두 번 친다. 첫 번째 경고를 기록한 수신자가 응답에 실패하도록 했다. [도메인 명령](../../../packages/engine/src/domains/execution.ts)이 실패로 돌아와도 상태 변경은 확정되어 있었다.

| 순서 | 수신한 발행 키 | 종을 친 누적 횟수 | 수신자가 보존한 경고 수 |
| --- | --- | --- | --- |
| 첫 명령, 응답 실패 | `Alerts.1.0` | 1 | 1 |
| 실패한 전달만 재시도 | `Alerts.1.0` | 1 | 1 |
| 두 번째 명령 | `Alerts.2.0` | 2 | 2 |

두 경고의 출력 데이터는 시간과 값까지 같았다. 내용으로 중복을 제거하면 한 건을 잃고, 수신할 때마다 재생하면 세 번 울린다. 실험의 수신자는 [publisher](../../../packages/engine/src/composition/publication.ts)가 준 키로 재전달을 걸러냈다. 두 출력을 각각 `tone`과 `flash`로 연결해 총 네 개의 표현 경로를 얻었다.

**9·25·33·40·46절 보강안.** 상태 표시에는 최신 값을 선택할 수 있다. 사건은 발생 순서와 누락·재전달 정책을 명시한다. 같은 수신자에게는 명령 결과와 구독 중 한 경로로 전달한다. 발행 키는 해당 스트림의 전달을 식별한다. 다른 수신자·월드·복원 세대의 사건을 서로 연결하거나 원래 주문을 증명하려면 별도 출처가 필요하다. [장치 어댑터](../../../packages/game-ui/src/presentation.ts)는 동작 줄이기 설정에 따라 섬광을 생략할 수 있다. 경로를 생성했다는 기록만으로 실제 재생이나 사용자의 인지를 판정할 수 없다.

<details>
<summary>R2 재현 코드</summary>

```js
import assert from 'node:assert/strict'
import { entity, component, increment, emit, ref, when, event, seconds, publisher,
  ok, err, issue } from './packages/engine/src/composition/index.ts'
import { command, compileDomain, domain, tone, flash } from './packages/engine/src/domains/index.ts'

const bell = compileDomain(domain(
  entity('Bell', component('count', 0),
    when(event('strike'), increment('count', 1), emit('danger', 1))),
  command('ring', 'strike', 'Bell'),
  tone('danger', { frequency: 440, gain: 0.1, duration: seconds(0.1) }),
  flash('danger', { color: '#ff6600', duration: seconds(0.2) })))
const calls = [], accepted = new Map()
const receiver = publisher({ stream: 'Alerts', policy: { kind: 'idempotent', capacity: 4 } },
  entry => {
    calls.push(entry.key)
    if (!accepted.has(entry.key)) accepted.set(entry.key, entry.data)
    return calls.length === 1 ? err(issue('alert.noAck')) : ok(null)
  })
const { run, act } = bell.create({ publishers: [receiver] })
const count = () => run.read(ref('Bell', 'count'))
try {
  const first = act('ring')
  assert.ok(!first.ok && first.error.context.committed)
  assert.equal(first.error.code, 'delivery.failed')
  assert.equal(count(), 1)
  assert.equal(accepted.size, 1)
  assert.ok(receiver.retry(receiver.pending()[0].key).ok)
  assert.equal(count(), 1)
  assert.equal(accepted.size, 1)
  assert.ok(act('ring').ok)
  assert.equal(count(), 2)
  const outputs = [...accepted.values()]
  assert.equal(outputs.length, 2)
  assert.deepEqual(outputs[0], outputs[1])
  assert.deepEqual(calls, ['Alerts.1.0', 'Alerts.1.0', 'Alerts.2.0'])
  assert.deepEqual(bell.present(outputs).map(p => p.route.kind), ['tone', 'flash', 'tone', 'flash'])
} finally {
  run.dispose()
}
```

실험은 한 프로세스 안에서 수신자 응답 실패를 모의했다. 키 보관은 수신자 책임이다. 브라우저 장치와 영속 저장소는 사용하지 않았다.

</details>

## 표현을 추가할 때 확인할 경계

아래 표의 오른쪽은 제안서에 넣을 인수 조건이다. 이번 실험으로 통과를 확인한 항목과 구분한다.

| 원문 | 현재 재사용할 수 있는 근거 | 추가 검증 |
| --- | --- | --- |
| 7·9·22절 의미와 관측 | [신호 관측](../../../packages/engine/src/signals/observe.ts)은 출력 포트·단위·범위·공간·시계를 다룬다. [화면 바인딩](../../../packages/engine/src/ui/bindings.ts)의 일반 상태 값은 참조로 읽는다. | 같은 숫자와 단위인 체력 비율과 마나 비율을 잘못 연결하면 출처와 함께 진단한다. 서로 다른 시각에 읽은 현재 체력과 최대 체력으로 판정하지 않는다. |
| 23~26절 공간과 입력 | [패널 스키마](../../../packages/engine/src/ui/schema.ts)의 공간은 화면으로 한정된다. [projectMarker](../../../packages/engine/src/ui/navigation.ts)는 클립 좌표를 뷰포트에 투영한다. | HUD와 월드 마커가 같은 대상을 가리킨다. 카메라 뒤에 있는 마커는 그리지 않고 입력도 받지 않는다. 화면 밖으로 나가도 허용된 구조화 조회는 유지한다. |
| 27~29·45절 공동 편집 | [에디터 패널](../../../packages/editor/src/panels/definition.ts)에 버전과 입출력 포트가 있고 [연결 검사](../../../packages/editor/src/panels/bindings.ts)가 타입·단위·시계 호환성을 확인한다. | 사람이 목표 영역을 바꾼 뒤 이전 판을 본 AI의 적용 요청은 거절한다. 패널에서 ‘승인’ 버튼을 추가해도 승인 권한은 생기지 않는다. |
| 33절 접근성과 표현 선택 | [bindScreen](../../../packages/engine/src/ui/presentation.ts)은 컨텍스트 변경이 확정되면 한 화면에 반영한다. [Impact 테스트](../../../tests/context-impact.test.ts)는 언어를 바꿔도 명령·게임 상태·출력이 유지되는지 비교한다. | 언어·글자 크기만 바꿀 때 경고를 다시 발행하지 않는다. 섬광을 생략하는 설정에서는 허용된 대체 채널과 그 전달 상태를 검증한다. |
| 48절 정보 요약 | [기존 집계](../../../packages/engine/src/composition/aggregation.ts)에 필터·묶음·평균·최솟값이 있다. | 관측이 허용된 대상만 집계한다. 체력 10%와 100%인 두 아군을 요약해도 ‘20% 미만 1명’을 보존한다. 상세 보기와 요약을 전환해도 경고를 중복 전달하지 않는다. |

## 재현 범위

저장소 루트에서 각 JavaScript 블록을 `node --import tsx --input-type=module`의 표준 입력으로 별도 실행했다. 두 블록의 단언이 모두 통과했다. 기존 테스트도 다음 명령으로 **35건 통과**했다. 원문 53절 B01의 월드 표시·CLI와 B11의 사용자 위젯 전체 검증은 남아 있다.

```sh
node --import tsx --test tests/context-impact.test.ts tests/context-presentation.test.ts tests/ui-navigation.test.tsx tests/ui-signal.test.tsx tests/composition-domain.test.ts tests/ui-impact.test.tsx tests/composition-signal-observation.test.ts tests/composition-publication.test.ts
```
