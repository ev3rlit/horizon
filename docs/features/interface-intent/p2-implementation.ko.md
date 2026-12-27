# P2 03 · 같은 상점에서 주문을 이어 보기

> **통합 전 기록** · 당시의 지시와 측정 결과를 보존한다. 현재 작업 순서는 [통합 계획](development.ko.md)과 [전체 프롬프트](prompt.ko.md)를 따른다.

[설계 결정](p2-design.ko.md) · [기대 출력](bound-p2-contract.ko.md) · [실행 기록](bound-progress.ko.md#p2-03-ultra-표현과-도구-구현) · [P2 04A 측정 결과](bound-progress.ko.md#p2-04a-persistent-기준-측정)

물품 두 개를 받은 뒤 응답을 잃었다. HUD에는 잔액 12코인과 보유 2개, 목표 달성이 보인다. **주문 자체는 확인 중이다.** 같은 요청을 CLI에서 열어도 다시 사지 않는다. 원래 도우미가 로컬 MCP에서 해당 주문을 확인한 뒤에야 지출이 정산된다. 알림 전달 실패와 구매 적용은 함께 표시할 수 있다.

## 시작하기

Node.js 24와 저장소 의존성이 있는 워크트리 루트에서 실행한다. 먼저 공개 API와 CLI를 빌드한다. 두 자식 프로세스가 빌드된 패키지를 사용한다.

```sh
npm run build:core
npm --prefix packages/cli run build
npm run sample:interface:live
npm run test:interface
```

[인계 예제](../../../examples/interface-intent/handoff.ts)가 게임을 한 번 열고 같은 호스트에서 아래 순서로 대조한다. `ref`는 매 실행 새로 발급된다. 출력에서 `before.ref`와 `after.ref`가 같은지 확인한다.

| 단계 | 읽거나 요청한 것 | 결과 |
| --- | --- | --- |
| HUD 승인 버튼 | Ada가 1회, 2개, 최대 8코인을 승인하고 도우미가 R1을 제출 | 공급 1회. 확정본 1, 보유 2개, 잔액 12코인 |
| Ada의 HUD·CLI | 공개 참조로 영수증 조회 | `status: unknown`, `delivery: unconfirmed`. 예약 8, 지출 0 |
| 도우미의 MCP | 보관한 원요청 확인 | `status: applied`. 예약 0, 지출 8 |
| Ada의 MCP·HUD | 같은 참조의 영수증과 관측 재조회 | `resultRevision` 0→1, `applied/failed`. 확정본 1 그대로, 추가 공급 0회 |

[자동 시험](../../../tests/interface-bound-live.test.ts)에서는 정상 전달, 20ms의 늦은 복제본, 확인 기록 만료도 대조한다. 재고·잔액·보유가 4/4/4가 되는 경우는 첫 구매를 마친 뒤 새 직접 구매를 명시적으로 제출했을 때다.

## 세 경로 연결하기

[실행 예제](../../../examples/interface-intent/bound-live.ts)의 부모 프로세스가 게임과 인증을 소유한다. [HUD](../../../examples/interface-intent/bound-hud.ts)는 엔진의 `Screen`에 직접 연결한다. [CLI와 MCP 연결](../../../examples/interface-intent/transport.ts)은 부모가 연 IPC 채널을 쓰고 MCP 표준 입출력은 JSON-RPC에 쓴다. CLI 호출마다 새 자식이 열려도 같은 부모 접속에서 받은 제출 근거를 사용할 수 있다.

```ts
const game = openExample()
const player = game.connect('Ada', false)
const hud = mountInterfaceHud(player)
const tools = attachTools(player)
try {
  const ref = game.delegate()
  const target = hud.read('counter')
  const cli = await tools.cli(['get', 'interface', 'counter'])
  const mcp = await tools.call('everlight.get_interface_request', { ref })
  console.log(target.view, cli.json.value.view, mcp.result?.structuredContent)
} finally {
  hud.close()
  await tools.close()
  game.close()
}
```

위 코드는 예제 폴더에서 각각 `./live.js`, `./hud.js`, `./transport.js`를 가져온다. 두 번째 접속 인자가 `false`면 읽기 전용이다. 쓰기 권한과 원장, 재인증 함수는 신뢰할 수 있는 부모에 둔다. 자식의 인자로 주체를 지정할 수 없다. 재인증 시 이전 자식을 닫고 같은 클라이언트에서 `attachTools`를 다시 호출한다.

### 연결한 경우에만 추가되는 명령

CLI 열은 `tools.cli`로 보낼 인자를 공백으로 구분했다. 대괄호는 생략 가능한 인자를 뜻한다. MCP 도구 이름 앞에는 `everlight.`를 붙인다. `ref`, `basis`, `after`는 해당 접속에서 받은 실제 값을 넣는다.

| CLI | MCP | 권한과 동작 |
| --- | --- | --- |
| `get interface [counter]` | `get_interface({id?})` | 조회. ID가 없으면 대상 목록, 있으면 공개 관측·행동·요청 참조 |
| `get interface-request <ref>` | `get_interface_request({ref})` | 조회. 원예약과 지출을 변경하지 않는다. |
| `get interface-event scout [--after <cursor>]` | `get_interface_event({id,after?})` | 조회. 수신 처리나 재발행 없이 사건과 다음 위치를 읽는다. |
| `run interface scout --action potion --value 1 --input-id in-pad1 --basis <basis>` | `run_interface({id,action,value,inputId,basis})` | 제어. 직접 행동 하나를 요청한다. |
| `confirm interface-request <ref>` | `confirm_interface_request({ref})` | 제어. 원래 대리인만 미확정 주문을 확인한다. |

- 일반 터미널의 미연결 CLI에서는 위 리소스가 등록되지 않는다. `get api`는 빌드한 색인, `get capabilities`는 등록 기능, `get actions`는 기존 입력에서 찾은 행동을 반환한다. `--request-id`는 전송 ID다.
- MCP는 미연결 시 읽기 전용 6개, 일반 13개 도구를 유지한다. 예제에 연결하면 각각 9개와 18개다. [등록과 전송 시험](../../../tests/interface-transport.test.ts)은 읽기 전용 자식에서 쓰기 세션이 만들어지지 않는지 V8 실행 횟수로 확인한다.
- 읽기 전용에서 보이는 `actions`는 해당 주체에게 공개된 행동이다. `canSubmit`은 이 접속의 제출 가능 여부다. `availability`는 공개한 자원으로 확인할 수 있는 범위다. 상점의 단가는 비공개라 구매 가능 여부는 `unknown`이다. 집행 시 소유자가 다시 판단한다.

## 실행별 경계

| 구현 | 보존하는 규칙 |
| --- | --- |
| [호출 스키마와 타입](../../../packages/engine/src/interface/public.ts) · [공개 값 구성](../../../packages/engine/src/interface/projection.ts) | 같은 실행의 주체·정책·실제 허용 집합과 시계·확정본·값을 비교한다. 같은 이름의 다른 실행은 새 호스트를 사용한다. 공개 값을 불변 사본으로 두고 마지막 연결이 떠나면 폐기한다. |
| [호스트와 영수증](../../../packages/engine/src/interface/host.ts) · [상점](../../../examples/interface-intent/shop.ts) | 한 입력원에서 고유한 `in-` ID를 발급한다. 같은 입력은 같은 결과만 읽는다. 다른 본문은 충돌이다. 새 제출에는 현재 접속의 유효한 근거가 필요하다. 원장과 입력 기록은 이 실행 동안 보존된다. |
| [접속 전환 시험](../../../tests/interface-public-scope.test.ts) | 다른 연결 종료, 같은 주체·같은 정책 번호의 상이한 허용 범위, 관측 객체 재사용, 세대 변경, 대리인 권한 회수와 외부 정산을 대조한다. 이전 접속의 표본·오류·커서는 다시 인증해도 유효해지지 않는다. |
| [실제 입력 시험](../../../tests/interface-bound-hud.test.ts) | Tab은 이동만 한다. Enter·Space·버튼·패드의 새 누름은 각 1건이다. 언어와 크기를 바꾸거나 파생 클릭이 와도 다시 소비하지 않는다. 피해 뒤 번역도 미달로 바뀐다. |
| [발행기 예제](../../../examples/interface-intent/alerts.ts) · [사건 목록](../../../packages/engine/src/interface/events.ts) | 첫 응답 유실 뒤 `Alerts.1.0 → Alerts.2.0 → Alerts.1.0`을 받는다. 원래 순서가 있는 공개 스트림 하나에서 두 사건만 남긴다. 기본 보존 64건을 넘어 근거가 끊기면 `interface.resync` 후 새 위치부터 읽는다. |

적용 후 표시만 실패하면 명령을 다시 보내지 않는다. 경고는 전달 실패가 확인된 채널만 재시도한다. 음소거와 동작 줄이기는 소리와 섬광을 각각 생략한다. 이미 전송한 바이트를 회수할 수 없으므로 주체가 바뀔 때 기존 CLI 출력이나 MCP 기록을 재사용하지 않는다.

## 공개 도구만 사용한 탐색

`npm run sample:interface:discover`를 실행하고 한 줄에 JSON 배열 하나를 입력한다. 첫 인자는 평가자가 미리 열어 둔 서로 다른 읽기 전용 접속 중 하나를 고른다. 실제 MCP 인자에 주체를 넣지 않는다. 종료할 때는 `quit`을 입력한다.

```text
["Ada","tools/list",{}]
["Ada","everlight.get_interface",{}]
["Bo","everlight.get_interface",{}]
```

[실제 참가자의 12회 기록](p2-discovery.jsonl)은 평가 자료다. 다음 참가자에게는 위 출력의 정답이나 파일을 주지 않는다. [재실행 시험](../../../tests/interface-discovery.test.ts)은 새 실행의 참조와 커서만 대응시켜 도구 설명·입력·구조화 응답·문자열 본문을 대조한다.

| 참가자가 확인한 내용 | 도구 결과 |
| --- | --- |
| Ada의 물약 1병 | 허용 행동 `potion`, 인자 1, 보유 0병. 공개된 자원이 부족하다. |
| 두 개 구매 | Ada의 `buy`는 1~3개다. 읽기 전용이라 제출은 불가하다. Bo에게는 재고 6개만 보이고 구매 행동과 주문 참조가 없다. |
| 진행 중인 구매 | Ada가 `requests`에서 받은 참조로 두 번 조회했다. 두 번 모두 접수 후 미확정이었다. 보유 목표 달성으로 주문 완료를 추정하지 않았다. |

## 04A 반복 조회 입력

`npm run --silent sample:interface:reads`는 [고정 입력 한 번](../../../scripts/interface-bound/p2-sample.ts)을 실행한다. 각 조회의 주체·판본·매체·구성 증가량을 JSON으로 기록한다. [검산 시험](../../../tests/interface-sample.test.ts)은 누락·잘못 섞은 주체·필수 구성 생략·권한 검사 부족·MCP 본문 누락을 의도적으로 주입한다.

한 주문을 확정한 뒤 Ada와 Bo가 번갈아 각각 HUD → CLI → MCP → HUD 순서로 두 차례 읽는다. 첫 네 번 뒤 두 접속을 재인증한다. 확정본은 1, 주체별 정책은 0→1이다.

| 확인 항목 | 03 한 번의 결과 |
| --- | ---: |
| 조회와 권한 검사 | 각각 16회 |
| 공개 값 구성 | 4회. Ada와 Bo의 두 정책에서 각각 1회 |
| HUD 모델, CLI JSON, MCP JSON-RPC | 8개, 4개, 4개 |
| MCP 응답의 별도 텍스트 본문 | 4개 |
| 초과 구성, 추가 제출, 정산 | 모두 0회 |

전송 계수는 실제 수신해 검산한 공개 응답을 센다. 초기 협상과 내부 IPC의 바이트 복사 횟수는 제외한다. 이번 한 번의 초과분으로 전체 측정의 K나 시간 상한을 확정하지 않는다. [04A](bound-prompt.ko.md#p2-04a-persistent)는 독립 실행 5회, 각 예열 10회와 본측정 100회로 한 세트만 실행한다. 누락·오류·동작 차이가 있으면 미완료로 중단하고 04B에 들어가지 않는다. [04B의 완료·중단 기준](bound-development.ko.md#persistent-완료와-중단)도 그대로 적용한다.
