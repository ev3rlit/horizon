# **Everlight — Semantic & Spatial Interface Architecture v2**

**의미 기반 인터페이스, 공간형 UI, 선언형 제작 환경 및 기존 웹 개발 생태계와의 점진적 통합을 위한 설계 제안서**

# **Part I. 비전 및 설계 철학**

## **1. 제안 목적**

Everlight는 인간과 AI가 높은 품질의 게임 및 인터랙티브 콘텐츠를 빠르게 제작하고, 구현 기술의 제약에 불필요하게 제한되지 않도록 하는 선언형·함수 합성 기반 엔진을 지향합니다.

이를 위해 인터페이스 시스템은 다음 세 가지 목표를 동시에 달성해야 합니다.

| 목표             | 설명                                             |
| -------------- | ---------------------------------------------- |
| Expressiveness | 화면, 월드, 공간, 시간, 의미, 의도를 자유롭게 표현한다.             |
| Usability      | 기존 HTML, CSS, React 개발자가 자신의 지식을 활용하여 쉽게 진입한다. |
| Composability  | 기존 엔진 역량을 합성하여 새로운 UI와 작업 환경을 구성한다.            |

이전 제안에서는 의미 기반 인터페이스와 공간형 작업 환경의 아키텍처에 집중했습니다.

이번 개정안에서는 **작성 방식의 독립성, 웹 개발 지식의 재사용, UI 전문 역량, 점진적 도입 전략**을 핵심 요구사항으로 추가합니다.

기존 12가지 핵심 역량은 유지하되, 이를 실제 게임 UI 제작 환경으로 발전시키기 위한 기반을 함께 정의합니다.

## **2. 인터페이스의 근본적인 정의**

> 인터페이스란 서로 다른 주체가 의미를 교환하고, 상태를 인지하며, 의도를 표현하고, 상호작용을 통해 시스템에 변화를 만들어내는 접점이다.

이 정의는 화면이나 특정 사용자에 종속되지 않습니다.

**Human**

**AI Agent**

**System**

## **Interface**

Meaning · Observation · Intent · Interaction

World

Runtime

Data

Capability

Resource

Service

GUI, CLI, MCP, API, 캔버스, 3D 공간은 서로 다른 표현 및 상호작용 수단입니다.

엔진의 본질적인 의미와 실행 계약은 이러한 표현 수단에 종속되지 않아야 합니다.

## **3. 엔진 헌법에 추가할 원칙**

| 원칙                          | 정의                                    |
| --------------------------- | ------------------------------------- |
| Declarative First           | 무엇을 구성하고자 하는지 선언한다.                   |
| Composition First           | 독립적인 원자적 역량을 합성한다.                    |
| Semantic First              | 시각적 표현보다 의미를 우선한다.                    |
| Intent First-Class          | 의도를 독립적으로 선언하고 관측한다.                  |
| Actor Independence          | 인간, AI, 시스템을 특정 표현에 종속시키지 않는다.        |
| Representation Independence | 의미를 특정 렌더러에 종속시키지 않는다.                |
| Spatial Independence        | 인터페이스를 특정 차원과 좌표계에 종속시키지 않는다.         |
| Syntax Independence         | 엔진의 의미 모델을 특정 작성 문법에 종속시키지 않는다.       |
| Familiarity First           | 이미 검증된 개념과 사용 방식을 존중한다.               |
| Progressive Adoption        | 기존 지식으로 시작하고 새로운 역량을 점진적으로 활용한다.      |
| Progressive Complexity      | 단순한 요구에는 단순한 작성 방법을 제공한다.             |
| Semantic Parity             | 서로 다른 작성 방식에서 지원되는 의미와 기능을 일관되게 유지한다. |
| Extension Parity            | 기본 기능과 사용자 정의 기능이 동일한 공개 기반을 사용한다.    |
| Discoverability             | 모든 공개 역량을 탐색하고 이해할 수 있다.              |
| Observability               | 상태, 실행, 변경, 결과를 관측할 수 있다.             |
| Explicit Authority          | 관측 및 실행 권한을 명확히 검증한다.                 |

특히 이번 개정안에서 가장 중요한 원칙은 다음 세 가지입니다.

**엔진 내부의 독창성이 사용자 작성 방식의 낯섦으로 이어져서는 안 된다.**

**기존 개발자의 지식을 대체하는 것이 아니라 활용 범위를 확장해야 한다.**

**새로운 기능을 사용하기 위해 기존 기능까지 새로운 방식으로 작성하도록 강제하지 않는다.**

# **Part II. 전체 아키텍처**

## **4. 전체 시스템 구성**

Everlight Interface Architecture v2

Developer

Designer

AI Agent

Authoring Layer — 작성 방식

JSX / TSX

HTML / CSS

Function DSL

JSON / YAML

Visual Canvas

AI Generation

**Authoring Adapters**

변환 · 타입 검증 · 의미 보존 · 진단

## **Everlight Semantic IR**

Definition · Composition · Expression · Effect · Reference

Interface Foundation

Projection

Selection

Context

Semantics

Interaction

Intent

UI & Engine Capabilities

Layout

Style

Typography

Motion

Material

Geometry

Input

Space

Compositing

DOM Renderer

WebGPU Renderer

Headless Runtime

Screen UI

World UI

Spatial UI

Canvas

CLI / MCP

Multimodal

이 아키텍처에서 작성 방식과 표현 방식은 독립적으로 확장할 수 있습니다.

JSX를 지원하기 위해 React Runtime에 종속될 필요가 없으며, WebGPU UI를 지원하기 위해 기존 React 기반 UI를 제거할 필요도 없습니다.

## **5. 네 가지 핵심 발전 축**

기존 제안의 12가지 역량만으로는 완성된 게임 UI 제작 환경을 확보하기 어렵습니다.

따라서 전체 개발 방향을 네 가지 축으로 분리합니다.

**Authoring Experience**

얼마나 쉽게 작성할 수 있는가?

JSX / TSX

CSS Compatibility

React Bridge

TypeScript Tooling

Hot Reload

**UI Expressiveness**

얼마나 훌륭하게 표현할 수 있는가?

Layout

Typography

Style & Material

Motion

Spatial & Visual Effects

**Semantic Workspace**

얼마나 쉽게 탐색하고 편집하는가?

Projection

Shared Selection

Reactive Context

Editable Projection

Workspace Composition

**Intent & Collaboration**

인간과 AI가 어떻게 공동 창작하는가?

Intent Visualization

Capability Discovery

Generative Workspace

Collaborative Space

Simulation & Evaluation

네 가지 축은 서로 보완하는 관계입니다.

작성 경험이 부족하면 진입 장벽이 높아지고, 표현력이 부족하면 결과물의 품질이 제한되며, 작업 환경이 부족하면 반복 제작 비용이 높아지고, 의미 및 의도 기반이 부족하면 AI Native의 장점이 감소합니다.

# **Part III. Authoring Experience — 작성 경험**

## **6. Multi-syntax Authoring**

### **6.1. 목표**

Everlight의 공통 IR을 유지하면서 여러 작성 방식을 지원합니다.

| 작성 방식                | 주요 사용자           | 우선순위 |
| -------------------- | ---------------- | ---- |
| Function Composition | 기존 Everlight 개발자 | P0   |
| JSX / TSX            | React 및 웹 개발자    | P0   |
| Structured JSON      | AI 및 외부 도구       | P0   |
| CSS-compatible Style | 웹 개발자 및 디자이너     | P0   |
| Visual Authoring     | 디자이너 및 기획자       | P1   |
| HTML / CSS Import    | 기존 웹 자산 활용       | P1   |
| Utility Classes      | Tailwind 사용자     | P1   |
| Natural Language     | AI 기반 창작         | P2   |

작성 방식은 서로 다른 엔진 실행 모델이 아니라 공통 의미 모델에 접근하는 수단이어야 합니다.

### **6.2. JSX Runtime**

TypeScript의 JSX Runtime을 이용하여 React에 의존하지 않는 JSX 작성 방식을 제공합니다.

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@everlight/ui"
  }
}
```

사용 예시:

```typescript
import {
  Panel,
  Text,
  Button
} from "@everlight/ui";

