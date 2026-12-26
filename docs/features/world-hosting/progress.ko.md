# Networking, World Hosting & Dedicated Server 진행 기록

**현재 H0-04 Persistent · 실험과 최적화 완료 · 2026-12-26**

**다음 작업은 [H0-05 Ultra](prompt.ko.md#h0-05-ultra)다.** [측정 결과와 재현 방법](h0-measurements.ko.md) · [관전 계약](h0-contract.ko.md) · [개발 계획](development.ko.md#h0) · [공통 지침](prompt.ko.md#common)

```text
docs/features/world-hosting/prompt.ko.md의 공통 지침과 H0-05 Ultra 작업을 수행해 주세요.
H0-A~D를 관전자 입장에서 교차 검증해 주세요. 서버의 공개 함수를 기대값 계산에 재사용하지 말고 상점 선언에서 허용 필드를 직접 열거해 주세요.
세대 교체, 권한 축소, 기준 커서 유실, 선언 조각 역순, 두 번째 시간 공급자와 잘못된 게임 참조를 각각 시험해 주세요.
관전자를 모두 제거해도 빌린 게임은 살아 있고 소유한 자원만 해제되는지 확인한 뒤 H1에서 사용할 읽기 계약과 지원표를 남겨 주세요.
```

H0 전체 판정은 H0-05의 독립 교차 검증까지 보류한다. 별도 학습 연동 경로 **H6은 미착수**다.

## H0-04 Persistent

**같은 연결이 같은 확정본을 다시 읽을 때만 표본을 재사용한다.** 소유자의 읽기 가능 여부와 중단 상태는 매번 확인한다. 이전 응답의 주소와 커서가 정확히 일치해야 한다. 새 연결·다른 기준·공개 범위 변경은 현재 권한으로 전체 상태를 받는다. [3명 × 스텝당 10회](h0-measurements.ko.md#cost)의 폴링당 평균 비용은 p50이 1,116 → 458 ns, p95가 1,658 → 1,721 ns였다. 응답 3,600개에 패킷 510,072 B로 전후 동일했다. [단독 측정](h0-measurements.ko.md#tail)에서는 p95 상승이 재현되지 않았다. 운영 한도는 정하지 않았다.

기준은 `world-hosting` 워크트리의 분리된 HEAD `0a362c131195d23c12eecaca121aafe208ecf35a`다. 시작 시 추적 변경 12개, 미추적 28개, 스테이징 0개였다. [시작 때부터 있던 변경](#작업-기준과-범위)에는 Execution과 설계·계획·프롬프트 문서가 포함된다. `package.json`에서는 아래 두 실행 명령만 분리해 커밋했다. 40개 파일 모두 기존 내용이 유지됨을 확인했다. 이번 비교는 한 담당자가 순서대로 실행했다.

| 커밋 | 변경과 근거 |
| --- | --- |
| `7f9f94c9` | [방 종료](../../../packages/engine/src/hosting/index.ts#L140)와 [참조 해제 시험](../../../tests/world-hosting/lifetime.mjs). 연결 0개여도 남던 세션·런타임·핸들 144개를 해제했다. |
| `52b14239` | [고정 입력과 독립 기대값](../../../tests/world-hosting/trace.mjs), [시점·권한 대조군](../../../tests/world-hosting/boundaries.mjs), `bench:hosting`과 `test:hosting:lifetime`을 추가했다. |
| `0b86c068` · `d477ffc6` | [같은 확정본의 반복 읽기](../../../packages/engine/src/hosting/spectator.ts#L105)와 [재사용 가능한 빈 변경분](../../../packages/engine/src/network/projection.ts#L46)을 분리해 측정했다. 동결한 패킷을 중복 순회하지 않는다. |
| `b095ce55` | [커서의 데이터 속성](../../../tests/world-hosting.test.ts#L632)을 검사한 값으로 판정한다. 저장된 번호가 1인데 다시 읽을 때 2를 반환하던 사례에서 전체 상태를 재전송한다. |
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
| `e4d1976b` | [월드 확정본](../../../packages/engine/src/worlds/capture.ts#L38)과 `Instance`·`WorldRuntime`의 완료 및 만료 시점. [월드 단위 시험](../../../tests/world-hosting-capture.test.ts) 12개 통과. |
| `89acd25f` | [방 조각](../../../packages/engine/src/hosting/definition.ts#L61), [지원표와 계획 연결](../../../packages/engine/src/hosting/link.ts#L66), 기존 Network 바인딩 재사용. [연결 검사](../../../tests/world-hosting-link.test.ts) 10개 통과. |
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
