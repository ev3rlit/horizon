# 여러 CPU 코어로 월드와 Execution 실행하기

같은 선언을 동기 실행과 비동기 실행에 사용한다. 화면이 한 번에 진행해야 하는 월드 수, 독립적으로 확정할 수 있는 세션 수, 한 시각에 독립적인 계산이 있는지를 먼저 확인한다.

| 작업 | 진입점 | 확인할 결과 |
| --- | --- | --- |
| 한 게임에 같은 숫자를 방송 | `compileGame`, `compileWorlds` 또는 `runtime.compile`의 `optimizations.batchBroadcast` | `simulation.broadcastStats()`의 선택 경로와 제외 사유 |
| 연결된 월드 묶음을 워커에 유지 | `runtime.runAsync` 또는 `plan.createAsync` | `execution().owners`의 실제 슬롯과 세대 |
| 독립된 실행 시계 여러 개를 진행 | `createExecutionHost`의 `openExecutionBatch`, `placement: 'sessions'` | 요청 순서의 보고와 각 세션의 확정 출력 |
| 한 시각의 독립된 두 계산을 준비 | `placement: 'prepare'` | 준비가 먼저 끝난 계산도 실행기가 발행한 티켓 순으로만 확정 |

[04 실측 결과](../../features/multicore-execution/04/results.ko.md)에서 입력 크기와 워커 수에 따른 처리량, 확정 지연과 화면 제출 지연을 확인할 수 있다. 시험용 측정 설정은 제품에 등록하지 않았다.

## 워커 수를 한 번만 정하기
<!-- everlight {"key":"pool","keywords":["worker threads","CPU pool","shared budget","Web Worker"],"apiRefs":["everlight-engine/cpu/node#nodeCpuPool","everlight-engine/cpu/web#webCpuPool","everlight-engine/worlds#asWorldPool"]} -->

Node 24에서 앱이 신뢰하는 워커 진입 파일을 아래처럼 작성한다. 필드를 사용한다면 별도 렌더링 패키지를 설치한다. 코어만 필요한 앱은 자체 수치 어댑터를 등록할 수 있다.

```ts
import { serveNodeCpuWorker } from 'everlight-engine/cpu/node'
import { residentWorker } from 'everlight-engine/worlds'
import { executionWorker } from 'everlight-engine/execution'
import { terrainAdapter } from '@everlight/rendering/execution'

serveNodeCpuWorker({
  resident: residentWorker(),
  execution: executionWorker([terrainAdapter]),
})
```

호스트는 `nodeCpuPool(4, new URL('./worker.js', import.meta.url))`을 한 번 호출한다. `asWorldPool(cpu, 2)`와 Execution 워커 2개를 동시에 열 수 있다. `asWorldPool(cpu)`는 루트 전체를 예약한다. 예약은 첫 세션을 열 때 발생하며 부족하면 즉시 `world.workerBusy` 또는 `execution.workerBusy`로 거절한다. 종료는 세션, 뷰, 루트 순으로 각각 `await close()`를 호출한다. 닫은 루트의 `inspect()`에서 `used`, `retiring`, `pending`, `bytes`가 모두 0인지 확인한다.

브라우저에서는 `everlight-engine/cpu/web`의 `serveWebCpuWorker`와 `webCpuPool`로 바꾸고 워커 모듈을 별도로 번들한다. Node 진입 파일과 브라우저 진입 파일은 분리한다. 공유 메모리 없이 동작한다. 기존 예측만 쓰는 앱은 `nodeWorldPool` 또는 `webWorldPool`을 계속 쓸 수 있다. 자체 진입 파일에서 예측을 지원하려면 예측 처리기도 설치해야 한다.

## 월드 명령과 표시 자료
<!-- everlight {"key":"worlds","keywords":["resident worlds","parallel simulation","batch broadcast","checkpoint"],"apiRefs":["everlight-engine/worlds#registerWorldDriver","everlight-engine/worlds#residentWorker","everlight-engine/composition#Simulation.broadcastStats@instance"]} -->

