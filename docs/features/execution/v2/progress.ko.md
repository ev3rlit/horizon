# Execution v2 진행 기록

[실행 05 판정](#05-ultra) · [독립 검산과 재현](verification-05.ko.md) · [실행 04 판정](#04-persistent) · [측정과 재현](measurements.ko.md) · [목차](README.md) · [실행 절차](prompt.ko.md) · [공동 진행 기록](integration-progress.ko.md)

## 2026-12-26 · 01 Ultra

**분석 완료.** [EX-01~05의 관측과 결정 후보](evidence.ko.md)를 공동 02에 전달한다. 제품 변경과 새 레벨 제작은 이번 단계에 포함하지 않았다.

- 기준은 `main`의 `86c6b757`, Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2다.
- 시작 시 `git status --short --untracked-files=all`에 기존 수정 24개와 미추적 44개가 있었다. `git diff --stat`은 409줄 추가·61줄 삭제, `git diff --cached --stat`은 비어 있었다. `git log -1 --oneline`으로 기준을 확인했다. 작업 중이던 `AGENTS.md`, 규칙·결정 이력·다른 피처 문서는 현재 작업 트리에서 읽고 보존했다. 실행·월드 소스와 해당 예제에는 기존 차이가 없었다.
- 담당 파일은 이 기록과 [실행 근거](evidence.ko.md), [검증용 스크립트](execution.probe.mts)다. 공동 담당자가 목차와 통합 기록, 공용 빌드를 맡았다. 엔진·예제·설정은 수정하지 않았다.

### 확인한 범위

| 구분 | 기대 | 직접 관측과 판정 |
| --- | --- | --- |
| EX-01 | 기준 실험과 같은 순서, v2의 동률 목표는 최대 차이 1 | 양 등록 순서에서 예산 4는 120/120, 3은 120/60. ID만 바꾸면 우대 대상이 바뀌었다. **편중 재현** |
| EX-02 | 500 ms를 한 번만 공급해 기한 총 120개 보존 | 0 → 1 → 119 → 0턴. 숨김과 배경 한도 0의 공급 차이도 재현했다. **시간 보존 통과**, 보류 사유와 대기량은 공개 정보 부족 |
| EX-03 | 50,000 µs ±1에서 구간 끝 포함, 재전송 무효과 | 첫 소비 50,000 / 50,000 / 66,667. 동일 요청 추가 통지 0. **직접·사전 입력 일치**, 온라인 추가 접수 미지원 |
| EX-04 | 단일 월드 재개 시 커서와 이력 보존 | 50,000 µs에서 한 턴만 처리한 뒤 JSON 복원 시 5턴 일치. **스케줄러 복원 미지원**, tick 0에서도 닫힌 요청과 새 번호의 충돌 재현 |
| EX-05 | 기존 120·60·10 Hz의 동시 확정, 1초 ±1 µs 사건 소비 | 17개 순회 조건에서 확정 3,396건 일치. 첫 소비 1,000,000 / 1,000,000 / 1,016,667. **기존 사건 포트로 검증**, 주행·입수·채집은 미검증 |

### 명령과 원자료

[엔진 사용법](../../../../rules/engine-usage/README.md)에 따라 `node --import tsx packages/cli/src/main.ts` 뒤에 `get guide`, `get api`, `get api --module composition`, `get api --module execution`, `get api --module worlds`, `describe guide language/execution`을 실행했다. `describe api`로 `frequency`, `compileExecution`, `openExecutionWorld`, `createExecutionScheduler`, `ExecutionWorld.advance`, `ExecutionWorld.snapshot`, `ExecutionScheduler.advance`를 확인했다.

공동 담당자가 실행한 `npm run build:core` 성공 후 [재현 명령](evidence.ko.md#재현)을 실행했다. 다음은 같은 셸에서 이어서 확인할 수 있는 명령이다. 7개 파일의 집중 검사 64개가 모두 통과했다. 프로브의 엄격 타입 검사와 포맷 검사도 통과했다. TypeScript 7에서 루트에 `tsconfig.json`이 있는 상태로 개별 파일을 지정한 첫 시도는 TS5112로 거절돼 `--ignoreConfig`와 필요한 옵션을 명시했다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$probe" --trace > "$out/replay.jsonl"
cmp "$out/trace.jsonl" "$out/replay.jsonl"
node_modules/.bin/tsc --ignoreConfig --noEmit --target es2023 --types node --module nodenext --moduleResolution nodenext --skipLibCheck --allowImportingTsExtensions --strict "$probe"
node_modules/.bin/prettier --check "$probe"
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,multi-world-clock,multi-world-snapshot,composition-frequency}.test.ts
```

두 프로세스의 전체 기록은 29행, 1,813,313바이트로 바이트 단위까지 일치했다. 명령이 만드는 임시 폴더 `$out`에 원자료가 남는다. 입력을 담은 스크립트와 아래 SHA-256으로 동일 자료를 재생성할 수 있다.

| 파일 | SHA-256 |
| --- | --- |
| `execution.probe.mts` | `54bfa8c9e524a361fb1f8159b889f832189687d753bc2c1cacdeadfb0e16c334` |
| `examples/rendering/execution/battle.ts` | `c6f61f7c2e4a6514fbc9487136d4985afa050d744cf60d348cd5707c2e71c743` |
| `baseline.sh` | `35bbf3086de9688f0e5522c9705939552f87f3769d53985052653bda447194a3` |
| `baseline` | `b411130f2c8b55dc815faf05a5370bd2c19b6c188834357ef985472659741b41` |
| `trace.jsonl` | `418eaea07343b1313a4da80cea95c3990901d4938be13f4f99192a98fd71cb74` |

[이전 05](../measurements/verification.ko.md)의 성능 결과는 과거 기록으로만 참조했다. 이번 검사는 합성된 시간 차이와 주입 시계를 사용했다. 실제 브라우저 입력, GPU 시간, 04의 비용 측정, 전체 회귀 검사는 수행하지 않았다. JSON 복원은 같은 프로세스에서 새 월드를 열어 검증했고, 새 프로세스 간 스케줄러 복원과 미결 효과·손상 저장본은 후속 대상이다.

### 다음 시작 문장

`docs/features/execution/v2/prompt.ko.md의 공통 지침과 02를 실행해주세요. 예산 배분과 시각 경계, 입력·복원 계약을 확정하고 공동 02에 넘겨주세요.`

양쪽을 함께 진행할 때는 [공동 02](integration-prompt.ko.md)의 시작 문장을 사용한다. 02 완료 조건은 정상·거부·복원 이후의 다음 턴과 수치 한도, 대안 선택 근거, 인계할 생산자 시각·세대·판을 실행 계약과 공동 계약에서 일치시키는 것이다. 04의 측정·중단 기준은 [개발 계획](development.ko.md#04의-실험-한도)을 유지한다.

## 2026-12-26 · 02 Max

**[실행 계약](contract.ko.md)을 확정했다.** 마지막 시도자의 다음 ID부터 다시 배정한다. 미배정 횟수와 선언 우선순위를 먼저 적용한다. 일반 월드의 순서는 유지한다. 실시간 시험에서만 소유자당 보유 2000000 µs·미소비 256건, 해제 1000000 µs·128건을 적용한다. 저장은 턴 사이의 미완료 요청을 포함한다. 외부 효과가 미결이면 거절한다.

- `main` `86c6b757`, 시작 시 추적 변경 26개(+413/−61), 미추적 53개, 스테이징 없음. Apple M1 Max, Darwin 25.2.0 arm64, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2. 작업 전 상태와 CLI 확인은 [공동 기록](integration-progress.ko.md)에 남겼다. 실행 담당 경로는 이 기록과 `contract.ko.md`, 목차다. 엔진 파일은 변경하지 않았다.
- [01 프로브](execution.probe.mts)의 입력 SHA-256 `54bfa8c9e524a361fb1f8159b889f832189687d753bc2c1cacdeadfb0e16c334`, 재실행 `--trace` 29행 `418eaea07343b1313a4da80cea95c3990901d4938be13f4f99192a98fd71cb74`가 01과 같다. 기존 3자리에서 120/60, 500 ms 보류 뒤 0→1→119→0, 8000 µs·tick 0을 신규 등록한 뒤 `execution.request`를 재확인했다. 기존 집중 검사 7개 파일을 렌더링 5개와 함께 실행해 총 134개 통과했다.
- 독립 검산에서 동률 2명·0~4자리와 3명·4자리의 호출마다 누계 차이는 ≤1이다. 3자리는 EWE→WEW, 90/90, 3명은 80/80/80이다. 아래 산식은 03의 비교 기준이다. [공동 기준점](integration-expected.json)에서 입수 출력 판 36과 채집 출력 판 192의 소비·복원 경계를 정했다. 온라인 본문 검증, 실제 순회·스케줄러 복원과 두 월드 실패 주입은 03에 남는다.

```sh
P=docs/features/execution/v2
D=$(mktemp -d)
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx "$P/execution.probe.mts" --trace > "$D/trace.jsonl"
shasum -a 256 "$P/execution.probe.mts" "$D/trace.jsonl"
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
for (const [n,b] of [[2,0],[2,1],[2,2],[2,3],[2,4],[3,4]]) {
  const counts = Array(n).fill(0)
  const calls = []
  for (let i=0; i<60; i++) {
    const order = Array.from({length:b}, (_,j)=>(i*b+j)%n)
    for (const id of order) counts[id]++
    assert.ok(Math.max(...counts)-Math.min(...counts)<=1)
    if (i<3) calls.push(order.map(id=>(n===2?'EW':'abc')[id]).join(''))
  }
  console.log(n,b,calls.join('/'),counts,120*n-60*b)
}
JS
```

다음 실행 단독 시작 문장이다.

`docs/features/execution/v2/prompt.ko.md의 공통 지침과 03을 실행해주세요. 공동 02 계약에 맞춰 EX-01~05의 실행 측을 병렬 구현하고 헤드리스 재생과 회귀 검사를 완료해주세요.`

## 03 Ultra

2026-12-26 KST. **EX-01~05의 고정 입력과 회귀 통과.** [공동 실행 기록](integration-progress.ko.md#03-ultra)의 기준과 동일하다. `main` `86c6b757`에서 시작할 때 추적 파일 27개와 미추적 62개가 있었고 인덱스는 비어 있었다. macOS arm64, Darwin 25.2.0, M1 Max 32 GiB, Node 24.18.0, npm 11.16.0, TypeScript 7.0.2를 썼다.

### 실행과 저장의 경계

| 항목 | 코드와 재현 결과 |
| --- | --- |
| EX-01 | [공통 순회](../../../../packages/engine/src/worlds/scheduler.ts)의 선택적 회전 위치를 [실행 스케줄러](../../../../packages/engine/src/worlds/execution-scheduler.ts)가 출처·우선순위별로 보유한다. 동률인 마지막 시도 다음부터 시작한다. 60회 공급에서 두 월드 예산 3은 120/60 → 90/90, 예산 4는 120/120, 세 월드 예산 4는 120/60/60 → 80/80/80이다. 등록 순서와 이름 변경, 첫 EWE 뒤 WEW, 우선순위 차 60/120과 일반 월드 순회도 확인했다. |
| EX-02 | [TurnClock](../../../../packages/engine/src/worlds/execution-turn.ts)이 기존 `WorldClock`의 소수 잔여를 이용한다. 마감한 요청, 실제 확정 위치, 아직 공급하지 않은 구간을 구분한다. `advance`의 `fund`로 소유자를 지정하고 `funding`과 `attempts`를 기록한다. `replay`에는 기록한 시도 순서를 준다. 가상 시계에서 시간 예산 차단을 재생할 때 벽시계를 다시 읽지 않는다. |
| EX-03 | [입력 큐](../../../../packages/engine/src/worlds/execution-inputs.ts)와 [세션 관찰](../../../../packages/engine/src/execution/observation.ts)을 연결했다. `scheduler.project(id, seconds)`의 인수는 마지막 공급 뒤 장치 시간 차이다. `enqueue(scope, stamps)`로 묶음을 검증한 후에만 호스트가 본문을 공개한다. 1·3·2 도착을 양쪽 이웃과 대조한다. 60 Hz 채집의 999999·1000000·1000001 µs는 각각 120·120·122턴에 소비했다. 마감 뒤 첫 입력은 `execution.lateInput`, 이미 소비한 같은 키의 재전송은 중복이다. |
| EX-04 | [월드 소유권](../../../../packages/engine/src/worlds/execution-owner.ts)과 [월드 저장본](../../../../packages/engine/src/worlds/execution.ts)을 스케줄러 경계에서 확인한다. `snapshot()`을 JSON으로 옮기고 각 월드를 새 세대로 연 뒤 `restoreExecutionScheduler(entries, saved, expected)`에 등록 순서대로 준다. 별도 보관하거나 독립 재생한 접두부가 `expected`다. 입력 본문·표시 미소비 사건·미공급 시간은 호스트 책임이다. 같은 파일을 두 번 읽어 일치시키는 것으로 출처를 검증할 수 없다. |
| EX-05 | [고정 입력 실행기](../../../../tests/fixtures/ford-execution.ts)는 9×9 Field와 `frequency`·`same`·`before`·`windowOf`를 쓴다. 표시 없이 24·60·144 fps로 시간을 나눠 공급하고 0·1턴 예산과 회복을 거쳤다. 별도 세션에서 실제 `realtime` 출처와 `project`로 접수했다. 120 Hz 접지·60 Hz 판정·10 Hz 환경과 입수·이탈·채집·귀환이 [같은 기한에 확정](integration-progress.ko.md#03-ultra)됐다. |

`bounded: true`는 소유자별 선택이다. 보유 시간 2,000,000 µs 또는 미소비 256건에서 추가 공급을 닫고 각각 1,000,000 µs, 128건 이하에서 연다. 직전·경계·직후 입력과 시간, 두 출처 분리, 0예산, 숨김·정지·재개, 부분 실패와 재진입 거절을 검사했다. 거절한 구간의 재공급과 소비 본문 보존은 호스트가 수행한다. 기존 무제한 호출도 유지한다.

### 반복 검사

```sh
D=$(mktemp -d)
E=docs/features/execution/v2
npm run build:core
node --import tsx --test tests/{execution-clock,multi-world-execution,multi-world-execution-scheduler,multi-world-scheduler,multi-world-clock,multi-world-snapshot,composition-frequency}.test.ts
node --import tsx --test tests/{multi-world-execution-inputs,multi-world-execution-restore}.test.ts
node --import tsx "$E/execution.probe.mts" --trace > "$D/execution.jsonl"
shasum -a 256 "$D/execution.jsonl"
npm run sample:execution
```

- 집중 7개 파일 71건, [입력](../../../../tests/multi-world-execution-inputs.test.ts)·[복원](../../../../tests/multi-world-execution-restore.test.ts) 10건. 9개 파일을 다시 합쳐 **81/81**. 기존 예제의 500 ms, 시드 17, 첫 입력 10000 µs, 바람 변경 250000 µs를 그대로 사용했다. [새 프로세스](../../../../tests/multi-world-execution-replay.mjs)에서 저장 위치 1~60 각각의 남은 통지와 상태가 직접 실행과 일치했다.
- tick 0에서 through 8000을 다시 등록하면 순번이 충돌하던 사례를 `world.owner`로 차단했다. 복원 경로에서는 333 µs를 추가해 8333에 첫 턴을 확정한다. through 50000에 0·1턴 진행한 저장본의 나머지는 6·5턴이다. 순서·정책·입력·세대·읽기 위치 변조는 이전 소유자를 바꾸지 않고 거절한다. [입수와 채집 전후](../../../../tests/fixtures/ford-restore.mjs)는 23·119·120턴에서 본문과 미소비 사건까지 검사했다.
- 같은 프로브의 SHA-256은 01 `418eaea07343b1313a4da80cea95c3990901d4938be13f4f99192a98fd71cb74`에서 03 `0d38a59628adc5333def8bf4ce3d3951c848fe37c08e7d6c396bf77a6a2fbe6a`로 바뀌었다. 순번과 재등록 거절을 반영한다. [공동 입력과 실제 요청별 해시](integration-progress.ko.md#03-ultra)를 함께 대조한다.

구현 작업을 나눠 진행했다. CPU 코어 간 병렬 실행이나 처리량 향상은 검증하지 않았다. 다음은 비용 측정이다.

`docs/features/execution/v2/prompt.ko.md의 공통 지침과 04를 실행해주세요. 동일한 기록으로 실시간 비용과 꼬리 지연을 측정하고 정해진 한도 안에서 개선해주세요.`

## 04 Persistent

[측정 원자료와 재현 명령](measurements.ko.md) · [공동 측정과 개정](integration-measurements.ko.md)

- 2026-12-26 UTC, Apple M1 Max 10코어·32 GiB, Node 24.18.0, TypeScript 7.0.2. 시작 `86c6b757` 위 미커밋 03의 65개 파일을 확인하고 작업본을 분리했다. 실행 측정이 끝난 뒤 렌더링으로 넘어갔다.
- 같은 03과 세 후보를 각각 새 프로세스 AB·BA 8쌍으로 측정했다. 주 지표는 두 월드의 정순 예산 3 배분이다. 구간 재사용과 출력 판 재사용은 통합 p95 한도를 넘겨 기각했다. [실행 레인](../../../../packages/engine/src/execution/lane.ts)의 불변 기록을 만드는 순회를 줄인 마지막 후보는 p50 개선율 중앙값 12.20%, 8승, p95 초과 0쌍이었다. 통합과 단독 예산 1의 p95 초과는 각 1쌍이다. 다음 시각 조회는 2.35% 느려졌다.
- 03의 빌드·실행 검사와 동일한 명령에 [중첩 불변성 검사](../../../../tests/execution-clock.test.ts)를 포함했다. 82건, 공동 9건과 예제 11항목이 통과했고 `execution.probe.mts --trace`와 연결 이력 8종의 해시가 03과 같았다. 독립 검산 도구는 `examples/rendering/execution/measure/{prepare-v2,paired-v2,profile-v2,audit-v2}.mjs`와 `realtime.ts`다. 측정한 셋 중 세 번째 변경만 적용했다.

`docs/features/execution/v2/prompt.ko.md의 공통 지침과 05를 실행해주세요. 실행 순서와 복원 결과를 독립 검산하고 회귀 수정 후 공동 05에 넘길 판정을 남겨주세요.`

## 05 Ultra

**EX-01~05의 고정 입력 기능은 공동 검증에 인계 가능하다.** 2026-12-27 KST, Darwin 25.2.0 arm64, Apple M1 Max, Node 24.18.0. 공동 시작 시 `main` `7a650d61` 위의 기존 변경 102개와 미추적 495개, 빈 인덱스를 확인했다. 미커밋 실행·월드 소스는 04 채택본과 같았다. 제품 코드와 측정 자료를 보존했다.

- [독립 검산과 명령](verification-05.ko.md)에서 [실행 이력](verification-05.mjs)과 [비용 표본](verification-05.cost.mjs)을 분리했다. 29개 이력 중 순회 17조건의 확정 3,396건, 저장 경계 60개, 공동 명령 8건과 확정 125행이 일치했다. 편중·명령 누락·소비 누락·커서 손상·구세대 출력 다섯 건과 잘못 집계한 표본 세 건을 모두 검출했다.
- 집중 9개 파일 82건과 별도 프로세스 복원을 통과했다. 04의 원본 256개 프로세스를 재집계해 후보 1·2 기각, 3 채택을 확인했다. 예산 3 배분 p50은 12.20% 개선했다. 통합 개선 0.33%는 대조군 변동 범위에 있고 다음 기한 조회는 2.35% 느려졌다. 추가 계측과 실기 주행은 하지 않았다.
- [공동 05](integration-progress.ko.md)에 같은 입력·소비·확정 기록을 넘겼다. 공용 빌드·전체 검사와 다른 피처의 반영 여부, 기술 데모 착수 판단은 공동 기록에 남긴다. 후속 실행 변경을 검증할 때는 `node --import tsx docs/features/execution/v2/execution.probe.mts --trace`로 같은 계열의 이력을 다시 수집한다.
