# 제작 도구와 검증, AI 지원

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

사람과 AI가 같은 스키마에서 기능을 찾고 조합한다. 편집기에서 작성한 규칙도 코드와 같은 검증을 거쳐 실행 원인과 비용을 추적할 수 있어야 한다.

[Authoring](#authoring) · [Editor](#editor) · [Testing & Observability](#testing--observability) · [AI-Native](#ai-native)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Authoring

**현재 범위** — [TypeScript로 작성한 월드](../../works/)를 JSON과 대조하고 [CLI](../../scripts/inspect-game.ts)로 YAML·JSON을 검사하고 실행한다. [실행 예제](../guides/language/composition.ko.md)를 참고한다. 아래 비주얼 DSL과 언어 서버는 목표다.

TypeScript, YAML, JSON, 비주얼 그래프가 같은 의미의 IR로 변환되고 같은 검증과 실행 결과를 내도록 한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/authoring/dsl` | `@engine/dsl` | 공통 게임 DSL |
| `@engine/authoring/typescript` | `@engine/typescript` | TypeScript 선언 API |
| `@engine/authoring/yaml` | `@engine/yaml` | YAML 프런트엔드 |
| `@engine/authoring/json` | `@engine/json` | JSON 프런트엔드 |
| `@engine/authoring/json-schema` | `@engine/json-schema` | JSON Schema 생성 |
| `@engine/authoring/visual-dsl` | `@engine/visual-dsl` | 비주얼 그래프 표현 |
| `@engine/authoring/language-server` | `@engine/language-server` | 자동 완성, 오류 검출 |
| `@engine/authoring/formatter` | `@engine/formatter` | 선언 코드 포맷팅 |
| `@engine/authoring/linter` | `@engine/linter` | 설계 규칙 및 오류 검사 |
| `@engine/authoring/documentation` | `@engine/documentation` | 자동 API 문서 생성 |
| `@engine/authoring/package-manager` | `@engine/package-manager` | 패키지 의존성 및 배포 |
| `@engine/authoring/registry` | `@engine/registry` | 함수 및 패키지 레지스트리 |
| `@engine/authoring/hot-reload` | `@engine/hot-reload` | 실행 중 선언 변경 |
| `@engine/authoring/cli` | `@engine/cli` | 프로젝트 생성, 빌드, 실행 |
| `@engine/authoring/project` | `@engine/project` | 프로젝트 및 설정 관리 |
| `@engine/authoring/registry/capabilities` | `@engine/capability-registry` | 엔진 기능 탐색 |
| `@engine/authoring/registry/semantic-search` | `@engine/semantic-search` | 기능 의미 기반 검색 |

### 매초 체력을 5씩 회복하는 규칙

**TypeScript**

```ts
every(
  seconds(1),
  increase(Health, 5)
)
```

**YAML**

```yaml
every:
  interval: 1s
  increase:
    Health: 5
```

**JSON**

```json
{"every": {
  "interval": "1s",
  "increase": {
    "Health": 5
  }
}}
```

**Visual DSL**에서는 1초마다 발생하는 `Every` 이벤트를 `Health + 5` 효과에 연결한다.

## Editor

**현재 범위** — [Studio 합성 패널](../../examples/studio/app/CompositionPanel.tsx), [규칙 편집기](../../examples/studio/app/RuleEditor.tsx)와 [편집 이력](../../examples/studio/app/history.ts)이 있다. 현재 제작 도구는 React를 사용한다.

Studio의 패널은 React DOM을 유지한다. 뷰포트 안에서 [게임 UI](../features/ui/react-renderer.ko.md)를 미리 볼 때는 Player와 같은 렌더러를 사용한다. 속성 편집, 그래프 수정과 실행 취소가 같은 선언에 반영되어야 한다. 에디터 자체에 엔진 UI를 적용하는 범위는 미리보기 검증 후 정한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/authoring/editor` | `@engine/editor` | 통합 에디터 |
| `@engine/authoring/editor/viewport` | `@engine/editor-viewport` | 3D 뷰포트 |
| `@engine/authoring/editor/scene` | `@engine/editor-scene` | 씬 편집 |
| `@engine/authoring/editor/world` | `@engine/editor-world` | 월드 편집 |
| `@engine/authoring/editor/terrain` | `@engine/editor-terrain` | 지형 편집 |
| `@engine/authoring/editor/material` | `@engine/editor-material` | 머티리얼 편집 |
| `@engine/authoring/editor/shader` | `@engine/editor-shader` | 셰이더 편집 |
| `@engine/authoring/editor/animation` | `@engine/editor-animation` | 애니메이션 편집 |
| `@engine/authoring/editor/vfx` | `@engine/editor-vfx` | VFX 편집 |
| `@engine/authoring/editor/ui` | `@engine/editor-ui` | UI 편집 |
| `@engine/authoring/editor/asset` | `@engine/editor-asset` | 에셋 편집 |
| `@engine/authoring/editor/graph` | `@engine/editor-graph` | 선언 그래프 편집 |
| `@engine/authoring/editor/behavior` | `@engine/editor-behavior` | AI 행동 편집 |
| `@engine/authoring/editor/cinematic` | `@engine/editor-cinematic` | 시네마틱 편집 |
| `@engine/authoring/editor/inspector` | `@engine/editor-inspector` | 속성 인스펙터 |
| `@engine/authoring/editor/hierarchy` | `@engine/editor-hierarchy` | 계층 및 관계 탐색 |
| `@engine/authoring/editor/gizmo` | `@engine/editor-gizmo` | 변환 도구 |
| `@engine/authoring/editor/history` | `@engine/editor-history` | Undo, Redo |
| `@engine/authoring/editor/collaboration` | `@engine/editor-collaboration` | 공동 편집 |
| `@engine/authoring/editor/extension` | `@engine/editor-extension` | 에디터 확장 |

에디터 화면의 시각적 참고 자료로 [The Hideout](https://www.behance.net/gallery/146887891/The-Hideout-Unreal-Engine-5)을 살펴볼 수 있다.

## Testing & Observability

**현재 범위** — [규칙 판정과 상태 변경 추적](../../scripts/inspect-game.ts), [GPU 구간 계측](../../src/three/diagnostics.ts), [화면 비교](../../tests/pixels.mjs)가 있다. 아래 WASM SIMD 실행 계획과 테스트 DSL은 출력 형식과 문법의 예시다.

선언이 어떤 상태를 읽고 쓰는지, 어떤 최적화를 거쳐 어디서 실행되는지 보여준다. SQL의 `EXPLAIN`처럼 실행 계획을 조회하고, 기대 동작도 데이터로 선언한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/devtools/testing` | `@engine/testing` | 테스트 프레임워크 |
| `@engine/devtools/benchmark` | `@engine/benchmark` | 성능 벤치마크 |
| `@engine/devtools/load-test` | `@engine/load-test` | 대규모 엔티티 부하 테스트 |
| `@engine/devtools/tracing` | `@engine/tracing` | 실행 흐름 추적 |
| `@engine/devtools/metrics` | `@engine/metrics` | 성능 지표 |
| `@engine/devtools/logging` | `@engine/logging` | 구조화된 로그 |
| `@engine/devtools/debugger` | `@engine/debugger` | 게임 선언 디버깅 |
| `@engine/devtools/profiler` | `@engine/profiler` | CPU, 메모리, 실행 시간 측정 |
| `@engine/devtools/explain` | `@engine/explain` | 실행 계획 분석 |
| `@engine/devtools/testing/unit` | `@engine/unit-test` | 기본 연산 테스트 |
| `@engine/devtools/testing/integration` | `@engine/integration-test` | 시스템 통합 테스트 |
| `@engine/devtools/testing/property` | `@engine/property-test` | 속성 기반 테스트 |
| `@engine/devtools/testing/composition` | `@engine/composition-test` | 합성 규칙 검증 |
| `@engine/devtools/testing/simulation` | `@engine/simulation-test` | 시뮬레이션 테스트 |
| `@engine/devtools/testing/determinism` | `@engine/determinism-test` | 결정론 검증 |
| `@engine/devtools/testing/visual` | `@engine/visual-test` | 이미지 기반 회귀 테스트 |
| `@engine/devtools/inspector/ecs` | `@engine/ecs-inspector` | ECS 데이터 관측 |
| `@engine/devtools/inspector/graph` | `@engine/graph-inspector` | 의존성 그래프 관측 |
| `@engine/devtools/inspector/frame` | `@engine/frame-debugger` | 렌더 프레임 분석 |
| `@engine/devtools/inspector/event` | `@engine/event-inspector` | 이벤트 추적 |
| `@engine/devtools/inspector/effect` | `@engine/effect-inspector` | 상태 변경 원인 추적 |
| `@engine/devtools/profiler/memory` | `@engine/memory-profiler` | 메모리 프로파일링 |
| `@engine/devtools/profiler/gpu` | `@engine/gpu-profiler` | GPU 프로파일링 |

### 실행 계획 예시

```ts
explain(MovementSystem);
```

```text
System: MovementSystem

Reads:
  Velocity
  DeltaTime

Writes:
  Position

Execution:
  Backend: WASM SIMD
  Storage: Structure of Arrays
  Batch size: 1024
  Parallelizable: true

Optimizations:
  Loop fusion
  Query specialization
  Bounds check elimination
```

### 시뮬레이션 테스트 예시

```ts
test(
    name("Health regeneration"),

    given(
        health(50),
        regeneration(5, seconds(1)),
    ),

    advanceTime(seconds(3)),

    expect(
        equal(health(self), 65),
    ),
);
```

## AI-Native

**현재 범위** — [등록 기능](../../works/library.ts)을 [game:inspect](../../scripts/inspect-game.ts)의 --catalog로 조회하고 --ir와 --trace로 확장 결과와 실행을 확인할 수 있다. AI가 직접 생성·평가·수정하는 실행 경로는 미확인이다.

사람과 AI가 같은 [기능 등록소](#authoring)에서 패키지, 함수와 입출력 스키마를 조회한다. AI가 기능을 검색하고 입출력 타입과 합성 제약을 확인한 뒤 게임을 구성하도록 한다. 검증 결과와 벤치마크를 다음 기능 탐색에 활용한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/authoring/ai` | `@engine/ai-authoring` | AI 기반 게임 선언 생성 |
| `@engine/authoring/ai/schema-export` | `@engine/schema-export` | AI용 기능 명세 |
| `@engine/authoring/ai/tool-protocol` | `@engine/tool-protocol` | AI 도구 호출 규격 |
| `@engine/authoring/ai/mcp` | `@engine/mcp` | MCP 기반 엔진 조작 |
| `@engine/authoring/ai/game-generator` | `@engine/game-generator` | 게임 구성 생성 |
| `@engine/authoring/ai/asset-generator` | `@engine/asset-generator` | 절차적 에셋 구성 생성 |
| `@engine/authoring/ai/level-generator` | `@engine/level-generator` | 레벨 구성 생성 |
| `@engine/authoring/ai/auto-validation` | `@engine/auto-validation` | 자동 검증 |
| `@engine/authoring/ai/auto-testing` | `@engine/auto-testing` | 자동 테스트 생성 |
| `@engine/authoring/ai/auto-optimization` | `@engine/auto-optimization` | 자동 최적화 탐색 |
| `@engine/authoring/ai/auto-repair` | `@engine/auto-repair` | 선언 오류 수정 |
| `@engine/authoring/ai/game-evaluation` | `@engine/game-evaluation` | 게임 품질 및 상태 평가 |
| `@engine/authoring/ai/knowledge` | `@engine/knowledge` | 엔진 기능과 사용 사례 축적 |

```ts
describe(capabilities());
search("realistic snow deformation");
validate(Game);
compile(Game);
benchmark(Game);
```

## 검증 예시

초기 체력 50에서 매초 5씩 회복하는 규칙을 네 가지 형식으로 작성한다. 첫 회복은 1초에 발생하고 3초 직후의 체력은 모두 65여야 한다. 이벤트 시각과 상태 변경 기록도 비교한다.
