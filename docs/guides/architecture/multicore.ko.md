# 여러 CPU 코어로 월드와 Execution 실행하기

같은 선언을 동기 실행과 비동기 실행에 사용한다. 화면이 한 번에 진행해야 하는 월드 수, 독립적으로 확정할 수 있는 세션 수, 한 시각에 독립적인 계산이 있는지를 먼저 확인한다.

| 작업 | 진입점 | 확인할 결과 |
| --- | --- | --- |
| 한 게임에 같은 숫자를 방송 | `compileGame`, `compileWorlds` 또는 `runtime.compile`의 `optimizations.batchBroadcast` | `simulation.broadcastStats()`의 선택 경로와 제외 사유 |
| 연결된 월드 묶음을 워커에 유지 | `runtime.runAsync` 또는 `plan.createAsync` | `execution().owners`의 실제 슬롯과 세대 |
| 독립된 실행 시계 여러 개를 진행 | `createExecutionHost`의 `openExecutionBatch`, `placement: 'sessions'` | 요청 순서의 보고와 각 세션의 확정 출력 |
| 한 시각의 독립된 두 계산을 준비 | `placement: 'prepare'` | 준비가 먼저 끝난 계산도 실행기가 발행한 티켓 순으로만 확정 |

[04 실측 결과](../../features/multicore-execution/04/results.ko.md)에서 입력 크기와 워커 수에 따른 처리량, 확정 지연과 화면 제출 지연을 확인할 수 있다. 시험용 측정 설정은 제품에 등록하지 않았다.

<a id="policy"></a>

## 실행할 때 CPU 배분 정책 고르기
<!-- everlight {"key":"policy","keywords":["execution policy","adaptive scheduling","CPU budget","worker reuse","resource management"],"apiRefs":["everlight-engine/execution#host","everlight-engine/execution#request","everlight-engine/execution#policy","everlight-engine/execution#withPolicy","everlight-engine/cpu#adaptive","everlight-engine/cpu#register","everlight-engine/cpu/node#workers","everlight-engine/cpu/web#workers"]} -->

새 앱은 프로젝트당 `execution.host`를 하나 열고 같은 예산을 사용할 작업에 전달한다. 컴파일할 때는 워커 수를 고정할 필요가 없다. 기본 호스트는 가용 CPU 한 자리를 남기고 최대 16개까지 검토한다. 독립 묶음이 두 개 미만이거나 워커 진입점이 없는 환경에서는 자동 실행이 로컬을 고른다. 기존 동기 실행이나 저수준 풀을 사용하던 앱은 새 호스트를 연결할 때 정책이 적용된다.

서버와 로컬 실행의 기준 런타임은 Node.js다. [Node와 Bun의 10,000틱 비교](../../features/execution-policy/steady/results.ko.md)에서 워커 준비와 실제 처리 시간을 따로 볼 수 있다. Bun 측정값은 참고 자료로만 사용한다.

저장소 루트에 첫 파일을 `village-worker.mts`로 저장한다. Node 워커는 `.mts` 진입점에서 `tsx`를 등록하므로 엔진을 빌드하기 전에도 공개 경로로 소스를 읽는다. 등록된 사용자 코드가 세션별 상태를 전역에 남기지 않을 때만 호스트와 워커가 함께 `cpu.reuse()`를 선언한다. 생략하면 매 세션 종료 시 워커를 정리한다.

```ts
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import { residentWorker } from 'everlight-engine/worlds'

node.serveNodeCpuWorker({ resident: residentWorker() }, cpu.reuse())
```

두 번째 파일을 같은 폴더에 `main.mjs`로 저장하고 `node --import tsx main.mjs`로 실행한다. 프로젝트 기본값은 적응형이고, 플랜은 예산의 75%까지 사용한다. 첫 실행이 닫힌 뒤 같은 플랜을 직렬로 다시 연다.

```ts
import { clock, runtime, world } from 'everlight-engine'
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import * as execution from 'everlight-engine/execution'

const rules = cpu.compose(cpu.adaptive(), cpu.throughput(), cpu.balance())
const project = runtime.define(
  world.define('Village', clock.manual(1)),
  ['North', 'South', 'East', 'West'].map((id) => world.instance(id, 'Village')),
  execution.policy(rules),
)
const plan = runtime.compile(project, execution.policy(cpu.scale(0.75)))
const entry = new URL('./village-worker.mts', import.meta.url)
const host = execution.host(project, node.workers(entry, cpu.reuse()))
try {
  for (const request of [
    execution.request(plan),
    execution.request(plan, { policy: execution.policy(cpu.serial()) }),
  ]) {
    const opened = await host.open(request)
    if (!opened.ok) throw Error(opened.error.code)
    const session = opened.value
    try {
      const result = await session.dispatch({ verb: 'execute', operation: world.step(world.ref('North')) })
      if (!result.ok) throw Error(result.error.code)
      console.log(session.decision(), session.execution())
    } finally {
      await session.close()
    }
  }
} finally {
  await host.close()
}
```

