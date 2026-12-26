# H2-01 누가 시간을 공급하고 언제 입력을 닫는가

[개발 계획과 완료 시험](development.ko.md#h2) · [두 방과 전투 실험](h2-observations.ko.md) · [Execution 실험](h2-execution.ko.md) · [진행 기록](progress.ko.md)

**100 ms의 경과 표본을 받은 횟수와 입력을 마감해야 할 횟수가 다르다.** 120 Hz 두 방이 모두 실행 중이면 시간 공급 한 번으로 방마다 12스텝을 진행한다. 두 방을 합쳐 24개의 입력 묶음을 구분해야 한다. 같은 표본을 방마다 지급하면 각 방이 24스텝으로 늘어난다. 외부 호출이 끝날 때만 마감하면 호출 안에서 지나간 스텝에 입력을 배정할 근거가 사라진다.

이 문서는 H2-01의 현행 동작과 기록 위치 제안이다. H1까지 확정한 [수동 구매 기록](h1-verification.ko.md#purchase)을 기준으로 삼았다. 서버 정책이나 새 공개 API는 아직 결정하지 않았다.

<a id="paths"></a>

## 시간을 전진시키는 세 경로

| 경로 | 실제 진행 단위와 호출자 | 확인된 제약 |
| --- | --- | --- |
| 고정 주기 자동 진행 | [`WorldRuntime.advance(seconds, source, limits)`](../../../packages/engine/src/worlds/runtime.ts#L465) → [`schedule`](../../../packages/engine/src/worlds/scheduler.ts#L38) → 적격 월드별 `clock.add` → 한 차례에 방마다 최대 한 번 `tick(false)` | 기본 출처는 `virtual`이다. 실시간 호출자는 `realtime`과 경과 초를 명시한다. 반환값은 실패 목록이다. 같은 표본인지 검사하는 번호는 없어서 양의 경과량을 다시 주면 적격 월드마다 다시 반영된다. |
| 수동 진행 | [`WorldRuntime.step(handle,count)`](../../../packages/engine/src/worlds/runtime.ts#L450) → 한 방의 `tick(true)` 반복 → [시계 확정](../../../packages/engine/src/worlds/clock.ts#L103) | 수동 월드는 실행 중과 일시정지 중에 가능하다. 자동 월드도 일시정지하면 이 API로 진행할 수 있다. H1의 명령은 고정 주기 수동 방만 받는다. |
| 다중 주기 진행 | [`ExecutionWorld.advance`](../../../packages/engine/src/worlds/execution.ts#L224) → 세션이 소유 범위와 시계를 확인 → [같은 시각의 작업을 확정](../../../packages/engine/src/worlds/execution.ts#L197) | 직접 요청은 목표 시각을 µs로 준다. 별도 [자동 스케줄러](../../../packages/engine/src/worlds/execution-scheduler.ts#L78)는 미리 받은 입력을 자르고 예산 0으로 요청을 만든 뒤 한 시각씩 처리한다. 자동 경로의 수동 출처와 `discard`는 미지원이다. |

[선언 실행](../../../packages/engine/src/declaration/operations.ts#L347)과 [관리 명령](../../../packages/engine/src/worlds/manager.ts#L169)도 기존 런타임으로 전달된다. 여러 호출 경로가 같은 표본을 넘기면 각각 유효한 시간 공급이다. [기존 v1](../../../packages/engine/src/network/server.ts#L154)은 현재 게임 시각에 명령을 처리하고 즉시 영수증을 만든다. [`advanceToTick`](../../../packages/engine/src/network/server.ts#L205)으로 직접 시각을 지정할 수 있어 발사 직전의 기준값을 구하는 데 썼다. 같은 실전 방에 v1 서버와 월드를 따로 열지 않는다.

- [고정 시계](../../../packages/engine/src/worlds/clock.ts#L7)는 기준 스텝과 기준 시각에서 마감을 계산한다. `elapsed`는 지급된 시간, `position`은 마지막 확정 시각, `steps`는 완료 횟수다. 예산이 끝난 100 ms 표본에서 A의 `elapsed=100000`, `position=8333`, `steps=1`이 동시에 성립한다. 다음 호출에서 미처리분을 소진할 때 경과 표본을 다시 더하면 중복된다.
- [시계 선택](../../../packages/engine/src/worlds/scheduler.ts#L41)에서 정지 중인 방은 제외된다. 재개 첫 표본이 정지 전부터의 간격까지 포함하는지는 외부에서만 안다. 기존 미처리 시간의 보관 정책과 멈춘 기간의 제외를 별도로 재현해야 한다.
- [선언 연결](../../../packages/engine/src/hosting/link.ts#L111)과 [실제 수신함 연결](../../../packages/engine/src/worlds/capture.ts#L79)이 모두 자동 시계의 명령을 막는다. [기존 방 열기와 연결](../../../packages/engine/src/hosting/link.ts#L45)도 구분된다. 실시간 관전이 가능하다는 사실만으로 실시간 명령까지 허용할 수 없다.

<a id="records"></a>

## 입력 마감·소비·공개를 기록할 위치

아래의 추가 기록은 호스트 내부 조사안이다. 기존 [명령 주소](../../../packages/engine/src/hosting/commands.ts#L9)의 방·소유 기간·세대와 참여 ID·원 요청 번호를 보존한다. 같은 원문이 재접속이나 다음 마감 뒤에 다시 들어와도 [기존 이력 조회](../../../packages/engine/src/hosting/ledger.ts#L39)에서 먼저 알아봐야 한다. 플레이 연결에는 월드 핸들, 시간 공급·관리 권한 또는 다른 참여자의 원문을 주지 않는다.

| 경계 | 현재 근거 | H2에서 대조할 내부 기록 |
| --- | --- | --- |
| 경과 표본 | [시간 배분 직전](../../../packages/engine/src/worlds/scheduler.ts#L30) | 런타임 또는 스케줄러, 출처, 표본 순번, 한 번 지급한 경과량, 일시정지·재개 구간. 재생 때 벽시계를 다시 읽지 않는다. |
| 접수와 마감 | [수신함 배정](../../../packages/engine/src/worlds/instance.ts#L180)과 [각 스텝의 소비 루프 직전](../../../packages/engine/src/worlds/instance.ts#L218) | 접수 당시 배정한 스텝과 순번을 유지한다. 방마다 실행할 스텝, 포함할 마지막 수신 순번과 실제 선택한 자리별 입력·대체 사유를 고정한다. 입력이 없는 구간도 남긴다. 현재 접수 행만으로는 묶음의 끝이나 누락을 알 수 없다. |
| 입력 소비 | [게임의 현재 tick을 전달하는 지점](../../../packages/engine/src/worlds/capture.ts#L39)과 [권한 재검사·도메인 실행](../../../packages/engine/src/hosting/play.ts#L119) | 스텝 시작 `inputUs`, 실제 순서, 한 번 소비하는 누름과 유지하는 이동, 동시 후보의 공통 기준 상태를 구별한다. 적용·거절은 판정 후보이고 실행하지 않은 취소에는 소비 시각을 만들지 않는다. |
| 확정과 공개 | [게임·배치·시계 후 확정](../../../packages/engine/src/worlds/instance.ts#L253) → [관전 표본](../../../packages/engine/src/worlds/capture.ts#L170) → 보류한 출력 전달 | 완료 스텝·`positionUs`, 최종 판정, 출력의 발생 시각과 전달 순서, 마지막 성공과 첫 실패를 기록한다. [관전자별 커서](../../../packages/engine/src/hosting/spectator.ts#L125)는 실제 조회 때 붙인다. 방의 확정 횟수, 소비 시각, 저장 버전과 분리한다. |
| 다중 주기 요청 | [요청 수락](../../../packages/engine/src/execution/session.ts#L124)과 [시각별 통지](../../../packages/engine/src/execution/lane.ts#L455) | 소유 범위·세대·시계와 `seq`별 원문을 고정한다. `through`·입력·`cuts`와 재개 예산, 시각별 통지·대기 이유·실패를 구분한다. 완료 원문 재전달 때 통지가 비어도 최초 외부 응답을 찾을 수 있어야 한다. |

**시각만으로는 사건을 구분할 수 없다.** [발사 실험](h2-observations.ko.md#combat)에서 30번은 241,667 µs에 거절되고 250,000 µs에 준비 완료를 공개했다. 31번은 같은 250,000 µs에 명중하고 258,333 µs에 결과를 공개했다. 두 출력의 논리 시각은 0.25초로 같다. [여러 스텝을 묶은 구매](h2-observations.ko.md#sample)에서도 첫 확정은 8,333 µs지만 첫 관전은 100,000 µs일 수 있다.

[기존 월드 재생](../../../packages/engine/src/worlds/replay.ts#L103)은 스텝별 사건을 게시한다. H1 명령의 원문, 서버가 선택한 입력과 누락 사유까지 재구성할 수 없고, 명령 연결 중 기존 기록을 함께 쓰는 것도 제한된다. 수동 기준은 확정된 구간의 입력과 순서를 별도로 보존해야 한다. 휘발성 방에는 영속 저장 버전이 없다.

<a id="gaps"></a>

## 완료 시험별 현재 범위

| ID | 재현한 결과 | H2에서 남은 검증 |
| --- | --- | --- |
| H2-A | [기존 시간 배분 통과](h2-observations.ko.md#sample). 두 방 각 12스텝, 중복 대조군 각 24스텝. 방 생성 순서·조회 빈도와 `carry`·`discard`의 차이를 확인했다. | 실시간 v2 연결은 미지원이다. 같은 마감 기록을 적용한 송신 빈도 독립성은 미실행이다. |
| H2-B | [수동·직접 판정 통과](h2-observations.ko.md#combat). 30번 거절, 31번 성공. 최종 에너지 1, 체력 0이다. 종료 시각을 쓴 대조군은 30번에서 처음 틀렸다. | 하나의 실시간 호출에서 여러 스텝을 지날 때 같은 발사 판정이 되는지는 미실행이다. |
| H2-C | [현행 개별 명령으로 공동 판정 실패](h2-observations.ko.md#duel). 공격 순서에 따라 생존자가 바뀌고 한 명이 잘못 제출해도 다른 명령만 진행된다. 같은 원문 재전송은 추가 피해가 없다. | 동시 후보의 적용, 수동 공동 행동 전체 검증, 닫힌 구간 식별, 이동 유지·누름·누락의 정책이 필요하다. |
| H2-D | [직접 진행 통과](h2-execution.ko.md#request). 12회와 1+11회에서 작업 12·6·1회와 점수 출력이 같다. [등록 반례](h2-execution.ko.md#owner)는 확정 0회인 복원본이다. | 자동 등록 전 신규 소유자 확인, [시각 0의 사건](h2-execution.ko.md#zero) 처리와 호스트의 최초 응답 보관을 검증해야 한다. |
| H2-E | [기존 Execution 격리 통과](h2-execution.ko.md#failure). A의 마지막 성공 8,333 µs, 실패 16,667 µs. B는 누적 24회 진행했다. | 해당 보고서를 호스팅 방의 중단·공개 결과와 연결하는 통합 시험은 미실행이다. |

<a id="decision"></a>

## H2-02 Max가 결정할 질문

**한 표본으로 여러 방이 여러 스텝을 처리할 때, 서버의 방별 입력 묶음을 어느 실행 경로가 매 스텝 직전에 닫고 그 기록을 수동 재생과 공유할 것인가?**

비교할 두 출발점은 호스트가 직접 한 스텝씩 호출하는 방식과 기존 스케줄러가 선택한 방의 스텝 경계에서 입력을 고정하는 방식이다. 같은 100 ms를 두 방에 중복 지급한 경우, 첫 구매의 출력 구독자가 두 번째 구매를 제출한 경우, 공동 행동 하나가 잘못된 경우, 복원본의 확정 횟수가 0인 경우를 함께 비교한다. 신규 기본 연산은 제안하지 않았다. 고정 주기 월드와 Execution은 각자 진행 권한을 유지하며 네트워크 접수·외부 응답은 호스트가 다룬다는 [설계안](proposal.ko.md#5-world-hosting--무엇이-한-번-진행되는가)을 검토의 출발점으로 둔다.
