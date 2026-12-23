# 선언형 테스트 프레임워크 구현과 검증

[실행 안내](../features/testing-framework/README.md) · [인수 조건](../testing-framework-development-prompt.ko.md) · [설계 근거](../features/testing-framework/development.ko.md)

## 기준선과 범위

- 시작 커밋 `da5f0915`에서 Node.js 24.18.0과 npm 11.16.0을 사용했다. 시작 시점의 변경과 스테이징은 `baseline-status`에 기록했다. 로컬 로그와 산출물의 기준 경로는 `artifacts/testing-framework/20261222-1753/`이다.
- [기존 피격 예제](../features/testing-framework/development.ko.md)를 그대로 실행하면 종료 코드 0이다. 입력만 −20으로 바꾼 임시 사본은 재생 일치를 통과하고 Node의 배열 비교가 70과 80의 차이로 종료 코드 1을 반환했다(`negative.log`).
- 변경 전 `node --import tsx --test tests/composition-algebra.test.ts tests/composition-trials.test.ts tests/composition-replay.test.ts tests/composition-snapshot.test.ts`는 종료 코드 0, 통과 20, 실패·건너뜀 0이었다(`baseline.log`).
- 전체 검증의 기준은 `644e7d33`과 그 시점의 작업본이다. 동시 작업의 미커밋 파일도 검증 사본에 포함했다. 기존 빌드와 로그는 복사하지 않았다. CLI 전체 재검사에는 자동완성 시험만 `21d1c1e4`로 갱신했다. 관련 파일 31개를 해시로 대조했다(`rerun-snapshot.log`). `verified-status`, `verified-head`, `verified-files.sha256`에 기준을 남겼다. 시험에 필요한 로컬 Megascans 자산도 포함했다.
- [코어](../../src/engine/testing/index.ts)와 [CLI](../../packages/cli/src/testing.ts)는 같은 컴파일·판정 경로를 사용한다. 입력 전후 관측은 [시뮬레이션](../../src/engine/composition/simulation.ts)과 [재생 순회](../../src/engine/composition/recording.ts)에 선택적으로 연결했다. [표준 스키마](../../src/engine/schemas/index.ts)에서 선언과 결과를 찾을 수 있다.
- 명세 1~2단계를 구현했다. 컨텍스트는 사례의 초기값에 투영한다. 불변식은 관측한 경계에서만 판정한다. 범용 시나리오와 자동 입력 생성·축소, 대규모 측정과 장애 주입, 에디터·AI 통합은 3~6단계에 남아 있다.

## 13개 인수 조건

A~C는 `verified-new-core.log`, D1~D2는 `verified-new-cli.log`, D3는 `verified-cli-consumer.log`, `verified-smoke.log`와 `verified-smoke-*.json`에서 확인한다. 각 행의 링크는 대표 시험을 포함한 파일로 연결된다.