const inventory = (
  <Panel>
    <Text>Inventory</Text>

    <Button action={inventory.equip()}>
      Equip
    </Button>
  </Panel>
);
```

위 선언은 함수 합성 기반의 선언과 동일한 의미를 가질 수 있습니다.

```typescript
ui.panel(
  ui.text("Inventory"),

  ui.button(
    "Equip",
    interaction.action(
      inventory.equip()
    )
  )
);
```

여기서 JSX Runtime은 React의 Virtual DOM이나 Fiber를 재구현하는 시스템이 아닙니다.

JSX 요소를 기존 Everlight Definition 및 Operation IR로 변환하는 작성 계층입니다.

### **6.3. JSX의 지원 범위**

| 기능                  | 지원 방향               |
| ------------------- | ------------------- |
| Intrinsic Elements  | 기본 UI 요소            |
| Custom Components   | 재사용 가능한 선언 함수       |
| Props               | 타입 기반 Parameter     |
| Children            | 함수 합성 및 계층 구성       |
| Fragment            | 여러 선언의 합성           |
| Key                 | 안정적인 Identity       |
| Conditional         | 조건부 선언 및 반응형 표현     |
| List                | Collection 기반 반복 표현 |
| Spread              | 분석 가능한 속성 합성        |
| Reactive Expression | 엔진 상태와 연결           |
| Source Mapping      | JSX와 IR의 위치 추적      |

임의의 JavaScript Closure나 외부 부수 효과가 포함된 JSX를 모두 직렬화 가능한 IR로 변환할 수 있다고 가정해서는 안 됩니다.

구조적으로 분석 가능한 선언과 불투명한 Host Function을 구분하고, 지원하지 않는 동작은 명확한 진단을 제공해야 합니다.

## **7. CSS-compatible Style System**

### **7.1. 설계 방향**

독자적인 스타일 언어를 처음부터 발명하지 않습니다.

CSS에서 성공적으로 검증된 개념을 최대한 유지하고, 엔진 고유의 표현 기능을 확장합니다.

| CSS 개념           | Everlight 대응          | 우선순위 |
| ---------------- | --------------------- | ---- |
| Box Model        | Box Model             | P0   |
| Flexbox          | Flex Layout           | P0   |
| Grid             | Grid Layout           | P0   |
| Width / Height   | Size Constraint       | P0   |
| Margin / Padding | Margin / Padding      | P0   |
| Gap              | Gap                   | P0   |
| Position         | Position              | P0   |
| Overflow         | Overflow / Clipping   | P0   |
| Border / Radius  | Border / Radius       | P0   |
| Background       | Background / Material | P0   |
| Font / Text      | Typography            | P0   |
| Transform        | Transform             | P0   |
| Opacity          | Opacity               | P0   |
| CSS Variables    | Style Token           | P1   |
| Pseudo Class     | Interaction State     | P1   |
| Media Query      | Responsive Condition  | P1   |
| Transition       | Motion Transition     | P1   |
| Keyframes        | Timeline              | P1   |
| Filter           | Visual Effect         | P1   |
| Mask             | Compositing Mask      | P1   |
| Container Query  | Container Condition   | P2   |

CSS와 동일한 이름을 제공하는 속성은 가능한 한 동일한 동작 의미를 가져야 합니다.

문법만 비슷하고 레이아웃 결과가 다르다면 기존 개발자의 지식을 오히려 방해하게 됩니다.

### **7.2. 다양한 스타일 작성 방식**

### **Multi-syntax UI Authoring**

Guardian Shield

Rare Equipment

Defense

+120

Equip

JSXCSSFunctionUtility

```typescript
<Panel style={equipmentStyle}>
  <Row gap={12}>
    <Icon name="shield" />
    <Column>
      <Text>Guardian Shield</Text>
      <Text muted>Rare Equipment</Text>
    </Column>
  </Row>
  <Stat label="Defense" value="+120" />
  <Button>Equip</Button>
</Panel>
```

작성 방식별 목표 사용성을 보여주는 개념 예시입니다.

### **7.3. CSS 호환성의 범위**

CSS 전체를 직접 구현하는 것은 비목표입니다.

대신 다음과 같은 호환성 프로파일을 정의합니다.

| Profile           | 지원 범위                                     |
| ----------------- | ----------------------------------------- |
| DOM Native        | 브라우저가 지원하는 실제 HTML 및 CSS                  |
| Portable UI       | DOM과 GPU Renderer에서 공통으로 지원하는 CSS 부분집합    |
| Engine Extended   | Material, Shader, Space, Particle 등 엔진 확장 |
| Renderer Specific | 특정 Renderer에서만 지원되는 기능                    |

지원하지 않는 CSS 속성을 조용히 무시해서는 안 됩니다.

컴파일 단계 또는 에디터에서 해당 속성의 지원 여부와 대체 가능한 기능을 조회할 수 있어야 합니다.

## **8. React Bridge**

### **8.1. 목표**

기존 React 사용자가 작성한 애플리케이션을 유지하면서 Everlight의 상태, 기능, 의미, 의도 기반을 활용할 수 있도록 합니다.

```typescript
import {
  useObservation,
  useCapability
} from "@everlight/react";

function HealthBar({ entity }) {
  const health = useObservation(
    attribute.ratio(entity, "health")
  );

  return <progress value={health} max={1} />;
}
```

```typescript
function EquipButton({ item }) {
  const equip = useCapability(
    capability.ref("inventory.equip")
  );

  return (
    <button onClick={() => equip({ item })}>
      Equip
    </button>
  );
}
```

React Bridge는 기존 React 생태계를 엔진에 연결하는 Adapter입니다.

엔진 코어가 React에 의존하는 구조가 되어서는 안 됩니다.

### **8.2. 지원 방향**

| 기능               | 역할                   |
| ---------------- | -------------------- |
| Observation Hook | 게임 상태 구독             |
| Capability Hook  | 게임 기능 실행             |
| Context Bridge   | Everlight Context 소비 |
| Selection Bridge | 공유 선택 연결             |
| Intent Bridge    | 의도 제출 및 관측           |
| Viewport Bridge  | React 화면에 엔진 뷰포트 구성  |
| Workspace Bridge | React 패널을 작업 환경에 배치  |

React의 반응형 구독은 동시 렌더링 환경에서도 일관된 스냅샷을 제공하도록 설계해야 합니다. 예를 들어 `useSyncExternalStore`와 같은 React의 외부 Store 연동 계약을 활용할 수 있습니다.

### **8.3. React와 Everlight JSX의 구분**

| 구분             | React Bridge  | Everlight JSX             |
| -------------- | ------------- | ------------------------- |
| 실행 환경          | React Runtime | Everlight Runtime         |
| 상태 관리          | React 및 엔진 연동 | 엔진 반응형 상태                 |
| JSX 결과         | React Element | Everlight Definition / IR |
| 기존 React 라이브러리 | DOM 환경에서 활용   | 자동 호환되지 않음                |
| WebGPU 네이티브 UI | 별도 통합         | 지원 대상                     |
| 구조화된 편집        | 노출된 계약 범위     | 분석 가능한 IR 범위              |
| 주요 목적          | 기존 생태계 활용     | 엔진 네이티브 제작                |

두 방식을 경쟁 관계로 만들지 않습니다.

사용자는 필요에 따라 함께 사용할 수 있어야 합니다.

## **9. Progressive Adoption**

기존 웹 개발자가 Everlight의 모든 철학을 먼저 학습할 필요는 없습니다.

**1**

**Level 1 — Familiar UI**

JSX, CSS, Flexbox, 기본 컴포넌트

**2**

**Level 2 — Reactive Game UI**

Attribute, Observation, Binding

**3**

**Level 3 — Engine Integration**

Ability, Material, Motion, Audio

**4**

**Level 4 — Spatial UI**

Space, Anchor, World-space UI

**5**

**Level 5 — Semantic Workspace**

Projection, Selection, Editable Representation

**6**

**Level 6 — Intent-driven Creation**

Intent, Plan, AI Collaboration

Level 1만 이해해도 일반적인 게임 메뉴와 설정 화면을 만들 수 있어야 합니다.

이후 필요한 경우에만 엔진 고유의 기능을 추가합니다.

### **일반적인 UI**

```typescript
<Progress value={75} />
```

### **게임 상태 연결**

```typescript
<Progress
  value={attribute.ratio("health")}
/>
```

### **월드 공간 배치**

```typescript
<WorldSpace anchor={entity.self()}>
  <Progress
    value={attribute.ratio("health")}
  />
</WorldSpace>
```

### **엔진 고유 표현 확장**

```typescript
<WorldSpace anchor={entity.self()}>
  <Progress
    value={attribute.ratio("health")}
    material={material.holographic()}
    motion={motion.spring()}
  />
</WorldSpace>
```

기존 작성 방식을 버리지 않고 기능의 범위를 확장하는 경험을 제공해야 합니다.

# **Part IV. UI 전문 역량**

## **10. UI Capability Map**

기존 12가지 Workspace 역량과 별개로 게임 UI 자체를 제작하는 전문 역량을 정의합니다.

| 핵심 역량               | 제공 기능                        | 우선순위 |
| ------------------- | ---------------------------- | ---- |
| Layout              | Flex, Grid, Constraint, Flow | P0   |
| Typography          | 폰트, 줄바꿈, 정렬, 다국어             | P0   |
| Style               | 색상, 테마, 크기, 테두리              | P0   |
| Interaction         | 클릭, 드래그, 포커스, 이벤트            | P0   |
| Reactive Binding    | 게임 상태 및 파생 값 연결              | P0   |
| Geometry            | 기본 도형, 경로, 메시                | P0   |
| Compositing         | 레이어, 클리핑, 블렌딩                | P0   |
| Scroll & Overflow   | 스크롤 및 콘텐츠 영역                 | P0   |
| Text Input          | 입력, 선택, IME                  | P0   |
| Accessibility       | 의미적 역할, 키보드 탐색               | P0   |
| Motion              | 전환, 보간, 스프링                  | P1   |
| Responsive Layout   | 해상도 및 환경 대응                  | P1   |
| Design Token        | 테마 및 디자인 시스템                 | P1   |
| Virtualization      | 대규모 목록 및 테이블                 | P1   |
| Material            | 셰이더, 텍스처, 표면                 | P1   |
| Localization        | 동적 언어 변경 및 레이아웃              | P1   |
| World UI            | 월드 위치 추적 및 가시성               | P1   |
| Visual Effects      | 블러, 마스크, 왜곡, 발광              | P1   |
| Procedural UI       | 함수 기반 동적 표현                  | P2   |
| Spatial UI          | 공간형 배치 및 상호작용                | P2   |
| Multimodal Feedback | 사운드, 햅틱, 감각적 표현              | P2   |

P0는 모든 기능을 자체 WebGPU Renderer로 구현해야 한다는 의미가 아닙니다.

DOM Renderer가 이미 제공하는 기능은 우선 활용할 수 있습니다. 네이티브 Renderer의 지원 범위는 별도로 검증합니다.

## **11. Layout System**

Layout은 CSS와 호환되는 개념을 우선적으로 제공합니다.

```typescript
<Panel
  style={{
    display: "flex",
    flexDirection: "column",
    gap: 16,
    padding: 24
  }}
