# 선언형 테스트 프레임워크 개발 순서와 완료 기준

[피처 개요](README.md) · [제안서](proposal.ko.md) · [설계 헌법](../../../rules/constitution/README.md)

첫 목표는 **게임과 독립적으로 작성한 기대값을 실행 결과와 대조하고, 실패한 선언의 위치를 돌려주는 것**이다. 1~2단계의 사용법은 [실행 안내](README.md), 실제 시험과 결과는 [구현 기록](progress.ko.md)에서 볼 수 있다. 3~6단계는 후속 설계다.

## 기존 기능과 판정의 역할

| 근거 | 현재 동작 | 테스트 프레임워크가 맡는 부분 |
| --- | --- | --- |
| [반복 실험](../../guides/tools/trials.ko.md) · [실행 계획](../../../packages/engine/src/trials/index.ts) | `trials`로 한 게임에 여러 입력과 시드를 적용한다. `compileTrials`가 관측 대상과 실행 ID를 검사한다. | 실행별 기대값, 조건을 검사할 시점과 실패 위치를 선언한다. |
| [관측 기록](../../../packages/engine/src/trials/capture.ts) · [결과 스키마](../../schemas/trialReport.schema.json) | 실행마다 선택한 수치, 시각, 입력 위치, 사건과 완료 여부를 기록하고 실행기를 해제한다. | 관측 누락, 예상한 거부, 미처리 오류, 기대값 불일치를 구별한다. |
| [리플레이 비교](../../../packages/engine/src/composition/verifier.ts) · [스냅샷](../../../packages/engine/src/composition/snapshot.ts) | `verifyReplay`는 같은 기록을 두 번 실행한다. `compareReplays`는 첫 차이의 경로와 틱을 보고한다. 스냅샷에는 난수 스트림과 예약 정보도 들어간다. | 입력 순서와 시드, 실패한 조건과 관측을 연결한다. 외부 응답 재생은 후속 범위다. |
| [작업 분배](../../../packages/engine/src/trials/schedule.ts) · [CLI](../../../packages/cli/src/trials.ts) | `run trials`가 실험별 결과를 선언 순서로 반환한다. 작업자 풀을 선택할 수 있다. | `run test`와 SDK가 같은 실행 계획을 사용한다. 에디터 연동은 후속 범위다. |

## 독립 대조용 피격 예제

저장소 루트에서 실행한다. 첫 기록은 0.5초에 체력 변화량 −30을 전달한다. 두 번째 기록에는 입력이 없다. 두 기록 모두 1초에 끝난다. 여기서는 **이미 계산한 변화량**을 입력하므로 공격력이나 방어력 계산은 검증 범위에 포함되지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {
  component, cue, entity, event, game, increment, payload, ref, seconds, verifyReplay, when,
} from './packages/engine/src/composition/index.ts'
import { compileTrials, trial, trials } from './packages/engine/src/trials/index.ts'

const battle = game(entity('Player', component('hp', 100),
  when(event('hit'), increment('hp', payload()))))
const cases = trials(battle, ref('Player', 'hp'),
  trial('hit', { through: 1, inputs: [cue(seconds(0.5), 'hit', -30)] }),
  trial('rest', { through: 1 }))
