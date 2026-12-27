# 01 Ultra · 다른 팀이 제작기까지 바꿀 수 있는가

[전체 분석](analysis.ko.md) · [제작 원칙](authoring.ko.md) · [W01~W13](acceptance.ko.md#공통-인수표)

**현재 외부 팀이 가장 먼저 막히는 곳은 자신이 만든 조작을 다른 도구에 연결하고, 그 연결을 다른 프로젝트에서 다시 여는 단계다.** 공개 엔진으로 내구도 읽기와 출처 추적, 구간 선택과 취소를 만들 수 있다. 에디터 안에서는 캔버스를 파생하고 도구를 묶어 저장할 수 있다. 이 두 경로 사이에서 **누가 어떤 입력을 편집하고, 무엇을 내보내며, 어떤 실행 구현이 필요한지**가 온전히 전달되지 않는다.

## 지금 이어 쓸 수 있는 경로

| 경계 | 확인한 구현 | v3에서 남은 일 |
| --- | --- | --- |
| 공개 엔진 · 문서 | [authoring](../../../../packages/engine/src/authoring.ts)은 JSON·YAML을 해석기에 연결하고 [schemas](../../../../packages/engine/src/schemas/index.ts)는 문서 종류와 검증기를 연결한다. [inspection](../../../../packages/engine/src/inspection/index.ts)은 읽을 경로와 교체 이력을 가진 텍스트 행을 만든다. | 위젯의 공개 편집 항목, 단위, 원본 키와 적용 범위를 지정해야 한다. 읽을 경로를 안다는 사실로 쓰기 권한이나 되쓸 위치를 추론할 수 없다. |
| 공개 엔진 · 격리 | [openContextTools](../../../../packages/engine/src/context-tools/index.ts)는 별도 문서에서 출처를 추적하고 권한·기준 판본·미리보기 범위를 검사한다. 생략 시 권한은 `author`다. | UI 문서에 같은 검사 방식을 적용한다. 호스트가 읽기·시험·편집 권한을 명시하고 실행을 닫을 때 보류 중인 출력을 폐기한다. 현행 검사는 Context 문서에 한정된다. |
| 에디터 내부 · 구성과 이력 | [editDesign](../../../../packages/editor/src/panels/composer.ts)과 [캔버스 합성](../../../../packages/editor/src/panels/recipes.ts)은 원본을 보존해 변경을 쌓는다. [연결 검사](../../../../packages/editor/src/panels/bindings.ts)는 방향·타입·단위·시계·중복·순환을 검사한다. [라이브러리](../../../../packages/editor/src/panels/library.ts)는 선택한 패널·캔버스와 필요한 판본을 모은다. | 캔버스 원본은 `world` 문서, 계획의 외부 입력은 `feature / entity / text`로 한정된다. 두 시점과 기록의 정체성을 함께 담는 외부 타입과 편집 도구까지 같은 경로로 연결해야 한다. |
| 에디터 내부 · 표시와 효과 | [내장 도구](../../../../packages/editor/src/ui/Tools.tsx)는 에디터·장면에 접근한다. [등록부](../../../../packages/editor/src/model/registry.ts)는 외부 패널을 `controls`와 `inspector` 기반으로 제한한다. [runButton](../../../../packages/editor/src/panels/interaction.ts)은 미리보기에서 실행을 거절한다. | 기본 인스펙터와 사용자 인스펙터가 같은 공개 입력·출력과 검사를 써야 한다. 현재의 버튼 차단은 임의의 React 코드까지 격리해 주지 않는다. |
| 로컬 패키지 · 작업 공간 | [UI Demo](../../../../examples/uidemo/ui/canvas/Board.tsx)는 [로컬 의존성](../../../../examples/uidemo/package.json)으로 [project 진입점](../../../../packages/editor/src/project.ts)을 불러와 설계 견본과 속성 도구를 배치한다. [ProjectWorkspace](../../../../packages/editor/src/model/project-canvas.ts)는 월드 실행 없이 복제·배치·실행 취소·복원을 지원한다. | CLI 색인에서 발견되는 [에디터 패키지](../../../../packages/editor/package.json)는 비공개 TS 소스이며 엔진 상대 경로에 의존한다. [코어 배포 경로](../../../../scripts/core-package.mjs)와 함께 독립 설치·재사용을 입증해야 한다. |
| 프로젝트 합성 · 주행 기록 | [기록](foundations/recording.ts)의 표본 번호 두 개를 [세션](foundations/workspace.tsx)에서 검증하고, [두 도구](foundations/compose.tsx)를 합성해 구간 확정 후 근거를 연다. | `Kit`은 프로젝트의 React 타입이다. 흐름을 직렬화해도 뷰와 도구가 따라오지 않는다. 다른 기록의 같은 번호가 다른 시점을 가리킬 수 있으므로 기록 ID·판본과 시점의 기준도 연결해야 한다. |

## 실행으로 확인한 두 경계

### 1. 기본 행을 바꿔도 원본 출처가 남는다

저장소 루트의 기존 코어 빌드에서 실행했다. 아래에는 에디터와 React 의존성이 없다.

```sh
node --input-type=module <<'NODE'
import { inspector, readout, valueAt, replaceReadout, compileInspector } from 'everlight-engine/inspection'
import { declarationReader, declarationWriter } from 'everlight-engine/authoring'
const base = inspector('Base', readout('amount', '내구도', valueAt('current')))
const row = readout('amount', '내구도', valueAt('current'), '/', valueAt('max'))
const detail = inspector('Detail', base, replaceReadout(row))
for (const f of ['json', 'yaml']) {
  const text = declarationWriter(f)(detail)
  if (!text.ok) throw Error(text.error.code)
  const read = declarationReader(compileInspector)[f]
  const p = read(text.value)
  console.log(f, p.read({current:75, max:100}).value[0].value,
    p.steps[1].previous, p.rows[0].source, p.read({current:75}).error.code)
}
NODE
```

두 형식 모두 `75/100`, 변경 전 `parts[0].parts[0]`, 현재 행 `parts[1].row`를 얻었다. 최대값을 빼자 `inspector.missing`이 나왔다. W02·W04에서 **기존 변경 이력과 진단을 재사용할 근거**다. 특정 차량의 표시만 교체하는 범위 지정과 여러 화면에 대한 일괄 적용은 별도 검증이 필요하다.

### 2. 같은 도구 정의를 복원해도 실행 구현은 달라질 수 있다

[프로젝트 도구 등록](../../../../packages/editor/src/panels/project.ts)에서 `defineTool`의 공개 옵션에 입출력 포트가 없고 `ToolProps`에는 ID·속성·설정 함수가 있다. 두 호스트에서 같은 선언에 서로 다른 함수를 등록했다. 아래는 UI Demo의 로컬 의존성이 설치된 상태에서 저장소 루트 기준으로 실행한다.

```sh
cd examples/uidemo && node --import tsx --input-type=module <<'NODE'
import { defineTool, registerProjectTools, projectDesk, restoreProjectDesk, ProjectWorkspace } from '@everlight/editor/project'
const host = text => registerProjectTools([
  defineTool({id:'interval', title:'구간', component: () => text})
])
const a = host('first'), b = host('second')
const desk = projectDesk('pilot', a, [{id:'cut', kind:'interval', position:[0,0]}])
const file = JSON.parse(JSON.stringify(new ProjectWorkspace(a, desk).exportLayout()))
const def = restoreProjectDesk(b, 'pilot', file).notes.definitions.find(d => d.id === 'interval')
console.log(def.id, def.version, def.renderer, def.inputs.length, def.outputs.length, 'component' in def)
console.log(a.resolve(def).component({}), b.resolve(def).component({}))
try { restoreProjectDesk(registerProjectTools([]), 'pilot', file) } catch (e) { console.log(e.message) }
NODE
```

결과는 `interval 1 controls 0 0 false`, `first second`였다. 등록을 비운 삽입형 호스트는 `등록되지 않은 프로젝트 도구입니다. interval`로 거절했다. [일반 에디터](../../../../packages/editor/tests/project-tools.test.ts)는 같은 상황에서 안내용 패널을 열 수 있다. 이 차이는 호스트가 실행 코드를 소유한다는 기존 설계에 맞는다.

따라서 도구 ID와 정의 판본만으로 동작 재현을 판정하기 어렵다. **표현 교체를 허용하면서 필요한 포트·효과·지원 대상과 호스트 제공자의 호환 범위를 확인**하고, 재현 기록에는 실제 선택한 패키지와 판본을 남기는 방안을 검토한다. 저장 파일에서 임의 코드를 읽지 않는다.

## 외부 제작 도구가 해결한 문제

| 관찰한 방식과 원자료 | Everlight에 적용할 판단 |
| --- | --- |
| Storybook은 직렬화 가능한 예제 인자를 두고 속성별 조작기를 지정한다. 렌더 후 사용자 입력과 기대 결과를 시험할 수 있다. [Args](https://storybook.js.org/docs/writing-stories/args) · [Controls](https://storybook.js.org/docs/essentials/controls) · [Interaction tests](https://storybook.js.org/docs/writing-tests/interaction-testing) | 양쪽 파운데이션 모두 부품과 함께 **입력 표본·조작·기대 출력**을 배포할 수 있게 한다. 예제에서 75→0→값 없음과 취소를 재생한다. 표본 편집과 정의 변경을 구별하고 실행 코드는 시험 호스트가 제공한다. |
| GrapesJS는 구성 모델이 내보낼 내용을 결정하고 편집 캔버스의 뷰가 미리보기를 담당한다. [Component Manager](https://grapesjs.com/docs/modules/Components.html) | 구조화한 선언은 그 선언으로 돌아가 편집한다. TSX 기반 부품은 공개 속성과 슬롯의 출처까지만 추적한다. 캔버스의 선택 테두리나 DOM을 내보낸 파일에서 원본을 복원하지 않는다. |
| VS Code의 여러 뷰는 같은 문서와 편집 이력을 공유하면서 확대 등은 따로 관리한다. 메뉴 표시 조건과 명령 활성 조건을 구분한다. [Custom Editor API](https://code.visualstudio.com/api/extension-guides/custom-editors) · [Commands](https://code.visualstudio.com/api/extension-guides/command) | 문서 판본과 화면별 선택·초점·배치의 수명을 나눈다. 도구가 보이는 조건, 지금 적용 가능한 조건, 실제 호스트가 허용한 효과를 각각 검사한다. 단축키와 AI가 같은 명령을 보내도 마지막 검사를 거친다. |

## 같은 제작 기반을 판별하는 시험

[헌법 §3.9~3.12와 §15.1](../../../../rules/constitution/README.md)에 따라 먼저 기존 연산으로 아래 흐름을 구성한다. 새로 필요한 의미는 굵게 표시했다. 구간 편집기와 인스펙터는 이 연산을 쓰는 조합이다.

1. **공개할 편집 위치와 타입**을 선언한다. Everlight는 표시 슬롯을, 사용자 팀은 구간의 두 끝점을 공개한다. 값 스키마에서 조작기를 선택하고 다른 조작기로 바꿔도 같은 제약을 적용한다. 반복된 원본에 되쓸 위치가 여러 개면 적용을 보류하고 공통 정의·해당 항목·지역 재정의를 구분한다. W02·W04.
2. 도구의 출력을 다른 도구의 입력에 연결하고, 다시 공개할 포트를 선택한다. **조합 밖에서도 읽히는 타입과 출처**가 필요하다. 구간 선택의 드래그와 키보드는 같은 두 시점과 변화량 −35를 보내고 취소는 0회 보낸다. 연결하지 않은 다른 창의 선택과 게임 상태는 그대로다. W01·W13.
3. **같은 변경을 적용할 문서와 뷰의 범위**를 정한다. 기준 판본을 검사하고 관련 뷰를 모두 준비한 뒤 적용한다. 실패하면 원본과 마지막 유효 화면을 유지한다. 배치 이동·정의 편집·게임 실행 이력은 독립적으로 보존한다. 미리보기 둘 중 하나를 복원해도 늦은 입력이 다른 실행으로 가지 않아야 한다. W04·W07·W12.
4. **외부 패키지의 의존성 및 효과 계약**을 따라 필요한 도구를 모은다. 깨끗한 프로젝트에서 기본판 없이 사용자판을 먼저 열고, 다음에는 기본판과 함께 열어 구간 선택을 기본 인스펙터에 연결한다. 그 결과를 파생·저장·재설치한다. 게임 번들에 에디터가 들어오는지, 비React 경로에 React가 들어오는지 최종 의존 그래프에서 각각 확인한다. W13.

## 이번 검증 범위

Node 24.18.0에서 [도구 등록](../../../../packages/editor/tests/project-tools.test.ts)을 포함한 편집기 시험 27건과 [주행 기록 시험](foundations/foundations.test.tsx) 6건이 통과했다. 후자의 번들 검사는 외부 패키지를 제외하고 예제 사이의 의존성을 확인한다. [코어와 웹 부품의 격리 실험](analysis-evidence.ko.md)과 별개로 제작기를 새 프로젝트에 설치하고, 실제 브라우저에서 편집한 뒤 비React 실행 경로와 게임 배포 번들을 확인하는 과제가 남아 있다. 위 시험으로 W 항목 전체를 통과 처리하지 않는다.

```sh
node --import tsx --test --test-reporter=spec packages/editor/tests/{project-tools,recipes,composer,controls,library,workspace}.test.ts
node --import tsx --test --test-reporter=spec docs/features/semantic-spatial-interface/v3/foundations/foundations.test.tsx
```
