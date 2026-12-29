# 연속 월드 저작 · 03 통합 구현과 검증

[제안](proposal.ko.md) · [인수 조건](acceptance.ko.md) · [설계](design.ko.md) · [계획](plan.ko.md) · [03 실행 지침](prompt.ko.md#implementation)

**2026-12-29 · P0~P2 구현 및 통합 시험 진행, 03 전체 판정 보류.** 3 m 운반대는 2.4 m 입구에서 막히고 4.8 m 입구를 통과했다. 점유 중 축소 요청은 문틀과 충돌체를 모두 유지했다. 비운 뒤 취소와 재실행이 가능했고 원본의 체력 90, 열쇠 1개, 서관 폭 2.4 m가 유지됐다. 당시 작업 폴더의 공개 API 검사에서 진단 413건이 나왔다. [분리 검증](#isolated)에서 변경 전후 결과를 다시 대조했다. 아래 판정은 명시한 시험 입력에 한정한다.

## 1. 바로 확인하기

Node 24.18.0에서 저장소 루트의 `npm --prefix packages/editor run dev`를 실행한다. [계단 홀](http://127.0.0.1:5743/continuous.html)은 [프로젝트 선택](http://127.0.0.1:5743/?project=open) → **연속 월드 저작**으로도 열린다. 강제로 WebGL 2를 쓰려면 `/continuous.html?gl`을 연다. [위젯 비교](http://127.0.0.1:5743/?sample=continuous-widget)에는 3D 장치가 필요 없다.

1. **계단 홀**에서 WASD 또는 방향키로 걷는다. Shift를 누르면 빨리 걷는다. 선택 도구로 드래그하거나 오른쪽 버튼으로 둘러보고 휠로 확대한다. 시점 초기화로 입구에 돌아온다.
2. **면 선택(1)** 으로 계단, 난간, 벽 장식이나 식물을 클릭한다. 선택한 물체 이름과 ‘물체에 고정’을 확인한 뒤 의견을 입력하고 Enter로 저장한다. 번호는 물체의 해당 지점을 따라가며, 가려지거나 시야에서 벗어나면 숨겨진다. 번호를 누르면 현재 시점에서 내용이 열린다. 위치를 잃었을 때는 **의견 목록**에서 해당 의견을 열어 작성 시점으로 돌아간다.
3. **그림을 남기려면** 펜·화살표·원·영역 중 하나를 선택하고 하단의 **화면 고정**(기본) 또는 **공간 고정**을 누른다. 드래그한 뒤 의견을 입력하고 저장한다. 화면 고정은 화면 안에서 같은 위치를 유지하고 공간 고정은 카메라가 이동해도 그린 자리에 남는다. 저장 전에는 고정 방식을 바꿀 수 있다. 댓글·성능 도구는 화면에 고정한다. Esc로 작성을 닫는다.
4. **운반대 시험**으로 전환해 동관 오른쪽 기둥을 선택한다. 의견에서 생성 호출과 속성을 열거나 **전체 작업 공간**에서 B의 동관만 4.8 m로 넓힌다. 변경을 선택하고 T와 K의 운반대를 각각 밀어 비교한다. 적용 뒤 진입해 있는 동안 취소를 시도한 다음, 비우고 취소와 재실행을 시험한다.
5. **의견 저장**을 누르고 ‘이 브라우저에 저장됨’을 확인한다. 같은 브라우저에서 새로고침하거나 프로젝트 선택 화면에서 다시 열면 마지막 장면과 시점, 저장한 의견과 그림을 복원한다. 목록에서 의견을 누르면 작성 당시 시점으로 이동한다. 배치 저장·열기는 개인 의견을 바꾸지 않는다.

[장면](../../../packages/editor/src/continuous/atrium.ts)에는 인물이 없다. 천창·벽·조명·두 구간의 22개 계단과 중간참·[식재](../../../packages/editor/src/continuous/planting.ts)를 입체로 만들었다. [이동 카메라](../../../packages/editor/src/continuous/tour.ts)는 보행 범위와 기둥을 제한하고 눈높이를 1.70 → 3.57 → 5.44 m로 보간한다. 계단 보행은 정해진 경로의 높이를 계산한다. 실제 강체 실험은 별도 동관·서관에서 수행한다.

## 2. 실행 기준과 최초 차이

- 작업 시점은 main `a3d2543556f70e615b4970d01ea11cc16664450d`와 시작 전 변경 목록 984행을 포함한다. 기존 변경을 유지했다. macOS arm64, Apple M1 Max, zsh, Node 24.18.0, Chrome 159.0.8154.113, headless, 강제 소프트웨어 렌더링 해제 조건이다. 자식 프로세스에도 같은 Node 경로를 적용했다.
- [계획 1절](plan.ko.md)의 다섯 원본을 순서대로 검사했다. 시작 당시 `a73805a506cc / cedc93147a70 / 2f2dd310b32b / 009a903e5063 / 087b83af20ac`로 일치했다. 최종 확인에서 Live 세션은 `aaf5d86ff09d`, 다른 작업이 병행된 Live Canvas는 `2c68d920b092`였다. 계단 홀 `0b687678ebd4`, 화면 `33d04668b246`, 소유자 `8e5b970eb757`, 분기 `d7ca46255763`는 `git hash-object`의 앞 12자다.
- [공개 조회 다섯 명령](review.ko.md#tests)은 빌드 전후 모두 성공했다. 가이드 209건, 형식 3, 색인 `1486afa43b50` → `ed82038ee5a0`, compileWorlds 예제 0건이었다. 빌드 뒤 `describe api openAuthoring,openAuthoringWorld,compareEdits`에서 세 함수와 호출 예를 확인했다. 별도 예제 연결은 비어 있다.
- [A~E](review.ko.md#probes)의 기존 대조는 5건 모두 재현했다. 상속 ja→ko, 로드 2회, 양쪽 배치 부피 192·240, Gameplay의 `world.unsupported`, 폭 경로 1개, A의 통과 0→1→1→2를 기록했다. [01 추가 실험](analysis.ko.md#repro) 10개 중 포털의 `spawnSync ps EPERM`은 시스템 접근이 가능한 환경에서 재실행했다. 반폭 1.2→2.4 변경 직후 기존 면 1929가 남고 새로 열면 74였다. 새 경로에서는 장치·판·표시 완료를 함께 검사한다.
- 최초 R6은 127.0.0.1 수신 제한으로 1/9이었다. 로컬 바인딩이 가능한 환경에서 9/9로 재현하고 같은 환경에서 회귀했다. 편집기 연결 변경 뒤 나온 미사용 `selectTools` 타입 오류는 해당 import를 정리해 해결했다.

원자료는 로컬 `artifacts/editor/continuous-authoring/03/` 아래 `hashes`, `hashes-after`, `discovery*.txt`, `after-discovery*.txt`, `baseline-review0..4.txt`, `baseline-analysis0..9.txt`, `portal.txt`, `before-R*.txt`, `before-R6-local.txt`, `last-R*.txt`, `*.tap`, `check-*`와 빌드·분류 로그에 보존했다. 브라우저별 스크린샷과 JSON 경로는 5절에 있다. 생성 자료는 로컬 산출물이며 원본 시험으로 다시 만들 수 있다.

## 3. 단계별 변경과 시험

| 단계 | 연결한 경로 | 해당 시점의 실행 |
| --- | --- | --- |
| P0 | [분기와 이력](../../../packages/engine/src/continuous/branch.ts), [월드 복원 및 외부 요청](../../../packages/engine/src/continuous/world.ts), [불변 자원](../../../packages/engine/src/continuous/resources.ts), [정점 대여](../../../packages/rendering/src/host/vertices.ts), [표시·선택·의견](../../../packages/editor/src/continuous/workspace.ts) | `P0.tap` 67/67. 독립 실행·재결합·범위·취소·늦은 결과·자원 종료 대조 |
| P1 | [원본 구조 평가](../../../packages/editor/src/continuous/structure.ts) → [화면 선택](../../../packages/editor/src/continuous/scene.ts) → [세 판 비교](../../../packages/engine/src/continuous/review.ts) → [소유자](../../../packages/engine/src/continuous/owner.ts)와 [물리 검증](../../../packages/editor/src/continuous/physics.ts) | `P1.tap` 41/41. F1·F1b 별도 2/2. 점유·충돌·의존성·승인·공동 공개와 복구 확인 |
| P2 | [접근 경계](../../../packages/engine/src/continuous/ports.ts), [재생·원인](../../../packages/engine/src/continuous/replay.ts), [시간 효과 이식](../../../packages/engine/src/continuous/migration.ts), [실행 예산](../../../packages/engine/src/continuous/scheduling.ts), [편집기 세션](../../../packages/editor/src/continuous/session.ts), [위젯](../../../packages/editor/src/continuous/WidgetReview.tsx) | `P2.tap` 최초 통합 64/64. 추가 거절·조작 시험 포함 최종 엔진 39/39, 패키지 53/53, 장치 2/2. 중복되는 단계별 실행은 합산하지 않았다. |

### 고정 입력 판정

| 표본 | 독립 기대값과 실제 결과 |
| --- | --- |
| F1 | 시드 7, 60 Hz, 120 직후 복원, 150에 B 편집, 360·420·480에 A 적용·취소·재실행. 300·390·450·510의 A0/A/B 누적 통과는 순서대로 0/0/1, 0/1/2, 0/1/3, 0/2/4로 수기 표와 일치했다. 600에서 10,000,000 µs, A0·A·B 판 0·3·1, A 동·서 4800·2400이었다. |
| F1b | B를 체력 100·열쇠 0에 둬도 A는 90·1을 유지했다. 마감 적용·취소 중에도 실행 세대, 390·400의 타이머·입력, 난수 출력이 대조군과 일치했다. |
| F2 | 1280×720, (880,440) 중심의 수기 광선은 x=1.503125, y=1.246875다. 양쪽 렌더러에서 오른쪽 기둥→빈 개구 변화를 확인했다. 폭 3 m의 Rapier 강체를 z=3에서 −3 m/s로 120스텝 진행했다. 2.4 m에서는 42에 첫 접촉, 접촉 79스텝, z≈0.89993, 미통과였다. 4.8 m에서는 기둥 접촉 0회, 81에 통과, z≈−3.00001이었다. 바닥 접촉은 각각 120스텝이다. |
| F3 | G·M 선택 시 별도 C가 필수면 동의를 받고 3개를 썼다. 파생 C는 2개를 쓰고 경계를 다시 평가했다. K는 동관·경계 4800, 마감 v2, 나무 3 m, 조명 550 lx, 서관 2400, A의 90·1을 유지했다. 폭 단독 비교에는 마감 v1을 썼다. |

공동 변경은 비공개 준비와 폐기가 가능하고 설치 중 실패하지 않는 동기 참여자에 한정한다. 외부 서비스 간 분산 확정과 범용 Gameplay 상태 복제는 제공하지 않는다. 권한이 같은 사람·AI는 동일한 B 편집 경로를 쓴다. 사람의 승인에 해당하는 동작까지 작업자에게 허용하지 않는다.


## 4. 인수 시험별 근거

[계획 5~7절](plan.ko.md#p0)의 고정 입력 순서로 정리했다. 각 행은 열거한 관측 범위에서만 판정했다. 별도 확인이 필요한 조건은 관측 열에 남겼다. 시간의 단위는 시뮬레이션 스텝이며 폭은 mm다.

- 엔진 시험은 [tests/continuous-authoring](../../../tests/continuous-authoring/)의 `이름.test.ts`다. 예를 들어 `branch`는 `branch.test.ts`다.
- 편집기 시험은 [packages/editor/tests](../../../packages/editor/tests/)의 `continuous-authoring-이름.test.ts`다. `browser`와 `access`의 확장자는 `.mjs`다.
- [CLI](../../../packages/cli/tests/continuous-authoring.test.ts), [기록 장치](../../../packages/rendering/tests/continuous-authoring.test.ts), [실장치](../../../packages/rendering/tests/gpu/continuous-authoring.test.ts)는 별도로 구분했다. 실장치 행은 같은 장치에서 호환되는 정점 스트림 공유를 켠 두 백엔드의 결과다. 편집기 화면과 렌더러 자원 시험은 서로 다른 실행이다.

| ID | 판정 | 확인할 조건 | 관측과 한계 | 재현 근거 |
| --- | --- | --- | --- | --- |
| T01 | 통과 | 120 직후 분기하고 B만 전진 | A/B는 120/121, A 저장본은 동일했다. 별도 F1에서 120의 시각은 2,000,000 µs, 체력·열쇠는 100·0이었다. A와 A0는 359까지 일치했고 600에서 A0·A·B의 통과 수는 0·2·4였다. | 엔진 `branch`, `continuity` F1 |
| T02 | 통과 | A 두 뷰와 B의 v1 공유, B만 2400→4800 | CPU 원본 로드 1회. 입력 배열과 반환 사본을 덮어써도 A는 2400이었다. 두 API에서 각각 정점 업로드 누계 1→2회, 96×48에서 A 두 화면의 차이는 0화소, B는 88화소였다. 다른 장치·권한 범위·품질은 분리했다. | 엔진 `resources`, 기록 장치·실장치 T02 |
| T03 | 통과 | A·B·미리보기의 종료 순서 6가지와 지연 완료 | 순서마다 반납 3회, 마지막 완료 전 해제 0회, 완료 뒤 1회였다. 살아 있는 화면은 같았다. 기록 장치에서는 중복 종료와 완료 대기 중의 바이트 한도 거절·완료 뒤 재시도도 확인했다. | 기록 장치·실장치 T03, 엔진 `resources` |
| T04 | 통과 | 150에서 B의 배치·모델 편집 순서를 맞바꿈 | 두 순서 모두 B는 나무 5 m·동관 4800, A는 3 m·2400이었다. 600스텝 동안 A의 시계·체력·열쇠·문서·운반대가 단독 실행과 같았다. | 편집기 `view` T04, 엔진 `branch` |
| T05 | 통과 | 모델 카메라만 90° 회전 | 레벨·모델 방위각 0°·90°, 고정 시간 2초·3초와 도구를 유지했다. 레벨의 표시 기록은 그대로였다. 플레이 밀기·사건·주차 호출은 0건이었고, 이후 정상 밀기 한 번은 강체 1스텝으로 이어졌다. | 편집기 `input`·`view` T05 |
| T06 | 통과 | 선택만 전달하고 고정·순환을 구분 | w1은 레벨·모델·플레이에 각 1회 도달했다. 고정된 e1은 통지 0회였다. 역방향 순환을 거절하고 기존 연결을 유지했다. 공유 저장소 양쪽에서 한 번씩 변경할 때마다 저장소와 하위 수신자는 각 1회만 통지받았다. | 편집기 `input`·`view` T06, `browser` |
| T07 | 통과 | 지연된 공통 3600과 미해결 참조를 4800으로 대체 | 공개는 4800 한 번뿐이었다. 호출별 의존 정보와 블록은 새 전체 평가와 같았다. 양쪽 강체 모두 접촉 없이 81에 통과했고 A는 계속 막혔다. | 편집기 `structure` T07, 엔진 `branch` |
| T08 | 통과 | 동관만 파생하고 공통 정의를 다시 변경 | 공통 3000에서 동관 4800·서관 3000을 확인했다. 서관 쓰기 권한이 없는 요청과 서관을 빠뜨린 공통 수정은 거절됐다. 편집기는 지역 폭 5가지에서 서관 호출을 재사용했다. | 엔진 `branch`, 편집기 `view`·`structure` |
| T09 | 통과 | 깊이 없는 화면 화살표의 비율 유지 | 1280×720에서 (320,180)→(960,540)을 그렸다. 카메라를 바꾸고 1000×1000에 맞춘 좌표는 (250,359.375)→(750,640.625)였다. 화면 의견의 공간 대상과 플레이 밀기·사건·주차 호출은 모두 0건이었다. | 편집기 `input`·`view` T09, `browser` |
| T10 | 통과 | 표시된 동관 오른쪽 기둥을 선택하고 가림·동률 처리 | 두 API에서 (880,440)의 f1은 r100·e1·east.right·삼각형 8·`facility/frame@1`·`facility.frame`의 east에 연결됐다. 가림은 후보 0개, 같은 깊이는 그리는 순서와 관계없이 e1·w1 둘이었다. | 편집기 `browser`·`view` T10 |
| T11 | 통과 | 같은 표시 시점의 화면 획과 로컬 부착점 보존 | (1,0,0)을 +Y로 90° 회전하고 (2,0,3)을 더해 (2,0,2)를 얻었다. 120에서 고정한 두 의견은 121에 카메라를 옮기고 원본 배열을 덮어쓴 뒤에도 당시 행렬·표시 근거와 획 좌표가 같았다. | 편집기 `input`·`view` T11, `pinEvidence` |
| T12 | 통과 | 삭제된 e1을 e2로 자동 대체하지 않고 첨부 만료 | e2만 허용한 p2에게는 조회 결과가 없었다. p1은 만료 후 삭제 상태만 봤고 원자료가 빠졌다. 원래 의견은 e1을 계속 가리켰다. | 편집기 `view` T11/T12, `projectNote` |
| T13 | 통과 | 높이 2 m 미만의 허용된 집합만 고정·재조회 | 고정 a·b, 현재 b·c, 추가 c·탈락 a였다. 경계값 2와 비공개 항목이 결과에서 빠졌다. 이전 승인은 거절되고 판이 유지됐다. | 엔진 `review` T13, `captureMembers` |
| T14 | 권한 시험 통과 | 사람·에이전트에 동일 권한으로 B만 허용 | SDK·HUD·CLI·제한 MCP 8조합에서 B만 r1·4800, A는 r0이었다. 노출되지 않은 A는 `interface.unavailable`, 편집기 직접 요청과 종료된 자격은 `live.denied`였다. 두 주체의 효과는 같고 차단 계층별 오류 코드는 다르다. | CLI T14, 편집기 `view`·`access` |
| T15 | 통과 | 세 판 값의 27조합과 구조 제약 | 값이 전부 다른 6조합만 충돌했다. 2400·4800·3000의 세 값을 보고하고 3000을 유지했다. 같은 값은 추가 쓰기 0건이었다. 부모·참조·자산 판·순서 위반은 각각 검토 제약으로 검출했다. | 엔진 `review` T15 |
| T16 | 통과 | 선택한 형상·마감에 필요한 충돌 변경만 포함 | 필수 변경 거부 시 쓰기 0건, 동의하면 3건이었다. 파생 조건은 2건과 충돌 재평가, 이미 충족된 조건은 마감만 1건이었다. 나무 3 m·조명 550과 선택 외 조명 충돌을 보존했다. | 엔진 `review` T16·X08 |
| T17 | 통과 | 360에서 마감만 채택하고 370에 취소 | v1→v2→v1 동안 체력 90·열쇠 1과 실행 세대를 유지했다. 위치·난수 출력은 대조군과 같았고 390의 타이머와 400의 예약 입력이 각 1회 발생했다. | 엔진 `continuity` F1b |
| T18 | 통과 | 적용 직전 점유·이동 예약·바닥을 재검사 | z=0 점유와 예약 이동은 보류, 바닥 제거는 거절했다. 화면에서 점유 중 취소는 r101을 유지했고 비운 후 r102로 바뀌었다. 이동·바닥 접촉과 세부 강체 상태는 물리 시험에서 확인했다. | 편집기 `physics` T18, `view`·`browser` |
| T19 | 통과 | 전경 1스텝 예약과 배경 세 분기 재개 | 경과 [1,0,0,0]에서 A는 단독과 같은 1·2·3·4였다. 3건 취소 후 B·C·D 순으로 각 1건을 제출했다. 네 실행 모두 60스텝, 종료 후 작업·등록 분기 0건이었다. | 엔진 `resource-scheduling` T19 |
| T20 | 통과 | B 실행과 재생에서 외부 부작용 격리 | 파일·분석·네트워크 요청은 A의 허용 포트에서 종류별 1건, B 실행과 재생의 기록에 종류별 합계 2건이었다. B에서 A로 전달된 건은 없었다. 지원하지 않는 전달 정책은 거절했다. 실제 외부 서비스는 사용하지 않았다. | 엔진 `branch` T20, `isolation.tap` |
| T21 | 통과 | 같은 의견에서 생성 호출·속성으로 이동 | 화면의 f1에서 그래프와 폭 속성의 f1으로 포커스가 이동했다. 분할 후보 두 개일 때 속성은 미결, 대응 면이 없을 때는 배치까지만 반환했다. 단일 후보 확인 후에도 r100과 원래 기둥이 남았다. | 편집기 `browser`·`view` T21 |
| T22 | 통과 | 119 직후부터 입력·출력·무효화·업로드의 최초 차이 추적 | u→d→i→g의 세 연결을 기록으로 판정했다. u를 빼면 120에 처음 달라졌다. h→d와 부모 근거를 지운 i→g는 시간상 인접으로 낮췄다. 업로드는 기록 장치에서 관찰했으며 GPU 병목을 추론하지 않았다. | 엔진 `replay` T22, `traceAuthoringCause` |
| T23 | 통과 | T·K에 120스텝 입력 후 A 채택·취소·재실행 | 두 API에서 T는 42에 접촉해 막혔고 K는 접촉 없이 81에 통과했다. A는 통과→막힘→통과, 서관은 42에 막혔다. 화면의 기준 화소도 원본→확장→원본→확장으로 돌아왔다. | 편집기 `physics` T23, `browser` |
| T24 | 통과 | 자격과 개인 관측을 빼고 배치 복원 | 4개 패널과 추적·고정을 복원했다. 모델 제거 시 빈자리 1개와 미해결 레벨→모델 연결이 남았다. 자격 필드는 거절했다. 배치에 의견을 넣지 않고 별도로 복원한 개인 의견 두 개를 배치 적용 후에도 유지했다. | 편집기 `view` T24, `browser`, §5.3 |
| T25 | 통과 | 판 미보존·1판 고정 상태에서 각각 1,000회 생성·폐기 | 매회 B의 구독·대여·작업은 0이었다. 두 API 각각 완료 후 텍스처/버퍼는 7/11 또는 14/22로 유지됐다. 마지막 종료 뒤 두 계수와 정점 대여·완료 대기 바이트는 모두 0이었다. 드라이버 상주 메모리는 측정하지 않았다. | 엔진 `resource-scheduling`, 기록 장치·실장치 T25 |
| X01 | 통과 | 호스트가 다른 같은 ID·세대와 문맥 상속 | 다른 호스트의 핸들은 `world.stale`, 표시 기록도 거절됐다. 고정은 ja, 재해석은 ko이며 ja→ko 차이가 남았다. | 엔진 `branch`, 편집기 `view` X01 |
| X02 | 통과 | 복원 불가 상태에 임의 초기화 금지 | 사용자 대수·Gameplay 프로세서·불투명 입력은 `world.unsupported`, 다른 정의는 `snapshot.plan`이었다. 불투명 입력 1건은 `inbox[0]`로 보고됐고 A에서 정상 소비됐다. | 엔진 `branch` X02, `isolation.tap` |
| X03 | 통과 | 늦은 완료와 옛 장치의 선택·대여 차단 | 후보 2만 남았다. 기록 장치 세대 1→2 교체 때 옛 바인딩은 1회 반납됐다. 표시 시험에서 교체 전 기록·뒤늦은 완료는 거절되고 새 기록만 허용됐다. 실제 장치 강제 상실은 주입하지 않았다. | 엔진 `branch`, 편집기 `view`, 기록 장치 X03 |
| X04 | 통과 | 129번째 변경과 조상 만료를 잘림과 구분 | 기본 128행은 `truncated`, 상한 129는 `complete`였다. 마지막 참조 삭제에서 충돌이 났고 조상 만료는 `expired`였다. 불완전한 검토와 해당 승인으로 추가된 쓰기는 없었다. | 엔진 `review` X04 |
| X05 | 통과 | 승인 근거 변경 6가지와 무관한 시간 전진 구분 | 권한·생명·집합·자산·후보 폭·기한 변경은 모두 r1 유지, 시계만 전진할 때 r2로 1회 확정됐다. 집합 확대는 시험용 구성원 수 변경으로 주입했다. | 엔진 `review` X05 |
| X06 | 통과 | 여러 소유자 준비 실패와 확정 뒤 통지 실패 구분 | 공동 설치 미지원은 준비 0회, 두 번째 거절은 두 위젯 10·10과 이력 0건이었다. 정상은 40·40, 통지 실패는 해당 수신만 재시도하고 r1을 유지했다. 물리 후보도 동료 실패 시 폐기했다. | 엔진 `review`, 편집기 `widget`·`physics` X06 |
| X07 | 통과 | 영수증 조회와 중복 전송에 추가 확정 금지 | 동일 번호의 동시·재전송·조회 결과가 일치했다. 다른 본문은 `live.conflict`, 순번 공백은 `live.order`였다. 보존량 2를 넘긴 뒤 `expired`, 세대 교체 뒤 거절로 r3을 지켰다. 응답 유실은 첫 결과를 재조회하는 방식으로 모사했다. | 엔진 `review` X07 |
| X08 | 통과 | B의 세부 이력과 A의 채택 이력 분리, 표시 지연 중 입력 재검사 | B는 한 번 공개 뒤 취소할 때 2400→없음이었다. A의 묶음 취소와 재전송은 B 이력을 바꾸지 않았고, 5000으로 바뀐 뒤 옛 역변경은 거절됐다. 표시 확인을 2주기 늦추자 전경은 2스텝 진행했고 옛 선택·통과는 0건, 새 판 확인 뒤 대기 입력은 1회 실행돼 81에 통과했다. 판·생명·장치가 바뀐 대기 입력은 실행되지 않았다. | 엔진 `branch`·`review`, 편집기 `input`·`browser` |
| X09 | 통과 | 독립적인 양쪽 침범의 합성 위반 | 각각 3800으로 통과했지만 양 순서의 합성 결과 2800은 `clearance`로 거절됐다. lamp의 두 생성 키는 유지하고 이름 유일성 위반은 `unique`로 구분했다. A는 r0이었다. | 엔진 `integration` X09 |
| X10 | 통과 | 월드·3D 없이 동일 검토 패널로 위젯 편집 | 실제 정의의 간격과 브라우저의 계산된 CSS가 (r0,8)→(r1,16)→충돌 후 (r1,16)→(r2,8)→(r3,16)을 따랐다. 캔버스는 0개였다. | 엔진 `review`, 편집기 `widget`·`access` |
| P2-01 | 통과 | c1의 [120,180) 시간 의견 | 119·120·179·180·130에서 꺼짐·켜짐·켜짐·꺼짐·켜짐을 확인했다. 전체 60스텝만 켜졌고 c2에는 표시되지 않았다. | 편집기 `view`·`browser` |
| P2-02 | 통과 | 재생 자료 누락과 명시적 대체 구분 | 같은 입력은 `exact`이며 난수 스트림이 일치했다. 121의 응답을 빼면 `review`, 명시적으로 대체하면 `conditional`이며 결과가 일치했다. 시작 저장본이 없으면 `review`였다. 파생 출력 d는 한 번뿐이었다. | 엔진 `replay` P2-02 |
| P2-03 | 통과 | 생성 배치가 기존 권한을 넘지 않음 | 수동 배치와 생성안의 복원 결과가 같았다. A 쓰기와 미허용 도구를 주입한 후보를 거절했고 기존 배치를 유지했다. | 편집기 `view` P2-03 |
| P2-04 | 통과 | 시간 효과의 예약·비용·스택 이식 | 120에서 남은 60스텝, 스택 2·비용 4를 유지했다. 149의 값 10은 150의 q1→q2 뒤 15가 됐고 180에서 1회 만료했다. 매핑·생명·시계 불일치와 동료 실패 시 v1의 예약이 살아 있었다. | 엔진 `migration`, `openTimedEffects` |
| P2-05 | 통과 | 같은 r0의 충돌·동일값·독립 편집 구분 | 4800 뒤 3000은 충돌, 같은 4800은 r1을 재사용했다. 별도 나무 편집은 r2의 4800·5 m가 됐다. 옛 A 승인은 거절돼 r0을 유지했다. | 엔진 `integration` P2-05 |
| P2-06 | 통과 | 합성 순서를 바꾸고 승인 전 취소·분기 종료 | 두 순서가 같은 B r1·C r1과 동관 4800·서관 2400·나무 5 m를 반환했다. 취소·종료 후 늦은 승인에는 A가 r0을 지켰고 새 검토만 1회 적용됐다. | 엔진 `integration` P2-06 |
| P2-07 | 통과 | 형상·자산·접촉 증거의 최초 실패에서 중단 | 실제 T/K 검사는 `clearance-mismatch`·`asset-missing`·`missing-evidence`를 구분하고 출처와 대상 판을 반환했다. 다른 통로, 다른 판, 복사한 접촉 표본도 승인 근거가 되지 않았다. 정상 검증 직후에도 명시적 적용 전까지 A는 그대로였다. | 엔진 `integration`, 편집기 `physics` P2-07 |
| P2-08 | 통과 | 2회 포화 후 보류, 3회 여유 후 순환 재개 | 잔여 [0,0,1,1,1,1,1]에서 전경은 1~7로 전진했다. 2번째에 보류되고 5·6·7번째에 B·C·D가 각각 1회 제출됐다. 회수 3건이며 지연 단위는 호출 횟수다. | 엔진 `resource-scheduling`, `createAuthoringSchedule` |

## 5. 화면과 장치 원자료

로컬 `artifacts/editor/` 아래 각 디렉터리에 `environment.json`, `console.json`과 화면을 저장했다. 스크린샷은 해당 빌드의 자동 조작 결과다.

| 조작 | WebGPU | WebGL 2 | 확인한 근거 |
| --- | --- | --- | --- |
| 계단 홀 둘러보기·주석 | `browser-V9y0I8` | `browser-YgEN20` | `play.png`, `orbit.png`, `zoom.png`, `walk.png`, `atrium-marked.png`, `annotations.json`. 노란 화살표·붉은 원·파란 점선 영역에 1~3번 의견을 각각 남겼다. |
| 의견에서 시점 복귀 | 위와 같음 | 위와 같음 | 걷고 나서 1번 선택, 확대해 4번 저장 후 초기화하고 다시 선택했다. `restored.png`와 `restored-detail.png`는 각 원본과 1,127,136개 화소를 대조했고 두 백엔드의 두 경우 모두 차이 0이었다. |
| 운반대 편집과 실제 비교 | `browser-rnau6a` | `browser-aLLvN4` | `continuous.json`, `origin.png`, `compared.png`, `occupied.png`, `undo.png`, `redo.png`. f1의 r100·e1·east.right, 158,332화소 판별 마스크, r101 보류와 r102·r103 전환을 대조했다. |
| 위젯과 권한 | `browser-WLwh63` | 장치 불필요 | `widget-access.json`, `gap-conflict.png`. 사람·에이전트가 각각 직접 쓰기 거절 → B 허용 → 만료 거절을 확인했다. |

- 창 크기 시험은 데스크톱 Chrome에서 세로·가로·댓글 창을 검사했다. 모바일 실기 터치와 처음 사용하는 사람의 작업 시간은 측정하지 않았다. 성능 표시는 브라우저 프레임 간격과 JS 시뮬레이션 구간이며 GPU 실행 시간은 미측정이다.
- 렌더 호스트의 `gpu-final.tap`은 같은 장치·허용 범위·포맷의 불변 정점에 공유를 켠 경우다. 각 API에서 반납 4,023회, 업로드와 해제 각 1,010회, 종료 시 남은 바인딩·바이트·대기 바이트·텍스처·버퍼 모두 0이었다. 편집기 3D 화면은 별도 Three.js 렌더 경로를 쓴다. 편집기 전체의 GPU 공유율, VRAM 또는 프레임 비용을 이 수치에서 추정하지 않는다.
- 표준 Interface는 비공개 A를 전달 전에 `interface.unavailable`로 막고, Live 편집기 요청은 `live.denied`로 막는다. T14에서 동등성을 확인한 단위는 동일 권한에서의 허용·거절·판·실제 효과다. SDK·HUD·CLI·제한 MCP의 B 편집과 실제 편집기 자격 시험을 분리했다. 모든 편집기 도구가 각 전송 경로에 노출된다는 보장은 없다.

### 5.1 계단 홀 물체에 의견 고정 · 2026-12-29

최초 구현에서는 계단 홀의 선택 결과가 항상 빈 배열이었다. 선택 도구로 누른 지점도 화면 댓글로 처리돼 시점 이동 후 원래 물체에서 떨어졌다. [장면 선언](../../../packages/editor/src/continuous/atrium.ts)과 [식재](../../../packages/editor/src/continuous/planting.ts)에 개별 ID와 한국어 명칭을 지정하고 [표면 조회](../../../packages/editor/src/continuous/surfaces.ts)를 [표시된 프레임](../../../packages/editor/src/continuous/scene.ts)에 연결했다. 이번 변경 시점의 파일 해시 앞 12자는 계단 홀 `332d0e67c981`, 화면 `9ba541fd74ff`, 표면 조회 `386a547c280e`, 뷰 `295444b1b7e2`다.

- 클릭할 때 가장 가까운 면의 물체 ID, 삼각형, 물체 로컬 좌표와 클릭 당시 월드 좌표를 기록한다. 같은 메시를 여러 번 그리는 경우 각 인스턴스 변환과 상위 행렬을 모두 역변환한다. 의견에는 GPU 내부 인덱스를 식별자로 저장하지 않는다.
- 그릴 때마다 현재 변환과 카메라를 사용해 해당 점을 화면에 투영한다. 카메라 뒤, 시야 밖, 다른 표면 뒤로 간 점은 숨긴다. 가림 판정은 실제 지점 직전 0.1 mm까지 검사한다. 식물은 공간적으로 인접한 인스턴스들을 묶어 광선이 지나지 않는 묶음을 건너뛴다. 구멍을 알파로 표현한 잎은 원본 마스크의 해당 텍셀을 읽는다. 경계의 필터링까지 렌더 결과와 완전히 일치하는지는 확인하지 않았다.
- [CPU 시험](../../../packages/editor/tests/continuous-authoring-surfaces.test.ts)에서 회전·비균일 배율·이동·줌, 같은 메시의 앞뒤 가림, 재질과 상위 노드 숨김, 알파 마스크, 범위 밖 좌표, 513개 중 258번째 인스턴스의 이동·범위 갱신, 등록 실패와 정리를 확인했다. [의견 시험](../../../packages/editor/tests/continuous-authoring-view.test.ts)은 화면 의견과 표면 의견의 구분, 타인 조회 차단과 기한 만료를 확인한다.
- [브라우저 시험](../../../packages/editor/tests/continuous-authoring-anchors.mjs)에서 계단 6단·7단 앞면과 원형 장식 석판을 각각 선택했다. 카메라의 위치·방위각·고도각·화각으로 원근 투영을 별도 계산했다. 각 API의 9개 상태에서 보이는 핀은 1 CSS 픽셀 이내, 보이지 않는 핀은 표시 0개가 기준이다. 같은 화면의 댓글과 화살표는 화면에 고정됐다.

| 백엔드 | 로컬 원자료 | 최대 위치 오차 | 6단 핀의 화면 좌표 변화 |
| --- | --- | ---: | --- |
| WebGPU | `artifacts/editor/browser-F62O9K/anchors.json` | 0.0191 CSS px 이내 | (524.73, 729.27) → 이동·회전·확대 (271.22, 754.33) → 시야 이탈 시 숨김 → 목록으로 복귀 (524.73, 729.27) |
| WebGL 2 | `artifacts/editor/browser-qB8gZV/anchors.json` | 0.0170 CSS px 이내 | (524.73, 729.27) → 이동·회전·확대 (284.67, 747.06) → 시야 이탈 시 숨김 → 목록으로 복귀 (524.73, 729.27) |

각 디렉터리의 `selected-f3.png`, `opened-in-place.png`, `out-of-view.png`, `recalled-from-list.png`에서 저장 전후를 확인할 수 있다. 보행은 실시간 입력이므로 백엔드별 실제 이동량에 따라 예상 좌표도 달라진다. 해당 실행의 카메라를 기준으로 오차를 계산했다. 현재 세션의 정적 장면에서 확인한 결과이며 새로고침 후 영구 보존과 메시 형상 변경 뒤 다시 붙이는 기능은 범위에 포함하지 않았다.

이후 패키지 시험 61/61, 에디터 타입 검사·빌드·포맷 검사, Chrome 6회가 통과했다. 주석 회귀는 WebGPU `browser-XUDl5V`, WebGL 2 `browser-vDh3hr`에서 각 두 컷 모두 원본과 1,127,136화소 중 차이 0이었다. 운반대 회귀는 `browser-PzJxyA`와 `browser-HfFoVp`에서 좁은 문 42스텝 접촉, 넓은 문 81스텝 통과, 재실행 뒤 체력 90·열쇠 1개를 유지했다. 병행 작업이 GPU를 사용 중일 때는 대기한 뒤 순서대로 실행했다. 로그는 `artifacts/editor/continuous-authoring/anchors/`에 보관했다. 기존 03 전체 회귀와 공개 API 분류 결과는 아래 해당 실행 시점의 기록이다.

### 5.2 화면 고정과 공간 고정 드로잉 · 2026-12-29

[펜·화살표·원·영역](../../../packages/editor/src/continuous/Annotations.tsx)을 선택하면 [고정 방식](../../../packages/editor/src/continuous/DrawingMode.tsx)이 나타난다. 좁은 화면에서는 도구 위에 한 줄을 더 쓴다. 처음은 화면 고정이며 다른 그리기 도구로 바꿔도 마지막 설정을 유지한다. **공간 고정**으로 계단에 화살표를 그리고, 벽 장식을 원으로 감싸고, 출입구에 점선 영역을 남긴다. **화면 고정**으로 한쪽에 영역을 더 그린다. 앞으로 걷고 오른쪽 드래그와 휠로 시점을 바꾸면 마지막 영역만 화면 안에서 같은 자리에 남는다.

- [작성 화면](../../../packages/editor/src/continuous/Authoring.tsx)은 드래그가 끝날 때 확인된 장면에서 화면 좌표와 깊이를 함께 얻는다. 저장 전에 시점을 돌리고 고정 방식을 바꿔도 원래 지점을 사용한다. 화면 고정으로 저장하면 깊이 정보는 남기지 않는다. 공간 표시의 번호는 현재 시점에서 열리고 목록에서 선택하면 그렸던 시점으로 돌아간다.
- [윤곽 계산](../../../packages/editor/src/continuous/spatialInk.ts)은 펜·화살표의 경로, 타원의 둘레, 직사각형 네 변을 최대 161개 점으로 나눈다. [표면 조회](../../../packages/editor/src/continuous/surfaces.ts)는 각 점의 물체 ID와 인스턴스 안의 좌표를 보존한다. 물체가 없는 구간은 가까운 표본의 깊이를 사용한다. 전부 빈 공간이면 그릴 때의 카메라 앞에 고정한다. 계단 홀은 5 m, 운반대 시험의 직교 카메라는 20 m로 정했고 작성 창에 거리를 표시한다.
- 시점이 바뀌면 보이는 선을 다시 그리고 첫 번째 보이는 점에 번호를 붙인다. 가려지거나 시야를 벗어난 구간과 서로 멀어진 표면 사이에서는 선을 끊는다. 끝이 가려지면 화살촉도 숨기고 영역의 윤곽이 끊어지면 채우기를 생략한다. 표본 사이보다 얇은 가림이나 영역 내부만 가리는 물체까지 화소별로 판정하지는 않는다. 메시의 위상 변경 후 다시 붙이는 기능은 포함하지 않았다.
- [드로잉 단위 시험](../../../packages/editor/tests/continuous-authoring-ink.test.ts)에서 두 깊이의 물체가 각각 이동하는 경우, 벽의 기울기, 가림, 시야 이탈, 빈 공간, 기록의 복제·만료·열람 권한을 확인했다. [브라우저 시험](../../../packages/editor/tests/continuous-authoring-drawings.mjs)은 카메라 값에서 번호의 예상 위치를 별도로 계산하고 SVG 경로의 양 끝과 이동, 확대 전후 보이는 모든 표본의 배율, 시야 복귀, 운반대 시험 기둥의 사선 시점, 폭 390 px에서 두 버튼을 확인한다.

Chrome에서 네 도형의 190개 점과 화면 고정 영역을 함께 표시했다. 목록에서 복귀한 뒤 원래 투영한 점 190개가 모두 일치했다. 작성 중 카메라를 돌린 뒤 화면 → 공간 → 화면으로 바꿨을 때도 처음 그린 지점과 입력한 문장이 유지됐다. `mixed.png`와 `zoomed.png`에서 1~4번의 움직임과 화면에 고정된 5번을 비교할 수 있다.

| 백엔드 | 로컬 원자료 | 번호 위치의 최대 오차 | 걸은 뒤 가려진 점 | 1번 화살표 시작 위치의 변화(CSS px) |
| --- | --- | ---: | ---: | --- |
| WebGPU | `artifacts/editor/browser-Ngsltd/drawings.json` | 0.0185 CSS px 이내 | 20 | (458.03, 655.34) → (241.97, 651.17) |
| WebGL 2 | `artifacts/editor/browser-qT6vQx/drawings.json` | 0.0199 CSS px 이내 | 18 | (458.03, 655.34) → (250.39, 650.05) |

두 실행 모두 5번은 (1258.08, 287.36)에 머물렀다. 측정값은 각 실행에서 기록한 카메라와 화면 크기 1440 × 940을 기준으로 했다. 8배로 커진 화살표의 연속성을 포함해 엔진 39/39, 패키지 72/72가 통과했다. 에디터 타입·빌드·포맷·스타일 검사도 통과했다. 빌드에는 기존 Vite 설정의 파일 확장자와 큰 청크 경고가 남았다. 검사 로그는 `artifacts/editor/continuous-authoring/spatial/`에 보관했다.

최종 Chrome 시험은 드로잉 2회와 기존 동작 6회가 모두 통과했다. 아래 디렉터리는 각각 WebGPU와 WebGL 2 순서다. 다른 작업이 GPU를 사용할 때는 잠금이 풀릴 때까지 기다렸다.

- 화면 주석 `browser-B9al6M`, `browser-QKtQ1g`에서 두 시점씩 복귀한 화면을 비교했다. 네 장 모두 검사한 1,127,136화소 중 차이 0개였다.
- 물체 선택 `browser-xMEttR`, `browser-bbsAAX`에서 각각 9개 시점의 계단·석판 번호 오차가 0.02 CSS px 미만이었다.
- 운반대 `browser-k4Bl1p`, `browser-IdCc3n`에서 좁은 문 접촉은 42스텝, 넓은 문 통과는 81스텝이었다. 재실행 후 체력 90과 열쇠 1개가 유지됐다.

### 5.3 피드백과 드로잉을 다시 열기 · 2026-12-29

이전에는 새로고침하면 전체 의견이 사라졌고 탭을 유지해도 하루 뒤 표시가 숨겨졌다. 이제 [개인 의견 저장소](../../../packages/editor/src/continuous/notebook.ts)가 의견 저장·삭제 때 각각 한 건씩 IndexedDB에 반영한다. 번호는 저장소가 발급한다. 다른 탭의 목록 전체를 덮어쓰지 않으며 삭제한 번호를 재사용하지 않는다. 새로운 개인 의견은 삭제할 때까지 유지한다. 기한이 지정된 자료는 복원할 때 그 기한을 연장하지 않는다.

- [기록 검증](../../../packages/editor/src/continuous/noteSchema.ts)은 화면 좌표, 물체와 로컬 좌표, 선의 공간 표본, 색상, 작성 시점의 카메라, 시간 범위와 측정 자료를 확인한다. 읽을 수 없는 의견은 개별적으로 건너뛰고 개수를 알린다. 과거 화면 정보로 지금의 편집을 승인할 수 없다.
- [편집 화면](../../../packages/editor/src/continuous/Authoring.tsx)은 마지막 장면과 카메라, 시간 슬라이더, 고정 방식을 작은 별도 설정으로 저장한다. 처음에는 면 선택으로 열고 그리기 도구를 다시 선택하면 마지막 설정을 보여 준다. 저장된 개별 도형의 설정은 바뀌지 않는다. 배치 파일에 개인 의견이나 편집 권한을 추가하지 않았다.
- 개인 자동 저장의 범위는 같은 브라우저 프로필·사이트 주소(프로토콜, 호스트, 포트)의 연구 시설 예제다. 다른 기기나 별도 프로필로 동기화하지 않는다. 사이트 데이터를 지우면 기록도 사라진다. 저장 전의 초안, 실행 중인 물리 상태와 수정한 월드 자체는 복원하지 않는다. 움직이는 물체에 붙인 선은 다시 열린 장면에서 그 물체의 현재 변환을 따른다.

[재진입 시험](../../../packages/editor/tests/continuous-authoring-persistence.mjs) 첫 실행은 운반대에서 계단 홀로 전환하고 즉시 새로고침했을 때 이전 장면이 열렸다. WebGPU `browser-U1zbhl`과 WebGL 2 `browser-95d4ZL`에서 재현했다. 설정을 200 ms 늦게 저장하던 코드를 바꿔 장면 표시가 확인되는 즉시 저장한다. 재시험은 `browser-xPWJBB`와 `browser-5Fk0n1`에서 각각 새로고침 3회, 같은 프로필 탭 2개를 사용해 통과했다.

최종 시험은 계단 6단의 면 의견, 화면 고정 영역, 공간 고정 화살표와 원, 121~181스텝의 댓글, 운반대 기둥에 그린 펜을 사용했다. 브라우저 시각을 48시간 뒤로 설정해 새로고침하고, 프로젝트 선택 화면에서 같은 프로필의 새 탭으로 다시 열었다. 저장·삭제 요청이 성공한 직후 트랜잭션을 강제로 취소했을 때도 입력과 원래 표시가 유지됐다. 다시 시도해 6번을 삭제하고 7번을 저장한 뒤 1~5번과 7번만 복원됐다.

| 백엔드 | 로컬 원자료 | 계단 홀 새로고침 전후 | 운반대 재진입 전후 |
| --- | --- | --- | --- |
| WebGPU | `artifacts/editor/browser-llwp90/persistence.json` | 5개 표시 위치·색상·경로 일치, 화소 차이 0 | 핀과 경로 일치, 화면 하단 22화소에서 채널값 차이 1 |
| WebGL 2 | `artifacts/editor/browser-hmkezm/persistence.json` | 5개 표시 위치·색상·경로 일치, 화소 차이 0 | 핀과 경로 일치, 화소 차이 0 |

각 실행의 1440 × 940 캡처에서 가로 [13, 1427), 세로 [64, 858)의 1,122,716화소를 비교했다. 계단 홀은 `before-reload.png`와 `reloaded.png`, 운반대는 `passage.png`와 `reopened.png`다. WebGPU에서 차이가 난 높이는 818~853 px로 표식과 겹치지 않았다. 두 환경 모두 목록에서 작성 시점으로 돌아온 화면도 원본과 일치했다. [단위 시험](../../../packages/editor/tests/continuous-authoring-note-schema.test.ts)을 포함해 관련 시험 117건, 에디터 타입·빌드·포맷·스타일 검사를 통과했다. 빌드에는 기존 Vite 설정과 큰 청크 경고가 남았다.

최종 Chrome 검증은 위 재진입 2회와 기존 동작 8회가 통과했다. WebGPU와 WebGL 2 순으로 기록한다. 검사 로그와 캡처 비교 수치는 `artifacts/editor/continuous-authoring/persistence/`에 보관했다.

- [화면 주석](../../../packages/editor/tests/continuous-authoring-annotations.mjs)은 처음에 삭제 직후 목록을 확인해 `browser-P4o7aH`에서 실패했다. 삭제가 확정될 때까지 기다리고 재진입 시 기존 번호를 유지하는지 확인하도록 시험을 수정했다. `browser-PpYDqD`와 `browser-6WS71c`에서 9번 화살표와 12번 댓글로 돌아간 뒤 두 화면 모두 원본과 화소 차이가 없었다.
- [배치와 운반대](../../../packages/editor/tests/continuous-authoring-browser.mjs)는 `browser-2ylB5t`와 `browser-q9O1L1`에서 저장한 배치에 의견이 없고 재진입 후 배치를 적용해도 두 의견과 문틀의 출처가 유지되는 것을 확인했다.
- [공간 드로잉](../../../packages/editor/tests/continuous-authoring-drawings.mjs)은 `browser-rGg9ro`와 `browser-JyYN1P`에서 화면·공간 동시 표시와 시점 복귀를, [면 의견](../../../packages/editor/tests/continuous-authoring-anchors.mjs)은 `browser-3CLEZl`과 `browser-JkMU7Z`에서 각각 9개 시점의 표면 위치와 가림 처리를 확인했다.

### 5.4 개인 피드백 저장으로 범위 축소 · 2026-12-30

[사용자 결정](../../records/history.ko.md)에 따라 연구 시설의 프로젝트 공유 메뉴와 전용 파일 저장·열기를 제거했다. 기존 **월드 열기**와 **배치 저장·열기**는 그대로 사용할 수 있다. 배치에는 개인 의견을 포함하지 않는다.

**의견 저장**을 누르면 [개인 저장소](../../../packages/editor/src/continuous/notebook.ts)에 의견과 도형이 기록된다. 같은 사이트와 브라우저 프로필에서 다시 열면 카메라와 화면·공간 고정 위치를 복원한다. 이전 버전에서 이미 이 브라우저에 저장한 작업 사본은 기존 주소에서 열 수 있다. 사본에서 **개인 작업**으로 돌아가면 원래 의견이 표시된다. 주소만으로 새 사본을 만들거나 다른 브라우저의 기록을 읽을 수 없다.

[저장·복원 시험](../../../packages/editor/tests/continuous-authoring-persistence.mjs)은 WebGPU `browser-KZukt1`과 WebGL 2 `browser-kDir2h`에서 각각 새로고침 4회와 탭 2개로 통과했다. 두 환경 모두 공유 메뉴와 파일 입력이 사라졌고, 사본의 1번을 삭제하고 새 의견을 저장한 뒤 개인 작업에 돌아와도 원래 1번을 포함한 표시 6개가 유지됐다. [이전 사본의 월드 복원](../../../packages/editor/tests/continuous-authoring-local-world.test.ts)을 포함해 관련 자동 시험 121건, 편집기 타입 검사·빌드·포맷 검사가 통과했다. 기존 Vite 설정과 청크 크기 경고는 남았다. 로그는 `artifacts/editor/continuous-authoring/personal-only/`에 보관했다.

### 5.5 계단 홀 2번 의견 반영 · 2026-12-30

계단에서 내려다보는 [아래층 로비 출입문](../../../packages/editor/src/continuous/atrium.ts) 여섯 칸에 물리 기반 투과 재질을 입혔다. 뒤쪽 콘크리트 벽에는 문 크기의 개구부를 냈다. 유리 너머로는 [중정의 올리브나무와 화단](../../../packages/editor/src/continuous/planting.ts)이 보인다. 실내 반사는 여섯 칸이 하나의 평면 반사 텍스처를 공유하고 시선과 표면 사이 각도에 따라 강도가 바뀐다. 카메라를 재사용하고 장면을 닫을 때 반사 렌더 타깃을 해제한다.

기존 `atrium.lobby.glass`와 `atrium.lobby.wall`의 물체 ID와 로컬 좌표계를 유지했다. 기존 식물 생성이 끝난 뒤 중정 식물을 추가해 실내 잎의 좌표도 유지했다. 사용자가 열어 둔 탭에서 새로고침 후 2번 영역이 출입문을 둘러싼 모습과 중정을 확인했다. 위층 출입문과 서측 창은 그대로 두었다.

[Chrome 유리문 시험](../../../packages/editor/tests/continuous-authoring-glass.mjs)은 별도 프로필에서 유리 표면을 선택한 뒤 핀과 공간 고정 영역을 저장했다. 새로고침 전후 경로와 댓글을 확인하고, 계단·측면·문 앞에서 각각 투영 위치를 대조했다. 첫 근접 시점에서는 영역 외곽이 화면에 보이지 않아 핀 대기가 만료됐다. 문 앞 카메라를 1.55 m 뒤로 옮겨 외곽이 보이는 구도로 재시험했다.

| Chrome 159 | 캡처 및 좌표 기록 | 여섯 칸 내부의 밝기 차이 | 핀 최대 오차 |
| --- | --- | --- | --- |
| 변경 전 WebGPU | `artifacts/editor/browser-Ger5Ca` | 1.00~1.25 | 0.011 CSS px 미만 |
| 변경 후 WebGPU | `artifacts/editor/browser-4U994i` | 51.25~63.75 | 0.011 CSS px 미만 |
| 변경 후 WebGL 2 | `artifacts/editor/browser-JV94Vu` | 51.25~64.00 | 0.011 CSS px 미만 |

밝기 차이는 같은 계단 시점에서 문틀과 손잡이를 제외한 각 칸의 429개 지점에서 `(R + 2G + B) / 4`의 95백분위와 5백분위 차이를 구한 값이다. 불투명한 단색 패널로 돌아가는 회귀를 검사한다. 유리의 물리적 투과율 측정값으로 사용하지 않는다.

[개인 작업 복원 시험](../../../packages/editor/tests/continuous-authoring-persistence.mjs)은 WebGPU `browser-vELx4h`와 WebGL 2 `browser-1h3cYr`에서 각각 새로고침 4회와 탭 2개, 이전 사본을 거쳐 개인 표시 6개를 복원했다. 첫 자동 시험에서는 `dist/core/game-rules/gate.js` 누락으로 CLI·MCP 4건이 실패했다. `node_modules/.bin/tsc -p tsconfig.core.json`으로 엔진을 다시 빌드한 뒤 121건 모두 통과했다. 편집기 타입 검사, 빌드와 변경 코드 포맷 검사도 통과했다. 기존 Vite 설정과 청크 크기 경고는 남아 있다.

## 6. 재현 명령과 회귀

저장소 루트의 zsh에서 실행한다. 브라우저와 로컬 전송 시험에는 루프백 서버와 Chrome 실행이 필요하다. 단계별 파일 목록은 그때의 실행 범위를 기록한 것으로, 새 시험이 추가된 현재는 최초 건수와 달라질 수 있다.

```sh
export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"
node -v
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/continuous-authoring/{branch,resources}.test.ts packages/{rendering,cli}/tests/continuous-authoring.test.ts packages/editor/tests/continuous-authoring-view.test.ts tests/multi-world-{snapshot,fork,hosted-input}.test.ts tests/{modeling-partial,modeling-edit,context-scope,progressive}.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/continuous-authoring/{branch,review}.test.ts packages/editor/tests/continuous-authoring-*.test.ts packages/cli/tests/continuous-authoring.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/continuous-authoring/*.test.ts packages/{editor,rendering,cli}/tests/continuous-authoring*.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/continuous-authoring/*.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap packages/{editor,rendering,cli}/tests/continuous-authoring*.test.ts

export CHROMIUM_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
node --import tsx --test --test-concurrency=1 --test-reporter=tap packages/rendering/tests/gpu/continuous-authoring.test.ts
node --import tsx packages/editor/tests/continuous-authoring-access.mjs
node --import tsx packages/editor/tests/continuous-authoring-browser.mjs
GL=1 node --import tsx packages/editor/tests/continuous-authoring-browser.mjs
node --import tsx packages/editor/tests/continuous-authoring-annotations.mjs
GL=1 node --import tsx packages/editor/tests/continuous-authoring-annotations.mjs
node --import tsx packages/editor/tests/continuous-authoring-anchors.mjs
GL=1 node --import tsx packages/editor/tests/continuous-authoring-anchors.mjs
node --import tsx packages/editor/tests/continuous-authoring-drawings.mjs
GL=1 node --import tsx packages/editor/tests/continuous-authoring-drawings.mjs
node --import tsx packages/editor/tests/continuous-authoring-glass.mjs
GL=1 node --import tsx packages/editor/tests/continuous-authoring-glass.mjs
node --import tsx packages/editor/tests/continuous-authoring-persistence.mjs
GL=1 node --import tsx packages/editor/tests/continuous-authoring-persistence.mjs
node --import tsx packages/editor/tests/continuous-authoring-replay.mjs

npm run check
npm --prefix packages/editor run check
npm --prefix packages/rendering run check
npm --prefix packages/cli run check
npm run build:core
npm --prefix packages/editor run build -- --outDir /tmp/ever-ca03/editor-final
node --import tsx packages/cli/src/main.ts describe api openAuthoring,openAuthoringWorld,compareEdits
npm run check:public-api
```

[회귀 목록](plan.ko.md#regression)은 [검토](review.ko.md#tests)의 여섯 명령 다음에 [분석](analysis.ko.md#run)의 세 명령을 붙인 순서다. 아래와 같이 아홉 명령을 확인한 뒤 각각 저장소 루트에서 실행한다.

```sh
for doc in review analysis; do
  grep '^node --import tsx --test ' "docs/features/continuous-authoring/$doc.ko.md"
done
```

| 묶음 | R1 | R2 | R3 | R4 | R5 | R6 | R7 | R8 | R9 | 합계 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 변경 전 통과 | 38 | 82 | 73 | 75 | 70 | 9 | 157 | 27 | 48 | 579 |
| 통합 후 통과 | 38 | 82 | 73 | 75 | 70 | 9 | 157 | 27 | 48 | 579 |

실내 장면과 시점 복원 변경 뒤 병행 작업으로 바뀐 Live Canvas도 포함해 아홉 묶음을 다시 실행했다. `confirmed-R1.txt`부터 `confirmed-R9.txt`까지 579건 모두 통과했다. 1번과 4번 의견의 복원 화소 수와 차이는 두 `annotations.json`의 `returns`에서 대조할 수 있다.

루트·편집기·렌더링·CLI 타입 검사와 코어·편집기 빌드는 통과했다. `last-build`에 공개 함수 3,499개, 설명 2,452개, 모듈 151개를 기록했다. `editor-final-build`에는 2,500 kB 초과 청크 경고가 있다. 개발 서버는 향후 Vite 설정 로더에 대해 기존 `./src/live/models` 확장자 경고를 표시했다. 변경한 연속 저작 소스와 시험의 Prettier 검사, 편집 화면 스타일 검사와 관련 추적 파일의 공백 검사도 통과했다.

## 7. 남은 판정과 재개 지점

1. **03 공개 API 검사 실패.** 당시 작업 폴더의 `public-final`에는 진단 413건이 남았다. 진입점 55개, 렌더 호스트 89개, 모델링 53개, 에디터 프로젝트 49개 등이 포함된다. 첫 항목은 `everlight-engine/spatial`이다. [분류표](../declaration-api/public-api.json)에서 이 작업의 Live 항목과 정점 공유 이름을 분류했다. 남은 진단에서 `everlight-engine/live`, `VertexSharing`, `vertexUsage`는 검출되지 않았다. 다른 도메인의 공개 여부를 임의로 정하지 않았다. 아래 분리 검증에서 `npm run build:core`와 `npm run check:public-api`를 다시 실행했다.
2. **04 측정 전 입력 보존.** [경로 생성](../../../packages/editor/src/continuous/replay.ts)과 [확인 명령](../../../packages/editor/tests/continuous-authoring-replay.mjs)은 `artifacts/editor/continuous-authoring/route.json`을 만든다. 시드 7, 60 Hz, 정면 선택과 접근·후퇴·서관 관찰 600스텝, B·C·D 수정 입력 120개다. 실제 강체에 주행을 초기화 없이 6회 재생해 3,600스텝, 첫 접촉 42, 접촉 474, 바닥 접촉 3,600, 통과 0, 종료 z=3·속도 0을 확인했다. 카메라 표시와 수정 접수 시각을 포함한 04 실기 측정은 아직 수행하지 않았다.
3. **별도 단계.** [04](plan.ko.md#measure)에서 전경 단독과 배경 세 분기 동작을 네 조합 각 5쌍으로 대조한다. 측정 실행 0회, 변경안 0개, 04A 시작 전이다. 한도는 04A부터 240분 또는 변경안 3개 중 먼저 도달하는 시점이다. [05](prompt.ko.md#verify)의 독립 검증과 [기술 데모](acceptance.ko.md#workshop)의 첫 사용자 관찰도 미실행이다. 이번 예시는 제품 통합 시험과 피드백 조작 확인용이다.

<a id="isolated"></a>

## 8. Continuous Authoring 분리 검증 · 2026-12-30

`main`의 `a3d2543556f70e615b4970d01ea11cc16664450d`에 이 피처의 파일 95개만 적용했다. Node 24.18.0에서 기존 설치 의존성을 사용하고 코어·CLI·편집기 산출물은 별도 경로에서 새로 빌드했다. 병행 작업 중인 예제와 다른 엔진 변경을 제외했다.

- 코어·CLI·편집기 빌드와 편집기·렌더링 타입 검사가 통과했다. 코어의 `aggregation` 색인, CLI의 기존 중복 경로 키, 편집기의 큰 청크 경고가 남았다.
- 6절의 `tests/continuous-authoring/*.test.ts`와 세 패키지의 관련 시험 121건이 모두 통과했다.
- 배포 빌드에서 `PRODUCTION=1`로 유리문 시험을 실행했다. WebGPU와 WebGL 2에서 모두 세 시점의 표면 선택과 공간 표시, 새로고침 뒤 댓글 복원을 확인했다.
- `npm run check:public-api`는 기준 커밋과 분리본에서 모두 실패했다. 미분류 409건과 발행되지 않은 `@everlight/compose`의 `aggregation` 1건이다. 두 검사 출력은 바이트 단위로 일치했다. 이 비교로 7절의 04·05 단계를 대체하지 않는다.

검사 로그와 브라우저 캡처는 로컬 `artifacts/editor/continuous-authoring/isolated-a3d25435/`에 보관했다.
