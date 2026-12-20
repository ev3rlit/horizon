# **캔버스 중심 선언형 게임 엔진 — 에디터 아키텍처 제안**

## **1. 설계 철학**

이 에디터의 핵심은 특정 도메인을 위한 독립적인 편집기를 만드는 것이 아니라, 독립적인 편집 기능을 제공하고 이를 사용자가 자유롭게 합성할 수 있도록 하는 것입니다.

World Editor, Material Editor, Animation Editor, StateTree Editor 등은 엔진에 하드코딩된 독립적인 애플리케이션이 아닙니다. 각각의 목적에 맞게 캔버스 오브젝트를 배치하고 관계를 정의한 기본 프리셋입니다.

다음과 같은 설계 원칙을 기반으로 합니다.

- **Editor as Data** — 에디터의 구성 자체를 데이터로 표현한다.
- **Editor as Composition** — 독립적인 기능들을 합성하여 에디터를 구성한다.
- **Canvas First** — 모든 편집 기능은 캔버스에 배치할 수 있다.
- **Domain Agnostic Workspace** — 작업 공간은 특정 도메인에 종속되지 않는다.
- **Relation Oriented** — 오브젝트 사이의 관계를 명시적으로 선언한다.
- **Declarative Configuration** — 편집 환경과 기능의 구성을 선언적으로 정의한다.
- **CLI First** — GUI에서 가능한 편집 작업을 원칙적으로 CLI에서도 수행할 수 있다.
- **Extensible by Design** — 엔진 개발자와 사용자가 동일한 확장 체계를 사용한다.

기존에 이야기했던 선언형 게임 엔진과 함수 합성의 철학을 에디터 자체에도 적용하는 구조입니다.

에디터의 모든 편집 기능이 공통 캔버스 및 서비스 계층을 사용하는 구조

## **2. 전체 패키지 구조**

구현 언어에 종속되지 않는 논리적인 모노레포 패키지 구조를 기준으로 제안합니다. 실제 디렉터리와 빌드 단위는 엔진의 구현 언어에 맞게 조정하면 됩니다.

```
engine/
│
├── packages/
│   │
│   ├── core/
│   ├── runtime/
│   ├── domains/
│   ├── editor/
│   ├── tooling/
│   └── extensions/
│
├── applications/
│   ├── editor/
│   ├── player/
│   ├── cli/
│   └── headless/
│
├── presets/
│   ├── canvases/
│   ├── workspaces/
│   ├── graphs/
│   └── templates/
│
├── schemas/
├── plugins/
├── examples/
├── tests/
└── documentation/
```

### **2.1 Core — 공통 기반 시스템**

```
core/
├── identity/
├── types/
├── schema/
├── reflection/
├── serialization/
├── registry/
├── property/
├── reference/
├── relation/
├── composition/
├── expression/
├── event/
├── signal/
├── command/
├── transaction/
├── validation/
├── diagnostics/
├── lifecycle/
└── plugin/
```

| 패키지           | 역할              |
| ------------- | --------------- |
| identity      | 오브젝트의 고유 식별자    |
| types         | 공통 타입 시스템       |
| schema        | 선언형 데이터 구조 정의   |
| reflection    | 타입 및 속성 정보 조회   |
| serialization | 직렬화 및 역직렬화      |
| registry      | 타입, 기능, 오브젝트 등록 |
| property      | 속성 조회 및 변경      |
| reference     | 오브젝트 간 참조       |
| relation      | 오브젝트 간 관계 표현    |
| composition   | 기능 및 연산 합성      |
| expression    | 선언형 표현식 평가      |
| event         | 이벤트 전달          |
| signal        | 반응형 상태 및 데이터 전달 |
| command       | 실행 가능한 명령 정의    |
| transaction   | 원자적 변경 및 롤백     |
| validation    | 타입 및 관계 검증      |
| diagnostics   | 오류, 경고, 진단 정보   |
| lifecycle     | 생성, 활성화, 종료 관리  |
| plugin        | 확장 모듈 등록 및 관리   |

이 계층은 에디터에 의존하지 않습니다. GUI, CLI, 게임 런타임, 헤드리스 환경 모두 동일한 기반 시스템을 사용할 수 있습니다.

### **2.2 Runtime — 게임 실행 기반**

```
runtime/
├── world/
├── entity/
├── component/
├── system/
├── resource/
├── scheduler/
├── execution/
├── graph/
├── binding/
├── scene/
├── input/
├── time/
├── streaming/
├── persistence/
└── platform/
```

런타임은 실제 게임의 상태와 실행을 담당합니다.

에디터를 종료하거나 제거하더라도 게임은 독립적으로 실행될 수 있어야 합니다. 캔버스의 레이아웃이나 패널의 상태가 게임 런타임에 영향을 주어서는 안 됩니다.

### **2.3 Domains — 게임 개발 도메인**

```
domains/
├── rendering/
│   ├── material/
│   ├── shader/
│   ├── lighting/
│   ├── shadow/
│   ├── atmosphere/
│   ├── postprocess/
│   └── rendergraph/
│
├── animation/
│   ├── skeleton/
│   ├── clip/
│   ├── blend/
│   ├── rig/
│   ├── ik/
│   └── retargeting/
│
├── physics/
│   ├── collision/
│   ├── rigidbody/
│   ├── constraint/
│   ├── cloth/
│   ├── destruction/
│   └── deformation/
│
├── gameplay/
│   ├── ability/
│   ├── attribute/
│   ├── effect/
│   ├── state/
│   ├── interaction/
│   └── quest/
│
├── ai/
│   ├── statetree/
│   ├── behaviortree/
│   ├── blackboard/
│   ├── perception/
│   ├── navigation/
│   └── utility/
│
├── audio/
├── particles/
├── terrain/
├── vegetation/
├── procedural/
├── cinematic/
├── ui/
├── networking/
├── localization/
└── gamedata/
```

각 도메인은 자체 데이터 모델, 스키마, 연산, 검증기, 컴파일러 등을 제공합니다.

중요한 것은 `domains/rendering/material`이 Material Editor라는 GUI의 존재를 알 필요가 없다는 것입니다.

### **2.4 Editor — 에디터 프레임워크**

```
editor/
├── application/
├── workspace/
├── document/
├── canvas/
│   ├── model/
│   ├── camera/
│   ├── layout/
│   ├── spatial/
│   ├── interaction/
│   ├── selection/
│   ├── rendering/
│   └── persistence/
│
├── object/
│   ├── registry/
│   ├── factory/
│   ├── lifecycle/
│   ├── container/
│   ├── presentation/
│   └── capabilities/
│
├── graph/
│   ├── model/
│   ├── node/
│   ├── port/
│   ├── edge/
│   ├── layout/
│   ├── interaction/
│   └── visualization/
│
├── binding/
├── context/
├── command/
├── history/
├── clipboard/
├── dragdrop/
├── search/
├── docking/
├── window/
├── tab/
├── preset/
├── theme/
├── shortcut/
├── notification/
├── preview/
├── panels/
└── services/
```

### **2.5 Tooling — 자동화 및 외부 연동**

```
tooling/
├── cli/
├── command-api/
├── scripting/
├── automation/
├── agent/
├── mcp/
├── importers/
├── exporters/
├── asset-pipeline/
├── shader-compiler/
├── build/
├── packaging/
├── testing/
└── profiling/
```

CLI와 AI 에이전트는 에디터 화면을 직접 조작하는 대신 공통 명령 API를 통해 프로젝트 및 에디터의 상태를 변경합니다.

### **2.6 패키지 의존성**

런타임이 에디터를 참조하거나, 도메인 시스템이 특정 패널의 구현을 참조하는 역방향 의존성은 금지하는 것이 좋습니다.

## **3. 에디터의 핵심 데이터 모델**

에디터를 구성하는 개념들을 다음과 같이 구분합니다.

| 개념            | 정의                             |
| ------------- | ------------------------------ |
| Workspace     | 전체 작업 환경                       |
| Window        | 운영체제 또는 애플리케이션의 창              |
| Tab           | 캔버스 또는 문서를 여는 탐색 수단            |
| Canvas        | 오브젝트가 배치되는 독립적인 작업 공간          |
| Canvas Object | 캔버스에 배치 가능한 오브젝트               |
| Panel         | 복합적인 편집 기능을 제공하는 Canvas Object |
| Node          | 연산 또는 데이터 관계를 시각화하는 요소         |
| Graph         | 노드와 연결 관계로 구성된 데이터 모델          |
| Document      | 실제 편집 대상 데이터                   |
| Context       | 현재 편집 대상과 작업 상태                |
| Binding       | 데이터 및 상태 연결                    |
| Preset        | 재사용 가능한 작업 환경 구성               |

여기서 특히 `Document`와 `Canvas`를 구분해야 합니다.

