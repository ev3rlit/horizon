# H2-03 Ultra · 두 방의 입력과 다중 주기 실행

[진행 기록](progress.ko.md) · [시간과 행동 계약](h2-contract.ko.md) · [Execution 계약](h2-execution-contract.ko.md) · [완료 시험](development.ko.md#h2)

두 상점에 100 ms를 공급하고 공유 예산을 2스텝으로 두면 각 방이 1스텝만 마친다. 이때 온 주문은 두 방 모두 **13번 스텝**에서 처리한다. 밀린 11스텝을 언제 처리했는지와 무관하게 두 번째 주문의 소비 시각은 100,000 µs다.

## 같은 상점 두 곳을 수동으로 다시 실행하기

저장소 루트에서 Node.js 24로 실행한다. [고정 주기 예제](../../../tests/world-hosting/h2-fixed.ts)는 공개 `hosting` 모듈을 사용한다.

```sh
node --import tsx tests/world-hosting/h2-fixed.ts
```

```text
North 13 [ [ 0, 'supplied', 2 ], [ 100000, 'supplied', 1 ] ] [ 5, 8, 3 ]
South 13 [ [ 0, 'supplied', 2 ], [ 100000, 'supplied', 1 ] ] [ 5, 8, 3 ]
```

1. [기존 명령 방](h1-contract.ko.md)에 `timing: { seats: ['customer'] }`을 합성한다. `compileHosting`의 `report`에서 해당 방의 `group`을 확인한다. `plan.openGroup`은 같은 출처의 방 목록과 시드를 받고 모든 이름을 예약한 뒤 새 런타임을 연다. 기존 `open`과 `attach`는 이 방을 받지 않는다.
2. 호스트가 `group.room(id)`로 방을 얻고 `commands.join`으로 Ada에게 자기 접속만 준다. 같은 1번 `buy(2)`를 두 번 보내도 재고 8·잔액 20·물품 0에서 (6,12,2)로 한 번만 바뀐다. 명령의 접수와 최종 결과는 기존 v2 원문으로 조회한다.
3. 자동 방에서는 `sample({source, seq, atUs}, limits)`을 그룹마다 한 번 호출한다. `atUs`는 시작점과 같은 단조 시계의 정수 µs다. 가상 시계의 기본 시작점은 0이다. 중간 수신이 있으면 `nowUs`도 같은 시계로 주입한다. `pause`와 `resume`의 방 목록은 해당 표본 끝에서 적용한다. `drain`은 경과량 0으로 남은 작업만 처리한다.
4. 100 ms에 `buy(1)`을 접수하고 잔여량을 처리한 뒤 108,333 µs까지 진행한다. 최종 (5,8,3)과 두 공급의 시각·순서를 확인한다. [자동 시험](../../../tests/world-hosting-fixed.test.ts)은 방 순서와 관전 횟수, 100 ms 한 번과 10 ms 열 번, 공유 예산을 바꿔 같은 결과인지 검사한다.
5. `group.history()`는 시간 공급과 잔여량 처리 이력이다. `room.control.record()`는 호스트 전용 입력과 스텝 기록이다. 자동 그룹을 닫고 새 수동 그룹을 연 다음 `control.replay(record)`로 접수·자리 변경을 다시 실행한다. 원래 방의 참여 ID는 새 방의 참여자와 대응시키고, 입력과 판정·공개 필드·사건의 첫 차이를 `hosting.divergence`의 경로로 알린다.

[시간과 마감](../../../packages/engine/src/hosting/time.ts)은 마감선을 지난 새 입력을 `hosting.lateInput`으로 거절한다. 실제 서버가 먼저 받은 뒤 전달을 미루는 경우에만 호스트가 `control.receive(connection, request)`에서 수신 시각을 고정하고 반환된 함수를 나중에 실행한다. 플레이어가 보낸 시각이나 스텝은 신뢰하지 않는다. [수명 시험](../../../tests/world-hosting-group-lifecycle.test.ts)은 콜백 중 그룹 종료, 한 방만 닫기, 예약 회수와 두 번째 시각 실패를 다룬다.

## 같은 스텝의 행동과 공동 결정

[결투 선언](../../../tests/world-hosting/duel.ts)과 [공동 행동 시험](../../../tests/world-hosting-joint.test.ts)을 함께 사용한다.

- `timing.levels`의 `move`에 `holdSteps=2`와 중립값 0을 주면 입력 1은 `[1,1,1,0]`으로 적용된다. 누름은 첫 스텝에만 소비한다. 자리가 바뀌면 이전 이동을 상속하지 않는다.
- `timing.simultaneous`에서 `fireAda`와 `fireBo`를 [`simultaneousStrikes`](../../../packages/engine/src/gameplay/simultaneous.ts)의 `duelHit`에 연결한다. 시전자와 목표가 확정된 공격을 지원한다. 한 그룹에는 서로 다른 시전자와 최대 32개 공격을 선언할 수 있다. 기존 권한·인자·충돌 검사를 통과한 후보가 같은 상태에서 발사 가능 여부를 판단한다. 피해는 목표별로 합산하고 명중은 자리 순서대로 공개한다. 한쪽 방패는 그 대상에 대한 명중만 막는다.
- `control.decide({number, after, rows}, maxSteps)`에서 `after`는 관측한 마지막 스텝, 각 행은 `participantId`와 `actions` 원문 배열이다. 누락은 `waiting`, 빈 배열은 무행동이다. 번호·권한·인자·용량을 모두 확인한 후에만 접수한다. `decisionSteps=12`에서 첫 예산이 1이면 `control.resume(number, 11)`로 이어 간다. 같은 원문 재전송은 추가 스텝을 실행하지 않는다.
- [단독 발사 시험](../../../tests/world-hosting-fixed.test.ts)은 기존 `sweep`으로 Tower를 맞힌다. 249,999 µs 수신은 30번 시작 241,667 µs에서 거절된다. 250,000 µs 수신은 31번 시작에 허용되며 258,333 µs에 에너지 1·체력 0이다.

## 별도 Execution 소유자로 100 ms 진행하기

[실행 예제](../../../tests/world-hosting/h2-execution.ts)는 이 워크트리의 미커밋 Execution 런타임이 필요하다. [호스팅 어댑터](../../../packages/engine/src/hosting/execution.ts)는 신뢰한 런타임 팩토리를 주입받는다. 고정 주기 호스팅은 이 선택 의존성 없이도 빌드된다.

```sh
node --import tsx tests/world-hosting/h2-execution.ts
```

| 호출 | 확인한 결과 |
| --- | --- |
| `openExecutionHost` 후 `submit({id:1, through:100000}, 1)` | 8,333 µs에 첫 확정, `pending` |
| `resume(1, 11)` | 100,000 µs에 12번째 확정. 물리 12·판정 6·결정 1회 |
| 원문으로 `lookup`과 재제출 | 같은 12개 결과를 반환한다. 작업과 채점은 추가 0회다. |
| `openExecutionGroup`으로 새 A·B를 열고 100 ms씩 두 번 공급 | A는 8,333 µs까지 확정하고 16,667 µs에서 실패한다. B는 12회에서 24회로 진행한다. |

[Execution 시험](../../../tests/world-hosting-execution.test.ts)은 확정 0회의 완료·예산 대기 복원본 모두 자동 등록 전에 거절되는지도 확인한다. 자동 경로는 한 시계의 고정 입력열만 받는다. 시각 0의 누름도 개별 사건으로 처리한다.

## 검증 범위

```sh
npm run test:hosting
npm run test:hosting:lifetime
npm run test:hosting:consumer
```

[설치 시험](../../../tests/world-hosting/consumer.mjs)은 패키지를 임시 프로젝트에 설치한 뒤 두 방의 명령·관전·재접속·수동 재생을 공개 API로 확인한다. H2의 기록은 메모리에 유지하며, 장기 실행의 보관 비용과 지연 한도는 측정하지 않았다. 미처리 입력·부분 결정·실패가 남은 기록은 완료된 재생으로 받지 않는다. 장애 후 저장과 복원은 H3, 실제 게임 채널과 학습 연결은 각각 H4와 H6 범위다.
