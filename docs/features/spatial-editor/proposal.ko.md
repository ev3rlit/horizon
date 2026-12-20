# Composable Spatial Game Engine Editor
## 선언형 UI와 무한 캔버스를 기반으로 하는 차세대 게임 엔진 에디터 설계 제안서

---

# 1. 제안 배경

우리 게임 엔진은 선언형 프로그래밍과 함수 합성을 근본적인 설계 철학으로 삼는다.

게임 로직, 렌더링, 물리, UI, 에셋, 애니메이션, 전투, AI, 오디오, 환경, 시스템 및 패키지 자체를 독립적이고 합성 가능한 구조로 제공한다.

게임 엔진 에디터 역시 이러한 철학의 예외가 되어서는 안 된다.

기존 게임 엔진 에디터에서 일반적으로 사용되는 고정된 뷰포트, 인스펙터, 아웃라이너, 콘텐츠 브라우저 및 전용 편집기 중심의 작업 환경에서 벗어나, 개발자가 자신의 작업 환경을 자유롭게 구성하고 확장할 수 있는 새로운 형태의 에디터를 구축한다.

Figma의 무한 캔버스 기반 작업 환경, VS Code의 탭 및 분할 화면 기반 작업 환경, WorkAnything에서 추구하는 자유로운 공간 중심의 작업 환경을 참고한다.

단, 이러한 제품의 인터페이스를 단순히 모방하는 것이 아니라 우리 엔진의 선언형 프로그래밍, 함수 합성, 데이터 기반 설계, Progressive JSON 및 AI-Native 아키텍처와 결합하여 새로운 게임 제작 환경으로 발전시킨다.

---

# 2. 핵심 비전

**게임뿐만 아니라 게임을 개발하는 작업 환경 자체도 합성할 수 있어야 한다.**

에디터는 개발자의 작업 방식을 강제하지 않는다.

모든 에디터 기능을 독립적인 오브젝트로 제공하며, 개발자는 자신의 작업 목적에 따라 오브젝트를 자유롭게 배치하고 연결하고 합성한다.

무한 캔버스를 기본적인 작업 공간으로 제공하되, 캔버스만을 유일한 작업 방식으로 강제하지 않는다.

사용자는 다음과 같은 작업 환경을 자유롭게 구성할 수 있다.

- Figma와 같은 무한 캔버스 기반 작업 환경
- VS Code와 같은 탭 및 분할 화면 기반 작업 환경
- Unreal Engine과 같은 전통적인 패널 기반 작업 환경
- 여러 캔버스와 탭, 분할 화면이 혼합된 작업 환경
- 특정 직무에 최적화된 전문 작업 환경
- AI가 동적으로 구성하는 작업 환경

이러한 작업 방식은 서로 다른 에디터가 아니라 동일한 에디터 오브젝트와 레이아웃 시스템을 합성한 결과여야 한다.

---

# 3. 핵심 패러다임

**Declarative UI + Functional Composition + Infinite Canvas + Spatial Workspace + Object-Based Editing + Composable Layout + Direct Manipulation + Semantic Zoom + Data-Driven Workspace + Reactive Programming + Live Editing + Progressive JSON + AI-Native Authoring**

에디터의 핵심 정체성은 다음과 같다.

**Composable Spatial IDE**

합성 가능한 공간 지향형 통합 개발 환경으로서 게임 제작에 필요한 모든 기능과 작업 대상을 하나의 유연한 작업 공간으로 통합한다.

---

# 4. 에디터의 근본적인 설계 철학

## 4.1. Editor as an Engine Application

에디터는 엔진의 특별한 예외가 아니다.

에디터 자체가 우리 엔진의 선언형 UI, 렌더링, 이벤트, 반응형 시스템, 함수 합성 및 데이터 기반 아키텍처를 사용하여 제작된 하나의 애플리케이션이어야 한다.

에디터만을 위한 별도의 UI 프레임워크나 독립적인 프로그래밍 모델을 구축하지 않는다.

에디터를 구현하는 과정에서 필요한 범용 UI 기능은 엔진의 UI 라이브러리로 발전시킨다.

이를 통해 에디터 개발에 투자한 기술이 실제 게임 개발에도 활용될 수 있도록 한다.

## 4.2. Everything is an Editor Object

에디터에 존재하는 모든 작업 도구는 독립적인 Editor Object로 표현한다.

인스펙터, 뷰포트, 에셋 브라우저, 코드 에디터, 머티리얼 에디터, 프로파일러 등은 에디터의 특정 위치에 종속된 고정 패널이 아니다.

독립적으로 생성하고 배치하고 복제하고 합성할 수 있는 작업 오브젝트다.

## 4.3. Layout Independence

에디터 오브젝트와 레이아웃을 분리한다.

인스펙터는 자신이 캔버스 위에 존재하는지, 탭 내부에 존재하는지, 분할 화면에 배치되는지 알 필요가 없다.

뷰포트 역시 자신의 배치 방식에 의존하지 않고 동일한 기능을 제공해야 한다.

오브젝트는 작업 기능을 담당하고, 레이아웃은 오브젝트의 배치와 표시 방식을 담당한다.

## 4.4. Workspace as Data

작업 공간의 구성, 배치, 연결, 탭, 분할 화면, 오브젝트 설정을 모두 직렬화 가능한 선언으로 표현한다.

작업 공간 역시 TypeScript, JSON, YAML로 정의할 수 있어야 한다.

작업 공간을 저장하고 복원하고 공유하고 버전 관리하고 합성할 수 있도록 한다.

## 4.5. Recursive Composability

에디터 오브젝트와 레이아웃은 재귀적으로 합성할 수 있어야 한다.

캔버스 내부에 탭을 배치하고, 탭 내부에 분할 화면을 배치하고, 분할 화면 내부에 다시 캔버스를 배치할 수 있다.

여러 작업 오브젝트를 합성하여 새로운 작업 오브젝트로 제공할 수도 있다.

## 4.6. Human and AI Parity

인간과 AI가 동일한 에디터 기능과 편집 프로토콜을 사용하도록 한다.

인간이 마우스로 수행할 수 있는 의미적 편집 작업은 가능한 한 AI도 구조화된 선언과 편집 연산으로 수행할 수 있어야 한다.

AI를 에디터 외부의 보조 도구가 아니라 작업 공간을 함께 구성하고 편집하는 참여자로 취급한다.

---

# 5. 기존 게임 엔진 에디터와의 차별점

| 구분 | 전통적인 에디터 | 우리 에디터 |
|---|---|---|
| 기본 작업 공간 | 고정된 패널 및 뷰포트 | 자유로운 공간 기반 작업 환경 |
| 작업 도구 | 특정 위치의 패널 | 독립적인 Editor Object |
| 레이아웃 | 사전에 정의된 구조 중심 | 사용자 정의 및 재귀적 합성 |
| 탐색 | 메뉴, 탭, 계층 구조 | 공간 탐색과 탭 탐색의 결합 |
| 기능 확장 | 전용 플러그인 API | 선언형 UI 및 패키지 합성 |
| 게임 구성 | 전용 에디터 및 설정 | 공통 Game IR 기반 편집 |
| UI 개발 | 별도의 에디터 프레임워크 | 엔진의 선언형 UI 재사용 |
| 게임 실행 | 별도 플레이 모드 중심 | 작업 공간 내부의 Live Runtime |
| 기획 문서 | 외부 문서 도구 | 작업 공간 내부 통합 가능 |
| 작업 공간 공유 | 레이아웃 설정 파일 | 합성 가능한 Workspace Package |
| AI 활용 | 코드 생성 및 보조 기능 | 실시간 선언 편집 및 공간 구성 |
| 변경 반영 | 저장 및 재빌드 중심 | Progressive JSON 및 증분 갱신 |
| 사용자 경험 | 엔진이 작업 방식을 제공 | 사용자가 작업 방식을 구성 |