PBR Material은 Document이고, PBR Material을 편집하는 Shader Graph Panel은 Canvas Object입니다. 하나의 Material을 서로 다른 캔버스에서 동시에 열어 편집하는 것도 가능합니다.

서로 다른 캔버스 오브젝트가 동일한 원본 데이터를 편집한다.

## **4. Canvas Object 시스템**

모든 캔버스 오브젝트가 동일한 내부 구현을 가질 필요는 없습니다. 대신 공통 인터페이스와 Capability를 통해 지원하는 기능을 선언하도록 구성합니다.

```
interface CanvasObject {
    id: ObjectId;
    type: TypeId;
    schemaVersion: number;

    transform: CanvasTransform;
    presentation: PresentationConfig;

    properties: PropertyMap;
    bindings: Binding[];
    children?: ObjectId[];
}
```

Canvas Object의 유형은 다음과 같이 구성할 수 있습니다.

| 유형            | 설명         | 예시              |
| ------------- | ---------- | --------------- |
| Panel         | 복합 편집 기능   | Inspector       |
| View          | 데이터 시각화    | Viewport        |
| Graph         | 관계 편집 환경   | Shader Graph    |
| Node          | 개별 연산 표현   | Multiply        |
| Control       | 단일 조작 기능   | Slider          |
| Container     | 오브젝트 그룹    | Frame           |
| Document View | 문서 표현      | Markdown        |
| Monitor       | 실시간 데이터 관찰 | FPS Monitor     |
| Portal        | 다른 공간 참조   | Embedded Canvas |
| Decoration    | 작업 공간 보조   | Label, Image    |

### **4.1 Capability 기반 확장**

객체지향적인 깊은 상속 계층보다는 기능 단위의 합성을 권장합니다.

```
interface ObjectCapabilities {
    selectable?: Selectable;
    movable?: Movable;
    resizable?: Resizable;
    focusable?: Focusable;
    bindable?: Bindable;
    inspectable?: Inspectable;
    serializable?: Serializable;
    executable?: Executable;
    dockable?: Dockable;
    collapsible?: Collapsible;
    searchable?: Searchable;
}
```

예를 들어 Viewport는 `Resizable`, `Focusable`, `Bindable`을 제공하고, Shader Node는 `Movable`, `Inspectable`, `Bindable`을 제공할 수 있습니다.

기능 추가를 위해 기존 클래스의 상속 계층을 계속 변경할 필요가 없어집니다.

### **4.2 공통 생명주기**

```
Registered
    ↓
Created
    ↓
Mounted
    ↓
Active ←→ Suspended
    ↓
Unmounted
    ↓
Disposed
```

특히 Viewport, Shader Preview, Particle Preview처럼 GPU 리소스를 사용하는 오브젝트는 화면에 표시되지 않을 때 실행을 중단하거나 렌더링 빈도를 낮출 수 있어야 합니다.

캔버스에 존재하는 것과 현재 실행 중인 것은 서로 다른 상태입니다.

## **5. 캔버스와 그래프의 통합**

이 엔진에서는 캔버스 위에 Graph Panel을 배치하는 방식과 개별 노드를 직접 배치하는 방식을 모두 지원하는 것을 장기적인 목표로 삼을 수 있습니다.

Graph PanelNative NodesHybrid

**Graph Panel 방식**

그래프 전체가 독립적인 편집 오브젝트로 존재한다. 복잡한 그래프를 관리하기 적합하다.

단, 세 방식은 별개의 게임 실행 모델이 아니라 동일한 Graph Document를 표현하는 서로 다른 View가 되는 것이 좋습니다.

노드를 그룹 안에서 밖으로 이동했다고 해서 셰이더의 실행 의미가 바뀌어서는 안 됩니다.

### **5.1 그래프의 공통 기반**

Shader Graph, Animation Graph, StateTree, Behavior Tree 등을 각각 처음부터 구현할 필요는 없습니다.

공통 Graph Framework를 제공하고 도메인별로 노드의 의미와 실행 규칙을 확장하는 방식이 적합합니다.

```
editor/graph/
├── core/
│   ├── node
│   ├── port
│   ├── edge
│   ├── group
│   └── subgraph
│
├── interaction/
│   ├── selection
│   ├── connection
│   ├── drag
│   ├── snapping
│   └── navigation
│
├── presentation/
│   ├── node-renderer
│   ├── edge-renderer
│   ├── minimap
│   └── overlay
│
└── services/
    ├── type-checking
    ├── validation
    ├── auto-layout
    ├── search
    └── diagnostics
```

| 그래프 유형           | 실행 의미           |
| ---------------- | --------------- |
| Dataflow Graph   | 데이터 의존성         |
| Function Graph   | 함수 합성 및 평가      |
| Execution Graph  | 명령 실행 순서        |
| Shader Graph     | GPU 프로그램 구성     |
| Animation Graph  | Pose 평가 및 합성    |
| State Machine    | 상태 및 전이         |
| StateTree        | 계층적 상태 선택 및 실행  |
| Behavior Tree    | 행동 선택 및 실행      |
| Render Graph     | 렌더 패스 및 리소스 의존성 |
| Dependency Graph | 리소스 간 의존성       |
| Audio Graph      | 오디오 신호 처리       |
| Procedural Graph | 절차적 데이터 생성      |
| UI Graph         | UI 상태 및 상호작용    |

그래프의 시각적 표현과 조작 방식은 공유하지만, 실행 의미까지 무리하게 통합하지는 않습니다.

예를 들어 Shader Graph의 순환 참조와 State Machine의 순환 전이는 전혀 다른 의미를 가지기 때문입니다.

## **6. 궁극적으로 필요한 패널 목록**

아래는 장기적으로 범용 게임 엔진이 갖출 수 있는 패널의 전체적인 구성입니다.

모든 패널은 독립적으로 등록되며, 어떤 캔버스에도 배치할 수 있다는 전제를 유지합니다.

### **6.1 공통 편집 패널**

```
editor/panels/common/
```

| 패널                | 역할                |
| ----------------- | ----------------- |
| Inspector         | 선택된 오브젝트의 속성 편집   |
| Property Table    | 여러 오브젝트의 속성 일괄 편집 |
| Object Explorer   | 오브젝트 탐색           |
| Hierarchy         | 계층 관계 편집          |
| Outliner          | 구조 및 가시성 관리       |
| Collection        | 오브젝트 그룹 관리        |
| Selection Manager | 선택 집합 관리          |
| Search            | 프로젝트 전체 검색        |
| Command Palette   | 명령 검색 및 실행        |
| History           | Undo/Redo 이력      |
| Bookmark          | 위치 및 오브젝트 북마크     |
| Reference Viewer  | 참조 관계 조회          |
| Dependency Graph  | 의존성 시각화           |
| Diff Viewer       | 변경 사항 비교          |
| Validation        | 유효성 검증 결과         |
| Object Registry   | 등록된 오브젝트 타입 탐색    |
| Type Explorer     | 타입 시스템 탐색         |
| Schema Editor     | 데이터 스키마 편집        |

Inspector는 특정 도메인에 종속되지 않는 범용 오브젝트여야 합니다.

Reflection과 Property Schema를 기반으로 기본 편집 UI를 자동 생성하고, 필요한 경우 도메인별 Custom Property Renderer를 등록할 수 있도록 합니다.

### **6.2 월드 및 레벨 디자인 패널**

```
editor/panels/world/
```

| 패널                    | 역할              |
| --------------------- | --------------- |
| World Viewport        | 월드의 실시간 3D 편집   |
| Orthographic Viewport | 정사영 기반 편집       |
| Scene Hierarchy       | 씬 오브젝트 계층 관리    |
| Entity Explorer       | 엔티티 탐색          |
| Component Editor      | 컴포넌트 구성 편집      |
| Transform Editor      | 위치, 회전, 스케일 편집  |
| World Settings        | 월드 설정           |
| Level Manager         | 레벨 구성 관리        |
| Layer Manager         | 레이어 관리          |
| World Partition       | 월드 공간 분할 관리     |
| Streaming Monitor     | 스트리밍 상태 확인      |
| Spatial Map           | 월드 공간의 2D 표현    |
| Minimap Editor        | 미니맵 구성          |
| Prefab Editor         | 재사용 가능한 오브젝트 구성 |
| Placement Browser     | 배치 가능한 오브젝트 탐색  |
| Spline Editor         | 경로 및 곡선 편집      |
| Volume Editor         | 공간 볼륨 편집        |
| Environment Editor    | 환경 설정           |
| World Time            | 시간 및 낮·밤 제어     |
| Weather Controller    | 날씨 상태 제어        |

