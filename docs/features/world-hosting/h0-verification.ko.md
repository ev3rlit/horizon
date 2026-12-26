# H0-05 관전자 교차 검증과 H1 읽기 계약

**H0-A~D 통과.** H1은 기존 월드에서 성공한 스텝을 읽는 경로를 이어 쓴다. 명령 접수·중복 처리·판정은 H1에서 따로 결정한다. [진행 기록과 재현 명령](progress.ko.md#h0-05-ultra) · [완료 조건](development.ko.md#h0) · [설계 당시의 기대값](h0-contract.ko.md#acceptance)

## 관전자가 확인한 상점

[상점 선언](../../../tests/network-counter.ts)에서 허용 필드를 직접 골랐다. 공개 재고는 `Counter.stock`, Ada 전용은 `Counter.cash`와 `Counter.items`다. `Counter.unitPrice`는 로컬에만 있다. 단가는 4이므로 2개를 사면 재고는 8 − 2 = 6, 잔액은 20 − 4 × 2 = 12, 수량은 0 + 2 = 2가 된다.

[설치 시험](../../../tests/world-hosting/installed.mjs)은 상점 선언을 JSON으로 전달하고 실행 시 시드 71을 쓴다. 임시 프로젝트에 엔진 배포 파일을 설치하고 별도 Node 프로세스로 [소비자 시험](../../../tests/world-hosting/consumer.mjs)을 실행한다. 소비자는 공개 진입점만 가져온다. 기대하는 필드명·순서·값·시각·권한과 패킷 속성을 직접 열거한다. 서버의 공개 함수, 지원표, 실제 수신 필드에서 기대 목록을 생성하지 않는다. 실행마다 달라지는 소유 기간·세대·접속 주소는 형식과 동일성, 교체 전후의 변화를 검사한다.

| 원래 소유자의 입력과 관전자 기준 | 완료 스텝 / 위치(µs) | 패킷 | Ada의 필드 | Bo의 필드 |
| --- | --- | --- | --- | --- |
| 시작, 기준 없음 | 0 / 0 | 전체 1 | stock 8, cash 20, items 0 | stock 8 |
| `purchaseItem(2)` 대기 중 별도 Ada가 기준 없이 10회 읽음 | 0 / 0 | 별도 연결의 전체 1~10 | stock 8, cash 20, items 0 | 기존 기준 1 유지 |
| 한 스텝 완료, 각자 기준 1 | 1 / 8,333 | 변경 2 | stock 6, cash 12, items 2 | stock 6 |
| 같은 시점, 각자 기준 2 | 1 / 8,333 | 변경 3 | 없음 | 없음 |
| 같은 접속, 기준 999 | 1 / 8,333 | 전체 4 | stock 6, cash 12, items 2 | stock 6 |

두 소유 방식에서 위 표와 일치했다. 입력 대기 중 원본 스냅샷은 그대로였고 소비 후 `supplied(2)`가 한 번 나왔다. 관전자 전원을 제거하고 방을 두 번 닫았다. 단독 소유한 세션은 닫혔다. 빌린 세션에서 원래 소유자가 1개를 더 사자 재고 5·잔액 8·수량 3이 됐고 기존 수신자가 `supplied(1)`을 받았다.

**유실과 권한 축소.** Ada가 5번을 적용하지 않고 5번 기준의 변경 6을 받으면 `hosting.baseline`으로 거절하고 화면의 기준은 4에 남는다. 4를 다시 보내면 전체 7을 받는다. 뒤늦은 5는 적용되지 않는다. 같은 자리를 Ada → Bo → Ada로 바꾸면 각각 새 전체 1부터 받고, 이전 연결의 화면과 기준은 즉시 비워진다. 새 세대에서 같은 Ada의 공개 범위를 재고로 줄이면 재고 8만 보인다. [같은 세대에서 정책만 교체](../../../tests/world-hosting.test.ts#L552)해도 동일하다. 이미 전달된 사본은 회수할 수 없다.

## 최초 차이와 수정

| ID | 최소 입력과 최초 불일치 | 수정 뒤 검증 |
| --- | --- | --- |
| H0-A | [세대 교체](../../../tests/world-hosting.test.ts#L716) 후 새 월드를 해제하고 옛 방을 닫았다. `reset`, `restore`, 중지 후 `reset` 세 경로에서 빈 목록을 근거로 세션을 닫아 `runtime.closed`가 났다. | [교체가 확정된 순간](../../../packages/engine/src/worlds/runtime.ts#L175)에 세션 종료권을 반납한다. 새 세대를 해제해도 옛 방이 권한을 되찾지 않는다. |
| H0-A | [120 → 90 → 120 Hz](../../../tests/world-hosting.test.ts#L741) 변경 후 재연결해 구매 1건을 게시했다. 새 방부터 닫으면 옛 방이 세션까지 닫았다. [동일 세션에 west 추가](../../../tests/world-hosting.test.ts#L769) 후 east를 닫아도 west까지 사라졌다. | 닫는 두 순서 모두 대기 1건이 남아 다음 스텝 잔액은 12다. east 종료 후 west만 남고 첫 스텝에 Bo가 재고 6을 읽는다. |
| H0-A | [원래 호스트가 먼저 종료](../../../tests/world-hosting/lifetime.mjs#L14)한 뒤 방을 보관했다. 관전자가 0명이어도 소유 세션의 네 종료 경로에서 세션·런타임·핸들 참조 4 × 12 × 3 = 144개가 남았다. | [종료 통지](../../../packages/engine/src/worlds/capture.ts#L15)와 [등록 해제](../../../packages/engine/src/hosting/index.ts#L168)로 참조를 놓는다. 두 소유 방식 × 9가지 보관 조건 × 12회에서 의도적으로 잡아 둔 런타임 24개 외 잔류 0개다. 이 수치는 해당 GC 시험의 관측값이다. |
| H0-C | 직렬화한 `time` 조각에 `driver.source = 42`를 넣었다. 순서에 따라 오류가 `[0,1,…]`과 `[0,0,…]`으로 달라졌다. | [전체 데이터 검사 후 이름별 검증](../../../packages/engine/src/hosting/definition.ts#L75)으로 정·역순 모두 `time.rooms[0].driver.source`다. [형식 시험](../../../tests/world-hosting-link.test.ts#L76)은 원인 경로까지 비교한다. 유효한 이름을 얻기 전의 구조 오류에는 입력 위치를 쓴다. |
| H0-A/B | 첫 설치 시험에서 두 번째 구매 출력의 시각을 8,333으로 예상했으나 실제는 0.008333이었다. | [출력 시각](../../../packages/engine/src/composition/simulation.ts#L810)은 초 단위다. 시험 기대값을 8,333 / 1,000,000으로 수정했다. 패킷과 완료 위치는 µs로 비교한다. |

<a id="read"></a>

## H1에서 재사용할 읽기 계약

1. **권한을 먼저 정한다.** 신뢰하는 호스트가 자리와 공개 대상을 정해 `room.watch(seat, peer)`를 호출한다. 연결에는 `poll`과 `close`만 있다. 원본 세션·핸들·관리용 방은 호스트가 보관한다. [현재 화면](../../../packages/engine/src/hosting/spectator.ts)은 `spectatorView(connection)`으로 얻는다. 이 화면은 해당 연결이 발행한 프로세스 내 원본 응답만 받는다.
2. **성공한 지점을 읽는다.** 시작 완료 또는 각 스텝 성공 시 [한 번 고정한 값](../../../packages/engine/src/worlds/capture.ts#L128)으로 응답한다. `point`는 `roomId, ownerTerm, generation, steps, positionUs`다. `state`는 `live` 또는 `halted`다. `packet.tick`은 완료 위치이고 커서는 응답 번호다. 한 스텝 동안 여러 번 읽어도 스텝 수와 시계는 움직이지 않는다. 주기가 있는 필드는 [기존 표본 시각](../../../packages/engine/src/network/projection.ts)을 유지할 수 있다.
3. **연결별로 적용한다.** 첫 `poll()` 이후 `view.accept(frame)`이 적용한 `view.after`를 다음 `poll`에 보낸다. 같은 연결의 최신 `session, epoch, cursor`가 모두 맞아야 변경분을 받는다. 형식이 맞아도 기준이 다르면 현재 권한으로 전체를 읽는다. 여분 키·접근자·명령을 넣으면 `hosting.authority`이며 커서를 소비하지 않는다. 역할·정책·세대가 바뀌면 기존 연결을 버리고 빈 화면에서 다시 시작한다.
4. **실패한 입력의 결과를 추정하지 않는다.** [10 Hz 시험](../../../tests/world-hosting.test.ts#L462)에서 10 ms 또는 110 ms 출력 중 조회는 `hosting.busy`였다. 20 ms에 실패하면 마지막 성공은 (0스텝, 0 µs, 점수 0), 120 ms에 실패하면 (1스텝, 100,000 µs, 점수 1)이다. 중단 뒤 기준 1로 받은 변경 2는 각각 빈 목록과 점수 1이다. 전체 3도 같은 성공 지점을 가리킨다. 원본의 중간 점수 1·2, 비공개 출력, 실패 사유는 응답에 없다. 새 관전은 거절된다.
5. **세션 수명을 구분한다.** [방 종료](../../../packages/engine/src/hosting/index.ts#L191)는 빌린 월드의 관전 등록만 정리한다. 직접 연 단독 월드는 방에서 세션까지 닫는다. 단순 중지·폐기와 실패한 교체에서는 이 책임이 유지된다. 성공한 세대 교체·적용 시계 교체·다른 월드 추가 후에는 호스트가 `runtime.close(session)`을 책임진다. 다른 월드가 추가돼도 원래 방이 여전히 소유한 월드만 방 종료 때 해제한다. 만료된 방은 새 등록을 닫을 수 없다.

<a id="support"></a>

## 지원표와 거절 조건

[실제 지원표](../../../packages/engine/src/hosting/link.ts)는 `compileHosting` 성공 시 `plan.report`의 방 유형별 항목이다. 설치 시험에서 `shop` → `Store`, `owner=worldRuntime`, `driver.kind=driver.source=manual`, `clock={source: manual, mode: fixed, hz: 120, scale: 1}`, `publish={replication: shop-v1, after: step}`, `recovery=volatile`을 확인했다. 공개 계약은 `supply.preview` 버전 1, 대상은 stock의 경우 `null`, cash와 items는 각각 `["Ada"]`다.

| 기능 | 상점 결과 | 적용 범위와 검증 근거 |
| --- | --- | --- |
| 새 방 `open` | 가능 | 경로 연결이 없는 프로젝트에서 고정 주기 수동 월드 하나를 연다. [자동 시계](../../../tests/world-hosting-link.test.ts#L187)는 `open=false`다. |
| 기존 세션 `attach` | 가능 | 실행 중이거나 일시 정지한 실제 핸들만 받는다. `checksAtBinding`은 instance, generation, clock, owner다. 수동·virtual·realtime 고정 주기의 원래 진행 주체를 유지한다. [공유 시계](../../../tests/world-hosting.test.ts#L348) 한 번에 100 ms를 주면 두 방 각각 12스텝이다. |
| 관전 `watch` | 가능 | 루트 게임에서 연결한 숫자 필드만 전달한다. 전체 패킷에 행동 목록이 없고 각 행은 `writable=false`다. `processed=0`이다. |
| 쓰기 `writable` | 불가 | 관전자는 구매·결과 확인·시간 진행·관리 권한이 없다. [다른 계획으로 같은 월드에 연결](../../../tests/world-hosting.test.ts#L282)해도 `hosting.owner`다. |
| 복구 `recoverable` | 불가 | 메모리에만 보관한다. 저장 필수, 다른 실행 주체, 스텝 이외 경계, 가변 주기, 별도 `readSample`이 필요한 신호는 [지원 거절](../../../tests/world-hosting-link.test.ts#L238)이다. |

**원본 경로 대조.** `base, time, view` 조각의 합성 순서와 결합 위치를 바꿔도 지원표가 같다. 두 번째 소유자와 시간 공급자는 각각 `hosting.owner`, `hosting.driver`다. 설치 시험에서 `base.rooms[0].owner` 또는 `time.rooms[0].driver`와 `z.rooms[0]`의 해당 항목을 양쪽 순서로 확인했다. 같은 필드명으로 단가를 4에서 5로 바꾸면 `hosting.game`이 `project.definitions[0].game`과 `replications.shop-v1.game`을 가리킨다. 없는 필드와 공개 범위 위반은 `hosting.field`로 거절한다.

**H1에 남긴 경계.** 별도 v1 상점에서 Ada의 `buy(2)`는 시각 0에 판정된다. 재송신과 `confirm`은 원래 영수증과 같고 플레이어의 미처리 요청은 플레이어 패킷을 적용할 때만 1건에서 0건으로 줄었다. 같은 이름의 관전 상점은 초기 상태를 유지했다. H0에서 규칙을 실행한 입력은 소유자의 `post`와 `step`이다. 관전 커서·출력·완료 위치만으로 특정 명령의 접수나 성공을 판정할 수 없다. [H1-01](prompt.ko.md#h1-01-ultra)에서 명령 원문·번호·판정 이력의 보존 지점을 조사한다.

검증 범위는 같은 프로세스의 관전이다. 기존 v1 브라우저 전송 시험과 분리한다. 인증, 프로세스 간 배타성, 실제 전용 서버 전송, 복구 보장, Execution 소유권과 학습 연결은 H0에서 제공하지 않는다. [H0-04 측정](h0-measurements.ko.md)은 당시 빌드의 결과이며 이번에는 정확성만 다시 비교했다. 운영 한도는 정하지 않았다.
