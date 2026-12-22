# 선언형 테스트 프레임워크 구현 기록

[실행 지시서](../testing-framework-development-prompt.ko.md) · [피처](../features/testing-framework/README.md)

## 기준선

- 시작 커밋은 `da5f0915`이다. Node.js 24.18.0, npm 11.16.0을 사용한다. 로컬 증거 디렉터리는 `artifacts/testing-framework/20261222-1753/`이다. `baseline-status`에 이전 변경을 기록했다. 다른 작업의 월드·컨텍스트·예제·스키마 수정은 별도 관리한다.
- 개발 명세의 피격 예제를 그대로 실행하면 종료 코드 0이다. 입력만 −20으로 바꾼 임시 사본에서는 재생 일치 검사가 통과하고 Node의 배열 대조가 기대 70, 실제 80으로 실패했다. 종료 코드 1과 차이를 `negative.log`에 기록했다.
- 변경 전 `node --import tsx --test tests/composition-algebra.test.ts tests/composition-trials.test.ts tests/composition-replay.test.ts tests/composition-snapshot.test.ts`는 종료 코드 0, 통과 20, 실패·건너뜀 0이다. 근거는 `baseline.log`다.

## 진행 상태

- **B1 통과** — `tests/testing-world.test.ts`의 `B1: a reproducibly wrong hit`에서 최초 실패 위치, 시드, 범위 검사와 정상·대기 열을 확인했다. 모듈 생성 전 종료 코드 1(`b1-red.log`), 구현 후 통과 1(`b1.log`), 관련 회귀 포함 통과 21, 실패·건너뜀 0(`b1-regression.log`)이다.
- `src/engine/testing/`에 게임의 수식 컴파일러와 리플레이를 이용한 선언·판정·보고서를 추가했다. `npm run check`, `npm run build:core` 및 `everlight-engine/testing`에서 `runTests` 가져오기는 종료 코드 0이다.
- A1~A4, B2~B3, C1~C3, D1~D3은 남아 있다. 다음 명령은 `node --import tsx --test tests/testing-calculation.test.ts`다.

### A1~A3 · 순수 계산과 합성

- `src/engine/testing/calculation.ts`와 `tests/testing-calculation.test.ts`에서 A1 행별 판정과 순수 실행, A2 중간 계약, A3 재합성을 검증했다. 초기 모듈 미구현 오류는 `a-red.log`, 네 시험과 B1·기존 연산 검사를 합친 통과 9, 실패·건너뜀 0은 `a-regression.log`에 있다. V8 호출 기록에서 순수 실행에 시뮬레이션과 렌더러가 없고 대조군에는 시뮬레이션이 나타난다.
- 동시 작업 중인 월드·로컬라이징 파일에서 전체 검사 오류가 발생했다(`check-a.log`). 테스트 프레임워크의 독립 타입 검사는 종료 코드 0이다(`a-focused-tsc.log`). 전체 검사는 최종 단계에서 새로 실행한다.
- 다음은 `node --import tsx --test tests/testing-validation.test.ts`로 A4를 검증한다.

### A4 · 형식과 원본 위치

- `tests/testing-validation.test.ts`의 A4 세 시험으로 TypeScript·JSON·YAML 결과, 두 텍스트 형식의 실패 위치, 잘못된 선언과 비데이터 입력 거절을 검증했다. 첫 실행에서 초와 밀리초를 암묵적으로 비교하는 문제가 드러났다(`a4-semantic-red.log`). `src/engine/testing/world.ts`에서 게임의 단위 추론을 사용해 거절한다.
- `npm run test:testing` 종료 코드 0, 통과 8, 실패·건너뜀 0(`a4.log`)과 독립 타입 검사 종료 코드 0을 확인했다. 다음은 `node --import tsx --test tests/testing-world.test.ts`에서 B2의 동시각 회복 사례를 추가한다.

### B2 · 같은 시각에 확정된 입력