[Codex で Unreal MCP を試す](https://images.openai.com/static-rsc-4/w1mV5HJSoSko_Nwwk-nHVW0sLCtSkls5zH4XNV0BWErcayesp0Qr95Nk7CqnilzuN2wVNDcoM15hCI68oxlIs73rYKjucBMUzFnrFpRnViEZGfscfSz0SvCQ1nHEN8lCJ1v0sb50TouoSduf42et8xSBrGIkW01CD73L0Jb2Y1I?purpose=inline)

World Viewport

[A First Look at the World Partition System in UE5](https://images.openai.com/static-rsc-4/OMxZPkplZADz7VT3iu6POcWQfKEj3svpXhjBaVlvOqowfzuBCXmVBKJbBrUrpfiog9-7nD4lmTyCNO7_DPxxKRjwliO7Gz9MzZiimP2axfboyTN4m97abGzNRE-7PZbZNHF5FlFBBI2rQv3An_oVUeHjMqrkptZH2wPX_LE52hk?purpose=inline)

World Partition

### **6.3 렌더링 및 TA 패널**

```
editor/panels/rendering/
```

이 영역은 엔진의 그래픽 기술과 Technical Art 작업을 위한 핵심 도구입니다.

| 패널                      | 역할             |
| ----------------------- | -------------- |
| Material Graph          | 머티리얼 그래프 편집    |
| PBR Shader Graph        | PBR 셰이더 구성     |
| Shader Source           | 셰이더 소스 편집      |
| Shader Preview          | 셰이더 결과 미리보기    |
| Material Preview        | 머티리얼 프리뷰       |
| Material Instance       | 인스턴스 파라미터 편집   |
| Material Layers         | 머티리얼 레이어 합성    |
| Texture Viewer          | 텍스처 조회         |
| Texture Graph           | 절차적 텍스처 생성     |
| Texture Baker           | 텍스처 베이킹        |
| UV Editor               | UV 편집          |
| Render Graph            | 렌더링 패스 구성      |
| Render Target Viewer    | 렌더 타깃 확인       |
| Framebuffer Viewer      | 프레임버퍼 확인       |
| G-Buffer Viewer         | G-Buffer 채널 확인 |
| Lighting Editor         | 광원 구성          |
| Light Probe Editor      | 광원 프로브 관리      |
| Reflection Probe Editor | 반사 프로브 관리      |
| Shadow Debugger         | 그림자 상태 분석      |
| Global Illumination     | 간접광 설정 및 분석    |
| Atmosphere Editor       | 대기 산란 설정       |
| Cloud Editor            | 구름 구성          |
| Fog Editor              | 안개 및 볼류메트릭 설정  |
| Post Process Graph      | 후처리 효과 합성      |
| Color Grading           | 색상 보정          |
| Exposure Monitor        | 노출 상태 확인       |
| GPU Profiler            | GPU 실행 시간 분석   |
| Shader Diagnostics      | 셰이더 컴파일 진단     |
| Shader Variant Explorer | 셰이더 변형 관리      |
| Overdraw Viewer         | 오버드로 분석        |
| LOD Preview             | LOD 전환 확인      |
| Virtual Texture Monitor | 가상 텍스처 상태 분석   |

[Physically Based Materials in Unreal Engine   | Unreal Engine 5.7 Documentation | Epic Developer Community](https://images.openai.com/static-rsc-4/Et0Y_Or9_1KikxEkshzwkM2HZTwLtupgsJ3ArXk_2ZVBM-N1Jf-nZZF5xxlwPff05jkCmy8nQ-5WO5sCJVdk102OsxYWimZnNSG-MBUcysFBv2OT6l-oGUc3WCtngf-0hgp__g-W7oSKdAaG8CgjhMvxNroT6iNcX4oMc34U0U4?purpose=inline)

PBR Shader Graph

[Substance 3D Designer 2025 | Deku Deals](https://images.openai.com/static-rsc-4/tQFH6gX8-k4asdrWee_QJIC7yG9u_Y0LvrbhACXuhnSRGp94U081BCh2Da-fc4sq2rYpT4MPPpr17dzL0WRHEgDkpNyi6SjwrWybxMr2FxYh545l7yJa8hMuiO6rV6Bzw29LehuEiu1fj16nAnrWUf2khbbaU-xteeB2ZsQ2o9w?purpose=inline)

Procedural Texture Graph

[Arm Community](https://images.openai.com/static-rsc-4/XESei27GkG3d2W8NTfP4M6VStSzzYZ0T9ZDkR6GLx3tu9uRjBjXibGL1JT_a4shoFeFjPvGK3z-CRuw7FbksPOOCdj2Ok6r_M2JA3C-NzkhGo9-mDmuNb7Xb8Hm7u443xxfDSBcglS78Auz_zx4A76cyNnNp0nITfa5OBu7qHUE?purpose=inline)

G-Buffer Viewer

[Profiling & Optimizing for the best performance in Unreal Engine](https://images.openai.com/static-rsc-4/Gz23vWjiZWP2c0oaZNArVGBjasfDll1-79O65zKbIbZCmPTIGDGHDjCrTfcU_Ex5gJ9_Kjjrw5cJR6-iShsxfo9E1sQ4uCxm5xKkS8_w88Xtv-1MvyRfOH0M15zcc-hNLHYzO98u1-1FLtcLsaudldJ-if24HR4Dx35B4aNjaE0?purpose=inline)

GPU Profiler

TA가 셰이더를 작업할 때 Material Graph, G-Buffer Viewer, GPU Profiler, World Viewport를 하나의 캔버스에 배치하는 것도 가능합니다.

셰이더의 시각적인 결과와 실제 렌더링 비용을 동일한 작업 공간에서 확인할 수 있는 것입니다.

### **6.4 메시 및 지오메트리 패널**

```
editor/panels/geometry/
```

| 패널                | 역할             |
| ----------------- | -------------- |
| Mesh Viewer       | 메시 미리보기        |
| Mesh Editor       | 메시 편집          |
| Geometry Graph    | 절차적 지오메트리 생성   |
| Topology Viewer   | 메시 토폴로지 확인     |
| Vertex Editor     | 정점 속성 편집       |
| Vertex Paint      | 정점 색상 및 속성 페인팅 |
| Normal Editor     | 노멀 편집          |
| UV Unwrap         | UV 전개          |
| Mesh Simplifier   | 메시 단순화         |
| LOD Generator     | LOD 생성         |
| Mesh Baker        | 메시 속성 베이킹      |
| Geometry Cache    | 지오메트리 캐시 관리    |
| Instancing Editor | 인스턴싱 구성        |
| Mesh Statistics   | 정점 및 폴리곤 통계    |

### **6.5 애니메이션 패널**

```
editor/panels/animation/
```

| 패널                      | 역할             |
| ----------------------- | -------------- |
| Animation Viewport      | 애니메이션 미리보기     |
| Animation Graph         | 애니메이션 평가 구조 편집 |
| Animation Timeline      | 시간축 기반 편집      |
| Animation Clip Editor   | 애니메이션 클립 편집    |
| Animation State Machine | 애니메이션 상태 전이    |
| Skeleton Tree           | 본 계층 관리        |
| Skeleton Editor         | 스켈레톤 편집        |
| Rig Graph               | 리깅 로직 구성       |
| IK Editor               | 역운동학 설정        |
| FK Editor               | 순운동학 설정        |
| Constraint Editor       | 본 제약 조건 편집     |
| Blend Space             | 다차원 애니메이션 블렌딩  |
| Pose Library            | 포즈 관리          |
| Pose Search             | 포즈 검색 및 매칭     |
| Curve Editor            | 애니메이션 커브 편집    |
| Keyframe Editor         | 키프레임 편집        |
| Animation Layers        | 애니메이션 레이어 구성   |
| Animation Retargeter    | 스켈레톤 간 리타기팅    |
| Motion Matching         | 모션 매칭 설정       |
| Root Motion Viewer      | 루트 모션 확인       |
| Animation Event Editor  | 시간 기반 이벤트 편집   |
| Morph Target Editor     | 모프 타깃 편집       |
| Skin Weight Editor      | 스킨 가중치 편집      |
| Animation Debugger      | 평가 결과 및 상태 분석  |

[Unreal Engine 5 C++ Advanced Action RPG 六章笔记_unreal engine 5 c++: advanced action rpg-CSDN博客](https://images.openai.com/static-rsc-4/GzLKhFvo0g28G4lHJ4eeYu0vL4-JjL1uwd1TETlH600Jj--wWe9Ixz7G-k36feqvovaWxkcUO3Qjpb5z3pch-lr5gOpaS7DkoFQWYbp_yqGS36pr6_7yTIK-5R_LTR87XAloKlde9FIykt_iUXn5EGvm2hzDzRb--UhbzylfeiU?purpose=inline)

Animation Graph

[Buzz Lightyear Rig free 3D model animated rigged | CGTrader](https://images.openai.com/static-rsc-4/vv04oplJCx5RG1O5uiL4U_SOuJ9QK5dZ3U6vGbWAjg0C7UQLr0gf3ivAsgwhO2NrbQLCpaSIhAOIlMuVT_kIwG1h0Rlzsti6F1pz07ppLNRtVEveNqoOqGlLVaPTuhiDegh2txsnC7u4tx_uOrU2WFh9pCnpLgt4KN-BC1Yg3AM?purpose=inline)

Rig Graph

[third person shooter— single player shooter game against AI](https://images.openai.com/static-rsc-4/BnYDpUMxRo76v-kRXf_5PZdJw70PgwsVyZ4dkBQzCD8QbcNwPBjzfpIDKCidkA2HU37hW1qoq9DQHAxgg6KunJhzmnhW76M87qXYboDS1xHR5NVn3O79h9bnlq_Fx3hJwkulqwkbXwBBQ7mHXDs-1ZtbzX_pVA0g2QsQDQhwmVw?purpose=inline)

Blend Space

[Graph Editor - Blender Fundamentals 4.5 LTS - Blender Studio](https://images.openai.com/static-rsc-4/GnOLT_PHy8GuDuLkjz3sPdvSLxhxcISBN8IJbGi2e1pF_z6PnkMkVwFAqzMM5ojmHujqU6RrHKrHNnOkc66HtpOLM_g3HVFBq0ewKEouNSraiQDGVyLtvs49i9FaRveXONnJpIGfNC0qzyI-AoUvGLAopHOW1DhIJW84xao_DoQ?purpose=inline)

Curve Editor

### **6.6 게임플레이 및 로직 패널**

```
editor/panels/gameplay/
```

| 패널                   | 역할          |
| -------------------- | ----------- |
| Function Graph       | 함수 합성       |
| Logic Graph          | 게임 로직 구성    |
| Expression Editor    | 선언형 표현식 편집  |
| Event Graph          | 이벤트 처리 구성   |
| State Machine        | 상태 및 전이 편집  |
| Ability Editor       | 능력 및 스킬 구성  |
| Attribute Editor     | 속성 시스템 편집   |
| Effect Graph         | 효과 및 버프 구성  |
| Tag Editor           | 게임플레이 태그 관리 |
| Interaction Editor   | 상호작용 구성     |
| Quest Graph          | 퀘스트 흐름 편집   |
| Dialogue Graph       | 대화 구조 편집    |
| Inventory Editor     | 인벤토리 구성     |
| Item Editor          | 아이템 정의      |
| Damage Graph         | 피해 계산 구조    |
| Rule Editor          | 게임 규칙 정의    |
| Condition Editor     | 조건식 구성      |
| Input Action Editor  | 입력 액션 관리    |
| Input Mapping Editor | 입력 매핑 관리    |
| Gameplay Debugger    | 게임플레이 상태 분석 |

기존에 논의했던 함수 합성 중심의 프로그래밍 모델에서는 Function Graph, Expression Editor, Relation Editor가 특히 중요해집니다.

이러한 패널은 단순히 시각적 스크립팅을 위한 도구가 아니라 엔진의 선언형 프로그래밍 모델을 직접 표현하는 인터페이스가 됩니다.

### **6.7 AI 및 상태 관리 패널**

```
editor/panels/ai/
```

| 패널                   | 역할           |
| -------------------- | ------------ |
| StateTree Editor     | 계층적 상태 구성    |
| Behavior Tree        | 행동 트리 편집     |
| Blackboard           | AI 공유 데이터 편집 |
| Utility Graph        | 효용 기반 의사결정   |
| Decision Graph       | 의사결정 관계 표현   |
| Perception Editor    | 감지 시스템 설정    |
| Navigation Mesh      | 이동 가능 영역 편집  |
| Navigation Graph     | 이동 경로 그래프    |
| Pathfinding Debugger | 경로 탐색 분석     |
| Environment Query    | 환경 질의 구성     |
| Crowd Editor         | 군중 시뮬레이션 설정  |
| Agent Inspector      | 개별 AI 상태 확인  |
| AI Debugger          | 행동 및 상태 추적   |
| State History        | 상태 변화 이력     |
| Decision Trace       | 의사결정 근거 추적   |

[Unreal Engine 5.7 Release Notes | Unreal Engine 5.7 Documentation | Epic Developer Community](https://images.openai.com/static-rsc-4/CILsDdX2JzT8E-OO9ocwClafOuYRCySFGRkY7toES31eC9FO3ulxGXkxT2wJLCCra3ciq6q3Q4R3rw6hNSBtqwUzlpDlcY0-WRHuxBPPj1VKeG95INky8mfsOYsA-17ngT9o-ku4ULMPF5EpYWJHZHKJ7iPb-RFPu3nQYhzY2kI?purpose=inline)

StateTree Editor

[Unreal Engine 4.4 Released!](https://images.openai.com/static-rsc-4/A9hzHwk5cR7REw7GUfO0Nkn6mjTVwHzGeUMEPv9Hsm52_TiBX233Ib45YkFpH0a9PVDJSTwgSvy-kGD5m3j2286EnxRO7SwpXtkTZW7ZBakaUeDR-u5d7AHgzINRIFSwdzJ6RtwnN3HIk9DsZ2UBh4VDbPvHiqVXoAluXmpGOKw?purpose=inline)

Behavior Tree

### **6.8 물리 및 시뮬레이션 패널**

```
editor/panels/physics/
```

| 패널                   | 역할            |
| -------------------- | ------------- |
| Physics Viewport     | 물리 시뮬레이션 확인   |
| Collision Editor     | 충돌 형상 편집      |
| Physics Asset Editor | 물리 에셋 구성      |
| Rigid Body Editor    | 강체 속성 편집      |
| Joint Editor         | 관절 구성         |
| Constraint Graph     | 물리 제약 관계 편집   |
| Physics Material     | 마찰 및 반발 계수 설정 |
| Cloth Editor         | 천 시뮬레이션       |
| Hair Simulation      | 모발 물리 설정      |
| Soft Body Editor     | 연체 시뮬레이션      |
| Destruction Editor   | 파괴 시스템 구성     |
| Fracture Editor      | 메시 파편화        |
| Vehicle Editor       | 차량 물리 구성      |
| Fluid Editor         | 유체 시뮬레이션      |
| Deformation Editor   | 지형 및 메시 변형    |
| Force Field Editor   | 힘 및 공간 필드 구성  |
| Physics Debugger     | 물리 상태 시각화     |
| Contact Monitor      | 접촉 및 충돌 분석    |
| Simulation Recorder  | 시뮬레이션 기록 및 재생 |

### **6.9 VFX 및 파티클 패널**

```
editor/panels/vfx/
```

| 패널                   | 역할          |
| -------------------- | ----------- |
| Particle Graph       | 파티클 시스템 구성  |
| Emitter Editor       | 방출기 설정      |
| Particle Preview     | 파티클 미리보기    |
| Particle Attribute   | 파티클 속성 편집   |
| VFX Timeline         | 효과 시간축 편집   |
| Vector Field Editor  | 벡터 필드 구성    |
| Trail Editor         | 궤적 효과 편집    |
| Ribbon Editor        | 리본 효과 구성    |
| Decal Editor         | 데칼 구성       |
| Volume Effect Editor | 볼륨 효과 편집    |
| VFX Debugger         | 효과 실행 상태 분석 |
| Particle Profiler    | 파티클 성능 분석   |

### **6.10 지형 및 절차적 생성 패널**

```
editor/panels/procedural/
```

| 패널                     | 역할                       |
| ---------------------- | ------------------------ |
| Terrain Editor         | 지형 편집                    |
| Heightmap Editor       | 높이맵 편집                   |
| Terrain Sculpt         | 지형 조각                    |
| Terrain Paint          | 지형 레이어 페인팅               |
| Terrain Material Graph | 지형 머티리얼 구성               |
| Erosion Graph          | 침식 시뮬레이션                 |
| Biome Editor           | 생물군계 구성                  |
| Vegetation Editor      | 식생 배치                    |
| Foliage Painter        | 식생 페인팅                   |
| Scatter Graph          | 오브젝트 분포 생성               |
| PCG Graph              | 절차적 콘텐츠 생성               |
| Noise Graph            | 노이즈 함수 합성                |
| SDF Editor             | Signed Distance Field 구성 |
| Voxel Editor           | 복셀 데이터 편집                |
| Road Generator         | 도로 생성                    |
| Building Generator     | 건물 생성                    |
| Dungeon Generator      | 공간 및 던전 생성               |
| Distribution Viewer    | 생성 분포 분석                 |
| Seed Controller        | 절차적 생성 시드 관리             |

[UE5のPCGを使ってフォトリアルな森を生成する - 電通総研 テックブログ](https://images.openai.com/static-rsc-4/Q5bgslv4V25lrpVV5vWwmxpoBCsFu7ucgmut2tu_nWv7UarD2WEu0ofSLR1Aul_qyFowBudHdn1nndLLdBCd1fasyzRKxe08YTiqc7ubTpBIaCNpu9Vj3vP6qpn9ZyMKQOhgj1wSwkpI8NHldlOYL5TCEfzIKrroO6wljyER4bI?purpose=inline)

PCG Graph

[Super Erosion - Gaea Documentation - QuadSpinner](https://images.openai.com/static-rsc-4/8j_aARVnBSZ8tKqXNApop2Nk_Yud6KulWR2yNJ6uSzBuMdThLF2iAVVQqSabqk-yNTD4C7wS5YijD7xlyaMsMqNIiNJk59FlxRAv-GncOfIMlubnC7NZ4panSGtD-sIhpy8cBwCY7pY5p3IWz_hq5_d8gfB-jzuXLCGi9l8jCWI?purpose=inline)

Terrain Erosion Graph

### **6.11 오디오 패널**

```
editor/panels/audio/
```

| 패널                   | 역할         |
| -------------------- | ---------- |
| Audio Graph          | 오디오 처리 그래프 |
| Audio Mixer          | 채널 및 버스 믹싱 |
| Waveform Viewer      | 파형 확인      |
| Spectrum Analyzer    | 주파수 분석     |
| Sound Cue Editor     | 사운드 재생 로직  |
| Spatial Audio Editor | 공간 음향 구성   |
| Audio Effect Graph   | 오디오 효과 합성  |
| Music Sequencer      | 음악 시퀀싱     |
| Audio Event Editor   | 오디오 이벤트 관리 |
| Attenuation Editor   | 거리 감쇠 설정   |
| Acoustic Volume      | 공간 음향 볼륨   |
| Audio Profiler       | 오디오 성능 분석  |

Spectrum Analyzer의 주파수 데이터를 다른 도메인의 입력으로 전달하는 것도 가능합니다.

음악에 반응하는 머티리얼, 파티클, 조명, 물리 효과 등을 하나의 캔버스에서 작업할 수 있습니다.

### **6.12 시네마틱 및 연출 패널**

```
editor/panels/cinematic/
```

| 패널                 | 역할          |
| ------------------ | ----------- |
| Sequencer          | 시네마틱 시퀀스 편집 |
| Shot Editor        | 숏 구성        |
| Camera Viewport    | 카메라 시점 확인   |
| Camera Rig Editor  | 카메라 리그 구성   |
| Camera Path        | 카메라 이동 경로   |
| Camera Settings    | 렌즈 및 카메라 속성 |
| Storyboard         | 스토리보드 구성    |
| Cinematic Timeline | 연출 시간축      |
| Track Editor       | 시퀀스 트랙 편집   |
| Event Track        | 시간 기반 이벤트   |
| Subtitle Editor    | 자막 편집       |
| Cinematic Preview  | 연출 미리보기     |
| Render Queue       | 영상 출력 관리    |

### **6.13 UI 및 UX 패널**

```
editor/panels/ui/
```

| 패널                      | 역할         |
| ----------------------- | ---------- |
| UI Canvas               | 게임 UI 편집   |
| Widget Tree             | 위젯 계층 관리   |
| Layout Editor           | UI 레이아웃 구성 |
| Style Editor            | UI 스타일 편집  |
| Theme Editor            | 테마 정의      |
| UI State Graph          | UI 상태 관리   |
| UI Animation            | UI 애니메이션   |
| Data Binding Editor     | UI 데이터 바인딩 |
| Font Viewer             | 폰트 조회      |
| Typography Editor       | 타이포그래피 설정  |
| Responsive Preview      | 해상도별 UI 확인 |
| Device Preview          | 기기별 미리보기   |
| Accessibility Inspector | 접근성 분석     |
| UI Event Debugger       | UI 이벤트 추적  |

게임 UI를 편집하는 `UI Canvas`와 에디터의 작업 공간인 `Editor Canvas`는 구분합니다.

게임 UI 자체도 하나의 Document이고, 이를 표현하는 UI Canvas Panel이 Editor Canvas 위에 배치되는 구조입니다.

### **6.14 게임 데이터 및 스키마 패널**

```
editor/panels/data/
```

| 패널                        | 역할              |
| ------------------------- | --------------- |
| Data Table                | 테이블 데이터 편집      |
| Spreadsheet               | 스프레드시트 기반 편집    |
| Schema Editor             | 데이터 스키마 정의      |
| Relation Editor           | 데이터 간 관계 편집     |
| Entity Relationship Graph | 데이터 관계 시각화      |
| Query Editor              | 데이터 질의          |
| Enum Editor               | 열거형 관리          |
| Constant Editor           | 상수 관리           |
| Config Editor             | 설정 데이터 편집       |
| CSV Editor                | CSV 편집          |
| YAML Editor               | 선언형 데이터 편집      |
| JSON Editor               | 구조화 데이터 편집      |
| Data Validation           | 데이터 검증          |
| Data Migration            | 스키마 변경 및 마이그레이션 |
| Localization Table        | 다국어 데이터 편집      |
| Balance Simulator         | 게임 밸런스 시뮬레이션    |
| Probability Editor        | 확률 분포 편집        |
| Curve Table               | 커브 기반 데이터 관리    |

이전에 이야기했던 다중 스키마 CSV와 정규화된 게임 데이터 구성도 이 영역에서 지원할 수 있습니다.

테이블 편집과 관계 그래프, 실제 게임플레이 시뮬레이션을 동일한 캔버스에 배치하는 것도 가능합니다.

### **6.15 네트워크 및 멀티플레이 패널**

```
editor/panels/network/
```

| 패널                       | 역할            |
| ------------------------ | ------------- |
| Network Monitor          | 네트워크 상태 관찰    |
| Replication Graph        | 복제 관계 편집      |
| Replication Inspector    | 복제 상태 확인      |
| RPC Explorer             | RPC 정의 탐색     |
| Protocol Inspector       | 프로토콜 데이터 확인   |
| Packet Timeline          | 패킷 흐름 분석      |
| Latency Simulator        | 네트워크 지연 시뮬레이션 |
| Packet Loss Simulator    | 패킷 손실 시뮬레이션   |
| Bandwidth Profiler       | 대역폭 분석        |
| Client Session           | 클라이언트 세션 관리   |
| Server Session           | 서버 세션 관리      |
| Multiplayer Preview      | 다중 클라이언트 테스트  |
| Authority Inspector      | 오브젝트 권한 확인    |
| Synchronization Debugger | 상태 동기화 분석     |
| Replay Viewer            | 네트워크 리플레이     |

게임 서버 프로그래머 관점에서는 Client Viewport, Server State Inspector, Packet Timeline을 하나의 캔버스에 배치하는 구성이 특히 유용할 수 있습니다.

### **6.16 에셋 관리 패널**

```
editor/panels/assets/
```

| 패널                     | 역할          |
| ---------------------- | ----------- |
| Asset Browser          | 에셋 탐색       |
| Asset Inspector        | 에셋 속성 확인    |
| Asset Preview          | 에셋 미리보기     |
| Asset Dependency Graph | 에셋 의존성      |
| Import Settings        | 임포트 설정      |
| Export Settings        | 익스포트 설정     |
| Import Queue           | 임포트 작업 관리   |
| Asset Pipeline         | 에셋 처리 파이프라인 |
| Asset Registry         | 에셋 등록 정보    |
| Asset Audit            | 에셋 사용량 분석   |
| Duplicate Finder       | 중복 에셋 탐색    |
| Missing Reference      | 누락된 참조 확인   |
| Asset Collection       | 에셋 컬렉션 관리   |
| Version History        | 에셋 변경 이력    |
| Source Control         | 버전 관리 연동    |

### **6.17 디버깅 및 프로파일링 패널**

```
editor/panels/diagnostics/
```

| 패널                 | 역할          |
| ------------------ | ----------- |
| Console            | 명령 실행       |
| Log Viewer         | 로그 확인       |
| Error Explorer     | 오류 탐색       |
| Runtime Inspector  | 런타임 상태 확인   |
| CPU Profiler       | CPU 성능 분석   |
| GPU Profiler       | GPU 성능 분석   |
| Memory Profiler    | 메모리 분석      |
| Frame Timeline     | 프레임 실행 흐름   |
| Thread Monitor     | 스레드 상태      |
| Task Scheduler     | 작업 스케줄링 상태  |
| Resource Monitor   | 리소스 사용량     |
| Performance Chart  | 성능 지표 시각화   |
| Event Trace        | 이벤트 추적      |
| Function Trace     | 함수 실행 추적    |
| Graph Debugger     | 그래프 실행 분석   |
| Breakpoint Manager | 중단점 관리      |
| Watch Panel        | 변수 및 표현식 관찰 |
| Runtime Recorder   | 런타임 상태 기록   |
| Replay Timeline    | 기록된 상태 재생   |
| Assertion Viewer   | 검증 실패 확인    |
| Test Runner        | 테스트 실행      |
| Test Report        | 테스트 결과 확인   |
| Benchmark Runner   | 벤치마크 실행     |
| Crash Report       | 크래시 분석      |

### **6.18 빌드 및 자동화 패널**

```
editor/panels/tooling/
```

| 패널                  | 역할          |
| ------------------- | ----------- |
| Terminal            | CLI 실행      |
| Script Editor       | 자동화 스크립트 편집 |
| Task Runner         | 작업 실행       |
| Automation Graph    | 자동화 흐름 구성   |
| Build Configuration | 빌드 설정       |
| Build Queue         | 빌드 작업 관리    |
| Build Log           | 빌드 로그 확인    |
| Platform Manager    | 대상 플랫폼 관리   |
| Package Manager     | 패키지 관리      |
| Plugin Manager      | 플러그인 관리     |
| Deployment Manager  | 배포 관리       |
| AI Agent            | AI 작업 인터페이스 |
| Agent Task Monitor  | AI 작업 상태 관찰 |
| Command History     | 실행 명령 이력    |
| Macro Recorder      | 반복 작업 기록    |

### **6.19 문서 및 범용 캔버스 오브젝트**

```
editor/panels/productivity/
```

게임 개발 도구에 국한하지 않고 작업 환경 자체를 구성하기 위한 오브젝트입니다.

| 오브젝트            | 역할         |
| --------------- | ---------- |
| Markdown        | 문서 작성      |
| Text            | 텍스트 메모     |
| Sticky Note     | 간단한 메모     |
| Image           | 레퍼런스 이미지   |
| Video           | 영상 레퍼런스    |
| Reference Board | 레퍼런스 자료 구성 |
| Whiteboard      | 자유로운 설계    |
| Diagram         | 다이어그램 표현   |
| Frame           | 오브젝트 그룹화   |
| Label           | 공간 및 기능 구분 |
| Checklist       | 작업 목록      |
| Table           | 범용 테이블     |
| Chart           | 데이터 시각화    |
| Button          | 명령 실행      |
| Slider          | 파라미터 제어    |
| Toggle          | 상태 제어      |
| Dropdown        | 값 선택       |
| Color Picker    | 색상 선택      |
| Canvas Portal   | 다른 캔버스 임베딩 |

Button, Slider, Chart와 같은 작은 오브젝트도 독립적으로 제공한다는 것이 중요합니다.

사용자는 이들을 조합하여 자신만의 게임 디버깅 대시보드나 개발 도구를 직접 구성할 수 있습니다.

## **7. 범용 패널과 도메인 특화 패널의 관계**

앞에서 제시한 모든 패널을 완전히 독립적인 구현체로 개발하면 유지보수 비용이 지나치게 증가합니다.

따라서 실제로는 범용 편집기와 도메인별 Adapter를 중심으로 구성하는 것이 좋습니다.

공통 편집 기능을 도메인별 Adapter로 확장하는 구조

예를 들어 Timeline은 애니메이션, 오디오, 시네마틱, 이벤트, 프로파일링에서 공통으로 활용할 수 있습니다.

| 범용 기반           | 파생 패널                                      |
| --------------- | ------------------------------------------ |
| Graph Editor    | Shader, Animation, Logic, StateTree        |
| Timeline Editor | Animation, Audio, Cinematic, Replay        |
| Property Editor | Material, Entity, Physics, Asset Inspector |
| Table Editor    | Data Table, Localization, Attribute Table  |
| Tree Editor     | Scene, Skeleton, Widget, Asset Hierarchy   |
| Viewport        | World, Material, Mesh, Physics Preview     |
| Curve Editor    | Animation, Audio, Gameplay Curve           |
| Chart           | CPU, GPU, Memory, Network Monitor          |
| Source Editor   | Shader, Script, YAML, JSON                 |
| Relation Editor | Dependency, Schema, Runtime Binding        |

다만 공통 기반으로 표현하기 어려운 기능은 전문 패널로 확장할 수 있어야 합니다.

## **8. Canvas Object Registry**

에디터가 제공하는 모든 오브젝트는 Registry에 등록됩니다.

```
interface CanvasObjectDefinition {
    type: string;
    displayName: string;
    category: string;

    schema: ObjectSchema;
    capabilities: Capability[];

    inputs: PortDefinition[];
    outputs: PortDefinition[];

    create: ObjectFactory;
    render: ObjectRenderer;
}
```

예를 들어 PBR Shader Graph를 등록하면 다음과 같은 형태가 됩니다.

```
type: rendering.pbr-graph
displayName: PBR Shader Graph
category: Rendering

capabilities:
  - selectable
  - movable
  - resizable
  - dockable
  - bindable
  - inspectable

inputs:
  document:
    type: MaterialDocumentRef

  previewContext:
    type: RenderContextRef

outputs:
  selection:
    type: SelectionRef

  compiledMaterial:
    type: MaterialRef

  diagnostics:
    type: DiagnosticCollection
```

이러한 등록 정보는 다음 용도로 재사용할 수 있습니다.

- 오브젝트 추가 메뉴 자동 생성
- CLI 명령 및 도움말 자동 생성
- Inspector 자동 생성
- 입력과 출력의 타입 검증
- AI 에이전트의 기능 탐색
- 플러그인 기능 검색
- 프리셋 유효성 검증

Registry가 단순한 객체 생성 팩토리를 넘어 엔진이 제공하는 기능에 대한 메타데이터 저장소가 되는 것입니다.

## **9. 오브젝트 간 관계와 바인딩**

이 구조의 가장 중요한 차별점 중 하나입니다.

오브젝트가 독립적으로 존재하더라도 서로 아무런 관계를 맺을 수 없다면, 단순한 자유 배치형 패널 시스템에 그치게 됩니다.

### **9.1 관계의 유형**

| 관계                | 의미         |
| ----------------- | ---------- |
| Data Binding      | 데이터 값 전달   |
| Event Binding     | 이벤트 전달     |
| Command Binding   | 명령 실행      |
| Selection Binding | 선택 대상 동기화  |
| Context Binding   | 작업 컨텍스트 공유 |
| Reference Binding | 특정 오브젝트 참조 |
| Dependency        | 의존성 표현     |
| Ownership         | 소유 관계      |
| Hierarchy         | 계층 관계      |
| Temporal Binding  | 시간축 동기화    |

### **9.2 편집용 연결과 런타임 연결**

Editor Binding은 캔버스 데이터에 저장하고, Runtime Binding은 실제 게임 Document에 저장합니다.

두 관계를 동일한 캔버스에서 시각적으로 표현할 수 있지만 영속화 대상과 실행 환경은 분리합니다.

### **9.3 도메인 간 데이터 전달**

예를 들어 오디오 주파수를 PBR Shader에 전달한다고 가정하겠습니다.

```
Audio Spectrum
      ↓
Frequency Band
      ↓
Normalize
      ↓
Smooth
      ↓
Material Parameter
      ↓
PBR Shader
```

여기서 오디오 분석과 셰이더 실행은 서로 다른 실행 영역에 존재합니다.

따라서 Binding System은 다음을 고려해야 합니다.

| 항목     | 예시                             |
| ------ | ------------------------------ |
| 데이터 타입 | Float, Vector, Texture, Pose   |
| 단위     | Meter, Second, Hertz, Degree   |
| 실행 영역  | CPU, GPU, Audio Thread         |
| 평가 주기  | Frame, Fixed Tick, Audio Block |
| 데이터 전달 | Uniform, Buffer, Event         |
| 동기화    | Snapshot, Double Buffer        |
| 수명     | Frame, Session, Persistent     |
| 순환 관계  | 금지 또는 명시적 지연                   |

서로 다른 도메인을 자유롭게 합성한다는 철학을 유지하려면, 오히려 타입과 실행 영역에 대한 검증은 엄격해야 합니다.

## **10. 선언형 Canvas Document**

하나의 캔버스를 다음과 같이 정의할 수 있습니다.

```
schema: editor.canvas/v1

id: character-development
name: Character Development

context:
  character: asset://characters/player

layout:
  mode: freeform
  grid: 16

objects:
  - id: viewport
    type: world.viewport
    position: [0, 0]
    size: [800, 600]

    properties:
      previewTarget: context.character

  - id: material
    type: rendering.pbr-graph
    position: [820, 0]
    size: [1000, 600]

    properties:
      document: asset://materials/player-armor

  - id: animation
    type: animation.graph
    position: [0, 620]
    size: [800, 500]

    properties:
      document: asset://animations/player

  - id: state
    type: ai.statetree
    position: [820, 620]
    size: [1000, 500]

  - id: inspector
    type: common.inspector
    position: [1840, 0]
    size: [320, 1120]

  - id: performance
    type: diagnostics.gpu-profiler
    position: [0, 1140]
    size: [800, 300]

  - id: notes
    type: productivity.markdown
    position: [820, 1140]
    size: [1000, 300]

bindings:
  - from: material.selection
    to: inspector.target

  - from: animation.selection
    to: inspector.target

  - from: state.selection
    to: inspector.target

  - from: material.compiledMaterial
    to: viewport.previewMaterial

  - from: animation.previewPose
    to: viewport.previewPose
```

여기서 여러 패널이 동일한 Inspector의 입력을 변경할 수 있으므로 실제 Binding System에는 입력 우선순위나 마지막으로 활성화된 선택 컨텍스트 등의 충돌 해결 정책이 필요합니다.

## **11. 기본 제공 Canvas Preset**

엔진이 기본적으로 제공하는 에디터 탭은 다음과 같은 프리셋으로 구성할 수 있습니다.

### **Canvas Preset Explorer**

WorldMaterialAnimationAITAPhysicsNetworkCustom

탭을 선택하여 기본 프리셋 구성을 비교할 수 있다. 실제 에디터에서는 각 오브젝트의 이동, 추가, 삭제가 가능하다.

기본 프리셋은 사용자가 직접 만든 캔버스와 동일한 데이터 형식을 사용합니다.

별도의 특권적인 에디터 구현은 존재하지 않습니다.

## **12. 캔버스의 레이아웃 및 공간 관리**

무한 캔버스 방식만 강제하면 실제 게임 개발 작업에서는 오히려 불편할 수 있습니다.

따라서 여러 배치 방식을 함께 지원하는 것이 좋습니다.

**Freeform**

무한 공간 위 자유 배치

**Docking**

화면 영역에 고정 배치

**Overlay**

뷰포트 위에 고정 도구 배치

**Focus**

특정 오브젝트를 전체 화면으로 확장

추가적으로 Frame, Grid, Stack, Split, Tab Group 등의 Container를 지원할 수 있습니다.

이러한 레이아웃 방식 자체도 캔버스 오브젝트의 표현 방식으로 정의합니다.

### **12.1 Semantic Zoom**

무한 캔버스에서 특히 중요한 기능입니다.

**Canvas Semantic Zoom**

## **100%**

Overview

Panels

Detail

실제 노드, 속성, 편집 기능을 표현한다.

확대·축소에 따라 단순히 오브젝트의 크기만 변경하는 것이 아니라 표현하는 정보의 수준을 변경합니다.

이를 통해 수백 개의 오브젝트가 존재하는 캔버스도 탐색할 수 있습니다.

## **13. 실제 작업 공간 구성 사례**

이 아키텍처가 의미 있는 이유는 기존 엔진에서 서로 다른 에디터에 존재하던 기능들을 작업 목적에 따라 재구성할 수 있기 때문입니다.

### **13.1 캐릭터 전투 개발 캔버스**

캐릭터의 상태, 애니메이션, 공격 판정, 피해량, 셰이더 반응을 동시에 편집합니다.

예를 들어 피격 상태에 진입했을 때 애니메이션이 변경되고, 갑옷의 머티리얼이 발광하며, 피해량이 차트에 표시되는 과정을 한 공간에서 확인할 수 있습니다.

### **13.2 절차적 자연환경 제작 캔버스**

Terrain Graph, Erosion Graph, Vegetation PCG, Atmosphere Editor, PBR Terrain Material을 동일한 캔버스에 배치합니다.

지형 생성 결과를 확인하면서 잔디의 분포, 대기 산란, 머티리얼의 거칠기, GPU 비용까지 함께 조절할 수 있습니다.

### **13.3 사용자 정의 런타임 제어판**

### **Runtime Control Canvas**

개념 시뮬레이션

Gravity

9.8 m/s²

Time Scale

1.00×

Roughness

0.35

World Time

14:00

Reset ParametersSlider와 Viewport를 바인딩한 사용자 정의 제어판 예시. 실제 물리 및 PBR 렌더링이 아닌 인터페이스 개념 데모다.

사용자는 프로그래밍 없이도 게임 개발에 필요한 자신만의 제어판을 구성할 수 있습니다.

이러한 제어판 역시 Canvas Document로 저장하고 다른 개발자와 공유할 수 있습니다.

## **14. CLI와 에디터의 통합**

이전에 논의했던 Verb-first 명령 체계를 그대로 적용할 수 있습니다.

```
# 캔버스 생성 및 탐색
engine create canvas combat
engine open canvas combat
engine list canvas
engine inspect canvas combat

# 오브젝트 관리
engine add object rendering.pbr-graph --canvas combat
engine add object animation.graph --canvas combat
engine add object ai.statetree --canvas combat

engine move object shader --position 800,0
engine resize object shader --size 1200,800
engine remove object shader

# 관계 관리
engine bind object shader.selection inspector.target
engine unbind object shader.selection inspector.target

# 프리셋
engine create preset combat --from canvas:combat
engine apply preset combat

# 영속화
engine save canvas combat
engine export canvas combat --format yaml
engine import canvas combat.yaml

# 검증 및 자동화
engine validate canvas combat
engine execute command material.compile
engine inspect registry
engine list types --category rendering
```

### **14.1 공통 Command Bus**

GUI에서 드래그하여 오브젝트를 이동하는 것과 CLI에서 `move object`를 실행하는 것은 동일한 명령을 사용합니다.

```
interface Command {
    type: CommandType;
    target: ObjectRef;
    arguments: PropertyMap;
    context: ExecutionContext;
}
```

이를 통해 GUI, CLI, AI Agent, 자동화 스크립트가 서로 다른 방식으로 엔진의 상태를 변경하는 문제를 방지할 수 있습니다.

명령의 검증, 권한 확인, 트랜잭션, Undo/Redo, 변경 이벤트 역시 공통으로 처리합니다.

## **15. 에디터 상태와 영속화 전략**

상태의 성격에 따라 저장 위치를 분리하는 것이 좋습니다.

| 상태 유형             | 저장 대상          | 버전 관리      |
| ----------------- | -------------- | ---------- |
| Game Document     | 실제 게임 데이터      | 포함         |
| Runtime Binding   | 게임 실행 관계       | 포함         |
| Canvas Definition | 공유 작업 공간       | 선택적으로 포함   |
| Canvas Preset     | 재사용 가능한 편집 환경  | 포함 가능      |
| Editor Binding    | 편집 오브젝트 관계     | Canvas에 포함 |
| Workspace Session | 열린 탭 및 창       | 개인 설정      |
| User Preferences  | 테마 및 단축키       | 개인 설정      |
| Transient State   | 현재 선택 및 드래그 상태 | 일반적으로 제외   |
| Derived Cache     | 컴파일 및 미리보기 캐시  | 제외         |

예시 프로젝트 구조는 다음과 같습니다.

```
game-project/
├── project.yaml
│
├── assets/
├── worlds/
├── materials/
├── animations/
├── gameplay/
├── gamedata/
│
├── editor/
│   ├── canvases/
│   │   ├── combat.canvas.yaml
│   │   └── environment.canvas.yaml
│   ├── presets/
│   └── tools/
│
└── .local/
    ├── workspace-session.yaml
    ├── preferences.yaml
    └── cache/
```

게임 프로젝트를 Git으로 공유할 때 작업 환경도 함께 제공할 수 있습니다.

예를 들어 전투 시스템을 개발하는 팀원이 프로젝트를 처음 열었을 때 팀에서 정의한 Combat Canvas를 그대로 사용할 수 있습니다.

## **16. 기술적으로 반드시 해결해야 하는 문제**

자유로운 캔버스라는 개념 자체보다 이를 안정적으로 운영하기 위한 기반 기술이 더 중요합니다.

| 기술적 과제      | 설계 방향                       |
| ----------- | --------------------------- |
| 무한 캔버스      | 카메라 변환 및 공간 인덱싱             |
| 오브젝트 수 증가   | 화면 밖 오브젝트 가상화               |
| 다중 Viewport | 렌더 타깃 풀 및 GPU 리소스 관리        |
| 중첩 좌표계      | Canvas, Panel, Graph 좌표계 분리 |
| 입력 충돌       | 포커스 및 입력 이벤트 라우팅            |
| 확대·축소 충돌    | 부모·자식 오브젝트 입력 우선순위          |
| 오브젝트 간 연결   | 타입 검증 및 연결 정책               |
| 순환 참조       | 도메인별 순환 허용 정책               |
| 변경 동기화      | 단일 Document Store           |
| 동시 편집       | Revision 기반 변경 검증           |
| Undo/Redo   | 명령 및 트랜잭션 기반 이력             |
| 런타임 미리보기    | 독립적인 Preview World          |
| 플러그인 안정성    | 격리 및 오류 복구                  |
| 스키마 변경      | 버전 관리 및 마이그레이션              |
| 리소스 해제      | 명시적인 생명주기 관리                |
| 장시간 실행      | 메모리 누수 및 리소스 추적             |
| 자동 저장       | 변경 단위 저장 및 복구               |
| 중첩 Canvas   | 순환 임베딩 방지                   |

### **16.1 다중 Viewport 렌더링**

한 캔버스에 World Viewport, Material Preview, Animation Preview, Physics Preview가 모두 존재할 수 있습니다.

모든 Viewport를 무조건 최대 프레임으로 렌더링하면 GPU 비용이 크게 증가합니다.

### **Viewport Scheduling 정책 예시**

Active World Viewport

60 FPS

Animation Preview

30 FPS

Material Preview

15 FPS

Inactive Viewport

0 FPS

예시 정책이며 실제 프레임 제한은 GPU 부하와 오브젝트의 특성에 따라 결정한다.

렌더링 스케줄러는 가시성, 활성 상태, 데이터 변경 여부, 사용자 우선순위, GPU 예산을 고려해야 합니다.

정적인 Material Preview라면 데이터가 변경되었을 때만 렌더링하는 방식도 가능합니다.

## **17. 구현 우선순위**

모든 도메인 패널을 한 번에 개발하는 것보다는 공통 기반을 먼저 확보한 뒤 패널을 확장하는 것이 적합합니다.

1

Phase 1

**Canvas Foundation**

Canvas · Object Registry · Workspace · Tab · Selection · Transform · Persistence

2

Phase 2

**Editor Framework**

Inspector · Graph Framework · Command Bus · History · Binding · Context

3

Phase 3

**Essential Game Editor**

World Viewport · Scene Hierarchy · Asset Browser · Material Graph · Console

4

Phase 4

**Domain Expansion**

Animation · StateTree · Physics · VFX · Audio · Terrain · Game Data

5

Phase 5

**Advanced Composition**

Native Nodes · Cross-domain Binding · Nested Canvas · Semantic Zoom · Custom Controls

6

Phase 6

**Automation & Ecosystem**

CLI 확장 · Plugin SDK · AI Agent · Headless Editor · 공유 프리셋

### **가장 먼저 구현할 핵심 패널**

| 우선순위 | 패널               | 이유               |
| ---- | ---------------- | ---------------- |
| P0   | Inspector        | 모든 도메인 속성 편집의 기반 |
| P0   | World Viewport   | 실제 게임 상태 표현      |
| P0   | Scene Hierarchy  | 월드 구조 탐색         |
| P0   | Asset Browser    | 리소스 탐색           |
| P0   | Generic Graph    | 모든 그래프 편집의 기반    |
| P0   | Console          | 공통 명령 실행         |
| P0   | Canvas Explorer  | 작업 공간 관리         |
| P1   | PBR Shader Graph | 그래프 및 GPU 연동 검증  |
| P1   | StateTree        | 계층적 상태 편집 검증     |
| P1   | Animation Graph  | 실시간 평가 및 미리보기 검증 |
| P1   | Timeline         | 시간 기반 편집 검증      |
| P1   | Profiler         | 런타임 관측 검증        |
| P1   | Binding Editor   | 오브젝트 간 합성 검증     |

CLI의 핵심 명령 체계는 Phase 2부터 GUI와 함께 개발하는 것이 좋습니다. 나중에 GUI 기능을 CLI로 옮기는 방식은 피해야 합니다.

## **18. 기존 도구들과의 철학적 비교**

| 도구                    | 참고할 설계 개념             |
| --------------------- | --------------------- |
| Unreal Engine         | 전문화된 게임 개발 도구         |
| Blender               | Workspace 및 편집 영역 전환  |
| Figma                 | 자유로운 캔버스 및 공간적 구성     |
| Houdini               | 노드 기반 절차적 데이터 합성      |
| TouchDesigner         | 서로 다른 미디어 도메인의 데이터 연결 |
| Substance 3D Designer | 절차적 머티리얼 생성           |
| Visual Studio Code    | 명령 체계 및 확장 생태계        |
| Obsidian              | 문서 및 관계 기반 작업 공간      |
| Node-RED              | 이벤트 및 데이터 흐름          |
| Grafana               | 데이터 기반 사용자 정의 대시보드    |

[開発元Derivativeに聞く、空間演出の必携ツール「TouchDesigner」とは？](https://images.openai.com/static-rsc-4/4Amm8He2Xi3MT5wGH0BGtl9Ft6qWTCn0A8XAiCUNGtS8ifNdwO5s4ndpYxgHkc-5kHXcSsiDjj0T6jtCL1AHMdjFaXWP74wxKEt67yMRkhqx45JMxyk4EVaWFLnjVLsWIfJC6smUeNP8-JcAnxQKfQSXPPVHL5GeCAzfqcm6jxc?purpose=inline)

**TouchDesigner**

도메인 간 실시간 데이터 연결

[Features — Marshmallow Laser Feast](https://images.openai.com/static-rsc-4/05E_XZOXx9yJ4bIgzMYMZ6SgXuO9NwOjLhdRDJaNJ01xGySWNYUQN8JHu-Y_bvb06zZ_pMqzEDE4wokP7HuLYZe_t8ZXCZ0egNNQ-EDNRZVAsECIM3ZyOH9oQNF4wU7lXd_q4RnDA9DtK9g-5JHqUYKe_RjUb-dZ4pzvsnEYgmo?purpose=inline)

**Houdini**

절차적 기능 합성

[Figma Localizes Product and Support for Korean Market | Figma Blog](https://images.openai.com/static-rsc-4/NQgXHsajSrnat29k_rGPx3eMUHBVCdjRpTMX5d4vp2LfrdpyrZqxcQBsOHPuV8bGGGUxtIBLY_g19ZhO0GbqSkfodHzYUCxcn7K3jdyGlRgUV_6G_nYkPu5uis-tPsamq9FHasW2cNzEEH5GkwRbR7r_u2bBg-g4vfk0emdwl2E?purpose=inline)

**Figma**

공간 중심 작업 환경

[Studio Dark — Blender Extensions](https://images.openai.com/static-rsc-4/mqstuXROGvzMRAbCae95fRQjLQoGsPGSFQCXYSjyCfPh5Xr85MbQk-CbZQvLnLYHsQ2hRPEzkoRw2crWWysVPGR2Fvyil9wqJRwxiWUoRXCy-z5jAXJXNn-lfOr584_8FsC4Qs7i2PKfG-S2CSV_qVuMsnTty8kVsDc94BAHtME?purpose=inline)

**Blender**

편집 기능의 유연한 배치

특히 TouchDesigner와 Houdini는 단순한 에디터 UI를 넘어 서로 다른 기능을 노드와 관계로 합성한다는 관점에서 참고할 가치가 있습니다.

## **19. 궁극적으로 도달하고자 하는 구조**

Game Engine Architecture

# **Data + Functions + Relations**

Editor Architecture

# **Objects + Bindings + Canvas**

Interaction Architecture

# **GUI + CLI + Agents**

## **Everything is Composable**

게임 엔진은 데이터와 함수, 관계를 합성하여 게임을 구성합니다.

에디터는 오브젝트와 바인딩, 캔버스를 합성하여 작업 환경을 구성합니다.

GUI, CLI, AI Agent는 동일한 명령 체계를 통해 이러한 구성 요소를 조작합니다.

결국 엔진과 에디터가 서로 다른 설계 철학을 가지는 것이 아니라, 동일한 선언형·합성 중심 철학을 공유하게 됩니다.

### **20. 최종 설계 방향**

이 제안에서 가장 중요하게 가져가고 싶은 것은 **에디터를 완성된 제품이 아니라 사용자가 구성할 수 있는 플랫폼으로 만드는 것**입니다.

언리얼 엔진에서 새로운 도메인의 에디터가 필요하다면 일반적으로 해당 도메인에 적합한 편집 환경을 개발합니다.

우리 엔진에서는 새로운 도메인의 데이터 타입, 함수, 노드, 속성 표현 방식, 전문 패널을 등록합니다. 그 이후의 편집 환경 구성은 캔버스 시스템에 위임할 수 있습니다.

사용자가 필요에 따라 PBR Shader Graph를 꺼내 놓고, 그 옆에 애니메이션 그래프를 배치하고, 음악의 주파수 분석기를 연결하고, 월드 뷰포트에서 결과를 확인하는 것입니다.

이번 제안에서 별도로 결정한 부분은 다음과 같습니다.

- 언어 독립적인 논리 패키지 구조를 기준으로 작성했습니다.
- 패널 목록은 초기 구현 범위가 아니라 장기적인 엔진 확장 범위입니다.
- 개별 노드의 캔버스 직접 배치와 Graph Panel 방식을 모두 지원하는 Hybrid 구조를 제안했습니다.
- 공통 Graph Framework를 사용하되 도메인별 실행 의미는 분리했습니다.
- 자유 배치뿐만 아니라 도킹, 오버레이, 포커스 모드를 지원하도록 했습니다.

아직 실제 엔진 코드와 대조하거나 GPU 리소스 비용, 그래프 평가 성능 등을 검증한 설계는 아닙니다.

다만 아키텍처 차원에서는 일관된 방향입니다. 새로운 기능이 추가될 때마다 새로운 에디터를 개발하는 것이 아니라, **새로운 합성 가능성이 에디터 전체에 추가되는 구조**를 지향하는 것입니다.