| 조건 | 판정 | 대표 자동 시험 | 확인한 내용 |
| --- | --- | --- | --- |
| A1 | 통과 4 | [A1: pure table keeps executing after a wrong middle row](../../tests/testing-calculation.test.ts) | 공격·방어 표의 70·0·0, 한 행만 실패한 뒤 계속 실행, V8의 시뮬레이션·렌더러 미호출, 취소 행 식별 |
| A2 | 통과 1 | [A2: a named intermediate contract identifies the first mismatch without repeating operations](../../tests/testing-calculation.test.ts) | 150 대신 160을 내는 저항 단계와 경로를 확인하고 최종 계약만 있을 때 원인 단정을 피한다. |
| A3 | 통과 1 | [A3: shared checks and derived inputs leave original declarations reusable across domains](../../tests/testing-calculation.test.ts) | 체력과 재고에 범위 조건을 재사용하고 파생 입력과 조건이 원본에 영향을 주지 않는다. |
| A4 | 통과 3 | [A4: TypeScript, JSON and YAML produce the same report and point at the authored contract](../../tests/testing-validation.test.ts) | TypeScript·JSON·YAML 판정과 논리 경로, 중복·참조·타입·단위·미등록 연산과 비데이터 거절 |
| B1 | 통과 1 | [B1: a reproducibly wrong hit passes the invariant but fails the independent expectation](../../tests/testing-world.test.ts) | 정상 [100, 70, 70], 대기 [100, 100], 결함 [100, 80, 80]과 500000 µs의 첫 차이 |
| B2 | 통과 3 | [B2: an invalid intermediate value cannot hide behind recovery in the same tick](../../tests/testing-world.test.ts) | 한 틱 100 → −30 → 50에서 첫 입력의 위반을 검출하고 원래 발행 묶음을 유지한다. |
| B3 | 통과 5 | [B3: expected rejections require the exact input, kind, code and protected state](../../tests/testing-failures.test.ts) | 거부 코드·상태 보존, 빈 선택·미처리 오류·관측 누락·중단·취소·예산 초과·부분 보고서 구별 |
| C1 | 통과 3 | [C1: context projections, pending timers and streams stay local in either case order](../../tests/testing-fixtures.test.ts) | A·B의 순서를 뒤집어 컨텍스트·시간·예약·난수·사건을 단독 B와 대조하고 공개 월드에서 정지·해제한다. |
| C2 | 통과 2 | [C2: virtual time applies a buff at zero and expires it exactly once at ten seconds](../../tests/testing-time.test.ts) | 0·9초에는 150, 10·11초에는 100, 만료 1회. 관측 격자가 달라도 수확은 4회, 누적값은 3·6·9·12다. |
| C3 | 통과 4 | [C3: every exit releases subscriptions, pending work, processor and simulation before reuse](../../tests/testing-lifecycle.test.ts) | 성공·기대 실패·실행 오류·취소 뒤의 소유자와 지연 출력 해제, 관측 유무에 따른 스냅샷과 출력 순서 대조 |
| D1 | 통과 3 | [D1: the CLI lists, validates and runs the passing suite in declaration order](../../packages/cli/tests/testing.test.ts) | 목록·선택·재시도·JSON 한 줄·사람이 읽는 파일과 위치, 정상·부분 실패·잘못된 선언·없는 ID의 프로세스 종료 코드 |
| D2 | 통과 3 | [D2: a faulty table row is independently identifiable and rerunnable through both APIs](../../packages/cli/tests/testing-parity.test.ts) | 계산 행 순서와 단독 재실행, 기존 반복 실험·재생 결과, SDK와 CLI의 공개 스키마 일치 |
| D3 | 통과 | [verifyTesting](../../packages/cli/tests/testing-consumer.mjs) | 임시 프로젝트의 로컬 배포 파일, 공개 import 경로, TypeScript 타입과 CLI 결과를 대조한다. |

## 최종 검증

종료는 프로세스 종료 코드다. 건수는 각 명령이 출력한 집계이며 일부 시험은 여러 명령에 포함된다. `—`는 검사기가 개별 시험 수를 출력하지 않았다는 뜻이다. 스키마 검사는 유효한 입력의 승인과 무효한 입력의 거절이 모두 기대에 맞을 때 통과한다.

| 명령 | 종료 | 통과 | 실패 | 건너뜀 | 증거 |
| --- | --- | --- | --- | --- | --- |
| `npm run check` | 0 | — | — | — | `verified-check.log` |
| `npm run build:core` | 0 | — | — | — | `verified-build-core.log` |
| `npm run test:testing` | 0 | 27 | 0 | 0 | `verified-new-core.log` |
| `node --import tsx --test packages/cli/tests/testing.test.ts packages/cli/tests/testing-parity.test.ts` | 0 | 6 | 0 | 0 | `verified-new-cli.log` |
| `npm run test:schemas` | 0 | 80 승인 + 155 거절 | 0 | — | 66개 컴파일, `verified-schemas.log` |
| `npm run test:trials` | 0 | 17 | 0 | 0 | 워커 종료와 취소도 확인, `verified-trials.log` |
| `npm test` | 0 | 1,999 | 0 | 0 | `verified-root.log` |
| `npm run test:consumer` | 0 | 6 | 0 | 0 | 별도 프로세스 복원과 예제 검사도 통과, `verified-consumer.log` |
| `npm --prefix packages/cli run check` | 0 | — | — | — | `rerun-cli-check.log` |
| `npm --prefix packages/cli run build` | 0 | — | — | — | `verified-cli-build.log` |
| `npm --prefix packages/cli test` | 0 | 949 | 0 | 0 | `rerun-cli-test.log` |
| `npm --prefix packages/cli run test:schemas` | 0 | 1,760 승인 + 1,967 거절 | 0 | — | 1,159개 컴파일, `verified-cli-schemas.log` |
| `npm --prefix packages/cli run test:consumer` | 0 | D3, 예제 200개, 링크 156개 | — | — | `verified-cli-consumer.log` |
| `git diff --check` | 0 | — | — | — | `rerun-diff.log` |