---

# 6. 전체 아키텍처

```text
┌─────────────────────────────────────────────┐
│              Editor Application             │
│                                             │
│   Canvas / Tabs / Split / Dock / Workspace  │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│             Workspace Composition           │
│                                             │
│   Layout Tree / Spatial Graph / Persistence │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│               Editor Objects                │
│                                             │
│   Viewport / Inspector / Asset / Material   │
│   Code / Graph / Timeline / AI / Profiler    │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│              Editor Services                │
│                                             │
│   Selection / Commands / History / Context  │
│   Registry / Collaboration / Live Editing   │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│          Engine Declarative UI System       │
│                                             │
│   UI / Layout / Canvas / Reactive / Input   │
│   Animation / Material / Rendering          │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│           Engine Declaration Protocol       │
│                                             │
│   Game IR / JSON / Patch / Transaction      │
│   Progressive JSON / Incremental Compiler   │
└──────────────────────┬──────────────────────┘
                       │
┌──────────────────────▼──────────────────────┐
│                Engine Runtime               │
│                                             │
│   ECS / WebGPU / Physics / Audio / Gameplay │
└─────────────────────────────────────────────┘
```

에디터는 엔진이 제공하는 선언형 API와 범용 UI 기능을 활용한다.

엔진은 에디터의 존재를 전제로 하지 않는다.

---

# 7. Editor Object

## 7.1. 개념

Editor Object는 에디터의 독립적인 작업 단위다.

하나의 Editor Object는 다음 요소를 포함할 수 있다.

- 고유 식별자
- 오브젝트 유형
- 편집 대상에 대한 참조
- 선언형 UI
- 오브젝트의 로컬 상태
- 입력 및 상호작용 정책
- 지원하는 기능과 명령
- 생명주기
- 직렬화 규격
- 리소스 사용 정책

## 7.2. 공통 타입 예시

```typescript
interface EditorObject<TState = unknown> {
    readonly id: EditorObjectId;
    readonly kind: string;

    readonly target?: DeclarationRef;

    readonly view: UIDeclaration;
    readonly state: TState;

    readonly capabilities:
        readonly EditorCapability[];

    readonly lifecycle: LifecycleDeclaration;

    readonly resources:
        readonly ResourceDeclaration[];
}
```

이는 개념적인 타입이며, 실제 구현에서는 직렬화 가능한 오브젝트 선언과 런타임 인스턴스를 구분한다.

## 7.3. Editor Object 선언

```typescript
const EntityInspector = defineEditorObject(
    id("editor.entity-inspector"),

    capabilities(
        draggable(),
        resizable(),
        dockable(),
        tabbable(),
        duplicable(),
        collapsible(),
        detachable(),
    ),

    view(
        propertyInspector(
            bind(selection()),
        ),
    ),
);
```

## 7.4. 독립적인 오브젝트 인스턴스

동일한 종류의 Editor Object를 여러 개 생성할 수 있어야 한다.

```typescript
const PlayerInspector = inspector(
    target(Player),
);

const EnemyInspector = inspector(
    target(Enemy),
);

const MaterialInspector = inspector(
    target(ConcreteMaterial),
);
```

인스펙터가 반드시 현재 전역 선택 대상만 표시할 필요는 없다.

특정 대상을 고정하거나, 여러 대상을 비교하거나, 별도의 Selection Context를 사용할 수 있도록 한다.

---

# 8. Editor Object의 종류

## 8.1. 월드 및 씬 편집

| 오브젝트 | 기능 |
|---|---|
| Viewport | 실시간 3D 세계 표시 |
| Play Viewport | 실제 게임 플레이 |
| Scene Explorer | 씬 구성 탐색 |
| World Explorer | 월드 및 공간 구조 탐색 |
| Hierarchy | 엔티티 계층 구조 |
| Entity Inspector | 엔티티 속성 및 구성 편집 |
| Component Inspector | 컴포넌트 편집 |
| Relation Explorer | 엔티티 관계 탐색 |
| Prefab Editor | 재사용 가능한 엔티티 구성 |
| Terrain Editor | 지형 생성 및 변형 |
| World Partition | 월드 청크 및 스트리밍 관리 |
| Navigation Editor | 내비게이션 및 이동 영역 |

## 8.2. 그래픽스 및 Technical Art

| 오브젝트 | 기능 |
|---|---|
| Material Editor | 머티리얼 구성 및 편집 |
| Material Preview | 실시간 재질 미리보기 |
| Shader Editor | 셰이더 선언 및 그래프 |
| Render Graph | 렌더 패스 및 의존성 |
| Lighting Editor | 조명 구성 |
| Atmosphere Editor | 대기 및 하늘 |
| Postprocess Editor | 후처리 구성 |
| Texture Editor | 텍스처 편집 |
| Geometry Editor | 절차적 모델링 |
| Asset Preview | 3D 에셋 미리보기 |
| VFX Editor | 파티클 및 시각 효과 |
| GPU Profiler | GPU 성능 분석 |
| Frame Debugger | 렌더링 프레임 분석 |

## 8.3. 게임플레이 및 시스템

| 오브젝트 | 기능 |
|---|---|
| Logic Editor | 게임 규칙 및 로직 |
| Effect Editor | 상태 변경 및 부수 효과 |
| Event Graph | 이벤트 발행 및 구독 관계 |
| Behavior Editor | AI 행동 |
| Statechart Editor | 상태 머신 |
| Ability Editor | 어빌리티 및 스킬 |
| Combat Editor | 전투 시스템 |
| Attribute Editor | 속성 및 파생값 |
| Inventory Editor | 아이템 및 인벤토리 |
| Quest Editor | 퀘스트 |
| Dialogue Editor | 대화 및 분기 |
| Economy Editor | 경제 시스템 |
| Simulation Editor | 시뮬레이션 구성 |

## 8.4. UI 및 애니메이션

| 오브젝트 | 기능 |
|---|---|
| UI Designer | 선언형 UI 제작 |
| UI Preview | 실제 UI 실행 |
| UI Hierarchy | UI 구성 탐색 |
| Style Editor | 스타일 및 디자인 시스템 |
| Theme Editor | 테마 및 디자인 토큰 |
| Animation Editor | 애니메이션 편집 |
| Animation Graph | 애니메이션 합성 |
| Timeline | 시간축 기반 편집 |
| Skeleton Editor | 스켈레톤 |
| Pose Editor | 캐릭터 자세 |
| Cinematic Editor | 시네마틱 및 카메라 연출 |

## 8.5. 프로그래밍 및 개발 도구

| 오브젝트 | 기능 |
|---|---|
| TypeScript Editor | TypeScript 선언 편집 |
| JSON Editor | JSON 선언 편집 |
| YAML Editor | YAML 선언 편집 |
| IR Inspector | 공통 중간 표현 탐색 |
| Package Explorer | 패키지 탐색 |
| Package Composer | 패키지 합성 |
| Capability Explorer | 엔진 기능 검색 |
| Schema Inspector | 타입 및 스키마 확인 |
| Terminal | 엔진 CLI |
| Test Runner | 테스트 실행 |
| Debugger | 선언 및 실행 디버깅 |
| Profiler | CPU, GPU, 메모리 분석 |
| Event Inspector | 이벤트 추적 |
| Execution Plan | 컴파일 및 실행 계획 |
| Network Inspector | 네트워크 상태 분석 |

## 8.6. 기획 및 협업

