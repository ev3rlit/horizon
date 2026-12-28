# 패널과 캔버스 구현을 이어갈 때

[패널 실습](AUTHORING.ko.md)은 완성된 패널을 캔버스에 연결하는 절차를, [개발 기록](../../docs/features/composable-canvas/progress.ko.md)은 실패와 재현 경로를 다룬다. 설계를 바꿀 때는 [헌법 3.8~3.12와 14·15장](../../rules/constitution/README.md)과 [캔버스 설계](../../docs/features/composable-canvas/design.ko.md)를 함께 검토한다.

## 어떤 상태를 어디에 둘까

| 상태                 | 원자료와 소유자                                                                                                  | 경계                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 게임 선언            | [게임 편집 명령](src/panels/game.ts)과 [월드 계획](src/model/edit.ts)                                            | 엔티티는 `simulation.game.entities`, 구조물은 `architecture.features`다. 서로 같은 ID여도 타입과 선택은 별개다.                                                                |
| 편집 입력            | [폼](src/panels/forms.ts), [패널 설정](src/panels/settings.ts)                                                   | 폼은 기준 문서와 리비전을 갖는다. 설정은 건드린 속성의 원래 값과 비교한다. 설정 변경은 배치 이력으로 관리한다.                                                                 |
| 실행 사본            | [Playback](src/panels/playback.ts), [실행 시계](src/host/play-clock.ts)                                          | 게임 제작 패널들이 한 실행 사본을 관찰한다. 재시작은 시작 당시 선언을, 최신 적용은 지금 문서를 입력으로 사용한다. 실행을 정지하거나 마지막 실행 패널을 닫으면 구독을 정리한다. |
| 패널 선언            | [스키마](src/panels/definition.ts)와 [등록 목록](src/model/registry.ts)                                          | ID와 버전으로 찾는다. 위치는 배치가, 현재 입력·스크롤·포커스는 인스턴스가 소유한다. 이동하면 ID가 유지되고 복제하면 새 ID가 생긴다.                                            |
| 캔버스 선언          | [Recipe](src/panels/recipes.ts)와 [시트 변환](src/panels/sheets.ts)                                              | 삽입할 때마다 도구 ID와 내부 연결을 함께 바꾼다. 시트 전체를 새로 열 때만 `notes.origins`에 출처와 대응을 기록한다.                                                         |
| 프로젝트와 개인 세션 | [라이브러리](src/panels/library.ts), [프로젝트 호스트](src/host/projects.ts), [개인 복원](src/model/personal.ts) | 버전별 패널·캔버스는 프로젝트에서 공유한다. 연결은 월드 상대 경로별로, 마지막 탭과 개별 배치는 개인 프로필에 보관한다.                                                         |

## 패널을 확장하는 순서

AI는 [공개 API](src/project.ts)로 [새 일반 패널](../../docs/features/semantic-spatial-interface/v3/panel-example.mjs)을 작성하거나 `editorPanels`에서 [기본 패널 26종](tests/foundation-canvas.test.ts)을 파생할 수 있다. 전문 패널 24종은 영역 안의 동작과 표시를 내장 React 구현에 의존한다. [독립 제작 범위](../../docs/features/semantic-spatial-interface/v3/panel-inventory.ko.md)를 먼저 확인한다. 사용자는 **도구**에서 완성된 판본을 선택한다.

1. `rowsOf(panel)`로 현재 행과 변경 출처를 읽는다. 전체 순서를 지정할 때는 `definePanel({ from, id, title, rows })`를 쓴다.
2. 기존 변경 이력을 이어 가려면 `derivePanel(base, options, ...changes)`에 `add`·`replace`·`remove`를 순서대로 전달한다. 결과도 다시 파생할 수 있다.
3. `panelView(panel).rows`로 [Foundation](../foundation/src/tools.ts)이 구성한 표시 순서를 확인한다. 실제 값과 초안은 캔버스 인스턴스에서 읽는다.

| 원본 | 바꿀 수 있는 부분 |
| --- | --- |
| 일반 컨트롤 · `atmosphere` | 입력, 설정, 표시 행, 이벤트 버튼과 하위 일반 패널을 합성한다. `from`을 생략하면 빈 구성에서 시작한다. |
| 구조물 인스펙터 · `inspector` | 구조물의 수치 편집·표시 행과 읽기 전용 월드 속성을 조합한다. 대상 선택과 수치 범위는 에디터가 관리한다. |
| 전문 패널 24종 · `viewport`, `profiler` 등 | 원본에서 제공하는 영역을 재배치하고 선택 영역을 빼거나 읽기 전용 행을 추가한다. 실행 코드와 권한은 호스트가 관리한다. |

