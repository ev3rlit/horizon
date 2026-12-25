# 여러 입력과 시드로 게임 규칙 검증하기

[실험 선언](../../schemas/trials.schema.json) · [결과 배열](../../schemas/trialReport.schema.json) · [한 기록을 재생하는 방법](../language/algebra.ko.md#같은-기록을-여러-번-실행하기)

같은 창고에 물자가 도착할 때와 입항이 없을 때의 재고를 비교합니다. 게임에는 하역 규칙을 두고, 각 실험에서 입항 시각과 수량을 지정합니다. `trial`은 실행 하나를, `seeds`는 같은 조건에서 시드만 다른 여러 실행을 만듭니다. `trials`에 기존 선언과 새 실행을 넘기면 앞선 입력과 관측 대상을 유지한 채 확장됩니다.

```js
import assert from 'node:assert/strict'
import {
  component, cue, emit, entity, event, frequency, game, increment, payload, ref, seconds, sequence, when,
} from 'everlight-engine/composition'
import { compileTrialsResult, seeds, trial, trials, until } from 'everlight-engine/trials'

const harbor = game(entity('Harbor', component('stock', 4),
  when(event('deliver'), sequence(increment('stock', payload()), emit('receipt', ref('stock'))))))
const orders = { through: 1, inputs: [cue(seconds(0.5), 'deliver', 3)] }
const weekday = trials(harbor, ref('Harbor', 'stock'), seeds('morning', orders, 11, 17))
const survey = trials(weekday, trial('rest', { through: 1, step: frequency(60) }))
const early = until(seconds(0.25))(survey)
assert.equal(early.runs[0].recording.through, 0.25)
assert.equal(early.runs[0].recording.inputs.length, 1)
assert.equal(survey.runs[0].recording.through, 1)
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
assert.equal(report.value[2].result.value.ticks.length, 61)
```

`step: frequency(60)`은 0초부터 1초까지 양쪽 끝을 포함해 61곳에서 재고를 읽습니다. 각 실험은 독립적으로 관측 시각을 계산하고, 작업자가 돌려준 결과에서 필수 시각이 빠지면 `trial.response`로 거절합니다. `until`로 구간을 자르면 마지막 관측 시각은 지정한 종료 시각입니다.

## 결과를 읽는 순서

- `compileTrialsResult`가 게임의 참조, 관측 대상과 실행별 입력을 검사합니다. `trial.signal`은 존재하지 않거나 엔티티가 빠진 관측값입니다. 같은 대상을 두 번 넣으면 `trial.duplicateSignal`, 같은 실행 ID를 두 번 넣으면 `trial.duplicate`입니다. 실행을 시작하기 전에 원본 경로를 알려 줍니다.
- `plan.value.run()`은 선언 순서대로 독립된 실행기를 만들고 해제합니다. 반환값이 성공이면 `value`의 각 행에 `id`와 개별 `result`가 있습니다. `complete`는 마지막 시각까지 남은 명령을 처리했는지 알려 줍니다.
- `ticks[i]`는 마이크로초, `cursors[i]`는 다음 입력 번호입니다. `values['Harbor.stock'][i]`가 같은 지점의 수량입니다. 처리되지 않은 명령이 있으면 같은 시각이 여러 번 나올 수 있습니다. 해당 시각에 먼저 확정한 값은 앞 프레임에 남습니다.
- `events`는 엔진이 전달한 판정, 효과 수명, 출력과 오류를 순서대로 담습니다. `frame`이 해당 열의 위치입니다. `handling`이 `handled`이면 복구 경로에 진입했고 `unhandled`이면 현재 작업이 중단됐습니다. 다음 명령을 이어서 처리할 수 있으면 기록은 계속됩니다. 현황 표를 만들 때는 처리된 거부와 마지막 시각에 도달하지 못한 실행을 구분하세요.

이 모델은 선언한 숫자 열만 읽습니다. 전체 상태와 변경 원인은 `replayFrames`로 살펴볼 수 있습니다. 한 선언에는 관측 대상 1~128개, 실행 1~2,048개를 담습니다. 각 실행의 보고서에서 JSON 값 250,000개를 넘으면 해당 행의 `result.error.code`가 `trial.captureLimit`입니다. 이때 일부 결과를 조용히 버리지 않고 그 행의 실패를 기록합니다. 전체 결과에 4,000,000개를 넘는 값이 필요하면 `trial.reportLimit`으로 반환합니다.

## 파일에서 실행하기

JSON과 YAML은 동일한 스키마를 사용합니다. `everlight-inspect harbor.trials.yaml --ir`은 검증한 선언, `everlight-inspect harbor.trials.yaml`은 `runs` 배열이 있는 결과를 출력합니다. 실행 자체가 실패했거나 끝까지 진행되지 않으면 종료 코드 1과 함께 나머지 실행 결과도 돌려줍니다. `--schema=trials`와 `--schema=trialReport`로 두 스키마를 읽을 수 있습니다.

`until(seconds(0.25))`은 각 기록의 종료 시각을 최대 0.25초로 제한하는 함수를 만듭니다. 더 짧은 기록은 원래 시각에 끝납니다. 이후에 들어오는 명령도 선언에 남아 연결 검사 대상이 됩니다. `everlight-inspect harbor.trials.yaml --at=250ms --workers=2`로 같은 조건을 두 작업자에서 실행할 수 있습니다. `--at=250ms --ir`로 저장한 선언은 이미 종료 시각이 짧아져 있습니다.

Studio의 **선언 검사**에서 검사 시각을 비우면 각 기록의 끝까지 실행합니다. 성공 화면의 시각은 실제 관찰한 마지막 시각 중 최댓값입니다. 전체 보고서는 처리되지 않은 거부 뒤에도 처리가 가능한 명령을 계속 기록합니다. Studio에서는 가장 먼저 선언된 문제 실행의 첫 미처리 오류를 `trial.unhandled`로 표시합니다. 그 입력, 복구 규칙과 최초 실패를 차례로 누르면 각각의 원문이 선택됩니다. 예약이나 시간 진행 중 오류라면 해당 실행 자체를 가리킵니다. `reviewer().validate`와 언어 서버는 규칙을 실행하지 않고 선언만 검사합니다.

## 독립 실행을 여러 코어에 나누기

`plan.run()`은 순차 실행입니다. 충분히 큰 실험에서 `plan.dispatch(nodeWorkers(4))` 또는 `plan.dispatch(webWorkers(4))`로 분할할 수 있습니다. 파일을 읽을 때는 `everlight-inspect harbor.trials.yaml --workers=4`를 사용합니다. `--ir`은 실행하지 않으므로 두 옵션은 따로 씁니다. 작업자 수는 정수 1~16개이고 실제 시작하는 수는 실행 개수를 넘지 않습니다.

```js
import assert from 'node:assert/strict'
import { component, entity, game, ref, seconds } from 'everlight-engine/composition'
import { compileTrials, trials, seeds } from 'everlight-engine/trials'
import { nodeWorkers } from 'everlight-engine/trials/node'
import { task, retry, timeout } from 'everlight-engine/tasks'

const test = trials(game(entity('Port', component('stock', 7))),
  ref('Port', 'stock'), seeds('evening', { through: 1 }, 31, 3, 7, 2, 9))
const plan = compileTrials(test)
const controller = new AbortController()
const parallel = await plan.dispatch(nodeWorkers(2), {
  signal: controller.signal,
  task: task('count', timeout(seconds(12)), retry(2, 'trial.worker')),
})
assert.deepEqual(parallel, plan.run())
```

브라우저에서도 같은 계획과 옵션을 사용합니다. 아래 두 줄은 Vite 애플리케이션에서 위 계획을 실행하는 예입니다.

```ts
import { webWorkers } from 'everlight-engine/trials/web'
const report = await plan.dispatch(webWorkers(2))
```

작업자 코드는 엔진 패키지에 있습니다. 실험 데이터에는 파일 경로나 실행 함수를 넣지 않습니다. 브라우저 어댑터는 [모듈 기준의 Worker URL](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers)을 사용합니다. 배포할 때 번들러가 생성한 작업자 파일도 함께 제공하세요. `npm run test:trials:browser`는 Vite 배포 빌드로 이 경로를 검사합니다.

각 작업자는 배정받은 모든 기록에 하나의 게임 계획을 재사용합니다. 두 작업자와 다섯 실행이라면 첫 작업자는 0·2·4번, 두 번째는 1·3번을 맡습니다. 한 실행의 게임 시간, 예약 순서와 난수는 한 작업자가 담당합니다. 응답이 도착하면 원래 실행 ID, 관측 열, 시각, 입력 위치, 이벤트 순서를 검사한 뒤 선언 순서로 모읍니다. 작업자별 완료 순서와 관계없이 `trial.captureLimit`은 원래 실행 번호를 가리킵니다.

| 관측 결과 | 호출자에게 전달되는 값 |
| --- | --- |
| 개별 게임의 거부, 복구, 규칙 오류 | 해당 실행의 `events`와 `complete` |
| 잘못된 크기, 손상된 응답 | `trial.size` 또는 `trial.response`와 작업자 번호 |
| 작업자 로딩 또는 실행 실패 | `trial.worker`와 `cause`. 명시적으로 재시도할 때만 새 작업자에서 전체를 다시 실행 |
| 외부 취소, 기한 초과, 전체 한도 초과 | `task.cancelled`, `task.timeout`, `trial.reportLimit` 중 하나. 남은 작업을 중단하고 결과 일부를 게시하지 않음 |

기본 기한은 30초입니다. 작업 정책을 지정하면 `runTask`가 재시도를 합쳐 하나의 기한을 사용합니다. 시도별로 [Node 작업자 종료](https://nodejs.org/docs/latest-v24.x/api/worker_threads.html#workerterminate)를 기다리고 브라우저에서는 [Worker.terminate()](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate)를 호출합니다. 외부 실행기를 연결할 때는 `TrialPool.run(partition, context, slot)`에 검증된 부분 선언을 받아 `executeTrials(partition)`의 결과를 반환하세요. `context.defer`에 해제 작업을 등록하고 `context.signal`이 취소된 뒤 새 작업을 시작하지 마세요. 구조 검사는 작업자가 계산한 수치 자체를 증명하지 않습니다. 같은 입력의 순차 실행과 대조할 수 있는 신뢰된 실행기를 연결하세요.

## 실행 비용 확인하기

`npm run bench:trials`는 같은 선언에서 순차 실행과 작업자 4개 실행을 ABBA 순서로 세 번 반복합니다. 시간에 작업자 시작·게임 재컴파일·데이터 복사·검사·종료를 포함합니다. 매회 입항 횟수로 계산한 독립적인 기대값과 전체 보고서를 대조합니다. [최대 상주 메모리](https://nodejs.org/docs/latest-v24.x/api/process.html#processresourceusage)는 각 모드를 별도 프로세스에서 한 번 실행해 측정합니다. 짧은 실행은 작업자 시작 비용이 커서 기본 순차 실행을 권합니다.

## 같은 선언의 실행 방식 선택과 워커 재사용

`plan.select({ pool })`는 입력을 실행하지 않고 선택 근거와 작업별 실행 번호를 반환합니다. `await plan.schedule({ mode, pool })`은 성공하면 `value.schedule`과 `value.report`를 제공합니다. 기본 `auto`는 연결된 사건별 규칙 수, 입력과 표본 수, 워커 준비 여부를 고려합니다. `serial` 또는 `parallel`로 같은 계획을 비교할 수 있습니다. 워커가 없거나 호스트 연산이 포함되면 순차 경로를 사용합니다. 한 게임의 확정 순서는 그대로 유지합니다.

여러 녹음은 녹음 단위로 나눕니다. 녹음이 하나여도 같은 구성의 엔티티가 수치 입력을 함께 받고, 각자 자신의 값만 쓰거나 계산한다면 행 단위 분할을 시도합니다. `jobs[].rows`의 `start`는 포함하고 `end`는 제외합니다. 계산 범위를 증명하기 어렵거나 사건 방출, 시간 규칙, 관계 또는 교차 참조가 있으면 순차로 실행합니다. 원시 `dispatch`의 분할 단위는 기존대로 녹음입니다.

```js
import { component, entity, game, ref } from 'everlight-engine/composition'
import { compileTrials, seeds, trials } from 'everlight-engine/trials'
import { nodeTrialPool } from 'everlight-engine/trials/node'

const source = game(entity('Port', component('stock', 7)))
const plan = compileTrials(trials(source, ref('Port', 'stock'), seeds('day', { through: 1 }, 3, 8)))
const pool = nodeTrialPool(2)
try {
  const result = await plan.schedule({ pool })
  if (!result.ok) throw Error(result.error.code)
  console.log(result.value.schedule.reason, result.value.report.length, pool.inspect())
} finally {
  await pool.close()
}
```

`nodeTrialPool`은 요청을 받을 때 필요한 만큼만 워커를 시작합니다. 같은 계획과 같은 분할은 워커별로 최근 하나를 보관해 재사용합니다. 사용 중인 슬롯에 동시에 다른 요청을 넣으면 `worker.busy`를 원인으로 보고합니다. 중단되거나 종료된 작업은 임의로 다시 실행하지 않습니다. `nodeWorkers`는 기존처럼 요청 종료 시 워커를 정리합니다.

`await plan.edit(sim, (trace, id, index) => commands, { pool })`는 실행별 결과를 선언 순서로 받아 하나의 구조 편집으로 제출합니다. 콜백은 외부 효과 없이 명령 배열만 반환해야 합니다. 모든 결과가 확인된 뒤 콜백을 호출하며, 미처리 오류가 있는 실행은 편집에 사용하지 않습니다. 시작 시점의 구조 세대 검사 한 건을 포함해 기존 편집 한도를 적용합니다. 실행 결과가 다른 수치에 의존하면 게임의 검증 규칙도 함께 선언하세요.
