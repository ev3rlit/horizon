# **Everlight Engine — AAA Real-Time Rendering Architecture Proposal**

**AAA 실시간 렌더링 아키텍처 및 기술 발전 로드맵**

| 항목         | 내용                          |
| ---------- | --------------------------- |
| 대상         | Everlight Engine            |
| 기술 기반      | TypeScript, WebGPU, WGSL    |
| 프로그래밍 패러다임 | 선언형, 함수 합성, 데이터 중심          |
| 렌더링 목표     | AAA급 실시간 렌더링                |
| 시각적 레퍼런스   | Death Stranding, BLACK SAND |
| 아키텍처 방향    | 독립적인 렌더링 기술의 합성, 교체, 확장     |
| 개발 범위      | 렌더링 기반부터 대규모 월드 최적화까지       |
| 문서 성격      | 아키텍처 및 구현 방향 제안서            |

# **1. 비전 및 설계 철학**

Everlight의 렌더링 시스템은 특정 장르나 아트 스타일에 종속되지 않으면서 AAA 수준의 시각적 결과물을 만들어낼 수 있는 범용 렌더링 기반을 제공한다.

렌더링 기능의 개수나 알고리즘의 복잡성을 경쟁력으로 삼지 않는다. 새로운 렌더링 기술을 자연스럽게 도입하고, 기존 기술과 합성하며, 결과와 비용을 관측하고, 지속적으로 발전시킬 수 있는 구조 자체를 경쟁력으로 삼는다.

Death Stranding은 시각적 품질과 자연환경 표현의 목표이며, BLACK SAND는 제한된 연산 자원으로 높은 시각적 충실도를 달성하는 기술적 레퍼런스다. 두 사례의 구현 방식을 그대로 복제하는 것이 목적은 아니다.

## **1.1 렌더링 헌법**

ARTICLE I

## **Visual Fidelity**

시각적 충실도

엔진은 AAA 수준의 시각적 충실도를 지향하며, 구현의 편의성이 시각적 표현의 상한을 결정해서는 안 된다.

ARTICLE II

## **Perceptual Efficiency**

지각적 효율성

연산 자원은 인간이 인지하는 시각적 가치에 비례하여 사용한다. 연산의 복잡성이 아니라 지각되는 시각적 충실도를 극대화한다.

ARTICLE III

## **Physical Coherence**

물리적 일관성

빛, 대기, 물, 지형, 재질은 고립된 시각 효과가 아니라 서로 영향을 주고받는 일관된 세계를 구성해야 한다.

ARTICLE IV

## **Compositional Rendering**

합성 가능한 렌더링

렌더링 기술은 독립적으로 구성하고 도입하며 제거하고 교체할 수 있어야 한다.

ARTICLE V

## **Observable Rendering**

관측 가능한 렌더링

최종 이미지뿐 아니라 렌더링을 구성하는 데이터, 의존성, 중간 결과 및 연산 비용을 관측할 수 있어야 한다.

## **1.2 아키텍처 설계 원칙**

| 원칙                | 요구사항                                 |
| ----------------- | ------------------------------------ |
| Declarative       | 렌더링 구성과 의존성을 선언적으로 표현한다.             |
| Composable        | 독립적인 렌더링 기능을 합성할 수 있다.               |
| Data-Oriented     | GPU에서 효율적으로 접근할 수 있는 데이터 구조를 사용한다.   |
| GPU-Driven        | 가능한 대규모 반복 작업을 GPU에서 처리한다.           |
| Dependency-Driven | 명시적인 리소스 의존성을 기반으로 실행 순서를 결정한다.      |
| Multi-Rate        | 모든 렌더링 작업이 동일한 주기로 실행될 필요는 없다.       |
| Multi-Resolution  | 모든 렌더링 작업이 동일한 해상도로 실행될 필요는 없다.      |
| Extensible        | 엔진 코어를 수정하지 않고 새로운 렌더링 기능을 추가할 수 있다. |
| Inspectable       | 인간과 AI가 동일한 렌더링 정보를 조회할 수 있다.        |
| Capability-Aware  | GPU와 실행 환경의 지원 기능에 따라 적절한 구현을 선택한다.  |

특히 선언형 프로그래밍을 지원한다는 것이 GPU 내부의 모든 연산을 순수 함수로 구현해야 한다는 의미는 아니다.

외부 인터페이스와 실행 계획은 선언적이어야 하지만, 내부 구현에서는 가변 GPU Buffer, Compute Shader, Command Encoding 등 하드웨어에 적합한 방식을 자유롭게 사용한다.

# **2. 전체 렌더링 아키텍처**

## **2.1 아키텍처 개요**

관측성은 최종 출력에만 적용되는 단계가 아니라 모든 렌더링 계층을 가로지르는 독립적인 기능이다.

전체 구조는 크게 다음 계층으로 구분한다.

| 계층              | 책임                    |
| --------------- | --------------------- |
| Declaration     | 사용자 렌더링 요구사항 표현       |
| Render IR       | 선언을 분석 가능한 중간 표현으로 변환 |
| Render Compiler | 검증, 의존성 분석, 실행 계획 생성  |
| Render Graph    | 패스 및 리소스 생명주기 관리      |
| GPU Scene       | 월드 데이터를 GPU 친화적으로 표현  |
| GPU Resource    | GPU 메모리와 리소스 관리       |
| Shader System   | 셰이더 합성 및 파이프라인 생성     |
| Render Features | 독립적인 렌더링 기술 제공        |
| Backend         | WebGPU 명령 인코딩 및 제출    |
| Observability   | 모든 계층의 상태 및 비용 관측     |

## **2.2 패키지 구성 제안**

```plaintext
packages/
  render/
    core/
    ir/
    compiler/
    graph/
    resource/
    shader/
    backend-webgpu/
    scene/
    geometry/
    material/
    lighting/
    shadow/
    terrain/
    atmosphere/
    cloud/
    water/
    weather/
    particle/
    surface/
    reflection/
    gi/
    temporal/
    post/
    streaming/
    virtual-texture/
    virtual-geometry/
    diagnostics/
    profiling/
```

위 구조는 논리적 책임을 표현하기 위한 제안이며, 모든 디렉터리를 독립적인 npm 패키지로 분리할 필요는 없다.

패키지 분리는 실제 의존성, 변경 주기, 독립적인 배포 및 테스트 필요성에 따라 결정한다.

핵심은 `terrain`, `water`, `cloud`와 같은 기능 패키지가 서로의 내부 구현에 직접 종속되지 않고, 명시적인 리소스 계약을 통해 협력하는 것이다.

## **2.3 멀티 월드와 렌더링의 관계**

Everlight의 멀티 월드 구조를 고려하여 시뮬레이션 월드와 렌더링 뷰를 분리한다.

- 하나의 월드에 여러 카메라와 렌더링 뷰를 구성할 수 있다.
- 월드마다 서로 다른 렌더링 파이프라인을 사용할 수 있다.
- 시뮬레이션 주기와 렌더링 주기를 독립적으로 운영한다.
- 월드가 일시 정지되어도 카메라 이동과 에디터 렌더링은 가능해야 한다.
- 메시, 텍스처, 셰이더 등의 불변 에셋은 월드 간 공유할 수 있다.
- Temporal History, Depth Buffer 등 뷰 종속 데이터는 독립적으로 관리한다.
- 렌더러가 없는 Headless World도 지원한다.

이 구조를 통해 게임 실행, 에디터 프리뷰, 미니맵, 포털, 반사 카메라, 멀티 월드 시뮬레이션 등을 동일한 기반으로 표현할 수 있다.

# **3. 전체 기술 로드맵**

**P0**

**Foundation**

Render Graph · GPU Resource · Shader · Observability

**P1**

**Physical Rendering**

PBR · HDR · Lighting · GPU Geometry

**P2**

**Living Environment**

Terrain · Atmosphere · Water · Temporal

**P3**

**Interactive World**

Weather · Deformation · GI · Reflection

**P4**

**Massive World**

Streaming · Virtual Texture · Virtual Geometry

| 단계 | 핵심 목표      | 주요 기술                                            |
| -- | ---------- | ------------------------------------------------ |
| P0 | 렌더링 아키텍처   | Render Graph, GPU Resource, Shader System        |
| P0 | 관측 및 분석    | Debug View, GPU Profiling, Resource Inspection   |
| P1 | 물리 기반 렌더링  | PBR, HDR, IBL, Shadow                            |
| P1 | 대규모 지오메트리  | GPU Culling, Instancing, LOD                     |
| P2 | 자연환경       | Terrain, Atmosphere, Cloud, Water                |
| P2 | 시간축 렌더링    | Motion Vector, TAA, Temporal Upscaling           |
| P3 | 환경 상호작용    | Weather, Particle Collision, Terrain Deformation |
| P3 | 고급 광원 처리   | GI, Reflection, Volumetric Lighting              |
| P4 | 대규모 월드 최적화 | Streaming, Virtual Texture, Virtual Geometry     |

P0\~P4는 기술적 의존성과 기반 구축 우선순위를 나타낸다. 반드시 한 단계의 모든 기술이 완료되어야 다음 단계로 넘어갈 수 있다는 의미는 아니다.

예를 들어 Motion Vector를 실제로 활용하는 TAA는 P2에서 구현하더라도, 이전 프레임의 Transform을 보존하는 데이터 구조는 P0부터 고려해야 한다.

# **4. P0 — 렌더링 아키텍처**

P0는 이후 도입되는 모든 렌더링 기술의 기반이다. 개별 그래픽 효과보다 확장성과 실행 구조에 집중한다.

## **4.1 Render Graph**

Render Graph는 렌더링 작업과 리소스 의존성을 표현하는 방향성 비순환 그래프(DAG)다.

각 렌더링 기능은 실행 순서를 직접 통제하지 않고, 필요한 입력과 생성하는 출력을 선언한다. Render Graph Compiler가 이를 분석하여 유효한 실행 계획을 생성한다.

렌더링 패스가 직접 연결되는 것이 아니라 입력과 출력 리소스를 통해 의존성을 형성한다.

### **Render Pass 유형**

| 유형            | 역할                |
| ------------- | ----------------- |
| Raster Pass   | 메시와 프리미티브 래스터화    |
| Compute Pass  | GPU 기반 범용 병렬 연산   |
| Copy Pass     | GPU 리소스 간 데이터 복사  |
| Upload Pass   | CPU에서 GPU로 데이터 전송 |
| Readback Pass | GPU 결과를 CPU로 회수   |
| Resolve Pass  | MSAA 등의 결과 해석     |
| Present Pass  | 최종 렌더링 결과 출력      |

### **선언형 Pass 인터페이스**

```typescript
const depthPass = render.pass(
  "geometry.depth",

  pass.raster(),

  pass.read(scene.instances),
  pass.read(scene.geometry),
  pass.read(view.camera),

  pass.write(resources.depth),

  pass.pipeline(pipelines.depth),

  pass.drawIndirect(resources.visibleDraws)
);
```

이는 목표 API의 개념적 예시다. 실제 함수 이름과 타입은 기존 Everlight의 선언 및 IR 체계에 맞추어 결정한다.

### **Render Graph Compiler의 책임**

| 기능                    | 설명                        |
| --------------------- | ------------------------- |
| Dependency Resolution | 읽기·쓰기 관계로 실행 순서 결정        |
| Cycle Detection       | 순환 의존성 검출                 |
| Resource Validation   | 포맷, 접근 권한, 크기, 사용 목적 검증   |
| Dead Pass Elimination | 최종 출력에 기여하지 않는 불필요한 패스 제거 |
| Lifetime Analysis     | 리소스의 최초·최종 사용 시점 분석       |
| Resource Reuse        | 생명주기가 겹치지 않는 호환 리소스 재사용   |
| Capability Validation | 실행 장치의 기능 및 제한 확인         |
| Plan Caching          | 구조가 동일한 실행 계획 재사용         |
| Diagnostics           | 패스별 의존성과 실행 계획 조회         |

외부 출력, Readback, 영속 리소스 변경 등 부수 효과를 가진 패스는 단순히 화면 출력에 연결되지 않았다는 이유로 제거해서는 안 된다.

WebGPU에서는 리소스 동기화의 상당 부분을 API가 관리하므로, Vulkan과 같은 명시적 Barrier 시스템을 그대로 재현할 필요는 없다. 또한 그래프상 독립적인 패스가 존재하더라도 실제 GPU 병렬 실행이 보장되는 것은 아니다.

## **4.2 GPU Resource System**

GPU 리소스를 단순한 WebGPU 객체가 아니라 엔진에서 추적하고 분석할 수 있는 논리적 리소스로 표현한다.

### **리소스 유형**

| 리소스             | 용도                        |
| --------------- | ------------------------- |
| Vertex Buffer   | 정점 데이터                    |
| Index Buffer    | 인덱스 데이터                   |
| Uniform Buffer  | 카메라, 상수, 설정 데이터           |
| Storage Buffer  | GPU Scene, 파티클, 가변 데이터    |
| Indirect Buffer | GPU가 결정한 Draw/Dispatch 명령 |
| Texture 2D      | 일반 텍스처 및 Render Target    |
| Texture 3D      | 체적 데이터, LUT               |
| Texture Array   | 다수의 동일 규격 텍스처             |
| Cube Texture    | 환경 반사, Sky                |
| Depth Texture   | 깊이 및 차폐 정보                |
| Sampler         | 텍스처 샘플링 정책                |
| Query Set       | 지원되는 GPU 실행 시간 측정         |

### **리소스 생명주기**

생명주기가 겹치지 않는 AO와 Fog Temp는 규격 및 사용 조건이 호환된다면 동일한 물리적 리소스를 재사용할 수 있다.

리소스의 수명은 다음과 같이 분류한다.

| 수명         | 설명                   | 예시                         |
| ---------- | -------------------- | -------------------------- |
| Transient  | 프레임 또는 그래프 실행 중에만 존재 | 임시 AO Texture              |
| Frame      | 현재 프레임 동안 유지         | Scene Depth                |
| History    | 여러 프레임에 걸쳐 유지        | TAA History                |
| Persistent | 명시적으로 제거하기 전까지 유지    | Terrain Heightfield        |
| External   | 외부에서 제공되는 리소스        | Swapchain Texture          |
| Streamed   | 필요에 따라 로드·퇴거         | Terrain Tile, Texture Page |

WebGPU는 명시적인 GPU Heap Aliasing을 일반적으로 제공하지 않으므로, 초기 구현은 호환되는 Buffer와 Texture의 풀링 및 재사용을 중심으로 한다.

### **리소스 선언 예시**

```typescript
const sceneDepth = resource.texture(
  "scene.depth",

  texture.format("depth32float"),
  texture.size(view.extent()),

  texture.usage(
    usage.renderAttachment(),
    usage.sampled()
  ),

  lifetime.frame()
);

const temporalHistory = resource.texture(
  "temporal.history",

  texture.format("rgba16float"),
  texture.size(view.outputExtent()),

  lifetime.history(2)
);
```

### **필수 관리 기능**

- GPU 리소스 식별자 및 Handle 검증
- GPU Device별 리소스 소유권 관리
- Buffer 및 Texture Pool
- Staging Buffer 관리
- 프레임별 Upload Budget
- 비동기 Readback
- 참조 및 수명 추적
- Device Lost 복구
- 리소스 메모리 사용량 추정
- 장치 기능 및 제한 조회

GPU 리소스 사용량은 실제 VRAM 상주량과 구분해야 한다. WebGPU에서 직접 확인할 수 없는 물리 메모리 정보는 추정치로 표시한다.

## **4.3 Shader System**

셰이더 시스템은 WGSL 코드를 단순히 로드하는 기능을 넘어, 재사용 가능한 셰이더 모듈과 파이프라인 구성 요소를 제공한다.

### **셰이더 계층**

```plaintext
Shader System
  ├─ Math
  ├─ Sampling
  ├─ Noise
  ├─ Coordinate Transform
  ├─ Geometry
  ├─ Material
  ├─ BRDF
  ├─ Lighting
  ├─ Atmosphere
  ├─ Volume
  ├─ Temporal
  └─ Post Processing
```

셰이더 모듈은 다음과 같은 공통 계약을 제공한다.

| 계약           | 내용                          |
| ------------ | --------------------------- |
| Inputs       | 필요한 데이터 및 타입                |
| Outputs      | 생성하는 데이터 및 타입               |
| Bindings     | Buffer, Texture, Sampler 선언 |
| Dependencies | 참조하는 셰이더 모듈                 |
| Entry Points | Vertex, Fragment, Compute   |
| Constants    | 파이프라인 생성 시 결정되는 상수          |
| Capabilities | 필요한 GPU 기능                  |
| Diagnostics  | 컴파일 오류와 모듈별 정보              |

### **선언형 셰이더 합성**

```typescript
const terrainMaterial = shader.compose(
  shader.vertex(
    vertex.transform(),
    vertex.worldPosition(),
    vertex.worldNormal()
  ),

  shader.fragment(
    surface.triplanar(),
    surface.detailNormal(),
    surface.layeredMaterial(),

    brdf.ggx(),
    lighting.imageBased()
  )
);
```

이 구조는 WGSL 자체의 모듈 시스템을 의미하지 않는다. 엔진이 모듈 의존성을 분석하고 WGSL 소스와 Binding Layout을 생성하는 별도의 합성 계층을 제공한다는 의미다.

### **Shader Pipeline Cache**

파이프라인 생성 비용과 런타임 끊김을 최소화하기 위해 다음을 지원한다.

- Shader Module Cache
- Render Pipeline Cache
- Compute Pipeline Cache
- Bind Group Layout Cache
- Material Variant 관리
- 비동기 Pipeline 생성
- 예상 Variant 사전 준비
- Hot Reload
- 컴파일 오류 위치 추적

셰이더 합성이 무제한 Variant 생성으로 이어지지 않도록 정적 특성과 동적 파라미터를 구분한다.

## **4.4 Multi-Rate Render Scheduling**

BLACK SAND의 하늘 갱신 사례처럼 렌더링 작업의 실행 주기를 독립적으로 선언할 수 있어야 한다.

| 갱신 정책           | 설명                   |
| --------------- | -------------------- |
| Every Frame     | 매 프레임 실행             |
| Fixed Frequency | 지정된 빈도로 실행           |
| On Change       | 입력이 변경될 때 실행         |
| On Demand       | 소비자가 필요로 할 때 실행      |
| Budgeted        | 정해진 비용 또는 작업량 내에서 실행 |
| Incremental     | 여러 프레임으로 작업을 분할      |
| Once            | 초기화 또는 베이킹 시 실행      |

```typescript
atmosphere.sky(
  update.frequency(8),

  update.incremental(
    work.partition("strips")
  ),

  temporal.interpolate(),
  resource.bufferCount(3)
);
```

