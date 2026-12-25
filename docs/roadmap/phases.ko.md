# Everlight Engine 단계별 장기 목표

[장기 로드맵과 기능 목록](README.md) · [엔진 필수와 플러그인 확장](domains.ko.md) · [패스 트레이서 개발 계획](./reference.ko.md)

2026-12-19 작업 트리 기준이다. **구현**은 핵심 동작을 실제로 사용하고 검사할 수 있는 상태, **부분**은 특정 장면·자료형·하위 기능에 한정된 상태다. **미확인**은 목표에 해당하는 실행 경로를 찾지 못한 경우다. 예제나 유사한 도구만 있는 경우도 여기에 포함한다.

[검증 기록](README.md#검증-기록)에는 이번에 직접 실행한 명령과 실패한 검사를 구분해 적었다. 각 표 아래의 **검증 예시**는 장기 목표를 평가하기 위한 제안이다.

## 오류 처리를 단계별로 검증하는 방법

2026-12-20에 [오류 처리](language.ko.md#오류-처리)를 엔진 필수 합성 연산으로 정했다. 아래 기준은 기존 42개 목표에 적용하며 2026-12-19의 구현 판정과 구분한다. 먼저 [상태 변경과 알림의 불일치](../guides/architecture/error-model.ko.md#첫-구현-과제)를 재현하고 Phase 0과 1에서 처리 규칙을 확립한다.

| 단계 | 검증할 내용 |
| --- | --- |
| 0 · 선언 | 같은 오류를 TypeScript와 JSON으로 합성하고 직렬화 후에도 코드, 원인과 선언 경로를 보존한다. 복구 규칙에 없는 실패는 상위로 전달한다. |
| 1 · 실행 | 중간 단계에서 실패를 일으켜 일반 순차 실행과 원자적 실행의 상태, 구독 알림, 외부 출력을 비교한다. 같은 입력을 재생해 다음 단계까지 대조한다. |
| 2–3 · 화면과 게임 | 같은 행동 거부를 UI와 AI가 각각 처리한다. 화면 없는 실행과 게임 상태가 같고 취소 시 자원이 한 번만 해제되어야 한다. |
| 4 · 네트워크 | 연결 끊김, 응답 유실과 취소를 재현한다. 재시도 한도를 지키고 같은 요청으로 아이템을 중복 지급하지 않는다. |
| 5 · 확장 | 플러그인 오류를 공통 스키마로 검사한다. Studio와 CLI에서 원본 선언과 원인까지 추적한다. |

## 네트워크를 단계별로 검증하는 방법

2026-12-20 설계에서는 [네트워크 24개 후보](state.ko.md#networking)를 엔진이 필수로 제공한다. Phase 4의 통합 검증에 앞서 다음 조건을 기존 목표에 반영한다. 이 계획은 42개 목표의 구현 판정에 포함하지 않았다.

| 단계 | 검증할 내용 |
| --- | --- |
| 0 · 선언 | 엔티티 식별자, 쓰기 권한과 복제 범위를 스키마로 표현하고 충돌하는 정책을 검출한다. |
| 1 · 실행 | 같은 시드와 입력으로 두 인스턴스를 실행한다. 같은 틱의 상태를 비교하고 차이가 생긴 첫 변경을 추적한다. |
| 2–3 · 독립성 | 화면 없는 서버와 클라이언트 사이에서 위치를 복제한다. 게임플레이 플러그인을 뺀 경우에도 동작해야 한다. |
| 4 · 통합 | 지연·손실·재접속 조건에서 상태 보정과 권한 위반 거부를 검사한다. 오프라인 경로에는 전송 작업이 없어야 한다. |
| 5 · 확장 | 플러그인이 추가한 상태에도 같은 권한과 복제 검증을 적용하고, 필요한 선언이 빠지면 원본 경로를 보고한다. |

## Phase 0 · Game Algebra

게임을 표현할 기본 타입과 합성 법칙을 정한다.

[기반 타입과 게임 언어](language.ko.md) · [컴파일러](execution.ko.md#compiler)

| 목표 | 상태 | 현재 동작과 근거 | 검증 범위와 남은 일 |
| --- | --- | --- | --- |
| 공통 Node 및 IR 규격 | 부분 | [게임 IR](../../packages/engine/src/composition/schema.ts)과 [월드 조합](../../packages/engine/src/composition/world.ts)이 버전이 있는 데이터로 연결된다. | 렌더 패스와 오디오까지 같은 IR로 기술하지는 못한다. |
| 타입과 스키마 시스템 | 구현 | [스키마](../../packages/engine/src/composition/schema.ts)가 TypeScript 타입과 JSON Schema의 원본이다. 초·확률·범위를 구분한다. | [패키지 소비 테스트](../../tests/consumer.mjs)에서 타입 오류와 게임·월드·리플레이 스키마 일치를 검사한다. |
| Primitive 등록 규격 | 부분 | [defineFeature](../../packages/engine/src/composition/dsl.ts)와 [library](../../packages/engine/src/composition/library.ts)로 호스트가 기능과 옵션 스키마를 등록한다. | 등록 함수는 기존 노드로 확장된다. 새 기본 연산의 실행 의미를 등록하는 인터페이스는 없다. |
| Combinator 및 합성 법칙 | 구현 | [compose, empty, override](../../packages/engine/src/composition/dsl.ts)로 순서를 유지하며 재합성한다. | [결합 법칙·항등원·중복과 교체](../../tests/composition.test.ts)를 검사한다. |
| Expression · Predicate · Effect | 구현 | [식과 조건](../../packages/engine/src/composition/dsl.ts)을 계산하고 set·increment·boost·emit을 [실행 명령](../../packages/engine/src/composition/plan.ts)으로 변환한다. | 수치 상태 중심이다. [관계·범위·조건 진입](../../tests/composition-replay.test.ts)을 검사한다. |
| 이벤트 · 시간 · 반응형 모델 | 구현 | [실행기](../../packages/engine/src/composition/simulation.ts)가 이벤트·타이머·파생 값·구독을 처리한다. | [순차·병행·대기](../../tests/composition-sequence.test.ts)와 같은 시각의 처리 순서를 검사한다. 병행은 시간 흐름의 합성이다. |
| 직렬화 및 의미 검증 | 구현 | [compileGame](../../packages/engine/src/composition/simulation.ts)이 직렬화 가능성을 확인하고 [참조와 순환](../../packages/engine/src/composition/plan.ts)을 검사한다. | [왕복 검사](../../examples/studio/tests/composition-world.test.ts)와 [잘못된 참조 거부](../../tests/composition.test.ts)를 검증한다. |

**검증 예시** — 체력, 방어막, 방어구를 같은 순서로 합성할 때 어느 두 항목을 먼저 묶어도 결과가 같아야 한다. 중복 정의는 명시적 교체와 구분하고, 직렬화 후 복원한 선언에도 같은 검증을 적용한다. [현재 합성 테스트](../../tests/composition.test.ts)를 출발점으로 삼는다.

## Phase 1 · Core Runtime

선언을 분석해 실행 계획을 만들고 월드 상태를 갱신한다.

[컴파일러와 월드 실행](execution.ko.md) · [테스트와 관측](authoring.ko.md#testing--observability)

| 목표 | 상태 | 현재 동작과 근거 | 검증 범위와 남은 일 |
| --- | --- | --- | --- |
| 기본 컴파일러 | 구현 | [linkGame](../../packages/engine/src/composition/plan.ts)이 참조를 슬롯으로 바꾸고 질의 대상과 의존 순서를 정한다. | [불변 계획](../../tests/composition.test.ts)에서 독립 실행 인스턴스를 만든다. |
| ECS 및 SoA 저장소 | 부분 | [컴포넌트별 열 배치](../../packages/engine/src/composition/plan.ts)와 [Float64Array 저장소](../../packages/engine/src/composition/simulation.ts)로 수치 데이터를 처리한다. | 엔티티 구성은 컴파일 때 고정된다. 실행 중 추가·삭제와 아키타입 이동은 미확인이다. |
| 시스템 스케줄러 | 부분 | [예약 큐](../../packages/engine/src/composition/schedule.ts)는 시각과 순번으로, [반응 그래프](../../packages/engine/src/composition/graph.ts)는 의존 순서로 실행한다. | [월드 생성 워커](../../src/host/worker.ts)는 별도 경로다. 게임 시스템을 여러 코어에 분배하는 스케줄러는 미확인이다. |
| 이벤트 버퍼 | 부분 | [시뮬레이션](../../packages/engine/src/composition/simulation.ts)이 예약 입력과 쓰기·출력 대기열을 처리한다. | 입력은 이름과 수치 중심이다. emit은 호스트에 전달하며 자동으로 입력에 재삽입하지 않는다. 범용 타입별 배치 버퍼는 미확인이다. |
| 상태 변경 및 반응형 실행 | 구현 | [변경 전파](../../packages/engine/src/composition/simulation.ts)가 영향받는 계산을 갱신하고 안정화된 최종값을 구독자에게 알린다. | [여러 경로가 합쳐지는 의존성과 중첩 효과 만료](../../tests/composition.test.ts)를 검사한다. |
| 메모리 관리 | 부분 | [렌더 타깃 풀](../../packages/scene/src/render-graph.ts), [텍스처 예산](../../packages/engine/src/texture-budget.ts), [월드 자원 해제](../../packages/engine/src/runtime.ts)가 있다. | 자원별 관리다. 엔진 전반의 메모리 할당기와 통합 추적은 미확인이다. |
| 실행 계획 및 디버깅 | 구현 | [game:inspect](../../scripts/inspect-game.ts)가 IR·그래프·읽기·쓰기·상태 변화 원인·조건 판정을 JSON으로 출력한다. | [리플레이 검사](../../tests/composition-replay.test.ts)에서 원본 경로와 추적 여부에 따른 결과 일치를 확인한다. |

**검증 예시** — 같은 시드와 입력 기록을 두 번 재생해 틱별 상태와 이벤트를 대조한다. 값이 달라진 첫 틱에서 어떤 규칙이 값을 썼는지 추적한다.

## Phase 2 · Graphics & UI

같은 월드 상태를 화면과 UI에 표현하고 입력으로 조작한다.

[렌더링과 머티리얼](graphics.ko.md) · [에셋](environment.ko.md#assets) · [입력과 UI](interaction.ko.md)

**게임 UI의 첫 검증** — [React TSX 커스텀 렌더러](../features/ui/react-renderer.ko.md)로 Boreal의 구름량을 표시한다. ‘구름 걷기’ 입력 전후와 되감기에서 실제 프레임 값과 HUD를 대조하고 기본 Player와 헤드리스 코어의 독립성을 검사한다.

| 목표 | 상태 | 현재 동작과 근거 | 검증 범위와 남은 일 |
| --- | --- | --- | --- |
| WebGPU 렌더러 | 구현 | [ThreeRenderer](../../src/three/renderer.ts)가 WebGPU와 WebGL 2를 지원한다. | [Studio 검사](../../examples/studio/tests/composition-studio.mjs)에서 WebGPU로 실행했다. [블룸 회귀 검사 실패](README.md#검증-기록)는 별도로 추적한다. |
| Render Graph | 구현 | [그래프 컴파일러](../../packages/scene/src/render-graph.ts)가 패스 의존성, 불필요한 분기 제거와 임시 자원 수명을 계산한다. | [실제 파이프라인](../../src/three/frame-pipeline.ts)에 연결되며 [중복 쓰기·순환](../../tests/render-graph.test.ts)을 거부한다. |
| 셰이더 합성 | 부분 | [TSL 셰이딩](../../src/three/shading.ts)과 [재질 레이어](../../src/three/layered-material.ts)를 함수로 조합한다. | 엔진 사용자가 셰이더 그래프를 게임 데이터로 선언하고 검증하는 경로는 미확인이다. |
| PBR 및 조명 | 부분 | [BRDF](../../src/three/brdf.ts)와 [CPU 광수송](../../packages/reference/src/integrator.ts)이 있다. [광원 검증 자료](../measurements/reference-r3.json)가 남아 있다. | [패스 트레이서 계획](./reference.ko.md)의 월드 연결과 표면 검증이 남아 있다. 모든 경로의 재질·조명 동등성은 미확인이다. |
| 절차적 메시와 머티리얼 | 구현 | [지형 메시](../../packages/engine/src/terrain.ts), [구조물 생성](../../packages/engine/src/architecture.ts), [표면 합성](../../src/three/layered-material.ts)을 월드 생성과 렌더링에 쓴다. | [증분 생성](../../tests/generation.test.ts)과 [재질 레이어](../../examples/studio/tests/layered-material.test.ts)를 검사한다. 대상은 주로 자연환경과 구조물이다. |
| 선언형 UI | 미확인 | [Studio](../../examples/studio/app/App.tsx)는 React로 작성했고 [규칙 편집기](../../examples/studio/app/RuleEditor.tsx)가 있다. | 게임 선언에서 레이아웃·상태 바인딩·상호작용을 합성하는 엔진 UI는 찾지 못했다. |
| 입력 및 카메라 | 구현 | [뷰포트 조작](../../examples/studio/host/viewport.ts), [자유 카메라와 경로 보간](../../packages/engine/src/time.ts), [샷 편집](../../packages/engine/src/shot.ts)이 연결된다. | [카메라 검사](../../tests/camera.test.ts)가 있다. 기기별 액션 재매핑과 모든 카메라 유형까지 포함하지 않는다. |

**검증 예시** — 작업등 하나를 끄는 입력으로 조명과 UI 표시가 함께 바뀌는지 확인한다. 카메라와 노출을 고정한 뒤 [통로 실험](../guides/studies/worlds/reference.ko.md)의 선형 출력과 비교해 광원 변화와 후처리 영향을 구분한다.

## Phase 3 · Interactive World

첫 게임에서 여러 도메인의 선언을 하나의 플레이 흐름으로 연결한다.

[게임플레이 플러그인](gameplay.ko.md#gameplay) · [게임 AI](ai.ko.md) · [물리와 시청각 효과](motion.ko.md) · [입력과 연출](interaction.ko.md)

엔진의 입력·충돌·행동 선택에 플러그인의 이동·피해·어빌리티 규칙을 연결한다. 전투 규칙을 제거해도 카메라 이동과 충돌 검사가 동작해야 한다.

| 목표 | 상태 | 현재 동작과 근거 | 검증 범위와 남은 일 |
| --- | --- | --- | --- |
| 물리 및 충돌 | 부분 | [통로 충돌](../../examples/studio/polar-relay/walk.ts)과 [하중에 따른 지표 변형](../../packages/terrain-deformation/README.md)을 사용한다. | [접촉 테스트](../../examples/studio/tests/composition-contact.test.ts)는 보행과 지면을 다룬다. 범용 강체·관절 솔버는 미확인이다. |
| 애니메이션 | 부분 | [Meridian 셰이더](../../examples/studio/meridian/light.wgsl)가 보폭에 따라 팔다리와 몸의 자세를 바꾼다. | 장면별 절차적 동작이다. 공통 스켈레톤·클립·블렌드 트리는 미확인이다. |
| 오디오 및 VFX | 부분 | [환경음](../../examples/studio/player/ambience.ts), [재질별 소리](../../examples/studio/meridian/audio.ts), [구름과 안개](../../src/three/weather.ts)를 재생한다. | 공통 선언으로 음향 그래프와 입자 효과를 조합하는 경로는 미확인이다. |
| 캐릭터 이동 | 부분 | [보행 지면](../../packages/engine/src/walking.ts)과 [공유 발걸음 규칙](../../works/footsteps.ts)이 있다. [눈 상태에 따라 이동 속도](../../works/polar-walk.ts)가 달라진다. | [두 작품에서 접촉을 검사](../../examples/studio/tests/composition-contact.test.ts)했다. 범용 캐릭터 컨트롤러는 미확인이다. |
| 전투 및 어빌리티 | 미확인 | [테스트의 피격·체력 예시](../../tests/composition.test.ts)와 [가이드의 대시](../guides/language/composition.ko.md)는 기본 연산을 조합한다. | 대상 선정부터 판정·피해·재사용 대기까지 연결한 전투 시스템과 재사용 가능한 어빌리티 라이브러리는 찾지 못했다. |
| AI 및 내비게이션 | 미확인 | [촬영 경로](../../packages/engine/src/shot.ts)와 [보행 충돌](../../examples/studio/polar-relay/walk.ts)은 있다. | 에이전트의 인지·판단과 경로 탐색을 연결한 실행 경로는 찾지 못했다. |
| 첫 번째 완성 게임 | 미확인 | [Meridian](../guides/studies/worlds/meridian.ko.md)과 [Polar Relay](../guides/studies/worlds/polar-relay-winter.ko.md)는 직접 걸어 보는 장면이다. | 목표를 수행하고 결과를 확인한 뒤 다시 플레이할 수 있는 완결된 게임 흐름은 찾지 못했다. |

**검증 예시** — 첫 검증용 게임에서 공격 입력부터 충돌, 피해, 체력 표시, 피격 애니메이션과 음향까지 추적한다. 에셋과 렌더링을 교체해도 같은 입력에서 판정과 체력 변화가 유지되어야 한다.

## Phase 4 · Advanced Engine

대규모 세계의 표현과 시뮬레이션을 확장하면서 정확도와 비용을 측정한다.

[에셋과 자연환경](environment.ko.md) · [렌더링](graphics.ko.md) · [물리](motion.ko.md#physics) · [네트워크와 영속성](state.ko.md) · [시뮬레이션 플러그인](gameplay.ko.md#simulation)

| 목표 | 상태 | 현재 동작과 근거 | 검증 범위와 남은 일 |
| --- | --- | --- | --- |
| 오픈월드 스트리밍 | 부분 | [지형 페이지](../../src/three/virtual/terrain.ts), [스캔 데이터](../../src/three/virtual/stream.ts), [재질](../../src/three/material-streaming.ts)을 나눠 불러온다. | [페이지 예산과 이음새](../../examples/studio/tests/terrain-pages.test.ts)를 검사한다. 게임 엔티티의 로드·해제와 상태 복원은 미확인이다. |
| 지형 및 식생 | 구현 | [지형 생성](../../packages/engine/src/terrain.ts), [초지 배치](../../packages/engine/src/meadow.ts), [수목](../../packages/engine/src/woodland.ts)과 [잔디 렌더링](../../src/three/grass-tiles.ts)이 있다. | [자연환경 자료](../features/ta/README.md)와 [식생 회귀 검사](../../examples/studio/tests/vegetation.test.ts)가 있다. 생태계 전체의 성장·번식은 별도 과제다. |
| 대기 산란 및 날씨 | 부분 | [날씨 규칙](../../works/weather.ts)이 월드에 연결된다. [구름](../../src/three/weather.ts)과 [계곡 안개](../../src/three/valley-fog.ts)를 계산한다. | [실시간 원장](../../examples/studio/docs/REALTIME.md)의 대기 산란·다중 산란 등 물리 검증 항목이 남아 있다. |
| GI 및 고급 렌더링 | 부분 | [CPU 경로 추적](../../packages/reference/src/integrator.ts)과 [Meridian 반사광](../../examples/studio/meridian/bounce.ts)이 있다. | [Polar Relay 비교](../guides/studies/worlds/polar-relay-winter.ko.md)에서 CPU 기준과 보행용 실시간 조명의 범위가 다르다. 범용 실시간 GI는 미확인이다. |
| 파괴 및 유체 시뮬레이션 | 부분 | [하천 유속장](../../src/three/river-field.ts)과 [해양 파동 스펙트럼](../../packages/engine/src/sea-spectrum.ts)을 계산한다. | [하천](../../examples/studio/tests/river-flow.test.ts)과 [해안](../../examples/studio/tests/coast.test.ts)에 한정된다. 파괴·파편과 범용 유체 솔버는 미확인이다. |
| 네트워크 | 미확인 | [HTTP 범위 읽기](../../src/three/virtual/residency.ts)는 에셋 전송용이다. | 서버 권한, 플레이어 상태 복제, 예측·보정 및 세션을 연결한 게임 네트워크는 찾지 못했다. |
| 고급 컴파일러 최적화 | 부분 | [게임 의존성 분석](../../packages/engine/src/composition/plan.ts), [증분 생성](../../packages/engine/src/compile.ts), [렌더 자원 재사용](../../packages/scene/src/render-graph.ts)을 각 경로에서 수행한다. | 게임 IR 전반의 상수 접기·루프 융합과 여러 백엔드용 코드 생성은 미확인이다. |

**검증 예시** — 같은 이동 경로를 재생해 스트리밍 경계에서 지형과 충돌이 이어지는지 확인한다. 서버와 클라이언트의 상태를 대조하고 장치·해상도별 프레임 시간과 메모리 사용량을 기록한다.

## Phase 5 · Ecosystem

외부 개발자와 AI가 기능을 발견하고 조합해 다시 배포할 수 있도록 한다.

[제작 도구와 AI 지원](authoring.ko.md) · [장르별 패키지](gameplay.ko.md#genre-packages)

| 목표 | 상태 | 현재 동작과 근거 | 검증 범위와 남은 일 |
| --- | --- | --- | --- |
| YAML 및 JSON 개발 환경 | 구현 | [검사 CLI](../../scripts/inspect-game.ts)가 YAML·JSON을 읽어 스키마 검사, IR 출력, 실행과 추적을 지원한다. | [동치 검사](../../tests/composition-replay.test.ts)와 [11개 월드 대조](../../examples/studio/tests/composition-world.test.ts)가 있다. 새 기본 연산 작성은 호스트가 담당한다. |
| 통합 엔진 에디터 | 부분 | [Studio 합성 패널](../../examples/studio/app/CompositionPanel.tsx)에서 신호와 입력을 보고 [규칙](../../examples/studio/app/RuleEditor.tsx)을 수정한다. | [브라우저 검사](../../examples/studio/tests/composition-studio.mjs)는 저장과 실행 취소까지 다룬다. 전 도메인 편집과 엔진 자체 UI 적용은 남아 있다. |
| Language Server | 미확인 | [JSON Schema](../schemas/game.schema.json)와 [오류 경로](../../scripts/inspect-game.ts)를 제공한다. | 문서 변경에 따라 진단과 자동 완성을 제공하는 언어 서버는 찾지 못했다. |
| 패키지 레지스트리 | 미확인 | [로컬 기능 등록](../../packages/engine/src/composition/library.ts)과 [패키지 생성](../../scripts/core-package.mjs)이 있다. | 버전별 패키지 검색·게시·의존성 해석 서비스를 찾지 못했다. |
| AI 개발 인터페이스 | 부분 | [기능 카탈로그](../../works/library.ts)와 [CLI](../../scripts/inspect-game.ts)로 스키마 탐색, 검증, 실행과 추적이 가능하다. | 도구가 호출할 수 있는 단계다. AI의 자동 생성·수정·평가나 MCP 연동은 미확인이다. |
| 장르별 라이브러리 | 미확인 | [공유 기능](../../works/library.ts)과 [날씨 규칙](../../works/weather.ts)을 작품 간에 재사용한다. | 여러 게임에서 조합할 수 있는 장르별 규칙 묶음은 찾지 못했다. |
| 외부 개발자 생태계 | 부분 | [코어 패키지](../guides/architecture/core.ko.md)를 별도 프로젝트에 설치해 [헤드리스 실행과 공개 타입](../../tests/consumer.mjs)을 검사한다. | 로컬 설치까지 확인했다. 공개 배포와 외부 개발자의 패키지 공유·호환성 검증은 미확인이다. |

**검증 예시** — 외부 패키지로 등록한 회복 규칙을 편집기와 AI가 같은 스키마로 찾을 수 있는지 확인한다. 서로 다른 형식으로 작성한 선언이 같은 결과를 내고 잘못된 단위에는 같은 오류를 보고해야 한다.
