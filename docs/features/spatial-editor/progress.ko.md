# Everlight 공간형 에디터 개발 기록

## 2026-12-20 KST · 33 · 여러 3D 캔버스를 오갈 때의 장치 수명

저장소 루트와 Node.js 24 기준이다. [두 캔버스 비교](http://127.0.0.1:5743/?sample=two-canvases)와 [기본 화면](http://127.0.0.1:5743/), [사용법](../../../packages/editor/README.md)을 제공한다. 서버가 꺼져 있을 때 `npm --prefix packages/editor run dev`로 시작한다. 이미 사용 중이던 에디터 서버를 종료하거나 재시작하지 않았다.

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run build
npm --prefix packages/editor run test:tab-focus
npm --prefix packages/editor run test:tab-drag
npm --prefix packages/editor run test:residency
GL=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
EXTENDED=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
EXTENDED=1 GL=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
PRODUCTION=1 npm --prefix packages/editor run test:browser
PRODUCTION=1 npm --prefix packages/editor run test:canvases
PRODUCTION=1 npm --prefix packages/editor run test:sample
GL=1 PRODUCTION=1 npm --prefix packages/editor run test:sample
npm --prefix packages/editor run test:production
GL=1 npm --prefix packages/editor run test:production
```

- `packages/editor/src/host/{view,webgl}.ts`, `tests/{webgl.test.ts,residency.mjs,actions.mjs,tab-drag.mjs,tab-focus.mjs}`, `README.md`. [이전 WebGL 2 측정](../../../artifacts/editor/browser-MOO9TW/pressure.json)에서 5개 탭 방문 후 장면은 3개, 장치는 5개 남았다. `artifacts/editor/33-context/retained-red.log` 참조. 현재 Three 백엔드는 외부에서 받은 캔버스를 폐기해도 컨텍스트를 직접 반납하지 않는다. 에디터가 고의로 유휴 뷰를 정리할 때만 렌더러 구독을 먼저 해제하고 브라우저의 컨텍스트 반납·복원 이벤트를 기다린다. 닫기·오류 시 리스너를 제거한다. 예기치 않은 장치 손실은 기존 오류 경로로 보낸다. 확장을 지원하지 않는 환경에서는 이전처럼 장면만 해제한다.
- Node 24.18.0, npm 11.16.0. 타입·미사용 선언·Prettier·모델 75건과 독립 프로덕션 빌드 통과. 이 중 확장 미지원·이미 손실된 장치·중단·실패 처리는 모형 4건이다. [전체 검사 30종](../../../artifacts/editor/32-verification/audit.json) 이후 변경된 경로와 제작 빌드를 [추가 실행 15건](../../../artifacts/editor/33-context/report.json)에서 확인했다. `node artifacts/editor/33-context/verify.mjs --complete`로 실제 장치와 저장 파일, 재진입 후 리스너·카메라·타깃 수를 다시 대조했다. 오류·경고 0. 계측 없는 5743 개발 서버의 [실제 Chrome 화면](../../../artifacts/editor/32-verification/dev/check-gIkzwA/three-tabs.png)도 확인했다.
- Chrome 159, headless, 1400×900, DPR 1, Apple M1 Max. WebGPU와 WebGL 2 각각 18개 탭을 순회하며 한 탭을 표시했을 때 장치 3개, 타깃 42개다. 첫 캔버스의 동일한 DOM 요소·카메라·시각 5초·선택·초안 518 m를 되찾고 적용했다. 17개 탭을 닫은 뒤 타깃 14개, 뷰 리스너 11개, 루프 1개가 남았다. `artifacts/editor/browser-{Pcj3lM,UztCJp}/{pressure.json,report.json,restored.png,console.json}`. 한 번의 복귀 조작은 각각 143.0 ms, 206.7 ms로 관찰했다. Playwright와 3회 화면 갱신을 포함하며 일반 성능 수치로 사용하지 않는다. 배포용 파일 선택기부터 첫 장면까지 스크립트의 압축 해제 크기는 229,519 B에서 4,598,997 B로 증가했다.
- 독립 앱의 요청 범위를 검증했다. 기존 Studio 진입점, 코어·CLI, 원본 월드, 루트 설정은 에디터 세션에서 수정하지 않았다. 별도 커밋·푸시·배포 없음. 진행 기록과 증거는 각각 이 파일과 `artifacts/editor/`에 있다. 마지막 경계 확인은 `artifacts/editor/33-context/final/`과 `artifacts/editor/32-verification/ownership.json`에 남겼다. 파일 저장과 같은 브라우저의 선택적 변경 제안까지 확인했다. 원격 공동 편집과 Progressive JSON은 별도 범위다.
- 다음 공동 연동 과제는 기존 Studio에 대상 ID·속성·기준 버전이 명시된 편집 명령을 연결하는 것이다. 완료 기준은 같은 지연 입력 회귀에서 동쪽 510 m 유지, 서쪽에만 530 m 적용 또는 취소, 직접 편집과 명령 경로의 동일한 게임 이력이다. 이 단계는 공유 소스 소유 세션과 연결 시점을 맞춘다.


## 2026-12-20 KST · 32 · 전용 빌드와 독립 검증

```sh
node --version
npm --version
node --import tsx --test packages/cli/tests/workspace.test.ts
node --import tsx packages/cli/src/main.ts inspect workspace -f docs/features/spatial-editor/boreal.workspace.json --workspace --selection scene=west-guard --json
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run build
npm --prefix packages/editor run test:production
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run test:sample
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:roundtrip
```

- `packages/editor/README.md`에 시작 링크, 탭·그룹과 도구 배치의 차이, 편집, 파일별 저장 범위, 공유와 전용 검사 방법을 기록했다. Prettier는 `packages/editor` 내부의 소스·테스트·예제·설정·README에만 적용했다. `artifacts/editor/32-verification/`에서 CLI 8건·검사 결과·빌드·실행별 증거 목록을 관리한다. 기존 5743 서버는 유지하고 테스트마다 임시 포트와 프로필을 쓴다. 루트의 CLI·코어 작업 중 HEAD가 변경되므로 한 커밋만 검사한 결과로 해석하지 않는다.
- 실제 Apple GPU, Chrome 159, headless, DPR 1에서 초기·도킹·복원 화면 `artifacts/editor/browser-dEVBip/{initial.png,docked.png,restored.png,inspector-375.png}`을 직접 대조했다. 사본은 510/470 m, 명시적으로 서쪽에 적용한 뒤 510/530 m. 4회 이동·복제·닫기 전후 프레임 예약 주체 1, 구독 1, 뷰 리스너 11, 기하 5, 텍스처 18, 렌더 타깃 14, Three 카운터 54,069,592 B로 일치했다. GPU 전체 메모리 수치가 아니다.
- `artifacts/editor/browser-UYugbN/{sample.editor.json,reviewed.editor.json,compare.png}`에서 같은 선언으로 연 두 그룹을 비교했다. `browser-09uzgc/{split.editor.json,split.workspace.json,cli.json,restored.png,mobile.png}`의 CLI 판독과 새 프로필 복원값이 같았다. `browser-ZBKKB5`에서 실제 다운로드 파일명으로 월드, 그룹과 신호 탭을 복원했다. `browser-51ohcM`의 183개 도구 중 9개 표시, 25회 먼 위치 왕복 중 복귀 조작 p50 126.5 ms, p95 220.5 ms는 Playwright와 3회 화면 갱신을 포함한 이번 실행 관측값이다.
- 헌법 §3.8·§14 검토에서 선택 범위는 도구 ID와 분리하고 소스·명령과 클릭은 같은 검증 함수를 거친다. 설명선은 배치에만 남고 신호의 단위·범위·시계는 컴파일러가 확인한다. 그룹·도구 이동은 기존 배치 연산으로 재합성한다. 명령 권한과 의존성, 적용 전 차이, 실패 위치를 추적한다. 브라우저 수명과 리소스 정책은 호스트에 한정한다.
- [사용법](../../../packages/editor/README.md)의 전용 실행 30종을 순차 실행했다. 실제 Chrome 시나리오 29종 모두 통과, 오류·경고 0, PNG 97장. `node artifacts/editor/32-verification/audit.mjs --complete`에서 로그와 CLI 판독값·에디터 저장본·렌더러 카운터를 다시 검사했다. [결과와 실행 경로](../../../artifacts/editor/32-verification/audit.json)에 개별 콘솔과 환경 파일을 찾을 수 있는 폴더를 명시했다.
- `npm --prefix packages/editor run test:boundary` 통과. `artifacts/editor/boundary-ALkU6y/{report.json,graph.json,player.log,ui-player.log,consumer.log,ui-core.log}`의 독립 사본에서 코어 83, 게임 UI 50, Player 224, CLI 275개 모듈 경로에 에디터 참조 0. 기본 Player는 11개 월드와 시점 복구, HUD 11개 프레임·픽셀 대조를 통과했다. 코어를 별도 패키지로 설치한 ESM 소비자와 공용 UI 검사 7건도 통과했다. 사본, 프로필, 임시 빌드를 삭제했다.
- 기존 Studio는 변경하지 않았다. 연동 시 문서·구조물 ID·속성 경로·기준 버전을 함께 받는 편집 명령과 뷰포트별 입력 범위가 필요하다. CLI는 순수 배치 모듈을 단일 어댑터에서 사용한다. 다음은 WebGL 2에서 오래 숨은 캔버스에 그래픽 장치가 누적되지 않고 복귀 후에도 입력과 카메라, 초안과 편집 결과를 보존하는지 확인한다.


## 2026-12-20 KST · 31 · 긴 탭 줄의 드래그와 취소

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
for t in tab-drag tab-focus composition canvases; do npm --prefix packages/editor run "test:$t"; done
```

- `packages/editor/src/{ui/CanvasGroups.tsx,ui/tabScroll.ts,groups.css}`, `tests/tab-drag.mjs`, `package.json`. 1040px 너비에서 23개 탭을 열고 마지막 탭을 첫 위치까지 끌었다. `artifacts/editor/31-overflow/{red.log,regression/tab-drag.log,enter/tab-drag.log,trace.mjs}`와 `browser-pYdETD/trace.json`에서 빠르게 여러 자식을 통과할 때 dragenter만 오고, 취소 후 브라우저의 마지막 스크롤로 닫기 버튼이 잘리던 경로를 확인했다.
- 드래그 중에만 가장자리 이동을 예약하고, 스크롤과 드롭 때 포인터 아래를 다시 판정한다. 실제 Chrome에서 취소 시 전체 순서, 배치 버전, 활성 탭 노출과 양방향 장거리 이동 후 한 번의 실행 취소를 확인했다. `artifacts/editor/browser-KjrMRC/{before.png,after.png,reordered.editor.json,report.json,console.json}`. 타입, 모델 71건과 브라우저 4종 통과. `artifacts/editor/31-overflow/final/`.
- 공용 API 요청 없음. 다음은 사용법의 명령을 실행하고 새 빌드의 기능·호환성·의존 관계를 독립 검사와 브라우저에서 확인한 뒤 증거와 제한 사항을 정리한다.


## 2026-12-20 KST · 30 · 작업 그룹 최대화와 작은 창의 키보드 이동

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
for t in group-focus palette tab-focus canvases sample responsive residency; do npm --prefix packages/editor run "test:$t"; done
```

- `packages/editor/src/{App.tsx,model/canvases.ts,model/palette.ts,ui/CanvasGroups.tsx,ui/QuickOpen.tsx,groups.css}`, `tests/{group-focus.mjs,palette.test.ts}`, `package.json`. 480px에서 두 탭이 같은 줄에 보이는데 Alt+PageDown으로 넘어가지 않던 실패를 `artifacts/editor/30-focus/red.log`에 남겼다. 표시와 키보드가 실제 그룹·모아 보기·최대화에 같은 함수를 쓴다. Alt+Enter, 그룹 버튼 또는 명령 검색으로 확대하고 Alt+숫자로 다른 그룹에 집중한다. Esc로 개별 입력, 도구 전체 화면, 그룹 최대화 순으로 복귀한다. 새 분할 결과는 바로 보인다.
- 실제 Chrome에서 최대화 전후 배치 파일, 카메라, 리스너 수, 캔버스 인스턴스, 배치 및 게임 이력을 대조했다. 서쪽 초안 518 취소 후 521 유지. `artifacts/editor/browser-bA1on2/{large.png,other.png,restored.png,before.editor.json,after.editor.json,report.json,console.json}`. 모델 71건 및 브라우저 7종 통과. 코어의 `simulation.ts`에서 `Context.tick` 누락이 일시적으로 발생했다. 공용 수정 없이 재검사 통과. `artifacts/editor/30-focus/{first,regression}/check.log`.
- 공용 API 요청 없음. 다음은 탭이 한 줄 너비를 넘을 때 먼 위치로도 끌어 재정렬할 수 있게 하고 드래그 취소 시 배치가 같은지 확인한다.


## 2026-12-20 KST · 29 · 링크로 비교하는 두 캔버스

```sh
npm --prefix packages/editor run dev
# http://127.0.0.1:5743/?sample=two-canvases
npm --prefix packages/editor run check
npm --prefix packages/editor test
for t in sample canvases imports composition commands roundtrip; do npm --prefix packages/editor run "test:$t"; done
```

- `packages/editor/src/{main.tsx,session.tsx,model/editor.ts,ui/Project.tsx,tools.css}`, `examples/two-canvases.commands.json`, `tests/{canvases.test.ts,sample.mjs,composition.mjs}`, `package.json`. 링크 진입 시 기본 그룹 하나만 보이던 실패와 초기 선택이 첫 그룹에만 있던 실패를 `artifacts/editor/29-sample/{browser-red.log,scope-red.log}`에서 재현했다. 내장 배치 선언을 쓰기 권한이 배치에만 있는 순수 계획 함수로 해석한다. 외부 명령을 URL에서 받지 않는다. 초기 그룹과 나중에 추가한 그룹에 같은 선택 규칙을 적용한다.
- Chrome에서 나란히 열린 구조물과 설경, 서로 다른 장면 선택·시점, 합치고 다시 분할한 상태, 좁은 폭의 탭을 확인했다. 직접 링크와 명령 검토 후 승인으로 저장한 파일은 동일하다. `artifacts/editor/browser-bFJfM3/{sample.editor.json,reviewed.editor.json,compare.png,compact.png,choose.png,report.json,console.json}`. 타입·모델 70건과 브라우저 6종 통과. `artifacts/editor/29-sample/{compare,regression}` 참조.
- 공용 변경 없음. `@everlight/cli/workspace`는 재확인 시에도 설치되지 않아 기존 어댑터로 소스를 사용했다. 다음은 그룹을 잠시 확대하고 복원해도 작업 중인 입력, 배치, GPU 뷰가 유지되며 좁은 창에서 보이는 탭 순서대로 키보드 이동이 되는지 검증한다.


## 2026-12-20 KST · 28 · 실제 저장 파일을 함께 다시 열기

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:roundtrip
for t in browser imports composition linked-tabs leave; do npm --prefix packages/editor run "test:$t"; done
```

- `packages/editor/src/{App.tsx,ui/Import.tsx,model/imports.ts}`, `packages/editor/tests/{imports.test.ts,roundtrip.mjs}`, `package.json`. `artifacts/editor/28-roundtrip/{browser-red.log,model-red.log}`와 `browser-0VhosZ/reopen.json`에서 제안 파일명 Boreal-Reach.json과 배치의 examples/studio/worlds/01-boreal.json이 달랐다. 배치 참조의 기본 파일명을 사용하고, 이름이 달라지면 새 월드와 고정 대상을 확인한 뒤에만 연결한다. 선택이 필요 없는 도구의 unselected 값은 연결 대상에서 제외했다.
- 실제 Chrome에서 다운로드한 01-boreal.json과 배치를 새 프로필에서 열어 동쪽 510 m, 서쪽 470 m, 두 그룹과 신호 탭을 복원했다. 이름을 바꿔 열었을 때 취소·적용·배치 실행 취소를 대조했다. `artifacts/editor/browser-Yflzq2/{01-boreal.json,reopen.json,restored.png,confirm.png,studio.editor.json,reopened.editor.json,relinked.editor.json,report.json,console.json}`. 타입과 모델 69건, 브라우저 6종 재검사 통과. `artifacts/editor/28-roundtrip/regression/`, `browser-{SJygXT,SrcsNy,HJnqeV,9GjvkF,Blq3I1,0KCB0E}`.
- 공용 API 변경 없음. 파일명은 동일한 내용의 증명이 아니므로 다른 월드의 누락된 고정 대상은 다시 연결해야 한다. 다음은 기본 첫 화면을 유지하며 사용자가 두 캔버스를 즉시 비교할 수 있는 예제를 제공하고 탭 병합과 분할을 재검증한다.


## 2026-12-20 KST · 27 · 미확정 입력 탐색과 브라우저 닫기

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:leave
npm --prefix packages/editor run test:tab-focus
npm --prefix packages/editor run test:drafts
npm --prefix packages/editor run test:responsive
npm --prefix packages/editor run test:browser
```

- `packages/editor/src/{App.tsx,editor.css,model/changes.ts}`, `tests/{changes.test.ts,leave.mjs}`, `package.json`. `artifacts/editor/27-leave/browser-red.log`에서 초안이 남은 탭이 이탈 확인 없이 닫혔다. 확정 중인 편집, 초안, 변경된 월드·배치·별도 UI에만 브라우저 이탈 확인을 등록한다. 활성 탭만 바뀐 경우는 제외하되 저장본에는 활성 탭을 기록한다. 하단 미확정·UI 미저장을 누르면 해당 도구를 연다.
- 실제 Chrome이 표시한 beforeunload를 취소해 원래 입력을 유지하고 두 파일을 다운로드한 뒤 탐색만 한 경우와 새 프로필에서 연 경우는 바로 종료했다. `artifacts/editor/browser-{xRTK2v,rWpHfE}/{hidden.png,report.json,console.json}`. 타입과 모델 67건, 포커스·초안·반응형·기본 회귀 `browser-{0JpJmc,RLlGE2,EaIKEo,R5e1Cg}` 통과.
- 공용 API 변경 없음. 저장 표시 기준은 브라우저에 다운로드를 요청한 시점이다. 취소된 다운로드와 브라우저 자체의 이탈 확인 제한은 감지할 수 없다. 다음은 실제 제안 파일명으로 저장한 월드와 배치를 함께 열어 편집값·그룹을 복원하고, 파일 이름이 달라졌을 때 명시적으로 연결할 수 있는지 확인한다.

## 2026-12-20 KST · 26 · 소스 탭의 읽던 위치와 줄 이동

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:source-tabs
npm --prefix packages/editor run test:signals
npm --prefix packages/editor run test:tools
npm --prefix packages/editor run test:play
npm --prefix packages/editor run test:special
npm --prefix packages/editor run test:drafts
```

- `packages/editor/src/model/{editor,reading}.ts`, `src/ui/{Sources,SourceArea,Special,Play,Tools}.tsx`, `src/{App.tsx,tools.css}`, `tests/{source-tabs.mjs,reading.test.ts}`, `package.json`. 도구와 형식별 커서·선택·스크롤을 세션에 보존한다. 선언·신호·규칙·UI에 현재 줄, 진단 줄, 가시 범위 줄 번호와 Ctrl/⌘+G 행·열 이동을 공통 적용했다. 입력 필드의 Tab 이동을 유지한다.
- `artifacts/editor/browser-uMJFDB/reading.json`에서 형식 및 선택 초기화, `browser-QGc3OW/input-trace.json`에서 네이티브 input 중 재렌더로 값이 복원되는 경우를 재현했다. React가 입력을 처리하게 하고 스크롤과 선택을 관찰한다. `26-source/crlf-red.log`에서 CRLF 원본 오프셋으로 `m/s2` 대신 다른 문자열이 선택됐다. 엔진이 계산한 행·열을 LF로 정규화한 브라우저 위치로 옮겼다.
- Chrome의 Playwright fill로 12,000줄을 삽입하는 검사는 30초를 초과했다. `artifacts/editor/26-source/{raw-input.mjs,raw.log,browser2.log}`의 빈 textarea도 4천 줄에 input 이벤트가 8천 번 추가됐다. 여러 줄 입력 검사를 유지하고 긴 문서는 실제 파일로 열었다. 12,041행 이동, 가상 줄 번호 80개 미만, 잘못된 주소·취소·읽기 전용 복귀·모바일·나란히 보기를 `artifacts/editor/browser-zlNfZo/{reading.json,large.png,mobile.png,restored.png,signal.png,split.png,report.json}` 및 `browser-vwLOsq`에서 확인했다.
- 타입과 모델 66건 및 신호·도구·플레이·전문 도구·초안 회귀 통과. `artifacts/editor/26-source/regression/`, `browser-{bMOFTd,Dvq1Qg,gtHzub,hAkpd2,8Pv38O}`. 공용 API 변경 없음. 다음은 미저장 배치·게임·초안이 있을 때 탭과 브라우저 종료를 구별하고 탐색만으로 이탈 경고가 생기지 않는지 검증한다.

## 2026-12-20 KST · 25 · 프로덕션 진입점과 실제 로딩

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor run build
npm --prefix packages/editor run test:production
PRODUCTION=1 npm --prefix packages/editor run test:browser
PRODUCTION=1 npm --prefix packages/editor run test:canvases
GL=1 PRODUCTION=1 npm --prefix packages/editor run test:production
GL=1 PRODUCTION=1 npm --prefix packages/editor run test:browser
GL=1 PRODUCTION=1 npm --prefix packages/editor run test:canvases
GL=1 PRODUCTION=1 npm --prefix packages/editor run test:residency
```

- `packages/editor/src/{main.tsx,session.tsx,host/source.ts,host/view.ts,ui/Import.tsx}`, `vite.config.ts`, `index.html`, `tests/{launch,production}.mjs`, `package.json`. 파일 선택 후 편집 모듈, 뷰포트 장치 생성 시 렌더러를 불러온다. 기존 인라인 지형 자료의 모듈을 별도 청크에 배치했다. 개발용 스크립트·웹소켓 예외는 Vite 개발 모드에서만 추가한다. 프로덕션 검사는 로컬 preview, 임의 포트, 별도 프로필을 사용한다.
- `artifacts/editor/25-bundle/{initial-build.log,modules.mjs,original.json,chooser-red.log,updated-build.log,lazy-build.log,production2.log}`. 처음에는 외부 월드 파일의 고정 대상이 첫 구조물인 점을 놓쳐 높이 검사가 실패했다. 선택 추적 첨탑에 적용하도록 검사 대상을 고친 뒤 파일 선택 화면의 과도한 로딩을 재현했다.
- Chrome 159.0.8154.108 arm64, headless, 1440×900 DPR 1, 새 프로필, `?measure&project=open`. PerformanceResourceTiming의 경로가 .js로 끝나는 항목 decodedBodySize 합은 입력 대기 시 4,318,722 → 1,695,060 → **229,156 B**, Boreal 첫 프레임 후 4,577,236 → 4,581,187 B. 첫 화면만 절감했다. 전체 빌드에는 다른 월드용 에셋도 포함된다. `artifacts/editor/browser-{jyuXuR,ZZ6k9Y,IIfSr7}/{report.json,console.json,environment.json}`. `browser-IIfSr7/public.png`는 계측 없이 기본 URL 재진입 후 동쪽 510m와 두 탭을 확인한 화면이다.
- WebGPU 1차 빌드의 편집·그룹·위치·다른 프로젝트는 `browser-{VV5RkC,aWa4wK,UcHVjc,FJVa7t}` 통과. 최종 분리 후 WebGPU는 `browser-IIfSr7`, WebGL 2의 선택·편집·그룹·다섯 뷰포트 회수는 `browser-{uUUWVr,W3GqFP,r9EYjU,sfycAL}` 통과. 공용 API 변경 없음. 다음은 선언과 신호 탭을 오갈 때 읽던 형식·줄·선택을 유지하며 진단 위치로 이동하는지 검사한다.

## 2026-12-20 KST · 24 · 저장 가능한 합성과 기존 선택 범위

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:linked-tabs
npm --prefix packages/editor run test:tab-focus
```

- `packages/editor/src/model/canvases.ts`, `tests/{mixed-tabs.test.ts,linked-tabs.mjs}`, `package.json`. CLI의 탭별 캔버스가 다른 탭의 뷰포트 선택을 추적하는 경우 각각을 분리하면 전환을 적용할 수 없었다. 분리 가능한지 기존 CLI 연산으로 확인한다. 서로 의존하는 원본은 하나의 작업 탭 안에 기존 도구 탭으로 유지한다. 캔버스 복제 시 북마크도 사본 ID로 복사한다.
- `artifacts/editor/24-composable/{model-red.log,check.log,model.log}`. 두 누락 재현 후 타입과 모델 63건 통과. 고정 시드의 320회 조작에서 잘못된 참조 25건을 섞고 매번 기존 값 불변, 1대1 도구 참조, CLI 검증, 게임 객체 동일성, 직렬화 복원 및 중간 취소·재실행을 대조했다.
- 실제 Chrome에서 연결된 탭의 선택 추적과 지연 초안, 기존 배치 원형 저장, 복제한 캔버스를 새 프로필로 다시 열어 해당 북마크만 지우고 원본으로 이동하는 동작을 확인했다. `artifacts/editor/browser-7iBMN8/{linked.png,bookmarks.png,legacy.workspace.json,copy.editor.json,local.editor.json,report.json,console.json}`.
- 공용 API 변경 없음. 다음은 로컬 프로덕션 빌드의 모듈·워커 로딩을 측정하고 WebGPU와 WebGL 2에서 개발 서버와 동일하게 편집·복원할 수 있는지 확인한다.

## 2026-12-20 KST · 23 · 넘치는 탭과 키보드 포커스

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor run test:tab-focus
npm --prefix packages/editor run test:palette
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:composition
npm --prefix packages/editor run test:tool-tabs
npm --prefix packages/editor run test:responsive
```

- `packages/editor/src/{App.tsx,ui/CanvasGroups.tsx}`, `tests/tab-focus.mjs`, `package.json`. 16개 탭에서 1800→1024px로 줄이면 선택한 탭 왼쪽이 1539px에 남았다. Delete, 이름 확정·취소, Alt+PageUp/Down으로 이동한 뒤 포커스도 잃었다. `artifacts/editor/23-tab-focus/{browser-red,split-race-red,breakpoint-red}.log`, `browser-91BcfF/focus.json`, `browser-Hcq0yH/resize.json`.
- 목록과 선택 탭의 크기 변화를 관찰해 해당 탭을 보이게 했다. 키보드 분할, 이동, 닫기 및 좁은 창 전환 시 같은 ID를 찾아 포커스를 복원한다. Alt+Shift+좌우로 인접 탭과 순서를 바꾼다. 입력 필드나 열린 대화상자의 포커스는 유지한다.
- 실제 Chrome의 너비 375~1800px 전환과 960px 경계 반복 검사 3회 통과. `artifacts/editor/browser-{tzkVZR,32NP4L,QOSbpC}/{resize.json,focus.json,report.json,narrow.png,phone.png}`. 팔레트·캔버스·배치 합성·독립 도구 탭·작은 창 회귀는 `browser-xwbCwq`, `browser-ErLbFu`, `browser-JY1wZb`, `browser-ywM9HR`, `browser-RaR2Yn` 통과.
- 공용 API 변경 없음. 다음은 기존 CLI 탭이 다른 탭의 선택을 추적하는 경우와 캔버스 복제 시 탭별 북마크까지 독립적으로 편집·저장할 수 있는지 검증한다.

## 2026-12-20 KST · 22 · 그룹을 이동한 후에도 탭 ID로 변경 병합

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:group-share
npm --prefix packages/editor run test:share
```

- `packages/editor/src/model/share.ts`, `src/ui/Share.tsx`, `src/tools.css`, `tests/{share.test.ts,group-share.mjs}`, `package.json`. 그룹 배치 트리의 순서와 각 탭의 내용·이름·북마크를 나누어 비교한다. 탭 ID로 조립하고 CLI와 메타데이터 검증을 모두 통과해야 검토할 수 있다. 같은 탭 내 도구 구성은 배치와 함께 선택한다. 참조가 깨지는 조합이나 충돌하는 신규 ID는 전체 배치 중 하나를 선택한다.
- `artifacts/editor/22-merge/{model-red.log,conflict-red.log,model2.log}`. 그룹 순서 변경과 동시 편집, 같은 ID 할당, 선택지에서 변경 도구를 알아보기 힘든 경우를 재현했다. 타입과 모델 60건 통과. `artifacts/editor/browser-P8C3WP/conflict.png`의 긴 원문을 도구명과 ID로 요약하고 별도 원본 값 비교로 옮겼다.
- 실제 Chrome 두 탭의 제안 교환, 검토, 병합, 그룹 취소 후 재선택에서 다른 쪽 탭의 변경을 보존하고 게임 버전과 설치 횟수를 유지했다. `artifacts/editor/browser-qv3pdv/{merged.png,conflict.png,mobile.png,two.editor.json,accepted.editor.json,report.json,console.json}`에서 1600px·375px 화면 및 저장본 일치를 확인했다. 게임 필드 병합·개인 설정·공유 파일 회귀는 `browser-9GjPvV` 통과.
- 공용 API 변경 없음. 다음은 다수의 탭을 열고 이동하고 축소했을 때 활성 탭이 가려지지 않고 키보드로 이동·닫기 후에도 바로 작업할 수 있는지 검증한다.

## 2026-12-20 KST · 21 · 키보드로 탭과 명령 찾기

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:palette
npm --prefix packages/editor run test:nested
npm --prefix packages/editor run test:commands
npm --prefix packages/editor run test:responsive
npm --prefix packages/editor run test:browser
```

- `packages/editor/src/model/{palette,editor}.ts`, `src/ui/{QuickOpen,CanvasGroups,Layout}.tsx`, `src/{App.tsx,groups.css}`, `tests/{palette.test.ts,palette.mjs}`, `package.json`. Ctrl/⌘+P로 캔버스와 도구를 찾고 Shift+Enter로 옆에 연다. 검색창에 `>`를 입력하거나 Ctrl/⌘+Shift+P로 명령을 찾는다. Alt+숫자는 그룹으로 이동한다. 좁은 창에는 탭 줄의 검색 단추가 있다.
- `artifacts/editor/21-palette/{browser-red,model-red}.log`에서 검색 부재, 내부 도구 탭 전환이 배치 취소를 차지하는 문제와 탐색 직후 그룹 취소가 불가능한 경우를 재현했다. 탭 탐색은 이력을 바꾸지 않는다. 기존 승인 대기 명령은 직전 저장 대상의 활성 탭이 달라지면 다시 검토한다. 타입과 모델 57건 통과.
- `artifacts/editor/browser-1MJZn9/{choose.png,split.png,mobile.png,report.json,console.json}`, `browser-GPlysz`에서 키보드 포커스·빈 결과·취소·미확정 표시·옆에 열기·그룹 합치기·375px 폭을 확인했다. 중첩·명령·반응형·기본 회귀는 `browser-ZBgH5A`, `browser-w7xRiH`, `browser-9DRfIT`, `browser-Pnnx5q` 통과.
- 공용 API 변경 없음. 다음은 두 세션이 서로 다른 캔버스 위치를 수정했을 때 각각의 변경을 유지하고, 같은 탭의 도구 구성 충돌 시 사용자가 일관된 배치를 선택할 수 있는지 확인한다.

## 2026-12-20 KST · 20 · 연결 오류의 양 끝과 실제 설치 상태

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:signals
npm --prefix packages/editor run test:tools
```

- `packages/editor/src/model/{signals,editor}.ts`, `src/ui/Sources.tsx`, `src/tools.css`, `tests/{signals.test.ts,signals.mjs}`, `package.json`. 엔진의 신호 스키마를 통과한 선언은 단위 검사에 실패해도 생산자·소비자·정의·클록·중간 변환의 소스 경로를 유지한다. 적용에는 전체 컴파일 성공이 필요하다. 같은 ID를 가진 다른 엔티티를 현재 신호의 실행 결과로 보여주지 않도록 실제 IR을 대조한다. YAML을 읽고 저장할 수 있으며 게임 연결과 별개다.
- `artifacts/editor/20-signals/{red,browser-red}.log`에서 거절된 연결의 생산자 버튼이 사라지는 문제를 재현했다. 타입과 모델 54건 통과. `artifacts/editor/browser-iDHYFq/{diagnosis.png,connected.png,collision.png,edited.signals.yaml,report.json,console.json}`에서 41행 22열 오류와 양쪽 단위·정의 탐색, 사용자 사본의 정확한 원문 저장, 실행 취소 후 재연결에서 1초의 6.5 m/s², 충돌 표시를 확인했다. 기본 제작 도구 `browser-WRFnuj`에서 예제의 11 m/s²도 재확인했다.
- 공용 API 변경 없음. 다음은 탭이 많아도 키보드로 캔버스·도구·명령을 검색하고 포커스를 옮길 수 있는지 검증한다. 검색과 취소가 월드나 배치 이력을 변경하지 않아야 한다.

## 2026-12-20 KST · 19 · 3D 축 핸들과 수치 위치 편집

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:position
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run test:responsive
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:play
npm --prefix packages/editor run test:tool-tabs
```

- `packages/editor/src/model/{position,editor,edit,registry}.ts`, `src/host/{handles,scene,stage}.ts`, `src/ui/{Position,Inspector,Viewport,Tools,Properties}.tsx`, `src/{main.tsx,App.tsx,position.css,editor.css}`, `tests/{position.mjs,position.test.ts}`, `package.json`. 인스펙터와 뷰포트에서 m 단위 평행 이동을 공유한다. G 또는 버튼으로 편집을 시작하고 키보드·드래그·수치 입력으로 좌표를 정한다. 엔진이 만든 부재 중 부피가 큰 합금 부재 최대 48개로 선 미리보기를 만든다. 재생 중 편집을 시작하면 정지한다. 확정 전 원본 월드와 이력을 건드리지 않는다.
- `artifacts/editor/19-position/{partial,model1,browser-red,browser1}.log`에서 위치 초안 누락과 입력 범위 문제, 확대 후 왼쪽 이동 단추가 화면 밖으로 사라지는 현상을 확인했다. 엔진의 좌표 스키마로 고가교 제어점까지 검사하고 이동 단추를 카메라 옆에 넣었다. 모델 52건과 타입 검사 통과. 투영은 별도 Three.js 카메라 두 대로 세 축을 검증했다.
- `artifacts/editor/browser-8qfvDx/{preview.png,locked.png,uncommitted.world.json,moved.world.json,conflict.png,focus.png,report.json}`에서 1550×962, 배율 130%로 46px 끈 좌표가 재투영 시 46.04px였다. G와 Esc를 추가한 `browser-MMyqY4`에서도 서쪽만 [90.5, 23, -2170.1]로 확정, 미확정 저장본·게임 취소·다시 실행·충돌 차단과 분할 시 해당 그룹의 카메라 이동을 확인했다. 기본·작은 창·캔버스·독립 플레이·도구 탭 회귀는 각각 `browser-kdQohT`, `browser-Fx0qUW`, `browser-NOkGOq`, `browser-l8qfy9`, `browser-QB6yd8` 통과.
- 공용 API 변경 없음. 다음은 잘못 연결된 신호도 원본의 양쪽 끝을 찾아갈 수 있게 하고 YAML 저장·재연결 후 실행 결과를 대조한다.

## 2026-12-20 KST · 18 · 캔버스와 도구를 같은 탭 줄에 배치

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:tool-tabs
npm --prefix packages/editor run test:docking
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:commands
npm --prefix packages/editor run test:drafts
```

- `packages/editor/src/model/{canvases,editor}.ts`, `src/ui/{CanvasGroups,Tools,Docking,Properties}.tsx`, `src/ui/transfer.ts`, `src/{App.tsx,groups.css,tools.css}`, `tests/{canvases.test.ts,tool-tabs.mjs}`, `package.json`. 도구 선택창에서 새 탭을 바로 열 수 있다. 도구 메뉴와 Shift + 제목 끌기로 기존 도구를 단독 탭으로 분리하거나 다른 캔버스에 넣을 수 있다. CLI 도구 참조 한 개가 탭의 내용이 된다. 탭 이동과 복제, 새 탭, 분할, 그룹 합치기 및 비율 조정은 동일한 선언과 명령을 쓴다. 탭의 미확정 표시와 가로 휠 탐색을 추가했다.
- `artifacts/editor/18-tabs/{red,browser-red,direct-red,scope-red}.log`에서 명령·초안 표시 누락 및 새 시점이 기존 선택을 공유하는 경우를 재현했다. 새로 연 시점과 복제본은 새 선택 범위를 쓴다. 추적 중인 대상을 분리할 때 무엇을 고정할지 표시하며, 다른 탭의 뷰포트를 따르려면 이동할 범위를 지정한다. 연결된 선택을 공급하는 마지막 뷰포트 단독 이동은 `canvas.provider`로 거부한다. 새 탭으로 복제할 수 있다.
- 타입 검사, 모델 47건 통과. `artifacts/editor/browser-JPRxYs/{standalone.png,preview.png,camera.png,hierarchy.png,tools.editor.json,report.json,console.json}`에서 실제 Chrome WebGPU로 동쪽 547m 초안과 닫기 방지, 그룹 사이 도킹, 반복 취소·복구, 탭으로 끌기, 기존 뷰를 유지하는 카메라 복제와 독립 계층 선택을 확인했다. 직전 도킹·캔버스·명령·초안 회귀는 `browser-5MFKDj`, `browser-ShfGxg`, `browser-bbZKlh`, `browser-9MmKL0`.
- 공용 API 변경 없음. 다음은 월드 좌표에서 축 이동을 선언하고 인스펙터와 뷰포트에서 같은 m 단위 명령을 적용한다. 서로 다른 두 카메라에서의 투영, 대상 및 버전 고정, 취소와 이력 독립성이 완료 기준이다.

## 2026-12-20 KST · 17 · 숨은 3D 뷰 자원 회수

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor run test:residency
GL=1 npm --prefix packages/editor run test:residency
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run test:play
npm --prefix packages/editor run test:canvases
```

- `packages/editor/src/host/{scene,view}.ts`, `src/App.tsx`, `src/ui/{Special,Viewport}.tsx`, `tests/residency.mjs`, `package.json`. Chrome 1400×900, DPR 1에서 다섯 캔버스를 차례로 열었다. `artifacts/editor/browser-ak7r7L/pressure.json`은 1개만 보이는데도 70개 타깃과 270,347,960바이트를 보였다. 같은 시뮬레이션의 숨은 뷰는 최근 두 개만 즉시 전환하도록 유지한다. 나머지는 렌더 스테이지를 해제하고 입력·선택·카메라·캔버스는 유지한다. 스테이지 참가와 퇴장은 월드 반영과 직렬화한다.
- `artifacts/editor/browser-QocGOy/{pressure.json,report.json,restored.png,console.json}`에서 WebGPU 활성 장치 3개, 타깃 42개, 162,208,776바이트였다. `browser-MOO9TW`의 강제 WebGL 2는 장치 5개, 타깃 42개, 162,286,215바이트다. WebGL의 dispose는 컨텍스트를 잃게 하므로 스테이지와 출력 크기만 회수한다. 바이트는 Three.js가 집계하는 값이며 장치의 총 메모리를 나타내지 않는다. Playwright 클릭과 세 프레임 대기까지 포함한 첫 복원 1회는 각각 195.1ms, 561.3ms다.
- 회수 뒤 같은 DOM 캔버스, 실제 입력 핸들러 8개, 시각 5초, 카메라, 동쪽 선택을 확인했다. 다른 탭에서 변경한 월드로 재참여하고 빠르게 전환·닫아도 설치·컴파일 추가 없이 뷰 1개, 구독과 스케줄러 각 1개, 대기 프레임 0개다. 타입 및 기본·플레이·캔버스 브라우저 회귀 `browser-lClaob`, `browser-mzpsvE`, `browser-s1XKjw` 통과.
- 공용 코드 변경 없음. 다음은 도구 하나와 여러 도구를 담은 캔버스를 같은 수준의 탭으로 다룰 때 이동·복제·선택·초안 보존과 재결합을 검증한다.

## 2026-12-20 KST · 16 · 탭별 명령과 그룹을 보존하는 병합

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:composition
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:commands
npm --prefix packages/editor run test:imports
npm --prefix packages/editor run test:spatial
```

- `packages/editor/src/model/{canvases,commands,editor,imports,package}.ts`, `src/ui/{CanvasGroups,Navigator,Tools}.tsx`, `src/App.tsx`, `examples/two-canvases.commands.json`, `tests/{canvases.test.ts,composition.mjs}`, `package.json`. 같은 배치 연산을 직접 조작과 승인 명령에서 쓴다. 여러 캔버스에 대한 도구 추가와 배치 편집에 `canvas` ID가 없으면 `canvas.ambiguous`로 거부한다. 패키지 병합은 기존 그룹에 별도 분할을 추가한다. 한 장짜리 기존 파일끼리 병합할 때만 좌표를 평행 이동한다. 북마크 이름은 캔버스별로 중복을 검사한다.
- `artifacts/editor/16-composition/{red,browser1,browser2}.log`에서 잘못된 병합, 예시의 잘못된 CLI 변경 형식과 활성 탭을 자기 가장자리에 놓을 때의 실패를 확인했다. CLI가 지원하는 place와 resize로 나누고 활성 탭의 인접 탭을 기준으로 분할한다. 타입 검사와 모델 42건 통과. `artifacts/editor/browser-Pr85fW/{review.png,edge.png,merged.png,two.editor.json,merged.editor.json,report.json,console.json}`에서 실제 Chrome으로 명령 승인·거부, 이름 변경 취소, 검색 이동, 끌기와 키보드 분할, 복제·삭제, 4탭 병합·배치 취소를 검증했다. 기존 캔버스·명령·패키지·공간 검사는 각각 `browser-Zm4gnC`, `browser-P2AMql`, `browser-xdxbfN`, `browser-iGwPtn`.
- 공용 파일 변경 없음. 다음은 다섯 캔버스를 방문해 숨겨진 렌더 타깃이 누적되는지 측정하고, 다시 연 탭의 카메라와 시각·선택 및 컴파일 횟수가 보존되는지 확인한다.

## 2026-12-20 KST · 15 · 캔버스를 탭으로 열고 그룹 단위로 분할

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:canvases
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run test:docking
npm --prefix packages/editor run test:responsive
npm --prefix packages/editor run test:nested
```

- 사용자 요청에 따라 작업 공간 최상단의 각 탭이 캔버스 한 장을 소유한다. `packages/editor/src/model/{canvases,package,editor,spatial,docking}.ts`, `src/ui/{CanvasGroups,Layout,Tools,controls}.tsx`, `src/{App.tsx,groups.css,main.tsx}`, `tests/{canvases.test.ts,canvases.mjs,docking.mjs,spatial.mjs}`와 `package.json`이 중심이다. CLI의 탭·분할·선택 범위와 참조를 합성하고 이름과 영속 ID만 에디터에 보완한다. 기본 한 장은 기존 CLI 파일 그대로다. 페이지 이동은 배치 이력을 소비하지 않는다. 한 장을 복제하면 도구와 선택 범위도 독립된다.
- 실패 재현 `artifacts/editor/15-canvases/{browser-red,model-red,scale-red}.log`. 1차 브라우저 `browser-wnDReM`에서 나란히 연 창의 입력이 16px로 작아지거나 고정 대상이 잘렸다. 같은 행의 패널이 있는 분할은 화면 높이에 맞추고 내부 UI 밀도와 공간 좌표 변환을 분리했다. 1600×968, DPR 1의 Chrome WebGPU에서 높이 입력 약 30px, 실제 뷰 높이 약 654px. 타입 검사와 모델 39건, 개선 후 캔버스 테스트가 통과했다.
- `artifacts/editor/browser-mnZT7N/{just-split.png,split.png,three.png,tabs.png,mobile.png,restored.png,split.editor.json,split.workspace.json,cli.json,multi.world.json,report.json,console.json}`. 두 뷰의 다른 카메라·배율·선택, 같은 월드의 동쪽 519m와 서쪽 470m, 탭 이동과 세 그룹, 키보드 비율 조정, 새 프로필 복원과 CLI 재검사를 확인했다. 375px 너비에서는 그룹을 한 줄 탭으로 표시한다. 배율 개선 직전 기존 브라우저·도킹·작은 창·중첩 검사는 각각 `browser-onXw1p`, `browser-mEcNAW`, `browser-fE5bIO`, `browser-qPCGb1`에서 통과했다.
- 공용 파일 변경이나 새 API 요청 없음. 다음은 여러 캔버스에서 명령과 패키지 병합의 대상이 모호할 때 거부하고, 지정된 탭만 수정한 후 원본 그룹·북마크를 유지하는지 확인한다.

## 2026-12-20 KST · 14 · 구조물 사본과 UI 파일 보호

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:drafts
npm --prefix packages/editor run test:tools
npm --prefix packages/editor run test:special
```

- `packages/editor/src/{model/edit.ts,model/editor.ts,model/registry.ts,model/widgets.ts,host/hud.tsx,host/sessions.ts,ui/Properties.tsx,ui/Play.tsx,App.tsx}`, `tests/{ownership.test.ts,drafts.mjs}` 및 `package.json`. 계층 도구의 사본 입력이 탭을 바꾸면 사라졌다. 브라우저와 모델의 실패는 `artifacts/editor/14-drafts/{first,model-red}.log`. 복제와 m 단위 평행 이동을 명시적인 게임 명령으로 분리하고 같은 거래에 넣는다. 고가교는 모든 제어점을 같은 거리만큼 옮긴다. 초안은 최초 문서·대상·선택 범위·버전을 보관한다. 게임 UI의 마지막 내보내기 상태도 도구와 분리해 관리한다.
- 타입, 모델 36건 통과. `artifacts/editor/browser-AlXtys/{copy-conflict.png,copy.world.json,ui-unsaved.png,weather.ui.json,report.json,console.json}`에서 실제 Chrome WebGPU로 동쪽 사본에 X 242.5 m 이동, 전환 중으로 인한 사본 입력 소실 방지, 낡은 버전 거부, 미저장 UI의 닫기 차단과 저장본 복원·취소·다시 열기를 확인했다. 제작 도구 `browser-k9fV3A`, 전문 도구 `browser-AVoI1D` 재통과. 브라우저는 다운로드 요청을 발행하며 시스템의 영구 저장 성공까지 알 수는 없다.
- 공용 파일 변경 없음. 다음 목표는 뷰포트와 인스펙터에서 동일한 m 단위 이동 명령으로 X·Y·Z를 조정하고 다른 대상 선택, 취소, 확대 및 게임·배치 이력을 함께 검증하는 것이다.

## 2026-12-20 KST · 13 · 중첩 캔버스, 비활성 탭과 장거리 이동

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:nested
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run test:docking
npm --prefix packages/editor run test:spatial
```

- `packages/editor/src/{App.tsx,editor.css,ui/Layout.tsx,ui/slots.ts,model/spatial.ts,model/package.ts}`, `tests/{nested,spatial}.mjs`, `package.json`. `artifacts/editor/13-nested/{red,overview-red}.log`에서 3개만 보이는 배치에 128개 도구를 만들고, 8% 배율 하한 때문에 멀리 떨어진 182개 영역이 전부 잘리는 문제를 확인했다. 배치된 슬롯만 렌더링하고 탭을 따라 내부 캔버스에서도 검색된 항목을 중앙에 맞춘다. 넓은 범위에서는 각 영역을 클릭 가능한 표식으로 그린다.
- `artifacts/editor/browser-DAUkt8/{nested-result.png,report.json,console.json}`에서 Chrome WebGPU로 초기 3개만 표시, 124번째 인스펙터 중앙 히트 테스트, 초안 유지, 숨은 두 번째 GPU 뷰의 지연 생성과 재사용, 닫은 뷰의 실제 입력 리스너 0개 확인. 기본 회귀 `browser-AvJ7OD`, 도킹 `browser-qvmJyc`, 타입과 모델 33건 통과.
- 183개 시험의 첫 실행 `browser-HeMKQc`는 측정 후 종료 과정에서 중단돼 콘솔 기록이 불완전하다. 재실행 `artifacts/editor/browser-O3sD1m/{spatial.json,overview-all.png,distant.png,returned.png,console.json}` 1440×900 DPR 1, 전체 182개 영역과 원거리 도구 9개, 실제 Chrome WebGPU. 도구 찾기에서 Enter 후 월드 표시와 3회 RAF 대기까지 Playwright를 포함한 25회 중앙값 118.6 ms, 95백분위 146.8 ms. 전후 뷰 인스턴스 1, 입력·장치 등 리스너 11, 프레임 구독 1, 렌더 타깃 14, Three가 집계한 54,069,592 바이트 유지. 콘솔 오류 없음. 전체 GPU 사용량과 구분한다.
- 공유 파일 변경 요청 없음. 다음은 계층 창의 사본 입력과 독립 UI 선언의 저장 여부를 도구 표시 수명에서 분리하고, 모드 변경이나 닫기 시 손실되지 않는지 확인한다.

## 2026-12-20 KST · 12 · 포인터 도킹과 부동 창

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run test:docking
npm --prefix packages/editor run test:spatial
```

- `packages/editor/src/{App.tsx,editor.css,model/docking.ts,ui/Docking.tsx,ui/Tools.tsx}`, `tests/{docking.mjs,spatial.test.ts}`, `package.json` 변경. 최초 미니맵이 재생 버튼을 가렸다. `artifacts/editor/12-dock/red.log`와 `browser-39H9n4/map.png`에서 확인했다. 전체 맞춤에 미니맵 공간을 반영하고, Shift + 제목 드래그와 메뉴가 같은 CLI의 dock·float를 적용한다. 탭·분할 루트는 기존 트리를 캔버스 자식으로 감싸고 부동 창을 한 번의 배치 변경으로 더한다.
- `artifacts/editor/browser-XAaN6p/{map.png,preview.png,tab.png,floated.png,floating.workspace.json,report.json,console.json}`에서 입력 가림 해소, 왼쪽 미리보기, Esc 취소, 탭과 분리·스냅, 분할에서 꺼내기, 서쪽 초안 535 m와 같은 캔버스 유지 확인. 모델 33건, 공간 회귀 `browser-Fm2MIw` 183개 중 6개 표시, 복귀 63.5 ms 단일 표본. 개발 중 코어의 signals/schema.ts 및 transform.ts 타입 오류를 `12-dock/{check,recheck}.log`에 남겼고 공유 코드를 수정하지 않았다. 병렬 세션 변경 후 같은 명령으로 `12-dock/types.log` 통과.
- 다음은 중첩 캔버스나 비활성 탭에 숨은 도구를 표시할 때까지 만들지 않고 검색으로 목표 도구가 실제로 클릭되는지 검사한다.

## 2026-12-20 KST · 11 · 에디터가 없는 코어와 Player

```sh
npm --prefix packages/editor run test:boundary
```

- `packages/editor/tests/boundary.mjs`, `package.json` 변경. 초기 자산 질의 처리, 격리 빌드 출력 경합, 복사 누락과 소비자 임시 폴더가 상위 tsconfig를 발견한 실패를 `artifacts/editor/11-boundary/{first,second,third}.log`에 기록했다. 별도 빌드 트리에서 순차 실행하고 소비자는 원래 테스트의 OS 임시 디렉터리를 쓴다. Electron에는 이 실행만 쓰는 프로필 경로를 넘겼다.
- `artifacts/editor/boundary-LeGlyT/{report.json,graph.json,player/,hud/,consumer.log,ui-core.log}`. b192586 시점의 작업 사본, Node 24.18.0. esbuild 그래프 코어 76, 게임 UI 43, Player 218, CLI 250개 입력에 에디터 의존성 없음. 에디터 파일이 없는 사본에서 기본 Electron Player 11개 월드, 이동과 오류 복구, WebGPU apple metal-3, 패키징한 날씨 HUD 11개 프레임·픽셀 비교, UI 코어 7건, 배포용 tarball의 독립 ESM 소비자 전부 통과. 공용 산출물과 프로필은 건드리지 않았다.
- 기존 Studio로의 직접 통합은 별도 소유 범위다. 다음은 미니맵이 조작부를 가리지 않고 창을 끄는 중에 도킹 결과를 예측·취소할 수 있게 한다.

## 2026-12-20 KST · 10 · 탭과 파일을 통한 선택적 병합

```sh
npm --prefix packages/editor run check
node --import tsx --test packages/editor/tests/share.test.ts
npm --prefix packages/editor run test:share
```

- `packages/editor/src/{model/share.ts,model/preferences.ts,host/room.ts,ui/Review.tsx,ui/Share.tsx,ui/Project.tsx,main.tsx,App.tsx,tools.css}`, `tests/{share.test.ts,share.mjs,launch.mjs}`. 배치 사본에서 510을 찾은 초기 검사는 규칙 도구 높이 510px에도 걸렸다. 필드와 전체 배치의 동등성으로 정정했다. `artifacts/editor/10-share/`의 모형 3건, 사용하지 않는 import 정리 뒤 타입 검사 통과.
- `artifacts/editor/browser-GNppxG/`의 실제 Chrome WebGPU. 명시적으로 연결한 동일 출처 두 탭에서 공통 기준 470 m, 내 값 520 m와 받은 값 510 m를 구분하고 서쪽 530 m는 그대로 유지했다. 그룹 취소 후 520/530 m. 연결 해제 후 전송은 수신되지 않았다. 새 프로필로 개인 표시 설정과 게임 선언만 불러왔을 때 배치의 3개 도구는 그대로 유지됐다. `conflict.png`, `merged.png`, `desk.exchange.json`, `both.exchange.json`, `local.preferences.json`, `report.json`, `console.json` 참조.
- 전송 단위는 선택한 배치 또는 월드의 기준본과 현재 사본이다. 서비스나 원격 계정 연결 없이 파일과 같은 브라우저의 BroadcastChannel을 사용한다. 외부에서 받은 제안은 승인 전까지 적용하지 않는다. 다음은 에디터가 없는 격리 사본에서 기본 Player와 독립 코어 소비자 검사를 실행하고 의존성을 확인하는 것이다.

## 2026-12-20 KST · 09 · 다른 프로젝트로 배치 가져오기

```sh
npm --prefix packages/editor run check
node --import tsx --test packages/editor/tests/imports.test.ts
node packages/editor/tests/imports.mjs
```

- `packages/editor/src/{model/imports.ts,model/editor.ts,main.tsx,ui/Project.tsx,ui/Import.tsx,ui/Failure.tsx,ui/Sources.tsx,tools.css}`, `tests/imports.{test.ts,mjs}` 변경. 새 탭의 `?project=open`에서 로컬 JSON·YAML 월드를 검증한다. 파일 이름은 참조용이며 외부 URL로 사용하지 않는다. 원본 읽기 전용 보기는 선택한 파일을 따른다. 에디터 모듈과 새 탭 링크가 없을 때의 실패는 `artifacts/editor/09-package/`에 남겼다.
- 모델 검사 3건, 타입과 Chrome WebGPU 통과. `artifacts/editor/browser-LeTi9O/{map.png,mapped.png,solace-original.png,report.json,combined.editor.json,solace.world.json,retained.world.json,console.json}`. 잘못된 월드와 누락 확장, ID 중복, 유실된 고정 대상을 거부했다. 접두어 foreign, 고정 east-guard → inner로 보정해 Solace에 4개 도구를 추가했다. 월드 설치 1회. 사본의 inner만 980 m에서 981 m로 바뀌었고 배치만 취소해도 유지됐다. 가져온 선택 범위와 기존 범위를 분리했다.
- 작업 공간당 world 문서 한 개, 여러 프로젝트는 탭별로 연다. 공유 코드 변경 없음. 다음은 두 탭에서 엇갈린 편집을 병합하고 같은 필드의 충돌은 승인 전까지 보류하는 것이다. 개인 설정과 공동 배치, 게임 선언의 별도 복원도 확인한다.

## 2026-12-20 KST · 08 · 명령 검토, 재현과 변경 그룹

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
node packages/editor/tests/commands.mjs
```

- `packages/editor/src/{model/commands.ts,model/editor.ts,model/workspace.ts,model/widgets.ts,ui/Project.tsx,App.tsx,main.tsx,tools.css}`, `examples/boreal.commands.json`, `tests/commands.{test.ts,mjs}` 변경. JSON 키 순서만 바뀌어 게임 편집이 배치 이력에도 들어갔다. `artifacts/editor/08-review/model.log` 참조. 코어 sameData로 내용만 비교하고 회귀 검사 추가. 26건과 타입 통과. 거부된 렌더 설치 모형에서 두 이력과 버전을 보존했다.
- `artifacts/editor/browser-3MY7aR/`에서 Chrome WebGPU로 기본 게임 쓰기 거부, 선행 작업 누락·취소·낡은 버전 거부, 선택 승인(동 510 m, 서 470 m), 그룹 취소와 복구를 확인했다. 사람이 도구를 더한 뒤 `human.commands.json`을 새 프로필에서 실행해 `replayed.editor.json`이 `human.editor.json`과 같았다. `human.workspace.json`은 CLI로 검사했다. `review.png`, `accepted.png`, `report.json`, `cli.json`, `console.json` 참조. 게임 값이 배치 상세 아래에 보여 대상 ID 및 게임 효과가 먼저 보이게 순서를 바꾸고 후속 재검사 대상으로 두었다.
- 로컬 명령 파일 및 선택 승인 방식이다. 외부 모델·셸·네트워크 실행은 없다. 승인한 마지막 그룹에 별도 변경이 이어지면 개별 이력을 사용한다. 다음은 다른 월드로 배치 패키지를 옮길 때 ID와 확장, 고정 대상 충돌을 해소하고 기존 배치를 포함한 합성 결과를 복원하는 것이다.

## 2026-12-20 KST · 07 · 카메라, 표면, 행동과 게임 UI

```sh
npm --prefix packages/editor run check
node --import tsx --test packages/editor/tests/special.test.ts
node packages/editor/tests/special.mjs
```

- `packages/editor/src/{model/edit.ts,model/editor.ts,model/registry.ts,model/parameters.ts,model/widgets.ts,host/hud.tsx,ui/Play.tsx,ui/Tools.tsx,ui/Properties.tsx,ui/Sources.tsx,ui/Special.tsx,tools.css}`, `tests/{special.test.ts,special.mjs}`. 타임라인과 규칙 편집이 없었고, 표면 설정을 처음에는 모든 지형에서 사용할 수 있다고 가정했다. 실제 엔진이 Boreal의 산악 레이어 설정을 거부했다. `artifacts/editor/07-special/{semantics-red,model,browser-red}.log`. 허용한 지형 및 활성 렌더 패스에 맞게 필드를 노출한다. Matterhorn과 Romsdalen 사본 비교는 모델 검사로 했다. GPU에서 검증한 셰이더 편집은 Boreal의 노출이다. 임의의 셰이더 프로그램을 실행하지 않는다.
- 타입과 전문 도구 검사 4건, `artifacts/editor/browser-HmWgWj/` 실제 Chrome WebGPU 통과. 노출 1.1, 5초 68° 키 삽입·삭제·복구, 시작점 삭제 금지, Corona.front의 시작 시각 변경으로 5초 구름량이 0.441876에서 0.47로 바뀌었다. UI 파일의 위치·너비·문구를 조절한 뒤 별도 이력으로 복구했다. `custom.ui.json`, `special.{world,editor}.json`, `special.json`, `console.json`과 `{timeline,rules,ui-custom,profiler}.png` 참조.
- 현재 코어의 World에 게임 UI 파일 필드가 없어 별도 엔진 UI 선언으로 다룬다. 다음은 사람이 내보낸 배치를 구조화된 명령으로 재현하고 미승인 쓰기·버전 충돌·설치 실패 시 양쪽 이력을 보호하는 것이다. Progressive JSON은 범위 밖이다.

## 2026-12-20 KST · 06 · 다중 카메라, 독립 플레이와 공통 UI

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
node packages/editor/tests/play.mjs
node packages/editor/tests/responsive.mjs
```

- `packages/editor/src/{host/scene.ts,host/sessions.ts,host/hud.tsx,ui/Play.tsx,ui/Viewport.tsx,ui/Tools.tsx,App.tsx,main.tsx,tools.css}`, `tests/{play,launch}.mjs`. 두 카메라를 한 런타임에 도킹한 검사가 통과한 뒤 독립 플레이가 없어 실패했다. `artifacts/editor/06-play/first.log`. 독립 플레이는 생성 시 월드 사본을 유지하고 명시적으로 최신 사본을 다시 연다. 카메라 이동과 월드 선택을 공유하지 않는다.
- `artifacts/editor/browser-vZtCdE/{two-views.png,play.png,ui.png,lifecycle.json,console.json}`. 실제 Chrome WebGPU에서 두 카메라를 독립 회전한 뒤 월드 편집이 양쪽에 표시됐다. 플레이 2초에 sunbreak 전송 후 5초 기준 구름량이 0.441876에서 0.305876으로 바뀌고 편집 월드와 입력 기록은 불변. 같은 WeatherHud TSX가 게임 UI 도구와 플레이의 엔진 Screen을 통해 44%, 31%로 표시됐다. 숨김 기본 정지, 명시적 화면 밖 실행 시 시계만 진행하며 draw 수는 유지했다. 종료 후 해당 플레이의 프레임 구독·대기 RAF 0개, 뷰 생성/해제 각 1회. 분리된 canvas에 키·휠 이벤트를 보내도 처리되지 않았다. 활성 signal 리스너는 테스트에서 EventTarget을 별도 관찰했다.
- 모델과 모형 검사 16건, 작은 화면과 타입 검사 통과. Studio, Player, CLI 변경 없음. 공용 UI 모듈은 커스텀 리액트 렌더러가 이미 구현되어 있다. 다음은 카메라 키와 규칙의 직접 편집, 셰이더 매개변수, 독립 UI 파일 저장·복구를 실제 브라우저에서 확인하는 것이다.

## 2026-12-20 KST · 05 · 월드 사본과 신호 제작

```sh
npm --prefix packages/editor run check
node --import tsx --test packages/editor/tests/tools.test.ts
node packages/editor/tests/tools.mjs
npm --prefix packages/editor run test:browser
```

- `packages/editor/src/{App.tsx,main.tsx,ui/Tools.tsx,ui/Properties.tsx,ui/Sources.tsx,model/editor.ts,tools.css}`와 `tests/{tools.test.ts,tools.mjs,actions.mjs}` 변경. 첫 실패는 도구 추가 버튼과 그룹 입력 명령 누락이었다. `artifacts/editor/05-tools/{browser-red,params-red}.log`. 속성 여러 개를 같은 버전의 한 그룹으로 확정한다. 검사 5건과 타입 검사 통과. 기본 브라우저 회귀는 등록 모델을 반영한 `browser-L8Z4zw`에서 통과했다.
- `artifacts/editor/browser-mhhnm6/`의 Chrome WebGPU에서 east-scout 복제, 테두리 #44aacc, 설선 990 m·태양 고도 18° 동시 적용과 취소·재실행, TS 원본 읽기 전용, YAML 오류 거부와 haze 0.65 적용, JSON 전환을 확인했다. 신호 양 끝을 원본에서 열고 변환 단계를 삭제한 뒤 41행 22열의 m/s2를 선택했다. 수정 후 런타임의 Body.gravity 값은 1초에 11 m/s2였다. `tools.world.json`, `tools.editor.json`, `tools.json`, `console.json`과 `hierarchy.png`, `signal.png`, `mismatch.png` 참조. 새 프로필에서 작업 공간만 복원하면 게임 편집은 따라오지 않는다.
- 원본 TS를 실행하거나 수정하지 않는다. 신호는 기존 엔티티와 중복되면 거부하고 컴파일한 게임을 월드에 추가한다. 원본 신호 YAML은 세션에 둔다. 공유 코드 변경 요청 없음. 다음은 다중 뷰와 독립 플레이에서 시각, 입력, 프레임과 해제 수를 실제로 비교하는 것이다.

## 2026-12-20 KST · 04–05 · 캔버스 탐색과 제작 도구 등록

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
node packages/editor/tests/responsive.mjs
node packages/editor/tests/spatial.mjs
node --import tsx --test packages/editor/tests/tools.test.ts
```

- `packages/editor/src/{App.tsx,editor.css,ui/Layout.tsx,ui/Navigator.tsx,model/spatial.ts,model/package.ts,model/editor.ts}`, `tests/{responsive,spatial}.mjs`와 모델 검사. 작은 화면에서 복제 탭 이름이 같고 버튼 할당 너비가 실제 글자보다 작았다. 이름별 순번과 내용에 맞춘 탭 너비를 적용했다. 320/375/768/1024/1440px 통과. `artifacts/editor/browser-1nc0Ss/` 참조.
- 11개 모델 검사 통과. Chrome WebGPU에서 Shift로 영역 선택, 중첩·해제, 정렬과 스냅, 북마크, 설명선, 요약 보기와 미니맵 복귀를 확인했다. `artifacts/editor/browser-pbVULM/{spatial.json,minimap.png,overview.png,nested.png,distant.png,returned.png,console.json}`. 183개 도구 중 원거리 화면에는 6개만 마운트했다. 최초 복귀 67.1ms는 Playwright 조작을 포함한 단일 관찰이다. 기존 캔버스와 월드 설치 횟수 1을 유지했다.
- `model/{registry,parameters,signals,edit}.ts`, `tests/tools.test.ts`. 등록 모듈 누락으로 시작해 12종 등록·복제·패키지 복원, JSON/YAML 초안 충돌, 단위와 색상 검증, 신호 컴파일까지 4건과 타입 검사 통과. `artifacts/editor/05-tools/`. CLI의 기본 배치 v1은 그대로 두고 추가 표현·북마크·설명선만 별도 버전의 패키지에 담는다. 인계할 공유 파일 수정 없음.
- 다음은 이 명령을 도구 UI에 연결하는 것이다. 실제 브라우저에서 재질과 선언 사본을 편집하고 잘못된 신호의 원본 단위 위치를 선택한 뒤 정상 연결의 런타임 출력을 확인하면 통과다.

## 2026-12-20 KST · 02–03 · 독립 에디터로 두 첨탑 편집과 복원

```sh
npm --prefix packages/editor run check
npm --prefix packages/editor test
npm --prefix packages/editor run build
npm --prefix packages/editor run test:browser
npm --prefix packages/editor run dev
```

- `packages/editor/`의 설정·진입점·README, `src/{model,host,ui}`, `tests/`. 마지막 명령은 전용 포트 5743에서 실행하고 응답을 확인한 뒤 종료했다. 코드 경계는 독립 앱이다. 기존 Studio와 Player에 화면을 붙이지 않았다. Studio 이력, 코어 Runtime, 호스트 워커, ThreeRenderer를 재사용한다. 기존 Viewport는 window 키 리스너를 설치하므로 카메라 입력을 캔버스에 한정한 호스트를 두었다.
- `artifacts/editor/02-model/`에서 이력과 실패 처리 모형 검사 7건, `03-browser/`에서 두 뷰의 prepare·rollback 분리 검사 1건, 타입과 빌드 통과. 첫 실제 드래그에서 좌표가 [0,0]으로 남았다. `browser-2TRptM/saved.workspace.json` 참조. 포털의 React 부모와 실제 캔버스가 달라 시작 포인터를 받지 못했다. 물리적 캔버스에서 캡처하도록 변경했다.
- Chrome 159, macOS, DPR 1, WebGPU apple metal-3(software=false, fallback=false), 1440×900. `artifacts/editor/browser-e95WGZ/{report,cli,first,both,saved.workspace,console}.json`. Enter 직후 저장값 510/470 m, 서쪽 초안 적용 후 510/530 m, 5초 자세·초안·고정·동일 canvas 보존, 배치와 게임 취소·재실행, 삭제와 잘못된 3종 배치 거부, 확대 후 두 첨탑 실제 픽킹, 저장 파일 CLI 대조와 새 프로필 복원 통과. 복제·닫기·재배치 4회 전후 프레임 구독 1, 스케줄러 1, 뷰 리스너 11, 컴파일 수 7, Three 렌더 타깃 14, 텍스처 18, 메모리 카운터 54,069,592 bytes. 장치 전체 메모리를 뜻하지 않는다.
- 최초·분할·복원 캡처와 768/375px 화면을 직접 확인했다. `initial.png`, `docked.png`, `restored.png`, `screen-375.png`. 콘솔 오류 0. 작은 창의 복제 탭 글자 겹침과 동일한 탭 제목을 관찰했다. 다음은 이를 회귀 검사로 막고 중첩 배치와 미니맵에서 도구를 찾아 복귀하는 것이다. 배치 v1은 뷰포트·인스펙터만 지원한다. 추가 표현과 북마크는 v1 판독을 보존하는 별도 작업 공간 패키지로 다룬다.

## 2026-12-20 KST · 01 · 편집 대상 고정 회귀

저장소 루트, Node 24.18.0 및 npm 11.16.0에서 실행했다.

```sh
node --import tsx --test packages/cli/tests/workspace.test.ts
node --import tsx packages/cli/src/main.ts inspect workspace -f docs/features/spatial-editor/boreal.workspace.json --workspace --selection scene=west-guard --json
node --import tsx --test packages/editor/tests/edit.test.ts
```

- 시작 시점 `a3b4455`, 수정 94건·미추적 468건·스테이지 0건. 두 병렬 세션의 변경을 보존한다. CLI 검사 8건 통과. `view`, 고정 `east-guard` 470 m, 선택 추적 `west-guard` 470 m로 원본과 일치했다. 기존 에디터 폴더와 진행 기록은 없었다.
- 먼저 `packages/editor/tests/edit.test.ts`를 작성했다. 미구현 모듈로 인한 실패와 별개로 `node --import tsx --test artifacts/editor/01-binding/legacy.test.mjs`에서 기존 Studio Generation의 실제 TSX 콜백을 분리해 모형 컨트롤러에서 호출했다. 동쪽 510 m를 확정한 뒤 서쪽의 지연 콜백을 선택 변경 뒤 호출하면 동·서가 530, 470이 된다. `artifacts/editor/01-binding/{test-red,red}.log` 참조. `Inspector.tsx`가 쓰는 순간 `s.selection`을 다시 조회한다. 실제 Studio의 포커스 이동이 매번 이 순서라는 뜻은 아니다.
- `@everlight/cli/workspace`는 설치되지 않았다. 루트 esbuild로 `packages/cli/src/layout.ts`의 브라우저용 ESM 번들 생성 성공. 별도 어댑터로 이 순수 연산을 사용한다. 선택 모듈의 경량 공개 진입점이 생기면 교체한다. 공유 코드 수정 없음.
- 다음은 문서·ID·속성·기준 버전을 입력 시작 시 고정하고 지연 편집 뒤 저장값 510, 530과 원본 불변을 검사하는 것이다.
