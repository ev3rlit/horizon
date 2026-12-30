# Execution Policy · 통합 구현과 진행 기록

2026-12-30 · **[03 Ultra P0~P4 구현 및 검증](implementation.ko.md)** · [04 측정과 개선 결과](04/results.ko.md) · [05 최종 독립 검증](final.ko.md) · [Bun과 Node 후속 비교](bun/results.ko.md) · [한 세션 10,000틱 비교](steady/results.ko.md) · [설계](contract.ko.md) · [자원과 수명](resources.ko.md) · [인수 기준](verification.ko.md) · [01 결과](analysis.ko.md)

<a id="implementation"></a>

## 03 Ultra · 통합 구현 요청

> Execution Policy와 CPU 자원 관리를 03 Ultra로 P0부터 P4까지 한 번에 구현한다. 이 폴더의 통합 설계·자원 계약·인수표와 02 고정 자료를 기준으로 한다. 기존 변경과 01의 원자료를 보존하고 P0에서 현재 기준을 먼저 고정한다. 선언과 바인딩, 공통 장부와 포트 재사용, 월드와 독립 Execution의 연결, 표준 진입부와 설치 소비자까지 구현한다. 각 페이즈에서 담당 코드를 시험하고 발견한 결함을 고친 뒤 다음으로 이어 간다. Node·일반 Chrome·격리 Chrome에서 실제 워커와 실패·복구를 확인하고 제품 타입·빌드·공개 API·예제 회귀를 검사한다. 실제 결과와 미실행 사유, 04에 넘길 빌드와 명령을 같은 폴더에 기록한다. 성능 우열은 후속 04에서 측정하고 05 입력은 뽑지 않는다.

<a id="phases"></a>

## 구현 순서와 완료 조건

| 순서             | 선행 조건과 담당 경로                                                                                                                                                                                                                                                         | 만들어야 할 결과                                                                                                                | 다음으로 넘어갈 근거                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| P0 · 기준 보존   | [현재 호출](reference/current.mjs), [구 응답기](02/baseline.mjs), [01 검산](01/README.md)                                                                                                                                                                                     | 실제 소스·빌드·환경·잠금 파일 식별자와 동기 게임·직렬 배치의 입력, 결과, 저장본, 오류, 예약과 해제 기록을 `03/baseline/`에 보존 | P0.1~2. 기존 비정상 종료가 있다면 먼저 구별해 기록한다.                                          |
| P1 · 저작과 링크 | P0. [CPU 공개 경로](../../../packages/engine/src/cpu/index.ts), [프로젝트](../../../packages/engine/src/declaration/compiler.ts), [시계 플랜](../../../packages/engine/src/execution/plan.ts)                                                                                 | 정책 규칙·스키마·합성·출처와 플랜별 비공개 연결, 순수 배치 입력과 함수 등록, 기존 직렬화·해시 호환                              | P1.1~3. 저작·직렬화·파생 중 워커 생성과 정책 함수 실행 0회. 기존 타입 소비자 보존.               |
| P2 · 물리 자원   | P1. [루트](../../../packages/engine/src/cpu/internal.ts), [엔드포인트](../../../packages/engine/src/cpu/endpoint.ts), [Node](../../../packages/engine/src/cpu/node.ts), [웹](../../../packages/engine/src/cpu/web.ts), [월드 뷰](../../../packages/engine/src/worlds/view.ts) | 그룹별 몫 계산, 일괄 승인, 범위별 점유와 바이트, 세대별 통신, 정상 종료 증명과 유휴 만료, 강제 정리                             | P2.1~5. 실제 포트로 같은 워커를 다시 열고 실패 사례에서 오염과 초과 사용이 0임을 확인한다.       |
| P3 · 실행 통합   | P2. [월드](../../../packages/engine/src/worlds/resident-session.ts), [원격 소유자](../../../packages/engine/src/worlds/resident-transport.ts), [배치 호스트](../../../packages/engine/src/execution/batch.ts), [발송](../../../packages/engine/src/execution/batch-remote.ts) | 정책 호스트·공동 열기와 설치·공개 경계, 단일 배치표, 적응형의 관측·갱신, 복구와 선택 설명                                       | P3.1~4. 실제 어댑터·드라이버로 직렬 기준, 시계·티켓·저장·효과, 워커 교체·취소와 종료를 대조한다. |
| P4 · 사용 경로   | P3. [공개 내보내기](../../../packages/engine/src/execution/index.ts), [마을](../../../examples/multi-world-runtime/lab/main.ts), [소비자 형식](02/surface.mts), [가이드](../../guides/architecture/multicore.ko.md)                                                           | 공개 API 문서와 색인, 마을의 명시적 새 진입, 독립 지형 소비자, 설치 패키지와 플랫폼별 진입 파일, 회귀 보고                      | P4.1~2 및 P0~P3 전체. 깨끗한 소비자가 시험용 주입 없이 동일하게 동작해야 한다.                   |

**의존 방향.** 정책 데이터와 합성은 CPU 모듈의 순수 부분에 둔다. 공통 루트는 월드·Execution의 게임 의미를 읽지 않는다. 각 도메인이 작업 가능 여부, 폭별 비용, 설치·해제 증명을 제공한다. 두 도메인을 연결하는 비동기 호스트만 이 정보를 묶는다. 플랫폼별 API는 환경 단서와 워커 생성·종료를 맡는다. 선언이나 CPU 모듈에서 전체 비동기 호스트를 역으로 가져오지 않는다.

