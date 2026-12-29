# Continuous & Composable Authoring System · 01 전체 시스템 분석

2026-12-29 · Horizon / Everlight · P0~P2 전체 · [실행 범위](prompt.ko.md#analysis) · [제안](proposal.ko.md) · [선행 검토](review.ko.md) · [인수 조건](acceptance.ko.md)

[화면과 충돌](#gate) · [선택과 범위](#selection) · [실행과 확정](#commit) · [자원과 협업](#resources) · [35개 시험 대조](#matrix) · [실행 기록](#run) · [재현 코드](#repro) · [02 판단 순서](#next)

**판정 — 현재 확인한 경로만으로는 동관 한 곳을 화면에서 골라 폭을 바꾸고, 점유가 위험해지면 문틀과 충돌체의 적용을 함께 보류할 수 없다.** 같은 폭에서 출발한 화면과 보행 판정이 실행 중 서로 달라지는 사례를 재현했다. 그보다 앞서, 화면의 한 면을 분기와 원본 호출까지 고유하게 연결하는 정보가 끊긴다.

| 검토 질문 | 확인한 사실 | 처음 끊기는 곳 |
| --- | --- | --- |
| 화면에 보인 것이 편집하는 대상인가 | 포털 문틀의 같은 픽셀에서 석재 삼각형 1929를 찾았다. 모델 검사기에서는 배치와 원본 폭 인자까지 도달했다. | 포털의 삼각형에는 생성 호출 주소가 없다. 검사기의 표시 기록도 다른 호스트가 같은 값을 발급하면 다른 부품으로 해석됐다. |
| 폭 한 값이 문틀과 통과 판정을 지배하는가 | 개구 폭 2.4 m와 4.8 m로 각각 생성하면 표시와 보행이 일치했다. 기존 석재 메시로 별도 검산한 3 m 강체도 좁은 쪽에서만 막혔다. | 장면 생성 후 반지름만 바꾸자 화면은 그대로인데 보행은 통과했다. 새 메시와 물리 후보를 같은 판으로 설치하는 경로가 없다. |
| 플레이 진행을 잃지 않고 일부만 적용하는가 | 600스텝 게임 규칙 실험에서 체력 90·열쇠 1개와 서관 폭을 지켰다. Boreal은 재생하면서 형상을 바꾸고 공개 직전에 후보를 취소했다. | 게임 함수, 에디터 장면, 물리 세계의 확정 주체가 다르다. Live 두 문서 중 두 번째가 준비를 거절해도 첫 번째는 이미 변경됐다. |

이 기록의 완료 범위는 **현행 경로와 반례의 검증**이다. 제품 인수, 데모 완성, 성능 목표 달성을 판정하지 않았다. 아래의 A0·A·B는 실험별 비교 역할이다. 서로 다른 표본을 이어 하나의 성공으로 계산하지 않는다.

<a id="gate"></a>

## 1. 화면의 문틀과 물리적 경계

### 기존 장면에서 어디까지 연결되는가

[두 세계의 문](../../../examples/multi-world-runtime/portals/main.ts#L26)은 실제 이동, 렌더링과 두 실행 월드를 함께 가진다. 이 예제의 과수원과 석호는 서로 다른 세계다. 원본과 편집 분기 관계는 없다. [프로젝트 선언](../../../examples/multi-world-runtime/portals/project.yaml#L8)에 있는 `Gate`는 방문 횟수와 박자만 소유한다.

| 순서 | 실제 주소와 소유자 | 관측과 한계 |
| --- | --- | --- |
| 표시 | [호스트](../../../examples/multi-world-runtime/portals/main.ts#L36)의 `orchard / landscape / traveller` → [rendererFor](../../../examples/multi-world-runtime/portals/render.ts#L5)의 로컬 카메라와 원격 타깃 | 각 월드의 시계로 장면을 갱신한 후 호스트가 화면을 그린다. 아래 프레임 1·2는 계측한 로컬 렌더 순번이다. |
| 면과 배치 | [landscape](../../../examples/multi-world-runtime/portals/landscape.ts#L195)의 `frame = arch(night, target)` → [첫 번째 석재 메시](../../../examples/multi-world-runtime/portals/gate.ts#L79) | 장면을 관측한 광선의 첫 메시에서 삼각형과 좌표를 얻었다. 이름이 비고 `userData`의 키가 0개다. 애플리케이션이 편집용 면·판·생성 호출을 발급하지 않는다. |
| 생성 인자 | [모듈 상수 gate](../../../examples/multi-world-runtime/portals/travel.ts#L3)의 `radius`를 [arch](../../../examples/multi-world-runtime/portals/gate.ts#L12)가 읽는다. | 원래 반지름은 2.15 m다. 석재·장식·개구와 [절두체 검사 상자](../../../examples/multi-world-runtime/portals/render.ts#L15)는 생성할 때 결정된다. 두 장면이 같은 모듈 값을 사용한다. |
| 이동 | [walk와 blocked](../../../examples/multi-world-runtime/portals/travel.ts#L15) → [프레임 갱신](../../../examples/multi-world-runtime/portals/main.ts#L132) | 매 이동 때 반지름과 0.21 m 여유를 읽어 관찰자를 막거나 반대편으로 보낸다. 관찰자는 운반대 강체가 아니다. |
| 적용 | 장면 생성과 보행 판정에는 공통 편집 리비전이 없다. | 폭을 고치는 공식 편집 연산, 점유 조회와 검토한 후보를 함께 교체하는 지점은 이 호출 사슬에 없다. |

### WebGL 2에서 같은 픽셀 다시 보기

Chrome 159, 1280×720, 모션 감소, 초기 카메라에서 월드 점 `(1.5, 1.23, 0.4)`를 투영했다. 화면 좌상단 기준 픽셀 `(771,459)`에서 프레임버퍼를 읽고, 그 픽셀 중앙의 광선을 실제 그린 장면에 쐈다. [계측 코드](#browser-gate)는 로컬 렌더 직후에만 작동한다. 기본 장면은 기존 통과 버튼으로 석호 방문 1회까지 확인했다.

| 실험 조건 | 그려진 결과와 RGBA | 같은 자세에서 별도로 부른 `walk` |
| --- | --- | --- |
| 2.4 m로 생성한 첫 프레임 | 석재 1,956삼각형 중 1929 · (51,56,63,255) | 과수원에 남음, z ≈ 0.60 m |
| 첫 프레임 뒤 반지름만 1.2 → 2.4 m로 바꾼 다음 프레임 | 석재 1929 · (51,56,63,255) 유지 | 석호로 통과, z ≈ 1 m |
| 새 페이지에서 4.8 m로 생성 | 개구의 ShaderMaterial 삼각형 74 · (77,61,164,255) | 석호로 통과, z ≈ 1 m |

두 번째 행에서 처음 불일치가 나타났다. **격리된 시험에서 읽기 전용 상수에 의도적으로 다른 값을 넣었다.** 이 입력은 공개 편집 API가 아니다. 기존 화면이 변하지 않는 상태에서 읽는 시점만 다른 두 소비자를 구별하는 대조 실험이다. 이동 표본은 `spawn()`의 x=1.5, z=1에서 앞으로 2 m다. 계측한 광선과 보행 입력은 호스트에 새 선택 기능을 추가하지 않는다. 색상과 프레임 번호는 장치마다 달라질 수 있다.

### 같은 석재를 사용한 독립 검산

[재현 코드](#physical)는 매 폭마다 같은 `arch(false, target)`의 석재만 꺼낸다. 장식·조명·개구 평면·별도 바닥은 충돌용 삼각형에서 제외한다. 엔진 내부 운동 계산과 외부 강체 검산의 입력과 판정은 다음처럼 다르다.

| 경로 | 좁은 문 2.4 m | 넓은 문 4.8 m | 점유 중 축소 |
| --- | --- | --- | --- |
| [엔진 Dynamics](../../../packages/dynamics/src/index.ts#L101) · 간격 3 m로 묶은 두 점, y=1, z=1→−1 | 접촉 기록 5건, 최초 시각 비율 0.295, z≈0.41 정지 | 0건, z=−1 | z=0에서 새 정지면만 주면 0건. 같은 판의 연속 운동으로 주면 2건을 찾고 간격이 2.38 m로 줄었다. |
| 작업 폴더에 설치된 Rapier 0.12.0 · 3×2×1 m 상자, 무마찰 바닥, 60 Hz, 120스텝 | 첫 풀이 접촉 41스텝, 최소 접촉 거리 −0.0450 m, 최종 중심 z≈1.794, 미통과 | 벽 접촉 없음, 81스텝에 후면 z < −0.51, 최종 중심 z≈−3 | 후보 석재와 상자의 교차 검사는 중심 z=0에서 좁은 문만 참, 운반대를 뺀 z=2에서는 둘 다 거짓이다. |

접촉 기록 5건은 점 두 개와 삼각형의 접촉 기록 수다. [이동 표면의 동일 출처 검사](../../../packages/dynamics/src/broadphase.ts#L139)는 [키·판·토폴로지 등](../../../packages/engine/src/geometry/index.ts#L136)을 확인한다. 넓은 판 2에서 좁은 판 1로 직접 넘기면 `animation.geometry`로 거절됐다. 같은 판의 운동, 새 판의 체적 점유, 적용 전 거절은 서로 다른 질문이다. **접촉 기록이 0건이어도 위치가 안전하다고 판단할 수 없다.**

Rapier 검산은 로컬 라이브러리에 추출한 메시를 직접 넘긴 별도 CPU 실행이다. 진행 중인 연구실 예제(`examples/the-anomaly/simulation.ts` 33행)도 Rapier를 사용한다. 그 예제의 문짝은 렌더러(`examples/the-anomaly/viewport.ts` 65행)가 `open`으로 이동하고, 물리 패널(`examples/the-anomaly/simulation.ts` 171행)은 0.95 미만에서 활성화된다. 보행 간격은 별도 식(`examples/the-anomaly/simulation.ts` 116행)이 계산한다. 이 경로도 선택한 생성 인자 하나로 편집·미리보기·현재 점유 재검사·원복을 잇지는 않는다. 해당 예제는 분석 중 작성 중이어서 코드 관찰만 근거로 삼았다.

<a id="selection"></a>

## 2. 선택한 면에서 원본까지

### 서로 다른 세 경로를 대조했다

| 기존 경로 | 확인한 마지막 연결 | 유실되거나 별도로 결정할 정보 |
| --- | --- | --- |
| 일반 월드 뷰 | [입력](../../../packages/editor/src/host/view.ts#L134) → [Scene](../../../packages/editor/src/host/scene.ts#L116) → [StageGroup](../../../packages/editor/src/host/stage.ts#L44) → [Three 광선 검사](../../../src/three/geometry.ts#L495) → [편집기 선택](../../../packages/editor/src/model/editor.ts#L635) | 인스턴스 번호를 이용해 `generator` 문자열을 돌려준다. 어느 프레임의 어느 부재·면인지, 다른 분기의 어느 생성 사건과 대응하는지가 반환값에서 사라진다. |
| 모델 검사기 | [ModelInspector](../../../packages/editor/src/ui/ModelInspector.tsx#L99) → [표시 검증](../../../packages/engine/src/modeling/publication.ts#L345) → [삼각형에서 면으로](../../../packages/engine/src/modeling/artifact.ts#L215) → [인자와 영향 집합](../../../packages/engine/src/modeling/request.ts#L125) | 문서 안에서는 표시 판과 면을 검증한다. 어떤 인자를 고칠지는 사용자가 정한다. 편집 후 원본 초안을 쓰는 경로와 플레이 월드 게시 경로는 별개다. |
| Live TALUS | [표시 확인](../../../packages/editor/src/live/canvas.ts#L218) → [구성 선택과 입력](../../../packages/editor/src/live/workspace.tsx) → [원본 문서](../../../packages/editor/src/live/documents.ts#L241) | 실제 출력 판에서 부품을 목록으로 선택해 그룹·호출·정의 파일을 찾았다. 캔버스는 [포인터 입력을 받지 않는다](../../../packages/editor/src/live/canvas.ts#L131). 화면의 임의 면을 클릭한 결과로 셀 수 없다. |

[기존 한 픽셀 시험](../../../packages/editor/tests/modeling-preview.test.ts#L16)에서는 560×380의 (392,167) → `starboard` → `plate / face / +Y` → 작업자가 선택한 `plate.width` → `program.compose[0].options.width`로 이어진다. 폭 10→8 m에서 우현 부피 240→192 m³, Undo 후 240이다. 표시 확인 번호는 시험이 제공했다. [B 실험](review.ko.md#b)의 반대 방향 편집도 두 부품에 영향을 준다. 영향 목록을 하나로 잘라 내면 `model.affects`다.

**모호한 선택 세 가지**를 각각 재현했다.

- [실루엣 경계](../../../tests/modeling-lod.test.ts#L39)에서 `shipLOD(1)`의 중앙 광선은 편집면을 준다. 방향의 x에 `Math.fround(4.6)`을 더한 경계 광선은 성공 응답이어도 `part`와 `instance`만 준다. [면 분할 시험](../../../tests/modeling-network.test.ts#L201)에서도 후보가 모호하면 편집면이 비어 있다.
- [동일 깊이](../../../packages/editor/src/host/model-preview.ts#L87)에 겹친 두 배치의 순서만 뒤집었다. (100,100)의 삼각형 8과 `plate/face/+Z`는 그대로인데 선택은 port에서 starboard로 바뀌었다. 이 선택기는 같은 깊이에서 먼저 그린 쪽을 유지한다.
- [서로 다른 문서](#pick-probe)를 `armor` 세대 1, inspect, 장치 0, serial 1, frame 2, 판·평가 0으로 열고 B의 출력 순서만 뒤집었다. A의 (784,334)에서 얻은 `draw1 / triangle 5`와 A의 표시 기록을 전달하면 A는 starboard, B는 port를 반환했다. B의 세대를 2로 열면 `model.staleDisplay`다. 서로 다른 호스트의 지역 번호를 일부러 겹친 실험이다. 동일 편집기에서 자동으로 이 충돌이 발생했다는 뜻은 아니다.

### 적용 범위와 재생 연속성

[Boreal](../../../examples/studio/worlds/01-boreal.json#L56)의 `east-guard`와 `west-guard`는 두 첨탑이다. [필드 편집](../../../packages/editor/src/model/edit.ts#L83)으로 동쪽 폭을 2.4 m로 만든 r1과 4.8 m로 만든 r2를 비교했다. [무효화](../../../packages/engine/src/compile.ts#L56)는 sections만 참이다. 전체 부재 3,351개씩 다시 생성했지만 실제 값이 달라진 것은 동쪽 54/54, 서쪽 0/54였다. **선택 범위, 결과가 달라진 범위, 다시 계산한 범위가 다르다.**

[재생 대조](#boreal-probe)는 같은 선언으로 각각 실행한 세 CPU 호스트다. 모두 `sunbreak` 한 건 뒤 t=1 s, 세대 1, Corona.opening≈0.2였다. A와 B의 [Runtime.load(next,true)](../../../packages/engine/src/runtime.ts#L194)는 폭을 4.8 m로 바꿨다. A에서 다시 2.4 m 후보를 준비하고 세 번째 `valid()` 호출을 거절하자 [그리기 직전](../../../packages/engine/src/runtime.ts#L262)에 false가 반환됐다. A와 B의 부재 폭은 4.8 m, A0는 2.4 m였다. t=1.5 s에는 모두 재생 중, 세대 1, 기록 1건과 opening≈0.4를 유지했다.

이 실험에는 화면 출력이 0개인 StageGroup을 썼다. [다중 출력 준비 실패](../../../packages/editor/tests/stage.test.ts#L10)의 롤백은 별도 시험이다. 시간축 재사용은 [시드와 시뮬레이션 선언 일치](../../../packages/engine/src/runtime.ts#L177)에 의존한다. [보행용 표면](../../../packages/engine/src/runtime.ts#L245)은 지형과 조건에 따른 바위를 사용한다. 첨탑 부재의 실제 점유 때문에 거절된 사례는 아니다.

### 실제 편집기와 두 그래픽 API

기존 [브라우저 시험 호스트](../../../tests/live-runtime/model-browser.mjs#L12)와 [정상 에디터 진입점](../../../packages/editor/src/main.tsx#L182)에서 같은 조작을 실행했다. Chrome 159.0.8154.113, 창 1920×1080, 캔버스 1590×1080, 장치 세대 1이다. [재현 절차](#live-browser)

| 정상 진입 첫 성공 | r0 → r2 → r3 표시 프레임 | r3 호스트 확인 | 닫은 뒤 기록 |
| --- | --- | --- | --- |
| WebGL 2 · ANGLE Metal, Apple M1 Max | 1 → 20 → 37 | inputVersion 4, frame 37, confirmed | handles 0, 추적 항목 66종 모두 0 |
| WebGPU · apple metal-3 | 1 → 21 → 34 | inputVersion 4, frame 34, confirmed | handles 0, 추적 항목 70종 모두 0 |

TALUS에서 가로대를 추가해 배치가 198→200개로 늘었다. 낡은 r0 쓰기는 `live.stale`로 거절됐다. 이어 적재함 길이 2080→1780 mm와 깊이 510→515 mm를 각각 Live 요청과 실제 입력란으로 편집했다. 앞 가로대를 선택하니 그룹 `project.yaml(2315,5)`, 호출 `project.yaml(2318,13)`, 정의 `bars.json(6,14)`가 표시됐다. 같은 호스트의 별도 arena에 hit 10을 보낸 뒤 모델 편집 전후의 arena 관측 전체가 같았다. 서로 다른 소유자의 간섭 여부만 확인한 것이다. 프레임 번호는 실행마다 달라지며 성능 지표로 쓰지 않았다.

초기 실행에서 다른 작업이 참조하던 `examples/the-anomaly/viewport`가 없어 Vite가 500을 반환했다. 컴포넌트만 연 진단 중 한 번은 화면 표시 후 종료 확인이 시간 초과됐다. 파일이 작업 폴더에 나타난 뒤 원래 진입점으로 양쪽을 재실행한 결과만 표에 넣었다. 초기 실패를 해결하기 위해 제품 소스나 설정을 수정하지 않았다.

저장한 재현문으로 정상 진입을 반복했을 때 WebGL 2는 1→14→22, WebGPU는 1→16→24 프레임에서 같은 판을 확인했다. 두 번 모두 r3의 값, 게임 상태 보존과 종료 후 0건 판정이 같았다. 따라서 재현 시에는 특정 프레임 번호를 기대값으로 고정하지 않고 호스트가 확인한 장치·프레임·판과 캔버스의 기록을 맞춘다.

<a id="commit"></a>

## 3. 원본 플레이와 선택 적용

### 선행 실험 A~E 재현

[기존 명령과 독립 실행문](review.ko.md#probes)을 문서에서 추출해 각각 새 Node 프로세스에서 실행했다. 다섯 건 모두 종료 코드 0이며 기존 단언과 관측값이 일치했다.

| 실험 | 실제 관측 | 분기 저작에서의 의미 |
| --- | --- | --- |
| [A](review.ko.md#a) | A·복원 B·예측 체력 100/95/95. 예측 출력 1건 보관, A·B 구독자 호출 0/1회. 예측 뷰는 `world.isolated`. 다른 실행의 같은 ID·세대 핸들은 `world.stale`. | [fork와 restore](../../../packages/engine/src/worlds/runtime.ts#L244)의 효과가 다르다. 실행 사본을 연다고 외부 효과가 차단되지는 않는다. |
| [B](review.ko.md#b) | 공통 폭을 8→10으로 수정하면 반대편 부피도 192→240. 다른 범위에 낸 요청은 `model.stale`. 관리 월드는 [판, HP] = [0,100]→[0,90]. | 대상 소유자의 현행 상태를 판 번호만으로 검증할 수 없다. |
| [C](review.ko.md#c) | GAS 단독 체크포인트는 복원된다. 같은 선언을 월드에 넣으면 `world.unsupported`, Gameplay, composition-v1. | [저장 가능성](../../../packages/engine/src/worlds/snapshot.ts#L61)은 프로세서와 경계별로 확인한다. 다른 게임에 저장본을 넣은 A 실험은 `snapshot.plan`이다. |
| [D](review.ko.md#d) | 세 값의 27조합에서 Operation과 별도 JS 판정이 충돌 6건에 일치했다. | 대응이 끝난 스칼라의 충돌 판정만 검증했다. |
| [E](review.ko.md#e) | 사본은 양쪽 변경, 원본은 동관만 적용했다. 원본의 누적 통과 횟수 0→1→1→2, 체력 90, 열쇠 1개. | 한 소유자의 허용된 함수 인자와 이력만 다룬다. 적용 경로와 기준값 검사는 실험이 명시했다. |

A에서 상위 언어를 ja로 바꾸고 저장한 뒤 기본값 ko인 새 런타임에서 복원하니 ja→ko였다. [overrides](../../../packages/engine/src/worlds/contexts.ts#L31)는 제공자가 자기 스코프인 입력만 저장한다. [월드 스냅샷](../../../packages/engine/src/worlds/instance.ts#L293)의 시계·대기열·배치·시뮬레이션과 상속 입력의 실효값, 장치, 권한, 화면 이력을 구분해야 한다. [호스트 입력](../../../tests/multi-world-hosted-input.test.ts)과 [실행 복원](../../../tests/multi-world-execution-restore.test.ts)도 각각의 조건이 있다.

### 600스텝 대조

[실험 E를 확장](#timeline)해 시드 7, 초당 60스텝, 매 스텝 절대 마이크로초를 반올림했다. A0와 A를 동시에 시작하고 120에서 A의 체크포인트로 B를 열었다. 150에서 B의 양쪽 폭을 바꾸고 모두 180에 피격, 240에 열쇠를 받았다. A와 A0의 관측 전체가 1~359에서 일치했다. 360에서 A에 동관만 적용, 420에서 Undo, 480에서 Redo했다.

| 같은 3 m 입력을 보낸 스텝 | A0 누적 통과 | A 동관 / 서관 mm | A 누적 통과 | B 누적 통과 |
| --- | ---: | --- | ---: | ---: |
| 300 | 0 | 2400 / 2400 | 0 | 1 |
| 390 | 0 | 4800 / 2400 | 1 | 2 |
| 450 | 0 | 2400 / 2400 | 1 | 3 |
| 510 | 0 | 4800 / 2400 | 2 | 4 |

마지막 틱은 모두 10,000,000이고 체력 90, 열쇠 1개였다. 최종 선언 판은 A0/A/B 순으로 0/3/1이다. B의 서관은 150스텝부터 4000 mm, A0와 A는 처음부터 끝까지 2400 mm다. E에서 B에 주지 않았던 피격과 획득 입력을 여기서는 B에도 주었다. 따라서 B가 과거 상태를 덮어쓰지 않는지는 E가, 같은 입력의 진행은 이 대조가 확인한다. [bindLiveGame](../../../packages/engine/src/live/game.ts#L136)은 함수 교체 전 판과 조건을 검사하고 256개까지 이력을 둔다. [관리 월드 편집](../../../packages/engine/src/live/worlds.ts#L100)은 상태와 시계에 한정된다.

**남은 구분** — 600스텝은 수치 규칙, 앞의 120스텝은 강체 시험이다. 3 m 강체가 입구에 있을 때 Undo를 요청하고 실제로 거절된 뒤 비워서 다시 적용하는 절차는 양쪽을 연결할 소유자가 없어 미검증이다.

### 한 번에 보낸 두 요청이 갈라지는 지점

[Live 배치 실험](#batch)에서 같은 세션의 left와 right 위젯에 한 배열로 각각 첫 번째 `live.apply`를 보냈다. 둘 다 마지막 미터 입력을 current에서 selected로 바꾼다. right의 두 번째 화면 준비에서 예외를 주입했다.

| 시점 | left [판, 값] | right [판, 값] | right 준비 / 폐기 / 첫 뷰 확정 누계 |
| --- | --- | --- | --- |
| 시작 | [0,10] | [0,10] | 0 / 0 / 0 |
| 첫 배치 | [1,40] applied | [0,10] rejected · engine.failed | 1 / 1 / 0 |
| 예외를 제거한 뒤 동일 번호 재전송 | [1,40] | [0,10] 같은 거절 영수증 | 1 / 1 / 0 |
| right에 새 번호, 준비 성공 후 출력에서 실패 | [1,40] | [1,40] applied · failedViews = [output] | 2 / 1 / 1 |

[RPC 배열](../../../packages/engine/src/live/rpc.ts#L148)은 각 요청을 독립적으로 실행하고 `Promise.all`로 응답을 모은다. [Live 장부](../../../packages/engine/src/live/session.ts#L276)는 대상과 작성자별로 재전송을 판별하고, [확정 전 검사](../../../packages/engine/src/live/session.ts#L313)는 해당 대상의 세대·권한·판을 검증한다. [위젯](../../../packages/editor/src/live/documents.ts#L396)은 자신의 준비를 버릴 수 있다. 따라서 배치가 한 번 전송됐다는 사실로 공동 확정을 주장할 수 없다. 마지막 행의 출력 실패를 원본 쓰기 실패로 해석해서도 안 된다.

이미 더 좁은 범위에 유용한 경계가 있다. [Context](../../../packages/engine/src/context/runtime.ts#L225)는 관련 스코프를 함께 검사한다. [StageGroup](../../../packages/editor/src/host/stage.ts#L66)은 준비된 화면 편집을 되돌린다. [Simulation 참여 프로세서](../../../packages/engine/src/composition/processor.ts#L24)는 같은 실행의 확정 순번을 공유하며 읽기를 설치한 후 통지한다. 경계 시험(`tests/measurements-boundary.test.ts` 68행)에서 거절된 변경, 이미 확정한 앞부분, 같은 시각의 별도 확정을 구별한다. 어느 경로도 임의의 두 Live 문서와 물리 세계를 하나의 실행으로 등록하지 않는다.

<a id="resources"></a>

## 4. 자원·평가·협업에서 보존되는 것

### 같은 월드의 다른 뷰와 다른 월드의 차이

[월드 뷰](../../../packages/engine/src/worlds/views.ts#L70)는 허용된 ID로 [자원 풀](../../../packages/engine/src/context/resources.ts#L119)을 조회하고 `lease.value`를 그대로 넘긴다. [자원 실험](#resource-probe)에서 같은 런타임의 A와 B가 `door`를 읽자 Uint32Array 인스턴스가 같았다. B에서 2400→4800으로 직접 쓰니 A도 4800이었다. 원래 값을 복원한 뒤 별도 키 `door_v2`를 열면 A 2400, B 4800으로 분리됐다. **호스트가 변경 가능한 값을 넘겼을 때 엔진이 첫 쓰기를 가로채지 않았다.** 별도 키도 실험이 미리 선언했다.

- A의 뷰 하나를 유지하고 B의 복원·뷰 두 개 열기·표시·교대 종료·폐기를 1,000회 반복했다. 뷰/자원/참조 수가 1/1/1 → 3/2/3 → 1/1/1로 돌아왔다. 로드/반납/표면 폐기는 1001/1000/2000회였다. A 폐기 후 0/0/0, 누적 1001/1001/2001회다. 이력 압축, 전체 힙, 실제 VRAM과 장기 구독 누수는 이 계수로 판정할 수 없다.
- [기록 장치](../../../packages/rendering/tests/host-kit.ts)에서 같은 장면 배열에 월드 ID만 바꿨다. 아래는 누적 호출과 그 시점의 생존 개수다. [월드별 바인딩](../../../packages/rendering/src/host/renderer.ts#L21), [공유 범위](../../../packages/rendering/src/host/shared.ts#L45), [장치 저장소](../../../packages/rendering/src/host/storage.ts#L67)마다 재사용 단위가 다르다.

| 뷰 | 파이프라인 생성 | 버퍼 생성 | 버퍼 쓰기 | 정점 쓰기 | 생존 개수 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A.front | 4 | 11 | 9 | 1 | 22 |
| A.side 추가 | 4 | 11 | 9 | 1 | 27 |
| B.edit 추가 | 4 | 22 | 18 | 2 | 45 |
| 렌더러 종료 | 4 | 22 | 18 | 2 | 0 |

즉, 같은 장면을 사용하는 다른 월드에서 이 경로는 정점을 다시 보냈다. 장치 제출과 물리 해제도 구분해야 한다. [WebGPU](../../../packages/rendering/src/device/webgpu/device.ts#L391)는 인코딩과 제출 경계를, [WebGL 2](../../../packages/rendering/src/device/webgl2/device.ts#L293)는 세션의 지연 해제를 다룬다. 렌더러 생존 수가 0이라는 결과는 운영체제의 실제 메모리 회수량이 아니다.

### 점진적 결과가 원본에 도달하는 범위

- [부분 계산과 전체 평가](../../../tests/modeling-partial.test.ts#L14)에서 B04·B05 각각 여섯 입력의 평가 보고서와 최종 월드가 일치했다. 색과 이동만 바꾼 두 차례에는 정점·인덱스 쓰기 0건이다. 돌출 변경에는 각 1개, 폭을 포함한 다음 변경에는 B04 2개와 B05 1개의 메시를 다시 만들었다. [입력 판과 비교](../../../tests/modeling-p3-comparison.test.ts)는 시점·세대가 어긋난 입력을 구별한다.
- [Progressive와 Live 연결](../../../tests/live-runtime/progressive.test.ts#L80)은 미리보기와 확정, 별도 사용자 편집, 원본 문서 이력을 나눈다. [화면 투영](../../../tests/live-runtime/progressive-view.test.ts#L41)에서 임시 후보가 원본의 Undo 이력에 들어가지 않았다. [렌더 준비](../../../packages/rendering/src/host/view.ts#L489)에는 작업 순번과 장치 검사가 있다. [이전 준비가 늦게 끝나는 경우](../../../packages/rendering/tests/host.test.ts#L252)와 [장치 교체](../../../packages/rendering/tests/group.test.ts#L506)는 화면 쪽 근거다. 예전 화면에서 작성한 의견까지 다시 검증하는 근거는 없다.
- [스케줄러](../../../packages/engine/src/worlds/scheduler.ts#L98)는 누적 지연을 우선하고 다음에 선언 우선순위를 본다. 60 Hz, A 우선순위 5, 배경 0, 동일 시드, 입력 시간 [1,0,0,0]초, 호출마다 총 1스텝일 때 단독 A는 1→2→3→4였다. A+B+C+D에서는 [1,0,0,0]→[1,1,0,0]→[1,1,1,0]→[1,1,1,1]로 A가 1에 머물렀다. 이후 상한 없는 `advance(0)`으로 모두 60에 도달했다. 최종 결과가 같아도 같은 표시 기한을 지킨다는 보장은 없다.

### 선택·의견·권한·관측

| 영역 | 재사용 근거와 경계 |
| --- | --- |
| 패널 연결 | [캔버스 복제](../../../packages/editor/tests/canvases.test.ts#L64)에서 사본은 east-guard를 골라도 기존 추적은 west-guard, 초안 562를 유지했다. [뷰별 시험](../../../packages/editor/tests/bound-owner.test.ts#L237)에서 선택한 뷰의 FOV만 47, 다른 뷰는 미설정, 게임 판은 0이었다. [작업 공간](../../../packages/editor/tests/workspace.test.ts#L58)에서 사라진 고정 대상은 새 선택을 따라가지 않는다. |
| 의견과 의미 주소 | [작업 공간 메모](../../../packages/editor/src/model/package.ts#L83)는 북마크와 도구 관계를, [공간 마커](../../../packages/engine/src/interface/spatial.ts#L3)는 대상·기준·표시 영역을, [관측 투영](../../../packages/engine/src/observation/index.ts#L43)은 허용된 필드를 다룬다. 표시한 프레임의 선·의도·원본·시간·보존 권한을 한 기록으로 만들어 삭제 후나 다른 분기에서 조회하는 흐름은 검토한 진입점에서 찾지 못했다. |
| 사람·AI·도구 | [승인 호스트](../../../packages/engine/src/interface/approval.ts#L96)는 행동 바인딩·위임자·권한을 검사한다. [연결 시험](../../../tests/interface-connection.test.ts#L80)에서 권한 회수와 같은 이름의 교체를 구별한다. [Live CLI](../../../packages/cli/src/live.ts#L21)는 로컬 신뢰 경계에 있고 [연결된 MCP](../../../examples/interface-intent/transport.ts#L68)는 공개 Interface 호출을 전달한다. 동일 분기 승인과 편집을 모든 경로에서 실행하는 기능은 검증되지 않았다. |
| 기록과 재현 | [Context.trace](../../../packages/engine/src/context/runtime.ts#L344)는 현재 읽기를 추적한다. [실행 인과 기록](../../../tests/composition-telemetry.test.ts#L69)은 기록 범위를 recorded·partial·disabled 등으로 구별하며 [월드 프로필](../../../packages/engine/src/worlds/profile.ts#L9)의 최근 기록은 추적 128건, 시간별 256표본이다. 측정 프로세서(`tests/measurements-worlds.test.ts` 183행)는 지원되는 저장본, 재생과 워커에서 확정 위치를 대조한다. 원인으로 확정하려면 실제 이벤트와 GPU 작업을 잇는 기록이 필요하다. 시간 근접성만으로는 부족하다. |

<a id="matrix"></a>

## 5. 인수 시험 35개와 현행 코드의 대조

[인수 계획](acceptance.ko.md#tests)의 번호와 단계를 유지했다. 가운데 열은 관측한 부분과 재현 위치, 마지막 열은 **제품에서 아직 닫히지 않은 조건**이다. ‘반례’는 현재 기능을 그대로 조합하면 조건이 깨진다는 뜻이다. 아래 행을 신규 인수 시험의 합격 수로 집계하지 않는다.

| ID | 단계 | 현행 근거 | 빠진 계약 또는 확인할 결과 |
| --- | --- | --- | --- |
| T01 | P0 | A 실험에서 지원 저장본을 복원해 독립 진행 | 편집 분기의 공통 조상, 이어받은 시점과 원본 입력 지연 대조 |
| T02 | P0 | 반례. 배열 공유 시 A까지 변경, B에서 정점 재전송 | 동일 판 불변성, 수정 시 분리, 실제 장치별 중복 계수 |
| T03 | P0 | 1,000회 교대 폐기와 브라우저 종료 계수 | 저장본·Undo·비동기 작업이 가리키는 마지막 판의 해제 시점 |
| T04 | P0 | TALUS와 arena 동시 사용, Boreal 재생 유지 | A를 계속 플레이하는 동안 B에서 배치와 모델을 함께 편집 |
| T05 | P0 | 뷰별 FOV 분리와 숨긴 뷰 거절 | 같은 대상을 가리키는 두 분기에서 시간·도구·입력 독립 |
| T06 | P0 | 캔버스 선택 범위와 추적·고정 | 서로 다른 월드의 대상 대응, 순환 거절 뒤 기존 연결 보존 |
| T07 | P0 | 공통 폭의 양쪽 영향, B04·B05 부분/전체 일치 | 중첩 수정 중 형상과 충돌의 같은 판 공개 |
| T08 | P0 | Boreal 동쪽만 변경. 공통 plate 영향 잘라내기는 거절 | 공유 호출에서 한 배치만 합법적으로 분리하고 나머지를 보존 |
| T09 | P0 | Live 표시 프레임과 뷰 크기 관찰 | 화면 선의 정규화·복원과 플레이 입력 중복 방지 |
| T10 | P0 | 픽셀→면, 목록→호출을 따로 확인 | 가림과 동률을 처리하고 같은 의견에 양쪽 근거 보존 |
| T11 | P0 | [표면 재선택](../../../packages/engine/src/modeling/repick.ts#L143)과 공간 마커 | 변환·재배치 후 로컬 표식 추적과 원래 그림 고정 |
| T12 | P0 | 반례. 다른 소유자가 지역 표시 번호를 재사용하면 다른 부품 선택 | 삭제 이력, 재생성 구별, 현재 권한으로 이전 자료 재검사 |
| T13 | P1 | [안정적인 배치 주소와 컬렉션](../../../tests/modeling-authoring2-instances.test.ts) | 질의·당시 집합·재평가 차이를 보존하고 범위 확대 시 재승인 |
| T14 | P0 | Live 세션 권한 및 Interface 위임 거절 | A 읽기와 B 쓰기를 동일한 작업 단위에 제한하고 채널 간 판정 대조 |
| T15 | P1 | D의 27조합과 Live 판 거절 | 공통 조상과 논리 주소를 찾고 이미 채택한 변경을 한 번만 처리 |
| T16 | P1 | 영향 목록 재검증, E의 명시적인 선택 | G·C·M 의존 집합 산출과 승인. 파생 C와 독립 C 구분 |
| T17 | P1 | E와 600스텝에서 체력·열쇠·시간 보존 | 재질 교체 전후 타이머·난수·진행 중 능력·대기 입력 대조 |
| T18 | P1 | 반례. 정지면 무접촉과 후보 체적 교차가 공존 | 적용 직전 점유로 두 경로 모두 보류하고 비운 뒤 재시도 |
| T19 | P2 | 반례. 작은 공유 예산에서 A가 여러 호출 동안 정지 | 세 분기의 평가·취소 부하와 전경 응답, 적응 후 회수 |
| T20 | P0 | 예측 출력만 격리. 실행 사본 구독자 1회 호출 | 호스트·저장·분석 포트까지 격리하거나 실행 전 거절 |
| T21 | P1 | TALUS 호출 위치와 모델 인자 경로 | 동일 의견 ID를 화면·그래프에서 조회하고 분할면 재확인 |
| T22 | P2 | 기록 범위·재생·시간별 확정 순번 | 실제 느린 프레임의 원인 사슬과 증거 제거 시 재현 등급 |
| T23 | P1 | 독립 강체 시험에서 41스텝 접촉과 81스텝 통과 | 현재 T와 승인 후보만 더한 판을 같은 조건으로 플레이해 대조 |
| T24 | P1 | [도구 배치 복원](../../../packages/editor/tests/widget-project.test.ts#L85)과 고정 선택 | 분기·잠긴 판·미해결 도구 복원, 개인 자료와 자격 배제 |
| T25 | P2 | CPU 풀 1,000회 후 기준 회복, 단건 GPU 종료 | 실제 편집·취소·과거 판 보존을 섞은 1,000회와 메모리 상한 |
| X01 | P0 | A의 stale 핸들, ja→ko와 교차 문서 오선택 | 자격의 소유 범위, 고정/재해석 입력의 차이 보고 |
| X02 | P0 | C의 Gameplay 거절과 A의 다른 게임 복원 거절 | 저장 불가 경로별 사전 판정과 초기화 없는 전체 거절 |
| X03 | P0 | 역순 준비와 장치 교체에 최신 렌더 후보 유지 | 이전 화면에서 늦게 온 선택·의견까지 무효화 |
| X04 | P1 | [129개 비교](#diff-probe)에서 128건·truncated=true, 상한 129에서 129건·false | 공통 조상 만료와 목록 절단 구별, 불완전한 비교에서 적용 차단 |
| X05 | P1 | [준비 중 권한 회수](../../../tests/live-runtime/documents.test.ts#L211)는 변경·이력을 남기지 않음 | 승인 후 영향 집합·자원 판·본문 교체와 무관한 틱 진행 구분 |
| X06 | P1 | 반례. 두 번째 준비 실패가 첫 문서에 소급되지 않음 | 공동 설치 가능한 참여자 확인 또는 첫 쓰기 전 전체 거절 |
| X07 | P1 | 동일 요청 재전송과 [영수증 만료·불명확](../../../tests/live-runtime/progressive.test.ts#L260) | 새 세대와 여러 소유자에 걸친 최종 판정·복구 |
| X08 | P0→P1 | 후보 내부 편집과 한 번의 공개, E의 Undo·Redo | B의 세부 이력과 A가 채택한 변경만의 역검증 연결 |
| X09 | P2 | [양쪽 침범](#ui-probe)에서 서로 다른 필드의 충돌 목록은 비어도 유효 폭 부족 | 통로 제약과 독립 생성 출처, 결합 순서별 대조 |
| X10 | P1 | [위젯 실험](#ui-probe)에서 같은 판정식으로 gap 8→16, 충돌·취소·재적용 | 같은 검토 패널에서 월드 없이 원본 주소와 선택 승인까지 연결 |

P2 확장 조건 중 시간 구간 의견의 재강조, 자동 생성한 작업 환경과 수동 구성의 권한 동등성, 복합 상태 이식 시 예약 효과·잔여 시간, 부하 해제 뒤 예산 자동 복귀는 미검증이다. [절차적 배치의 순서 대조](../../../tests/modeling-corridor.test.ts), [구조 변경 후 복원](../../../tests/composition-structural-restore.test.ts), [스케줄러의 지연 소진](../../../tests/multi-world-execution-scheduler.test.ts)은 개별 판정에만 쓸 수 있다.

<a id="run"></a>

## 6. 재현 환경과 회귀 판정

- 기준은 `main`의 `a3d2543556f7`과 2026-12-29 당시 **기존 미커밋 변경을 포함한 작업 폴더**다. macOS arm64, zsh, Node.js 22.16.0과 24.18.0, Chrome 159.0.8154.113을 썼다. 분석 중 다른 작업이 진행됐다. 단일 커밋만 체크아웃하면 같은 입력을 얻는다는 보장은 없다.
- 대조용 Git 파일 해시의 앞 12자다. `portals/travel.ts`는 `877143b50bd6`, `composition/processor.ts`는 `cedc93147a70`, `packages/editor/src/main.tsx`는 1차 확인 때 `b6f34f8be61e`, 재확인 때 `f00445d6266f`였다. 작업 도중 추가된 `examples/the-anomaly/viewport.ts`는 `d3b51995ccc0`이다. Rapier 검산은 작업 폴더의 기존 개발 의존성을 사용했다.
- [조회와 회귀 명령](review.ko.md#tests)을 저장소 루트에서 실행했다. 발행 색인 `dist/core/api.json` 형식 3, index.hash 앞부분 `b411e8535813`에서 `world snapshot` 가이드 검색 209건, `collision` 검색 0건이었다. 실제 물리 기능은 공개 진입점·예제와 실행으로 확인했다. 발행 색인을 다시 만들지 않았다.
- 아래는 **파일이 겹치지 않는 선택 회귀**다. 같은 시험의 재실행, 별도 진단, A~E, 브라우저 표본, 신규 인수 시나리오는 합산에서 제외했다. 두 환경 모두 취소·건너뜀·TODO는 0건이다.

| 회귀 묶음 | 파일 | Node 22.16.0 | Node 24.18.0 |
| --- | ---: | ---: | ---: |
| [선행 검토의 여섯 명령](review.ko.md#tests) | 41 | 347/347 | 347/347 |
| 화면·권한·물리·재생·전송 | 21 | 156/157 | 157/157 |
| 모델 비교·발행·배치·위젯 | 7 | 27/27 | 27/27 |
| 측정·확정·구조 복원 | 6 | 47/48 | 48/48 |
| **합계** | **75** | **577/579** | **579/579** |

**Node 22에서만 발생한 두 실패를 따로 남긴다.**

1. [MCP 전송 검사](../../../tests/interface-transport.test.ts#L79)에서 읽기 전용 자식 프로세스의 V8 기록에 `run`은 0회, `Live` 생성자 항목은 없었다. 검사는 [0,0]을 기대했고 실제 배열은 [0,undefined]였다. [보조 관측](#coverage)에서 읽기 전용은 도구 9개, 실행 거절 −32602, 쓰기 가능은 18개, 실행 성공과 두 함수 각 1회였다. Node 24의 원래 검사는 각각 [0,0]과 [1,1]로 통과했다. 기록에서 빠진 항목을 0으로 간주하지 않았다.
2. 측정 워커 시험(`tests/measurements-worlds.test.ts` 183행)이 Node 22에서 `ERR_UNKNOWN_FILE_EXTENSION`으로 멈췄다. [워커 진입](../../../packages/engine/src/worlds/node.ts#L11)의 `node-worker.ts` 적재 단계다. Node 24에서 같은 시험이 통과했다. 두 결과로 모든 외부 프로세서의 복원 가능성을 일반화할 수 없다.

### 실행 명령

분석 당시 같은 작업 폴더의 별도 피처도 비교했다. 위에서 인용한 `examples/the-anomaly/`와 아래 마지막 명령의 `tests/measurements-*.test.ts` 세 파일은 Continuous Authoring 배포 범위에서 제외했다. 해당 파일이 없는 환경에서는 마지막 명령에서 `measurements-boundary,measurements-runtime,measurements-worlds,`를 빼고 실행한다.

루트 zsh에서 원하는 Node 버전을 PATH 맨 앞에 두고 자식 프로세스까지 같은 실행 파일을 사용한다. 이 장비의 두 번째 실행에서는 `export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"`를 사용했다. 먼저 [선행 검토](review.ko.md#tests)의 여섯 테스트 명령을 실행하고 아래 세 명령을 이어 실행한다.

```sh
node -v
node --import tsx --test --test-concurrency=2 --test-reporter=tap packages/editor/tests/{modeling-preview,stage,bound-owner,workspace}.test.ts tests/{modeling-network,modeling-lod,multi-world-portals,composition-controller,composition-controller-oracle,motion-mesh-collision,multi-world-execution-scheduler,composition-replay,composition-telemetry,interface-delegation,interface-bound-isolation-crosscheck,interface-connection,interface-plan-editor,interface-live,interface-shared-budget,interface-transport}.test.ts packages/rendering/tests/scene-pack.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/{modeling-p3-comparison,modeling-authoring2-instances,modeling-session,modeling-corridor,modeling-p3-publication,live-runtime/progressive-view}.test.ts packages/editor/tests/widget-project.test.ts
node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/{measurements-boundary,measurements-runtime,measurements-worlds,composition-commit,composition-change-set,composition-structural-restore}.test.ts
```

A~E는 다음 명령으로 원문에서 직접 읽어 실행했다. 추가 CPU·브라우저 계측은 Node 22.16.0에서 진행했다.

```sh
python3 -B <<'PY'
import pathlib, re, subprocess
s = pathlib.Path("docs/features/continuous-authoring/review.ko.md").read_text()
runs = re.findall(r'^[`]{3}sh\n(node --import tsx --input-type=module <<.*?^JS)$', s, re.S | re.M)
assert len(runs) == 5
for name, cmd in zip("ABCDE", runs):
    print(name, flush=True)
    subprocess.run(["zsh", "-c", cmd], check=True)
PY
```

전체 저장소 빌드·타입 검사·전체 회귀, 편집기와 물리 세계의 통합 인수, [04의 장치별 부하·화질·프레임 측정](acceptance.ko.md#measure), 실제 사용자의 생산성과 [The Living Workshop](acceptance.ko.md#workshop) 관람 평가는 수행하지 않았다. 실험에서 관측한 값은 성능 요구사항으로 정하지 않았다.

<a id="repro"></a>

## 7. 추가 실험을 재현하는 입력

각 항목을 펼쳐 저장소 루트에서 독립 실행한다. 소스 파일을 쓰지 않는 일회성 계측이다. 값 주입은 현재 프로세스나 해당 브라우저 페이지에 한정한다. 브라우저 실행은 [저장소의 GPU 잠금](../../../packages/rendering/tools/gpu-guard.ts#L17)을 사용하므로 한 번에 하나씩 실행한다. 다른 작업이 장치를 쓰면 그 작업이 끝난 뒤 재개한다.

<a id="browser-gate"></a>

<details>
<summary>01 · 포털의 실제 WebGL 2 픽셀과 관찰자 이동</summary>

실제 예제의 main.ts를 디스크 출력 없이 묶었다. 브라우저 요청에는 로컬 파일만 돌려준다. 첫 페이지에서 기존 버튼을 누르고 뒤의 두 페이지에서는 반지름을 바꿔 대조한다. 화면 계측의 순번은 원격 패스를 제외한다.

```sh
node --import tsx --input-type=module <<'JS'
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { withGpuLock } from './packages/rendering/tools/gpu-guard.ts'
const dir = 'examples/multi-world-runtime/portals/'
const code = `
import * as T from 'three'
import {gate,walk,spawn} from './travel.ts'
import './main.ts'
if (location.search) gate.radius=Number(location.search.slice(1))
let frame=0
const original=T.Scene.prototype.onAfterRender
T.Scene.prototype.onAfterRender=function(r,s,c){
 original.call(this,r,s,c)
 if (r.getRenderTarget() || ++frame>2) return
 const gl=r.getContext(), w=gl.drawingBufferWidth,h=gl.drawingBufferHeight
 const p=new T.Vector3(1.5,1.23,.4).project(c), x=Math.floor((p.x+1)*w/2),y=Math.floor((1-p.y)*h/2)
 const ray=new T.Raycaster()
 ray.setFromCamera({x:2*(x+.5)/w-1,y:1-2*(y+.5)/h},c)
 const hit=ray.intersectObjects(s.children,true).find(t=>t.object.isMesh&&t.object.visible)
 const rgba=new Uint8Array(4)
 gl.readPixels(x,h-1-y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba)
 const test=walk({...spawn(),x:1.5,z:1},0,2)
 ;(window.records??=[]).push({frame,w,h,x,y,rgba:[...rgba],r:gate.radius,face:hit?.faceIndex,corners:hit?.object.geometry.attributes.position.count,kind:hit?.object.material.type,name:hit?.object.name,keys:Object.keys(hit?.object.userData??{}),world:hit?.point.toArray(),realm:test.realm,z:test.z})
 if (frame===1 && gate.radius===1.2)gate.radius=2.4
}
`
await withGpuLock(async () => {
  const js = (
    await build({
      logLevel: 'error',
      stdin: { contents: code, resolveDir: process.cwd() + '/' + dir },
      format: 'esm',
      bundle: true,
      write: false,
      platform: 'browser',
      target: 'es2022',
    })
  ).outputFiles[0].contents
  const b = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true })
  try {
    for (const state of ['', '?1.2', '?2.4']) {
      const p = await b.newPage({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' })
      p.on('pageerror', (e) => console.error(e.message))
      p.on('console', (e) => {
        if (e.type() === 'error') console.error(e.text().slice(0, 220))
      })
      await p.route('**/*', (r) => {
        const path = new URL(r.request().url()).pathname
        const v = {
          '/': ['text/html', 'index.html'],
          '/portals.js': ['application/javascript'],
          '/portals.css': ['text/css', 'style.css'],
          '/portals.yaml': ['text/plain', 'project.yaml'],
        }[path]
        return v
          ? r.fulfill({ contentType: v[0], body: v[1] ? readFileSync(dir + v[1]) : Buffer.from(js) })
          : r.abort()
      })
      await p.goto('http://127.0.0.1/' + state)
      await p.waitForFunction(() => window.records?.length === 2)
      console.log(state, JSON.stringify(await p.evaluate(() => window.records)))
      if (!state) {
        await p.locator('#pass').click()
        await p.waitForSelector('#view[data-realm="lagoon"]')
        console.log(await p.locator('#lagoon').textContent())
      }
      await p.close()
    }
  } finally {
    await b.close()
  }
})
JS
```

</details>

<a id="physical"></a>

<details>
<summary>02 · 석재 삼각형, 두 점의 운동과 3D 강체</summary>

첫 번째 자식 메시의 정점을 그대로 읽는다. 좌우와 회전을 고정한 상자를 z=3에서 −3 m/s로 밀고 첫 접촉과 후면 통과를 읽는다. 아래 pass의 0은 통과 스텝이 없다는 뜻이다.

```sh
node --import tsx --input-type=module <<'JS'
import { gate, walk, spawn } from './examples/multi-world-runtime/portals/travel.ts'
import { arch } from './examples/multi-world-runtime/portals/gate.ts'
import { WebGLRenderTarget, Raycaster, Vector3 } from 'three'
import { geometry } from 'everlight-engine/geometry'
import { dynamics } from '@everlight/dynamics'
import R from '@dimforge/rapier3d-compat'
await R.init()
const t = new WebGLRenderTarget(1, 1),
  original = gate.radius
const make = (r) => {
  gate.radius = r
  return arch(false, t).children[0]
}
const ray = (s) =>
  new Raycaster(new Vector3(1.5, 1, 1), new Vector3(0, 0, -1)).intersectObject(s)[0]?.faceIndex
const go = () => walk({ ...spawn(), x: 1.5, z: 1 }, 0, 2)
const geom = (s, revision = 1) => {
  const a = s.geometry.attributes.position
  return geometry.create({
    key: 'jamb',
    revision,
    positions: Array.from({ length: a.count }, (_, i) => [a.getX(i), a.getY(i), a.getZ(i)]),
    corners: Array.from({ length: a.count }, (_, i) => i),
  })
}
try {
  const left = make(1.2)
  console.log(R.version(), ray(left), go(), left.userData)
  const right = make(2.4)
  console.log(ray(left), ray(right), go())
  const narrow = geom(left),
    wide = geom(right)
  for (const [from, to, z] of [
    [narrow, , 1],
    [wide, , 1],
    [narrow, , 0],
    [wide, narrow, 0],
    [wide, narrow, 2],
    [geom(right, 2), narrow, 0],
  ]) {
    const ps = [-1.5, 1.5].map((x) => ({
      position: [x, 1, z],
      velocity: [0, 0, z === 1 ? -2 : 0],
      inverseMass: 1,
    }))
    try {
      const out = dynamics.step(
        ps,
        ps.map(() => dynamics.force([0, 0, 0])),
        [{ i: 0, j: 1, rest: 3, compliance: 0 }],
        1,
        1,
        4,
        {
          rules: [],
          budget: 2048,
          mesh: { space: from.space, thickness: 0.01, colliders: [{ key: 'jamb', from, to }] },
        },
      )
      console.log(
        from.faceKeys.length,
        out.meshHits.length,
        Math.min(...out.meshHits.map((h) => h.time)),
        out.points.map((p) => p.position),
      )
    } catch (e) {
      console.log(e.message)
    }
  }
  for (const stone of [left, right]) {
    const a = stone.geometry.attributes.position
    const w = new R.World({ x: 0, y: -9.81, z: 0 })
    w.timestep = 1 / 60
    const wall = w.createCollider(
      R.ColliderDesc.trimesh(
        a.array,
        Uint32Array.from({ length: a.count }, (_, i) => i),
      ),
    )
    w.createCollider(R.ColliderDesc.cuboid(6, 0.1, 6).setTranslation(0, -0.1, 0).setFriction(0))
    const b = w.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(0, 1, 3)
        .lockRotations()
        .enabledTranslations(false, true, true)
        .setLinvel(0, 0, -3)
        .setCcdEnabled(true),
    )
    const cart = w.createCollider(R.ColliderDesc.cuboid(1.5, 1, 0.5).setFriction(0), b)
    const occupied = [0, 2].map((z) =>
      wall.intersectsShape(cart.shape, { x: 0, y: 1, z }, b.rotation()),
    )
    let first = 0,
      min = 0,
      pass = 0
    for (let i = 1; i <= 120; i++) {
      w.step()
      w.contactPair(wall, cart, (m) => {
        if (m.numSolverContacts()) first ||= i
        for (let j = 0; j < m.numContacts(); j++) min = Math.min(min, m.contactDist(j))
      })
      if (b.translation().z + 0.5 < -0.51) pass ||= i
    }
    console.log({ occupied, first, min, pass, end: b.translation() })
    w.free()
  }
} finally {
  gate.radius = original
  t.dispose()
}
JS
```

</details>

<a id="pick-probe"></a>

<details>
<summary>03 · 서로 다른 소유자의 같은 표시 번호와 같은 깊이</summary>

첫 출력은 starboard / port / model.staleDisplay, 다음 두 출력은 port / starboard다.

```sh
node --import tsx --input-type=module <<'JS'
import { armorSource } from './examples/procedural-modeling/armor.ts'
import { projectModelPreview } from './packages/editor/src/host/model-preview.ts'
import {
  materializeModel,
  openModelDocument,
  openModelSource,
  pickModelFace,
} from 'everlight-engine/modeling'
const A = armorSource('query'),
  B = structuredClone(A)
B.outputs.reverse()
const open = async (src, generation) => {
  const d = openModelDocument(src, { scope: { id: 'armor', generation } }).value
  const f = (
    await d.present({
      view: 'inspect',
      device: 0,
      async submit(m) {
        return {
          value: materializeModel(m.parts, m.plan.revision).value,
          confirmed: Promise.resolve(2),
          release() {},
        }
      },
    })
  ).value
  return [d, f]
}
const [a, f] = await open(A, 1),
  [b] = await open(B, 1),
  [c] = await open(B, 2)
const snap = a.retain().value
const hit = projectModelPreview(snap.value.artifact, -0.44, 0.6).hit(784, 334)
console.log(
  f,
  hit,
  [a, b, c].map((d) => {
    const r = d.pick(f, hit)
    return r.ok ? r.value.part : r.error.code
  }),
)
snap.release()
for (const d of [a, b, c]) d.dispose()
const src = armorSource('query')
src.program.compose[2].options.position = [-6, 0, 0]
const art = materializeModel(openModelSource(src).value.parts, 0).value
for (const instances of [art.instances, [...art.instances].reverse()]) {
  const h = projectModelPreview({ ...art, instances }, 0, 0, 200, 200).hit(100, 100)
  console.log(h, pickModelFace(art, h).value)
}
JS
```

</details>

<a id="boreal-probe"></a>

<details>
<summary>04 · Boreal의 부분 생성과 공개 직전 거절</summary>

세 번째 검사 시점은 이 버전의 Runtime.load 호출 순서에 따른 관측값이다. 점유 검사 자체를 구현한 실험이 아니다.

```sh
node --import tsx --input-type=module <<'JS'
import raw from './examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { defineWorld } from './packages/engine/src/world.ts'
import { beginField, planWorld } from './packages/editor/src/model/edit.ts'
import { geometryKeys, changedParts, generateParts, compile } from './packages/engine/src/compile.ts'
import { StageGroup } from './packages/editor/src/host/stage.ts'
import { Runtime } from './packages/engine/src/runtime.ts'
import { ref } from 'everlight-engine/composition'
const base = { id: 'world', revision: 0, world: defineWorld(raw) }
const ag = (d, value) => planWorld(d, [{ ...beginField(d, 'east-guard', 'width'), value }]).value
const a = ag(base, 2.4),
  b = ag(a, 4.8)
const changes = changedParts(geometryKeys(b.world), geometryKeys(a.world))
const [u, v] = [a, b].map(({ world }) => generateParts({ world, changes }).sections)
console.log(changes, a.revision, b.revision, u.length, v.length)
for (const id of ['east-guard', 'west-guard'])
  console.log(
    id,
    u.filter((s) => s.generator === id).length,
    u.filter((s, i) => s.generator === id && JSON.stringify(s) !== JSON.stringify(v[i])).length,
  )
for (const [name, next] of [['A0'], ['A', b], ['B', b]]) {
  const g = new StageGroup(),
    r = new Runtime(g, async (w) => compile(w))
  try {
    await r.load(a.world)
    r.clock.play()
    r.trySend('sunbreak')
    r.clock.advance(1)
    r.draw()
    const sample = () => [
      r.clock.playing,
      r.clock.time,
      r.displayed.generation,
      r.recording().length,
      r.read(ref('Corona', 'opening')),
      Math.hypot(...g.sections.find((s) => s.id === 'east-guard/0/0').x),
    ]
    console.log(name, sample())
    if (next) console.log(await r.load(next.world, true), sample())
    if (name === 'A') {
      let n = 0
      console.log(await r.load(a.world, true, () => ++n < 3), n, sample())
    }
    r.clock.advance(0.5)
    r.draw()
    console.log(name, sample())
  } finally {
    await r.dispose()
  }
}
JS
```

</details>

<a id="live-browser"></a>

<details>
<summary>05 · 실제 Live 편집기의 두 장치 경로</summary>

로컬 Live 호스트와 기존 Vite 설정을 사용한다. 출력용 임시 폴더와 빈 루프백 포트가 필요하다. 각 API의 result.json에서 마지막 released 기록과 오류 목록을 확인한다.

```sh
(
out=$(mktemp -d) || exit 1
printf "%s\n" "$out"
for api in webgl2 webgpu; do
  DIR="$out/$api" API="$api" LIVE_TEST_PORT=24791 node --import tsx --input-type=module <<'JS'
import { withWorkspace } from './tests/live-runtime/model-browser.mjs'
import { talusBars } from './examples/procedural-modeling/pickup/authoring.ts'
import assert from 'node:assert/strict'
const test = async ({ page, client, targets, source, read, apply, shown }) => {
  const field = (n) => page.locator('[data-field="' + n + '"]')
  const game = targets.find((t) => t.id === 'arena')
  const state = () => client.call('live.observe', { target: game })
  const start = await shown(0)
  const { writer, nextSequence } = await state()
  const hit = await client.call('live.execute', {
    target: game,
    operation: { kind: 'event', id: 'hit', value: 10 },
    changeId: { writer, sequence: nextSequence },
  })
  const arena = await state()
  console.log(
    'start',
    start,
    'hit',
    hit.status,
    arena.hits,
    'targets',
    targets.map((t) => t.id),
  )
  await apply({ source: talusBars(await source()) })
  const stale = await apply({ baseRevision: 0, values: { bedLength: 1780 } }, 'rejected')
  await apply({ values: { bedLength: 1780 } })
  const mid = await shown(2)
  await field('bedDepth').fill('515')
  await field('bedDepth').press('Enter')
  const end = await shown(3)
  const { observed, views } = await read()
  const bars = observed.bars
  await page.locator('[aria-label="모델 구성"]').selectOption(bars[0].id)
  const text = await page.locator('[data-live-owner="talus"]').innerText()
  console.log(
    'end',
    JSON.stringify({
      stale: stale.error?.code,
      mid,
      end,
      bars,
      views,
      body: text.slice(-450),
      same: JSON.stringify(arena) === JSON.stringify(await state()),
    }),
  )
  assert.match(text, /bars\.json/)
  assert.deepEqual([end.bed, end.depth], ['1780', '515'])
  assert.deepEqual(arena, await state())
}
await withWorkspace('editor-game', process.env.API, test, { dir: process.env.DIR })
JS
  if [ "$?" -ne 0 ]; then exit 1; fi
done
)
```

</details>

<a id="timeline"></a>

<details>
<summary>06 · 같은 입력 600스텝과 선택 적용</summary>

A0와 A를 별도로 시작하고 120에서 A 저장본으로 B를 복원한다. 각 행은 체력, 열쇠, 동관 폭, 서관 폭, 누적 통과 횟수 순서다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {
  add,
  atLeast,
  compileGame,
  component,
  derive,
  entity,
  event,
  functions,
  game,
  guard,
  increment,
  invoke,
  lambda,
  partial,
  payload,
  ref,
  when,
} from 'everlight-engine/composition'
import { bindLiveGame } from 'everlight-engine/live'

const opening = lambda(['width', 'offset'], ({ width, offset }) => add(width, offset))
const plan = compileGame(
  game(
    functions({ east: partial(opening, 2400), west: partial(opening, 2400) }),
    entity(
      'Hall',
      component('hp', 100),
      component('keys', 0),
      component('passed', 0),
      derive('eastWidth', invoke('east', 0)),
      derive('westWidth', invoke('west', 0)),
      when(event('hit'), increment('hp', -10)),
      when(event('takeKey'), increment('keys', 1)),
      when(event('push'), guard(atLeast(ref('eastWidth'), payload()), increment('passed', 1))),
    ),
  ),
)
const policy = {
  functions: ['east', 'west'],
  states: {},
  events: { hit: { min: 1, max: 1 }, takeKey: { min: 1, max: 1 }, push: { min: 1, max: 6000 } },
  observe: (s) => ({
    row: ['hp', 'keys', 'eastWidth', 'westWidth', 'passed'].map((k) => s.read(ref('Hall', k))),
  }),
}
const a = bindLiveGame('A', plan.create({ seed: 7 }), policy)
const a0 = bindLiveGame('A0', plan.create({ seed: 7 }), policy)
let b
const send = (owner, id, value = 1) => owner.execute({ operation: { kind: 'event', id, value } })
const path = (name) => '/functions/' + name + '/bound/width'
const replace = (name, value) => ({ op: 'replace', path: path(name), value })
const actions = []
try {
  for (let i = 1; i <= 600; i++) {
    const tick = Math.round((i * 1e6) / 60)
    for (const owner of b ? [a0, a, b] : [a0, a]) {
      owner.execute({ operation: { kind: 'advance', tick } })
      if (i === 180) send(owner, 'hit')
      if (i === 240) send(owner, 'takeKey')
    }
    if (i === 120) b = bindLiveGame('B', plan.restore(a.checkpoint()), policy)
    if (i === 150) b.apply({ baseRevision: 0, patch: [replace('east', 4800), replace('west', 4000)] })
    if (i === 360)
      a.apply({
        baseRevision: 0,
        patch: [
          { op: 'test', path: path('east'), value: 2400 },
          replace('east', b.query({ source: { path: path('east') } }).value),
        ],
      })
    if (i === 420) a.apply({ baseRevision: 1, history: 'undo' })
    if (i === 480) a.apply({ baseRevision: 2, history: 'redo' })
    if ([300, 390, 450, 510].includes(i)) {
      for (const o of [a0, a, b]) send(o, 'push', 3000)
      actions.push([i, ...[a0, a, b].map((o) => o.observe().row)])
    }
    if (i < 360) assert.deepEqual(a.observe(), a0.observe())
    for (const o of [a0, a, ...(b ? [b] : [])]) {
      assert.deepEqual(o.observe().row.slice(0, 2), a0.observe().row.slice(0, 2))
      assert.equal(o.observe().tick, tick)
    }
    assert.equal(a.observe().row[3], 2400)
  }
  console.log(JSON.stringify({ actions, last: [a0, a, b].map((o) => o.observe()) }))
} finally {
  b?.close()
  a.close()
  a0.close()
}
JS
```

</details>

<a id="batch"></a>

<details>
<summary>07 · 두 위젯의 부분 확정과 영수증 재전송</summary>

진행 순서를 가정하지 않고 두 응답이 도착한 뒤 양쪽 원본을 읽는다. 첫 번째 배치와 같은 본문을 다시 보낸 다음 right에만 새 번호를 보낸다.

```sh
node --import tsx --input-type=module <<'JS'
import { openSession } from 'everlight-engine/live'
import { createLiveUI } from './packages/editor/src/live/documents.ts'
import { ui } from 'everlight-engine/ui'
const s = openSession({ session: 'pair' })
let staged = 0,
  discarded = 0,
  published = 0,
  fail = true
const A = createLiveUI('left')
const B = createLiveUI('right', undefined, {
  stage() {
    staged++
    return {
      discard() {
        discarded++
      },
      commit() {
        published++
      },
    }
  },
  output() {
    if (fail) throw Error('fixture refusal')
    return {
      discard() {},
      commit() {
        throw Error('device')
      },
    }
  },
})
const targets = [s.register(A), s.register(B)]
s.grant('editor', { writer: 'local', permissions: ['read', 'edit'] })
const message = (i, n) => ({
  id: i + 1,
  jsonrpc: '2.0',
  method: 'live.apply',
  params: {
    target: targets[i],
    baseRevision: 0,
    changeId: { writer: 'local', sequence: n },
    proposal: {
      scope: 'definition',
      path: ['body', 'children', 'comparison', 'inputs', 'b'],
      before: ui.input('current'),
      after: ui.input('selected'),
    },
  },
})
const row = () => [A, B].map((o) => [o.observe().revision, o.observe().meters[2]])
try {
  console.log('before', row())
  const batch = [message(0, 1), message(1, 1)]
  for (const list of [batch, batch, [message(1, 2)]]) {
    const results = await s.dispatch(JSON.stringify(list), 'editor')
    console.log(JSON.stringify({ results, row: row(), staged, discarded, published }))
    fail = false
  }
} finally {
  s.close()
}
JS
```

</details>

<a id="resource-probe"></a>

<details>
<summary>08 · 가변값 공유, 1,000회 대여, 기록 장치와 실행 예산</summary>

호스트 객체의 동일성, 렌더 장치에 보낸 명령 수, 스텝 수를 각각 다른 지표로 읽는다.

```sh
node --import tsx --input-type=module <<'JS'
import { compileWorlds } from 'everlight-engine/worlds'
import { game, entity, component } from 'everlight-engine/composition'
import { setup, world, run } from './packages/rendering/tests/host-kit.ts'
const hero = game(entity('Hero', component('hp', 100)))
const p = compileWorlds({
  version: 1,
  definitions: [{ id: 'room', assets: ['door', 'door_v2'], game: hero }],
})
let loads = 0,
  releases = 0,
  disposes = 0
const x = p.create({
  async load(id) {
    loads++
    return {
      value: new Uint32Array([id === 'door' ? 2400 : 4800]),
      release() {
        releases++
      },
    }
  },
})
const a = x.instantiate('room', 'A', 7)
x.start(a)
const base = x.snapshot(a),
  vals = {}
const open = (w, id, key = 'door') =>
  x.openView(w, { id, camera: 'eye', target: 'display', assets: [key] }, (m) => {
    vals[id] = m.get(key)
    return {
      draw() {},
      dispose() {
        disposes++
      },
    }
  })
const log = () => {
  const { views, resources, references } = x.stats()
  console.log({ views, resources, references, loads, releases, disposes })
}
const va = await open(a, 'front')
log()
for (let i = 0; i < 1000; i++) {
  const b = x.restore(base, 'B'),
    vb = await open(b, 'edit')
  if (i === 0) {
    log()
    vals.edit[0] = 4800
    console.log('alias', vals.front === vals.edit, vals.front[0])
    vals.edit[0] = 2400
  }
  const vp = await open(b, 'preview', 'door_v2')
  if (i === 0) {
    log()
    console.log('independent', vals.front === vals.preview, vals.front[0], vals.preview[0])
  }
  x.render(vp)
  if (i % 2 === 0) x.closeView(vp)
  else x.closeView(vb)
  x.dispose(b)
  x.render(va)
}
log()
x.dispose(a)
log()
x.close()
const { view, renderer, all, device } = setup(),
  s = world('A')
for (const [id, key] of [
  ['front', 'A'],
  ['side', 'A'],
  ['edit', 'B'],
]) {
  const v = await view({ id, world: { ...s, id: key } })
  run(v)
  console.log(
    id,
    all('createPipeline').length,
    all('createBuffer').length,
    all('writeBuffer').length,
    all('writeBuffer').filter((x) => x.buffer.includes('scene.vertices')).length,
    device.live.length,
  )
}
renderer.dispose()
console.log(device.live.length)
for (const ids of [['A'], ['A', 'B', 'C', 'D']]) {
  const p = compileWorlds({
    version: 1,
    definitions: ['play', 'preview'].map((id, i) => ({
      id,
      game: hero,
      clock: { hz: 60 },
      execution: { priority: i ? 0 : 5 },
    })),
  })
  const rt = p.create(),
    hs = ids.map((id, i) => rt.instantiate(i ? 'preview' : 'play', id, 7))
  hs.forEach((h) => rt.start(h))
  const stats = () => hs.map((h) => rt.inspect(h).steps)
  console.log(
    ids,
    [1, 0, 0, 0].map((t) => {
      rt.advance(t, 'virtual', { maxSteps: 1 })
      return stats()
    }),
  )
  rt.advance(0)
  console.log(stats())
  rt.close()
}
JS
```

</details>

<a id="diff-probe"></a>

<details>
<summary>09 · 동일 형식의 129개 선언 변경</summary>

질의 입력의 기본 배열 129개 항목을 0에서 1로 바꾼다. 마지막 인덱스가 127과 128로 달라진다.

```sh
node --import tsx --input-type=module <<'JS'
import { runtime } from 'everlight-engine'
import { project } from './tests/multi-world-declaration-fixture.ts'
const p = (n) => ({
  ...project,
  contexts: { version: 1, inputs: [{ id: 'layout', type: 'json', default: Array(129).fill(n) }] },
})
for (const limit of [undefined, 129]) {
  const d = runtime.diff(p(0), p(1), limit)
  console.log(d.changes.length, d.truncated, d.changes.at(-1))
}
JS
```

</details>

<a id="ui-probe"></a>

<details>
<summary>10 · 화면 없이 위젯 여백과 통로의 제약을 비교</summary>

D의 같은 식을 [위젯 문서](../../../packages/editor/src/panels/widget-document.ts)에 적용한다. gap이 8→16인 동안 12를 제안하면 충돌한다. 이전 판으로 쓰면 ui.conflict, Undo는 r2의 8, Redo는 r3의 16이다. 마지막 두 행은 폭 4800 mm에서 좌우 각 1000 mm 침범을 따로 제안한 경우다. 각각 3800 mm, 결합하면 2800 mm다. 필드 충돌은 0건이어도 3000 mm 운반대는 통과하지 못한다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { collection, compare, compile, execute, field, inputs, logic } from 'everlight-engine/operation'

const schemas = {
  rows: z.array(
    z.strictObject({
      key: z.string(),
      base: z.int(),
      source: z.int(),
      target: z.int(),
    }),
  ),
}
const { rows } = inputs(schemas)
const same = (x, y) => compare.equals(field(x), field(y))
const changed = logic.not(same('source', 'base'))
const needed = collection.filter(rows, logic.and(changed, logic.not(same('source', 'target'))))
const conflicts = collection.filter(needed, logic.not(same('target', 'base')))
const keys = collection.map(conflicts, field('key'))
const plan = compile(keys, { inputs: schemas })
assert.ok(plan.ok)
const check = (data) => {
  const result = execute(plan.value, { inputs: { rows: data } })
  assert.ok(result.ok)
  assert.deepEqual(
    result.value,
    data
      .filter((r) => r.source !== r.base && r.target !== r.base && r.source !== r.target)
      .map((r) => r.key),
  )
  return result.value
}
import { ui } from 'everlight-engine/ui'
import { widgetDocument } from './packages/editor/src/project.ts'
const source = ui.define({
  kind: 'widget',
  id: 'status',
  version: 1,
  body: ui.group('body', [ui.text('one', 'A'), ui.text('two', 'B')], {
    layout: ui.distribute('block', 8),
  }),
})
const doc = widgetDocument(source, { lock: { catalog: {}, releases: {} }, allowed: () => true })
const path = ['body', 'layout', 'gap']
const row = () => [doc.read().revision, doc.read().source.body.layout.gap]
const edit = {
  commandId: 'gap1',
  document: 'status',
  baseRevision: 0,
  scope: 'definition',
  path,
  before: 8,
  after: 16,
}
console.log(row(), check([{ key: 'gap', base: 8, source: 16, target: 8 }]))
const r = doc.apply(edit)
console.log(r.ok, r.error, row(), check([{ key: 'gap', base: 8, source: 12, target: row()[1] }]))
if (r.ok)
  console.log(
    doc.apply({ ...edit, commandId: 'other', after: 12 }).error?.code,
    doc.undo('undo').ok,
    row(),
    doc.redo('redo').ok,
    row(),
  )
console.log(
  check([
    { key: 'left', base: 0, source: 1000, target: 0 },
    { key: 'right', base: 0, source: 0, target: 1000 },
  ]),
)
JS
```

</details>

<a id="coverage"></a>

<details>
<summary>11 · MCP 자식 프로세스의 원시 커버리지 대조</summary>

원래 테스트의 실패를 유지하고 두 권한의 V8 함수 이름과 횟수를 별도로 확인한다. 현행 로컬 CLI·코어 산출물을 사용한다.

```sh
node --import tsx --input-type=module <<'JS'
import { openExample } from './examples/interface-intent/live.ts'
import { openTools } from './examples/interface-intent/transport.ts'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const project = JSON.parse(readFileSync('examples/multi-world-runtime/room.runtime.json', 'utf8'))
const game = openExample({ loseReply: true })
const ref = game.delegate()
try {
  for (const ro of [true, false]) {
    const dir = mkdtempSync(join(tmpdir(), 'el01-'))
    const client = game.connect('Ada', !ro),
      tools = openTools(client.dispatch, ro, client.onReset)
    try {
      process.env.NODE_V8_COVERAGE = dir
      const names = tools.list()
      delete process.env.NODE_V8_COVERAGE
      console.log(ro, (await names).length)
      for (const [name, args] of [
        ['get_interface', { id: 'counter' }],
        ['get_interface_request', { ref }],
        ['get_interface_event', { id: 'scout' }],
      ])
        await tools.call('everlight.' + name, args)
      const reply = await tools.call('everlight.run', { project })
      if (ro) {
        await tools.call('everlight.run_interface', {
          id: 'scout',
          action: 'potion',
          value: 1,
          inputId: 'in-1',
          basis: 'b1',
        })
        await tools.call('everlight.confirm_interface_request', { ref })
      }
      client.authenticate('Bo')
      await tools.close()
      const file = readdirSync(dir).find((x) => x.startsWith('coverage-'))
      const state = JSON.parse(readFileSync(join(dir, file), 'utf8')).result.find((x) =>
        x.url.endsWith('/dist/core/declaration/state.js'),
      )
      const body = readFileSync(new URL(state.url), 'utf8')
      console.log(
        reply.error?.code ?? reply.result.structuredContent.ok,
        state.functions.map((f) => [
          f.functionName,
          f.ranges[0].count,
          body.slice(f.ranges[0].startOffset, f.ranges[0].startOffset + 23),
        ]),
      )
    } finally {
      await tools.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
} finally {
  game.close()
}
JS
```

</details>

<a id="next"></a>

## 8. 02 Max에 넘길 판단 순서

**먼저 결정할 것은 원본이 어느 변경까지 책임지고 한 번에 공개할 수 있는가이다.** 그 범위를 알아야 같은 권한으로 누구에게 무엇을 검토시키고 어떤 결과를 보여 줄지 정할 수 있다. 아래는 후속 설계 쟁점이다. 확정한 API나 구현 계획은 없다.

| 우선순위 | 판단할 내용 | 결정을 뒤집거나 확정할 근거 |
| --- | --- | --- |
| 1 | **형상·충돌·점유의 책임자**. 한 선언에서 양쪽을 파생하는 경우와 독립 소유자 조합을 나눠 검토한다. | 포털의 화면·보행 불일치와 X06. 두 번째 준비가 실패하거나 검토 뒤 점유가 바뀌면 첫 쓰기도 공개되지 않아야 한다. 비운 뒤 같은 조건을 다시 확인할 수 있어야 한다. |
| 2 | **관측한 대상의 동일성**. 호스트·표시 판·생성 사건·원본 호출의 유효 범위와 모호성 처리 기준을 정한다. | 세대와 draw 번호가 같은데 다른 부품을 선택한 반례. 동률·삭제·분할·재생성에서 편집 권한이 이동하지 않는지 검증한다. |
| 3 | **분기 실행 허용 범위**. 선언만 연 경우, 예측, 대화형 실행의 상태·상속·포트 권한과 비용을 구분한다. | ja→ko, GAS 저장 거절, 실행 사본의 구독자 호출, 가변 배열 누출. 시작 전 지원 판정과 종료 후 잔류량을 함께 본다. |
| 4 | **선택과 재승인**. 공통 선언을 사용하는 한 배치의 편집, 필수 파생 결과, 독립 선언과 허용한 읽기 집합을 구분한다. | 양쪽 침범과 X04, X05. 단순 틱 전진과 실제 입력 변경을 구별하고, 일부만 채택할 때는 그 조합을 재검사한다. |
| 5 | **무엇을 완료로 관측할지**. 문서 확정, 실행 적용, 장치 표시, 실제 통과, 사용자의 해결 판정을 분리한다. | failedViews가 있는 성공 영수증, 소유자별 순번, 지연된 전경 스텝. 미수신·근거 만료와 실제 거절을 구별한다. |

[헌법 제14·15장](../../../rules/constitution/README.md)에 비추면 기존 Operation으로 스칼라 충돌을 재사용했고, 입력 검증과 공개 취소도 각 소유자 안에서 재현했다. **다음 설계의 출발점은 검토한 한 변경을 현재의 동일 대상에만 적용하고 실패 시 아무것도 바뀌지 않았음을 관측할 수 있는 최소 범위**다. 입구 사례와 UI 여백 사례에서 공통으로 필요한 의미와 물리 영역에만 필요한 점유 조건을 구분해야 한다. [02 통합 설계](prompt.ko.md#design)는 시작하지 않았다.
