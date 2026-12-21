# 패널과 캔버스 구현을 이어갈 때

[제작 실습](AUTHORING.ko.md)은 화면에서 따라 하는 절차를, [개발 기록](../../docs/implementation/game-authoring-panels-progress.ko.md)은 실패와 재현 경로를 다룬다. 설계를 바꿀 때는 [헌법 3.8~3.12와 14·15장](../../rule/constitution.md)과 [캔버스 설계](../../docs/features/composable-canvas/design.ko.md)를 함께 검토한다.

## 어떤 상태를 어디에 둘까

| 상태                 | 원자료와 소유자                                                                                                  | 경계                                                                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 게임 선언            | [게임 편집 명령](src/panels/game.ts)과 [월드 계획](src/model/edit.ts)                                            | 엔티티는 `simulation.game.entities`, 구조물은 `architecture.features`다. 서로 같은 ID여도 타입과 선택은 별개다.                                                                |
| 편집 입력            | [폼](src/panels/forms.ts), [패널 설정](src/panels/settings.ts), [제작 이력](src/panels/composer.ts)              | 폼은 기준 문서와 리비전을 갖는다. 설정은 건드린 속성의 원래 값과 비교한다. 제작기 실행 취소는 문서 이력에 들어가지 않는다.                                                     |
| 실행 사본            | [Playback](src/panels/playback.ts), [실행 시계](src/host/play-clock.ts)                                          | 게임 제작 패널들이 한 실행 사본을 관찰한다. 재시작은 시작 당시 선언을, 최신 적용은 지금 문서를 입력으로 사용한다. 실행을 정지하거나 마지막 실행 패널을 닫으면 구독을 정리한다. |
| 패널 선언            | [스키마](src/panels/definition.ts)와 [등록 목록](src/model/registry.ts)                                          | ID와 버전으로 찾는다. 위치는 배치가, 현재 입력·스크롤·포커스는 인스턴스가 소유한다. 이동하면 ID가 유지되고 복제하면 새 ID가 생긴다.                                            |
| 캔버스 선언          | [Recipe](src/panels/recipes.ts)와 [시트 변환](src/panels/sheets.ts)                                              | 선언 안의 지역 ID를 탭마다 고유한 도구 ID로 바꾼다. `notes.origins`에 대응을 기록해 다시 저장할 때 지역 ID를 되찾는다.                                                         |
| 프로젝트와 개인 세션 | [라이브러리](src/panels/library.ts), [프로젝트 호스트](src/host/projects.ts), [개인 복원](src/model/personal.ts) | 버전별 패널·캔버스는 프로젝트에서 공유한다. 연결은 월드 상대 경로별로, 마지막 탭과 개별 배치는 개인 프로필에 보관한다.                                                         |

## 패널을 확장하는 순서

1. [환경 속성](src/panels/controls.ts)의 `propertyPanel` 또는 [공유 예제](examples/vitals.library.yaml)의 `panels`에서 출발한다. `parts`의 추가·교체·제거는 순서대로 적용한다. `rowsOf`가 엔진 검사기에서 유효한 행과 출처를 얻는다. 검증을 통과한 불변 선언의 계획은 공유해도 관측값과 입력 버퍼는 매번 해당 인스턴스에서 읽는다.
2. [제작기](src/ui/PanelComposer.tsx)는 `Design`을 편집하고 [buildPanel](src/panels/composer.ts)이 같은 선언을 만든다. 포함된 패널의 버전을 고정하고 공개 입력과 속성 계약을 상위 패널에서도 검증한다. 한 패널의 유효 행은 최대 128개, 포함 깊이는 12, 펼친 행은 총 512개까지다. 누락된 확장이나 순환은 등록 전에 거부한다.
3. [연결 후보](src/panels/candidates.ts)와 [실제 읽기·호출](src/panels/interaction.ts)을 함께 검사한다. 초기값 쓰기는 편집 명령으로 검토한다. 계산값과 실행값은 읽기 전용이다. 이벤트 버튼은 등록된 입력 스키마로 검증한 명령을 한 번 전달한다. 미리보기에서는 명령을 실행하지 않는다.
4. 공통 위젯은 [ControlField](src/ui/ControlField.tsx)와 [ControlPanel](src/ui/ControlPanel.tsx)이 표시한다. 같은 위젯으로 구성한 새 패널을 추가할 때 레이아웃과 도구 렌더러를 수정할 필요가 없다. 새 위젯 자체를 구현할 때는 타입·읽기·쓰기 검증, 제작기 목록과 표시기를 함께 추가한다.
5. GPU 뷰포트나 원문 편집기처럼 전용 구현이 필요한 내장 도구는 [호스트가 제공하는 렌더러](src/ui/Tools.tsx)에 연결된다. 사용자 파일에 허용되는 렌더러는 `controls`다. 내장 환경 속성도 같은 렌더러를 쓰며 복제·포함할 수 있다. 파일은 임의 코드나 다른 파일의 읽기 권한을 추가하지 못한다.

## 캔버스를 합성하고 다시 열기

- [기본 World, Gameplay와 첨탑 비교](src/panels/recipes.ts)를 참고한다. `derive`가 버전이 고정된 상위 선언을 참조한다. `transform`은 한 변경을, `compose`는 이어 붙인 변경들을 받아 다시 캔버스 변환을 만든다. `standalone`은 펼친 계획으로 독립 선언을 만든다.
- [포트 검사](src/panels/bindings.ts)는 방향·타입·단위·시계·중복 입력과 순환을 확인한다. 시각적 연결 편집기는 선택을 전달한다. 설명선은 배치의 주석이고 게임 규칙은 월드의 선언이다. [도구 이동](src/model/canvases.ts)과 도킹은 게임을 실행하지 않는다.
- [저장 어댑터](src/model/package.ts)는 표현 가능한 최소 버전을 고른다. Workspace v1과 `everlight.editor` v1의 호환성을 유지하고 새 정보는 v2에 넣는다. CLI v1 기본 슬롯으로 내보내는 경로와 사용자 선언을 묶는 경로가 다르다. 다른 프로젝트에는 [패널 공유](src/ui/LibraryExchange.tsx)를 사용한다.
- `selectKit`은 공개 입력과 의존성을 묶는다. `reviewKit`으로 버전·충돌·선택 후보를 확인하고 `planImport`로 실제 대상의 필드와 이벤트를 검증한다. [Editor.publishLibrary](src/model/editor.ts)는 현재 배치와 이력에 적용할 계획을 먼저 확인한다. Electron에서는 [파일 호스트](../../desktop/project-io.cjs)가 세션, 문서, 매니페스트, 파일 식별자·해시와 쓰기 권한을 확인해 교체한 뒤 메모리에 반영한다.
- 새 프로필에서도 선언을 읽으려면 프로젝트의 `everlight.authoring.json`이 필요하다. 이 파일이 손상되면 월드만 열고 덮어쓰기를 거부한다. 저장 실패 시 패널·캔버스 제작본을 별도 내보내고 복구 후 재등록한다. 브라우저 세션은 월드와 배치를 직접 내려받아 다시 연다.

## 재현

Node.js 24를 사용한다. 빌드와 명령은 [에디터 검사 절차](README.md#검사와-증거)를 따른다. 병렬 세션이 같은 체크아웃을 쓴다면 [격리 복사](tests/project/snapshot.mjs)로 빌드와 프로필을 분리한다.

```sh
export PANELS_EVIDENCE=1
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