>
  <Header />
  <Content />
  <Footer />
</Panel>
```

동일한 레이아웃을 함수 합성으로 표현할 수 있습니다.

```typescript
ui.panel(
  layout.flex(
    layout.column(),
    layout.gap(16)
  ),

  style.padding(24),

  header(),
  content(),
  footer()
);
```

### **Layout의 책임**

| 책임                    | 설명                  |
| --------------------- | ------------------- |
| Measurement           | 콘텐츠의 필요한 크기 계산      |
| Constraint Resolution | 최소·최대 크기 및 제약 해결    |
| Arrangement           | 자식 요소의 위치 결정        |
| Intrinsic Size        | 텍스트 및 콘텐츠 고유 크기     |
| Responsive Policy     | 환경 변화에 따른 배치        |
| Layout Invalidation   | 변경된 범위 재계산          |
| Diagnostics           | 제약 충돌 및 Overflow 분석 |

DOM 환경에서는 브라우저의 Layout Engine을 활용할 수 있습니다.

WebGPU 환경에서는 지원되는 Layout Contract에 따라 자체 계산기 또는 검증된 외부 Layout 구현을 사용할 수 있습니다.

모든 Renderer의 픽셀 결과가 완벽하게 동일하다고 보장하기보다 지원하는 의미와 허용 오차를 명시합니다.

## **12. Style & Design System**

Style은 시각적 속성과 디자인 정책을 표현합니다.

```typescript
theme.define("game-dark",
  token.color("surface", "#111827"),
  token.color("primary", "#2563eb"),
  token.spacing("medium", 16),
  token.radius("panel", 12)
);
```

```typescript
<Panel
  style={{
    backgroundColor: token.ref("surface"),
    padding: token.ref("medium"),
    borderRadius: token.ref("panel")
  }}
/>
```

테마는 반응형 Context와 연결할 수 있어야 합니다.

다국어, 접근성 설정, 색각 보정, UI 크기 설정 등이 변경되어도 전체 런타임을 재시작하지 않습니다.

Style과 Material의 책임은 구분합니다.

| Style            | Material        |
| ---------------- | --------------- |
| 디자인 속성           | 렌더링 표면 및 셰이더    |
| 색상, 크기, 간격       | 발광, 굴절, 반사      |
| 일반적인 UI 표현       | 엔진 고유의 시각 효과    |
| DOM과 GPU 공통 부분집합 | Renderer별 지원 가능 |

## **13. Motion & Visual Effects**

기존 엔진의 Motion, Timeline, Material, Particle 역량을 UI에서도 재사용합니다.

```typescript
<Panel
  enter={motion.fadeIn(200)}
  exit={motion.fadeOut(150)}
  hover={motion.scale(1.05)}
  material={material.holographic()}
/>
```

[【ペルソナ5 ロイヤル/レビュー】ゲーマーなら必ず遊べ。JRPGの革命作品 - Hanbagu Blog](https://images.openai.com/static-rsc-4/LQwumxOHFEHYdU-D9C02QxWW871b-pbpHiLmlXcvi_EO92co16ShFBvHvJ_-CNN_WN9yd6t0AJGTPNDAi2td2SH2ns3ZvHbkczYchyxpgs6AVQb25nrzHRoMmZ-c9aPRp05SlXdDE8OYCI3Q2D5aX56boGnyO69PhQs0eyLGBhE?purpose=inline)

**Motion-driven UI**

상태 전환과 애니메이션 중심의 인터페이스

[Tom Clancy's The Division | Ubisoft (US)](https://images.openai.com/static-rsc-4/OLMmNWBW0j52iylYexIzTChPytTsyyOwoGK9ZL_46xE9GbKuhHfpu_hkIxc8bg5gVq89nEpdG9ttd1i0Tt1RnKFAt_yMuWrmv1tpIYq0w2wpVM1POc_6NmQiyklCZnABNZ-YHQ-IkDI3FMMUKGphyRwG8OvnotL5syMu97jbJaA?purpose=inline)

**World-integrated UI**

게임 월드와 결합된 표현

[Terrence Coleman - Destiny 2 : Ghost loadout concept](https://images.openai.com/static-rsc-4/HJGt3zzxJPLfuHQzNAF_HVRx9u-b-oasRBSWZs-oabPB_GtMtD77EdDDtnZlHruoKMS6UMGHOMAue3lmp0DG4p15oncjzRvuziZKQDfEuTFebeVtaKFOh2W_-gO2BaIhgR_3qqsYd5WG5Bl2SWUtrf4h4zphj_K6LZyXJbmaN-0?purpose=inline)

**2D + 3D Composition**

캐릭터, 장비, 화면 UI의 합성

[StickJam | Star Citizen Interactive Joystick Visualizer & Keybinding Customizer](https://images.openai.com/static-rsc-4/9VnIb8lxLzutwknFh0tqPjAxxypMwXPMwzNj_mjHHctI7QoYgalswnnUljIOZwV5DQRCoXwrycFC2bxXSFDAycmJHg7e7tr6sU21r9HioIKGlU5AkJwSqWXkr7MoCSqJug8LtP7Z64p73vUqtRaOAVrxorzDZ1Elpkg3_Exit4g?purpose=inline)

**Material-driven UI**

머티리얼과 셰이더 기반 표현

이러한 결과물을 만들기 위해 UI 전용 애니메이션 엔진이나 파티클 시스템을 별도로 구축할 필요는 없습니다.

기존 엔진 기능의 입력과 출력 계약을 UI에서 합성할 수 있도록 연결하는 것이 우선입니다.

## **14. Interaction & Accessibility**

입력 장치와 의미적 행동을 분리합니다.

```typescript
<Button
  action={inventory.equip()}
  input={input.any(
    input.pointer.primary(),
    input.gamepad.confirm(),
    input.keyboard.enter()
  )}
>
  Equip