## 프로젝트 도구 등록

저장소 안의 React 프로젝트에서 `@everlight/editor`를 로컬 의존성으로 연결한다. [UI Demo의 package.json](../../examples/uidemo/package.json)처럼 `file:../../packages/editor`를 사용한다. 이 패키지는 저장소의 TypeScript 소스와 루트 의존성을 사용하며 외부에 배포한 npm 패키지가 아니다.

### 기본 패널에서 파생하기

**사진**은 월드 뷰포트에서 재생 막대를 뺀다. **간단 현황**은 실행 정보에서 뷰별 통계를 빼고 구름량을 표시한다.

```ts
import {
  definePanel, derivePanel, editorPanels, exportKit, panelSlot,
  panelView, registerProjectTools, requiredSlots, rowsOf,
} from '@everlight/editor/project'

const viewport = editorPanels.viewport
const photo = definePanel({
  from: viewport,
  id: 'photo',
  title: '사진',
  rows: requiredSlots(viewport).map(panelSlot), // surface
})

const profile = derivePanel(
  editorPanels.profiler,
  { id: 'short-profile', title: '간단 현황' },
  { kind: 'remove', id: 'views' },
  {
    kind: 'add',
    row: {
      id: 'clouds', label: '구름량', kind: 'value',
      binding: { source: 'parameter', field: 'environment.clouds' },
    },
  },
)

console.log(rowsOf(profile).steps)
console.log(panelView(profile).rows.map(row => row.id)) // runtime, activity, clouds
const definitions = [photo, profile]
export const tools = registerProjectTools([], definitions)
export const shared = JSON.stringify(exportKit({ definitions }))
```

기존 호스트의 `mount(root, project, tools)`에 등록 목록을 넘긴다. 파일로 전달하려면 `shared`를 JSON으로 저장한다. 사용자는 **캔버스 → 패널 공유**에서 등록한 뒤 **도구**에서 **사진 v1**이나 **간단 현황 v1**을 고른다. [브라우저 시험](tests/foundation-panels.mjs)은 카메라 조작과 배치 복원을 검증한다.

- `panelSlot(id)`는 해당 호스트에 이미 있는 영역을 참조한다. `requiredSlots`가 반환한 필수 영역을 모두 포함하고, 목록이 비어도 원본 영역을 하나 이상 남긴다. 예를 들어 뷰포트의 `surface`와 선언 편집기의 `source`는 필수다.
- 전문 패널에는 최상위 `value`·`progress` 행만 추가할 수 있다. 월드 속성(`parameter`)과 원본이 받는 구조물(`feature`) 또는 엔티티(`identity`·`initial`·`computed`·`runtime`)를 읽는다. 엔티티에는 기존 입력 이름을 지정한다.
- [등록 검사](src/panels/foundation.ts)는 원본의 판본, 명령, 권한, 입력·출력과 설정 계약을 확인한다. 공유 파일로 실행 코드나 새 파일 접근 권한을 전달할 수 없다. [호스트](src/ui/PanelBody.tsx)가 화면, 문서와 실행 세션을 연결한다.

### 일반 패널 선언과 공유

아래 **날씨** 패널은 월드의 구름량을 읽는다. 두 번째 판본에는 인스턴스별로 조절하는 기준값을 추가한다.

```ts
import { definePanel, derivePanel, registerProjectTools } from '@everlight/editor/project'

const weather = definePanel({
  id: 'weather',
  title: '날씨',
  rows: [{
    id: 'clouds', label: '구름량', kind: 'value',
    binding: { source: 'parameter', field: 'environment.clouds' },
  }],
})
const expanded = derivePanel(
  weather,
  { id: 'weather', title: '날씨', version: 2 },
  {
    kind: 'add',
    row: {
      id: 'limit', label: '기준값', kind: 'number', min: 0, max: 1, step: 0.01,
      binding: { source: 'property', field: 'limit' },
    },
  },
)
export const tools = registerProjectTools([], [weather, expanded])
```