### **하늘의 분할 갱신과 보간**

완성된 두 개의 하늘 데이터를 보간하는 동안 세 번째 데이터를 여러 프레임에 걸쳐 생성한다.

갱신 정책은 하늘 전용 기능이 아니라 GI Probe, Reflection Probe, Cloud Shadow, Terrain Update 등에서도 재사용 가능한 범용 렌더링 기능으로 제공한다.

단, 부분적으로 생성된 데이터가 소비자에게 노출되지 않도록 리소스 버전과 완료 상태를 관리해야 한다.

## **4.5 Multi-Resolution Rendering**

렌더링 효과마다 서로 다른 공간 해상도를 선언할 수 있도록 한다.

### **렌더링 해상도 및 픽셀 비용**

출력 해상도

1080p1440p4K

렌더링 해상도 비율

Full1/21/31/4

출력

## **3840 × 2160**

8.29 MP

효과 렌더링

## **1280 × 720**

0.92 MP

픽셀 수 기준의 이론적 감소량이다. 실제 GPU 실행 시간은 샘플 수, 메모리 접근, 업스케일링 비용 등에 따라 달라진다.

```typescript
volume.groundFog(
  resolution.scale(1 / 3),

  sampling.rayMarch(32),

  upscale.depthAware()
);
```

지원해야 할 해상도 정책은 Full, Half, Quarter, Fixed, Relative, Dynamic Resolution이다.

업스케일링 정책 역시 독립적으로 구성한다.

| 방식           | 적합한 용도          |
| ------------ | --------------- |
| Nearest      | 정수형 데이터 및 디버그 뷰 |
| Bilinear     | 일반 저비용 확대       |
| Depth-aware  | 안개, AO, 체적 광원   |
| Normal-aware | 표면 기반 효과        |
| Bilateral    | 깊이·노멀 경계 보존     |
| Temporal     | 시간축 정보를 활용한 복원  |

# **5. P0 — 렌더링 관측 및 분석**

렌더링 관측성은 개발 후반에 추가하는 디버깅 도구가 아니라 렌더링 아키텍처의 기본 기능으로 제공한다.

특히 Everlight는 AI가 엔진의 상태를 직접 조회하고 개선할 수 있어야 하므로, 관측 데이터가 특정 에디터 UI에 종속되어서는 안 된다.

## **5.1 Debug View System**

**Base Color**

조명 영향을 제거한 재질 색상

