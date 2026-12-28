# 02 Max · 공개 API로 제작하는 에디터 패널

[공개 타입과 세 가지 구성](panel-contract.ts) · [독립 제작 인수표](panel-acceptance.ko.md) · [03 통합 구현 요청](panel-development.ko.md) · [01 분석](panel-analysis.ko.md) · [26종 근거](panel-inventory.ko.md)

2026-12-27 · 기준 `29c74fa5` · 이 문서는 후속 구현의 계약이다. 새 진입점과 세 패널의 구현은 [03 결과](panel-results.ko.md)에 기록했다. [기존 v3 도구 계약](contract-tools.ko.md)에서 열린 에디터와 외부 제작물의 연결 부분을 구체화한다. 기존 26종과 저장된 프로젝트를 유지한다.

## 결정

AI는 **표현을 만드는 `ui.tool`과 필요한 관측·동작을 담은 `Plan`**을 작성한다. 사용자는 기존 에디터의 공유 파일 가져오기와 **도구**에서 완성된 패널을 연다. 호스트는 그 인스턴스에 허용된 입력만 공급한다. 패널이 요청한 효과는 실제 소유자가 다시 검사해 처리한다. 기존 React와 CSS, GPU 장면, 캔버스, 문서 이력은 계속 사용한다.

| 검토한 방법 | 독립 표현 | 현재 데이터 연결과 권한 | 공유·복원 | 결정 |
| --- | --- | --- | --- | --- |
| 전문 패널의 슬롯을 추가 | 내장 JSX에 의존 | 어댑터가 정한 범위 | 기존 호스트 필요 | 기존 판본에 유지 |
| `definePanel.rows`의 컨트롤과 바인딩을 계속 확장 | 단순 속성 양식에 적합 | 종류별 분기 증가 | 기존 공유 파일에 적합 | 기존 일반 패널에 유지 |
| `defineTool` 컴포넌트에 편집기 객체 전달 | React로 자유롭게 작성 | 접근·수명·효과를 각 컴포넌트가 처리 | 실행 구현이 별도로 필요 | 신뢰된 프로젝트의 기존 연결만 유지 |
| **v3 도구 정의 + 검증된 관측·명령 연결** | 동일한 정의로 양쪽 Foundation을 사용 | 문서·선택·실행별로 범위를 좁힘 | 정의와 연결을 데이터로 검사 | **신규 세 패널의 공통 경로** |

