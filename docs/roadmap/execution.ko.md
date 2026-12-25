# 컴파일러와 월드 실행

[장기 로드맵](README.md) · [상위 도메인](domains.ko.md) · [단계별 목표](phases.ko.md)

선언에서 데이터 의존성과 효과를 읽어 실행 순서를 정한다. 월드가 커져도 좌표와 시간, 엔티티 간 관계의 의미를 보존한다.

[Compiler](#compiler) · [Runtime](#runtime) · [Backend](#backend) · [World](#world)

각 영역의 **현재 범위**는 [2026-12-19 구현 조사](README.md#구현-현황)를 기준으로 한다. 표의 `@engine/` 경로는 엔진이 제공할 기능을 분류한 설계안이다. 코드 예시는 목표 문법을 보여 준다.

## Compiler

**현재 범위** — [compileGame](../../packages/engine/src/composition/simulation.ts)이 입력을 검증하고 [실행 계획](../../packages/engine/src/composition/plan.ts)을 만든다. 슬롯·질의·의존성을 미리 계산한다. 게임 선언에서 WASM이나 WGSL을 생성하는 경로는 미확인이다.

선언을 공통 중간 표현(IR)으로 변환하고 타입, 참조, 읽기·쓰기 범위와 부수 효과를 분석한다. 실행 계획에서 문제가 생기면 원본 선언까지 추적할 수 있어야 한다.

[오류 처리](language.ko.md#오류-처리)에서는 각 연산이 낼 수 있는 오류와 처리 후 남는 오류를 분석한다. 예를 들어 분모가 상수 0이면 컴파일 단계에서 원본 경로를 보고하고, 입력에 따라 0이 될 수 있으면 실행 계획에 검사와 실패 경로를 남긴다. 최적화 후에도 오류 발생 순서와 복구 범위를 보존한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/compiler/ir` | `@engine/ir` | 공통 중간 표현 |
| `@engine/compiler/pipeline` | `@engine/compiler` | 컴파일 파이프라인 |
| `@engine/compiler/parser` | `@engine/parser` | 외부 선언 형식 해석 |
| `@engine/compiler/semantic` | `@engine/semantic` | 선언의 의미 분석 |
| `@engine/compiler/typechecker` | `@engine/typechecker` | 타입 및 합성 적합성 검증 |
| `@engine/compiler/resolver` | `@engine/resolver` | 심볼, 참조, 패키지 해석 |
| `@engine/compiler/normalizer` | `@engine/normalizer` | 선언 정규화 및 평탄화 |
| `@engine/compiler/dependency` | `@engine/dependency` | 의존성 그래프 생성 |
| `@engine/compiler/effect-analysis` | `@engine/effect-analysis` | 읽기·쓰기·부수 효과 분석 |
| `@engine/compiler/optimizer` | `@engine/optimizer` | 연산 및 실행 구조 최적화 |
| `@engine/compiler/planner` | `@engine/planner` | 물리적 실행 계획 생성 |
| `@engine/compiler/incremental` | `@engine/incremental` | 증분 컴파일 |
| `@engine/compiler/declaration-diff` | `@engine/reconciler` | 이전 선언과 새로운 선언 비교 |
| `@engine/compiler/sourcemap` | `@engine/sourcemap` | 원본 선언과 실행 코드 연결 |
| `@engine/compiler/linker` | `@engine/linker` | 패키지 및 모듈 연결 |
| `@engine/compiler/cache` | `@engine/compiler-cache` | 컴파일 결과 캐싱 |
| `@engine/compiler/codegen/js` | `@engine/codegen-js` | JavaScript 실행 코드 생성 |
| `@engine/compiler/codegen/wasm` | `@engine/codegen-wasm` | WASM 실행 코드 생성 |
| `@engine/compiler/codegen/wgsl` | `@engine/codegen-wgsl` | GPU 셰이더 및 컴퓨트 코드 생성 |

### 최적화 후보

| 영역 | 최적화 |
| --- | --- |
| 표현식 | Constant Folding, Constant Propagation |
| 연산 | Common Subexpression Elimination |
| 코드 | Dead Code Elimination, Inlining |
| 반복 | Loop Fusion, Loop Fission |
| 메모리 | Lifetime Analysis, Resource Aliasing |
| 데이터 | SoA 변환, Hot/Cold Splitting |
| 시스템 | 읽기·쓰기 분석, 병렬 실행 |
| GPU | 셰이더 특수화, 커널 합성 |
| 변경 | 증분 컴파일, Dirty Tracking |
| 실행 | 배치 처리, 불필요한 시스템 제거 |

## Runtime

**현재 범위** — [실행 인스턴스](../../packages/engine/src/composition/simulation.ts)마다 수치 열과 시계, 난수, 예약 상태가 독립적이다. [예약 큐](../../packages/engine/src/composition/schedule.ts)는 같은 시각의 순서를 유지한다. 병행 선언을 CPU 병렬 처리로 해석하지 않는다.

컴파일된 실행 계획에 따라 데이터를 연속으로 배치하고 변경된 부분만 갱신한다. 대규모 엔티티를 처리할 때 캐시 지역성, 객체 할당과 GC, 개별 함수 호출 수, CPU와 GPU 사이의 전송량을 측정한다. SIMD와 멀티코어를 활용할 때도 필요한 실행 순서와 재현성을 지킨다.

[실패 시 상태 확정 규칙](../guides/architecture/error-model.ko.md#상태와-출력의-확정)을 명령 버퍼, 이벤트 버퍼, 변경 추적과 재생에 함께 적용한다. 실패한 작업이 남긴 변경과 다음 입력에 전달되는 결과를 구분해 검사한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/runtime/lifecycle` | `@engine/runtime` | 엔진 실행 및 생명주기 관리 |
| `@engine/runtime/clock` | `@engine/clock` | 게임 시간, 실제 시간, 고정 시간 |
| `@engine/runtime/loop` | `@engine/loop` | Fixed Update, Variable Update |
| `@engine/runtime/memory` | `@engine/memory` | 메모리 풀, Arena, Buffer, 정렬 |
| `@engine/runtime/scheduler` | `@engine/scheduler` | 시스템 실행 스케줄링 |
| `@engine/runtime/jobs` | `@engine/jobs` | 작업 분할 및 병렬 실행 |
| `@engine/runtime/command-buffer` | `@engine/command-buffer` | 지연된 상태 변경 |
| `@engine/runtime/event-buffer` | `@engine/event-buffer` | 타입별 이벤트 일괄 처리 |
| `@engine/runtime/change-tracking` | `@engine/change-tracking` | 컴포넌트 변경 추적 |
| `@engine/runtime/determinism` | `@engine/determinism` | 결정론적 시뮬레이션 |
| `@engine/runtime/replay` | `@engine/replay` | 입력 및 상태 기록·재생 |
| `@engine/runtime/ecs/model` | `@engine/ecs` | Entity Component System |
| `@engine/runtime/ecs/archetype` | `@engine/archetype` | Archetype 기반 데이터 저장 |
| `@engine/runtime/ecs/storage` | `@engine/storage` | SoA, AoSoA, Chunk Storage |

## Backend

[렌더러](../../src/three/renderer.ts)는 WebGPU와 WebGL 2를 지원하고 [월드 생성기](../../src/host/worker.ts)는 워커에 작업을 보낸다. 아래 목록은 원안의 실행 환경 후보만 재배치한 것으로, 현재 지원하는 백엔드와 일대일로 대응하지 않는다.

런타임이 정한 작업을 장치에서 어떻게 수행할지 담당한다. 예를 들어 [물리](motion.ko.md#physics)는 입자의 운동을, [VFX](motion.ko.md#vfx)는 방출과 외형을 정한다. WebGPU 구현은 버퍼 배치와 연산을 맡는다. 지원 장치를 바꿔도 게임 규칙을 다시 작성할 필요가 없어야 한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/backend/platform` | `@engine/platform` | 브라우저, Node.js, 운영 환경 추상화 |
| `@engine/backend/wasm` | `@engine/wasm` | WASM 실행 환경 |
| `@engine/backend/cpu/worker` | `@engine/worker` | Web Worker 관리 |
| `@engine/backend/cpu/shared-memory` | `@engine/shared-memory` | SharedArrayBuffer, Atomics |
| `@engine/backend/cpu/simd` | `@engine/simd` | 벡터화 연산 |
| `@engine/backend/webgpu/device` | `@engine/gpu` | WebGPU 장치 및 리소스 추상화 |
| `@engine/backend/webgpu/compute` | `@engine/compute` | GPU Compute |
| `@engine/backend/webgpu/memory` | `@engine/gpu-memory` | GPU 메모리 관리 |
| `@engine/backend/webgpu/buffer` | `@engine/gpu-buffer` | Uniform, Storage, Vertex Buffer |
| `@engine/backend/webgpu/texture` | `@engine/texture` | 텍스처 생성 및 관리 |
| `@engine/backend/webgpu/sampler` | `@engine/sampler` | 텍스처 샘플링 |
| `@engine/backend/webgpu/pipeline` | `@engine/pipeline` | 그래픽스 파이프라인 캐싱 |
| `@engine/backend/webgpu/rendering` | `@engine/gpu-driven` | GPU 기반 렌더링 및 컬링 |
| `@engine/backend/webgpu/particles` | `@engine/gpu-particles` | GPU 파티클 |

## World

**현재 범위** — [월드 조합](../../packages/engine/src/composition/world.ts)에 정적 섹션과 게임 규칙을 넣을 수 있다. [연결 가능한 채널](../../packages/engine/src/composition/frame.ts)은 대기 밀도·구름량·태양 방위각과 고도·블룸·노출이다. 엔티티의 동적 스트리밍은 미확인이다.

계층적 변환과 공간 인덱스로 엔티티의 위치와 가시성을 계산한다. 대규모 월드에서는 원점 이동(Floating Origin), 비동기 씬 로딩과 엔티티 스트리밍을 조합한다.

| 도메인 경로 | 기존 후보명 | 주요 기능 |
| --- | --- | --- |
| `@engine/world/composition` | `@engine/world` | 게임 세계 정의 및 관리 |
| `@engine/world/entity` | `@engine/entity` | 엔티티 선언 및 생성 |
| `@engine/world/component` | `@engine/component` | 컴포넌트 정의 |
| `@engine/world/system` | `@engine/system` | 시스템 선언 및 합성 |
| `@engine/world/prefab` | `@engine/prefab` | 재사용 가능한 엔티티 구성 |
| `@engine/world/scene` | `@engine/scene` | 씬 및 레벨 구성 |
| `@engine/world/transform` | `@engine/transform` | 위치, 회전, 크기 |
| `@engine/world/hierarchy` | `@engine/hierarchy` | 부모·자식 관계 |
| `@engine/world/tags` | `@engine/tags` | 엔티티 태그 및 분류 |
| `@engine/world/coordinates` | `@engine/coordinates` | 좌표계 및 좌표 변환 |
| `@engine/world/large-world` | `@engine/large-world` | 대규모 월드, 부동소수점 정밀도 |
| `@engine/world/lod` | `@engine/lod` | 거리 기반 상세도 관리 |
| `@engine/world/visibility` | `@engine/visibility` | 가시성 및 관심 영역 |
| `@engine/world/streaming` | `@engine/streaming` | 월드 및 청크 스트리밍 |
| `@engine/world/partition` | `@engine/partition` | 월드 분할 |
| `@engine/world/spatial` | `@engine/spatial` | 공간 조회 및 검색 |
| `@engine/world/spatial/bvh` | `@engine/bvh` | Bounding Volume Hierarchy |
| `@engine/world/spatial/octree` | `@engine/octree` | 3차원 공간 분할 |
| `@engine/world/spatial/grid` | `@engine/grid` | 격자 기반 공간 관리 |

```ts
const World = world(
    coordinates(largeWorld()),
    partition(chunks(meters(512))),
    streaming(radius(km(5))),
    visibility(distanceBased()),
);
```

## 검증 예시

같은 입력과 시드로 단일 스레드와 병렬 계획을 실행한다. 결정론을 요구한 상태와 이벤트 순서를 대조하고, 처리 시간과 할당량은 따로 기록한다.
