# Everlight Engine 장기 로드맵

[설계 헌법](../../rules/constitution/README.md) · [상위 도메인 24개](domains.ko.md) · [42개 목표별 구현 근거](phases.ko.md) · [영역별 기능 목록](#영역별-기능-목록) · [검증 기록](#검증-기록)

Everlight의 장기 목표는 **작은 선언을 합성해 게임 전체를 표현하는 것**이다. 예를 들어 캐릭터가 피해를 받으면 전투 규칙이 체력을 바꾸고, UI는 그 값을 표시하며, 애니메이션과 음향은 같은 피격 사건에 반응한다. 이 동작을 하나의 기능으로 묶어 다른 캐릭터에도 적용할 수 있어야 한다.

**[Semantic Kernel 마일스톤 — From Declaration to Execution](semantic-kernel.ko.md)**에서는 선언의 의미가 컴파일과 실행을 거쳐도 유지되는지, 결과의 원인을 원문까지 추적할 수 있는지 검증한다. [단계별 작업과 완료 조건](semantic-kernel.ko.md#개발-순서)과 [최종 인수 체크리스트](semantic-kernel.ko.md#최종-인수-체크리스트)에서 진행 상황을 관리한다.

## 엔진 필수와 플러그인 확장

**2026-12-20 설계안** · [596개 후보의 상위 도메인과 의존성](domains.ko.md)

| 제공 방식 | 도메인 | 후보 | 범위 |
| --- | ---: | ---: | --- |
| [엔진 필수](domains.ko.md#엔진-필수) | 21 | 475 | 게임 언어, 컴파일러, 런타임, 월드, 물리, 렌더링, **[네트워크](state.ko.md#networking)**, 제작 도구 등 |
| [플러그인 확장](domains.ko.md#플러그인-확장) | 3 | 121 | [게임플레이 78개](gameplay.ko.md#gameplay) · [시뮬레이션 18개](gameplay.ko.md#simulation) · [장르 조합 25개](gameplay.ko.md#genre-packages) |

엔진은 네트워크 권한과 복제를 표준 기능으로 제공한다. 오프라인 게임은 연결을 열지 않아도 되고, 온라인 게임도 전투나 경제 규칙을 설치할 필요가 없다. 예를 들어 캐릭터가 벽을 통과하지 않도록 하는 충돌 계산은 엔진이, 이동으로 스태미나를 얼마나 소모할지는 게임플레이 플러그인이 맡는다.

**[오류 처리](language.ko.md#오류-처리)는 모든 도메인이 쓰는 엔진 필수 합성 연산이다.** 오류를 데이터로 표현하고, 어떤 실패를 처리할지와 어떤 변경을 확정할지 선언한다. [첫 구현 과제](../guides/architecture/error-model.ko.md#첫-구현-과제)는 시뮬레이션이 중간에 실패해도 실제 상태와 구독자가 관측한 값이 일치하도록 하는 것이다.

아래 구현 조사는 이 설계와 별도로 읽는다. **필수로 분류한 기능도 아직 구현되지 않았을 수 있다.**

## 구현 현황

**2026-12-19 기준, 게임 규칙을 선언하고 컴파일해 월드와 Studio에서 실행할 수 있다.** [11개 월드](../../works/)가 날씨 규칙을 공유하고, [Meridian과 Polar Relay](../../examples/studio/tests/composition-contact.test.ts)는 같은 발걸음 시스템을 사용한다. 반면 공격 판정에서 체력 표시와 연출까지 연결한 게임은 아직 확인하지 못했다.

| 단계 | 구현 | 부분 | 미확인 | 현재 도달한 범위 |
| --- | ---: | ---: | ---: | --- |
| [0 · Game Algebra](phases.ko.md#phase-0--game-algebra) | 5 | 2 | 0 | 수치 규칙·관계·시간·효과를 합성한다. 새 기본 연산 등록과 도메인 공통 IR은 남아 있다. |
| [1 · Core Runtime](phases.ko.md#phase-1--core-runtime) | 3 | 4 | 0 | 정적 엔티티의 열 저장, 변경 전파, 입력 재생과 원인 추적이 가능하다. |
| [2 · Graphics & UI](phases.ko.md#phase-2--graphics--ui) | 4 | 2 | 1 | 렌더 그래프와 카메라가 동작한다. Studio 화면은 React로 만들며 게임용 UI 선언은 미확인이다. |
| [3 · Interactive World](phases.ko.md#phase-3--interactive-world) | 0 | 4 | 3 | 걷기·충돌·지표 변형·발소리가 연결된다. 전투·AI·완성 게임이 남아 있다. |
| [4 · Advanced Engine](phases.ko.md#phase-4--advanced-engine) | 1 | 5 | 1 | 지형·식생, 페이지 스트리밍과 CPU 광수송을 구현했다. 범용 실시간 GI와 멀티플레이가 남아 있다. |
| [5 · Ecosystem](phases.ko.md#phase-5--ecosystem) | 1 | 3 | 3 | YAML·JSON 실행, 규칙 편집, 기능 탐색과 로컬 패키지 설치가 가능하다. |
| **42개 목표** | **14** | **20** | **8** | [목표별 소스·테스트·남은 일](phases.ko.md) |

**구현**은 핵심 동작과 검사 경로가 있는 목표, **부분**은 특정 장면이나 하위 기능에 한정된 목표, **미확인**은 해당 실행 경로를 찾지 못한 목표다. 각 목표의 규모가 다르므로 이 수치로 전체 개발 진척률을 계산하지 않는다. 단계 번호는 개발 순서 제안이다.

**다음 통합 검증 제안** — [기존 피격 규칙](../../tests/composition.test.ts)을 실제 플레이 입력에 연결해 한 번의 피격으로 체력이 줄고 UI와 소리가 한 번씩 반응하도록 한다. 같은 입력을 헤드리스와 화면이 있는 플레이어에서 재생해 체력과 출력 이벤트가 일치하는지 대조한다. 이 실험으로 게임 규칙과 표현을 연결하는 데 부족한 기능을 좁힐 수 있다.

현재 API는 [합성 사용 가이드](../guides/language/composition.ko.md)와 [코어 사용법](../guides/architecture/core.ko.md)에서 확인한다. 패스 트레이서의 마일스톤은 [개발 계획](reference.ko.md), 실시간 렌더링의 세부 수용 기준은 [REALTIME](../../examples/studio/docs/REALTIME.md)에서 관리한다.

## 영역별 기능 목록

각 문서의 **현재 범위**에 소스와 지원 경계를 적었다. 원안의 26개 영역에 실행 백엔드 항목을 추가했다. 여러 영역이 한 도메인에 속하기도 한다. 예를 들어 제작 언어, 에디터, 제작 AI는 모두 `@engine/authoring` 아래에 있다.

| 주제 | 세부 영역 |
| --- | --- |
| [기반 타입과 게임 언어](language.ko.md) | [Foundation](language.ko.md#foundation) · [Game Algebra](language.ko.md#game-algebra) · [오류 처리](language.ko.md#오류-처리) |
| [컴파일러와 월드 실행](execution.ko.md) | [Compiler](execution.ko.md#compiler) · [Runtime](execution.ko.md#runtime) · [Backend](execution.ko.md#backend) · [World](execution.ko.md#world) |
| [렌더링과 머티리얼](graphics.ko.md) | [Graphics](graphics.ko.md#graphics) · [Materials](graphics.ko.md#materials) |
| [에셋과 자연환경](environment.ko.md) | [Assets](environment.ko.md#assets) · [Terrain & Environment](environment.ko.md#terrain--environment) |
| [물리와 애니메이션, 시청각 효과](motion.ko.md) | [Physics](motion.ko.md#physics) · [Animation](motion.ko.md#animation) · [VFX](motion.ko.md#vfx) · [Audio](motion.ko.md#audio) |
| [입력과 UI, 카메라 연출](interaction.ko.md) | [Input & Camera](interaction.ko.md#input--camera) · [UI](interaction.ko.md#ui) · [Cinematic](interaction.ko.md#cinematic) |
| [게임 AI와 내비게이션](ai.ko.md) | [AI](ai.ko.md#ai) |
| [네트워크와 영속성](state.ko.md) | [Networking](state.ko.md#networking) · [Persistence](state.ko.md#persistence) |
| [제작 도구와 검증, AI 지원](authoring.ko.md) | [Authoring](authoring.ko.md#authoring) · [Editor](authoring.ko.md#editor) · [Testing & Observability](authoring.ko.md#testing--observability) · [AI-Native](authoring.ko.md#ai-native) |
| [플러그인 확장](gameplay.ko.md) | [Gameplay](gameplay.ko.md#gameplay) · [Simulation](gameplay.ko.md#simulation) · [Genre Packages](gameplay.ko.md#genre-packages) |

각 표에는 **도메인 경로 · 기존 후보명 · 주요 기능**을 함께 적었다. 원안의 `@engine/*` 571개와 `@game/*` 25개를 기존 이름으로 검색할 수 있다. 새 경로는 논리적 분류이며 API, 중간 표현(IR) 규격과 실제 배포 단위는 설계 과정에서 바뀔 수 있다.

## 검증 기록

2026-12-19에 `c9c1d0f` 위의 **미커밋 변경과 새 파일을 포함한 작업 트리**를 조사했다. `src`, `packages`, `works`, `scripts`, `tests`에서 사용처와 검증 경로를 대조했다. 아래는 Node.js 24.18.0으로 직접 실행한 결과다. 기존 측정 자료의 모든 장면과 성능 실험을 재실행하지는 않았다.

| 검사 | 결과 | 확인한 범위 |
| --- | --- | --- |
| `npm run check` | 통과 | TypeScript 타입 검사 |
| `npm test` | 400개 통과 | 기본 테스트 모음. 별도 브라우저 검사는 아래에 구분했다. |
| `npm run test:composition` | 26개 통과 | 기본 모음 중 합성·시간 순서·접촉·리플레이·월드 연동 검사를 다시 실행했다. |
| `npm --prefix examples/studio run worlds:check` | 11개 통과 | TypeScript 월드와 배포 JSON 일치 |
| [탐험자 리플레이](../../works/expedition.compose.yaml) | 통과 | 2.5초에 대피한 뒤 5.5초에 보온 효과 만료. 체온 40, 속도 3.2, cold 출력 1회 |
| `npm run test:consumer` | 통과 | 임시 복사본에서 오프라인으로 코어를 패키징하고 별도 프로젝트에 설치해 예제·타입·스키마 확인 |
| `npm --prefix examples/studio run test:composition:studio` | 통과 | Chrome WebGPU에서 01-boreal의 규칙 수정·저장·실행 취소와 화면 비교. 다른 10개 월드의 Studio 동작은 이번 검사에서 제외 |
| [프레임 파이프라인 검사](../../examples/studio/tests/frame-pipeline.mjs) | **실패** | WebGPU에서 00-rime 통과 후 08-romsdalen의 블룸 비활성 조건에서 중단 |

탐험자 예제는 다음 명령으로 다시 실행할 수 있다.

```sh
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5 --trace
```

### 블룸 검사에서 확인한 차이

[프레임 검사](../../examples/studio/tests/frame-pipeline.mjs)는 기본값 `world.render.bloom`을 0으로 설정하면 마지막 패스가 `resolve`일 것으로 기대한다. 그러나 [Romsdalen](../../examples/studio/works/08-romsdalen.ts)의 `stones` 지점(198프레임, 8.25초)에서는 [날씨 신호](../../works/weather.ts)를 [프레임에 더한](../../packages/engine/src/composition/frame.ts) 최종 블룸 값이 약 0.01507이다. [렌더러](../../src/three/frame-pipeline.ts)는 이 값에 따라 `bloom-resolve`를 선택했다.

**대조 실험**에서 블룸을 끄는 입력에만 `simulation.bindings`의 `render.bloom` 연결을 제외하자 WebGPU와 WebGL 2에서 두 월드 모두 통과했다. 기본값을 0으로 설정하는 경우와 최종 효과를 끄는 경우를 나눠 검사할 필요가 있다. 원본 검사는 로컬 서버 포트 충돌로 포트와 캐시 경로만 분리한 임시 복사본에서 실행했고, 대조 실험도 저장소의 테스트와 런타임을 수정하지 않고 진행했다.

## 선언에서 실행까지

계층 번호는 각 기능이 맡는 역할을 나타낸다. 상위 기능은 아래의 공통 요소를 합성한다. 예를 들어 인벤토리는 소유 관계와 상태 변경을 사용하며, 코어가 아이템의 종류나 거래 규칙까지 알 필요는 없다.

| 계층 | 역할 | 주요 책임 |
| --- | --- | --- |
| L8 | 게임 생태계 | 장르 플러그인과 커뮤니티 라이브러리를 조합해 게임을 만든다. |
| L7 | 제작 환경 | 사람과 AI가 TypeScript, YAML, JSON, 비주얼 에디터로 같은 의미를 표현한다. |
| L6 | 게임 규칙과 시뮬레이션 플러그인 | 선택한 전투, 경제, 인벤토리, 퀘스트와 생태계 규칙을 조합한다. |
| L5 | 엔진 도메인 | 네트워크, 영속성, 렌더링, 물리, UI, 애니메이션, 오디오와 AI를 공통 연산으로 표현한다. |
| L4 | 월드와 상태 갱신 | 엔티티와 컴포넌트, 공간, 관계, 상태, 시간과 이벤트를 관리한다. |
| L3 | 컴파일러와 최적화 | 공통 IR에서 타입과 효과를 분석하고 실행 계획과 코드를 생성한다. |
| L2 | Game Algebra | 기본 요소와 합성 연산, 식, 조건, 효과의 의미를 정의한다. |
| L1 | 기반 라이브러리 | 타입, 수학, 단위, 스키마, 자료구조와 메모리 규약을 공유한다. |
| L0 | 플랫폼과 런타임 | CPU, Worker, WASM, WebGPU 등 실행 환경에 맞춰 계획을 수행한다. |

기본 작성 언어는 TypeScript이고 주력 그래픽 백엔드로 WebGPU를 고려한다. 작성 형식이 달라도 같은 게임 규칙에 같은 검증을 적용하고, 실행 환경을 바꿔도 선언의 의미를 유지하는 것이 목표다.

## 구현 과제로 옮길 때

[설계 헌법](../../rules/constitution/README.md) 제14장에 따라 실제 게임에서 검증할 장면을 먼저 고른다. 기능의 범위를 정할 때 다음 질문에 답한다.

| 검토할 내용 | 확인할 질문 |
| --- | --- |
| 의미와 선언 | 원자료에서 확인한 상태·관계·규칙·사건·제약을 데이터로 표현할 수 있는가? |
| 합성과 재사용 | 기존 연산을 조합할 수 있는가? 결과를 다른 게임에서 독립적으로 교체하거나 다시 합성할 수 있는가? |
| 타입과 직렬화 | 잘못된 조합을 실행 전에 검출하는가? 다른 작성 형식으로 옮겨도 의미가 유지되는가? |
| 의존성과 효과 | 컴파일러가 읽기·쓰기 범위, 외부 효과와 실행 순서를 분석할 수 있는가? |
| 실행과 관측 | 데이터 배치나 실행 계획을 바꾼 뒤에도 같은 결과가 나오는지 재현할 수 있는가? 비용을 어떻게 측정할 것인가? |
| 사람과 AI | 같은 스키마로 기능을 찾고 입력과 출력, 합성 제약을 확인할 수 있는가? |

예를 들어 지형 변형을 구현할 때는 발의 하중과 접촉 면적을 입력으로, 지표 높이 변화를 출력으로 정한다. 보행과 렌더링이 같은 높이를 읽는지 검사하고, 장치와 입력 조건을 고정해 처리 비용을 측정한다. 결과와 재현 절차는 해당 기능의 문서에 남긴다.

## 작업 인계 문서

- [시네마틱 월드 개발 방향과 세션 인계](world-composition.ko.md) · [다음 세션 작업 프롬프트](world-composition-prompt.ko.md)
- [엔진 지속 개발 프롬프트](engine-prompt.ko.md) · [엔진 개발 기록](../records/engine-progress.ko.md)
