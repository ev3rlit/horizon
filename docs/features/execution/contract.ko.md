# 02 Max · Execution과 렌더링 v2의 공통 실행 계약

[공동 기록과 인수 시험](progress.ko.md#max-02) · [01 재현 입력](evidence.ko.md) · [실행 제안](proposal.ko.md) · [렌더링 연동 제안](../rendering/v2/execution.ko.md)

**2026-12-26 · 03 구현 기준**. 사용자가 정한 원칙은 [실행의 독립성과 합성](../../records/history.ko.md#실행의-독립성과-합성)이다. 이 문서는 02에서 선택한 구현 계약이다. 앞선 제안의 예시와 다르면 03은 이 문서를 따른다. 아래 새 타입과 오류 코드는 아직 출시된 API가 아니다.

**Execution은 어느 단위가 언제 어떤 판을 읽을지 결정한다. 상태를 가진 쪽이 결과를 확정하고 그 사실을 한 번 돌려준다.** 게임의 기한, 월드의 확정, 화면에 쓸 입력, 그래프의 진행, 장치의 실제 완료를 한 개의 `done`으로 합치지 않는다.

## 1. 같은 반례로 비교한 세 가지 선택

| 대안 | 8 Hz, 0 → 125 → 500 ms | 같은 프레임 재계획 2회, 제출 실패 후 재시도 | 의존성과 결정론 | 비용·재사용·전환 |
| --- | --- | --- | --- | --- |
| 공통 스케줄러가 월드 스텝과 렌더 주기까지 직접 진행 | 하나의 규칙으로는 게임 또는 첫 화면이 어긋난다. 첫 실행·따라잡기 정책을 구분하면 둘 다 가능하다. | 후보에서 차감하면 두 번 진행하거나 실패 후 진척이 남는다. 막으려면 그래프의 자원·재계획·제출 경계를 코어가 알아야 한다. | 월드 정책과 장치 수요가 코어에 들어간다. 결정론을 유지하려면 도메인별 순서를 함께 이식해야 한다. | 두 스케줄러를 동시에 대체해야 한다. 기존 분할·예산 검사를 다시 만들어야 한다. 기각한다. |
| 두 실행기를 유지하고 완료 로그만 합침 | 현재의 첫 실행과 건너뛰기를 보존한다. | 성공한 제출만 관측할 수 있다. 두 뷰가 각각 채택한 공유 진척과 미리 바뀐 바람은 로그에서 되돌릴 수 없다. | 의존성은 작지만 요청 전의 판 선택·소비 순서가 각자 남는다. W1·R3·R4가 남는다. | 가장 싸게 비교를 시작할 수 있다. 진단 단계에만 쓴다. |
| **공통 논리 계획 + 소유자별 확정** | 게임 누계 0·1·4회. 화면은 최초 완성 후 구간 1부터 진행한다. 진행 중이면 마치고 다음 시작에서 최신 구간을 고른다. | 같은 입력에 후보 두 개를 만들어도 채택 최대 1회. 명백한 제출 거절은 0회. 같은 실행을 다시 제출해 성공하면 총 1회다. | 코어는 기한·읽기·실행 식별만 다룬다. 같은 입력 기록과 중단 경계에서 같은 논리 결과가 난다. | **채택**. 판 보존과 그룹 수집 비용이 생긴다. 월드 순회·Operation·그래프를 그대로 두고 단위별로 전환할 수 있다. |

의존 방향은 `worlds → execution ← 렌더링 연결부`다. `everlight-engine/execution`은 `packages/engine/src/execution/`에서 내보낸다. 실행 중에는 하위 시간·식별자·결과 모듈만 필요하다. 월드, 장면, 브라우저, GPU를 가져오지 않는다. `@everlight/rendering/integration`에서 선택적으로 연결하고 엔진 참조는 기존 [engine.ts](../../../packages/rendering/src/engine.ts)를 통과한다. 기존 `worlds`의 실행 정책과 렌더 `FrameRequest`의 이름·의미를 유지한다.

<a id="types"></a>

## 2. 한 번만 정의할 경계

아래는 **전개가 끝난 선언과 세션 사이의 타입**이다. 편의 함수, 레지스트리 구현, 복원 자료의 내부 배치는 이 타입을 복제하지 않는다. `Result`와 `FrequencyTrigger`는 현재 공개 타입이다. 선언의 키는 버전을 고정한 등록 항목을 가리킨다.

```ts
import type { EngineIssue, Result } from 'everlight-engine/result'
import type { FrequencyTrigger } from 'everlight-engine/composition'

type Names<T> = Readonly<Record<string, T>>
type Path = readonly string[]
type Ref = Readonly<{ child?: string, port: string }>
type Read = Readonly<{ from: Ref, map?: string } & (
  | { mode: 'same' | 'windowOf', initial?: never }
  | { mode: 'hold', initial?: string }
  | { mode: 'before', initial: string }
)>
type Trigger = FrequencyTrigger
  | Readonly<{ kind: 'event' | 'change', from: Ref }>
  | Readonly<{ kind: 'request', channel: string }>
type Unit = Readonly<{
  kind: 'unit', id: string, clock: string, when: Trigger, work: string, reads: Names<Read>
}>
type Group = Readonly<{
  kind: 'group', id: string, pause: 'inherit' | 'independent',
  inputs: Names<Ref>, children: readonly (Unit | Group)[], outputs: Names<Ref>
}>
type ExecutionDocument = Readonly<{
  version: 1, root: Group, sources: Names<{ clock: string, contract: string }>,
  maps: Names<{ from: string, to: string }>
}>
type Work = Readonly<{
  executor: string, inputs: Names<string>, outputs: Names<string>,
  writes: readonly string[], effects: readonly string[]
}>
type Registry = Readonly<{ work: Names<Work>, contracts: Names<'value' | 'event'> }>

type Scope = Readonly<{ id: string, generation: number }>
type Stamp = Readonly<{
  scope: Scope, source: Path, clock: string, at: number, revision: number
}>
type Cut = Readonly<{ scope: Scope, through: number, revision: number }>
type ExecutionRequest = Readonly<{
  scope: Scope, clock: string, seq: number, through: number,
  inputs: readonly Stamp[], cuts: Names<Cut>, channel?: string, maxTurns?: number
}>
type Ticket = Readonly<{
  scope: Scope, clock: string, at: number, path: Path, run: number, attempt: number
}>
type Selection = Stamp | readonly Stamp[] | Readonly<{ initial: string }>
type Dispatch = Readonly<{
  ticket: Ticket, seq: number, work: string, reason: Trigger['kind'],
  cause?: Stamp, reads: Names<Selection>
}>
type Ready = Readonly<{ outputs: readonly Stamp[], stop?: true }>
type Refusal = Readonly<{ status: 'failed', error: EngineIssue, retry: boolean }>
type Prepared = Readonly<{ status: 'ready' } & Ready> | Refusal
type Completion = Readonly<{ ticket: Ticket, result: Prepared }>
type Turn = readonly [Dispatch, ...Dispatch[]]
type Committed = Readonly<{ status: 'committed', warnings: readonly EngineIssue[] }>
type Receipt = Committed | Refusal
type Notice = Readonly<{ turn: Turn } & (
  | { receipt: Committed, outputs: readonly Stamp[] }
  | { receipt: Refusal, outputs: readonly [] }
)>
type Report = Readonly<{
  notices: readonly Notice[], pending: readonly Ticket[],
  waiting: readonly { path: Path, at: number, reason: 'input' | 'budget' | 'paused' }[],
  stopped: boolean
}>
type Bindings = Readonly<{
  scope: Scope, sources: Names<{ scope: Scope, source: Path }>, initial: Names<Stamp>,
  authorize(path: Path, work: Work): Result<Names<string>>,
  prepare(job: Dispatch): Prepared | { status: 'pending' },
  commit(turn: Turn): Receipt, discard(turn: Turn): void
}>
type ExecutionSession = Readonly<{
  advance(request: ExecutionRequest): Result<Report>,
  complete(message: Completion): Result<Report>,
  setPaused(group: Path, paused: boolean): Result<void>,
  dispose(): void
}>
type ExecutionPlan = Readonly<{
  document: ExecutionDocument, open(bindings: Bindings): Result<ExecutionSession>
}>
declare function compileExecution(document: ExecutionDocument, registry: Registry): Result<ExecutionPlan>
```

| 정의와 소유자 | 실제로 고정하는 것 |
| --- | --- |
| 통합 담당 · `execution/types.ts`와 공개 진입점 | 위 타입을 한 벌만 노출한다. 레지스트리의 계약 키는 검증된 스키마·포트 식별자다. 도메인 연결부가 등록 전에 실제 포트·역량과 대조한다. 코어가 값·텍스처를 해석하지 않는다. |
| A · 컴파일러와 세션 | 문서·등록 서명을 검증하고 복사·동결한 뒤 경로, 기한, 위상 순서, 보존 요구와 원문 위치를 계획에 넣는다. `open`마다 큐·위상·소비 위치·진행 중인 실행을 새로 만든다. 세션이 티켓을 발급하고 성공한 통지로만 진척을 확정한다. |
| B · 월드와 값 공급자 | 범위 ID·세대, 입력 기록, 등록한 작업과 출력 보관소를 소유한다. `Stamp`가 가리키는 값을 보존한다. `prepare`는 아직 외부에 보이지 않는 판을 예약한다. `commit`이 그 판을 설치한다. |
| D · 표시 호스트 | 표시 그룹의 요청 번호, 표시 원시 시간, 시계 대응 상한과 읽을 판을 고정한다. 렌더러가 계획·제출 결과를 통지한다. 프레임 요청이 성공해도 모든 렌더 주기가 끝났다는 뜻은 아니다. |

`Ready`는 내부 준비 결과다. `Completion`은 비동기 준비가 돌아오는 입구이며 게시 권한이 없다. **`commit`의 성공을 받은 세션만 `Notice`에 출력을 싣는다.** 읽은 값과 장치 핸들은 티켓이나 판으로 찾는 소유자의 보관소에 남긴다.

렌더링 연결부만 `type PublishedInputs = Readonly<{ stamp: Stamp, tick: number }>`를 정의한다. 숫자와 격자는 이 참조로 함께 읽는다. `WorldBinding.publish(committedSnapshot)`의 반환형은 `Result<PublishedInputs>`다. 기존 제안의 `worldId/epoch`는 `scope.id/generation`에 대응한다. 월드 스텝 번호 `tick`은 어댑터의 별도 출처 정보다. 정수 µs인 `at`이나 증가하는 `revision`으로 대신할 수 없다.

## 3. 어떤 선언을 열 수 있는가

1. **이름과 경계**. 루트 입력은 `sources`에 연결한다. `Bindings.sources`가 외부 이름을 실제 생산자의 범위와 출력 경로에 대응시킨다. 내부 `Stamp.source`는 루트부터 단위 ID와 출력 포트까지의 경로다. 자식 그룹의 `inputs`는 부모 안에서, `outputs`는 자기 안에서 해석한다. `{port:'x'}`는 해당 범위의 입력, `{child:'a', port:'x'}`는 직계 자식의 공개 출력이다. 바깥에서 손자·형제의 내부 경로를 지정할 수 없다. 출력 별칭을 풀어도 판과 생산자는 하나다. 같은 그룹을 `left`와 `right`로 넣으면 경로가 `['root','left','sensor']`와 `['root','right','sensor']`로 갈라진다. 지역 쓰기 대상도 경로로 한정한다. 명시적으로 같은 외부 대상을 바인딩하면 다시 충돌 검사한다.
2. **검사 순서**. 문서 읽기에서 잘못된 버전·비직렬화 자료·재귀 포함을 차단한다. `compileExecution`에서 중복 ID, 미등록 키, 비공개 참조, 포트 종류·시계 대응, 초기값 선언과 의존성을 검사한다. `event`와 `windowOf`는 사건 포트, `change`와 나머지 읽기는 값 포트를 요구한다. `open`에서 실제 공급자 세대, 초기값의 타입, 쓰기 별칭, 실행 역량·효과 권한과 이력 보존 가능성을 검사한다. 호스트의 순수 검사 `authorize(path, work)`는 권한·역량이 맞으면 선언한 쓰기 이름별로 실제 대상 ID를 돌려준다. 누락이나 별칭 충돌은 준비·구독·제출 전에 거절한다. 오류는 기존 `EngineIssue`에 `path`와 양 끝점·원래 호출 위치를 남긴다.
3. **순서**. 같은 시간축에서 기한 오름차순 → 같은 시각의 입력 수용 → 위상 순서 → 선언 순번 → 인스턴스 경로 순으로 처리한다. 사건은 생산자 경로와 생산자 내 발행 순번으로 동률을 푼다. 같은 생산자의 동일 시각 사건 두 개도 순번이 다르다. `event`는 사건별로 한 번, `change`는 새 입력 판별로 한 번 준비한다. 같은 판의 중복 신호는 합친다. 도메인의 값 비교는 별도다. `request`는 해당 채널과 번호가 있는 요청에만 반응한다.
4. **순환과 경쟁**. `same`·`hold`·`windowOf`와 사건·변경 유발 간선은 같은 시각의 결과를 볼 수 있다. 이 간선만으로 생긴 순환은 `execution.cycle`이다. `before`만 현재 시각의 간선을 끊는다. 초기값이 없는 지연은 `execution.initial`이다. 순서 없는 두 쓰기는 `execution.writeConflict`다. 병합할 때는 별도 출력 두 개와 순서를 명시한 기존 병합 연산 한 개를 사용한다. 같은 시간축에서도 선언 순서만으로 쓰기를 허용하지 않는다. 서로 다른 시계가 동일 대상에 쓰는 경우도 거절한다.
5. **시계**. 원점 0, 시간과 번호는 음이 아닌 안전한 정수다. 시각은 µs다. 고정 주기의 양의 k번째 기한은 `round(k × windowµs / count)`다. 절반은 뒤쪽 시각에 둔다. [기존 나머지 누적](../../../packages/engine/src/composition/frequency.ts)을 재사용한다. `frequency`의 최소 간격 1 ms, 기존 월드의 별도 허용 범위, 표시의 소수 Hz·원본 초를 보존한다.
6. **시계 사이의 연결**. 첫 버전의 다른 시간축 읽기는 외부 공급자의 `hold`만 허용한다. `map`이 생산자 → 소비자 시계 쌍을 지정하고 호스트가 매 요청에 `cuts[루트 입력명]`을 제공한다. `through`는 대응하는 **생산자 시각**이고 `revision`은 그때 고정한 최신 허용 판이다. 같은 시각의 재시도도 이 상한을 바꾸지 않는다. 표시 초를 월드 Hz로 환산하지 않는다. 대응 누락·방향 오류·교차 시계의 즉시 의존은 `execution.clock`이다. 같은 시계의 고정 `same`은 원점이 같고 소비 기한이 생산 기한의 부분집합임을 증명할 때만 허용한다. 120 → 60은 통과, 60 → 120은 `execution.cadence`다. 증명 불가능한 사건 기반 `same`도 거부한다.

<a id="read"></a>

## 4. 읽기와 소비 위치

`t`는 읽기 대상 시간축의 상한이다. 요청의 `through`는 진행 목표다. 생산자가 결과를 확정한 시각은 그보다 앞설 수 있다. **닫힌 구간**은 해당 끝점까지 새 사건이나 판이 더 들어오지 않는 구간이다. 같은 시계의 외부 입력은 한 요청에서 함께 받은 기록까지 포함해 닫는다. 내부 생산자는 선행 준비를 마친 뒤 같은 확정 단위 안에서만 임시로 닫는다. 다른 시계의 `hold`는 프레임별 조회다. 생산자의 사건 구간을 닫지 않는다.

| 읽기 | 최초와 정상 선택 | 부족·실패 | 소비자가 성공한 뒤 |
| --- | --- | --- | --- |
| `same` | 정확히 `t`의 선행 판. 대체 초기값 없음 | 진행 중이면 대기, 구간이 닫혔는데 없으면 `execution.missing`. 선행 실패는 원인과 함께 전파 | 읽은 판을 기록한다. 다른 소비자의 권한은 남는다. |
| `hold` | 허용 범위에서 `(at, revision)`이 가장 큰 완성본. 첫 판 전에는 선언한 초기값 또는 대기 | 같은 확정 단위의 선행자는 먼저 준비한다. 외부 최신판이 미완성·실패이면 이전 유효본과 지연 사유를 기록한다. 첫 판 없이 공급이 끝나면 실패 | 고정한 참조만 해제한다. 두 뷰가 같은 판을 읽어도 생산자 갱신은 0회다. |
| `before` | `at < t`인 마지막 판. 첫 판 전에는 필수 초기값 | `t` 직전까지 열려 있으면 대기한다. 사라진 이력을 초기값으로 덮지 않는다. | 다음 기한에 필요한 이전 판을 보존한다. 같은 시각에 쓴 값은 다음 시각부터 보인다. |
| `windowOf` | 시작 상태를 먼저 연결하고 `last = 0`에서 시작한다. `(last, t]`의 사건 전부를 시각·생산자·순번 순으로 읽는다. | 구간이 열려 있으면 대기한다. 닫혔으면 빈 배열도 성공이다. 실패·취소 시 위치 불변 | `(scope, generation, 소비자 경로, 입력명)`별로 `last = t`를 한 번 설치한다. |

- `windowOf`는 구간을 닫는 고정 주기 소비자에 연결한다. 사건마다 처리하려면 `event`의 `cause`를 쓴다. 동일 사건을 두 번 받으면 식별자로 중복을 제거하고, 내용이 같은 서로 다른 사건은 모두 유지한다. 소비 중 실패한 경우 동일 구간을 다시 준다. 이미 닫은 시각에 새로 소급하는 입력은 `execution.lateInput`이다.
- `Stamp`의 식별은 범위·세대·출력 경로·시계·판 번호다. 발행 순번은 `revision`으로 나타낸다. 한 출력에서는 판 번호가 증가하며 시각이 역행하지 않는다. 값이 같아도 새 판을 만들 수 있다. 같은 번호에 다른 내용이 오면 거부한다. 읽을 수 있는 판과 진행 중인 참조를 보존한다. 보존 한도에 걸리면 생산을 보류하고 이미 유실됐으면 `execution.historyLost`를 돌려준다. 최신값으로 대체하지 않는다.
- 예를 들어 물리 8,333·16,667 µs에서 접촉 하나씩, 10,000 µs에서 공격 한 번이면 16,667 µs 판정은 `[접촉1, 접촉2]`와 `[공격1]`을 받는다. 판정 실패 뒤 재시도도 동일하다. 성공 뒤 33,333 µs까지 공격이 없으면 `[]`다. 16,667 µs에 바뀐 속도는 25,000 µs 물리부터 보인다.

## 5. 한 번의 확정과 실패

**한 확정 단위(`Turn`)는 같은 소유자·시간축·시각 아래 함께 설치할 작업들이다.** 수동 전투에서는 같은 기한의 물리 → 판정 → AI가 하나다. 표시에서는 공유 그래프 한 번, 각 뷰의 전용 그래프 한 번이 각각 별개다. 작업의 포함 관계로 서로 다른 소유자를 한 트랜잭션에 넣지 않는다.

1. 소유자는 동시에 열린 세션에 서로 다른 `(id, generation)`을 부여한다. `advance`는 범위와 입력 전체를 먼저 검사한다. 각 `inputs` 항목은 등록한 생산자와 일치해야 한다. 같은 시계의 시각 상한은 요청의 `through`다. 다른 시계의 상한은 해당 입력의 `Cut`이고 시각과 판 번호를 모두 지켜야 한다. `(scope, clock, seq)`가 같은 요청은 같은 내용일 때만 이전 진척부터 이어간다. 완료한 요청을 다시 받으면 새 통지·효과는 0개다. 더 오래되어 보존하지 않는 번호, 같은 번호에 다른 내용, 시간 역행과 재진입은 변경 전 거절한다. 새 번호로 같은 시각을 주면 기한을 재생하지 않고 새 외부 요청만 처리할 수 있다. 한 시계에 보류된 요청이 있으면 그 요청을 먼저 마친다. 다른 시계는 진행할 수 있다. 외부 첫 판이 없어 티켓을 발급하지 못한 표시 요청은 대기로 마치고 다음 프레임에 새 상한을 받는다.
2. 기한에 맞는 판과 원인을 고정해 `prepare`를 부른다. 같은 확정 단위의 후속 작업은 준비된 내부 출력도 읽는다. 외부 공개, 구독자 통지, 실제 제출은 금지한다. `pending`이면 중단하고 세션 밖에서 `complete`로 돌려준다. `run`은 단위 경로별 논리 실행 번호, `attempt`는 재시도 번호다. 중복·과거 세대·이전 시도의 완료는 `execution.staleCompletion`으로 거절한다. 이때 진행 중인 다른 시도의 후보는 유지한다. 대기 중에 같은 작업을 다시 시작하지 않는다. 세션은 준비된 출력의 경로·범위·시계·시각과 판 순서를 검증한 뒤에만 다음 작업으로 넘긴다.
3. 필수 준비가 끝나면 소유자가 `commit(turn)`을 **동기적으로 한 번** 수행한다. 성공 뒤 세션이 기한·소비 위치와 통지를 설치한다. 관측자 오류는 `warnings`로 남기고 이미 설치한 결과를 재시도하지 않는다. 준비 실패나 확정 거절은 `discard`로 후보만 해제하고 `outputs: []`인 실패 통지를 남긴다. 이미 완료한 다른 소유자·시각의 작업은 유효하다.
4. 입력 거절은 `Result`의 오류다. 작업 준비나 확정 중의 실패는 성공한 `Result<Report>` 안의 실패 통지다. 이때 앞의 확정 기록이 사라지지 않는다. `retry: true`는 외부 효과가 없었다고 소유자가 보증한 경우뿐이다. 같은 요청을 명시적으로 다시 주면 `run`·판을 유지하고 `attempt`만 늘린다. 미결 실행의 입력 교체는 금지한다. 포기할 경우 해당 범위를 닫고 마지막 확정 경계에서 새 세대로 연다. 결과가 불명확하면 자동 재시도 없이 해당 범위를 중단하고 복구한다.
5. `maxTurns`는 진입마다 허용하는 완전한 확정 단위 수다. 요청의 동일성을 검사할 때 이 한도만 제외한다. 0이면 실행 없이 보류한다. 기한 누락 없이 같은 요청으로 이어갈 수 있다. 예산 부족·대기·거절은 성공 수를 늘리지 않는다. 실제로 소요된 CPU 시간이나 이미 제출한 장치 비용은 실패해도 측정에서 지우지 않는다.

| 효과 | 단독 소유자 | 한 번으로 세는 경계 |
| --- | --- | --- |
| 실행 기한·사건·변경 소비 | Execution 세션 | 성공 통지를 적용할 때만 전진한다. `maxTurns`는 진입당 상한이다. |
| 월드 순회와 스텝 예산 | 기존 [월드 스케줄러](../../../packages/engine/src/worlds/scheduler.ts) 또는 명시적으로 전환한 어댑터 | 하나의 진행 경로만 선택한다. 기존 `maxSteps`를 자식 기한마다 차감하지 않는다. |
| 세계 상태·게임 사건 | 월드 인스턴스 | 새 경로에서 확정 단위의 검증된 상태와 출력 목록을 설치하고 외부 관측자에게 보낸다. |
| 숫자·격자 입력 묶음 | 월드별 `WorldBinding` | 필수 자료 전체가 준비된 한 원본 판에 한 번 게시한다. 게임 확정과 독립적이다. |
| 분할 예산·공유 진척·스케줄 | 렌더 호스트 | 마지막 후보의 제출 성공 뒤에만 채택한다. 후보 계산·비교 중 차감은 0회다. |
| GPU 완료 | 장치 백엔드 | 해당 제출의 완료 신호 또는 읽기 동기화가 확인될 때만 기록한다. CPU와 다른 장치에서 읽으려면 이 경계를 기다린다. |

## 6. 월드와 공급자

**두 진행 방식**. 기존 월드에서는 [WorldClock](../../../packages/engine/src/worlds/clock.ts)과 `schedule`이 진행한다. `post`는 다음 스텝에 들어가고 기존 타이머·큐의 동시 순서와 재생 형식을 유지한다. 예산은 기존처럼 `tick` 호출 직전에 소모된다. 실패해도 그 시도는 이미 쓴 기회다. 비교 중인 Execution은 관측만 한다.

새 전투는 시작할 때 다중 주기 방식을 선택한다. 월드가 진행 가능한 시간 범위와 순회 기회를 주고 세션은 그 안의 **다음 실제 기한**을 찾는다. 60 Hz 판정이 호출되기 전에 120 Hz 물리가 실행될 수 있다. 이 경로에서 월드 순회 한 기회는 같은 시각의 완전한 `Turn` 한 개다. 호출 안에서 다시 `maxSteps`를 차감하지 않는다. 같은 규칙을 ECS 타이머와 세션 양쪽에 등록하면 연결을 거절한다. 예산으로 멈춘 시각과 폐기한 양을 기록한다.

- [W1](evidence.ko.md#W1)과 같은 공격은 새 경로에서 `through: 10000` 요청에 `at: 10000`을 함께 준다. 첫 두 물리 관측은 0·1이다. 같은 시각의 외부 입력은 기한 작업보다 먼저 보인다. 닫은 뒤 호출한 기존 `post`에 시각을 추측해 넣지 않는다.
- [W2](evidence.ko.md#W2)의 종료는 판정이 `stop: true`를 준비한다. 해당 판정까지 설치하고 종료를 한 번 알린다. 같은 시각의 뒤쪽 AI와 이후 기한은 취소한다. 실패하면 정상 종료를 내보내지 않는다. 기존 `onEmit`과 `stop` 재진입 동작을 소급 변경하지 않는다. 임시 상태와 출력을 분리할 수 없는 기존 실행기는 새 확정 경로에 넣지 않는다.
- **게시**. 범위별 [Operation 세션](../../../packages/engine/src/operation/session.ts)을 한 번 열어 `read`한다. 이후 값·함수 입력은 원본 판마다 한 번 갱신하고 직접 연결한 변경 표는 설치된 판을 확인한다. 이때 강제 갱신하지 않는다. 시간 의존식에만 해당 판의 시각을 바인딩한다. 숫자 틱으로 충분한 세션에 실시간 콜백을 주지 않는다. 여러 결과는 기존 `fields` 또는 한 소유자의 준비 → 설치 → 통지 순서로 묶는다. 개별 세션의 알림·평가 횟수로 성공을 추정하지 않는다.
- **실패**. 원본 판 42의 격자가 실패하면 세계 42는 유지하고 게시본은 통째로 41이다. 같은 원본 판을 다시 준비할 때 이미 반영한 표 변경을 재적용하지 않는다. 일괄 준비를 보증하지 못하는 세션은 권한이 있는 그 판의 원본에서 다시 연다. 같은 판의 전체 자료가 없으면 실패한다. [V3](evidence.ko.md#V3)의 가변 배열은 소유자가 비공개로 보유하고 신뢰 경계 밖에는 복사본을 준다. 마지막 독자 해제 전에는 저장소를 덮어쓰지 않는다.
- **누적량**. 바람은 확정 간격마다 `이전 이동량 + 직전 풍속 × 경과 초`로 한 번 계산한다. [R3](evidence.ko.md#R3)에는 전환 시각이 없었으므로 새 시험은 **2초까지 2 m/s, 이후 4 m/s**로 고정한다. 3초의 이동량은 순서와 무관하게 8 m다. 화면은 게시된 값을 읽는다. 월드 없는 렌더링에서도 검사 후보의 월드·뷰 상태를 모두 격리한다. 임의 핸들을 깊은 복사하는 대신 상태 소유자가 후보를 준비·폐기하며 격리할 수 없으면 교체를 거절한다. 파도의 5% 재사용 판단은 `inputRevision`과 `solvedRevision`을 따로 남긴다.

<a id="render"></a>

## 7. 렌더러가 결정할 것

### 호출과 입력

- `kind: 'rendering.source', version: 1`의 등록 호출과 옵션을 편집 원본으로 한다. [전개 절차](../rendering/v2/proposal.ko.md)를 거쳐 기존 `render.define → compilePlan`에 넣는다. 호출별 출처를 보존하고 Document·Feature·Material 캐시는 스키마별로 격리한다. 이전 전개 IR은 실행 가능하다. 원본이 없는 편집은 추측으로 역전개하지 않는다.
- 공통 역량은 정의에 별도로 보존한다. 선택 후보의 실효 요구는 **공통 요구 ∪ 해당 구현 요구 ∪ 선택한 패스·자원 요구**다. `withParameters` 양쪽과 `extend`·`within`에서 이 규칙을 유지한다. 과거 자료에서 공통과 개별 조건을 구별할 수 없는 확장은 원본 재전개를 요구한다. 선택 가능한 모든 구현의 필수 출력 의미가 같아야 한다.
- 직접 연결은 [checkConnection](../../../packages/engine/src/composition/ports.ts)과 [도메인별 검사](../rendering/v2/contracts.ko.md)를 거친다. 다른 단위·축·시계의 변환은 명시한다. 기존 포트 검사가 허용하지 않는 문자열 시계를 임의로 통과시키지 않는다. 시간 대응은 값의 단위나 좌표를 바꾸지 않는다. 같은 계획을 다시 써도 호출 원문과 실패한 연결 양 끝을 보고한다.

### 표시 그룹과 제출

예를 들어 월드의 60 Hz 스텝이 42까지 확정되고 41의 자료만 게시된 경우, `inputs`에는 41의 `stamp`를 넣는다. 월드 시각 상한은 `cuts.weather.through = 700000`이다. `cuts.weather.revision`은 41번째 스텝의 실제 게시 번호를 쓴다. 스텝과 판 번호가 우연히 같을 필요는 없다. 표시 요청의 `through`는 표시 원점부터 경과한 초를 가까운 정수 µs로 반올림한다. 그래프에 전달하는 초는 원본을 유지한다.

1. 호스트는 **표시 그룹별 세션**을 연다. `scope`는 그룹 인스턴스, `seq`는 그룹 내 프레임 번호, `channel`은 `frame`이다. 호스트가 이 키에 원본 `time`·`delta`(초), 참여 뷰 목록, 카메라, 크기, 레버, 장치 세대, 자원 판과 공유 예산을 묶는다. 같은 시각만으로 프레임을 합치지 않는다. 첫 뷰 전에 모든 참여자의 수요를 모으고 월드별 입력 판을 고정한다. **세계 42, 입력 41, 진행 중인 하늘 40**이면 A 직후 42가 준비돼도 B 역시 41을 읽고 하늘은 40으로 마친다.
2. 같은 장치·저장소 세대, 월드 세대, 선택된 그래프·자원·입력 조건이 같은 공유 작업은 **그룹 전용 실행 한 번**으로 먼저 처리한다. 수요는 합집합, 예산은 그룹에 주어진 한 값이다. 뷰 수만큼 더하지 않는다. 카메라·크기처럼 뷰마다 다른 의존성이 있으면 전용으로 분리한다. 공유 필수 선언과 충돌하면 실행 전에 거절한다. 그룹을 거치지 않는 기존 호출에는 다중 뷰 공유의 새 보증을 적용하지 않는다.
3. 공유 갱신이 없으면 기존 완성본을 쓴다. 갱신 제출이 성공하면 그 시점의 마지막 완성본을 모든 뷰에 고정한다. 이후 뷰별 세션이 자기 예산과 이력으로 실행한다. B의 제출이 명백히 거절되고 재시도가 안전하면 B만 재시도한다. 공유 진척과 A는 유지한다. 공유 제출 자체가 실패하면 그룹의 전용 작업을 시작하지 않는다. 이 방식은 공유 작업이 있는 프레임에서 추가 제출 비용이 들 수 있다.
4. [scheduleFrame](../../../packages/rendering/src/compile/schedule.ts)은 여전히 유일한 주기 결정자다. `everyFrame`은 유효 요청마다, `frequency`는 첫 결과와 `floor(time × hz + 1e-9)` 구간 변화, `onChange`는 첫 결과 또는 지정한 실제 입력값 변화, `onDemand`는 활성 독자의 첫 수요 또는 해당 입력·레버·외부 자원의 무효화, `once`는 완성본 부재를 검사한다. 렌더러가 선택·보류 이유를 기록한다. Execution에는 프레임 요청 하나만 둔다.
5. 분할 시작 때 입력·레버·의존 자원 판을 고정한다. 최초 완성본은 `cycleBudget = 0`이어도 전부 만든다. 이 비용을 별도로 센다. 이후에는 채택한 부분 수만 차감한다. 다른 진행 중인 독자가 붙잡은 결과는 교체하지 않는다. 중간 복사본은 비공개다. 마지막 부분을 채택했을 때만 완성본이 바뀐다. 보간은 유효한 완성본끼리 하며 카메라 컷·세대 변경을 넘지 않는다.
6. 재계획은 동일한 이전 스케줄과 고정 입력에서 후보만 다시 만든다. `commit`이 마지막 후보를 제출하고 성공 시 스케줄·자원 참조를 교체한다. [R5](evidence.ko.md#R5)의 `scene.upload`처럼 반복될 수 있는 준비는 격리된 저장소나 덮어써도 안전한 대상으로 제한한다. 외부 통지·누적 쓰기는 준비에서 하지 않는다. 제출 거절 시 채택 0회, 오염 가능 자원은 무효화한다. 성공 여부가 불명확한 제출에는 `retry: false`를 쓴다. 장치 손실 시 저장소 세대를 바꾸고 마지막 게시본을 재업로드한다. 월드를 다시 실행하지 않는다.

## 8. 정지·해제·복원 순서

- `setPaused`는 확정 단위 사이에서 적용한다. `inherit`은 부모 정지를 따르고 `independent`는 별도 시계로 계속한다. 같은 시계에 서로 다른 정지 정책을 요구하면 연결을 거부한다. 정지된 시계의 요청은 소비하지 않는다. 호스트가 실제 정지 시간을 빼고 논리 목표를 준다. 10,000 µs에 멈춰 1초를 보내도 다음 기한은 16,667 µs다.
- 일시정지와 소유권은 별개다. 종료하면 신규 요청 차단 → 세대 만료와 미결 후보 취소 → 구독 해제 → 소비자부터 역의존 순서로 자식·세션·판 참조 해제 → 마지막 소유자가 자원 해제 순으로 진행한다. 제출된 자원의 실제 반환은 장치의 안전한 시점까지 미룬다. `dispose`는 여러 번 호출해도 한 번만 정리한다. 월드 종료 뒤에도 남는 뷰는 처음부터 별도 소유 범위에 두고 연결을 끊는다.
- 저장은 미결 준비가 없는 확정 경계에서만 허용한다. 기존 월드 형식은 유지하고 추가 상태에는 버전 1과 계획·등록 버전을 둔다. 시각과 위상, 밀린 목표, 정지·중단 경계, 요청·실행 순번, 입력과 사건 위치, 지연 판, 누적값, 소유자의 복구 자료를 보존한다. 미지원 외부 프로세서·사용자 대수는 [world.unsupported](../../../packages/engine/src/worlds/snapshot.ts)를 유지한다. 저장 계약이 없는 실행기도 거절한다.
- 복원은 계획을 검증한 뒤 새 세대로 열고 저장된 참조를 새 세대에 다시 연결한다. 외부 효과를 재발행하지 않는다. 이전 세대의 지연 통지·구독·장치 결과가 새 판을 바꾸면 실패다. GPU 이력은 복원하지 않는다. 한 뷰를 닫아도 다른 뷰의 참조와 월드 세션은 살아 있다.

<a id="reuse"></a>

## 9. 새 의미의 범위와 독립 예제

[헌법 5.1절](../../../rules/constitution/README.md#51-기본-연산의-설계-원칙)과 [15.1절](../../../rules/constitution/README.md#151-새로운-기능의-도입-절차)에 따라 `library.expand`·`composeResult`로 호출을 전개하고 `checkConnection`·`atTick`으로 기존 포트와 게임 내 표본화를 처리한다. 기한은 `frequency`, 계산은 `operation`·`field`, 상태 보존은 각 소유자, 패스·수요·보간은 기존 렌더 그래프를 쓴다. 이 조합만으로는 **호출 전에 선택한 판을 실패 뒤에도 유지하고, 성공한 소비자만 다음 구간으로 전진시키는 일**을 표현할 수 없다.

새 선언은 `Unit`과 그 입력 관계 `Read`에 한정한다. `Group`은 경로와 포트를 연결해 다시 조립하는 합성이고 `Ticket`·`Receipt`는 실행 프로토콜이다. `onFrame`은 `request` 채널의 편의 표기다. 별도 월드 틱·화면 Hz·합계·GPU 연산을 추가하지 않는다.

| 헌법 기준 | `Unit` | `Read` |
| --- | --- | --- |
| 원자성 | 조건에 맞춰 등록 작업 한 개를 요청한다. | 한 입력의 시점 또는 구간을 선택한다. |
| 독립성 | 외부 요청이나 수동 시계로 실행한다. | 생산자의 자료형과 장치를 몰라도 판을 고른다. |
| 합성 가능성 | 그룹 출력을 상위 그룹에 다시 연결한다. | 앞선 계산 결과를 다음 작업의 입력으로 쓴다. |
| 직교성 | 실행 조건을 바꿔도 계산식은 유지된다. | 선택과 단위 변환을 별도로 검사한다. |
| 비중복성 | 기존 `when`만으로 외부 실행의 준비·취소·확정을 추적할 수 없다. | 기존 값 조회나 `subscribe`만으로 실패한 소비자의 구간을 복원할 수 없다. |
| 예측 가능성 | 요청·실행·재시도를 구분한다. | `<`, `≤`, `=`, `(last,t]`로 경계가 정해진다. |
| 분석 가능성 | 등록 계약에서 쓰기·효과·실행 역량을 검사한다. | 참조에서 순환·필요 이력·시간 대응을 검사한다. |

**다른 사용처**. 계량기 측정 사건을 8 Hz로 묶어 사용량을 합산한다. 수동 입력 `(10000,4), (125000,9), (125001,5), (250000,8)`은 첫 두 구간에서 각각 13이다. 첫 구간 저장을 한 번 거절하면 그 소비자만 같은 두 건을 재시도한다. 두 번째 구간의 값이 같아도 성공한 구간은 두 개다. 별도 소비자의 커서는 영향을 받지 않는다.

```ts
import { frequency } from 'everlight-engine/composition'
const meter = {
  version: 1, sources: { readings: { clock: 'manual', contract: 'meterEvent' } }, maps: {},
  root: {
    kind: 'group', id: 'meters', pause: 'inherit', inputs: { events: { port: 'readings' } },
    children: [{
      kind: 'unit', id: 'total', clock: 'manual', when: frequency(8), work: 'sumReadings',
      reads: { rows: { from: { port: 'events' }, mode: 'windowOf' } }
    }],
    outputs: { usage: { child: 'total', port: 'sum' } }
  }
} satisfies ExecutionDocument
const batch = {
  scope: { id: 'meterA', generation: 1 }, seq: 1, clock: 'manual', through: 250000,
  inputs: [10000, 125000, 125001, 250000].map((at, i) => ({
    scope: { id: 'sensor', generation: 1 }, source: ['readings'],
    clock: 'manual', at, revision: i + 1
  })), cuts: {}
} satisfies ExecutionRequest
// @ts-expect-error 지연 읽기에는 초기값이 있어야 한다.
const noSeed: Read = { mode: 'before', from: { port: 'usage' } }
// @ts-expect-error 세대 없는 범위는 완료 통지에 사용할 수 없다.
const noGeneration: Scope = { id: 'meterA' }
// @ts-expect-error 준비가 끝났어도 소유자의 확정 통지가 필요하다.
const notCommitted: Receipt = { status: 'ready', outputs: [] }
declare const turn: Turn
declare const refused: Refusal
const failed: Notice = { turn, receipt: refused, outputs: [] }
// @ts-expect-error 실패한 실행은 외부에 판을 공개할 수 없다.
const leaked: Notice = { turn, receipt: refused, outputs: batch.inputs }
```

**02에서 실행할 수 있는 부분**은 문서 속 타입과 기존 시간·합계 연산이다. 저장소 루트에서 `npm run build:core` 후 실행한다. 두 TypeScript 블록을 임시 모듈 하나로 검사한 뒤 자동 삭제한다. 거부 예제 4개가 잘못 허용돼도 실패한다. 구간은 독립적으로 골라 기존 연산에 준다. 새 세션의 실패·재시도 검사는 03에서 수행한다.

```sh
python3 - <<'PY'
from pathlib import Path
from tempfile import NamedTemporaryFile
import re, subprocess
doc = Path('docs/features/execution/contract.ko.md').read_text()
blocks = re.findall(r'^```ts\n(.*?)\n```$', doc, re.M|re.S)
assert len(blocks) == 2
with NamedTemporaryFile(mode='w', dir='.', suffix='.mts') as f:
    f.write('\n'.join(blocks))
    f.flush()
    subprocess.run(['node_modules/.bin/tsc', '--ignoreConfig', '--strict', '--noEmit',
        '--module', 'NodeNext', '--target', 'ES2023', '--skipLibCheck', f.name], check=True)
print('contract types PASS')
PY

node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { frequency } from './packages/engine/src/composition/index.ts'
import { frequencyOf, advanceFrequency } from './packages/engine/src/composition/frequency.ts'
import { compile, inputs, collection, field } from './packages/engine/src/operation/index.ts'
const rate = frequencyOf(frequency(8), [])
const cursor = { due: 0, phase: rate.bias }
const data = [[10000,4], [125000,9], [125001,5], [250000,8]]
const schema = { rows: z.array(z.object({ amount: z.number() })) }
const plan = compile(collection.sum(inputs(schema).rows, field('amount')), {inputs:schema}).value
for (const [i, values] of [[1,[4,9]], [2,[5,8]]]) {
  const last = cursor.due
  advanceFrequency(cursor, rate)
  assert.equal(cursor.due, i * 125000)
  const rows = data.filter(([t]) => last < t && t <= cursor.due).map(([,amount]) => ({amount}))
  assert.deepEqual(rows.map(r => r.amount), values)
  const session = plan.open({inputs:{rows}}).value
  assert.equal(session.read(), 13)
  session.dispose()
}
console.log('meter PASS')
JS
```