[헌법 3.9~3.12와 15.1](../../../../rules/constitution/README.md#39-built-in-by-composition)에 따라 새 시각 언어나 패널별 컴파일러를 도입하지 않는다. `Plan`은 열거된 자원과 효과를 고르는 데이터다. 배열 계산, 레이아웃, 조건, 이벤트 표현을 중복 정의하지 않는다. 01에서 원본 복사 26건 모두 등록됐어도 독립 제작 근거로 쓸 수 없었던 이유는 [기존 판정표](panel-inventory.ko.md#제작-방식-판정)에 남겼다.

## 1. 공개 경계

| 위치 | 확정한 책임 |
| --- | --- |
| `everlight-engine/ui`, `everlight-engine/ui/authoring` **기존** | `ui.define/use/tool/when/repeat/compute/derive`로 구성하고 `ui.emit/request`로 출력과 효과를 구별한다. `ui.pack`과 `restore`로 의존성을 고정한다. [실행기](../../../../packages/engine/src/ui/run.ts#L26)의 `UIHost`와 세션을 사용한다. 에디터 전용 이름과 세션 탐색을 코어에 추가하지 않는다. |
| `everlight-engine/composition`과 월드 API **기존** | `timeline`, `telemetry`, `explainCause`, 필드와 단위 검사, 월드 검증과 카메라 계산을 재사용한다. 같은 문서로 두 번째 시뮬레이션을 만들어 현재 실행 관측을 대체할 수 없다. |
| **신규** `@everlight/editor/panels` | AI와 내장 제작자가 쓰는 데이터 전용 진입점이다. [정확한 타입](panel-contract.ts)을 내보낸다. `panelPorts`, `defineBoundPanel`, `readBoundPanel`, `writePanelKit` 네 연산은 등록·마운트·실행 없이 `Result`를 반환한다. |
| `@everlight/editor/project`, `@everlight/editor/session` **확장** | 앞의 네 연산을 프로젝트 진입점에서도 재수출한다. `registerProjectTools(entries, panels = [], boundPanels = [])`의 세 번째 인자와 기존 라이브러리 가져오기가 같은 검사를 거친다. 초기 `tools`와 재개방 `toolsForProject`에서 같은 프로젝트 정의를 공급한다. 월드가 없는 `ProjectCanvas`에는 문서 패널을 임의 장착하지 않는다. |
| `@everlight/foundation`, `@everlight/foundation/tools` **기존 기반 확장** | 접근 가능한 UI 부품과 표현을 제공한다. 내장 패널·편집기·특정 월드에 의존하지 않는다. 사용자 Foundation은 이 패키지를 설치하지 않아도 된다. |
| **호스트 내부** | 활성 문서·선택·실행·뷰의 실제 참조, 구독, 초안, 적용, 승인, 파일, 렌더링 자원, 영수증을 소유한다. `Editor`, `Scene`, `Sessions`와 권한 객체는 패널 제작용 공개 API에서 제외한다. |

**작성 경로.** 읽기와 요청을 합성한 `Plan`을 `panelPorts(plan)`에 넘긴다. 성공 결과의 `inputs, outputs, effects`를 `ui.tool`에 그대로 펼친다. 구성한 정의와 의존성만 `ui.pack`으로 묶고 `defineBoundPanel`로 검사한다. `writePanelKit([panel])`의 성공값은 UTF-8 JSON 문자열이다. `readBoundPanel`은 단일 외부 객체에 작성 때와 동일한 검사를 수행한다. 공유 파일 전체의 파싱과 검토는 기존 `readKit`과 가져오기 경로가 맡는다.

```ts
// 03 대상 API를 설명하는 축약 예. take는 Result 실패를 호출자에게 전달한다.
const plan = {
  reads: {
    tower: { op: 'selection.feature' },
    camera: { op: 'view.target' },
  },
  focus: { feature: 'tower', view: 'camera' },
} satisfies Plan

const ports = take(panelPorts(plan))
const tool = ui.tool({
  id: 'look-at', version: 1, ...ports,
  body: ui.when('permitted', ui.input('status', 'canFocus'),
    ui.control('go', {
      role: 'button', name: '선택한 구조물 보기',
      outputs: { activate: ui.request('focus', {}) },
    }),
  ),
})
const bundle = take(ui.pack([ui.ref('team', tool.id, tool.version)], {
  catalog: { team: [tool] }, releases: { team: '1.0.0' },
  providers: [{ ...ports.effects.focus, target: 'editor', build: '1' }],
}))
const panel = take(defineBoundPanel({
  kind: 'everlight.panel', schema: 1, id: tool.id, version: tool.version,
  title: '구조물 보기', size: [320, 180], plan, bundle,
}))
const json = take(writePanelKit([panel]))
```

제품 예제는 권한이 없거나 뷰가 없으면 `status.canFocus`로 동작을 숨기거나 비활성화한다. 감춘 버튼의 출력도 동일한 검사를 거친다. 예제 패키지명·패널 ID·라벨로 접근 가능 여부를 결정하지 않는다.

## 2. 관측을 합성하는 규칙

[타입 파일의 `plans`](panel-contract.ts)는 세 패널의 기준 입력이다. `reads`의 키는 제작자가 정한다. 값의 참조는 같은 계획 안의 **이름**이며 선언 순서에 의존하지 않는다. [기존 필드](../../../../packages/editor/src/panels/controls.ts)와 [연결 검사](../../../../packages/editor/src/panels/bindings.ts)를 활용한다.

| 읽기 연산 | 입력과 허용 범위 | `Sample.value`와 판정 |
| --- | --- | --- |
| `selection.entity` | `canvas/workspace/tool` 중 한 범위. 공개 대상 입력 `target`의 연결, 명시적 고정, 범위 선택 순서 | 엔티티 ID. 고정 대상 소실 시 `empty`. 문서에 같은 ID의 구조물이 있어도 대체하지 않는다. |
| `selection.feature` | 기존 캔버스 객체의 고정·추적 대상 | 구조물 ID. 대상 미선택은 `empty`다. 엔티티 포트와 서로 연결할 수 없다. |
| `run.number` | 엔티티 읽기 이름, 컴포넌트와 선택적 하위 경로 | 해당 실행 기준본에서 해석한 유한 수. 다른 판본의 초깃값으로 채우지 않는다. |
| `run.events` | 같은 엔티티 읽기 이름, `limit`은 정수 1~32 | 최신순 `EventWindow`. 보유 구간 안에서 대상 일치 후 제한한다. 키는 세대와 순번에 고유하다. |
| `run.cause` | `run.number` 읽기 이름 | 같은 값에 대한 `coverage`, 누락 수와 원인 보고에 포함된 해당 필드의 확정 변경만 반환한다. `candidate/discarded` 제외. 누락된 인과 경로를 추정하지 않는다. |
| `run.metrics` | 동일 실행 전체에 대한 별도 관측 권한 | 단계·평가·변경·출력·실패·누락 횟수. 개별 엔티티 수치로 표시하지 않는다. |
| `feature.number` | `selection.feature` 이름과 등록된 수치 필드 | 대상에 존재하는 값·단위·최소·최대. 종류상 없는 필드는 `unsupported`다. |
| `world.parameter` | [등록된 월드 수치 경로](../../../../packages/editor/src/model/parameters.ts) | 같은 형식의 월드 공통 값. 미등록·색상 경로는 이 연산에서 거절한다. 활성 조건은 원본 검사기와 같다. |
| `view.target` | 인스턴스 설정 `view`로 고른 같은 문서·캔버스의 연결된 가시 편집 뷰 | 공개 뷰 ID. 미지정은 `empty`다. 사라진 뷰 대신 첫 뷰를 고르지 않는다. |
| `document.revision` | 현재 문서 | 편집 판본 정수. 문서를 바꾸면 판본이 같아도 이전 관측은 폐기한다. |
| `play.instances` | `document.revision` 이름 | 같은 문서에서 이미 생성된 허용 사본만 `Player[]`로 반환한다. `different`는 기준 판본 불일치다. 화면 밖에 있던 미생성 플레이는 그대로 둔다. |

**값과 출처.** 각 읽기 이름은 하나의 `record` 입력이다. `Samples<P>`가 별칭별로 연산과 값의 타입을 연결한다. 호스트는 발행 전에 `ready`와 `state`의 일치, 성공 시에만 존재하는 `value`와 모든 하위 필드를 확인한다. [`Sample<T>`](panel-contract.ts)의 `state, ready`는 필수이고 `value`는 성공할 때만 있다. `empty`는 선택 없음, `stopped`는 공유 실행 없음, `unsupported`는 타입·기능 부재, `unavailable`은 읽을 수 없음이다. 권한이 없는 대상의 존재·개수·이름을 노출하지 않는다. 목록 0건, 미수집, 숫자 0은 서로 다른 상태다. `run.cause`는 수집 꺼짐을 `coverage=disabled`로, `run.metrics`는 미수집을 `unavailable`로 반환한다. 전체 집계를 허용하지 않으면 일부 대상의 수치로 전체 합계를 추정하지 않는다.

**타입과 시계.** `panelPorts`는 문자열·부울·유한 수·정수·레코드·목록을 [Port](../../../../packages/engine/src/ui/definition-types.ts)로 펼치고 `value`만 선택 속성으로 둔다. 판본·건수·시각은 음이 아닌 안전 정수다. `tick`은 실행 시작 기준 µs다. 초 단위 경계에서 엔진의 틱 변환을 한 번 적용한다. 선택은 `selection`, 편집 필드는 `document`, 실행과 사본은 `simulation`, 뷰는 `view` 시계를 사용한다. 단위와 허용 범위는 등록된 스키마에서 얻는다. `Port.unit`은 식별자만 허용하므로 표시 기호는 `NumberField.unit` 문자열에 담는다. 명령의 단위 검사는 호스트의 원본 스키마를 사용한다. `EventRow.value`는 허용된 이벤트 값만 JSON으로 직렬화한 문자열이다. 객체 경로는 등록된 필드로만 내려간다.

**표본 일치.** 호스트는 프로젝트·문서 세대, 편집 판본, 선택 범위와 세대, 실행 세대와 시각, 접근 판본을 내부에서 붙인 뒤 같은 발행 경계에서 얻은 값들을 한 번에 `session.update`한다. 필요한 출처만 검사한다. 서로 다른 시계는 명시한 대상·기준 판본으로 관계를 맺을 때만 결합한다. 실행과 편집본의 차이는 표시할 정보다. 같은 ID를 이유로 둘의 수치를 덮어쓰지 않는다. 캡처 중 관련 출처가 바뀌면 해당 결과를 게시하지 않는다.

**기록 범위.** [Playback](../../../../packages/editor/src/panels/playback.ts#L55)의 최근 32건에 세대별 단조 순번과 전체 밀려난 건수를 붙인다. 전체 기록을 허용한 경우 `retained, omitted, matching`은 각각 보유 건수, 밀려난 건수, 제한 이전에 일치한 건수다. 이 버전에서 `run.events`는 해당 실행의 보유 구간과 대상 기록을 모두 읽을 수 있어야 한다. 일부만 허용되면 창 전체를 `unavailable`로 둔다. `run.cause.omitted`와 `run.metrics.omitted`는 별도의 엔진 수집기 기준이다.

## 3. 입력과 동작

`panelPorts`는 모든 계획에 `status: Status`를, 편집 계획에만 `draft: Draft`를 더한다. 이름은 예약한다. 필드별 원문은 문자열로 유지한다. 권한이 없으면 해당 원문·진단도 없앤다. 표시 값은 읽기에서만 얻는다. `draft.fields`의 키는 `edit.fields`와 같고 필드마다 수정 가능 여부를 `canEdit`로 공급한다. 읽기만 허용하면 현재 값은 읽기 포트에 남고 원문과 오류는 빈 문자열이다. 입력이 잘못되어도 수정 가능한 필드는 열어 둔다. `canApply`는 변경된 필드가 하나 이상이고 모두 유효하며 권한과 기준 판본이 맞을 때만, `canFocus`는 선택·뷰·권한이 모두 유효할 때만 참이다. 해당 요청을 점유한 동안 중복 동작은 비활성화한다. 시점에 따라 권한이 바뀌면 확정 검사에서 다시 거절할 수 있다.

| 경로 | 선언과 인자 | 효과 소유자·실패 경계 |
| --- | --- | --- |
| `ui.emit('edit', {field,raw})`, `ui.emit('cancel', {})` | `edit.fields`에 명시한 수치 읽기 이름과 원문 또는 빈 객체 | 인스턴스 초안만 변경한다. 첫 변경이 문서·판본·대상을 고정한다. 취소는 쓰기 0회다. |
| `ui.emit('refresh', {})` | `play.instances`가 있는 경우만 허용 | 이미 가진 관측을 갱신한다. 재생을 생성·시작·진행하지 않는다. |
| `ui.request('apply', {})` | 편집 계획, 유효하며 변경된 필드에 대한 권한 | 호스트가 원문·범위·단위·대상·판본을 다시 확인하고 한 [문서 계획](../../../../packages/editor/src/model/edit.ts#L91)으로 전부 확정한다. 한 번의 실행 취소로 전부 복원한다. |
| `ui.request('focus', {})` | `focus.feature`와 `focus.view`가 참조하는 현재 대상 | 지정된 편집 뷰의 카메라만 움직인다. 월드·선택·다른 뷰·재생 시계를 변경하지 않는다. |
| `ui.request('restartLatest', {key})` | `restartLatest.instances`가 발행한 현재 행 키 하나 | 현재 문서의 최신 확정본으로 해당 사본만 교체한다. 개인 배치와 편집 이력은 그대로 유지한다. |

각 명령은 정확히 `ui.ref('editor', 명령명, 1)`, 제공자 `{target:'editor',build:'1'}`을 사용한다. 해당 계획에 필요한 명령만 `effects`에 들어간다. `emit`은 위 로컬 출력 전용이다. `emit`으로 호스트 쓰기를 연결하지 않는다. 인자 생략은 이벤트 전체 전달이므로 빈 인자도 `{}`로 명시한다. `links`만으로 실행 연결이 생긴다고 가정하지 않는다.

**허용 범위.** 호스트는 현재 사용자의 프로젝트·문서 접근 범위와 소유자가 허용하는 자원, 계획에서 요구한 읽기·동작의 교집합만 연결한다. 확인되지 않은 권한은 닫아 둔다. 적용은 변경된 모든 필드의 편집 권한을 요구한다. 뷰 조작과 사본별 재시작 권한은 문서 편집 권한과 독립적이다. 권한을 줄일 때는 이전 입력을 먼저 차단하고 값을 지운 뒤 남은 범위로 다시 연결한다.

**단일 소유자.** 입력은 `입력 장치 → 세션 → UIHost.allowed → UIHost.request → 소유자 → 영수증 → 새 관측` 경로를 한 번만 탄다. 같은 동작을 React 핸들러에도 달지 않는다. 실제 쓰기는 `live`이고 현재 인스턴스에 권한이 있을 때만 허용한다. `sample/play`의 로컬 이벤트는 격리한 초안에서만 처리한다. `design/history`는 입력 대상을 만들지 않는다. `prediction`은 준비 단계에서 `ui.unsupported`로 끝난다. 읽기·렌더·복원·단순 포커스 변경은 쓰기를 발생시키지 않는다.

**인자와 세대.** 문서 ID·판본, 선택·뷰·사본 세대, 접근 판본은 호스트가 당시 발행한 값과 대조한다. 제작 코드에서 보낸 경로·권한·판본으로 덮어쓸 수 없다. `key`는 같은 인스턴스의 현재 행 집합에서만 해석하며 권한이 아니다. 사용자의 누름과 확정 사이에 관련 대상·세대·권한이 바뀌면 해당 입력을 취소한다. 선택이 A→B→A로 돌아와도 첫 누름은 무효다.

**접수와 완료.** [현재 실행기](../../../../packages/engine/src/ui/run.ts#L405)의 `dispatch.ok`나 `release()===true`는 실제 변경 성공을 뜻하지 않는다. 호스트가 매 마운트에 고유 ID를 발행하고 `Effect.id`별 `Receipt`를 기록한다. 입구에서 같은 ID·같은 요청은 기존 결과를 돌려주고 다른 인자로 재사용하면 거절한다. 서로 다른 요청이 같은 변경을 동시에 점유하면 두 번째는 `busy`다. 확정 전 `pending`, 성공한 확정만 `applied`, 조건 불일치는 `rejected`, 준비·설치 실패는 `failed`다. 동기 결과도 같은 표를 따른다. 완료는 UI 발행이 끝난 뒤 알리고 UI 상태만 먼저 성공으로 바꾸지 않는다.

**실패와 복구.** 대상·판본 충돌은 초안과 근거를 보존하되 새 대상에 자동 적용하지 않는다. 취소 후 다시 편집한다. 권한 철회 시 민감한 값과 초안을 즉시 폐기한다. 재시작은 [현재 설치 경로](../../../../packages/editor/src/host/sessions.ts#L68)를 준비와 교체로 구분한다. 준비 중에는 현재 사본을 유지한다. 교체 직전 문서·사본·세대·권한을 다시 검사하고 성공 시 새 기준본·시계·기록·세대를 함께 공개한다. 실패하면 준비 자원만 해제한다. 이미 확정한 결과는 원래 요청에 귀속하고 새 인스턴스에 재전달하지 않는다.

## 4. 원본 검사와 수명

1. **검사 순서.** 순수 데이터와 크기 → 엄격한 스키마 → ID·판본·의존성 → 읽기 그래프 → UI 포트와 모든 하위 효과 → 제공자 고정 → 등록 충돌 순이다. 오류는 `Result.error.code`와 원본 경로로 돌려준다. 실패한 묶음은 전체 등록·배치·파일 변경 0건이다.
2. **식별과 합성.** 패널 ID·제목·크기·판본은 [기존 키 규칙](../../../../packages/editor/src/panels/definition.ts)을 따른다. 읽기 이름은 같은 키 문법을 사용한다. 중복·예약명·미해결 참조·순환·연산별 대상 타입 불일치·중복 편집 필드를 거절한다. 버전 1에서는 `selection.entity`, `selection.feature`, `view.target`을 종류별 한 개까지 두고 각 대상은 설정·연결로 선택한다. 패널 하나에 읽기 1~128개를 허용한다. 이름을 다시 매길 때 내부 참조도 함께 바꾼다. 입력은 계획별 한 생산자, 명령은 한 소유자다. 함수는 계획과 UI 데이터를 반환하므로 다시 합성하고 파생할 수 있다.
3. **전이 의존성.** 묶음은 정확히 한 개의 `tool` 루트를 갖고 루트 ID·판본이 패널과 일치한다. 잠금에는 도달 가능한 UI 원본과 필요한 승인 제공자만 있다. [기존 포트 검사](../../../../packages/engine/src/ui/definition-values.ts)에 더해 외부 계약에서 타입·필드·단위·시계·선택 여부와 요청 인자를 닫힌 목록으로 검사한다. 해결한 루트의 세 포트 집합은 `panelPorts` 결과와 같아야 한다. 자식 위젯은 루트로 출력만 전달한다. 중첩 직접 요청, 임의 실행 제공자, 내장 패널 참조와 숨은 우회 경로를 거절한다.
4. **신뢰와 연결.** `readBoundPanel`은 순수 데이터와 묶음 내부의 일관성까지만 검증한다. 성공해도 실행 권한은 없다. 수신 호스트가 검증한 순수 UI 정의와 승인한 제공자·릴리스로 로컬 잠금을 구성한다. 저장된 제공자 목록을 권한으로 채택하지 않는다. `restore(saved,approved)`로 대조하고 `ui.compile`에 빈 배열이라도 승인 제공자 목록을 명시한다. 제공자 지원과 사용자의 실행 권한은 별개다. 지원 자체가 없으면 등록 거부, 권한만 없으면 허용된 읽기와 상태만 연결한다.
5. **인스턴스 수명.** 이동·도킹은 같은 인스턴스를 유지한다. 이동으로 선택 범위가 바뀌면 해당 구독만 다시 연결한다. 복제는 다른 초안·발행 ID를 받는다. 같은 위치의 정의·판본 교체, 닫기, 프로젝트 변경과 권한 철회 시 옛 구독·입력·행 키를 폐기하고 `revoke` 후 정리한다. `invalidate`는 값 제거를 보장하지 않는다. 재승인에는 새 세션이 필요하다.
6. **시간과 입력.** 공유 실행은 관측만 하고 실행 소유자 수에 넣지 않는다. 사본 목록은 열기·명시적 새로고침·사본의 생성/교체/종료·기준 판본/권한/상태 변경에만 캡처한다. 흐르는 시간이나 렌더 프레임만으로 행 전체를 다시 보내지 않는다. 사본 시각은 캡처 값으로 표시한다. 관련 없는 프레임 갱신으로 버튼 누름이 취소되는 [현재 세대 계산](../../../../packages/engine/src/ui/run.ts#L246)을 피한다. 초점·편집도 필요한 값이 바뀔 때만 발행한다.

## 5. 저장과 호환성

| 경로 | 결정 |
| --- | --- |
| `everlight.panel` 스키마 1 | [`BoundPanel`](panel-contract.ts) 한 개에 신원, 크기, 계획과 고정 묶음을 저장한다. 전용 `renderer/adapter/presentation/from`, 임의 모듈·콜백, 관측값·초안·승인·영수증·실행 핸들은 저장하지 않는다. |
| `everlight.library` | 기존 `panels, canvases, requires, inputs`를 유지한다. 새 `boundPanels` 배열이 하나 이상 있으면 v2, 없으면 기존 v1을 출력한다. 단독 작성기의 기존 배열은 비어 있다. [읽기·검토·내보내기](../../../../packages/editor/src/panels/library.ts)는 두 목록의 ID·판본 충돌을 함께 검사한다. |
| `everlight.editor` | 독립 파일의 `notes.boundPanels`가 있으면 v3를 쓴다. 기존 v1·v2를 그대로 읽고 새 데이터가 없으면 기존 선택 규칙을 유지한다. `workspace.objects`는 기존 `inspector` 바탕, `notes.tools`는 실제 공개 ID·판본·설정이다. 전용 구조물 인스펙터를 호출하지 않는다. |
| `everlight.authoring` 및 개인 복원 | 내부 라이브러리가 v2일 때만 외부도 v2로 쓴다. `documents`의 월드별 연결과 기존 프로젝트 ID, 읽기 전용·충돌 검사, [데스크톱 4 MiB 한도](../../../../desktop/project-io.cjs#L298)를 유지한다. 프로젝트에 동일 원본이 있으면 개인 배치에서 생략하고 재개방 시 먼저 프로젝트 정의를 해결한다. |

기존 `panels`와 `boundPanels` 합계는 기존 256개 한도 안에서 센다. 새로운 파일의 알 수 없는 필드·버전, 같은 ID·같은 버전의 다른 내용, 내장 ID 선점은 거절한다. 동일 내용의 재가져오기는 무변경, 같은 프로젝트 ID의 다른 판본은 공존한다. 판본 생략으로 이전 배치를 최신으로 올리지 않는다. 내보내기와 복원은 도구와 캔버스 의존성을 재계산하고 새 형식의 참조를 버리지 않는다. 구버전 리더에 맞춘 자동 강등은 없다.

[공개 레지스트리](../../../../packages/editor/src/model/registry.ts) 안에서만 새 정의를 공통 표시 항목으로 변환한다. 장착은 하나의 공통 v3 뷰를 사용한다. `view` 설정은 현재 배치의 뷰 참조이며 복제·가져오기 시 객체 ID와 함께 변환한다. 대상이 누락되면 미지정으로 두고 재선택하게 한다. 특정 패널 ID, 예제 이름, React 전용 분기를 추가하지 않는다.

## 6. Everlight Foundation의 책임

- **기본판**은 토큰·간격·숫자와 단위·버튼·초점·접근성, 오류와 수집 상태를 표현한다. [기존 부품](../../../../packages/foundation/src/index.ts)과 [도구 함수](../../../../packages/foundation/src/tools.ts)를 우선 사용한다. 필요한 공통 함수는 `@everlight/foundation/tools`의 `valueField`, `draftField`, `recordList`로 정한다. 각각 표기할 값과 단위, 원문과 오류·편집 출력, 키가 있는 행과 행 표시용 `Part`를 받아 `Part`로 돌려준다. 함수 안에서 에디터 데이터를 읽지 않는다. `draftField`의 `edit` 입력은 `ui.emit('edit', {field:ui.constant(field), raw:ui.event('raw')})`로 전달한다. `recordList`는 `ui.repeat`를 사용하고 행마다 같은 출력 계약을 유지한다.
- **사용자판**은 같은 `PanelPorts`를 받아 별도 정의와 스타일을 합성한다. 예컨대 목록 대신 시간 순서를 강조한 표시를 쓸 수 있다. 행 키와 읽기 상태, 입력 의미, 오류 구분과 키보드 경로는 유지한다. 명령·권한을 추가할 수 없다.
- **웹 호스트**는 공통 DOM·React 연결과 CSS로 렌더링한다. 전용 JSX를 자리 이름으로 가져오지 않는다. 필요한 설명은 접근성 이름·도움말에 두고, 보이는 버튼은 글자 또는 아이콘 한 가지를 사용한다. 숫자·단위·동작 열을 맞추고 별도 페이지와 패널 제작 화면을 추가하지 않는다.

공개 API가 모든 파일·임의 명령·GPU 장면 생성을 허용하는 것은 아니다. 계획 승인, 번역 파일 반입, 편집기 전체 진단, 새 뷰 생성 등 01에서 찾은 나머지 역량은 이번 세 패널이 요구하지 않는다. 기존 기능을 보존하고 독립 제작 근거가 생긴 범위만 다음 계약으로 확장한다.