| 오브젝트 | 기능 |
|---|---|
| Document | 기획서 및 기술 문서 |
| Markdown | Markdown 문서 |
| Note | 메모 |
| Reference | 레퍼런스 자료 |
| Image | 이미지 |
| Video | 영상 |
| Diagram | 구조 및 관계 다이어그램 |
| Task Board | 작업 관리 |
| Comment | 협업 의견 |
| Review | 결과물 검토 |
| AI Assistant | AI 기반 작업 |
| AI Activity | AI의 실시간 작업 상태 |
| Generation Preview | 생성 중인 게임 결과물 |

기획, 개발, 아트, 테스트, 디버깅 및 실제 플레이가 동일한 작업 공간에 공존할 수 있도록 한다.

---

# 9. Composable Layout System

## 9.1. 핵심 개념

Editor Object와 Layout Container를 분리한다.

Layout Container는 Editor Object 또는 다른 Layout Container를 포함할 수 있다.

```text
Workspace
 └── Layout
      ├── Editor Object
      ├── Editor Object
      └── Layout
           ├── Editor Object
           └── Layout
```

레이아웃의 중첩과 재귀적 합성을 지원한다.

## 9.2. 레이아웃 종류

| 레이아웃 | 역할 |
|---|---|
| Canvas | 자유로운 공간 배치 |
| Tabs | 여러 오브젝트를 탭으로 관리 |
| Horizontal Split | 좌우 분할 |
| Vertical Split | 상하 분할 |
| Grid | 격자 배치 |
| Stack | 중첩 및 레이어 |
| Dock | 화면 경계 및 영역 도킹 |
| Floating | 독립적인 부동 창 |
| Frame | 오브젝트 그룹 및 작업 영역 |
| Overlay | 다른 작업 공간 위에 표시 |
| Fullscreen | 특정 작업 오브젝트 집중 모드 |

## 9.3. 무한 캔버스 기반 레이아웃

```typescript
const WorldWorkspace = workspace(
    infiniteCanvas(
        place(
            viewport(World),
            position(0, 0),
            size(1280, 720),
        ),

        place(
            inspector(Selection),
            position(1400, 0),
            size(400, 720),
        ),

        place(
            materialEditor(),
            position(0, 850),
            size(700, 500),
        ),

        place(
            behaviorEditor(),
            position(850, 850),
            size(900, 500),
        ),
    ),
);
```

## 9.4. VS Code 스타일 레이아웃

```typescript
const CodeWorkspace = workspace(
    horizontalSplit(
        packageExplorer(),

        verticalSplit(
            tabs(
                codeEditor("game.ts"),
                jsonEditor("world.json"),
                viewport(World),
            ),

            tabs(
                terminal(),
                testRunner(),
                profiler(),
            ),
        ),

        inspector(Selection),
    ),
);
```

## 9.5. 전통적인 게임 엔진 레이아웃

```typescript
const TraditionalWorkspace = workspace(
    horizontalSplit(
        hierarchy(),

        verticalSplit(
            viewport(World),
            assetBrowser(),
        ),

        inspector(Selection),
    ),
);
```

## 9.6. 혼합형 레이아웃

```typescript
const HybridWorkspace = workspace(
    horizontalSplit(
        tabs(
            infiniteCanvas(WorldCanvas),
            infiniteCanvas(MaterialCanvas),
            infiniteCanvas(GameplayCanvas),
        ),

        verticalSplit(
            inspector(Selection),
            aiAssistant(),
            profiler(),
        ),
    ),
);
```

## 9.7. 재귀적인 레이아웃 합성

```typescript
const CombatWorkspace = canvasObject(
    tabs(
        behaviorEditor(Combat),

        horizontalSplit(
            codeEditor(Combat),
            eventGraph(Combat),
        ),

        verticalSplit(
            playViewport(Game),
            testRunner(Combat),
        ),
    ),
);
```

캔버스 위의 하나의 오브젝트가 여러 편집기와 레이아웃으로 구성된 복합 작업 공간이 될 수 있다.

---

# 10. Layout Transformation

사용자가 작업 환경을 변경할 때 Editor Object의 내부 상태를 불필요하게 초기화하지 않는다.

예를 들어 캔버스에 배치된 뷰포트를 탭으로 이동하거나, 탭에 존재하는 인스펙터를 별도의 캔버스 오브젝트로 분리할 수 있어야 한다.

```text
Canvas Object
    ↔ Tab
    ↔ Split Panel
    ↔ Docked Panel
    ↔ Floating Window
    ↔ Fullscreen
```

레이아웃 변경은 Editor Object의 정체성을 변경하지 않는다.

다음 상태를 가능한 한 보존한다.

- 편집 대상
- 선택 상태
- 카메라 위치
- 스크롤 위치
- 코드 커서 위치
- 타임라인 재생 위치
- 입력값 및 편집 중인 데이터
- 실행 중인 작업
- 구독 중인 이벤트
- 연결된 런타임 세션

Editor Object의 생명주기와 Layout Container의 생명주기를 분리하여 불필요한 재생성과 리소스 할당을 최소화한다.

---

# 11. Infinite Canvas

## 11.1. 기본 기능

무한 캔버스는 에디터의 기본적인 공간 작업 환경이다.

다음 기능을 지원한다.

- Pan 및 Zoom
- 마우스, 트랙패드 및 터치 탐색
- 오브젝트 이동 및 크기 조절
- 다중 선택
- 영역 선택
- 그룹화
- 프레임
- 정렬 및 간격 조절
- 스냅
- 레이어 및 Z-order
- 복제
- 잠금
- 접기 및 펼치기
- 미니맵
- 북마크
- 공간 검색
- 오브젝트 위치 탐색
- 오브젝트 간 연결
- 자유로운 주석 및 문서 배치
- 작업 영역 템플릿
- 캔버스 간 참조 및 이동

## 11.2. 캔버스는 단순한 노드 그래프가 아니다

기존 노드 에디터에서는 각각의 노드가 입력과 출력 포트를 가진 비교적 작은 작업 단위로 존재한다.

우리 에디터의 캔버스 오브젝트는 실제로 실행되고 상호작용할 수 있는 독립적인 작업 도구다.

캔버스 위에서 다음 작업이 직접 가능해야 한다.

- 게임 플레이
- 3D 모델 회전 및 편집
- 머티리얼 속성 변경
- UI 디자인
- 코드 편집
- 테스트 실행
- 애니메이션 재생
- AI와 대화
- 문서 작성
- 성능 분석

각 오브젝트는 단순한 정적 카드나 스크린샷이 아니라 실제 기능을 가진 인터랙티브 애플리케이션이다.

---

# 12. Semantic Zoom

단순히 화면을 확대하고 축소하는 것을 넘어, 확대 수준에 따라 표시하는 정보의 의미와 상세도를 변경한다.

| 확대 수준 | 표시 정보 |
|---|---|
| Project Level | 프로젝트 전체 및 주요 작업 영역 |
| Package Level | 패키지 및 시스템 관계 |
| System Level | 기능 구성 및 선언 그래프 |
| Object Level | 실제 편집기와 작업 대상 |
| Property Level | 세부 속성 및 매개변수 |
| Declaration Level | TypeScript, JSON, YAML, IR |
| Execution Level | 실행 계획, 데이터 접근 및 성능 정보 |

예를 들어 머티리얼 오브젝트는 멀리서 보면 재질의 대표 이미지와 이름만 표시한다.

확대하면 실시간 3D 프리뷰를 제공하고, 더 가까이 들어가면 머티리얼 속성 및 셰이더 합성 구조를 편집할 수 있도록 한다.

```typescript
const MaterialObject = editorObject(
    semanticZoom(
        level("overview",
            materialThumbnail(),
        ),

        level("preview",
            materialViewport(),
        ),

        level("editing",
            materialInspector(),
        ),

        level("declaration",
            shaderGraph(),
            jsonEditor(),
        ),
    ),
);
```

