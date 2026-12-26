# H1-02 Max · 수동 월드의 명령 번호와 최종 판정

[H1 완료 시험](development.ko.md#h1) · [접수와 재접속 제안](proposal.ko.md#4-networking--접수와-판정-재접속) · [H1-01의 질문](h1-analysis.ko.md#decision) · [진행 기록](progress.ko.md)

**번호는 접수할 때 한 번 소비한다. 구매 성공은 그 입력을 실행한 스텝이 닫힌 뒤 `final.applied`로만 답한다.** Ada가 1번으로 2개를 주문하면 접수 직후 잔액은 20이다. 시각 0에 주문을 실행하고 1스텝이 끝나는 8,333 µs에 잔액 12와 판정을 공개한다. 1번을 다시 보내도 두 번째 구매는 생기지 않는다.

2026-12-26 · [H1-03](prompt.ko.md#h1-03-ultra)을 위한 설계 선택이다. 아래 v2 메시지, 선언 속성과 오류는 제안이며 공개 API와 사용자 확정 결정에 아직 포함되지 않는다. [v1 대조 실험](#replay)은 현재 코드로 실행했다.

<a id="comparison"></a>

## 1. Ada가 응답을 받지 못했다면

시드 71의 [상점](../../../tests/network-counter.ts#L31)에서 Ada가 원래 제출문 `Q = 1번 buy(2)`를 보관한다. 같은 지점에서 한 번씩 전달을 끊고 재접속해 Q를 확인한다. 단가는 4다. 아래 A의 실제 v1은 즉시 실행한다. A를 수동 월드에 그대로 쓰려면 같은 영수증을 접수 때 또는 스텝 뒤에 만들어야 한다.

| 끊은 지점 | A · v1 영수증과 처리 번호 재사용 | B · 시간 지정 명령 v2의 접수·판정·조회 |
| --- | --- | --- |
| Q가 서버에 도착하기 전 | 재접속 후 `confirm(Q)`는 `network.unprocessed`, 잔액 20, 출력 0건이다. | 원래 참여자의 이력이 온전하면 `notAccepted`다. 이전 접속을 닫고 새 접속에서 미사용 1번을 제출할 수 있다. |
| 서버가 Q를 받고 첫 답을 유실, 아직 스텝 전 | 실제 v1은 이미 잔액 12, 출력 1건, tick 0 영수증이다. **최초 차이**다. 스텝까지 영수증을 늦추면 미도착과 대기를 구분할 응답이 없다. | `accepted(1, step=1)`, 잔액 20, 출력 0건이다. 조회하거나 같은 연결에서 Q를 반복해도 입력 한 건만 대기한다. |
| 성공 직후 결과 유실 | 재접속 후 원래 영수증을 돌려준다. tick 0만으로 완료 스텝과 공개 시각을 복원할 수 없다. | 새 연결에서 Q를 조회하면 보관한 `final.applied`, 입력 0 µs, 완료 1스텝·8,333 µs다. 잔액 12, 공급 1건을 유지한다. |
| 접수 뒤 소비 전 자리 교체 또는 스텝 도중 실패 | 접수 때 성공 영수증을 주면 나중에 취소되거나 스텝이 실패해도 이미 성공을 알렸다. | 교체는 마감 순서에 따라 취소한다. 스텝 실패는 미확정 건의 결과 불명으로 남긴다. 두 경우 모두 구매 성공을 내보내지 않는다. |

A는 [기존 클라이언트](../../../packages/engine/src/network/client.ts#L79)와 [재시도 처리](../../../packages/engine/src/network/transport.ts#L48)를 그대로 쓸 수 있다는 장점이 있다. 그러나 [엄격한 응답 형식](../../../packages/engine/src/network/schema.ts#L204)은 접수 응답을 거절한다. [아래 대조군](#replay)에서 실행 없이 패킷의 `processed`만 1로 바꾸자 잔액은 20인데 대기 목록이 비고 다음 요청 번호는 2가 됐다. 원문을 별도로 보관하지 않으면 확인할 요청도 잃는다.

**B를 선택한다.** 접수 여부가 확실해야 응답 유실 뒤 재전송과 새 구매를 구별하고, 판정이 늦어져도 다음 번호를 정할 수 있다. 비용은 새 메시지 검사, 클라이언트의 미확인 원문 보관, 방의 대기·완료 이력과 스텝별 출력 보류다. [v1의 즉시 실행과 확인](../../../tests/composition-network-confirm.test.ts#L38), 저장 형식, [H0 관전](h0-verification.ko.md#read)은 유지한다. 같은 방의 상태를 복사해 v1 쓰기를 함께 열거나 v2 실패 때 v1으로 재시도하지 않는다.

<a id="surface"></a>

## 2. 방과 연결이 허용하는 일

[방 선언](../../../packages/engine/src/hosting/definition.ts#L13)의 기존 `shop` 유형에 다음 조각을 합치는 형태를 제안한다. 현재의 엄격한 스키마에는 아직 `commands`가 없다.

```json
{
  "version": 1,
  "rooms": [
    { "id": "shop", "commands": { "version": 2, "boundary": "beforeStep", "history": 64 } }
  ]
}
```

- 바깥 버전은 방 문서, 안쪽 버전은 명령 프로토콜이다. 속성을 생략한 방에는 H0의 읽기 권한만 있다. [기존 합성](../../../packages/engine/src/hosting/definition.ts#L88)으로 조각을 다시 조합할 수 있고, 중복 선언은 양쪽 출처를 보고한다. 보관 건수는 양의 안전 정수로 검사한다.
- [연결 검사](../../../packages/engine/src/hosting/link.ts#L124)에서 같은 게임과 `publish.replication`의 공개 정책·도메인·grant를 한 계획에 묶는다. 지원표에 명령 버전·입력 시점·보관 수와 쓰기 가능 여부를 표시한다. H1은 직접 여는 단일 `worldRuntime`, 고정 주기 수동 시계, `after=step`, `volatile` 방만 지원한다. 빌린 월드, 월드 간 경로, 출력 보류를 보장할 수 없는 구성은 쓰기를 열기 전에 `hosting.unsupported`로 거절한다.
- 신뢰하는 호스트가 참여자·자리와 고정 peer를 연결하고 세대, 소유권, 실행 권한을 검사한다. v2를 합의한 플레이 연결은 제출과 자기 결과 조회만 한다. `post`, `step`, 자리 변경, 실제 핸들과 세션은 호스트에 둔다. [관전 연결](../../../packages/engine/src/hosting/spectator.ts#L19)은 별도로 발급하며 `processed=0`과 연결별 커서를 유지한다. 관전만으로 명령 권한이 생기지 않는다.
- 새 게임 기본 연산은 필요 없다. [최소 반례](h1-analysis.ko.md#minimum)에서 사라진 정보는 제출 주체·원문·순서다. 방에서 이 정보를 유지하고 기존 명령과 규칙을 합성한다. 헌법 15.1절·5.1절에 따라 게임의 구매·비용·대상 규칙을 복제하지 않는다. 실행 계획은 공유하되 이력과 권한은 방마다 둔다. Execution에 Network나 Python 의존성을 추가하지 않는다.

<a id="messages"></a>

## 3. 요청을 식별하고 결과를 되찾는 법

**한 참여자의 명령 키는 `(scope, sequence)`다.** `scope`는 방 주소 `roomId, ownerTerm, generation`과 서버가 발급한 `session, participantId`를 묶는다. 방에 월드는 하나다. 서버 세션은 해당 실행 동안 유지하고 재시작 시 재사용하지 않는다. 같은 사람의 재접속은 참여 ID를 유지하며 현재 접속 번호 `epoch`만 올린다. 자리의 새 주인에게는 같은 peer라도 새 참여 ID와 독립된 1번을 준다. 이 값들은 대조할 주소다. 실제 권한은 어댑터가 본문 밖에서 확인한 연결에 있다.

| v2 자료 | 필수 의미 |
| --- | --- |
| `submit` | `{version:2, kind:"submit", scope, epoch, sequence, id, value?}`. 1부터 시작하는 연속 안전 정수와 허용한 행동 ID, 선택 인자만 받는다. |
| `lookup` | `{version:2, kind:"lookup", scope, epoch, request:Q}`. 바깥은 현재 조회 자격, 안쪽은 **최초 접속 번호를 포함한 제출문 전체**다. 두 scope가 일치해야 한다. |
| 정상 응답 | 현재 `version, scope, epoch`와 원래 `sequence, requestEpoch`에 아래 본문 하나를 붙인다. 재접속하면 바깥 주소만 바뀐다. 통신과 조회가 성공해도 구매 여부는 본문으로 판단한다. |
| `accepted` | 배정한 `step`만 알려 준다. 대기 조회와 재전송도 같은 배정이다. 결과·소비 시각·비용은 아직 없다. |
| `final` | `step`, `status`와 확정본 `point={steps, positionUs}`를 보관한다. `applied`와 `rejected`는 실제 입력 시각 `inputUs`를 포함한다. 거절과 취소에만 공개 `code`가 있다. 실행하지 않은 `cancelled`에는 `inputUs`가 없다. |
| `notAccepted`, `expired`, `unknown` | 각각 미접수 확인, 완료 이력 만료, 결과 불명에 대한 조회 답이다. 추정한 영수증이나 임의의 판정 시각을 넣지 않는다. |

확정본의 식별자는 방 주소와 완료 스텝 수다. `positionUs`는 완료 논리 시각이다. 관전 커서와 저장 `revision`은 여기에 쓰지 않는다. H1 메모리 방에는 저장 버전이 없다. 원문은 검증 직후 분리해 불변 자료로 보관한다. [값 비교](../../../packages/engine/src/network/actions.ts#L81)는 객체 키 순서를 무시하되 배열 순서·값·인자 유무와 최초 제출 주소를 보존한다. `buy()`와 `buy(1)`은 기본값 적용 전 서로 다르다. 응답에는 내부 사건·대상, 입력 원문, 다른 사람의 번호, 원인 예외나 비공개 필드를 싣지 않는다.

<a id="transitions"></a>

## 4. 번호 소비와 상태 전이

참여자별로 마지막 접수 번호를 `A`, 연속으로 최종 판정한 마지막 번호를 `F`로 둔다. 둘 다 0에서 시작한다. 입력은 같은 참여자의 번호순으로 소비하고 한 스텝의 판정을 함께 확정한다. 따라서 `0 ≤ F ≤ A`이고 접수 번호에 구멍이 없다. `n`은 요청 번호다. 아래 재전송은 **아직 쓰기 권한이 있는 원래 연결의 동일 Q**, 조회는 **현재 자기 이력 조회 권한으로 보낸 원래 Q**가 기준이다.

| 전이와 원인 | 번호와 실행 | 재전송 | 조회와 공개 결과 |
| --- | --- | --- | --- |
| 미접수 → 미접수. 접수 전 거절 | 번호 유지, 입력 0건 | 아래 오류를 바로잡고 같은 다음 번호 사용 가능 | 이력이 온전하고 `n > A`이면 `notAccepted`. 거절 자체는 저장하지 않는다. |
| 미접수 → 대기. 다음 입력에 접수 | `n=A+1`을 A로 기록, F 유지, 아직 실행 0건 | 같은 `accepted`, 추가 배정 0건 | `accepted(step)`. 접속만 끊어져도 유지한다. |
| 대기 → 취소 예정. 소비 전 자리 박탈·교체 | A 유지, 기존 순번에 취소 표시, 실행 금지 | 이전 연결은 `hosting.stale` | 허가된 본인은 마감 전까지 같은 `accepted`. 새 점유자는 `hosting.authority` |
| 대기 → 규칙 거절. 미반영 거절 후 스텝 완료 | 소비한 번호 유지, F에 포함 | 보관한 판정, 재실행 0건 | `final.rejected`와 허용된 사유 또는 `network.actionRejected` |
| 취소 예정 → 취소. 해당 스텝 완료 | 실행 0건, F에 포함 | 옛 연결은 `hosting.stale`, 조회 전용은 `hosting.authority` | 허가된 본인만 `final.cancelled`와 `hosting.cancelled` |
| 대기 → 완료. 실행 성공 후 스텝 완료 | 실행 1회, F에 포함, 번호 재사용 금지 | 보관한 판정, 재실행 0건 | `final.applied`. 이 경우에만 구매 성공 |
| 최종 판정 → 만료. 보관 범위 밖 | A·F 유지, 원문과 결과 제거 | `network.expired`, 재배정 금지 | `expired`. 이전 성공·거절·취소 중 무엇이었는지는 답하지 않는다. |
| 미확정 → 결과 불명. 스텝 실패로 격리 | A·F 동결, 이미 실행했을 수 있다. | 쓰기 중지, `hosting.halted` | 미확정 건은 `unknown`. 이전에 닫힌 스텝의 보관 결과는 그대로 조회한다. |
| 이력 소실 → 결과 불명. 세션을 복구할 근거 없음 | 번호와 결과를 추측하지 않는다. | 이전 주소로 쓰기 불가, 자동 재구매 금지 | 원래 참여자의 확인 절차에서는 `unknown`. 다른 방·사람에게 이력을 노출하지 않는다. |

**검사 순서와 공개 오류**

1. 버전·엄격한 구조·값의 크기와 자료형·안전 정수를 검사한다. 추가 `target`, 사건, 임의 시각·스텝 등은 `schema.invalid`, 미지원 명령 버전은 `hosting.unsupported`다. 비밀이나 세부 오류 경로는 반환하지 않는다.
2. 인증한 연결과 요청 범위를 대조한다. 타인 이력·자격 없는 호출은 `hosting.authority`, 본인의 지난 소유 기간·세대·서버 세션·접속 번호는 `hosting.stale`이다. 중간 상태로 재진입하면 `hosting.busy`다. 격리된 방은 모든 제출에 `hosting.halted`를 답하고 허가된 조회만 처리한다. 이 단계에서 실패하면 이력의 존재나 만료 여부도 알려 주지 않는다.
3. 직렬화된 방에서 이력과 원문을 먼저 확인한다. 보관된 번호에 구조상 유효한 다른 원문은 제출·조회 모두 `network.conflict`다. 같은 1번의 값을 2에서 4로 바꿔도 충돌이다. 인자 검사부터 하는 [v1](../../../packages/engine/src/network/server.ts#L135)은 이때 `network.argument`를 유지한다. 전송 중이던 옛 접속의 쓰기는 2에서 끝난다. 새 epoch로 원문을 고쳐 과거 번호를 제출하면 충돌한다.
4. 조회는 여기서 끝난다. **접수 기록을 만들거나 시간을 진행하지 않는다.** 새 제출만 다음 연속 번호(`network.order`), 행동 권한(`network.authority`), 인자(`network.argument`), 방의 입력 가능 상태와 용량(`hosting.busy`, `hosting.capacity`)을 검사한다. 이력 확인은 용량보다 앞서므로 포화 중에도 동일 Q를 찾는다. 번호 한계에서 순환시키지 않는다.
5. 호스트가 다음 스텝과 전체 수신 순번을 정한다. **불변 원문·배정 기록, 수신함 한 자리, A 증가를 함께 반영하는 순간**이 접수다. 한 항목이라도 반영할 수 없으면 세 항목을 모두 원래대로 유지한다. 응답 전송 실패는 이미 이뤄진 접수를 바꾸지 않는다. 클라이언트 번호 배정이나 수신만으로는 소비되지 않는다.

**재접속과 교체.** 응답이 없으면 원문을 보존한다. 현재 연결에서 동일 Q를 재전송하거나 조회한다. 재접속 시 이전 쓰기를 먼저 막고 새 epoch로 원래 Q를 조회한다. `notAccepted`는 조회 시점의 사실이다. 원래 연결에 늦은 요청이 남을 수 있으므로 다른 원문을 임의로 대신 보내지 않는다. 이전 쓰기가 차단되고 미접수가 확인된 다음 번호만 현재 주소로 새로 제출할 수 있다. 늦게 도착한 접수 응답으로 최종 판정을 덮어쓰지 않는다.

자리 교체는 옛 쓰기·관전과 그 공개 캐시를 즉시 폐기한다. 이 설계에서는 호스트가 같은 사람임을 따로 확인해 발급한 **자기 이력 조회 전용** 자격으로만 이전 참여 ID의 결과를 찾게 한다. 옛 연결, 자리 이름이나 peer만으로 조회할 수 없다. 이력 조회 권한까지 철회되면 본인도 거절한다. 인증이 안 되거나 통신이 끊긴 사실만으로 `notAccepted`를 만들지 않는다. 실행 자체가 사라져 원래 주소에 확인할 수 없다면 클라이언트는 결과를 불명으로 유지한다. 새 방의 빈 이력으로 재시도하지 않는다.

<a id="window"></a>

### 보관 범위

- 완료 보관 수를 `W`로 두고 `L=max(1, F−W+1)`로 계산한다. `1..L−1`은 만료, `L..F`는 성공·거절·취소를 합친 마지막 W건 이내, `F+1..A`는 아직 닫히지 않은 건이다. 만료 뒤에는 원문 비교도 할 수 없다. 반복 조회로 순서나 보관 기한을 늘리지 않는다.
- 진행 가능한 방에서는 미확정 건 전부를 유지한다. [월드 용량](../../../packages/engine/src/worlds/instance.ts#L142) C를 기존 게시와 취소 예정 건까지 함께 센다. 한 참여자의 미확정 한도는 `min(C, W)`로 제안한다. 한 번에 닫힌 같은 참여자의 앞선 결과가 그 스텝 안에서 바로 밀려나는 일을 막는다. 재전송과 조회는 용량을 더 쓰지 않는다.
- 64는 [v1의 보관 수](../../../packages/engine/src/network/server.ts#L28)를 따른 예시다. 이 한도는 참여자별이다. 종료한 참여자의 조회 자격과 이력을 함께 해제할 때 그 ID를 다시 쓰지 않는다. 이력을 잃은 경우와 F가 증명하는 만료를 구분한다. 전체 서비스의 메모리 한도나 영속성을 보장하지 않는다.

<a id="step"></a>

## 5. 수신함에서 스텝이 닫힐 때까지

1. **입력을 한 번 마감한다.** 기존 [수신함](../../../packages/engine/src/worlds/instance.ts#L178)에 호스트의 일반 `post`와 승인된 명령을 접수 순서로 섞는다. 명령 항목은 불변 접수 기록을 가리킨다. 이력에서 별도 대기열을 만들어 다시 게시하지 않는다. 호스트가 각 스텝 직전에 대상 순번을 고정한다. `step(count)`도 한 스텝씩 마감·판정·확정한다. 호출 도중에는 접수·자리 변경·조회가 끼어들 수 없다.
2. **입력 직전의 상태를 쓴다.** 해당 차례에 참여 ID와 자리 배정, [grant·인자 범위](../../../packages/engine/src/network/actions.ts#L71)를 다시 확인한다. 접속 번호가 바뀌거나 연결이 끊겨도 같은 참여자의 권한이 유지되면 실행한다. 자리나 쓰기 권한을 잃었으면 그 순번에서 실행을 건너뛰고 취소 후보를 남긴다. 마감 후 확정한 명령은 이후 교체로 되돌리지 않는다.
3. **한 번만 실행한다.** [도메인의 connect와 act](../../../packages/engine/src/domains/execution.ts#L107)에 현재 월드의 읽기와 `trySend`를 연결한다. 기존 기본값·인자 검사, 당시 위치에 따른 충돌 대상 선택, 같은 시각의 선행 입력을 적용한다. 클라이언트가 만든 `purchaseItem`이나 대상을 직접 게시하지 않는다. 미반영 규칙 거절은 다음 입력으로 넘어간다. [공개 변환](../../../packages/engine/src/network/actions.ts#L92)으로 `supply.insufficient`는 보이고 `internal.inventory`는 `network.actionRejected`로 가린다.
4. **성공한 스텝만 공개한다.** 판정 후보와 해당 스텝의 모든 출력을 발생 순서대로 보류한다. [현재의 즉시 전달](../../../packages/engine/src/worlds/instance.ts#L66)보다 앞에서 가로막아야 한다. 일반 게시와 예약 사건의 출력도 포함한다. 마지막 구독자만 감싸면 [실패한 발신자의 전달](../../../packages/engine/src/worlds/routes.ts#L106)을 막지 못한다. 게임·배치 진행과 [시계 반영](../../../packages/engine/src/worlds/instance.ts#L208)이 모두 성공하면 완료 지점, 최종 판정, F와 출력 순서를 함께 고정한다. 그 뒤에만 응답·관전·호스트 출력 전달을 허용한다.
5. **실패 지점을 구분한다.** 반영 여부가 불확실한 오류, 게임·배치·시계 실패는 방을 격리한다. 해당 스텝의 판정 후보와 보류 출력 모두 폐기한다. 이미 변한 내부 상태나 소비한 입력을 복원했다고 가정하지 않는다. 격리된 실행의 다음 스텝과 자동 재시도는 금지한다. 같은 호출에서 먼저 닫힌 스텝의 결과와 [마지막 관전본](../../../tests/world-hosting.test.ts#L462)은 유지한다. 미확정 번호에 성공·거절·취소를 지어내지 않는다. 확정 후 출력 수신자가 던진 예외는 진단으로 남기며 게임과 출력을 재실행하지 않는다. [관전 표본 수집 실패](../../../packages/engine/src/worlds/capture.ts#L95)는 `hosting.unavailable`로 처리하고 판정을 바꾸지 않는다.

정상 종료는 새 접수를 막고 미실행 건을 취소 표시한 뒤 소유자가 마지막 입력 스텝을 명시적으로 닫아 취소를 확정한다. 종료나 조회 자체는 시간을 진행시키지 않는다. 마지막 스텝을 닫지 못하고 세션이 소실되면 미확정 결과는 불명이다. 기존 [게임 저장본만으로 잃는 이력](h1-observations.ko.md#restore)을 고려해 명령이 대기 중인 방의 기존 형식 저장·분기·재생은 거절한다. 실시간 마감은 H2, 복구와 외부 지급 재시도는 H3, 실제 전송은 H4 범위다.

<a id="replay"></a>

## 부록 · v1에서 응답을 잃은 두 경우와 잘못된 접수 표시

저장소 루트에서 Node.js 24로 실행한다. 매번 독립된 상점을 열고 원문은 클라이언트 대기 목록 밖에 보관한다. `before`는 요청 미전달, `after`는 서버가 실행한 뒤 답을 버린 경우다. `pending`은 서버가 만든 변경 없는 패킷의 처리 번호만 인위적으로 바꾼 대조군이다. 정상 서버가 이런 패킷을 보냈다는 뜻은 아니다.

```sh
node --import tsx --input-type=module <<'JS'
import { counter, cash } from './tests/network-counter.ts'
import { compileNetwork, replica, replySchema } from './packages/engine/src/network/index.ts'
for (const cut of ['before', 'after', 'pending']) {
  let count = 0
  const host = compileNetwork(counter()).server('store', {seed: 71, onEmit: () => count++})
  const a = replica('Ada')
  a.accept(host.join('Ada').value)
  const q = a.act('buy', 2).value
  if (cut === 'after') host.exchange('Ada', q)
  if (cut === 'pending') {
    // Deliberately mislabel an unchanged v1 packet, without executing q.
    const f = host.frame('Ada', a.cursor).value
    const applied = a.accept({...f, processed: 1})
    const candidate = {version: 1, kind: 'accepted', sequence: 1, step: 1}
    console.log('pending', replySchema.safeParse(candidate).success, applied.value.applied,
      a.pending().length, a.read(cash), a.act('buy', 2).value.sequence)
  } else {
    const waiting = a.pending().length
    a.accept(host.join('Ada').value)
    const check = host.exchange('Ada', a.confirm(q))
    console.log(cut, waiting, a.pending().length, a.epoch, a.processed,
      check.ok ? check.value.receipt.tick : check.error.code,
      host.exchange('Ada', q).error.code, host.read(cash), count)
  }
  host.dispose()
}
JS
```

실제 출력은 다음과 같다.

```text
before 1 0 2 0 network.unprocessed network.epoch 20 0
after 1 0 2 1 0 network.epoch 12 1
pending false true 0 20 2
```

앞 두 줄은 재접속 전·후 대기 수, 새 epoch, 처리 번호, 확인 오류 또는 영수증 tick, 옛 쓰기의 오류, 잔액, 출력 수 순서다. 두 경우 모두 재접속 직후 대기 목록은 비었다. 원문으로 조회해야 실제 실행 여부를 확인할 수 있었다. 마지막 줄은 접수 응답의 v1 스키마 통과 여부, 변조 패킷 적용 여부, 남은 대기 수, 잔액, 다음 요청 번호다.