- `tests/testing-world.test.ts`의 B2 세 시험으로 같은 틱에 체력 100 → −30 → 50으로 변하는 반례를 재현했다. 기존 프레임 끝 관측에서는 통과로 오판했다(`b2-red.log`). `src/engine/composition/{simulation,recording}.ts`의 선택적 `inputSampler`가 발행 묶음을 유지한 채 입력 직전과 직후의 지정 열을 복사한다. 같은 자료를 재생 및 디버거에서 읽을 수 있다.
- `src/engine/testing/`의 불변식은 각 입력 직후를, `expectAfter`는 0부터 센 입력 한 건을, `expectAt`은 해당 틱의 마지막 관측을 검사한다. 틱 사이·입력 내부 단계는 관측하지 않는다. 구독 전달과 스냅샷 동일성, 롤백 후 관측기 무효화도 확인했다.
- 신규·리플레이·실험·스냅샷 시험 종료 코드 0, 통과 27, 실패·건너뜀 0(`b2.log`). 독립 타입 검사 종료 코드 0. 다음은 `node --import tsx --test tests/testing-failures.test.ts`로 B3을 확인한다.

### B3 · 실행과 판정의 실패 구분

- `tests/testing-failures.test.ts`의 B3 네 시험을 추가했다. `src/engine/testing/report.ts`와 실행 계획이 명령별 거부 종류·코드·보호 상태, 미처리 오류, 관측 누락, 실행 중단과 취소를 구분한다. 전달할 결과가 한도를 넘으면 성공한 일부 행을 반환하지 않는다. 누락된 행과 프레임을 결과 스키마로 검출한다.
- 신규·실패 전파·실험 시험 종료 코드 0, 통과 28, 실패·건너뜀 0(`b3-regression.log`). 전체 `npm run check` 재실행도 종료 코드 0(`check-b3.log`)이다.
- 다음은 `node --import tsx --test tests/testing-fixtures.test.ts`로 C1~C3의 컨텍스트 격리와 시계 경계, 정리를 확인한다.

### C1 · 독립 실행과 컨텍스트

- `src/engine/testing/fixture.ts`와 `withContext`가 각 선언의 수치 컨텍스트를 초기 필드에 투영하고 범위를 해제한다. `compileTests(...).replay(id)`로 같은 입력과 시드를 독립 재생할 수 있다.
- `tests/testing-fixtures.test.ts`의 C1 세 시험은 순서를 양쪽으로 바꿔 투영된 초기값과 예약·난수·출력을 단독 실행에 대조하고, 공개 `compileWorlds`에서 실제 정지·재개·해제와 로컬 덮어쓰기를 검증한다. 잘못된 키, 값, 대상은 실행 전에 거절한다.
- 최초 미구현 종료 코드 1(`c1-red.log`), 독립 타입 검사와 신규·월드·컨텍스트·재생 회귀 검사 종료 코드 0, 통과 34, 실패·건너뜀 0(`c1-regression.log`). 다음 명령은 `node --import tsx --test tests/testing-time.test.ts`다.

### C2 · 가상 시계와 사건 횟수

- `tests/testing-time.test.ts`의 C2 두 시험은 10초 버프의 0·9·10·11초 값과 만료 횟수, 초당 네 차례 일어나는 수확의 매 틱 값과 사건을 검사한다. 1초와 0.125초 관측 격자에서 관측 수는 5와 9이고 수확 수는 모두 4다. 잘못된 만료 기대 횟수 2에는 실제 1을 보고한다.
- `src/engine/testing/{schema,report,world}.ts`에 실험과 같은 사건 스키마, `expectCount`, 발행 묶음의 마지막 관측 위치, 누락·예산 검사를 추가했다. 최초 미구현 종료 코드 1(`c2-red.log`), 타입 검사와 관련 회귀 종료 코드 0, 통과 46, 실패·건너뜀 0(`c2-regression.log`).
- 다음 명령은 `node --import tsx --test tests/testing-lifecycle.test.ts`다.

### C3 · 자원 소유와 정리 실패

