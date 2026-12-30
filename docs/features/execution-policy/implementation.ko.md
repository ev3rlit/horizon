# Execution Policy · 03 Ultra 구현 및 검증 결과

2026-12-30 · [통합 계약](contract.ko.md) · [자원 계약](resources.ko.md) · [인수표](verification.ko.md#acceptance) · [사용법](../../guides/architecture/multicore.ko.md) · [다음 단계](development.ko.md#measure)

**P0부터 P4까지 연결했다.** 설치 패키지로 Node와 일반·격리 Chrome에서 월드와 독립 Execution을 함께 실행했다. 세 환경에서 직렬 결과와 저장본이 일치했고, 계산 후 응답을 잃어도 마지막 공개 지점에서 재개할 수 있었다. 저장소 전체 공개 API 분류 검사는 기존 미분류 427건으로 실패했다. 아래에 이번 변경의 검사와 분리해 기록했다.

## 적용 범위

- [정책 선언](../../../packages/engine/src/cpu/policy.ts)을 프로젝트, [파생 플랜](../../../packages/engine/src/execution/policy-plan.ts), 요청에 합성한다. 가까운 전략이 우선하며 상위 자원 제한은 계속 적용된다. 등록 함수는 ID·버전·매개변수 스키마로 연결한다. 컴파일 시 함수 실행이나 워커 생성은 없다.
- [표준 호스트](../../../packages/engine/src/execution/policy-host.ts)는 열 때 가용 CPU를 확인한다. 기본 적응형은 논리 CPU 한 자리를 남기고 최대 16개까지 고려한다. 분리할 작업이나 진입점이 부족하면 로컬로 실행한다. 동기 호출과 저수준 풀의 기존 동작은 유지했다.
- [공동 배분](../../../packages/engine/src/execution/policy-allocation.ts)과 [CPU 루트](../../../packages/engine/src/cpu/internal.ts)가 같은 예산에서 슬롯과 바이트를 확인한다. `openTogether`는 전부 준비된 뒤 세션을 반환한다. [학습 이력](../../../packages/engine/src/execution/policy-history.ts)은 유효한 관측을 다음 열기에 반영한다.
- 워커와 호스트가 모두 `cpu.reuse()`를 선택하고 정리가 확인된 경우에만 포트를 재사용한다. 세션마다 새 예약과 세대로 시작한다. 기본 유휴 기한은 30초다. 빌린 루트의 종료 책임은 소유자에게 있다.

## 인수 결과

[제품 및 회귀 시험 174건](03/results/tests.txt)과 [설계 시험 38건](03/results/design.txt)이 모두 통과했다. 건너뛴 시험은 없다. 아래 ID의 입력과 기대값은 [02 인수표](verification.ko.md#acceptance)에 고정했다. 각 행에 연결한 테스트의 단언에서 첫 차이를 재현할 수 있다.

| ID     | 실제 관측과 판정                                                                                                                                                                                                                                  | 근거                                                                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| P0.1~2 | 통과. 무정책 게임 IR·해시·월드 및 배치 저장본·공개 순서·오류가 P0와 바이트 단위로 일치했다. 자동은 풀 생략 시 `no-pool`, 무프로필 연결 시 `unmeasured`였다. 구 응답기는 해제 뒤 다음 예약의 요청 1을 거절했다. 01 파일 38개의 SHA-256이 일치했다. | [기존 호출](03/baseline/current.txt) · [직렬 대조군](03/baseline/serial.json) · [원자료 해시](03/baseline/01.sha256)               |
| P1.1~3 | 통과. 정책 왕복, 의미 해시 보존, 원본과 파생 플랜의 분리, 중복·잘못된 매개변수·비동기 등록·재진입 거절을 확인했다. 2,500단위와 1,024단위 묶음의 등록 함수가 가용 폭 4와 2에서 각각 3과 2를 선택했다.                                              | [저작](../../../tests/policy-author.test.ts) · [호스트](../../../tests/policy-host.test.ts)                                        |
| P2.1~2 | 통과. J01~J20, 4,913개 예산 조합과 CPU 단서를 대조했다. 네 자리에서 순차 4+0, 공동 2+2였다. 상위 한도·복사 비용·승인 경합·부분 실패에서 중복 차감과 무단 반환을 검사했다.                                                                         | [배분](../../../tests/policy-allocation.test.mjs) · [포트](../../../tests/policy-port.test.ts)                                     |
| P2.3~5 | 통과. 실제 생성 수는 아래 표와 같다. 만료 경계, 이전 타이머와 세대, 응답 불일치, 한쪽만 지원하는 포트, 예측 캐시를 대조했다. 종료를 증명하지 못한 자리는 재할당에서 제외했다.                                                                     | [포트](../../../tests/policy-port.test.ts) · [실패](../../../tests/policy-fault.test.ts)                                           |
| P3.1   | 통과. A1의 다음 폭 2, A2의 재탐색 폭 4, 01 결정 220건을 재생했다. 같은 키의 동시 갱신을 제한했고 지연 표본은 최근 4,096개로 유지했다. 취소·실패는 학습에서 제외했다.                                                                              | [적응형](../../../tests/policy-allocation.test.mjs) · [실패](../../../tests/policy-fault.test.ts)                                  |
| P3.2~4 | 통과. 가중치 `[9,1,7,1,5,1]`의 순환 3+3, 균형 4+2에서 60회 저장 후 120회까지 복원했다. 두 요청 순서, 역순 회신, 잘못된 저장본, 설치·시작 실패와 워커 손실에서 공개 순서·티켓·소유권을 대조했다.                                                   | [공동 실행](../../../tests/policy-group.test.ts) · [월드](../../../tests/policy-world.test.ts) · [기존 회귀](03/results/tests.txt) |
| P4.1   | 통과. 임시 프로젝트에 패키지를 설치하고 실제 공개 import로 02 소비자를 컴파일했다. 잘못된 호출 9건은 모두 거절됐다. 번들 입력에서 엔진 소스 직참조가 없고 웹에는 Node CPU 모듈이 없었다.                                                          | [소비자 빌드](03/build.mjs) · [실행](03/client.mjs)                                                                                |
| P4.2   | 통과. 마을 실험실은 기본 직렬 0개, `?workers=4` 4개, `?policy=auto` 9개, 동시 지정은 생성 전 거절이었다. 독립 지형 32×32 네 작업의 결과는 직렬과 일치했다.                                                                                        | [Chrome 및 마을](03/results/chrome.json) · [Node](03/results/node.json)                                                            |

## 설치 패키지의 실제 워커

Darwin arm64, 논리 CPU 10개, Node 24.18.0, Chrome 159.0.8154.113 헤드리스 환경이다. 각 모드에서 고정 2워커로 세션 16개를 차례로 열어 각각 16회 실행하고 저장·종료했다. 매 회 결과와 세션별 저장본을 직렬 대조군과 비교했다.

| 환경                          | 재사용 모드 생성 / 재사용 | 매번 새로 생성 / 재사용 | 전체 소비자 수명 관측     |
| ----------------------------- | ------------------------- | ----------------------- | ------------------------- |
| [Node](03/node.mjs)           | 2 / 30                    | 32 / 0                  | 생성 48, `exit` 48        |
| [일반 Chrome](03/browser.mjs) | 2 / 30                    | 32 / 0                  | 생성 48, `terminate()` 48 |
| [격리 Chrome](03/browser.mjs) | 2 / 30                    | 32 / 0                  | 생성 48, `terminate()` 48 |

- 각 브라우저에서 `crossOriginIsolated`를 확인했다. 모드마다 예약 16개, 슬롯·세대 조합 32개, 설치 32건, 실행 응답 512건, 해제 32건의 요청과 응답을 대조했다. 전체 수에는 아래 통합 시험도 포함한다. 별도 마을 페이지의 생성 수는 제외했다.
- 세 환경 모두 월드와 지형을 차례로 열면 4+0, 함께 열면 2+2였다. 적응형의 초기 선택은 4→0→2, 사용자 함수는 3이었다. 어댑터 누락 시 강제 실행은 `execution.adapter`로 롤백하고 자동은 설치 실패를 기록한 뒤 로컬로 복구했다. 취소 뒤 두 자리를 다시 열었다.
- [실패 주입용 워커](03/worker.mjs)가 계산 후 응답 전에 종료되면 `execution.workerLost`를 반환했다. 공개 번호는 1에 머물렀고 마지막 저장본에서 요청 2를 재개했다. 두 행과 새 저장본이 직렬과 일치했다. 정상 종료한 소유 루트의 사용·대기·반납·유휴·바이트 잔액은 0이었다.
- 두 Chrome 환경에서 별도로 Worker API를 숨겨 미지원 상황을 재현했다. 자동 요청은 로컬에서 1번 결과를 공개했고 고정 폭 2 요청은 `policy.capacity`로 거절했다.
- 브라우저에서는 종료 호출까지 관측했다. 개별 OS 스레드 종료와 계산 구간의 물리적 중첩은 독립 확인하지 않았다. 마을 검사는 시작 경로 네 가지를 다뤘다. 전체 예제의 플레이나 성능 우열은 검증 범위에 포함하지 않았다.

## 수정한 결함과 남은 검사

취소한 소유자의 상위 예산이 남던 문제와 실패한 확정·대여 취소가 학습에 반영되던 문제를 수정했다. 한 요청의 설치 실패가 다른 요청의 잘못된 저장본을 가리는 경로를 막았고, 로컬 재시도 전에 쓰기 권한을 다시 검사한다. 이전 세대의 응답과 조각은 새 수신기에 섞이지 않는다. 빈 입력 튜플이 유효하지 않은 JSON Schema를 생성하던 문제는 길이 0인 배열 계약으로 수정했다.

- 루트·코어·마을 타입 검사와 코어 패키지 빌드가 통과했다. [독립 스키마 검사](03/results/schemas.txt)는 109개를 컴파일하고 정상 132건 수락, 오류 213건 거절을 확인했다.
- [피처 공개 표면 검사](03/api.mjs)에서 이번 공개 항목 51개, 스키마 9개, CLI 상세 조회 8개와 가이드 색인이 일치했다.
- **저장소 전체 분류 검사는 실패했다.** 분류표 반영 전 478건에서 이번 항목 51개를 반영한 뒤 [미분류 427건](03/results/public-api.txt)이 남았다. 다른 기능의 공개 여부를 이번 작업에서 임의로 결정하지 않았다.

## 재현 및 04 인계

[작업 시작 정보](03/baseline/identity.txt)와 [검증 빌드 식별자](03/results/identity.txt)를 함께 사용한다. 작업 시작 시점에 기존 변경이 있어 HEAD만으로 빌드를 식별할 수 없다. 기존 `artifacts/everlight-engine-0.2.0.tgz`는 복원했다. 03에 사용한 로컬 사본은 `dist/policy-03/everlight-engine-0.2.0.tgz`다. 다른 체크아웃에서는 `npm run package:core`로 새로 빌드한 뒤 `install.mjs`의 경로 인수를 생략하면 된다.

저장소 루트에서 Node 24, 설치된 개발 의존성, Go와 macOS Google Chrome을 사용했다. 브라우저 검사는 127.0.0.1의 임시 포트를 사용한다.

```sh
p=docs/features/execution-policy
b=$p/03
shasum -a 256 -c "$b/baseline/01.sha256"
node "$p/01/report.mjs" | diff - "$p/01/pairs.tsv"
python3 -B "$p/01/crosscheck.py"
node --import tsx "$b/baseline.mjs" | cmp - "$b/baseline/serial.json"
{ node --import tsx "$p/reference/current.mjs"; node --import tsx "$p/02/baseline.mjs"; } | cmp - "$b/baseline/current.txt"
node --test "$p/reference/model.test.mjs" "$p/02/design.test.mjs"
node --import tsx --test --test-concurrency=3 tests/policy-*.test.* tests/multicore/*.test.ts tests/execution-batch.test.mjs tests/execution-boundary.test.mjs tests/multi-world-resident*.test.ts tests/multi-world-declaration*.test.ts tests/execution-clock.test.ts
node_modules/.bin/tsc -p tsconfig.json --noEmit
node_modules/.bin/tsc -p tsconfig.core.json --noEmit
node_modules/.bin/tsc -p examples/multi-world-runtime/tsconfig.json --noEmit
GOCACHE=/private/tmp/ep03-gocache node --import tsx tests/schema-contracts.mjs
WORLD_OUTDIR="$PWD/dist/policy-03/lab" node examples/multi-world-runtime/build.mjs
node --import tsx "$b/api.mjs"
node "$b/install.mjs" dist/policy-03/everlight-engine-0.2.0.tgz
node "$b/build.mjs"
node "$b/node.mjs"
node "$b/browser.mjs"
```

`current.txt` 첫 줄은 기기의 Node 버전과 가용량에 따라 달라진다. 별도 전체 검사 명령은 `node --import tsx scripts/check-public-api.mjs`다. 03의 생성 횟수와 선택 이력은 기능 시험 결과다. [04 Persistent](development.ko.md#measure)의 성능 비교는 0쌍이며 05 독립 입력은 생성하거나 사용하지 않았다.
