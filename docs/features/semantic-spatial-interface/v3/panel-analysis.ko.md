# 내장 패널 없이 새 도구를 만드는 데 필요한 공개 역량

[26종별 동작과 근거](panel-inventory.ko.md) · [공개 API 실험](panel-audit.mjs) · [원자료](evidence/panels/audit.json) · [기존 v3 합성 연산](contract-source.ko.md#아홉-합성-연산) · [진행 기록](progress.ko.md)

**01 Ultra · 2026-12-27 · `feat/interface-v3-03` · 기준 `574e3024`**

**가장 먼저 공개할 것은 현재 선택, 허용된 데이터의 출처와 판본, 변경을 요청하는 방법이다.** AI가 이를 사용해 처음 보는 도구를 만들고, 같은 데이터 연결을 Everlight와 사용자 양쪽이 각자의 UI로 표현할 수 있어야 한다. 기존 26종은 필요한 기능과 실패 조건을 찾기 위한 표본이다. 이 분석으로 전면 재작성이나 새 제작 화면을 권하지 않는다.

## 먼저 가능한 일과 막힌 일

Boreal Reach에서 **캔버스 → 패널 공유 → 공유 파일 가져오기**로 [첨탑과 하늘](evidence/panels/spire-weather.library.json)을 등록한 뒤 **도구**에서 연다. [전체 코드](panel-example.mjs)는 `@everlight/editor/project`의 `definePanel`과 `exportKit`만 사용한다. 기존 선언·슬롯·전용 React 컴포넌트를 가져오지 않는다.

```ts
import { definePanel } from '@everlight/editor/project'

const reading = (id: string, label: string, source: 'feature' | 'parameter', field: string) =>
  ({ id, label, kind: 'value' as const, binding: { source, field } })

const watch = definePanel({
  id: 'spire-weather', title: '첨탑과 하늘', size: [360, 360],
  rows: [
    reading('height', '선택 높이', 'feature', 'height'),
    reading('clouds', '구름량', 'parameter', 'environment.clouds'),
    { id: 'haze', label: '안개', kind: 'number', step: 0.01,
      binding: { source: 'parameter', field: 'environment.haze' } },
  ],
})
```

`reading`은 예제에 정의한 `value` 행 생성 함수다. 선택을 바꾸면 높이의 대상만 바뀐다. 구름량과 안개는 월드 공통이다. 실제 Chrome에서 선택 연동, 안개 변경과 취소, 오래된 초안 거절, 다른 프로필에서 배치 복원을 확인했다. [실제 화면](evidence/panels/spire-weather.png) · [실험 절차](panel-inventory.ko.md#재현)

여기에 **선택한 첨탑을 현재 뷰에서 확대**하는 버튼을 더하면 `binding.source = 'focus'`가 `invalid_value`로 거절된다. [현재 버튼](../../../../packages/editor/src/panels/interaction.ts#L45)은 엔티티 이벤트와 실행 재시작을 지원한다. [기존 뷰포트](../../../../packages/editor/src/ui/Viewport.tsx)는 초점을 이동할 수 있다. 버튼 모양을 더 만들어도 어느 뷰의 카메라를 누구의 권한으로 바꿀지는 정해지지 않는다.

### 기존 26종을 다시 판정한 결과

- **24종**의 기본 선언에는 이름 붙은 슬롯 96개가 있다. 내부 컨트롤과 문구를 전용 React 코드가 만든다. 슬롯의 순서·존재 여부는 선언으로 수정할 수 있다. 예를 들어 [실행 정보](../../../../packages/editor/src/ui/Special.tsx#L290)의 뷰별 측정값 중 한 항목만 골라 다른 표에 붙이는 공개 경로는 없다.
- **구조물 인스펙터**는 필드와 일부 동작을 실제로 합성한다. 같은 8개 행을 새 ID로 선언하면 전용 이동·초점 경로가 사라진다. `presentation`까지 직접 작성해 기존 렌더러를 불러도 삭제 메뉴는 원본 ID에 묶인다.
- **환경 속성**은 동일한 행으로 일반 패널 선언을 재구성할 수 있다. 이 판정은 ID와 명령 순서를 제외한 데이터 동등성이다. 전체 동작을 재작성한 실험과 구별한다.
- [내장 도구와 프로젝트 도구](../../../../packages/editor/src/ui/Tools.tsx#L159)는 접근 범위가 다르다. `defineTool`로 등록한 React 컴포넌트에는 `id, properties, configure`가 주어진다. 내장 컴포넌트는 `editor, scene, sessions, tool, reveal`도 받는다. 외부 프로젝트가 직접 소유한 데이터를 주입할 수는 있어도 현재 열린 에디터의 데이터와 권한이 자동으로 연결되지는 않는다.

## 공개할 위치와 책임

[헌법 3.9~3.12](../../../../rules/constitution/README.md#39-built-in-by-composition)는 기능 제공자가 달라도 같은 합성·검증 경로를 쓸 수 있도록 요구한다. **제작 역량은 공유하고 접근 범위는 사용자·문서·실행별로 제한한다.** 아래 표의 추가 공개 항목은 02에서 검토할 후보이며 현재 호출 가능한 함수명이 아니다.

| 소유자 | 오늘 재사용할 것 | 부족한 것과 지켜야 할 경계 |
| --- | --- | --- |
| 엔진의 도메인 모듈 | [월드와 카메라](../../../../packages/engine/src/world.ts), [컴포넌트·계획·실행](../../../../packages/engine/src/composition/index.ts), [신호](../../../../packages/engine/src/signals/index.ts), [문서](../../../../packages/engine/src/authoring.ts), [컨텍스트](../../../../packages/engine/src/context-tools/index.ts), [위임](../../../../packages/engine/src/interface/index.ts) | 이미 가진 문서로 계산·검증·실행할 수 있다. 관측값의 타입·단위·범위·출처와 명령의 제약을 재사용할 수 있게 노출한다. 엔진 코어에 에디터의 탭·메뉴·패널 이름을 넣을 이유는 없다. |
| 엔진의 공통 UI 기반 | [`everlight-engine/ui`](../../../../packages/engine/src/ui/definition.ts#L62)의 정의·변환·이벤트·실행, [문서 편집·묶음](../../../../packages/engine/src/ui/authoring.ts), [허용된 관측 공유](../../../../packages/engine/src/ui/observation.ts) | 입력과 출력을 기술하고 연결을 검사한다. `observeInterface`는 제공된 연결·대상을 다룬다. 모든 에디터 데이터를 조회할 수 있는 통로로 가정하지 않는다. |
| 에디터의 **공개 호스트 API** | [프로젝트 등록](../../../../packages/editor/src/project.ts), [기존 바인딩](../../../../packages/editor/src/panels/bindings.ts), [편집 계획](../../../../packages/editor/src/model/edit.ts), [인스턴스 소유권](../../../../packages/editor/src/panels/definition.ts), [캔버스](../../../../packages/editor/src/model/canvases.ts) | 현재 열린 문서·선택·실행 사본·뷰에 허용된 읽기와 요청을 연결한다. 판본·권한 재검사, 실제 변경, 파일 접근, GPU 자원, 구독 해제를 책임진다. `Editor`나 `Scene` 객체 전체를 넘기지 않는다. |
| Everlight Foundation | [토큰·버튼·수치·미터](../../../../packages/foundation/src/index.ts), [필드·검사 양식](../../../../packages/foundation/src/tools.ts), 웹의 기존 입력·스타일 기능 | 값과 상태를 표시하고 키보드·포커스·접근성·오류·초안 상호작용을 일관되게 제공한다. 목록·표·트리·그래프·시간축은 반복되는 사용 근거가 있을 때 합성한다. 저장과 승인 권한을 갖지 않는다. |
| AI 또는 프로젝트 | [일반 패널 선언](../../../../packages/editor/src/model/registry.ts#L56), [위젯 연결](../../../../packages/editor/src/panels/widget-tool.tsx), 자체 함수·React·CSS | 필요한 데이터와 동작, 정렬·필터·단위·표현과 저장할 설정을 고른다. 같은 입력에 자체 Foundation을 대체할 수 있어야 한다. 공유 파일에는 콜백이나 세션 핸들을 넣지 않는다. |

React를 계속 사용해도 된다. [`widgetDocument`](../../../../packages/editor/src/panels/widget-document.ts)는 프로젝트가 준비한 샘플에 위젯을 연결하며, [`definePanel`](../../../../packages/editor/src/model/registry.ts)는 에디터가 아는 일부 필드를 실제 월드에 연결한다. **두 경로 사이에서 빠진 것은 사용자가 고른 위젯에 현재 에디터의 허용된 관측과 명령을 공급하는 연결이다.** 이 연결을 검증하기 전에 두 선언 형식을 통합하거나 새 레이아웃 언어를 만들 필요는 없다.

### AI가 먼저 찾을 공개 진입점

| 작업 | 현재 사용할 수 있는 API | 호스트에서 연결할 정보 |
| --- | --- | --- |
| 선택한 대상의 초기값·실행값 표시 | `@everlight/editor/project`의 `definePanel`, `registerProjectTools`, `exportKit`, `readKit` | 일반 패널의 닫힌 바인딩 목록 밖에서도 현재 선택을 읽고 타입에 맞는 필드를 찾을 방법 |
| 규칙 분석과 실행 관측 | `everlight-engine/composition`의 `componentsOf`, `compileGame`, `timeline` | 새 실행을 만들지 않고 활성 실행의 승인된 스냅숏과 보유 사건을 받는 연결 |
| 카메라 키와 시간 계산 | `everlight-engine`의 `cameraAt`, `frameIndex`, `setKey`, `Runtime` | 현재 뷰, 편집 시계와 해당 뷰에 한정된 초점·탐색 요청 |
| 문서와 신호 검증 | `everlight-engine/authoring`의 `declarationSource`, `everlight-engine/signals`의 `compileSignalsResult`, `editSignals` | 현재 문서의 원문 범위와 판본, 쓰기 권한, 검증 후 적용 결과 |
| 독립 문서·공동 검토 | `everlight-engine/context-tools`의 `openContextTools`, `everlight-engine/interface`의 `createDelegationHost`, `openDelegationRoom` | 이미 존재하는 소유자가 허용한 조회와 명령만 전달한다. 패널을 열 때마다 별도의 예산을 생성하지 않는다. |
| 표현과 출력 | `everlight-engine/ui`의 `ui`, `@everlight/foundation/tools`의 `panelForm`, `inspectionForm` | [UIHost](../../../../packages/engine/src/ui/run.ts#L26)의 입력·출력·요청 검사에 현재 세션을 연결한다. 원본에 실행 콜백을 저장하지 않는다. |

**찾을 수 있는지도 기능의 일부다.** 기존 CLI 색인에서 `@everlight/editor/project#definePanel` 조회는 `api.missing`이었다. 같은 소스로 [색인 생성기](../../../../packages/capability/src/main.ts)를 별도 출력 경로에 실행하니 `definePanel`과 `derivePanel`이 나타났다. `panelView`, `panelSlot`, `rowsOf`, `registerProjectTools`에는 요약이 없었고 `@everlight/foundation/tools`는 새 색인의 모듈 목록에도 없었다. 위 표의 함수들은 워크스페이스에서 실제로 가져올 수 있었다. 색인 누락과 런타임 기능 부재를 구분하고, 후속 공개 API에는 권한·수명·실패 예시와 함께 조회 시험을 둔다.

## 필요한 원자적 역량

하나를 빼면 새 패널이 어떤 의미를 잃는지 기준으로 나눴다. 아래 단위마다 새 함수를 만들자는 뜻은 아니다. 이미 있는 기능은 그대로 쓰고, 여러 패널이 공유하는 연결만 추출한다.

| 역량 | 최소 입력과 결과 | 현재 경로와 공백 |
| --- | --- | --- |
| 대상 탐색 | 문서·대상 종류 → 접근 가능한 ID, 필드·관계·출처·편집 가능 여부 | `componentsOf`, 필드와 파라미터 메타데이터를 재사용한다. 현재 에디터에서 허용된 부분만 열거할 수 있어야 한다. |
| 선택 해석 | 캔버스·도구·입력 포트 → 선택 대상과 연결·고정·추적 출처 | [엔티티](../../../../packages/editor/src/panels/game-tools.ts#L65)는 연결, 고정, 범위 선택 순이다. 구조물 선택과 섞지 않는다. 삭제된 고정을 다른 대상으로 바꾸지 않는다. |
| 값 읽기 | 대상·경로·데이터 출처 → 값, 단위, 기준 판본 또는 실행과 시각 | `feature/parameter/initial/computed/runtime`를 재사용한다. 없는 값·수집 꺼짐·권한 없음·오래된 값을 수치 0과 구별한다. |
| 변화 구독 | 허용된 조회와 인스턴스 수명 → 일관된 최신 관측, 무효화 통지, 해제 | 선택·대상·판본·권한이 바뀌면 옛 결과를 버린다. 읽기만으로 새 실행을 시작하거나 입력을 보내지 않는다. |
| 진단·이력 조회 | 출처·기간·필터 → 보유 구간, 개별 사건, 누락과 원인 근거 | 원문 경로, 계획 설명, 실행 캡처, 편집 작업 기록을 분리한다. 원인 미수집을 원인 없음으로 간주하지 않는다. |
| 초안과 검사 | 대상·기준 판본·제안 값 → 변경 차이, 필드별 사유, 취소 | [양식](../../../../packages/editor/src/panels/forms.ts)과 [미확정 입력](../../../../packages/editor/src/model/pending.ts)을 재사용한다. 입력 도중의 불완전한 문자열은 월드에 쓰지 않는다. |
| 문서 변경 확정 | 승인된 변경 묶음·판본 → 새 판본과 이력 또는 거절 | [기존 적용 경로](../../../../packages/editor/src/model/editor.ts#L764)를 사용한다. 한 항목이 실패하면 부분 적용하지 않는다. 월드·배치·독립 UI 파일의 이력을 분리한다. |
| 동작 요청 | 대상·형식화한 인자·요청 권한 → 접수·거절, 이후 결과 | 초점 이동, 실행 입력, 승인, 주문은 효과 소유자가 서로 다르다. 그리기·미리보기는 명령을 발행하지 않는다. |
| 실행과 뷰 연결 | 허용된 사본·뷰·시계 → 기준 판본, 현재 프레임, 읽기·조작 범위 | [공유 실행](../../../../packages/editor/src/panels/playback.ts)과 [독립 플레이](../../../../packages/editor/src/host/sessions.ts)를 구별한다. 읽기 구독과 시작·중지·재시작 권한을 분리한다. |
| 표면 수명 | 뷰와 표시 영역 → 부착·크기 변경·가림·분리 통지 | GPU 표면은 호스트가 소유한다. 화면이 가려지는 일과 패널 폐기를 구별한다. 마지막 소유자가 떠나면 자원을 회수한다. |
| 원문·파일 접근 | 허용된 문서 참조·원문 범위 → 검사 결과, 위치 이동, 가져오기·내보내기 요청 | 원문 열람, 변경, 파일 쓰기 권한은 각각 확인한다. 다른 판본의 같은 줄로 조용히 이동하지 않는다. |
| 인스턴스와 복원 | 정의 ID·판본, 배치 ID, 설정 → 새 인스턴스와 정리 책임 | 배치 이동은 기존 수명을 유지한다. 복제는 새 초안, 교체는 이전 작업 취소, 복원은 현재 권한으로 재연결한다. |

## 어떤 연산으로 조합할까

[기존 C01~C09](contract-source.ko.md#아홉-합성-연산)를 출발점으로 삼는다. **UI 정의에서 가능한 연산과 `definePanel.rows`에서 직접 가능한 연산은 다르다.** 아래의 데이터 결합·실행 연결은 도메인과 호스트에 남은 일이다.

| 연산 | 재사용할 공개 조각 | 새 패널에서 확인할 법칙 |
| --- | --- | --- |
| 정의·사용·포함·다시 공개 · C01/C03 | `ui.define/use/group/expose`, 일반 패널 포함 | 높이와 날씨를 함께 묶고 일부 입력만 다시 공개한다. 같은 정의 두 개가 한 초안이나 포커스를 공유하면 실패다. |
| 투영·변환·연결 · C02 | `ui.input/compute/bind`, 타입·시계·단위 검사 | 단위 변환은 명시한다. 문서 시계의 초깃값과 실행값은 서로 다른 열로 표기한다. 연결 이외의 임의 참조로 권한을 넓히지 않는다. |
| 키로 결합·필터·정렬·범위 제한 · C02/C05 | 기존 순수 계산과 `ui.when/repeat` | 실행 ID가 같은 사건에서 선택 대상만 거른 뒤 최신 5건을 고른다. 먼저 5건을 자르면 다른 결과가 된다. 반복은 순번 대신 안정적인 키를 사용한다. |
| 조건·문맥·표현 교체 · C04/C05/C06/C07 | `ui.derive/slot/scope/decorate/place`, `derivePanel` | 같은 수치와 권한을 표·미터로 바꿔도 값·단위·명령 의미가 보존된다. 파생 결과를 다시 합성할 수 있다. 필수 입력을 몰래 추가하지 않는다. |
| 출력 연결·효과 요청 · C08 | `ui.emit/request/connect`와 호스트 명령 검사 | 한 입력에 실제 확정 주체는 하나다. 같은 관측을 보여주는 패널 수만큼 명령이 실행되지 않는다. 미리보기·취소·만료는 쓰기 0회다. |
| 초안 묶기·검증·원자적 적용 | 기존 문서별 계획과 이력 | 복제와 이동을 같은 문서 판본에서 검증한다. 파일 쓰기와 실행 이벤트까지 임의의 한 트랜잭션으로 묶지 않는다. |
| 장착·교체·재사용 · C09 | `ui.tool/workspace/pack`, `registerProjectTools/exportKit/readKit` | 위젯 묶음과 에디터 공유 파일의 책임이 다르다. 저장 후 원본 패널 없이 재등록하고 한 인스턴스만 교체해도 다른 인스턴스는 살아 있어야 한다. |

## 우선 검증할 새 도구

### 1. 선택 대상의 최근 입력과 실제 변화

실행 인스펙터, 콘솔, 실행 추적, 실행 지표에서 공통으로 요구하는 **읽기 경로**를 먼저 분리하는 편이 유리하다. 아래는 합성 순서를 나타내는 의사 코드다. 해당 이름의 통합 API는 아직 없다.

```text
대상 = 선택 해석(캔버스, 엔티티 입력)
관측 = 허용된 실행 읽기(실행 ID, 기준 판본, 대상, 필드)
목록 = 관측.보유사건 → 대상 일치 → 최근순 → 최대 5건
화면 = 현재값 + 목록 + 원인 수집 상태 + 같은 실행의 전체 지표
```

[현재 기록](../../../../packages/editor/src/panels/playback.ts#L55)은 모든 대상의 최근 32건만 보유한다. 다음 화면은 ‘보유한 32건 중 이 대상의 최대 5건’으로 표시해야 한다. [독립 실험](evidence/panels/audit.json)의 Boreal 시뮬레이션에서 시각 0에 `Corona.sunbreak`를 보냈다. 입력은 성공했고 평가는 11회였으나 변경·출력은 각각 0건이었다. `Corona.strength`의 원인 보고는 `initial`이었다. 명령 접수와 값의 원인을 구분해야 한다. 이 실험은 별도 `timeline`으로 실행했으며 편집기의 활성 세션은 읽지 않았다.

- **엔진**은 현재 사본을 식별하는 읽기 범위, 값, 보유 사건, 수집 상태를 공급한다. 호스트는 선택 변경·재시작 시 이전 관측을 무효화한다.
- **Foundation**은 값·사건 목록·빈 상태·누락 표시를 구성한다. 사용자판은 같은 관측을 시간축으로 바꿀 수 있다. 두 표현의 사건 ID·순서와 입력 횟수를 대조한다.
- 읽기 전용 패널을 열고 복제·이동·닫는 동안 실행 시작, 정지, 입력 전달이 각각 0회여야 한다. 실행이 바뀌면 이전 기록과 새 값이 한 화면에서 같은 사건처럼 연결되지 않아야 한다.

### 2. 첨탑과 하늘에서 특정 뷰로 초점 이동

실험한 패널에 동작 한 개만 추가한다. 사용자가 지정한 뷰와 선택된 구조물에 대한 초점 요청을 허용한다. 동일 문서에 뷰가 두 개일 때 지정된 뷰만 움직이고 월드 판본은 그대로여야 한다. 대상 삭제·뷰 교체·권한 철회 후 늦은 누름은 실행하지 않는다. 성공하면 같은 초점 요청을 계층과 문제 패널에서도 재사용할 수 있다.

### 3. 편집본과 독립 플레이 사본의 차이

편집 판본과 각 사본의 기준 판본·시계·입력 건수를 사본 ID로 결합한다. 판본이 다른 행만 표시한다. 읽기 전용일 때 재시작 요청은 제공하지 않는다. 권한을 받은 경우에도 선택한 사본만 최신화한다. 같은 캔버스 위치에 다른 사본을 넣었을 때 늦은 응답이 이전 사본에 귀속되는지 확인한다.

## 02 Max에 넘길 판단

1. **활성 세션을 공급할 최소 단위**를 정한다. 첫 사례에 필요한 선택·공개 관측·수명부터 검증하고, 프로젝트가 소유하는 독립 세션과 비교한다. 사본 하나면 충분한 경우에는 기존 SDK로 끝낸다. 예컨대 `openContextTools`에서 읽기 전용 수정은 `context.permission`, 미리보기의 두 번째 같은 판본 수정은 `context.revision`, 종료 후에는 `context.disposed`가 이미 반환된다.
2. **선언과 실행 코드의 연결 방식**을 비교한다. 일반 컨트롤 바인딩을 확장하는 방법과 기존 `ui.tool`에 호스트가 검증한 입력·출력을 공급하는 방법을 같은 세 과제로 비교한다. 기존 React 화면을 유지할 수 있고 공개 데이터 접근과 효과가 동일하다면 렌더러 전환은 별도 근거가 있을 때 진행한다.
3. **독립 제작 시험**을 합격 기준으로 둔다. 작성자에게 공개 진입점과 작업 요구만 주고 내장 정의 읽기·복사, 전용 어댑터 선택, 내부 모듈·DOM 우회 없이 새 ID로 제작한다. 가능하면 해당 내장 구현을 등록하지 않은 호스트에서 검사한다. 동일 권한에서는 대상·값·명령·오류·복원이 일치하고, 권한을 줄이면 양쪽 모두 같은 효과를 거절해야 한다. 별도 페이지와 수동 제작 화면은 필요하지 않다.
4. **개발 효과**는 새 과제에서 요구한 내부 수정 수, 추가 전용 분기 수, 재사용한 공개 역량, 권한·판본 회귀로 판단한다. 목표는 새 패널 하나를 추가할 때 제품 내부 수정과 전용 분기가 각각 0건인 상태다. 이번에는 비용·생산성 개선을 측정하지 않았다.

이번 단계는 [헌법 15.1](../../../../rules/constitution/README.md#151-새로운-기능의-도입-절차)에 따라 기존 표현력과 반례를 확인한 분석이다. 공개 함수 서명, 패키지 변경, 마이그레이션 범위와 최적화 한도는 확정하지 않았다.