### 실제 사용자 경로

- [정상 묶음](../features/testing-framework/examples/health.tests.yaml)은 종료 코드 0, [결함 묶음](../features/testing-framework/examples/wrong-hit.tests.yaml)과 `run test hit`은 각각 1이다. 입력 변화량만 −30에서 −20으로 바꿨다. `hit`의 500000 µs, 입력 커서 1, 시드 12345에서 `Player.hp`가 기대 70, 실제 80이다. `test.mismatch`는 조건 `tests.0.checks.1`(34행 9열)과 입력 `tests.0.recording.inputs.0`(24행 11열)을 가리킨다. 재생 일치와 체력 범위 검사는 모두 통과한다.
- `packages/SHA256SUMS`에 코어와 CLI 배포 파일의 해시를 기록했다. 새 소비자가 두 파일을 오프라인으로 설치하고, 설치 위치와 공개 타입을 확인한 뒤 파일 읽기를 임시 프로젝트로 제한해 [SDK 예제](../features/testing-framework/examples/health.mts)를 실행했다. SDK와 CLI 판정이 세 실행 모두 같다. `verified-smoke-{sdk,good,bad,retry}.json`과 `verified-smoke.log`에서 확인한다.
- `21d1c1e4` 커밋만 풀어 만든 별도 사본에서도 양쪽 타입 검사·빌드, 신규 시험 33건, 자동완성 시험 1건과 배포 파일 설치 검증을 통과했다. `committed-results.tsv`와 `committed-smoke.log`에 결과가 있다. 실제 작업 폴더의 소스 명령과 종료 코드는 `live-commands.tsv`에 기록했다.
- 동시 작업에서 공용 스키마가 확장된 뒤 `0c0854c2` 시점의 작업 폴더에서 양쪽 타입 검사, 스키마 검사, 신규 33건을 다시 실행했다. 코어는 76개 컴파일, 90개 승인과 165개 거절이 일치했다. CLI는 위 표와 같았다. 모두 종료 코드 0이다(`integration-results.tsv`).
- `60fcda26`에서 공용 CLI 패키지에 컨텍스트 예제가 추가됐다. 이 커밋에서도 코어와 CLI를 다시 패키징하고 별도 프로젝트에 설치했다. 신규 33건과 설치 예제 세 가지가 통과했다. SDK 출력도 원래 검증한 배포본과 바이트 단위로 일치했다. `release-results.tsv`, `release-smoke.log`, `packages-60fcda26/SHA256SUMS`에 근거를 남겼다.
- `verified-results.tsv`와 `rerun-results.tsv`에는 소요 시간과 종료 코드가 있다. 로그 폴더의 `node audit.mjs`는 자동 시험 이름, 원본·설치본의 판정, 명령별 결과와 배포 파일 해시를 대조하고 `verification.json`을 만든다.

## 고친 문제와 근거

