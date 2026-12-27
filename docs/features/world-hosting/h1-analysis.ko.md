# H1-01 수동 월드의 구매 명령과 결과 조회 분석

**서버가 구매 재전송과 새 구매를 구별하려면 사건으로 변환하기 전의 요청을 보존해야 한다.** 월드 수신함에는 누가 몇 번으로 보냈는지 남지 않는다. 스텝 안에서 수량 2의 공급 출력이 한 번 보이더라도 스텝 전체가 끝났다고 판단할 수 없다.

[H1 계획](development.ko.md#h1) · [분석 프롬프트](prompt.ko.md#h1-01-ultra) · [H0 읽기 계약](h0-verification.ko.md#read) · [재현 기록](h1-observations.ko.md) · [Max가 결정할 질문](#decision)

<a id="trace"></a>

## 1. 같은 구매가 서로 다른 시점에 보인다

[상점 선언](../../../tests/network-counter.ts#L31)은 단가 4, 재고 8, 잔액 20, 물품 0에서 시작한다. 두 개를 사면 비용 8, 재고 6, 잔액 12, 물품 2다. 한 번 더 사면 재고 4, 잔액 4, 물품 4다. 두 실행은 같은 규칙을 쓰고 각자 자기 상태를 진행한다. 아래 비교에서 실제로 호출한 월드 입력은 호스트의 `post`다. [제안서의 접수·최종 판정](proposal.ko.md#4-networking--접수와-판정-재접속)은 아직 공개 API에 없다.

| 경계 | 기존 Network v1 | 수동 월드와 H0 관전 |
| --- | --- | --- |
| 입력 | 어댑터가 지정한 Ada와 `act` 원문이 [서버에 도착](../../../packages/engine/src/network/server.ts#L165)한다. | 소유자가 실제 Counter를 찾아 [사건을 게시](../../../packages/engine/src/worlds/runtime.ts#L402)한다. 대기 1건, 잔액 20이다. |
| 규칙 실행 | 요청을 처리하는 동안 `buy(2)`를 도메인에 전달한다. 시각 0에 잔액이 12가 된다. | [첫 스텝 시작](../../../packages/engine/src/worlds/instance.ts#L218)에 `purchaseItem(2)`를 시각 0에서 소비한다. `supplied(2)`를 수신하는 동안 관전은 `hosting.busy`다. |
| 처음 확인할 수 있는 결과 | `exchange`가 tick 0, sequence 1 영수증을 돌려준다. 이후 플레이어 패킷의 처리 번호는 1이다. | [시계 반영](../../../packages/engine/src/worlds/clock.ts#L103) 후 [확정본](../../../packages/engine/src/worlds/capture.ts#L170)을 갱신한다. 120 Hz에서 1스텝, 8,333 µs에 Ada가 (6,12,2), Bo가 재고 6을 본다. 관전의 처리 번호는 0이다. |
| 동일 입력 반복 | 같은 접속과 1번 원문으로 다시 보내면 이전 영수증을 돌려준다. | 사건을 두 번 게시하면 수신함에 두 행이 생긴다. 같은 스텝 안에서도 둘 다 실행된다. |

[①과 직접 실행 B](h1-observations.ko.md#mail)는 각각 스텝을 나눠 게시한 경우와 한 스텝 안에 게시한 경우다. 어떤 경우에도 월드는 두 번 구매한다. [직접 실행 D](h1-observations.ko.md#frame)는 H0의 실제 관전 결과다. 패킷 커서는 읽을 때 증가한다. 명령 번호와 관계가 없다.

<a id="source"></a>

## 2. 요청 원문과 권한이 유지되는 범위

### v1은 영수증과 원문을 짝으로 보관한다

1. [클라이언트](../../../packages/engine/src/network/client.ts#L104)는 받은 행동 목록과 인자 범위를 확인하고 `processed + pending.size + 1`을 배정한다. 64건을 대기 중이면 다음 쓰기를 거절한다. [전송 재시도](../../../packages/engine/src/network/transport.ts#L48)는 분리한 같은 메시지를 쓴다. 새로 `act`를 부르면 다음 요청을 만들 수 있으므로 원래 요청을 보관해야 한다.
2. [서버](../../../packages/engine/src/network/server.ts#L135)는 [엄격한 메시지 스키마](../../../packages/engine/src/network/schema.ts#L181), 활성 접속과 session·epoch, [grant와 인자](../../../packages/engine/src/network/actions.ts#L71), 과거 요청 또는 다음 연속 번호 순으로 검사한다. peer는 [호출자가 별도로 전달](../../../packages/engine/src/network/transport.ts#L17)한다. 상점은 Ada의 buy만 허용한다. 본문에 target을 넣으면 형식 검사에서 멈춘다. Bo의 구매, 허용 범위 밖의 값, 건너뛴 번호는 영수증도 처리 번호 증가도 없다.
3. [과거 요청 확인](../../../packages/engine/src/network/server.ts#L126)은 해당 peer의 번호로 기록을 찾고 원래 session·epoch와 [종류, 행동 ID 또는 필드명, 값의 구조](../../../packages/engine/src/network/actions.ts#L81)를 비교한다. [객체 키 순서](../../../tests/composition-network-orders.test.ts#L127)는 무관하다. 같은 번호에 3을 넣으면 충돌하지만 4는 먼저 인자 검사에 걸린다. [실험 A](h1-observations.ko.md#receipt)의 `buy()`와 `buy(1)`은 같은 효과를 내도 원문이 다르다.
4. 새 요청만 [실행 후 영수증을 만든다](../../../packages/engine/src/network/server.ts#L141). 영수증에는 peer·session·epoch·sequence·tick·result가 있다. 행동 ID와 인자는 함께 저장한 command에 있다. 규칙 거절도 영수증을 만들고 번호를 소비한다. **`exchange`의 `ok`가 참이어도 `receipt.result.ok`는 거짓일 수 있다.** [공개 오류 변환](../../../packages/engine/src/network/actions.ts#L92)은 `supply.insufficient`를 허용하고 `internal.inventory`는 `network.actionRejected`로 가린다. [출력 처리 실패](../../../tests/composition-network-actions.test.ts#L113)는 이미 상태가 바뀐 채 `network.actionFailed`와 `committed=true`로 남을 수도 있다.

### 도메인이 내부 사건과 대상을 결정한다

[행동 연결](../../../packages/engine/src/network/actions.ts#L18)은 기존 게임 계획에 도메인 명령과 권한을 연결하고 같은 사건을 제약 없이 호출할 수 있는 필드 쓰기와의 충돌도 검사한다. 상점의 `atomic`은 잔액과 재고를 검사한 뒤 세 필드 변경과 공급 출력을 묶는다. 뒤이어 실행되는 다른 규칙까지 포함하는 스텝 전체의 원자성은 보장하지 않는다. [서버 생성](../../../packages/engine/src/network/server.ts#L42) 시 그 게임의 실행 인스턴스에 연결한다. [도메인 계획](../../../packages/engine/src/domains/index.ts#L22)의 `connect(port)`는 주어진 실행을 사용하고 `create()`는 별도 게임을 시작한다.

- [상점의 buy](../../../tests/network-counter.ts#L54)는 정수 1~3, 생략 시 1이다. [인자 처리](../../../packages/engine/src/domains/parameters.ts#L93)가 실제 사건 값으로 바꾸는 순간 생략과 명시적 1의 차이가 사라진다. 문자열을 숫자로 강제 변환하지 않는다.
- [도메인 실행](../../../packages/engine/src/domains/execution.ts#L107)은 buy에서 선언한 `purchaseItem`과 `Counter`를 사용한다. 충돌로 대상을 정하는 명령은 [실행 시점의 좌표](../../../packages/engine/src/domains/execution.ts#L29)를 읽어 가장 이른 접촉을 고른다. 동률은 엔티티 이름 순이고 빗나가면 `physics.miss`다. 접수 후 앞선 입력이 상태를 바꿀 수 있어 제출자가 보내온 대상이나 접수 당시의 계산으로 실행 시점의 판정을 대신할 수 없다.
- [GamePort](../../../packages/engine/src/domains/execution.ts#L9)는 read와 trySend만 받는다. 이 경계에 Network의 참여자·번호는 없다. 도메인의 성공 결과에는 명령명·접촉 정보·출력·표현 자료가 들어갈 수 있다. v1은 외부에서 원문을 유지하고 공개 결과만 영수증에 넣는다.

### 수신함에서는 번호와 개별 판정이 사라진다

| 현재 경로 | 유지하는 자료 | 비어 있는 부분 |
| --- | --- | --- |
| [WorldRuntime.post](../../../packages/engine/src/worlds/instance.ts#L161) | 상태, 대상 유효성, 용량, 사건, [사건 값](../../../packages/engine/src/composition/fields.ts#L144)을 검사한 뒤 사건명·값·선택적 장면·대상 ID와 세대를 넣는다. | 원격 명령을 받는 API가 없다. 이미 내부 사건으로 바꿔서 호출하면 참여자·번호·원문·행동 권한이 전달되지 않는다. 숫자 4도 이 상점의 사건으로는 실행된다. |
| [수신함 소비](../../../packages/engine/src/worlds/instance.ts#L227) | 배열 순서로 `trySend`한다. 성공하면 다음 행으로 가고, 미반영 규칙 거절은 `consumed=true` 진단을 남기고 계속한다. 이미 반영된 거절이나 그 외 실패는 월드를 중단한다. | 성공 반환값은 보관하지 않는다. 거절도 원래 번호가 없다. [진단 목록](../../../packages/engine/src/worlds/runtime.ts#L69)은 최근 128건뿐이다. |
| [소비 후 정리](../../../packages/engine/src/worlds/instance.ts#L250) | 실패한 시도까지 처리한 앞부분을 지우고 아직 시도하지 않은 뒷부분을 남긴다. 정상 경로는 이후 게임·장면·시계 순서로 전진한다. | 스텝 완료 전에도 입력이 사라질 수 있다. 빈 수신함은 구매 성공을 증명하지 않는다. |
| [월드 저장](../../../packages/engine/src/worlds/instance.ts#L268)과 [재생 기록](../../../packages/engine/src/worlds/replay.ts#L57) | 저장본에는 남은 사건이 있다. 재생 입력에는 시작 대비 완료 스텝 수와 사건·값·대상 이름 등이 순서대로 남는다. | 출력과 입력의 명령별 연결은 없다. 실패한 월드는 저장 및 [기록 완료](../../../packages/engine/src/worlds/runtime.ts#L387)도 거절한다. |

[실험 B](h1-observations.ko.md#mail)의 3·3·1에서는 첫 구매 뒤 잔액 8이므로 두 번째는 거절되고 세 번째는 성공한다. 같은 스텝의 `emptyStock`과 구매 순서를 바꾸면 구매 성공 여부도 달라진다. 기존 게시 순서와 분리된 대기열에서 명령을 일괄 처리하면 이 차이를 보존하기 어렵다.

<a id="recovery"></a>

## 3. 재접속과 저장 복원은 다른 정보를 되살린다

**재접속.** [같은 peer로 다시 가입](../../../packages/engine/src/network/server.ts#L93)하면 epoch를 올리고 공개 기준을 새로 만든다. 처리 번호와 이력은 이어받는다. 이전 쓰기는 `network.epoch`다. 접속 정보만 새것으로 바꿔 1번을 다시 쓰면 `network.expired`, 바꾼 원문으로 확인하면 `network.conflict`다. [확인 요청](../../../packages/engine/src/network/server.ts#L174)은 바깥에 현재 접속을, 안에 옛 쓰기 전체를 담는다. 조회 권한과 원문을 대조하고 [응답의 수신자와 원래 주소](../../../packages/engine/src/network/transport.ts#L100)를 검사한다. 이 조회로 게임을 진행하지 않는다.

**보관 한도.** v1은 [peer별 최근 64개](../../../packages/engine/src/network/server.ts#L28)의 판정된 요청을 보관한다. 성공과 규칙 거절을 합쳐 65개를 처리하면 1번은 만료, 2번은 조회 가능, 66번은 미처리다. [클라이언트의 pending](../../../packages/engine/src/network/client.ts#L78)은 패킷을 적용하거나 [연결을 끊을 때](../../../packages/engine/src/network/client.ts#L139) 지워진다. 서버에 접수된 채 판정 대기 중인 명령을 나타내지 않는다.

**자리 교체.** Bo는 Ada의 구매를 확인할 권한이 없다. 다만 같은 Ada로 다시 가입한 주체가 같은 참여자인지 새 점유자인지 v1의 peer만으로는 판별할 수 없다. [H0의 자리 폐기](../../../packages/engine/src/hosting/spectator.ts#L190)는 관전 화면과 기준을 정리한다. 미실행 구매의 취소나 새 참여자의 과거 조회 차단은 별도 검증이 필요하다.

| 복원 경로 | ③ 및 [실험 C](h1-observations.ko.md#restore)의 최초 차이 |
| --- | --- |
| [게임 스냅샷만 복원](../../../packages/engine/src/network/index.ts#L40) | 잔액 12는 복원하지만 처리 번호는 0이다. 이미 실행한 1번에 `network.unprocessed`를 받는다. 이 응답만 보고 다시 구매하면 중복될 수 있다. |
| [저장형 Room](../../../packages/engine/src/network/room.ts#L92) | 게임 상태·[명령과 영수증](../../../packages/engine/src/network/room-state.ts#L51)·미확인 출력을 같이 저장하고 [인수 시 복원](../../../packages/engine/src/network/room.ts#L263)한다. 저장 버전은 2에서 3으로 바뀌어도 원래 영수증 시각은 0이고 미확인 출력은 한 건이다. |

<a id="effect"></a>

## 4. 출력과 최종 성공을 구분해야 하는 이유

[실험 D](h1-observations.ko.md#frame)의 10 Hz 상점은 정상과 실패 모두 시각 0에 공급 출력이 나왔고 원본 잔액은 12였다. **첫 차이는 20 ms의 실패다.** 성공한 경우에만 100 ms 위치가 확정된다. 실패한 경우 관전자는 스텝 0의 잔액 20과 `halted`를 받는다. H0는 중간값을 공개하지 않는다. 이미 다른 경로로 나간 출력은 취소할 수 없다. H1-D의 성공·지급 0건을 확인하려면 출력이 발생한 시점과 외부 전달을 허용한 시점을 따로 관측해야 한다.

- [출력 통지](../../../packages/engine/src/worlds/instance.ts#L77)는 스텝 도중 발생한다. [⑤와 실험 E](h1-observations.ko.md#effect)에서 10 ms 출력 후 구독자가 던진 예외는 `world.observer`의 `committed=true`로 기록됐다. 뒤이어 20 ms에 게임이 실패해도 이 진단은 남았다. 이 값으로 **스텝 전체**의 확정을 판단할 수 없다.
- [월드 간 전달](../../../packages/engine/src/worlds/runtime.ts#L49)은 호출 종료 시 실패 여부와 무관하게 [준비한 사건을 넘긴다](../../../packages/engine/src/worlds/routes.ts#L106). 연결된 Bank는 실패한 Gate의 출력을 다음 스텝에 소비했다. H0의 [새 방](../../../packages/engine/src/hosting/index.ts#L225)은 경로가 있는 프로젝트를 거절한다. 이 대조군은 직접 연결한 월드이며 실제 외부 지급을 실행하지 않았다.
- [저장형 Room의 관리용 진행](../../../packages/engine/src/network/room.ts#L185)은 실패 전의 진행과 출력도 보존할 수 있다. [기존 시험](../../../tests/composition-network-room.test.ts#L389)과 실험 E에서 볼 수 있는 동작이다. 저장 성공이나 outbox 항목만으로 H1의 최종 성공을 만들 수 없다.
- **확정 뒤의 예외**는 [Execution의 현재 사본](../../../packages/engine/src/worlds/execution.ts#L197)에서 따로 확인했다. 불변 상태를 교체한 뒤 구독자 예외를 경고로 남긴다. [동일 요청 재시도 시험](../../../tests/multi-world-execution.test.ts#L50)에서 추가 통지 0건, 다른 구독자는 1~12를 한 번씩 받았다. 이 경로는 미커밋 대조군이다. 수동 상점의 새 명령 처리 결과는 아직 검증할 수 없다.

<a id="minimum"></a>

## 5. 재전송과 두 구매를 가르는 최소 자료

처음 두 행은 동일한 방과 참여자, 동일한 시점과 구매량이다. 두 번째 요청의 번호만 다르다.

| 외부 입력 | 내부 사건으로만 바꿔 두 번 게시한 결과 | 구별해야 할 결과 |
| --- | --- | --- |
| 1번 buy(2), 1번 buy(2) | 잔액 4, 공급 2건 | 한 번 구매, 잔액 12, 공급 1건. 기존 접수나 판정을 찾는다. |
| 1번 buy(2), 2번 buy(2) | 잔액 4, 공급 2건 | 두 번 구매, 잔액 4, 공급 2건 |
| 1번 buy(2), 1번 buy(3) | 서로 다른 사건으로 보인다. | 원문 충돌을 검출하고 두 번째 입력을 실행하지 않는다. |
| 1번 buy(), 1번 buy(1) | 두 사건이 같은 값 1로 내려간다. | 기존 v1에서는 원문 충돌이다. |

**두 구매를 식별하려면** 한 경기에서 재접속해도 유지되며 자리 교체 시 달라지는 참여 식별자와 명령 번호가 필요하다. **같은 번호의 충돌을 검증하려면** 기본값 적용 전의 검증된 원문도 필요하다. 원문에는 버전, 종류, 행동 ID, 인자 유무와 값, 원래 제출 주소 등 의미를 바꾸는 항목을 남긴다. 현재 접속 권한은 원래 제출 당시의 주소와 별도로 검증한다. 객체 키 순서가 바뀌어도 같은 데이터인 경우가 있으므로 단순 문자열 비교로는 부족하다.

[H1 계획](development.ko.md#h1)을 검증할 때 아래 자료도 추적해야 한다. 이는 관측에 필요한 정보 목록이며 새 공개 타입이나 저장 형식은 정하지 않았다.

| 구분 | 기록할 사실 | 없으면 구분할 수 없는 경우 |
| --- | --- | --- |
| 배정과 권한 | 방·소유 기간·월드 세대, 참여자와 자리의 관계, 원래 접속과 현재 조회자의 자격 | 같은 사람의 재접속, 다른 사람의 자리 인수, 만료된 세대 |
| 접수와 입력 순서 | 받아들인 번호의 범위, 배정 스텝과 기존 post를 포함한 순서, 실제 소비 시각 | 응답을 잃은 대기 건과 새 요청, 앞선 입력으로 판정이 바뀐 경우 |
| 판정과 공개 | 번호별 대기·판정·취소 여부와 공개 가능한 결과, 완료 스텝·시각, 해당 출력의 순서와 전달 여부 | 규칙 거절과 스텝 실패, 출력 발생과 지급 가능 시점, 확정 뒤 재조회 |
| 이력의 범위 | 보관 중인 대기 건, 완료 이력의 보존 범위, 이력 자체를 신뢰할 수 있는지 | 미접수·대기·만료·결과 불명 |

[권한 연결](../../../packages/engine/src/network/link.ts#L25), 도메인의 `connect`, 기존 입력 순서, 성공한 스텝의 읽기 계약은 재사용 후보이다. 현재 [호스팅 연결](../../../packages/engine/src/hosting/link.ts#L141)은 Network 선언을 검사한 뒤 공개 필드와 지원표를 연결한다. [관전 패킷](../../../packages/engine/src/network/projection.ts#L35)은 쓰기 권한도 명령 이력도 주지 않는다. 이번 분석에서는 새 기본 연산을 도입하지 않았다.

<a id="decision"></a>

## 6. H1-02 Max가 결정할 질문

**Ada가 1번 구매 응답을 잃고 스텝 전후에 재접속할 때, 어느 시점에 번호를 소비하고 어느 시점부터 성공을 답해야 한 번만 구매했다는 사실을 다시 확인할 수 있는가?**

[H1-02](prompt.ko.md#h1-02-max)에서 같은 입력으로 v1 영수증 재사용안과 별도 접수·판정·조회안을 비교한다. 기준은 직전의 재전송·새 구매 쌍, 자리 교체, 20 ms 실패와 판정 직후의 응답 유실이다. 기존 v1의 시각 0 판정과 H0의 읽기 범위를 유지한다. H1의 번호 소비 규칙과 전이표는 이 분석에서 확정하지 않는다.