```ts
import { clock, component, entity, parallel, runtime, world } from 'everlight-engine'
import { nodeWorldPool } from 'everlight-engine/worlds/node'

const meter = world.define('Meter', clock.manual(1), entity.define('Gauge', component('value', 0)))
const project = runtime.define(meter, world.instance('A', meter.id), world.instance('B', meter.id))
const plan = runtime.compile(project, { optimizations: { batchBroadcast: true } })
const pool = nodeWorldPool(2)
try {
  const session = await runtime.runAsync(plan, { mode: 'parallel', pool })
  try {
    const operation = parallel(world.step(world.ref('A')), world.step(world.ref('B')))
    const result = await session.dispatch({ verb: 'execute', operation })
    if (!result.ok) throw Error(JSON.stringify(result.error))
    console.log(session.execution(), await session.checkpoint())
  } finally {
    await session.close()
  }
} finally {
  await pool.close()
}
```

저수준 호출은 `await plan.createAsync(options)`로 빈 호스트를 열고 `instantiate`, `start`, `advance` 등을 각각 기다린다. 연결할 ID는 `coLocate: [['A','B']]`로 같은 슬롯에 배치한다. 핸들은 해당 세션이 반환한 객체를 사용한다. 새로 연 세션에서는 `list()` 또는 `execution().owners`로 다시 얻는다. 저장본은 같은 선언·설정으로 열 때 `resume`에 전달한다. 워커의 복구와 외부 효과의 영속 저장은 보장 범위가 다르다.

방송 최적화의 기본값은 `false`다. 32~8,192행의 독립적인 덧셈과 단순 파생값에 적용한다. 대상 지정, 관측과 추적, 행 간 의존 등이 있으면 원래 실행 순서를 따른다. 수치 오류가 발생하면 임시 결과를 버리고 원래 경로에서 실패한 행과 이미 확정한 변경을 확인한다.

등록 처리기는 호스트와 워커가 같은 ID와 버전으로 설치한다. `drive`의 `targets`는 진행할 월드, `projection.targets`는 읽을 월드다. 표시 자료가 누락되면 빈 진행 목록으로 현재 화면만 재조회한다. 저장소에서 `npm run build:world-runtime` 후 `artifacts/multi-world-runtime/site`를 HTTP로 제공하고 `lab.html?workers=4`를 열면 마을 100개의 분기와 두 마을 비교를 실행할 수 있다. 매개변수가 없으면 기존 동기 경로가 유지된다.

## 월드 없이 두 필드 계산하기
<!-- everlight {"key":"execution","keywords":["Execution batch","parallel preparation","procedural fields","CPU adapter"],"apiRefs":["everlight-engine/execution#createExecutionHost","everlight-engine/execution#executionWorker","@everlight/rendering/execution#terrainExecution"]} -->

```ts
import { createExecutionHost } from 'everlight-engine/execution'
import { nodeCpuPool } from 'everlight-engine/cpu/node'
import { terrainAdapter, terrainExecution } from '@everlight/rendering/execution'

const scope = { id: 'ridge', generation: 1 }
const source = terrainExecution([{ scope, config: { id: 1, n: 64 } }])
const host = createExecutionHost([terrainAdapter])
if (!host.ok) throw Error(host.error.code)
const pool = nodeCpuPool(2, new URL('./worker.js', import.meta.url))
try {
  const opened = await host.value.openExecutionBatch(source, {
    mode: 'parallel', placement: 'prepare', workers: 2, pool,
  })
  if (!opened.ok) throw Error(opened.error.code)
  const batch = opened.value
  try {
    const report = await batch.advance([
      { scope, clock: 'author', through: 1_000_000, seq: 1, cuts: {}, inputs: [] },
    ])
    if (!report.ok) throw Error(report.error.code)
    console.log(report.value.rows[0].outputs)
  } finally {
    await batch.close()
  }
} finally {
  await pool.close()
}
```

`advance`가 성공해도 각 행의 `report.notices`를 확인한다. 재시도 가능한 실패는 같은 입력과 순번으로 해당 행만 다시 보낸다. 전송 장애로 배치가 `faulted`가 되면 닫고 마지막 정상 저장본과 더 높은 세대로 다시 연다. 동시에 두 번 호출하면 `execution.busy`다.

`auto`는 측정 설정을 확인할 수 없으면 직렬로 연다. `prepare`는 명시적으로만 선택한다. 이 릴리스에는 배포용으로 승인한 Execution 측정 설정이 없다. 실제 선택과 사유는 `execution()`에서 읽을 수 있다. 지정한 워커 수만으로 속도 향상을 판단할 수 없다.