- **날씨 v2**의 기준값은 0~1 사이에서 [설정 적용](src/panels/settings.ts) 후 개인 배치에 저장한다. 월드 값과 다른 인스턴스에는 영향을 주지 않는다. 이전 배치는 **날씨 v1**을 유지한다.
- 엔티티 입력은 `inputs: ['target']`처럼 선언하고 `binding.input`에서 참조한다. 하위 패널의 입력과 `scope`도 설정명으로 쓰지 않는다. [초기값 변경과 이벤트 전달](src/panels/interaction.ts)은 별도 편집·실행 명령을 거친다.
- 일반 패널끼리만 `kind: 'panel'` 행으로 포함한다. `panel: { id, version }`으로 판본을 고정하고 필요한 프로젝트 패널을 `dependencies`와 등록 목록에 제공한다. [검사 한도](src/model/registry.ts)는 한 패널당 128행, 깊이 12, 펼친 전체 512행이다.

### 구조물 인스펙터 확장

Boreal Reach에서 **배치 열기**로 [구조물 점검 배치](../../docs/features/semantic-spatial-interface/v3/evidence/inspector/inspector.editor.json)를 열면 기본판과 사용자판을 함께 볼 수 있다. 현재 배치를 유지하려면 먼저 저장한다.

AI가 [기본 인스펙터](src/panels/inspector.ts)에 변경을 합성하고 프로젝트에 등록한다. 사용자는 **도구**에서 완성된 인스펙터를 골라 캔버스에 놓는다. 배치를 저장하면 선언과 고정 대상이 보존된다. 구조물에 적용한 수치는 월드에 저장한다.

높이를 ‘탑 높이’로 표시하고 구름 밀도를 읽기 전용으로 추가한다.

```ts
import { derivePanel, editorPanels, registerProjectTools } from '@everlight/editor/project'

const tower = derivePanel(
  editorPanels.inspector,
  { id: 'towercheck', version: 1, title: '구조물 점검' },
  {
    kind: 'replace',
    row: {
      id: 'height', label: '탑 높이', kind: 'number',
      binding: { source: 'feature', field: 'height' },
    },
  },
  {
    kind: 'add',
    row: {
      id: 'value-1', label: '구름 밀도', kind: 'value',
      binding: { source: 'parameter', field: 'environment.clouds' },
    },
  },
)

export const tools = registerProjectTools([], [tower])
```

기존 `structureInspector`와 `deriveInspector`도 지원한다. `tower`를 다시 파생하거나 `{ kind: 'remove', id: 'yaw' }`로 회전 행을 뺄 수 있다. [필드의 단위와 허용 범위](src/model/edit.ts)는 에디터가 관리한다. 선택한 구조물에 없는 행은 숨긴다. 월드가 없는 독립 `ProjectCanvas`는 등록 목록의 첫 인수로 받은 React 도구만 사용한다.

### 도구 정의와 인스턴스

```tsx
import { defineTool, registerProjectTools } from '@everlight/editor/project'

const counter = defineTool({
  id: 'counter',
  version: 1,
  title: '계수기',
  size: [320, 200],
  properties: [{ id: 'count', type: 'number', min: 0 }],
  component: ({ id, properties, configure }) => {
    const count = Number(properties.count ?? 0)
    return (
      <button onClick={() => configure({ ...properties, count: count + 1 })}>
        {id} · {count}
      </button>
    )
  },
})
export const tools = registerProjectTools([counter])
```

- `counter`는 도구 종류다. 복제하면 새 인스턴스 ID와 독립적인 속성이 생긴다. `configure`에는 저장할 속성 전체를 전달한다. 패널 스키마가 타입과 범위를 검사한다. `actions`에 같은 입력을 받는 컴포넌트를 지정하면 제목 옆에 동작을 추가한다.
- `PanelRegistry`가 내장 이름과의 충돌, 중복 ID·버전을 거부한다. 같은 종류의 새 버전을 등록해도 배치에 기록한 버전은 유지된다. 정의를 변경할 때 버전을 올리고 지원할 이전 버전도 함께 등록한다.
- 브라우저에서 실행할 React 구현은 호스트가 빌드에 포함한다. 등록한 코드는 호스트와 같은 권한으로 실행되므로 신뢰할 수 있는 구현만 등록한다. 레이아웃 파일은 일반 `controls` 패널 선언, ID, 버전, 속성과 좌표를 저장한다. 등록 구현이 없는 일반 에디터에서는 프로젝트 도구가 필요하다는 안내를 표시한다. 파일 경로를 동적 import하거나 파일에서 실행 코드를 읽지 않는다.

### 월드 에디터의 도구 추가 메뉴

[실행 예시](tests/project-host.tsx)에서 `prepare()`로 월드를 열고 `mount(root, project.value, tools)`로 초기 세션의 도구를 지정한다. [브라우저 시험](tests/project-tools.mjs)은 이 인스턴스를 **도구 추가**에서 열고 값을 바꾼 뒤 배치 저장과 재열기를 검사한다.

