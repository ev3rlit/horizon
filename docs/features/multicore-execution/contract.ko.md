# 엔진 코어 멀티코어 실행 · 02 Max 통합 설계

[03 Ultra 통합 구현 요청](development.ko.md#implementation) · [공통 CPU 예산](cpu.ko.md) · [Execution 계약](execution-contract.ko.md) · [월드 소유권과 복구](resident.ko.md) · [인수 시험과 측정 기준](verification.ko.md) · [제안서](proposal.ko.md)

**월드와 Execution이 호스트의 워커 예산을 함께 쓴다.** 월드는 상태·연결·시계를, Execution은 입력 판·작업 의존성과 한 시각의 확정을 맡는다. 독립 월드와 독립 세션은 상태를 보관하는 곳에서 계산하고, 단일 월드의 수치 방송은 같은 스레드에서 묶는다. 워커가 소유한 월드 안에서도 직렬 최적화를 쓸 수 있다. 게임 선언에는 워커 수나 메모리 종류를 쓰지 않는다.

2026-12-29 · **02 통합 설계 보완 완료, 03 미착수.** [월드 비교](analysis.ko.md)와 [Execution 두 차례 비교](execution.ko.md)를 근거로 채택 범위를 정했다. 아래 API와 한도는 구현 기준이다. 기존 동기 경로는 유지하고 새 기능의 성능과 배포 범위는 [04·05 판정](verification.ko.md#measure)을 거친다.

<a id="choice"></a>

## 1. 채택 범위

| 결정 | 01에서 확인한 사실 | 03에서 구현할 범위 |
| --- | --- | --- |
| 독립 실행 세션을 워커에 유지한다 | Chrome 32×32의 네 세션·네 워커 처리량이 3.20배 / 3.06배였다. Node에서는 1.33배 / 1.24배였다. | [등록된 CPU 작업](execution-contract.ko.md#surface)에 별도 비동기 호스트를 둔다. 자동 실행은 제품에서 다시 입증한 동일 배치만 허용한다. |
| 한 시각의 독립 계산 두 개만 명시적으로 겹친다 | Chrome 64×64에서 p95가 42.9% / 24.5% 줄었다. 인접한 32×32는 p99 기준을 넘었다. | 호스트가 기존 티켓 하나로 순수한 계산을 미리 수행한다. 일반 `Unit`의 동시 준비와 자동 분할은 보류한다. |
| 워커의 배정은 한곳에서 결정한다 | 2개씩 고정한 E7에서 전체와 각 소유자 지연이 두 번 함께 통과한 조건이 없었다. | [루트 풀과 전용 예약](cpu.ko.md#lease)을 도입한다. 명시적으로 폭을 지정하면 두 소유자가 서로 다른 슬롯을 쓴다. 고정 비율·선점·중첩 풀은 두지 않는다. |
| 수치 계산을 직렬로 묶는다 | 한 번 더하는 8,192행의 Node p95가 3,159 → 140 µs였다. 고정 입력에 특화한 실험이었다. | 컴파일러가 연결된 행과 실제 입력을 검사한다. 안전한 구간에서 반복 호출을 제거하고 그 외에는 원래 순서로 실행한다. |
| 월드 상태를 같은 워커에 둔다 | 100개·4워커 처리량이 Node 2.13배, Chrome 2.97배였다. 10개에서는 각각 0.83배와 1.98배였다. | 기존 풀을 예약하는 비동기 세션을 추가한다. 참여 여부를 세션을 열 때 한 번 정한다. 월드 수 하나로 기기 공통 전환점을 정하지 않는다. |
| 한 월드 안에서 워커를 추가하지 않는다 | 8,192행·32회 덧셈에서 Chrome 2워커만 기준을 넘었다. 4,096행은 약 5% 개선됐다. 독립 시스템 두 개를 함께 실행해도 기준에 미달했다. | 라이브 행 분할, 시스템 동시 실행과 중첩 풀을 제외한다. 녹음 재생의 [Trials 선택](../../../packages/engine/src/trials/schedule.ts)은 유지한다. |
| 일반 메시지로 시작한다 | 1 MiB 왕복에서 소유권 이전은 공유 버퍼에 복사하는 조건과 대등하거나 빨랐다. 비격리 Chrome에서도 이전이 됐다. | 작은 제어 자료는 복사한다. 큰 자료는 전송 전용 버퍼를 이전할 수 있다. 게임이 읽는 버퍼는 분리하지 않는다. 공유 메모리와 브라우저 격리는 필수 조건에서 뺀다. |

[헌법 14.2와 15.1](../../../rules/constitution/README.md)에 따라 기존 읽기·쓰기와 확정 규칙을 이용한다. 수치 계산은 월드 없이 `compileGame`으로도 쓸 수 있다. 월드는 시계와 상태를 소유하고, 호스트가 같은 실행을 어디서 수행할지 정한다. 게임 IR, 효과의 `parallel`, 월드 명령의 `parallel`, [Execution의 시각별 확정](../../../packages/engine/src/execution/lane.ts#L350)은 각각 원래 의미를 유지한다. 새 게임 연산이나 공통 시계를 도입하지 않는다.

<a id="surface"></a>

## 2. 같은 선언으로 실행 위치를 고른다

| 호출자 | 입구와 소유권 | 실행 단위 | 실패가 미치는 범위 |
| --- | --- | --- | --- |
| 동기 프로그램 | 기존 `run`, `create`, `plan.open(bindings)` | 기존 규칙과 시계 | 기존 동기 계약 그대로 |
| 월드 호스트 | 아래 두 API와 [월드 뷰](cpu.ko.md#surface) 또는 기존 풀 | 연결된 월드와 씬을 한 곳에 배치 | 사전 검사 후 실행한 명령은 기존 완료 수와 실패 지점을 보존 |
| Execution 호스트 | [createExecutionHost와 openExecutionBatch](execution-contract.ko.md#surface), 공통 CPU 풀 | 독립 scope 또는 한 시각의 순수 계산 | 한 scope의 준비 실패는 해당 시각만 폐기한다. 공개 전 전송 장애는 해당 배치를 격리한다. |

### 월드의 비동기 호출

다음 코드는 **03에서 지원할 호출 예**다. [타입 대조용 소비자](02/surface.mts)에서 제안한 인터페이스를 기존 요청·반환 타입과 함께 검사했다. 프로젝트에는 수동 시계로 실행 중인 독립 월드 A와 B가 있다. Node 호스트는 `everlight-engine/worlds/node`의 `nodeWorldPool`, 브라우저 호스트는 `everlight-engine/worlds/web`의 `webWorldPool`을 사용한다.

```ts
const plan = runtime.compile(project, { optimizations: { batchBroadcast: true } })
const pool = nodeWorldPool(2)
try {
  const session = await runtime.runAsync(plan, { pool, mode: 'parallel' })
  try {
    const operation = parallel(world.step(world.ref('A')), world.step(world.ref('B')))
    const result = await session.dispatch({ verb: 'execute', operation })
    if (!result.ok) throw new Error(result.error.code)
    const view = await session.dispatch({ verb: 'query', query: world.inspect(world.ref('A')) })
    if (!view.ok) throw new Error(view.error.code)
    console.log(view.value, session.execution())
  } finally {
    await session.close()
  }
} finally {
  await pool.close()
}
```

| 경계 | 계약 |
| --- | --- |
| [컴파일 옵션](../../../packages/engine/src/composition/optimization.ts) | 새 `optimizations.batchBroadcast?: boolean`의 기본값은 `false`. `true`는 적합한 경우에만 일괄 처리를 허용한다. `compileGame`·`compileWorlds`·`runtime.compile`, 점진적 컴파일·복원과 워커 재링크에 같은 설정을 전달한다. 변경하면 물리 계획 캐시를 무효화한다. 저장본, 선언 JSON과 의미 해시에는 넣지 않는다. |
| [동기 실행](../../../packages/engine/src/worlds/runtime.ts#L450) | `runtime.run/execute/query/host`, `WorldPlan.create`, `step/advance`의 반환 타입·완료 시점과 오류 규약을 유지한다. 동기 호출은 워커를 만들지도 기다리지도 않는다. |
| [선언형 세션](../../../packages/engine/src/declaration/index.ts) | 새 `runtime.runAsync(input, options)`가 별도 세션을 연다. `dispatch(request, { signal }?)`는 기존 [Request](../../../packages/engine/src/declaration/schema.ts#L214)의 네 동사와 [dispatch](../../../packages/engine/src/declaration/tools.ts#L41)의 결과를 `Promise<Result<…>>`로 반환한다. `runtime.host`로 내부 런타임을 꺼낼 수 없다. |
| [저수준 세션](../../../packages/engine/src/worlds/plan.ts) | 새 `plan.createAsync(options)`도 같은 조정기를 쓴다. `instantiate/start/post/step/advance/pause/resume/stop/setVisible/inspect/read/list/entity/snapshot/restore/reset/dispose`, `connect/disconnect/connections`, `scenes/place/unload/readScene/postScene`, `inspectContext/applyContext`는 현재 인자와 성공값을 유지해 Promise로 돌려준다. 저수준 오류와 세션 열기 오류는 `EngineFault`로 거절한다. `advance`가 정상 반환하는 개별 실패 배열을 유지한다. |
| 실행 정보와 종료 | 두 세션 모두 `execution()`에서 마지막 확정 정보를 동기로 읽는다. `close(): Promise<void>`는 중복 호출해도 같은 정리를 기다린다. 풀은 제공한 호스트가 닫는다. 화면·음향·임의 동기 콜백과 `runtime.manage`의 기존 세션은 소유자를 옮기지 않는다. |

`options`의 기본 모드는 `auto`다. `pool`은 선택 사항이고 `mode`는 `serial | auto | parallel`이다. 호스트는 [같은 곳에 둘 월드 목록, 등록한 입력 처리기와 한도](resident.ko.md), [세션 재개 자료](resident.ko.md#resume), 확정 출력의 수신 함수와 아래의 측정 정책을 지정할 수 있다. 캐시가 있더라도 호스트 객체와 함수는 전송하지 않는다. 저수준과 선언형 모두 같은 내부 자료형과 엄격한 스키마에서 요청을 만든다.

### 세션을 열 때 정하는 순서

1. 입력 자체가 틀리면 모든 모드에서 같은 원본 경로로 거절한다. `serial`은 풀을 예약하지 않고 기존 실행기를 감싼다. 컴파일 시 허용한 직렬 최적화는 그대로 쓴다.
2. `auto`와 `parallel`은 [이동 가능성](resident.ko.md#placement), 사용 가능한 풀, 버전과 한도를 확인한다. `parallel`은 지원 가능한 워커 실행을 명시적으로 요구한다. 한 월드로 시작해 나중에 분기해도 예약을 유지한다. `auto`가 아래 비용 근거를 만족하지 못하면 풀 기동 전 직렬을 고른다. 공용 루트에서 `auto`는 전체 폭의 뷰만 사용한다. 같은 루트의 부분 예약이 남아 있으면 직렬이다.
3. `auto`의 비용 근거는 호스트 배포 설정에 제공한 **동일 조건에서 검증한 배치 한 건**이다. `profile`에는 버전, 엔진 빌드, 호스트가 붙인 장치·런타임 구분, 계획 식별자와 정규화한 선언, 초기 월드·연결 묶음, 처리기 버전, 관측 범위, 워커 수와 측정 보고서 ID가 들어간다. 모든 키와 선언 내용을 대조한다. 범위 추정이나 첫 실행 중 속도 경쟁은 하지 않는다. 제품용 설정은 04·05에서 통과한 것만 배포한다. 초기 목록이 비어 있는 저수준 세션, 향후 분기만 예상한 세션, 확인된 설정이 없는 환경에서는 `auto`가 직렬을 고른다. 01 수치를 배포 설정으로 사용하지 않는다.
4. `auto`는 시작 전 지원 불가·예약 실패·설치 실패 시 임시 자원을 반환한 뒤 직렬을 연다. 이미 초기 규칙을 실행했다면 실패를 보고하고 정리한다. 게임 오류를 감춰 재실행하지 않는다. `parallel`은 지원 불가 시 이유와 경로를 반환한다. 진행 중 지원하지 않는 새 요청은 변경 없이 거절한다. 실행 중 재배치나 암묵적인 모드 변경은 없다.

호스트는 현재 환경과 관측 범위를 `deployment.environment`와 `deployment.observation`으로 전달한다. 조정기가 현 빌드·계획·묶음·워커 수와 이 두 값을 보고서의 조건과 대조한다. 현재 조건을 알 수 없거나 `resume`으로 초기 배치가 바뀌면 `auto`는 직렬이다. 빌드 식별자에는 최적화 설정과 등록한 처리기 구성을 포함한다. [선언 해시](../../../packages/engine/src/declaration/compiler.ts#L219)만 같아서는 충분하지 않다.

예를 들어 시작할 때는 월드 하나만 있고 나중에 100개로 분기하는 실험실은 명시적 `parallel`로 연다. `auto`는 앞으로 생길 월드 수를 추측하지 않는다. 별도로 처음부터 100개를 여는 동일 조건의 검증 실행에서만 해당 배치의 측정 설정을 시험한다. 입력 처리기 자체가 호스트에도 없다면 실행할 수 없으므로 모든 모드에서 거절한다.

`execution()`은 `requested, selected: serial | resident, reason, sourcePath, profileId?, slots, owners, lastPublished, pending, bytes`를 담은 동결한 요약이다. 요청 모드·비용 근거·실제 선택을 구별한다. 사유는 `requested, no-pool, unsupported, unmeasured, profile-mismatch, busy, incompatible, measured`로 구분한다. 설치 실패는 원래 원인도 남긴다. 진단의 선택값은 게임 상태와 난수, 시간 배분에 영향을 주지 않는다.

<a id="batch"></a>

## 3. 단일 월드에서 중복되는 일을 없애는 조건

[기존 일괄 입력](../../../packages/engine/src/composition/batch.ts)은 여러 입력을 묶는다. 여기서는 **입력 한 건**에 연결된 독립 행을 묶는다. [기존 dispatch](../../../packages/engine/src/composition/simulation.ts#L2436)에서 이벤트·대상·입력 값을 검증한 뒤 일반 반복문 직전에 선택한다. `post` 자체는 큐에 넣기만 한다. 여러 입력, 여러 틱의 공개 시점을 합치지 않는다.

### 계획을 만들 때

- [RuleInfo](../../../packages/engine/src/composition/plan.ts#L187)와 연결된 `Action.links`, 파생값의 실제 선행 슬롯과 후속 반응을 함께 확인한다. [Trials의 행 독립성 검사](../../../packages/engine/src/trials/rows.ts#L43)에서 순수한 읽기·쓰기 판정만 공유한다. 녹음 전체의 입력을 미리 아는 수치 상한과 분할 비용은 가져오지 않는다.
- 최초 지원 범위는 단일 시스템의 동일한 숫자 방송 규칙이다. 각 행은 자기 기본 슬롯 하나와 선택적인 자기 파생 슬롯 하나만 갖는다. 기본값 갱신은 `increment(x, payload())` 또는 `set(x, add(…add(ref(x), payload()), …))` 형태의 왼쪽부터 1~32회 덧셈이다. 파생값은 유한한 상수와 갱신 슬롯의 곱 한 번까지다. 이름에 의존하지 않는다. 연산 순서·피연산자 위치와 선언 경로를 유지한다. 연속한 32~8,192개 동형 행을 한 번에 처리하고 일부 행만 따로 떼지 않는다. 이 범위는 [02에서 검증할 후보](verification.ko.md#measure)다.
- 행마다 실제 쓰기 슬롯 하나, 자기 행에서 읽는 슬롯, 도달하는 파생 단계, 원본 규칙과 경로를 선언 순서로 기록한다. 중복 쓰기, 교차 행 읽기, 여러 시스템, 관계·쿼리·경로 참조, 범위 제약·수정자, 조건·반응·기한, 이벤트 방출, 분기·실패 처리, 난수, 시간이나 외부 상태 의존이 있으면 제외한다. [validate](../../../packages/engine/src/composition/plan.ts#L2029)의 검사 집합도 비어 있어야 한다.
- 캐시는 해당 연결 계획의 `token`과 이벤트 처리 목록에 묶는다. [구조 변경](../../../packages/engine/src/composition/plan.ts#L1976), 복원·분기와 입력 재컴파일 뒤에 옛 슬롯을 재사용하지 않는다. 같은 선언의 새 인스턴스도 값·작업 버퍼·판정 횟수를 공유하지 않는다.

### 실행할 때

1. 옵션, 현재 계획과 세대, 전체 방송인지, 유한한 숫자 입력인지 다시 확인한다. 지정 대상, 필드 입력, 관측자·추적기·편집 기록, 프로세서, 원자 구간·저장점, 활성 수정자나 미처리 반응이 있으면 기존 경로를 탄다. 월드가 항상 연결하는 `onEmit`은 방출이 불가능함을 증명한 경우에만 허용한다.
2. [기본값과 유효값](../../../packages/engine/src/composition/simulation.ts#L1870)을 구별한다. 행별로 별도 후보 버퍼에서 원래 순서로 계산한다. 모든 중간값·파생값을 검사한다. 비유한값, 계산에 필요한 공간 부족 또는 다른 전제 실패 시 후보를 버린다. 아직 원본을 쓰지 않았으므로 **처음부터 원래 반복문을 한 번** 실행해 최초 실패, 앞서 적용한 행과 원인 경로를 보존한다.
3. 성공하면 행 순으로 기본값과 실제로 바뀐 유효값·파생값·원인을 반영한다. [publish의 동일값 처리](../../../packages/engine/src/composition/simulation.ts#L1554)와 `stage`의 `committed` 판정을 지킨다. 0을 더했을 때 값이 같으면 원인과 변경 알림도 그대로다. 일반 `flush`, 틱 진행과 입력 소비를 그대로 통과한다. 쓰기 시작 뒤 재시도하지 않는다.
4. [계획 설명](../../../packages/engine/src/composition/simulation.ts#L363)에 정적 적합성과 최초 제외 경로를 추가한다. 인스턴스별로 `scalar | batch` 선택 수, 행 수, 최대 임시 바이트와 최근 제외 사유를 값 관측과 분리해 읽는다. `disabled, size, dependency, effects, target, observer, revision, numeric, capacity`를 구별한다. 원본 선언에 결과를 저장하지 않는다.

[02 반례 B2](02/design.test.mjs)에서 둘째 행의 파생값만 유한 범위를 벗어난다. 첫 행은 원값과 파생값이 함께 바뀌고 둘째 행은 복원되며 나머지는 실행되지 않는다. 계산 중 원본을 덮어쓰거나 32행 전체를 되돌리면 이 사례에서 결과가 달라진다. [01의 고정 입력 계측기](01/meter.mjs)가 내부 메서드를 교체한 방식은 제품에 옮기지 않는다.
