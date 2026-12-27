# Networking, World Hosting & Dedicated Server 진행 기록

## Execution v2와 병합한 뒤의 H2 검증

**2026-12-27.** 시드 71의 첫 실행에서 11번째 표본까지 진행하자 두 방의 확정 수가 고정 주기에서 8·8회, Execution에서 7·9회로 갈렸다. 고정 주기 호스팅 그룹도 같은 우선순위에서 직전에 실행한 방 다음부터 시작하도록 맞췄다. 일반 월드의 순서는 유지한다. [2,000개 표본과 재전송 시험](../../../tests/world-hosting-partition.test.ts)에서 정지·재개와 예산 변경 뒤에도 두 경로의 방별 시간과 확정 수가 일치했다.

공유 예산과 개별 예산은 나노초 단위의 경과 시간으로 비교한다. [마감 및 재생 시험](../../../tests/multi-world-execution-scheduler.test.ts)에서 16.666 ms에 시작한 8.333 ms 예산은 24.999 ms에 다음 턴을 막는다. 재생할 때는 기록된 시도 횟수를 쓰고 시계를 읽지 않는다.

<a id="phase05"></a>

## 05 Ultra 통합 교차 검증

**2026-12-27 · 구현된 플레이 경로의 기능 검증은 통과했다. 피처 전체 완료는 보류한다.** 첫 미달은 [H3 인수 복구 시간](05-verification.ko.md#limits)이다. 04B의 두 후보를 소진했다. 다음 미실행 항목은 H6-A의 P0 대조와 H6-B·C의 P2·P3.1 전체 연동이다.

[시험 ID별 판정과 최초 차이](05-verification.ko.md) · [재현 명령](05-verification.ko.md#run) · [수신한 Python 행](../../measurements/world-hosting/05/python.json) · [04 원자료](measurements.ko.md#results) · [공통 지침](prompt.ko.md#common)

| 경로 | 05 판정 |
| --- | --- |
| H0-A~D · H1-A~D | 메모리 방 통과. 상점의 공개 필드를 직접 열거해 대조했다. 구매 2개는 0 µs에 소비하고 8,333 µs에 재고 6·잔액 12·물품 2와 지급 1건을 확인했다. |
| H2-A~C · H2-D·E | 마감과 공동 행동 통과. 100 ms의 12·6·1회 실행과 실패 격리는 미커밋 Execution이 있는 워크트리에서 통과했다. |
| H3-A~D | 저장형 방 기능 통과. 별도 프로세스가 인수해 재전달한 뒤에도 지급 1행·수량 2였다. 미래 출력과 확정 기록 불일치를 인수 전에 거절한다. 04의 복구 시간 목표는 미달이다. |
| H4-A~D | 실제 HTTP 서버 통과. 늦은 판정·만료·저주기 표본과 역할 변경 뒤에도 이전 예측이나 비공개 필드를 잘못 표시하지 않았다. |
| H5-A~D | 워커 경로 통과. 포화 때 결과 조회, 중단 중 재진입, 128회 반납과 직접 실행 전환을 확인했다. 최대 수용량은 미확정이다. |
| H6-A~C | 수동 결투와 Python gRPC 통과. 42번에서 다음 결정 2건과 종료 1건을 회수했다. P0 아레나·P2 풀·P3.1 전체 서비스는 미실행이다. |
| H6-D | 실제 플레이 연결 통과. 봇이 다른 자리를 조작하거나 시간을 제어하지 못했다. 응답이 없어도 48스텝까지 진행했다. |

### 05 작업 기록

분리된 HEAD `8e36b13474567a4994a8c72f8212d8a72068a8b9`에서 시작했다. 기존 추적 변경 12개·미추적 24개·스테이징 0개를 보존했다. 작업 규칙·설계 헌법·결정 이력, 엔진 CLI의 가이드와 관련 모듈·API 사용 예, [인수 조건](development.ko.md#coverage)을 확인했다. 저장, HTTP, 워커 검증을 나누고 Python 수신 대조와 공통 회귀를 합쳤다.

- `a2af29a0`은 [저장 원장과 인수 검증](05-verification.ko.md#storage), `b2dc22bf`·`7686e492`는 [공개 시점과 예측 정정](05-verification.ko.md#transport)을 다룬다. `7b6a9265`·`3966b554`는 [워커의 조회 여유·중단·원복](05-verification.ko.md#workers)이다.
- `c08b569a`·`4da1be14`·`d4370c81`은 [gRPC 응답 한도, Python 수신 대조, 회수할 수 있는 행 수 협상](05-verification.ko.md#training)이다. 277바이트에서 실패한 대여 4개를 모두 반납했다. 278바이트에서 슬롯 4개를 열고 한 행씩 진행·조회했다.
- 워크트리 회귀 421개, 설치본 15개, 측정 자료 검산 9개가 통과했다. 현재 워크트리의 공개 API 검사는 기존 미분류 23개로 실패했다. `d4370c81` 커밋 사본에서는 공개 진입점 96개와 타입 검사 통과, 호스팅 190개 통과·Execution 의존 19개 건너뜀이다. [실행 환경과 종료 코드](05-verification.ko.md#run)를 함께 확인한다.

### 재개 조건

첫 명령은 `node --test tests/world-hosting/measure/*.test.mjs`다. [기존 04 판정](measurements.ko.md#replay)을 확인한다. 05에서 성능 표본은 추가하지 않았다. H3의 마지막 WAL 후보도 2 ms 주입 조건에서 2.2197 ms로 목표 2.0833 ms를 넘었다. **H3 2/2, H4 0/2, H5 0/1, H6 0/2**를 유지한다. H3의 추가 성능 실험에는 새 범위와 한도가 필요하다. 05 수정본의 성능은 미측정이다.

[시뮬레이션 P0](../multi-world-runtime/simulation-development.ko.md#p0)이 준비되면 [03의 H6 단일 경기](prompt.ko.md#h6-03-ultra)부터, P2와 P3.1이 준비되면 배치 경로를 연결한다. 해당 범위만 [H6-05](prompt.ko.md#h6-05-ultra)에서 직접 실행과 비교한다. 아래의 다음 작업 문구와 수치는 각 단계 당시 기록이다.

<a id="phase04"></a>

## 04 Persistent 통합 측정과 개선

**2026-12-27 · 첫 미완료 항목은 [H3 인수 복구 시간](measurements.ko.md#h3)이다.** 17개 조건 중 14개가 사전 목표를 충족했다. H3의 세 조건은 기능 시험을 통과했지만 복구 p95 중앙값이 2.0833 ms를 넘었다. 04B 후보 2개를 모두 기각했다. 남은 H3 후보는 0개다. 소진한 실험을 재시작하지 않는다.

[측정 조건·원자료·재개 명령](measurements.ko.md) · [03 구현](implementation.ko.md) · [공통 지침](prompt.ko.md#common) · [05 Ultra 독립 검증](prompt.ko.md#05-ultra-최종-검증)

**재개 시 첫 명령은 `node --test tests/world-hosting/measure/*.test.mjs`다.** 원자료를 검산한 뒤 검증 가능한 경로는 05로 넘긴다. 05에서 H3의 시간 미달을 유지한다. P0 아레나·P2 풀·P3.1 전체 환경 서비스와의 H6 대조는 선행 구현 후 03에서 이어 간다. 피처 전체의 완료 판정은 보류한다.

```text
docs/features/world-hosting/prompt.ko.md의 공통 지침에 따라 통합본 전체를 05 Ultra로 한 번 교차 검증해 주세요.
H0~H6 완료 시험과 영향받은 회귀를 독립 기대값으로 재현하고 실제 저장 장부·전송 패킷·워커 결과·Python 수신 기록을 대조하세요.
04의 측정 조건·원자료·한도를 확인하고, 결함은 해당 구현에서 고친 뒤 영향받은 시험을 다시 실행하세요.
메모리 방·저장형 방·전용 서버·워커·학습 연동별로 통과·실패·미실행과 남은 제약을 구분해 주세요.
```

### 04 시험별 판정

| ID | 판정 | 관측값과 한계 |
| --- | --- | --- |
| H0-A~D | 통과 | 소유권·관전·공개본·실패 격리 회귀 통과. 수명 시험 12회 실패 0건. |
| H1-A~D | 통과 | 상점의 직접 실행·v1·v2, 접수와 판정, 중복과 실패 직전 출력이 일치했다. |
| H2-A~C | 통과 | 시간 배분·사격·수동 결정의 세 재생 결과가 기존 JSON과 바이트 단위로 일치했다. |
| H2-D·E | 워크트리 통과 | 기존 Execution 소스에서 100 ms 배분과 실패한 방의 출력 보존·다른 방 진행을 확인했다. |
| H3-A·B | 통과 | 다섯 시점에 강제 종료한 단일 구매는 재고 6·잔액 12·물품 2·지급 1행. 같은 버전 두 지급의 부분 확인 뒤 나머지만 전달했다. |
| H3-C·D | 기능 통과, 04 성능 미완료 | 두 경쟁자 중 한 명만 인수하고 이전 소유자의 반영은 0건이다. 복구 p95 중앙값 2.8518·2.2650·2.6025 ms. 수동 Execution 복원은 기존 워크트리에 의존한다. |
| H4-A~D | 통과 | [실제 HTTP](measurements.ko.md#h4)에서 예측 8 → 5, 비공개 노출·유실 0건과 A 저장 대기 중 B 진행을 확인했다. 장애별 3/3회. 접속·전송 간격 3개 조건 통과. |
| H5-A~C | 통과 | 포화 시 추가 요청 거절과 다른 방 진행, 워커 종료와 늦은 결과 차단을 확인했다. 강제 종료부터 저장형 방 재배정까지 별도 5회 중앙값 562.188 ms. |
| H5-D | 측정한 6개 조건 통과 | [2방·방당 2접속·워커 2개](measurements.ko.md#h5)의 워커 p95 중앙값 10.68 ms. 일부 실행은 기준을 넘었다. 최대 수용량 미확정. |
| H6-A | 결투 통과, P0 미실행 | 직접 실행과 Python의 시드 71 결투가 37틱·308,333 µs에 승리했다. |
| H6-B·C | 프로세스 내 대여 통과, P2·P3.1 전체 대조 미실행 | [실제 gRPC](measurements.ko.md#h6)에서 42번 처리 전·도중·응답 전 단절 뒤 매번 다음 결정 2건과 종료 1건을 회수했다. 추가 진행·중복 보상 0건. B만 초기화하고 모든 대여를 반납했다. 처리율은 5개 조건 중앙값 기준 통과. |
| H6-D | 통과 | 실제 HTTP에서 봇의 시간 제어와 권한 밖 쓰기를 거절하고 마감·대체 행동을 유지했다. |

### 04 변경과 검증

한 담당자가 분리된 HEAD `60039c7cbbc0b8973a201a728232297764a60680`에서 시작했다. 기존 추적 변경 12개·미추적 24개·스테이징 0개를 보존했다. 03과 동일하게 Execution 소스·시험·월드 연결과 `package.json`·`tsconfig.json`의 미커밋 변경이 있는 환경이다. [도구 버전과 실행 조건](measurements.ko.md#04a-사전-조건)은 기준 측정 전에 고정했다. 엔진 CLI에서 가이드와 `composition`·호스팅·서버·워커·네트워크·월드·영속화 목록과 사용 예를 확인했다.

- `551162e0`에서 사전 목표와 중단 한도를 고정했다. `7eee56d6`은 SQLite 인수와 부분 지급, `ff3d9c01`은 HTTP 본문 계측과 재접속, `2d5cc4b1`은 실제 Python 호출 취소와 배치 측정이다. `4e346d3b`에서 순차 실행과 통계 판정을 고정하고 `15f515a1`에 기준 원자료를 보존했다.
- `d4966f4c`에서 교대 비교를 구현했다. `93ab679d`와 `fafea530`은 검증 규칙 재사용과 WAL 설정을 각 15쌍 대조한 원자료 및 패치다. [두 안의 최초 차이와 기각 근거](measurements.ko.md#h3)를 남겼다. `7dcf495a`에서 보존 자료 검산을 추가했다. 엔진과 패키지 의존성은 변경하지 않았다.
- 04A 85회와 별도 워커 복구 5회, 04B 30쌍을 실행했다. 04B 사용량은 H3 2/2, H4 0/2, H5 0/1, H6 0/2다. 장애 시험 횟수와 축별 사용량은 [측정 기록](measurements.ko.md#results)에 있다.

다음 명령은 공개 API 검사 한 건 외에 모두 종료 코드 0이다. 두 번째 줄은 두 번, 전체 호스팅 시험은 한 번 실행했다. H4 장애별 총 3회에 포함하므로 04에서 다시 실행하지 않는다.

```sh
node --test tests/world-hosting/measure/*.test.mjs
node --import tsx --test --test-concurrency=1 tests/world-hosting-server*.test.ts
node --import tsx --test --test-concurrency=1 tests/world-hosting-durable-sqlite.test.ts tests/world-hosting-workers.test.ts
npm run test:hosting
npm run test:network
npm run test:world-runtime
node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts tests/composition-domain.test.ts tests/composition-combat.test.ts
npm run test:network:browser
npm run test:hosting:lifetime
npm run test:hosting:consumer
npm run check
npm run check:public-api
```

- 호스팅 198·네트워크 47·월드 111·실행과 조합 40개, 총 396개 통과·건너뜀 0개다. 설치본 15개와 보존 자료·통계 9개도 통과했다. 서버 11개씩 두 번, 저장·워커 14개와 후보별 21개는 합계에서 제외했다. [H2 재생 명령](#03-재현과-검증-경계)과 [실제 Python·측정 명령](measurements.ko.md#replay)도 통과했다.
- [브라우저 전송 시험](verification.ko.md#브라우저-전송)은 Chrome에서 기존 WebSocket·로컬 WebRTC를 확인했다. 새 v2 HTTP는 Node 루프백, Python gRPC는 로컬 평문 채널로 시험했다. 광역망·운영 배포와 새 v2 브라우저 클라이언트는 미실행이다.
- 현재 워크트리의 `npm run check:public-api`는 기존 `execution` 진입점 1개와 `worlds` 22개 미분류로 종료 코드 1이다. `git archive fafea530` 사본에 의존성을 연결하고 `npm --prefix packages/compose run prebuild` 후 `npm run check`와 같은 공개 검사를 실행했다. 타입 검사와 공개 진입점 96개 검사가 통과했다. 이 사본에서는 H4 장애 시험을 추가 실행하지 않았다.

아래는 각 단계 당시의 기록이다. 04의 누적 한도와 재개 위치는 위 판정을 따른다.

## 03 Ultra 통합 구현

분리된 HEAD `b1863c0b42df3958deaf0d7da8cf3e1a6ecbfdbb`에서 시작했다. 추적 변경 12개·미추적 24개·스테이징 0개였다. 별도 Execution 소스·시험·월드 연결, 개발 규칙·기획서와 빌드 설정을 보존했다. `package.json`은 새 서버·워커 경로 8줄만 커밋하고 기존 6줄은 그대로 두었다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15, SQLite 3.53.1에서 확인했다. Python 3.13과 gRPC 의존성의 버전·설치 명령은 [실행과 종료](training.ko.md#실행과-종료)에 있다.

통합 담당자가 H3·공개 진입점·설치 시험을 맡고, 서버·워커·학습 담당자가 각 어댑터와 재현 시험을 구현했다. `2d479d4e`·`be254d0c`는 예약 저장과 SQLite 장애, `e4599868`은 수동 Execution, `9a1da543`·`97d9c16e`는 저장 기록·시계 검증이다. `d9584fb1`은 H4, `10e2a0c0`은 H5, `ddf51e41`·`b3d762b0`은 H6 세션과 Python 연결, `a808cb9e`는 패키지 공개와 설치 시험이다.

### 03 시험별 결과

| ID | 기대값과 관측값 | 03 판정 |
| --- | --- | --- |
| H0-A~D | [단일 소유자와 관전](h0-verification.ko.md)의 권한·커서·실패 시 공개본과 수명 회귀를 확인했다. | 통과 |
| H1-A~D | [상점](h1-verification.ko.md)의 직접 실행·v1·v2 결과, 유실 후 조회와 실패 직전 지급이 일치했다. | 통과 |
| H2-A~C | [세 재생 기록](h2-verification.ko.md)의 시간 배분·사격·수동 결정이 저장한 JSON과 바이트 단위로 같았다. | 통과 |
| H2-D·E | 100 ms에서 12·6·1회 실행, 실패한 A의 마지막 출력 보존과 B 독립 진행을 확인했다. | 워크트리 통과 |
| H3-A | [다섯 중단 지점](implementation.ko.md#storage) 중 접수 전은 미접수, 접수 직후와 판정 직전은 예약, 판정 직후는 최종 영수증이다. 복구 후 재고 6·잔액 12·물품 2다. | 통과 |
| H3-B | 지급 후 확인 직전 종료해도 장부 1행, 수량 2다. 한 버전 두 건 중 부분 성공 시 확인 위치를 유지했다. | 통과 |
| H3-C | [두 프로세스](../../../tests/world-hosting-durable-sqlite.test.ts)에서 인수 1건·`save.conflict` 1건이다. 이전 소유자의 조회·쓰기·지급은 모두 차단됐다. 응답 유실 후 새 소유자가 실제 저장값을 확인했다. | 통과 |
| H3-D | [복원 시험](implementation.ko.md#시계와-실패가-남기는-값)에서 미래 예약·정지·유지와 1+11회가 일치했다. 실패한 시각·손상된 저장본을 거절하고 v1 회귀도 통과했다. | 고정 주기 통과, 수동 Execution은 워크트리 통과 |
| H4-A | [로컬 HTTP](../../../tests/world-hosting-server.test.ts)에서 두 방 생성, 중복 배정 방지, 지원 밖 버전과 관리 명령 거절을 확인했다. | 통과 |
| H4-B | 재접속·역할 변경 후 기존 비공개 필드·대기 패킷 노출 0건, 예측 8 → 5 보정 후 추가 소비 0건이다. | 통과 |
| H4-C | 같은 참여자만 영수증을 조회했다. 지연된 접수 응답은 완료한 예측을 되살리지 않았다. 이탈 시 유지·회수·봇 대체를 확인했다. | 통과 |
| H4-D | [서버 재시작](../../../tests/world-hosting-server-restart.test.ts) 전후 방 2 → 1, 소유 기간 1 → 2, 미확인 출력 `[4,0,2]` 유지. A의 비동기 저장 대기 중 B가 진행했다. 정상 종료·기한 초과와 타이머 정리를 구분했다. | 통과 |
| H5-A | [워커](../../../tests/world-hosting-workers.test.ts)에서 첫 관측에 따라 두 번째 구매를 바꿨다. 완료 순서가 뒤집혀도 판정과 출력이 일치했다. | 통과 |
| H5-B | 예약·미확인 출력·느린 연결 한도에서 추가 입력은 거절하고 조회와 반납은 유지했다. 다른 방에서 유실·중복은 0건이다. | 통과 |
| H5-C | [워커 강제 종료](../../../tests/world-hosting-worker-integration.test.ts) 뒤 저장형 예약과 판정을 복구하고 이전 배정의 응답을 폐기했다. 다른 워커의 HTTP 플레이어가 계속 진행했다. | 통과 |
| H5-D | 반복 반납 후 대여 0건. [단일 측정](workers.ko.md)에서 2방·방당 2접속·워커 1개 p95 37.16 ms, 2개 80.42 ms였다. 후자는 50 ms 목표 초과다. | 기능 통과, 일부 부하 미달 |
| H6-A | [시드 71 결투](training.ko.md)에서 직접 실행과 실제 Python의 관측·마스크·보상·승리 시각 37틱, 308,333 µs가 일치했다. | 결투 통과, P0 전체 미실행 |
| H6-B | 응답을 버린 요청 42에서 A 진행·B 종료·C 진행을 회수했다. 추가 틱·보상·초기화 0건, B만 초기화하고 A·C 결정 2를 유지했다. | 프로세스 내 환경 3개 통과, P2 연동 미실행 |
| H6-C | 원문 충돌·규격·낡은 세대·처리 중·만료·세션 상실을 구분했다. 반복 종료 후 대여와 월드는 각각 0개다. | 실제 gRPC 통과, P2·P3.1 전체 대조 미실행 |
| H6-D | [플레이 봇](server.ko.md)으로 다른 자리·시계·초기화 접근이 거절됐다. 지연 중에도 400,000 µs에서 48스텝까지 진행했다. | 통과 |

### 03 재현과 검증 경계

저장소 루트에서 실행했다. 별도로 표시한 실패 외에는 종료 코드 0이다. **워크트리 393개와 설치본 15개가 통과했다.** 커밋 사본과 개별 재검사는 이 합계에 더하지 않는다.

```sh
npm run test:hosting
npm run test:network
npm run test:world-runtime
node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts tests/composition-domain.test.ts tests/composition-combat.test.ts
npm run test:hosting:lifetime
npm run test:hosting:consumer
npm run check
npm run check:public-api
```

- 위 순서로 195·47·111·40개 통과, 건너뜀 0개다. 수명 시험 12회 실패 0건, 설치본 15개와 타입 검사 통과다. [엔진 조회](../../../rules/engine-usage/README.md)에서 가이드와 `composition`·`hosting`·`network`·`worlds`·`persistence`, `compileHosting`·`compileWorlds`·`compileNetwork`·`sqliteStore`·`memoryStore`·`roomFragment`의 사용 예를 확인했다. 변경한 TS·MJS와 공개 목록 서식, `git diff --check`가 통과했다.
- `npm run check:public-api`는 기존 미커밋 `execution` 진입점 1개와 `worlds` 22개 미분류로 종료 코드 1이다. `git archive 97d9c16e` 사본에 기존 `node_modules`를 연결하고 `npm --prefix packages/compose run prebuild` 후 같은 공개 검사와 타입 검사를 실행했다. 96개 진입점과 타입 검사 통과, `node --import tsx --test --test-concurrency=4 tests/world-hosting*.test.ts`는 177개 통과, 별도 Execution이 없는 H2 16개·H3 2개는 건너뛰었다.
- `node --import tsx --test --test-name-pattern='pause at the sample' tests/world-hosting-durable.test.ts`는 수정 전 `hosting.unsupported`로 종료 코드 1이었다. 수정 후 저장형 방·시간·시계·고정 주기 27개와 전체 시험을 통과했다. 기본 가상 시각 복구의 25 → 13스텝 차이, 저장 원문 누락·역순도 [회귀 시험](../../../tests/world-hosting-durable.test.ts)으로 고정했다.
- `node --import tsx tests/world-hosting/server.ts`와 [Python 재현 절차](training.ko.md#실행과-종료)도 통과했다. Python 수신 결과는 초기화 6회·결정 13건·134틱이다. [브라우저 전송 시험](verification.ko.md#브라우저-전송)의 `npm run test:network:browser`는 Chrome의 기존 WebSocket·로컬 WebRTC에서 통과했다. 새 v2는 Node HTTP 루프백으로 검증했다.
- 다음 명령으로 H2 기준을 재생한다. 04의 [고정 입력](implementation.ko.md#다음-측정에서-고정할-입력)과 [누적 한도](development.ko.md#measure)를 유지한다. 통합 04A 기준 측정과 04B 개선 후보 사용량은 모두 0이다. H5의 단일 관측으로 최대 수용량을 확정하지 않는다.

```sh
set -eo pipefail
for run in h2-partition h2-attacks h2-turns; do
  node --import tsx tests/world-hosting/$run.ts | cmp - "docs/measurements/world-hosting/h2/${run#h2-}.json"
done
```

### 통합 설계와 진행 방식 변경 당시 기록

기준 `da7c6369`에서 시작했다. `817b402e`에서 기본 저장소 `8368ed77`의 피처 단위 [개발 모드 기준](../../../rules/development-mode/README.md)을 반영하고 `aeb999ee`에서 통합 설계와 복원 실험을 기록했다. H0~H2는 아래 당시 기록을 유지한다. 이번에 정한 [H3~H6의 저장·연결·배정·세션 계약](architecture.ko.md)은 다음 구현의 시험 기준이다.

- **다시 확인한 결과** · Node.js 24.18.0에서 [대조 실험 ①~⑤와 추가 시험 44개·7개](verification.ko.md#recovery-probe) 모두 통과했다. 종료 코드 0, 건너뜀 0개다. 상점·결투의 시계 6조합에서 13번째 명령이 남은 동안 저장이 거절됐고 소비 후 108,333 µs에서 복원됐다. 기존 자동 시계는 해당 복원본 4개를 거절했다.
- **검증 경계** · 기존 미커밋 Execution 소스와 연결을 사용했다. 공개 API의 기존 진단과 커밋 사본의 차이는 [H2-05](#h2-05-ultra)에 있다. 이번에는 새 서버·브라우저·Python·성능 시험을 실행하지 않았다.
- **인계** · 03 안에서 시험이 끝난 순서대로 다음 구현을 연결한다. 막힌 선행 기능은 의존하는 시험과 함께 표시한다. 통합 후 [04 Persistent](development.ko.md#measure)에서 한 번 측정·개선하고 [05 Ultra](prompt.ko.md#05-ultra-최종-검증)에서 최종 판정한다. 통합 04의 실험 한도는 아직 사용하지 않았다.

## H2-05 Ultra

**100 ms를 한 번 공급하면 두 방 각각 12스텝이고, 별도 Execution 방은 12개 시각에 19개 작업을 확정한다.** 응답 재전달·예산 재개·늦은 새 입력에서 이미 발생한 외부 결과가 늘지 않았다. 수신 순서가 뒤집힌 주문, 진행 중인 무행동 결정, 중복 접수 기록과 긴 기록 재생의 오류를 수정하고 [최초 반례](h2-verification.ko.md#regressions)를 다시 실행했다.

분리된 HEAD `806b7c679f41136a3d1a992438ca3d3f4a082048`에서 시작했다. 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 Execution 소스·연결·시험, 빌드 설정과 미커밋 기획·규칙 문서 등 40개는 커밋에서 제외하고 작업 전후의 경로와 내용을 대조했다. Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15, macOS 26.2 arm64에서 검증했다. [고정 주기 계약](h2-contract.ko.md)과 [Execution 계약](h2-execution-contract.ko.md)에 따라 각 경로에 별도 소유자를 두고, 마감은 기준점과 주기의 정수 비율로 독립 계산했다.

### H2-05 담당 경로와 판정

| ID | 커밋과 근거 | 비교 결과 | 판정 |
| --- | --- | --- | --- |
| H2-A | `01a86d6b` [두 상점](../../../tests/world-hosting-shop-acceptance.test.ts) · `c3b8d3eb` [수신·전달 순서](../../../tests/world-hosting-ingress-order.test.ts) | 100 ms 한 번은 각 12스텝, 중복 지급은 24스텝이다. 99,999·100,000 µs의 주문은 12·13번에 소비했다. 같은 시각에 받은 주문도 수신 순서대로 판정한다. | 통과 |
| H2-B | `b7faae0e` [발사 마감](../../../tests/world-hosting-combat-acceptance.test.ts) | 241,667 µs 거절, 250,000 µs 허용이다. 258,333 µs의 에너지 1·목표 체력 0이 직접 실행과 v1에 일치한다. | 통과 |
| H2-C | `b13ba4c2` [재생 사전 검사](../../../tests/world-hosting-replay-boundary.test.ts) · `1b57d52b` [공동 결정](../../../tests/world-hosting-manual-reference.test.ts) | 누락과 권한 오류에서 진행 0, 지연·중복 누름의 추가 피해 0이다. 양쪽 입력의 행 순서를 바꿔도 48스텝의 상태와 사건이 같았다. | 통과 |
| H2-D | `cb8258cf` [실제 구독과 응답 비교](../../../tests/world-hosting-execution-acceptance.test.ts) | 120·60·10 Hz 작업은 12·6·1회다. 확정·점수는 각 12건, 완료 원문 재전달 뒤 추가 통지 0건이다. | 현재 워크트리 통과 |
| H2-E | `cb8258cf` [실패 위치별 검사](../../../tests/world-hosting-execution-acceptance.test.ts) · [두 방의 외부 발행](h2-verification.ko.md#subscribe) | A는 8,333 µs까지 성공하고 16,667 µs에 실패했다. 누적 점수는 A 1 → 1건, B 12 → 24건이다. 세 작업이 겹친 100 ms의 한 작업만 실패시켜도 직전 11건까지만 보존했다. | 현재 워크트리 통과 |

[입력 처리](../../../packages/engine/src/hosting/play.ts)와 [수동 기록](../../../packages/engine/src/hosting/manual.ts)의 수정은 통합 담당자가 맡았다. 상점과 Execution은 각각 별도 담당자가 검증했다. 지연 전달과 재생을 독립 검토한 담당자가 수정 뒤 네 반례를 다시 확인했다. 원래 요청·응답과 출력의 비교에는 실제 연결에서 발급받은 주소를 사용했다. [수동 기준 JSON](../../../tests/world-hosting/h2-manual.json)은 주소를 제외한 재사용 입력·공개 관측·판정·사건이다.

### H2-05 실행 기록

저장소 루트에서 실행했다. 아래에 별도로 명시한 실패 외에는 종료 코드 0이다. [실행 명령과 기존 대조군](h2-verification.ko.md#reproduce)을 함께 확인한다.

| 실행 범위와 명령 | 관측 결과 |
| --- | --- |
| `node --import tsx --test tests/world-hosting-ingress-order.test.ts` · `node --import tsx --test tests/world-hosting-replay-boundary.test.ts` | 각 수정 전 종료 코드 1로 각각 1·3개 실패, 수정 후 2·3개 통과. 이번에 추가한 시험은 총 15개이며 전체 호스팅 시험에 포함된다. |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 47·111·27개 통과. 최초 네트워크 시험은 샌드박스의 루프백 수신 차단으로 종료 코드 1이었다. 수신을 허용한 환경에서 수정 전후 모두 통과했다. |
| `npm run test:hosting` · `node --import tsx --test tests/composition-combat.test.ts` · `node --import tsx --test tests/composition-domain.test.ts` | 152·7·6개 통과. 앞 행을 합해 **350개 통과, 건너뜀 0개**다. |
| `npm run test:hosting:lifetime` · `npm run test:hosting:consumer` · [이전 검증](h1-verification.ko.md#run)의 `bench.mjs --check`부터 `shop.mjs`까지 | 수명 12회 실패 0건, 별도 설치본 시험 13개 통과. H0·H1 정확성 검사 6개와 상점 예제 출력은 커밋 사본과 바이트 단위로 일치했다. |
| `npm run check` · CLI 가이드와 API 목록·사용 예 · 변경 코드와 JSON의 `prettier --check` · `git diff --check` | 타입·사용 예·서식 검사 통과. 공개 함수 진입점 추가는 없다. |
| `npm run check:public-api` | 현재 워크트리에서는 종료 코드 1이다. 미커밋 Execution 진입점 1개와 worlds 22개 등 기존 미분류 23개 진단이 작업 전후 동일했다. |
| `git archive 1b57d52b` 사본에 기존 `node_modules` 연결 후 `npm --prefix packages/compose run prebuild`, 공개 API·타입·네트워크·월드·호스팅·수명·설치본 검사. 개별 시험은 `node --import tsx --test tests/context-network.test.ts tests/composition-domain.test.ts tests/composition-combat.test.ts` | 공개 진입점 94개와 타입 검사 통과. 네트워크 47·월드 101·호스팅 136·개별 18개로 총 302개 통과. 설치본은 별도 13개 통과. Execution 소스가 없어 호스팅 16개를 건너뛰었다. |

H2는 메모리 호스팅까지만 확인했다. 브라우저 전송 경로는 변경하지 않았고 브라우저 시험은 실행하지 않았다. H3 저장·인수, H4 전용 서버, H5 상주 워커와 H6 Python 학습의 통과 판정은 남아 있다.

## H2-04 Persistent

**두 상점에 100 ms를 한 번 공급하면 각각 12스텝을 진행한다.** 한도 1로 두 방을 진행하면 첫 호출 후 23스텝이 남는다. 별도 Execution 방은 12개 시각에 작업 19개를 확정한다. 분할해 지급할 때 1 µs가 사라지는 경우와 실행 예산이 끝났는데 다음 스텝을 시작하는 경우를 수정했다. [최초 반례와 전후 결과](h2-measurements.ko.md#differences)에 두 오류를 재현한 입력과 수정 결과를 기록했다.

2026-12-26~27 KST에 한 담당자가 분리된 HEAD `a6378876e48ecc84ee3b24563f0cb304f60ff1ce`에서 시작했다. 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 40개 중 [공유 스케줄러](../../../packages/engine/src/worlds/scheduler.ts)의 `Scheduled.def` 타입 변경 한 줄은 예산 계산과 나눠 기존 변경으로 남겼다. 기존 타입 변경 부분과 나머지 39개 파일의 내용이 시작 시점과 같다. 미커밋 Execution·기획 문서·빌드 설정을 포함하지 않았다. macOS 26.2 arm64, Apple M1 Max, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다.

| 커밋 | 담당 경로와 결과 |
| --- | --- |
| `c4fab0e2` | [월드 시계](../../../packages/engine/src/worlds/clock.ts)와 [시간 공급](../../../packages/engine/src/hosting/time.ts)·[자동 Execution](../../../packages/engine/src/hosting/execution-group.ts)에서 정수 환산 오차와 지급 전 거절을 통일했다. |
| `e80d14db` · `4f24315b` | [부하 비교](../../../tests/world-hosting/h2-bench.mjs) 후 [그룹](../../../packages/engine/src/hosting/group.ts)의 중복 검사와 복사를 없앴다. 검사가 끝난 표본과 예산을 재사용한다. |
| `8108cf9f` · `e896ec41` | [고정 주기](../../../tests/world-hosting/h2-partition.ts), [주기별 작업](../../../tests/world-hosting/h2-turns.ts), [공격](../../../tests/world-hosting/h2-attacks.ts)별 비교를 분리했다. |
| `831b42b6` | [실행 비용 주입](../../../tests/world-hosting-budget.test.ts)으로 재현한 공유 예산이나 방별 예산을 소진한 뒤 새 스텝이 시작되는 문제를 수정했다. 진행 중인 스텝과 같은 시각의 작업은 끝까지 처리한다. |
| `f259932c` · `9c07dc2e` | [비교 및 지연 조사](../../../tests/world-hosting/h2-compare.mjs)와 [원자료 8개](../../measurements/world-hosting/h2)를 보존했다. |

### H2-04 ID별 판정

| ID | 입력·기대값과 관측 결과 | 판정 |
| --- | --- | --- |
| H2-A | 한 번, 10 ms씩 열 번, 매 호출 한 스텝의 결과가 모두 각 12스텝이다. 중복 지급은 두 번째 호출에서 각 24스텝으로 검출했다. [10가지 조건](../../measurements/world-hosting/h2/partition.json)의 구매 2·1개는 직접 실행·손계산·v1·수동 재생과 같은 (5,8,3)이다. 50 ms 정지로 해당 방만 6스텝 줄었다. | 통과 |
| H2-B | [발사](../../measurements/world-hosting/h2/attacks.json)는 첫 명중 후 30번 시작 241,667 µs에서 비용·피해 0, 31번 시작 250,000 µs에서 허용이다. 직접 실행의 249,999 µs도 거절했다. 258,333 µs에 에너지 1·체력 0·준비 500,000이다. | 통과 |
| H2-C | 공격 원문 도착 순서를 뒤집어도 명중 출력 4, 2가 같다. 직렬 대조는 두 번째 공격이 거절된다. [지연·재전달·공동 행동](../../../tests/world-hosting-joint.test.ts)에서 추가 피해와 잘못된 결정의 진행량은 각각 0이다. | 통과 |
| H2-D | [직접·수동·자동](../../measurements/world-hosting/h2/turns.json)에서 120·60·10 Hz 작업 12·6·1회, 시각 12개, 점수 12건이다. 첫 1회 뒤 11회가 남는다. 완료 원문 재전달은 보관 응답 12건, 추가 통지 0건이다. | 현재 워크트리 통과 |
| H2-E | 최초 실패가 관측된 호출은 일괄·분할·공유 한도 1에서 1·2·3번으로 달랐다. 모두 8,333 µs까지 성공, 16,667 µs 실패, 기존 점수 1건 유지, 다른 방 12 → 24회다. | 현재 워크트리 통과 |

### H2-04 실행 기록

저장소 루트에서 실행했다. 별도로 표시한 실패 외에는 종료 코드 0이다. [재현 명령과 측정 범위](h2-measurements.ko.md#reproduce)에서 기준·수정 빌드와 계측을 구분한다.

| 명령 | 확인한 내용 |
| --- | --- |
| `node --import tsx --test tests/world-hosting-clock.test.ts` · `node --import tsx --test tests/world-hosting-budget.test.ts` | 기준 엔진에 새 시험을 적용하면 각각 종료 코드 1, 각 3개 실패다. 수정 후 각 4개 통과. 시뮬레이션의 분수 잔량과 실행 예산의 ±1 ns, ±1 µs 경계를 검사했다. |
| `node --import tsx tests/world-hosting/h2-partition.ts` · `node --import tsx tests/world-hosting/h2-attacks.ts` · `node --import tsx tests/world-hosting/h2-turns.ts` | 각 3회와 최종 예산 수정 뒤 각 3회, 기준 제품 코드에 같은 실험을 적용한 출력도 `cmp`로 일치했다. [추가 시험](../../../tests/world-hosting-partition.test.ts)의 시드 71, 80회 × 25표본에서도 두 진행기의 확정 시각과 처리량이 일치했다. |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` · `npm run test:hosting` · `node --import tsx --test tests/composition-combat.test.ts` | 47·111·27·137·7개, **329개 통과**. 건너뛴 시험 0개. 호스팅은 기존 125개와 신규 12개다. |
| [기존 대조 실험](verification.ko.md#다섯-대조-실험) · `node --import tsx tests/world-hosting/h2-fixed.ts` · `node --import tsx tests/world-hosting/h2-execution.ts` | 대조 5개 통과. 이전 두 예제도 시작 시점 세 번과 최종 실행에서 같은 값을 냈다. |
| `npm run test:hosting:lifetime` · `npm run test:hosting:consumer` | 수명 확인 12회 실패 0건. core 재빌드와 패키지 설치 후 별도 시험 13개 통과. |
| `npm run check` · CLI `describe api compileHosting,openExecutionHost,openExecutionGroup,simultaneousStrikes` · 코드의 `prettier --check` · `git diff --check` | 타입, API 조회 및 서식 검사 통과 |
| `npm run check:public-api` | 워크트리에서는 종료 코드 1이다. 기존 미커밋 Execution 진입점 1개와 worlds 22개 등 미분류 23개로 이전 진단과 같다. |
| `git archive 831b42b6` 사본에 기존 `node_modules` 연결 후 `npm --prefix packages/compose run prebuild` · `npm run check:public-api` · `npm run test:hosting` · `npm run check` | 공개 진입점 94개와 타입 검사 통과. 호스팅 125개 통과, 별도 Execution 런타임에 의존하는 12개 건너뜀. 고정 주기와 공격 기록은 현재 워크트리와 일치했다. |

[최종 비용 비교](h2-measurements.ko.md#timing)에서 호스팅 p50은 10회 분할 257 → 213 µs, 한 스텝씩 319 → 254 µs로 줄었다. 일괄 호스팅 p95는 934 → 3,751 µs로 늘었다. 8,333 µs 초과 호출은 전체 69 → 62건이었고 1 ms 분할을 제외하면 22 → 35건이었다. 지연 상한이나 운영 수용량은 확정하지 않았다. H2의 기록은 휘발성이다. 저장·복원, 브라우저 전송과 Python 학습 연결은 이번 범위에서 실행하지 않았다.

## H2-03 Ultra

**한 스케줄러에 시간 표본을 한 번 공급하고, 각 방의 스텝 직전에 해당 구간의 입력만 꺼낸다.** 수동 공동 행동과 기록 재생은 새 수동 방에서 실행한다. 고정 주기 게임과 다중 주기 작업의 소유자를 분리하고 모든 방이 같은 예약 검사를 거치도록 했다. [두 실행 예제](h2-implementation.ko.md)는 실제 공개 진입점을 사용한다.

분리된 HEAD `29d69a39cd056a84d41e13d5a8854dccf3c8ba46`에서 시작했다. 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 기획·규칙 문서와 Execution 소스·시험 등 40개는 커밋에서 제외하고 경로·내용을 대조했다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다.

| 커밋 | 담당 경로와 통합 결과 |
| --- | --- |
| `c613914c` | [예약](../../../packages/engine/src/hosting/reservation.ts)을 공유한다. 종료한 소유자의 해제가 다음 소유자의 예약을 지우지 않는다. |
| `b3d659bf` | [시간 공급](../../../packages/engine/src/hosting/time.ts)과 [수신함](../../../packages/engine/src/worlds/instance.ts) 담당. 같은 표본의 중복 지급을 막고 밀린 시간과 미래 입력을 보존한다. |
| `a05bdde7` · `cb27a57e` | [동시 공격](../../../packages/engine/src/gameplay/simultaneous.ts)과 [판정 연결](../../../packages/engine/src/hosting/timing.ts) 담당. 동일 상태의 후보를 합산하고 좌석 순서로 출력한다. 같은 사건의 별도 허가 명령도 검사한다. |
| `b3d88856` | [직접 Execution](../../../packages/engine/src/hosting/execution.ts)과 [자동 그룹](../../../packages/engine/src/hosting/execution-group.ts) 담당. 같은 요청 재개, 응답 이력, 시작 전 지원 검사와 실패 격리를 구현했다. |
| `cdfa0d0c` · `474bb7c8` | [공유 선언과 공개 API](../../../packages/engine/src/hosting/index.ts), [시간과 방 소유권](../../../packages/engine/src/hosting/group.ts), [공동 행동과 재생](../../../packages/engine/src/hosting/manual.ts)을 통합했다. 진행 중인 기록과 수신 시각·순번 오류를 재생 전에 거절한다. |
| `8eb905ec` · `2f75b427` | [두 방의 주문 이력](../../../tests/world-hosting/h2-fixed.ts)과 [설치 시험](../../../tests/world-hosting/consumer.mjs). 공개 API로 접수·재접속·소비·출력·재생을 대조했다. |

### H2-03 ID별 기대값과 실제 결과

| ID | 입력·첫 차이·수정 결과 | 판정 |
| --- | --- | --- |
| H2-A | [시드 71, 120 Hz 두 상점](../../../tests/world-hosting-fixed.test.ts)에서 100 ms 한 번과 10 ms 열 번은 각 12스텝, 중복 지급 대조군은 각 24스텝이다. 한도 2에서 13번의 구매 순번이 2번 마감에 먼저 나타났다. 해당 스텝에 도달한 순번만 반영하도록 고쳤다. 두 번째 소비 100,000 µs, 13번 결과 (5,8,3)과 출력 순서가 수동 재생·역순·분할에서 일치한다. [정지와 재개](../../../tests/world-hosting-time.test.ts)는 A 12회, B 24회다. | 통과 |
| H2-B | [직접 진행과 자동 발사](../../../tests/world-hosting-fixed.test.ts)는 0에 첫 명중 뒤 249,999 µs 수신을 30번의 241,667 µs에서 거절하고 250,000 µs 수신은 31번에 허용했다. 258,333 µs의 에너지 1·체력 0·다음 준비 500,000이 같다. | 통과 |
| H2-C | [공동 행동](../../../tests/world-hosting-joint.test.ts)의 이동은 1·1·1·0, 누름은 한 번이다. 동시 명중 2건, Bo만 보호 시 1건, 지연·재전송의 추가 피해 0, 공동 행동 누락·오류의 진행량 0을 확인했다. 체력 8·10, 왼쪽 Bo인 경우 선언 순서로 [4,2]가 나오던 것을 자리 순서 [2,4]로 수정했다. | 통과 |
| H2-D | [100 ms 요청](../../../tests/world-hosting-execution.test.ts)의 일괄·1+11회에서 12·6·1작업, 확정 12회와 점수 12건이 같다. 재제출·조회로 늘어난 작업은 0회다. 확정 0회인 완료·예산 대기 복원본 모두 자동 등록 전에 차단했다. | 현재 워크트리 통과 |
| H2-E | [Execution 예제](../../../tests/world-hosting/h2-execution.ts)와 [고정 주기 격리](../../../tests/world-hosting-group-lifecycle.test.ts)에서 A의 마지막 성공 8,333 µs와 최초 실패 16,667 µs를 분리했다. A 추가 출력 0건, B 누적 12 → 24회다. | 현재 워크트리 통과 |

### H2-03 실행 기록

저장소 루트에서 실행했다. 표의 별도 실패 외에는 종료 코드 0이다.

| 명령 | 결과 |
| --- | --- |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` · `npm run test:hosting` · `node --import tsx --test tests/composition-combat.test.ts` | 47·111·27·125·7개, 총 317개 통과. 건너뛴 시험 0개. 호스팅은 기존 85개와 신규 40개다. |
| [기존 대조 5개](verification.ko.md#다섯-대조-실험) · `node --import tsx tests/world-hosting/h2-fixed.ts` · `node --import tsx tests/world-hosting/h2-execution.ts` | 5개 통과. 두 예제에서 [위 결과와 일치](h2-implementation.ko.md)했다. |
| `npm run test:hosting:lifetime` · `npm run test:hosting:consumer` | 최초 수명 검사는 종료 후 참조가 남아 종료 코드 1이었다. 세션과 핸들 참조를 해제한 뒤 12회 반복에서 실패 0건이다. 새로 빌드·설치한 패키지에서 별도 13개 통과. |
| `npm run check` · `npm run build:core` · `node --import tsx packages/cli/src/main.ts describe api openExecutionHost,openExecutionGroup,simultaneousStrikes,compileHosting` · 변경 파일의 `prettier --check` 및 `git diff --check` | 타입, 빌드, API 목록 재생성과 조회, 서식 검사 통과 |
| `npm run check:public-api` | 워크트리는 종료 코드 1. 시작 전과 같은 미커밋 Execution 진입점 1개, worlds 22개 등 23개 미분류다. 이번 변경의 미분류는 없다. |
| `git archive 2f75b427` 사본에 기존 `node_modules` 연결 후 `npm --prefix packages/compose run prebuild` · `npm run check:public-api` · `npm run test:hosting` · 고정 주기 예제 | 공개 진입점 94개 통과. 호스팅 117개 통과, 별도 Execution 소스가 없어 연동 8개 건너뜀. 두 방의 수동 재생은 워크트리와 일치한다. |

고정 주기 방의 이력과 Execution 응답은 이 프로세스에서만 유지한다. 동시 공격은 고정된 시전자·목표 조합을 지원한다. 브라우저 전송, 영속 복원, Python 연동과 운영 성능은 검증하지 않았다. 다음 단계에서 같은 마감 기록을 기준으로 분할·순회·정지·송신 빈도를 하나씩 바꾸고 비용과 잔여량을 측정한다.

## H2-02 Max

**스케줄러와 시간 출처마다 한 번 지급하고, 선택한 방의 스텝 직전에 입력을 마감한다.** 표본으로 이미 지난 구간에는 새 입력을 받지 않는다. 수동·자동·재생의 진행 권한은 배타적이다. 이동은 선언한 기간만 유지하고 누름은 한 번 소비한다. 공동 행동의 구조·권한은 접수 전에 전부 검사하고, 동시 공격은 판정 직전의 같은 상태에서 유효한 후보를 정한다. Execution은 별도 소유자로 실행한다. 이 선택은 H2-03을 위한 제안이다.

`world-hosting`의 분리된 HEAD `937bdd0b6ffea2de70dd0466b84e1553ebbf5373`에서 시작했다. 기존 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 기획 문서와 Execution 소스·시험 등 40개를 보존했다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다. 이 단계에서는 설계·대조 기록만 작성했다. 제품 코드와 자동 시험 구현은 H2-03 범위다.

| 커밋 | 담당 경로와 선택 근거 |
| --- | --- |
| `204025af` | [대조 실험과 재현 명령](h2-comparison.ko.md). 같은 잔액에 다른 구매 시각, 방패가 있는 동시 공격, 완료 응답 유실과 0회 복원본을 비교했다. |
| `090452e3` | [시간과 행동 계약](h2-contract.ko.md#owner). 서버 수신 구간, 정지·잔여 시간, 명령 이력·누락·동시 판정과 기존 H0·H1·v1의 호환 범위를 정했다. |
| `f1b78213` | [Execution 재개와 응답 보관](h2-execution-contract.ko.md) 및 [수동 재생·인계](h2-contract.ko.md#replay). 요청 원문, 확정 시각, 최초 실패와 외부 응답을 분리하고 ID별 기대값을 정했다. |

### H2-02에서 비교한 결과

| ID | 입력·기대값과 첫 차이 | 현재 판정 |
| --- | --- | --- |
| H2-A | [시드 71, 두 상점](h2-comparison.ko.md#fund)에 100 ms를 한 번 주면 각 12회, 중복 지급하면 24회다. 한도 2로 각 1회만 확정한 직후 기존 수신함에 1개 구매를 넣으면 8,333 µs에 실행됐다. 선택한 배정은 13번의 100,000 µs다. 두 경로 모두 13번 뒤 잔액 8이다. 정지 실험은 A 12회·B 24회였다. | 기존 배분 통과, 소급 대조군 검출. 실시간 v2와 수동 재생 통합 미실행 |
| H2-B | [시각 0 발사](h2-contract.ko.md#combat) 이후 249,999 µs 수신은 30번 시작 241,667 µs에 거절, 250,000 µs 수신은 31번 시작에 허용한다. 종료 시각을 쓰면 30번에 조기 발사한다. 실제 31번 종료는 258,333 µs, 에너지 1·체력 0이다. | 직접·v1·수동 대조 통과. 자동 마감 통합 미실행 |
| H2-C | [두 발](h2-comparison.ko.md#pair)을 개별 처리하면 먼저 맞은 쪽이 발사하지 못했다. 두 발을 한 동작으로 합치면 Bo의 방패 하나로 명중 0건이었다. 기대값은 방패 없음 2건, Bo만 보호 시 1건이다. [잘못된 공동 행동](h2-observations.ko.md#duel)은 기존 개별 접수로 1스텝, 수동 공동 검사의 목표는 0스텝이다. | 반례 검출, 직접 후보별 결과 확인. 동시 판정·지연·재전송·공동 행동 통합 미실행 |
| H2-D | [100 ms의 1+11회와 다른 분할](h2-comparison.ko.md#resume)에서 작업 12·6·1회, 확정 12회, 점수 12건이 같았다. 완료 재전송의 새 통지는 0건, 마지막 출력은 1건이다. 확정 0회의 완료·대기 복원본 모두 등록 후 첫 50 ms에 `execution.request`였다. | 직접 재개 통과. 신규 소유자만 등록하는 검사와 최초 응답 12건 재조회 미실행 |
| H2-E | [A의 두 번째 시각](h2-execution.ko.md#failure)에 판정만 실패시켰다. 8,333 µs까지 1건 확정, 16,667 µs에 `world.prepare`와 출력 0건, B는 12회에서 24회로 진행했다. | 기존 Execution 격리 통과. 호스트의 첫 실패 보존과 재조회 미실행 |

### H2-02 실행 기록

저장소 루트에서 아래 명령을 실행했다. 별도 표시한 실패 외에는 종료 코드 0이다.

| 명령 | 실제 결과 |
| --- | --- |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` · `npm run test:hosting` · `node --import tsx --test tests/composition-combat.test.ts` | 47·111·27·85·7개, 총 277개 통과. 건너뛴 시험 0개 |
| `npm run check` | 타입 검사 통과 |
| [기존 대조 5개](verification.ko.md#다섯-대조-실험) · [시계·전투](h2-observations.ko.md#run) · [Execution](h2-execution.ko.md#run) | 5개 통과. H2-01의 네 실행 블록을 재현했다. 시각 0부터 누름 4건을 넣으면 구간 읽기는 3건, 사건별 읽기는 4건이었다. |
| [H2-02 실행 블록 4개](h2-comparison.ko.md#run) | 구매·동시 공격·Execution·시각 계산을 문서에서 다시 실행해 최초 표준 출력과 각각 일치했다. 수신 시각 8개와 작업 시각 19개를 독립 계산과 대조했다. |
| `npm run check:public-api` | 종료 코드 1. H2-01과 같은 미커밋 Execution 진입점 1개와 worlds 항목 22개, 총 23개가 미분류다. |

기준 커밋에는 Execution 소스와 해당 시험이 없어 관련 관측은 기존 미커밋 파일을 포함한 워크트리에 한정한다. 브라우저 전송, Python 연동, 영속 복원과 운영 성능은 검증하지 않았다. [구현 담당 범위](h2-contract.ko.md#handoff)에 따라 다음 단계에서 같은 원문의 수동·자동 결과를 대조한다.

## H2-01 Ultra

**100 ms를 한 번 받은 두 방은 각 12스텝을 처리한다.** 방마다 같은 시간을 공급하면 각 24스텝이 된다. 하나의 호출 안에서도 방별·스텝별 마감, 입력 소비, 공개를 구분해야 한다. [기록 위치 제안](h2-analysis.ko.md#records)은 수신함을 읽기 직전의 마지막 순번, 게임이 입력을 읽은 시각, 스텝 종료 후의 공개 지점을 따로 남긴다. H2-02에서는 이 마감을 어느 경로가 소유할지 결정한다.

`world-hosting`의 분리된 HEAD `c469fac62a66685fbd125125b2927793acb6d84d`에서 시작했다. 기존 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기획 문서와 Execution 소스·시험 등 기존 40개 파일은 보존했다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 확인했다. 고정 주기 월드와 다중 주기 작업은 별도 소유자로 실행했다. 01에서는 문서와 직접 실행 기록만 추가했다. 정책 확정은 02, 제품 코드와 자동 시험 구현은 03에 남겼다.

| 커밋 | 담당 경로와 조사 결과 |
| --- | --- |
| `ce7f53fd` | [두 방, 수동 구매, 발사와 공동 행동](h2-observations.ko.md). 시간 지급과 스텝의 관계, 전투 원자료와 순서 반전 결과를 비교했다. |
| `ad707639` | [Execution 요청과 복원](h2-execution.ko.md). 예산별 재개, 0회 복원본, 중간 실패와 격리, 시각 0의 구간 읽기를 대조했다. |
| `88e86018` | [세 진행 경로 분석](h2-analysis.ko.md). 기존 동작과 제안하는 기록 위치, ID별 미지원 범위와 Max가 정할 질문을 합쳤다. |

### H2-01에서 확인한 범위

| ID | 기대값과 실제값, 최초 차이 | 현재 판정 |
| --- | --- | --- |
| H2-A | [100 ms와 10 ms 열 번](h2-observations.ko.md#sample)은 각 12스텝, 중복 지급 두 번째 호출에서 24스텝. 1번 구매 뒤 호출 반환을 기다리면 다음 구매를 `step(1)` 뒤 2번, `step(12)` 뒤 13번에 배정했다. | 기존 배분 통과. 실시간 v2는 `hosting.unsupported`로 통합 미실행 |
| H2-B | [전투](h2-observations.ko.md#combat)는 249,999 µs에 1 µs가 남는다. 30번 입력 241,667 µs 거절 → 250,000 µs 공개, 31번 입력 250,000 µs 성공 → 258,333 µs 공개. 종료 시각 대조군은 30번에서 조기 발사했다. | v1·직접·수동 경계 통과. 실시간 통합 미실행 |
| H2-C | [동시 공격](h2-observations.ko.md#duel)은 양쪽 체력 0을 기대하지만 먼저 접수한 쪽만 생존했다. 한쪽의 잘못된 제출 뒤에도 유효한 입력으로 1스텝 진행했다. 수동 공동 행동의 기대값은 0스텝이다. | 현행 경로로 H2 기준 실패. 누락·지연 정책 미구현 |
| H2-D | [100 ms의 직접 요청](h2-execution.ko.md#request)은 12회와 1+11회 모두 작업 12·6·1회, 확정 12회, 완료 원문 재전달 통지 0건이다. [복원](h2-execution.ko.md#owner) 후 1·12회는 `world.owner`, 0회 대기는 등록되고 첫 50 ms에 `execution.request`로 실패했다. | 직접 진행 통과. 신규 소유자 식별과 최초 외부 응답 보관 미해결 |
| H2-E | [두 방의 가상 시간](h2-execution.ko.md#failure). A는 8,333 µs에 1건 확정 뒤 16,667 µs의 출력은 0건, B는 12회에서 24회로 진행했다. | Execution 격리 통과. 호스팅 연동 미실행 |

[시각 0의 누름](h2-execution.ko.md#zero)을 포함한 같은 네 사건에서 `windowOf`는 3건, `event`는 4건이었다. H1의 시각 0 입력을 재생할 때 첫 구간의 열린 경계를 고려한다. 기존 v1 즉시 처리와 수동 명령의 접수·판정은 유지한다.

### H2-01 실행 기록

아래 명령은 저장소 루트에서 실행했다. 별도로 표시한 실패 외에는 종료 코드 0이다. 집중 검사는 기존 회귀와 겹치므로 수를 합산하지 않았다.

| 명령 | 관측 결과 |
| --- | --- |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` · `npm run test:hosting` · `npm run check` | 네트워크 첫 실행은 `listen EPERM 127.0.0.1` 5건으로 종료 코드 1. 로컬 수신이 가능한 환경에서 전체 명령을 다시 실행해 47·111·27·85개로 270개와 타입 검사 통과 |
| [기존 대조 5개](verification.ko.md#다섯-대조-실험) · [시계·전투 두 블록](h2-observations.ko.md#run) · [Execution 두 블록](h2-execution.ko.md#run) | 기존 ②·④ 포함 5개 통과. 새 문서의 네 블록을 그대로 다시 실행해 각각 원래 표준 출력과 일치 |
| `node --import tsx --test tests/execution-clock.test.ts tests/multi-world-execution.test.ts tests/multi-world-execution-scheduler.test.ts` | 미커밋 Execution 관련 32개 통과 |
| `node --import tsx --test tests/composition-combat.test.ts tests/world-hosting-command-target.test.ts` · `node --import tsx --test tests/multi-world-clock.test.ts tests/multi-world-scheduler.test.ts tests/world-hosting-commands-link.test.ts tests/world-hosting.test.ts` | 전투·대상 9개, 시계·스케줄러·관전과 연결 41개 통과 |
| `git archive c469fac6` 사본에서 의존성 연결 후 `npm --prefix packages/compose run prebuild`, 위 전투와 시계 시험 여섯 파일 및 시계·전투 블록 실행 | 50개 통과, 두 블록의 표준 출력이 워크트리와 일치. Execution 소스·내보내기·시험이 이 커밋에 없어 해당 경로는 커밋 사본에서 미실행 |
| `npm run check:public-api` | 워크트리는 기존과 같은 Execution 진입점 1개와 worlds 항목 22개, 총 23개 미분류로 종료 코드 1. 커밋 사본은 공개 진입점 94개 통과 |

실제 브라우저 전송과 Python 연동은 실행하지 않았다. H2-01은 시각과 결과를 비교했으며 처리량이나 운영 한도를 측정하지 않았다.

## H1-05 Ultra

**같은 1번 `buy(2)`를 판정 전후에 재전송해도 공급은 1건이었다.** 입력을 읽은 시각은 0 µs, 바뀐 잔액 12를 처음 공개한 시각은 8,333 µs다. v1은 즉시 처리하고 재접속 후에도 tick 0의 원래 영수증을 확인했다. [시각별 비교표](h1-verification.ko.md#purchase)에 H2에서 재생할 접수·소비·확정·공개 순서를 남겼다.

`world-hosting`의 분리된 HEAD `a5997aeb578252b7c47e2380407d1ab6e6539b09`에서 시작했다. 기존 추적 변경 12개와 미추적 28개, 스테이징 0개였다. 미커밋 Execution 소스·시험과 기획 문서 등 40개 파일은 이번 커밋에서 제외했다. macOS 26.2 arm64, Apple M1 Max, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다. 소유권, 공개·출력, 참여자·이력을 나눠 독립적으로 대조했다. [H1 계약](h1-contract.ko.md#acceptance)을 유지했고 엔진·공개 API·게임 규칙은 바꾸지 않았다.

| 커밋 | 담당 경로와 결과 |
| --- | --- |
| `3316eb75` | [설치본 상점 비교](../../../tests/world-hosting/consumer.mjs#L438). 손계산, 수동 월드, v1과 v2의 상태·영수증·출력을 대조했다. |
| `93688847` | [옛 연결과 자리 교체](../../../tests/world-hosting/consumer.mjs#L491), [지급과 장애](../../../tests/world-hosting/consumer.mjs#L567). 대기·취소·만료와 실패 전후 외부 출력을 확인했다. |
| `a34a1261` | [두 자리 구매 계산](../../../tests/world-hosting/command-model.mjs). 같은 조작 512개를 9조합에 적용해 1,015건 접수, 성공 23건·규칙 거절 751건·취소 241건, 원문 조회 27,004회를 검증했다. |
| `04226f9a` | [거절 검사](../../../tests/world-hosting/consumer.mjs#L27). 잘못 접수된 경우 예상한 거절 코드와 실제 성공 여부를 먼저 보고한다. |
| `a10e1647` | [교차 검증 보고서](h1-verification.ko.md). 입력·공개 시각, 첫 불일치, 조합별 집계와 재현 명령을 정리했다. |

### H1-05 최종 판정

| ID | 기대값과 관측 결과 | 판정 |
| --- | --- | --- |
| H1-A | [시드 71, 120 Hz](h1-verification.ko.md#purchase). 접수 후 (8,20,0), 소비 0 µs, 스텝 1 종료 8,333 µs에 (6,12,2), 공급 1건. 수동 월드·v1·v2 모두 손계산과 일치했다. v1 즉시 영수증과 재접속 후 확인은 tick 0이었다. | **통과** |
| H1-B | 미접수 거절 뒤 번호 1을 재사용했다. Bo 구매·대상 지정·번호 공백·원문 충돌로 인한 추가 실행은 0건이었다. 3 → 3 → 1에서 2번만 거절되고 공급 [3,1], 잔액 4였다. 재전송·조회로 결과가 달라지지 않았다. | **통과** |
| H1-C | [W=2, 같은 자리의 새 참여자](h1-verification.ko.md#identity). 재접속 뒤 원래 2·3번은 대기, 교체 뒤 16,667 µs에 취소되며 1번이 만료됐다. 옛 쓰기와 새 참여자의 과거 조회를 거절했다. 새 1번만 스텝 2에서 실행됐다. | **통과** |
| H1-D | [100 ms 스텝](h1-verification.ko.md#payment). 10 ms 지급 시도 후 20 ms에 실패하면 최종 성공·외부 지급 0건이고 방이 멈췄다. 120 ms 장애에는 첫 성공·지급만 남았다. 관측자만 실패하면 두 구매가 각각 한 번 실행됐다. | **통과** |
| H0-A | [관전 회귀](h1-verification.ko.md#watch). 0·1·3명 모두 생성·시각 0 규칙 각 1회. 반복 조회로 시간·난수·입력 위치가 바뀌지 않았고 빌린 세션은 종료 후 진행했다. | **통과** |
| H0-B | Ada (8,20,0), Bo (8), 단가 공개 0건. 역할 교체·재접속·잘못된 커서에서 전체본을 다시 받고 옛 비공개 값은 남지 않았다. | **통과** |
| H0-C | 두 쓰기 주체, 두 시간 공급자, 다른 게임의 필드와 미지원 저장 정책을 실행 전에 거절했다. 선언 순서와 무관하게 같은 오류와 충돌 경로를 확인했다. | **통과** |
| H0-D | 읽기 도중 상태를 바꾼 대조군 64/64에서 혼합을 검출했다. 실제 경로 0/64, 원본 핸들 노출·관전자의 변경 0건이었다. | **통과** |

### H1-05 재현과 제약

정상 경로의 최초 불일치는 없었다. 수동으로 같은 사건을 두 번 넣으면 (4,4,4), 공급 [2,2]가 됐다. [임시 설치본의 오류 여섯 가지](h1-verification.ko.md#controls)는 각각 종료 코드 1로 검출했다. 최초 Bo 권한 대조에서 `TypeError`가 나던 검사를 고쳐 `network.authority` 거절 기대가 보이게 했다. 여섯 조건을 다시 확인했고 복원 후에는 12개 모두 통과했다.

[전체 재현 순서](h1-verification.ko.md#run)의 명령은 아래 공개 API 검사 예외를 제외하고 모두 종료 코드 0이었다.

| 실행 | 결과 |
| --- | --- |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` · `npm run test:hosting` · `node --import tsx --test tests/composition-domain.test.ts` | 워크트리 47·111·27·85·6개로 총 276개 통과. 기존 대조 5개, H1-01의 A~E와 계약 부록의 v1 확인 실험도 별도로 재현했다. |
| `npm run check` · `npm run test:hosting:lifetime` · `npm run test:hosting:consumer` · `node examples/world-hosting/shop.mjs` | 타입·수명 검사와 상점 예제 통과. 설치본은 기존 6개와 새 6개 모두 통과했다. |
| [관전·명령 검사 6개](h1-verification.ko.md#run) | `bench.mjs --check`, `command-bench.mjs --check`, `command-replay.mjs`, `command-history.mjs`, `command-lifetime.mjs`, `command-model.mjs`의 JSON 출력이 두 사본에서 모두 일치했다. |
| `git archive 04226f9a`로 만든 사본 | 미커밋 Execution을 제외하고 컨텍스트·도메인 두 파일을 직접 지정했다. 회귀 244개, 설치본 12개, 타입·수명 검사와 상점 예제 통과. |
| `npm run check:public-api` | 워크트리 **1**. 기존 Execution 진입점 1개와 worlds 항목 22개로 총 23개 미분류. 커밋 사본은 **0**, 공개 진입점 94개 통과. |

실제 지급의 관측 범위는 프로세스 내 출력 구독까지다. 수동 방에는 저장 버전이 없다. 실제 브라우저 전송, 재시작 후 지급과 학습 연결은 이번 판정 범위에 포함하지 않았다.

## H1-04 Persistent

**같은 연결에서 `buy(2)` 1번을 반복해도 공급은 1건이었다.** 재접속한 뒤 새 접속 번호로 원래 1번을 조회해도 결과는 같았다. 접수 응답을 잃고 새 번호 2를 부여한 대조군은 두 번째 접수에서 접수 번호 A가 2로 올라갔고 스텝 뒤 잔액 4, 공급 2건이 됐다. H1-05에서는 접수와 판정의 차이를 원문과 외부 출력으로 확인한다.

한 담당자가 `world-hosting`의 분리된 HEAD `ba97a5de24b2b2672c8e76d88a3e518c58874593`에서 시작했다. 기존 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 미커밋 Execution 소스·시험, 기획 문서 등 40개 파일의 경로와 내용 해시를 보존했다. macOS 26.2 arm64, Apple M1 Max, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다. 게임 규칙, 공개 API, Execution과 v1은 변경하지 않았다.

| 커밋 | 담당 경로와 결과 |
| --- | --- |
| `e41dbeb0` · `2005fcaa` | [수명 실험](../../../tests/world-hosting/command-lifetime.mjs)과 [수신함 수정](../../../packages/engine/src/hosting/play.ts#L145). 참여 ID와 번호만 대기열에 남기고 원문은 이력에서 찾는다. |
| `ec3b1349` · `a10f4ea1` | [응답 유실·장애](../../../tests/world-hosting/command-replay.mjs)와 [보관·포화](../../../tests/world-hosting/command-history.mjs). 동일 원문과 새 번호를 비교하고 한도 앞뒤의 모든 미확정 번호를 확인했다. |
| `4d53cded` · `001c16cb` | [직접 실행부터 관전·이력 교체까지](../../../tests/world-hosting/command-bench.mjs). 긴 표본을 보존하고 판정 후 재전송에 대해 GC 관찰을 분리했다. |
| `b36834d6` · `3e88635a` | [동일 구매 반복](../../../tests/world-hosting/command-retry.mjs)과 [주소 비교 수정](../../../packages/engine/src/hosting/play.ts#L365). 제출 주소는 한 번, 조회 주소와 내부 원문 주소는 각각 검사한다. |
| `7d6896b9` · `8a72925c` | [H1 원자료](../../measurements/world-hosting/h1.json)와 [재현 보고서](h1-measurements.ko.md). 응답·이력 기록, 비교 구현의 첫 실패, 수명 관찰값, 실행 순서별 시간과 분산을 보존했다. |

### H1-04 판정

| ID | 기대값과 관측 결과 | 판정 |
| --- | --- | --- |
| H1-A | [시드 71의 구매](h1-measurements.ko.md#loss). 접수 때 잔액 20, 입력 0 µs, 완료 8,333 µs, 재고·잔액·수량 (6,12,2), 공급 1건을 기대한 대로 확인했다. 직접 실행 저장본과 일치했고 Bo는 재고 6만 읽었다. v1 확인은 tick 0이다. | **통과** |
| H1-B | 응답을 한 곳씩 버린 7조건과 대조군 2개를 각 32회 실행해 추가 공급 0건이었다. Bo의 구매, 대상 위조, 번호 공백, 다른 원문과 잘못된 인자는 번호를 소비하지 않았다. 재접속 뒤 규칙 거절도 동일했다. | **통과** |
| H1-C | [17개 조합](h1-measurements.ko.md#window)에서 52,036건 접수, 보관 중 160,400회 조회. W=64이면 65번의 판정 직후 1번만 만료됐다. 포화 시 거절된 번호를 다음 스텝에 받았다. 자리 교체 시 옛 구매는 취소됐고 새 점유자의 과거 조회는 차단됐다. | **통과** |
| H1-D | [100 ms 스텝](h1-measurements.ko.md#failure)의 10 ms 지급과 20 ms 장애를 32회 주입했다. 직접 실행은 매번 지급 1건, 호스팅은 최종 성공·지급 0건, 재조회 `unknown`이었다. 확정 후 관측자 예외는 진단 2건, 추가 실행 0건이었다. | **통과** |

### H1-04에서 바꾼 조건과 근거

1. [해제된 이력](h1-measurements.ko.md#release)을 방이 닫히기 전에 측정했다. 선행 사건이 실패해 뒤의 구매가 소비되지 않으면 조회 권한 해제 뒤에도 수신함이 판정 이력을 계속 참조했다. W=64인 12개 방에서 이전 완료 지점 768개와 주소 12개가 남았다. 수정 후 두 값 모두 0, 권한을 유지한 대조군은 768개와 12개 그대로였다. 정상 대기 중 해제한 건도 원래 수신 순번과 용량을 유지했다.
2. 완료 때만 W건을 남기고 대기는 참여자별 W와 공용 수신함 용량으로 제한한다. 복사본에서 접수 때 삭제, 대기 제한 제거, 삭제 생략을 하나씩 시험했다. 각각 1번 판정의 조기 소실, 스텝 직후 만료, 만료된 원문 잔류가 드러나 모두 제외했다.
3. [동일 구매 2,048회 반복](h1-measurements.ko.md#timing)에서 주소 비교를 줄인 후보의 건당 평균 비용 중앙값이 판정 전 5.89%, 판정 후 6.17% 감소했다. 최종 커밋 재측정의 p50도 두 조건에서 줄었고 판정 뒤 p95는 1.05% 늘었다. 규칙 거절 510건을 포함한 별도 부하에서 248.965 ms 표본이 한 번 있었다. 분리 재측정에서는 같은 크기의 지연이 재현되지 않았다. 원인과 운영 한도는 확정하지 않았다.

### H1-04 실행 기록

[실행 절차](h1-measurements.ko.md#run)와 [원자료](../../measurements/world-hosting/h1.json)에 조건별 입력, 명령과 측정 순서를 기록했다. 작업 전 CLI의 `get guide`, `find guide 네트워크`, `describe guide gameplay/network`, `get api`와 composition·network·domains·worlds·runtime·hosting·persistence 목록을 확인했다. `describe api`로 grant와 제출·조회·진행·관전·해제의 시그니처와 사용 예를 대조했다. 별도 표시가 없는 명령은 종료 코드 0이다. 겹치는 검사와 대조 실험을 회귀 합계에 더하지 않았다.

| 명령 | 결과 |
| --- | --- |
| [기존 대조 실험](verification.ko.md#다섯-대조-실험) · `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 시작과 종료 때 대조 5개, 네트워크 47개, 월드 111개, 시계·컨텍스트 27개 통과. 루프백과 미커밋 Execution 경로를 포함했다. |
| `npm run test:hosting` · `node --import tsx --test tests/composition-domain.test.ts` · `npm run check` | 호스팅 83 → 85개, 도메인 6개, 타입 검사 통과. 앞 행의 세 회귀 묶음을 합하면 274 → 276개, 실패·건너뜀 0개다. |
| `node_modules/.bin/tsc -p tsconfig.core.json` · `node --import tsx --test tests/world-hosting-commands.test.ts` | 빌드와 명령 시험 22개 통과. [해제 후 다음 점유자의 순번](../../../tests/world-hosting-commands.test.ts#L551)과 [주소별 거절](../../../tests/world-hosting-commands.test.ts#L583)을 추가했다. |
| `node --import tsx tests/world-hosting/command-replay.mjs` · `node --import tsx tests/world-hosting/command-history.mjs` | 호스팅 방 512개에서 유실·잘못된 재시도·장애 검증. 이력 17조합과 수신함 공유·교체 검사 통과. 세 대조 구현은 각각 1로 종료하며 오동작을 검출했다. |
| `node --expose-gc --import tsx tests/world-hosting/command-lifetime.mjs` · `npm run test:hosting:lifetime` | 전용 실험은 기준 1, 수정 0. 각 144개 방, 세 차례 같은 결과였다. 기존 종료·구독 수명 검사도 통과했다. |
| `node --import tsx tests/world-hosting/command-bench.mjs`와 `--check`, `--final`, `--observe-final` · `node --import tsx tests/world-hosting/command-retry.mjs` | 조건별 결과와 직접 실행 저장본이 일치했다. 6,592개 측정 묶음과 GC 중첩을 포함한 50개 분포의 요약을 독립 재집계했다. |
| `node --import tsx tests/world-hosting/bench.mjs --check` · `npm run test:hosting:consumer` · `node examples/world-hosting/shop.mjs` | H0 혼합 공개 검출 대조군 64/64, 실제 경로 0/64. 설치본 6개 통과. 예제의 접수 잔액 20, 완료 8,333 µs, 잔액 12, 공급 1건이었다. |
| `npm run check:public-api` | 현재 워크트리 **1**. 기존 Execution 진입점 1개와 worlds 22개가 미분류였다. `ba97a5de`에 기존 엔진·설정 파일 17개만 반영한 사본에서도 같은 23개가 같은 순서로 나왔다. 최종 커밋 단독 사본은 **0**, 공개 진입점 94개 통과. |

**보고서 재현.** zsh에서 읽기 전용인 `status`를 `life_exit`로 고쳤다. [재현 절차](h1-measurements.ko.md#run)의 세 코드 블록을 실행해 기준과 두 수정본의 동일성, 참조 검사 종료 코드 1·0·0과 측정 프로세스 8개의 표본 수를 다시 확인했다. 별도 재현 표본 2,048개는 원래 비교에 합치지 않았다.

**커밋 단독 재현.** `git archive 3e88635a`에 설치 의존성을 연결해 `npm --prefix packages/compose run prebuild`, 공개 API·타입 검사와 위 회귀를 실행했다. 미커밋 `tests/execution-clock.test.ts`는 제외하고 `node --import tsx --test tests/context-network.test.ts tests/composition-domain.test.ts`로 두 파일을 확인했다. 네트워크 47, 월드 101, 호스팅 85, 컨텍스트·도메인 11로 244개와 설치본 6개가 통과했다. 유실·보관·참조 검사 및 H0 관전 결과는 워크트리와 일치했다. 실제 브라우저 전송과 외부 지급은 이번 수동 월드 검증 대상에 포함하지 않았다.

## H1-03 Ultra

**접수한 구매는 기존 게시와 같은 월드 수신함에서 순서대로 한 번 실행한다.** Ada가 2개를 주문하고 응답을 잃어 다시 보냈을 때 접수 번호 1, 완료 번호 0, 대기 1건, 잔액 20이었다. 새 연결에서 원문을 조회한 뒤 소유자가 스텝을 한 번 진행하자 완료 번호 1, 잔액 12, 공급 1건이 됐다. 명령의 입력 시각은 0 µs, 최초 공개 시각은 8,333 µs였다.

기준은 `world-hosting` 워크트리의 분리된 HEAD `047c3c3704f8cba19cd07a88129166431fbbc4a3`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 Execution 소스·시험과 기획 자료를 포함한 40개 파일의 경로와 내용 해시를 대조했다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다.

| 커밋 | 담당 경로와 동작 |
| --- | --- |
| `ac863cb4` | [v2 자료형·검증](../../../packages/engine/src/hosting/commands.ts)과 [참여자별 이력](../../../packages/engine/src/hosting/ledger.ts). 원문 비교, 번호 소비, 대기·완료·만료·결과 불명 구분 |
| `ea8fda0e` | [월드 입력 연결](../../../packages/engine/src/worlds/capture.ts#L88)과 [스텝 실행](../../../packages/engine/src/worlds/instance.ts#L229). 기존 게시 순서 유지, 판정 전 출력 보류, 실패 격리 |
| `6e9f5c86` | [방 선언](../../../packages/engine/src/hosting/definition.ts)과 [연결 검사](../../../packages/engine/src/hosting/link.ts#L129). 명령 정책 합성, 지원 범위와 원본 경로 확인 |
| `fe3c0240` | [공개 진입점](../../../packages/engine/src/hosting/index.ts)과 [접속·명령 처리](../../../packages/engine/src/hosting/play.ts). 참여 ID·접속 번호, 기존 grant와 도메인 실행, 자리 교체·조회 권한 |
| `f0cefdfe` | [참조 해제 시험](../../../tests/world-hosting/lifetime.mjs). 입력 채널을 닫을 때 월드 핸들과 런타임 접근 함수를 함께 해제 |
| `19f62219` | [호스트의 진행 확인](../../../packages/engine/src/hosting/ledger.ts#L26). 기존 게시를 포함한 수신 순번과 접수·확정 번호를 보관 범위 안에서 조회 |
| `adb78eea` | [상점 예제](../../../examples/world-hosting/shop.mjs#L120)와 [설치 패키지 소비자](../../../tests/world-hosting/consumer.mjs)에서 응답 유실·재접속 재현 |
| `fa7e9775` | [배치 검사](../../../tests/world-hosting-commands-link.test.ts). 사용하지 않는 장면의 프로세서가 다른 방의 명령을 막지 않도록 범위 한정 |
| `2f049304` | [좌석 변경 검사](../../../tests/world-hosting-commands.test.ts#L379). 거절된 자리 교체와 출력 콜백 재진입에서 기존 연결·입력 보존 |

### 구현 사용법과 경계

1. 기존 방에 `commands: { version: 2, boundary: 'beforeStep', history: 64 }` 조각을 합친다. 방 선언 자체는 버전 1이다. 같은 게임의 Network 정책에서 Ada의 `buy`를 허용한다. [지원표와 잘못된 조합](../../../tests/world-hosting-commands-link.test.ts)을 확인하고 새 메모리 방을 연다. 선언이 없으면 기존 관전 방을 유지한다.
2. `room.commands`는 신뢰하는 호스트에만 둔다. 호스트가 인증한 자리와 peer로 `join`을 호출한다. 플레이어에게는 [제출·조회 연결](../../../packages/engine/src/hosting/commands.ts#L58)만 전달한다. 응답 유실에 대비해 최초 제출문 전체를 보관한다. 같은 사람이 다시 오면 호스트가 신원을 확인한 후 `reconnect`로 이전 쓰기를 막는다. 새 접속 주소에 원래 제출문을 넣어 `lookup`한다. `exchange`의 성공 중 `kind=final, status=applied`만 구매 성공이다.
3. 새 점유자가 `join`하거나 호스트가 `room.revoke(seat)`하면 기존 쓰기·관전 권한을 폐기한다. 취소 표시는 원래 수신 순번을 유지한다. 호스트가 이전 참여자를 따로 확인한 뒤 `history`로 발급한 연결은 자기 결과만 읽는다. `forget`은 그 조회 자격과 이력을 해제한다. 정상 종료는 `drain` 후 남은 입력을 소유자가 명시적으로 진행한다. `close` 자체는 시간을 진행시키지 않는다.
4. H1-04에서는 호스트의 `inspect(participantId)`로 마지막 접수 번호 `acceptedThrough`, 최종 판정 번호 `finalizedThrough`, 격리 여부 `halted`와 `retained` 각 행의 `sequence, step, order`를 기록한다. 순번은 같은 입력 스텝의 일반 게시까지 포함해 1부터 센다. 결과 조회와 달리 이 진단은 플레이 연결에 제공하지 않는다. 관전 패킷의 처리 번호는 계속 0이고 저장 버전은 없다.

**지원 한계.** 직접 연 단일 수동 고정 주기 월드에 적용한다. 기존 배치의 입력과 출력은 함께 처리하되, 실행 중 배치 추가·해제, 월드 간 경로와 독립 출력이 있는 프로세서는 제한한다. 명령 대기 중 기존 형식 저장·녹화, 녹화 중 명령 추가도 거절한다. 실패한 월드의 내부 변경을 되돌리거나 메모리 이력을 재시작 후 복원하지 않는다. 원래 실행을 잃으면 새 방에서 이전 결과를 확인할 수 없고 자동으로 재구매하지 않는다. 실제 사용자 인증, 외부 지급 서비스, 브라우저 전송은 이번 프로세스 내부 시험 범위에 포함되지 않는다.

### H1-03 시험 판정

시드 71에서 [계약의 기대값](h1-contract.ko.md#acceptance)을 직접 실행, v1과 새 방에 각각 대조했다. 다음 판정은 03 구현 범위다.

| ID | 입력과 실제 결과 | 판정 |
| --- | --- | --- |
| H1-A | [1번 구매와 재전송](../../../tests/world-hosting-commands.test.ts#L86). 재고·잔액·수량 (8,20,0) → (6,12,2), 공급 1건. Bo는 재고 6만 읽었다. v1은 tick 0의 즉시 실행 영수증을 반환했다. | **통과** |
| H1-B | [접수와 순서](../../../tests/world-hosting-commands.test.ts#L157). Bo, 위조 대상, 수량 4, 번호 공백은 입력 0건. 3·3·1개는 가운데만 잔액 부족으로 거절하고 공급 [3,1]. 재고 소진 게시를 앞뒤로 바꾸면 공개 거절과 성공으로 나뉘었다. [대상 선택](../../../tests/world-hosting-command-target.test.ts)은 선행 이동에 따라 Front 1, Back 3, 빗나감 순이었다. | **통과** |
| H1-C | [재접속·교체·포화](../../../tests/world-hosting-commands.test.ts#L287). 원래 참여자는 같은 구매를 조회했고 새 점유자의 과거 조회는 거절됐다. 교체 취소 시 실행 0건. 완료 한도 2·64에서 다음 접수까지 1번을 유지하고 판정 직후 만료했다. 포화 해소 후 거절됐던 번호를 다시 접수했다. | **통과** |
| H1-D | [출력과 장애](../../../tests/world-hosting-commands.test.ts#L484). 10 ms 예약 출력 뒤 20 ms 실패 시 완료 0스텝, 결과 불명, 최종 성공·전달·지급 대역 호출 모두 0건. 120 ms 실패 시 첫 100 ms 결과를 유지했다. 확정 뒤 관측자 오류와 조회로 늘어난 구매·지급 0건. | **통과** |

**최초 불일치와 수정.** 종료한 명령 채널이 런타임 접근 함수만 비우고 이전 핸들을 참조했다. 방·종료 함수·명령 호스트·초기화 후 명령 호스트를 각각 12회 보관하자 핸들 48개가 남았다. 두 참조를 함께 해제하고 같은 검사를 반복한 결과 잔류 핸들 0개였다. 전체 276개 사례에서 원본을 일부러 유지한 대조군 24개만 런타임을 유지했다.

**교차 검토에서 추가한 반례.** 잘못된 peer로 `join`하면 기존 구매가 취소됐고, 출력 전달 중 `watch`와 `revoke`를 호출하면 관전 수가 2에서 0으로 줄었다. 프로세서가 있는 장면을 배치하지 않아도 연결 단계에서 거절됐다. 두 시험 파일을 지정한 `node --import tsx --test`는 수정 전 25개 중 3개 실패로 종료 코드 1이었다. 상태·입력 확인 후에만 자리를 바꾸고 실제 배치를 기준으로 연결을 검사하도록 수정했다. [상점](../../../tests/world-hosting-commands.test.ts)과 [선언](../../../tests/world-hosting-commands-link.test.ts) 두 파일을 다시 실행해 25개 모두 통과했다.

### H1-03 실행 기록

저장소 루트에서 아래 명령으로 새 시험 36개만 선택할 수 있다. 종료 코드 0, 모두 통과했다. 회귀 시험과 겹치므로 합계에 더하지 않았다.

```sh
node --import tsx --test tests/world-hosting-commands-link.test.ts tests/world-hosting-ledger.test.ts tests/world-hosting-commands.test.ts tests/world-hosting-command-target.test.ts tests/multi-world-hosted-input.test.ts
```

| 명령 | 종료 코드와 관측 결과 |
| --- | --- |
| [기존 다섯 대조 실험](verification.ko.md#다섯-대조-실험) · [H1-01 추가 관찰 A~E](h1-observations.ko.md#receipt) · [H1-02 응답 유실](h1-contract.ko.md#replay) | 각각 0. ①·③·⑤ 포함 5개 통과. 추가 관찰과 응답 유실 실험 출력은 H1-02 실행 때와 일치했다. |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 각각 0. 루프백을 허용한 v1 시험 47개, 월드 111개, 시계·컨텍스트 27개 통과. 미커밋 Execution 경로 포함. |
| `npm run test:hosting` · `node --import tsx --test tests/composition-domain.test.ts` · `npm run check` | 각각 0. 호스팅 83개, 도메인 6개와 타입 검사 통과. 위 세 묶음과 합계 274개, 실패·건너뜀 0개. |
| `npm run test:hosting:lifetime` · `npm run build:core` · `node examples/world-hosting/shop.mjs` | 각각 0. 수명 검사 실패 0건. 빌드 후 CLI에서 `CommandConnection.exchange`와 `CommandHost.inspect`를 확인했다. 상점 예제는 `market accepted step 1 cash 20`, `market applied 0 -> 8333 cash 12 outputs 1`을 출력했다. |
| `npm run test:hosting:consumer` | 0. 임시 프로젝트에 실제 배포 파일을 설치했다. H0 5개와 H1 1개 통과. |
| `npm run check:public-api` | **1**. 기존 미커밋 Execution 진입점 1개와 worlds 항목 22개의 분류 누락이 남았다. 호스팅 분류 누락은 없다. |

**커밋 단독 검증.** `git archive 2f049304`를 임시 폴더에 풀고 빌드 의존성만 연결했다. `npm --prefix packages/compose run prebuild`, `npm run check:public-api`, `npm run check`, `npm run test:network`, `npm run test:hosting`, `npm run test:hosting:lifetime`, `npm run test:world-runtime`, `npm run test:hosting:consumer`, `node examples/world-hosting/shop.mjs`가 각각 0으로 끝났다. 공개 진입점 94개, 네트워크 47개, 호스팅 83개, 월드 101개와 설치본 6개를 확인했다. 미커밋 Execution 관련 월드 시험 10개는 이 사본에 없다.

## H1-02 Max

**접수 시 번호를 소비하고, 해당 스텝을 마친 뒤에만 구매 성공을 답한다.** [같은 응답 유실 사례](h1-contract.ko.md#comparison)에 v1 영수증 재사용과 별도 버전의 접수·판정·조회를 적용했다. H1-03에는 두 번째 안을 제안한다. 재접속과 자리 교체를 구분하고 대기 건을 완료 이력에서 분리한다. 스텝 실패 시 방을 격리하고 보류한 출력과 판정 후보를 폐기한다. v1과 H0의 기존 계약은 유지한다.

기준은 `world-hosting` 워크트리의 분리된 HEAD `a8544aea675e2f8430ad5c8a5eedff633beae97d`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 Execution 소스·시험, 설계 제안서·계획·프롬프트·검토 재현을 포함한 40개 파일은 보존했다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다.

| 커밋 | 담당 범위 |
| --- | --- |
| `e53abbf6` | [H1 계약](h1-contract.ko.md). v1 대조 실험과 선택 근거, 명령 주소와 원문, 상태 전이·조회 권한·공개 오류, 순서와 실패 처리 |
| `05b4b130` | [H1 완료 시험별 기대값과 구현 인계](h1-contract.ko.md#acceptance). 응답 유실, 기존 게시와의 순서, 이력 한도, 실패 시점별 검증 조건 |

이 문서의 제안은 사용자 확정 결정과 구분한다. 공통 지침에 따라 제품 코드와 새 자동 시험은 H1-03에서 시작한다.

### H1-02 완료 시험별 근거

| ID | 구현 후 기대값과 이번 대조군의 관측값 | 시간 지정 경로 |
| --- | --- | --- |
| H1-A | 접수 때 잔액 20, 입력 0 µs, 완료 8,333 µs에 (재고 6, 잔액 12, 물품 2)와 공급 1건을 기대한다. [v1 응답 유실](h1-contract.ko.md#replay)에서는 스텝 없이 tick 0 영수증과 잔액 12가 나왔다. [수동 관전](h1-observations.ko.md#frame)은 완료 시각과 세 값이 일치했다. | **미실행** |
| H1-B | 동일 1번을 반복하면 구매 한 번, 새 2번이면 두 번을 기대한다. [v1](h1-observations.ko.md#receipt)은 중복 시 잔액 12, [원시 사건 두 건](h1-observations.ko.md#mail)은 잔액 4다. 3·3·1개 순서에서는 두 번째만 잔액 부족으로 거절됐다. | **미실행** |
| H1-C | 본인의 대기·판정 조회, 자리 교체 시 취소, 새 점유자 차단, 만료와 결과 불명 구분이 필요하다. [재접속](h1-contract.ko.md#replay) 직후 v1 대기 수는 전달 전후 모두 0이었다. 원문 확인 결과는 각각 미처리와 성공이다. [복원 대조](h1-observations.ko.md#restore)에서도 잔액만으로 결과를 구별할 수 없었다. | **미실행** |
| H1-D | 10 ms 출력 후 20 ms 실패에서 최종 성공·외부 지급 0건, 확정 뒤 관측자 예외에서 재실행 0건을 기대한다. [기존 전달](h1-observations.ko.md#effect)에서는 100 ms 스텝 완료 0건에도 연결된 Bank가 1건을 받았다. 실제 지급은 실행하지 않았다. | **미실행** |

### H1-02 실행 기록

| 명령과 근거 | 종료 코드와 결과 |
| --- | --- |
| `node --import tsx packages/cli/src/main.ts`로 가이드·모듈 목록과 API 사용 예 조회 | 목록과 가이드 0. `describe api`에 이름을 한꺼번에 넣자 `schema.invalid`가 발생해 1로 종료했다. 같은 이름을 네 묶음으로 나누자 각각 0으로 종료했다. |
| [기존 다섯 대조 실험](verification.ko.md#다섯-대조-실험) 전체와 [H1-01의 A~E](h1-observations.ko.md#receipt) 명령 | 각각 0. ①·③·⑤ 포함 5개 통과, 추가 관찰 5개도 이전 기록과 일치했다. 미커밋 Execution 경로가 포함된 현재 사본에서 실행했다. |
| [v1 전달 전후와 처리 번호 대조](h1-contract.ko.md#replay)의 `node --import tsx --input-type=module` | 0. 인위적으로 `processed=1`만 적용하자 잔액 20, 대기 0건, 다음 번호 2였다. 문서에서 명령을 다시 추출해 실행해도 세 줄의 출력이 일치했다. |
| `npm run test:network` | 샌드박스에서 `listen EPERM 127.0.0.1`로 5건이 막혀 종료 코드 1이었다. 루프백을 허용해 같은 명령으로 다시 실행한 결과 0, 47개 통과. |
| `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 각각 0. 106·27개 통과. |
| `npm run test:hosting` · `node --import tsx --test tests/composition-domain.test.ts` · `npm run check` | 각각 0. 52·6개 통과, 타입 검사 통과. 기존 회귀 시험은 합계 238개 통과, 실패·건너뜀 0개. |
| [H1-01 실행 기록](#h1-01-실행-기록)의 실패 시점 집중 검사 | 0. 6개 통과. 회귀 시험과 겹쳐 합계에서는 제외했다. |

## H1-01 Ultra

**재전송과 새 구매의 차이는 수신함에 넣기 전에 보존해야 한다.** [두 입력의 최소 반례](h1-analysis.ko.md#minimum)에서 1번의 재전송과 새 2번은 모두 `purchaseItem(2)`로 바뀐다. 같은 경기의 참여자·명령 번호와 기본값 적용 전 원문을 함께 추적해야 한다. [H1-02의 질문](h1-analysis.ko.md#decision)은 응답 유실 뒤 언제 번호를 소비하고 언제부터 성공을 답할 수 있는지다.

기준은 `world-hosting` 워크트리의 분리된 HEAD `2cc150593caf2d38835a15495c0e96d6c09721dc`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. 기존 Execution 소스와 시험, 제안서·계획·프롬프트·검토 재현을 포함한 40개 파일을 보존했다. macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15를 사용했다.

| 커밋 | 담당 범위 |
| --- | --- |
| `2567a68a` | [직접 실행과 대조 실험](h1-observations.ko.md). 시드 71의 v1·도메인·월드·저장형 방·H0 관전을 각각 실행했다. |
| `16664133` | [경로 분석](h1-analysis.ko.md). v1 권한과 이력, 도메인과 수신함, 스텝 실패와 출력 전달을 나눠 조사하고 소스·기존 시험·실행 결과를 대조했다. |

기존 v1의 즉시 판정과 [H0 읽기 계약](h0-verification.ko.md#read)을 분석 기준으로 유지했다. 새 API와 상태 전이는 H1-02 검토 대상이다. 이번 단계에서는 제품 코드나 자동 시험을 추가하지 않았다.

### H1-01 완료 시험별 근거

아래 대조군은 기존 동작의 관측 결과다. H1의 새 경로에 대한 통과 판정은 보류한다.

| ID | 기대값과 기존 경로에서 확인한 차이 | 새 경로 판정 |
| --- | --- | --- |
| H1-A | [①과 실제 관전](h1-observations.ko.md#frame). 2개 구매 직전 잔액 20, v1 영수증과 월드 소비 시각 0, 8,333 µs에 재고 6·잔액 12·물품 2, 공급 1건. 월드에 게시한 시점에는 접수 번호가 없다. | **미실행** · 시간 지정 접수와 최종 결과 연결 필요 |
| H1-B | [1번 재전송](h1-observations.ko.md#receipt)은 출력 1건, [같은 사건 두 번 게시](h1-observations.ko.md#mail)는 출력 2건이다. v1은 권한·인자·순서 오류 시 번호를 유지하고 규칙 거절 영수증은 다시 찾는다. | **미실행** · 판정 전후 중복 처리와 기존 입력 순서 검증 필요 |
| H1-C | [③과 복원](h1-observations.ko.md#restore). 잔액 12인 게임 복원은 미처리, 방 복원은 원래 영수증을 반환했다. v1의 65번째 판정 뒤 1번은 만료된다. 접속을 바꾼 같은 사람과 새 자리 점유자를 peer만으로 구분할 수 없다. | **미실행** · 대기 보존·자리 교체 취소·조회 격리 필요 |
| H1-D | [⑤와 출력 전달](h1-observations.ko.md#effect). 10 ms 출력 후 20 ms에 실패한 월드는 완료 0스텝이다. 연결된 다른 월드에는 1건이 도착했다. 실제 외부 지급은 실행하지 않았다. | **미실행** · 실패 시 최종 성공·지급 0건, 확정 뒤 관측자 실패 시 재실행 0건 검증 필요 |

### H1-01 실행 기록

| 명령과 증거 | 종료 코드와 결과 |
| --- | --- |
| [검토 재현의 다섯 대조 실험](verification.ko.md#다섯-대조-실험) 전체 | 0. 지정한 ①·③·⑤ 포함 5개 통과. 기존 미커밋 Execution 경로도 사용했다. |
| [추가 관찰 A~E](h1-observations.ko.md#receipt)의 각 `node --import tsx --input-type=module` 블록 | 각각 0. 문서에서 다시 꺼내 실행한 출력은 최초 기록과 같았다. `git archive 2567a68a`에서 엔진 소스·상점 선언·설정·관찰 문서를 꺼내 기존 의존성만 연결한 임시 사본에서도 5개 출력이 일치했다. |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 각각 0. 47·106·27개 통과. |
| `npm run test:hosting` · `node --import tsx --test tests/composition-domain.test.ts` · `npm run check` | 각각 0. 52·6개 통과, 타입 검사 통과. 위 세 묶음과 합쳐 238개 통과, 실패·건너뜀 0개. |
| 아래 실패 시점 집중 검사 | 0. [확정 뒤 구독자 실패](../../../tests/multi-world-execution.test.ts#L50) 등 6개 통과. 이미 실행한 시험과 겹치므로 합계에 더하지 않았다. |

```sh
node --import tsx --test \
  --test-name-pattern='a world owns each instant|Only declared rejections|Failed host operations|output receiver failure|H0-D: a failed step exposes' \
  tests/multi-world-execution.test.ts tests/composition-network-actions.test.ts tests/composition-network-room.test.ts \
  tests/multi-world.test.ts tests/world-hosting.test.ts
```

## H0-05 Ultra

**H0 완료 시험 4개 모두 통과, 실패·미실행 0개.** 같은 프로세스에서 한 소유자의 완료본을 관전자별로 읽는다. [설치한 엔진의 실제 응답](h0-verification.ko.md)까지 확인했다. H1에서는 원래 소유자의 진행 경로를 유지하며 명령과 판정의 상관관계를 조사한다.

기준은 `world-hosting` 워크트리의 분리된 HEAD `bd39079932aaed88447b0684553bd840c0550b0f`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. [기존 변경](#작업-기준과-범위)에 포함된 Execution과 설계·계획·계약 파일을 보존했다. `package.json`은 `test:hosting:consumer`만 분리해 커밋했다. 기존 40개 파일의 내용과 스테이징 전후 경로를 대조했다. macOS 26.2, Apple M1 Max, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다.

### H0-05 시험 판정

[시드 71의 상점](../../../tests/network-counter.ts)과 [직접 실행 기록](../../../tests/world-hosting/trace.mjs)을 대조했다. 아래 건수는 `test:hosting`의 ID별 분류다. 별도 v1 시험 1개를 포함해 52개다.

| ID | 독립 기대값과 관측 결과 | 판정 |
| --- | --- | --- |
| H0-A | 새 방과 빌린 방에 0·1·3명. 시작 규칙과 ready 출력은 각각 1회, 같은 판 10회 조회 중 입력·시각·다음 난수 불변. 전원 해제 후 빌린 상점에서 추가 구매가 성공했다. 세대·시계 교체 후 옛 방의 종료가 원본을 닫지 않았다. | **16개 통과** |
| H0-B | Ada의 재고·잔액·수량 (8,20,0) → (6,12,2), Bo의 재고 8 → 6. 각자 전체 1 → 변경 2 → 빈 변경 3 → 기준 999로 전체 4. 단가 노출 0건. 권한 교대 1,024회, 이전 접속 거절 3,069건, 비공개 값 노출 0건. | **7개 통과** |
| H0-C | 정·역순 합성과 오류 경로가 일치했다. 소유자·시간 공급자 중복, 단가 5의 다른 게임, 잘못된 공개 필드와 저장 필수를 거절했다. 공유 시계에 100 ms 한 번으로 두 방 각각 12스텝이다. | **17개 통과** |
| H0-D | [분할 읽기 대조군](../../../tests/world-hosting/boundaries.mjs)의 잔액 20·수량 2 혼합을 64/64회 검출했다. 확정본 혼합 0/64회, 원본 핸들 노출·관전 쓰기 0건. 10 Hz에서 첫째·둘째 스텝 실패 뒤 마지막 성공 점수 0·1만 보였다. | **11개 통과** |

### H0-05 최초 불일치와 커밋

[재현 입력과 수정 근거](h0-verification.ko.md#최초-차이와-수정)를 함께 기록했다. 세션 수명·공개 범위·선언 경로를 나눠 검토하고 동일한 상점과 설치본에서 결과를 합쳤다.

| 커밋 | 변경 경로와 재검사 |
| --- | --- |
| `5a963bc1` | [세션 종료권](../../../packages/engine/src/hosting/index.ts#L194)과 [월드의 교체 통지](../../../packages/engine/src/worlds/runtime.ts#L175). `node --import tsx --test tests/world-hosting.test.ts`에서 24개 중 5개가 늦은 종료로 실패했다(코드 1). 수정 후 `node --import tsx --test tests/world-hosting.test.ts tests/world-hosting-capture.test.ts`에서 36개 통과(0). 수명 검사도 144개 잔류(1)에서 0개(0)로 바뀌었다. |
| `07de6b95` | [직렬화된 선언 검증](../../../packages/engine/src/hosting/definition.ts#L85). `node --import tsx --test tests/world-hosting-link.test.ts`에서 순서에 따라 오류 위치가 달라진 1건을 수정했다. 11/12(1) → 12/12(0). |
| `9849fe56` | [스텝 중 재진입과 실패 후 커서](../../../tests/world-hosting.test.ts#L462). 출력 중 조회 거절, 변경 2와 전체 3의 마지막 성공 지점을 대조했다. 통합 시험 단독 24/24(0). |
| `8646c52d` | [임시 설치](../../../tests/world-hosting/installed.mjs)와 [외부 수신 시험](../../../tests/world-hosting/consumer.mjs). 최초 실행 `npm_config_offline=true node --import tsx tests/world-hosting/installed.mjs`에서 출력의 초 단위 기대값을 바로잡았다. 4/5(1) → 5/5(0). |

### H0-05 최종 재현

| 명령 또는 재현 위치 | 종료 코드와 관측값 |
| --- | --- |
| `npm run check` · `npm run test:hosting` | 각각 0. 타입 검사와 52개 통과. 최초 기준은 43개 통과였다. |
| `npm run test:hosting:lifetime` | 0. [216회 수명 관찰](../../../tests/world-hosting/lifetime.mjs)에서 의도적으로 보관한 런타임 24개 외 잔류 0개. |
| `npm run --silent bench:hosting -- --check` | 0. 120 Hz, 120스텝, 스텝 전 0·30·60·90에 2·1·1·1개 구매. 14개 조건, 패킷 134,280개, 실패 0건. H0-04 검사 출력과 일치했다. [기존 원자료](../../measurements/world-hosting/h0.json)도 별도로 재계산했다. |
| `npm_config_offline=true npm_config_loglevel=error npm run test:hosting:consumer` · `node examples/world-hosting/shop.mjs` | 각각 0. 엔진 0.2.0 패키지를 새로 빌드해 임시 설치, 5개 통과. 예제는 관전 종료 뒤 원래 소유자가 재고 6을 읽었다. 오프라인 옵션은 의존성이 캐시에 있을 때 사용한다. |
| `npm run test:network` · `npm run test:world-runtime` · `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 각각 0. 기존 시험 47·106·27개 통과. 관전 52개를 더한 232개 모두 실패·건너뜀 0개. |
| [기존 대조 실험 ①~⑤](verification.ko.md#다섯-대조-실험) · [기존 v1 브라우저 전송](verification.ko.md#브라우저-전송) | 각각 0. 다섯 실험 통과. Chrome의 WebSocket과 로컬 WebRTC에서 구매 후 잔액 12·수량 2, 대기 0건. 관전 소켓은 H0 범위 밖이다. |
| `npm run check:public-api` | **1**. 작업 전후 출력이 같다. 미커밋 `execution` 진입점 1개와 `worlds` 22개의 분류 누락이다. H0 관련 누락은 0건이다. |

**커밋 단독 검증.** `git archive 8646c52d`를 임시 폴더에 풀고 빌드용 `node_modules`만 연결했다. `npm --prefix packages/compose run prebuild`, `npm run check:public-api`, `npm run --silent bench:hosting -- --check`, `npm run test:hosting`, `npm run test:hosting:lifetime`, `node examples/world-hosting/shop.mjs`, `npm run test:hosting:consumer`가 각각 0으로 끝났다. 공개 진입점 94개, 관전 52개와 별도 설치본 5개를 확인했다. 고정 입력 검사·수명 검사·예제 출력은 워크트리와 같았다. 설치본은 별도 임시 폴더에서 npm 캐시와 실제 배포 파일을 사용했다. 기존 Execution 소스가 필요한 대조 실험은 원래 워크트리에서 실행했다.

## H0-04 Persistent

**같은 연결이 같은 확정본을 다시 읽을 때만 표본을 재사용한다.** 소유자의 읽기 가능 여부와 중단 상태는 매번 확인한다. 이전 응답의 주소와 커서가 정확히 일치해야 한다. 새 연결·다른 기준·공개 범위 변경은 현재 권한으로 전체 상태를 받는다. [3명 × 스텝당 10회](h0-measurements.ko.md#cost)의 폴링당 평균 비용은 p50이 1,116 → 458 ns, p95가 1,658 → 1,721 ns였다. 응답 3,600개에 패킷 510,072 B로 전후 동일했다. [단독 측정](h0-measurements.ko.md#tail)에서는 p95 상승이 재현되지 않았다. 운영 한도는 정하지 않았다.

기준은 `world-hosting` 워크트리의 분리된 HEAD `0a362c131195d23c12eecaca121aafe208ecf35a`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. [시작 때부터 있던 변경](#작업-기준과-범위)에는 Execution과 설계·계획·프롬프트 문서가 포함된다. `package.json`에서는 아래 두 실행 명령만 분리해 커밋했다. 40개 파일 모두 기존 내용이 유지됨을 확인했다. 이번 비교는 한 담당자가 순서대로 실행했다.

| 커밋 | 변경과 근거 |
| --- | --- |
| `7f9f94c9` | [방 종료](../../../packages/engine/src/hosting/index.ts#L228)와 [참조 해제 시험](../../../tests/world-hosting/lifetime.mjs). 연결 0개여도 남던 세션·런타임·핸들 144개를 해제했다. |
| `52b14239` | [고정 입력과 독립 기대값](../../../tests/world-hosting/trace.mjs), [시점·권한 대조군](../../../tests/world-hosting/boundaries.mjs), `bench:hosting`과 `test:hosting:lifetime`을 추가했다. |
| `0b86c068` · `d477ffc6` | [같은 확정본의 반복 읽기](../../../packages/engine/src/hosting/spectator.ts#L105)와 [재사용 가능한 빈 변경분](../../../packages/engine/src/network/projection.ts#L46)을 분리해 측정했다. 동결한 패킷을 중복 순회하지 않는다. |
| `b095ce55` | [커서의 데이터 속성](../../../tests/world-hosting.test.ts#L657)을 검사한 값으로 판정한다. 저장된 번호가 1인데 다시 읽을 때 2를 반환하던 사례에서 전체 상태를 재전송한다. |
| `66a3e8bb` · `241ad566` | [단독 실행과 GC 관찰](../../../tests/world-hosting/bench.mjs), [원자료](../../measurements/world-hosting/h0.json). 48개 프로세스의 11,160개 실측 표본과 수명 검사 9회, 표본분산·실패 횟수를 보관했다. |

### H0-04 시험 판정

[시드 71의 고정 기록](h0-measurements.ko.md#trace)과 [최초 차이 및 변경 채택 근거](h0-measurements.ko.md#changes)를 사용한다. 아래 건수는 `test:hosting`의 시험 이름 기준이다. v1 전용 시험 1개를 합쳐 43개다.

| ID | 입력과 기대 | 04 관측과 판정 |
| --- | --- | --- |
| H0-A | 0·1·3·16·64명, 120 Hz 120스텝. 한 번만 생성·시작하고 읽기가 시간·난수·입력에 영향을 주지 않는다. | **9개 통과**. 시작 횟수는 0·1·3명에서 확인했다. 모든 측정 조건의 저장본과 출력이 직접 실행과 같았다. 빌린 방을 닫은 뒤 원래 소유자가 계속 진행했다. [수명 검사](h0-measurements.ko.md#release)에서 불필요한 참조 0개였다. |
| H0-B | 두 개 구매, 같은 자리 역할 교체, 잘못된 커서 및 재접속에서 전체 상태로 복구한다. | **7개 통과**. Ada는 `(8,20,0) → (6,12,2)`, Bo는 `8 → 6`만 받았다. 1,024회 교대 중 이전 연결·프레임 거절 3,069회, 비공개 노출과 남은 구독은 0건이었다. |
| H0-C | 두 번째 소유자·시간 공급자, 다른 게임·필드, 미지원 저장 및 선언 순서 교환. | **15개 통과**. 잘못된 연결은 실행 전에 거절하고 순서를 뒤집어도 진단과 충돌 경로 쌍이 같았다. |
| H0-D | 패킷을 만드는 동안 다음 스텝을 확정하고 관전 쓰기·기준 위조를 시도한다. | **11개 통과**. [대조군](h0-measurements.ko.md#boundary) 혼합 64/64, 확정본 혼합 0/64. 핸들 노출·관전 쓰기 0건이다. 권한 검사에서 거절된 요청은 커서를 소모하지 않았다. |

<a id="h0-04-checks"></a>

### H0-04 실행 기록

macOS 26.2 arm64, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15. 작업 전에 [가이드·API와 예제](#명령과-실행-결과)를 조회했다. 아래는 워크트리 루트에서 실행한 최종 검사다.

| 명령 | 종료 코드와 결과 |
| --- | --- |
| `npm run build:core` · `npm run check` | 각각 0. 코어 빌드·목록 갱신과 타입 검사 통과. |
| `npm run test:hosting` · `npm run test:hosting:lifetime` | 각각 0. 관전 43개 통과, 의도적으로 남긴 런타임 24개 외 잔류 0개. |
| `npm run --silent bench:hosting -- --check` · [측정 명령](h0-measurements.ko.md#replay) | 각각 0. 14개 조건의 전체 사전 검사에서는 134,280개 프레임을 직접 기대값과 비교했다. 측정 실패 0건. |
| `node examples/world-hosting/shop.mjs` | 0. 새 방과 빌린 방에서 공개 범위가 맞았고 해제 후 소유자가 재고 6을 읽었다. |
| `npm run test:network` · `npm run test:world-runtime` | 각각 0. 47개·106개 통과. |
| `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 0. 27개 통과. 위의 관전·Network·월드와 합계 223개, 실패·건너뜀 0개. |
| [기존 다섯 대조 실험](verification.ko.md#다섯-대조-실험) · [브라우저 전송](verification.ko.md#브라우저-전송) | 각각 0. 5개 대조군 통과. 기존 v1 WebSocket과 로컬 WebRTC 모두 3조각, 잔액 12·보유 2·보정값 5, 대기 0건. H0 관전은 프로세스 내부 경로다. |
| `npm run check:public-api` | **1**. 기존 미커밋 `execution` 진입점 1개와 `worlds` 분류 22개가 누락됐다. H0 관련 항목은 0개다. |

**커밋만 분리한 확인.** `git archive 66a3e8bb`로 임시 사본을 만들고 같은 `node_modules`를 연결했다. `npm --prefix packages/compose run prebuild`, `npm run check:public-api`, `npm run --silent bench:hosting -- --check`, `npm run test:hosting`, `npm run test:hosting:lifetime`, `node examples/world-hosting/shop.mjs`가 각각 0으로 끝났다. 공개 진입점 94개와 관전 시험 43개를 확인했다. 미커밋 Execution이 필요한 시험은 원래 워크트리에서만 실행했다.

**H0-05 인계.** 읽기 권한·세대·주체·커서와 소유자 종료 책임을 외부 결과로 다시 대조한다. 같은 역할도 연결마다 독립적이다. 종료 후 `room.count()`와 보관 중인 방의 참조 해제를 함께 확인한다. p95가 부하 구성에 따라 달라졌으므로 이번 수치로 운영 한도를 정하지 않는다.

## H0-03 Ultra

**실행 중인 방 하나에 관전자만 추가한다.** [예제](../../../examples/world-hosting/shop.mjs)는 `everlight-engine/hosting`을 사용한다. 루트 진입점의 `hosting`도 같은 모듈이다. 선언을 `roomFragment`와 `composeRooms`로 조합한 뒤 `compileHosting`으로 연결한다. 성공한 계획의 `report`에서 방 유형별 시간 출처, 필드별 공개 대상, 열기·연결·쓰기·저장 지원 여부를 먼저 확인한다.

| 호스트가 호출할 동작 | 결과와 책임 |
| --- | --- |
| `plan.open(type, roomId, { seed: 71 })` | 단일 수동 월드의 `{ room, session }`을 돌려준다. 실제 게임 조작과 시각 0 출력 수신은 신뢰하는 호스트 몫이다. 활성 방을 닫으면 소유한 세션을 종료한다. |
| `plan.attach(type, roomId, session, handle)` | `runtime.host(session)`의 실제 핸들로 실행 중이거나 일시 정지한 월드의 완료본을 빌린다. 방을 닫아도 원래 소유자가 계속 진행하고 종료한다. |
| `room.watch(seat, peer)` · `room.revoke(seat)` | 호스트가 인증한 자리와 공개 대상을 배정하거나 취소한다. 같은 자리를 다시 배정하면 기존 연결과 화면을 먼저 폐기한다. 별도 자리의 같은 Ada는 독립된 연결이다. |
| `connection.poll(view.after)` · `view.accept(frame)` | `spectatorView(connection)`이 발급받은 로컬 프레임만 적용한다. 커서 유실 시 전체 상태로 교체한다. 다른 접속의 프레임은 거절한다. 관전자에게는 연결의 `poll`과 `close`만 넘긴다. |

확정본에는 완료한 스텝 수와 시계 위치가 들어간다. `post`나 출력 콜백에서는 새 판을 만들지 않는다. 각 스텝 성공 시 고정한 숫자만 읽고 각 연결의 커서를 따로 진행한다. 기존 Network v1의 즉시 구매·행동 권한·접속 번호와 저장 형식은 유지했다. 새 방의 쓰기·복구, 실제 계정 인증, 전송·학습 연결은 열지 않았다.

### 담당 범위와 커밋

기준은 `world-hosting` 워크트리의 분리된 HEAD `708aa0f936d48630ddba715df553d5b029af9135`다. 시작 때 추적 변경 12개, 미추적 29개, 스테이징 0개였다. [H0-01의 변경 목록](#작업-기준과-범위)과 H0-02 계약이 포함된다. 각 작업의 스테이징 전후 파일을 대조했다. `package.json`에서는 `./hosting` 진입점과 `test:hosting`만 포함했다. 기존 Execution 스크립트·진입점과 다른 변경은 건드리지 않았다.

| 커밋 | 담당 경로와 검증 |
| --- | --- |
| `383d6b4c` | [Network 공개 계산](../../../packages/engine/src/network/projection.ts#L35)을 기존 서버와 관전에서 공유한다. [표본과 v1 호환성](../../../tests/world-hosting-projection.test.ts) 4개 통과. |
| `e4d1976b` | [월드 확정본](../../../packages/engine/src/worlds/capture.ts#L156)과 `Instance`·`WorldRuntime`의 완료 및 만료 시점. [월드 단위 시험](../../../tests/world-hosting-capture.test.ts) 12개 통과. |
| `89acd25f` | [방 조각](../../../packages/engine/src/hosting/definition.ts#L79), [지원표와 계획 연결](../../../packages/engine/src/hosting/link.ts#L79), 기존 Network 바인딩 재사용. [연결 검사](../../../tests/world-hosting-link.test.ts) 10개 통과. |
| `19ce9d0e` | 통합 담당자가 [공개 진입점](../../../packages/engine/src/hosting/index.ts), [관전 세션](../../../packages/engine/src/hosting/spectator.ts), 타입·패키지·API 목록과 [통합 시험](../../../tests/world-hosting.test.ts)을 함께 관리했다. 15개 통과. |
| `22b57367` | [상점 예제](../../../examples/world-hosting/shop.mjs)에서 공개 패키지만 사용해 새 방과 빌린 방을 실행했다. |

### H0-03 시험 판정

시드 71을 사용하고 시각을 직접 주입했다. [계약의 기대값](h0-contract.ko.md#acceptance)과 실행 결과를 비교했다. 아래 건수는 시험 이름에 붙은 ID 기준이며 v1 전용 회귀 1건을 더해 41개다.

| ID | 입력과 기대 | 관측값 · 03 판정 |
| --- | --- | --- |
| H0-A | 새 방과 빌린 방에 0·1·3명, 같은 판 10회 읽기. 시각 0은 1회, 입력·난수 불변, 빌린 세션 유지. | **9개 통과**. `ready` 1건, 반복 조회 전후 저장본 일치, 다음 두 추첨값은 관전자 0명과 일치했다. 마지막 해제 후 연결은 0개, 원본의 다음 입력 처리는 성공했다. |
| H0-B | 수동 120 Hz, 2개 구매 전후 필드, 기준 999·유실·역할 변경·정책 변경·재접속. | **6개 통과**. Ada는 `(8,20,0) → (6,12,2)`, Bo는 재고 `8 → 6`만 받았다. 단가·행동·쓰기 노출 0건. 재전송은 전체 상태이며 축소 직후 잔액·수량과 지연 패킷을 폐기했다. |
| H0-C | 조각 역순, 같은 월드 별칭, 다른 단가·시계, 미지원 저장 거절. 두 방의 공유 출처에 100 ms 주입. | **15개 통과**. 충돌 경로 쌍과 코드가 같았다. 실패한 예약을 정상 요청이 재사용했다. 120 Hz 두 방 모두 12스텝이었다. |
| H0-D | 필드 읽기 사이 구매와 인코딩 도중 판 교체, 쓰기 위조, 10 Hz에서 20·120 ms 실패. | **10개 통과**. 대조군의 `(20,2)`를 검출했다. 관전 패킷 혼합·핸들 노출·쓰기 0건. 원본 점수가 1·2여도 마지막 성공값은 각각 0·1이었다. |

**통합 중 처음 발견한 차이.** 새 방에서 `reset → start → 같은 방 ID로 새 세대 연결 → 이전 방 close` 순으로 호출하면 새 세대까지 종료됐다. 소유 세대와 현재 등록을 대조해 이전 방의 반납이 새 연결에 영향을 주지 않도록 수정했다. 새 세대에 다시 연결한 뒤에는 원래 세션을 보유한 호스트가 종료를 맡는다. 다른 방 ID로 같은 월드를 다시 연결할 때 첫 등록의 경로가 사라지던 문제도 실제 핸들별 경로를 보존해 수정했다. 두 반례 모두 [통합 시험](../../../tests/world-hosting.test.ts)에 포함했다.

### H0-03 실행 기록

macOS arm64, Node.js 24.18.0, npm 11.16.0, tsx 4.23.15. 워크트리 루트에서 [가이드·API 조회](#명령과-실행-결과)를 먼저 수행했다. [기존 실험 ①~⑤](verification.ko.md#다섯-대조-실험) 5개와 [H0-01 A~E](h0-analysis.ko.md#probes), [두 설계 대조](h0-contract.ko.md#replay), [둘째 스텝 실패](h0-contract.ko.md#partial)를 재현했다. 셸 종료 코드는 모두 0이었다.

```sh
npm run build:core
node --import tsx packages/cli/src/main.ts get api --module hosting
node --import tsx packages/cli/src/main.ts describe api compileHosting,HostingPlan.open,HostingPlan.attach,HostedRoom.watch,Spectator.poll,spectatorView
npm run check
npm run test:hosting
node examples/world-hosting/shop.mjs
npm run test:network
npm run test:world-runtime
node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts
```

위 명령은 각각 종료 코드 0이었다. `test:hosting`은 `tests/world-hosting*.test.ts` 네 파일을 실행했다. 기존 Network 47개, 월드 106개, 실행 시계·컨텍스트 27개까지 **총 221개 통과, 실패·건너뜀 0개**다. [기존 브라우저 전송 명령](verification.ko.md#브라우저-전송)도 종료 코드 0이었다. WebSocket과 로컬 WebRTC 모두 3조각, 구매 후 잔액 12·보유 2, 보정 위치 5, 대기 요청 0건을 확인했다. 브라우저 검증 대상은 기존 v1 전송이다.


**공개 API 확인.** 첫 `npm run check:public-api`는 구현 전과 후 모두 종료 코드 1로 같은 24건을 보고했다. 그중 1건은 `@everlight/compose`가 로컬 엔진을 찾지 못해 생긴 `aggregation` 누락이었다. 아래 준비 명령과 색인 갱신은 각각 0으로 끝났다. 현재 워크트리에서 다시 검사한 결과는 종료 코드 1이었다. 남은 23건은 기존 미커밋 Execution 진입점과 worlds 항목의 분류 누락이다. H0 관련 누락은 0건이다.

```sh
npm --prefix packages/compose run prebuild
npm run build:functions
npm run check:public-api
```

**커밋 단독 검증.** `git archive 22b57367`로 소스만 별도 임시 폴더에 꺼내 기존 `node_modules`를 연결했다. `node_modules/.bin/tsc -p tsconfig.core.json`, `npm run test:hosting`, `node examples/world-hosting/shop.mjs`가 모두 0으로 끝났다. 41개 시험이 통과했고 기존 워크트리에서 얻은 예제 출력과 일치했다. 이 사본도 Compose 준비 전에는 `aggregation` 1건으로 감사가 실패했다. `npm --prefix packages/compose run prebuild` 후 `npm run check:public-api`는 공개 진입점 94개를 확인하고 0으로 끝났다.

**H0-04 인계.** 시드 71과 동일한 입력 기록에서 관전자 0·1·3명과 같은 판 10회 조회를 기준으로 삼는다. `room.count()`로 해제 전후 연결 수를 확인하고, 전체·차이 프레임과 허용 필드를 따로 기록한다. 지연·메모리·처리량은 이번 시험에서 측정하지 않았다.

## H0-02 Max

**선택한 계약**은 소유자 하나가 성공한 각 스텝 직후 지정한 필드 값을 고정하고 관전 연결마다 기존 Network 공개 정책을 적용하는 방식이다. 새 방은 세션을 한 번 열고 닫는다. 빌린 방은 `runtime.host`에서 찾은 월드의 읽기 등록만 반납한다. [같은 상점의 두 방식](h0-contract.ko.md#comparison) · [선언과 지원표](h0-contract.ko.md#declaration) · [종료 책임](h0-contract.ko.md#lifetime) · [확정 시점](h0-contract.ko.md#point) · [공개 값과 거절](h0-contract.ko.md#public)

| 완료 시험 | 02에서 재현한 현행 동작 | H0-03에서 구현할 기대값과 현재 판정 |
| --- | --- | --- |
| H0-A 수명 | [B](h0-analysis.ko.md#b)에서 시각 0 출력 1건, 구독 해제 후 원본은 3스텝까지 진행했다. | **미실행**. 관전자 0·1·3명에서 생성·시작 1회, 빌릴 때 추가 0회다. 10회 조회 전후 시간·난수·입력이 같아야 한다. |
| H0-B 범위 | [C](h0-analysis.ko.md#c)에서 Ada에게 세 필드와 `buy`, Bo에게 재고만 보였다. Ada의 v1 재접속은 이전 접속을 무효화했다. | **미실행**. 관전 Ada는 `(8,20,0) → (6,12,2)`, Bo는 재고 `8 → 6`만 본다. 단가·쓰기 권한 0건, 기준 유실·권한 변경 시 전체 교체다. |
| H0-C 충돌 | [A](h0-analysis.ko.md#a)에서 구매 직후 잔액 12와 20으로 갈렸다. [E](h0-analysis.ko.md#e)에서 두 스케줄러 등록은 성공했고 두 번째 진행이 거절됐다. | **미실행**. 중복 소유·진행, 다른 게임·필드, 미지원 저장은 실행 전에 거절한다. 역순에서도 코드와 양쪽 경로가 같아야 한다. |
| H0-D 읽기 | [C](h0-analysis.ko.md#c)의 분할 읽기에서 `(20,2)`, [D](h0-analysis.ko.md#d)와 [두 스텝 실험](h0-contract.ko.md#partial)의 실패 후 원본 점수는 각각 1과 2였다. | **미실행**. 같은 판만 전송하고 위 실패 시 각각 0점과 1점이 마지막 성공이다. 혼합·핸들 노출·관전자에 의한 변경은 0건이어야 한다. |

### H0-02 기준과 증거

- `world-hosting` 워크트리의 분리된 HEAD는 `708aa0f936d48630ddba715df553d5b029af9135`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. [H0-01의 작업 기준](#작업-기준과-범위)에 적은 미커밋 Execution·월드·규칙·설계 문서와 01의 분석·진행 기록을 포함한다.
- 이번에 [h0-contract.ko.md](h0-contract.ko.md)에 설계와 대조 실험을 추가하고 이 파일의 진행 상태와 인계를 갱신했다. 사용자 확정 결정의 변경은 없다. 제품 코드, 자동 시험, 기존 검토 기록은 그대로다.
- macOS arm64, Node.js 24.18.0, npm 11.16.0, tsx 4.23.15. [01의 조회 명령](#명령과-실행-결과) 중 빌드를 제외한 가이드·API 조회를 다시 실행했다. 기존 색인을 사용했고 모두 종료 코드 0이었다. 아래 명령과 입력은 이 워크트리 루트 기준이다.

| 명령·입력 | 종료 코드 | 기대값과 실제값 |
| --- | ---: | --- |
| [기존 실험 ①~⑤](verification.ko.md#다섯-대조-실험) | 0 | 5개 모두 기존 기대와 일치했다. ②에서 120 Hz 두 방의 100 ms 진행은 각각 12회, 중복 공급 시 24회였다. |
| [H0-01 A~E](h0-analysis.ko.md#probes) | 각 0 | 시드 71과 고정 시각의 원출력 5개와 일치했다. E는 난수를 쓰지 않는다. |
| [시드 71, 수동 120 Hz 상점 복사](h0-contract.ko.md#replay) | 0 | 독립된 저장본은 다음 구매를 반영하지 않았다. 첫 구매 직후 원본과 복사본의 잔액은 12와 20, 두 번째 구매 후 원본과 첫 성공값은 4와 12였다. |
| [시드 71, 10 Hz 두 스텝 중 120 ms에 실패](h0-contract.ko.md#partial) | 0 | 한 스텝만 완료했다. 예상대로 중간 변경이 남아 성공 시점의 점수 1과 사후 원본의 2가 달랐다. |
| `npm run test:network` | 0 | 47개 통과 |
| `npm run test:world-runtime` | 0 | 106개 통과 |
| `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 0 | 27개 통과 |

기존 회귀 시험은 총 180개로 실패·건너뜀 0개다. 브라우저 전송과 부하 측정은 이번 설계 범위에서 실행하지 않았다. 신규 경로 시험의 구체적인 입력·기대값은 [계약 6절](h0-contract.ko.md#acceptance)을 사용한다.

## H0-01 Ultra

**핵심 질문**은 기존 실행자가 완료한 한 판을 어느 시점에 어떤 식별자로 고정하고, 그 판의 허용된 값만 독립된 관전 연결에 빌려줄 것인가다. [소유권과 해제 책임](h0-analysis.ko.md#2-생성시작해제-책임), [상대별 필드 추적](h0-analysis.ko.md#3-상점-선언에서-클라이언트까지), [대조군과 두 후보](h0-analysis.ko.md#4-한-번의-읽기가-안전하려면)를 다음 설계의 입력으로 사용한다.

| 완료 시험 | 01에서 확인한 근거 | 새 호스팅 경로의 판정 |
| --- | --- | --- |
| H0-A 생성과 수명 | [B](h0-analysis.ko.md#b)에서 원본 세션과 빌린 런타임이 같았고 시작 출력은 1건이었다. 구독을 해제해도 원본은 3스텝까지 진행했다. | **미실행**. 관전자 수에 따른 생성 횟수, 난수와 입력 소비 위치 불변을 검사할 구현이 필요하다. |
| H0-B 공개 범위 | [C](h0-analysis.ko.md#c)에서 Ada는 세 필드와 구매 권한, Bo는 재고만 받았다. 같은 Ada의 두 번째 접속으로 첫 접속 번호가 무효화됐다. | **미실행**. 플레이어 권한과 관전 권한의 분리, 역할 축소와 이전 캐시 폐기가 남았다. |
| H0-C 연결 검사 | [A](h0-analysis.ko.md#a)에서 서로 다른 실행의 잔액은 12와 20이었다. [E](h0-analysis.ko.md#e)에서 두 스케줄러에 같은 소유자를 각각 등록할 수 있었다. | **미실행**. 이중 소유와 진행, 다른 게임·저장 정책과의 충돌을 바인딩 전에 검출해야 한다. |
| H0-D 한 판의 읽기 | [C](h0-analysis.ko.md#c)에서 시각 0에 잔액 20과 수량 2를 섞을 수 있었다. [D](h0-analysis.ko.md#d)에서 실패한 스텝의 중간값도 읽혔다. | **미실행**. 혼합과 실패한 판의 공개를 거절하고 원본 핸들과 변경 권한의 노출을 막는 검증이 남았다. |

### 작업 기준과 범위

- 저장소의 기존 `horizon_worktrees` 아래 `world-hosting` 워크트리를 `708aa0f936d48630ddba715df553d5b029af9135`의 분리된 HEAD로 만들었다. 원본 `main`을 전환하지 않았다. 최초 체크아웃 직후 변경과 스테이징은 없었다.
- 해당 커밋에는 설계 문서와 Execution 코드가 없어 원본의 작업 중 상태 일부를 복사했다. 분석 시작 시 추적 파일 12개 변경, 미추적 26개, 스테이징 0개였다. **기준 커밋만으로는 아래 명령 전체를 재현할 수 없다.**
- 관련 입력은 `rules/constitution`·`rules/development-mode`, 결정 이력과 문서 목록, `docs/features/world-hosting`의 기존 네 문서, 멀티 월드·Execution·Interface 참조 문서와 실행 가이드다. 실행에는 원본의 `package.json`·`tsconfig.json`, `packages/engine/src/{chrono,composition}/frequency.ts`, `execution/`, `worlds/{index,scheduler,execution,execution-scheduler,operation}.ts`와 관련 시험 세 파일을 사용했다. `node_modules`는 원본 설치의 독립 사본이다.
- 작업은 소유권과 초기화, 상대별 공개, Execution 진행을 나눠 조사하고 같은 워크트리에서 대조 실험으로 확인했다. H0-01이 추가한 파일은 이 기록과 [h0-analysis.ko.md](h0-analysis.ko.md) 두 개다. 기존 [검토 기록](verification.ko.md)과 제품 소스, 자동 시험은 편집하지 않았다. 계약 선택은 02에 남겼다.

### 명령과 실행 결과

macOS arm64, Node.js 24.18.0, npm 11.16.0, tsx 4.23.15. 아래 경로는 새 워크트리 루트 기준이다. 조회 목록이 없어 첫 `get guide`에서 `api.index`를 확인했다. `npm run build:core`로 다시 생성한 뒤 조회했다. 빌드는 종료 코드 0으로 82개 모듈의 함수 1,828개를 색인했다. `@everlight/compose#aggregation` 하나가 색인되지 않았다는 경고가 있었다. H0에서 확인한 진입점은 조회됐다.

```sh
npm run build:core
node --import tsx packages/cli/src/main.ts get guide
node --import tsx packages/cli/src/main.ts find guide 네트워크
node --import tsx packages/cli/src/main.ts describe guide gameplay/network
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get api --module composition
node --import tsx packages/cli/src/main.ts get api --module network
node --import tsx packages/cli/src/main.ts get api --module worlds
node --import tsx packages/cli/src/main.ts get api --module runtime
node --import tsx packages/cli/src/main.ts get api --module execution
node --import tsx packages/cli/src/main.ts describe api compileNetwork,replica,compileWorlds,WorldRuntime.read,openExecutionWorld,compileExecution,host,run
```

| 실행 | 종료 코드 | 관측 결과 |
| --- | ---: | --- |
| 위 조회 명령 | 0 | 가이드·모듈 목록과 관련 진입점, 사용 예를 확인했다. |
| [기존 실험 ①~⑤](verification.ko.md#다섯-대조-실험) | 0 | 5개 통과. ①의 최초 불일치는 구매 직후다. 손계산과 서버는 12, 입력을 받지 않은 월드는 20이었다. |
| [추가 관측 A~E](h0-analysis.ko.md#probes) | 각각 0 | 시드 71과 고정 시각의 반례를 재현했다. E는 난수를 사용하지 않는 작업 카운터다. 예상한 엔진 거절과 셸 종료 코드를 구분했다. |
| `npm run test:network` | 0 | 47개 통과. 루프백 HTTP와 SQLite 재시작 포함. |
| `npm run test:world-runtime` | 0 | 106개 통과. 멀티 월드와 Execution 연결 포함. |
| `node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts` | 0 | 27개 통과. 실행 시계와 컨텍스트 복제 포함. |

기존 회귀 시험은 총 180개, 실패와 건너뜀은 0개다. 브라우저 전송, 실제 계정과 공개망, 처리량은 이번 조사에서 시험하지 않았다. 신규 관전 경로의 제품 구현과 자동 시험은 H0-03, 전체 판정은 H0-05에서 진행한다.
