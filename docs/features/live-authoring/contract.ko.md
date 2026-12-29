# Everlight Live Runtime · 02 Max 통합 설계

2026-12-29 · [기획](proposal.ko.md) · [계획과 독립 검산](development.ko.md) · [01 근거](analysis.ko.md#runtime) · [진행 기록](progress.ko.md) · **[다음 작업 · 03 Ultra 전체 구현](prompt.ko.md#implementation)**

**열린 게임과 문서가 자신의 변경을 확정한다.** Codex는 매번 새 CLI 프로세스로 같은 세션에 JSON을 보낸다. 호스트가 현재 선언과 실제 값을 돌려주면 다음 변경을 이어 간다. 사용자는 Live Canvas에서 작품을 보며 외부 대화로 방향을 바꾼다. 저장은 남길 원본을 고른 시점에만 한다.

이 문서는 P0~P5의 구현 기준이다. **현행**이라고 표시한 경로와 [기준 실험](#evidence)은 현재 소스에서 확인했다. 아래 `live` 명령, 주소·응답, 함수 교체, 공통 구독과 출력 모듈은 03에서 구현한다. 제품 인수 결과는 [별도 장부](progress.ko.md)에 기록한다.

[설계 경계](#boundary) · [공통 프로토콜](#protocol) · [전송 어댑터 4종](#adapters) · [전환 시험](#transport-tests) · [순서와 복구](#delivery) · [게임](#game) · [함수 전환](#rebind) · [문서와 UI](#document) · [Live Canvas](#canvas) · [저장과 코드](#export) · [27개 시험](#matrix) · [04와 05](#measure)

<a id="boundary"></a>
## 1. 어디서 무엇을 합성하는가

```text
             Codex · CLI · 에디터 · 로컬 도구
                          ↓
       HTTP  /  WebSocket  /  Unix Socket  /  stdio
                          ↓
        JSON-RPC 2.0 해석 · 권한 확인 · 메서드 선택
                          ↓
                   대상마다 한 소유자와 순서가 있는 요청 목록
                     ↙                ↓                 ↘
           runtime.manage      GamePlan + 실행       열린 모델·UI 문서
           설정과 월드 명령     합성 함수와 사건       원본·필드·이력
                     ↘                ↓                 ↙
                   확정된 원본과 실행 결과를 다시 관찰한다
                        ↓                 ↓               ↓
                     다음 요청       뷰와 장치별 표시     명시적 내보내기
```

| 구분 | 기존 함수와 데이터 | 소유자와 추가할 최소 동작 |
| --- | --- | --- |
| 월드 관리 | [manage](../../../packages/engine/src/declaration/manage.ts) · [schema](../../../packages/engine/src/declaration/schema.ts) · [reconcile](../../../packages/engine/src/declaration/reconcile.ts) | 관리 세션이 `observe/query/apply/execute`와 월드 핸들을 소유한다. 바깥에서 요청을 식별하고 기존 연산을 한 번 호출한다. |
| 게임 | [함수 값](../../../packages/engine/src/composition/functional.ts) · [이름 연결](../../../packages/engine/src/composition/function-link.ts) · [Simulation](../../../packages/engine/src/composition/simulation.ts) | 같은 게임 호스트가 편집 가능한 `Game`, 연결한 계획과 실행을 함께 소유한다. 이름을 보존한 순수 함수 교체만 구조 편집에 추가한다. |
| 모델 | [프로젝트 문서](../../../packages/engine/src/modeling/project-document.ts) · [원본](../../../packages/engine/src/modeling/project-source.ts) · [값 계산](development.ko.md#operation) | 에디터가 열어 둔 문서에서 값 제안과 구조 변경을 확정한다. 파일 집합 변경과 같은 판을 읽는 필드·트리·뷰를 연결한다. |
| UI | [작성기](../../../packages/engine/src/ui/authoring.ts) · [위젯 문서](../../../packages/editor/src/panels/widget-document.ts) | `Definition`의 연결 변경은 편집 이력에 넣고 외부 값은 뷰 입력에 전달한다. 원본판이 같은 연속 출력을 구별한다. |
| 표시·저장 | [표시 채널](../../../packages/engine/src/modeling/publication-channel.ts) · [원본 입출력](../../../packages/engine/src/authoring.ts) | 뷰가 장치의 수명과 프레임을, 저장 호스트가 파일의 기준판과 쓰기 결과를 책임진다. 각자 실패한 단계부터 복구한다. |

공통층은 `대상 찾기 → 권한과 요청 확인 → 소유자의 처리 → 결과 조회`까지만 공유한다. 연산, 조건, 효과, 참조와 단위는 각 도메인의 선언을 그대로 쓴다. 계산을 전송 함수 안에서 재구현하거나 선언을 한 종류의 경로 쓰기로 평탄화하지 않는다. 같은 프로세스의 에디터·게임은 전송 없이 같은 입력 스키마와 소유자 함수를 호출할 수 있다. 새 연산도 기존의 결과 타입으로 돌아와 다시 합성할 수 있어야 한다.

<a id="evidence"></a>
### 현행 코드로 확인한 한계

저장소 루트 `5b20bee7`, Node.js 24.18.0에서 [공개 API 실험](verification/02/baseline.probe.mjs)을 실행했다. [01의 실제 소켓 시험과 CLI 확인](analysis.ko.md#runtime), [문서 편집 반례](analysis.ko.md#display), [UI의 늦은 실패](verification/01/ui.ko.md)도 설계의 근거다.

```sh
node --import tsx docs/features/live-authoring/verification/02/baseline.probe.mjs
```

| 지금 가능한 일 | 직접 확인한 결과 | 03에서 증명할 차이 |
| --- | --- | --- |
| 허용할 상태 연산을 `set`으로 선언하고 피해를 `increment`로 처리 | 로컬 실행에서 체력 100 → 75 → 65, 새 실행 100 | 외부 권한·조건과 재전송을 포함해 한 번만 반영 |
| `partial`과 이름 기반 `invoke`를 사용한 두 호출 위치 역추적 | `declarationOf`에서 두 경로 모두 `critical → scaled`다. 배율과 본문 중 하나만 바꿔도 [증분 컴파일러](../../../packages/engine/src/composition/incremental.ts)는 `Hero#0`을 `contract`로 재컴파일한다. | 기존 실행을 유지하며 새 파생값을 계산한다. 재사용 건수는 보고서에서만 읽는다. |
| 변경한 계획에 이전 스냅샷을 복원하거나 현재 `edit`에 `replaceFunction` 전달 | 각각 `snapshot.plan`, `schema.invalid`다. 기존 실행과 같은 계획에 복원한 실행은 다음 피격 뒤 모두 60/120이다. | 계획 일치 검사를 유지한다. 호환되는 함수 변경에 한해 실행 내부의 상태 이관을 허용한다. |
| 배율 변경과 본문 변경을 따로 JSON·YAML로 왕복 | 새 실행에서 각각 피해 10이면 70/210, 7이면 79/237이다. | 같은 실행에서 80/240 → 50/150, 내보낸 코드의 새 프로세스 검증을 추가한다. |

이 실험의 거절 두 건은 **02 전의 음성 대조군**이다. 03에서 해당 연산을 지원하면 이 기록은 보존하고 새 시험에서 거절 기대를 지원 범위 밖의 입력으로 옮긴다.

<a id="protocol"></a>
## 2. P0 · 한 번 연 실행에 여러 번 연결한다

### 한 번 정의할 것과 교체할 것

**사용자 결정**에 따라 [JSON-RPC 2.0](https://www.jsonrpc.org/specification)을 공통 프로토콜로 쓰고 HTTP, WebSocket, Unix Socket, stdio를 모두 03의 구현 범위에 둔다. 예를 들어 HTTP로 배율을 고치고 Unix Socket으로 그 변경의 결과를 조회할 수 있다. 호출하는 코드에서는 연결을 선택하는 부분만 바뀐다.

| 책임 | 한 곳에서 구현할 동작 | 교체 시 보존할 것 |
| --- | --- | --- |
| 호스트와 전송 어댑터 | 허용한 접속점 열기, 상대 인증, 메시지 경계·크기와 흐름 제어, 전달·종료 | 인증된 권한과 완전한 메시지를 공통 처리기에 전달한다. 어댑터는 게임이나 문서를 만들지 않는다. |
| 공통 RPC 처리기 | JSON 구문, 요청·배치·알림 판별, `method`와 `params` 검증, 응답·오류 구성 | 모든 경로에서 같은 메서드 표와 오류 규칙을 쓴다. 연결별 RPC `id`로 응답을 찾는다. |
| 세션과 대상 소유자 | 권한 범위 재검사, 대상·세대 확인, 변경 장부, 순서, 확정과 관찰 | 작업본·틱·이력·커서·`changeId`는 연결 수명과 독립적이다. 실행 중인 소유자가 계속 확정한다. |

호스트의 조립 순서는 `openSession → register(owner) → bind(adapter, dispatch)`다. 이름은 03에서 사용할 역할을 뜻한다. `bind`는 같은 `dispatch`에 여러 번 적용할 수 있고 해당 접속점만 닫는 함수를 돌려준다. 클라이언트도 `connect(adapter) → call / batch / subscribe → close`를 공유한다. 어댑터를 바꾸려면 같은 세션에 새 연결을 열고 기존 요청의 처리 여부와 구독 커서를 확인한 뒤 이전 연결을 닫는다. 어댑터가 제공하는 것은 **완성된 UTF-8 메시지 수신, 응답·알림 송신, 종료 통지, 자원 반납**이다. `dispatch`는 인증한 호출자 정보와 메시지를 받아 응답 하나 또는 무응답을 결정한다. 전송 라이브러리의 객체를 도메인 함수에 넘기지 않는다.

`live.*` 메서드마다 기존 입력 스키마, 필요한 권한, 읽기·변경 구분, 허용된 알림 여부와 소유자 연산을 한 번 선언한다. 이 표에서 CLI 동사, 배치의 항목별 검사와 공개 목록을 얻는다. 전송 이름으로 게임 함수를 선택하거나 어댑터마다 패치·재시도 코드를 구현하지 않는다. 같은 프로세스의 호출은 같은 검증을 거쳐 소유자 연산에 직접 연결한다.

### 현행 경로와 호환성


**현행** [월드 명령](../../../packages/cli/guides/live-world.ko.md)은 `everlight.live-worlds` v1 파일, `POST /api/worlds`와 기존 `/bridge/game`, `/bridge/editor`를 유지한다. 다음은 유효한 기존 세션에서 실행하는 명령이다.

```sh
everlight list live-worlds --live "$LIVE" --json
everlight observe live-world --live "$LIVE" --read-only --json
```

[기존 CLI](../../../packages/cli/src/live-world.ts)는 세션 파일을 확인하고 루프백으로 요청한다. [현재 호스트](../../../examples/multi-world-runtime/serve.mjs)와 [게임](../../../examples/multi-world-runtime/bridge.ts)·[에디터](../../../packages/editor/src/live-world/client.ts)의 소유자 전달·연결 종료 처리를 재사용한다. 새 `live`의 권한과 메서드 표는 독립적으로 등록한다. 기존 월드 토큰이나 `WorldCommand`가 새 작성 권한을 얻지 않는다.

[현재 MCP 서버](../../../scripts/runtime-mcp.mjs)에서 줄 단위 읽기와 출력 대기 방식을 참고한다. **Live stdio**는 네 경로와 동일한 `live.*` 단건·배치·알림을 처리한다. MCP의 초기화나 `tools/call`을 요구하지 않는다. 기존 `everlight-mcp`는 [MCP의 별도 전송 규약](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)과 [배치 제외 결정](https://modelcontextprotocol.io/specification/2025-06-18/changelog)을 유지한다. MCP에서 Live Runtime을 도구로 공개하는 작업은 후속 범위다.

<a id="adapters"></a>
### 전송 어댑터 4종

아래는 03에서 구현할 연결 규칙이다. 하나의 호스트가 여러 접속점을 동시에 열어도 같은 세션과 변경 장부를 참조한다. 한 가지 어댑터만 켠 시험에서도 공통 호출이 동작해야 한다.

| 어댑터와 선택값 | 메시지 한 개의 경계 | 인증과 사용처 | 변경 구독 |
| --- | --- | --- | --- |
| HTTP · `http` | 루프백 `POST /api/live`의 `application/json` 본문 하나. 응답이 있으면 200과 JSON, 없으면 204 | 매 요청의 Bearer 권한을 확인한다. 로컬 단발 CLI의 기본 선택이다. | 구독할 때만 같은 HTTP 어댑터의 `GET /api/live/events` 응답을 열어 [SSE](https://html.spec.whatwg.org/multipage/server-sent-events.html)로 전달한다. |
| WebSocket · `ws` | `/bridge/live`의 [텍스트 메시지](https://www.rfc-editor.org/rfc/rfc6455) 하나. 분할된 프레임은 메시지 단위로 조립한다. 바이너리는 거절한다. | 루프백 Host와 브라우저 Origin을 검사한다. 신뢰한 창의 일회권 또는 로컬 CLI의 접속 권한을 확인한다. 에디터의 기본 선택이다. | 열린 연결에 `live.changed`를 보낸다. |
| Unix Socket · `unix` | [Unix 도메인 스트림 소켓](https://nodejs.org/api/net.html#ipc-support)에서 UTF-8 JSON 한 줄과 LF | 호스트가 만든 전용 디렉터리의 로컬 소켓과 발급된 권한을 모두 확인한다. 같은 컴퓨터의 독립 CLI가 반복 접속할 수 있다. | 같은 소켓의 응답과 알림을 줄 단위로 구별한다. |
| stdio · `stdio` | [부모·자식 전용 파이프](https://nodejs.org/api/child_process.html#optionsstdio)에서 UTF-8 JSON 한 줄과 LF | 신뢰한 실행기가 만든 스트림에 권한을 연결한다. 부모 도구가 하나의 자식 호스트와 여러 요청을 주고받는다. | 같은 출력에 응답과 알림을 한 줄씩 쓰고, 로그와 진단은 stderr로 보낸다. |

**공통 스트림 처리.** Unix Socket과 stdio는 하나의 줄 구분기를 공유한다. 예시의 들여쓴 JSON도 전송할 때 한 줄로 직렬화한다. 배치 배열 전체가 한 줄이다. 문자열 안의 줄바꿈은 이스케이프한다. UTF-8 문자나 메시지가 여러 번에 나뉘거나 한 번에 여러 줄이 도착할 수 있다. LF까지 바이트를 모아 완성된 메시지만 순서대로 넘긴다. CRLF도 받는다. 끝의 불완전한 줄은 EOF에서 폐기하고 실행하지 않는다. 한 줄을 다 받았지만 JSON 구문이 틀렸으면 `-32700`을 한 번 돌려주고 다음 메시지를 계속 처리한다.

네 어댑터는 메시지를 **조립하는 동안** JSON 본문이 8 MiB를 넘는지 검사한다. 줄 구분자와 전송 헤더는 제외한다. HTTP는 초과 시 413, WebSocket은 1009, 줄 스트림은 해당 연결을 닫고 원인을 기록한다. 일부만 읽은 배치는 실행하지 않는다. 유효한 배치의 항목별 오류와 구별한다. 출력 대기 중에는 [쓰기 재개 신호](https://nodejs.org/api/stream.html#event-drain)를 따르고 요청의 최종 결과는 장부에서 조회할 수 있게 한다. 중간 관찰값만 최신 값으로 합친다. 느린 연결 하나가 다른 연결이나 게임 틱을 막지 않아야 한다.

### 접속 선택과 권한

1. **선택은 명시적이다.** 새 세션 파일 `everlight.live` v1에는 `kind:"everlight.live"`, `version:1`, `session`, `token`, `defaultTransport`, `endpoints`를 둔다. `http`·`ws`에는 포트, `unix`에는 전용 디렉터리 기준 상대 경로, `stdio`에는 실행기가 공급할 파이프 여부만 기록한다. 임의 URL이나 실행 파일·실행 인자는 허용하지 않는다. `--transport`가 있으면 그것을, 생략하면 명시된 기본값을 쓴다. 미등록·미지원·접속 실패 시 원인을 반환하고 다른 경로로 자동 재전송하지 않는다.
2. **권한은 연결 전에 준비한다.** 기본 배포 게임은 접속점을 열지 않는다. 호스트가 선택한 경우에만 프로젝트 아래 정적 제공·버전 관리에서 제외된 전용 디렉터리(0700)와 권한별 세션 파일(0600)을 만든다. 네트워크 접속은 `127.0.0.1`의 고정 경로와 유효한 포트만 허용하고 리다이렉트를 따르지 않는다. 웹 게임과 에디터는 실행기가 신뢰한 창에만 일회 등록권을 준다. 관찰 권한으로 소유자를 등록할 수 없다.
3. **접속 인증과 도메인 권한을 분리한다.** HTTP는 요청별 헤더를 쓰며, 브라우저가 보낸 요청은 허용된 동일 출처인지 확인한다. WebSocket과 Unix Socket은 첫 단건 `live.attach`에서 접속권을 확인하고 이후의 사용자 요청·배치와 분리한다. stdio는 실행기가 제공한 권한에 연결을 고정한다. `live.attach`는 연결 설정 전용이며 편집 번호를 소비하지 않는다. 토큰을 URL·로그·일반 `params`·내보내기 원본에 남기지 않는다. 동일하게 발급된 접속권으로 재접속하면 작성자를 유지한다. 허용 동작이 같아도 별도로 발급된 접속권의 작성자와 장부는 분리한다. 권한 회수 시 기존 연결의 이후 요청과 구독도 차단한다.
4. **경로와 자원을 소유한 쪽이 정리한다.** Unix Socket은 경로 이탈·심볼릭 링크·소유자 불일치·이미 사용 중인 이름을 거절한다. 남아 있는 파일을 임의로 지우지 않는다. 안전한 새 경로를 발급하고 종료할 때 자신이 생성한 소켓만 정리한다. 지원하지 않는 환경에서는 `live.transportUnsupported`를 보고한다. 브라우저에는 HTTP·WebSocket만 연결하고 파일과 파이프는 Node 호스트가 다룬다.
5. **연결과 실행의 수명을 분리한다.** 세션 안에서 `{kind,id,generation}`으로 `worlds`·`game`·`model`·`ui`를 식별한다. 같은 이름의 동시 등록은 별도 ID를 쓴다. 이름만 보내면 거절한다. 에디터의 로컬 조작과 외부 명령은 같은 문서 소유자가 확정한다. CLI 종료, 파이프 EOF, 어댑터 교체로 세대를 올리지 않는다. 소유자 교체·복원은 새 세대다.


### 첫 연결부터 두 번째 편집까지

03에서 추가할 `scripts/live-host.mjs`의 시험용 시작 예다. `--profile`은 소유할 실행과 문서를 정하고 `--listen`은 열어 둘 어댑터를 정한다. 아래 세 명령은 각각 별도 실행 예다. 마지막 명령은 부모 도구가 파이프를 준비하고 자식으로 실행한다.

```sh
node --import tsx scripts/live-host.mjs --profile editor-game --listen http,ws,unix
node --import tsx scripts/live-host.mjs --profile canvas --listen http,ws
node --import tsx scripts/live-host.mjs --profile headless --listen stdio,http,ws,unix
```


- `headless`는 기존 월드 관리자와 같은 시드의 독립 게임을 등록한다. `editor-game`에서는 에디터가 게임 호스트를 구독하고 열린 문서를 별도 대상으로 등록한다. `canvas`는 같은 에디터에서 관람 뷰와 첫 조합을 받을 모델 대상만 시작한다. 일반 실행에서는 앱이 자신의 기존 소유자를 같은 등록 함수에 넘긴다.
- 준비된 호스트는 실행자에게만 세션 파일의 **상대 경로**를 돌려준다. 실행자는 그 경로를 `SESSION`에 두고 `--live "$SESSION"`으로 전달한다. stdio를 켠 호스트의 시작 정보는 실행기의 별도 제어 채널로 전달한다. 표준 출력은 첫 바이트부터 RPC 전용이다. 대상 등록 전에는 빈 목록이 보인다.
- P0의 첫 실연은 현행 관리자를 연결한 뒤 `list → observe → apply(정지와 30 Hz) → observe → apply(60 Hz 복귀)` 순서다. 각 편집에 직전 원본판·인스턴스 세대와 다음 번호를 쓴다. 에디터가 같은 결과를 읽고 기존 `live-world`로도 최종 설정을 대조한다.
- 같은 월드 관리자를 두 프로토콜로 열 때는 기존 명령도 같은 소유자 경계에서 직렬화한다. 기존 토큰과 새 권한은 서로 대체할 수 없다. 도중에 기존 경로로 편집하면 두 번째 편집에서 기준 충돌을 검출해야 한다.

### 전송만 교체하는 예

아래 명령은 모두 같은 `live.list`를 호출한다. 셸에서는 첫 번째 구성으로 앞의 세 줄을 시험한다. 네 경로를 한 세션에서 비교할 때는 세 번째 구성의 부모 실행기가 같은 `SESSION`으로 네 명령을 실행하고 마지막 명령에 전용 파이프를 연결한다.

```sh
everlight list live --live "$SESSION" --transport http  --read-only --json
everlight list live --live "$SESSION" --transport ws    --read-only --json
everlight list live --live "$SESSION" --transport unix  --read-only --json
everlight list live --live "$SESSION" --transport stdio --read-only --json
```

**stdio의 두 용도를 구분한다.** 호스트를 직접 실행한 부모는 호스트의 stdin에 RPC 한 줄을 쓰고 stdout에서 결과를 읽는다. 같은 파이프로 여러 번 호출한다. CLI를 사이에 둘 때만 실행기가 [별도 파일 디스크립터](https://nodejs.org/api/child_process.html#optionsstdio) 3(수신), 4(송신)를 CLI에 공급해 호스트의 stdout·stdin과 잇는다. CLI의 0·1은 기존 `--file -` 입력과 CLI 결과용이다. 실행기는 호스트의 파이프를 계속 소유하며 각 명령에 필요한 메시지만 중계한다. 일회용 CLI가 종료되어도 호스트 stdin에 EOF를 보내지 않는다. 세션 파일만 들고 이미 열린 다른 프로세스의 표준 스트림에 다시 접속할 수는 없다. 파이프가 없으면 `live.transportUnavailable`을 반환하고 새 게임을 자동으로 시작하지 않는다.

### 명령과 정확한 입력

[CLI 리소스 등록](../../../packages/cli/src/registry.ts)의 동사와 `--live`, `--file -`, `--read-only`, `--json`을 쓴다. 아래는 **추가할 사용 예**다. 파일 경로는 실행기가 준 상대 경로다. 첫 조회가 `arena@1`, 원본 7판, 작성자 `rule`의 다음 번호 19를 반환했다고 가정한다.

```sh
everlight list live --live "$SESSION" --read-only --json
everlight observe live --live "$SESSION" --file - --read-only --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1}}
JSON
everlight apply live --live "$SESSION" --file - --json <<'JSON'
{
  "target":{"kind":"game","id":"arena","generation":1},
  "changeId":{"writer":"rule","sequence":19},
  "baseRevision":7,
  "patch":[
    {"op":"test","path":"/functions/critical/bound/rate","value":2},
    {"op":"replace","path":"/functions/critical/bound/rate","value":3}
  ]
}
JSON
everlight query live --live "$SESSION" --file - --read-only --json <<'JSON'
{"target":{"kind":"game","id":"arena","generation":1},"receipt":{"writer":"rule","sequence":19}}
JSON
```

<a id="rpc"></a>
### JSON-RPC 2.0 요청과 응답

HTTP 본문, WebSocket 메시지, Unix Socket과 stdio의 한 줄은 동일한 [JSON-RPC 2.0 규격](https://www.jsonrpc.org/specification)을 따른다. 세션 파일의 `version:1`은 접속 정보의 버전이다. 세션과 권한은 인증한 연결에서 얻는다. 서버는 `live.<동사>`를 같은 소유자 함수로 연결한다. 같은 프로세스에서는 그 함수를 직접 호출할 수 있다.

위 `everlight apply live`의 표준 입력은 `params`다. CLI가 `jsonrpc`, `id`, `method`를 붙인 실제 전송 형식은 아래와 같다. `live.list`처럼 인자가 없으면 `params`를 생략하거나 빈 객체를 보낸다.

```json
{
  "jsonrpc":"2.0","id":"req-101","method":"live.apply",
  "params":{
    "target":{"kind":"game","id":"arena","generation":1},
    "changeId":{"writer":"rule","sequence":19},
    "baseRevision":7,
    "patch":[
      {"op":"test","path":"/functions/critical/bound/rate","value":2},
      {"op":"replace","path":"/functions/critical/bound/rate","value":3}
    ]
  }
}
```

응답에는 같은 `id`와 `result` 또는 `error` 중 하나만 둔다. 이 예는 변경이 확정된 경우다.

```json
{
  "jsonrpc":"2.0","id":"req-101",
  "result":{
    "target":{"kind":"game","id":"arena","generation":1},
    "changeId":{"writer":"rule","sequence":19},
    "status":"applied","order":46,"revision":8,"tick":120,"stateVersion":92,
    "changed":["/functions/critical/bound/rate"],
    "observed":{"Hero":{"hp":80,"power":240}}
  }
}
```

<a id="batch"></a>
### 독립 요청의 배치와 한 번의 편집

네 어댑터 모두 한 메시지에 요청 객체의 배열을 보낸다. 아래는 두 대상의 현재 상태를 한 번에 조회하는 예다. CLI에서는 `everlight batch live --live "$SESSION" --file - --json`으로 이 배열을 그대로 전송한다. 별도의 `live.batch` 메서드를 만들지 않는다.

```json
[
  {"jsonrpc":"2.0","id":"game-1","method":"live.observe","params":{"target":{"kind":"game","id":"arena","generation":1}}},
  {"jsonrpc":"2.0","id":"model-1","method":"live.observe","params":{"target":{"kind":"model","id":"talus","generation":1}}}
]
```

- **독립 요청**은 항목마다 권한·세대·매개변수·변경 번호를 확인한다. `--read-only`는 전송 전에 모든 항목을 검사해 쓰기가 섞이면 전송을 막는다. 서버도 항목별로 권한을 확인한다. 한 항목의 거절로 다른 항목의 성공을 되돌리지 않는다. 전체 메시지에 기존 용량 제한을 적용하고 동시 중계 요청은 항목별로 센다.
- **응답 연결**은 [배치 규칙](https://www.jsonrpc.org/specification#batch)에 따라 배열 위치와 무관하게 `id`로 한다. 클라이언트는 대기 중인 호출별로 고유한 문자열 또는 정수 ID를 쓴다. 응답이 하나뿐이어도 배치 응답은 배열이다. 잘못된 원소에는 개별 요청 오류를 반환한다. 빈 배열은 `id:null`, `-32600`인 오류 객체 하나를 반환한다.
- **순서가 중요한 변경**은 앞 요청의 확정 결과를 확인하고 다음 기준판·번호를 정한다. 배치 배열의 순서에 의존하지 않는다. 같은 대상의 조건 검사와 교체처럼 함께 성공해야 하는 변경은 위 예처럼 한 `live.apply`의 `params.patch`에 묶어 기존 소유자가 원자적으로 검증한다. 서로 다른 대상의 동시 스냅샷이나 일괄 롤백은 보장하지 않는다.
- **알림**은 `id`가 없으며 성공·실패 모두 응답을 만들지 않는다. 알림만 있으면 HTTP는 204로 종료하고 나머지 어댑터는 응답 메시지를 보내지 않는다. 혼합 배치는 응답이 있는 항목만 반환한다. Live Runtime의 쓰기·구독 변경은 추적을 위해 `id`를 요구한다. 알림으로 온 쓰기는 실행하지 않고 진단만 기록한다.
- **오류**는 파싱 실패 `-32700`, 잘못된 요청 `-32600`, 없는 메서드 `-32601`, 잘못된 인자 `-32602`, 내부 오류 `-32603`을 구별한다. 요청 ID를 식별할 수 없으면 `null`을 쓴다. 접수 전 도메인 거절은 `-32001`과 `error.data`의 [EngineIssue](../../../packages/engine/src/result.ts)로 설명한다. 요청을 접수해 영수증이 생겼다면 아래 처리 상태를 `result`로 반환한다.

| 동사 | 입력과 반환 | 필요한 권한 |
| --- | --- | --- |
| `list / observe / query` | 등록된 대상과 세대, 허용 동작·입력 스키마·제한·다음 번호 / 한 시점의 요약 / `receipt`, 원본 경로, 호출처와 관측값, 기존 읽기 전용 월드 질의 중 하나 | `read`. 원본은 공개한 범위로 제한하고 영수증은 해당 작성자만 읽는다. |
| `apply` | `baseRevision`과 도메인별 변경 한 묶음 또는 `history:"undo"`·`"redo"`. 지원하는 이력을 목록에 표시한다. | 해당 대상의 `edit`. 월드 관리 설정은 별도 `configure` |
| `execute` | `operation` 하나. 공개 사건·실행 제어, 노출한 상태 설정, UI 입력을 구별한다. | 각각 `play`, `state`, `input`. 허용할 연산 이름과 필드를 제한한다. |
| `export` | 기준 원본판, 대상의 내보내기 범위, 형식, 출력 슬롯과 파일 기준. 체크포인트는 별도 형식이다. | `read + write`, 실행 저장에는 `checkpoint` 추가 |
| `subscribe / unsubscribe` | 네 경로 모두 `target`과 마지막 커서로 구독하고 반환된 구독 ID로 해제한다. 단발 조회는 구독을 만들지 않는다. | `read`. 구독은 해당 권한과 세대에 묶는다. |

모든 쓰기는 `target + changeId`를 보낸다. 호스트는 발급한 대상·세대·동사·연산·슬롯의 교집합만 허용하고 `--read-only`는 이를 더 좁힌다. 일반 편집 권한으로 게임 조작, 권한 발급, 파일 쓰기를 할 수 없다. 외부 요청은 정해진 스키마의 JSON만 받는다. 모르는 필드·중복 키·비유한 수·위험한 경로·제한 초과를 거절한다. 임의 코드 평가, 입력에 든 모듈 URL 열기, 프로세스 메모리 주소 쓰기를 제공하지 않는다.

`list`는 권한이 있는 대상만 돌려준다. 아래 `observe` 결과에서 `revision`은 선언, `stateVersion`은 현재값, `nextSequence`는 다음 변경을 위한 정보다. 발급된 권한 자체가 읽기 전용이면 작성자 정보가 없다. 편집 권한으로 조회할 때의 `--read-only`는 이번 호출의 쓰기만 금지한다. `query`에서 `source:{path}`를 지정하면 허용된 원본 조각과 타입·단위·호출 위치를 돌려준다. 여러 번 읽는 동안 원본판이 달라지면 같은 판부터 다시 읽는다.

```json
{
  "target":{"kind":"game","id":"arena","generation":1},
  "revision":7,"tick":120,"stateVersion":91,"cursor":104,
  "writer":"rule","nextSequence":19,
  "observed":{"Hero":{"hp":80,"power":160}},
  "allowed":["observe","query","apply"]
}
```

<a id="delivery"></a>
## 3. P0~P5 · 순서와 실패의 의미

### 다시 보낼 수 있는 요청

- **처리 단위**는 세션 안의 한 대상, 한 세대, 한 도메인의 묶음이다. `apply`의 모든 조건은 같은 후보에서 순서대로 검사한다. 문서 편집과 공격, 두 문서, 편집과 저장을 섞은 묶음은 거절한다. [호스팅의 CommandLedger](../../../packages/engine/src/hosting/ledger.ts)는 이미 연속 번호·동일 본문·보존 범위·완료 순서를 검사한다. [기존 CommandRequest](../../../packages/engine/src/hosting/commands.ts)는 플레이 참가자와 틱을 요구한다. **공통으로 추출할 부분**은 번호·조회·완료·만료 계산이다. 방의 인가·틱 검증과 기존 저장 형식은 현행 래퍼에 유지한다. 문서에 가짜 참가자나 게임 틱을 만들지 않는다.
- **요청 확인 순서**는 크기·형식 → 세션·주소·세대·권한 → 작성자와 번호 조회 → 새 요청만 수용량과 순서 검사 → 대상 큐 등록이다. `writer`는 호스트가 권한과 함께 부여한다. 같은 CLI 권한을 쓰는 프로세스는 `observe`의 `nextSequence`부터 1씩 증가시킨다. 동시 작성자는 권한별로 분리한다. 같은 작성자의 두 프로세스가 번호를 경쟁하면 먼저 수락한 한 건만 유효하다.
- **중복 판정**은 `(session, target, writer, sequence)`와 검증해 분리한 `method + params` 전체로 한다. 전송 종류·연결 번호·JSON-RPC `id`·대기 시간은 제외한다. 기준판·파일 조건도 포함한다. [sameData](../../../packages/engine/src/declarations.ts)를 재사용해 배열과 텍스트 순서를 유지한다. 순서가 의미를 가지는 항목은 배열로 받는다. 동일하면 **기준판 재검사 전에** 기존 대기 또는 최종 결과를 반환한다. 다른 내용은 `live.conflict`, 번호 건너뛰기는 `live.order`다.
- **접수**와 함께 소유자가 단조 증가하는 `order`를 부여한다. 한 대상의 확정은 이 순서다. 요청 형식·권한·과부하 등 접수 전 거절은 번호를 소비하지 않는다. 접수 후에는 성공과 편집 충돌 모두 번호를 소비한다. 후보 준비 직전과 확정 직전에 세대·권한·기준판을 확인한다. `live.stale`이면 현재 판과 충돌한 경로를 받아 원본을 다시 읽고 새 번호로 요청한다. 방향이 모호할 때만 외부 대화에서 확인한다.
- **보존**은 작성자·대상별 최근 완료 256건과 아직 대기 중인 요청이다. 완료 번호의 상한은 그 세대가 닫힐 때까지 유지한다. 기존 호스트의 메시지 한도 8 MiB와 동시 중계 128건, 응답 대기 10초를 유지한다. 세션의 대기·보관 본문은 합쳐 64 MiB로 제한한다. 접수 전 입력과 제한된 영수증 공간을 예약한다. 한도에서는 완료 본문부터 만료시키고, 대기 중인 항목을 버려야 한다면 새 요청을 `live.busy`로 거절한다. 큰 산출물은 영수증에 복사하지 않고 슬롯과 지문만 남긴다.
- **응답 유실** 시 먼저 같은 `changeId`로 조회한다. `notAccepted`면 같은 번호와 내용으로 재전송한다. `accepted`면 결과를 다시 조회한다. `expired`, `unknown`, 소유자 소실은 상태를 재확인할 사유다. 결과를 알 수 없는 피해·상대 변경은 자동으로 재실행하지 않는다. 호스트 재시작을 넘는 정확히 한 번의 외부 효과는 보장 범위 밖이다.

| 처리 상태 | 확정된 사실 | 다음 동작 |
| --- | --- | --- |
| `accepted` | 소유자가 순서를 예약했다. 틱이나 편집 후보를 기다릴 수 있다. | CLI 기본값은 최종 결과까지 기다린다. 대기 한도 직전까지 최종 결과가 없으면 접수증을 반환한다. 통신 자체가 끊기면 처리 여부 미상이다. |
| `applied` | 편집·실행·저장 중 요청한 한 작업이 끝났다. 동일 값도 실제 효과가 있으면 기록한다. | 적용한 판·틱·변경 경로를 돌려준다. 원본도 실행도 동일하면 `changed:[]`로 끝내고 이력을 늘리지 않는다. |
| `rejected` | 확정 전 실패했다. 원본·이력·실행·기존 표시를 보존한다. | `error.code/phase/path/context`와 재시도 기준을 남긴다. 권한 밖의 내용은 가린다. |
| `unknown` | 소유자를 잃었거나 외부 효과의 완료 여부를 입증할 수 없다. | 남아 있는 실행·출력·파일 지문과 기존 효과 ID를 대조한다. 새 세대에 옛 요청을 옮기지 않는다. |

도메인의 최종 거절은 `result.status:"rejected"`와 `result.error`에 유지한다. JSON-RPC의 최상위 `error`는 호출 자체의 오류에 쓴다. 인증·연결·프레임 조립 단계의 실패는 해당 어댑터가 기록하고 세션의 접수 여부를 별도로 확인한다. `ok:false`는 엔진 내부와 기존 CLI의 결과 표현에만 쓴다. CLI는 거절을 실패 종료로, 접수만 된 요청을 대기로 구별한다. **확정 후** 관찰자·뷰·외부 효과 전달 실패는 원 영수증에 연결한 별도 진단이다. `applied`를 취소하거나 이전 연산을 다시 실행하지 않는다. 파일 쓰기 실패도 앞선 편집의 성공을 바꾸지 않는다.

### 어떤 값이 언제 바뀌는가

| 관측값 | 전진하는 조건 | 사례 |
| --- | --- | --- |
| `revision` | 원본 소유자의 확정·취소·재적용. 기존 원본판을 그대로 노출한다. | 함수 7 → 8, 취소 9. UI 입력만 바뀌면 8 유지. 월드 재조정 결과는 0판일 수 있다. |
| `tick / stateVersion` | 틱은 시뮬레이션 시간이다. `stateVersion`은 같은 틱 안에서도 관찰 가능한 실행 변경을 구별하는 소유자 번호다. | 120틱의 피격과 함수 전환을 각각 91·92로 구별한다. 잘못된 요청이 이 번호를 소모하지 않는다. |
| `view / inputVersion / device / frame` | 원본·외부 값·카메라 등 유효한 뷰 입력이 바뀌면 `inputVersion`이 오른다. 장치 재생성 때 `device`가 바뀐다. | 원본 1판에서 선택 40과 60은 서로 다른 입력이다. 같은 입력을 새 장치에 재제출할 수 있다. |
| `saved` | 출력 슬롯에 대한 조건부 쓰기 성공 시 `{slot,revision,digest}`를 기록한다. | 8판 저장 중 9판이 되면 저장판과 현재판을 따로 읽는다. 별도 내보내기는 프로젝트의 저장판을 올리지 않는다. |
| `cursor` | 권한 범위 안에서 관측 내용이 바뀔 때마다 전진한다. | 확정 직후의 표시 실패, 재시도 성공과 연결 종료도 전달한다. 편집 충돌 조건에는 쓰지 않는다. |

<a id="switch"></a>
### 연결을 바꿔도 이어지는 구독과 편집

`live.observe`는 같은 경계의 원본·실행 요약, 뷰별 요청·제출·확인·오류와 저장판을 돌려준다. 없는 시계는 생략한다. `live.subscribe`는 구독 ID, 커서와 최초 요약을 한 시점에 정한다. 모든 어댑터가 `live.changed` 알림의 `params`에 `subscriptionId, target, cursor, snapshot`을 담는다. 구독 응답보다 알림이 먼저 도착하지 않게 한다.

- HTTP에서는 구독 응답을 받은 클라이언트가 같은 접속권을 사용하고 `Live-Subscription` 헤더에 구독 ID를 넣어 `GET /api/live/events`를 연다. JSON-RPC 알림 하나를 한 SSE 이벤트의 `data`로 보낸다. 등록과 스트림 연결 사이에 변경되면 최신 요약을 먼저 보낸다. 10초 안에 열리지 않거나 스트림이 닫히면 구독을 회수한다. 단발 POST의 응답 종료로 구독을 해제하지 않는다.
- WebSocket·Unix Socket·stdio에서는 응답을 받은 연결로 알림을 이어 받는다. 모두 해제·권한 회수·연결 종료 시 해당 구독만 정리한다. 느린 구독자에게는 전송 중 한 건과 최신 요약 하나만 보관한다. 관측을 생략해도 명령·영수증·문서 이력은 유지한다.
- 전송을 바꿀 때 새 연결에서 같은 대상·세대·권한을 확인하고 마지막 커서로 다시 구독한다. 새 구독이 준비되면 이전 구독을 해제한다. 겹쳐 전달된 같은 커서는 한 번만 반영한다. 이전 연결의 응답과 알림은 새 연결의 대기 항목을 완료할 수 없다. 커서 사이에 간격이 있으면 `reset`과 최신 전체 요약을 보낸다. 세대가 다르면 연결을 이어 붙이지 않는다.

**예시.** HTTP에서 `rule/19`의 배율 변경을 보낸 뒤 원본이 8판이 되었지만 응답만 끊긴다. Unix Socket으로 재접속해 같은 작성자의 `live.query`로 영수증을 찾는다. 같은 요청을 새 RPC `id`로 재전송해도 8판의 결과를 그대로 받는다. WebSocket으로 구독 중인 에디터와 stdio 도구는 모두 체력 80, 파생값 240을 관찰한다. 다음 피격 한 번 뒤 체력은 50이다. 원본 편집은 1건이다.

**종료 범위.** 클라이언트 연결 해제·EOF·출력 파이프 단절은 해당 연결의 읽기·쓰기와 구독만 정리한다. 접수한 변경은 소유자가 끝내고 기존 변경 장부에 결과를 남긴다. 마지막 어댑터까지 닫혀도 호스트가 유지되는 동안 작업본은 남는다. 소유자 자체의 종료·교체는 별도다. 신규 접수를 막고 미확정 후보를 폐기한 뒤 마지막 판을 알린다. 소유자 프로세스가 사라져 확인할 수 없는 결과는 `unknown`으로 남긴다. 세션을 닫으면 접속점·권한·파일을 회수한다. 호스트 재시작은 새 세션이다.

<a id="game"></a>
## 4. P1 · 설정, 현재값, 사건을 구별한다

| 입력 | 처리 함수와 조건 | 이력과 되돌리기 |
| --- | --- | --- |
| `worlds`에 `apply` | `baseRevision + patch`의 `test/replace`는 `/instances/{id}/state`, `clock`과 허용된 하위 필드에만 쓴다. 원래 설정 복귀는 기존 `configure`를 쓴다. 관리자의 `revision`과 참조한 모든 인스턴스의 세대를 고정해 `runtime.manage`에 전달한다. | 구성을 다시 적용해도 실제 실행만 복귀할 수 있다. 되돌리려면 현재 판을 기준으로 전 설정을 다시 적용한다. |
| `worlds`에 `execute` | 기존 세대가 고정된 `world.pause`, `world.step`, `post` 등 허용 목록을 사용한다. 중첩 대상도 검사한다. | 조작과 발생 효과를 기록한다. 설정 이력은 그대로다. |
| `game`에 `execute`로 현재값 설정 | 게임이 공개한 `trainingHealth`에 한해 `Hero.hp`, 정수 0~100, 예상 현재값을 검사한다. `when(event('trainingHealth'), set('hp', payload()))`로 처리한다. 이 연산은 `play`의 사건 목록에서 제외한다. | 파생값은 갱신하고 피해 효과는 발생시키지 않는다. 초기 체력과 원본판은 그대로다. 복원은 명시적인 새 연산이다. |
| `game`에 `execute`로 피해 | 공개한 `damage` 또는 `hit`과 양의 피해량을 선언의 타입·범위로 검사해 기존 입력 경로에 한 번 전달한다. | 처리 틱·효과·횟수를 기록한다. 편집 취소로 과거 피격을 없애지 않는다. |
| `game`에 `apply` | [다음 절](#rebind)의 순수 함수 편집 또는 같은 검증을 거친 이력 이동이다. | 이전 정의로 되돌려도 현재 체력과 시계는 유지한다. |

`worlds`의 경로 패치에는 `pins:{game:1}`처럼 모든 참조 인스턴스의 세대를 추가한다. 호스트는 관리자의 실제 핸들과 대조한 뒤 이 외피를 벗겨 기존 요청을 만든다. **LR04**는 한 번의 정지·피해 10·10틱 전진 뒤 원래 구성을 재적용한다. 실제 상태만 복귀하며 선언판 0, 체력 90, 10틱이다. **LR05**는 0판에서 정지와 30 Hz를 묶어 1판으로 바꾼다. 두 번째 필드가 틀리면 첫 필드도 적용하지 않는다.

**LR06**의 두 `execute` 입력은 같은 실행에서 순서대로 보낸다. 이 시험의 일반 피해에는 배율을 쓰지 않는다.

```json
[
  {"target":{"kind":"game","id":"training","generation":1},"changeId":{"writer":"coach","sequence":1},"operation":{"kind":"state","id":"trainingHealth","expected":100,"value":75}},
  {"target":{"kind":"game","id":"training","generation":1},"changeId":{"writer":"coach","sequence":2},"operation":{"kind":"event","id":"damage","value":10}}
]
```

각 원소는 개별 호출이다. 75 → 65가 되고 2번을 재전송해도 65다. 예상값은 적용 직전 검사한다. 다른 사건이 먼저 체력을 바꿨다면 현재값을 돌려주고 거절한다. 매 틱 전진하는 번호를 체력의 동등 조건으로 요구하지 않는다. 초기값만 바꾸는 편집이나 임의 숫자 슬롯 쓰기를 대체 경로로 쓰지 않는다.

### 어느 사건부터 새 규칙을 쓰는가

1. 호스트는 틱의 미결 처리와 외부 명령 사이에 경계를 둔다. 이미 시작한 틱의 예약 입력·타이머·파생 계산·효과를 기존 순서로 끝낸다. 틱 T의 안정된 지점에서 이미 접수한 명령을 `order`대로 처리한다. 경계에 들어온 뒤 접수한 요청은 다음 경계로 보낸다. 멈춘 게임도 같은 T에서 제어 큐를 처리한다. 시간을 진행해야 하는 입력은 명시적 전진까지 기다리며 제어 큐를 점유하지 않는다.
2. 후보 준비는 미리 시작할 수 있다. 큐 앞의 편집이 준비되지 않았으면 기존 계획으로 틱은 진행하되 같은 큐의 후행 명령은 앞지르지 않는다. **실제 적용된 경계**를 기록한다. 틱 지정 입력은 기존 스케줄러가 소비할 때의 규칙을 쓴다. 예약 접수와 실제 소비 결과는 다른 기록이다. 과거 틱을 지정하는 입력은 거절한다.
3. 예를 들어 T=120이 끝나고 순서 45가 `hit(10)`, 46이 교체, 47이 `hit(10)`이면 45는 배율 2, 47은 3이다. 이미 예약된 T+1 피격도 T에서 교체가 끝났다면 3이다. 교체 실패면 47과 T+1 모두 2다. 예약된 피격을 추가한 시험은 아래 두 번만 피격하는 대조군과 분리한다.
4. 확정 구간은 동기 처리하고 외부 콜백은 구간 밖에서 통지한다. 콜백 중 들어온 새 요청은 다음 순서를 받는다. 각 결정·효과에는 세대와 발생 틱, 원인 명령 또는 예약 입력, 출력 인덱스를 연결한다. 이미 내보낸 효과를 새 계획으로 계산하지 않는다.

<a id="rebind"></a>
## 5. P2 · 함수 하나를 바꾸고 현재 게임을 이어 간다

### 원본과 편집 주소

[실행 가능한 선언](development.ko.md#functions)에서 `scaled(amount,rate)=amount×rate`를 정의한다. `critical`은 `lambda(['rate','amount'], …invoke('scaled',amount,rate))`의 첫 인수를 `partial`로 2에 묶는다. `derive('power', invoke('critical', ref('hp')))`와 `hit`의 `increment('hp', multiply(-1, invoke('critical', payload())))`가 같은 함수를 호출한다. [호출 위치 시험](../../../tests/composition-game-functions.test.ts)처럼 이름과 호출을 가진 `GamePlan.ir`을 저장한다. 도메인의 편집기에서 펼쳐진 수식만 남은 곳은 원래 이름을 추정하지 않고 원본 위치가 없음을 반환한다.

첫 범위는 실행을 직접 소유하고 현재 계획과 함수 원본을 함께 노출한 **단일 `Simulation`**이다. 같은 세션의 에디터와 화면 없는 호스트에 똑같이 적용한다. 월드 템플릿을 바꿔 기존 모든 인스턴스·GAS·외부 프로세서·워커에 전파하는 동작은 노출하지 않는다. 관리 세션의 설정·사건은 P1을 쓴다. 미지원 대상에 함수 편집을 보내면 `live.unsupported`와 지원 범위를 반환한다.

| 같은 출발점에서 따로 시험 | 바꿀 경로 | 남겨야 하는 것 |
| --- | --- | --- |
| A · 부분 적용 | `/functions/critical/bound/rate`의 2를 검사한 뒤 3으로 교체 | `scaled`의 본문과 두 호출 위치 |
| B · 본문 | `/functions/scaled/body`를 아래 공개 `multiply(amount,add(rate,1))`의 데이터로 교체 | `critical.bound.rate=2`와 같은 두 호출 위치 |

```json
{
  "op":"replace","path":"/functions/scaled/body",
  "value":{"kind":"multiply","left":{"kind":"local","id":"amount"},
           "right":{"kind":"add","left":{"kind":"local","id":"rate"},"right":1}}
}
```

### 최소 확장과 이관 절차

[현재 구조 편집](../../../packages/engine/src/composition/structure.ts)은 개체·컴포넌트·관계 등을 추가하거나 제거한다. 기존 함수의 새 호출자는 만들 수 있지만 함수 정의 교체는 [현재 시험](verification/02/baseline.probe.mjs)에서 거절된다. **`replaceFunction(name, definition)` 한 종류**를 `StructuralChange`에 추가한다. 제안한 `{kind:"replaceFunction",name,value:definition}`은 기존 `functions`의 단일 함수 스키마를 재사용한다. `test`와 `replace`를 현재 원본의 복사본에 적용하고 바뀐 이름별로 완성된 정의를 한 번씩 만든다. 공개 함수와 JSON은 같은 `changes(atRevision(…), …)` 묶음으로 내려간다. 값 변경, 본문 변경과 이력 이동이 이 연산을 공유한다.

1. **보존할 원본을 고정한다.** 현 원본판과 실행 내부 구조판을 각각 읽는다. 이름·매개변수 순서·묶은 키·인수 수·숫자 결과·호출처의 타입과 단위 조건을 유지한다. 첫 허용 범위는 기존 이름의 순수 수치식이다. 지역 인수, 유한한 수, 검증된 순수 산술과 호환되는 이름 호출만 허용한다. 허용 범위·단위가 별도로 필요하면 게임이 공개하는 필드 조건으로 고정한다. 전역 읽기·난수·시간 읽기·새 효과·임의 콜백은 금지한다. 기존 함수 추가·삭제, 다른 구조 편집과의 혼합은 이 경로에서 거절한다.
2. **기존 연결기를 통과시킨다.** 기존 게임 정의와 등록된 연산으로 후보를 만든다. 이름 연결·인수·참조·순환·타입과 한도는 [기존 연결기](../../../packages/engine/src/composition/function-link.ts)와 `compileGame`의 진단을 보존한다. 호출 그래프를 역방향으로 따라 바뀐 함수 → 호출 함수 → 선언 위치를 보고한다. 호출 위치의 읽기·쓰기 집합, 사건 인수와 외부 효과 종류, 규칙·타이머·대기 단계의 식별자를 비교한다. 피해량처럼 효과의 계산식은 바뀔 수 있다. 상태 배치·효과 대상·발생 종류는 유지한다.
3. **부분 갱신과 재연결을 구분한다.** 기존 구조 변경에는 `revise`의 빠른 경로를 유지한다. 함수 변경은 [구조 편집의 재연결](../../../packages/engine/src/composition/simulation.ts)에서 기존 정의 집합과 `linkGame`을 사용하는 경로로 보낸다. 원본판이 같은 후보만 사용하고 실시간 상태는 확정 경계에서 한 번 읽는다. 기존 `createGameCompiler`의 계약 무효화를 허용하고, 동등성이 검증되지 않은 선택적 재컴파일은 요구하지 않는다.
4. **현 상태를 분리된 후보로 이관한다.** 아래 표의 키와 개수를 전부 대조한다. `Simulation.edit`의 후보 구성·유지 슬롯·입력 검증·스케줄 재연결을 공유하되 변경 가능한 배열·난수와 관찰자는 원본과 격리한다. 기존 구조 경로에서 가능한 대기 취소나 이벤트 추가를 함수 경로에서는 허용하지 않는다. `snapshot`의 계획 지문을 고쳐 복원하지 않는다.
5. **파생 계산만 안정화한다.** 초기값 쓰기 없이 기존 값 기반의 파생 계산과 조건 기준선 설정을 한 번 수행한다. 기존 `settle(true)` 경로를 재사용해 변경 트리거가 과거 사건처럼 발생하지 않게 한다. 이 경로에서 `advanceToTick`, `send`, 초기 이벤트·외부 처리기 실행은 0회다. 유한성·상태 제약·다음 만기와 예상 파생값을 검증한다. 효과나 결정이 생겼다면 적용 전에 거절한다.
6. **한 번만 교체한다.** 세대·원본판·구조판을 재검사한다. `adopt`와 함께 현재 계획·선언·이력·관찰 번호를 바꾸고 그 뒤에만 변경된 파생값을 알린다. 실행 핸들과 기존 리스너를 살리고, 이후의 저장은 새 계획을 사용한다. 실패하면 후보를 폐기하고 같은 기존 실행에서 다음 입력을 처리한다. 원본이나 실행이 바뀌지 않은 실패에 취소 이력을 추가하지 않는다.

| 보존할 상태 | 이관 기준과 실패 조건 |
| --- | --- |
| 체력 등 저장값·개체 | 식별자와 컴포넌트 키로 `base`, 실제 값, 저장 데이터, 생성 세대와 슬롯 수명을 대응시킨다. 같은 개체의 이전 핸들이 계속 유효해야 한다. 누락·중복·새 필드가 있으면 중단한다. |
| 시간·입력·효과 | 현재 틱·시드·입력 커서, 소비 전 입력의 대상·내용·순서, 활성 수치 변경과 만료 시각을 유지한다. 재생이나 초기화로 맞추지 않는다. |
| 난수·타이머·대기 | 안정된 규칙 ID로 난수 상태, 타이머 원점·다음 만기, `saveFlow/restoreFlow`의 대기 단계·인수·순서를 대응시킨다. 대기 취소 0, 미래 입력 전부 유효, 이미 사용한 난수의 추가 소비 0이어야 한다. |
| 미지원 상태 | 처리기나 외부 저장소의 결합을 입증할 수 없거나, 실행 중인 대기 단계의 의미가 달라지거나, 값·효과가 호환되지 않으면 `live.incompatible`과 최초 경로·이유·재시작 필요 여부를 준다. 자동 재시작은 하지 않는다. |

**판정용 독립 계산.** A와 B를 각각 시작 체력 100에서 실행한다. 첫 피해 20으로 80/160 → 규칙 교체만으로 **80/240** → 다음 피해 30으로 **50/150**이다. 거절 대조군은 60/120이다. 정상군에서 함수 편집을 취소하면 50/100, 다시 적용하면 50/150이다. `hp`를 80으로 되감지 않는다. 동일한 시드·입력에 무관한 난수 규칙, 한 번만 출력하는 효과, 경계 전후 만기 타이머와 대기를 넣어 전환이 없는 대조군과 소비 순서·횟수까지 비교한다. 실패를 주입한 각 지점에서는 다음 틱의 관찰도 대조한다.

<a id="document"></a>
## 6. P3 · 하나의 열린 문서에서 편집한다

### 모델 원본과 일반 편집기

[ProjectEdits](../../../examples/procedural-modeling/pickup/project-edits.ts)의 `current`는 별도 필드 값 `p`를 읽는다. 문서만 바꾸고 다음 `number`에서 이전 `p`를 펼치면 1,780이 1,580으로 돌아간다. [일반 에디터](../../../packages/editor/src/model/editor.ts)의 원본 교체도 편집 이력에 영향을 준다. 외부 입력은 필드 조작과 **같은 문서의 같은 확정 절차**에 넣는다.

1. `model` 대상은 열린 `ProjectDocument` 하나와 편집기 연결 하나를 갖는다. 평상시 필드는 `document.read().values`를 읽는다. 드래그 중의 값에만 시작 판과 수정 필드 집합을 둔다. 외부 변경을 받을 때 유효한 드래그를 먼저 마감하고 새 기준을 확인한다. 실패한 미리보기는 취소한다. 오래된 초안 전체를 다시 보내지 않는다.
2. 값 편집은 예를 들어 `{"baseRevision":13,"values":{"bedLength":1780}}`를 공통 주소·변경 ID와 보낸다. 현재 원본에 바뀐 필드만 합쳐 단위·허용 폭·간격·연관 제약을 검사한다. [기존 계획](../../../packages/engine/src/modeling/project-plan.ts)의 `propose → stage → complete`와 상세 평가를 쓴다. [01의 183/198 재사용](analysis.ko.md#model)은 비교 기준이다. 같은 파일을 통째로 덮어 쓴 결과와 구분해 측정한다.
3. 구조·치수·취소·재적용의 성공 지점에서 `read()`로 얻은 한 상태를 기준으로 필드, 선택 유효성, 트리, 원본 위치, 출력 요청, 저장 대상을 함께 갱신한다. 관찰자가 실패하면 현재 상태를 다시 공급한다. 같은 판에 대한 중복 이력과 중복 확정은 없다. 일반 편집기에서 다음 깊이 510 → 515 뒤에도 길이 1,780을 검사한다.
4. [차량의 기존 화면](../../../examples/procedural-modeling/pickup/project.tsx)의 고정된 제어 목록은 기존 필드에 쓴다. 부품 찾기는 현재 `groups`와 원형·배치 ID, 원본 위치를 따라 구성한다. 새 `bedBars`도 두 배치에서 공통 원형과 호출 모듈까지 이동할 수 있어야 한다. 선택이 사라지면 해제하고 이전 프레임의 선택표는 새 판에 연결하지 않는다.

### 기존 모듈 교체와 새 파일

[현행 `stageSource`](../../../packages/engine/src/modeling/project-document.ts)는 `base.source.digests`에 존재하는 파일만 받는다. 부품을 별도 모듈로 만드는 최소 반례는 `bars.json` 추가, 루트 import, 잠금표, 그룹 호출의 동시 변경이다. 루트만 먼저 바꾸면 참조가 끊기고 모듈만 먼저 넣으면 사용되지 않는 파일이 된다.

| 소유자 입력 | 필수 조건 | 처리 |
| --- | --- | --- |
| `replace(path, beforeDigest, text)` | 현행 파일과 지문 일치 | 기존 교체 입력도 같은 의미로 허용한다. 바뀐 원문 구간만 치환한다. |
| `add(path, text)` | 경로가 없고 한 묶음에서 한 번만 등장 | 새 모듈 본문을 후보 파일 집합에 넣는다. |
| `remove(path, beforeDigest)` | 지문 일치, 진입 파일이 아니며 최종 상태에서 참조 0 | 후보에서 제거한다. 미사용 파일을 임의로 지우지 않는다. |

`apply`의 `source:{changes:[…]}`와 `values`는 한 요청에서 하나만 고른다. 구조와 값을 함께 바꾸려면 바뀐 원문 구간을 하나의 구조 후보에 넣는다. 문서 소유자가 요청의 기준판을 확인하고 현재 문서의 `scope`, `revision`, `file?.revision`을 `stageSource`의 `scope`, `revision`, `expectedFileRevision`에 각각 연결한다. 현행 `stageSource`의 파일 변경 타입을 위 세 경우로 확장한다. 진입 경로·프로젝트 ID·라이브러리 조건을 고정하고 파일별 중복·절대 경로·상위 경로·별칭·범위 이탈·크기 한도를 검사한다. 루트의 `imports`, `lock.modules`와 그룹의 호출을 한 후보에 포함한다. 지문은 최종 모듈 텍스트에서 기존 함수로 구한다. [기존 모듈 편집기](../../../examples/procedural-modeling/pickup/module-editor.tsx)의 위치 정보와 인용 양식을 보존한다.

- 소유자 큐에서 형식·세대·기준·지문을 검사한 뒤에만 준비 작업을 예약한다. 오래된 요청이 `reserve`를 먼저 호출해 정상 후보를 무효화하지 않게 한다. 후보만 별도 파일 집합으로 만들고 `readModelProject → compileModelProject`로 전체 의존성과 순환, 잠금표·단위·유효한 형상을 검사한다.
- 정상 후보는 남겨야 할 부분의 계산 결과도 검사해 `complete` 한 번으로 교체한다. 이력 한 칸에는 파일·계획·값·원형 관계가 함께 들어간다. 취소와 재적용은 기존 문서 연산을 사용한다. 확인한 마지막 이력이 해당 변경일 때만 그 이력을 취소한다. 다른 편집이 뒤따랐으면 현재 원본에서 해당 부품만 제거하는 새 제안을 검증한다.
- 경로 거절, 읽기·연결 실패, 취소된 준비 작업은 이전 문서와 출력에 영향을 주지 않는다. 이 단계의 파일 집합은 메모리에 있다. 실제 디스크 쓰기 권한과 조건은 [P5](#export)에서 따로 다룬다.

### 모델 없이도 같은 세션을 쓰는 UI

[비교 계기판](../../../examples/interface-v3/publish.ts)의 `Definition`을 한 번 연다. `apply`의 `proposal`에는 [기존 편집 제안](../../../packages/engine/src/ui/authoring.ts)을 받는다. 소유자가 `document`, `baseRevision`, 작성자·세대·번호에서 얻은 `commandId`를 고정한다. 주소는 배열의 임시 순번 대신 `body → children → comparison → inputs → b`의 키로 찾는다. `ui.input('selected')`의 기존 선언으로 연결하고 `editDocument`의 준비·확정·이력을 통과시킨다.

| 입력 | 원본의 의미 | 세 계기의 독립 기대값 |
| --- | --- | --- |
| 고정 75, 현재 10, 선택 40 | 비교는 현재값을 읽는다. | 75, 75, 10 |
| 비교 입력 b를 선택에 연결 | 편집 한 번, 원본판 증가 | 75, 75, 40 |
| `execute`의 `operation:{kind:"input",id:"selected",value:60}` | 외부 입력만 갱신한다. 원본판과 이력은 같다. | 75, 75, 60 |
| 연결 취소 → 재적용 | 입력 60 유지, 원본판은 각 한 번 증가 | 75, 75, 10 → 75, 75, 60 |

준비 중 예외면 성공한 준비물까지 `discard`하고 현재 원본을 유지한다. 확정 후 동기 실패는 `failedViews`에, 반환 후 비동기 실패는 해당 뷰와 입력 번호의 표시 오류에 남긴다. `failedViews:[]`만으로 표시 성공을 판정하지 않는다. `ui.compile`과 실제 `layoutFrame`으로 검산한다. 최근 입력을 다시 공급해 실패한 뷰만 재개한다. 모델과 UI 모두 뷰가 0개인 동안에도 원본을 편집할 수 있다.

<a id="canvas"></a>
## 7. P4 · Live Canvas에서 조립을 지켜본다

**사용자는 전체 화면을 보고 Codex와 대화한다.** 제작자는 시작 전에 [에디터의 TALUS 진입점](../../../packages/editor/src/main.tsx)에서 관람 모드를 열고 운영체제의 전체 화면 창 또는 실행기의 전체 화면 옵션을 준비한다. 브라우저가 창 전환 권한을 요구하면 진행자가 미리 처리한다. 창이 실제로 화면을 채우는지 확인한다. 관람자에게 클릭·단축키·초점 유지를 요구하지 않는다.

- 편집기와 관람 모드는 문서와 [스튜디오 설정](../../../examples/procedural-modeling/pickup/studio.ts)을 공유한다. 관람 중 도구·제목·채팅·마우스 선택·기즈모·진행률·오류 오버레이와 관련 입력 구독은 만들지 않는다. 제작자는 진단과 요청 결과를 외부에서 읽는다. 일반 편집기와 게임은 자기 입력 경로를 유지한다.
- [관람 카메라](../../../packages/editor/src/live/orbit.ts)는 창마다 독립적이다. 드래그로 회전하고 휠·핀치로 확대하며 Shift를 누른 채 끌거나 오른쪽 버튼으로 끌어 구도를 옮긴다. 더블클릭하면 처음 연 구도로 돌아간다. 관람 시점은 로컬 렌더링 입력이다. 새 확정본과 미리보기에도 시점을 유지한다. 시점만 바뀌면 현재 형상을 다시 사용하고 원본 판, 구독 입력 버전, 실행 이력과 표시 확인을 갱신하지 않는다.
- 첫 장면은 바닥·조명만 있는 뷰다. 원본이 없는 `model` 대상은 `revision:null`로 시작하고 첫 `apply`의 `baseRevision:null`과 `open:{entry,files}`에서 유효한 첫 조합을 검증해 0판을 연다. 실패하면 빈 출력과 같은 주소를 유지한다. 조립 중에는 실제 그룹·배치와 함수 호출이 늘어난다. 완성품을 숨겼다가 시간표대로 드러내지 않는다.
- **가장 어려운 구간부터 검증한다.** 고정 측면에서 긴 차체 → 마감 중 단축 → 가로대를 실제로 편집한다. 전체와 근접 장면의 접지·체결·관통·그림자·반사를 먼저 검토한다. 그 뒤 첫 조합부터 한 번에 이어 간다. 입력 순서와 길이는 [검산표](development.ko.md#acceptance)의 시험 조건이며 관람 동작을 제어하는 스크립트가 아니다.

### 사용자가 작업 도중 말했을 때

| 같은 세션의 순간 | 외부 제작자와 문서 | 관람자가 보는 결과 |
| --- | --- | --- |
| 첫 부품과 차체 | 길이 2,080 mm에서 5/67 → 11/104 → 16/122그룹·배치다. | 카메라와 앞바퀴가 고정된 채 차대, 캐빈, 적재함이 생긴다. |
| 화면 12판, 원본 13판에서 “적재함만 30cm 줄여 줘” | Codex가 계속 작업 중인 에이전트에게 의견을 전달한다. 외부 대화의 타이핑 시작 시각은 엔진 입력으로 다루지 않는다. | 이미 시작한 마감과 13판의 범퍼가 먼저 화면을 덮을 수 있다. |
| 다음 편집 | 최신 원본과 기준 길이를 읽고 300 mm를 한 번 뺀다. 마감이 먼저 확정돼 기준이 바뀌었다면 해당 변경의 미적용을 확인하고 다시 계산한다. | 앞 차축 −1,650, 캐빈 길이 2,210과 뒤 기준점 960은 유지된다. 뒤 차축은 2,250 → 1,950이다. |
| “마감하고 가로대 두 개 달아 줘” | 26/198에서 [원형 하나와 두 배치](talus.probe.mts)를 한 이력으로 추가한다. `start+460`과 `end−240`을 기존 치수 함수에 연결한다. | 27/200에서 앞뒤 Z는 1,500과 2,580이다. 바뀐 길이를 다시 수정해도 따라간다. |
| “가로대만 빼 줘” → “다시” | 해당 이력만 취소·재적용한다. | 27 → 26 → 27그룹이다. 마감과 줄인 길이는 유지된다. |

일반 의견은 이전 작업을 취소하지 않는다. **“여기서 멈춰”**는 제작 에이전트가 다음 요청을 보내지 않게 하는 제어다. 한 번에 하나의 의미 있는 편집만 확정 대기하고 조립 전체를 미리 예약하지 않는다. 이미 접수된 편집과 표시는 끝날 수 있다. **“계속”**은 최신 원본에서 이어 간다. **“되돌려”**는 명시적인 문서 이력 요청이다. 게임의 `pause`와 관람 창 숨김은 별개다. 제작 에이전트는 프레임 응답을 기다리지 않는다.

길이는 1,450~2,130 mm, 10 mm 간격이다. 다른 허용값도 받는다. 1,581과 캐빈까지 바꾸는 후보는 [보존 조건 검사](verification/01/preserve.probe.mts)로 거절한다. 유지 조건은 변경 필드명만 보지 않고 평가된 앞 차축·캐빈과 배치로 판단한다. 재개방 후 1,580에서는 뒷바퀴 1,750, 뒤 가로대 2,380이다.

### 제출 지연과 장치 복구

[차량의 live 경로](../../../examples/procedural-modeling/pickup/live.ts)와 [기존 큐](../../../examples/procedural-modeling/pickup/queue.ts)에 원본 확정 통지를 연결한다. 요청마다 `target/generation, revision, view, inputVersion, device, frame`과 평가 결과·카메라·품질을 **함께 캡처**한다. 처리 중 최신 전역 후보를 다시 읽어 이전 티켓과 섞지 않는다. 같은 입력의 재시도에도 제출 번호를 새로 준다.

1. 뷰마다 제출 중 하나와 그다음 최신 유효 입력만 유지한다. [기존 표시 채널](../../../packages/engine/src/modeling/publication-channel.ts)의 확인 절차로 프레임과 선택표를 함께 교체한다. 관람 중에는 선택을 받지 않는다. 새 의견이 들어와도 진행 중 프레임을 보여 줄 수 있다. 이미 확인된 새 프레임보다 늦게 돌아온 과거 장치 응답은 발표하지 않는다.
2. `blur`만으로 중지하지 않는다. 숨겨졌으면 화면 제출을 줄이고 최신 입력을 보유한다. 돌아오면 최신 상세 출력을 다시 제출한다. 문서·호스트·실행은 계속 살아 있다.
3. 손실 시 해당 장치 세대를 무효화하고 대기 제출과 자원 대여를 정리한다. 뷰 종료와 문서 종료를 분리한다. 같은 카메라·환경·품질과 새 장치 번호로 뷰만 다시 열어 최신 확정 결과를 제출한다. 복구 실패는 출력 오류로 남기고 명시 재시도를 받는다. 검증 중 다른 API로 조용히 전환하지 않는다.
4. 제출 실패 전 마지막 정상 화면은 장치가 유효하면 유지한다. 재시도는 원본 이력과 효과를 건드리지 않는다. 뷰를 닫을 때 준비 중 작업과 제출이 보유한 자원을 각각 한 번 반납한다.

<a id="export"></a>
## 8. P5 · 선택한 원본과 이어 할 상태를 분리한다

### 내보낼 범위

`export`는 대상·변경 ID에 다음 필드를 더한다. `slot`은 호스트가 미리 허용한 로컬 출력의 식별자다. `expected:null`은 새 출력만 허용한다. 현재 판을 고정한 순간에 원본을 복사하고 결과에는 선택한 루트, 포함한 의존성·버전, 형식·지문·저장 위치·기준판을 기록한다.

```json
{
  "target":{"kind":"game","id":"arena","generation":1},
  "changeId":{"writer":"author","sequence":1},
  "baseRevision":8,"roots":["Hero"],"format":"game.ts",
  "slot":"training-rule","expected":null
}
```

| 형식 | 어디까지 묶는가 | 다른 실행에서 확인할 것 |
| --- | --- | --- |
| `game.json / game.yaml / game.ts` | 선택한 개체와 규칙, 이름으로 참조한 함수·부분 적용 인수, 필수 구성과 의존 선언을 원래 순서로 포함한다. `Hero`에서 두 호출 → `critical → scaled`를 따라간다. | 원본을 다시 컴파일하고 `declarationOf`로 두 경로를 찾는다. 초기 체력 100, 피해 10 또는 7을 각각 새 실행에 넣어 70/210과 79/237을 얻는다. |
| `model.package` | 선택한 프로젝트 진입 파일과 잠금표, 전이적으로 사용하는 원문 모듈을 `packModelProject`로 묶는다. | 새 문서에서 다시 열어 길이를 1,580으로 편집한다. 새 원형·호출·좌표와 지문을 별도 전체 평가와 대조한다. |
| `ui.package` | 선택한 위젯 원본과 사용한 정의·공개 입력 계약을 [기존 전달 경로](../../../packages/editor/src/panels/widget-document.ts)로 `ui.pack`한다. | `restoreWidgetDocument`가 전달본의 프로젝트 카탈로그에서 `Definition`을 찾고 잠금 조건을 검증한다. 외부 입력을 따로 공급해 b를 다시 편집한다. |
| `checkpoint` | 실행 중인 단일 게임의 `snapshot`과 같은 계획을 찾을 식별 정보, 틱·상태 번호를 별도로 남긴다. | 일치하는 `GamePlan.restore`만 허용한다. 체력 50으로 이어 가며 이미 처리한 효과를 반복하지 않는다. 지원하는 월드는 기존 슬롯·복원 제약을 따른다. |

게임 선택은 기존 게임 원본의 루트와 그 의존성으로 한정한다. 이름이 겹치거나 다른 상태에 대한 참조·효과·전역 규칙의 필요 범위를 증명할 수 없으면 `live.dependency`와 추가로 필요한 경로를 반환한다. 조용히 전체 프로젝트를 포함하거나 호출을 값으로 치환하지 않는다. 함수만 따로 지정할 때에도 실행 가능한 루트와의 관계를 반환하고 루트가 없으면 실행 모듈 요청을 거절한다. 모델의 선택 단위는 진입 프로젝트, UI는 한 정의다. 다른 열린 대상과 개인 설정·입력 이력·세션 주소·토큰·현재 체력은 원본 출력에서 제외한다.

### TypeScript의 최소 규격

`declarationWriter('json')`의 성공한 텍스트를 JSON 문자열 리터럴로 한 번 더 인코딩해 아래 `SOURCE_LITERAL` 자리에 넣는다. 이 위치 외에는 고정된 템플릿이다. 데이터에서 import나 실행문을 생성하지 않는다. 같은 버전의 공개 엔진 모듈을 의존성으로 명시한다. 임의 클로저와 기존 손글씨 코드의 서식 복원은 범위 밖이다.

```ts
import { declarationReader } from 'everlight-engine/authoring'
import { compileGame } from 'everlight-engine/composition'

export const sourceJson: string = SOURCE_LITERAL
export const plan = () => declarationReader(compileGame).json(sourceJson)
export const create = () => plan().create()
```

호스트가 닫힌 뒤 새 프로세스에서 생성 모듈을 가져온다. `create()`로 게임을 실행하고 `plan().ir`을 복사해 함수를 다시 편집·컴파일한다. 원래 프로젝트 경로·저장 슬롯·인증 환경이 없어야 한다. 패키지 소비 시험에서 선언과 코드의 동등성을 비교한다. 소스 경로 별칭으로만 실행한 검산과 패키지 시험을 구분한다.

### 저장 충돌과 복원

1. [기존 파일 호스트](../../../packages/editor/src/host/project-host.ts)의 프로젝트 경계·문서 ID·파일 식별자·해시를 사용한다. [모델 문서의 저장](../../../packages/engine/src/modeling/project-document.ts)은 `save(revision, expected, write)`의 사전 조건과 실제 쓰기 영수증을 유지한다. 호스트는 다른 경로·심볼릭 링크 이탈과 권한 없는 덮어쓰기를 거절한다.
2. 파일마다 기존 지문 또는 부재를 고정한다. 내용을 임시 출력에 쓰고 다시 열어 검증한다. 이번 범위는 **새 단일 파일 생성**과 **호스트가 조건부 원자 교체를 보장하는 단일 출력**이다. 기존 다중 파일 프로젝트는 전체 파일 집합의 조건부 교체를 보장할 때만 원위치에 저장한다. 보장할 수 없으면 `live.atomicWriteUnsupported`로 끝내고 별도 슬롯의 묶음 내보내기를 명시적으로 요청받는다. 여러 번의 순차 덮어쓰기로 대체하지 않는다.
3. 충돌·공간 부족·검증 오류는 해당 저장만 실패한다. 현재 작업과 이전 파일은 그대로다. 교체 뒤 응답만 유실되면 영수증부터 읽고 슬롯의 지문을 대조한다. 재작성은 새로운 기준과 번호를 사용한다. 실패한 저장의 재시도가 이전 공격이나 편집을 다시 수행하지 않는다.
4. 체크포인트는 틱 경계에서만 잡는다. 실행 밖에 남은 명령·미확인 외부 효과까지 복원할 수 없다면 해당 시점의 저장을 거절한다. 버전·계획·등록된 기능이 맞지 않으면 [기존 복원 검사](../../../tests/composition-snapshot.test.ts)의 오류를 보존한다. 복원 성공 시 새 세대를 공지하고 옛 작성 권한·이력·구독을 가져오지 않는다. 원본 8판을 새로 열면 체력 100이고, 그 규칙으로 저장된 플레이 체크포인트를 열면 50이다.

### 02의 코드 검산 범위

[모듈 실험](verification/02/module.probe.mjs)은 위 템플릿을 문서에서 직접 읽는다. Node.js 24.18.0에서 `node --import tsx docs/features/live-authoring/verification/02/module.probe.mjs`로 실행한다. 임시 `.mts`를 별도 프로세스에서 재실행하고 배율을 다시 2로 편집한다. 이 검사는 저장소의 `tsconfig` 별칭을 쓴다. 03 인수에는 실제 `export` 명령, 원 호스트 종료, 설치된 패키지만 사용한 독립 프로젝트가 추가로 필요하다.

<a id="matrix"></a>
## 9. 03 Ultra 구현 단위와 27개 인수 시험

[계획의 전체 입력과 판정값](development.ko.md#runtime-checks)을 유지한다. 아래 표는 각 시험에서 **실제 통과해야 할 경로와 독립 대조군**을 고정한다. 03 한 번에 P0부터 P5까지 진행한다. 단계별 시험에서 최초 차이를 수정하고 관련 회귀를 다시 실행한 뒤 다음 구현으로 이어 간다.

### 파일별 책임

경로는 저장소 루트 기준이다. 기존 모듈의 공개 경계를 유지한다. 새 파일명은 03 구현 위치로 정한 것이다. `E`는 `packages/engine/src`, `T`는 `examples/procedural-modeling/pickup`이다.

| 구간 | 구현 소유 파일 | 검증 파일과 회귀 |
| --- | --- | --- |
| P0 | `E/live/{index,schema,rpc,session}.ts`에 단일 메서드 표와 처리기·장부를 둔다. [호스팅 장부](../../../packages/engine/src/hosting/ledger.ts)의 번호 처리를 공유한다. `scripts/live-host.mjs`와 `scripts/live/{http,ws,unix,stdio,lines}.mjs`에 어댑터를 조립한다. [CLI 진입점](../../../packages/cli/src/main.ts)과 `packages/cli/src/live.ts`는 같은 선택 규칙을 사용한다. | `tests/live-runtime/{session.test.ts,transports.mjs,process.mjs}`. [기존 장부](../../../tests/world-hosting-ledger.test.ts), [CLI](../../../packages/cli/tests/live-world.test.ts), [실제 소켓](../../../tests/multi-world-live.mjs)과 [기존 MCP](../../../tests/interface-mcp.test.mjs)를 보존한다. |
| P1 | `E/live/{worlds,game}.ts`에서 주소와 허용 연산을 `E/declaration/{manage,reconcile,tools}.ts`, 현행 `Simulation`에 위임한다. | `tests/live-runtime/game.test.ts`, `process.mjs`. [월드 조정](../../../tests/multi-world-declaration-reconcile.test.ts)과 [운영 명령](../../../tests/multi-world-declaration-operations.test.ts)을 대조한다. |
| P2 | `E/composition/{structure,simulation,index}.ts`와 `E/live/game.ts`. 함수 스키마·연결기·기존 계획 검증을 공유한다. | `tests/live-runtime/functions.test.ts`. [기존 함수 구조 편집](../../../tests/composition-function-edits.test.ts), [상태 복원](../../../tests/composition-structural-restore.test.ts), [처리기](../../../tests/composition-processor-edits.test.ts)를 보존한다. |
| P3 | `packages/editor/src/live/{client,documents}.ts`, `packages/editor/src/live-world/client.ts`, `packages/editor/src/panels/widget-document.ts`, `T/{project-edits,project-files}.ts`와 `T/project.tsx`, `E/modeling/project-document.ts`. | `tests/live-runtime/documents.test.ts`와 `editor.mjs`. [문서](../../../tests/model-project-document.test.ts), [필드](../../../examples/procedural-modeling/pickup/project-edits.test.ts), [UI](../../../tests/v3-public-review.test.ts)를 다시 실행한다. |
| P4 | `packages/editor/src/main.tsx`, `T/{project.tsx,live.ts,queue.ts,viewport.ts,studio.ts}`의 관람 진입점, 입력과 출력의 수명. | `tests/live-runtime/canvas.test.ts`, `canvas.mjs`와 실제 대화. [큐](../../../examples/procedural-modeling/pickup/queue.test.ts)와 [기록 장치](verification/01/rendering.ko.md)를 실기와 대조한다. |
| P5 | `E/live/export.ts`, `scripts/live-host.mjs`, `packages/editor/src/host/project-host.ts`, `T/project-files.ts`. 패키지 공개 내보내기와 CLI 가이드·색인을 포함한다. | `tests/live-runtime/export.test.ts`, `consumer.mjs`와 `process.mjs`. [저장](../../../packages/editor/tests/project/save.test.mjs), [모델 원본](../../../tests/model-project-source.test.ts), [체크포인트](../../../tests/composition-snapshot.test.ts)를 다시 실행한다. |

공개 표면은 `everlight-engine/live`의 전송 독립 스키마·세션 생성·대상 등록·조회와 제출, `everlight-engine/composition`의 함수 교체 조합으로 제한한다. 루트 [package.json](../../../package.json)과 [tsconfig.json](../../../tsconfig.json), [패키지 빌드](../../../scripts/core-package.mjs)를 함께 갱신하고 공개 API 검사와 영어 JSDoc·CLI 발견 규칙을 적용한다. 소유자마다 `describe / observe / query / submit / close`를 제공하고 `submit`은 기존 타입의 유효한 요청만 받는다. 제품에서 예제·시험 파일을 역으로 가져오지 않는다. 브라우저와 헤드리스 소비 시험에서 서로의 렌더러·Node 전송 모듈이 불필요하게 포함되지 않는지 확인한다.

<a id="transport-tests"></a>
### 네 전송 경로를 같은 입력으로 검증하는 방법

[기존 27개 시험](development.ko.md#runtime-checks)의 입력에 전송을 매개변수로 추가한다. `tests/live-runtime/transports.mjs`는 실제 루프백, WebSocket, 임시 Unix Socket, 부모와 자식의 stdio 파이프를 사용한다. 각 경로를 단독으로 연 경우와 한 호스트에 함께 연 경우를 모두 검증한다.

| 단계와 시험 | 실제 입력 | 통과 기준 |
| --- | --- | --- |
| P0 · LR01 | 같은 초기 조건에서 네 경로로 단건·배치·알림을 보낸다. 한글·이스케이프를 포함한 메시지, 여러 줄 합침·한 줄 분할(한글 문자 중간 포함), 분할 WebSocket 메시지, 8 MiB와 8 MiB + 1바이트 입력을 포함한다. | 같은 `method + params`에서 결과·오류·순서와 소유자 호출 횟수가 일치한다. 전송별 메타데이터와 RPC `id`만 제외한다. 불완전한 프레임 실행 0건, stdio 로그 혼입 0건. |
| P0 · LR02 | 잘못된 인증·권한 회수·미등록 어댑터, 다른 권한의 구독 탈취, Unix 경로 충돌, 파이프 미연결, 잘못된 JSON 뒤 정상 줄, 혼합 배치와 빈 배열 | 권한 밖의 도메인 호출·암묵적 경로 변경·타인 소켓 삭제 0건. 오류와 알림의 무응답 규칙은 [배치 계약](#batch)을 따른다. |
| P0 · LR03 | 최초 전송 4종 × 재시도 4종 **16조합**. 각 조합에서 같은 소유자·작성자를 유지한 채 확정 응답만 유실시킨다. `live.query`로 영수증을 확인하고 중복 방지 시험에서만 같은 `changeId`와 새 `id`로 원요청을 다시 보낸다. | 같은 경로 4개, 경로 변경 12개 모두 동일한 최초 영수증과 편집 한 번. 다른 본문은 충돌, 만료 후 자동 재실행 0건. stdio 재시도는 열린 파이프에서 수행하며 실제 EOF는 별도 시험이다. |
| P1·P2 · LR06~08 | 피해 10과 함수 변경의 접수·확정 사이에 호출 경로를 바꾼다. 다른 경로에서 같은 사건을 재전송한다. | 75 → 65, 80/240 → 50/150. 효과와 난수 소비·시간·예약 입력은 동일 시드와 적용 틱의 기존 대조군에 맞는다. |
| P3·P4 · LR09, LC01~03·06~08·13~14 | 한 문서를 네 경로로 구독한다. HTTP 스트림 연결 전 변경, 느린 소비자, 중복 커서, 출력 교체, 시점이 겹친 실제 대화를 검증한다. | 최신 문서·UI 입력·표시 오류 일치, 중복 편집 0건. 시점 조작 없이도 계속 관람할 수 있다. |
| P5 · LR10~12, LC11~12 | 저장 응답 유실, EOF·출력 파이프 단절·어댑터 종료·소유자 종료를 각각 주입한다. 새 세대에서 지연 응답을 보낸다. | 연결만 닫을 때 다른 경로에서 현재 실행이 이어지고 저장은 한 번이다. 종료 시 남은 소켓·파이프·구독·미결 응답·권한 0건. 내보낸 원본에 접속 정보가 없다. |

한 조합이라도 실경로를 실행하지 못하면 누락 사유와 환경을 기록한다. Unix Socket 검증은 지원 장비에서 끝낸다. 모의 전송 성공만으로 실경로를 통과 처리하지 않는다.

### 입력별 경로와 판정

아래 파일명은 `tests/live-runtime/` 아래에 추가할 시험이다. 실제 브라우저·로컬 소켓·사람의 관찰이 지정된 행은 대역 시험만으로 통과시킬 수 없다.

| ID | 구간 | 시험 소유 파일과 실제 입력 | 독립적으로 확인할 결과 |
| --- | --- | --- | --- |
| LR01 | P0 | `process.mjs`·`transports.mjs` · 실제 CLI의 연속 편집, 에디터 구독, HTTP·WebSocket·Unix Socket·stdio 단건과 배치 | 역순 응답의 ID 일치, 같은 소유자와 세대, 작업 파일 변경 0, 에디터 종료 뒤 게임 유지 |
| LR02 | P0 | `session.test.ts`·`transports.mjs` · 동명 대상·폐기 세대·읽기/조작/작성 권한 오용, 혼합 배치·알림만 있는 배치·빈 배열 | 항목별 오류·무응답 검증, 미허용 소유자 호출 0, 허용 대상 외 변경 0 |
| LR03 | P0 | `process.mjs`·`transports.mjs` · 확정 직후 응답 유실 후 새 RPC `id`와 동일 `changeId`로 16조합 재시도, 내용과 기준 바꾸기, 257건 이후 옛 번호 재시도 | 기존 영수증 → 충돌 → 만료, 추가 실행 0, 옛 번호 재사용 불가 |
| LR04 | P1 | `game.test.ts` · 관리자를 통해 정지·피해·10틱·원 설정 | 0판, 90, 10틱, 독립 실행 100 |
| LR05 | P1 | `game.test.ts` · 정지와 30 Hz, 잘못된 경로·0 Hz·조건 실패·과거 판 | 정상 1판, 나머지 원본·시계·대기 입력 불변 |
| LR06 | P1 | `process.mjs` · 시험용 체력 75, 피해 10과 재시도 | 65, 피해 1건, 새 게임 100, 원본 편집 0 |
| LR07 | P2 | `functions.test.ts` · 경계 양쪽의 피격과 두 종류의 함수 변경, 취소·재적용 | 80/160 → 80/240 → 50/150, 대조군 60/120, 취소 50/100 |
| LR08 | P2 | `functions.test.ts` · 누락·인수·순환·타입·상태 불일치, 후보 준비 중 입력·만기·콜백 | 실패 위치, 이전 실행 보존, 안정된 키별 대기·난수·시간·효과 순서 일치 |
| LR09 | P3 | `editor.mjs` · 실제 게임과 두 문서, 느린 구독·재접속·한 문서 종료 | 최신 입력과 실패 확인, 다른 대상·권한·사건 유지 |
| LR10 | P5 | `consumer.mjs` · 호스트 종료 후 설치 패키지로 JSON·YAML·TS를 새 프로세스에서 로드 | 두 호출과 이름, 70/210·79/237, 불필요한 의존·현재값·자격 정보 0 |
| LR11 | P5 | `export.test.ts` · 원본/상태 복원, 다른 계획, 파일 충돌과 쓰기 실패 | 초기 100 또는 저장 50, 충돌 시 원본 보존, 효과 반복 0 |
| LR12 | P5 | `process.mjs` · 실제 게임 단독/에디터 연결/헤드리스에 같은 시드·틱·순서, 종료 중 요청 | 사건·상태·원본 동등, 새 세대의 옛 응답 수용 0, 잔여 구독·핸들·권한 0 |
| LC01 | P3 | `editor.mjs` · 두 세대의 프로젝트와 읽기 전용 요청 | 지목한 열린 문서만 한 번 편집, 다른 대상과 파일 불변 |
| LC02 | P3 | `documents.test.ts` · 응답 유실, 다른 본문과 닫힌 세대 재전송 | 중복 부품·이력·저장 0 |
| LC03 | P3 | `editor.mjs` · 마감 확정 직후 과거 기준 편집, 다시 읽고 길이 1,780, 일반 필드 깊이 515 | 추가 부품 보존, 길이 1,780·깊이 515가 필드·원본·출력에서 일치 |
| LC04 | P4 | `canvas.mjs` · 빈 뷰에서 실제 조합, 잘린 입력·누락 정의·잘못된 단위 | 5/67 → 11/104 → 16/122, 무효 후보의 추가 이력 0 |
| LC05 | P4 | `canvas.mjs`·`castella-camera.mjs`와 실제 창 전환 · 한 화면과 두 화면 | 저작 도구 노출 0, 시점 변경 중 모델 이력 유지, 포커스 상실 중 계속 표시, 숨김 복귀 시 최신판 |
| LC06 | P4 | `canvas.test.ts`와 `canvas.mjs` · 제출 지연 중 두 편집, 장치 교체와 늦은 확인 | 문서 대기 0, 복구 후 최신 출력, 이전 장치 확인 수용·미반납 0 |
| LC07 | P4 | `canvas.mjs`와 실제 Codex · 마감 도중 길이 단축, 먼저 시작한 프레임 완료 | 진행 중 결과 표시 허용, 마감 유지와 새 끝 기준 가로대 확인 |
| LC08 | P4 | `canvas.mjs`와 실제 대화 · 표시 12판/원본 13판에서 30cm 단축, 별도 정지·계속 | 300 mm 한 번만 반영, 정지 중 신규 요청 0, 이력 유지 |
| LC09 | P4 | `canvas.test.ts` · 미리 정하지 않은 길이와 1,581, 공유 함수로 캐빈까지 바꾼 후보 | 허용값만 적용, `뒤 차축=L+170`, `뒤 가로대=L+800`, 앞 기준 유지 |
| LC10 | P4 | `canvas.mjs` · 가로대 조립·취소·재적용 | 26 → 27 → 26 → 27, 원형 하나와 두 배치, 이전 원본 일치 |
| LC11 | P5 | `export.test.ts` · 새 모듈 추가·삭제, 잠금 누락·순환·경로 이탈·충돌·중간 실패 | 일부 반영 0, 기존 주석·다른 모듈 유지, 저장 실패 후 작업본 복구 |
| LC12 | P5 | `consumer.mjs`와 `editor.mjs` · 저장·종료·재개방, 길이 1,580 | 27/200, 차축 1,750, 가로대 1,500/2,380, 독립 전체 평가·원본 위치 일치 |
| LC13 | P3 | `editor.mjs` · 실제 UI 연결, 값만 수정, 취소·재적용 | 세 번째 값 10 → 40 → 60 → 10 → 60, 값만 바꾼 이력 0 |
| LC14 | P3 | `documents.test.ts`와 `editor.mjs` · 두 도메인의 준비/확정 후/비동기 실패, 재접속·복원 | 준비 실패 시 불변, 확정 후 실패는 표시만 복구, 게임 명령 0 |
| LC15 | P5 | `canvas.mjs`와 첫 관람자 · 무음·정속, 실제 대화로 스스로 시점과 길이 선택 | 설명 전 변화·유지·후속 영향을 본인 말로 구분, 관람 화면에서 필수 입력 0 |

03의 회귀 순서는 [기존 명령](development.ko.md#baseline) → 새 구간별 시험 → 통합 소비 시험이다. 아래는 **구현 후** 저장소 루트에서 실행할 최소 묶음이다. `process.mjs`는 실제 빌드 CLI를 프로세스마다 실행하고 `editor.mjs`와 `canvas.mjs`는 실제 앱을 연다. 실기·대화·관람 원자료는 별도로 확인한다.

```sh
npm run check
npm --prefix packages/cli run check
npm --prefix packages/editor run check
npm run check:public-api
npm --prefix packages/cli run build
node --import tsx --test --test-concurrency=2 tests/live-runtime/*.test.ts
node --import tsx tests/live-runtime/transports.mjs
node --import tsx tests/live-runtime/process.mjs
node --import tsx tests/live-runtime/editor.mjs
node --import tsx tests/live-runtime/canvas.mjs
node --import tsx tests/live-runtime/consumer.mjs
```

<a id="measure"></a>
## 10. 04 Persistent와 05 Ultra의 판정

**고정 환경**은 Apple M1 Max 32 GiB, macOS 26.2(25C56) arm64, Node.js 24.18.0, Chrome 159.0.8154.113이다. 02에서 칩·메모리·OS·설치된 브라우저 버전을 확인했다. 렌더링과 지연 수치는 아직 측정하지 않았다. 전원 연결, 전면 창, 다른 GPU 부하가 없는 상태, 동일 빌드·브라우저 옵션·그래픽 어댑터를 기록한다. 소프트웨어 대체 장치나 다른 버전의 수치는 별도 자료로 둔다.

**전송별 비용을 분리한다.** 기존 LR06·07과 Canvas의 기준은 단발 CLI의 HTTP 요청과 에디터의 WebSocket 연결로 고정한다. 추가로 같은 LR06 입력을 HTTP·WebSocket·Unix Socket·stdio별로 연결을 유지하는 클라이언트에서 각 6회 × 30건씩 측정한다. 총 720건을 경로별로 분리하고 기존 단발 CLI 180건과 섞지 않는다. 매회 새 세션에서 연결·인증 후 같은 입력을 보내고 연결 준비·호스트 처리·호출자 왕복·종료를 구분한다. 호스트 처리 구간은 **전체 메시지 경계 확인부터 실제 적용까지**이며 JSON 해석·검증·큐 대기를 포함한다. 전송별 실행마다 호스트 p95 ≤ 50 ms와 누락·중복·잔여 자원 0건을 확인한다. 왕복은 경로별 분포를 남긴다. CLI 시작 포함 목표는 단발 기준에만 적용한다.

| 독립 실행 | 입력·구간 | 모든 실행의 목표 |
| --- | --- | --- |
| LR06 · 60 Hz, 시드 71, 새 세션 6회 | 회복 없는 체력 100에서 99부터 70까지 각 1씩, 매회 30건을 **서로 다른 빌드 CLI 프로세스의 HTTP 호출**로 보낸다. 호스트가 완전한 요청을 받은 순간 → 실제 적용과 호출자가 프로세스를 띄우기 직전 → 최종 응답을 각각 잰다. | 실행별 호스트 p95 ≤ 50 ms, 시작 비용을 포함한 CLI p95 ≤ 500 ms |
| LR07 · 같은 시드, 각 변형 6회 | 매회 첫 피격 후 A 또는 B 한 번만 교체한다. 호스트 수신 → 두 호출처가 함께 확정된 시점까지 검증·연결·대기·이관을 포함한다. 다음 피격과 대조군을 확인한다. | 12건 모두 ≤ 250 ms, 파생값·기존 상태·이후 피격 오차 0 |
| LR12 · 같은 6회에서 구독·해제 | 첫 현재값, 종료 통지와 마지막 자원 반납까지 따로 기록한다. | 누락·중복·잔여 자원 0. 연결과 종료 시간은 분포를 보고한다. |
| LC04~10 · WebGPU와 WebGL 2 각각 새 세션 6회 | TALUS 시드 42, 실제 출력 1920×1080, 60 Hz, `shots.side`와 동일한 렌즈·조명·상세 재질·그림자·반사. [동일한 조합](verification/01/fixtures.ts)으로 5 → 11 → 16그룹, 2,070부터 1,780 mm까지 10 mm씩 줄이는 30건, 26 → 27그룹 | 각 실행의 값 변경 p95 ≤ 250 ms, 첫 조합 포함 구조 변경 5건 각각 ≤ 1,000 ms |

CLI의 500 ms는 반복 호출이 가능한지 확인할 **제품 목표**다. 02에서 기존 빌드의 `help apply live-world`만 새 프로세스 6회로 재면 2,048·1,846·2,097·1,414·1,523·2,410 ms였다. 이 값은 편집 지연이나 통제된 기준판 측정이 아니다. 03에서 `live` 동사 실행에 필요한 모듈만 로드하는 경로를 확보한다. 상태 50 ms는 60 Hz의 세 틱, 함수 250 ms는 즉시 파생값을 확인할 수 있도록 상세 값 표시와 같게 둔 예산이다. 기존 [TALUS 비교](../procedural-modeling/performance-v5.ko.md)는 다른 입력과 지표를 사용한다.

- **표시 구간**은 최초 요청 수신과 최종 표시 통지를 같은 단조 시계에서 잰다. 브라우저에서는 해당 입력의 장치 확인과 보이는 창의 다음 표시 기회를 둘 다 통과한 뒤 호스트에 통지한다. 프레임·판·입력·장치 번호를 맞춰 녹화와 대조한다. 이 구간은 중계 왕복을 포함한다. 실제 눈에 보인 시각은 영상으로 따로 확인한다. 프로세스 사이의 동기화되지 않은 시각을 빼지 않는다.
- **원자료**는 빌드와 환경, 전송 종류·연결 재사용 여부·방향별 전환 조합, 입력, 순서·판·틱·장치, 수신/접수/확정/제출/확인, 호출 및 장치 준비 시간, 지연·누락·실패와 자원 수를 함께 기록한다. 대화 첫 지시 → 첫 형상, 개입 → 접수 → 수정 → 후속 부품은 녹화에서 따로 잰다. 토큰과 대화의 관계없는 내용은 저장하지 않는다.
- **04A**는 03 통합본을 보존하고 위 기준을 먼저 잰다. 지연 분리 시험에서만 직전 표시를 기다린다. 실제 사용은 LC06~08의 연속 편집·화면 교체·실대화로 검증한다. 30건의 p95는 오름차순 29번째다. 세션을 합산하지 않는다. 6회의 중앙값·범위·최악의 입력을 함께 적는다. 표본 누락·중복 적용·최종 오류·미반납은 각 0건이다.
- **04B**는 미달 원인에만 후보를 만들고 같은 입력·품질에서 영향받은 경로별 6회로 비교한다. 해상도·품질·검사 범위를 낮춘 결과는 폐기한다. LR01~12와 LC01~15 및 품질 조건을 지키고 전부 충족하면 즉시 종료한다. 04A와 04B 합산 **후보 3개 또는 누적 60분 중 먼저 도달한 한도**에서 멈춘다. 재개해도 합산한다. 미달·증거 부족은 미완료로 남기고 마지막 검증판·원자료·재개 지점을 적는다.
- **05**는 다른 시험자가 새 세션과 다른 유효한 입력으로 게임·에디터·헤드리스·코드 재실행을 교차 검증한다. 네 실경로와 전환 16조합을 재현하고, 같은 장비에서 전송별 원자료로 p95를 다시 계산한다. 처음 보는 관람자가 스스로 고른 시점에 실제 Codex로 개입하고 본인의 말로 결과를 설명한다. 공통 기술, 관람 경험, 표현 품질, 엔진 기여와 재사용, 동작과 성능을 각각 판정한다. [기술 데모 규칙](../../../rules/technical-demos/README.md)에 따라 빠진 실기·대화·독립 관찰은 미완료다.
