# H1-05 수동 월드의 구매와 결과 교차 검증

[완료 시험](development.ko.md#h1) · [명령 계약](h1-contract.ko.md#acceptance) · [H0 관전 검증](h0-verification.ko.md) · [진행 기록](progress.ko.md)

**H1-A~D와 H0-A~D 모두 통과했다.** Ada가 `buy(2)`를 재전송해도 공급은 한 번이었다. v1은 즉시 처리하고 tick 0의 영수증을 돌려줬다. 시간 지정 명령은 시각 0에 입력을 소비한 뒤 8,333 µs에 처음으로 바뀐 잔액 12를 공개했다. 검증한 범위에서 엔진을 수정할 회귀는 발견하지 못했다.

<a id="purchase"></a>

## 한 주문을 네 경로에서 비교한 결과

[설치 시험](../../../tests/world-hosting/installed.mjs)은 빌드한 패키지를 별도 디렉터리에 설치하고 직렬화한 상점과 [소비자 코드](../../../tests/world-hosting/consumer.mjs#L438)를 실행한다. 시드 71, 재고 8, 잔액 20, 물품 0, 단가 4로 시작한다. 아래 각 경로는 새 상태에서 시작하며 외부 출력은 시간·이름·값 순서로 비교한다.

| 경로 | `buy(2)` 한 번 | 같은 시각에 `3 → 3 → 1` |
| --- | --- | --- |
| 손계산 | 8−2=6, 20−4×2=12, 물품 2 | 첫 3개 뒤 잔액 8로 3개를 더 살 수 없다. 마지막 1개를 사면 재고 4, 잔액 4, 물품 4다. |
| [수동 월드](../../../tests/world-hosting/consumer.mjs#L334) | `post` 직후 (8,20,0), 출력 0건. 첫 스텝 후 (6,12,2), 공급 [2] | 같은 수신함에서 순서대로 소비해 (4,4,4), 공급 [3,1] |
| [기존 v1](../../../tests/world-hosting/consumer.mjs#L361) | 첫 응답 tick 0에 (6,12,2), 공급 [2]. 재제출과 재접속 후 `confirm`에서 같은 영수증 | tick 0에 성공·`supply.insufficient`·성공, (4,4,4), 공급 [3,1] |
| [호스팅 v2](../../../tests/world-hosting/consumer.mjs#L438) | 접수 후 (8,20,0), 판정 후 (6,12,2), 공급 [2]. 재제출·재조회 후에도 1건 | 모두 스텝 1에 접수. 2번 거절, 3번 성공, (4,4,4), 공급 [3,1]. 재접속 후 거절도 그대로 조회 |

공급 출력은 모두 논리 시각 0초다. 수동 월드에 같은 사건을 직접 두 번 게시한 대조군은 첫 스텝 후 (4,4,4), 공급 [2,2]가 됐다. [접수 응답을 버리고 새 번호를 발급한 대조군](h1-measurements.ko.md#loss)에서도 접수 번호가 2까지 올라갔다. 전송을 다시 시도할 때는 원래 번호와 원문을 보존해야 한다.

### H2가 재생할 입력과 공개 순서

`store`의 같은 소유 기간·세대에서 Ada의 참여 ID와 1번 원문을 묶는다. 각 실행에서 발급한 주소는 그 방과 참여자에 대응시킨다. A는 마지막 접수 번호, F는 마지막 확정 번호다. 커서는 관전자별로 센다. 저장 버전은 메모리 방에 없다.

| 관측 지점 | A/F | 입력과 판정 | 실제 외부 결과 |
| --- | --- | --- | --- |
| 접수 전 | 0/0 | 명령 없음 | 커서 1 전체본, Ada (8,20,0), Bo (8) |
| 1번 접수, 같은 원문 재전송·조회 | 1/0 | `accepted`, 스텝 1, 수신 순번 1, 대기 1건 | 새 관전자도 (8,20,0), 출력 0건 |
| 스텝 1 종료 후 | 1/1 | `inputUs=0`, `applied`, `steps=1`, `positionUs=8333` | 커서 2 변경분, Ada (6,12,2), Bo (6), `[0,"supplied",2]` 1건 |
| 재접속 후 원문 조회 | 1/1 | 원 요청의 접속 번호를 유지하고 새 연결로 결과 확인 | 이전 화면은 비고 추가 공급 0건. v1의 옛 쓰기도 `network.epoch`로 거절 |

<a id="identity"></a>

## 참여자 교체와 보관 한도

[설치본의 연결 시험](../../../tests/world-hosting/consumer.mjs#L491)은 첫 전송이 도착하기 전에 연결을 닫았다. 재접속 후 원문 조회는 `notAccepted`였다. 옛 연결, Bo의 구매, 2번부터 시작, 내부 대상 `Counter` 지정, 수량 4를 차례로 시도했다. 각각 `hosting.stale`, `network.authority`, `network.order`, `schema.invalid`, `network.argument`로 거절됐다. 매번 A/F=0/0, 이력과 대기 모두 0건이었다. 유효한 1번 접수 후 수량만 1로 바꾸면 `network.conflict`였다.

보관 한도 W=2에서 1번 성공 후 2·3번을 접수했다. 같은 참여자가 재접속하면 두 건 모두 대기 중이다. 이어 같은 자리에 이름까지 같은 Ada를 새로 들였다.

- 옛 쓰기는 `hosting.stale`, 새 참여자의 과거 원문 조회는 `hosting.authority`였다. 이전 참여자에게 발급한 읽기 권한으로는 1번 성공을 계속 확인했다.
- 새 참여자의 1번 구매는 스텝 2의 세 번째 자리를 받았다. 스텝 종료 16,667 µs에 이전 2·3번은 `inputUs` 없이 취소됐고 이때 이전 1번이 만료됐다.
- 새 참여자의 1개 구매 명령은 8,333 µs에 소비됐다. 전체 공급 기록은 `[0,"supplied",2]`, `[0.008333,"supplied",1]`이었다. 결과는 (5,8,3), 재접속한 Bo의 전체본은 재고 5뿐이었다.

[독립 계산 시험](../../../tests/world-hosting/command-model.mjs)은 시드 71로 두 자리의 조작 512개를 미리 생성한다. 계산 쪽은 원문을 전부 보존하고 완료 목록의 뒤 W건과 미완료 건을 매번 다시 구한다. 구매 시 누적 수량과 단가만으로 지급 가능 여부를 계산하며 이미 떠난 사람의 입력도 소비 시점까지 수신함 한 칸을 차지한다. 각 조작 뒤 현재 참여자 두 명과 최대 세 명의 이전 참여자에 대해 이력·접속 번호·결과·직전 만료 건을 검사하고, 재고·잔액·물품·출력 순서와 대기 건수를 비교한다.

| W | 공용 용량 C | 접수 | 성공 | 규칙 거절 | 취소 | 용량 거절 | 원문 조회 | 그중 만료 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 62 | 3 | 43 | 16 | 139 | 1640 | 345 |
| 1 | 3 | 108 | 3 | 79 | 26 | 93 | 2532 | 671 |
| 1 | 6 | 112 | 3 | 82 | 27 | 89 | 2631 | 716 |
| 2 | 1 | 62 | 3 | 43 | 16 | 139 | 1903 | 263 |
| 2 | 3 | 137 | 2 | 104 | 31 | 64 | 3310 | 533 |
| 2 | 6 | 159 | 2 | 119 | 38 | 42 | 3669 | 582 |
| 5 | 1 | 62 | 3 | 43 | 16 | 139 | 2085 | 10 |
| 5 | 3 | 138 | 2 | 105 | 31 | 63 | 4283 | 252 |
| 5 | 6 | 175 | 2 | 133 | 40 | 26 | 4951 | 322 |
| 합계 | 9조합 | 1,015 | 23 | 751 | 241 | 794 | 27,004 | 3,694 |

각 조합의 마지막 대기 건을 비우는 스텝까지 총 873스텝이었다. 자리 교체 558회, 과거 조회 권한 해제 540회에서 최초 불일치는 없었다. 용량 거절은 접수 합계에서 제외했다. 별도의 [17조합 경계 시험](h1-measurements.ko.md#window)은 접수 52,036건과 보관 중 조회 160,400회를 재현했다.

<a id="payment"></a>

## 실패한 스텝에서 밖으로 전달된 값

[설치본 장애 시험](../../../tests/world-hosting/consumer.mjs#L567)은 10 Hz로 진행한다. 스텝마다 2개를 사고 10·110 ms에 각각 `paid(1)`, `paid(2)`를 발생시킨다. 첫 구독자는 매 출력에서 예외를 던진다. 두 번째 구독자의 지급 목록, 세션의 전체 출력, 재접속 후 조회와 관전 공개본을 따로 확인했다.

| 장애 | A/F | 내부 출력 시도 | 외부 공급·지급 순서 | 관전 지점과 조회 결과 | 관측자 오류 |
| --- | --- | --- | --- | --- | --- |
| 20 ms | 1/0 | 2건 | 없음 | 0 µs (8,20,0), 1번 `unknown` | 0건 |
| 120 ms | 2/1 | 4건 | 공급 2개, 지급 1 | 100,000 µs (6,12,2), 1번 성공, 2번 `unknown` | 2건 |
| 관측자만 실패 | 2/2 | 4건 | 공급 2개, 지급 1, 공급 2개, 지급 2 | 200,000 µs (4,4,4), 두 건 모두 성공 | 4건 |

20 ms에 실패해도 `profile().outputs`에는 두 번의 시도가 남는다. 실제 지급 여부는 외부 구독 기록으로 판정했다. 실패한 방은 `halted`가 되고 다시 제출하거나 스텝을 진행할 수 없다. 이미 닫힌 스텝의 지급은 유지됐다. 관측자 예외에 따른 재실행은 0건이었다. 여기서 지급은 프로세스 안의 출력 전달까지다. 외부 결제 시스템의 재시도와 저장 후 복구는 검증하지 않았다.

<a id="watch"></a>

## H0 관전 회귀

| ID | 다시 실행한 조건 | 관측값 |
| --- | --- | --- |
| H0-A | [시작과 소유권](../../../tests/world-hosting/consumer.mjs#L142), [0명·1명·3명](../../../tests/world-hosting.test.ts#L124), 반복 조회, 세대 교체 | 생성과 시각 0 규칙 각 1회. 조회 전후 시간·난수·대기 입력 동일. 빌린 세션은 관전 종료 후 정상 진행 |
| H0-B | [역할 교체·재접속](../../../tests/world-hosting.test.ts#L234), 틀린 커서와 정책 변경 | Ada (8,20,0), Bo (8), 단가 노출 0건. 옛 화면을 지우고 전체본부터 수신 |
| H0-C | [선언 순서와 원본](../../../tests/world-hosting/consumer.mjs#L97), [두 쓰기 주체](../../../tests/world-hosting.test.ts#L282), 두 시계·다른 게임 필드·미지원 저장 정책 | 실행 전 거절. 조각 순서를 바꿔도 오류와 충돌 경로 동일 |
| H0-D | [필드 사이에 상태를 바꾸는 읽기](../../../tests/world-hosting.test.ts#L408)와 [관전 반복](../../../tests/world-hosting/bench.mjs) | 혼합 패킷 대조군 64/64, 한 확정본을 읽은 경로 0/64. 연결에서 원본 핸들 노출·상태 변경 0건. 1,024회 교체 중 무효 요청 3,069건 거절, 비공개 값 노출 0건 |

<a id="controls"></a>

## 잘못된 구현을 구별하는지 확인한 결과

별도 설치본에서 아래 조건 하나만 바꿔 `node --test --test-name-pattern=... consumer.mjs`로 관련 시험을 실행했다. 매번 원래 파일을 복원했다. 여섯 실행 모두 종료 코드 1로 차이를 검출했고, 복원 후 `node --test consumer.mjs`는 12개 통과로 종료 코드 0이었다.

| 대상 | 바꾼 조건 | 첫 차이 |
| --- | --- | --- |
| v1 | 영수증에 1틱 더하기 | 첫 `buy(2)`의 tick이 0에서 1로 바뀜 |
| H0-B | 필드 공개 대상 검사 생략 | Bo의 첫 전체본에 `Counter.cash`가 추가됨 |
| H1-A | 소비 시각에 1 µs 더하기 | 완료는 그대로 8,333 µs, 1번의 `inputUs`만 0에서 1로 바뀜 |
| H1-B | Bo의 권한을 Ada로 검사 | `network.authority`를 기대한 구매가 접수됨 |
| H1-C | 이전 참여자의 대기 건을 취소하지 않음 | 스텝 2에서 이전 2번이 `cancelled` 대신 `applied`가 됨 |
| H1-D | 스텝 종료 전 출력 전달 | 20 ms 장애 시 빈 목록을 기대한 외부 기록에 공급과 지급이 남음. 120 ms 장애에서도 두 번째 스텝 출력이 노출됨 |

처음에 권한 검사를 바꾼 경우는 성공 응답에서 오류 코드를 읽다가 `TypeError`가 났다. [거절 검사](../../../tests/world-hosting/consumer.mjs#L27)에서 성공 여부를 먼저 대조하도록 고치고 여섯 조건을 다시 실행했다. 이제 거절을 기대한 오류 이름과 실제 성공 여부가 첫 실패에 나타난다.

<a id="run"></a>

## 재현 순서와 실행 범위

2026-12-26에 `world-hosting`의 `a5997aeb`에서 시작해 마지막 시험 커밋 `04226f9a`를 검증했다. macOS 26.2 arm64, Apple M1 Max, Node.js 24.18.0, npm 11.16.0, TypeScript 7.0.2, tsx 4.23.15에서 실행했다. 아래 명령은 저장소 루트 기준이다. `test:hosting:consumer`가 패키지를 빌드하므로 그 뒤에 빌드 결과를 쓰는 검사를 실행한다.

```sh
npm run test:network
npm run test:world-runtime
node --import tsx --test tests/execution-clock.test.ts tests/context-network.test.ts
npm run test:hosting
node --import tsx --test tests/composition-domain.test.ts
npm run check
npm run test:hosting:lifetime
npm run test:hosting:consumer
node --import tsx tests/world-hosting/bench.mjs --check
node --import tsx tests/world-hosting/command-bench.mjs --check
node --import tsx tests/world-hosting/command-replay.mjs
node --import tsx tests/world-hosting/command-history.mjs
node --expose-gc --import tsx tests/world-hosting/command-lifetime.mjs
node --import tsx tests/world-hosting/command-model.mjs
node examples/world-hosting/shop.mjs
```

- **기존 변경을 포함한 워크트리**에서 위 명령은 모두 종료 코드 0이었다. 회귀는 순서대로 47·111·27·85·6개로 총 276개, 별도 설치본은 12개 통과했다. [기존 대조 실험 5개](verification.ko.md#다섯-대조-실험), [H1-01 실험 A~E](h1-observations.ko.md#receipt), [v1 확인 실험](h1-contract.ko.md#replay)도 각 문서의 코드를 `node --import tsx --input-type=module`로 실행해 모두 0으로 종료했다.
- **커밋만 적용한 사본**은 `git archive 04226f9a`를 빈 디렉터리에 풀고 설치 의존성 디렉터리를 연결한 뒤 `npm --prefix packages/compose run prebuild`를 실행했다. 이 사본에는 미커밋 Execution이 없어 개별 파일 시험 두 줄을 `node --import tsx --test tests/context-network.test.ts tests/composition-domain.test.ts`로 합쳤다. 네트워크 47, 월드 101, 컨텍스트·도메인 11, 호스팅 85로 총 244개와 설치본 12개가 통과했다. 이 사본에서도 타입 검사·수명 검사·예제가 종료 코드 0이었다.
- **두 사본의 비교**에서 위 `bench.mjs`부터 `command-model.mjs`까지 여섯 JSON 출력이 바이트 단위로 일치했다. 유실·보관의 공통 필드와 수명 검사의 수정 후 결과도 [H1-04 원자료](../../measurements/world-hosting/h1.json)와 같았다. `--check`는 정확성만 비교했다.
- **공개 API**는 `npm run check:public-api`를 별도로 실행했다. 워크트리는 종료 코드 1로 기존 미커밋 `everlight-engine/execution` 진입점 1개와 `worlds` 항목 22개가 미분류였다. 커밋 사본은 종료 코드 0으로 94개 진입점을 통과했다. H1-05에서 공개 API와 분류 설정을 변경하지 않았다.

이 판정은 단일 소유자의 수동 메모리 방에 한정된다. 다음 [H2-01](prompt.ko.md#h2-01-ultra)에서는 위 입력 시각과 완료 지점을 기준으로 실시간 경과 표본과 Execution의 진행 경로를 따로 조사한다. 실제 브라우저 전송, 프로세스 재시작 후 지급, 학습 연결은 이번에 실행하지 않았다.