- **범위.** 프로젝트, 원본 플랜, `execution.withPolicy(plan, execution.policy(cpu.serial()))`로 만든 파생 플랜, 개별 요청 순으로 적용한다. 가까운 범위가 전략·목표·배치를 각각 선택한다. `reserve`, `scale`, `limit`은 상위 제약을 모두 유지한다. 하위에서 워커를 켜지 못하게 하려면 프로젝트에 `cpu.limit(0)`을 선언한다.
- **선택.** `cpu.fixed(2)`는 정확히 두 자리, `cpu.parallel()`은 최소 두 자리가 필요하다. 부족하면 요청이 실패한다. `cpu.available()`은 가능한 병렬 폭을 쓰거나 로컬에서 실행한다. `cpu.adaptive()`는 이전 실행이 정상 종료된 뒤 다음 실행부터 관측을 반영한다. `cpu.lowLatency()`를 선택하면 라운드 지연 p95를 비교한다.
- **공동 시작.** 두 작업이 같은 예산을 쓴다면 `host.openTogether([execution.request(plan), execution.request(terrain)])`처럼 한꺼번에 연다. `terrain`은 아래의 독립 배치다. 첫 자동 실행이고 독립 묶음과 메모리가 충분하면 네 자리를 두 개씩 나눈다. 이미 열린 세션에서 자리를 빼앗지 않는다.
- **관측.** `session.decision()`에서 요청 폭 `width`, 설치 성공 수 `actual`, 계산에 참여한 슬롯 수 `activeSlots`, 선택 사유 `reason`과 대체 사유 `fallback`을 구별한다. `host.inspect()`의 `idle`은 정리를 확인하고 최대 30초 동안 대기하는 워커 수다. 호스트를 닫으면 유예 없이 종료한다. `node.borrow(root)`나 `web.borrow(root)`로 빌린 루트는 원래 소유자가 닫는다.

같은 플랜을 반복할 때는 호스트도 유지한다. 처리량 우선 탐색에서 첫 실행이 최대 폭을 모두 새로 띄웠고 더 작은 폭이 재사용으로 앞섰다면, 최대 폭을 모두 재사용할 수 있을 때 한 번 일찍 확인한다. 이때 `decision().reason`은 `'warm'`이다. 예를 들어 상한이 4이고 두 워커가 앞서면 4→0→2 다음에 4를 다시 시험할 수 있다. 0은 로컬이다. [반복 실행 비교](../../features/execution-policy/04/results.ko.md)에서는 총 시간이 줄고 라운드 p95가 늘었다. 지연 우선 정책에는 이 추가 탐색을 적용하지 않는다.

### 독립 배치와 사용자 알고리즘 연결하기

아래 함수는 작업 1,024단위마다 워커 하나를 요청한다. 함수와 매개변수 검증기는 호스트에 등록한다. 정책에는 ID·버전·매개변수만 저장한다. `available`이 4이고 작업량이 2,500이면 3개를 요청한다. 할당된 몫이 2면 2개를 요청한다.

```ts
import { z } from 'zod'
import * as cpu from 'everlight-engine/cpu'
import * as execution from 'everlight-engine/execution'

const byWork = cpu.register(
  'studio.workload', 1, z.strictObject({ grain: z.int().positive() }),
  ({ available, units }, { grain }) => Math.min(available, Math.ceil(units / grain)),
)
const distribute = execution.policy(cpu.algorithm('studio.workload', 1, { grain: 1024 }))
```

[아래 지형 예시](#execution)처럼 `source`를 만들고 `execution.compileExecution(source.document, source.registry)`의 성공 값 `clockPlan`을 얻는다. `const terrain = execution.batch(clockPlan, terrainAdapter.registration, source.sessions)`로 독립 세션을 묶는다. 여러 워커를 쓰려면 지형의 소유자도 여러 개가 필요하다.

월드와 지형을 함께 지원하는 [워커 진입 파일](#pool)을 사용한다. 호스트에는 `execution.host(project, node.workers(entry), execution.adapters(terrainAdapter), byWork)`로 같은 어댑터와 폭 결정 함수를 주입한다. 호출할 때 `execution.request(terrain, { policy: distribute, workload: { key: 'terrain', units: 2500 } })`를 넘긴다. 등록이 없거나 반환값이 허용 범위를 벗어나면 예약 전에 거절한다. 함수는 동기식이며 같은 호스트에 재진입할 수 없다.

브라우저에서는 `everlight-engine/cpu/web`의 `workers`와 `serveWebCpuWorker`를 사용한다. [마을 실험실 실행 방법](../../../examples/multi-world-runtime/lab/execution-policy.ko.md)에서 자동 배분, 명시적 4워커와 동기 실행을 비교할 수 있다.

<a id="pool"></a>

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

등록 처리기는 호스트와 워커가 같은 ID와 버전으로 설치한다. `drive`의 `targets`는 진행할 월드, `projection.targets`는 읽을 월드다. 표시 자료가 누락되면 빈 진행 목록으로 현재 화면만 재조회한다. 저장소에서 `npm run build:world-runtime` 후 `artifacts/multi-world-runtime/site`를 HTTP로 제공하고 `lab.html?workers=4`를 열면 마을 100개의 분기와 두 마을 비교를 실행할 수 있다. `lab.html?policy=auto`에서는 자동 배분을 사용한다. 매개변수가 없으면 기존 동기 경로가 유지된다.

<a id="execution"></a>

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

기존 `openExecutionBatch`의 `auto`는 측정 설정을 확인할 수 없으면 직렬로 연다. `prepare`는 명시적으로만 선택한다. 이 릴리스에는 배포용으로 승인한 Execution 측정 설정이 없다. 실제 선택과 사유는 `execution()`에서 읽을 수 있다. 지정한 워커 수만으로 속도 향상을 판단할 수 없다.