확대 수준은 정보 표현뿐만 아니라 CPU 및 GPU 리소스 사용 정책에도 활용한다.

다만 모든 오브젝트에 동일한 확대 단계나 정보 구조를 강제하지 않는다.

---

# 13. Spatial Relationship & Connection

캔버스 오브젝트 사이에 시각적 연결을 제공한다.

연결은 다음과 같은 의미를 표현할 수 있다.

- 데이터 참조
- 이벤트 발행 및 구독
- 시스템 의존성
- 패키지 의존성
- 에셋 사용 관계
- 엔티티 관계
- UI 데이터 바인딩
- 실행 순서
- 작업 흐름
- 기획 문서와 구현의 관계
- 단순한 시각적 연결

```typescript
connect(
    CombatEditor,
    WeaponHUD,
    relation("event"),
    label("WeaponFired"),
);
```

## 13.1. 시각적 관계와 의미적 관계의 분리

캔버스상의 연결이 항상 게임 로직의 변경을 의미해서는 안 된다.

두 종류의 연결을 명확하게 구분한다.

**Visual Connection**

작업 공간에서 이해와 설명을 돕기 위한 시각적 관계다.

**Semantic Connection**

실제 Game IR의 참조, 이벤트, 데이터 흐름 또는 의존성을 변경하는 관계다.

Semantic Connection은 엔진의 타입 및 의미 검증을 통과해야 한다.

캔버스의 배치 순서나 화면상의 위치가 실제 게임의 실행 순서를 암묵적으로 결정하지 않도록 한다.

---

# 14. 엔진 선언형 UI와의 통합

에디터는 엔진의 UI 시스템이 제공하는 기능을 최대한 활용하여 제작한다.

```typescript
const EditorApplication = application(
    theme(EditorTheme),

    commandPalette(),

    workspace(
        infiniteCanvas(
            selection(),
            navigation(),
            semanticZoom(),
            objectRegistry(),
        ),
    ),

    notifications(),
);
```

개별 Editor Object도 동일한 선언형 UI 모델을 사용한다.

```typescript
const MaterialEditor = editorObject(
    header("Material Editor"),

    vertical(
        viewport(
            sphere(),
            studioLighting(),
            material(bind(selectedMaterial)),
        ),

        propertyInspector(
            bind(selectedMaterial.parameters),
        ),

        tabs(
            shaderGraph(),
            jsonEditor(),
        ),
    ),
);
```

## 14.1. 엔진 UI에 필요한 범용 기능

에디터 개발 과정에서 다음 UI 기능을 엔진의 범용 라이브러리로 발전시킨다.

| 영역 | 주요 기능 |
|---|---|
| Layout | Flex, Grid, Stack, Split, Constraint |
| Canvas | 무한 공간, Pan, Zoom |
| Interaction | 선택, 드래그, 리사이즈, 스냅 |
| Typography | 텍스트 렌더링, 폰트, Rich Text |
| Rendering | 벡터, 도형, 이미지, GPU 배칭 |
| Material | UI 머티리얼 및 셰이더 |
| Animation | Tween, Spring, Timeline |
| Reactive | Signal, Binding, Computed |
| Widgets | 버튼, 입력, 리스트, 트리, 테이블 |
| Navigation | 탭, 포커스, 키보드 탐색 |
| Windowing | 모달, 팝업, 부동 창 |
| Virtualization | 대규모 리스트 및 캔버스 가상화 |
| Accessibility | 접근성 및 입력 보조 |
| Localization | 다국어 및 지역화 |

이 기능들은 에디터에만 종속되지 않으며 실제 게임 UI에서도 활용할 수 있어야 한다.

---

# 15. Workspace as Data

작업 공간 자체를 직렬화 가능한 데이터로 정의한다.

```yaml
workspace:
  id: technical-art
  version: 1

  objects:
    - id: world-preview
      type: viewport
      target: game.world

    - id: material-editor
      type: materialEditor
      target: assets.materials.concrete

    - id: inspector
      type: inspector
      target: selection

    - id: profiler
      type: gpuProfiler

  layout:
    type: horizontalSplit

    children:
      - type: canvas

        objects:
          - ref: world-preview
            position: [0, 0]
            size: [1280, 720]

          - ref: material-editor
            position: [1400, 0]
            size: [700, 720]

      - type: tabs
        children:
          - ref: inspector
          - ref: profiler
```

작업 오브젝트의 정의와 배치 정보를 분리한다.

이를 통해 동일한 오브젝트를 유지하면서 레이아웃만 변경할 수 있다.

## 15.1. Workspace 저장 범위

- 오브젝트 목록
- 오브젝트 유형 및 설정
- 편집 대상 참조
- 레이아웃 구조
- 캔버스 좌표
- 크기 및 Z-order
- 그룹 및 프레임
- 탭 순서 및 활성 탭
- 분할 화면 비율
- 도킹 상태
- 북마크
- 시각적 연결
- 오브젝트별 영속 상태
- 작업 공간 버전

## 15.2. 데이터 영역의 분리

작업 공간의 데이터와 게임 자체의 데이터를 구분한다.

```text
Game Declaration
게임 세계의 구조와 규칙

Runtime State
실행 중인 게임 세계의 상태

Workspace Declaration
에디터의 오브젝트와 배치

Editor Session State
선택, 카메라, 포커스 및 임시 편집 상태

User Preferences
개인 설정, 테마, 단축키
```

작업 공간을 변경하는 것이 게임의 동작을 변경하는 것으로 이어져서는 안 된다.

---

# 16. Workspace Package

작업 공간도 독립적인 패키지로 제공하고 합성할 수 있도록 한다.

```typescript
const TechnicalArtistWorkspace = workspacePackage(
    id("workspace.technical-art"),

    compose(
        MaterialEditor,
        ShaderEditor,
        AssetPreview,
        LightingLab,
        GPUProfiler,
    ),

    layout(
        infiniteCanvas(),
    ),
);
```

다른 작업 공간과 합성할 수도 있다.

```typescript
const AdvancedWorkspace = compose(
    TechnicalArtistWorkspace,
    LevelDesignWorkspace,

    extend(
        AIWorkspace,
    ),
);
```

## 16.1. 기본 제공 작업 공간

| 패키지 | 목적 |
|---|---|
| `@workspace/default` | 일반적인 게임 개발 |
| `@workspace/canvas` | 자유로운 무한 캔버스 |
| `@workspace/traditional` | 전통적인 엔진 에디터 |
| `@workspace/programming` | 코드 및 선언 편집 |
| `@workspace/gameplay` | 게임 규칙 및 전투 |
| `@workspace/technical-art` | 렌더링, 셰이더, 머티리얼 |
| `@workspace/level-design` | 지형, 월드, 에셋 배치 |
| `@workspace/ui-design` | UI 디자인 |
| `@workspace/animation` | 애니메이션 및 리깅 |
| `@workspace/cinematic` | 시네마틱 |
| `@workspace/audio` | 오디오 |
| `@workspace/networking` | 네트워크 |
| `@workspace/performance` | 성능 최적화 |
| `@workspace/testing` | 테스트 및 검증 |
| `@workspace/ai-development` | AI 기반 게임 개발 |

사용자가 직접 제작한 작업 공간도 패키지로 내보내고 다른 프로젝트에서 재사용할 수 있어야 한다.

---

# 17. 공통 Game IR 기반 편집

모든 에디터는 동일한 Game IR과 선언 프로토콜을 기반으로 게임을 편집한다.

```text
Canvas Editor ─────────┐
Inspector ─────────────┤
TypeScript Editor ─────┤
JSON Editor ───────────┼── Game Declaration / IR
YAML Editor ───────────┤              │
Graph Editor ──────────┤              ▼
AI Assistant ──────────┘        Live Runtime
```