**제품 검증.** [인수표](verification.ko.md#acceptance)의 ID별로 명령, 입력, 실제 관측, 기대값과 판정, 최초 차이 경로를 보관한다. 02의 `declare` 문과 시험용 번들 변환을 제품에 복제하지 않는다. 새 테스트는 저작, 장부, 포트, 적응형, 월드, 배치, 소비자로 나눈다. 이전 피처의 [전송](../../../tests/multicore/wire.test.ts), [자원](../../../tests/multicore/cpu.test.ts), [확정](../../../tests/multicore/resident-publication.test.ts), [실행](../../../tests/execution-batch.test.mjs)도 함께 실행한다.

```sh
node_modules/.bin/tsc -p tsconfig.core.json --noEmit
node_modules/.bin/tsc -p examples/multi-world-runtime/tsconfig.json --noEmit
npm run build:core
node --import tsx --test --test-concurrency=3 tests/multicore/*.test.ts tests/execution-batch.test.mjs tests/execution-boundary.test.mjs tests/multi-world-resident*.test.ts
node --import tsx packages/cli/src/main.ts get api --module everlight-engine/cpu
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/execution#host'
```

이 목록은 03의 기존 회귀·공개 표면 점검용이다. 새 기능 시험, 실제 브라우저와 설치 소비자 실행 명령을 구현하면서 추가 기록한다. E2~E8의 04 비교와 구별한다.

<a id="measure"></a>

## 04 Persistent · 측정과 개선 요청

[04 결과](04/results.ko.md)와 [재현 경로](04/reproduce.ko.md)에 직전판 168쌍, 변경 전후 8쌍과 실제 워커 회귀를 기록했다. 아래는 적용한 요청과 중단 기준이다.

> 03 통합본과 입력을 고정하고 [04 계약](verification.ko.md#measure)대로 전체 피처를 측정한다. 04A는 21비교 × 4쌍 × 2환경의 168쌍이다. 기존 01과 섞지 않는다. 시간과 변동 폭, 적응형의 선택, 워커 재사용과 공동 배분, 정합성·복구와 종료 잔액을 보고한다. 느린 값도 남긴다. 관측이 설명되고 고칠 문제가 없으면 변경 없이 끝낸다. 필요한 04B만 원인·개선할 관측량·고정 입력을 정해 변경 전후를 비교한다. 문제를 개선하고 보존 조건을 통과하면 종료한다. 변경안당 1조건, 환경별 4쌍씩, 최대 2안·16쌍이다. 실패·재개를 합쳐 누적 184쌍 또는 변경안 2개에 이르면 멈춘다. 미검증·미해결 항목, 마지막 정상 결과, 남은 작업과 재개 조건을 `04/results.ko.md`에 기록한다.

<a id="final"></a>

## 05 Ultra · 최종 교차 검증 요청

[최종 결과](final.ko.md)와 [검산 절차](05/reproduce.ko.md)에 기존 입력에서 찾은 결함과 수정, 독립 24쌍 및 복원 근거를 기록했다. 아래는 적용한 요청이다.

> 구현과 설정을 고정하고 [05 입력 생성 규칙](verification.ko.md#independent)에 따라 새 입력과 순서를 한 번 저장한다. 공개 패키지의 인수표와 회귀, 양쪽 호스트의 새 24쌍을 실행한다. 제품 코드에 의존하지 않는 검산으로 장부·시간·결정·결과와 복원 근거를 대조한다. 확인된 결함은 원인을 수정하고 영향받은 경로를 다시 시험한다. 수정에 사용한 자료와 독립 자료를 구분한다. 같은 피처의 `final.ko.md`에 실제 검증 범위와 한계, 배포 기본값 권고, 재현 경로를 기록한다.

## 진행 기록

| 시점                       | 확인한 결과                                                                                                                                                             | 재개 지점                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 2026-12-30 · 01 Ultra      | [실제 워커 10쌍](analysis.ko.md)과 기존 실행의 정합성·제약을 확인했다. 01의 탐색 한도는 모두 사용했다.                                                                  | 02 계약 결정                                                               |
| 2026-12-30 · 02 Max        | [기존 자료 재검산과 설계 시험](verification.ko.md#design), 저작·자원·복구 및 P0~P4 기대값, 04·05 입력을 정리했다. 제품 구현과 새 성능 측정은 미실행이다.                | 03 Ultra의 P0부터 P4까지 한 번에 진행                                      |
| 2026-12-30 · 03 Ultra      | [P0~P4 구현과 검증](implementation.ko.md)을 마쳤다. 세 환경의 설치 소비자, 제품·회귀 174건과 설계 38건을 확인했다. 별도 전체 API 검사에는 미분류 427건이 남았다.        | [04A 측정](#measure)부터 시작한다. 05 입력은 미생성이다.                   |
| 2026-12-30 · 04 Persistent | [176쌍의 측정과 개선](04/results.ko.md)을 끝냈다. B1에서 준비된 최대 폭을 일찍 다시 확인했다. 처리량과 긴 지연의 변화, 세 환경의 설치 검증, 제품·회귀 182건을 기록했다. | [05 독립 검증](#final) 전이다. 새 시드와 입력은 생성하지 않았다.           |
| 2026-12-30 · 05 Ultra      | [결함 4개 수정 후 새 입력 24쌍](final.ko.md)과 회귀 190건, 설계 38건, 세 환경의 설치 검사를 완료했다.                                                                   | [기록 검산](05/reproduce.ko.md) 가능. 기존 미분류 API 427건은 별도 과제다. |
| 2026-12-30 · 04 Persistent | [한 세션당 10,000틱](steady/results.ko.md) 후속 측정으로 Node·Bun의 직렬과 멀티코어를 24쌍 비교했다. 48만 틱과 워커 120개의 준비·재사용·종료를 검산했다.                | [재현 절차](steady/reproduce.ko.md)로 검산 가능. 05 판정과 제품 유지.      |
