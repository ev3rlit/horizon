# Semantic & Spatial Interface v3 · 03 Ultra 구현과 검증

[통합 프롬프트](development.ko.md) · [인수표](acceptance.ko.md) · [이전 계약 대조](inherited.ko.md) · [설계](contract.ko.md)

2026-12-27 · `feat/interface-v3-03` · 분기점 `a8c5c8fb` · 설계와 변경 전 자료 `aa79c287` · macOS arm64, Node 24.18.0, Chrome 159.0.8154.113, Apple M1 Max.

**P0~P3을 구현해 통합하고 W01~W13을 모두 시험했다.** 물리 입력 장치와 운영체제 보조 기술 등 제품 인수에 필요한 일부 검증이 남았다. 현재 03의 필수 검증이 남아 있으며 04 정식 기준 측정과 개선 시도는 각각 0회다. 자동화한 사례가 모두 맞더라도 아래에 적은 미실행을 포함해 제품 전체를 통과로 처리하지 않는다.

## 후속 01 Ultra · AI의 독립 패널 제작

2026-12-27 · [공개 역량과 합성 연산](panel-analysis.ko.md) · [26종별 동작과 검증](panel-inventory.ko.md)

기존 26종의 파생판은 기존 캔버스에 등록된다. 이 결과만으로 독립 제작 가능 여부를 판단할 수 없다. 제품 코드 `574e3024`에서 24종의 기본 선언은 전용 React 영역을 배치했다. 구조물 인스펙터에는 내장 ID에 묶인 명령이 남고 환경 속성은 같은 일반 선언을 만들 수 있었다.

독립적으로 작성한 [첨탑과 하늘](panel-example.mjs)은 Chrome에서 선택·취소·적용·충돌 거절과 다른 프로필의 배치 복원을 통과했다. 같은 패널에 카메라 초점 요청을 연결할 수 없었다. 이번 01 분석은 여기까지이며, 후속 02의 쟁점은 선택·실행 관측·명령을 공개할 범위다. 제품 구현이나 기존 W01~W13의 미실행 항목 판정은 바꾸지 않았다.

## 후속 02 Max · 독립 제작 계약

2026-12-27 · [통합 설계](panel-contract.ko.md) · [공개 타입](panel-contract.ts) · [18개 인수 조건](panel-acceptance.ko.md) · [03 Ultra 통합 구현 요청](panel-development.ko.md)

**02에서 설계를 확정했다. 당시 제품 판정은 통과 0, 실패 0, 미실행 18개였다.** 엔진의 기존 UI 선언에 공개 관측·명령 계획을 연결하고, 에디터가 권한과 확정을 맡는다. Everlight와 사용자 Foundation이 같은 계획을 각각 표현한다. 제품 코드·기존 패널·저장 파일은 변경하지 않았다.