위젯도 같은 캔버스에 올린다. 프로젝트가 `widgetDocument`에 원본과 허용한 의존성·편집 범위를 지정하고, `defineWidgetTool`에 그 문서와 입력·편집할 필드를 전달한다. 위 예시의 `상태 표시`와 `기록 구간`은 각각 다른 파운데이션을 사용한다. 두 도구는 등록한 프로젝트에서만 **도구 추가**에 보인다. 기본 **UI** 객체는 기존 `ui` 식별자를 쓴다.

배치와 위젯 원본은 따로 저장한다. 위젯 원본은 프로젝트가 `document.save()`로 내보내고 `restoreWidgetDocument`로 의존성을 검사해 다시 연다. [저장·복원 시험](tests/widget-project.test.ts)에서 여러 배치가 같은 원본을 공유하면서 입력과 실행 상태는 각각 유지하는 방식을 확인할 수 있다.

데스크톱에서 폴더를 열거나 월드를 바꿀 때는 네 번째 인수로 프로젝트별 등록 목록을 선택한다. 초기 세션의 목록은 다음 프로젝트에 자동으로 넘어가지 않는다. 매니페스트 ID와 상대 경로는 호스트에 포함된 도구를 선택하는 값으로만 사용한다.

```tsx
import { mount } from '@everlight/editor/session'

mount(root, project.value, tools, (projectId, path) =>
  projectId === 'forest-lab' && path === 'worlds/forest.world.yaml' ? tools : undefined,
)
```

### 공간 캔버스만 프로젝트에 넣기

```tsx
import { useState } from 'react'
import { ProjectCanvas, ProjectWorkspace, projectDesk } from '@everlight/editor/project'
import '@everlight/editor/project.css'

const initial = projectDesk('lab', tools, [
  { id: 'left', kind: 'counter', position: [0, 0] },
  { id: 'right', kind: 'counter', position: [344, 0], properties: { count: 3 } },
])
function Lab() {
  const [workspace] = useState(() => new ProjectWorkspace(tools, initial))
  return (
    <div style={{ height: '100dvh' }}>
      <ProjectCanvas workspace={workspace}
        onSave={data => localStorage.setItem('lab.layout', JSON.stringify(data))} />
    </div>
  )
}
```

실행 중인 앱에 [공용 LayoutNode](src/ui/Layout.tsx)와 [슬롯](src/ui/slots.ts)을 연결한다. 앱은 월드 뷰포트와 GPU 장면 없이 자체 React 컨텍스트를 제공할 수 있다. `leading`과 `trailing`은 상단 바의 양쪽 내용이다. `onSave`는 배치가 바뀐 후 호출된다. 다시 열 때는 `restoreProjectDesk(tools, 'lab', JSON.parse(raw))`로 검증한 값을 `ProjectWorkspace`의 세 번째 인수로 전달한다. [데모의 복구 처리](../../examples/uidemo/ui/canvas/Board.tsx)도 참고한다.

