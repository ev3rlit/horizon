# Execution Policy · 02 Max 통합 설계

**[03 구현과 검증 결과](implementation.ko.md) · [04 측정과 개선 결과](04/results.ko.md) · [05 최종 독립 검증](final.ko.md)**

2026-12-30 · 02 설계 · 03 구현 완료 · [01 실측](analysis.ko.md) · [배분과 재사용](resources.ko.md) · [인수·측정 계약](verification.ko.md) · [타입 대조](02/surface.mts) · [원제안](proposal.ko.md)

**컴파일된 플랜은 재사용한다. 어느 CPU에서 몇 개의 워커로 실행할지는 프로젝트 호스트가 열 때 정한다.** 표준 호스트는 별도 정책이 없어도 분리 가능한 작업을 가용 CPU에 맞춰 병렬로 시작한다. 사용자는 프로젝트·플랜·개별 실행에 같은 정책을 합성하고 알고리즘을 주입할 수 있다.

이 문서는 03의 구현 기준이다. 실제 공개 호출과 예시는 [멀티코어 사용법](../../guides/architecture/multicore.ko.md)에 정리했다. [01의 시험용 연결](01/build.mjs)은 실험 재현용으로 보존했다. 초기 제안과 다르게 정한 부분은 이 문서와 [자원 계약](resources.ko.md)이 우선한다.

## 1. 01의 관측을 설계에 반영한 부분

| 근거                                                                                                    | 채택하는 동작                                                                                                              | 남겨 둔 비교                                                    |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 마을 17개에서 9워커의 라운드 처리량은 Node 1.57배, Chrome 1.58배였다. 120라운드의 전체 시간은 길어졌다. | 기본은 CPU 자동 배분이다. 예정된 월드 ID와 예상 라운드 수를 선택적으로 받는다. 열기와 첫 공개까지의 비용을 따로 보여 준다. | 예상 수명으로 일괄 전환하는 임계값은 두지 않는다.               |
| 지형 16회에서 적응형은 워커 생성을 32회에서 10회로 줄였다.                                              | 기본 목표에 열기와 정리 비용을 포함한다. 실행 소유권은 매번 새로 발급하고 정리가 확인된 물리 워커는 재사용할 수 있다.      | 같은 고정 2워커에서 매번 종료와 재사용을 직접 비교한다.         |
| 목표에 따라 선택이 갈렸고 가중치 균형이 전체 시간을 항상 줄이지는 않았다.                               | 목표, 워커 수, 배치표를 독립된 축으로 둔다. 배치에 드는 시간과 마지막 응답까지의 시간을 함께 기록한다.                     | 처리량·p95, 순환·균형 배치를 각각 비교한다.                     |
| 4개를 먼저 차지하면 후발 작업이 직렬이 됐다. 두 개씩 나눴을 때 양쪽 환경에서 전체 시간이 짧았다.        | 함께 시작할 작업을 한 번에 제출하면 공통 예산을 먼저 나눈다. 나중에 들어오는 개별 요청은 현재 잔여량 안에서 결정한다.      | 고정 2+2, 순차 열기, 상한을 둔 순차 열기, 공동 배분을 비교한다. |

