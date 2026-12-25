# 패키지 상위 도메인과 의존성

[장기 로드맵](README.md) · [엔진 필수](#엔진-필수) · [플러그인 확장](#플러그인-확장) · [경계 사례](#경계-사례) · [검증 시나리오](#검증-시나리오)

**엔진은 게임 규칙을 선언하고 실행하고 동기화할 수 있어야 한다. 어떤 규칙을 쓸지는 게임이 결정한다.** 예를 들어 충돌과 상태 복제는 엔진이 제공한다. 충돌한 두 캐릭터 중 누가 피해를 입는지, 그 피해를 갑옷이 얼마나 줄이는지는 게임이 선택한 플러그인이 정한다.

2026-12-20 설계안이다. 원안의 596개 후보를 각각 한 곳에 배치했다. 도메인 이름을 누르면 기존 후보명과 새 경로, 기능 설명을 같은 행에서 볼 수 있다.

| 구분 | 상위 도메인 | 후보 | 누가 선택하는가 |
| --- | ---: | ---: | --- |
| 엔진 필수 `@engine/` | 21 | 475 | 엔진이 표준 기능과 호환성을 책임진다. 실행 환경과 게임 선언에 따라 필요한 부분을 활성화한다. |
| 플러그인 확장 `@plugin/` | 3 | 121 | 게임이나 다른 플러그인이 명시적으로 선택한다. 선택하지 않은 규칙은 월드에 개입하지 않는다. |

## 경로 읽는 법

`@plugin/gameplay/combat/damage`에서 `@plugin`은 선택 방식, `gameplay`는 책임을 맡는 상위 도메인, `combat/damage`는 그 안의 기능이다. 피해 규칙을 찾을 때는 이 경로를, 실행 순서를 정할 때는 [아키텍처 계층](README.md#선언에서-실행까지)과 선언의 의존성을, 개발 계획을 세울 때는 [단계별 목표](phases.ko.md)를 본다.

이 경로들은 로드맵의 분류명이다. 실제 배포는 여러 기능을 한 라이브러리와 하위 경로로 묶거나, 의존성과 버전 관리 요구에 따라 분리할 수 있다. 예를 들어 지형 변형의 경로는 `@engine/environment/terrain/deformation`이고 현재 패키지는 [`@everlight/terrain-deformation`](../../packages/terrain-deformation/README.md)이다. 현재 코드는 [공개 API](../guides/language/composition.ko.md)를 따른다.

## 엔진 필수

엔진이 필수로 **제공**하는 범위와 실행할 때 **로드**하는 범위를 구분한다. 오프라인 월드는 소켓을 열 필요가 없고, 전용 서버는 렌더링·음향·에디터 없이 규칙과 복제를 실행할 수 있어야 한다. 장치별 구현은 백엔드가 맡는다.

[오류 처리](language.ko.md#오류-처리)는 기존 후보가 함께 제공하는 필수 기능이다. `foundation`이 오류와 결과의 데이터 형식을, `algebra`가 전파와 복구의 의미를 정의한다. `compiler`는 실패할 수 있는 연산과 복구 범위를 검사하고 `runtime`은 상태·알림·출력의 확정 순서를 지킨다. 플러그인은 고유한 오류 코드와 대응 규칙을 선언한다.

| 상위 도메인 | 후보 | 책임과 경계 |
| --- | ---: | --- |
| [`@engine/foundation`](language.ko.md#foundation) | 17 | 식별자, 스키마, 수학, 단위, 공간 필드처럼 여러 도메인이 공유하는 값과 연산 |
| [`@engine/algebra`](language.ko.md#game-algebra) | 22 | 조건, 관계, 사건, 효과, 시간과 합성 법칙. 실행 장치와 독립적인 규칙의 의미 |
| [`@engine/compiler`](execution.ko.md#compiler) | 19 | 선언 검증, 의존성·효과 분석, 실행 계획과 대상별 코드 생성 |
| [`@engine/runtime`](execution.ko.md#runtime) | 14 | 시계, ECS 저장소, 예약과 변경 전파, 메모리 및 재생 |
| [`@engine/backend`](execution.ko.md#backend) | 14 | 플랫폼, Worker, SIMD, WASM 및 WebGPU의 장치별 실행과 자원 관리 |
| [`@engine/world`](execution.ko.md#world) | 19 | 엔티티·컴포넌트·씬의 구성, 좌표와 공간 질의, 분할 및 스트리밍 |
| [`@engine/network`](state.ko.md#networking) | 24 | 권한, 복제, 예측과 보정, 프로토콜, 세션과 서버. 게임플레이 플러그인 없이 사용 가능해야 한다. |
| [`@engine/persistence`](state.ko.md#persistence) | 11 | 저장 대상과 버전, 트랜잭션 및 복원. 어떤 플레이어에게 보낼지는 네트워크가 담당한다. |
| [`@engine/assets`](environment.ko.md#assets) | 23 | 에셋 참조와 로딩, 절차적 모델링, 메시 가공 및 변환 |
| [`@engine/environment`](environment.ko.md#terrain--environment) | 20 | 지형, 물, 날씨, 식생과 서식 조건. 개체군의 번식 규칙은 시뮬레이션 확장에 둔다. |
| [`@engine/graphics`](graphics.ko.md#graphics) | 55 | 가시성, 투영, 조명, [재질](graphics.ko.md#materials)과 후처리를 렌더 패스로 구성 |
| [`@engine/physics`](motion.ko.md#physics) | 23 | 운동과 제약, 접촉, 충돌 질의, 지면 위 이동 가능 범위 |
| [`@engine/animation`](motion.ko.md#animation) | 21 | 자세, 클립, 보간, 블렌딩, 시간축과 애니메이션 이벤트 |
| [`@engine/vfx`](motion.ko.md#vfx) | 14 | 입자 방출과 시각적 변화, 재사용 가능한 효과 조합 |
| [`@engine/audio`](motion.ko.md#audio) | 15 | 음원, 신호 처리, 공간 음향, 믹싱과 음악 전환 |
| [`@engine/input`](interaction.ko.md#input--camera) | 17 | 장치 입력을 의도로 변환하고 조작에 따라 시점을 제어 |
| [`@engine/ui`](interaction.ko.md#ui) | 41 | 레이아웃, 위젯, 바인딩, 접근성, HUD 및 월드 공간 표시 |
| [`@engine/cinematic`](interaction.ko.md#cinematic) | 13 | 샷과 카메라 경로를 구성하고 연출에서 플레이로 제어권을 전달 |
| [`@engine/ai`](ai.ko.md#ai) | 20 | 인지, 판단, 계획과 경로 탐색. 게임이 목표와 행동을 공급한다. |
| [`@engine/authoring`](authoring.ko.md#authoring) | 50 | 선언 형식, 기능 등록소, [에디터](authoring.ko.md#editor)와 [제작 AI](authoring.ko.md#ai-native)가 공유하는 도구 |
| [`@engine/devtools`](authoring.ko.md#testing--observability) | 23 | 테스트, 실행 추적, 디버깅과 프로파일링 |

## 플러그인 확장

| 상위 도메인 | 후보 | 원안에서 옮긴 범위 |
| --- | ---: | --- |
| [`@plugin/gameplay`](gameplay.ko.md#gameplay) | 78 | 17번 전체 75개와 14번의 [인벤토리·전투·대화 UI](gameplay.ko.md#게임플레이-ui) 3개 |
| [`@plugin/simulation`](gameplay.ko.md#simulation) | 18 | 18번 전체 17개와 10번의 생태계 시뮬레이션 1개 |
| [`@plugin/genre`](gameplay.ko.md#genre-packages) | 25 | 27번의 장르별 조합 25개. 선택한 게임플레이와 시뮬레이션 기능만 참조한다. |

**의존성은 사용하는 쪽에서 선언한다.** 게임플레이와 시뮬레이션은 각각 단독으로 사용할 수 있다. 장르 조합이 양쪽을 사용하면 필요한 기능을 명시한다. 엔진은 플러그인의 이름이나 규칙을 직접 참조하지 않는다.

1. 플러그인은 기능명과 버전, 입력·출력 스키마, 필요한 기능과 읽기·쓰기 대상, 외부 효과를 공개한다.
2. 게임이 선택한 기능과 의존성을 해석한다. 누락, 버전 충돌, 순환이 있으면 실행 전에 원본 선언 경로와 함께 보고한다.
3. 선언을 공통 IR로 변환하고 엔진 기능과 같은 검증을 적용한다. 소리 재생, 파일 기록, 패킷 전송은 명시한 실행 환경에서만 수행한다.

현재 [기능 라이브러리](../../packages/engine/src/composition/library.ts)는 호스트가 등록한 선언의 스키마를 제공하고 입력을 확장한다. 위 버전 해석과 플러그인 설치·배포는 향후 설계 범위다.

## 경계 사례

| 판단할 질문 | 배치 기준 |
| --- | --- |
| 이동 중 벽에 부딪히면 누가 멈추는가? | `physics/character-controller`는 충돌을 고려한 변위를 구한다. `gameplay/movement`는 체력·장비·지형에 따른 속도와 이동 가능 여부를 정한다. |
| 공격을 받고 독에 걸리면 누가 무엇을 바꾸는가? | `algebra/effect`는 상태 변경의 공통 의미를 정의한다. `gameplay/effects`는 독의 지속 시간과 중첩 규칙을 조합한다. |
| 마나 부족으로 시전이 거부되면 누가 처리하는가? | 게임플레이가 거부 조건과 코드를 선언하고 엔진이 해당 결과를 전파한다. UI는 메시지를 표시하고 AI는 다른 행동을 선택할 수 있다. |
| 리소스는 파일인가, 마나인가? | `algebra/resource`는 획득과 해제를 표현한다. `gameplay/resources`는 체력과 마나의 한도, 소비와 회복을 다룬다. |
| 눈이 떨어질 때 어느 기능이 필요한가? | `physics/particles`는 운동, `vfx/particle-graph`는 외형과 방출, `backend/webgpu/particles`는 장치 실행을 맡는다. |
| 필드와 생태계는 어디서 만나는가? | `foundation/field`는 위치별 값을 제공한다. `physics/field`는 힘이나 온도로 적용한다. `simulation/ecosystem`은 개체군을 구성하고 하위 `dynamics`와 `growth`를 결합한다. |
| 같은 시각에 실행하면 병렬 작업인가? | `algebra/concurrency`는 대기와 합류의 의미, `runtime/jobs`는 작업 분할, `backend/cpu/worker`는 워커 실행을 담당한다. |
| 상태 보정과 선언 변경 비교는 어떻게 다른가? | `network/replication/reconciliation`은 서버 상태로 예측을 보정한다. `compiler/declaration-diff`는 두 선언의 차이를 계산한다. |
| 두 종류의 파괴를 어디서 찾는가? | 원안의 `@engine/destruction`은 물리적 파괴인 `@engine/physics/destruction`, `@game/destruction`은 파괴 중심 게임 조합인 `@plugin/genre/destruction`이다. |

## 검증 시나리오

다음은 패키지 경계를 구현할 때 사용할 수용 기준이다.

| 구성 | 기대 결과 |
| --- | --- |
| 플러그인 없는 오프라인 월드 | 기본 월드와 시간 규칙이 실행된다. 전투 상태, 경제 시스템, 네트워크 연결을 만들지 않는다. |
| 플러그인 없는 네트워크 월드 | 서버가 바꾼 위치를 클라이언트에 복제한다. 권한 없는 쓰기를 거부하고 연결 복구 후 상태를 대조한다. |
| 시뮬레이션만 선택한 숲 | 성장과 번식이 동작한다. 캐릭터·인벤토리·전투 기능을 요구하지 않는다. |
| 게임플레이를 선택한 전용 서버 | 피해와 소유권을 판정한다. UI와 소리를 제외해도 같은 입력에서 판정과 복제 대상이 유지된다. |
| 필수 의존성이 빠진 장르 조합 | 누락된 기능과 이를 요청한 선언 경로를 보고한다. 부분 실행으로 월드를 변경하지 않는다. |