삽입형 작업 공간은 프로젝트 ID가 일치하는 단일 루트 캔버스와 등록된 도구만 받는다. 공용 작업 공간 규격에 따라 마지막 도구 한 개는 유지한다. 화면을 이동하거나 축소해도 실행을 유지하도록 이 구성에서는 화면 밖의 도구도 마운트한다. 여러 월드 탭과 전체 도킹 메뉴는 월드 에디터에서 제공한다.

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:project
npm --prefix packages/editor run build
SOFTWARE_GPU=1 GL=1 npm --prefix packages/editor run test:project-tools
SOFTWARE_GPU=1 GL=1 npm --prefix packages/editor run test:spatial
SOFTWARE_GPU=1 GL=1 npm --prefix packages/editor run test:nested
```

## 캔버스를 합성하고 다시 열기

- [기본 World, Gameplay와 첨탑 비교](src/panels/recipes.ts)를 참고한다. `derive`가 버전이 고정된 상위 선언을 참조한다. `transform`은 한 변경을, `compose`는 이어 붙인 변경들을 받아 다시 캔버스 변환을 만든다. `standalone`은 펼친 계획으로 독립 선언을 만든다.
- [삽입 검색](src/ui/InsertMenu.tsx)은 활성 시트, 배치 변경 번호와 클릭한 보드의 좌표를 보관한다. [강화학습 기본 배치](src/panels/training.canvas.json)는 도구 6개를 연결한 일반 레시피다. 기존 `training-review@1`은 [Spellimals 예제](src/panels/spellimals.canvas.json)에 남겨 두었다. [실행과 스텝의 참조](src/panels/training.ts)는 연결만 저장하고 실제 선택과 열람 권한은 [편집 세션](src/rl/workspace/session.ts)에 둔다.
- [포트 검사](src/panels/bindings.ts)는 방향·타입·단위·시계·중복 입력과 순환을 확인한다. 시각적 연결 편집기는 선택을 전달한다. 설명선은 배치의 주석이고 게임 규칙은 월드의 선언이다. [도구 이동](src/model/canvases.ts)과 도킹은 게임을 실행하지 않는다.
- [저장 어댑터](src/model/package.ts)는 표현 가능한 최소 버전을 고른다. 기존 파일은 Workspace v1과 `everlight.editor` v1·v2로 유지할 수 있다. 빈 캔버스에는 Workspace v2와 `everlight.editor` v3를 사용한다. CLI v1 기본 슬롯으로 내보내는 경로와 사용자 선언을 묶는 경로가 다르다. 다른 프로젝트에는 [패널 공유](src/ui/LibraryExchange.tsx)를 사용한다.
- `selectKit`은 공개 입력과 의존성을 묶는다. `reviewKit`으로 버전·충돌·선택 후보를 확인하고 `planImport`로 실제 대상의 필드와 이벤트를 검증한다. [Editor.publishLibrary](src/model/editor.ts)는 현재 배치와 이력에 적용할 계획을 먼저 확인한다. Electron에서는 [파일 호스트](../../desktop/project-io.cjs)가 세션, 문서, 매니페스트, 파일 식별자·해시와 쓰기 권한을 확인해 교체한 뒤 메모리에 반영한다.
- 공유로 등록한 선언을 새 프로필에서도 읽으려면 프로젝트의 `everlight.authoring.json`이 필요하다. 이 파일이 손상되면 월드만 열고 덮어쓰기를 거부한다. 저장 실패 시 원본 공유 파일과 캔버스 초안을 보관한 뒤 복구 후 재등록한다. 브라우저 세션은 월드와 배치를 직접 내려받아 다시 연다.

## 재현

Node.js 24를 사용한다. 빌드와 명령은 [에디터 검사 절차](README.md#검사와-증거)를 따른다. 병렬 세션이 같은 체크아웃을 쓴다면 [격리 복사](tests/project/snapshot.mjs)로 빌드와 프로필을 분리한다.

```sh
export PANELS_EVIDENCE=1
npm --prefix packages/editor run test:foundation-panels
build=$(node packages/editor/tests/project/snapshot.mjs)
(cd "$build" && npm --prefix packages/editor run build && npm run package:desktop)
export EDITOR_BUILD_ROOT="$build"
EDITOR_MODE=standalone npm --prefix packages/editor run test:panel-acceptance
EDITOR_MODE=standalone npm --prefix packages/editor run test:panel-conflicts
npm --prefix packages/editor run test:panel-launcher
```

[독립 앱 인수 시험](tests/panels/acceptance.mjs)이 출력한 `Evidence` 경로를 `npm --prefix packages/editor run test:panel-examples -- "<절대 경로>"`에 넘기면 실제 저장된 월드와 패널 파일을 사용해 완성본 두 개를 재구성한다. 이때 개인 프로필과 배치를 전달하지 않는다. [예제 검증](tests/panels/examples.mjs)은 두 앱을 별도 프로필로 열어 화면의 값과 저장 바이트를 대조한다. [독립 엔진 판독](tests/panels/read-game.mjs)은 GUI 코드 없이 같은 저장본에서 실행 결과를 검사한다.

## 실행 분석 캔버스

[`analysisCanvas`](src/panels/recipes.ts)는 뷰포트, 엔티티 인스펙터, 규칙 그래프, 신호, 타임라인, 실행 추적과 지표를 연결한다. 상세 수집으로 재생한 뒤 관심 컴포넌트를 선택하고 일시 정지하면 확정한 틱의 계산 근거와 수집에서 누락된 기록을 함께 확인할 수 있다. 신호 입력을 교체하면 해당 원문 노드만 바뀐다. 단위나 참조가 맞지 않으면 원문 진단으로 돌아가 수정한다.

[재사용 검사](tests/semantic-kernel.test.ts)의 `cockpit`은 `derive`와 `override`로 지표 영역에 사용자 정의 `vitals` 패널을 연결한다. 패널 버전, 의존하는 기본 캔버스와 입력 핀은 키트로 공유한다. 프로젝트의 선택, 현재 재생 상태와 개인 배치는 분리한다. 읽기 권한으로는 편집을 확정할 수 없다.
