# World Hosting 05 · 통합 교차 검증

[진행 기록](progress.ko.md#phase05) · [H0~H6 인수 조건](development.ko.md#coverage) · [03 구현](implementation.ko.md) · [04 원자료](measurements.ko.md#results) · [05 프롬프트](prompt.ko.md#05-ultra-최종-검증)

2026-12-27에 `8e36b134`에서 시작해 `d4370c81`까지의 변경을 검증했다. **메모리 방, 저장형 방, HTTP 전용 서버와 상주 워커의 기능 시험은 통과했다.** H3 인수 복구의 시간 목표는 미달이다. 학습은 수동 결투와 실제 Python gRPC, HTTP 봇에서 확인했다. 별도 아레나와 환경 풀을 이용한 검증이 남아 **피처 전체 완료는 보류한다.**

| 판정 대상 | 확인한 지원 범위 | 남은 제약 |
| --- | --- | --- |
| 메모리 방 H0~H2 | 관전·수동 명령·고정 주기·실시간 입력 마감·두 자리 공동 행동 통과 | Execution 관련 시험은 현재 워크트리의 미커밋 소스에 의존한다. |
| 저장형 방 H3 | SQLite 강제 종료·두 프로세스 인수·미확인 출력 재전달·오류 격리 통과 | 04에서 인수 복구 p95 중앙값 3개 모두 미달. 자동 Execution 그룹 인수는 지원하지 않는다. |
| 전용 서버 H4 | 새 프로세스의 v2 HTTP 본문·이력 회수·예측 보정·종료 대기·재시작 통과 | Node 루프백 범위다. 브라우저에서 검증한 것은 기존 v1 WebSocket·WebRTC다. |
| 상주 워커 H5 | 배정·포화·교체·중단·직접 실행 전환 통과 | 04의 6개 부하 조건 이외의 수용량은 미확정이다. |
| 학습 H6-A | 직접 결투와 Python 수신본 일치 | P0의 별도 2D 아레나 미실행 |
| 학습 H6-B·C | 한 프로세스에 대여한 3개 환경에서 42번 회수·선택 초기화·반납 통과 | P2 지속형 풀과 P3.1 전체 환경 서비스의 교차 실행은 미실행 |
| 라이브 봇 H6-D | 실제 플레이 연결의 자리 제한·입력 마감·대체 행동 통과 | 모델 학습, 원격 배포와 인터넷 구간은 검증 범위 밖이다. |

<a id="play"></a>

## 플레이 경로의 독립 기대값

| ID | 대조한 값과 관측 결과 |
| --- | --- |
| H0-A | 0명·1명·복수 관전자에서 생성과 시간 0 처리는 1회다. 반복 조회로 시간이 흐르지 않았다. [설치본](../../../tests/world-hosting/consumer.mjs)과 상점 예제에서 관전 종료 후에도 외부 소유자가 재고 6을 읽었다. |
| H0-B | 직접 열거한 허용 목록은 Ada의 재고·잔액·수량과 Bo의 재고다. 초기값은 각각 8·20·0과 8이다. 단가 노출은 없었다. 세대·역할 교체, 잘못된 커서와 재접속 뒤 이전 필드를 제거했다. |
| H0-C | [링크 검사](../../../tests/world-hosting-link.test.ts)와 설치본에서 조각 순서를 바꿔도 두 쓰기 주체·두 시계·다른 게임 필드·미지원 저장 조합을 실행 전에 거절했다. |
| H0-D | [읽기 대조군](../../../tests/world-hosting/bench.mjs)은 64회 모두 서로 다른 시점의 값을 섞었다. 확정본에서는 0회다. 1,024회 역할 전환 중 낡은 요청 3,069건 거절, 비공개 노출과 잔여 연결은 0건이었다. |
| H1-A | 개당 4인 상품 두 개를 사면 재고 8−2, 잔액 20−8, 수량 0+2다. 접수 때 잔액은 20, 첫 공개는 8,333 µs에 6·12·2다. 입력과 v1 영수증은 모두 0 µs를 가리키고 지급은 1건이다. |
| H1-B·C | [유실·재접속](../../../tests/world-hosting/command-replay.mjs)과 [512개 동작의 독립 모델](../../../tests/world-hosting/command-model.mjs) 9개 조합이 일치했다. 접수 전 거절과 확정 거절을 구분했다. 같은 명령 재제출은 추가 소비 0건이다. 다른 원문·과거 자리·대상 위조·Bo의 구매를 차단했다. |
| H1-D | 스텝 도중 10 ms의 출력 뒤 20 ms에 실패하면 외부 지급과 최종 성공은 0건이다. 120 ms 실패 때는 이미 확정한 앞 단계만 유지했다. 확정 뒤 관측자 오류로 재실행하지 않았다. |
| H2-A | 120 Hz에서 100 ms는 두 방 각각 12스텝이다. [잘못된 중복 공급](../../../tests/world-hosting-shop-acceptance.test.ts)의 24스텝을 검출했다. 마감 직전 99,999 µs와 경계 100,000 µs의 입력은 12·13번에 각각 배정됐다. 두 방 모두 13번 후 5·8·3이다. |
| H2-B·C | [직접 실행과 v1](../../../tests/world-hosting-combat-acceptance.test.ts), [수동 경기](../../../tests/world-hosting-manual-reference.test.ts), 실제 HTTP에서 같은 입력 마감을 확인했다. 두 자리 도착 순서를 뒤집어도 같은 판정이다. 잘못된 공동 행동은 0틱, 재전달·늦은 입력의 추가 피해는 0이다. |
| H2-D·E | 시각을 `round(n × 1,000,000 / Hz)`로 계산했다. 100 ms를 한 번에 주거나 1+11회로 나눠도 작업 12·6·1회가 12개 시각에 확정됐다. [재요청](../../../tests/world-hosting-execution-acceptance.test.ts) 추가 통지 0건. A가 16,667 µs에 실패할 때 8,333 µs의 통지는 남고 B는 100,000 µs까지 진행했다. |

<a id="storage"></a>

## H3 · 별도 프로세스에서 다시 읽은 SQLite 장부

[기존 다섯 종료 지점](implementation.ko.md#storage)과 [두 인수자](../../../tests/world-hosting-durable-sqlite.test.ts)를 재현했다. 같은 시점의 스냅샷을 읽은 두 인수자 중 하나만 저장했다. 응답을 잃었을 때는 저장된 원문과 진행 위치를 먼저 확인했다. 같은 버전의 두 출력 중 일부만 전달되면 미확인 버전을 재시도하고 수신자가 이미 적용한 키를 제외했다.

[별도 수신자 시험](../../../tests/world-hosting-ledger-audit.test.ts)에서는 수신자가 지급을 기록하고 원래 방이 확인을 저장하기 직전에 [자식 프로세스](../../../tests/world-hosting/ledger-takeover.ts)를 열었다. 자식은 호스트의 조회 API와 독립적으로 저장 행과 지급 행을 SQL로 읽었다.

| H3-A·B·C | 저장 버전 | 소유 기간 | 미확인 수 | 확인한 버전 | 완료 스텝 | 재고·잔액·물품 | 지급 행·수량 |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| 지급 직후, 인수 전 | 4 | 1 | 1 | 0 | 1 | 6·12·2 | 1·2 |
| 인수와 재전달 확인 후 | 6 | 2 | 0 | 4 | 1 | 6·12·2 | 1·2 |

원래 방의 늦은 확인은 `save.conflict`, 이후 조회는 `hosting.closed`였다. 재전달 1회에도 지급 키 `[Shop,4,0]`은 한 행이었다. 같은 이름의 v1 슬롯에는 별도 구매 3개와 잔액 8이 그대로 남았다. 이 결과는 중복 확인과 지급을 같은 트랜잭션에 넣은 [수신자](../../../tests/world-hosting/receiver.ts)의 동작에 의존한다.

**H3-D에서 고친 최초 차이**는 복구가 아직 도달하지 않은 출력 시각을 받아들인 것이다. 고정 주기 저장본 8,333 µs의 출력을 8,334 µs로, Execution 25,000 µs의 출력을 33,333 µs로 바꿔도 인수됐다. `a2af29a0`에서 [선언된 규칙·엔티티·출력과 시각](../../../packages/engine/src/hosting/archive.ts) 및 [남아 있는 확정 기록의 포트·출력 버전·시각](../../../packages/engine/src/hosting/durable-execution.ts)을 대조했다. 손상된 기록은 저장 버전 증가 전에 거절한다. 같은 스텝의 여러 장면이 내는 6 → 3 ms 순서는 유효하다. 다음 스텝의 12 ms를 4 ms로 바꾸면 거절한다. 이력이 만료된 정상 대기 출력은 유지하고 재시작 때 시간 0 규칙을 중복 실행하지 않는다.

<a id="transport"></a>

## H4 · 전용 서버와 두 클라이언트

[HTTP 원문 시험](../../../tests/world-hosting-packet-audit.test.ts)은 별도 서버 프로세스의 응답을 클라이언트가 필터링하기 전에 읽는다. [재시작 시험](../../../tests/world-hosting-server-restart.test.ts)과 [역할·종료 시험](../../../tests/world-hosting-server.test.ts)은 별도 입력이다.

- **H4-A·D**에서 중복 생성과 신규 배정 차단을 확인했다. A의 저장 응답을 늦춰도 B는 계속 진행했다. 두 방 중 저장형 한 방만 새 서버에 돌아왔다. 소유 기간 1 → 2, 완료 1스텝과 지급 `[4,0,2]`는 재조회 전후 동일했다. 기존 권한으로 새 방을 변경하지 못했다. 정상 반납과 기한 초과를 구분했고 종료 뒤 구독과 타이머를 확인했다.
- **H4-B·C**에서 Ada가 1개와 2개를 주문하면 서버의 재고·잔액·물품은 5·8·3이다. Bo의 패킷은 최초 재고 8, 두 번째 커서의 차이에는 재고 5 한 필드뿐이었다. 같은 참여자의 재접속은 원래 판정을 찾았고 교체된 자리의 옛 자격, 대기 중 비공개 패킷과 내부 오류는 차단됐다. 예측 8은 확정과 공개를 확인한 뒤 5가 됐다.
- **최초 차이 1**은 두 번째 판정만 받은 클라이언트가 첫 예측을 되살린 재고 7이다. `b2dc22bf`에서 연속 확정되는 참여자별 순번과 각 명령의 공개 스텝을 함께 확인했다. 거절된 두 번째 명령 뒤 아직 진행 중인 세 번째 예측은 남는다. 8건 이력에서 첫 판정이 사라진 경우도 성공 여부를 추측하지 않고 확정 범위만 반영한다.
- **최초 차이 2**는 10 Hz 위치 필드에서 첫 8,333 µs의 빈 델타가 예측 8을 이전 표본 0으로 되돌린 것이었다. `7686e492`에서 새 표본을 못 받았으면 권한을 적용한 전체본을 한 번 요청한다. 보정 후 위치 1, 16,667 µs에도 1, 108,333 µs에 3이었다. 이때 명령 재제출과 Bo 체력 노출은 0건이었다.

<a id="workers"></a>

## H5 · 실제 워커와 원복

- **H5-A·B**에서 [다른 워커의 상점](../../../tests/world-hosting-worker-audit.test.ts)은 A의 예약과 미확인 출력이 찬 동안 첫 구매 후 5·8·3을 읽었다. 잔액 8이므로 두 번째는 1개만 구매해 4·4·4, 지급 순서 3·1이었다. A의 지급 수량은 2였고, 접속 번호 2에서 원래 접속 번호 1의 결과를 확인했다. [기존 과부하 시험](../../../tests/world-hosting-workers.test.ts)에서 역순 완료·느린 연결·입력 시각과 한도 초과도 확인했다.
- **첫 차이**는 `bytesPerSeat=400`에서 접수한 구매가 조회용 바깥 헤더 때문에 `hosting.capacity`가 되는 현상이었다. `7b6a9265`에서 검증한 조회만 한도 두 배 이내로 허용했다. 원문은 최소 크기의 라우팅 정보까지 포함해 기존 한도 안에 있어야 한다. 과대 원문·추가 필드로 확장한 조회는 워커로 전송되지 않았다.
- **H5-C**에서 수신 시각을 읽는 도중 워커를 중단하면 종료 뒤 미완료 요청 1개가 남았다. 시각을 읽은 직후 소유권과 대기열을 다시 검사해 `hosting.stale`로 종료했다. 새 배정에서 이전 응답 1건을 폐기하고 새 방의 완료 스텝과 출력은 0이었다. [저장형 워커 교체](../../../tests/world-hosting-worker-integration.test.ts) 중 다른 워커의 플레이는 계속됐다.
- **H5-D**에서 방 1개 한도로 추가 배정을 거절하고 [같은 방을 128회 할당·반납](../../../tests/world-hosting/worker-reuse.mjs)했다. 매회 7·16·1 → 5·8·3과 출력 1·2, 이전 주소 무효를 확인했다. 감독자 종료 뒤 워커·방·대기 요청 모두 0개였다. 종료 후 같은 팩토리로 직접 실행한 결과도 일치했다.

<a id="training"></a>

## H6 · 수동 결투와 실제 Python의 수신 행

[Python이 디코딩한 기록](../../measurements/world-hosting/05/python.json)에는 시험용 결투 값만 보존했다. [클라이언트](../../../tests/world-hosting/training/client.py)는 고정된 입력과 손으로 계산한 표를 사용한다. [시험 서버](../../../tests/world-hosting/training/grpc.mjs)는 직접 게임에 사건을 보내 만든 결과와 호스트 확정본을 대조하고, Python이 출력한 행을 확인한다.

| 시험 | 독립 대조와 결과 |
| --- | --- |
| H6-A | 시드 71에서 12·12·12·1틱, 100,000·200,000·300,000·308,333 µs였다. 각 결정의 7개 관측·8개 마스크·보상과 종료 사유가 일치했다. 37틱 승리 뒤 11틱을 더 실행하지 않았다. 수동 경기의 정책 대기 중 추가 진행은 0이었다. |
| H6-B | 요청 42 응답 유실 뒤 A·B·C 순서로 진행·종료·진행을 받았다. 틱 12·1·12, 결정 번호 1·4·1, 보상 합 1.03791667이다. 재조회와 원문 재제출 때 추가 틱·보상·초기화는 0이었다. B만 세대 2·에피소드 2·결정 0으로 초기화했다. 다음 호출에서 A·C의 결정 번호는 둘 다 2, 옛 B의 행동은 거절됐다. |
| H6-C | [처리 전·도중·응답 직전 취소](../../../tests/world-hosting/training/disconnect.mjs) 결과가 [이전 세 기록](../../measurements/world-hosting/04/disconnect.json)과 같았다. 원문 충돌·형식·낡은 세대·만료·세션 상실을 구분했다. 종료를 두 번 호출해도 별도 세션은 진행했다. 기본 시나리오 전체에서 초기화 6회·결정 13건·134틱, 종료 후 대여와 월드 모두 0개였다. |
| H6-D | 두 HTTP 자리에서 입력 순서를 바꿔도 30번 시작 241,667 µs에는 재발사 거절, 31번 시작 250,000 µs에는 명중했다. 접촉 3건과 준비 2건을 대조했다. 봇의 다른 자리 쓰기·시간 제어·초기화는 거절됐다. 학습 서버 없이 400,000 µs에 48스텝까지 진행했다. |

### 메시지 한도에서 발견한 두 실패

1. 슬롯 4개의 `OpenSession` 요청은 192바이트였고 응답은 278바이트였다. 한도를 277로 두면 세션 ID를 받지 못했는데도 대여 4개가 남았다. `c08b569a`에서 [실제 응답 인코더](../../../packages/hosting-grpc/server.mjs)로 크기를 확인하고 실패한 생성의 대여를 즉시 반납했다. 277에서 거절·잔여 0개, 278에서 정상 생성·종료를 확인했다.
2. 278에서 4행 초기화는 진행됐지만 513바이트 결과를 보내지 못했고 같은 결과 조회도 실패했다. `d4370c81`에서 관측 수·마스크 수·가장 긴 슬롯과 카운터의 인코딩 상한으로 한 번에 반환할 수 있는 행 수를 계산했다. 이 조건은 슬롯 4개·호출당 1행이다. 4행 초기화와 진행 모두 `training.messageLimit`으로 거절했고 결과 조회는 `training.missing`이었다. 같은 번호로 크기를 줄여 요청할 수 있었다. 1행씩 4회 초기화, 결정 1회·12틱만 진행됐고 결과 재조회와 최종 반납이 일치했다.

[시뮬레이션 계획](../multi-world-runtime/simulation-development.ko.md#p0)의 팀 교체가 가능한 P0 아레나와 P2의 관측 기반 상주 환경 풀은 이 사본에서 확인되지 않았다. [기존 월드 풀](../../../packages/engine/src/worlds/pool.ts)은 미리 정한 재생 입력을 받는다. 수동 결투 대여와 H5 플레이 워커 결과로 이 두 의존 시험 또는 P3.1 전체 통합을 통과 처리하지 않았다.

<a id="limits"></a>

## 04 원자료와 판정 한도

[04 실험 조건](measurements.ko.md#results)의 H3 지연·길이 각 2값, H4 주기·접속 수 각 2값과 장애별 3회, H5 접속·방·워커 3·3·2단계, H6 환경·배치 각 3값을 확인했다. 기준 조건을 공유한 17개 조건 × 5회, 워커 재배정 5회, H3 두 안 × 3개 조건 × 5쌍이다. 새 성능 표본은 수집하지 않았다. 05의 기능 시험을 04의 실험 횟수에 더하거나 표본으로 사용하지 않는다.

- 보존된 JSONL에서 각 실행의 p95를 정렬 순위 `ceil(0.95 × N)`로 다시 구했다. 5회의 중앙값과 최대−최소, CPU·전송량·자원·처리율을 별도 계산해 표와 대조했다. 14개 조건 통과, H3 복구만 3개 조건 미달이었다.
- 120 Hz 스텝의 1/4인 2.0833 ms에 대해 복구 중앙값은 2.8518·2.2650·2.6025 ms였다. [기준 변동 폭](measurements.ko.md#h3) 2.7805·3.9965·2.5710 ms를 넘는 개선은 두 안 모두 없었다. 마지막 WAL 안도 지연 2 ms 조건에서 2.2197 ms였다. H3 2/2, H4 0/2, H5 0/1, H6 0/2를 썼다.
- 워커와 단일 서버를 합쳐 100 ms 초과 4건, Python의 개별 처리율 500결정/s 미만 6회도 확인했다. 04의 수치는 **수정 전 소스**의 관측이다. 05에서 복원 검사, 추가 공개본 요청, 워커 접수와 gRPC 협상이 달라졌다. 이번 기능 시험으로 변경 후 지연·전송량·최대 수용량을 주장할 수 없다.

<a id="run"></a>

## 재현 명령과 결과

워크트리 기준은 macOS 26.2 arm64, Node.js 24.18.0, SQLite 3.53.1, tsx 4.23.15, Python 3.13.7, grpcio·grpcio-tools 1.86.1, protobuf 7.37.1이다. 저장소 루트에서 실행했다. 아래는 확인용 명령이다. 호스팅의 신규 회귀는 전체 명령에 포함된다. 반복한 개별 검사는 합산하지 않았다.

```sh
node --test tests/world-hosting/measure/*.test.mjs
node tests/world-hosting/measure/report.mjs
node tests/world-hosting/measure/compare.mjs docs/measurements/world-hosting/04 h3 1
node tests/world-hosting/measure/compare.mjs docs/measurements/world-hosting/04 h3 2
npm run check
npm run test:hosting
npm run test:network
npm run test:world-runtime
node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts tests/composition-domain.test.ts tests/composition-combat.test.ts
node --import tsx --test tests/composition-persistence.test.ts tests/composition-snapshot.test.ts
npm run test:hosting:lifetime
npm run test:hosting:consumer
npm run test:network:browser
npm run check:public-api
```

호스팅 209개, 네트워크 47개, 월드 111개, 실행·조합 40개, 영속화·스냅샷 14개로 **총 421개 통과, 건너뜀 0개**다. 수명 검사 12회 실패 0건, 별도 설치본 15개와 04 검산 9개도 통과했다. [Chrome 실행 환경](verification.ko.md#브라우저-전송)에서 WebSocket과 로컬 WebRTC가 통과했다.

- 마지막 공개 API 명령만 기존 `execution` 진입점 1개와 `worlds` 22개 미분류로 종료 코드 1이다. 04의 출력과 동일했다. 수정 전 재현용 실패와 신규 시험에서 고친 TypeScript 초과 속성 오류를 제외하고 위 검증은 모두 종료 코드 0이다.
- `git archive d4370c81` 사본에 루트와 `packages/hosting-grpc`의 의존성 디렉터리만 연결했다. `npm --prefix packages/compose run prebuild` 후 타입 검사와 공개 진입점 96개 검사가 통과했다. 호스팅 파일은 새 대조·Execution 묶음 11개 통과·15개 건너뜀, 나머지 179개 통과·4개 건너뜀이었다. 합계 190개 통과·19개 건너뜀이다. 미커밋 Execution이 없는 사본에서 H2 16개·H3 3개가 빠졌다. Python 수신 기록과 원자료 검산은 이 사본에서도 일치했다.

### 독립 실행과 대조군

[Python 환경](training.ko.md#실행과-종료)을 준비하고 아래 명령을 실행한다. `--trace`의 JSON 한 행을 [수신 기록](../../measurements/world-hosting/05/python.json)과 객체 단위로 비교했다. 인증용 세션 ID는 남기지 않는다. `--check` 두 명령은 정확성 검사만 실행한다.

```sh
node --import tsx tests/world-hosting/bench.mjs --check
node --import tsx tests/world-hosting/command-bench.mjs --check
node --import tsx tests/world-hosting/command-replay.mjs
node --import tsx tests/world-hosting/command-history.mjs
node --expose-gc --import tsx tests/world-hosting/command-lifetime.mjs
node --import tsx tests/world-hosting/command-model.mjs
node examples/world-hosting/shop.mjs
node --import tsx tests/world-hosting/server.ts
node --import tsx tests/world-hosting/worker-reuse.mjs
H6_PYTHON="$VENV/bin/python" node --import tsx tests/world-hosting/training/grpc.mjs --trace
H6_PYTHON="$VENV/bin/python" node --import tsx tests/world-hosting/training/disconnect.mjs
```

[H2 재생 명령](h2-verification.ko.md#reproduce)에서 시간 배분·사격·수동 결정의 JSON 세 파일이 바이트 단위로 일치했다. [기존 대조군 5개와 저장 대조](verification.ko.md#다섯-대조-실험), [H1 관측](h1-observations.ko.md) 5개와 [v1 확인](h1-contract.ko.md#replay), [H2 관측](h2-observations.ko.md) 2개와 [Execution 관측](h2-execution.ko.md) 2개, [설계 대조](h2-comparison.ko.md) 4개의 인라인 실행 블록도 통과했다. 공유 시간 중복 지급, 실패 전 부분 출력 등 저수준 대조군의 실패가 실제로 구분되는지 확인했다.