머티리얼 인스펙터에서 값을 변경하면 관련 JSON 표현, 선언 그래프 및 실제 게임 세계에 반영된다.

AI가 게임 선언을 수정하면 동일한 변경이 뷰포트, 인스펙터, 에셋 브라우저 및 관련 작업 오브젝트에 전파된다.

## 17.1. Single Source of Truth

동일한 게임 데이터를 각 에디터가 독립적으로 소유하지 않는다.

각 에디터는 공통 선언 저장소를 관찰하고 편집하는 서로 다른 표현 계층이다.

## 17.2. 소스코드와 IR의 관계

TypeScript는 일반적인 프로그래밍 언어이므로 임의의 소스코드를 IR로 변환한 뒤 원래의 코드 구조, 주석 및 함수 추상화까지 완벽하게 복원하는 것은 보장할 수 없다.

따라서 다음 편집 정책을 구분한다.

- IR을 직접 편집하는 데이터 기반 선언
- JSON 및 YAML 기반 선언
- TypeScript 소스가 관리하는 선언
- 생성된 선언 및 읽기 전용 표현
- 원본 선언에 대한 Override 및 Patch

각 선언의 원본과 소유권을 추적하여 서로 다른 표현에서 발생하는 변경 충돌을 방지한다.

---

# 18. Editor Command System

에디터의 모든 의미적 편집 작업을 공통 Command 또는 선언 연산으로 표현한다.

마우스, 키보드, CLI, AI 및 외부 API가 동일한 명령 체계를 사용한다.

```typescript
const AddMaterial = command(
    id("editor.material.create"),

    parameters(
        name(string()),
        materialType(string()),
    ),

    execute(
        createMaterial(),
        emit(MaterialCreated),
    ),
);
```

주요 명령은 다음과 같다.

| 영역 | 명령 |
|---|---|
| 오브젝트 | Create, Remove, Duplicate |
| 레이아웃 | Move, Resize, Dock, Split, Tab |
| 캔버스 | Group, Ungroup, Align, Frame |
| 선택 | Select, Deselect, Focus, Pin |
| 게임 편집 | Add, Remove, Replace, Compose |
| 에셋 | Import, Generate, Export |
| 실행 | Play, Pause, Resume, Stop |
| 기록 | Undo, Redo, Checkpoint |
| 검사 | Inspect, Validate, Explain |
| AI | Generate, Modify, Evaluate |

명령 시스템을 기반으로 Command Palette, 단축키, 자동화, 매크로 및 AI 제어를 구현한다.

---

# 19. Selection & Context System

에디터의 선택 상태를 하나의 전역 변수에만 의존하지 않는다.

다양한 선택 범위와 편집 컨텍스트를 지원한다.

- Global Selection
- Workspace Selection
- Canvas Selection
- Local Selection
- Pinned Selection
- Multi Selection
- Remote Selection
- AI Selection

```typescript
const PlayerWorkspace = workspace(
    context(
        selectionScope("player"),
    ),

    viewport(World),

    inspector(
        bind(selection("player")),
    ),
);
```

서로 다른 작업 공간에서 서로 다른 엔티티나 에셋을 동시에 편집할 수 있도록 한다.

오브젝트 사이의 선택 연동은 명시적인 Context 또는 Binding을 통해 구성한다.

---

# 20. Progressive JSON & Live Editing

앞서 정의한 Progressive JSON Processing을 에디터의 핵심 인터페이스로 활용한다.

AI, CLI 또는 외부 프로그램에서 구조화된 JSON을 스트리밍하면 에디터와 실제 게임 세계가 점진적으로 변화하도록 한다.

```json
{
  "operations": [
    {
      "op": "createObject",
      "type": "materialEditor",
      "id": "concrete-editor"
    },
    {
      "op": "placeObject",
      "id": "concrete-editor",
      "position": [1400, 0]
    },
    {
      "op": "compose",
      "target": "assets.materials.concrete",
      "feature": "material.weathering"
    }
  ]
}
```

AI의 응답이 생성되는 동안 다음 작업이 순차적으로 이루어질 수 있다.

1. 필요한 Editor Object 생성
2. 캔버스 위 작업 공간 구성
3. 게임 선언 및 에셋 추가
4. 실시간 프리뷰 표시
5. 게임 세계에 변경 반영
6. 관련 인스펙터 및 그래프 갱신
7. 테스트 및 성능 결과 표시

전체 AI 응답이 완료되기 전이라도 의미적으로 완성되고 검증된 변경 그룹은 적용할 수 있도록 한다.

게임 편집 프로토콜과 작업 공간 편집 프로토콜은 공통 기반을 사용하되, 대상과 권한을 구분한다.

---

# 21. AI-Native Spatial Workspace

## 21.1. AI를 작업 공간의 참여자로 취급

AI가 단순히 채팅창에서 코드를 생성하는 것이 아니라, 에디터의 작업 공간을 직접 구성하고 편집할 수 있도록 한다.

AI는 필요한 도구를 선택하고, 작업 오브젝트를 생성하고, 게임 선언을 수정하고, 실행 결과를 평가할 수 있다.

GPT의 구조화된 출력 및 의사결정 인터페이스를 Progressive JSON과 결합하여 빠른 실시간 편집을 지원한다.

특정 AI 모델이나 제공자에 종속되지 않는 범용 인터페이스를 구축한다.

## 21.2. AI의 공간적 작업 예시

사용자가 다음과 같이 요청한다.

> 새로운 전투 시스템을 설계하고 구현해 줘. 전투 흐름과 이벤트 관계를 시각화하고 실제 플레이 테스트까지 할 수 있도록 작업 공간을 구성해 줘.

AI는 다음과 같은 작업 공간을 생성할 수 있다.

```text
Combat Workspace
 ├── Design Document
 ├── Combat Declaration
 ├── Event Graph
 ├── Ability Editor
 ├── Attribute Inspector
 ├── Combat HUD Preview
 ├── Live Play Viewport
 ├── Test Runner
 └── Performance Profiler
```

사용자는 AI가 생성하는 결과를 기다리기만 하는 것이 아니라, 캔버스 위에서 전투 시스템이 구성되는 과정을 실시간으로 확인할 수 있다.

## 21.3. AI의 작업 범위

- 작업 공간 생성 및 재구성
- Editor Object 생성 및 배치
- 게임 기능 및 패키지 탐색
- 선언 합성
- 게임 로직 편집
- 에셋 생성 및 배치
- UI 디자인
- 머티리얼 구성
- 관계 및 이벤트 시각화
- 설계 문서 작성
- 테스트 실행
- 성능 분석
- 실행 결과 평가
- 점진적인 품질 향상

## 21.4. AI 작업의 관측 가능성

AI의 작업 상태를 에디터에서 확인할 수 있도록 한다.

- 현재 수행 중인 작업
- 생성 및 수정된 선언
- 변경 대상
- 작업 진행률
- 검증 결과
- 컴파일 상태
- 실패 및 오류 정보
- 변경 전후 비교
- 생성된 작업 오브젝트
- 실행 결과

AI의 작업을 취소하거나, 특정 변경만 승인하거나, 이전 버전으로 복구할 수 있는 제어 기능도 제공한다.

---

# 22. Live Runtime & Multiple Viewports

에디터는 하나의 게임 실행 화면만을 전제로 하지 않는다.

여러 개의 Viewport Object를 동시에 배치할 수 있어야 한다.

## 22.1. 뷰포트 유형