</Button>
```

AI는 버튼의 화면 좌표를 클릭하는 대신 동일한 Capability를 직접 호출할 수 있습니다.

| 역량                | 설명                 |
| ----------------- | ------------------ |
| Hit Test          | 상호작용 대상 탐색         |
| Event Propagation | 입력 이벤트 전달          |
| Pointer Capture   | 드래그 및 연속 입력        |
| Focus             | 키보드 및 게임패드 포커스     |
| Navigation        | 방향 기반 탐색           |
| Semantic Role     | 버튼, 입력, 목록 등의 역할   |
| Accessible Label  | 접근 가능한 이름          |
| Disabled State    | 사용 불가능 상태          |
| Input Method      | 키보드, 터치, 게임패드, IME |
| Feedback          | 시각, 소리, 햅틱 반응      |

접근성은 DOM Renderer의 기존 역량을 활용하고, GPU Renderer에서는 별도의 접근성 트리 및 플랫폼 연동이 필요할 수 있습니다.

## **15. 기본 Component Library**

원자적 역량만 제공하는 것은 충분하지 않습니다.

React 개발자가 기본 UI 요소를 빠르게 구성할 수 있도록 검증된 컴포넌트를 기본 제공해야 합니다.

| 분류         | 기본 컴포넌트                                  |
| ---------- | ---------------------------------------- |
| Foundation | Box, Panel, Row, Column, Stack           |
| Typography | Text, Heading, Label                     |
| Input      | Button, Input, Checkbox, Radio, Select   |
| Value      | Slider, Progress, Gauge                  |
| Navigation | Tabs, Menu, Breadcrumb                   |
| Container  | Scroll, List, Grid, Tree                 |
| Overlay    | Modal, Tooltip, Popover                  |
| Data       | Table, Chart, Inspector                  |
| Game UI    | HealthBar, SkillSlot, Cooldown, ItemSlot |
| Spatial    | WorldSpace, Billboard, Viewport, Anchor  |

기본 컴포넌트는 공개된 원자적 역량의 합성으로 구현합니다.

사용자가 기본 컴포넌트를 확장하거나 일부 동작을 교체할 수 있어야 합니다.

# **Part V. Semantic Workspace — 12가지 핵심 역량**

## **16. 전체 핵심 역량**

기존 제안의 우선순위를 유지합니다.

| 핵심 역량                 | 역할                 | 우선순위 |
| --------------------- | ------------------ | ---- |
| Projection            | 동일한 의미를 다양한 형태로 투영 | P0   |
| Shared Selection      | 여러 표현에서 동일한 대상 선택  | P0   |
| Reactive Context      | 표현 간 상태 및 컨텍스트 공유  | P0   |
| Semantic Navigation   | 의미와 관계를 기반으로 탐색    | P1   |
| Semantic Zoom         | 추상화 수준의 전환         | P1   |
| Editable Projection   | 표현을 통해 원본 상태 수정    | P1   |
| Workspace Composition | 작업 환경 자체를 선언 및 합성  | P1   |
| Temporal Navigation   | 과거, 현재, 계획 상태 탐색   | P2   |
| Spatial Composition   | 2D와 3D 공간의 합성      | P2   |
| Intent Visualization  | 의도, 계획, 제약의 시각적 표현 | P2   |
| Generative Workspace  | 작업에 맞는 인터페이스 생성    | P3   |
| Collaborative Space   | 인간과 AI의 공동 작업 환경   | P3   |

## **17. Projection — P0**

Projection은 원본 상태를 목적에 적합한 표현 모델로 변환하는 역량입니다.

\\[ P : S \times C \rightarrow V \\]

- \\(S\\): 원본 상태
- \\(C\\): 관측 및 표현 맥락
- \\(V\\): 표현 모델

**Game State**

Entity · Attribute · Ability · Effect

**Projection**

Query · Filter · Derive · Aggregate · Provenance

React / DOM UI

Native GPU UI

World View

Inspector

Graph

AI / CLI

Projection은 React나 WebGPU에 종속되지 않습니다.

```typescript
const healthProjection = projection.define(
  "health-ratio",

  source(
    entity.ref("player")
  ),

  operation(
    math.divide(
      attribute.value("health"),
      attribute.value("maxHealth")
    )
  )
);
```

React에서는 Hook으로 소비합니다.

```typescript
const health = useProjection(healthProjection);
```

Everlight JSX에서는 반응형 참조를 전달합니다.

```typescript
<Progress value={projection.ref(healthProjection)} />
```

함수 DSL에서는 기존 합성 모델을 사용합니다.

```typescript
ui.progress(
  binding.projection(healthProjection)
);
```

### **핵심 계약**

```typescript
type ProjectionResult<T> = {
  value: T;
  revision: Revision;
  provenance: ProvenanceIndex;
  diagnostics: Diagnostic[];
};
```

Provenance는 표현된 값과 원본의 관계를 나타냅니다. 이후 Shared Selection과 Editable Projection에서 활용합니다.

**완료 기준:** 동일한 Projection을 React, Native UI, CLI에서 소비할 수 있고, 표현을 추가하기 위해 원본 도메인 로직을 수정하지 않아야 합니다.

## **18. Shared Selection — P0**

Shared Selection은 서로 다른 표현이 동일한 의미적 대상을 선택하는 역량입니다.

### **Shared Selection**

표현 방식이 달라도 동일한 Entity Reference를 공유합니다.

Player

Enemy A

Enemy B

React TablePlayer85%Enemy A62%Enemy B40%

Everlight Inspector

**Player**

Health

85%

선택 상태는 시각적 객체 ID가 아니라 원본의 의미적 Reference를 사용합니다.

```typescript
selection.define(
  "entity-selection",

  selection.accept(type.entityRef()),

  selection.scope(
    workspace.ref("game-ui-editor")
  )
);
```

선택 범위는 Local, Workspace, World, Subject, Session 등으로 독립적으로 구성할 수 있어야 합니다.

**완료 기준:** React 패널, Native UI, 월드 뷰포트, AI가 동일한 Selection Contract를 사용하며 서로의 선택 상태를 명시적으로 공유할 수 있어야 합니다.

## **19. Reactive Context — P0**

Context는 도메인 상태 자체가 아니라 현재 작업의 해석 환경입니다.

| Context     | 활용            |
| ----------- | ------------- |
| World       | 현재 관측 중인 월드   |
| Selection   | 현재 선택된 대상     |
| Locale      | 현재 언어         |
| Theme       | 디자인 시스템       |
| Input Mode  | 게임패드, 터치, 키보드 |
| Viewport    | 화면 크기 및 해상도   |
| Time Cursor | 관측 중인 시간      |
| Intent      | 현재 작업 목적      |

```typescript
context.define(
  "ui-design",

  context.field("world", world.ref("preview")),
  context.field("locale", "ko-KR"),
  context.field("theme", theme.ref("dark")),
  context.field("inputMode", "gamepad")
);
```

React Context와 Everlight Context를 연결할 수 있지만, 엔진의 Context 자체가 React에 의존해서는 안 됩니다.

기존 반응형 런타임 컨텍스트를 확장하는 것을 우선합니다.

**완료 기준:** 언어, 테마, 월드, 입력 환경을 변경하면 관련 표현이 반응하며, 애플리케이션 전체를 재시작할 필요가 없어야 합니다.

## **20. Semantic Navigation — P1**

파일 경로나 고정된 메뉴가 아니라 의미와 관계를 기반으로 탐색합니다.

UI 요소에서 연결된 게임 상태, 기능, 스타일, 의도를 탐색합니다.

```typescript
navigation.query(
  representation.ref("health-bar"),

  relation.outgoing("reads"),
  relation.outgoing("uses"),
  relation.outgoing("represents")
);
```

관계 정보는 기존 IR과 Capability 분석 결과로부터 가능한 한 자동 추출합니다.

**완료 기준:** UI 요소에서 원본 Attribute, 관련 Ability, Style, Motion, Intent까지 탐색할 수 있어야 합니다.

## **21. Semantic Zoom — P1**

물리적인 확대와 별개로 의미의 추상화 수준을 전환합니다.

### **Game UI Semantic Zoom**

Game

HUD

Widget

Field

**Combat HUD**

**Inventory**

**Shop**

**Settings**

게임 전체의 인터페이스 구조

Semantic Zoom은 여러 Projection을 선택하는 정책으로 구현할 수 있습니다.

독립적인 거대 런타임을 만들 필요는 없습니다.

**완료 기준:** 전체 UI 구조에서 개별 위젯과 속성까지 탐색할 수 있으며, 추상화 수준이 변경되어도 원본 참조와 선택 상태가 유지되어야 합니다.

## **22. Editable Projection — P1**

표현을 통해 원본 상태나 선언을 수정하는 역량입니다.

Visual Canvas

Inspector

AI / JSON

**Edit Contract**

Target · Operation · Revision · Authority

**Validation & Commit**

**Source IR / State**

원본 변경 후 관련 표현 재투영

```typescript
projection.editable(
  projection.ref("ui-layout"),

  edit.field(
    "width",

    edit.invoke(
      capability.ref("ui.setWidth")
    )
  )
);
```

### **중요한 설계 결정: 소스 코드와 IR의 관계**

JSX와 함수 DSL을 지원하면서 시각적 편집을 제공하려면 무엇을 원본으로 관리할지 명확해야 합니다.

| 편집 모드        | 원본                  |
| ------------ | ------------------- |
| Code-first   | TypeScript / JSX    |
| IR-first     | 구조화된 Everlight IR   |
| Visual-first | 에디터가 관리하는 선언 데이터    |
| Generated    | AI 또는 외부 도구가 생성한 IR |

임의의 JSX 프로그램을 수정 가능한 IR로 변환하고 다시 원래 소스 코드와 동일하게 복원하는 것은 일반적으로 보장할 수 없습니다.

따라서 다음 원칙을 적용합니다.

Code-first에서는 Source Mapping과 제한된 구조적 코드 편집을 제공합니다. IR-first에서는 완전한 구조화 편집을 우선합니다. 시각적으로 편집 가능한 선언 범위를 명시하며, 분석 불가능한 코드는 읽기 전용 또는 사용자 정의 컴포넌트로 취급합니다.

**완료 기준:** 캔버스에서 수정한 레이아웃이나 스타일이 지정된 원본에 안전하게 반영되고, 원본과 표현 사이의 불일치가 발생하지 않아야 합니다.

## **23. Workspace Composition — P1**

작업 환경 자체를 선언하고 합성합니다.

```typescript
<Workspace context={uiDesignContext}>
  <Viewport world="preview" />
  <Hierarchy source={uiTree} />
  <Inspector source={selection.primary()} />
  <BindingGraph />
  <MotionTimeline />
  <AgentPanel />