| 경로 | 처음 확인한 실패 | 해결 및 검증 |
| --- | --- | --- |
| B1 · A1~A4 | 모듈 미구현, 시간 단위가 다른 필드의 암묵적 비교 | `b1-red.log`, `a-red.log`, `a4-semantic-red.log`를 기준으로 기존 연산과 단위 검사기를 연결했다. |
| B2 · B3 | 동일 틱 마지막 값만으로는 중간 위반이 사라졌다. 거부와 보호 상태를 함께 판정해야 했다. | `b2-red.log`와 `b3-regression.log`에서 입력 직후와 확정 시점, 거부·오류 구분을 확인했다. |
| C1~C3 | 컨텍스트·사건 검사 미구현, 정리 오류가 취소를 덮음, 사전 취소 시 행 ID와 시드 누락 | `c1-red.log`, `c2-red.log`, `c3-red.log`, `c3-identity-red.log`. 정리 실패는 원래 판정과 함께 남는다. |
| D1 · D2 | 미등록 리소스와 표준 스키마 누락 | `d1-red.log`, `d2-red.log`. 기존 실험과 재생 검증도 그대로 대조한다. |
| D3 | npm 캐시 쓰기 제한과 설치 경로 밖을 가리키는 CLI 안내서 링크 | 권한을 적용해 재시도했다. 안내서의 월드와 녹음도 CLI에 담고 설치본으로 실행했다. `d3-package.log`, `d3-red.log`, `d3-consumer-retry.log`에 경과를 남겼다. |
| 추가 검증 | 보고서 길이가 같아도 프레임 내부 값이나 행 ID가 빠질 수 있었다. 범위 위반에는 참·거짓만 표시됐다. | `report-integrity-red.log`, `interval-red.log`. 기대 열·전후 값·순서를 검사하고 범위와 실제 값을 표시한다. |
| 동시 작업과 격리 | 초기 사본의 컨텍스트 구현과 월드 예제 파일이 복사 시점에 없었다. 로컬 해안 자료도 처음에 제외했다. | `preflight-check.log`, `final-root.log`의 실패 1개와 건너뜀 1개를 확인했다. 구현과 예제, 로컬 자료를 포함해 전체 검사를 재실행했다. |
| CLI 자동완성 | 전체 첫 실행에서 948건 통과, 1건 실패, 건너뜀 0이었다(`verified-cli-test.log`). `63028e2a`에서 읽기 전용 컨텍스트 미리보기가 등록됐다. | [자동완성 시험](../../packages/cli/tests/completion.test.ts)이 등록 연산의 효과로 후보를 구별한다. 기존 소스 후보 두 개를 유지하고 컨텍스트 별칭과 결함 선언의 ID 탐색을 확인했다. 실제 컨텍스트 명령 두 건과 전체 재검사를 통과했다. |

## 커밋

- `83ba18bd`에서 설계 문서와 기준선을 기록했다.
- `8b1e42c8`, `a55702ad`, `fc1cd5bd`에서 독립 피격 판정과 계산·합성, 선언 검증을 구현했다.
- `44ea3ef5`, `923e840b`에서 입력 경계 관측과 거부·실패 분류를 구현했다.
- `79963b11`, `00a51051`, `5fbea0a3`에서 격리, 사건 관측과 자원 정리를 검증했다.
- `5719fe57`, `75505b39`, `f5854b71`에서 CLI, 외부 스키마 대조와 설치 검증을 연결했다.
- `4744e962`, `644e7d33`에서 손상된 보고서 거절과 범위 진단을 보강했다.
- `21d1c1e4`에서 자동완성의 등록 연산, 테스트 별칭과 사례 ID를 검증했다.

## 완료와 재현

- 인수 조건 13개와 지시한 최종 검사 12개를 모두 실행했다. 미실행과 미해결 실패는 없다. 의도한 결함 입력은 종료 코드 1과 정확한 위치를 반환할 때 인수 시험이 통과한다.
- 마지막 검증 명령은 `git diff --check`이고 종료 코드는 0이다. 검증 기록은 작업 폴더에 보관했다. 원격 푸시와 외부 배포는 하지 않았다.
- 다시 검증할 첫 명령은 저장소 루트의 `npm run test:testing`이다. 사용자 경로는 [실행 안내](../features/testing-framework/README.md)에서 정상 묶음을 실행한 뒤 결함 묶음에서 `hit`만 선택해 확인한다.