| 유형 | 역할 |
|---|---|
| World Viewport | 전체 게임 세계 |
| Scene Viewport | 특정 씬 |
| Play Viewport | 실제 플레이 |
| Asset Viewport | 개별 에셋 |
| Material Viewport | 머티리얼 |
| Animation Viewport | 애니메이션 |
| Physics Viewport | 물리 시뮬레이션 |
| UI Viewport | 실제 UI |
| Camera Viewport | 특정 카메라 |
| Comparison Viewport | 변경 전후 비교 |
| Debug Viewport | 디버깅 시각화 |
| Remote Viewport | 원격 런타임 |

## 22.2. 런타임 공유 및 격리

뷰포트는 목적에 따라 동일한 런타임을 공유하거나 독립적인 런타임을 사용할 수 있다.

```typescript
const Workspace = workspace(
    infiniteCanvas(
        viewport(
            runtime(MainWorld),
            camera(EditorCamera),
        ),

        viewport(
            runtime(MainWorld),
            camera(PlayerCamera),
        ),

        viewport(
            isolatedRuntime(MaterialPreviewWorld),
        ),
    ),
);
```

동일한 세계를 여러 카메라에서 관찰할 수 있으며, 머티리얼이나 에셋 테스트는 별도의 격리된 환경에서 수행할 수 있다.

편집용 월드와 실제 플레이 세션의 상태가 의도하지 않게 서로 변경되지 않도록 명시적인 공유 및 격리 정책을 제공한다.

---

# 23. 에디터 성능 및 리소스 관리

무한 캔버스에는 수백 개 또는 수천 개의 작업 오브젝트가 존재할 수 있다.

모든 오브젝트를 항상 완전한 상태로 실행하면 CPU, GPU 및 메모리 비용이 급격히 증가한다.

따라서 에디터 자체에도 데이터 지향적 실행과 점진적 리소스 관리 철학을 적용한다.

## 23.1. Canvas Virtualization

화면에 표시되지 않는 오브젝트는 필요에 따라 렌더링 및 UI 갱신을 중단한다.

- Viewport Culling
- Spatial Indexing
- Lazy Mounting
- Virtualized Rendering
- Dirty Tracking
- Incremental Layout
- UI Batching
- Texture Caching

## 23.2. Editor Object 실행 수준

| 상태 | 실행 정책 |
|---|---|
| Active | 전체 기능 및 실시간 갱신 |
| Visible | 필요한 UI와 렌더링 수행 |
| Background | 제한된 갱신 빈도 |
| Thumbnail | 캐싱된 프리뷰 표시 |
| Suspended | 실행 일시 중지 |
| Unloaded | 리소스 해제 및 상태 보존 |

단, 화면 밖에 있다는 이유만으로 진행 중인 테스트, 게임 시뮬레이션 또는 AI 작업을 무조건 중단하지 않는다.

표현 계층의 가상화와 실제 작업의 생명주기를 구분한다.

## 23.3. 다중 뷰포트 최적화

- GPU 리소스 공유
- 공통 에셋 캐싱
- Render Target Pooling
- 동적 해상도
- 뷰포트별 프레임 제한
- 화면 크기 기반 렌더링 품질
- 비활성 뷰포트의 갱신 제한
- 렌더 그래프 재사용
- GPU 메모리 예산
- 우선순위 기반 스케줄링

## 23.4. Semantic Rendering LOD

캔버스 확대 수준에 따라 오브젝트의 렌더링 비용을 조절한다.

멀리 있는 뷰포트는 캐싱된 이미지로 표시하고, 확대하거나 활성화하면 실시간 렌더링으로 전환할 수 있다.

에디터 자체의 성능을 엔진의 UI 및 렌더링 성능을 검증하는 중요한 벤치마크로 활용한다.

---

# 24. Undo, Redo & Transaction

에디터에서 발생하는 변경을 추적하고 복구할 수 있도록 한다.

변경 영역을 구분한다.

| 변경 영역 | 예시 |
|---|---|
| Workspace | 오브젝트 이동, 탭 변경 |
| Game Declaration | 게임 규칙 및 기능 변경 |
| Asset | 에셋 및 머티리얼 변경 |
| Runtime | 실행 중인 게임 상태 변경 |
| User Preference | 개인 설정 변경 |

모든 변경을 하나의 Undo Stack에 무조건 혼합하지 않는다.

작업 영역과 변경 대상에 따라 적절한 기록 및 트랜잭션 범위를 정의한다.

AI가 수행한 복합적인 변경도 하나의 논리적 작업 그룹으로 관리할 수 있도록 한다.

```typescript
transaction(
    name("Create Combat System"),

    composeCombat(),
    createCombatHUD(),
    configureEvents(),
    createWorkspaceObjects(),
);
```

선언 변경의 복구와 이미 실행된 게임 효과의 복구는 서로 다른 문제다.

복구할 수 없는 외부 부수 효과나 진행된 시뮬레이션에 대해서는 별도의 스냅샷 및 복구 정책을 적용한다.

---

# 25. 협업 및 다중 사용자 작업 환경

장기적으로 여러 개발자가 동일한 프로젝트 및 작업 공간에서 협업할 수 있도록 한다.

- 공동 캔버스 편집
- 사용자별 커서
- 사용자별 선택 상태
- 작업 오브젝트 공유
- 실시간 선언 변경
- 변경 이력
- 댓글 및 리뷰
- 작업 영역별 권한
- 공동 AI 작업
- 프로젝트 버전 관리
- 충돌 감지 및 해결

작업 공간의 위치 및 배치 정보와 게임 선언의 의미적 변경은 서로 다른 충돌 해결 정책을 사용할 수 있다.

CRDT 또는 OT와 같은 기술을 검토하되, 게임 선언의 의미적 정합성을 보장하기 위해 엔진 수준의 검증 및 트랜잭션을 별도로 적용한다.

---

# 26. 패키지 및 라이브러리 아키텍처

에디터 전용 기능은 엔진 패키지에 포함하지 않고 독립적인 `@editor` 패키지 영역으로 구성한다.

## 26.1. 전체 프로젝트 구조

```text
project/
├── packages/
│   ├── engine/
│   │   ├── core/
│   │   ├── algebra/
│   │   ├── composition/
│   │   ├── schema/
│   │   ├── compiler/
│   │   ├── runtime/
│   │   ├── ecs/
│   │   ├── rendering/
│   │   ├── physics/
│   │   ├── assets/
│   │   ├── reactive/
│   │   ├── events/
│   │   ├── effects/
│   │   ├── ui/
│   │   ├── protocol/
│   │   └── progressive-json/
│   │
│   ├── editor/
│   │   ├── core/
│   │   ├── object/
│   │   ├── workspace/
│   │   ├── layout/
│   │   ├── canvas/
│   │   ├── docking/
│   │   ├── commands/
│   │   ├── context/
│   │   ├── selection/
│   │   ├── history/
│   │   ├── viewport/
│   │   ├── inspector/
│   │   ├── hierarchy/
│   │   ├── asset-browser/
│   │   ├── material-editor/
│   │   ├── shader-editor/
│   │   ├── terrain-editor/
│   │   ├── animation-editor/
│   │   ├── behavior-editor/
│   │   ├── ui-editor/
│   │   ├── graph-editor/
│   │   ├── package-editor/
│   │   ├── code-editor/
│   │   ├── document/
│   │   ├── terminal/
│   │   ├── profiler/
│   │   ├── testing/
│   │   ├── live/
│   │   ├── collaboration/
│   │   └── ai/
│   │
│   ├── game/
│   │   ├── combat/
│   │   ├── inventory/
│   │   ├── abilities/
│   │   └── ...
│   │
│   └── workspace/
│       ├── default/
│       ├── canvas/
│       ├── programming/
│       ├── technical-art/
│       ├── level-design/
│       ├── gameplay/
│       └── ai-development/
│
└── apps/
    ├── editor/
    ├── playground/
    ├── benchmarks/
    └── games/
```