</Workspace>
```

함수 DSL에서도 동일한 작업 환경을 선언할 수 있습니다.

```typescript
workspace.define(
  "ui-design",

  context.ref(uiDesignContext),

  workspace.compose(
    viewport.world("preview"),
    hierarchy.ui(),
    inspector.selection(),
    graph.bindings(),
    timeline.motion(),
    agent.interface()
  )
);
```

Workspace는 React 패널과 Everlight Native Panel을 함께 포함할 수 있어야 합니다.

| 연결 유형      | 역할            |
| ---------- | ------------- |
| Data       | 데이터 전달        |
| Selection  | 선택 공유         |
| Context    | 작업 맥락 공유      |
| Navigation | 탐색 연결         |
| Time       | 시간 위치 동기화     |
| Action     | Capability 연결 |
| Intent     | 목표 및 계획 연결    |

**완료 기준:** 기존 패널을 재사용하여 새로운 작업 환경을 구성하고, 저장하고, 복원할 수 있어야 합니다.

## **24. Temporal Navigation — P2**

현재 상태뿐 아니라 과거 상태와 계획된 상태를 탐색합니다.

### **UI State Replay**

Health

## **35%**

가상의 게임 상태 이력을 이용한 UI 재현 데모입니다.

```typescript
context.set(
  "timeCursor",
  time.recorded(1200)
);
```

시간 탐색은 실제 게임 월드의 시간을 변경하는 것과 구분합니다.

지원하는 Snapshot 및 History 데이터가 존재하는 범위에서만 과거 상태를 복원합니다.

**완료 기준:** 특정 전투 상태나 UI 애니메이션을 반복적으로 재현할 수 있으며, 현재 실행 중인 월드에 불필요한 영향을 주지 않아야 합니다.

## **25. Spatial Composition — P2**

2D 화면, 캔버스, 3D 월드, 로컬 공간을 합성합니다.

[The best space games on PC: A universe of games for everyone | PC Gamer](https://images.openai.com/static-rsc-4/gt8AmeXviZuepbEev-yVXcATEGSDGtANX9btJhfMlacQxCMPiEYC1c3Io9DSi-De69PcAUNHtfR8AW1d1VcZECxa_HTaQRWWhw1bZm4Oy8PK4PJUf_KqN72TZpq4jG_YDakwdlUzM0vAKVkkXZMFsDzoq5860SjtLIAfh9_Wwl0?purpose=inline)

**Screen Space**

[\[RELEASED\] World Space Canvas UI - Community Showcases - Unity Discussions](https://images.openai.com/static-rsc-4/hlViXJbdV8vcwllsMHW542yAvgNcZcB4nK1wzl9kO7JsXusEG8YhqMjyAuflXcdIv94kuI064CPmJTCKRrFjkgk_11ISrp-UFFsbTo9HWA7zd9C4XYw5FEZXVcGOE1xAX77B-yl9eWeO6pXAN_2k9KDxfidYr7BPr6n4e4iBbnE?purpose=inline)

**World Space**

[Dead Space: The UI art that disappears in the game world | by Lorenzo Ardeni | Medium](https://images.openai.com/static-rsc-4/qJnxcvg4dn8M5YTHCUKQIxrfnutoTuOmUiRyYJT9Gj-UJZe4fHdjFLttIAMRJ1c_LC0NJ4Ikd-GFKLhYDPKM6HJxL2HUzyzaMBopIJNN8x68OjXzm4oOWr8tJ-8fu70buyUJhnn-06dGM8rNbamF228Qa-Oz1anKl4_VQeceLR0?purpose=inline)

**Local Space**

[ByteDance傘下のPICOが2026年発売予定の「Project Swan」ヘッドセットに関する詳細を発表、4000ppiの超高精細マイクロOLEDディスプレイを搭載し新たなXR向けOS「PICO OS 6」も併せて公開 (2026年3月3日掲載) - ライブドアニュース](https://images.openai.com/static-rsc-4/j0_xTfF9KqdS3K_bcmP3_yA_0a0zTCpTOYGDheOhkY7MK3GZGo2BQdwJO4pStynwW-BLfRnuve9EBgQO9lFCMLnS2R8lhq91yzu_EXp3uIOdqMNwH7xchpjMJZSHHxN8XIIQm9Zjd_cWR3UIsbroV10aypkv30FU_QHlKU10cbk?purpose=inline)

**Spatial Workspace**

```typescript
<WorldSpace
  anchor={entity.ref("enemy")}
  offset={[0, 2, 0]}
  billboard
>
  <HealthBar
    value={attribute.ratio("health")}
  />