[Viewport Modes in Unreal Engine | Unreal Engine 5.7 Documentation | Epic Developer Community](https://images.openai.com/static-rsc-4/D6bm6_QBxWYFZv8ryTvHshg65Tf3FXplVJm0TaLjlaKO3umqi4WQekMYruLzLsx3V3CdPWtKISQthH3HBq0YXFgG6Bm2lGz8yb2N-IR2JEi7vvsnQmJtlrO1s_w0Xqt4QzMFvqlbdCwcInJh65BpfCtWDhwUZIIWhXfU9RQBTc8?purpose=inline)

**World Normal**

월드 공간 표면 방향

[How do I lookup the depth texture?](https://images.openai.com/static-rsc-4/uyYw2-A4qNeTmTaou22aVA113JT0DlNaooUZnpOFeQwdlkaHoh-YZy23geDjd_aWdxSCQGIwkcf8KvvkdSwziiDwBkoJ7JbIOSQPyZ9fGZxGmBIk-XR9fo1NbJRRQajBucyozUK3E8My4oYqIi-mmLHaJmsBd-qTIdNCoXVAF8E?purpose=inline)

**Scene Depth**

카메라 기준 깊이

[Is it possible to disable camera motion blur but leave object motion blur intact? - Rendering - Epic Developer Community Forums](https://images.openai.com/static-rsc-4/ZrKy2fYiw3yLLizMkSLWBozeqjDkM-jmqU3ciIQra3NXt6Xm_KUY7oOHiVzrYUZ1w3ms70vEonnriqM2zi9qxHidPlz-syDoWtyniLlWTKsIgzZpQKwv5ix_uJDwnWgKPs7spXeUIFuqFk8S5P2L_6WyiGB7ApdBDna9wzqPG1k?purpose=inline)

**Motion Vector**

프레임 간 화면 공간 움직임

[Unreal Engine のビューポート モード | Unreal Engine 5.7 ドキュメンテーション | Epic Developer Community](https://images.openai.com/static-rsc-4/HvJuaS0iRrAUtLgtp9j5nD3y_yHAeiXmGIo13r1d7M7fgo7FnoBh862IoWGMdBuWZkgxdh9HMSDQMLrcp1FUHKbLLvvG1-qbbwHgYzx1st408KITGpRyiwSgXyZikJBaFKxb34o7A1B97fnJq45mXxCjYN_Tbbt8tVT3ixd4iwc?purpose=inline)

**LOD Selection**

지오메트리 상세도 선택 결과

[\[FOLIAGE\] \~ Polycount VS alpha cutout, which one to favour in trees? — polycount](https://images.openai.com/static-rsc-4/ehcTp4l4MZ9v56X1tAaz91morAqi5nkdyEK3U7FHmoVXby73qFZbFiXpNBC0Zvk0Jnxju5H_K1kGa9FAIk0Ha2y3P9qo7TORy4rqpR7-GBHV8CnjD1mxBrPbTLyQwSbbY-Gb1N9SgPgPHBNiDNf3jFlDfmGlNVA3N3kCyI_wGjU?purpose=inline)

**Shader Complexity**

셰이더 비용의 시각적 추정

추가로 다음 디버그 뷰를 점진적으로 제공한다.

| 분류          | Debug View                                  |
| ----------- | ------------------------------------------- |
| Material    | Roughness, Metallic, Emissive, AO           |
| Geometry    | Wireframe, Instance ID, Cluster ID          |
| Lighting    | Direct, Indirect, Diffuse, Specular         |
| Shadow      | Shadow Map, Cascade Index, Shadow Mask      |
| Atmosphere  | Density, Optical Depth, Transmittance       |
| Water       | Flow Vector, Water Depth, Foam              |
| Temporal    | History Weight, Disocclusion, Reactive Mask |
| Streaming   | Resident Tile, Missing Page, Requested LOD  |
| Performance | Overdraw, Pass Cost, Resource Usage         |

디버그 뷰는 일반 렌더링 기능과 동일한 리소스 계약을 사용하며, 필요한 경우에만 추가 패스를 활성화한다.

## **5.2 GPU Profiling**

60 FPS는 약 16.67ms의 프레임 시간 예산을 가진다. 120 FPS에서는 약 8.33ms다.

렌더링 시스템은 프레임 전체 시간뿐 아니라 개별 패스의 실행 비용을 관측할 수 있어야 한다.

### **GPU Frame Budget**

3060120

# **14.20 ms**

/ 16.67 ms

Geometry

2.80 ms

Shadow

1.90 ms

Lighting

2.60 ms

Atmosphere & Cloud

2.20 ms

Water

1.40 ms

Fog & Volume

1.10 ms

Temporal & Post

1.50 ms

Other

0.70 ms

잔여 GPU 예산

2.47 ms

가상의 비용 배분 예시이며 Everlight의 실측 결과가 아니다. 실제 프레임 시간은 CPU, GPU, Present 및 파이프라인 중첩에도 영향을 받는다.

### **수집할 주요 메트릭**

```plaintext
render.frame.cpu.duration
render.frame.gpu.duration

render.pass.cpu.duration
render.pass.gpu.duration

render.draw.calls
render.draw.instances
render.geometry.triangles

render.culling.visible
render.culling.rejected

render.resource.allocated.bytes
render.resource.texture.count
render.resource.buffer.count

render.shader.compile.duration
render.pipeline.cache.hit
render.pipeline.cache.miss

render.streaming.upload.bytes
render.streaming.pending.requests
```

GPU Timestamp Query는 장치가 해당 기능을 지원하는 경우 사용한다. 지원하지 않는 환경에서는 CPU 측정값을 GPU 실행 시간으로 잘못 표시하지 않는다.

## **5.3 Resource Inspection**

에디터와 CLI에서 모든 논리적 GPU 리소스를 조회할 수 있어야 한다.

예시 출력:

```json
{
  "id": "scene.depth",
  "type": "texture2d",
  "format": "depth32float",
  "width": 3840,
  "height": 2160,
  "lifetime": "frame",
  "estimatedBytes": 33177600,
  "producer": "geometry.depth",
  "consumers": [
    "lighting.ao",
    "volume.fog",
    "temporal.resolve"
  ]
}
```

이를 통해 특정 텍스처가 왜 존재하는지, 어떤 패스에서 생성되며, 어디에서 사용되는지를 분석할 수 있다.

## **5.4 Editor, CLI, MCP 통합**

```bash
everlight inspect render graph
everlight inspect render passes
everlight inspect render resources
everlight inspect render capabilities
everlight inspect render timings
everlight inspect render memory

everlight capture render depth
everlight capture render normal
everlight capture render velocity
everlight capture render lod
everlight capture render frame
```

모든 조회 인터페이스는 동일한 구조화된 관측 데이터를 사용한다.

외부 Grafana, Prometheus, OpenTelemetry 서버가 없어도 기본 관측 기능이 동작해야 한다. 외부 시스템 연동은 선택적인 Exporter로 제공한다.

## **5.5 P0 완료 기준**

| 검증 항목  | 완료 조건                        |
| ------ | ---------------------------- |
| 기능 합성  | 새로운 Render Pass를 코어 수정 없이 추가 |
| 의존성 분석 | 순환 및 잘못된 리소스 접근 검출           |
| 리소스 관리 | 호환 리소스 재사용과 수명 추적            |
| 셰이더    | 모듈 합성, 캐시, 오류 진단             |
| 갱신 정책  | 저빈도 및 분할 갱신 지원               |
| 해상도 정책 | 효과별 독립 해상도 지원                |
| 관측성    | 패스, 리소스, 실행 비용 조회            |
| 멀티 월드  | 복수 월드와 뷰의 독립 렌더링             |
| AI 접근성 | CLI/MCP 기반 구조화된 상태 조회        |

# **6. P1 — 물리 기반 렌더링 (Physically Based Rendering)**

P1의 목적은 개별적인 그래픽 효과를 추가하는 것이 아니라, 모든 재질과 광원이 일관된 물리적 규칙을 따르는 렌더링 기반을 완성하는 것이다.

AAA 렌더링에서 가장 기본적인 품질 차이는 재질과 조명의 상호작용에서 발생한다.

## **6.1 PBR Material System**

[5 - PBR Visual Comparison](https://images.openai.com/static-rsc-4/7MD55RV-YDg2Ih83LaceNP5Aj0OKuaoB5cvVGWdBRUn8H78Dw5BBnYl6DQ2gujPKW6sK--ocwNNf48tVdUlkj_mo_iVoNTUG9BMsIyvksAN2b8McpMzfR-4hlgLOd79J4at2XDXMVO4t3V0AXDxCzG2tjTPV7d1F3OUcDwmpAl8?purpose=inline)

[Mossy Stone Rock Ground with Detailed Green Vegetation PBR Texture – Seamless Material](https://images.openai.com/static-rsc-4/FgayuJz2kXTx-c-rptbecVmknHY8HSNXKXTDTVSzMW0ASQ7IHvzoFEVLRLrF9cEUnGfwyi8KtGEE2Eaigolcv55shlVT1ROVxs7SmcrvuJ36ee30X7BcTEQ7JN4Hj-rxDvjPwSFAJTt3CFZhWcvwyOF_LNa6rF6SwWv9QMNPK4w?purpose=inline)

[Rough concrete wall texture in natural light](https://images.openai.com/static-rsc-4/sfB89V3XOteue7gTTiiD3Fd4Rrq3994GufWKBOkJwo3GQi6lHOneOxM6qIC3XX1eM4Qgf-qegQAmkJFvIaYSisYkAicEXEERUFV5TJXcizbrunUiYUbXhF21YNSW7ZwJfb85eio5BMGRKzXiU8NUySKMt1h_KkRhEir-vJwPxlM4xg5MicJwlV4K7HC288Pc?purpose=inline)

[CGHawk - Scratched Steel 8K PBR Texture  - Product Discussion - Epic Developer Community Forums](https://images.openai.com/static-rsc-4/GGQ0isU10NoKtNcfRl-H8WsG8IObfVwCKMskjFmoigYlVXRfyPtBSrzATbsz5ckuGrEP08MXy1r3yKndFtDmkl_p69m88JQJuh9o8gQ1P2Wvfdira0LQAuRiHmW8q09-Yl8snS9RtDbKWJ432QdJmq7u7eM6CyCChcV1-1leIAc?purpose=inline)

12

기본 재질 모델은 Metallic-Roughness Workflow를 채택한다.

### **기본 Material 속성**

| 속성                | 역할                 |
| ----------------- | ------------------ |
| Base Color        | 표면의 기본 반사 색상       |
| Metallic          | 금속성 여부 및 비율        |
| Roughness         | 미세 표면의 거칠기         |
| Normal            | 표면의 미세 방향 변화       |
| Ambient Occlusion | 간접광의 국소적 차폐        |
| Emissive          | 자체 발광              |
| Opacity           | 투명도                |
| Height            | 표면 높이 정보           |
| IOR               | 굴절률                |
| Transmission      | 빛의 투과              |
| Clear Coat        | 표면의 추가 코팅층         |
| Anisotropy        | 방향에 따른 반사 특성       |
| Subsurface        | 표면 아래에서 발생하는 빛의 산란 |

초기 구현은 Base Color, Metallic, Roughness, Normal, AO, Emissive를 중심으로 진행하고, 나머지는 확장 가능한 Material Model로 도입한다.

### **BRDF 구성**

Cook-Torrance Microfacet BRDF를 기본 모델로 고려한다.

\\[ f_r = k_d\frac{c}{\pi}+ \frac{DGF}{4(N\cdot L)(N\cdot V)} \\]

| 구성 요소               | 권장 초기 구현                  |
| ------------------- | ------------------------- |
| Normal Distribution | GGX / Trowbridge-Reitz    |
| Geometry Function   | Smith GGX                 |
| Fresnel             | Schlick Approximation     |
| Diffuse             | Lambert 또는 Burley Diffuse |
| Energy Conservation | 확산광과 정반사광의 에너지 보존         |

BRDF 역시 하나의 고정된 구현으로 종속시키지 않고 교체 가능한 셰이더 모듈로 구성한다.

```typescript
material.define(
  "volcanic-rock",

  material.baseColor(texture.asset("rock.albedo")),
  material.normal(texture.asset("rock.normal")),
  material.roughness(texture.asset("rock.roughness")),
  material.metallic(0),

  material.shading(
    brdf.diffuse.lambert(),
    brdf.specular.ggx(),
    brdf.fresnel.schlick()
  )
);
```

## **6.2 Material Layering**

Death Stranding과 같은 자연환경에서는 하나의 메시가 하나의 균일한 재질을 갖는 구조만으로 충분하지 않다.

[green moss covered lava rocks](https://images.openai.com/static-rsc-4/T0Ozsqm1uAMy4vMJOMy6yS7JDWfP-YVkT0z2RjLWMq6r7AGzGG0gpVuQm84XQgmzYd5IbaSlC5MvQ2l78AU-DFgiKenbW1DYxLkyEWxo3TyCzt508zISKMq5PfkK9HD1DhwurKsBfJzQAlst5Tub4xzbaH_yyjzX1uqLjp8gOGowZPwuxn0QyJRkOmpt_VoE?purpose=inline)

[Black volcanic sand reflecting grey sky with scattered stones and pebbles](https://images.openai.com/static-rsc-4/1lb-X-xnAdoyWHcA6Notr1Zl-6XKxCxA6cFZ0vzMKXttPmnmK6qwOQ_6kBJJMDswixIQ1bLOEZ76JQaex5B6utzI5rHowvUNO6jb4csJK-jTbXfHKHjpHYSVgIdGHXdjvZ5POnAbmt3oBRRFWjUes5XAIJBRDKUZ-cztS9uceHkFkk3bYDT4WCNLXl-PAgA7?purpose=inline)

[grey stone covered with fluffy snow](https://images.openai.com/static-rsc-4/HeKynVMxNvk6Pooq7bcALry8C2DxJfKyxWveL5hd8A8co62QNEGPWcfkxd2r7EhurW3YcPkWhwtzN8fnIwRtdqsfAuJM-Itg9e51Z4sm75zUpqYDr0gE6-BE84D71RfomgIz0yI-jb4iyIZV-cj-uHg2Sd1cnxXvghkAxgDPHE0uFoRu0-xGsdHLOm_fNFWQ?purpose=inline)

13

암석 위에 이끼가 자라고, 비가 내리면 표면이 젖으며, 눈이 쌓이면 기존 재질 위에 새로운 층이 형성된다.

이를 위해 Material Layer와 Material Mask를 독립적으로 제공한다.

### **Material Mask 유형**

| 유형                 | 활용             |
| ------------------ | -------------- |
| Height Mask        | 고도에 따른 눈과 식생   |
| Slope Mask         | 경사에 따른 암석 및 이끼 |
| Curvature Mask     | 모서리 마모 및 오염    |
| Noise Mask         | 자연스러운 불규칙성     |
| Vertex Color Mask  | 아티스트가 지정한 영역   |
| Texture Mask       | 베이킹된 분포        |
| Runtime Field Mask | 습도, 적설, 오염 상태  |

```typescript
material.define(
  "natural-rock",

  material.layer(
    surface.rock()
  ),

  material.layer(
    surface.moss(),

    mask.multiply(
      mask.slope(),
      mask.noise(),
      environment.moisture()
    )
  ),

  material.layer(
    surface.wetness(),
    mask.field("surface.wetness")
  )
);
```

Material Layering은 단순한 색상 혼합이 아니라 Normal, Roughness, Metallic 등 표면 특성의 일관된 합성을 지원해야 한다.

## **6.3 Surface Detail**

가까이 접근했을 때에도 표면의 밀도가 유지될 수 있도록 다양한 상세 표현 기법을 제공한다.

[2DテクスチャをUVを使わずに投影するTri-Planar Texture Mapping #WebGL - Qiita](https://images.openai.com/static-rsc-4/YbXXXmhmoHJtlZrnE_Tm09-PpYXElkd11pkQuyJ3puL_HofNCv_ReMlw3NftobznBk9YZkJNQTCCCo7Ylw0FzMcbQQNDUrSnSE-Sn3qN3qaV5APKUYmebcnvExy2HvOUp5M3vrt78peG3UD6UDq2jcwWQy3GqmtgXlqNXjekHfI?purpose=inline)

**Triplanar Mapping**

복잡한 지형에서 UV 왜곡을 줄이는 투영 방식

[「穴だらけのゴツゴツした溶岩石のノーマルマップ」の無料テクスチャ画像 | TextureLog | TextureLog](https://images.openai.com/static-rsc-4/UzeWSj2Evcp1kmhY6ECnwwo1otVxWkV742ol7-pHrzqDmGIqVBzHC-iT3EgkLEv8kI7VNuJ7tV2v7UaYN9xV4c_1nvOonYZk1IWgYeD4FdMG2HvwZqEOMhmnOSYRueHw73pta1ZVZUHQNet_7x6EUPkMdlq8QA7LDHJ42wfrCOI?purpose=inline)

**Detail Normal**

근거리에서 미세 표면 정보를 추가

[InTerra \~ Shaders for Terrain & its Objects](https://images.openai.com/static-rsc-4/-Hx8K2iZ8BvKxJ064HxKdtIiz_pn7U3S6vovcqMMAB68oGKFSHagZt1aHn7RzLafzoDH8l9b4aywsYxp0sjXStD22G_-vXhyZ-rDFbBclwBpV5YIvKETRmhyESsiWzCQXVaxLZt_XAIrkCVZJCzRbUtg1jQAPTa3tG5B-y666RM?purpose=inline)

**Parallax Occlusion Mapping**

실제 메시 증가 없이 표면 깊이를 근사

[Free terrain pack :: Behance](https://images.openai.com/static-rsc-4/WUwu47bsWe1HhlqfifP3cvh0e3yVpRP2PkjHX7fBRrGykOkgEszQr9VLlUK_uNykspC-WqfPgjC-uWFGM20GxgPuvSNwEI4iCkH6vHgcU72yK5oQUTRmQ1j7IZPtyVyHKBbYek_mD3dp-5BIIyMCp5g0ikkrOVb2tepmiEiKhzI?purpose=inline)

**Displacement**

실제 지오메트리의 높이와 실루엣 변화

WebGPU의 범용 기능으로 하드웨어 Tessellation Shader를 전제하지 않는다. 실제 Displacement가 필요한 경우 사전 생성 메시, Compute 기반 지오메트리 생성 또는 지형 전용 LOD를 활용한다.

## **6.4 HDR Rendering Pipeline**

조명 연산은 Display Color가 아닌 Scene-Referred Linear HDR 공간에서 수행한다.

### **주요 지원 기능**

| 기능                 | 설명                 |
| ------------------ | ------------------ |
| Linear Color Space | 물리적으로 일관된 색상 연산    |
| HDR Render Target  | 1.0 이상의 광량 정보 유지   |
| Exposure           | 카메라 노출 조절          |
| Auto Exposure      | 장면 밝기에 따른 노출 변화    |
| Bloom              | 강한 광원의 확산          |
| Tone Mapping       | HDR 데이터를 출력 범위로 변환 |
| Color Grading      | 아트 디렉션에 따른 색 보정    |
| 3D LUT             | 색상 변환의 데이터 기반 표현   |

기본 HDR Color Target은 `rgba16float`를 후보로 고려한다. 실제 포맷은 장치 지원 기능, 대역폭, Blending 요구사항에 따라 선택한다.

BLACK SAND에서 사용한 33³ LUT 역시 범용 Color Grading 기능으로 수용할 수 있다.

## **6.5 Lighting Architecture**

다양한 조명 모델을 수용할 수 있도록 조명 데이터와 조명 평가 방식을 분리한다.

### **Light 유형**

| 유형                | 대표 용도       |
| ----------------- | ----------- |
| Directional Light | 태양, 달       |
| Point Light       | 전구, 발광 오브젝트 |
| Spot Light        | 차량 전조등, 손전등 |
| Area Light        | 창문, 면광원     |
| Environment Light | 하늘과 주변 환경   |
| Emissive Surface  | 자체 발광 표면    |

### **렌더링 방식 비교**

| 방식                | 장점                    | 고려사항                 |
| ----------------- | --------------------- | -------------------- |
| Forward           | 구조가 단순하고 투명 재질 처리에 적합 | 광원이 많을 때 비용 증가       |
| Forward+          | 화면 타일 기반 광원 선별        | Compute Culling 필요   |
| Clustered Forward | 깊이까지 고려한 광원 분류        | 클러스터 관리 필요           |
| Deferred          | 다수 광원과 화면 공간 효과에 유리   | G-Buffer 대역폭 및 재질 제약 |
| Hybrid            | 장면 특성에 따라 조합 가능       | 파이프라인 복잡성 증가         |

Everlight의 장기적인 목표는 Hybrid Rendering을 수용할 수 있는 구조다.

초기부터 모든 방식을 구현할 필요는 없다. PBR Forward Rendering을 기반으로 구축한 뒤 광원 밀도와 화면 공간 효과의 요구에 따라 Clustered 또는 Deferred 경로를 추가한다.

## **6.6 Image-Based Lighting**

IBL은 환경의 광량을 이용하여 재질에 자연스러운 간접광과 반사를 제공한다.

[Leveling Up Lighting in CesiumJS: IBL, Dynamic Environment Maps, and Ambient Occlusion – Cesium](https://images.openai.com/static-rsc-4/P61mOP4BScWQr01_UQDvZ9LxCZIRY73AD4noYcWHqhmPRBALmzepb447kJNnOXAvbnobjhrHpJelYtE0xD-52oRMgaqBWdGiRUP5B4Hgho7CBtU6jShOrrGlVMGNE7V96sl6HZXTkVnAbw0BDiTqacdcMj73MOrsjLN5lQl_2C8?purpose=inline)

[Ballawley Park HDRI • Poly Haven](https://images.openai.com/static-rsc-4/3b7ZBCA9JaAfBRWDdcAPoCLM9yYQEqX8zkbkPtFVe4GGfoo0jNVy4RQqwGt10bRdw1k6Bus_Bu64RFDJcSupyfN6WOpM_ViUYBq2x3BPnnI8JygE38ymqojOjs-sHe9CXRXNNasRRnn-250nwqeIk9dWwrbRJUzpEhA7nbAhV6Q?purpose=inline)

[Armory Engine Feedback: Armory at Blender Conference! - Game Engine Support and Discussion - Blender Artists Community](https://images.openai.com/static-rsc-4/-w-ebKau0QkM4DvYSy-tfGoiAbGvuolK0a386cNl-478dJtIkEgExmNPIMnc0AoPdiWE58hr4YgQqCCJr453aaiJg6gl6kEKfWseQklHm06edLp6MP5MaFKx-5JM2FW9AJhGNbEgFqVGnXEnRLF3Fyc32UhPlbXKDtc7X6xlmo0?purpose=inline)

11

구성 요소는 다음과 같다.

| 구성 요소                   | 역할                 |
| ----------------------- | ------------------ |
| Environment Map         | 주변 환경의 광량          |
| Irradiance Map          | 저주파 확산 간접광         |
| Prefiltered Environment | Roughness별 정반사 환경광 |
| BRDF Integration LUT    | 환경광 BRDF 계산 근사     |
| Reflection Probe        | 특정 공간의 반사 환경       |

IBL은 이후 Sky 및 Atmosphere 시스템과 연결되어야 한다. 하늘이 변화하면 환경광과 반사도 적절한 갱신 정책에 따라 변화할 수 있어야 한다.

## **6.7 Shadow System**

[A short list of rendering techniques used in modern AAA games | Cinevva](https://images.openai.com/static-rsc-4/MgUpp8z1q-nZqiEAEqS3sFFjkQt73D82NmuvABr-rUzpUVP9TiYS3_bYlTttt0vs93b9-Q4iZHmmMDtQPepd-9Q0TiU-kuzf30UocPoA8LwYQN_-s_HP_CkVv4UiSX-uH0uemfcXEtSnaYDS5ufAJ-4WIZYmr5peXFVZ6VEXc2g?purpose=inline)

**Cascaded Shadow Maps**

광활한 월드에서 거리별 그림자 품질 유지

[Caio Raphael](https://images.openai.com/static-rsc-4/2wvUOtmbzX7HWX1KWNJKcv4-prNx1lwVL7mfl-lnvVAUKYNRckptCvIW8714HkkZaFxcBZfHs5wigd1_QaOHwrEK7Iz8ZY8NTKsE8vQOszKw2yJp3x9TT5rhu5pImycA6FSW-Fj9z9RmAtFgxzpqKDdcKn2GBQ7khYGv9F6R5mk?purpose=inline)

**Soft Shadows**

광원 크기와 차폐 관계에 따른 그림자 근사

[实时阴影技术（2）Shadow Ray & Shadow Volume - KillerAery - 博客园](https://images.openai.com/static-rsc-4/pzsjcifJYCBN1oUo7-xBn9VgwXYR9gTvF4_-MOYnXEcXQrWEURteGAgsz7G7dlp1CBgpJJ_DEFYFDO0yUPGYYFIEXKIbyepqVF6kLCgxqB3kuVKSxB-KQLOvi8Ho7mhHU4Xpllyz1SZ9GV_VPahhcHAewdQeaLgogox6WokNumY?purpose=inline)

**Contact Shadows**

접촉 영역의 미세 그림자 보강

[Montana Clouds](https://images.openai.com/static-rsc-4/3x9U_mWwebXqrsXV86pAY3HNQxEYyaG3xeeJ9e2kB2aY2v-6C_ZEfYDaBg_kFyRXk4kCItfVBBAW-YjHJeT0wuDYA213rJxiq0lqKbsOgUFplFNKbqEB-dDUgmj_oh0mnPG06W378lVLJcfwMPEfOhXlTrh7yTMd7inJMURYENITytWiCtMOCIER8v267QBH?purpose=inline)

**Cloud Shadows**

대기와 지표면의 광량 변화 연결

### **구현 기술**

- Directional Shadow Map
- Cascaded Shadow Map
- Point 및 Spot Shadow
- PCF Filtering
- PCSS Soft Shadow
- Shadow Atlas
- Shadow Caching
- Contact Shadow
- Cloud Shadow
- Distance-Based Shadow Update

모든 그림자 기술을 하나의 거대한 Shadow Renderer에 넣지 않는다.

각 기술은 차폐 정보를 생성하는 독립적인 패스이며, Lighting 시스템이 정의된 계약에 따라 해당 정보를 활용한다.

## **6.8 P1 물리 기반 렌더링 완료 기준**

| 항목       | 검증 조건                    |
| -------- | ------------------------ |
| PBR      | 표준 glTF PBR 에셋을 올바르게 렌더링 |
| 재질       | 금속, 비금속, 거친 표면, 발광 표현    |
| HDR      | 강한 광량과 어두운 영역의 정보 유지     |
| IBL      | Roughness에 따른 환경 반사 표현   |
| Shadow   | 근거리부터 원거리까지 안정적인 그림자     |
| Layering | 재질 위에 이끼, 습윤 등의 상태 합성    |
| 일관성      | 광원 변경 시 재질의 반응이 일관됨      |

# **7. P1 — 대규모 지오메트리 (GPU-Driven Geometry)**

대규모 월드에서 모든 오브젝트의 렌더링 여부를 CPU에서 개별적으로 판단하는 방식은 확장성에 한계가 있다.

Everlight는 GPU가 가시성, 상세도, 렌더링 명령 생성에 적극적으로 관여하는 GPU-Driven Architecture를 지향한다.

## **7.1 GPU Scene**

GPU Scene은 렌더링에 필요한 월드 데이터를 GPU에서 직접 조회할 수 있도록 구성한 데이터 집합이다.

ECS의 전체 데이터를 GPU에 복제하는 것이 아니라 렌더링에 필요한 데이터를 추출하여 적합한 형태로 변환한다.

```plaintext
Simulation World
    ↓
Render Extraction
    ↓
GPU Scene
    ├─ Instance Data
    ├─ Transform Data
    ├─ Previous Transform
    ├─ Mesh Metadata
    ├─ Material Metadata
    ├─ Bounding Volume
    ├─ Light Data
    └─ LOD Metadata
```

GPU Scene은 변경된 데이터만 갱신할 수 있도록 Dirty Range 또는 변경 집합을 관리한다.

### **GPU Scene 데이터 예시**

```wgsl
struct InstanceData {
    transform: mat4x4<f32>,
    previousTransform: mat4x4<f32>,

    bounds: vec4<f32>,

    meshIndex: u32,
    materialIndex: u32,
    flags: u32,
    padding: u32,
}
```

위 구조는 설명용이다. 실제 구현에서는 Transform 압축, SoA 구조, 정렬, Storage Buffer 제한, 데이터 접근 패턴 등을 고려한다.

## **7.2 GPU Culling**

Frustum 내부 후보

Frustum 외부

Frustum 내부의 오브젝트도 차폐 여부에 따라 추가로 제거할 수 있다.

### **Culling 유형**

| 방식                  | 역할                 |
| ------------------- | ------------------ |
| Frustum Culling     | 카메라 시야 외부 제거       |
| Distance Culling    | 의미 없는 원거리 오브젝트 제거  |
| Screen Size Culling | 화면 기여도가 작은 오브젝트 제거 |
| Occlusion Culling   | 다른 오브젝트에 가려진 대상 제거 |
| Cluster Culling     | 메시 내부의 클러스터 단위 제거  |
| Cone Culling        | 방향상 보이지 않는 클러스터 제거 |

### **Hierarchical Z-Buffer**

Occlusion Culling의 기반으로 Depth Pyramid 또는 Hi-Z를 제공한다.

깊이 버퍼를 계층적으로 축소하여 넓은 영역의 차폐 여부를 효율적으로 검사한다.

Hi-Z 생성 시 일반 Depth와 Reverse-Z의 비교 방향을 구분하고, 보수적인 차폐 판정을 사용한다.

이전 프레임 Depth를 사용하는 경우 카메라 이동이나 새로 나타나는 오브젝트로 인해 잘못된 차폐 판정이 발생할 수 있으므로 가시성 보정 및 재검사 정책이 필요하다.

## **7.3 GPU Instancing**

동일한 메시를 사용하는 수많은 오브젝트를 하나의 배치로 렌더링한다.

대표적인 활용 대상은 암석, 풀, 나무, 자갈, 건물 모듈, 군중, 투사체다.

```typescript
geometry.instances(
  mesh.asset("basalt-rock"),

  instance.source(
    query.entities(
      component.transform(),
      component.rock()
    )
  ),

  instance.culling(
    culling.frustum(),
    culling.occlusion()
  )
);
```

GPU에서 가시 인스턴스 목록을 생성하고 Indirect Draw에 필요한 데이터를 작성한다.

WebGPU의 범용 기능만으로 모든 메시와 재질을 단일 Draw Call로 렌더링할 수 있다고 가정하지 않는다. 파이프라인 및 재질별 배치가 필요하며, Indirect Draw의 지원 범위와 장치 기능을 고려한다.

## **7.4 Level of Detail**

[LOD Architect - Blender addon | Fab](https://images.openai.com/static-rsc-4/2d9edm8QRrwqMF8NT248bZKSZ55f3pldZ6PHS7sx0rwnOFlk_i3G6FRBgcpTnKl4gVA170ZdJ1Qjv4mMkRzre2abEcDkhi-Veygxx4T38ef_8nQohlmjlUwpi9X7msaU2T5mEiszrCCV5-YSCgCn5M3w6JQeuU4g2nU7XehGtTs?purpose=inline)

[New Optimization Solution: Amplify Impostors](https://images.openai.com/static-rsc-4/OBDVLBOhuKAV73SQGpyk7YoimZL9Le8PMkz2f3uZ6tWEB4KBO-l8BVndQyX6_RQ-_2eOihcOrYIk0Jnf651B0cFI1BL4VEcYx8HLYYs6U7XTB1Sb01Ajv3KHDAIXDDfXwwctLSFgM0a59F1hRV07N8mK0-YF5TrCHiGua1Cb21Y?purpose=inline)

[Realistic Rocks | Fab](https://images.openai.com/static-rsc-4/rVoC24rTjDhnPvnM4QKc5lNxJb2hEXA0YmLyDo96w2FRB_5wPuM23BlE3AtldKP28Ih0OM3W9QG9Lojl0eQZZYkS98_DBN9wRnOb1ZtRh6CCgNaa824gOnRqs-GtVFb0_uKSR6YyZqNP-E9y3FIbbubclAwI5TN7f3-uuLLpFh0?purpose=inline)

14

LOD는 단순히 카메라 거리만을 기준으로 선택하지 않는다.

실제 화면에서 차지하는 크기와 예상되는 시각적 오차를 기준으로 선택한다.

### **Screen-Space LOD Selection**

카메라 거리

**20 m**

화면 투영 크기

# **93.5 px**

선택된 상세도

# **LOD 1**

높이 2m 오브젝트, 1080p, 수직 FOV 60°를 가정한 단순 투영 크기 기반 예시다. 실제 LOD는 메시별 오차 정보도 고려한다.

### **LOD 표현 방식**

| 단계     | 표현                    |
| ------ | --------------------- |
| LOD 0  | 원본 고품질 메시             |
| LOD 1  | 단순화 메시                |
| LOD 2  | 저비용 메시                |
| LOD 3  | Depth Impostor        |
| LOD 4  | 일반 Billboard 또는 집합 표현 |
| Culled | 렌더링 생략                |

LOD 전환 과정에서 갑작스러운 형태 변화가 발생하지 않도록 Hysteresis, Dithered Transition, Temporal Stabilization 등을 지원한다.

## **7.5 Depth Impostor**

BLACK SAND의 사례를 직접적으로 수용할 수 있는 기술이다.

일반 Billboard는 평면 깊이만 기록하기 때문에 실제 3D 오브젝트와 교차할 때 부자연스러운 차폐가 발생할 수 있다.

Depth Impostor는 평면을 사용하면서도 근사적인 3D 형상의 깊이를 기록한다.

카메라 광선과 근사 Hull의 첫 교차점을 이용해 평면의 실제 위치와 다른 깊이를 기록한다.

### **구현 방식**

- 다방향 Impostor Atlas 생성
- 근사 Hull 또는 Depth Texture 생성
- 카메라 방향에 따른 적절한 뷰 선택
- Fragment Shader에서 Ray–Hull Intersection 수행
- 교차점을 Clip Space 깊이로 변환
- WGSL의 `@builtin(frag_depth)`를 통해 깊이 출력

Fragment Depth를 직접 기록하면 Early Depth Test의 최적화에 영향을 줄 수 있다. 따라서 일반 메시와 Impostor의 실제 GPU 비용을 비교한 후 전환 기준을 결정한다.

## **7.6 대규모 지오메트리 완료 기준**

- 수많은 인스턴스를 CPU 개별 Draw 없이 배치 렌더링할 수 있다.
- GPU에서 가시 인스턴스를 선별할 수 있다.
- 화면 기여도에 따른 LOD 선택이 가능하다.
- Hi-Z 기반 차폐 제거를 지원한다.
- Depth Impostor를 일반 메시와 혼합할 수 있다.
- LOD 및 Culling 결과를 에디터와 CLI에서 조회할 수 있다.

# **8. P2 — 자연환경 렌더링 (Natural Environment)**

P2는 Everlight의 시각적 정체성을 형성하는 핵심 단계다.

Death Stranding에서 느껴지는 광활함과 자연스러움은 지형의 폴리곤 수만으로 만들어지지 않는다. 대기, 구름, 빛, 물, 지형 및 재질이 서로 일관된 환경을 형성해야 한다.

[Misty black volcanic valley, Iceland highlands.](https://images.openai.com/static-rsc-4/1FUYPThlIqmWBFUXd9SdBvtmXwJ2AiYNv1wL0DaRX3RlT5Y26klg61YDl2gQ7kMSS4LLC0LOq5tADsOhWIy3ZWqBGldGUeiaf8SjUq1dBEacLX9hbD0QKamkBBOerRxdAJvxXtIFbEsoP9zdR5zDaEoMtNHWFvR1xLRwjoKPvQlYcXF1b_zRLerd5GITQx-D?purpose=inline)

[Riverbeds and black sands, Medallandssandur, Iceland](https://images.openai.com/static-rsc-4/vOOYqtboFV6SDHaVLK1dwlDJPI3fvemNnXqeCgg_pmcW26aBhFzISKG2g39upqtsjpV2VGisxcemlw5DLCvthrEpY-Zb8t3AB3tYC4WUdZJO-PwMtd8PeSzxK_Ww6XAX-o9bglO1A_0ap_CQfxszSZ7xfl4dLzLwfF1ZVpbpsg0Jw2uGCEzK2kLdk-qMRy4S?purpose=inline)

[dramatic landscape photo near Eystrahorn in Iceland.](https://images.openai.com/static-rsc-4/qnmxgZoB8Ppu98cIg38-mweO0hq264rV43fdxj9n22A-hDgi9oglarT3mfqZPMWRGDIB2ewxPReCH7nmmbveDowyYaQGCq1xdYGhkdl1t0U4vy7c-QvoVYGSVrZse2G3-Ym1M8_FEjhXAHDTr64qIKIkn23reC3Eh-Tpgr2nbLM9LWWPdqRErfbr8-KG30S_?purpose=inline)

[景点｜森林猫旅行](https://images.openai.com/static-rsc-4/c_HvdGeueEdoqGRBANiWEQ5Yi0UhSL_Gr3gtZxyt-Qd6lveJMY0RMQck5q5REo4ui5GtVAFvE0wWRAh0dtY2H7a8ByTDMfCrPwQII9WhpyIaX9c9RnZ4Ztg2SMYUPCK8imFLFkh1y14xh5vxkhszNcT45NiaRS5ty8byeM8HKD0?purpose=inline)

16

## **8.1 Environment Field System**

자연환경 기능을 구현하기 전에 여러 기능이 공유할 수 있는 공간 데이터 표현을 정의한다.

Field는 특정 위치에서 값을 조회할 수 있는 공간적 데이터 또는 함수다.

| Field               | 데이터        | 소비 기능         |
| ------------------- | ---------- | ------------- |
| Terrain Height      | 지표면 높이     | 지형, 안개, 파티클   |
| Terrain Normal      | 지표면 방향     | 재질, 식생, 물리    |
| Wind                | 바람 방향과 속도  | 구름, 풀, 파티클    |
| Moisture            | 습도         | 이끼, 습윤, 안개    |
| Temperature         | 온도         | 눈, 얼음, 수증기    |
| Water Flow          | 물의 흐름      | 하천, Foam, 파티클 |
| Cloud Optical Depth | 구름의 광학적 깊이 | 태양광, 지형, 바다   |
| Surface Wetness     | 표면 습윤도     | 재질, 반사        |
| Snow Depth          | 적설량        | 지형, 재질, 발자국   |

Field의 표현은 반드시 Texture일 필요는 없다.

```typescript
field.define(
  "environment.wind",

  field.vector3(),

  field.source(
    noise.curl(),
    noise.frequency(0.01),
    time.scale(0.1)
  )
);
```

동일한 Field 계약을 Texture, Buffer, 절차적 함수, 시뮬레이션 결과 등으로 구현할 수 있다.

Field 계약에는 좌표계, 단위, 유효 범위, 샘플링 방식, 갱신 시점 및 버전 정보를 포함한다.

이 구조를 통해 자연환경 기능 사이에 불필요한 직접 의존성을 만들지 않으면서 물리적으로 일관된 결과를 얻을 수 있다.

## **8.2 Terrain System**

[Terrain Rendering using
GPU-Based Geometry Clipmaps | PPTX](https://images.openai.com/static-rsc-4/ouxTmJYa8w_rIIpw-4szz1SklL87n0JicQkB5GUKrBDmMIqDm_i5zw5_sSHnHePZepldA1_RNKvWdGtD4fPbhQD1tKcCn0rHbHAV5S6azCsKtLZn2DZtLt9NVryASf-6a2fw-xpuVBjTmbGedcMUoZ3SB3tJHp80WfDEXUoEKWM?purpose=inline)

[\[转\]基于四叉树（QuadTree）的LOD地形实现_rainbow70626的技术博客_51CTO博客](https://images.openai.com/static-rsc-4/2TDMxD4aiQZlqMyYdjx840mZ-gavFOVIWWgC9zr4IZeUgAQM4QnqpuiQ2yFzvPY4M6i164ev7AlvX9tqRybOoAdjnBd9BbY9sUmRIjxdKK1sRT1wsiqwDOABN58yivrLn3OwIhDsR7iFtJ6FrUbqOLd_2-oyeiRG5xGdX8V0uJo?purpose=inline)

[Eastern Iceland Landscape | Fab](https://images.openai.com/static-rsc-4/Cmm_n3r1-f8gob2zHABg08GQZWeD35m0Z9K4akZcin7-ruPUvQ8UoYfPx1XcE0Nalk_aj6anEpVAV2r7EKm6f6Ssx51GqZ44wMd0AUMOaKtpk9Xd1G8g5bgom7cTR5hDsACS3CEqT6Y7BBml4Kq5jKeZ3Odg_14HTbuSlc4EuWg?purpose=inline)

13

### **Terrain 표현 방식**

| 방식               | 장점              | 활용        |
| ---------------- | --------------- | --------- |
| Heightfield      | 저장 및 샘플링 효율이 높음 | 광활한 지형    |
| Mesh Terrain     | 복잡한 형태 표현       | 절벽, 동굴    |
| Geometry Clipmap | 카메라 주변 상세도 유지   | 대규모 연속 지형 |
| Quadtree Terrain | 영역별 독립적인 상세도    | 불균일한 지형   |
| Voxel Terrain    | 체적 및 굴착 표현      | 특수 지형     |
| Hybrid Terrain   | 표현 방식 혼합        | 범용 월드     |

초기에는 Heightfield와 Mesh Terrain의 혼합을 기본으로 한다.

Heightfield만으로는 동굴이나 돌출된 절벽을 표현할 수 없으므로, 복잡한 지형은 별도의 Mesh로 보강한다.

### **Terrain 데이터 구성**

```plaintext
Terrain Tile
  ├─ Height Data
  ├─ Normal Data
  ├─ Material Weights
  ├─ Moisture
  ├─ Vegetation Density
  ├─ Surface State
  └─ LOD Metadata
```

### **Terrain LOD**

카메라 주변은 높은 지오메트리 밀도를 유지하고, 멀어질수록 낮은 밀도의 지형을 사용한다.

필수 기능은 다음과 같다.

- 지형 타일 기반 관리
- 카메라 중심 LOD
- Screen-Space Error 기반 상세도 선택
- LOD 경계 Crack 방지
- 지형 높이 및 Normal 조회
- 지형 재질 합성
- 충돌용 지형 데이터 제공
- 부분 갱신
- P4 Streaming과의 연계

## **8.3 Procedural Environment Placement**

광활한 자연환경을 수작업으로 배치하는 방식은 생산성과 확장성에 한계가 있다.

지형과 환경 Field를 기반으로 암석, 풀, 이끼, 나무 등의 분포를 선언할 수 있도록 한다.

```typescript
environment.scatter(
  "basalt-rocks",

  scatter.assets(
    asset.mesh("rock.01"),
    asset.mesh("rock.02"),
    asset.mesh("rock.03")
  ),

  scatter.distribution(
    distribution.poissonDisk(),
    distribution.seed(42)
  ),

  scatter.mask(
    mask.slope(),
    mask.height(),
    mask.noise()
  ),

  scatter.scale(
    random.range(0.3, 4.0)
  ),

  scatter.rotation(
    random.yaw()
  )
);
```

| 분포 방식          | 활용                |
| -------------- | ----------------- |
| Uniform Random | 단순 무작위 배치         |
| Poisson Disk   | 일정한 최소 간격         |
| Clustered      | 자연스러운 군집          |
| Noise-Based    | 넓은 영역의 밀도 변화      |
| Spline-Based   | 강둑, 도로, 절벽        |
| Field-Based    | 습도 및 지형 상태에 따른 분포 |

동일한 Seed와 월드 좌표에서 일관된 배치 결과를 얻을 수 있도록 설계한다.

대규모 환경에서는 GPU Compute 기반 배치 생성 및 Culling과 연결한다.

## **8.4 Atmosphere System**

[Atmospheric Scattering - Rendering a planet-size world](https://images.openai.com/static-rsc-4/Y6dmg1LPI88ZuyS451Ef-uGEHxx-TIqd7PRwDDCecDeXpYYcGbCz6AnogmViuf-ZXrl16tegNoHZSj9dIJR0YXteg_15p0QV0yo4Us2iAK0SG0mQ74mGDwSe0Vi1kgm30iCOGEU4lSh8WL8ZrJP04fbtlO5qAfIUplIRLlIXx0c?purpose=inline)

[Misty Mountain Ranges at Sunset - Free Download - AI Scribbles](https://images.openai.com/static-rsc-4/NsZzGWuiLxVbHzprjSaajmqAXX7btJY_krGGjrxzABrEqB0c-yb0-uSGRqfTxF2HBSHZqFtbPGt7IRTuhBzE8CdjNO2DmP7q4ZGWBJm0oj4GrjQv9uZ4c4CmmJY3UJ0cAXis4CI3Y-BIsCcTltabZvqe1DMK3gtWjZmAdK0AYsY?purpose=inline)

[Backpacking South East Asia | Marc Wieland](https://images.openai.com/static-rsc-4/_A1JUd6nJghin44_NW6uH8i4-g28bpvjldiD4i_pLjfMtpjnA-3vSJL_9-uyNIQit88xvy390wVGNUthaPf3y3SFKSgilggJk6d_Z5RA0VlNKt2swjf35g__kFJoJIr410oW8lsWgPwWNw-wd1YVP_SZ9urKM50Xx8u2QrTiJPY?purpose=inline)

11

대기 렌더링은 단순한 Skybox를 넘어 빛이 대기를 통과하면서 발생하는 산란과 흡수를 표현한다.

### **핵심 물리 모델**

| 현상                  | 설명                  |
| ------------------- | ------------------- |
| Rayleigh Scattering | 작은 입자에 의한 파장별 산란    |
| Mie Scattering      | 에어로졸 등의 큰 입자에 의한 산란 |
| Absorption          | 특정 파장 빛의 흡수         |
| Transmittance       | 대기를 통과하고 남은 빛의 비율   |
| Multiple Scattering | 반복 산란에 의한 환경광       |
| Aerial Perspective  | 거리에 따른 색상 및 대비 변화   |

빛의 투과는 Beer-Lambert 법칙을 기반으로 근사할 수 있다.

\\[ T=e^{-\tau} \\]

\\[ \tau=\int_0^d \sigma_t(s)\\,ds \\]

광학적 깊이 \\(\tau\\)가 증가할수록 직접 통과하는 빛의 비율이 감소한다.

### **LUT 기반 대기 렌더링**

| LUT                    | 역할             |
| ---------------------- | -------------- |
| Transmittance LUT      | 대기 투과율         |
| Multi-Scattering LUT   | 다중 산란 근사       |
| Sky View LUT           | 관측 방향별 하늘 색상   |
| Aerial Perspective LUT | 거리 및 방향별 대기 영향 |

모든 계산을 매 픽셀에서 반복하는 대신 재사용 가능한 LUT를 생성하고 필요한 갱신 주기에 따라 갱신한다.

### **선언형 예시**

```typescript
atmosphere.define(
  atmosphere.planetRadius(6371000),
  atmosphere.height(100000),

  atmosphere.rayleigh(),
  atmosphere.mie(),
  atmosphere.ozone(),

  atmosphere.multipleScattering(),

  atmosphere.skyLut(
    update.frequency(8)
  )
);
```

행성 반경과 대기 높이는 실제 지구에 가까운 설정 예시이며, 외계 행성이나 비현실적인 세계에도 다른 파라미터를 적용할 수 있어야 한다.

## **8.5 Volumetric Cloud System**

[Nubis, Evolved](https://images.openai.com/static-rsc-4/nEUJqgU88Hk1m1KqcHFDdfkEpDRrGtYLLEtB-2bBDNQuO_nuysI1mwBS_obcPvzCOro2AJoJxMuHQq_Lf32ea_Hp2ewRrz3fzbAKf9LcGPX8boMrcdkSL_HbtlBKBXEMIVxO1hY_YwiTjnEMA_DrKubbv9sVvQFUEnbh64_4KqE?purpose=inline)

[Optimized Round Planet Volumetrics Set Up in Unity](https://images.openai.com/static-rsc-4/_e7hPRgwIUou1cg9pKwwn39mxcJL-I37B7p9R2hgiuxCvSsMkvwFmdq9ScXB8XARwOY_VvuTgMAxgWAEqdKwy1P9OkxbN3LNU1Hy-l7EMnWuTl7NhjsnfQIC8-pdrgGMDQPoqihZ2pPJT9Y4SoHjXh1oBazr6e0nw4SrpECc27U?purpose=inline)

[Twilight rays (curtain of light)](https://images.openai.com/static-rsc-4/OHfrufTd_BS_YW5Bv_TFdqPAFGjTK2NNo6hCB5G6cHfsi5pbH5x3iJ0eqmvxsOQ8rJQA9HHocUrhv5klfzLO6k0M17Y7fSIprxxTyru1yxylyrIZcy8LwGY6WqURzq9bX6fu-0xgTdd65nS5CXDGrBg5xou23bFe0HSFCiSAA_RX3D3pJVkw7zaXsqlMEjtx?purpose=inline)

11

구름은 3차원 밀도 분포를 가진 체적 데이터로 표현한다.

### **Cloud 구성 요소**

| 요소                  | 역할           |
| ------------------- | ------------ |
| Weather Map         | 구름의 넓은 영역 분포 |
| Coverage            | 구름의 피복률      |
| Density             | 구름 내부 밀도     |
| Shape Noise         | 전체적인 구름 형태   |
| Detail Noise        | 세부 구조        |
| Erosion             | 구름 경계 침식     |
| Wind Field          | 이동 및 변형      |
| Height Profile      | 고도별 밀도 변화    |
| Light Transmittance | 구름 내부 광량 감소  |

초기 구현은 3D Noise 기반 밀도 Field와 Ray Marching을 사용한다.

고급 구현에서는 Empty Space Skipping, 저해상도 렌더링, Temporal Reprojection 및 적응형 샘플링을 도입한다.

### **공유 Cloud Optical Depth**

BLACK SAND 사례에서 가장 중요한 구조 중 하나다.

RGBA의 네 채널에 서로 다른 고도의 Optical Depth를 저장하고, 소비 기능은 필요한 위치에서 적절한 고도 값을 보간하여 사용한다.

구름이 움직이면 지형 그림자, 바다의 밝기, 체적 빛줄기가 함께 변화한다.

이러한 데이터 공유가 Physical Coherence를 실현하는 대표적인 구조다.

## **8.6 Ground Fog**

[Исландия. Фотограф Владимир Медведев](https://images.openai.com/static-rsc-4/X1cUU3PfAmmy_dKFwDhd6ytjZuYJ7PRWbj8Suc1kyl2pFqEwFXJBrkblQwkBU7E7PhSQr5tYIA91ND1t_A8RhehADl8dCQ2z3ly4beoHZAaI9D_hI_bJzM72AIKZDACKUTI8IoNRLeK9nTxOgH_AadRMfal5p0WaFDLyaMG3uR8?purpose=inline)

[Creating ground fog for vfx shot - Materials and Textures - Blender Artists Community](https://images.openai.com/static-rsc-4/lCCzgZZXpI9v7d976YMhRdql9fzXiGJ_496zQ94M0YYvaymLp5e4Qsa8ZLRmjHgQZA2oud1O39QHLm7Avir9hnkCIYXJ_itknwmEuhqg6T7DMf9HZMVlxD68vmarJyZbPNPgCu3I0EU1DtqBQiIPhbz_T8M3fQj5MbeTdNRKY_I?purpose=inline)

[Volumetric Fog & Mist - AAA realistic and animated fog, dust, low clouds and mist - Page 2 - Community Showcases - Unity Discussions](https://images.openai.com/static-rsc-4/VkVcIf5MDatZaTY-w_9AsNanx8YT3MudKlLmEVcvQOq5osMe89-ZfreNBnmd9AAFWch8LQ7E_3sqUwZGL-iPVsr1WLT54-zGKBKkV8prI98V6xxa2NG9jESjpSkZqVh4h0ff5rWeYQU3RCB4NgiVtH0a5QkNV6Vvl2RmYNAQIgQ?purpose=inline)

15

고정된 월드 높이를 기준으로 안개를 표현하면 언덕이나 계곡을 부자연스럽게 가로지르게 된다.

Ground Fog는 지형 표면으로부터의 상대 높이를 사용한다.

\\[ h\_{relative}=y-H(x,z) \\]

\\[ \rho(h)=\rho_0e^{-\max(h,0)/H_f} \\]

여기서 \\(H(x,z)\\)는 지형 높이이며, \\(H_f\\)는 안개의 높이 감쇠를 결정하는 값이다.

실제 구현에서는 지형 내부의 샘플을 제외하고, 습도, 바람, 지형 차폐 등을 함께 고려한다.

```typescript
volume.groundFog(
  volume.density(0.04),

  volume.height(
    field.sample("terrain.height")
  ),

  volume.modulate(
    field.sample("environment.moisture"),
    field.sample("environment.wind")
  ),

  resolution.scale(1 / 3),

  upscale.depthAware()
);
```

BLACK SAND의 저해상도 안개와 Log Depth 기반 업스케일링 방식은 이 시스템의 초기 레퍼런스로 활용할 수 있다.

## **8.7 Water System**

Water는 하나의 범용 평면 셰이더로 모든 물을 표현하기보다 수면의 유형과 표현 기능을 분리한다.

[Utilizing UE5's Niagara to Make an FFT Ocean Surface Simulation](https://images.openai.com/static-rsc-4/uBhme4yiZFgqMIzL-zWMbhSPZCk7-M57-HAJNT29W1hO1C9qDvycsy1OjaNDxPfN5UoU0dBx-rg5jI0KUJ9PRNQ5hcDRutBmjMgo1CcxudMEWLwR5e8mFVNvvZjQ_i8A_oWBn9bahcmJRb5bx9EGd3ZdOSZzO-xXGvUGT3VjZ48?purpose=inline)

**Ocean**

광활한 바다와 다중 스케일 파도

[Braided glacial rivers wind through Jokulsasandur near Hvannagil, Iceland.](https://images.openai.com/static-rsc-4/lRt9Lb4-IXXYBGvlTKaBw10OtsrXvpP0p7Hd-DpDYpMnxaIaEtbUMylrgrC5GvgxM0KhtgeqsFQwJR9cid0k-65S82oo30F9_6Twb8k8hsOwJXN30DpRhKj50PdgSx4-nrF7FrHmTGaloVsj1UrZroPXzgDRo4AeXSMLWmEeMg5V7d-Y1dA0jlFkyVJOB04Q?purpose=inline)

**River**

지형과 흐름 방향에 종속되는 하천

[Experience Jasper, Edmonton and Métis Crossing | Canada's Alberta](https://images.openai.com/static-rsc-4/gn-yp0Zr6-z2otlL4aIlb1BSU0X8dtUeg2s4toENJfTmPGgFLfUAtSqCWTLtIg3xc21zGCsOol8Och7K-pTzb9yrMnZx7cW1zkvNRT7qAntyumWWBPesrUxumttvJLiPh2ZYv1WtN7p9ROCCi3wnO2UAwYHyUpt6XH8zQ9rrcYY?purpose=inline)

**Lake**

잔잔한 수면과 수심 기반 광학 효과

[Rainy weather continues in Azerbaijan as snow falls in mountains | Operative Information Center](https://images.openai.com/static-rsc-4/vpkoOhYQmAJipIi4B_XOTFaLKOQpHqfCxyJwAMUxjBFcFLsWj1M2_eiVbXD93Obg7DeqaNKt6X02c0UF-NDcNSw4b1vtYJ05PhOs2xa8U0KAWurPBOjH2qWUCWDOSb2VVU8LXpTgafFv4b595hZ6Rl8ALNqfDfLoDYp5vm2gaV4?purpose=inline)

**Puddle**

환경 상태에 따라 형성되는 국소 수면

### **Ocean Simulation**

| 기술                    | 역할               |
| --------------------- | ---------------- |
| Gerstner Wave         | 저비용의 분석적 파도      |
| FFT Ocean             | 주파수 기반 대규모 해양 파도 |
| Wave Spectrum         | 파도의 크기 및 방향 분포   |
| Cascaded Ocean        | 여러 스케일의 파도 합성    |
| Displacement Map      | 수면 지오메트리 변형      |
| Normal Map            | 미세 파도 표현         |
| Foam                  | 파도와 해안의 거품       |
| Shoreline Interaction | 해안 지형과 상호작용      |

초기에는 Gerstner Wave를 지원하고, 이후 Compute Shader 기반 FFT Ocean을 추가한다.

### **River Flow Map**

하천의 흐름을 UV 스크롤만으로 표현하지 않고 위치별 Flow Vector를 사용한다.

BLACK SAND에서 제시된 Double-Angle 방식은 반대 방향을 가진 강둑 벡터에서 공통 방향축을 구하는 데 활용할 수 있다.

\\[ v=(\cos 2\theta,\sin 2\theta) \\]

\\[ \theta\_{axis}= \frac{1}{2}\operatorname{atan2} \left(\sum\sin2\theta,\sum\cos2\theta\right) \\]

이 방식으로 얻는 것은 방향축이다. 실제 하류 방향은 고도, Spline 진행 방향 또는 명시적인 흐름 정보로 결정해야 한다.

### **Water Optical Model**

수면의 시각적 표현은 다음 기능의 합성으로 구성한다.

- Fresnel Reflection
- Refraction
- Depth-Based Absorption
- Water Scattering
- Normal Distortion
- Caustics
- Foam
- Surface Roughness
- Environmental Reflection

```typescript
water.ocean(
  wave.gerstner(),
  wave.detailNormal(),

  water.absorption(),
  water.scattering(),

  reflection.environment(),
  reflection.screenSpace(),

  lighting.cloudTransmittance(),

  water.foam()
);
```

## **8.8 P2 자연환경 완료 기준**

| 항목                 | 검증 조건                |
| ------------------ | -------------------- |
| Terrain            | 광활한 지형과 근거리 상세도 유지   |
| Scatter            | 환경 조건 기반 대규모 자연물 배치  |
| Atmosphere         | 시간대와 태양 방향에 따른 대기 변화 |
| Cloud              | 이동하는 체적 구름과 그림자      |
| Ground Fog         | 지형을 따라 형성되는 안개       |
| Water              | 바다, 하천, 호수, 웅덩이 표현   |
| Physical Coherence | 구름·태양광·바다·지형의 일관된 변화 |

# **9. P2 — 시간축 렌더링 (Temporal Rendering)**

AAA 실시간 렌더링에서는 한 프레임의 품질뿐 아니라 프레임 간 안정성이 중요하다.

정지 화면이 아무리 아름다워도 카메라가 움직일 때 식생이 깜빡이고, 구름이 흔들리며, 재질 경계가 깨진다면 높은 렌더링 품질이라고 할 수 없다.

## **9.1 Temporal History System**

이전 프레임의 데이터를 관리하는 범용 시스템을 제공한다.

| History 데이터         | 활용                       |
| ------------------- | ------------------------ |
| Previous Transform  | 오브젝트 Motion Vector       |
| Previous Camera     | 카메라 Motion Vector        |
| Previous Depth      | 차폐 변화 판정                 |
| Previous Color      | TAA 및 Temporal Upscaling |
| Previous Normal     | 표면 일관성 검증                |
| Previous Exposure   | 노출 변화 보정                 |
| Previous Volume     | 체적 효과 시간축 누적             |
| Previous Reflection | 반사 안정화                   |

History는 View 단위로 관리하며 다음 상황에서 무효화하거나 재설정할 수 있어야 한다.

- 카메라 순간 이동
- 해상도 변경
- 월드 교체
- 카메라 Projection 변경
- 렌더링 파이프라인 변경
- 장시간 렌더링 중단
- GPU Device 복구

## **9.2 Motion Vector**

[Temporal upscaling voor games - DLSS, XeSS en FSR 2.0 - Tweakers](https://images.openai.com/static-rsc-4/dK1Zk42VF5V3PoyFAoMTUUl03HDl_t9JgwWVM-0jZJn8jRvsXG98Goxni5BvWUJQJOW8DTrdia2rgyFW277mlHNY9N5JmnBbYrhHiBlFY1Y8YTTx9vIZtWZirP5UEQRtyyYxicGHnc6SGjscJJj2FVK3nM_2x2eYX8K24Hvzj9E?purpose=inline)

[Intel® XeSS Inspector](https://images.openai.com/static-rsc-4/wq9QKn2DKgDFb1fa1AkGZXxr5lYkq7z13A1PwBsg0ShcwQL3TT3c5AOlo8S2hXQpKTCmGEulAgc7xPhxc3QZvEtKwBTRRVQh27lpJdKOGdp6tz5QfGsSanU0OhVJt1XZayTDA9dlemfBjVTZPdwM-ZxfR7brc8dSHI0PXS2TdR0?purpose=inline)

[Motion vectors in HDRP - Unity Engine - Unity Discussions](https://images.openai.com/static-rsc-4/8eBkh-uYTgUhoftesWJLS4N-NqJESdY2lAfqXsYtn9L7e-fMI0xuRt-sVeeMlYwsne72HPeWvCDJLyWENU7r18n8as18mHjUb4Q9A7PV0gYYXxxWJ-R9Gw0y2UfZJo5O7ZfmBnoiqF4EqnMS_GCkcWJeF_fgCAFm-nAL4WV9Om0?purpose=inline)

8

Motion Vector는 동일한 표면이 이전 프레임에서 어느 위치에 존재했는지를 표현한다.

\\[ v=UV\_{current}-UV\_{previous} \\]

Motion Vector의 부호와 좌표계는 엔진 전체에서 일관되게 정의해야 한다.

지원 범위는 다음과 같다.

| 유형                 | 요구사항              |
| ------------------ | ----------------- |
| Camera Motion      | 카메라 이동 및 회전       |
| Rigid Motion       | 일반 오브젝트 Transform |
| Skeletal Motion    | 이전 Bone Transform |
| Vertex Deformation | 이전 버텍스 변형 상태      |
| Vegetation Motion  | 바람에 따른 식생 변화      |
| Particle Motion    | 개별 파티클 움직임        |
| Water Motion       | 파도 및 수면 변화        |

바퀴처럼 오브젝트 내부에서 별도로 움직이는 부분은 독립적인 Transform 또는 이전 변형 정보를 사용해야 한다.

## **9.3 Temporal Anti-Aliasing**

TAA의 기본 구성은 다음과 같다.

1. Subpixel Camera Jitter
2. Motion Vector 기반 History Reprojection
3. Depth 및 Normal 기반 History Validation
4. Neighborhood Clamping
5. 현재 프레임과 이전 프레임 혼합
6. History 저장

대표적인 문제는 Ghosting, Blur, Disocclusion Artifact, Flickering이다.

이를 완화하기 위해 Reactive Mask, History Rejection, 적응형 Blend Weight 등을 도입한다.

## **9.4 Temporal Upscaling**

Temporal Upscaling은 낮은 내부 렌더링 해상도에서 얻은 데이터를 여러 프레임에 걸쳐 누적하여 높은 출력 해상도를 복원한다.

### **4K Temporal Upscaling 해상도 정책**

NativeQualityBalancedPerformance

내부 렌더링

## **2560 × 1440**

최종 출력

## **3840 × 2160**

Native 대비 내부 픽셀 감소

**55.6%**

품질 모드의 비율은 제안값이며, 특정 상용 업스케일러의 구현 또는 성능을 의미하지 않는다.

초기 구현은 엔진 자체의 TAA 및 Spatial Upscaling으로 시작한다. 이후 Temporal Upscaler를 독립적인 기능으로 발전시킨다.

DLSS, FSR, XeSS 등의 기술을 WebGPU에서 직접 사용할 수 있다고 전제하지 않는다. 실행 환경과 라이선스, 제공 API에 따라 별도의 Backend Integration을 검토한다.

## **9.5 Temporal Accumulation**

시간축 누적은 최종 화면에만 사용하는 기술이 아니다.

| 효과               | 활용                 |
| ---------------- | ------------------ |
| Volumetric Cloud | 적은 Ray March 샘플 보완 |
| Ground Fog       | 저해상도 체적 정보 안정화     |
| SSAO/GTAO        | 샘플링 노이즈 감소         |
| SSR              | 불안정한 반사 샘플 보완      |
| GI               | 간접광 샘플 누적          |
| Shadow           | 저비용 그림자 샘플 안정화     |

Temporal Reprojection, History Validation, Accumulation 등의 공통 기능을 각 효과가 재사용할 수 있도록 한다.

## **9.6 Cinematic Post Processing**

[Adrenaline pumping action shot of a motorcyclist in motion with speed blur affect | Premium Photo](https://images.openai.com/static-rsc-4/iIwU3T08NWmqoD6XrvFQNaffAIBHXcYm1JMnmHCXbKd9bJkWt2UlI_OMVT-JsPbt9K-DaGI8ISDLqW2r2SblJxUlkvULt_yrHlNz-2HYtNCN-PVqS4CajAOxEm6DGI6hzQ45oeW20TSjTYNbBoNfThZp2_xdaI5tZB39qQuXmjM?purpose=inline)

**Motion Blur**

[I'll replay Xbox's Hellblade 2 when it gets its 60FPS performance mode — I wish it had launched that way to begin with | Windows Central](https://images.openai.com/static-rsc-4/oPaJZiqC6Me5SEREYbF1LNs9pJPQsblOkb3_QOLlv1HJ0sr4dicQPvU3ny3VOukB6vZIFsWdTr21D2uK5QrPOJutx9wE1L9Ovf1yBfNH2AQwOxLpYkdCqB5x9RhAU23Wb0sXdiyfuIJJV7ROTt0_be_7bU-ydbeOTRCwYdlgH5w?purpose=inline)

**Depth of Field**

[Sunrise with the Dew - Finished Projects - Blender Artists Community](https://images.openai.com/static-rsc-4/EP1iq7VYR9wbmJPirokmWPTrvZPIW5tJluVWnczkPVsIxvp4Xpt43hfNq5EpPCD-9pnyD8aLIHSFCDyLv4j-51aPJZgr_gx4rwvKH9yazeEB-BCPY9V_UcRaGIFFU81vek7namtJz-sPyVhd54PcLflficPl-BcQ_KkZGgnsDFU?purpose=inline)

**Bloom & Lens**

[色彩心理学とレタッチ｜色が与える印象を操る技術 | Retouch Info](https://images.openai.com/static-rsc-4/u2fpDNUYRadtXc7ryp1EBp-it_Un_k8xeaTsU6ZA8-owBfL9GNL56wgpjbpmzsV-tvZl3s0hMCMAa2rCA9P7o1GauIhkpk0GTH8a1B_oigNreRjsVUf3lrisj8-aWRI114xlXhdYrhl0rZ5KLWRUTwLh8R5GK5YOC_77IcFckus?purpose=inline)

**Color Grading**

```typescript
post.define(
  post.temporalAA(),

  post.motionBlur(
    camera.shutterAngle(180)
  ),

  post.depthOfField(),
  post.bloom(),
  post.exposure(),

  post.toneMapping(),

  post.colorGrading(
    lut.asset("cinematic.cold")
  )
);
```

각 효과의 실행 순서는 입력 색 공간, HDR 여부, Depth 및 Motion Vector 의존성을 통해 검증한다.

# **10. P3 — 환경 상호작용 (Interactive Environment)**

P3는 자연환경을 단순히 아름다운 배경이 아니라 플레이어와 상호작용하는 동적인 세계로 발전시키는 단계다.

## **10.1 Weather System**

날씨는 단순히 비 파티클을 생성하는 기능이 아니다. 여러 환경 Field의 상태와 변화에 의해 정의되는 시스템이다.

### **Weather 상태**

```typescript
weather.define(
  weather.precipitation(
    weather.rain(),
    intensity(0.8)
  ),

  weather.wind(
    direction(270),
    speed(12)
  ),

  weather.temperature(4),
  weather.humidity(0.95),
  weather.cloudCoverage(0.9)
);
```

### **환경 상태의 전파**

| 날씨 변화 | 연관 효과                |
| ----- | -------------------- |
| 비     | 표면 습윤, 웅덩이, Ripple   |
| 눈     | 적설, 재질 변화, 발자국       |
| 우박    | 파티클 충돌, 튕김           |
| 바람    | 식생 변형, 구름 이동, 파티클 이동 |
| 온도    | 결빙, 해빙, 증발           |
| 번개    | 순간 광원, 환경 반사         |
| 습도    | 안개, 표면 상태 변화         |

이러한 연관 효과는 Weather 패키지가 다른 기능을 직접 호출하는 구조가 아니라 Field 또는 이벤트 계약을 통해 표현한다.

## **10.2 GPU Particle System**

GPU Particle System은 대규모 파티클의 생성, 이동, 충돌 및 제거를 GPU에서 처리한다.

### **파티클 처리 흐름**

```plaintext
Emitter
   ↓
Spawn
   ↓
Simulation
   ├─ Gravity
   ├─ Wind
   ├─ Drag
   ├─ Turbulence
   └─ Collision
   ↓
Alive Particle Compaction
   ↓
Indirect Rendering
```

### **파티클 충돌 표현**

[Ultimate GPU Particle System](https://images.openai.com/static-rsc-4/NL4Ln1rGUCcbCcoP0evBAhmidQw36FUJ_9CYsPo_sqnQvE8VDbFJDqcK11NtPwnYrJHkiscANFYceIIx1gBJK8MAEI6LfLTcrAm9XBhBq2wYHegqR3vBoEkD9_18C6fNQRNKguYwR2NqsZZAyY5LKL0hjUCdL98wY_C1bA3FrPY?purpose=inline)

**Depth Collision**

화면에 보이는 표면과 저비용 충돌

[Voxel Signed Distance Field](https://images.openai.com/static-rsc-4/BHShw3uOjAGb0Qb4rGWf3W8NPDHhbWHxJYM-8B268GHhgerfO6OK5JpZL-aofsc6XJ_hqhIGiXMKdBbs0MmN_zesbC-rwAFE0Li4l1R0uRDCmL83NYsbtd1ArjWT_j0HF4IyPU71uCj_ZRifex5TF00ZTUF3CULYAvsT2NEwjnk?purpose=inline)

**SDF Collision**

거리장 기반의 공간적 충돌

| 방식                 | 특징                     |
| ------------------ | ---------------------- |
| Scene Depth        | 저비용, 화면 밖이나 가려진 영역에 제약 |
| Heightfield        | 지형 충돌에 효율적             |
| SDF                | 복잡한 공간 형상과 충돌 가능       |
| Primitive Collider | 단순 형상과의 안정적인 충돌        |
| Spatial Grid       | 다수 충돌체 검색              |

BLACK SAND의 우박 사례처럼 나뭇잎, 자갈, 수면과 충돌할 때 서로 다른 반응을 표현할 수 있어야 한다.

```typescript
particle.define(
  "hail",

  particle.gravity(),
  particle.wind(
    field.sample("environment.wind")
  ),

  collision.when(
    surface.tag("rock"),
    response.bounce(0.6)
  ),

  collision.when(
    surface.tag("water"),
    response.emit("water.ripple"),
    response.destroy()
  )
);
```

게임플레이에 영향을 주는 권위 있는 충돌과 시각적 파티클 충돌은 구분한다. GPU 파티클의 근사 충돌을 게임플레이 물리의 정확한 결과로 사용하지 않는다.

## **10.3 Vegetation Interaction**

[dynamic optimized Grass Library - UE Marketplace - Epic Developer Community Forums](https://images.openai.com/static-rsc-4/mv7hWYnPHr_UxVGasEpRsmbPHG_a-_ZQMJY4Qhq3PxPNpDv4iNcStHgMad9_FTUS1zcVdcCW0nMhe_VEbmbCCzC8pzP6BWOlDs3JWux-T0BR_AQv7-AqouCQLcEkHcLTRYRGpdbm_b7iUWwq8nPOnkzrqG6bFunGHJFMnONZKTk?purpose=inline)

[MultiTech Interactive Grass – Dynamic GPU Grass System](https://images.openai.com/static-rsc-4/-12SMCaiPUGCTRLt83gj_XnSudMDrCN5-X5xoE-C3ASuOn3uHdNymmQuku78w3CcyWNuujR_ATmfO0BfJE9nehEUyleMuLoMUY9C2ox7CQ3wC19sKtPXFNcu43r8j5a-XBn4WjUIIYH11cJhA44LJ-heG7wFJYLxLAhwrWp1J0A?purpose=inline)

[Best Groundcover or Ground Cover Plants for Every Garden Condition](https://images.openai.com/static-rsc-4/Fjq3dxpN8sRY4DV0zsb7sjYuzvRjfWYYoHb2KLiGb3ow9710XQW65fVMfrXo-RePe5mRMHx_fri1VI5XV2WpBN0hhbpAuSlyXh_suBnVGVGS2kfmgPrZnU-BE912EoZzib2gUbMd0OLrDS4MQka740Argx87yIGgiyCOp6sOsRY?purpose=inline)

12

식생은 다음 데이터를 활용한다.

- Wind Field
- 식물의 높이
- 뿌리 위치
- 유연성
- 버텍스별 변형 가중치
- 플레이어 및 차량의 상호작용 위치

풀과 나무의 변형을 개별 물리 객체로 처리하기보다 버텍스 셰이더 또는 Compute 기반 변형으로 표현한다.

이전 프레임 변형 정보도 제공하여 Motion Vector와 Temporal Rendering이 올바르게 동작하도록 한다.

## **10.4 Terrain Deformation**

[Death Stranding Director's Cut PC Steam CD Key — Rushgame.co](https://images.openai.com/static-rsc-4/EGuZQqNgbaZwijkU0h5sFT3SsYdMUluEFSmhL2l8lhDsmLgI__PKqc9wbMO1P_g4eXR0k2b_VXiSAEx1_bBcXRl8v9CjvrtxmCnEZVdnWhD_XqztVy8RWaXH1iNtXTR6nwASLSkLc1MRLiOHWhLGqHcwtFzbvrJD5AV87D3u4yM?purpose=inline)

[Breakdown: Mud and Water of Spintires](https://images.openai.com/static-rsc-4/HLB__TmvrPCD4Q0ArQL-Nf-ckHRja-tvZVfX6hcIGKMuSnz9X_lOodiGVc-zWBUPK-N8q3xvQbgoR1oWzpPD4Uua_N1JZzWRquzZy7jZAIdrJcs0RA0bskCfvqZXH2OUsYcfGHBy_ZFcMIRAnmnK1ZbcV8riYTAAXZReK6IeXCg?purpose=inline)

[Footprints in the Sand: A Journey Through Serene Beach Landscapes](https://images.openai.com/static-rsc-4/vgJClJkZb0kmjYz4yHCQ1axrBRstVikK5bIRMa47zS3CMR0e5RP17ZryI5xvW789lmYHPvm1j_7cEpQ6APj8wNsMeW0TvhDATYmsjvnXhxikKQq8Fsxw1jyqDQuH3P3wKnEE0L37S3jyU963AZksZcpv--3RelSMQ5qRekRyg94?purpose=inline)

11

눈, 모래, 진흙과 같은 표면은 플레이어 및 차량의 이동에 따라 변화할 수 있어야 한다.

### **Surface State Field**

| 데이터             | 의미         |
| --------------- | ---------- |
| Displacement    | 표면 높이 변화   |
| Compression     | 압축 정도      |
| Wetness         | 습윤 정도      |
| Snow Depth      | 적설량        |
| Disturbance     | 표면 교란      |
| Material Weight | 노출된 재질의 비율 |

하나의 Surface State Texture에 여러 속성을 패킹하거나, 요구되는 정밀도와 갱신 주기에 따라 독립적인 리소스로 분리할 수 있다.

### **Deformation 처리 흐름**

```typescript
surface.interaction(
  event.on("footstep"),

  surface.stamp(
    shape.ellipse(),
    strength(0.12),
    radius(0.18)
  ),

  surface.write("terrain.deformation"),

  surface.recover(
    time.minutes(10)
  )
);
```

표면 복원은 선택적 정책으로 제공한다. 눈이 다시 내리거나 모래가 바람에 의해 이동하는 경우 복원될 수 있지만, 영구적으로 유지되어야 하는 지형 변화도 존재한다.

### **변형의 상세도**

| 단계      | 표현                       |
| ------- | ------------------------ |
| Level 0 | Decal                    |
| Level 1 | Normal 및 Roughness 변화    |
| Level 2 | Heightfield Displacement |
| Level 3 | 실제 지오메트리 갱신              |
| Level 4 | 충돌 및 게임플레이 지형 변화         |

시각적 변화만 필요한 경우 실제 물리 지형을 변경하지 않는다.

## **10.5 Runtime Surface Texture**

표면에 발생한 상태 변화를 지속적으로 기록할 수 있도록 Runtime Surface Texture 시스템을 제공한다.

활용 대상은 발자국, 바퀴 자국, 오염, 습윤, 적설, 마법 흔적, 화재에 의한 표면 변화 등이다.

대규모 월드에서는 전체 월드를 하나의 고해상도 텍스처로 관리할 수 없으므로, 타일 및 Clipmap 기반의 국소적인 상태 저장 구조를 사용한다.

P4의 Virtual Texture 및 Streaming 시스템과 연결하여 필요한 영역만 GPU에 유지할 수 있도록 한다.

# **11. P3 — 고급 광원 처리 (Advanced Lighting)**

고급 광원 처리의 목표는 직접광만으로 표현하기 어려운 환경의 깊이, 간접광, 반사 및 체적 광원을 제공하는 것이다.

## **11.1 Global Illumination**

[【Unity】Unity Lighting Fundamentals: Bringing Scenes to Life with Light and Shadow | UhiyamaLab](https://images.openai.com/static-rsc-4/RwUaUzpbRYANUihsy9z6qkmVJzzRmznynQIeEDaLD9nrf6CRjnP3FVyvRDnK73mV50hD3h72OGPXSDH6eGeiQ6YBJYAorgscu_oQ2HPXQQ6BGoI-lgGCeqnVxHZExwJu0_2oYl0QJWOoVmzNKJOsPAZNjn_kazqzh-uh0LCsENs?purpose=inline)

[Exploring Lumen — Unreal Engine 5’s dynamic global illumination and reflections system](https://images.openai.com/static-rsc-4/tOqfjWOWaZJl5jKvisYUOqJpYGDjnnPt7YK2bwXnfDob9K2L4NVFd2Mf4xpTAp3kn4SOIzy8jLVvsQx5VfsD1n3uhMlhevXUGWa46Dshm_zTcBXj2fffATFl_ztXIpsdZxO-ZOwE1xUYDUIQuf3aLU0_NEJDfRu6txlprV1Oi4M?purpose=inline)

[Realtime Global Illumination | Flax Documentation](https://images.openai.com/static-rsc-4/6VjwEy38hlu_kBaHSBLRByV7qZYYX-L4TE39TCz5fwajc3opYtOclzijxm9GHfG4rKLnsb7W7pGpu9CnU7LittpTVaIKuvV_Dnwhn6cBeHT3sevGNlODCbjnZbnZr7dR0J2ljid0YN7k8x6EOecI8jJvnherOumPTGSDIPuiOCo?purpose=inline)

15

Global Illumination은 표면에서 반사된 빛이 다른 표면을 비추는 현상을 포함한다.

### **기술 비교**

| 기술                   | 동적 변화 | 비용     | 도입 방향          |
| -------------------- | ----- | ------ | -------------- |
| Baked Lightmap       | 제한적   | 낮음     | 정적 환경          |
| Irradiance Probe     | 부분 지원 | 낮음\~중간 | 초기 범용 GI       |
| SSGI                 | 지원    | 중간     | 화면 공간 보강       |
| Voxel GI             | 지원    | 높음     | 후속 검토          |
| DDGI 계열              | 지원    | 중간\~높음 | Probe 기반 동적 GI |
| Software Ray Tracing | 지원    | 높음     | 선택적 연구         |
| Hardware Ray Tracing | 지원    | 환경 의존  | 별도 Backend 검토  |

Everlight의 WebGPU 기반 초기 GI 전략은 다음과 같다.

**Baked Lighting + Irradiance Probe + Screen-Space GI의 조합을 우선 구현하고, 이후 동적 Probe 갱신으로 발전시킨다.**

하드웨어 레이트레이싱을 범용 WebGPU 기능으로 전제하지 않는다.

## **11.2 Ambient Occlusion**

[Ground Truth Ambient Occlusion(URP)](https://images.openai.com/static-rsc-4/tmSvTOYj4ihSk-qhDoVLve4_HWxRmodg111B7FQhGKNzVb8tq1o_CW59Oly5HWiKh8L9XhQ2XXNgI_8Fpj2VEV1dkHI158ZSOMME8kYEhCz11IzBkWAyODCJbvAvu-pDaMwFn5hI1iSm7QjlgBHR4y21frNlE05SgSbYlMN614k?purpose=inline)

[Implement GTAO as an alternative ambient occlusion method for Godot 3.x · Issue #3223 · godotengine/godot-proposals · GitHub](https://images.openai.com/static-rsc-4/zqWb1BT46qGyTbL-av4wVxiQJQwZtESEeNSa5Bg1jdxUhGxCwtJ7i5ZhNbZnuS7oxKOEQqW0zeDDIZaUL9lMiy0UFoqn3vSLwBTDr6VePpizaPmHBxZAn8C_MN993D5msh3vW3ZmZCY5KJ1BjP_Hm0Omh8NSMBfQIoDbtfUvopM?purpose=inline)

[PC graphics options explained | PC Gamer](https://images.openai.com/static-rsc-4/G3N3MAiTkxCY_4aorS5NrZkAWXouzRLU1pg7QcALp0hnFGobnfKMsMvm7A7W-A4Xp20LEtH4t9qwE7keNbk_3L2H-FrynO1NuTr1CZ8c-67j34taxZams7Y6H51lZgBwbRfIA3kBVj4vXNsr1UUJcNvN2jbXYq_-lYt7is92UGI?purpose=inline)

16

Ambient Occlusion은 주변 환경에 의해 간접광이 차폐되는 정도를 근사한다.

| 방식          | 특징               |
| ----------- | ---------------- |
| Baked AO    | 정적 재질의 차폐 정보     |
| SSAO        | 화면 공간 깊이 기반 근사   |
| HBAO        | Horizon 기반 차폐 평가 |
| GTAO        | 보다 물리적인 차폐 근사    |
| Bent Normal | 차폐되지 않은 대표 방향    |

AO를 모든 직접광에 무조건 곱하는 방식은 피하고, 간접광과 재질의 차폐 계약에 맞게 적용한다.

초기에는 SSAO 또는 GTAO 계열을 구현하고 Temporal Accumulation과 Depth-aware Upscaling을 결합한다.

## **11.3 Reflection System**

반사 기술은 각각 다른 장단점을 가지므로 하나의 방식으로 모든 표면을 처리하지 않는다.

[Reflection Probes vs. Screen Space Reflections in Unity | by Marcus Ansley | Medium](https://images.openai.com/static-rsc-4/uvqwXfnS8PVyY4oTiyAkzz8W5BD1f9xjQFJpjiNljvldzTNLPx737YWXdYcaEAjSW0a8-yDOsLLUVg4PJjOyysLjNnjE0IsfBweTWdhkXYv62SORfM-N2D9hlr_5Sl_IciBkxLZyczthdg_YjkXb_83b0NnCBUxVA5ZlYAjtjjQ?purpose=inline)

**Environment Reflection**

환경 텍스처 기반의 안정적인 반사

[GeForce.com - Control Screen Space Reflections Interactive Comparison: Medium vs. Off - Example #002](https://images.openai.com/static-rsc-4/7qPqepmQkPfSCQ9T0bns694W5Gw-IhCE33B34mTQUyd-2lZVW63yjddbQK5HF_PbBOHTlW65j4lUNl3jxwN8XCoPipbhpEyp0KEWoPVMASI78VKp8DhAy4qT8ySFPoSHWp0bd38GBPmNGvTiMdQ_-oI6sLttWLZAG-0d4TB_XFo?purpose=inline)

**Screen-Space Reflection**

현재 화면에 존재하는 정보 기반 반사

[Moder vylepšil ray-tracing pro GTA 5: Enhanced Edition | Spite.cz](https://images.openai.com/static-rsc-4/jRe9RCQ8gNzakVDmwWGWhEkz8YA49E0KC_ZzZrN-6q4pYDFtk0vLelktG-ZACXEI23JFQEIs4B1JSkimvlzx20w7s3ra9QpT1h4Ba6ffI-aOh3tuXrxUyBWy0cilDQuJcaKvnqsSaacvxPCvx-YjdPpeGOA-n4wT8-k3qHDIGj0?purpose=inline)

**Planar Reflection**

평면에 대한 정확한 반사 뷰

[How to Render Realistic Interiors with Ray Tracing from Lumion](https://images.openai.com/static-rsc-4/JB0scn_pGrYnmDQnOHNt4DUT5aMS5-rIZZPkydwYApJ6-caqUD9ULaHKUGeBo4hQWwaTBLGawUuIqlMD8LH6pw49zY5-PB_6hYpS6g2RO916pR0Y0_YW_jjY9-Ltk4q41sOKYoec_QLdLfT6mrn8y87OTu5UgkqmOga56P6uq4o?purpose=inline)

**Ray-Based Reflection**

공간 교차 계산 기반의 반사

### **Reflection 기술 비교**

| 방식              | 화면 밖 반사 | 비용     | 주요 제약       |
| --------------- | ------- | ------ | ----------- |
| Environment Map | 근사 가능   | 낮음     | 위치 정확도      |
| Local Probe     | 근사 가능   | 낮음\~중간 | Probe 갱신    |
| SSR             | 불가능     | 중간     | 화면 경계 및 차폐  |
| Planar          | 가능      | 중간\~높음 | 평면에 적합      |
| Software Ray    | 가능      | 높음     | 가속 구조 및 연산량 |

### **Selective Planar Reflection**

BLACK SAND 사례처럼 반사 패스에서 전체 월드를 다시 렌더링할 필요가 없는 상황을 지원한다.

```typescript
reflection.planar(
  reflection.plane(
    plane.horizontal(0)
  ),

  reflection.include(
    query.tag("reflection.dynamic")
  ),

  reflection.background(
    reflection.environment()
  ),

  resolution.scale(0.5)
);
```

반사 대상은 Layer, Tag, Entity Query 등을 이용하여 선택할 수 있도록 한다.

단, 선택적 반사는 누락된 오브젝트의 반사 및 차폐를 정확히 재현하지 못할 수 있다. 시각적 기여도와 비용을 비교하여 선택한다.

## **11.4 Volumetric Lighting**

[Composition tools that never fail in landscape photography: Rule of Thirds in Midjourney | by Libée Lune | Apr, 2026 | Medium](https://images.openai.com/static-rsc-4/2akAouFQy5pRwowHKxBxIOVLKxX9_qn3O4LHMNlzx1OhQk7I6EVOR4TnXkApx4hLBMUZOaoyrr2TtYys_GYipCt0n3LCfBo5GlSWpoj-dhKytmzttigawqme_War4HXv8XMbp4ya1NjgpznjDuO_Z-IPGYRliROeoIyKpmrpVm4?purpose=inline)

[Samuel Elkins Preset Inspired Lightroom Mobile Desktop Filter Moody Forest Urban City Orange Travel - Etsy](https://images.openai.com/static-rsc-4/U801XgByPF_-UV37wa6Hfrjv_9iCB7c-uRibv3aEIedC-YPUOClG8mv7UzseQs55AEe8HbhiywO2I8WGDOdhi7PjLBAPIyDQ8hrRF45kY1tCx-Nb2qTfbJSgBjZTiX0TTtOmX8zPbMVkNyEkK6e3ns54C4-FpYjnOYf3Fv73Vbg?purpose=inline)

[Volumetric clouds and weather effects in modern games | Cinevva](https://images.openai.com/static-rsc-4/X0SXi2S6OzNxE3eH2ktB4s0KIhBhuQG9yatb-Obt-yqMvQtdzkJt1TKZikNVkg8syz_P9UtWL-4zorS-98ZZCWHX2ewIo1muvcGBYBdhAHBjGpNEAI_D8TeFSZa19ye73OkqVvezaCZA2NNnP-wnVVh7_ZnPTidGB-09iFtkzBw?purpose=inline)

9

빛이 안개, 먼지, 구름 등의 매질을 통과하면서 발생하는 산란을 표현한다.

### **지원할 현상**

- 태양광 빛줄기
- 차량 전조등과 안개
- 손전등과 먼지
- 구름 사이의 빛
- 국소 체적 광원
- 체적 그림자
- 대기 및 매질의 광량 감쇠

### **Froxel 기반 체적 표현**

Froxel은 Frustum과 Voxel을 결합한 개념으로, 카메라 시야 공간을 3차원 셀로 나누어 체적 정보를 관리한다.

카메라 Frustum을 체적 셀로 나누어 밀도, 산란, 광량 등의 정보를 저장하고 적분한다.

### **처리 과정**

```plaintext
Volume Density Injection
        ↓
Light Injection
        ↓
Shadow / Transmittance Evaluation
        ↓
Scattering Evaluation
        ↓
Temporal Accumulation
        ↓
Volume Integration
        ↓
HDR Scene Composition
```

Ground Fog, 대기, 국소 연기, 광원 산란을 공통 Volume 계약으로 표현하되, 모든 효과가 동일한 해상도와 표현 방식을 강제받지 않도록 한다.

## **11.5 고급 광원 처리 완료 기준**

| 항목                  | 완료 조건                 |
| ------------------- | --------------------- |
| GI                  | 직접광 이외의 간접광 표현        |
| AO                  | 표면의 국소적 차폐 표현         |
| Reflection          | Probe, SSR, Planar 혼합 |
| Volumetric Lighting | 안개와 광원의 상호작용          |
| Temporal            | 시간축 누적을 통한 안정성        |
| Environment         | 구름·대기·수면·광원의 데이터 공유   |

# **12. P4 — 대규모 월드 최적화 (Massive World Rendering)**

P4는 높은 시각적 품질을 유지하면서 월드의 규모를 확장하는 단계다.

목표는 모든 월드 데이터를 GPU에 올리는 것이 아니라, **현재 필요한 데이터만 적절한 상세도로 존재하도록 만드는 것**이다.

## **12.1 World Partition**

Active

Prefetch / Resident

Unloaded

월드를 공간적으로 분할하여 각 영역의 데이터를 독립적으로 로드하고 제거할 수 있도록 한다.

| 분할 방식             | 활용                    |
| ----------------- | --------------------- |
| Uniform Grid      | 일반적인 월드 분할            |
| Quadtree          | 넓은 지형                 |
| Octree            | 3차원 공간                |
| Hierarchical Cell | 여러 상세도의 월드 영역         |
| Semantic Region   | 도시, 건물, 던전 등 의미 기반 영역 |

월드의 렌더링 활성화 범위와 시뮬레이션 활성화 범위를 반드시 동일하게 설정할 필요는 없다.

멀리 보이는 산은 렌더링만 필요할 수 있고, 보이지 않는 영역의 게임플레이 상태는 별도의 시뮬레이션 정책에 의해 유지될 수 있다.

## **12.2 Asset Streaming**

### **Streaming 대상**

| 대상            | 스트리밍 단위                       |
| ------------- | ----------------------------- |
| Terrain       | Tile                          |
| Geometry      | Mesh, LOD, Cluster Page       |
| Texture       | Mip, Texture Page             |
| Material      | Material Definition 및 Texture |
| Vegetation    | Instance Cell                 |
| Lighting      | Probe Cell, Lightmap          |
| Environment   | Field Tile                    |
| Surface State | Runtime Surface Tile          |

### **리소스 상태 모델**

실제 상태 모델에는 실패, 취소, 재시도 및 버전 변경도 포함한다.

### **Streaming Priority**

우선순위는 다음 요인으로 결정한다.

- 카메라 거리
- 화면 투영 크기
- 현재 가시성
- 예상 이동 방향
- 예상 시각적 오차
- 로드 비용
- 메모리 예산
- 사용 빈도
- 에셋 중요도

```typescript
streaming.define(
  streaming.priority(
    priority.visibility(),
    priority.screenSize(),
    priority.predictedMovement()
  ),

  streaming.budget(
    budget.uploadBytesPerFrame(8 * 1024 * 1024),
    budget.residentBytes(1024 * 1024 * 1024)
  ),

  streaming.eviction(
    eviction.leastRecentlyUsed()
  )
);
```

위 예산은 설정 예시다. 실제 기본값은 대상 하드웨어와 벤치마크를 통해 결정한다.

## **12.3 Large World Coordinates**

광활한 월드에서는 좌표의 절댓값이 커질수록 32비트 부동소수점의 정밀도가 감소한다.

### **Float32 월드 좌표 정밀도**

원점으로부터의 거리

**100 km**

해당 좌표 부근의 인접 Float32 값 간격

# **7.813 mm**

| 1 km     | 0.061 mm  |
| -------- | --------- |
| 10 km    | 0.977 mm  |
| 100 km   | 7.813 mm  |
| 1,000 km | 62.500 mm |

좌표 단위를 미터로 가정한 Float32 표현 간격이다. 실제 렌더링 오차는 변환 연산에 따라 달라진다.

이를 해결하기 위해 다음 구조를 검토한다.

| 기술                        | 역할              |
| ------------------------- | --------------- |
| Float64 World Position    | CPU 측 고정밀 월드 위치 |
| Camera-Relative Rendering | 카메라 기준 상대 좌표 사용 |
| Cell-Local Coordinates    | 셀 내부의 작은 좌표     |
| Origin Rebasing           | 필요에 따라 원점 이동    |
| Reverse-Z                 | 원거리 깊이 정밀도 개선   |

TypeScript의 `number`는 일반적으로 IEEE 754 배정밀도이지만, GPU에 전달되는 데이터는 Float32인 경우가 많다.

따라서 CPU 월드 좌표를 그대로 GPU Float32 좌표로 변환하지 않고, 카메라 또는 셀을 기준으로 상대 좌표를 생성한다.

## **12.4 Virtual Texture**

대규모 월드의 모든 고해상도 텍스처를 동시에 GPU에 유지하는 것은 현실적으로 어렵다.

Virtual Texture는 논리적으로 거대한 텍스처를 페이지로 분할하고 현재 필요한 페이지만 물리적인 GPU Texture Cache에 유지하는 방식이다.

논리적인 텍스처 페이지와 GPU에 실제로 존재하는 물리적 페이지를 Page Table로 연결한다.

### **핵심 구성 요소**

| 구성 요소             | 역할                |
| ----------------- | ----------------- |
| Virtual Address   | 논리적 텍스처 위치        |
| Page Table        | 가상 페이지와 물리 페이지 매핑 |
| Physical Cache    | GPU에 유지되는 페이지     |
| Feedback Buffer   | 필요한 페이지 요청 수집     |
| Page Loader       | 페이지 로드 및 업로드      |
| Residency Manager | 상주 상태 관리          |
| Eviction Policy   | 불필요한 페이지 제거       |
| Fallback Mip      | 페이지 부재 시 대체 데이터   |

WebGPU에서는 하드웨어 Sparse Texture를 기본 기능으로 가정하지 않고, Texture Atlas 또는 Texture Array와 셰이더 기반 Page Table Lookup을 활용하는 Software Virtual Texture를 우선 고려한다.

### **메모리 규모 비교**

### **Virtual Texture 메모리 계산**

논리적 텍스처 해상도

16K32K64K

페이지 크기

64²128²256²

물리 캐시 페이지 수

**2,048**

전체 텍스처

# **16.00 GiB**

물리 캐시

# **128 MiB**

RGBA8 비압축 단일 레벨 기준이다. Mipmap, 페이지 경계 Padding, Page Table 및 압축 효과는 제외했다. 캐시 크기 감소가 동일한 품질을 보장하는 것은 아니다.

Virtual Texture는 지형의 고해상도 재질뿐 아니라 Runtime Surface State, Lightmap, 대규모 Decal 등에 활용할 수 있다.

## **12.5 Virtual Geometry**

[Nanite Virtualized Geometry in Unreal Engine  | Unreal Engine 5.7 Documentation | Epic Developer Community](https://images.openai.com/static-rsc-4/4WtxgEjoE8qA4JHZvN6uh2w101ehUpA0HXtwiKFt3xlHgGpML5NO2RZTk92rn00NX4hN5A6o9TyUgvrPqG9kctGh8TbUQf6hUdjmJ7wCapfg8f4tnBvx-K-2DJ5sUsgHdZiikVrfRnf1lJiA-Q98FnL9pf7Iz2aFg0B_uIxiFCM?purpose=inline)

[Granular LOD within meshes - Engine Features - Developer Forum | Roblox](https://images.openai.com/static-rsc-4/aD9PDukldup3bpEv-aaAKDhmSjrgu2PsEtvbTq7x_G5pzD8OkFkKIaFUGqCL-GFgIAt0ZSmKb8FpbI3H2iiLb95Tdc-kmZbT9AKnTt2KsnBGnH_QwMct5HYMnK3WU0et1ZIm43qxMBdtPrBabatRoi-aBRJHY9NJoNRVbbsTjiU?purpose=inline)

[Foundation 施工笔记 【1】- Mesh Shader 自适应 LOD | mos9527](https://images.openai.com/static-rsc-4/wey7is0CU81aM7TpxOk0ZyWVTpC2A7e7ptWXTz-QAwdNiBtzAspmKPT2YelOdbo1mL3L6ZlLiGcQ_404gmtKb33EE0ObNWL6yo-7cMFBtevRsHdPRrACoVf24Ru-zRE8KT5jtupKfUsiz-WUyxei3cG_EIpU9MrG5PzvFU1aWXg?purpose=inline)

14

Virtual Geometry는 메시 전체를 하나의 렌더링 단위로 처리하지 않고 작은 지오메트리 집합으로 분할하여 필요한 부분만 선택하고 스트리밍하는 기술이다.

Unreal Engine의 Nanite는 대표적인 기술적 레퍼런스지만, Everlight의 초기 목표는 Nanite 전체를 복제하는 것이 아니다.

### **핵심 기술**

| 기술                 | 역할                   |
| ------------------ | -------------------- |
| Mesh Cluster       | 메시를 작은 지오메트리 집합으로 분할 |
| Cluster Bounds     | 클러스터별 공간 범위          |
| Cluster Hierarchy  | 여러 상세도의 계층 구조        |
| Geometric Error    | 상세도 감소에 따른 오차        |
| Cluster Culling    | 보이지 않는 클러스터 제거       |
| Cluster Selection  | 화면 오차에 따른 상세도 선택     |
| Geometry Streaming | 필요한 클러스터 데이터 로드      |
| GPU Rasterization  | 선택된 지오메트리 렌더링        |

### **단계별 도입 전략**

| 단계   | 구현                       |
| ---- | ------------------------ |
| VG-1 | 오프라인 Mesh Simplification |
| VG-2 | Mesh Cluster 생성          |
| VG-3 | GPU Cluster Culling      |
| VG-4 | Hierarchical LOD         |
| VG-5 | Geometry Page Streaming  |
| VG-6 | Visibility Buffer 연구     |
| VG-7 | Compute Rasterization 연구 |

WebGPU는 범용 Mesh Shader를 전제할 수 없으므로 초기에는 Storage Buffer, Compute Shader, Vertex Shader 및 Indirect Draw를 이용하여 구현한다.

Compute Rasterization과 Visibility Buffer는 구현 복잡성이 크므로 별도의 연구 단계로 분리한다.

## **12.6 HLOD**

Hierarchical Level of Detail은 개별 오브젝트가 아니라 여러 오브젝트의 집합을 하나의 저비용 표현으로 대체한다.

대표적으로 멀리 있는 건물 단지, 암석 군집, 숲, 도시 등을 하나의 Proxy Mesh 또는 Impostor로 표현한다.

Virtual Geometry가 메시 내부의 상세도 관리에 집중한다면 HLOD는 월드 오브젝트 집합의 표현 비용을 줄이는 데 집중한다.

두 기술은 상호 배타적이지 않다.

## **12.7 GPU Memory Budget**

모든 Streaming 시스템은 독립적인 예산을 가지되 전체 GPU 리소스 예산과 연계한다.

### **GPU 메모리 예산 구성 예시**

논리적 리소스 예산 4 GiB 가정

Texture Cache

1,280 MiB

Geometry Cache

896 MiB

Render Targets

640 MiB

Shadow & GI

384 MiB

Environment Fields

256 MiB

Upload & Temporary

128 MiB

Reserve

512 MiB

설계용 예산 배분이며 실제 장치 VRAM 사용량이나 권장 최소 사양을 의미하지 않는다.

예산이 부족할 경우 전체 렌더링이 갑자기 실패하는 대신 단계적으로 품질을 조절할 수 있어야 한다.

| 상황                 | 대응                |
| ------------------ | ----------------- |
| Texture Budget 초과  | 낮은 Mip 사용, 페이지 퇴거 |
| Geometry Budget 초과 | 낮은 LOD 사용         |
| Shadow Budget 초과   | 해상도 또는 갱신 빈도 감소   |
| Volume Budget 초과   | 내부 해상도 및 샘플 수 감소  |
| Upload Budget 초과   | 다음 프레임으로 작업 이월    |
| Frame Budget 초과    | 중요도가 낮은 효과의 품질 조절 |

품질 변화에는 Hysteresis 및 최소 유지 시간을 적용하여 설정이 매 프레임 진동하는 현상을 방지한다.

# **13. 통합 렌더링 파이프라인**

최종적으로 각 단계에서 구현한 기술은 하나의 고정된 렌더러가 아니라 합성 가능한 렌더링 기능 집합을 형성한다.

대표적인 Hybrid Rendering의 논리적 흐름이다. 투명 물체와 체적 효과의 합성 순서, 그림자 및 환경 데이터의 생성 시점 등은 실제 리소스 의존성과 구현 방식에 따라 달라질 수 있다.

## **13.1 최종 사용자 선언 예시**

```typescript
const project = runtime.define(
  world.define(
    "black-coast",

    terrain.define(
      terrain.heightfield(),
      terrain.clipmap(),

      material.layered(),
      environment.scatter()
    ),

    environment.define(
      atmosphere.physical(),

      atmosphere.clouds(
        cloud.volumetric(),
        cloud.opticalDepth()
      ),

      environment.wind(),
      environment.moisture(),

      volume.groundFog()
    ),

    water.ocean(
      wave.fft(),
      water.foam(),
      reflection.environment()
    ),

    weather.define(
      weather.dynamic()
    )
  ),

  render.define(
    "aaa-renderer",

    geometry.gpuDriven(),
    geometry.instancing(),
    geometry.lod(),
    geometry.depthImpostor(),

    lighting.pbr(),
    lighting.hdr(),
    lighting.ibl(),

    shadow.cascaded(),
    shadow.contact(),

    lighting.globalIllumination(),

    reflection.screenSpace(),
    reflection.planar(),

    temporal.motionVectors(),
    temporal.antiAliasing(),
    temporal.upscale(),

    post.motionBlur(),
    post.depthOfField(),
    post.bloom(),
    post.toneMapping(),
    post.colorGrading(),

    streaming.world(),
    streaming.virtualTexture(),
    streaming.virtualGeometry(),

    diagnostics.render(),
    profiling.gpu()
  ),

  world.instance(
    "main",
    "black-coast",

    clock.fixed(60),
    render.use("aaa-renderer")
  )
);
```

이 선언은 완성된 엔진에서 사용자에게 제공할 수 있는 목표 표현이다.

중요한 것은 선언된 함수의 순서만으로 모든 GPU 실행 순서를 결정하지 않는다는 점이다.

Render Compiler는 각 기능의 리소스 계약과 실행 조건을 분석하여 실제 실행 계획을 생성한다.

## **13.2 렌더링 기능의 독립적인 교체**

```typescript
render.define(
  "performance",

  geometry.gpuDriven(),
  lighting.pbr(),

  atmosphere.skyLut(),
  water.gerstner(),

  shadow.cascaded(),

  post.toneMapping()
);
```

```typescript
render.define(
  "cinematic",

  geometry.gpuDriven(),
  geometry.virtual(),

  lighting.pbr(),
  lighting.globalIllumination(),

  atmosphere.volumetricClouds(),
  volume.groundFog(),
  volume.volumetricLighting(),

  water.fft(),
  reflection.planar(),

  temporal.upscale(),

  post.depthOfField(),
  post.motionBlur(),
  post.colorGrading()
);
```

동일한 월드에서 서로 다른 렌더링 기능 조합을 사용할 수 있다.

Low, Medium, High, Ultra 같은 품질 설정도 내부적으로는 이러한 선언의 합성 및 재정의로 표현할 수 있다.

# **14. 렌더링 품질 정책 및 적응형 최적화**

Everlight는 렌더링 품질을 단일 정수값으로만 관리하지 않는다.

각 렌더링 기능의 시간 해상도, 공간 해상도, 지오메트리 상세도, 샘플 수를 독립적으로 조절한다.

## **14.1 품질 제어 차원**

| 차원                 | 제어 대상                     |
| ------------------ | ------------------------- |
| Spatial Resolution | 내부 렌더링 해상도                |
| Temporal Frequency | 갱신 빈도                     |
| Sample Count       | Ray March, Shadow 등의 샘플 수 |
| Geometric Error    | LOD 선택 허용 오차              |
| Draw Distance      | 렌더링 거리                    |
| Cache Residency    | GPU 상주 데이터                |
| Lighting Accuracy  | 광원 처리 정밀도                 |
| History Weight     | 시간축 누적 비율                 |

## **14.2 품질 프로파일 예시**

| 기능            | Performance | High         | Cinematic            |
| ------------- | ----------- | ------------ | -------------------- |
| 내부 해상도        | 50\~67%     | 67\~100%     | 100%                 |
| Shadow        | 2 Cascades  | 4 Cascades   | 고품질 4 Cascades 이상    |
| Cloud         | Quarter     | Half         | Half 또는 Full         |
| Fog           | Quarter     | 1/3          | Half                 |
| Reflection    | Probe       | Probe + SSR  | Hybrid + Planar      |
| GI            | Baked/Probe | Probe + SSGI | Dynamic Probe + SSGI |
| Water         | Gerstner    | FFT          | Multi-scale FFT      |
| Geometry      | 높은 허용 오차    | 중간 허용 오차     | 낮은 허용 오차             |
| Motion Blur   | 선택적         | 지원           | 고품질                  |
| Texture Cache | 작은 예산       | 중간 예산        | 큰 예산                 |

모든 수치는 초기 설계 후보이며 실제 측정을 통해 조정한다.

## **14.3 Adaptive Quality Controller**

자동 품질 조절은 관측성 데이터를 활용하는 선택적인 기능으로 제공한다.

예를 들어 GPU 비용이 증가했을 때 화면 전체 해상도를 즉시 낮추기보다, 현재 병목이 되는 체적 구름의 해상도 또는 샘플 수를 먼저 조절할 수 있다.

이는 Perceptual Efficiency를 런타임에서 실현하는 방식이다.

자동 품질 조절은 사용자가 지정한 최소 품질, 최대 품질, 변경 허용 여부를 존중해야 한다.

# **15. AI-Native Rendering**

Everlight의 차별점은 렌더링 기술을 제공하는 것뿐 아니라 AI가 렌더링 시스템을 이해하고 활용할 수 있도록 하는 데 있다.

## **15.1 Render Capability Discovery**

모든 렌더링 기능은 자신의 역량과 계약을 조회할 수 있어야 한다.

```json
{
  "id": "volume.groundFog",
  "category": "volume",
  "description": "Terrain-relative volumetric fog",
  "requires": [
    "scene.depth",
    "view.camera",
    "terrain.height"
  ],
  "produces": [
    "volume.fog.color",
    "volume.fog.transmittance"
  ],
  "parameters": {
    "density": {
      "type": "number",
      "minimum": 0
    },
    "resolutionScale": {
      "type": "number",
      "minimum": 0.125,
      "maximum": 1
    },
    "sampleCount": {
      "type": "integer",
      "minimum": 4,
      "maximum": 128
    }
  },
  "supports": [
    "temporalAccumulation",
    "depthAwareUpscaling"
  ]
}
```

이러한 정보는 수작업으로 관리하는 별도의 기능 목록이 아니라 실제 Render Feature Definition과 IR에서 가능한 한 자동으로 추출한다.

## **15.2 AI 렌더링 개선 사이클**

AI는 다음과 같은 작업을 수행할 수 있어야 한다.

| 단계           | AI의 역할                |
| ------------ | --------------------- |
| Discovery    | 사용 가능한 렌더링 기술 조회      |
| Composition  | 목표 장면에 적합한 기능 합성      |
| Validation   | 리소스 및 의존성 검증          |
| Capture      | 렌더링 결과와 Debug View 획득 |
| Analysis     | 품질 및 성능 문제 분석         |
| Modification | 선언 또는 설정 변경           |
| Comparison   | 변경 전후 결과 비교           |
| Verification | 품질 및 성능 회귀 확인         |

AI가 변경할 수 있는 범위는 프로젝트 정책에 따라 제어한다. 자동 최적화 과정에서 사용자의 아트 디렉션이나 필수 품질 조건을 임의로 훼손해서는 안 된다.

# **16. 렌더링 테스트 및 검증 체계**

렌더링 엔진의 테스트는 일반적인 단위 테스트만으로 충분하지 않다.

정확성, 시각적 품질, 시간적 안정성, 성능, 리소스 사용량을 함께 검증해야 한다.

## **16.1 테스트 분류**

| 테스트                | 검증 대상                |
| ------------------ | -------------------- |
| Unit Test          | 수학, 좌표 변환, BRDF      |
| Shader Test        | 셰이더 입력과 출력           |
| Graph Test         | 의존성, 순환, 리소스 수명      |
| Integration Test   | 렌더링 기능 간 합성          |
| Golden Image Test  | 기준 이미지 대비 시각적 회귀     |
| Temporal Test      | Ghosting, Flickering |
| Performance Test   | GPU 및 CPU 실행 비용      |
| Memory Test        | 리소스 누수, 캐시 동작        |
| Streaming Test     | 로드, 퇴거, 누락 페이지       |
| Compatibility Test | 브라우저 및 GPU 호환성       |
| Stress Test        | 대규모 인스턴스 및 광원        |
| Recovery Test      | Device Lost 및 리소스 복구 |

## **16.2 Visual Regression Testing**

동일한 월드, 카메라, 시간, Seed를 이용하여 기준 렌더링 결과와 변경된 결과를 비교한다.

Baseline

Current

Difference

개념적인 이미지 비교 예시. 실제 테스트에서는 이미지 차이와 지각적 유사도 등을 함께 평가한다.

GPU 및 브라우저별 부동소수점 차이로 인해 완전한 픽셀 일치를 강제하기 어려울 수 있다.

따라서 Pixel Difference, RMSE, SSIM 등의 허용 기준과 인간의 시각적 검토를 함께 활용한다.

## **16.3 Performance Benchmark**

렌더링 성능은 평균 FPS 하나만으로 판단하지 않는다.

| 지표                   | 목적             |
| -------------------- | -------------- |
| Frame Time p50       | 일반적인 실행 비용     |
| Frame Time p95       | 반복적인 지연        |
| Frame Time p99       | 심각한 순간 지연      |
| GPU Pass Time        | 개별 효과의 비용      |
| CPU Submission Time  | 명령 생성 및 제출 비용  |
| Pipeline Compilation | 셰이더 컴파일 끊김     |
| Streaming Latency    | 에셋 로드 지연       |
| Resource Allocation  | 논리적 GPU 메모리 규모 |
| Frame Hitch Count    | 순간적인 프레임 지연    |
| Quality Stability    | 동적 품질 변화 안정성   |

특히 BLACK SAND의 하늘 갱신 사례에서처럼 평균 FPS가 높더라도 주기적으로 발생하는 GPU Hitch는 별도로 검출해야 한다.

# **17. 대표 기술 데모 — EVERLIGHT: FRONTIER**

렌더링 엔진을 발전시키기 위해서는 기능별 작은 테스트 장면과 함께 모든 기술이 통합되는 대표 월드가 필요하다.

Death Stranding과 BLACK SAND를 참고하되 Everlight만의 독립적인 자연환경 데모를 구축한다.

[Panoramic view of black sand beach and mountain range landscapes with dramatic sky on Sólheimasandur or Solheimasandur, Iceland](https://images.openai.com/static-rsc-4/d9zNHjdjdOBy8jTIOBQn81CFL9xt9WUKeRvvrpaIKfR-w84U3DYFCawXCsomEoQ65UcnFQoZmsPVYZEI79CRmHREvClskM0Ph4bMwH8tjNg3hQYrtROfiCdVe5Q7jjM0URbowqgVd2zOk0p0PpE_6iodoXO1fdGYodrRvWLCdrVRble2JGOAb7f5iaahdHU0?purpose=inline)

[Beautiful Iceland glacial rivers flowing through the desolate landscape, taken from a helicopter](https://images.openai.com/static-rsc-4/9SN3ra7TWodbGaaKL7ehNsiU-SYb3NzZdJmpkCSuHF86V5aoIhueHmZu2AsQ5cZvX8P8C1mEr2F0_lKKOMzGAtseuuv77D-nqcDk-OKDh4w4c8nQULTS7pkB_ZdzgUro7KfwS9ntdXpZtOyTxcFDQdHj788FaTmLOblHEIJhe17j9iJiLsTxidJ3xXVRtKtF?purpose=inline)

[William Patino - Creating Atmosphere in Landscape Photography - CourseOne](https://images.openai.com/static-rsc-4/dDvmW9S9HYNWrWXb4rZf6agp5qD8m9ZQuac_E7dGIISi4ZL0msDMgVREUxfdBgYSZIO2qp8xwPnOXXR-9PiqP4-H4VUEgnVTBaZFvQT3qN9FgvvQzIwxnuHRflb-03xueyElaDGIPIkeo0lp4OJ1KqhGLIsGWsUzorrWiCY8QP8?purpose=inline)

[Eldraun Lava Field](https://images.openai.com/static-rsc-4/Cnhfg_FIrMaHo7zv7LDeods4pqtYFOH_-yViKN5IQp0dHrvbeIYRqxWOf5AYnU6K2rbi98oCXbUHz09L7KEz9Q4AAeOBQ6xZ5JEse2nVTyI10f119d_5fg8KYAMhzJL-SFwsSaEWVRUu66w6gajaHpHSjnapCASlxbIVWQS225aJYlicXPVzt0ZCoykmdp-6?purpose=inline)

13

## **17.1 월드 구성**

| 지역           | 검증 기술                               |
| ------------ | ----------------------------------- |
| 검은 모래 평원     | Terrain LOD, Surface Detail         |
| 이끼가 덮인 암석 지대 | Material Layering, GPU Instancing   |
| 광활한 산맥       | Aerial Perspective, World Streaming |
| 빙하 하천        | Flow Map, Water Rendering           |
| 해안과 바다       | FFT Ocean, Reflection               |
| 깊은 계곡        | Ground Fog, GI                      |
| 폭풍 지역        | Cloud, Weather, Particle Collision  |
| 눈이 쌓인 고지대    | Snow Accumulation, Deformation      |
| 인공 구조물       | PBR, Shadow, Virtual Geometry       |

## **17.2 단계별 데모 발전**

[devmar (@devinthewater) on X](https://images.openai.com/static-rsc-4/Mp1kC7x_-EqnAxaKuX9dWt-9tXkM9yMowRWzIfnVvlNkE9wHdP-fuJXB8nz9picuMDqZOCeLXwDqw5BxdJCQ8MW7uq-oVl3WPW3EcWL4w0A-aEXnVO77MSw_lja_AcanwOVBB7soRPWtkm5Pf0Uz4YOOidzztB3tXB6khV1jGZQ?purpose=inline)

**P0 — Rendering Foundation**

기본 지형, 카메라, Render Graph, Debug View 및 GPU Profiler를 검증한다.

[Unreal Engine 5 landscape and video :: Behance](https://images.openai.com/static-rsc-4/TxmHOjDpOLyRfXOujsOfGQskc6fnWVetP0miX2OtyFWxxSeWhrM2SgqNAa-OGoxulQMS13vHu6f_t4a7A_R9XjbLb8QTJHWeAfexSH3TFLbyNVgAghqaqqaZKRG7u4oKxd2WaaNH-HYfNh9-Ix2sqwKeom9kwuct7yPlRkqnL3k?purpose=inline)

**P1 — Physical World**

고품질 재질과 조명, 대규모 암석 배치 및 GPU Culling을 검증한다.

[Hans Strand on Fstoppers](https://images.openai.com/static-rsc-4/QHgK_jZ-zjnbbw6qVm2RZX3Neg1_6wTd_8IufdX9He13B8tJ1eZXBTKeWzvO8GgviiSxCCLd47pY0h785MuyFHyFy1eSABnwsNnqnlDPgbIVQY2bQyDV771X3HcrNkF7oLbDMOEJu7dgX6U4qwwqgjECcwZvy5WEdGfHmfKZCxg?purpose=inline)

**P2 — Living Landscape**

구름, 대기, 물, 안개가 상호작용하는 자연환경을 완성한다.

[Uncharted: Legacy of Thieves Collection PS5 review – pure gold | T3](https://images.openai.com/static-rsc-4/Chbr-6lQ64k4msfHRPO00y5eVJofkkgIt_kXJDiV4ym4w84Lvk-R13ja-icNUoN2tYQDSzA7GnnGAQR-0QeBRpfBucSYvubA_7rz0pOaDpGqFLJm7hKpp_ZHyWrGV0BD1IrSA1Y4mW3FxGnWtdSg677JkR7cMwE-oUV4zOs7910?purpose=inline)

**P3 — Interactive Environment**

날씨와 표면 변화, 플레이어 상호작용, 간접광 및 반사를 추가한다.

[Majestic Icelandic landscape with rugged mountains and dramatic coastline under cloudy skies](https://images.openai.com/static-rsc-4/IqhZBVyeZt3d-0Q2GzXq5EfVmIfbFQdj4OmqBak-f0V6jHM4vzofUI9yWDou55kYp3Y95uPJcky16PX_9eIyCUgTnQnK_56_w_wIOMhwE221GBtr98ONl2KCoysCTpXB-T61LQ4h4dDty7ODgdYR_Res5PkBoUBjPlYEKIv18rQTL_WniAEFuw9slFKvnuh3?purpose=inline)

**P4 — Massive World**

동일한 시각적 품질을 유지하며 월드의 규모를 확장한다.

대표 데모는 단순 홍보용 영상이 아니라 엔진의 품질 및 성능을 검증하는 지속적인 기준 프로젝트로 관리한다.

# **18. 최종 개발 마일스톤**

| 마일스톤 | 핵심 산출물                              | 우선순위 |
| ---- | ----------------------------------- | ---- |
| M01  | Render IR 및 Feature Contract        | P0   |
| M02  | Render Graph Compiler               | P0   |
| M03  | GPU Resource Lifecycle              | P0   |
| M04  | Shader Composition 및 Cache          | P0   |
| M05  | Render Diagnostics 및 Profiler       | P0   |
| M06  | Multi-Rate 및 Multi-Resolution       | P0   |
| M07  | PBR Material 및 HDR Pipeline         | P1   |
| M08  | IBL 및 Shadow System                 | P1   |
| M09  | GPU Scene 및 Instancing              | P1   |
| M10  | GPU Culling 및 Hi-Z                  | P1   |
| M11  | LOD 및 Depth Impostor                | P1   |
| M12  | Environment Field Contract          | P2   |
| M13  | Terrain 및 Procedural Scatter        | P2   |
| M14  | Physical Atmosphere                 | P2   |
| M15  | Volumetric Cloud 및 Optical Depth    | P2   |
| M16  | Ground Fog                          | P2   |
| M17  | Water 및 Flow Field                  | P2   |
| M18  | Motion Vector 및 Temporal History    | P2   |
| M19  | TAA 및 Temporal Upscaling            | P2   |
| M20  | Cinematic Post Processing           | P2   |
| M21  | Weather 및 GPU Particle              | P3   |
| M22  | Vegetation Interaction              | P3   |
| M23  | Runtime Surface 및 Deformation       | P3   |
| M24  | Ambient Occlusion 및 GI              | P3   |
| M25  | Hybrid Reflection                   | P3   |
| M26  | Volumetric Lighting                 | P3   |
| M27  | World Partition 및 Large Coordinates | P4   |
| M28  | Asset Streaming 및 Residency         | P4   |
| M29  | Virtual Texture                     | P4   |
| M30  | Virtual Geometry 및 HLOD             | P4   |
| M31  | Adaptive Quality Controller         | P4   |

## **18.1 기술적 난이도 및 영향도**

| 기술                  | 구현 난이도 | 시각적 영향 | 아키텍처 영향 |
| ------------------- | ------ | ------ | ------- |
| Render Graph        | 높음     | 간접적    | 매우 높음   |
| GPU Resource        | 높음     | 간접적    | 매우 높음   |
| Shader System       | 높음     | 높음     | 매우 높음   |
| Observability       | 중간\~높음 | 간접적    | 매우 높음   |
| PBR                 | 중간     | 매우 높음  | 높음      |
| IBL                 | 중간     | 매우 높음  | 높음      |
| Shadow              | 높음     | 매우 높음  | 높음      |
| GPU Culling         | 높음     | 간접적    | 높음      |
| Terrain             | 높음     | 매우 높음  | 높음      |
| Atmosphere          | 높음     | 매우 높음  | 높음      |
| Volumetric Cloud    | 매우 높음  | 매우 높음  | 높음      |
| Water               | 높음     | 매우 높음  | 중간      |
| Temporal Rendering  | 매우 높음  | 매우 높음  | 매우 높음   |
| Weather             | 중간\~높음 | 높음     | 중간      |
| Terrain Deformation | 높음     | 높음     | 높음      |
| GI                  | 매우 높음  | 매우 높음  | 높음      |
| Reflection          | 높음     | 높음     | 중간      |
| Streaming           | 매우 높음  | 간접적    | 매우 높음   |
| Virtual Texture     | 매우 높음  | 높음     | 높음      |
| Virtual Geometry    | 매우 높음  | 높음     | 매우 높음   |

난이도와 영향도는 현재 코드의 구현 상태를 평가한 것이 아니라 일반적인 기술 복잡성과 목표 아키텍처를 기준으로 한 상대적인 판단이다.

# **19. 제1원리 관점에서 가장 중요한 작업**

위의 31개 마일스톤을 모두 동일하게 중요하다고 볼 필요는 없다.

Everlight가 지금까지 정립한 선언형 및 함수 합성 철학을 렌더링 영역에서도 유지하기 위해서는 다음 네 가지 기반이 특히 중요하다.

FOUNDATION 01

## **Render Feature Contract**

모든 렌더링 기술이 무엇을 요구하고 무엇을 제공하는지 선언하는 공통 계약.

FOUNDATION 02

## **Render Graph & Resource Model**

독립적인 렌더링 기술을 유효한 GPU 실행 계획으로 변환하는 기반.

FOUNDATION 03

## **Spatiotemporal Scheduling**

공간 해상도와 시간적 갱신 빈도를 독립적으로 제어하는 기반.

FOUNDATION 04

## **Observable Rendering**

인간과 AI가 렌더링 과정과 비용을 이해하고 개선할 수 있는 기반.

이 네 가지가 제대로 설계되면 이후 구현하는 Atmosphere, Cloud, Water, GI, Virtual Geometry는 엔진 코어에 대한 지속적인 구조 변경 없이 새로운 Render Feature로 도입할 수 있는 방향으로 발전할 수 있다.

반대로 이러한 기반 없이 개별 렌더링 기술부터 추가하면, 기능이 늘어날수록 렌더러 내부의 의존성과 특수 처리도 함께 증가할 가능성이 높다.

# **20. 결론**

Everlight가 지향해야 하는 것은 단순히 WebGPU로 고품질 그래픽을 렌더링하는 엔진이 아니다.

**AAA 수준의 렌더링 기술을 선언하고, 합성하고, 관측하고, 최적화할 수 있는 렌더링 플랫폼**이다.

EVERLIGHT RENDERING

# **Visual Fidelity.**

# **Perceptual Efficiency.**

# **Physical Coherence.**

Declarative · Composable · Observable

시각적 충실도를 목표로 하고, 지각적 효율성을 방법으로 삼으며, 물리적으로 일관된 세계를 표현한다.

BLACK SAND에서 보여준 Optical Depth 공유, Depth Impostor, 저해상도 안개, 하늘의 분할 갱신은 각각의 특수한 최적화 기술로만 보아서는 안 된다.

Everlight에서는 이러한 기법을 다음과 같은 범용 아키텍처의 결과로 수용할 수 있어야 한다.

| BLACK SAND의 기술           | Everlight의 범용 기반                   |
| ------------------------ | ---------------------------------- |
| RGBA Cloud Optical Depth | Shared Environment Field           |
| 하늘 8Hz 갱신                | Multi-Rate Scheduling              |
| 하늘 텍스처 분할 생성             | Incremental GPU Work               |
| 세 개의 Sky Buffer          | Versioned Resource History         |
| 720p Ground Fog          | Multi-Resolution Rendering         |
| Log Depth 기반 확대          | Depth-aware Upsampling             |
| GPU 암석 선택                | GPU-Driven Geometry                |
| Depth Impostor           | Composable Geometry Representation |
| 우박 충돌                    | GPU Particle Interaction           |
| 독수리 버텍스 애니메이션            | GPU Animation 및 Vertex Deformation |
| 하천 흐름                    | Vector Field                       |
| 선택적 평면 반사                | Filtered Render Pass               |
| 33³ Color LUT            | Data-Driven Color Pipeline         |

이러한 일반화가 Everlight의 핵심 경쟁력이 될 수 있다.

> 특정한 렌더링 효과를 구현하는 데 그치지 않고, 그 효과를 가능하게 만든 원리를 재사용 가능한 엔진의 역량으로 만든다.

**제안서의 적용 범위 및 유의사항**

본 제안서는 기존에 논의한 Everlight의 선언형·함수 합성·멀티 월드·관측성 설계와 제공된 BLACK SAND 기술 사례를 기반으로 작성했다.

현재 horizon 레포지토리의 렌더러 소스 코드를 직접 검증한 결과는 아니므로, 기존 기능의 구현 여부나 부족한 부분을 단정하지 않는다. 패키지 구조, API, GPU 예산, 품질 설정, 알고리즘 선택은 목표 아키텍처를 설명하기 위해 제안한 것이다.

실제 구현에 착수하기 전에는 현재 Render IR, Runtime Context, GPU Resource, Shader System을 분석하여 기존 구조에서 재사용할 수 있는 부분과 추가로 구현해야 하는 부분을 구분하는 것이 필요하다.