## 26.2. Editor Foundation

| 패키지 | 책임 |
|---|---|
| `@editor/core` | 에디터 공통 타입 및 기반 |
| `@editor/object` | Editor Object 규격 |
| `@editor/object-registry` | 오브젝트 등록 및 탐색 |
| `@editor/object-lifecycle` | 오브젝트 생명주기 |
| `@editor/context` | 작업 컨텍스트 |
| `@editor/selection` | 선택 관리 |
| `@editor/commands` | 편집 명령 |
| `@editor/keybindings` | 단축키 |
| `@editor/history` | 변경 이력 |
| `@editor/transaction` | 편집 트랜잭션 |
| `@editor/preferences` | 사용자 설정 |
| `@editor/extensions` | 에디터 확장 규격 |

## 26.3. Workspace & Layout

| 패키지 | 책임 |
|---|---|
| `@editor/workspace` | 작업 공간 구성 |
| `@editor/workspace-package` | 작업 공간 패키지 |
| `@editor/workspace-persistence` | 저장 및 복원 |
| `@editor/layout` | 레이아웃 선언 |
| `@editor/canvas` | 에디터 캔버스 정책 |
| `@editor/canvas-object` | 캔버스 오브젝트 |
| `@editor/docking` | 도킹 정책 |
| `@editor/tabs` | 에디터 탭 관리 |
| `@editor/split` | 에디터 분할 화면 |
| `@editor/semantic-zoom` | 오브젝트 의미적 확대 |
| `@editor/connections` | 작업 오브젝트 연결 |
| `@editor/navigation` | 작업 공간 탐색 |
| `@editor/bookmarks` | 공간 북마크 |
| `@editor/virtualization` | 오브젝트 가상화 |

## 26.4. Editor Tools

| 패키지 | 책임 |
|---|---|
| `@editor/viewport` | 편집용 뷰포트 |
| `@editor/inspector` | 속성 및 선언 편집 |
| `@editor/hierarchy` | 엔티티 계층 |
| `@editor/asset-browser` | 에셋 탐색 |
| `@editor/material-editor` | 머티리얼 편집 |
| `@editor/shader-editor` | 셰이더 편집 |
| `@editor/terrain-editor` | 지형 편집 |
| `@editor/animation-editor` | 애니메이션 편집 |
| `@editor/behavior-editor` | AI 및 행동 편집 |
| `@editor/ui-editor` | 게임 UI 제작 |
| `@editor/graph-editor` | 선언 그래프 편집 |
| `@editor/package-editor` | 패키지 합성 |
| `@editor/code-editor` | 소스 및 선언 편집 |
| `@editor/document` | 기획 및 기술 문서 |
| `@editor/terminal` | CLI 연동 |
| `@editor/profiler` | 성능 분석 |
| `@editor/testing` | 테스트 작업 환경 |
| `@editor/debugger` | 선언 및 런타임 디버깅 |

## 26.5. Live & AI

| 패키지 | 책임 |
|---|---|
| `@editor/live` | 실시간 편집 |
| `@editor/protocol` | 에디터 편집 프로토콜 |
| `@editor/runtime-session` | 런타임 세션 관리 |
| `@editor/declaration-binding` | Game IR 동기화 |
| `@editor/ai` | AI 작업 환경 |
| `@editor/ai-commands` | AI 편집 명령 |
| `@editor/ai-workspace` | AI 작업 공간 생성 |
| `@editor/ai-feedback` | AI 실행 결과 관측 |
| `@editor/collaboration` | 공동 편집 |
| `@editor/remote` | 원격 에디터 제어 |

---

# 27. Engine과 Editor의 책임 분리

엔진에 존재하는 범용 기능과 에디터 전용 기능을 명확하게 구분한다.

| 기능 | Engine | Editor |
|---|---|---|
| 탭 | 범용 탭 UI | 작업 오브젝트 탭 관리 |
| 분할 화면 | 범용 Split Layout | 작업 공간 분할 정책 |
| 캔버스 | 범용 공간 UI | 에디터 작업 공간 |
| 드래그 | 입력 및 상호작용 | 작업 오브젝트 이동 |
| 선택 | 범용 선택 기능 | 엔티티 및 에디터 선택 |
| 뷰포트 | 렌더링 및 카메라 | 씬 편집 및 Gizmo |
| 인스펙터 | 범용 Form 및 Binding | Game IR 속성 편집 |
| 그래프 | 범용 그래프 UI | 셰이더 및 게임 로직 편집 |
| 이벤트 | 공통 이벤트 시스템 | 에디터 작업 이벤트 |
| 명령 | 공통 Effect 및 실행 | 편집 명령 및 기록 |
| AI | 공통 선언 인터페이스 | AI 작업 공간 및 도구 |
| 직렬화 | 범용 데이터 표현 | 작업 공간 저장 |
| 프로토콜 | 엔진 선언 편집 | 에디터 오브젝트 편집 |

의존성은 다음 방향을 유지한다.

```text
Workspace Packages
        ↓
Editor Application
        ↓
@editor/*
        ↓
@engine/*
        ↓
Platform & Runtime
```

`@engine` 패키지는 `@editor` 패키지에 의존하지 않는다.

에디터가 존재하지 않는 환경에서도 게임 실행, CLI 개발, AI 기반 개발, 서버 실행 및 테스트가 가능해야 한다.

---

# 28. 구현 로드맵

## Phase 0. Engine UI Foundation

에디터 제작에 필요한 범용 선언형 UI 기능을 구축한다.

- UI 선언 및 함수 합성
- 레이아웃
- 입력 및 이벤트
- 반응형 상태
- 텍스트 및 벡터 렌더링
- 드래그 및 리사이즈
- 탭 및 분할 화면
- 범용 캔버스

## Phase 1. Editor Foundation

에디터의 기본적인 작업 모델을 구축한다.

- Editor Object 규격
- Object Registry
- Workspace Declaration
- Layout Tree
- Selection Context
- Command System
- History
- Workspace Persistence

## Phase 2. Composable Spatial Workspace

핵심 작업 공간 기능을 구현한다.

- 무한 캔버스
- 오브젝트 이동 및 배치
- 탭 및 분할 화면
- 도킹
- 재귀적 레이아웃 합성
- 레이아웃 변환
- 그룹 및 프레임
- Semantic Zoom
- 오브젝트 가상화

## Phase 3. Essential Editor Tools

실제 게임 제작에 필요한 기본 도구를 구축한다.

- Viewport
- Inspector
- Hierarchy
- Asset Browser
- TypeScript Editor
- JSON 및 YAML Editor
- Terminal
- Material Editor
- Play Viewport

## Phase 4. Live Engine Integration

엔진의 선언 및 실행 환경과 에디터를 통합한다.

- Game IR Binding
- Progressive JSON
- Live Editing
- Incremental Compilation
- Runtime Session
- 다중 뷰포트
- Transactional Editing
- Undo 및 Redo

## Phase 5. Advanced Domain Editors

도메인별 전문 제작 도구를 구축한다.

- Shader Editor
- Terrain Editor
- Animation Editor
- Behavior Editor
- UI Designer
- VFX Editor
- Cinematic Editor
- Package Composer
- Profiler
- Execution Plan Inspector

## Phase 6. AI-Native Workspace

AI 기반 실시간 제작 환경을 구축한다.

- AI Command Interface
- AI Object Creation
- AI Workspace Composition
- Structured JSON Streaming
- Capability Discovery
- Visual Feedback
- 자동 테스트
- 성능 평가
- 점진적인 게임 생성 및 수정

## Phase 7. Ecosystem & Collaboration

에디터를 확장 가능한 제작 플랫폼으로 발전시킨다.