const replay = verifyReplay(battle, cases.runs[0].recording)
if (!replay.ok) assert.fail(replay.error.code)
assert.equal(replay.value.frames, 3)
const report = compileTrials(JSON.parse(JSON.stringify(cases))).run()
if (!report.ok) assert.fail(report.error.code)
assert.deepEqual(report.value.map(row => row.id), ['hit', 'rest'])
for (const { id, result } of report.value) {
  if (!result.ok) assert.fail(result.error.code)
  const { complete, ticks, values, events } = result.value
  assert.equal(complete, true)
  assert.equal(events.some(e => e.kind === 'error'), false)
  assert.deepEqual(ticks, id === 'hit' ? [0, 500000, 1000000] : [0, 1000000])
  assert.deepEqual(values['Player.hp'], id === 'hit' ? [100, 70, 70] : [100, 100])
}
JS
```

| 실행 ID | 관측 시각(마이크로초) | 기대하는 `Player.hp` |
| --- | --- | --- |
| `hit` | 0, 500000, 1000000 | 100, 70, 70 |
| `rest` | 0, 1000000 | 100, 100 |

입력의 `-30`만 `-20`으로 바꿔 보면 두 번의 재생은 여전히 일치하지만 체력 비교에서 `[100, 80, 80]`과 `[100, 70, 70]`의 차이가 드러난다. 이 예제의 기대값은 Node의 `assert`가 검사한다. 동일한 기대값과 비교 시점을 [정상 선언](examples/health.tests.yaml)과 [의도한 실패 선언](examples/wrong-hit.tests.yaml)에도 기록했다. [기존 도구와의 자동 대조](../../../packages/cli/tests/testing-parity.test.ts)는 리플레이와 실험의 결과가 그대로 유지되는지 검사한다.

## 판정 규칙

1. **실행 전** — 대상 참조, 값의 타입과 단위, 시간 기준, 의존성과 외부 효과를 확인한다. 존재하지 않는 관측 대상은 원본 선언 경로와 함께 거절한다. 게임의 비교·논리·시간 연산을 먼저 조합하고, 기존 합성으로 표현할 수 없는 의미만 새 연산으로 검토한다.
2. **실행 중** — 같은 시각에 명령이 여러 번 확정되면 입력 위치와 사건 순서로 관측 지점을 구분한다. 관측기가 게임의 상태나 난수 소비 순서를 바꾸지 않아야 한다. 외부 결제 실패를 주입할 때는 실제 결제 요청이 나가지 않는지도 확인한다.
3. **실행 후** — 필수 관측 누락이나 실행 중단을 성공으로 집계하지 않는다. 예상한 거부는 오류 코드와 상태 보존 조건을 함께 검사한다. 성공·실패·취소 모두 구독과 외부 자원을 해제한다.

## 관측 경계를 확장한 이유

게임 규칙, 계산식과 시간은 기존 합성 연산을 그대로 사용한다. [시뮬레이션](../../../packages/engine/src/composition/simulation.ts)에 추가한 `inputSampler(fields)`는 기록된 입력을 처리할 때 지정한 수치 필드의 직전·직후 값을 읽는다. [리플레이](../../../packages/engine/src/composition/recording.ts)는 열을 요청한 실행에만 이 자료를 전달한다.

같은 0.5초에 체력이 100 → −30 → 50으로 바뀌면 종전의 틱 끝 관측에는 50만 보인다. 같은 시각을 여러 번 표본으로 지정해도 리플레이가 중복 시각을 합친다. 입력을 별개 실행으로 쪼개면 구독자에게 전달하는 묶음과 난수·예약의 수명이 달라질 수 있다. 따라서 기존 실행 중 입력 경계에서만 값을 복사한다.

| 헌법 5.1절 기준 | 검토 결과 |
| --- | --- |
| 원자성 | 한 실행기의 입력 경계에서 선택한 열을 전후 한 쌍으로 읽는다. |
| 독립성 | 게임 필드 참조와 틱, 입력 커서만 사용한다. 전투 외에 창고 재고도 검사한다. |
| 합성 가능성 | 재생 계획·시간 격자와 결합해 불변식 검사, 거부 시 재고 보존, 디버거의 명령별 전후 비교에 쓸 수 있다. |
| 직교성 | 진행과 발행은 기존 실행기가 맡는다. 사용자의 관측 콜백은 진행이 끝나고 분리된 값에만 호출한다. |
| 비중복성 | 하나의 발행 묶음 안에서 다음 입력에 의해 사라진 값은 기존 틱 끝 기록으로 복원할 수 없다. |
| 예측 가능성 | 입력 0의 처리 뒤 커서는 1이다. 롤백이나 구조 변경으로 이전 관측기가 무효화되면 다시 만든다. |
| 분석 가능성 | 관측 필드는 선언에서 미리 해석한다. 열은 최대 128개이며 최종 보고서는 별도 노드 한도로 제한한다. |

[같은 틱의 회복과 발행 검증](../../../tests/testing-world.test.ts), [창고의 명령 거부](../../../tests/testing-failures.test.ts), [자원과 사건 순서](../../../tests/testing-lifecycle.test.ts)가 이 경계를 검증한다. 한 입력 안의 각 효과가 만든 임시 값이나 모든 시각의 연속 상태는 보장하지 않는다.

## 단계별 완료 기준

| 단계 | 검증할 동작 | 완료를 판단할 사례 |
| --- | --- | --- |
| 1. 기초 실행 | 월드 없는 단위·테이블·합성 테스트를 CLI로 실행한다. | 공격력 100과 방어력 30은 피해 70, 방어력이 더 크면 0이다. 중간 계약이 있는 저항 계산에서 150 대신 160이 나오면 해당 단계와 선언 경로를 보고한다. |
| 2. 격리와 시간 | [멀티 월드](../multi-world-runtime/README.md)와 [컨텍스트](../reactive-context/README.md)로 상태, 시계, 시드와 의존성을 분리한다. | A의 10초 버프는 9초에 유지되고 10초에 만료된다. 정지한 B의 상태와 난수는 A를 해제한 뒤에도 그대로다. 고정 틱이 필요한 규칙은 중간 틱마다 실행한다. |
| 3. 시나리오 | 상태 전후 차이와 사건의 순서·횟수를 검사한다. | 처치 한 건에 경험치 20이 한 번 지급되고 레벨 2, 퀘스트 완료, 보상 알림 활성화가 확인된다. 같은 처치의 중복 보상은 실패한다. |
| 4. 탐색과 재현 | 입력을 생성하고 같은 위반이 남도록 반례를 축소한다. | 체력이 음수가 되는 반례를 저장해 같은 조건에서 재현한다. 재생 결과가 달라지면 첫 불일치 시점과 경로를 보고한다. |
| 5. 시뮬레이션 | [메트릭](../metrics/proposal.ko.md), 장애 주입과 병렬 실행을 검증한다. | 결제 거부 시 재화와 인벤토리가 유지된다. 격리된 실험의 순차·병렬 판정과 결과 순서가 같다. 성능 보고서에 하드웨어, 실행 환경, 워밍업과 표본 구간을 기록한다. |
| 6. 도구 통합 | [CLI](../verb-first-cli/README.md), [캔버스](../composable-canvas/README.md), AI가 같은 선언과 실패 기록을 사용한다. | CLI에서 실패한 사례를 에디터에서 같은 시점에 재생한다. AI가 생성한 사례도 공개 스키마를 통과하며 같은 입력에서 동일한 판정을 받는다. |

제안서의 Vitest는 러너 후보 중 하나다. 현재 [테스트 명령](../../../package.json)과 [반복 실험 테스트](../../../tests/composition-trials.test.ts)는 `tsx`와 `node:test`를 사용한다. 초기 검증은 이 환경에서 시작할 수 있다. 테스트 선언의 의미와 결과 형식은 러너 선택과 독립적으로 정의한다.