</WorldSpace>
```

### **공간 계약**

| 개념         | 책임           |
| ---------- | ------------ |
| Space      | 좌표계 및 단위     |
| Transform  | 위치, 회전, 크기   |
| Anchor     | 대상 기준 배치     |
| Projection | 공간 간 좌표 변환   |
| Visibility | 거리, 가림, 가시성  |
| Hit Test   | 공간적 상호작용     |
| Layout     | 공간 내 배치 및 제약 |

기존 Transform, Camera, Geometry, Input, Render Graph를 활용합니다.

React 기반 DOM Overlay도 지원할 수 있지만, 실제 깊이 테스트와 월드 내 가림, 머티리얼 효과가 필요한 경우 GPU Renderer가 적합합니다.

**완료 기준:** 지원되는 동일한 UI 선언을 화면과 월드에 배치할 수 있으며, Renderer별 차이가 명확하게 정의되어야 합니다.

## **26. Intent Visualization — P2**

UI의 설계 목적과 AI의 작업 의도를 관측하고 편집합니다.

```typescript
intent.define(
  "improve-combat-hud",

  goal.achieve(
    ui.communicates("critical-health")
  ),

  constraints(
    ui.avoidObstruction("crosshair"),
    accessibility.respectPreferences()
  ),

  preferences(
    ui.minimizeVisualNoise()
  )
);
```

위와 같은 목표에는 정량적으로 검증 가능한 부분과 인간의 판단이 필요한 부분이 함께 존재합니다.

AI가 제출한 변경 계획은 다음과 같이 표현할 수 있습니다.

**HUD Design Agent**

목표: 전투 상황의 가독성 개선

제안

Before

Proposed

변경 제안: 중요도가 낮은 정보를 하단에 통합하고 중앙 시야를 확보합니다.

실제 적용 결과가 아닌 AI 변경 계획의 표현 예시입니다.

**완료 기준:** AI가 선언한 목표, 제약, 예상 변경, 실제 적용 결과를 구분하고 인간이 이를 수정할 수 있어야 합니다.

## **27. Generative Workspace — P3**

작업 목적에 맞는 인터페이스와 도구를 동적으로 구성합니다.

```typescript
workspace.generate(
  intent.ref("design-combat-hud"),

  constraints(
    workspace.maximumPanels(8),
    workspace.preserveUserLayout()
  )
);
```

### **Generative UI Workspace**

HUD 제작인벤토리공간형 UI

Game Preview

UI Hierarchy

Binding Graph

Motion Timeline

작업 의도에 따른 환경 구성의 규칙 기반 예시입니다.

AI뿐 아니라 템플릿과 규칙 기반 Planner도 동일한 Workspace Definition을 생성할 수 있어야 합니다.

**완료 기준:** 작업 환경을 생성하고 검증하며, 인간이 수정한 작업 환경을 다시 재사용할 수 있어야 합니다.

## **28. Collaborative Space — P3**

인간과 AI가 동일한 의미적 작업 환경에서 공동으로 창작합니다.

| 주체        | 작업 방식                    |
| --------- | ------------------------ |
| React 개발자 | JSX 및 CSS 작성             |
| 게임 개발자    | 엔진 Capability 및 게임 상태 연결 |
| UI 디자이너   | 캔버스 및 스타일 편집             |
| 기획자       | 목표 및 UI 상태 정의            |
| AI 에이전트   | 구조화된 선언 생성 및 검증          |

모든 주체가 동일한 표현을 사용할 필요는 없습니다.

동일한 원본과 의미적 계약을 공유하는 것이 중요합니다.

```typescript
collaboration.propose(
  change.define(
    change.target(
      representation.ref("combat-hud")
    ),

    change.baseRevision(42),

    change.operation(
      ui.updateLayout(...)
    )
  )
);
```

개인 선택과 공동 선택, 임시 Preview와 실제 Commit, AI 제안과 인간 승인을 구분합니다.

**완료 기준:** 서로 다른 작성 방식으로 작업하더라도 변경 이력과 원본 참조를 유지하며 동시 변경 충돌을 검증할 수 있어야 합니다.

# **Part VI. Renderer Architecture**

## **29. 다중 Renderer 전략**

Everlight는 React를 제거하는 방향보다 특정 Renderer에 종속되지 않는 방향을 추구합니다.

**Semantic Representation IR**

Layout · Style · Content · Interaction · Space

**DOM Renderer**

웹 생태계 및 브라우저 활용

HTML / CSS

React Integration

Text Input / IME

Accessibility

Form Controls

**GPU Renderer**

게임 엔진 고유의 표현

World-space UI

Material / Shader

Particle

Depth / Occlusion

Render Graph

**Hybrid Game Interface**

필요한 표현 수단을 함께 사용

## **30. Renderer별 권장 활용**

| UI 유형        | 권장 Renderer    |
| ------------ | -------------- |
| 로그인 및 계정 관리  | DOM            |
| 설정 및 텍스트 입력  | DOM            |
| 일반적인 상점      | DOM 또는 GPU     |
| 인벤토리         | DOM 또는 GPU     |
| 전투 HUD       | GPU 또는 Hybrid  |
| 월드 체력바       | GPU            |
| 3D 캐릭터 선택    | Hybrid         |
| 홀로그래픽 인터페이스  | GPU            |
| 공간형 에디터      | Hybrid         |
| 데이터 분석 패널    | DOM            |
| AI 구조화 인터페이스 | Headless / DOM |

Hybrid 환경에서는 입력 우선순위, 포커스 이동, 화면 레이어, 좌표 변환, 렌더링 순서를 명확하게 조정해야 합니다.

DOM 요소와 GPU 요소를 임의의 깊이 순서로 자유롭게 섞을 수 있다고 가정해서는 안 됩니다. DOM Overlay와 GPU Render Target의 합성 가능 범위는 별도 계약으로 정의합니다.

## **31. Renderer Capability Discovery**

각 Renderer가 지원하는 기능을 조회할 수 있도록 합니다.

```typescript
renderer.describe("webgpu",
  renderer.supports(
    "layout.flex",
    "space.world",
    "material.shader",
    "compositing.mask"
  )
);
```

```typescript
renderer.describe("dom",
  renderer.supports(
    "layout.flex",
    "layout.grid",
    "input.ime",
    "accessibility.native"
  )
);
```

이를 통해 AI와 에디터는 특정 표현이 현재 Renderer에서 실행 가능한지 사전에 확인할 수 있습니다.

Fallback 정책은 명시적으로 선택합니다.

| 정책                | 동작                 |
| ----------------- | ------------------ |
| Strict            | 지원하지 않는 기능은 오류     |
| Compatible        | 의미를 유지하는 대체 표현     |
| Optional          | 선택적인 효과 생략         |
| Renderer Specific | 지정된 Renderer에서만 실행 |

# **Part VII. 게임 UI 제작 환경**

## **32. 통합 Game UI Workspace**

Everlight Game UI Studio — 목표 환경기존 웹 개발 도구의 친숙함과 게임 엔진의 상태·공간·시간 편집 기능을 결합한 개념도입니다.

게임 UI 제작 환경은 다음과 같은 독립적인 표현으로 구성할 수 있습니다.

| 패널                | 책임                  |
| ----------------- | ------------------- |
| Code Editor       | JSX, CSS, 함수 DSL 작성 |
| Canvas            | 시각적 레이아웃 편집         |
| Game Viewport     | 실제 월드 내 UI 확인       |
| Hierarchy         | 컴포넌트 및 선언 구조        |
| Inspector         | 스타일, 속성, 공간 편집      |
| Binding Graph     | 게임 상태와 UI의 관계       |
| Motion Timeline   | 상태 전환 및 애니메이션       |
| State Simulator   | 게임 상태 재현            |
| Device Preview    | 화면 및 입력 환경 변경       |
| Semantic Explorer | 의미 및 기능 탐색          |
| Agent Panel       | AI의 의도와 변경 계획       |
| Diagnostics       | 오류, 제약, 호환성 분석      |

각 패널은 기존 12가지 역량을 합성한 Representation으로 구현합니다.

## **33. Multi-world UI Preview**

기존 멀티 월드 개념을 UI 제작에 활용합니다.

동일한 UI를 서로 다른 게임 상태, 해상도, 언어, 입력 환경에서 동시에 검증할 수 있습니다.

### **Multi-context UI Preview**

Health

**65%**

언어

한국어EN

입력

패드터치

Desktop

체력

65

[A] 회복

Mobile

체력

65

[A] 회복

Ultrawide

체력

65

[A] 회복

동일한 UI 의미를 여러 Context에서 검증하는 개념 데모입니다.

이러한 환경에서는 UI를 수정한 후 직접 게임을 여러 번 플레이하며 모든 상태를 재현할 필요가 줄어듭니다.

다만 실제 게임 상태를 변경하는 Preview Capability는 운영 월드와 격리된 테스트 월드에서 실행되어야 합니다.

## **34. Hot Reload 및 Progressive Editing**

UI 제작의 반복 속도는 매우 중요합니다.

다음과 같은 변경이 전체 월드 재시작 없이 적용될 수 있어야 합니다.

| 변경       | 목표 동작              |
| -------- | ------------------ |
| 색상       | Style 부분 갱신        |
| 크기       | 관련 Layout 재계산      |
| 텍스트      | Typography 재평가     |
| Binding  | 관련 Observation 재연결 |
| Motion   | 변경된 애니메이션 정의 갱신    |
| UI 구조    | 변경된 인스턴스만 교체       |
| Context  | 관련 표현 재평가          |
| Renderer | 지원 범위 내 재구성        |

상태 보존은 안정적인 Identity와 변경 호환성에 기반합니다.

타입이나 컴포넌트의 실행 의미가 변경되어 상태 보존이 불가능하다면 해당 인스턴스를 안전하게 재생성해야 합니다.

# **Part VIII. IR 및 공통 기술 계약**

## **35. IR 구조**

새로운 UI 전용 언어를 별도로 만드는 것이 아니라 기존 IR 기반을 확장합니다.

**Definition IR**

컴포넌트와 타입

**Operation IR**

함수 및 표현식

**Semantic IR**

의미와 관계

**Representation IR**

UI 및 표현 구조

**Intent IR**

목표와 제약

**Workspace IR**

작업 환경과 연결

**Shared IR Foundation**

Identity · Type · Reference · Expression · Effect

위 구분은 별도의 파일 형식과 컴파일러를 각각 만들어야 한다는 의미가 아닙니다.

기존 IR 내에서 책임을 구분하기 위한 논리적 분류입니다.

## **36. Representation Contract**

```typescript
type RepresentationDefinition = {
  id: RepresentationDefinitionId;

  source?: SourceRef;
  projection?: ProjectionRef;

  semantic?: SemanticMetadata;

  layout?: LayoutIR;
  style?: StyleIR;
  motion?: MotionIR;

  space?: SpaceRef;

  interactions?: InteractionIR[];

  children?: RepresentationRef[];

  rendererRequirements?: CapabilitySelector[];
};
```

실제 구현에서는 기존 엔진의 Definition 구조와 합성 방식을 재사용합니다.

모든 표현이 Layout, Style, Motion을 가져야 하는 것은 아닙니다.

## **37. Authoring Source Mapping**

```typescript
type AuthoringSource = {
  kind:
    | "typescript"
    | "tsx"
    | "css"
    | "json"
    | "visual";

  document: DocumentRef;

  range?: SourceRange;

  revision: Revision;
};
```

IR 노드와 원본 작성 위치의 관계를 관리하면 다음 기능을 제공할 수 있습니다.

| 기능                 | 활용             |
| ------------------ | -------------- |
| Go to Definition   | UI에서 코드 위치 탐색  |
| Error Diagnostics  | 오류가 발생한 원본 표시  |
| Visual Selection   | 코드와 캔버스 선택 동기화 |
| Structured Editing | 지원되는 선언의 부분 변경 |
| AI Editing         | 정확한 변경 대상 조회   |
| Hot Reload         | 변경 범위 추적       |

이것은 JSX 작성 경험과 시각적 편집 환경을 연결하는 중요한 기반입니다.

## **38. 상태 소유권**

| 상태          | 소유 시스템                  |
| ----------- | ----------------------- |
| 게임 상태       | World / ECS             |
| 게임 규칙       | Gameplay                |
| 원본 선언       | Project / Definition    |
| 투영 결과       | Projection              |
| UI 로컬 상태    | Representation Instance |
| 공유 선택       | Selection Scope         |
| 작업 맥락       | Context Scope           |
| 작업 환경 배치    | Workspace               |
| 임시 편집       | Edit Session            |
| 의도 및 제약     | Intent                  |
| 실행 결과       | Runtime                 |
| React 로컬 상태 | React Runtime           |

React 로컬 상태를 모두 Everlight Context로 옮길 필요는 없습니다.

공유해야 하는 의미적 상태만 명시적인 Bridge를 통해 연결합니다.

## **39. 기존 엔진 역량 재사용**

| 기존 역량                | 활용 영역                      |
| -------------------- | -------------------------- |
| ECS                  | UI의 원본 게임 상태               |
| GAS                  | Attribute, Ability, Effect |
| Function Composition | UI 및 Workspace 합성          |
| Lazy Collection      | Projection                 |
| Reactive Context     | UI 반응형 상태                  |
| Multi-world          | UI Preview 및 테스트           |
| Multi-rate Execution | 표현별 갱신 주기                  |
| Transform            | 공간형 UI                     |
| Material / Shader    | 고급 UI 표현                   |
| Render Graph         | UI 렌더링 및 합성                |
| Capability Discovery | AI 및 도구 탐색                 |
| Progressive JSON     | 구조화 편집                     |
| Observability        | UI 성능 및 변경 분석              |
| Intent System        | 설계 목표 및 AI 협업              |

기존 역량으로 표현 가능한 기능은 UI 전용으로 중복 구현하지 않는 것이 원칙입니다.

# **Part IX. 개발 도구 및 AI Native 경험**

## **40. Developer Experience**

기존 웹 개발자와 AI가 쉽게 진입하려면 API 자체뿐 아니라 개발 도구가 성숙해야 합니다.

| 개발 도구                   | 우선순위 |
| ----------------------- | ---- |
| TypeScript IntelliSense | P0   |
| JSX Type Checking       | P0   |
| CSS Property Completion | P0   |
| Component Documentation | P0   |
| Error Diagnostics       | P0   |
| Hot Reload              | P0   |
| Capability Discovery    | P0   |
| Source Mapping          | P0   |
| Layout Inspector        | P1   |
| Binding Inspector       | P1   |
| Style Inspector         | P1   |
| Performance Profiler    | P1   |
| Visual Editing          | P1   |
| State Simulator         | P1   |
| AI Workspace Generation | P3   |

API를 제공하는 것만으로는 충분하지 않습니다.

지원하는 속성, 입력 타입, 실행 환경, 효과, 사용 예시를 IDE와 CLI, MCP에서 조회할 수 있어야 합니다.

## **41. AI의 기존 지식 활용**

AI에게 새로운 UI 제작 방식을 전부 학습시키는 것보다 HTML, CSS, JSX, React에 대한 기존 지식을 활용하는 것이 유리할 가능성이 높습니다.

**독자 DSL만 제공**

AI가 추가로 파악해야 하는 것

문법

레이아웃 규칙

컴포넌트 작성법

상태 관리

스타일 작성법

엔진 기능

**친숙한 작성 방식 제공**

AI가 집중적으로 파악해야 하는 것

엔진 고유 Capability

게임 상태 연결

공간형 표현

의도 및 실행 계약

이를 위해 기존 Skill 및 API Discovery 시스템은 다음 내용을 제공해야 합니다.

| 지식 영역           | 제공 내용           |
| --------------- | --------------- |
| Getting Started | React 개발자의 첫 UI |
| JSX             | 지원 문법과 컴포넌트     |
| CSS             | 지원 속성과 호환 범위    |
| Binding         | 게임 상태 연결        |
| Spatial         | 월드 UI 제작        |
| Motion          | 엔진 애니메이션 활용     |
| Material        | 고급 표현 제작        |
| Workspace       | 작업 환경 구성        |
| Intent          | AI의 목표 및 변경 계획  |
| Diagnostics     | 오류 분석 및 수정      |

스킬을 모든 패키지별로 무분별하게 분리하기보다 기본 사용법에서 필요한 전문 영역으로 단계적으로 탐색할 수 있도록 구성합니다.

# **Part X. 구현 우선순위 및 로드맵**

## **42. 통합 개발 로드맵**

이번 개정안에서는 기존 Workspace 로드맵에 Authoring과 UI 전문 역량을 추가합니다.

**P0**

### **Familiar & Semantic Foundation**

기존 웹 개발자가 쉽게 진입하고 동일한 게임 상태를 다양한 표현에서 소비한다.

React Bridge

JSX Runtime

CSS-compatible Style

기본 UI 컴포넌트

Projection

Shared Selection

Reactive Context

Developer Tooling

**P1**

### **Native UI & Programmable Workspace**

게임 UI를 시각적으로 제작하고 엔진 고유의 표현을 활용한다.

Native GPU UI

Motion / Material

Editable Projection

Semantic Navigation

Semantic Zoom

Workspace Composition

Visual Editor

**P2**

### **Spatial & Temporal Interface**

공간, 시간, 의도를 독립적인 표현 차원으로 활용한다.

Spatial Composition

Temporal Navigation

Intent Visualization

Advanced Effects

Multi-world UI Preview

**P3**

### **Generative & Collaborative Environment**

AI가 작업 환경을 구성하고 인간과 공동 창작한다.

Generative Workspace

Collaborative Space

AI Workspace Planner

Semantic Change Proposal

## **43. P0 상세 구현 범위**

P0에서는 거대한 자체 UI 프레임워크를 완성하는 것보다 기존 React 사용자가 자연스럽게 Everlight의 의미 모델에 진입할 수 있도록 만드는 것이 중요합니다.

| 구현 항목                | 완료 기준                    |
| -------------------- | ------------------------ |
| React Bridge         | 기존 React에서 엔진 상태 및 기능 사용 |
| JSX Runtime          | React 없이 선언형 UI 작성       |
| CSS Style Contract   | 익숙한 속성 및 레이아웃            |
| DOM Renderer         | 기본적인 UI 실행               |
| Basic Components     | 메뉴, 버튼, 입력, 목록 제작        |
| Projection           | 공통 게임 상태 투영              |
| Shared Selection     | 표현 간 동일 대상 선택            |
| Reactive Context     | 상태 및 맥락 변경 반영            |
| IR Serialization     | 지원 선언 저장 및 복원            |
| Type Checking        | 잘못된 작성 방식 사전 검출          |
| Hot Reload           | 빠른 반복 제작                 |
| Capability Discovery | 인간과 AI의 기능 탐색            |

P0가 완료되면 기존 React 개발자가 복잡한 Intent나 Workspace 개념을 몰라도 일반적인 게임 UI를 제작할 수 있어야 합니다.

## **44. 첫 번째 마일스톤 — One Thing**

이번 개정안에서 첫 번째 수직 구현은 다음과 같이 변경하는 것을 제안합니다.

**하나의 게임 UI를 기존 React 방식, Everlight JSX 방식, 함수 합성 방식으로 제작하고 동일한 게임 상태와 연결한다.**

**World / ECS**

Player Health · Mana · Inventory

**Common Observation & Projection**

React Bridge

Everlight JSX

Function DSL

**Game HUD**

동일한 의미 · 익숙한 작성 방식 · 독립적인 표현

이 마일스톤을 통해 기존 사용자 경험을 유지하면서 새로운 아키텍처가 실제로 작동하는지 검증할 수 있습니다.

### **성공 체크리스트**

### **Foundation Acceptance Criteria**

0/10

React에서 기존 게임 상태를 구독할 수 있다.

Everlight JSX로 동일한 HUD를 작성할 수 있다.

함수 DSL로 동일한 선언을 구성할 수 있다.

지원되는 JSX와 함수 DSL이 동등한 IR을 생성한다.

CSS 기반 레이아웃 지식을 그대로 활용할 수 있다.

게임 상태 변경이 모든 표현에 반영된다.

표현 간 동일한 대상 선택이 가능하다.

새로운 UI를 추가하기 위해 ECS를 수정하지 않는다.

AI가 UI 및 게임 상태 연결 계약을 조회할 수 있다.

React를 제거하지 않고 점진적으로 도입할 수 있다.

&#x20;체크리스트 복사

# **Part XI. 평가 및 벤치마킹**

## **45. 사용성 벤치마크**

기존 React + Everlight 환경을 Baseline으로 설정합니다.

| ID   | 제작 과제       | 검증 대상                    |
| ---- | ----------- | ------------------------ |
| UX01 | 로그인 화면      | 입력, IME, 폼               |
| UX02 | 설정 화면       | 기본 위젯, 레이아웃              |
| UX03 | 인벤토리        | Grid, Drag & Drop        |
| UX04 | 상점          | 목록, 스크롤, 상태 연결           |
| UX05 | 전투 HUD      | 반응형 게임 상태                |
| UX06 | 스킬 슬롯       | 입력, 쿨다운, Motion          |
| UX07 | 캐릭터 선택      | 2D와 3D 합성                |
| UX08 | 월드 체력바      | Space, Anchor            |
| UX09 | 홀로그램 UI     | Material, Shader         |
| UX10 | 다국어 UI      | Typography, Localization |
| UX11 | 상태별 UI 테스트  | Multi-world, Context     |
| UX12 | AI 기반 UI 수정 | IR, Discovery, Editing   |

## **46. 평가 지표**

| 지표                   | 측정 방법               |
| -------------------- | ------------------- |
| Time to First UI     | 첫 UI 실행까지 걸린 시간     |
| Task Completion Time | 동일 요구사항 구현 시간       |
| Learning Time        | 새로운 개념 학습 시간        |
| First-pass Success   | 첫 실행 성공률            |
| Code Complexity      | 코드량, 중첩, 의존성        |
| Integration Cost     | 게임 상태 연결에 필요한 작업    |
| Iteration Time       | 수정 후 결과 확인까지의 시간    |
| Knowledge Transfer   | 기존 웹 지식으로 해결한 요구 비율 |
| Visual Quality       | 요구된 시각적 품질 충족       |
| AI Token Cost        | 동일 과제 해결 토큰         |
| AI Retry Count       | 실패 후 수정 횟수          |
| Runtime Performance  | CPU, GPU, 메모리 비용    |

인간 개발자 실험과 AI 실험은 구분합니다.

인간 실험에서는 React 경험 수준을 통제하고, AI 실험에서는 동일한 모델과 도구 예산을 사용해야 합니다.

## **47. 예상 경쟁력 비교**

다음은 측정 결과가 아니라 아키텍처가 충분히 성숙했을 때의 목표 비교입니다.

UI 제작 환경의 목표 역량 비교 — 5점 척도

React + Everlight

독자 DSL 중심

개정 아키텍처

기존 웹 개발자 진입성

5/5

2/5

5/5

일반 화면 UI 제작

5/5

3/5

5/5

게임 상태 통합

3/5

5/5

5/5

월드 및 공간형 UI

2/5

5/5

5/5

고급 엔진 VFX 활용

3/5

5/5

5/5

시각적 편집 환경

2/5

4/5

5/5

AI의 기존 지식 활용

5/5

2/5

5/5

구조화된 AI 편집

3/5

5/5

5/5

기존 라이브러리 활용

5/5

1/5

4/5

초기 구현 및 유지 비용 효율

5/5

2/5

2/5

설계 가설을 나타내는 정성 평가입니다. 실제 생산성과 성능은 벤치마크를 통해 검증해야 합니다.

개정 아키텍처의 가장 큰 비용은 초기 개발 및 유지보수 복잡성입니다.

다중 작성 방식과 다중 Renderer를 지원하면서 의미적 일관성을 유지해야 하기 때문입니다.

## **48. 초기 성공 목표**

| 항목               | 잠정 목표               |
| ---------------- | ------------------- |
| 일반 UI 제작 시간      | 기존 React 환경과 동등한 수준 |
| 게임 상태 통합 시간      | 기존 대비 30% 이상 감소     |
| 월드 UI 제작 시간      | 기존 대비 40% 이상 감소     |
| 기존 CSS 지식 활용     | 지원 범위 내 높은 재사용성     |
| 지원 선언의 IR 의미 보존  | 100%                |
| 기본 UI 첫 실행 성공률   | 90% 이상              |
| 선택 및 Context 전파  | 로컬 단순 사례 p95 5ms 이내 |
| UI 미사용 시 엔진 오버헤드 | 유의미한 저하 없음          |
| 구독 및 자원 누수       | 검증 범위 내 0건          |

위 수치는 개발 목표를 설정하기 위한 잠정적인 기준이며 현재 엔진의 실측 성능이나 달성 가능성을 보장하는 수치가 아닙니다.

# **Part XII. 위험 요소 및 비목표**

## **49. 주요 위험 요소**

| 위험                        | 대응                        |
| ------------------------- | ------------------------- |
| React와 유사하지만 다르게 동작하는 API | 호환성 계약 및 명확한 문서           |
| CSS 전체 재구현                | 지원 부분집합 정의                |
| 다중 문법 유지보수 증가             | 공통 IR 및 공통 테스트            |
| JSX와 IR 왕복 변환 손실          | Source Mapping 및 편집 범위 제한 |
| GPU 텍스트 및 IME 복잡성         | DOM 활용 및 점진적 네이티브 지원      |
| DOM과 GPU의 합성 문제           | 명시적인 레이어 및 입력 정책          |
| 새로운 DSL 학습 비용             | JSX 및 CSS 우선 지원           |
| 과도한 원자 함수 증가              | 기존 합성 연산 재사용              |
| AI의 잘못된 API 사용            | Capability Discovery 및 검증 |
| 기본 UI보다 고급 기능 우선 개발       | P0 사용성 기준 확립              |
| UI가 엔진 코어를 오염             | 독립적인 Adapter 및 표현 시스템     |
| 작업 환경의 과도한 복잡성            | Progressive Complexity    |
| 시각적 편집과 코드의 충돌            | 원본 소유권 및 Revision 관리      |

## **50. 명시적인 비목표**

이번 아키텍처는 다음을 목표로 하지 않습니다.

- React를 완전히 제거하는 것.
- React Runtime과 Hooks를 자체적으로 재구현하는 것.
- HTML과 CSS 표준 전체를 WebGPU에서 구현하는 것.
- 모든 React 라이브러리를 네이티브 UI에서 실행하는 것.
- 모든 작성 방식을 완벽하게 상호 변환하는 것.
- 모든 UI를 구조화된 IR로 표현하도록 강제하는 것.
- 모든 UI를 3D 공간으로 변환하는 것.
- 모든 사용자에게 Intent 및 Projection 학습을 요구하는 것.
- 기존 엔진 기능을 UI 전용으로 중복 구현하는 것.

# **Part XIII. 최종적인 사용자 경험**

## **51. 기존 방식과 새로운 방식의 차이**

**기존 React + Everlight**

React 컴포넌트 작성

CSS 스타일 작성

게임 상태 Adapter 연결

엔진 이벤트 연결

별도 월드 UI 구현

별도 편집 및 테스트 도구

**개정 Everlight**

익숙한 JSX / CSS 작성

공통 의미 및 상태 연결

필요한 엔진 기능 합성

화면 또는 월드 표현 선택

실제 게임 상태에서 검증

코드·캔버스·AI 공동 편집

일반적인 UI를 제작할 때는 기존 방식의 친숙함을 유지합니다.

게임 엔진 고유의 기능이 필요해지는 순간부터 새로운 아키텍처의 장점이 나타나도록 설계합니다.

## **52. 최종적으로 가능해지는 제작 환경**

[编辑器基础 · Cocos Creator](https://images.openai.com/static-rsc-4/8NwE3UNweBxnV_w-i8XEjskbo7mqATmirbtAbXzaUNljP97s0wMAQxa-C_E8pVo3-YQ-LKzy6a8faucsE5kUIQnEOdN7o0OyUKgpX_Gvk0qoy-gxmSyKXQIoW9xlGv7JSwmCZlojqnIhk-esHkvGv4h885l4ooTSAvLtxgPIX1o?purpose=inline)

[ByteDance傘下のPICOが2026年発売予定の「Project Swan」ヘッドセットに関する詳細を発表、4000ppiの超高精細マイクロOLEDディスプレイを搭載し新たなXR向けOS「PICO OS 6」も併せて公開 (2026年3月3日掲載) - ライブドアニュース](https://images.openai.com/static-rsc-4/j0_xTfF9KqdS3K_bcmP3_yA_0a0zTCpTOYGDheOhkY7MK3GZGo2BQdwJO4pStynwW-BLfRnuve9EBgQO9lFCMLnS2R8lhq91yzu_EXp3uIOdqMNwH7xchpjMJZSHHxN8XIIQm9Zjd_cWR3UIsbroV10aypkv30FU_QHlKU10cbk?purpose=inline)

[AAA HUD Design Best Practices: From Health Bars to Quest Logs — iABDI.COM](https://images.openai.com/static-rsc-4/fkGnjgu1ebZvYKqXyHglyoFQU8xL3qoo4-mw4pr88qcOeiiksF46RniZJwcfv8gWjb4ngNxTXniUQG1sdWNelrOaq1nXXxBx_2_PW0msBScbDzAlC_nGDeYkCco6UJpD9eNKIvKgDJyBm0uGWUOItunzEUMX8T7uOAOEaA094Zc?purpose=inline)

16

Everlight는 다음 사용자들을 동일한 기반 위에 수용할 수 있습니다.

| 사용자          | 제공하는 경험                     |
| ------------ | --------------------------- |
| React 개발자    | 기존 JSX와 컴포넌트 지식 활용          |
| HTML/CSS 개발자 | 익숙한 스타일과 레이아웃               |
| 게임 개발자       | 엔진 상태 및 Capability 직접 연결    |
| UI 디자이너      | 시각적 캔버스 편집                  |
| 테크니컬 아티스트    | Material, Shader, Motion 합성 |
| 기획자          | 게임 상태 및 UI 동작 검증            |
| AI 에이전트      | 의미와 의도 기반 생성 및 편집           |

각 사용자가 다른 방식으로 작성하고 표현하더라도 지원되는 공통 계약을 통해 동일한 시스템과 상호작용합니다.

## **53. 최종 아키텍처 요약**

# **Everlight**

Semantic & Spatial Creative Environment

Familiar Authoring

React

JSX

HTML / CSS

Function DSL

Visual Editor

AI

**Common Semantic IR**

Semantic Workspace

Projection

Selection

Context

Navigation

Zoom

Editing

Composition

Time

Space

Intent

Generation

Collaboration

Engine Capabilities

Layout

Style

Typography

Motion

Material

Geometry

Input

Rendering

Simulation

Game UI

Spatial UI

Creative Workspace

AI Collaboration

# **최종 결론**

이번 개정안에서는 기존 제안에 다음과 같은 중요한 변화가 반영되었습니다.

| 기존 제안             | 개정 제안               |
| ----------------- | ------------------- |
| 함수 합성 중심 작성       | 다중 작성 방식 지원         |
| 독자적인 UI 선언        | JSX 및 CSS 친화적 선언    |
| 엔진 네이티브 표현 중심     | React, DOM, GPU의 공존 |
| 의미 기반 인터페이스       | 의미 기반 인터페이스 유지      |
| 12가지 Workspace 역량 | 기존 12가지 역량 유지       |
| 공간형 UI 중심 확장      | 일반 UI부터 점진적 확장      |
| AI의 구조적 이해        | AI의 기존 웹 지식까지 활용    |
| 시각적 편집            | 작성 원본과 IR의 관계 명시    |
| 기능 중심 평가          | 사용자 경험 및 생산성 평가     |

Everlight가 기존 React 생태계와 경쟁하기 위해 React의 모든 기능을 다시 구현할 필요는 없습니다.

오히려 React와 HTML, CSS가 이미 잘 해결한 문제를 존중하고, 게임 엔진과 AI Native 창작 환경에서 아직 충분히 해결되지 않은 문제에 집중해야 합니다.

최종적으로 엔진 헌법에 다음 원칙을 추가할 것을 제안합니다.

> **익숙한 방식으로 시작할 수 있어야 하며, 익숙한 방식의 한계에 갇히지 않아야 한다.**
>
> 의미는 표현 수단에 종속되지 않는다.
>
> 의도는 실행 방법에 종속되지 않는다.
>
> 엔진의 역량은 작성 문법에 종속되지 않는다.
>
> 인간과 AI는 기존 지식을 활용하면서 새로운 창작 가능성을 자연스럽게 발견할 수 있어야 한다.

이번 개정안에서 제가 선택한 주요 설계 방향은 **React를 유지하는 점진적 통합, JSX 공식 지원, CSS 부분 호환, 공통 IR 기반 다중 Renderer, 그리고 기존 12가지 역량의 유지**입니다.

현재 horizon 코드베이스를 직접 검토하지 않았으므로 실제 패키지 구조, API 명칭, 기존 기능의 구현 완료 여부, JSX 변환 비용, CSS 호환 범위는 구현 전에 확인해야 합니다. 특히 임의의 React 코드와 IR 간 완전한 양방향 변환은 보장하지 않는다는 제한을 명시했습니다.

가장 먼저 달성해야 할 것은 화려한 공간형 UI가 아닙니다.

**React에 익숙한 개발자가 Everlight로 첫 번째 게임 UI를 만들었을 때, 기존보다 불편하다는 느낌 없이 엔진 고유의 가능성을 발견하게 만드는 것**입니다.