- Workspace Package
- Editor Extension
- 사용자 정의 Editor Object
- 공동 편집
- 작업 공간 공유
- 외부 개발자 패키지
- 원격 런타임 제어
- 다중 사용자 및 AI 협업

---

# 29. 검증 및 성능 지표

에디터의 설계 철학과 실질적인 개발 경험을 검증하기 위한 지표를 정의한다.

| 지표 | 검증 목적 |
|---|---|
| Editor Startup Time | 초기 실행 속도 |
| Workspace Load Time | 작업 공간 복원 속도 |
| Object Creation Latency | 작업 오브젝트 생성 속도 |
| Layout Transformation Latency | 레이아웃 변경 속도 |
| Canvas Frame Time | 캔버스 탐색 성능 |
| Visible Object Count | 동시 표시 가능 오브젝트 |
| Total Object Capacity | 전체 작업 공간 규모 |
| Viewport Frame Time | 다중 뷰포트 성능 |
| GPU Memory Usage | GPU 리소스 효율 |
| Live Edit Latency | 게임 변경 반영 속도 |
| Time to First Visual Change | AI 요청 후 첫 변화까지의 시간 |
| State Preservation | 레이아웃 변경 시 상태 보존 |
| Undo/Redo Correctness | 변경 복구 정확성 |
| Workspace Serialization | 저장 및 복원 일관성 |
| Editor UI Reuse Rate | 엔진 범용 UI 재사용 정도 |
| AI Operation Success Rate | AI 편집 연산 성공률 |

특히 다음 시나리오를 핵심 검증 대상으로 삼는다.

- 동일한 뷰포트를 캔버스에서 탭으로 이동해도 카메라와 편집 상태가 유지되는가?
- 여러 인스펙터가 서로 다른 대상을 독립적으로 편집할 수 있는가?
- 여러 작업 공간을 재귀적으로 합성할 수 있는가?
- AI가 Progressive JSON을 전송하는 동안 게임과 에디터가 점진적으로 변화하는가?
- 에디터를 제거해도 엔진이 독립적으로 실행되는가?
- 에디터 개발에 사용한 범용 UI 기능을 실제 게임에서 재사용할 수 있는가?
- 대규모 캔버스와 다중 뷰포트가 존재해도 안정적인 성능을 유지할 수 있는가?

---

# 30. 설계 헌법

1. 에디터는 엔진의 선언형 UI와 함수 합성을 사용하여 제작한다.
2. 모든 에디터 기능은 독립적인 Editor Object로 제공한다.
3. Editor Object는 특정 레이아웃에 종속되지 않는다.
4. 무한 캔버스를 기본적인 작업 공간으로 제공하되 유일한 작업 방식으로 강제하지 않는다.
5. 캔버스, 탭, 분할 화면, 도킹, 부동 창을 자유롭게 합성할 수 있어야 한다.
6. 레이아웃과 작업 공간은 재귀적으로 합성할 수 있어야 한다.
7. 작업 공간 자체를 데이터로 표현하고 직렬화할 수 있어야 한다.
8. 작업 공간도 패키지로 제공하고 공유하고 합성할 수 있어야 한다.
9. 모든 편집 도구는 공통 Game IR 및 선언 프로토콜을 사용한다.
10. 게임 선언, 런타임 상태, 작업 공간 및 개인 설정을 구분한다.
11. 인간과 AI는 동일한 의미적 편집 인터페이스를 사용한다.
12. Progressive JSON을 통한 실시간 편집을 네이티브 기능으로 지원한다.
13. 작업 공간 변경 과정에서 Editor Object의 상태를 최대한 보존한다.
14. 에디터의 성능과 리소스 관리 역시 엔진의 데이터 지향 철학을 따른다.
15. 범용 UI 기능은 엔진에 제공하고 에디터 전용 기능은 `@editor`에 제공한다.
16. 에디터는 엔진에 의존하지만 엔진은 에디터에 의존하지 않는다.
17. 새로운 편집 도구 역시 기존 기능과 동일한 선언 및 합성 규격을 사용한다.
18. 에디터를 개발할수록 엔진의 범용 UI 및 애플리케이션 표현력이 발전해야 한다.

---

# 31. 궁극적인 목표

우리 에디터는 단순히 게임 세계를 편집하는 도구가 아니다.

게임 개발에 필요한 모든 작업을 자유로운 공간 위에 구성하고, 각 작업 도구를 독립적으로 합성하며, 실제 게임 세계와 실시간으로 연결하는 통합 개발 환경이다.

기획 문서, 레퍼런스 이미지, 게임 로직, 코드, 에셋, 머티리얼, 애니메이션, UI, 테스트, 성능 분석, AI 작업 및 실제 게임 플레이가 하나의 공간에 공존한다.

개발자는 자신의 직무와 작업 목적에 맞게 작업 환경을 구성할 수 있다.

AI는 필요한 작업 도구를 직접 생성하고 배치하며, 구조화된 JSON을 통해 게임과 작업 공간을 점진적으로 발전시킬 수 있다.

엔진은 게임의 구성 방식을 강제하지 않으며, 에디터 역시 개발자의 작업 방식을 강제하지 않는다.

게임도 합성하고, 시스템도 합성하고, 패키지도 합성하고, 엔진도 합성하며, 게임을 개발하는 작업 환경 자체도 합성한다.

---

# 32. 최종 선언

**Everything is an Editor Object.**

**Every Object is Composable.**

**Every Layout is Composable.**

**Every Workspace is Data.**

**Every Workspace can become a Package.**

**Every Edit is Observable.**

**Every Valid Declaration can be Applied Live.**

**Humans and AI share the same Authoring Language.**

---

**Declarative by Design.**

**Composable by Nature.**

**Spatial by Default.**

**Flexible by Architecture.**

**AI-Native by Integration.**

**Live by Execution.**

---

우리는 기존 게임 엔진 에디터의 작업 방식을 답습하지 않는다.

게임 세계를 자유롭게 표현하고 합성할 수 있는 엔진의 철학을 게임 제작 환경 자체에도 적용한다.

**게임을 만드는 도구를 넘어, 게임을 만드는 환경까지 자유롭게 만들 수 있는 에디터를 구축한다.**

---

# 33. 설계 검증 및 유의사항

본 제안의 타입, API, 패키지 명칭 및 프로젝트 구조는 설계 후보이며 확정된 구현 명세가 아니다.

Figma, VS Code 및 WorkAnything은 작업 환경의 설계 방향을 설명하기 위한 레퍼런스다. WorkAnything의 실제 구현 코드 및 아키텍처는 별도로 분석하여 재사용 가능성을 검토한다.

특히 다음 기술적 과제는 프로토타입을 통해 검증해야 한다.

- 선언형 UI 기반의 복잡한 에디터 구현 가능성
- 재귀적인 레이아웃 합성의 안정성
- 레이아웃 변경 시 오브젝트 상태 보존
- 무한 캔버스의 대규모 오브젝트 처리
- 다중 실시간 뷰포트의 GPU 리소스 관리
- 입력, 포커스, 좌표계 및 이벤트 전파
- Game IR과 TypeScript 소스 간 편집 정책
- Progressive JSON의 안전한 실시간 적용
- AI의 작업 공간 및 게임 편집 권한
- 선언 변경과 런타임 상태 복구의 일관성
- 엔진 UI와 에디터 도메인 사이의 패키지 경계

패키지 세분화 자체를 목표로 삼지 않으며, 실제 구현에서는 기능적 책임, 의존성, 빌드 비용 및 유지보수성을 고려하여 배포 단위를 결정한다.

에디터의 최종적인 성공 기준은 기능의 개수가 아니라, 엔진의 근본 철학을 유지하면서 개발자가 자유롭고 효율적으로 게임을 제작할 수 있는가에 있다.