- `tests/testing-lifecycle.test.ts`의 C3 네 시험이 버전과 의존성이 선언된 가짜 프린터로 성공·불일치·실행 오류·취소 뒤의 구독, 예약 출력, 실행기와 대체 의존성 해제를 검사한다. 구독자가 없는 재생과 관측을 켠 실행의 스냅샷·난수·출력 순서를 비교했다.
- 정리 오류가 취소를 덮고, 사전 취소 시 행 ID와 시드가 누락되는 실패를 먼저 확인했다(`c3-red.log`, `c3-identity-red.log`). `src/engine/testing/{index,calculation,world}.ts`에서 원 판정과 `test.cleanup`을 함께 보고하고 취소한 행도 식별한다.
- 독립 타입 검사와 관련 회귀 종료 코드 0, 통과 42, 실패·건너뜀 0(`c3-regression.log`). A1~C3의 열 가지 조건을 검증했다. 다음 명령은 `node --import tsx --test packages/cli/tests/testing.test.ts`다.

### D1 · Verb-First CLI

- `packages/cli/src/testing.ts`를 기존 레지스트리와 패키지 빌드에 연결했다. 목록, 검증, 실행, 단일 ID와 `test.row` 선택, 저장한 보고서 검증을 지원한다. `docs/features/testing-framework/examples/`의 두 YAML은 입력 한 곳만 다르다.
- `packages/cli/tests/testing.test.ts`의 D1 세 시험에서 실제 프로세스의 정상 묶음 종료 코드 0, 일부 실패·단독 실패·잘못된 선언·없는 ID 종료 코드 1, JSON 한 줄과 사람이 읽는 출력을 확인했다. 첫 차이는 `hit`의 500000 µs, 커서 1, `Player.hp` 기대 70, 실제 80, 조건 34행과 입력 24행이다.
- 등록 전 `resource.unknown`(`d1-red.log`), 등록 후 CLI 타입 검사와 관련 회귀 종료 코드 0, 통과 33, 실패·건너뜀 0(`d1-regression.log`, `d1-human.err`). 다음 명령은 `node --import tsx --test packages/cli/tests/testing-parity.test.ts`다.

### D2 · 독립 대조와 공개 스키마

- `packages/cli/tests/testing-parity.test.ts`의 D2 세 시험이 계산 행의 고정 기대값·선택·재실행, 기존 `run trials`와 `verify recording` 및 `replay recording`, SDK·CLI 스키마 일치를 확인한다. 결함 입력에서 기존 도구는 [100, 80, 80]을 관측하고 재생 검증은 성공한다. 테스트는 기대 70과의 차이로 실패한다.
- `src/engine/schemas/index.ts` 표준 형식에 `tests`, `testReport`를 추가하고 `docs/*.schema.json`과 `tests/testing-schemas.mjs`를 연동했다. 등록 전 미인식(`d2-red.log`)을 확인했다. `npm run test:schemas` 종료 코드 0, Go에서 스키마 66개 컴파일, 유효 80개와 무효 151개 판정 일치(`d2-schemas.log`). CLI 타입 검사와 관련 회귀 종료 코드 0, 통과 22, 실패·건너뜀 0(`d2-regression.log`).
- 다음은 격리 작업본에서 `npm run package:core`와 `npm --prefix packages/cli run test:consumer`를 실행해 D3을 검증한다.

### D3 · 설치된 두 패키지

- 격리 사본에서 `npm run package:core`와 `npm --prefix packages/cli run build`로 새 배포본을 만들었다. 처음에는 npm 캐시 쓰기 제한이 있었고 권한을 적용한 재시도는 종료 코드 0이다. 기존 CLI 안내서의 저장소 밖 링크로 설치 검사가 중단돼 월드와 녹음 예제도 배포하고 같은 명령을 검사하도록 했다.
- `packages/cli/tests/testing-consumer.mjs`의 `verifyTesting`은 임시 설치 경로와 빌드 파일을 대조하고 [공개 SDK 예제](../features/testing-framework/examples/health.mts)를 타입 검사한 뒤 파일 읽기를 임시 프로젝트로 제한해 실행한다. `D3 PASS`를 확인했다(`d3-consumer-retry.log`). 별도 임시 소비자에서도 정상·결함·단독 재시도의 종료 코드 0·1·1, SDK와 CLI 보고서 일치를 확인했다(`d3-smoke.log`, `d3-smoke-*.json`).
- [안내서](../features/testing-framework/README.md)의 계산 행 예제와 설치된 CLI 명령도 실행했다. [개발 명세](../features/testing-framework/development.ko.md)에 관측 보장과 헌법 5.1·15.1절의 판단 근거를 남겼다.
- 첫 사본의 전체 타입 검사 때 동시 작업인 `context-tools` 소스가 아직 없었다. 현 작업본에는 이 모듈이 추가되었다. 새 사본에서 `npm run check`부터 지시한 전체 검증을 다시 실행한다.

