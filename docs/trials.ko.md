# 여러 입력과 시드로 게임 규칙 검증하기

[실험 선언](trials.schema.json) · [결과 배열](trialReport.schema.json) · [한 기록을 재생하는 방법](algebra.ko.md#같은-기록을-여러-번-실행하기)

같은 창고에 물자가 도착할 때와 입항이 없을 때의 재고를 비교합니다. 게임에는 하역 규칙을 두고, 각 실험에서 입항 시각과 수량을 지정합니다. `trial`은 실행 하나를, `seeds`는 같은 조건에서 시드만 다른 여러 실행을 만듭니다. `trials`에 기존 선언과 새 실행을 넘기면 앞선 입력과 관측 대상을 유지한 채 확장됩니다.

```js
import assert from 'node:assert/strict'
import {
  component, cue, emit, entity, event, game, increment, payload, ref, seconds, sequence, when,
} from 'everlight-engine/composition'
import { compileTrialsResult, seeds, trial, trials } from 'everlight-engine/trials'

const harbor = game(entity('Harbor', component('stock', 4),
  when(event('deliver'), sequence(increment('stock', payload()), emit('receipt', ref('stock'))))))
const orders = { through: 1, inputs: [cue(seconds(0.5), 'deliver', 3)] }
const weekday = trials(harbor, ref('Harbor', 'stock'), seeds('morning', orders, 11, 17))
const survey = trials(weekday, trial('rest', { through: 1 }))
const plan = compileTrialsResult(JSON.parse(JSON.stringify(survey)))
if (!plan.ok) assert.fail(plan.error.code)
const report = plan.value.run()
if (!report.ok) assert.fail(report.error.code)
assert.deepEqual(report.value.map(row => row.id), ['morning-11', 'morning-17', 'rest'])
const first = report.value[0].result
if (!first.ok) assert.fail(first.error.code)
assert.deepEqual(first.value.ticks, [0, 500000, 1000000])
assert.deepEqual(first.value.values['Harbor.stock'], [4, 7, 7])
assert.deepEqual(first.value.cursors, [0, 1, 1])
assert.equal(first.value.events[0].output.value, 7)
```

## 결과를 읽는 순서

- `compileTrialsResult`가 게임의 참조, 관측 대상과 실행별 입력을 검사합니다. `trial.signal`은 존재하지 않거나 엔티티가 빠진 관측값입니다. 같은 대상을 두 번 넣으면 `trial.duplicateSignal`, 같은 실행 ID를 두 번 넣으면 `trial.duplicate`입니다. 실행을 시작하기 전에 원본 경로를 알려 줍니다.
- `plan.value.run()`은 선언 순서대로 독립된 실행기를 만들고 해제합니다. 반환값이 성공이면 `value`의 각 행에 `id`와 개별 `result`가 있습니다. `complete`는 마지막 시각까지 남은 명령을 처리했는지 알려 줍니다.
- `ticks[i]`는 마이크로초, `cursors[i]`는 다음 입력 번호입니다. `values['Harbor.stock'][i]`가 같은 지점의 수량입니다. 처리되지 않은 명령이 있으면 같은 시각이 여러 번 나올 수 있습니다. 해당 시각에 먼저 확정한 값은 앞 프레임에 남습니다.
- `events`는 엔진이 전달한 판정, 효과 수명, 출력과 오류를 순서대로 담습니다. `frame`이 해당 열의 위치입니다. `handling`이 `handled`이면 복구 경로에 진입했고 `unhandled`이면 현재 작업이 중단됐습니다. 다음 명령을 이어서 처리할 수 있으면 기록은 계속됩니다. 현황 표를 만들 때는 처리된 거부와 마지막 시각에 도달하지 못한 실행을 구분하세요.

이 모델은 선언한 숫자 열만 읽습니다. 전체 상태와 변경 원인은 `replayFrames`로 살펴볼 수 있습니다. 한 선언에는 관측 대상 1~128개, 실행 1~2,048개를 담습니다. 각 실행의 보고서에서 JSON 값 250,000개를 넘으면 해당 행의 `result.error.code`가 `trial.captureLimit`입니다. 이때 일부 결과를 조용히 버리지 않고 그 행의 실패를 기록합니다. 전체 결과에 4,000,000개를 넘는 값이 필요하면 `trial.reportLimit`으로 반환합니다.

## 파일에서 실행하기

JSON과 YAML은 동일한 스키마를 사용합니다. `everlight-inspect harbor.trials.yaml --ir`은 검증한 선언, `everlight-inspect harbor.trials.yaml`은 `runs` 배열이 있는 결과를 출력합니다. 실행 자체가 실패했거나 끝까지 진행되지 않으면 종료 코드 1과 함께 나머지 실행 결과도 돌려줍니다. `--schema=trials`와 `--schema=trialReport`로 두 스키마를 읽을 수 있습니다.