- `039019f7`에서 작성 API와 호스트 경계, `4ba47449`에서 세 과제의 기대값, `35ae00e6`에서 필드별 편집 권한과 모드별 효과 제한을 기록했다.
- [설계 검산](panel-acceptance.ko.md#설계-검산과-제품-판정)에서 타입 검사와 SDK 표본을 통과했다. 식별자 18개가 모두 인수표와 대응한다. `node --import tsx --test --test-concurrency=2 packages/editor/tests/*.test.ts` 183개, `npm run test:ui:v3` 145개가 통과했다. 새 배포물 설치, 실제 패널 장착, 브라우저·Electron과 성능 검증은 아직 실행하지 않았다.
- 02 종료 시점의 재개 지점은 H0였다. 기존 워크트리에서 H0~H3을 한 번에 구현한다. 외부 작성자가 사용할 배포물을 H2에서 고정하고 H3에서 세 패널의 독립성을 증명한다.

## 후속 03 Ultra · 독립 패널 제작과 검증

2026-12-28 · [사용법과 18개 결과](panel-results.ko.md) · [실행 기록](evidence/panels/h3-results.json) · [통합 후 단회 계측](evidence/panels/merged-meter.json)

제품 기준 `607014ac`에서 H0~H3의 공통 6개와 과제별 12개가 모두 통과했다. [공유 파일 6종](../../../../examples/interface-v3/panels/kits/)을 기존 캔버스에 등록할 수 있다. 에디터 206건, 프로젝트 68건, v3 146건, 런타임 29건과 지정 브라우저·Electron 및 배포물 회귀가 통과했다. 기존 W01~W13의 미실행 판정은 유지한다.

[메인 통합 검증](panel-results.ko.md#메인-통합-검증)에서 저장 호환성, 학습 도구의 실행 권한, 6종의 독립 설치와 재개를 다시 확인했다. 성능 개선은 보류했다. 이후 필요할 때 재개할 단계는 [04 Persistent](panel-development.ko.md#04-persistent의-고정-입력)다. 03에서 위치 변경 48회에 관측 발행 0회, 실제 변화 6회에 발행 6회로 K=0과 누락 0건을 확인했다. 04 정식 기준 측정과 개선 시도는 0회다.

## 직접 확인하기

1. 저장소 루트에서 `npm --prefix packages/editor run dev`로 기존 에디터를 연다. **도구 추가 → UI**로 현재 캔버스에 [UI 객체](../../../../packages/editor/src/ui/Play.tsx)를 놓는다. 기존 WeatherHud와 UI 선언 편집을 이 객체에서 사용한다.
2. [기본 부품](../../../../packages/foundation/src/index.ts)과 [검사·비교 도구](../../../../packages/foundation/src/tools.ts), [Relay](../../../../examples/interface-v3/relay.ts)는 같은 `everlight-engine/ui` 선언과 Operation을 쓴다. [Fleet](../../../../examples/interface-v3/fleet.ts)의 네 배치는 `node --import tsx --test tests/v3-foundation.test.ts`로 확인한다. 이 시험은 기본 에디터의 월드 렌더링을 검증하지 않는다.
3. [다른 프로젝트로 보내는 예](../../../../examples/interface-v3/publish.ts)에서는 비교 대상 하나만 다시 연결하고 기본 인스펙터를 파생해 묶는다. `npm run test:ui:consumer`는 패키지를 빌드하고 빈 임시 프로젝트에 로컬 배포 파일을 설치해 재게시까지 확인한다. 네트워크로 패키지를 배포하지 않는다.

## 캔버스와 공개 기반 리뷰

- **기존 객체를 유지한다.** [도구 목록](../../../../packages/editor/src/model/registry.ts)의 표시 이름은 UI, 저장 키는 `ui`다. [기본 세션](../../../../packages/editor/src/main.tsx)은 프로젝트 전용 도구를 등록하지 않는다. 표준 UI 객체에서는 WeatherHud를 미리 보고 UI 선언을 편집한다. 모든 프로젝트의 v3 위젯을 자동 탐색하거나 빈 캔버스에서 조립하는 기능은 없다.
- **별도 페이지와 고정 예제 편집기를 제외한다.** 별도 페이지에서 같은 원본을 여러 곳에 표시하는 시험은 실제 에디터의 객체 배치·복원을 확인해 주지 않는다. 구름량 전용 편집기 또한 기존 예제를 반복하고 프로젝트별 입력과 편집 경로를 고정한다. 예제는 시험의 입력으로만 쓴다.
- **공개 도구 등록 경로를 유지한다.** [프로젝트 호스트](../../../../packages/editor/tests/project-host.tsx)에서 Everlight의 상태 표시와 Relay의 기록 구간을 각각 `widgetDocument`와 `defineWidgetTool`로 선언한다. 두 도구를 `registerProjectTools`로 등록하고 [기존 에디터](../../../../packages/editor/src/session.tsx)에 전달한다. [캔버스 시험](../../../../packages/editor/tests/project-tools.mjs)은 UI 선언, 서로 다른 편집 경로와 선택 출력, 기존 객체 보존과 새 창 0개를 대조한다. 별도 호스트의 [ProjectCanvas 시험](../../../../scripts/v3-web-editor.mjs)과 구분한다.
- **테마 적용 경로가 이중으로 보인다.** [기본 부품](../../../../packages/foundation/src/index.ts)은 `day`를 기본 문맥으로 갖는다. `meter`를 기본판, `palette` 제거, `palette`만 야간판으로 교체한 세 조건에서 준비하니 채움색은 모두 `#135577`이었다. [실행 문맥](../../../../packages/engine/src/ui/run.ts)에 `night`를 주었을 때만 `#9bd3e2`로 바뀌었다. 현재 테마 교체는 문맥 주입으로 한다. 토큰 자산 편집의 자동 전파는 미구현이다.
- **저장 범위를 구분한다.** 캔버스 배치에는 도구 위치와 설정이 들어간다. 위젯 선언의 저장과 복원은 `document.save()`와 `restoreWidgetDocument`를 사용하는 프로젝트 호스트의 책임이다. 배치 저장만으로 편집한 위젯 원본까지 복원된다고 볼 수 없다.

### 기존 구조물 인스펙터

[기본판과 사용자판](../../../../packages/editor/PANELS.ko.md#구조물-인스펙터-확장)은 [같은 필드 선언](../../../../packages/editor/src/panels/inspector.ts)에서 출발한다. [Foundation](../../../../packages/foundation/src/tools.ts)이 이름, 단위, 입력 범위, 이동·확대 및 변경 출력을 구성한다. [에디터](../../../../packages/editor/src/panels/inspection-view.ts)는 대상에 맞는 행을 선택하고, 기존 문서의 리비전과 초안에 따라 변경을 적용한다.

- [공개 API 시험](../../../../packages/editor/tests/inspector-foundation.test.ts)은 재합성, 내보내기, 선택 전환, 복제와 실행 취소를 확인한다. 구조물의 등록된 수치만 쓸 수 있고 월드 값은 읽기 전용이다. 엔티티·실행 인스펙터는 [기본 패널 전체 전환](#기본-패널-26종)에서 다룬다.
- [기본 에디터 시험](../../../../packages/editor/tests/inspector-foundation.mjs)은 `npm --prefix packages/editor run test:inspector`로 실행한다. 공개 API로 만든 선언을 불러와 기본판과 파생판에 제작 버튼이 없는지 확인한다. 도구 목록에서 구름 밀도 행이 있는 파생판을 추가해 `west-guard`의 높이를 470 m에서 512 m로 바꾼다. `east-guard`는 470 m를 유지한다. 배치를 다시 열어 선언과 고정을 확인하고 새 창과 주소 변경이 없는지 검사한다.

[캔버스](evidence/inspector/inspector-canvas.png) · [320px 인스펙터](evidence/inspector/inspector-320.png)

Boreal Reach에서 **배치 열기**로 [검증에 사용한 배치](evidence/inspector/inspector.editor.json)를 열 수 있다. 배치에는 월드 수치가 포함되지 않는다. 초기 월드에서는 두 첨탑이 모두 470 m이며, 스크린샷은 편집 후의 값이다. 화면은 Chrome 159의 소프트웨어 WebGL 2에서 확인했다.

### 일반 패널

AI는 [공개 API](../../../../packages/editor/PANELS.ko.md#일반-패널-선언과-공유)의 `definePanel`로 패널을 만들고 `derivePanel`로 다음 판본을 만든다. `registerProjectTools`로 프로젝트에 등록하거나 `exportKit`으로 공유 파일을 만든다. 사용자는 **도구**에서 완성된 판본을 골라 기존 캔버스에 놓는다. 인스턴스별 설정과 대상 연결은 패널 원본을 바꾸지 않는다.

- [선언 시험](../../../../packages/editor/tests/public-panel.test.ts)은 공개 API로 만든 패널의 합성, 등록, 공유와 복원을 검사한다.
- `npm --prefix packages/editor run test:composer`는 [중첩 패널의 실행과 배치 복원](../../../../packages/editor/tests/panels/composer.mjs)을, `npm --prefix packages/editor run test:authoring-responsive`는 [화면 폭에 따른 도구 목록과 판본 선택](../../../../packages/editor/tests/panels/responsive.mjs)을 검사한다.
- Electron 개발 빌드에서 [파일 충돌 시험](../../../../packages/editor/tests/panels/conflicts.mjs)과 [재시작 시험](../../../../packages/editor/tests/panels/acceptance.mjs)을 실행했다. 읽기 전용이거나 외부에서 바뀐 파일은 덮어쓰지 않았다. 두 프로젝트와 세 프로필로 앱을 다섯 번 열어 기존 배치와 두 판본을 확인했다. 그래픽은 Apple GPU의 WebGPU를 사용했다.

### 기본 패널 26종

Boreal Reach의 **배치 열기**에서 [검증한 배치](evidence/panels/foundation.editor.json)를 열면 기본 뷰포트와 인스펙터 두 개에 파생 패널 세 개가 추가된 상태를 확인할 수 있다. [간단 현황](evidence/panels/short-profile.png)은 뷰별 통계를 빼고 구름량을 표시한다. **사진**은 재생 막대 없이 카메라를 조작한다. **날씨 표시**에서 저장한 UI 문서는 배치와 별개다.

AI는 [공개 API 예시](../../../../packages/editor/PANELS.ko.md#기본-패널에서-파생하기)처럼 `editorPanels`에서 원본을 골라 `definePanel` 또는 `derivePanel`로 구성한다. 일반 컨트롤과 구조물 인스펙터는 필드 단위로 조합한다. 나머지 24종은 [월드](../../../../packages/editor/src/panels/world-sections.ts), [실시간 뷰와 검토](../../../../packages/editor/src/panels/live-sections.ts), [엔티티와 실행 도구](../../../../packages/editor/src/panels/entity-sections.ts)에 선언된 영역의 순서를 바꾸고 선택 영역을 빼거나 읽기 전용 값을 더한다. 렌더링과 편집에 필요한 영역을 삭제하거나 호스트의 명령과 권한을 바꾸는 선언은 등록할 수 없다.

- [캔버스 시험](../../../../packages/editor/tests/foundation-canvas.test.ts)은 26종을 각각 파생해 복제, 탭 이동, 저장과 복원을 검사한다. [세션 시험](../../../../packages/editor/tests/panel-sessions.test.ts)은 같은 위치의 패널이 교체되면 이전 세션이 종료되고 이동할 때는 유지되는지 확인한다.
- `npm --prefix packages/editor run test:foundation-catalog`는 [26종의 파생판](../../../../packages/editor/tests/foundation-catalog.mjs)을 기존 **도구**에서 하나씩 열어 핵심 조작 요소와 닫기를 검사한다. Chrome 159와 Apple GPU의 WebGPU에서 새 창과 콘솔 오류 없이 통과했다.
- `npm --prefix packages/editor run test:foundation-panels`는 [세 파생판의 실제 조작과 배치 복원](../../../../packages/editor/tests/foundation-panels.mjs)을 검사한다. 카메라 이동·복귀와 UI 파일 저장을 포함하며 월드 판본과 에디터 주소는 유지된다.

## 공개 경계와 구현

| 범위 | 새로 연결한 경로 | 보존한 경계 |
| --- | --- | --- |
| P0 | [선언과 합성](../../../../packages/engine/src/ui/definition.ts), [컴파일](../../../../packages/engine/src/ui/definition-compile.ts), [편집과 묶음](../../../../packages/engine/src/ui/authoring.ts), [독립 JSX](../../../../packages/engine/src/ui/jsx-runtime.ts) | 참조는 패키지·이름·판본으로 식별한다. 변환과 슬롯 변경의 중간 결과도 검사한다. 데이터에 실행 함수·승인·세션 핸들을 넣지 않는다. |
| P1 | [세션과 입력](../../../../packages/engine/src/ui/run.ts), [공개 관측](../../../../packages/engine/src/ui/observation.ts), [DOM](../../../../packages/game-ui/src/dom.ts), [React 제공자](../../../../packages/game-ui/src/react-provider.tsx), [호스트](../../../../examples/interface-v3/host.ts) | 공개 조회, 사용자 입력의 소비와 실제 효과의 주체를 구분한다. 명령이나 인자의 중간 변경도 누름을 취소한다. React는 웹 호스트에서 필요한 때만 연결한다. |
| P2 | [공통 배치](../../../../packages/game-ui/src/portable.ts), [표면 시험](../../../../scripts/v3-surface-page.ts), [격리 실행](../../../../packages/game-ui/src/preview.ts), [출처 탐색](../../../../packages/editor/src/panels/widget-origin.ts) | 실제 표시한 뷰와 깊이를 기준으로 선택한다. 예측 분기는 읽기만 제공한다. 호스트가 확정할 수 없는 소스 위치는 읽기 전용이다. |
| P3 | [승인과 경합](../../../../tests/v3-runtime.test.ts), [실제 주문과 편집 명령](../../../../tests/v3-host-tools.test.ts), [별도 AI의 공개 과제](../../../../examples/interface-v3/ux12.json), [독립 소비자](../../../../scripts/interface-v3/consumer.mjs) | 제안·차이 조회·승인·문서 쓰기 권한을 따로 확인한다. 문서 변경은 모든 뷰 준비 후 한 판본으로 확정한다. 게임 주문은 기존 호스트가 승인·예약·귀속한다. |

## W01~W13

통과는 표의 재현 범위에 대한 판정이다. 제품 과제와 실제 사용자 검증의 차이는 마지막 열에 적었다.

| ID | 대조 결과와 근거 | 판정과 범위 |
| --- | --- | --- |
| W01 | [네 배치](../../../../tests/v3-foundation.test.ts)에서 정의 1개, 표시 4개. 75·50·75·75% → 40·50·40·40%. 월드 120→96, 취소·재적용·저장·복원, 잘못된 폭 거절. 상세 1회, 게임 요청 0건. | 부분. 제공한 작업 공간에서 재현했다. 처음 사용하는 사람이 빈 화면에서 직접 비교 도구를 만드는 과제는 남았다. |
| W02 | [12종 × 함수·독립 JSX·편집 명령 × JSON·YAML](../../../../tests/v3-roundtrip.test.tsx) 72/72. 저장 전후 직접·바깥 뷰를 실행하고 동작과 원본 구간을 비교했다. 거절 12/12는 오류 코드·첫 경로·이전 판본 보존을 각각 확인했다. | 통과. 동일 부품을 세 경로로 조립했다. 편집 경로는 실제 명령을 제출하며 72개 화면을 수동으로 각각 그린 시험은 아니다. |
| W03 | [기존 자산](../../../../tests/v3-definition-migrate.test.ts) 기본 최대 1·100, 0.75/1과 75/100 모두 240/320. 0·확인 불가, 판본 구간, 단위 오류와 반올림 전 799/1000·800/1000을 [실호스트](../../../../tests/v3-host.test.ts)와 대조했다. | 통과. |
| W04 | [숫자와 아이콘 교체](../../../../tests/v3-alternate-fill.test.ts), 한 배치의 폭과 키, 초안 충돌·준비 실패·역변경, [HUD에서 참조와 원문 위치 찾기](../../../../tests/v3-origin.test.ts). 잘못된 교체로 바뀐 원본 0개. | 부분. 구조화 문서는 UTF-8 범위를 검증했다. TS·TSX는 호스트가 제공한 위치를 검증하며 임의 코드 편집은 허용하지 않는다. 전체 체력·행동 확대 탐색의 사용성은 남았다. |
| W05 | [브라우저](../../../../scripts/v3-web.mjs)에서 390×844·1440×900, 3곳의 40→65, 확정 1회·취소 0회. 한글 조합 중 Enter와 조합 취소로 확정 0회. 장치 조작판에서도 65를 한 번 전달했다. | 부분. CDP 조합·터치, 입력 표본과 접근성 트리까지 확인했다. 실제 OS 입력기·터치 장치·물리 패드와 화면 읽기 프로그램은 미실행이다. |
| W06 | 100개 장비의 정렬·필터·스크롤·끌기·제거, [세 페이지 선택과 분리](evidence/web/context.json). 다른 창의 포커스와 스크롤 유지, 분리 후 선택 전파·장착 쓰기·종료 구독 0건. | 부분. 장비 이동과 [실제 장착](../../../../tests/v3-action-restore.test.ts)을 따로 확인했다. 동일 장비를 모든 물리 입력 장치로 옮기는 검증이 남았다. |
| W07 | 변경 전 `Screen`의 잘못된 해제를 동결했다. 색 변경만 유효한 해제 1회, 명령·인자 1→2→1·상위 문맥·권한·모달·대상 변경은 0회. [실제 거래소 2곳](../../../../tests/v3-host-tools.test.ts)에서 새 입력만 주문 1건. | 통과. DOM과 하위 게임의 중복 전달도 검사했다. |
| W08 | [페이지](../../../../tests/v3-web-pages.test.ts) A 복귀와 B·C 구독 해제, [GAS](../../../../tests/v3-ability.test.ts) 물약 40→70·1→0, 마나 5→3→1, 일시정지·복원·만료 경계. 구매 2개 후 12코인, 원주문 재확인 추가 지출 0, 경고 2건. | 통과. 페이지·GAS·네트워크를 해당 소유자와 각각 대조했다. |
| W09 | [장치 캡처](evidence/surface/report.json)에서 실제 WebGPU·WebGL 2 각각 28프레임, 글리프·도형·아이콘·클리핑. 고정 SVG 대비 문자 IoU 1.00, 아이콘 0.96, 두 백엔드 마스크 일치 1.00. 장치 복구와 대체·생략·거절은 별도 시험이다. | 부분. 기기 시험은 지정 HUD와 깊이 입력으로 진행했다. 모든 게임의 렌더 그래프나 OS 보조 기술까지 검증한 범위로 확대하지 않는다. |
| W10 | [표면 단위 시험](../../../../tests/v3-surface.test.ts)의 오프셋은 (500,350). 장치 정지 4프레임은 모두 (960,540), 이동 8프레임은 x=1032부터 864까지 24씩 감소, y=540이었다. | 부분. 원점과 배율을 동시에 바꾼 추가 실기 검사는 다른 작업의 GPU 예약으로 미실행이다. |
| W11 | 양쪽 장치에서 회전 패널 UV (0.25,0.75) → (100,150). 여섯 입력 중 앞면만 1회, 뒷면·가림·바깥·깊이 누락·다른 프레임은 0회. | 통과. 제어한 실제 깊이 텍셀과 캡처를 [별도 계산](../../../../scripts/v3-surface-audit.mjs)으로 대조했다. |
| W12 | [과거·복원·분기](../../../../tests/v3-preview.test.ts)에서 50→20→0ms 역조회와 카메라 변경으로 효과 0건. 대기 피해로 80→65, 옛 예측 적용 0건. 독립 실행 2개 중 한쪽 복원 후 늦은 응답·오류를 버렸다. | 통과. 게임·호스트 출력과 구독·자원 해제를 확인했다. 지연 완료와 실패는 제어한 Promise로 시험했다. |
| W13 | [설치 결과](evidence/consumer.json) 기본·Relay 단독·혼합·복원·재게시 5개. 개인 선택·누름·권한을 제외했다. 수신한 비교 도구는 [75,75,40] → [75,75,60], 선택 1회·게임 요청 0건. [원장](../../../../tests/v3-host-ledger.test.ts)은 한도 8에서 6코인 예약 2개 중 1개만 수락했다. | 부분. [Relay 단독 설치](../../../../scripts/interface-v3/consumer.mjs)는 렌더링과 동작 개수를 확인했다. [소스 시험](../../../../tests/v3-foundation.test.ts)은 구간 선택·취소를 확인했다. 혼합판 재게시와 별개로 Relay 단독 설치본의 선택·취소·수정·재배포를 한 흐름으로 확인해야 한다. |

[이전 계약 대조](inherited.ko.md)에 v2 필수 28건, 첫 인수표 9건, 선행 P5-A~D와 UI M2·M3의 개별 근거를 남겼다. UX01~11은 대응하는 자동화 입력이 있는 범위만 확인했다. 초보자·숙련자별 작업 시간과 React 앱 비교는 측정하지 않았다. UX12는 별도 AI에 저장소와 도구를 주지 않고 공개된 문서 경로와 요청만 전달했다. 최초 제안 한 건이 월드 폭 120을 96으로 줄였다. 제안자의 승인과 다른 경로 쓰기를 거절하고 별도 검토자가 승인한 뒤 적용·실행 취소·오래된 승인 거절을 확인했다. 모델별 성공률과 시간 비교는 하지 않았다.

## 실행과 회귀

[실행별 개수](evidence/regressions.json)는 서로 겹친다. 아래 목록은 합산하지 않는다.

- `npm run check`, `node_modules/.bin/tsc --noEmit -p packages/editor/tsconfig.json`, `npm run test:ui:consumer`에 포함된 `npm run build:ui`와 외부 소비자 타입 검사가 통과했다. API 색인에는 기존 `@everlight/compose#aggregation` 미수록 경고 한 건이 남아 있다.
- 전체 실행은 루트 `test`와 같은 파일 패턴으로 4,923건 통과, 실패·취소·건너뜀 0건이다. 이 실행의 파일 목록이 확정된 뒤 추가된 장착·구매·회복 3건, 채움 교체 1건, 호스트 통합 3건, 출처 5건을 포함해 `npm run test:ui:v3`는 143/143, `npm run test:interface`는 301/301이었다. 전체 실행을 동일 커밋에서 다시 수행하는 것은 05의 대조 대상이다.
- [변경 전 회귀 명령](verification.ko.md) UI 78건·편집기 15건, [도구](analysis-tools.ko.md) 27건·6건, [파운데이션](analysis-evidence.ko.md) 9건, [공간](analysis-native.ko.md) 15건이 각각 통과했다. `node docs/features/semantic-spatial-interface/v3/verify-contract.mjs`와 `node --import tsx --test tests/docs.test.ts`도 통과했다.
- 초기 Interface 299/301에서 두 보관본이 앞선 `modelSource` 추가보다 오래된 사실을 확인했다. `3df402e0`은 보관 파일을 유지하고 메모리의 기대 목록에 그 항목의 정확한 위치만 반영한다. 첫 전체 실행 4,881/4,907에서는 의존성 경로·기존 예제 목록과 로컬 수신 소켓 제한을 확인했다. 의존성을 워크트리 안으로 복사했다. `a8c5c8fb`의 Passage 검사기와 두 프로필에 맞춰 `0d209b97`에서 누락된 세 패스를 검증 선언에 반영했다. 이후 검증 자료 20건과 해당 CLI·스킬 5건 및 소켓을 허용한 전체 실행이 통과했다. 테스트를 제외하거나 권한 검사를 꺼서 통과시킨 항목은 없다.

저장소 루트에서 로컬 루프백 연결이 가능한 환경을 사용한다. 같은 API 검증 자료를 여러 시험이 읽을 수 있게 먼저 생성한다.

```sh
npm run check
npm run test:ui:consumer
npm run test:ui:v3
npm run test:interface
p="$PWD/artifacts/semantic-spatial-interface/v3/api-final"
mkdir -p "$p"
export EVERLIGHT_CHECKS="$p/examples.json" EVERLIGHT_CHECKED_INDEX="$p/checked.json"
node --import tsx scripts/check-api-examples.mjs --output "$EVERLIGHT_CHECKS"
node --import tsx packages/capability/src/main.ts --checks "$EVERLIGHT_CHECKS" --output "$EVERLIGHT_CHECKED_INDEX"
node --import tsx --test --test-concurrency=6 tests/*.test.ts tests/*.test.tsx tests/*.test.mjs tests/gameplay/*.test.ts
```

[웹과 장치별 명령](inherited.ko.md#원자료와-재현)은 Chrome을 사용한다. 장치 시험은 GPU 예약을 획득한 뒤 순차 실행한다. `analysis-probe.mjs`의 잘못된 해제 단언은 01의 변경 전 대조군이어서 수정 뒤의 통과 기준에서 제외하고 `tests/v3-web-screen.test.tsx`로 대조했다.

## 04 Persistent에 남긴 자료

**03 표본 전용**이다. `node scripts/interface-v3/audit.mjs`는 Git에 보존한 관측·편집·브라우저·설치와 실기 캡처를 다시 읽는다. 출력 위치, 입력 수, 부수 효과, 세션 수와 불필요한 작업을 재검산한다. 픽셀 검사와 GPU 비용 합산은 렌더러를 호출하지 않고 별도로 수행한다.

| 입력 | 03에서 남긴 관측 | 새로 수집하는 명령 |
| --- | --- | --- |
| P0-A·B | [회복](evidence/host/scout-1.json)과 [구매](evidence/host/counter-1.json)는 판본 고정 조회 8회·인증 8회, 새 공개 값·통지·쓰기 0건. [함수](evidence/host/function-1.json)와 [JSX](evidence/host/jsx-1.json)는 독립 세션 8개, 재정규화 0건. | `node --import tsx tests/v3-host-measure.ts` |
| P0-C·D | [React·JSX·함수 목록, 선택과 언어](evidence/web/measure.json)에서 무관한 행 교체와 잔여 구독 0건. 0ms는 시계 해상도보다 작은 표본을 포함한다. | `node scripts/v3-web-measure.mjs` |
| P3와 CPU 대조 | [원본·차이 전환 8회](evidence/authoring.json). 권한 확인 8회, 추가 제안 생성 0회, 낡은 판본·권한 회수는 거절했다. 값·폭·카메라의 CPU 전용 행도 분리했다. | `node --import tsx scripts/interface-v3/measure.ts` |
| P1·P2와 v3 추가 입력 | [숫자·폭·카메라 각각 8회](evidence/surface-measure/report.json) × 두 백엔드. 6개 조합의 K=0, 장치 시간 누락 0건. | `node --import tsx scripts/v3-surface-measure.mjs` |

호스트·웹·CPU는 예열 2회 뒤 표본 8개씩이다. 장치는 조합별 8단계짜리 표본 1개다. 아래 수치는 그 한 표본의 실제 준비·제출 합과 장치 시간 합이다. 동시 작업이 있는 03 환경에서 얻었으므로 p95·U로 쓰지 않는다.

| 장치 | 입력 | CPU 준비와 제출 합 ms | GPU 합 ms |
| --- | --- | ---: | ---: |
| WebGPU | 값 | 6.965 | 42.310 |
| WebGPU | 폭 | 60.845 | 15.660 |
| WebGPU | 카메라 | 2.235 | 18.553 |
| WebGL 2 | 값 | 12.495 | 40.164 |
| WebGL 2 | 폭 | 71.275 | 24.187 |
| WebGL 2 | 카메라 | 4.815 | 30.621 |

추가 뷰포트와 접근성 시험은 `04e586d5`에 있다. 기존 캡처의 `extended: false`를 추가 검증 통과로 처리하지 않는다.

호스트·CPU는 `d7f0b044`, 창간 실험은 `2f6552c0`, 실기 기본 캡처는 `7c49f2fc`다. 장치 계측은 큐에 요청한 시점의 `809b86c0`을 기록하며 계측 파일은 대기 중 `7f5a3549`에 커밋했다. 03 표본의 판본을 하나로 간주하지 않는다. 원실행 디렉터리는 `artifacts/semantic-spatial-interface/v3/` 아래에 두고 재검산에 필요한 파일은 이 문서의 `evidence/`에 복사했다.

### 재개와 중단

1. [남은 입력](inherited.ko.md)부터 보완한다. 실제 OS 한글 조합·화면 읽기·패드·터치, 처음 쓰는 제작자의 과제와 접근성 검증은 실물·사용자 확인이 필요하다. 새 GPU 실행은 `EVERLIGHT_SURFACE_WAIT_MS=180000 node --import tsx scripts/v3-surface.mjs` 후 `node scripts/v3-surface-audit.mjs <새 surface 디렉터리> --extended`로 검사한다. 공유 예약이 있으면 다른 실행을 중단하거나 잠금을 지우지 않는다.
2. 03 통과 뒤 표의 네 수집 명령에 각각 `--persistent`를 붙인다. 최신 동작·입력 해시와 장치 지원을 확인하고 v2 P1 배경 자원과 P2 분기 재실행 계수가 실제 비교 패널에서 수집되는지도 확인한다. CPU 단독 카메라와 배치 시험은 실표시와 별도다. 장치 자료는 `node scripts/v3-surface-costs.mjs <새 surface-measure 디렉터리>`로 다시 계산한다.
3. [정식 한도](development.ko.md#04-persistent-측정과-개선)는 독립 실행 5회, 매회 예열 10회와 본측정 100회다. 정렬한 95번째 값을 사용한다. P0-D는 각 p95 중앙값 5ms 이하와 잔여 구독 0·인수표 9건이 필요하다. 나머지는 K=0 및 각 비용의 p95 중앙값이 기준 다섯 p95의 최댓값 U 이하다. 이미 충족하면 변경 0건으로 닫는다.
4. 자료 누락·오류·품질 차이·권한 누출·중복 소비·무단 변경·미리보기의 외부 효과는 즉시 중단한다. 입력별 기준과 각 변경안은 한 세트씩만 측정한다. 이전 회차별 최대 3개, v3 추가 입력 전체 최대 3개이며 재개 이전 실패도 포함한다. 조건 미달은 그대로 기록한다.