위 관측은 [환경별 한 쌍의 결과](01/arms.tsv)다. 워커 재사용과 공동 배분은 [04에서 실제 설치본으로 측정했다](04/results.ko.md). 처리량 우선 탐색에서 재사용 가능한 폭을 다시 확인하는 [추가 규칙](resources.ko.md#adaptive)을 적용했다.

<a id="api"></a>

## 2. 호출자가 고르는 범위

다음 예제에서 `towns`는 기존 월드 선언이다. `entry`는 앱이 배포한 CPU 워커 모듈의 URL이고 `terrainAdapter`는 지형 계산 등록이다. 이 등록과 월드 드라이버는 호스트와 워커에 같은 버전으로 준비한다. `owners`는 각자 독립된 소유자와 입력을 가진다.

### 프로젝트 기본값과 개별 예외

```ts
import { runtime } from 'everlight-engine'
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import * as execution from 'everlight-engine/execution'

const project = runtime.define(towns)
const plan = runtime.compile(project)
const host = execution.host(project, node.workers(entry, cpu.reuse()))

try {
  const live = await host.open(plan)
  if (!live.ok) throw live.error
  console.log(live.value.decision())
  await live.value.close()

  const local = await host.open(plan, execution.policy(cpu.serial()))
  if (!local.ok) throw local.error
  await local.value.close()
} finally {
  await host.close()
}
```

브라우저에서는 `everlight-engine/cpu/web`의 `web.workers(entry, cpu.reuse())`를 쓴다. 앱의 시작 코드에서 실행 환경을 한 번 연결한다. 워커 개수는 넘기지 않는다. 앱에서 풀을 이미 관리한다면 `node.borrow(root)` 또는 `web.borrow(root)`를 사용한다. 플랫폼별 진입점을 분리해 브라우저가 Node 전용 모듈을 가져오지 않게 한다.

- `execution.host(project, ...bindings)`는 프로젝트의 정책과 예산을 소유한다. 같은 프로젝트의 화면·백그라운드 작업에 이 호스트를 전달한다. 별도로 만든 호스트에 전역 상태가 새어 나가지 않는다. 한 물리 상한을 공유할 여러 호스트는 같은 루트를 빌린다.
- `execution.host(execution.policy(...), ...bindings)`는 월드 없이 쓰는 프로젝트다. `execution.host()`도 로컬에서 유효하다. 워커를 지원하는 표준 진입부에서 플랫폼 바인딩을 제공한다. 바인딩이 없으면 자동 실행은 `no-entry`, 강제 병렬은 오류다. 선언 데이터에서 실행 파일이나 함수를 찾아 로드하지 않는다.
- `node.workers(entry)`의 생명주기는 `cpu.fresh()`다. 상태를 초기화할 수 있는 신뢰된 앱은 `cpu.reuse()`를 선언한다. 두 경우 모두 워커 수의 기본 정책은 적응형이다. [재사용 조건](resources.ko.md#reuse)은 호스트에서만 바꿀 수 있다.

### 컴파일과 이미 만든 플랜

```ts
const interactive = cpu.compose(cpu.reserve(2), cpu.lowLatency())
const shared = cpu.compose(interactive, cpu.adaptive(), cpu.balance())
const project = runtime.define(towns, execution.policy(shared))
const plan = runtime.compile(project, execution.policy(cpu.scale(0.75)))
const replay = execution.withPolicy(plan, execution.policy(cpu.serial()))

const clock = execution.compileExecution(document, registry)
if (!clock.ok) throw clock.error
const work = execution.withPolicy(clock.value, execution.policy(cpu.parallel()))
const terrain = execution.batch(work, terrainAdapter.registration, owners)
```

`replay`는 같은 게임 플랜을 참조하는 파생 플랜이다. `terrain`의 강제 병렬은 이 플랜을 연 배치에 적용된다. 직렬로 검산할 때는 `host.open(terrain, execution.policy(cpu.serial()))`을 사용한다. 같은 입력을 여러 번 실행해도 되는지는 호출자가 결정한다. 정책 학습기가 실행을 복제하지 않는다.

- `runtime.compile(source, policy)`, `runtime.compile(source, options, policy)`와 `execution.compileExecution(document, registry, policy?)`가 정책 선언을 받는다. 기존 `CompileOptions`는 그대로다. `maxWorkers`를 비롯한 자원 필드를 컴파일 옵션에 추가하지 않는다.
- `execution.withPolicy`는 두 종류의 컴파일 플랜에 같은 타입으로 적용한다. 기존 플랜과 진행 중인 세션은 바꾸지 않는다. 원본을 상위 범위로 유지하므로 파생 플랜을 여러 개 만들어도 상위 상한이 늘지 않는다.
- `execution.batch`에는 등록 식별자와 소유자 데이터만 준다. 실제 구현은 `execution.adapters(terrainAdapter)`로 호스트에 설치한다. 기존 `ExecutionBatchSource`를 가진 호출자는 문서와 레지스트리를 한 번 컴파일하고 동일 등록·소유자 목록을 넘긴다. 새 호스트는 어댑터가 없는 일반 `ExecutionPlan`을 직접 열지 않는다. 해당 플랜의 기존 동기 `open(bindings, snapshot)`은 계속 사용할 수 있다.

### 프로젝트 전체에서 동시에 시작하기

```ts
const host = execution.host(
  project,
  node.workers(entry, cpu.reuse()),
  execution.adapters(terrainAdapter),
)
try {
  const result = await host.openTogether([
    execution.request(plan, {
      nextIds: villageIds,
      world: { driver: villageDriver },
    }),
    execution.request(terrain, {
      policy: execution.policy(cpu.adaptive()),
      workload: { key: 'terrain', units: 4096, expectedRounds: 16 },
    }),
  ])
  if (!result.ok) throw result.error
  const [villages, fields] = result.value
  console.log(villages.decision().actual, fields.decision().actual)
  await Promise.all([villages.close(), fields.close()])
} finally {
  await host.close()
}
```

두 실행을 각각 두 묶음 이상으로 분리할 수 있고 상한과 메모리가 충분하다면, 워커 자리가 4개인 빈 루트에서 첫 자동 실행에 2개씩 배정한다. 이후에는 각 작업의 학습 결과에 따라 배정한 몫 안에서 실행 위치를 고른다. `openTogether`가 조정하는 범위는 **시작 시점의 예산과 설치**다. 성공 이후에는 기존 세션 각각이 시계·티켓·확정·취소·종료를 소유한다. 중간에 한쪽이 닫혀도 다른 쪽의 배치를 바꾸지 않는다. 두 번의 개별 `open`이나 `Promise.all`을 자동으로 같은 그룹으로 간주하지 않는다.

### 새 워커 수 알고리즘을 주입하기

```ts
import { z } from 'zod'

const grainSchema = z.strictObject({ grain: z.int().positive() })
const byWork = cpu.register('studio.workload', 1, grainSchema, ({ available, units }, { grain }) =>
  Math.min(available, Math.ceil(units / grain)),
)
const distribute = cpu.algorithm('studio.workload', 1, { grain: 1024 })
const host = execution.host(project, node.workers(entry), execution.adapters(terrainAdapter), byWork)
try {
  const result = await host.open(
    execution.request(terrain, {
      policy: execution.policy(distribute, cpu.balance()),
      workload: { key: 'terrain', units: 2500 },
    }),
  )
  if (!result.ok) throw result.error
  await result.value.close()
} finally {
  await host.close()
}
```

각 예제는 독립된 호출 구간이다. 입력 단위가 2,500일 때 호스트가 배정한 몫이 4이면 3개를, 2이면 2개를 요청한다. 계산식을 교체할 때 버전을 올리고 참조를 바꾼다. 같은 플랜에 `execution.withPolicy`로 새 참조를 붙여도 된다.

등록은 호스트마다 `(역할, id, version)`으로 분리한다. 첫 사용자 함수 역할은 워커 수 결정이다. 함수와 검증기는 등록 시 고정한다. 매개변수는 등록된 엄격 스키마가 그대로 허용해야 하며 변환·기본값 주입·비동기 검증은 허용하지 않는다. 다른 언어에서도 동일한 규격을 등록할 수 있도록 식별자와 매개변수 데이터만 저장한다. 워커의 작업 어댑터 등록과 구별한다.

함수 입력은 복사·동결한 `{ available, groups, units }`와 매개변수다. 반환은 0부터 `available`까지의 안전한 정수다. 0은 로컬, 1은 한 워커로의 위임이다. 후보 산정 뒤 한 번 호출하며 예약 충돌로 실제 값이 바뀌어도 사용자 함수를 다시 실행하지 않는다. 함수는 신뢰한 앱 코드다. 장부 안에서 호출하지 않고, 실행기가 같은 호스트로 재진입하면 거절한다. 캡처한 외부 상태의 순수성이나 종료를 보장하지 않는다.

<a id="ir"></a>

## 3. 저작, 저장과 컴파일

`cpu.compose(...parts)`는 조각과 이미 합성한 목록을 순서대로 펼쳐 불변 목록을 돌려준다. 빈 목록은 항등원이다. `execution.policy(...parts)`는 같은 목록을 한 범위에 붙이는 선언이다. [정책 JSON Schema](02/policy.schema.json)는 다음과 같은 데이터를 검증한다.

```json
{
  "kind": "execution.policy",
  "version": 1,
  "rules": [
    { "op": "reserve", "count": 2 },
    { "op": "algorithm", "id": "studio.workload", "version": 1, "params": { "grain": 1024 } },
    { "op": "balance" }
  ]
}
```

1. **입력 검증.** 기존 [선언 검사](../../../packages/engine/src/declarations.ts)로 순환·접근자·실행 객체를 걸러 낸다. 허용한 키, 유한수, 안전 정수, 정책 버전과 규칙 형식을 검사한다. 정책 안의 음의 0은 저장 전에 0으로 정규화한다. 게임 입력의 수치 표현은 원래대로 유지한다. 함수, 풀, URL, 가용 CPU, 관측값과 실행 세대는 데이터에 넣지 않는다. 스키마 통과 후 같은 축의 중복과 출처를 추가 검증한다.
2. **프로젝트.** [선언 스키마](../../../packages/engine/src/declaration/schema.ts)의 `runtime` 문서에 선택적 `executionPolicy`를 추가한다. `runtime.define`의 여러 정책 조각과 중첩 프로젝트의 조각은 한 프로젝트 범위로 선언 순서대로 펼친다. 새 필드가 없으면 기존 직렬화 바이트를 보존한다. `runtime.parse`·`normalize`·`serialize`는 명시한 정책을 왕복한다. `runtime.hash`와 컴파일 직전에는 검증한 정책을 분리한 게임 데이터만 [기존 의미 해시와 링크](../../../packages/engine/src/declaration/compiler.ts)에 사용한다.
3. **플랜.** `Plan.ir`, `Plan.hash`, `runtime.core`, `ExecutionPlan.document`, 시뮬레이션 저장본과 티켓에는 자원 정책을 추가하지 않는다. 원본 플랜은 호스트 자원을 잡지 않는다. 게임 플랜의 기존 `links`와 [시계 플랜](../../../packages/engine/src/execution/plan.ts)의 비공개 연결에 검증한 그래프·레지스트리, 정책 트리, 출처와 상위 식별자를 보존한다. 파생 값을 만들 때 새 키로 기존 링크를 이어 준다. 구조가 비슷한 임의 객체를 플랜으로 채택하지 않는다.
4. **바인딩.** `execution.batch`는 새 플랜의 레지스트리를 재사용해 [현재 배치 자료](../../../packages/engine/src/execution/batch-types.ts)를 만든다. 세션의 데이터와 등록 참조를 복사한다. 실제 호스트가 열 때 어댑터, 권한, 입력, 저장본과 예산을 [기존 검사](../../../packages/engine/src/execution/batch-plan.ts)로 다시 검증한다. 필요한 링크가 없는 구 버전 플랜에는 `policy.unlinked`를 돌려준다. 원래 문서와 레지스트리가 있으면 한 번 다시 컴파일할 수 있다.
5. **저장과 동일성.** 프로젝트 정책 외의 플랜·파생 정책은 각 범위의 위 선언을 바깥쪽부터 배열로 따로 저장해 원본을 다시 컴파일한 뒤 순서대로 적용한다. `Plan.ir`만 저장하면 게임 선언만 남는다. 캐시 키에는 전체 규칙·등록 버전·실행 환경을 포함해 값으로 대조한다. 플랜 예산을 동일 해시끼리 합치지 않는다. 새 물리 계획이 기존 저장본을 읽는 경우에도 원래 복원 조건은 모두 지킨다.

### 우선순위와 예외

**엔진 → 호스트 프로젝트 → 원본 플랜 → 파생 플랜들 → 열기 요청** 순서다. 각 규칙에는 원본 경로를 남긴다. 정책을 포함한 월드 플랜은 자신이 선언한 프로젝트 정책을 갖고 다닌다. 호스트에 프로젝트를 지정하지 않았다면 그 정책을 사용한다. 둘 다 명시했다면 정규화한 프로젝트 정책이 같아야 하며 한 번만 계산한다. 다르면 `policy.projectMismatch`다. 프로젝트 정책이 없는 독립 시계 플랜은 호스트의 것을 상속한다.

| 축                          | 합성 및 기대값                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `reserve`, `scale`, `limit` | 모든 상위 제약을 순서대로 통과한다. 상한 9에서 `scale(0.5) → limit(6)`은 4, 역순은 3이다. 같은 조상을 여러 파생 플랜이 공유하면 합산한다. |
| 워커 수                     | `cpu.serial()`, `cpu.fixed(k)`, `cpu.parallel()`, `cpu.available()`, `cpu.adaptive()`, `cpu.algorithm(...)` 중 가장 가까운 한 가지다.     |
| 배치                        | `cpu.roundRobin()` 또는 `cpu.balance()` 중 가장 가까운 한 가지다.                                                                         |
| 학습 목표                   | `cpu.throughput()` 또는 `cpu.lowLatency()` 중 가장 가까운 한 가지다. 적응형만 점수에 사용한다.                                            |

하나의 범위에서 제약을 제외한 같은 축이 두 번 나오면 같은 값이어도 `policy.conflict`다. 충돌한 두 경로를 준다. 프로젝트 기본 `cpu.serial()`을 개별 병렬로 바꾸는 것은 가능하다. 프로젝트 전체에서 워커를 금지할 때는 `cpu.limit(0)`을 쓴다. **엔진 기본값**은 `execution.policy(cpu.reserve(1), cpu.adaptive(), cpu.balance(), cpu.throughput())`다. 이 중 한 자리 남김은 이번 버전의 호스트 상한에도 적용한다.

<a id="work"></a>

## 4. 작업의 의미와 실행 가능 범위

| 입력                | 독립 묶음과 순서                                                                                                                                                 | 금지하거나 유지할 경계                                                                                                                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 월드 플랜           | 인스턴스 ID 순서에서 실제 연결·`coLocate`를 무방향으로 합친 [연결 성분](../../../packages/engine/src/worlds/resident-command.ts) 하나가 한 묶음이다.             | [이식성 검사](../../../packages/engine/src/worlds/resident-session.ts)를 통과해야 한다. 외부 처리기, 실시간 예산 등 현재 옮길 수 없는 기능은 자동일 때 허용된 로컬 경로를 사용한다. |
| 독립 Execution      | [검증한 소유자](../../../packages/engine/src/execution/batch-schema.ts) 1~64개를 입력 순서대로 둔다. 같은 시계·닫힌 그래프·CPU 작업·마지막 공개 조건은 유지한다. | 임의의 함수·바인딩·미검증 그래프를 워커로 보내지 않는다. 잘못된 배치 선언은 로컬에서도 오류다.                                                                                      |
| 한 세션의 준비 분할 | 기존 명시적 `openExecutionBatch`의 `prepare`만 유지한다.                                                                                                         | 새 정책이 노드 의존성을 무시하거나 자동으로 준비를 분할하지 않는다. 소유자가 한 명이면 자동은 로컬이다.                                                                             |

`execution.request`는 열기 직전 대상·정책·작업량·복원 입력을 결합한다. 월드의 `world`에는 기존 `driver`, `limits`, `coLocate`, `onPublished`, `resume`만 받는다. 배치 복원은 요청의 `resume`으로 받는다. `pool`, `mode`, `workers`, `profile`과 새 정책은 섞지 않는다.

- `workload.key`는 호출자가 명시하는 작업 종류다. `units`는 음이 아닌 안전 정수이고 생략 시 묶음 수를 쓴다. `expectedRounds`는 양의 안전 정수이며 생략하면 미상이다. 예측값은 이력 분류와 배분에만 쓴다. 관측한 횟수를 대체하지 않는다.
- `nextIds`는 다음 분기에 함께 존재할 월드 ID의 중복 없는 목록이다. 현재 연결과 `coLocate`를 포함한 합집합에서 현재 ID가 닿는 서로 다른 성분 수와 예정 ID가 닿는 성분 수 중 큰 값을 `G`로 둔다. 미래 ID로 월드를 생성하지 않는다. 실제 연결이 다르면 같은 슬롯 제약이 우선이다. 새 그룹은 현 배치의 가장 가벼운 슬롯에 둔다. 이미 설치된 다른 슬롯끼리 연결해야 하는 명령은 기존 거절을 유지한다.
- `weights`는 실제 분리 단위별 1~2³² 정수이며 합은 안전 정수여야 한다. 배치는 [단일 배치표](resources.ko.md#map)를 쓴다. 월드에서 현재·예정 묶음이 다르면 두 목록의 합집합에서 현재 성분 순서, 이어서 새 성분의 첫 예정 순서로 한 번씩 센다. 생략하면 전부 1이다. 추정과 실제가 다르면 초과 분할을 시도하지 않고 차이를 남긴다.

## 5. 반환·종료와 이전 코드

- 선언을 만드는 동기 함수의 잘못된 인자는 기존 `EngineFault`로 보고한다. `execution.compileExecution`의 기존 `Result`는 유지한다. 새 호스트는 생성 시 등록·정책 구조를 확인하고 첫 열기까지 물리 워커를 만들지 않는다. `host.open`과 `host.openTogether`는 `Promise<Result<...>>`를 돌려준다. 성공한 값은 각각 `AsyncWorldSession` 또는 `ExecutionBatch`의 기존 메서드에 `decision()`을 더한 것이다. 같은 호출의 중복 종료는 같은 종료 작업을 기다린다.
- `session.execution()`은 저수준 경로가 실제로 선택한 값이다. `session.decision()`은 상위 정책과 [판정 근거](resources.ko.md#diagnostics)를 설명한다. `host.inspect()`는 공통 사용량에 `idle`과 `limit`을 더한다. `close()`는 정리 실패를 숨기지 않고 기존과 같이 거부된 Promise로 전달한다.
- `runtime.run`, `ExecutionPlan.open`, 기존 `runtime.runAsync`·`createAsync`·`openExecutionBatch`의 무설정 및 프로필 동작, 예측 워커, 수치 방송, 렌더링 정책은 유지한다. 기존 호출로 연 세션에 새 정책이 암묵적으로 적용되지 않는다. `parallel` 게임 연산의 의미도 같다.
- 03의 실제 이행 대상은 [마을 실험실](../../../examples/multi-world-runtime/lab/main.ts)과 독립 지형 계산 소비자다. 마을은 기존 기본 진입과 `?workers=4`를 보존하고 `?policy=auto`로 새 호스트를 선택한다. 두 설정을 동시에 주면 설정 오류를 표시한다. 다른 예제의 일괄 전환은 이번 범위에서 제외한다.

03은 [코드 경계와 구현 순서](development.ko.md#phases) 및 [검증표](verification.ko.md#acceptance)를 함께 사용한다. 02에서 검사한 타입은 [소비자 모형](02/surface.mts)이며 제품 내보내기 검증은 P4에서 수행한다.
