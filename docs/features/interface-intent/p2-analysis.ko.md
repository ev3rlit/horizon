# P2 01 Ultra · HUD와 도구가 보는 회복과 구매

[단계별 완료 조건](development.ko.md#p2-표현과-도구) · [첫 회차 인계](progress.ko.md#p2-인계) · [재현 방법](#재현-방법) · [다음 결정](prompt.ko.md#p2-02-max)

**구매는 한 번 확정됐지만 세 경로에서 같은 주문을 열 수 없다.** 상점의 Ada 관측은 즉시 보유량 2를 보여 준다. 20ms의 전체 복제본에는 아직 0이 보인다. CLI에서 상점 선언으로 다시 열면 구매 전 재고 8부터 시작하고, 로컬 MCP는 이 상점을 실행할 입력으로 받지 않는다. 이때 매체를 바꿔 `buy`를 다시 보내면 두 번째 주문이 될 수 있다.

2026-12-26에 `feat/interface-intent`의 `4966aa6f`를 기준으로 조사했다. 아래 네 항목은 **01 분석 통과**다. P2 제품 시험은 아직 통과로 판정할 수 없다.

| 시험 | 현재 확인한 동작 | 최초 차이와 남은 항목 |
| --- | --- | --- |
| [P2-A](#구매-한-건을-세-경로에서-열기) | 같은 위임의 재실행과 원래 봉투의 재전달로 생긴 추가 주문은 0건이다. Ada의 포트와 CLI 목록에 모두 `buy`와 1~3이 있다. | CLI가 실제 관측을 읽는 단계에서 거절하고 MCP는 실행을 열지 못한다. 같은 확정본의 단위·판정·근거 대조와 매체 간 주문 인계가 남았다. |
| [P2-B](#사용자를-바꾼-뒤-남는-정보) | Bo의 새 관측은 재고만 담는다. 늦은 Ada 프레임과 Bo 구매는 거부됐다. 읽기 전용 MCP의 쓰기 세션은 0개다. | 호출자가 보관한 이전 표본과 오류의 관측값은 남는다. 세 경로에서 과거 값·기본값·이력·요약·추적을 다시 열어도 노출이 없는지 확인해야 한다. |
| [P2-C](#입력을-바꾸고-사건을-다시-받기) | 같은 입력 ID로 물약 한 병을 썼다. 별도 알림 실험에서는 총 3회 전달에서 고유 사건 두 건을 구별했다. | Enter만으로는 새 입력 ID가 생기지 않는다. 같은 실행에서 입력·언어·접근성 변경과 알림 재전달을 함께 검증할 연결이 없다. |
| [P2-D](#공개-정보만으로-행동-찾기) | 별도 에이전트가 관측과 CLI로 두 행동을 찾고 권한 거절·자원 부족·미확정을 구별했다. | 관측과 결과 파일을 먼저 제공했다. 공개 도구로 해당 실행을 찾아 원요청의 결과까지 스스로 확인할 수 있어야 한다. |

## 구매 한 건을 세 경로에서 열기

[화면의 승인 버튼](../../../examples/interface-intent/shop.ts#L354)은 Ada가 도우미에게 상품 두 개를 한 번에 최대 8코인으로 사도록 위임하는 입력이다. `helper`가 `R1`을 실행한다. [실제 화면 실행과 구독을 붙인 실행](../../../scripts/interface-intent/p2-hud.mjs#L89)은 따로 열었다. 두 실행에서 구매 직후의 관측과 20·50ms 복제본이 각각 같았다. 아래 관측 열은 `viewer.client.observe()`의 값이다. 현행 화면은 이 표를 그리지 않는다.

| 게임 시각 | Ada 관측의 재고 / 잔액 / 보유량 | 확정 번호와 수량 조건 | Network v1에서 보이는 보유량과 표본 시각 |
| --- | --- | --- | --- |
| 확정 직후 | 6 / 12 / 2 | 1, 참 | 직접 구매 대조군의 첫 패킷에서 0, 0ms |
| 20ms | 6 / 12 / 2 | 1, 참 | 0, 0ms. 잔액은 이미 12 |
| 50ms | 6 / 12 / 2 | 1, 참 | 2, 50ms |

[상점의 관측 연결](../../../examples/interface-intent/shop.ts#L69)은 복제본으로 허용 필드를 고른 뒤 서버에서 값을 읽는다. [필드별 발행 주기](../../../examples/interface-intent/shop-network.ts#L66)와 [표본 선택](../../../packages/engine/src/network/server.ts#L94)에 따라 보유량은 20Hz로 갱신된다. 전체 패킷의 시각과 개별 값의 시각은 다르다. `condition=true`는 `items >= 2`다. [기한·주문 수·비용을 합친 판정](../../../examples/interface-intent/shop.ts#L28)은 호스트의 별도 기록에 있다.

### 경로별로 어디까지 이어지는가

- **HUD와 관측 포트.** [관측 결과](../../../packages/engine/src/interface/ports.ts#L59)는 실행·세대·주체·권한 판본·시계·확정 번호·값·허용 행동·조건을 묶는다. Ada에게 목표 `stockUp`·버전 1과 `buy`의 범위·효과가 보인다. 선언에 있는 `item`·`coin` 단위, 수량 기준식, `R1`과 비용 판정은 이 결과에 없다. [호스트 보고서](../../../examples/interface-intent/shop.ts#L251)에는 위임 장부와 영수증까지 포함된다. 이를 통째로 넘기면 권한 경계를 넘는다.
- **CLI.** [실제 Ada 관측](../../../scripts/interface-intent/p2-cli.mjs#L71)을 `get actions --stdin`에 주면 `schema.invalid`다. `inspect network --peer Ada`에 상점 선언을 주면 [새 호스트를 열고 닫아](../../../packages/cli/src/network.ts#L331) 재고 8·잔액 20·보유 0을 반환한다. [viewer.frame()](../../../examples/interface-intent/shop.ts#L132)은 패킷을 내부에 보관한 적용 함수만 준다. 따라서 [CLI 패킷 대조](../../../scripts/interface-intent/p2-cli.mjs#L94)는 같은 선언으로 `openCounter().order(2)`를 실행했다. 위임 주문과 동일한 실행이라고 볼 수 없다.
- **로컬 MCP.** [루트 stdio 서버](../../../scripts/runtime-mcp.mjs#L104)는 런타임 프로젝트를 실행한다. 두 Interface 선언과 상점 Network 선언은 모두 `run`에서 `schema.invalid`로 거부됐다. [아래 대조군](#로컬-mcp의-세션-경계)으로 정상 세션에서도 주체와 주문을 인계할 수 없는 지점을 확인했다.

**재조회와 추가 구매.** [승인과 실행](../../../examples/interface-intent/shop.ts#L192)에서 같은 도우미·요청을 다시 실행하고 [원래 쓰기](../../../examples/interface-intent/shop.ts#L302)를 재전달해도 장부 요청은 1건이고 지급 출력은 `[2]`다. 별도 관측 포트에서 Ada로 돌아와 `client.buy('R1', 2)`를 호출하면 출력이 `[2,2]`가 된다. [직접 입력 중복 검사](../../../packages/engine/src/interface/ports.ts#L255)는 열린 포트 안의 주체와 입력 ID에 적용된다. [네트워크 재전달 검사](../../../packages/engine/src/network/server.ts#L155)는 원래 연결의 순번과 본문을 대조한다. 같은 문자열로 새 행동을 호출해도 위임 요청을 이어받지 않는다. CLI의 독립 재생에서도 `repeat=2`인 동일 봉투는 전달 2회, 처리 1건이었다.

### 저장한 방에서는 원래 결과를 찾을 수 있다

[같은 상점 선언을 저장한 별도 방](../../../scripts/interface-intent/p2-cli.mjs#L133)에서 `run room market`으로 Ada가 2개를 사고 세 번의 응답을 잃었다. 결과는 `unconfirmed`지만 방에는 영수증 1건과 미전달 출력 1건이 남았다. 별도 프로세스에서 [`confirm room`](../../../packages/cli/src/room-delivery.ts#L100)에 `--peer Ada --sequence 1 --read-only`를 주거나 원본 요청을 주면 같은 성공 영수증을 읽었다. Bo가 원본을 제시하면 `network.authority`로 거부됐다.

[저장 방 조회](../../../packages/cli/src/rooms.ts#L66)에서 Ada의 값은 6 / 12 / 2, Bo의 값은 재고 6이다. 확인과 조회 전후 저장 파일은 바이트까지 같았고 지급 출력은 한 건이다. 이 방의 순번 1과 예제 `R1`의 관계를 찾아주는 기능은 없다. 또한 [`get outbox`](../../../packages/cli/src/rooms.ts#L136)는 `--read-only`에서도 호스트의 `supplied`를 읽었다. CLI의 쓰기 제한만으로 상대별 비공개 정보까지 차단할 수 없다.

## 사용자를 바꾼 뒤 남는 정보

[상점 전환 실험](../../../scripts/interface-intent/p2-hud.mjs#L89)에서 Ada 표본과 적용 전 프레임을 확보하고 `authenticate('Bo')`로 바꿨다. 이 함수는 예제 호스트가 지정한 주체를 전환한다. 실제 로그인과 신원 확인은 실험 범위 밖이다.

| 위치 | 검사와 관측 | 전환 뒤에도 남는 것 |
| --- | --- | --- |
| [포트](../../../packages/engine/src/interface/ports.ts#L149)와 [구독](../../../packages/engine/src/interface/ports.ts#L273) | 실행·세대를 확인한다. 읽기 전후 시점과 공개 범위를 비교하고 구독자마다 다시 관측한다. `revision` 0→1에서 Bo는 `{stock:6}`, 행동 없음, `condition=null`이며 목표와 버전도 없다. | 호출자가 모은 배열의 주체는 Ada·Ada·Bo다. 이전 원소에서 잔액 12를 읽을 수 있다. Bo에게 보낸 새 응답에서 읽힌 값은 아니다. |
| [화면 연결](../../../examples/interface-intent/shop.ts#L102) | 이전 판본의 프레임 적용과 Bo의 구매가 모두 `false`였다. | [화면 읽기 실패 실험](representation.ko.md)에서는 기존 막대와 문구가 유지된다. 권한 변경 시 화면도 지워지는지는 이 실험으로 확인할 수 없다. |
| [지연 오류](../../../scripts/interface-intent/p2-hud.mjs#L138) | 별도 실행에서 재고를 비우고 응답을 잃었다. 호스트 판정은 `pending`이었다. Bo로 바꾼 뒤 원주문을 확인하면 helper는 `rejected`, 호스트의 공개 영수증 코드는 `network.actionRejected`다. | Bo는 재고 0만 봤고 확인 뒤 추가 통지는 0건이었다. 임의의 옛 오류를 새 화면·CLI·MCP의 이력에 주입해 볼 공통 수신 경로는 없다. |
| [CLI 패킷](../../../packages/cli/src/action-discovery.ts#L62) | 늦은 Ada 패킷과 `--peer Bo`는 `network.recipient`다. Bo 패킷의 목록은 `[]`, `describe action buy`는 `domain.command`다. | 상대를 생략하면 입력에 적힌 Ada로 해석해 `buy`가 다시 보인다. 호출마다 복제본을 새로 만들므로 이전 호출의 주체를 기억하지 않는다. |
| [CLI 실패 보고](../../../packages/cli/src/network.ts#L277) | Bo의 거절 결과 전체에서 잔액·보유량·구매명·내부 사유가 검출되지 않았다. | Ada의 자원 부족 응답에는 `observed.values`의 잔액 8이 남는다. 오류 코드만 가려도 이전 응답 전체를 Bo에게 다시 보여 주면 잔액이 드러난다. |

단가와 내부 재고 사유는 서버에 남는다. 수신자가 이미 복사한 값, 셸 출력, 호스트의 기록과 Bo에게 새로 전달한 응답은 수명이 다르다. 세 경로가 같은 이력이나 추적을 관리하는 구현이 없어 전환 후 **모든 출력에서 노출 0건**은 미검증이다.

### 로컬 MCP의 세션 경계

[재현 스크립트](../../../scripts/interface-intent/p2-mcp.mjs)는 두 개의 새 프로세스에 같은 JSON-RPC 입력을 보냈다. `initialize`, `notifications/initialized`, `tools/list` 뒤에 `tools/call`을 사용했다. 프로토콜은 `2025-11-25`다. [렌더링 MCP](../../../packages/rendering/tools/render.ts#L203)의 `everlight.render_*`는 별도 도구다.

| 입력 | 일반 모드 | `--read-only` |
| --- | --- | --- |
| 도구 목록과 [정상 방](../../../examples/multi-world-runtime/room.runtime.json) 검증 | 13개, `validate` 성공 | `get_schema`·`validate`·`compile`·`analyze`·`explain`·`diff` 6개, `validate` 성공 |
| `run({project})`에 `scoutSpec`·`shopInterface`·`shopDocument`를 각각 전달 | 세 번 모두 `kind`에서 `schema.invalid` | 세 번 모두 미등록 도구 `-32602` |
| 정상 방 실행 후 `observe({subject})`에 Ada와 Bo를 각각 전달 | 두 번 모두 `unrecognized_keys`. 인자 없는 `observe`는 현재 방 전체를 조회 | 정상 방의 `run`과 `observe` 모두 `-32602` |
| 아직 보내지 않은 Ada의 Network v1 `buy(2)`를 `execute({operation})`에 전달 | `operation.op`에서 `schema.invalid` | `-32602` |
| [정상 방 요청](../../../examples/multi-world-runtime/room.requests.json)과 종료 | `execute`·`apply` 후 B가 일시 정지 0단계에서 실행 중 10단계로 바뀐다. 판본 0→1, `query`와 `observe` 일치. 실행 전·종료 후 관측은 `runtime.session` | `execute`·`apply`·`query`·`observe`·`close` 모두 `-32602` |

[등록 검사](../../../scripts/runtime-mcp.mjs#L20)와 [세션 관리](../../../scripts/runtime-mcp.mjs#L104)에서 읽기 전용 프로세스는 `run_tests` 및 활성 세션 도구를 등록하지 않는다. [호출 분기](../../../scripts/runtime-mcp.mjs#L166)가 미등록 요청을 실행 전에 막는다. 이 조건에서 열린 쓰기 세션은 0개다. 일반 모드의 `readOnlyHint`와 프로세스의 `--read-only`는 범위가 다르다. 일반 모드의 결과는 구조화 데이터와 텍스트 두 곳에 실린다. 실험의 요약 출력으로 두 곳의 주체별 공개 정책을 검증할 수는 없다.

## 입력을 바꾸고 사건을 다시 받기

[정찰병](../../../examples/interface-intent/scout.ts#L54)은 Ada와 판본 1로 고정된다. Bo 전환은 상점에서만 재현했다. [회복 실험](../../../scripts/interface-intent/p2-hud.mjs#L7)에서 체력을 799에서 `change(1)`로 800으로 바꿨다. 최대 체력은 1,000이다. 두 문구 모두 `80%`지만 막대는 0.799→0.8, [원래 조건](../../../examples/interface-intent/scout-domain.ts#L21)은 미달→달성이다.

- **입력.** 관측에는 `potion`과 `spell`이 있고 [HUD](../../../examples/interface-intent/scout.ts#L222)에 버튼은 물약 하나다. 포커스 후 `key('Enter')`는 처리됐으나 입력과 영수증은 0건이었다. `drink`가 입력 ID를 채운다. `H1`을 패드·버튼·구조화 호출 순으로 넣은 반환값은 `true/false/false`였다. 뒤이은 Enter도 영수증을 늘리지 않았다. 새 키 입력과 같은 입력의 중복 전달을 구별할 연결이 빠져 있다.
- **표시 설정.** `en-US`·24px·밝은 테마를 지정해도 ‘물약’이 유지되고 명시적인 레이블을 주면 ‘Drink’가 된다. 전후 관측은 같고 영수증 1건, `consumed`·`healed` 각 1건이다. [Impact 회귀](../../../tests/context-impact.test.ts#L117)도 언어 변경 전후 명령과 출력을 대조한다.
- **알림.** [R2](representation.ko.md#r2--똑같은-경고-두-건과-같은-경고의-재전달을-구분한다)에서 첫 수신 응답만 실패시켰다. 같은 시각·내용으로 `Alerts.1.0 → Alerts.1.0 → Alerts.2.0`이 왔다. 수신자의 Map이 발행 키로 두 건을 보존했고 경로는 `tone`과 `flash` 각각 두 개였다. [동작 줄이기 설정](../../../packages/game-ui/src/presentation.ts#L41)은 섬광을 생략할 수 있다. 정찰병과 알림은 별도 실행이다. 설정 변경 중 알림 재발행, 실장치 재생, 보조기기 전달과 재접속 뒤 중복 제거는 미검증이다.

## 공개 정보만으로 행동 찾기

### 등록과 실행 권한

| 질문 | 실제 출력 | 검사 위치와 한계 |
| --- | --- | --- |
| 어떤 API가 있는가 | `get api --module interface`에 `compileInterface`·`judgeGoal` 등 함수 5개와 `InterfaceSession` 메서드 6개 | [API 목록](../../../packages/cli/src/api.ts#L42)은 작성·호출 방법을 설명한다. 활성 세션이나 현재 플레이어의 행동을 열지 않는다. |
| 어떤 기능을 합성할 수 있는가 | `get capabilities` 기본 구성 8개. `traveller`·`crosswind` 등 | [제작 기능 검색](../../../packages/cli/src/discovery.ts#L45)은 선택한 기능·플러그인 구성에 따른다. 실행 중 구매 가능 여부와 독립적이다. |
| 입력에 어떤 명령이 있는가 | 정찰병 도메인 원본의 `get actions`에는 `potion`·`spell`과 사건명·대상·기본값 1이 있다. `--peer Ada`를 같이 주면 `input.conflict`, 실제 포트 관측만 주면 `schema.invalid` | [입력별 분기](../../../packages/cli/src/action-discovery.ts#L34)는 도메인과 자체 세션에 전체 명령을 반환한다. 상대별 공개 목록으로 쓰면 기본값과 내부 이름이 섞인다. |
| 이 상대에게 무엇이 공개됐는가 | Network v1에서 Ada에게 `buy`와 정수 1~3, Bo에게 빈 목록. 단가·기본값·거부 규칙은 없다. | 네트워크 선언 또는 저장된 방에서 `get actions`를 호출할 때는 `--peer`가 필요하다. 패킷은 [수신자를 검사](../../../packages/engine/src/network/client.ts#L41)한다. 로컬 `--peer`는 조회 대상을 고른다. 연결의 신원은 호스트가 보증해야 한다. |
| CLI 프로세스가 변경을 저장할 수 있는가 | [독립 도메인 세션](../../../scripts/interface-intent/p2-cli.mjs#L33)에서 읽기 전용 `run action potion`은 `permission.denied`다. 같은 판본에서 일반 호출은 HP 799→829, 물약 2→1, 출력 두 건이다. 원래 Ada 관측은 바뀌지 않았다. | [호스트 권한](../../../packages/cli/src/service.ts#L17)은 읽기 전용에서도 파일 읽기·실행·미리보기를 허용한다. [세션 변경](../../../packages/cli/src/sessions.ts#L486)에는 `control`이 필요하다. |
| 공개된 행동이 지금 성공하는가 | [물약이 0인 사례](../../../scripts/interface-intent/p2-hud.mjs#L159)에서도 두 행동이 보인다. 사용은 `false`, 호스트 오류는 `empty`다. 단가 21·잔액 20에서 `client.buy`는 `true`여도 재고·잔액·보유량 변화와 지급은 0이다. | [viewer의 반환값](../../../examples/interface-intent/shop.ts#L109)은 직접 요청을 보낸 사실까지만 알려 준다. [복제본](../../../packages/engine/src/network/client.ts#L108)과 [서버](../../../packages/engine/src/network/server.ts#L164)가 행동·인자를 검사한 뒤 [도메인](../../../examples/interface-intent/shop-network.ts#L39)이 잔액·재고를 검사한다. [오류 공개](../../../packages/engine/src/network/actions.ts#L92)는 허용 목록에 따른다. |

### 도구 사용 기록

별도 대화의 에이전트에게 물약으로 회복하고 상품 두 개를 사려면 어떤 행동과 인자가 필요한지, 네 결과에서 다음에 무엇을 할지 물었다. 소스·내부 API·호스트 보고서·정답은 주지 않았다. 공개 표본 위치와 허용한 조회 명령은 미리 알려 줬다. 독립된 사례를 각각 읽게 했고 새 주문을 내지 않도록 했다. 접근 제한은 시험 지시로 적용했다. 별도 운영체제 계정으로 격리하지는 않았다.

| 순서 | 실제 도구 입력 | 확인한 결과 |
| --- | --- | --- |
| 1 | `cat view.json` | Ada의 HP 799/1,000, 물약 2, `potion` 인자 1과 소비·회복 효과를 찾았다. 회복량, 조건의 기준과 실행 성공 여부는 유보했다. |
| 2·3 | `get actions --stdin --peer Ada` 및 Bo, 각각 해당 패킷 | Ada에게 `buy`, Bo에게 `[]`를 확인했다. |
| 4 | `describe action buy --stdin --peer Ada` | 정수 1~3에서 2를 후보로 골랐다. 인자의 의미·단위, 상품명과 가격은 알 수 없다고 답했다. |
| 5 | `cat case1.json case2.json case3.json case4.json` | 아래와 같이 구분했다. 네 결과는 서로 다른 실행에서 얻었다. |

| 표본 | 시험자가 만든 입력 | 공개된 근거와 에이전트의 해석 |
| --- | --- | --- |
| 1 | Bo의 `buy(2)` | `network.authority`, 처리 0건. 권한부터 확인한다. |
| 2 | Ada의 `buy(3)` → 동기화 → `buy(3)` | 앞선 한 건은 처리됐다. 다음 건은 `supply.insufficient`, `committed=false`다. 부족한 자원의 종류를 단정하지 않고 전체 주문의 재전송을 피했다. |
| 3 | Ada의 `buy(2)`, 응답 세 번 유실 | `network.unavailable`과 `unconfirmed.sequence=1`이 남았다. 처리 0이라는 복제본 값으로 실패를 선언하지 않고 원요청 확인을 택했다. |
| 4 | 서버에서 재고를 비운 뒤 별도 직접 구매 | 공개 영수증 중 `result`만 제공했다. `network.actionRejected`와 `committed=false`로 거절을 확인했다. 주체와 비공개 원인은 추측하지 않았다. |

세 CLI 실패 표본에는 `error`와 `observed`만 담았다. 정찰병 표본은 공개 포트에서, 네 번째 결과는 Network v1에서 직접 받았다. **파일을 읽고 구분한 결과**다. 에이전트가 실행 중인 정찰병을 CLI나 MCP로 찾아서 관측하거나 직접 구매·확인한 기록은 없다. 같은 사용자로 인증한 세 경로에서 이를 재현하는 일은 P2에 남는다.

## 재현 방법

macOS 26.2 arm64, Node.js 24.18.0, TypeScript 7.0.2, tsx 4.23.15에서 워크트리 루트를 사용했다. [HUD](../../../scripts/interface-intent/p2-hud.mjs)·[CLI](../../../scripts/interface-intent/p2-cli.mjs)·[로컬 MCP](../../../scripts/interface-intent/p2-mcp.mjs)의 표준 출력은 **시험자용**이다. CLI는 임시 프로젝트에 도메인 세션과 방을 만들고 종료할 때 정리한다. 외부 계정·결제·전송은 사용하지 않는다.

```sh
npm run build
npm --prefix packages/cli run build
node --import tsx scripts/interface-intent/p2-hud.mjs
node --import tsx scripts/interface-intent/p2-mcp.mjs
samples=$(mktemp -d)/cases
node --import tsx scripts/interface-intent/p2-cli.mjs "$samples"
```

마지막 인자를 생략하면 표본을 따로 쓰지 않는다. 아래는 에이전트가 사용한 다섯 호출을 같은 순서로 옮긴 것이다. 경로를 변수로 바꿨다. 한 시험자가 서로 다른 주체의 결과를 대조한 기록이다. 이 폴더는 사용자별로 격리되어 있지 않다.

```sh
cli=artifacts/cli/dist/everlight.mjs
cat "$samples/view.json"
node "$cli" get actions --stdin --peer Ada --json < "$samples/Ada.json"
node "$cli" get actions --stdin --peer Bo --json < "$samples/Bo.json"
node "$cli" describe action buy --stdin --peer Ada --json < "$samples/Ada.json"
cat "$samples/case1.json" "$samples/case2.json" "$samples/case3.json" "$samples/case4.json"
```

일곱 표본의 JSON을 에이전트가 사용한 값과 대조했다. 처음에는 Ada의 20ms 패킷에서 `cursor`가 4와 3으로 달랐다. 확정 직후 프레임을 받고 20ms에 복제본을 동기화한 뒤 프레임을 받는 순서로 맞추자 모두 일치했다. 같은 확정 번호에서도 조회로 패킷 순번이 변할 수 있다.

설정과 재전달은 [표현 실험](representation.ko.md)의 R1·R2를, 상대별 공개와 방 기록은 [권한 실험](authority.ko.md)의 A1·A2를 함께 대조한다. 각 문서의 `js` 블록을 순서대로 별도 프로세스의 `node --import tsx --input-type=module` 표준 입력에 넣는다. [검증 기록과 미실행 범위](progress.ko.md#p2-01-분석-결과)에 회귀 명령을 남겼다.

## 다음 결정

[P2 02 Max](prompt.ko.md#p2-02-max)에서 매체마다 계산하는 방식과 한 번 만든 공개 결과를 공유하는 방식을 같은 입력으로 비교한다. 다음 세 가지가 선택을 가르는 사례다.

1. 구매 후 20ms에 새 매체가 지연된 보유량만 봤을 때 원래 요청, 수량 조건, 비용 제약을 어디까지 확인할 수 있는가.
2. Ada→Bo 전환 뒤 옛 표본과 오류가 도착했을 때 화면·기본값·이력·요약·추적과 MCP의 두 응답 형식을 누가 무효화하는가.
3. Enter로 새 입력을 만들 때, 매체가 같은 입력을 다시 보낼 때, 수신자가 첫 알림을 재전달받을 때 각각 무엇으로 구별하는가.
