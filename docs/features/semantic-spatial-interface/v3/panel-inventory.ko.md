# 에디터 패널 26종의 동작과 제작 경계

[01 Ultra 분석과 공개 역량](panel-analysis.ko.md) · [전체 관측 결과](evidence/panels/audit.json) · [실험 코드](panel-audit.mjs)

2026-12-27 · `feat/interface-v3-03` · 제품 코드 `574e3024`. 표의 왼쪽은 현재 동작, 오른쪽은 같은 일을 새 ID로 만들 때 추가로 필요한 접근이다. 각 행의 이름을 누르면 실제 구현을 볼 수 있다. **슬롯 수**는 공개된 `panelView(panel).form`을 컴파일해 펼친 결과와 선언 행을 대조했다. 일반 필드 수, 실제 DOM 요소 수와 구별한다.

## 제작 방식 판정

| 검증 | 관측 | 해석 |
| --- | --- | --- |
| 내장 원본과 같은 ID·판본·행으로 `definePanel({from, …})` 호출 | 26종 모두 원본과 같은 객체 | [등록 코드](../../../../packages/editor/src/model/registry.ts#L62)가 동일성을 확인하고 원본을 반환한다. [기존 시험](../../../../packages/editor/tests/foundation-contract.test.ts#L18)은 이 동작을 요구한다. |
| 새 ID로 파생하거나 전체 계약을 복사해 등록·공유 | 두 경로 모두 26종 수락 | `from`을 생략해도 복사한 `adapter`나 `presentation`이 기존 구현을 선택한다. [캔버스 시험](../../../../packages/editor/tests/foundation-catalog.mjs#L38)은 파생판의 동작을 확인했다. |
| 원본에서 최종 행만 얻고 `from` 없이 새 ID로 작성 | 24종은 `control.unbound`, 2종은 등록 | 통과한 인스펙터도 일반 컨트롤로 바뀐다. ID와 명령 배열 순서만 제외한 선언이 일치한 것은 환경 속성 한 종이다. 행 추출 실험만으로 독립 제작을 입증할 수는 없다. |
| 24종의 Foundation 선언을 `ui.compile → prepare → commit → read`로 순회 | 그룹 120, 사용 96, 슬롯 96, 컨트롤 0, 텍스트 0 | [영역 기본값](../../../../packages/foundation/src/tools.ts#L132)은 빈 그룹이다. [PanelBody](../../../../packages/editor/src/ui/PanelBody.tsx#L20)가 이름으로 JSX를 배치한다. 이 수치는 전문 패널의 기본 선언에 한한다. |
| 내장 선언을 읽지 않고 새 패널 직접 작성 | [첨탑과 하늘](panel-example.mjs)은 기존 캔버스에서 동작 | 기존 일반 컨트롤의 실제 가능 범위를 확인했다. 전용 패널을 지워도 패키지 전체가 동작하는지는 시험하지 않았다. |

전문 패널은 지정 영역 순서 변경, 선택 영역 생략, 공개 입력을 이용한 `value`·`progress` 추가가 가능하다. [등록 검사](../../../../packages/editor/src/panels/foundation.ts#L73)가 원본 계약과 필수 영역을 검사한다. 일반 패널이 다른 전문 패널을 통째로 하위 컨트롤로 넣을 수도 없다. [중첩 검사](../../../../packages/editor/src/panels/composer.ts)와 [렌더러 선택](../../../../packages/editor/src/panels/definition.ts#L117)을 함께 봐야 한다.

## 구조물과 월드 편집 11종

[월드 영역](../../../../packages/editor/src/panels/world-sections.ts) · [문서 명령](../../../../packages/editor/src/model/edit.ts#L91) · [파라미터 목록과 유효 조건](../../../../packages/editor/src/model/parameters.ts) · [일반 필드와 값 해석](../../../../packages/editor/src/panels/controls.ts)

| 패널 · 공개 ID | 슬롯 | 현재 읽기·조작과 제약 | 독립 제작에 필요한 역량 |
| --- | ---: | --- | --- |
| [계층](../../../../packages/editor/src/ui/Properties.tsx#L11) `hierarchy` | 4 | 구조물 ID·종류 검색, 선택·초점, 복제와 이동을 한 번에 확정한다. 중복 ID와 오래된 판본을 거부한다. | 구조물 목록과 선택 발행, 뷰 초점, [묶음 변경](../../../../packages/editor/src/model/pending.ts). 복제 성공 후에만 새 대상을 선택한다. |
| [인스펙터](../../../../packages/editor/src/panels/inspection-view.ts#L16) `inspector` | 0 | 8개 후보 필드 중 대상에 존재하는 필드를 골라 단위·범위와 편집 출력을 만든다. 이동·초점은 전용 경로다. | 필드 탐색, 실제 선택과 고정, 이동·초점·삭제 요청. [파생 명령](../../../../packages/editor/src/panels/inspector.ts#L33)과 [삭제 메뉴](../../../../packages/editor/src/ui/Tools.tsx#L441)가 내장 ID에 의존한다. |
| [에셋 · 재질](../../../../packages/editor/src/ui/Properties.tsx#L144) `assets` | 3 | 구조물·지형·환경의 sRGB 색상과 원문을 편집한다. 선택한 구조물 전용 값과 월드 공통 값을 구별해야 한다. | 알려진 경로는 `parameter`와 텍스트로 편집할 수 있다. 색상 공간과 형식·유효 경로를 조회하고 색 선택기로 표현할 필요가 있다. |
| [지형 · 조명](../../../../packages/editor/src/ui/Properties.tsx#L151) `terrain` | 2 | 높이·각도·비율 등 여러 수치의 초안을 최초 판본에서 함께 검증하고 적용하거나 취소한다. | 단일 수치 바인딩 재사용. 연관 경로 열거, 범위·단위 조회와 명시적인 묶음 편집이 필요하다. |
| [표면 셰이더](../../../../packages/editor/src/model/parameters.ts#L88) `shader` | 4 | 프로필과 재질 레이어, 자갈 높이 조건에 따라 적용 가능한 속성이 달라진다. 노출·블룸도 다룬다. | 고정 경로의 값 외에 기본값·현재 활성 조건·비활성 이유가 필요하다. 없는 레이어 조회로 문서를 생성하지 않는다. |
| [환경 속성](../../../../packages/editor/src/panels/controls.ts#L198) `atmosphere` | 0 | 그룹 하나와 구름량·안개·태양 고도·하늘 색상 네 필드. [일반 패널](../../../../packages/editor/src/ui/ControlPanel.tsx#L21)이 초안을 검증·적용한다. | 알려진 필드는 현행 `definePanel`로 독립 선언 가능하다. 새 UI가 필요한 근거가 없는 대조군이다. |
| [카메라 타임라인](../../../../packages/editor/src/ui/Special.tsx#L17) `timeline` | 3 | 편집 시계, 뷰의 자세·시야각과 키를 다룬다. 탐색은 세션 변경이고 키 저장·삭제는 문서 변경이다. 재생 중 저장과 끝점 삭제에 제한이 있다. | 현재 뷰·시계와 캡처 시각, 탐색 요청, 키 편집과 판본 검사가 필요하다. 보간 계산을 직접 재작성할 이유는 없다. |
| [행동 규칙](../../../../packages/editor/src/ui/Special.tsx#L151) `rules` | 3 | 소유자와 규칙 ID로 효과를 찾고 원문 교체·시뮬레이션 전환을 요청한다. 사라지거나 신원이 바뀐 대상을 거부한다. | 규칙과 원문 위치 탐색, 교체 전 검증, 별도 활성화 명령이 필요하다. |
| [실행 정보](../../../../packages/editor/src/ui/Special.tsx#L290) `profiler` | 3 | 편집 장면의 설치·구독·뷰별 GPU 통계와 최근 에디터 작업을 읽는다. 시뮬레이션 평가 횟수와 출처가 다르다. | 뷰별 상태·측정 시점·유효 범위, 작업 기록 읽기가 필요하다. 다른 프레임이나 엔티티의 비용으로 귀속하지 않는다. |
| [선언 편집기](../../../../packages/editor/src/ui/Sources.tsx#L48) `declaration` | 3 | [원문 모델](../../../../packages/editor/src/model/declaration.ts)이 JSON·YAML 위치와 진단을 추적한다. TypeScript는 읽기 전용이며 모델 문서로 월드를 교체할 수 없다. | 문서 종류별 읽기·검사·변경·저장을 분리하고 늦은 파일 읽기와 판본 충돌을 검출해야 한다. |
| [신호 연결](../../../../packages/editor/src/ui/Sources.tsx#L224) `signals` | 3 | [연결 검사](../../../../packages/editor/src/model/signals.ts)가 YAML의 단위·출처를 해석하고 부분 변경 뒤 의미를 대조한다. 신규·설치됨·충돌을 구별한다. | 신호 컴파일과 편집은 재사용한다. 현재 설치 내용과의 비교, 설치 요청, 실제 실행값의 읽기 범위를 따로 제공한다. |

## 엔티티와 실행 10종

[도구별 계약](../../../../packages/editor/src/panels/game-tools.ts) · [편집 명령](../../../../packages/editor/src/panels/game.ts) · [폼 검증](../../../../packages/editor/src/panels/forms.ts) · [공유 실행 사본](../../../../packages/editor/src/panels/playback.ts) · [영역 목록](../../../../packages/editor/src/panels/entity-sections.ts)

| 패널 · 공개 ID | 슬롯 | 현재 읽기·조작과 제약 | 독립 제작에 필요한 역량 |
| --- | ---: | --- | --- |
| [게임 계층](../../../../packages/editor/src/ui/GamePanels.tsx#L92) `game-hierarchy` | 6 | 엔티티 검색·선택·생성·복제·삭제. 참조 중인 대상과 ID 충돌을 검사한다. | 엔티티 열거·참조 조회, 범위별 선택 발행, 판본을 지정한 생성·복제·삭제가 필요하다. |
| [엔티티 속성](../../../../packages/editor/src/ui/GamePanels.tsx#L301) `entity-inspector` | 5 | 태그·관계·초깃값·계산값과 출처를 표시한다. 계산값을 직접 수정할 수 없다. | `initial`·`computed` 바인딩 재사용. 선택 대상의 필드·타입·관계·읽기 전용 사유 탐색이 필요하다. |
| [컴포넌트 편집기](../../../../packages/editor/src/ui/GamePanels.tsx#L301) `component-editor` | 5 | 엔티티 속성과 같은 `ComponentPanel`을 사용한다. 생성·교체·삭제와 참조 검사까지 맡는다. | 위 탐색 결과와 구조 변경 초안·검증·취소를 결합한다. 별도의 컴포넌트 편집 전용 API를 만들 필요가 없다. |
| [규칙 편집기](../../../../packages/editor/src/ui/GamePanels.tsx#L386) `rule-editor` | 4 | 이벤트·조건·효과의 양식과 원문을 편집한다. 이름 없는 규칙은 해당 편집 경로에서 다룰 수 없다. | 규칙 변환, 원문 보존, 참조 진단과 판본별 변경을 행동 규칙 패널과 공유한다. |
| [규칙 그래프](../../../../packages/editor/src/ui/Execution.tsx#L56) `rule-graph` | 5 | 편집본에서 읽기·쓰기·출력·불명확한 접근 경로를 설명한다. | `compileGame`의 설명 기능과 연결된 최신 계획의 판본을 결합한다. 정적 의존과 실제 실행 원인을 구분한다. |
| [실행 추적](../../../../packages/editor/src/ui/Execution.tsx#L154) `execution-trace` | 4 | 실행본의 수치 필드 원인을 캡처한다. 대상·세션 변경 시 이전 결과가 무효가 된다. | 실행과 필드에 묶인 원인 조회, 기록 수준·누락·캡처 시각과 내보내기 범위가 필요하다. |
| [실행 지표](../../../../packages/editor/src/ui/Execution.tsx#L251) `execution-metrics` | 3 | 단계·평가·변경·실패를 실행 전체에서 집계한다. 세션에 속한 캡처와 기록을 내보낸다. | 동일 실행의 집계와 기록 범위 조회가 필요하다. 전체 합계를 선택 대상의 비용으로 표시할 수 없다. |
| [실행 인스펙터](../../../../packages/editor/src/ui/DebugPanels.tsx#L109) `runtime-inspector` | 4 | 실행 기준본과 편집본을 구분한다. 시작·정지·재시작·최신 반영, 전체 최근 입출력 12건을 제공한다. | `runtime` 읽기 재사용. 실행 ID·기준 판본과 보유 기록, 수명 제어를 분리한다. |
| [콘솔](../../../../packages/editor/src/ui/DebugPanels.tsx#L146) `console` | 4 | 등록된 대상 이벤트와 인자를 검사하고 이벤트 전달·0.1초 진행을 요청한다. | 고정 `event` 버튼은 이미 있다. 동적 이벤트 목록과 인자 타입, 진행 요청, 접수와 결과를 구분하는 기록이 필요하다. |
| [문제](../../../../packages/editor/src/ui/DebugPanels.tsx#L247) `problems` | 2 | 초안·원문·실행의 오류를 모아 [관련 입력](../../../../packages/editor/src/panels/problems.ts)으로 이동한다. 일부 이동은 화면 라벨과 DOM에 의존한다. | 대상·문서·판본·경로가 있는 진단과 안정적인 위치 이동 요청이 필요하다. 라벨을 바꿔도 같은 필드를 찾아야 한다. |

## 뷰와 독립 문서 5종

[실시간 영역](../../../../packages/editor/src/panels/live-sections.ts) · [뷰와 독립 실행 수명](../../../../packages/editor/src/host/sessions.ts) · [인스턴스별 해제](../../../../packages/editor/src/panels/definition.ts#L179)

| 패널 · 공개 ID | 슬롯 | 현재 읽기·조작과 제약 | 독립 제작에 필요한 역량 |
| --- | ---: | --- | --- |
| [월드 뷰포트](../../../../packages/editor/src/ui/Viewport.tsx#L46) `viewport` | 2 | 편집 런타임을 공유하되 카메라와 표면은 뷰별이다. 선택·이동·초점·재생·탐색의 효과가 다르다. | [장면 호스트](../../../../packages/editor/src/host/scene.ts)가 표면 부착·가림·회수를 담당한다. 카메라·선택·시계 읽기와 특정 뷰에 한정한 조작을 공개한다. |
| [독립 플레이](../../../../packages/editor/src/ui/Play.tsx#L373) `play` | 3 | 시작 당시 문서 사본과 독립된 장면·HUD를 가진다. 입력·기록·백그라운드·최신 재시작을 다룬다. | 사본별 관측과 제어, 이동·복제·교체 시 소유권 처리가 필요하다. 다른 실행이나 편집 선택으로 입력이 넘어가지 않아야 한다. |
| [UI](../../../../packages/editor/src/ui/Play.tsx#L106) `ui` | 3 | 편집 장면의 프레임을 사용하되 [위젯 파일](../../../../packages/editor/src/model/widgets.ts)의 적용·이력·저장은 독립적이다. | `Screen`·`readUI`를 재사용한다. 활성 프레임과 별도 문서의 판본, 파일 권한이 필요하다. v3 `widgetDocument`의 샘플과 기존 화면 트리를 구분한다. |
| [컨텍스트 · 번역](../../../../packages/editor/src/ui/ContextPanel.tsx#L197) `reactive-context` | 12 | [예제 사본](../../../../packages/editor/src/panels/context.ts)에서 범위·키·상속 출처·변환·번역을 검사한다. 사본 수정 권한과 월드 수정 권한은 별개다. | `openContextTools` 재사용. 허용된 문서 공급, 번역 파일 가져오기 권한과 인스턴스 수명을 연결한다. |
| [계획 검토](../../../../packages/editor/src/ui/PlanReview.tsx#L17) `plan-review` | 6 | [판본별 검토](../../../../packages/editor/src/panels/plan-review.ts)는 인스턴스 초안과 공동 예산을 분리한다. 승인·실행은 다른 요청이다. | 역할별 계획·예약·사용액·주문 투영, 판본별 수정·승인·실행 요청이 필요하다. 승인 핸들을 저장하거나 재개설로 예산을 늘리지 않는다. |

## 재현

Node 24.18.0에서 설치된 워크스페이스를 사용했다. 첫 명령은 비공개 npm 패키지인 에디터가 자기 패키지 이름을 해석할 수 있도록 해당 폴더를 작업 디렉터리로 삼는다. 첫 번째 예제의 작성 코드는 내장 패널 선언을 읽지 않는다. 두 번째 명령부터는 대조를 위해 목록과 시험용 호스트를 사용한다. 아래 비교는 저장소 루트에서 실행한다.

```sh
set -o pipefail
D=docs/features/semantic-spatial-interface/v3
E="$D/evidence/panels"
(cd packages/editor && node --import tsx --input-type=module) < "$D/panel-example.mjs" | cmp - "$E/spire-weather.library.json"
node --import tsx "$D/panel-audit.mjs" | cmp - "$E/audit.json"
node --import tsx --test --test-concurrency=2 packages/editor/tests/*.test.ts tests/v3-foundation.test.ts
npm --prefix packages/editor run build
NATIVE_GPU=1 PRODUCTION=1 node --import tsx "$D/panel-canvas-probe.mjs"
```

- [브라우저 실험](panel-canvas-probe.mjs)은 Chrome 159, Apple Metal WebGPU, 1536×940의 서로 다른 두 프로필에서 실행했다. [관측값](evidence/panels/independent-canvas.json)과 [화면](evidence/panels/spire-weather.png)을 남겼다. 에디터의 조작·계측용 테스트 도우미는 패널 코드와 분리했다.
- 등록할 때 월드와 배치 객체를 추가로 만들지 않는다. 도구로 연 뒤 `east-guard → west-guard` 선택을 따라갔다. 두 첨탑 높이가 470 m로 같아 대상 ID도 대조했다. 구름량은 0.47이었다. 안개 1에서 0.6 입력 후 취소, 0.7 적용으로 판본 1, 미확정 0.6을 둔 채 실행 취소해 판본 2가 되면 `revision.conflict`로 적용이 막혔다. 배치를 다른 프로필에서 열었을 때 월드 판본은 0이었다.
- 에디터 단위 시험과 v3 Foundation 시험 합계 189건이 통과했다. 26종의 화면·권한 동등성을 재시험한 수치로 해석하지 않는다. 배포한 외부 패키지, 전체 Electron 회귀, 성능과 제작 시간 절감은 이번 범위에서 측정하지 않았다.

### API 검색 경로 재현

기존 색인을 변경하지 않고 임시 경로에 다시 생성한다. 기존 CLI 결과는 워크트리의 빌드 시점에 따라 달라질 수 있다. 2026-12-27 측정에서 새 색인은 126개 모듈과 함수 2,796개를 포함했다. 생성기가 별도로 보고한 `@everlight/compose#aggregation` 경고는 패널 판정에 사용하지 않았다.

```sh
node --import tsx packages/cli/src/main.ts describe api '@everlight/editor/project#definePanel' --json
out=$(mktemp -d)
node --import tsx packages/capability/src/main.ts --output "$out/api.json"
node --input-type=module - "$out/api.json" <<'JS'
import { readFileSync } from 'node:fs'
const index = JSON.parse(readFileSync(process.argv[2]))
const names = ['@everlight/editor/project#', '@everlight/foundation/tools#']
for (const entry of index.functions) {
  const ids = [entry.id, ...entry.aliases]
  if (ids.some(id => names.some(prefix => id.startsWith(prefix)))) console.log(entry.id, entry.summary ?? '')
}
JS
```
