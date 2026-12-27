# H4 · 전용 서버에서 구매하고 재접속하기

[통합 설계](architecture.ko.md#h4) · [실행 예제](../../../tests/world-hosting/server.ts) · [실제 연결 시험](../../../tests/world-hosting-server.test.ts) · [SQLite 재시작 시험](../../../tests/world-hosting-server-restart.test.ts)

저장소 루트, Node.js 24와 로컬 루프백 수신이 가능한 환경에서 실행한다.

```sh
node --import tsx tests/world-hosting/server.ts
node --import tsx --test tests/world-hosting-server*.test.ts
```

첫 명령은 실제 서버 프로세스 두 개를 순서대로 실행한다. 처음에는 SQLite에 저장하는 North와 메모리에서만 실행하는 South가 열린다. Ada와 Bo는 서로 다른 연결 자격으로 North에 접속한다. Ada가 물건 2개를 주문하면 접수 응답에서 멈추고 운영자가 한 스텝을 실행한다. 최종 영수증을 읽기 전에 서버를 종료한다. 새 프로세스는 North만 복원한다. Ada는 새 연결에서 이전 제출 원문으로 영수증을 조회하고 Bo는 재고만 받는다. 종료할 때 임시 데이터베이스를 정리한다.

```json
{"rooms":[2,1],"terms":[1,2],"results":["accepted","final","applied"],"buyer":[6,12,2],"viewer":[["Counter.stock",6]],"before":{"steps":1,"deliveries":[[4,0,2]]},"after":{"steps":1,"deliveries":[[4,0,2]]}}
```

구매자의 배열은 재고·잔액·물품이다. `deliveries` 한 행은 생성 버전·출력 순번·수량이다. 예제는 재시작 전후 미확인 출력의 동일성을 확인한다. 실제 외부 수신자의 중복 지급 방지는 [H3](architecture.ko.md#h3)에서 검사한다.

## 연결과 권한

- [서버](../../../packages/engine/src/hosting/server.ts)의 `startPlayServer`는 승인한 방 유형별 생성 함수를 받는다. `serveRoom`은 기존 메모리 방에 연결한다. 저장형 방은 `openDurable`의 결과를 그대로 연결한다. 시계와 저장소·출력 수신자의 수명은 신뢰한 운영자가 관리한다. 공유 그룹의 정리도 운영자가 맡는다.
- `create`는 서버 실행 동안 생성 요청 ID와 원문을 대조한다. `assign`으로 역할·자리·주체를 지정한다. 응답으로 받은 임시 자격은 해당 자리의 접속에만 쓴다. 재시작 뒤에는 운영자가 주체를 다시 확인하고 해당 참여 ID를 사용해 자격을 재발급한다. 요청 본문에서 주체를 받지 않는다. 사용자 계정 인증과 공개망 배포는 이 예제의 범위 밖이다.
- [클라이언트](../../../packages/engine/src/hosting/server-client.ts)는 `connect`에서 전체 공개본을 받는다. `command`가 만든 원문을 보존한다. `exchange` 응답을 잃으면 같은 주체로 접속해 `lookup`으로 확인한다. `poll`은 마지막 적용 위치부터 받는다. 기준이 어긋나면 전체본으로 교체한다. [예측 보정](05-verification.ko.md#transport)은 참여자별 연속 확정 순번과 해당 스텝 이후의 필드 표본을 함께 사용한다. 명령 이력의 만료는 그 순번까지 확정됐음을 알려 준다. 만료된 명령의 성공 여부는 알 수 없다. 전송 주기 때문에 델타에서 예측 필드가 빠지면 권한에 맞는 전체본을 한 번 더 요청한다. 거절·취소한 명령의 예측은 제거하고 이후 미확정 예측은 보존한다.
- `onLeave`의 기본값 `retain`은 같은 참여자의 복귀를 허용한다. `release`는 명시적 이탈 시 자리를 회수한다. `{ graceMs, bot }`은 유예 기간 내 재접속을 기다리고 만료 시 새 자리 자격을 신뢰한 `onBot`에 전달한다. `bot`을 생략하면 회수만 한다. HTTP 요청 하나가 끊겨도 명령 결과는 유지한다. 명시적 이탈이 없는 연결의 회수는 운영자가 `revoke`로 결정한다.
- `shutdown`은 신규 배정을 막고 유예 타이머를 취소한 뒤 처리 중인 작업과 방 반납을 기다린다. 기한을 넘기면 `hosting.timeout`을 반환하고 연결을 끊는다. 이미 진행 중인 저장은 완료될 수 있다. 영속 결과는 새 소유자가 저장소를 확인해야 한다.

## 다음 측정에 사용할 입력

[H4-A~D](development.ko.md#h4)의 실제 연결 시험에서 공개 권한 변경 중 지연된 프레임, 접수 응답 유실·재접속, 최종 판정 뒤 도착한 접수 응답, 이동 예측 8 → 5, A의 저장 대기 중 B의 구매, 기한 초과와 정상 종료를 각각 재생한다. 전투는 공통 제어기의 행동을 249,999 µs와 250,000 µs에 수신하고 30·31번 스텝의 서로 다른 판정을 확인한다. 이후 400,000 µs까지 봇 입력이 없어도 서버가 48번 스텝에 도달한다. [04 측정 결과](measurements.ko.md#h4)에 간격·접속 수별 입력부터 공개까지의 지연과 상대별 전송량을 기록했다. 장애별 3회 확인을 마쳤다.