### 추가 검증 · 보고서 내부 누락

- 첫 전체 검사에서 복사 시점에 없던 멀티 월드 예제와 제외된 로컬 Megascans 자료를 찾았다. 현재 작업본의 `31b5b905` 예제와 원래 자료를 반영해 관련 10개 및 루트 1,996개 전부 통과, 실패·건너뜀 0을 확인했다(`final-recheck-fixtures.log`, `final-root-refreshed.log`). 코어 소비자 검사도 종료 코드 0이다(`final-consumer.log`).
- 보고서 길이를 유지하면서 행 ID, 틱, 입력 커서와 관측 값만 지우면 검증에 성공하던 A1·B3 반례를 확인했다(`report-integrity-red.log`). `src/engine/testing/schema.ts`와 `world.ts`에서 월드의 `columns`와 전후 관측을 대조하고 계산 단계별 반환값도 검사한다. 공개 JSON 스키마에서 프레임·사례의 필수 항목을 나눴다.
- `npm run test:testing` 27개, CLI 및 스키마 관련 11개 통과, 실패·건너뜀 0, 독립 타입 검사 통과. Go 스키마 66개 컴파일, 유효 80건과 무효 155건의 판정 일치(`integrity-*.log`). 최종 명령은 변경한 소스와 스키마를 격리 사본에 다시 복사한 뒤 `npm run check`부터 재실행한다.

### 추가 검증 · 범위 위반의 실제 값

- B2의 범위 조건이 실패할 때 일반 논리식 결과만 있어 별도로 관측 열을 찾아야 했다(`interval-red.log`). `src/engine/testing/checks.ts`가 같은 필드에 대한 양쪽 경계를 확인한 경우 원래 조건과 함께 `Player.hp`, 기대 `[0, 100]`, 실제 `-30`을 보인다. 진단을 위해 호스트 연산을 다시 실행하지 않는다.
- `tests/testing-world.test.ts`를 포함한 `npm run test:testing`은 종료 코드 0, 통과 27, 실패·건너뜀 0이다(`interval.log`). 독립 타입 검사도 통과했다. 이 변경까지 반영한 전체 검증을 진행한다.

### 최종 회귀 검사 · 등록 명령과 자동완성

- 격리 사본에서 `npm test`는 통과 1,999, 실패·건너뜀 0이다. `npm run test:consumer`도 종료 코드 0이고 공개 예제 6개와 독립 프로세스의 복원 검사를 통과했다(`verified-root.log`, `verified-consumer.log`).
- CLI 전체 검사에서 `completion follows the executable registry and never runs extensions`가 실패했다(`completion-red.log`). `63028e2a`에서 등록한 읽기 전용 `preview context`와 `preview source`의 실행 효과가 다르다. `packages/cli/tests/completion.test.ts`에서 원래의 시뮬레이션 후보 두 개를 유지하고 각 후보를 등록 연산으로 해석해 별칭·효과·정렬을 확인한다. 결함 선언을 실행하지 않고 `run test`와 별칭 및 두 ID도 제안하는지 검사한다.
- 자동완성 단독 1건, `node --import tsx --test packages/cli/tests/context.test.ts`의 실제 컨텍스트 실행 2건 통과, 실패·건너뜀 0, `npm --prefix packages/cli run check` 종료 코드 0(`completion-verified-results.tsv`). 다음은 `npm --prefix packages/cli test` 전체를 재실행하고 진행 중인 설치본 검사를 확인한다.
