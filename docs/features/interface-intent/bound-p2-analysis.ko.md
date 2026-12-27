# P2 01 · 같은 주문을 HUD·CLI·로컬 MCP에서 찾을 수 있는가

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[실행 기록](bound-progress.ko.md#p2-01-ultra-표현과-도구-분석) · [재현 코드](p2-verification.ko.md) · [P2-A~D 완료 조건](bound-development.ko.md#p2-표현과-도구) · [다음 단계 P2 02 Max](bound-prompt.ko.md#p2-02-max)

**2026-12-26 · 01 Ultra 분석 완료.** 상점에서 Ada가 승인한 R1 한 건을 도우미가 확인했을 때 잔액은 12코인이었다. 같은 시점에 CLI로 상점 선언을 열면 잔액이 20코인이다. CLI가 새 상점을 만들기 때문이다. 로컬 MCP는 선언 프로젝트를 실행하지만 이미 열린 상점의 R1을 찾는 도구가 없다. 세 매체가 같은 주문을 보았다는 근거는 아직 없다.

| 시험 | 현재 재현한 최초 차이 | 01 분석 | 제품 인수 상태 |
| --- | --- | --- | --- |
| [P2-A](#p2-a-같은-주문과-같은-문자열) | 구매 직후 소유자의 확정본은 1이다. CLI의 새 서버는 처리 0건이고 MCP에는 이 실행을 지정할 입력이 없다. | 통과 | 미실행. 세 경로의 동일 주문 대조 불가 |
| [P2-B](#p2-b-주체-변경과-늦은-응답) | Bo의 새 관측은 재고만 남긴다. 이전에 받은 Ada의 관측 사본과 CLI 오류에는 잔액이 남는다. | 통과 | 미실행. 세 경로의 지연 오류·이력·추적 연결 부재 |
| [P2-C](#p2-c-입력과-알림) | Tab 다음 Enter를 처리해도 회복 명령이 발생하지 않는다. | 통과 | 실패. 키 입력과 버튼의 효과 불일치. 통합 알림 경로 미실행 |
| [P2-D](#p2-d-공개-정보만-사용한-탐색) | 실행 자료 없이 호출한 `get action`은 입력을 요구한다. 결과와 관측을 연결할 요청 참조도 없다. | 통과 | 실패. 보조 자료 없이 두 행동과 요청 상태를 찾지 못함 |

01은 현재 출력과 누락을 재현하는 단계다. 위 인수 상태는 [03 구현에서 확인할 동작](bound-prompt.ko.md#p2-03-ultra)과 구분해 기록했다.

## P2-A 같은 주문과 같은 문자열

[주문 확인과 직접 구매](p2-verification.ko.md#주문-확인과-직접-구매) · [CLI 재현](p2-verification.ko.md#cli의-입력과-권한) · [로컬 MCP 재현](p2-verification.ko.md#로컬-mcp-도구와-세션)

상점은 재고 8개, 잔액 20코인, 보유 0개, 단가 4코인으로 시작한다. 정찰병은 체력 50/100에 마나 1이다. 역할은 예제 호스트가 정한다. 조회 자료의 이름을 맞추는 것만으로 동일한 접속이나 실행을 증명할 수 없다.

| 경로 | 상점 | 정찰병 |
| --- | --- | --- |
| 실제 화면 모델 | [승인 버튼](../../../examples/interface-intent/shop.ts#L368) 한 개에 수량 2, 주문 1회, 최대 8코인을 표시한다. 예제 내부에서 누른 뒤 도우미가 실행한다. 잔액·재고·결과를 그리는 상점 HUD는 없다. | [HUD](../../../examples/interface-intent/scout.ts#L230)에 50%, 체력 막대, 미달, 물약 버튼이 있다. 물약 뒤 80%·달성. 마법 버튼과 요청 이력은 없다. |
| 같은 실행의 구조화 조회 | `Shop`, 세대 4, `Counter`, 시계 `shop`, Ada 정책 0. 확정본 0→1에서 재고/잔액/보유 8/20/0→6/12/2, `stockUp@1` 거짓→참. `buy` 1~3과 효과 두 개를 공개한다. | `battle`, 세대 1, `Scout`, 시계 `battle`. 주체는 Ada, 정책 1로 고정된다. 체력·최대 체력·마나·병 수, `recover@1`, `potion`·`spell` 각 1과 효과가 보인다. Bo 전환은 제공하지 않는다. |
| CLI | `get actions`는 Ada에게 `buy` 정수 1~3, Bo에게 빈 목록을 반환한다. `inspect network`는 새 초기값을 보며 위임 판본·판정·R1은 없다. | 도메인 선언에서는 `potion`·`spell`의 대상, 사건, 기본값 1을 찾는다. 각 명령을 초기 상태에서 따로 모의 실행하면 80·90으로 회복한다. `--peer Ada`를 함께 주면 `input.conflict`다. |
| 로컬 MCP | 일반 모드의 `observe`는 현재 선언 세션만 읽는다. `{subject:'Ada',request:'R1'}`은 `schema.invalid`다. | 두 모드 모두 정찰병 선언이나 관측 사본을 `validate`의 프로젝트로 전달하면 `kind`에서 `schema.invalid`다. 전용 물약 호출도 없다. |

[상점](../../../examples/interface-intent/shop.ts#L15)과 [정찰병](../../../examples/interface-intent/scout.ts#L16)의 선언에는 각각 `item/coin/item`과 `point/bottle` 같은 단위가 있다. [공개 관측 결과](../../../packages/engine/src/interface/ports.ts#L237)는 값, 행동 범위·효과, 목표와 판정 및 시점 정보를 반환한다. 필드의 의미·단위 표와 요청 ID는 동봉하지 않는다. [상점 보고서](../../../examples/interface-intent/shop.ts#L262)는 호스트용이다. 보고서 전체를 화면이나 다른 주체에게 돌려준 실험은 없다.

### 한 건을 재확인한 경우와 새로 소비한 경우

1. UI가 승인한 계획은 의도 `I7` 3판, 계획 `P2` 1판, 단계 `S1`이다. 여기서 `P2`는 예제의 계획 ID다. [실행 주체 검사](../../../examples/interface-intent/shop.ts#L216)는 Ada의 승인과 `helper`의 요청 R1을 구분한다. 소유자는 0ms에 두 개를 확정한다. 복제본의 보유/잔액은 20ms에 0/12, 50ms에 2/12다.
2. [원요청 확인](../../../examples/interface-intent/shop.ts#L242)에서 Bo에게는 결과가 없고 도우미에게는 `applied`가 돌아온다. 원래 Network 요청을 재전송해도 공급은 `[2]`다. 같은 순번에 수량만 바꾸면 `network.conflict`다.
3. **별도 직접 구매 대조군.** 같은 상점에서 Ada→Bo→Ada로 돌아온 뒤 조회자 포트에 `buyResult('R1',2)`를 넣으면 공급 `[2,2]`, 재고 4·잔액 4·보유 4가 된다. 위임 원장에는 여전히 한 건만 남는다. 같은 조회자 포트에서 다시 보내면 미수락이다. [입력 중복 검사](../../../packages/engine/src/interface/ports.ts#L255)는 연결별로 주체와 입력 ID를 기억한다. [위임 포트](../../../examples/interface-intent/shop.ts#L197)와 [직접 구매 포트](../../../examples/interface-intent/shop.ts#L112)는 분리된다. 이 대조군은 새 명령을 발행했을 때의 결과다. 기존 주문을 조회하는 과정에서 자동으로 두 번 결제된 사례는 없다.
4. CLI의 `inspect network --peer Ada --request-id R1`에 같은 상점 선언을 주면 응답의 `requestId`는 R1이지만 [새 서버](../../../packages/cli/src/network.ts#L157)의 이름은 `inspector`이고 `processed=0`이다. 빈 프로젝트에서 `--session Shop`은 세션 이름 형식 검사에서 거절되고, `--room Shop --peer Ada`는 저장한 방 파일을 찾는다. 기존 프로세스의 상점과 연결되지 않는다.

## P2-B 주체 변경과 늦은 응답

| 입력 | 실제 결과 | 권한을 확인하는 위치와 남은 범위 |
| --- | --- | --- |
| Ada로 구독하고 결제한 뒤 Bo로 바꾼다. 저장한 Ada 패킷을 보내고 다시 Ada로 돌아가 재전송한다. | `(주체,정책,확정본)`은 (Ada,0,0) → (Ada,0,1) → (Bo,1,1) → (Ada,2,1). 옛 패킷은 두 번 모두 거절된다. Bo는 재고 6, 행동 없음, 판정 `null`이다. | [공개 필드 및 행동](../../../examples/interface-intent/shop.ts#L91), [재인증과 패킷 검사](../../../examples/interface-intent/shop.ts#L148), [구독자별 재조회](../../../packages/engine/src/interface/ports.ts#L291). 이미 수신자가 저장한 Ada의 두 표본에는 20과 12가 남는다. |
| CLI로 Ada 패킷을 Bo에게 지정하거나 수신자를 생략한다. | Bo를 지정하면 `network.recipient`. 생략하면 패킷에 적힌 Ada의 `buy`가 다시 나온다. Bo 패킷에서는 빈 목록, `describe action buy`는 `domain.command`다. | [입력 선택과 복제본 검증](../../../packages/cli/src/action-discovery.ts#L34). 파일에 적힌 수신자를 사용하는 오프라인 조회다. 네트워크의 실제 주체는 [전송 계층이 따로 제공](../../../packages/engine/src/network/server.ts#L37)한다. |
| 0ms에 3개 구매 후 50ms에 3개를 더 요청한다. 두 요청 사이의 동기화만 바꾼다. | 모두 `supply.insufficient`다. 오류에 붙은 `observed`는 동기화 전 8/20/0, 동기화 후 5/8/3이다. Bo의 새 시도는 `network.authority`이고 재고 8만 전한다. | [오류에 담기는 복제본](../../../packages/cli/src/network.ts#L178)과 [실패 지점](../../../packages/cli/src/network.ts#L290). 옛 오류를 Bo의 현재 값에 그대로 합치는 대조군에서는 잔액 8이 다시 보인다. 이를 실제로 받아 처리하는 공통 UI 통로는 없다. |
| 재고를 소진시킨 후 Ada로 시도하고 Bo로 바꾼다. | `buy`는 계속 보인다. 네트워크 오류는 `network.actionRejected`, 조회자 결과는 `accepted:true, status:rejected, delivery:none`이다. Bo의 현재 재고는 0이다. | [공개할 오류 선언](../../../examples/interface-intent/shop-network.ts#L68), [서버 측 허용·비공개 처리](../../../packages/engine/src/network/actions.ts#L71). 조회자 결과에는 주체·정책 판본·요청 ID가 없다. 지연된 결과만으로 전환 이전의 것인지 확인할 수 없다. |

**확인 범위.** 새 Bo 관측과 거절 응답에서 잔액, 보유량, 단가, 비공개 거절 사유를 보지 못했다. 피어용 행동 설명은 입력 범위만 담고 도메인 기본값을 싣지 않는다. 기존에 복사한 관측·오류·행동 목록과 호스트 원장은 별도로 남는다. 이전 자료의 일괄 정리, 세 매체 공통 이력·요약·추적에서의 비노출은 미검증이다.

### 로컬 MCP의 읽기 전용 검사

`node scripts/runtime-mcp.mjs`와 `--read-only`를 붙인 프로세스에서 각각 `initialize` → `notifications/initialized` → `tools/list` → `tools/call` 25회를 실행했다. 프로토콜은 `2025-11-25`다.

- [공통 도구 6개](../../../scripts/runtime-mcp.mjs#L27)는 `get_schema`, `validate`, `compile`, `analyze`, `explain`, `diff`다. 이름 앞에 `everlight.`가 붙는다. 기존 런타임 프로젝트의 여섯 호출은 성공했다. 반면 상점·정찰병 선언 두 개와 관측 세 개는 모두 프로젝트 검증에서 거절됐다.
- [일반 모드](../../../scripts/runtime-mcp.mjs#L97)는 `run_tests`, `run`, `close`, `apply`, `execute`, `query`, `observe`까지 13개다. 대조 프로젝트의 실행 전과 종료 후 관측은 `runtime.session`, 실행 직후와 변경 후에는 각각 0판·1판을 읽었다. `observe`에 Bo를 지정하면 인자 검사에서 거절됐다. 양쪽 모두 `get_actions`, `buy`, `potion`을 요청하면 JSON-RPC `-32602 Unknown tool`이다.
- 읽기 전용에서는 [세션이 필요한 조회도 등록하지 않는다](../../../scripts/runtime-mcp.mjs#L123). V8 실행 기록에서 [선언 세션을 만드는 run과 Live](../../../packages/engine/src/declaration/state.ts#L95)가 각각 **0회**, 일반 모드의 양성 대조에서는 각각 **1회**였다. 이는 해당 프로세스와 입력에서 측정한 값이다. 주체별 상점 세션이나 외부 인증 연결은 열지 않았다.

## P2-C 입력과 알림

[키·언어·접근성 실험](p2-verification.ko.md#키-입력과-화면-설정) · [알림 실험](p2-verification.ko.md#알림-두-건과-재전달)

정찰병에게 물약 두 병을 줬다. 중복 입력이 재고 부족으로 가려지지 않게 하기 위해서다.

| 순서 | 화면과 입력 | 체력 / 누적 명령 영수증 / 누적 발행 |
| --- | --- | --- |
| 1 | Tab과 Enter가 모두 `true`를 반환했다. 물약 버튼이 포커스를 받았다. | 50 / 0 / 0 |
| 2 | `drink('i1','button')` 성공, 같은 ID의 구조화 호출 거절. Space도 키 처리만 성공했다. | 80 / 1 / 2 |
| 3 | 영문·크기 24 설정만으로는 ‘물약’과 ‘달성’이 그대로였다. 크기 28과 문구를 직접 주입하자 ‘Potion’과 ‘Met’으로 바뀌었다. | 80 / 1 / 2 |
| 4 | 피해 15를 넣자 65%와 원본 미달이 확인됐다. 주입한 ‘Met’은 그대로였다. | 65 / 1 / 2 |
| 5 | 새 입력 ID `i2`로 구조화 호출을 보냈다. | 95 / 2 / 4 |

[키와 버튼](../../../packages/engine/src/ui/index.ts#L199)은 화면이 처리한 입력을 보고한다. [정찰병 어댑터](../../../examples/interface-intent/scout.ts#L230)는 `drink`에서만 입력 ID를 바꾼다. 직접 키를 누르면 첫 시도는 빈 ID, 다음은 사용한 ID로 [호출 검사](../../../packages/engine/src/interface/ports.ts#L255)에서 멈춘다. 버튼·패드·구조화 호출의 중복 방지를 확인한 [기존 시험](../../../tests/interface-bound-isolation-crosscheck.test.ts#L133)에는 새 키 입력이 포함되지 않는다.

[표현 설정](../../../packages/engine/src/ui/presentation.ts#L117)은 지정한 ID의 문구를 덮어쓴다. 고정한 ‘Met’은 상태와 연동하지 않은 실험용 번역이다. 이 예제의 상태 노드에는 `announce`가 없다. [기존 캔버스 알림](../../../packages/game-ui/src/canvas.ts#L234)과 [동작 줄이기](../../../packages/game-ui/src/presentation.ts#L42)는 별도 기능이다. 모의 장치에서 일반·동작 줄이기·해제 직후 섬광 누계는 1→1→1이었다. 실제 브라우저나 화면 읽기 프로그램의 출력은 측정하지 않았다.

**같은 내용의 두 사건.** 별도 발행 실험에서 첫 경고의 수신 응답만 실패시키고, 둘째 경고 뒤 첫 건을 재전달했다. 키는 `Alerts.1.0 → Alerts.2.0 → Alerts.1.0`이었다. 호출은 3회, 키를 보존한 수신자의 고유 사건은 2건, 미전달은 0건이다. 내용이 같은 두 건을 각각 표현하면 소리와 섬광 지시가 각 2개다. [발행기](../../../packages/engine/src/composition/publication.ts#L99)는 재전달 키를 제공한다. [정찰병](../../../examples/interface-intent/scout.ts#L51)은 이름만, [상점](../../../examples/interface-intent/shop-network.ts#L99)은 수량만 기록하므로 두 예제의 출력만으로 이 순서를 복원할 수 없다.

## P2-D 공개 정보만 사용한 탐색

### 도구마다 답하는 질문

| 질문과 경로 | 이 사본의 출력 | 해석할 때의 한계 |
| --- | --- | --- |
| 무엇을 작성할 수 있는가 · [get api](../../../packages/cli/src/api.ts#L42) | `interface`는 함수 5개, 타입 15개, 상수 2개. `InterfaceSession`에는 `observe, invoke, subscribe, refresh, stats, close`가 있다. | 빌드한 엔진 색인이다. `find api buy`와 `find api potion`은 각 0건이다. |
| 어떤 게임 기능이 등록됐는가 · [get capabilities](../../../packages/cli/src/discovery.ts#L203) | 기본 구성 8개. `traveller`, `crosswind`, `meridian`, `polarRelay`, `deformationLab`, `playhead`, `audioMeter`, `verticalBody`다. | 신뢰한 패키지 구성에 따라 바뀐다. 두 행동을 `find capability --query`로 검색한 결과는 빈 목록이다. |
| 이 입력에서 무엇이 보이는가 · [get actions](../../../packages/cli/src/action-discovery.ts#L93) | 입력이 없으면 `input.required`. 도메인은 명령 전체, 네트워크·방·상대별 스냅샷은 허용한 행동을 돌려준다. | `InterfaceSnapshot`을 그대로 주면 `schema.invalid`, 피어도 지정하면 `input.conflict`다. `get interface` 리소스도 없다. |
| 지금 어떤 변경이 허용되는가 | [CLI 권한](../../../packages/cli/src/service.ts#L17)은 읽기 전용에서도 임시 모의 실행과 재생을 허용한다. 세션에 대한 `run action`과 저장된 방에 대한 `run room`은 `permission.denied`다. | 실제 구매에는 [인증한 상대의 허용 범위](../../../packages/engine/src/network/actions.ts#L71), [재고와 비용](../../../examples/interface-intent/shop-network.ts#L52), 위임 시 [승인 호스트](../../../packages/engine/src/interface/approval.ts#L137)의 검사가 각각 적용된다. |

`replay network`로 Ada의 2개 구매를 두 번 전달한 뒤 순번 1을 확인하고 50ms에 동기화했다. 전달 2회, 처리 1건, 재고/잔액/보유 6/12/2였다. 별도 서버의 재생에서 얻은 값이다. Bo에게 같은 행동을 허용하지 않았다. 실제 R1을 보관한 호스트의 주문 수는 이 실험 전후 모두 1건이었다.

### 소스 없는 탐색 기록

별도 참가 에이전트에 공개 CLI의 도움말·조회·검색만 허용했다. 처음에는 파일을 주지 않고 물약 사용, 두 개 구매, 요청 결과 확인 방법을 찾게 했다. 이후 [공개 결과 A~F](p2-verification.ko.md#공개-자료-여섯-개)만 제공했다. 참가자는 구현·생성 코드·내부 API·호스트 보고서를 열지 않았다. 실제 쓰기 권한도 주지 않았다.

- **A**에서 물약과 마법의 인자 1, 병 수 0, 마나 1을 읽었다. 물약 부족은 보이지만 이미 명령이 거절됐다고 추정하지 않았다.
- **B·C**에서 Ada의 `buy(2)`가 정수 1~3에 들어가고 Bo에게는 행동이 공개되지 않음을 찾았다. **F**의 `accepted:false`만으로 세부 거절 사유를 특정하지 않았다.
- **D**의 `accepted:true, status:unknown, delivery:unconfirmed`는 확인 대기다. **E**의 보유 2와 판정 참을 확인했지만 D와 E에 대응하는 요청 ID가 없어 어느 요청으로 달성했는지는 알 수 없었다. 이런 상황에서 재구매하지 않았다.

<details>
<summary>실제 공개 CLI 호출과 종료 코드</summary>

`CLI`는 `node artifacts/cli/dist/everlight.mjs`, `DIR`은 공개 자료 폴더다. 중괄호 안의 값은 하나씩 따로 조회했다. 왼쪽은 종료 코드다.

```text
0  CLI --help
0  CLI get operation --help
0  CLI find capability --help
0  CLI get action --help
0  CLI describe action --help
0  CLI find capability --query {intent,potion,receipt,shop} --read-only
1  CLI get action --read-only                                  input.required
0  CLI find guide --query {action,potion,shop,receipt,intent} --read-only
0  CLI find api --query {intent,potion,shop,drink,buy} --read-only
1  CLI describe package everlight-engine/interface --read-only  schema.invalid
0  CLI get api --help
1  CLI find api --query interface --help                       option.unknown
0  CLI find api --help
0  CLI describe api --help
0  CLI get api --module interface --read-only
0  CLI describe api InterfaceSession,InterfaceSnapshot,ActionSpec --module interface --read-only
0  CLI find api {request,pending,receipt,status} --module interface --read-only
0  CLI find api observation --read-only
0  cat DIR/{A,B,C,D,E,F}.json
1  CLI get action --read-only -f DIR/A.json                   schema.invalid
0  CLI get action --read-only -f DIR/B.json --peer Ada         buy
0  CLI get action --read-only -f DIR/C.json --peer Bo          []
1  CLI describe action buy --read-only -f DIR/C.json --peer Bo domain.command
1  CLI get action --read-only -f DIR/E.json                   schema.invalid
1  CLI describe action potion --read-only -f DIR/A.json       schema.invalid
0  CLI describe action buy --read-only -f DIR/B.json --peer Ada
```

가이드 검색으로 찾은 `buy`는 사용 예였다. 공개 관측과 네트워크 표본을 제공한 뒤에야 참가자는 이 사례의 두 행동과 수량을 구분했다. 두 자료 형식에서 같은 도구가 작동하지 않는 차이도 확인했다.

</details>

## P2 02 Max로 인계

[다음 블록](bound-prompt.ko.md#p2-02-max)에서는 매체마다 결과를 계산하는 방식과 같은 공개 결과를 공유하는 방식을 비교한다. 각 대안에 아래 네 입력을 똑같이 적용한다.

1. 동일 문자열 R1을 원요청 확인과 새 직접 구매에 사용한다. 실행·주체·요청·판본을 어떤 근거로 구분하는가?
2. Ada의 패킷과 오류가 Bo 전환 뒤 도착하고 다시 Ada로 돌아온다. 값·행동·오류·이력에 어느 시점의 권한을 적용하는가?
3. 새 키 입력, 같은 입력의 중복 전달, 같은 내용의 다른 사건, 번역·접근성 갱신을 각각 어떻게 구별하는가?
4. 소스 없이 행동과 결과 확인 경로를 찾을 수 있는가? 기존 세 가지 CLI 조회와 시나리오 Intent v1의 의미, 읽기 전용 MCP의 세션 생성 0회를 유지할 수 있는가?

이번 단계는 대안이나 API를 확정하지 않았다. [P2 04의 판정 기준](bound-development.ko.md#persistent-완료와-중단)은 P2 03에서 매체별 조회와 공개 결과 구성 횟수를 잴 수 있을 때 적용한다.
