# H0-02 Max · 실행 중인 상점을 읽는 계약

[H0 완료 시험](development.ko.md#h0) · [H0-01 분석](h0-analysis.ko.md) · [진행 기록](progress.ko.md) · [H0-03 구현 프롬프트](prompt.ko.md#h0-03-ultra)

**2026-12-26 · H0-03 구현을 위한 설계안.** 한 방에서 게임을 진행하는 주체는 하나다. 새 상점은 방이 한 번 열고, 이미 열린 상점은 원래 세션에서 지정한 월드만 빌린다. 소유자가 성공적으로 마친 시점의 필드 값을 한 묶음으로 고정한다. Ada와 Bo는 그 묶음에서 각자 허용된 값만 받는다. 관전자가 늘어도 게임과 시계는 늘지 않는다.

여기서 제안한 선언 형태, 함수 역할, 오류 이름은 아직 공개 API나 사용자 확정 결정에 포함되지 않는다. [실제 관측](#comparison)과 [구현 후 기대값](#acceptance)을 구분한다. H0은 프로세스 안의 읽기까지 다룬다. 구매는 대조군 또는 기존 소유자만 실행한다.

<a id="comparison"></a>

## 1. 같은 상점을 두 방식으로 관전하면

[상점](../../../tests/network-counter.ts#L32)을 시드 71, 수동 120 Hz로 연다. 아래 순서는 재고·잔액·보유 수량이다. 단가 4인 물건을 2개 사면 `(8, 20, 0) → (6, 12, 2)`다. 두 가지 방법에 같은 구매를 적용했다.

| 시점 | A · 게임 저장본으로 별도 Network 서버 열기 | B · 원래 월드에서 완료 직후 숫자 세 개 고정하기 |
| --- | --- | --- |
| 구매 전 | 복사본 a와 원본 모두 `(8, 20, 0)` | 원본 `(8, 20, 0)` |
| 원본의 첫 구매 완료 | **최초 차이**. a는 여전히 `(8, 20, 0)`이다. 다시 복사한 b는 `(6, 12, 2)`이고 Ada에게 `buy`도 준다. | 첫 묶음은 `(6, 12, 2)`다. |
| a에서 별도로 1개 구매 | 성공한다. a는 `(7, 16, 1)`, 원본은 `(6, 12, 2)`다. | 숫자 묶음에서는 명령을 실행할 수 없다. |
| 원본의 두 번째 2개 구매 완료 | b는 여전히 `(6, 12, 2)`다. | 현재 값은 `(4, 4, 4)`다. 보관한 첫 묶음은 그대로다. |

[재현 명령과 원출력](#replay)은 독립된 실험 객체만 쓴다. B에서는 소유자가 동기 호출을 마친 직후 숫자 세 개를 복사했다. 동시 접근, 공개 필터, 실패 처리까지 구현한 실험은 아니다. A에서 별도 구매가 성공한 것은 새 서버가 가진 정상적인 권한이다.

- **계획 공유.** [Network 계획](../../../packages/engine/src/network/index.ts#L31)과 [월드 정의](../../../packages/engine/src/worlds/definition.ts#L111)는 게임 규칙과 필드 해석을 재사용할 수 있다. 같은 선언·이름·시드가 같은 실행 객체를 보장하지 않는다. 방마다 상태, 난수, 시계, 입력함과 출력이 따로 있다.
- **A의 비용과 용도.** 기존 서버의 공개 처리를 그대로 쓸 수 있다. [새 생성과 복원](../../../packages/engine/src/network/server.ts#L49) 중 `server`는 시각 0을 다시 처리하고, `resume`은 그 실행을 생략해도 별도 게임과 새 접속 이력을 만든다. 매번 최신 저장본을 골라 복사하고 쓰기·시간을 차단해도 원본의 완료 시점과 상대별 커서를 따로 관리해야 한다. 복원 검산이나 독립 재생에 적합하다.
- **B를 선택한다.** 모든 관전자가 한 실행의 완료 결과를 읽는다. 별도 게임, 저장 가능성, 동기화 순서에 의존하지 않는다. 대신 실행 측에 성공 시점을 포착하는 연결이 필요하다. 확정 시 등록된 필드 수만큼 한 번 복사하고 연결별로 공개 표본과 전송 기준을 보관한다. 실제 읽기 비용과 구독 잔량은 [H0-04](prompt.ko.md#h0-04-persistent)에서 측정한다.

<a id="declaration"></a>

## 2. 무엇을 선언하고 언제 거절하는가

[방 선언 제안](proposal.ko.md#3-선언을-어떻게-합성할-것인가)에 맞춘 최소 합성 예다. `shop`은 방 **유형**, `Store`는 월드 정의, `store-v1`은 신뢰하는 호스트가 등록한 `counter()`의 Network 선언을 가리킨다. `supply.preview`는 그 안에서 단가의 `localOnly`를 요구하는 계약이다. 실제 방 ID, 세션, 인스턴스와 인증 주체는 실행할 때 배정한다.

```json
{
  "version": 1,
  "rooms": [
    {
      "id": "shop",
      "world": "Store",
      "owner": "worldRuntime",
      "driver": { "kind": "manual", "source": "manual" },
      "publish": { "replication": "store-v1", "after": "step" },
      "recovery": "volatile"
    }
  ]
}
```

1. **합성한다.** 각 조각은 같은 버전과 `rooms` 형식을 쓰고 `id`로 부분 선언을 묶는다. 예컨대 `base`는 `world, owner`, `time`은 `driver`, `view`는 `publish, recovery`를 맡는다. 원본 파일 또는 조각 ID와 그 안의 경로를 보존한다. `(base + time) + view`와 `view + (time + base)`가 같은 입력을 만든다. `+`는 조각을 함께 모으는 표기다. 중간 결과도 조각이며 필수값 검사는 마지막 연결에서 한다.
2. **충돌을 찾는다.** 각 방 유형의 단일 항목은 한 번만 지정한다. 동일한 소유자나 시계를 두 번 적어도 거절한다. 정책은 명명한 정의 하나를 참조한다. 필드 목록이나 권한을 암묵적으로 합치지 않는다. 버전·자료형·미지 항목·중복 이름·누락·미해결 참조를 검사한다. 원본 경로는 합친 배열의 순번에 의존하지 않는다. 진단은 방 유형, 항목, 오류 코드, 원본 경로 순으로 정렬한다. 경로 쌍도 정렬하고 원래 게임 규칙의 실행 순서는 보존한다.
3. **계획을 연결한다.** [월드의 게임과 시계](../../../packages/engine/src/worlds/definition.ts#L13), [Network의 게임·필드·행동](../../../packages/engine/src/network/link.ts#L11)을 기존 스키마로 검증한다. 동일한 원본 참조에서 파생했는지 확인하고, 분리된 데이터는 기본값을 적용한 게임 선언 전체를 [구조 비교](../../../packages/engine/src/declarations.ts#L143)한다. 동작에 영향을 주는 컴파일 옵션의 일치도 확인한다. 확인할 수 없으면 거절한다. 같은 `Counter.cash`를 가진 단가 5의 게임은 탈락한다. 필드 신호·자료형·권한·공개 대상과 [계약 제약](../../../packages/engine/src/network/contracts.ts#L53)을 유지한다. `buy`의 기존 연결은 검사하되 관전 명령 집합은 비운다.
4. **실제 대상과 대조한다.** 호스트가 선택한 방, 세션의 실제 인스턴스, 게임, 정책 버전, 적용된 시계와 요청 기능을 다시 검사한다. 인스턴스에서 덮어쓴 시계도 포함한다. `driver`는 기존 진행 주체와 시간 출처에 대한 조건이다. 빌린 월드에 드라이버를 설치하지 않는다. 호스트가 승인한 공개 정책만 선택할 수 있다. 연결자가 보낸 이름이나 공개 범위로 바꿀 수 없다.
5. **검사 결과를 돌려준다.** 운영자는 방 유형·정의·소유 경로·시계 출처와 주기·공개 정책과 필드별 대상·허용 동작·요청 기능별 지원 여부와 사유를 볼 수 있다. 실행 없이 확인 가능한 값과 연결 시 확인할 값을 구분한다. 거절 시에도 어느 조건이 맞지 않았는지 남긴다. 이 보고서는 관전자에게 전송하지 않는다.

### H0 지원표

| 항목 | H0에서 허용할 값 | 경계와 처리 |
| --- | --- | --- |
| 게임 열기 | 단일 월드의 새 선언 세션 또는 `runtime.host(session)`의 기존 live 인스턴스 | 둘 중 하나만 선택한다. 이미 실행 중인 세션을 다시 여는 대체 경로는 없다. |
| 진행 | 새 방은 고정 주기 수동 시계, 기존 방은 원래 소유자의 고정 주기 진행을 관찰 | 기존 자동 시계는 해당 런타임의 같은 출처를 한 번만 진행한다. H0에서 실시간 마감·새 스케줄러를 열지 않는다. |
| 읽기 | 루트 게임에서 연결한 숫자 필드, 성공한 시작과 스텝, 인증된 관전 연결의 전체·차이 표본 | 별도 `readSample`이 필요한 신호, 장면이나 임의 상태에서의 매핑을 증명할 수 없는 필드는 연결 전에 거절한다. |
| 명령·효과 | 관전자의 쓰기, 시간·관리, 결과 확인, 외부 효과는 모두 0개 | v1의 기존 구매와 원래 세션의 `post`·`step`은 유지한다. 시간 지정 명령은 H1 이후에 연다. |
| 저장·복원 | `volatile` | 지원하지 않는 저장·복원·지급 보장을 요구하면 거절한다. 관전용 전체 패킷에 게임 저장본은 필요 없다. |
| 다른 실행 경로 | 기존 Network v1 서버·저장형 Room·Execution은 대조군으로 유지 | H0에서 이 세 경로를 새 방의 소유자로 등록하지 않는다. Execution은 [불변 확정본](../../../packages/engine/src/worlds/execution.ts#L18)에 대한 공개 필드 매핑과 [진행 배타성](h0-analysis.ko.md#e)을 H2에서 검증한다. |

<a id="lifetime"></a>

## 3. 누가 열고 누가 닫는가

호스트의 동작을 `open`, `attach`, `watch`, `close`로 표기한다. `open`과 `attach`의 결과는 방 관리용이다. 신뢰하는 호스트가 인증 결과를 공개 대상에 매핑한 뒤 `watch`가 **관전 전용 연결**을 발급한다. 관전자는 자기 연결의 `poll(after?)`과 `close()`만 사용한다. 게임의 원래 조작 경로는 계속 소유자에게만 있다.

| 전이 | 새 방이 소유한 세션 | 실행 중인 세션을 빌린 방 |
| --- | --- | --- |
| 검사 → 예약 | 실제 방 ID와 단일 진행 경로를 예약한다. 시작 전 중복이면 생성 0회다. | [원래 런타임](../../../packages/engine/src/declaration/index.ts#L42)에서 대상 하나를 찾아 [실제 핸들](../../../packages/engine/src/worlds/runtime.ts#L57)과 세대를 검사한다. 기존 소유자와 시계를 그대로 둔다. |
| 예약 → 공개 가능 | [세션 시작](../../../packages/engine/src/declaration/state.ts#L95)을 1회 호출한다. 시각 0 규칙과 배치가 모두 끝나면 초기값을 잡는다. `start`를 다시 호출하지 않는다. | 소유자가 유휴 상태일 때 `running` 또는 `paused`인 live 월드의 현재 완료값을 잡는다. 생성·시작·재개·입력 소비 모두 추가 0회다. |
| 관전 연결 0 ↔ N | 방의 수명은 유지한다. 연결마다 독립된 접속 번호와 전송 기준을 둔다. | 같은 방에 읽기 연결만 추가한다. 다른 월드·기존 구독·플레이어 접속은 그대로 둔다. |
| 관전자 종료 | 해당 구독, 발송 대기열, 기준 표본과 클라이언트 캐시만 지운다. | 동일하다. 마지막 관전자가 떠나도 원래 소유자는 계속 진행한다. |
| 방 종료 | 새 읽기를 막고 연결·내부 읽기 등록을 해제한 뒤 소유한 세션만 [닫는다](../../../packages/engine/src/declaration/state.ts#L120). | 호스팅 측 등록과 캐시만 해제한다. `stop`, `dispose`, `runtime.close`, 시계 변경 권한이 없다. |
| 종료 반복·부분 실패 | 닫기는 멱등이다. 실패 시 이번에 만든 자원과 예약만 회수한다. 시작 중 실패한 세션의 정리는 `runtime.run`에 맡긴다. | 실패 시 기존 세션이 보유한 자원과 먼저 성공한 방의 등록을 건드리지 않는다. |

**중복 검사 범위.** 방 유형과 실행 계획은 여러 경기에서 쓸 수 있다. 호스팅이 관리하는 배정표에는 실제 방 ID와 소유 기간을 기록한다. 같은 방을 다른 소유자로 재개설할 수 없다. 서로 다른 계획·방 ID·어댑터로 접근해도 같은 런타임의 같은 인스턴스·세대에는 방 연결 하나만 허용한다. 추가 관전자는 그 방의 `watch`를 사용한다. 실제 참조로 같은 대상을 판별하며 이름과 세대 번호가 우연히 같은 독립 런타임은 다른 경기로 열 수 있다.

**시간 공급자.** 수동 진행 권한은 인스턴스에, 여러 월드에 한꺼번에 시간을 주는 [자동 진행](../../../packages/engine/src/worlds/runtime.ts#L453) 권한은 런타임과 출처의 쌍에 묶는다. 같은 출처를 쓰는 두 방은 기존 공급자 하나를 참조한다. 방마다 `advance`를 호출하지 않는다. 외부 세션에 대한 쓰기 또는 진행 권한을 요구하면 기존 소유자와 충돌한다. 서로 다른 연결 호출에서도 검사와 예약 사이에 사용자 코드를 실행하지 않는다. 이 보장은 H0 연결 경계에 적용된다. 이미 원본 런타임을 보유한 신뢰 주체의 직접 호출을 차단하는 기능은 없다.

**교체와 만료.** [초기화나 교체가 성공](../../../packages/engine/src/worlds/runtime.ts#L168)하면 기존 세대의 등록·확정본·대기 패킷·연결을 폐기한다. 준비 단계에서 실패하면 기존 세대를 유지한다. `reset` 직후 `ready`에서는 읽기를 열지 않는다. 원래 소유자가 시작을 마친 뒤 새 세대를 명시적으로 다시 연결해 전체 상태로 시작한다. 중지·해제·외부 세션 종료 또는 [적용 시계](../../../packages/engine/src/worlds/runtime.ts#L195)가 계약에서 벗어난 경우에도 이전 연결의 발송을 막는다. 만료된 연결의 뒤늦은 종료가 새 등록을 지우지 않도록 등록을 해제할 때도 소유 기간과 세대를 대조한다.

<a id="point"></a>

## 4. 어느 순간의 값을 읽는가

내부 확정본 키는 `(roomId, ownerTerm, worldId, generation, steps, positionUs)`다. H0에서는 완료한 스텝 수 `steps`가 같은 세대의 확정본 번호다. 시작 완료는 0이고, 이미 7스텝을 마친 월드에 붙으면 7부터 읽는다. `positionUs`는 [시계가 확정한 위치](../../../packages/engine/src/worlds/clock.ts#L92)다. 누적 예산 `elapsed`, 선언 변경 `revision`, 저장 버전, 접속 번호와 전송 `cursor`는 서로 다른 값이다. 같은 시각에도 쓰기가 일어나는 v1에는 이 번호 규칙을 그대로 적용하지 않는다.

1. **포착한다.** [시작](../../../packages/engine/src/worlds/runtime.ts#L409)이나 [각 스텝](../../../packages/engine/src/worlds/instance.ts#L173)에서 입력 소비, 게임과 배치 진행, 시계 반영이 해당 단계에 맞게 모두 성공한 뒤 다음 변경 전에 포착한다. 빌릴 때의 첫 포착도 유휴 확인과 값 복사를 하나의 동기 구간에서 끝낸다. `post`, 출력 통지, 일시 정지, 폴링은 확정본을 만들지 않는다.
2. **완성하고 바꾼다.** 연결 시 검증한 공개 후보 필드의 숫자와 시점만 복사한다. `localOnly`는 제외한다. 중간에 외부 콜백이나 비동기 대기를 넣지 않는다. 복사가 끝난 불변 묶음으로 최신 참조를 한 번에 교체한다. 값 추출에 실패하면 부분 결과를 버리고 관전 경로에서 오류를 반환한다. 게임 성공을 실패로 바꾸거나 이전 값을 새 번호에 붙이지 않는다.
3. **여러 스텝을 처리한다.** `step(h, n)`과 `advance` 모두 각 월드의 성공한 스텝마다 최신 묶음을 교체한다. 외부 폴링은 런타임이 [변경과 라우팅](../../../packages/engine/src/worlds/runtime.ts#L40)을 마친 뒤 가능하다. 콜백에서 재진입하면 `hosting.busy`다. 중간 판을 모두 전달할 의무는 없다. 다른 월드의 실패로 성공한 월드의 공개를 취소하지 않는다.
4. **실패를 격리한다.** 두 번째 스텝이 실패하면 첫 번째 성공본과 `halted` 상태만 기존 연결에 제공한다. 첫 스텝이 실패하면 시각 0의 성공본을 유지한다. 시작 실패나 이미 실패한 월드에 대한 신규 연결은 거절한다. 실패한 게임을 다시 읽거나 자동으로 되돌리지 않는다. [실험 D](h0-analysis.ko.md#d)의 점수 1은 공개 대상에 들어가지 않는다.
5. **한 판을 사용한다.** 폴링은 최신 참조를 한 번 잡고 그 묶음에서만 필터링·인코딩한다. 도중에 같은 세대의 다음 판이 확정돼도 현재 응답은 잡은 판으로 끝낸다. 역할·소유 기간·세대가 바뀌었다면 발송 전에 버린다. 늦게 끝난 읽기가 새 기준을 덮지 못하게 연결별로 직렬화한다. 이전 묶음은 사용 중인 읽기가 끝나는 즉시 놓는다.

[출력 통지](../../../packages/engine/src/worlds/runtime.ts#L387)와 [단일 필드 읽기](../../../packages/engine/src/worlds/runtime.ts#L341)를 이어 붙이면 실패 전의 값이나 [두 판이 섞인 값](h0-analysis.ko.md#c)을 읽을 수 있다. 필요한 추가 연결은 **성공 직후 지정 필드의 값을 고정하는 엔진 내부 처리** 하나다. 상점과 점수판에 같은 처리를 쓰고, 공개 정책과 전송은 바깥에서 합성한다. [헌법 15.1절](../../../rules/constitution/README.md#151-새로운-기능의-도입-절차)에 따라 게임 DSL에 새 기본 연산을 추가하지 않는다. 5.1절의 기준은 다음처럼 적용한다.

| 기준 | 설계 검토 |
| --- | --- |
| 원자성·독립성 | 완료한 판의 값만 포착한다. 구매, 접속자, 전송이나 Python을 몰라도 된다. |
| 합성 가능성·직교성 | 방 조각을 다시 합칠 수 있다. 같은 확정본에 서로 다른 공개 정책을 적용해도 소유권은 그대로다. |
| 비중복성 | 기존 게임 규칙·시계·필드 연결·공개 계산을 재사용한다. 성공 전과 후를 구별하는 지점만 보완한다. |
| 예측 가능성·분석 가능성 | 읽을 필드와 시점은 선언에서 열거된다. 관전의 변경 범위는 해당 연결의 전달 상태로 한정된다. |

<a id="public"></a>

## 5. 관전 연결의 값과 오류

[기존 공개 처리](../../../packages/engine/src/network/server.ts#L81)에서 공개 대상 판정·표본 선택·양자화·차이 계산을 분리한다. v1은 기존 서버의 읽기 함수와 플레이어 권한을 계속 쓴다. 관전에는 고정한 값과 읽기 전용 권한을 넣는다. 같은 Ada로 [다시 접속](../../../packages/engine/src/network/server.ts#L122)해서 관전하지 않는다. 그 방식은 [기존 Ada의 접속 번호를 바꾼다](h0-analysis.ko.md#c).

### 응답과 기준

- `watch`로 얻은 연결에서 첫 `poll()`을 호출하면 전체 상태를 받는다. 성공 값은 `{ point, state, packet }`이다. `point`에는 해당 방에서 발급한 공개 식별자와 소유 기간·세대·완료 스텝·논리 시각을 값으로 담는다. `state`는 `live` 또는 `halted`다. 내부 `WorldHandle`, 세션 객체, 원본 필드 맵, 전체 검사 결과, 출력·실패 원인은 포함하지 않는다.
- `packet`은 [v1 패킷 스키마](../../../packages/engine/src/network/schema.ts#L154)를 그대로 만족한다. `version=1`, 관전용 `session`, `epoch`, 허용된 `peer`, `tick=positionUs`, 양의 `cursor`, `processed=0`을 쓴다. `snapshot`의 각 행은 `field, value, tick, linear, writable=false`다. `actions`는 생략한다. `delta`는 `base`와 바뀐 `field, value, tick`만 보낸다. 외부의 `point, state`를 엄격한 v1 패킷 안에 추가하지 않는다.
- 호스트는 연결마다 고유한 관전용 `session`을 부여하고 갱신 시 `epoch`를 바꾼다. `after`는 이 관전 `session, epoch, cursor`의 묶음이다. 내부 기준은 방·소유 기간·세대·인증된 주체·공개 대상·정책 버전까지 일치해야 한다. 번호만 같은 다른 연결의 기준을 재사용하지 않는다.
- [공개 정책](../../../tests/network-counter.ts#L58)을 먼저 적용한다. `serverOnly`는 쓰기 제한이고 `visibleTo`는 읽기 제한이다. 보이는 필드에만 `hz`·양자화·보간 정책을 적용한다. 새로 채취한 모든 값은 같은 판에서 온다. 주기 때문에 이전 표본을 유지하면 그 값과 원래 표본 시각을 함께 유지한다. 전체 재전송은 캐시를 비우고 현재 판에서 다시 채취한다. 상점 세 필드에는 주기 제한이 없다.

| 요청·사건 | 전송과 캐시의 전이 |
| --- | --- |
| 최초 조회 | 기준 없음 → `snapshot`, `cursor=1`. 다른 관전자의 첫 조회와 독립이다. |
| 현재 연결의 마지막 기준과 정확히 일치 | `delta`, `base=직전 cursor`, `cursor=base+1`. 같은 판을 다시 읽으면 `fields=[]`다. 변화가 없어도 성공한 응답의 커서는 전진한다. |
| 유효한 연결에서 기준 누락·유실·잘못된 번호·다른 연결의 기준 제시 | 옛 표본을 버리고 현재 권한의 `snapshot`을 보낸다. 같은 접속의 커서는 직전 발송 번호에서 1 증가한다. 요청한 번호로 건너뛰지 않는다. |
| 역할·정책·인증 주체 변경, 재접속 | 옛 권한을 먼저 만료시키고 대기 패킷과 기준을 비운다. 새 접속으로 `snapshot` 1부터 받는다. 권한이 사라지면 새 접속도 열지 않는다. |
| 소유 기간·세대 교체, 종료, 이전 접속에서의 호출 | 낡은 연결을 거절한다. 새 방이나 새 접속의 전체 상태를 이전 연결로 돌려주지 않는다. |
| 발송 직전 권한 변경, 생성·검증 실패 | 미완성 응답과 임시 기준을 버린다. 발송 가능한 패킷과 그 연결의 기준만 함께 확정한다. 유실되면 다음 조회에서 전체 전송으로 회복한다. |

클라이언트도 현재 연결과 접속 번호를 먼저 대조한다. 역할 변경·재접속·세대 교체 시 즉시 옛 화면과 표본·보간·행동·예측을 지우고 빈 복제본에서 시작한다. 지연 도착한 이전 패킷을 폐기한다. [기존 복제본](../../../packages/engine/src/network/client.ts#L41)의 전체 교체와 기준 검사를 재사용하되 플레이어의 미처리 예측을 관전으로 옮기지 않는다. 이미 전달된 값을 회수할 수는 없다. 권한 변경 이후의 발송과 현재 화면을 검사한다.

### 거절 계약

[기존 Result와 EngineIssue](../../../packages/engine/src/result.ts#L17) 형식을 쓴다. 아래는 H0 경계에 제안하는 코드다. 선언·연결 담당자에게는 단계, 원본 `path`, 충돌 상대의 `cause.path`와 필요한 기능을 제공한다. 기존 `network.*`와 `world.*` 진단은 내부 원인으로 보존한다. 관전자에게는 허용된 코드만 전달하고 내부 경로·원인·비공개 값은 제거한다.

| 코드 | 조건과 기대 효과 |
| --- | --- |
| `hosting.invalid` · `hosting.conflict` | 잘못된 형식·누락·참조 또는 중복 정의다. 두 선언이 충돌하면 양쪽 경로를 기록한다. |
| `hosting.owner` · `hosting.driver` | 동일 상태의 중복 소유나 진행 경로, 시계 출처 불일치다. 기존 등록과 진행 위치는 유지한다. |
| `hosting.game` · `hosting.field` | 원본 규칙·정의 불일치 또는 잘못된 신호·자료형·공개 권한이다. 공개 대상을 추정하지 않는다. |
| `hosting.unsupported` | 필수 기능을 증명하지 못했다. 예를 들어 저장을 요구하면 요청 경로와 해당 소유 경로의 지원 범위를 보고한다. |
| `hosting.busy` · `hosting.unavailable` | 변경 중 재진입은 재시도할 수 있다. 유효한 최초 확정본이 없거나 값 추출에 실패하면 패킷을 만들지 않는다. |
| `hosting.stale` · `hosting.closed` | 만료된 접속·세대 또는 닫힌 연결에 대한 읽기다. 중복 `close`는 성공한다. |
| `hosting.authority` | 역할 사칭, 구매·필드 쓰기·결과 확인·관리·시간 요청은 입력함에 닿기 전에 거절한다. 권한을 가진 메서드는 관전 객체에 없고, 위조한 요청도 호스트에서 검사한다. |

동일 항목의 중복 소유·시계는 각각 `hosting.owner`와 `hosting.driver`를 우선한다. 그 밖의 선언 충돌은 `hosting.conflict`다. 잘못된 기준을 가진 유효한 읽기는 전체 재전송으로 처리한다. 만료된 접속과 쓰기 시도에는 이 복구 규칙을 적용하지 않는다.

<a id="acceptance"></a>

## 6. H0-A~D의 고정 기대값

**네 시험 모두 신규 경로는 미실행이다.** [공통 검증](development.ko.md#checks)에 따라 시드 71과 주입한 시간을 사용한다. 기대값은 아래 열거와 직접 실행으로 산출한다. 서버의 공개 함수를 정답 생성에 쓰지 않는다. 실패 시 최초 차이가 난 입력까지와 방·소유 기간·세대·완료 스텝·시각·접속 번호·커서를 남긴다.

### H0-A · 수명과 무변경

| 입력 | 기대값 |
| --- | --- |
| 새 방과 빌린 방 각각에 0명, Ada 1명, Ada·Bo·별도 Ada 연결 3명 | 경기당 게임 생성 1회, 시각 0 처리 1회. 빌리는 동작 자체는 각각 0회다. [Gate 대조군](h0-analysis.ko.md#b)으로 `starts=1`, `ready` 1건도 센다. |
| 소유자가 구매 2개를 게시한 뒤 같은 판을 10회 조회 | 재고 8·잔액 20·수량 0, 대기 입력 1건과 순서, 시계·스텝·난수 위치·출력 불변. 다음 1스텝에만 한 번 소비, 대기 0건, `supplied(2)` 1건이다. 난수를 쓰는 대조 게임에서는 다음 추첨값까지 관전 0명과 일치한다. |
| 전원 해제 → 방 두 번 종료 | 관전 구독·대기열·기준 잔량 0개. 소유한 세션 종료 1회, 빌린 세션 종료 0회다. 빌린 원본의 다음 게시와 진행이 성공하고 기존 수신자에게만 출력이 간다. |
| 성공한 `reset`과 새 시작, 실패한 교체를 각각 주입 | 성공 시 이전 읽기는 `hosting.stale`, 새 세대 첫 응답은 전체 상태다. 교체 준비 실패 시 기존 연결과 다음 커서가 유효하다. |

### H0-B · 보이는 값과 기준 폐기

[상점 규칙](../../../tests/network-counter.ts#L32)과 [공개 선언](../../../tests/network-counter.ts#L58)에서 직접 열거한다. 표의 필드 이름에는 모두 `Counter.`가 붙는다. 단가·행동·쓰기 권한 노출은 양쪽 모두 0건이다.

| 독립된 입력 순서 | Ada | Bo |
| --- | --- | --- |
| 첫 조회, `steps=0` | `snapshot 1`, `stock=8, cash=20, items=0` | `snapshot 1`, `stock=8`만 |
| 원래 소유자의 2개 구매 완료, 직전 기준 사용 | `delta 2`, `base=1`, `stock=6, cash=12, items=2` | `delta 2`, `base=1`, `stock=6`만 |
| 같은 완료본에 각자 기준 2 사용 | `delta 3`, 변경 0개 | `delta 3`, 변경 0개 |
| 같은 접속에서 번호 999 제시 | `snapshot 4`, 세 필드 현재 값 | `snapshot 4`, 재고 6만 |

각각 별도로 패킷 유실, 다른 관전자의 같은 번호, 재접속, 정책 교체, Ada → Bo → Ada를 시험한다. 축소 직후 잔액·수량 조회는 둘 다 값이 없어야 한다. 대기하던 Ada 패킷을 뒤늦게 적용해도 복원되지 않는다. 다시 허용되면 새로운 전체 상태에서만 두 값이 돌아온다. 같은 Ada 이름으로 관전자를 추가해도 플레이어의 접속 번호·영수증·미처리 입력은 변하지 않는다.

### H0-C · 실행 전 거절

| 조합 | 기대값 |
| --- | --- |
| `base, time, view`의 순서와 결합 위치 변경 | 같은 계획·지원표·필드 범위. 같은 유형의 다른 독립 경기는 허용한다. |
| 두 owner, 두 driver, 수동·자동 동시 지정, 서로 다른 계획을 통한 같은 월드 재등록 | `hosting.owner` 또는 `hosting.driver`. 원래 등록에 영향 0건. 공유 런타임의 두 방에 한 출처로 100 ms를 주면 120 Hz 각각 12스텝이다. |
| `Counter.cash`의 이름은 같고 단가가 5인 다른 게임, 없는 필드, 잘못된 필드 자료형, 비공개 필드 재노출 | 게임 불일치는 `hosting.game`, 필드와 권한 불일치는 `hosting.field`다. |
| 필수 저장, 연결할 수 없는 표본, 미지원 실행 경로 | `hosting.unsupported`와 부족한 기능의 경로. 무시하거나 임의로 `volatile`로 전환하지 않는다. |

모든 충돌 쌍은 역순으로도 실행해 같은 오류 코드와 양쪽 원본 경로를 확인한다. 예를 들어 `base.rooms[0].owner`와 `second.rooms[0].owner`가 모두 남는다. 거절한 요청이 만든 게임·시작·스텝·입력 소비·구독·남은 예약은 각각 0개다. 기존 월드는 거절 전의 위치를 유지한다. 정상 선언으로 다시 열 수 있어야 한다.

### H0-D · 한 판의 읽기와 권한

1. [의도적으로 읽기를 분할](h0-analysis.ko.md#c)해 잔액과 수량 사이에 구매를 넣는다. 시각이 모두 0이어도 `(20, 2)`를 검출해야 대조군이 유효하다. 새 경로에서는 필드 인코딩 사이에 다음 판을 준비해도 첫 응답은 `(20, 0)`, 다음 판은 `(12, 2)`다. 반대 조합 `(12, 0)`까지 혼합 0건이어야 한다.
2. [10 Hz 실패 사례](h0-analysis.ko.md#d)에서 10 ms 출력 중 폴링은 `hosting.busy`, 20 ms 실패 후 마지막 성공은 `steps=0, positionUs=0, score=0, halted`다. [둘째 스텝만 실패한 사례](#partial)에서는 `steps=1, positionUs=100000, score=1, halted`여야 한다. 원본에서 사후에 읽힌 점수 2를 보내면 실패다. 성공하지 못한 판의 값과 실패 원인 노출은 0건이다.
3. 연결 객체·응답·오류를 재귀 검사하고 반환값 수정을 시도한다. 원본 세션·핸들·게임 객체·변경 가능한 내부 참조·출력 노출은 0건이다. 위조한 `buy`, `command`, `confirm`, `post`, `step`, 관리 요청을 거절한다. 원본의 시간·난수·상태·입력·출력과 다른 연결의 기준은 모두 그대로다.

### H0-03 인계

방 조각·지원표·중복 검사, Network 공개 계산·관전 기준, 월드의 완료 시점·세션 수명, 실행 예제를 각각 나눈다. **공유 타입·공개 진입점·통합 시험은 한 담당자**가 관리한다. [H0-03](prompt.ko.md#h0-03-ultra)에서 새 방과 빌린 방을 같은 상점으로 실행하고 새 시험 파일을 직접 선택하는 명령을 기록한다. H0-05에서 공개 범위가 일치한 뒤 H1의 명령 연결로 넘어간다.

<a id="replay"></a>

## 부록 · 복사 시점과 다음 구매를 대조한 명령

Node.js 24로 워크트리 루트에서 실행한다. 원본에서 `purchaseItem`은 신뢰하는 소유자가 직접 넣은 사건이다. 복사본의 `buy`는 기존 v1 권한을 거친다. 두 경로의 권한 검사가 동등하다는 가정 없이 값의 독립성만 확인한다. 소유자 내부 숫자 세 개를 그대로 읽는 `read`는 실험용이다.

```sh
node --import tsx --input-type=module <<'JS'
import { counter, stock, cash, items } from './tests/network-counter.ts'
import { runtime, world, random } from './packages/engine/src/public.ts'
import { compileNetwork } from './packages/engine/src/network/index.ts'
const spec = counter(), plan = compileNetwork(spec)
const model = {version:1, definitions:[{id:'Store',game:spec.game,clock:{source:'manual',hz:120}}]}
const s = runtime.run(runtime.from(model, world.instance('shop','Store',random.seed(71))))
const owner = runtime.host(s), h = owner.list()[0]
const ok = r => { if (!r.ok) throw Error(r.error.code); return r.value }
const refs = [stock,cash,items]
const read = () => refs.map(f=>owner.read(h,f))
const copy = id => ok(plan.resume(id, owner.snapshot(h).simulation))
const buy = () => {
  owner.post(h,'purchaseItem',2,owner.entity(h,'Counter'))
  owner.step(h)
}
const hosts = []
try {
  const a = copy('before')
  hosts.push(a)
  const before = read()
  const ada = ok(a.join('Ada'))
  buy()
  const pinned = read()
  console.log('one',before,pinned,refs.map(f=>a.read(f)))
  const b = copy('after')
  hosts.push(b)
  console.log('copy',refs.map(f=>b.read(f)),ok(b.join('Ada')).actions?.map(v=>v.id))
  const receipt = ok(a.exchange('Ada',{kind:'act',version:1,session:ada.session,
    epoch:ada.epoch,sequence:1,id:'buy',value:1}))
  console.log('other write',receipt.result.ok,refs.map(f=>a.read(f)),read())
  buy()
  console.log('two',read(),refs.map(f=>b.read(f)),pinned)
} finally {
  for (const other of hosts) other.dispose()
  runtime.close(s)
}
JS
```

관측한 표준 출력은 다음과 같다. 종료 코드는 0이다.

```text
one [ 8, 20, 0 ] [ 6, 12, 2 ] [ 8, 20, 0 ]
copy [ 6, 12, 2 ] [ 'buy' ]
other write true [ 7, 16, 1 ] [ 6, 12, 2 ]
two [ 4, 4, 4 ] [ 6, 12, 2 ] [ 6, 12, 2 ]
```

<a id="partial"></a>

### 한 호출에서 둘째 스텝만 실패시키기

[실험 D](h0-analysis.ko.md#d)의 10 Hz 게임에서 10 ms에 1점을 얻고, 110 ms에 1점을 더 얻은 뒤 120 ms에 실패하도록 했다. `step(h, 2)`가 끝난 뒤 완료 횟수는 1인데 원본에서 읽은 점수는 이미 2다. 호출이 끝나고 숫자를 읽으면 첫 성공값 1을 잃는다. 이것이 4절에서 각 스텝 직후 값을 고정한 이유다.

```sh
node --import tsx --input-type=module <<'JS'
import {compileWorlds} from './packages/engine/src/worlds/index.ts'
import {game, entity, component, ref, at, seconds, sequence, increment, emit, fail, when} from './packages/engine/src/composition/index.ts'
const gate = game(entity('Gate', component('score',0),
  when(at(seconds(0.01)), increment('score',1)),
  when(at(seconds(0.11)), sequence(increment('score',1), emit('point',1))),
  when(at(seconds(0.12)), fail('gate.jam'))))
const live = compileWorlds({version:1,definitions:[{
  id:'Gate',game:gate,clock:{source:'manual',hz:10}
}]}).create()
try {
  const h = live.instantiate('Gate','A',71)
  const score = () => live.read(h,ref('Gate','score'))
  live.start(h)
  console.log('start',score())
  live.subscribe(h,()=>{
    console.log('during',score(),live.inspect(h).steps)
    try { live.snapshot(h) } catch(e) { console.log('snapshot',e.message) }
  })
  try { live.step(h,2) } catch(e) { console.log('step',e.message) }
  console.log('after',live.inspect(h).status,live.inspect(h).steps,score())
} finally { live.close() }
JS
```

게임 오류를 관찰하고 종료한 셸의 종료 코드는 0이다.

```text
start 0
during 2 1
snapshot world.busy
step definitions.0.game.entities.0.rules.2.effects.0 · gate.jam
after failed 1 2
```
