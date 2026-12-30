# Execution Policy · 실행 정책과 CPU 자원 관리 제안서

**[02 통합 설계](contract.ko.md) · [03 구현과 검증 결과](implementation.ko.md) · [04 측정과 개선 결과](04/results.ko.md) · [05 최종 독립 검증](final.ko.md)**

2026-12-30 · [01 실제 워커 비교 완료](analysis.ko.md) · [실험 설계서](experiments.ko.md) · [참조 모델](reference/model.mjs) · [현재 멀티코어 사용법](../../guides/architecture/multicore.ko.md) · [선행 검증](../multicore-execution/final.ko.md)

**하나의 플랜을 여러 기기에서 그대로 열고, 실행할 때 각 기기에 맞는 CPU 배분 방법을 고른다.** 표준 호스트는 별도 설정이 없어도 병렬 실행을 먼저 검토한다. 사용자는 프로젝트 전체의 기본 정책을 바꾸거나, 특정 플랜에 예산을 두거나, 한 Execution만 직렬로 실행할 수 있다. 서로 다른 알고리즘을 시험할 때 게임 선언과 컴파일러를 그대로 쓴다.

이 문서는 01 탐색의 출발점이다. 03 구현에는 [통합 설계](contract.ko.md), [자원 계약](resources.ko.md)과 [인수표](verification.ko.md#acceptance)를 적용한다. 현재 배포된 호출과 구별하기 위해 새 예시에는 **제안 API**라고 표시한다. [참조 모델 시험](reference/model.test.mjs)은 정책 계산만 재현한다. 01 당시의 제안 예시를 보존했다. 실제 적용 범위는 [03 결과](implementation.ko.md)를 따른다.

## 1. 사용자가 쓰는 코드

### 기본값과 두 가지 예외

**제안 API.** `towns`는 이미 작성한 월드 선언들, `terrain`은 등록된 계산 어댑터와 독립 세션이 있는 Execution 배치 입력이다. `entry`는 앱의 CPU 워커 모듈 URL이다. 표준 실행기는 프로젝트 호스트 하나를 열어 공유한다.

```ts
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import * as execution from 'everlight-engine/execution'
import { runtime } from 'everlight-engine'

const project = runtime.define(towns)
const plan = runtime.compile(project)
const host = execution.host(project, node.workers(entry), execution.adapters(terrainAdapter))

try {
  const simulation = await host.open(plan)
  const preview = await host.open(terrain, execution.policy(cpu.serial()))
  // 각 Result에서 실제 실행 위치와 선택 이유를 확인한다.
} finally {
  await host.close()
}
```

설정이 없는 `simulation`은 가용 CPU와 독립적으로 실행할 수 있는 월드 묶음을 보고 시작한다. `preview`는 같은 프로젝트에서 워커 없이 실행한다. 병렬 실행을 요구하되 워커 수는 엔진에 맡기려면 해당 호출에 `execution.policy(cpu.parallel())`을 준다. 정확히 두 워커가 필요한 경우에는 `execution.policy(cpu.fixed(2))`를 쓴다. 두 자리가 없을 때는 해당 호출이 실패한다. 다른 작업이 잡은 자리를 빼앗지 않는다.

### 프로젝트, 컴파일할 플랜, 이미 만든 플랜

**제안 API.** 같은 정책 값을 선언의 일부로 전달하고 합성한 결과도 다시 쓴다.

```ts
const interactive = cpu.compose(cpu.reserve(2), cpu.lowLatency())
const shared = cpu.compose(interactive, cpu.adaptive(), cpu.balance())

const project = runtime.define(towns, execution.policy(shared))
const plan = runtime.compile(project, execution.policy(cpu.scale(0.75)))
const replay = execution.withPolicy(plan, execution.policy(cpu.serial()))

// 이미 컴파일한 plan과 여기에서 파생한 replay는 별도로 열 수 있다.
const host = execution.host(project, node.workers(entry))
try {
  const live = await host.open(plan)
  const check = await host.open(replay)
} finally {
  await host.close()
}
```

`execution.withPolicy`는 기존 플랜과 출처를 참조하는 새 값을 돌려준다. 원본 플랜과 이미 실행 중인 세션은 그대로다. 컴파일 인자에는 `maxWorkers` 같은 필드를 추가하지 않는다. 기존 컴파일 옵션과 함께 쓸 때는 정책 선언을 별도 인자로 식별한다. 각 정책의 수치 인자는 그 정책의 의미에만 속한다.

**제안 API · 월드와 독립된 Execution.** `clockPlan`은 [현재 컴파일 함수](../../../packages/engine/src/execution/plan.ts)가 성공했을 때 얻는 `ExecutionPlan`이다. 같은 플랜에 등록된 어댑터와 독립 소유자 목록을 결합한다. 첫 호출은 플랜의 병렬 요구를 상속하고 두 번째 호출만 로컬에서 검산한다.

```ts
const calculate = execution.withPolicy(clockPlan, execution.policy(cpu.parallel()))
const job = execution.batch(calculate, terrainAdapter.registration, owners)
const host = execution.host(project, node.workers(entry), execution.adapters(terrainAdapter))
try {
  const simulation = await host.open(job)
  const audit = await host.open(job, execution.policy(cpu.serial()))
} finally {
  await host.close()
}
```

현재 플랜은 문서와 동기 열기만 공개한다. 제안하는 컴파일러는 검증한 레지스트리를 내부에 보존한다. `execution.batch`는 이 레지스트리와 어댑터의 등록 정보가 일치하는지 확인하고 [기존 배치 입력](../../../packages/engine/src/execution/batch-types.ts)으로 변환한다. 필요한 정보가 없는 이전 플랜은 문서와 원래 레지스트리로 한 번 다시 컴파일한다. 실제 바인딩은 호스트가 관리한다. 같은 논리 입력을 두 번 열 때는 소유권과 실행 상태를 분리한다. 게임이 외부 자원에 쓰는 경우에는 충돌 검사를 먼저 통과해야 한다.

### 사용자 함수 주입

**제안 API.** 스튜디오에서 작업 1,024단위당 워커 하나를 요청하는 알고리즘을 만든다고 하자. `grainSchema`는 양의 정수 `grain`만 허용하는 데이터 스키마다. 입력의 `units`는 어댑터가 선언한 작업량 단위다.

```ts
const byWork = cpu.register('studio.workload', 1, grainSchema, ({ available, units }, { grain }) =>
  Math.min(available, Math.ceil(units / grain)),
)

const distribute = cpu.algorithm('studio.workload', 1, { grain: 1024 })
const policy = cpu.compose(cpu.reserve(2), distribute, cpu.balance())
const host = execution.host(project, node.workers(entry), execution.adapters(terrainAdapter), byWork)
try {
  const batch = await host.open(
    execution.request(terrain, {
      policy: execution.policy(policy),
      workload: { key: 'terrain', units: 2500 },
    }),
  )
} finally {
  await host.close()
}
```

배정 가능한 자리가 4개이고 `units=2500`이면 3개를 요청한다. 같은 정책을 여유가 2개인 환경에서 평가하면 2개를 요청한다. 다른 알고리즘으로 바꿀 때는 등록 항목과 선언 참조만 바꾼다. 새 컴파일 옵션이나 엔진 전용 분기를 만들 필요가 없다.

[정책 문서](contract.ko.md#ir)의 `rules`에 저장하는 순서는 아래와 같다. TypeScript, JSON, YAML에서 같은 배열과 매개변수 스키마로 수렴한다.

```json
[
  { "op": "reserve", "count": 2 },
  { "op": "algorithm", "id": "studio.workload", "version": 1, "params": { "grain": 1024 } },
  { "op": "balance" }
]
```

## 2. 현재 동작에서 이어갈 부분

| 확인한 원자료                                                                                                                                                                                  | 현재 동작                                                                                                                                                         | 이번에 제안하는 범위                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [월드 컴파일](../../../packages/engine/src/declaration/compiler.ts) · [동기 세션](../../../packages/engine/src/declaration/state.ts)                                                           | 프로젝트를 정규화하고 의존성·해시가 있는 플랜을 만든다. `runtime.run`은 즉시 동기 세션을 반환한다.                                                                | 실행 정책을 별도 데이터로 연결한다. 기존 동기 반환형과 게임 의미 해시는 유지한다.                             |
| [월드 호스트](../../../packages/engine/src/worlds/resident-session.ts) · [마을 실험실](../../../examples/multi-world-runtime/lab/main.ts)                                                      | `runAsync`에서 풀이나 일치하는 측정 설정이 없으면 자동 선택은 직렬이다. 마을은 `?workers=4`로 명시적 경로를 연다.                                                 | 표준 호스트가 풀과 월드 뷰를 준비한다. 실험실은 기존 동기 경로를 대조군으로 남기고 자동 경로를 추가 검증한다. |
| [Execution 플랜](../../../packages/engine/src/execution/plan.ts) · [배치 검증](../../../packages/engine/src/execution/batch-plan.ts) · [선택](../../../packages/engine/src/execution/batch.ts) | 일반 플랜은 호스트 자원 없이 컴파일된다. 병렬 배치는 등록된 CPU 어댑터와 닫힌 단일 시계 그래프 등 별도 조건이 있다. 현재 공개 호스트에는 자동 승인 프로필이 없다. | 조건을 만족하는 독립 세션을 자동 후보에 넣는다. 한 세션의 `prepare`는 계속 명시적으로만 허용한다.             |
| [공통 장부](../../../packages/engine/src/cpu/internal.ts) · [월드 뷰](../../../packages/engine/src/worlds/view.ts)                                                                             | 루트가 정해진 수의 자리를 한 번에 예약한다. 반납 중인 자리는 아직 쓸 수 없다.                                                                                     | 기존 장부 앞에서 정책을 평가하고 뷰 크기와 요청 폭을 정한다. 물리 자원을 승인하는 주체는 루트 하나다.         |
| [실행 스케줄러](../../../packages/engine/src/worlds/execution-scheduler.ts) · [시각과 복원](../execution/v2/README.md)                                                                         | 실행기가 시각, 적격성, 순서와 확정 범위를 정한다.                                                                                                                 | 정책은 계산 위치와 자원 배분만 결정한다. 시뮬레이션 시간, 티켓 순서, 효과의 공개 순서는 유지한다.             |

[이전 05 원자료](../multicore-execution/05/independent/ratios.tsv)에서 같은 Chrome 마을 17개·3워커의 처리량은 직렬의 **1.307배**였고 라운드 p95도 **1.221배**로 길어졌다. 32×32 네 세션에서는 4워커 처리량이 **2.648배**, 1워커는 **0.930배**였다. 한 입력에서도 처리량과 지연이 다른 결론을 줄 수 있다. 따라서 **목표**, **워커 수**, **배치 방법**을 따로 선언한다. 이 값들은 새 정책의 성능 예측치가 아니다.

<a id="contract"></a>

## 3. 합성·상속·컴파일 계약

**엔진 기본 → 프로젝트 → 플랜 → 개별 Execution** 순서로 합성한다. Execution 한 개의 최소 적용 단위는 독립적으로 열고 닫을 수 있는 실행이다. 월드 호스트를 거치지 않는 `execution.host()`도 엔진 기본값으로 같은 규칙을 쓴다.

| 축           | 초기 어휘                                                                                                   | 합성 규칙                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 자원 제약    | `cpu.reserve(n)`, `cpu.scale(f)`, `cpu.limit(n)`                                                            | 바깥부터 안쪽으로 선언 순서대로 모두 적용한다. 자식은 부모보다 많이 사용할 수 없다. |
| 워커 수 결정 | `cpu.serial()`, `cpu.fixed(k)`, `cpu.parallel()`, `cpu.available()`, `cpu.adaptive()`, `cpu.algorithm(...)` | 가장 가까운 범위의 전략 하나를 쓴다. 생략하면 상속한다.                             |
| 묶음 배치    | `cpu.roundRobin()`, `cpu.balance()`                                                                         | 실행 가능한 묶음과 워커 수가 정해진 뒤 한 가지를 적용한다.                          |
| 최적화 목표  | `cpu.throughput()`, `cpu.lowLatency()`                                                                      | 적응형이 비교할 비용을 고른다. 목표가 다르면 이력을 섞지 않는다.                    |

- `cpu.compose`는 순서가 있는 정책 조각을 펼친다. 빈 합성은 항등원이다. 같은 범위에 워커 수 결정 전략이 두 번 나오면 양쪽 출처를 표시하고 선언을 거절한다. 같은 규칙을 배치와 목표에도 적용한다. 중첩은 새 범위를 만들지 않는다.
- `cpu.serial()`은 그 범위의 기본 실행 방식이다. 예외를 허용하지 않을 상위 제약은 `cpu.limit(0)`으로 표현한다. 자식의 `cpu.fixed(2)`는 이 제약과 충돌하면 거절된다. `cpu.scale(0.5)` 뒤 `cpu.limit(6)`과 그 역순은 상한 9에서 각각 4와 3이다.
- 동일 플랜을 두 번 열어도 플랜 예산은 합산한다. `withPolicy`로 파생한 플랜은 부모 예산 안에서 새 제약을 추가한다. 같은 내용의 독립 프로젝트를 해시만 보고 합치지 않는다. 호스트가 부여한 범위 식별자로 사용량을 추적한다.
- 개별 정책을 묶인 실행 내부의 노드에 지정해 확정 경계를 깨뜨리지 않는다. 한 묶음에 서로 다른 강제 요구가 들어오면 해당 경로를 거절한다. 노드별 분리가 필요하면 먼저 독립된 실행과 그 입출력 의존성을 선언한다.

**컴파일할 때** 정책 스키마, 형식, 범위, 출처 경로와 정적 충돌을 확인한다. 플랜에는 정규화한 정책 IR, 분리 가능한 경계, 요구하는 어댑터 및 알고리즘 참조를 둔다. 정책만 교체해도 원래 게임 정의와 논리적 저장본의 정체성을 보존한다. 물리 계획 캐시는 정책·알고리즘 버전·환경을 포함해 분리하며 해시만으로 동일성을 판정하지 않는다.

**호스트를 열 때** 신뢰하는 구현을 `(역할, id, version)`으로 연결하고 매개변수 스키마를 대조한다. 폭 결정 함수의 계약은 `(읽기 전용 사실, 매개변수) → 정수`다. 첫 사용자 확장점은 워커 수 결정이다. 배치 함수는 별도 반환형인 `묶음 ID → 슬롯`을 검증해야 하므로 정수 함수로 대체할 수 없다. 기본 제공 함수도 같은 등록·검증 경로를 거치며 구성을 펼칠 수 있다.

**평가할 때** 함수는 명시한 사실만 읽는다. 첫 외부 함수에는 `available`(현재 허용 폭), `groups`(독립 묶음 수), `units`(작업량, 미지정 시 묶음 수)를 제공한다. 구현·클로저·워커 URL·풀·장치 수치를 선언에 저장하지 않는다. 워커로 정책 함수를 보내지 않는다. 누락·중복 등록, 다른 버전, 예외, Promise, 음수·소수·범위 초과 반환은 예약 전에 경로와 함께 거절한다. 사용자 함수는 신뢰하는 호스트 코드다. 순수성은 허용 입력을 제한하고 동일 입력 재생으로 검사하며 임의 코드의 순수성이나 종료를 보장하지 않는다.

<a id="resources"></a>

## 4. 한 장부에서 자리를 나누는 방법

표준 호스트의 엔진 기본 선언은 아래와 같다. 기본값은 사용자가 같은 함수로 다시 만들 수 있다.

```ts
const defaults = cpu.compose(cpu.reserve(1), cpu.adaptive(), cpu.balance(), cpu.throughput())
```

1. **가용량을 읽는다.** Node는 [`os.availableParallelism()`](https://nodejs.org/api/os.html#osavailableparallelism), 브라우저는 [`navigator.hardwareConcurrency`](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/hardwareConcurrency)를 호스트 입력 `L`로 사용한다. 두 값은 실행 환경이 제공하는 추정치다. 브라우저가 낮춰 보고할 수 있다. 미지원·잘못된 값에는 `L=0`을 적용하고 원인을 남긴다.
2. **호스트 상한을 정한다.** `H = min(16, 호스트 허용량, max(0, L−1))`이다. 16은 [현재 루트 상한](../../../packages/engine/src/cpu/internal.ts)이다. `H=0`이면 풀을 만들지 않는다. `reserve(n)`은 해당 범위 상한을 `max(0,L−n)` 이하로 좁힌다. 상위에서 이미 남긴 수를 다시 빼지 않는다. `scale(f)`는 현재 상한에 0~1 사이의 유한한 비율을 곱해 내림하고 `limit(n)`은 그 값과 n 중 작은 쪽을 택한다.
3. **서로 분리할 수 있는 단위를 센다.** 월드는 연결·동일 배치 요구를 합친 연결 성분, 독립 Execution은 검증을 마친 소유 세션이 한 묶음이다. 명시적 준비 분할에서는 선행 읽기와 외부 효과가 없는 두 계산만 후보로 삼는다. 묶음 수 `G`를 엔티티 수나 행 수로 대신하지 않는다.
4. **예약 가능량을 계산한다.** 각 범위의 `잔여 = max(0, 상한−점유−반납 중)`이다. `pending`은 점유와 겹치므로 다시 차감하지 않는다. 정상 최대 폭 `C`는 모든 상한·G·빈 장부에서 바이트 예산에 맞는 폭의 최솟값이다. 현재 가능 폭 `F`는 C·모든 잔여·현재 바이트 여유에 맞는 폭의 최솟값이다. 상위와 하위에서 같은 예약을 합산하지 않는다. 메모리 비용은 폭마다 계산한다. 첫 버전은 1부터 연속으로 안전한 폭까지만 제시한다. 예를 들어 3개만 불가능하고 4개가 가능해도 F는 2로 제한하고 제외 사유를 남긴다.
5. **예약하고 설치한다.** 같은 호스트의 월드와 배치는 하나의 [CPU 루트](../multicore-execution/cpu.ko.md)를 쓴다. 표준 실행기가 등록된 진입점으로 지연 생성하거나 외부에서 빌린다. 루트와 범위별 슬롯·바이트의 확인과 차감을 한 번에 처리한다. 결정은 권한이 아니다. 경쟁으로 예약이 실패하면 자동 경로는 최신 장부로 한 번만 재결정하고 여전히 자리가 없으면 로컬로 실행한다. 명시한 고정 요구는 거절한다.

**예시.** CPU 추정치 10에서 호스트 상한은 9다. 프로젝트에서 `reserve(2)`를 적용하고 플랜에 `scale(0.75)`를 붙이면 상한은 6이다. 루트가 3개를 사용하고 1개를 반납 중이며 그중 이 플랜이 2개를 사용 중이다. 여덟 독립 묶음과 충분한 메모리가 있다면 `C=6`, `F=min(9−3−1,6−2)=4`다. 이때 자동 정책은 4개를 허용한다. 같은 플랜의 `fixed(5)` 요청은 현재 거절된다.

**수명과 한계.** [Node](../../../packages/engine/src/cpu/node.ts)는 256 MiB, [웹](../../../packages/engine/src/cpu/web.ts)은 128 MiB의 기존 관리 바이트 상한과 [메시지별 한도](../multicore-execution/cpu.ko.md#wire)를 지킨다. 예상치가 실제 전송의 재검사를 면제하지 않는다. 루트 사용량은 프로세스 전체 메모리와 별도다. 세션 종료는 자기 예약만 반납한다. 호스트 종료는 자신이 생성한 루트만 닫는다. 별도 앱·탭·다른 프로세스의 자체 풀을 통제하지 않는다.

<a id="algorithms"></a>

## 5. 첫 버전에서 함께 비교할 알고리즘

| 정책                 | 결정 규칙                                                          | 쓰임                                                              |
| -------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `cpu.serial()`       | 0개, 호스트에서 실행                                               | 동기 의미 대조와 작은 작업                                        |
| `cpu.fixed(k)`       | 정확히 k개, 부족하면 거절                                          | 재현과 특정 작업의 고정 배분. `fixed(1)`은 워커 한 개에 위임한다. |
| `cpu.parallel()`     | F가 2 이상이면 F개, 아니면 거절                                    | 병렬 실행이 필요한 작업                                           |
| `cpu.available()`    | F가 2 이상이면 F개, 아니면 0개                                     | 피드백 없이 가용량만 따르는 대조군                                |
| `cpu.algorithm(...)` | 등록 함수가 0~F의 정수 선택                                        | 작업량 비례 정책 등 외부 확장                                     |
| **`cpu.adaptive()`** | 최초에는 가용량을 활용하고 이후 같은 작업에서 관측한 비용으로 조절 | 새 표준 호스트 기본 후보                                          |

가용 CPU가 2개면 기본 상한은 1이다. 이때 자동 선택은 로컬이고 화면 처리와 분리할 목적의 `fixed(1)`은 가능하다. `serial`은 이 실행이 CPU 워커를 빌리지 않는다는 보장이다.

### 적응형이 학습하는 시점

여기서 한 번의 관측은 **사용자가 실제로 연 세션 하나의 수명**이다. 같은 입력을 자동으로 두 번 실행하지 않는다. 반복해서 여는 배치에서는 다음 열기에 학습 결과를 적용한다. 한 번 열어 오래 유지하는 월드는 첫 배치를 유지한다. 저장을 호출해도 실행 중인 소유권이 저절로 바뀌지 않는다.

1. **이력을 분리한다.** 호스트·기기 단서, 빌드, 프로젝트와 플랜, 정책 버전·목표, 어댑터 버전, 작업 종류·규모와 예상 수명 구간, 배치 방식, 정상 최대 폭 C를 키로 쓴다. 후보별 점수는 같은 키 안에서 비교한다. 세션 세대나 순간의 여유 F로 키를 매번 바꾸지 않는다. 이력은 호스트가 소유하고 종료 시 버린다. 키당 적응 갱신 권한은 한 번에 열린 한 세션에만 주고 뒤따른 동시 세션은 읽기만 한다.
2. **처음부터 병렬 후보를 쓴다.** `F<2`면 로컬, `2≤F<C`면 F개를 쓰되 두 경우 모두 학습을 보류한다. 여유가 있으면 `C → 0 → C보다 작은 2의 거듭제곱(2부터 오름차순)`을 중복 없이 한 번씩 시도한다. 각 시도는 다음 자연스러운 열기를 기다린다. C=4면 4·0·2 순서다. 16 이하에서 최대 다섯 개 후보가 생긴다.
3. **목표에 따라 비용 x를 구한다.** 처리량 목표는 동일 작업의 설치·실행·저장·정리 시간을 합쳐 성공 라운드 수로 나눈다. 호출자 유휴 시간은 뺀다. 지연 목표는 요청부터 공개까지의 라운드 p95를 사용한다. 설치·첫 응답 시간도 별도로 보인다. 반올림한 양의 정수 µs를 쓰며, 시간 분해능이 부족한 관측은 원자료에 표시하고 점수는 유지한다.
4. **한 번의 느린 응답으로 전환하지 않는다.** 첫 점수는 x, 이후 `floor((3×이전 점수+x+2)/4)`다. 초기 탐색 뒤 최소 점수를 고르고 동률이면 적은 워커 수를 택한다. 이후 같은 대안의 점수가 현 선택보다 두 번 연속 낮을 때만 기본 선택을 바꾼다. 동률이면 유지한다. 선택이 바뀌면 연속 횟수를 지운다.
5. **환경 변화도 다시 확인한다.** 기본 선택을 여덟 번 유효하게 유지한 뒤 한 번은 가장 오래 확인하지 않은 다른 후보를 고른다. 마지막 관측 순번이 같으면 작은 폭이 먼저다. 탐색 후 유지 횟수는 0부터 센다. 실패·취소·다른 작업과의 경합·예산 축소·복원·불완전한 정리는 비용 학습에서 제외하되 원인과 실제 비용을 보고한다.

[참조 모델](reference/model.mjs)의 합성 입력 예시는 `C=4`, 차례대로 비용 `100, 200, 130, 260, 260`이다. 선택 폭은 `4, 0, 2, 4, 4`다. 4워커의 점수가 100→140→170으로 올라간 동안 2워커 점수는 130이다. 두 번째 역전 확인 후 다음 열기에서 2개를 고른다. **모의 비용**이며 계수 1/4, 두 번, 여덟 번은 실험할 초기값이다.

### 배치 방법도 독립적으로 바꾼다

- `cpu.roundRobin()`은 원래 순번 `i`를 `i % 폭`에 놓는다. 현재 [Execution 분배](../../../packages/engine/src/execution/batch-remote.ts)와 비교할 수 있다.
- `cpu.balance()`는 분리할 수 없는 묶음마다 같은 단위의 양의 가중치를 받는다. 가장 무거운 묶음부터 누적 무게가 작은 슬롯에 놓는다. 동률은 원래 묶음 순번, 낮은 슬롯 번호 순이다. 추정치가 없으면 전부 1이다. 가중치 `[9,1,7,1,5,1]`을 두 자리에 놓을 때 순환 배치는 21·3, 균형 배치는 12·12다. 가중치의 합이 같은 것과 실측 시간이 같은 것은 별도로 확인한다.

[월드의 배치](../../../packages/engine/src/worlds/resident-command.ts)와 Execution의 실제 발송·회신·저장·복구가 **한 배치표**를 공유해야 한다. 발송 때만 바꾸고 수신 때 원래 나머지 연산을 쓰면 잘못된 소유자에게 결과를 돌려주게 된다. 슬롯을 바꿔도 원래 입력 순서로 결과를 공개한다.

초기에는 이 두 배치 방법과 적응형·가용량·고정·작업량 비례 배분을 비교한다. `cpu.select`의 조건식은 실제 분기 요구가 생기면 공통 조건·비교 선언과 연결한다. 작업 훔치기는 이동 가능한 미시작 작업, 우선순위는 대기와 기아 방지 규칙, 프레임 예산은 마감 시각과 초과 처리 계약이 필요하다. 이 세 가지는 후속 실험으로 둔다.

<a id="compatibility"></a>

## 6. 기존 실행과의 연결 및 검증 경계

- **이행.** 새 표준 호스트가 프로젝트 기본 정책을 적용한다. `runtime.run`과 기존 `ExecutionPlan.open`은 계속 동기다. 기존 저수준 `runAsync`, `createAsync`, `openExecutionBatch`의 `auto`·프로필·명시적 옵션도 보존한다. 새 정책으로 만든 호스트가 사전 검증한 결정을 기존 명시적 경로에 전달한다. 같은 호출에서 예전 배치 옵션과 새 정책을 둘 다 주면 거절한다. 새 호스트 사용을 선택한 예제부터 진입부를 바꾼다.
- **실행 범위.** `host.open`은 월드 플랜 또는 등록한 독립 CPU 배치를 받는다. 일반 Execution 플랜에 정책을 붙여도 어댑터·입출력·의존성 검사가 생략되지 않는다. 원래 직렬로 유효한 실행만 직렬 대체할 수 있다. 잘못된 선언은 오류다. 기존 수치 방송의 일괄 처리, [렌더링의 동명 실행 정책](../../../packages/rendering/src/ir/types.ts#L556), GPU 경로와 물리적인 CPU 배치는 구분한다.
- **실행 전 실패.** 미지원 환경, 진입점 부재, 경합, 설치 실패에서는 부분 설치를 전부 정리한 뒤 자동 선택인 `cpu.available()`과 `cpu.adaptive()`만 직렬로 대체할 수 있다. 잘못된 정책 선택·등록 오류·확인되지 않은 회수는 실패로 남긴다. 고정 배분과 강제 병렬, 사용자 함수가 정한 폭은 임의로 축소하지 않는다.
- **실행 후 실패.** 계산을 발송한 뒤 자동으로 같은 게임 명령을 다시 보내지 않는다. 월드는 [확정 이력과 복구 기록](../multicore-execution/resident.ko.md), Execution은 [실제 티켓과 재시도 범위](../multicore-execution/execution-contract.ko.md)를 따른다. 재개는 기존 검증을 통과한 저장 경계에서만 허용한다. 원래 배치가 필요하면 보존한다. 폭 변경을 지원하는 경로에서만 새로 묶고, 복원 실패로 새 게임을 시작하지 않는다.
- **관측.** 기존 `execution()`의 결과와 연결해 정책 출처 경로, 목표, L·G·C·F, 후보와 점수, 요청·허가 폭, 실제 배치, 직렬 대체 사유, 마지막 공개 번호를 보여 준다. 예를 들어 `maximum=6, available=4, width=4, reason=contended`는 정상 상한 6개 중 지금 4개를 사용했고 학습에 넣지 않았다는 뜻이다. 논리적 결과 재생과 물리 정책 재생을 구분한다. 후자는 당시의 가용량·결정 순번·관측 비용까지 입력으로 보존한다.

## 7. 개발 순서와 완료 근거

[피처 단위 개발 모드](../../../rules/development-mode/README.md)를 따른다. [01 실험 결과](analysis.ko.md)를 근거로 [02에서 채택할 알고리즘과 공개 표면](contract.ko.md)을 정했다. [03 통합 구현](implementation.ko.md)과 [04 측정 및 개선](04/results.ko.md)을 마쳤다. 다음 단계는 [05 독립 검증](development.ko.md#final)이다.

| 단계          | 선행 조건과 산출물                                                           | 확인할 결과                                                                                  |
| ------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 01 Ultra      | 현행 두 호스트, 기존 예제, 참조 모델과 실제 워커 실험을 연결                 | 프로필이 없는 기본 동작, 가능한 분할과 불가능한 반례, 시작·전송·종료 비용을 두 환경에서 제시 |
| 02 Max        | 01 자료로 후보 비교, 스키마·기본값·오류와 이행 계약 확정                     | 아래 P0~P4의 모든 기대값과 회귀 입력, 별도 검증 입력의 생성 절차를 고정                      |
| 03 Ultra      | 한 번의 통합 구현에서 P0→P4를 차례로 구현하고 시험                           | 각 페이즈의 실패를 고친 뒤 다음으로 진행하고 실제 두 호스트와 외부 소비자까지 연결           |
| 04 Persistent | [고정 비교 및 중단 조건](experiments.ko.md#limits)에 따라 측정과 필요한 개선 | 성능 분포, 정합성, 종료 잔액과 기본값 선택 이유를 남김                                       |
| 05 Ultra      | 변경안을 고정하고 다른 입력으로 독립 재실행                                  | 입력·결정·실측 원자료와 회귀 결과를 검산하고 지원 범위를 명시                                |

03의 **P0**는 이전 제품과 예제의 직렬 결과·비용을 보존한다. **P1**은 정책 선언과 등록, 출처·직렬화 왕복을 구현한다. **P2**는 동일 루트의 범위별 예산과 동시 승인·반납을 검증한다. **P3**는 월드와 독립 Execution의 적응형 선택, 배치표, 오류·복원을 연결한다. **P4**는 표준 호스트·기존 예제 이행·설명 API·설치 소비자를 확인한다. 인수 근거는 [시나리오와 불변식](experiments.ko.md#oracle)에 연결한다.
