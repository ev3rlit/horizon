# **Everlight — Interface & Intent Architecture 제안서**

**부제: 의미, 의도, 표현, 상호작용을 중심으로 하는 선언형 인터페이스 아키텍처**

이 제안서는 Everlight의 인터페이스를 기존의 2D UI 프레임워크에서 확장하여 인간, AI 에이전트, 게임 시스템이 공통된 의미 체계를 기반으로 정보를 인지하고, 의도를 표현하며, 시스템에 영향을 미칠 수 있는 범용 아키텍처로 발전시키는 것을 목표로 합니다.

기존의 선언형 프로그래밍, 함수 합성, IR, Plan과 Execution의 분리, 멀티 월드, 반응형 런타임 컨텍스트, Capability Discovery 철학을 유지합니다.

새로운 거대 프레임워크를 만드는 것이 아니라, **인터페이스와 의도의 본질을 구성하는 최소한의 원자적 역량을 정의하고 이를 기존 엔진 기능과 합성할 수 있도록 하는 것**이 핵심입니다.

아래 API와 타입은 목표 설계를 설명하기 위한 제안이며, 현재 horizon 코드베이스를 직접 검증한 구현 명세는 아닙니다.

# **Part I. 철학과 설계 원칙**

## **1. 문제 정의**

전통적인 UI 시스템은 일반적으로 다음과 같은 구조에서 출발합니다.

- 화면과 캔버스
- 위젯과 컴포넌트
- 레이아웃과 스타일
- 입력 이벤트
- 상태 바인딩
- 렌더링

이러한 구조는 일반적인 애플리케이션을 제작하기에는 충분하지만, 인터페이스를 시각적 표현 중심으로 사고하게 만드는 경향이 있습니다.

Everlight가 지향하는 AI Native 창작 환경에서는 다음과 같은 요구도 자연스럽게 지원해야 합니다.

| 요구사항                    | 기존 UI 중심 설계의 한계             |
| ----------------------- | --------------------------- |
| AI가 월드의 상태를 이해한다        | 시각적 표현과 의미가 분리되어 있지 않을 수 있음 |
| AI가 작업 의도를 전달한다         | 의도를 표현하는 공통 모델 부재           |
| 인간이 AI의 작업 계획을 수정한다     | 실행 코드와 작업 계획의 강한 결합         |
| 동일한 정보를 화면과 월드에 표현한다    | 좌표계 및 렌더링 방식에 종속            |
| CLI와 에디터에서 동일한 기능을 사용한다 | 인터페이스별 기능 중복 구현             |
| 실행 전에 결과를 미리 확인한다       | 계획과 실행이 분리되지 않은 경우 어려움      |
| AI와 인간이 동시에 창작한다        | 의도 충돌 및 권한 관리 모델 부재         |
| 게임 시스템이 목표에 따라 행동한다     | 개별 도메인마다 목표 관리 기능 구현        |

이 문제들의 공통 원인은 인터페이스가 **의미와 의도를 중심으로 설계되지 않았다는 것**입니다.

## **2. 인터페이스의 재정의**

> 인터페이스란 서로 다른 주체가 의미를 교환하고, 상태를 인지하며, 의도를 표현하고, 상호작용을 통해 시스템에 변화를 만들어내는 접점이다.

여기서 주체는 인간으로 한정하지 않습니다.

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

인터페이스는 시스템의 내부 구현을 노출하는 것이 아니라, 시스템이 가진 의미와 사용 가능한 역량을 외부 주체가 이해하고 사용할 수 있도록 제공해야 합니다.

## **3. 엔진 헌법에 추가할 설계 원칙**

| 원칙                          | 정의                                 |
| --------------------------- | ---------------------------------- |
| Semantic First              | 표현보다 의미를 우선한다.                     |
| Intent First-Class          | 의도를 독립적으로 선언하고 관리할 수 있다.           |
| Actor Independence          | 특정 상호작용 주체에 종속되지 않는다.              |
| Representation Independence | 특정 표현 매체에 종속되지 않는다.                |
| Spatial Independence        | 특정 차원이나 좌표계에 종속되지 않는다.             |
| Composability               | 복합적인 역량은 원자적 기능의 합성으로 구성한다.        |
| Discoverability             | 의미와 기능을 구조적으로 탐색할 수 있다.            |
| Observability               | 상태와 실행 결과를 관측할 수 있다.               |
| Explicit Authority          | 관측, 변경, 실행 권한을 명시한다.               |
| Execution Independence      | 의도와 표현은 구체적인 실행 방법에 종속되지 않는다.      |
| Extension Parity            | 사용자 정의 기능은 기본 제공 기능과 동일한 기반을 사용한다. |
| Progressive Complexity      | 단순한 요구에는 단순한 선언을 제공한다.             |

특히 마지막 원칙이 중요합니다.

의도 기반 아키텍처를 도입했다고 해서 단순한 버튼 하나를 만들기 위해 Intent, Plan, Authority, Evaluation을 모두 선언하도록 강제해서는 안 됩니다.

복잡한 요구를 표현할 수 있어야 하지만, 복잡성을 기본값으로 만들어서는 안 됩니다.

# **Part II. 전체 아키텍처**

## **4. 핵심 개념의 분해**

Everlight의 인터페이스를 다음 14가지 개념으로 분해할 것을 제안합니다.

| Primitive      | 책임                |
| -------------- | ----------------- |
| Subject        | 관측하고 행동하는 주체      |
| Target         | 관측하거나 변경하려는 대상    |
| State          | 대상의 현재 상태         |
| Semantics      | 대상과 상태가 가지는 의미    |
| Observation    | 상태를 관측하는 방법       |
| Capability     | 시스템이 제공하는 기능      |
| Intent         | 달성하려는 목표          |
| Constraint     | 반드시 지켜야 하는 조건     |
| Preference     | 가능하면 충족하려는 조건     |
| Authority      | 주체에게 허용된 행동 범위    |
| Plan           | 목표를 달성하기 위한 실행 계획 |
| Action         | 실제로 수행할 행동        |
| Outcome        | 행동으로 발생한 결과       |
| Representation | 의미와 상태를 전달하는 표현   |

이들은 서로 합성할 수 있지만 하나의 거대한 객체로 통합할 필요는 없습니다.

## **5. 논리적 아키텍처**

Everlight Interface & Intent Architecture

Human

AI Agent

Autonomous System

Representation Layer

Screen UI

World UI

Spatial UI

CLI

MCP / API

Audio / Haptic

Semantic Interface Layer

Semantics

Observation

Capability

Interaction

Authority

Feedback

Intent & Planning Layer — 선택적 사용

Intent

Goal

Constraint

Preference

Planner

Evaluation

**Composition / IR / Execution Plan**

타입 · 함수 합성 · 의존성 · 효과 분석

Independent Runtime Systems

World

Gameplay

Rendering

Physics

Audio

Networking

Backend

Reactive State

Simulation

이 그림은 논리적 책임 관계를 나타냅니다. 모든 호출이 위에서 아래로 통과하는 중앙 집중형 실행 파이프라인을 의미하지 않습니다.

각 시스템은 독립적으로 설치하고 제거하며 실행할 수 있어야 합니다. 공통으로 공유하는 것은 의미, 타입, 선언 및 기능 계약입니다.

## **6. 시스템별 책임 경계**

| 시스템            | 책임               | 책임지지 않는 것 |
| -------------- | ---------------- | --------- |
| Semantics      | 데이터와 기능의 의미      | 렌더링       |
| Capability     | 기능 계약과 탐색        | 목표 선택     |
| Observation    | 상태 조회 및 구독       | 상태 변경     |
| Intent         | 목표, 제약, 선호, 생명주기 | 실행 방법 결정  |
| Planning       | 의도에 대한 실행 계획 생성  | 실제 효과 실행  |
| Authority      | 접근 및 실행 권한       | UI 표현     |
| Representation | 정보와 의미의 표현       | 도메인 로직    |
| Interaction    | 입력과 의미적 행동의 연결   | 도메인 규칙    |
| Runtime        | 실행과 상태 변경        | 표현 방법 결정  |
| Evaluation     | 목표 달성 여부 검증      | 임의의 권한 획득 |

이러한 분리를 통해 UI를 사용하지 않는 Headless Runtime에서도 Intent와 Capability를 사용할 수 있고, Intent 시스템이 없는 환경에서도 UI와 게임 로직을 사용할 수 있습니다.

# **Part III. Semantic Interface System**

## **7. 의미를 일급 시민으로 취급하기**

기존 데이터 모델에서 타입은 데이터의 구조를 설명하지만, 반드시 의미까지 설명하지는 않습니다.

```typescript
const health = 75;
```

이 값이 현재 체력인지, 최대 체력인지, 백분율인지, 피해량인지는 별도의 맥락 없이는 알 수 없습니다.

의미를 선언하면 인간과 AI, 엔진 시스템 모두 동일한 정보를 해석할 수 있습니다.

```typescript
const health = semantic.define("gameplay.health",
  type.float(),

  semantic.label("Health"),
  semantic.description("엔티티의 현재 생명력"),

  semantic.unit("hp"),

  semantic.range(
    value.constant(0),
    attribute.ref("maxHealth")
  )
);
```

여기서 Semantics는 데이터를 별도로 저장하는 시스템이 아닙니다. 기존 데이터와 기능에 의미를 부여하는 메타데이터 계층입니다.

### **7.1 의미를 구성하는 최소 요소**

| 요소           | 설명          | 필수 여부 |
| ------------ | ----------- | ----- |
| Identifier   | 안정적인 의미 식별자 | 필수    |
| Type         | 데이터 구조 및 타입 | 필수    |
| Role         | 시스템 내 역할    | 선택    |
| Label        | 인간에게 표시할 이름 | 선택    |
| Description  | 의미 설명       | 선택    |
| Unit         | 측정 단위       | 선택    |
| Range        | 유효 범위       | 선택    |
| Relationship | 다른 의미와의 관계  | 선택    |
| Tags         | 검색 및 분류     | 선택    |
| Localization | 다국어 표현      | 선택    |

### **7.2 의미적 관계**

데이터 간의 관계 또한 선언할 수 있어야 합니다.

```typescript
semantic.define("gameplay.healthRatio",
  type.float(),

  semantic.derivedFrom(
    "gameplay.health",
    "gameplay.maxHealth"
  ),

  semantic.unit("ratio"),
  semantic.range(0, 1),

  semantic.represents("gameplay.survivability")
);
```

이렇게 하면 AI는 단순히 `healthRatio`라는 필드 이름을 추론하는 것이 아니라, 해당 값이 무엇으로부터 파생되며 무엇을 표현하는지 조회할 수 있습니다.

단, 모든 변수에 의미 정보를 수동으로 작성하도록 강제하지 않습니다. 기존 타입, 컴포넌트 정의, 함수 시그니처, IR에서 추출할 수 있는 정보는 자동으로 활용해야 합니다.

## **8. Capability — 시스템이 가진 가능성**

Capability는 단순한 함수 목록보다 상위 개념입니다.

함수의 입력과 출력뿐 아니라 해당 기능이 무엇을 수행하고, 어떤 상태를 변경하며, 어떤 조건에서 사용할 수 있는지를 설명합니다.

```typescript
capability.define("gameplay.heal",
  capability.input(
    field("target", type.entityRef()),
    field("amount", type.float())
  ),

  capability.output(
    type.float()
  ),

  capability.requires(
    entity.exists(input.ref("target")),
    attribute.exists(input.ref("target"), "health")
  ),

  capability.effects(
    effect.write("gameplay.health")
  ),

  capability.implementation(
    attribute.add(
      input.ref("target"),
      "health",
      input.ref("amount")
    )
  )
);
```

### **8.1 Capability 계약**

| 계약               | 의미                 |
| ---------------- | ------------------ |
| Input Schema     | 어떤 입력을 받는가         |
| Output Schema    | 어떤 결과를 반환하는가       |
| Preconditions    | 실행 전에 무엇이 성립해야 하는가 |
| Postconditions   | 성공 시 무엇이 성립해야 하는가  |
| Read Set         | 어떤 상태를 읽는가         |
| Write Set        | 어떤 상태를 변경하는가       |
| Effects          | 어떤 부수 효과를 발생시키는가   |
| Cost             | 예상되는 시간 및 자원 비용    |
| Authority        | 어떤 권한이 필요한가        |
| Execution Policy | 어떤 실행 환경에서 사용 가능한가 |
| Determinism      | 동일한 입력에 대한 결정론적 특성 |
| Reversibility    | 변경 취소 또는 보상 가능 여부  |

이 정보는 엔진의 기존 Capability Discovery를 확장하는 방식으로 제공하는 것이 적합합니다.

함수와 Capability를 각각 별도로 등록하여 중복 유지보수하는 구조는 피해야 합니다. 분석 가능한 정보는 컴파일러와 IR에서 자동 추출하고, 자동으로 알 수 없는 의미적 계약만 명시적으로 보강합니다.

### **8.2 Capability 조회**

```typescript
capability.query(
  capability.affects("gameplay.health"),
  capability.supports("simulation"),
  capability.requiresAuthority("gameplay.modify")
);
```

이 조회는 AI 에이전트뿐 아니라 에디터, 플래너, 테스트 시스템에서도 사용할 수 있습니다.

예를 들어 AI가 캐릭터의 생존율을 높이려 할 때 전체 코드베이스를 탐색하는 대신, 체력과 생존에 영향을 미치는 Capability를 조회할 수 있습니다.

## **9. Observation — 관측의 독립성**

관측은 단순한 Getter가 아닙니다.

상태, 이벤트, 메트릭, 관계, 실행 진행 상황을 주체에게 제공하는 기능입니다.

```typescript
const playerHealth = observation.define("player-health",
  observation.target(
    entity.ref("player")
  ),

  observation.select(
    attribute.ref("health"),
    attribute.ref("maxHealth")
  ),

  observation.derive(
    math.divide(
      attribute.ref("health"),
      attribute.ref("maxHealth")
    )
  )
);
```

동일한 Observation을 다양한 표현 시스템이 소비합니다.

```typescript
ui.progress(
  binding.observe(playerHealth)
);

audio.parameter(
  "heartbeat-intensity",
  binding.observe(playerHealth)
);

agent.context(
  observation.ref(playerHealth)
);
```

### **9.1 관측 방식**

| 방식                     | 설명             |
| ---------------------- | -------------- |
| Snapshot               | 특정 시점의 상태 조회   |
| Query                  | 조건에 해당하는 상태 조회 |
| Subscription           | 상태 변경 구독       |
| Event Stream           | 발생한 이벤트의 흐름    |
| Derived Observation    | 다른 관측 결과로부터 계산 |
| Historical Observation | 이전 상태 및 실행 이력  |
| Aggregate Observation  | 여러 대상의 통계적 집계  |

기존 반응형 런타임 컨텍스트와 연계하되, 모든 관측이 매 프레임 실행되어야 한다는 제약은 없어야 합니다.

UI는 프레임 단위, AI는 이벤트 단위, 운영 메트릭은 일정 주기 단위로 동일한 의미를 관측할 수 있습니다.

# **Part IV. Intent System**

## **10. 의도의 정의**

> Intent는 특정 주체가 특정 맥락에서 달성하고자 하는 목표를 실행 방법과 독립적으로 표현한 선언이다.

Intent는 다음과 구분해야 합니다.

| 개념         | 예시                        |
| ---------- | ------------------------- |
| Intent     | 플레이어를 생존시킨다.              |
| Goal       | 체력을 최대 체력의 80% 이상으로 만든다.  |
| Constraint | 마나를 20 이상 소비하지 않는다.       |
| Preference | 가능한 한 물약을 사용하지 않는다.       |
| Plan       | 회복 마법을 사용하고 안전 지역으로 이동한다. |
| Action     | 회복 마법을 한 번 실행한다.          |
| Outcome    | 체력이 40에서 85로 증가했다.        |
| Evaluation | 목표가 충족되었다.                |

특히 Intent를 자연어 문자열과 동일하게 취급해서는 안 됩니다.

자연어는 인간과 AI가 의도를 표현하는 하나의 수단일 뿐입니다. 실제 실행 및 검증에 사용하려면 구조화된 목표와 제약이 필요합니다.

## **11. Intent Definition과 Intent Instance**

기존 Everlight의 Definition과 Instance 분리 철학을 동일하게 적용합니다.

### **Intent Definition**

재사용 가능한 의도의 구조입니다.

```typescript
const recoverHealth = intent.define("recover-health",
  intent.parameter(
    "target",
    type.entityRef()
  ),

  intent.parameter(
    "minimumRatio",
    type.float(),
    value.default(0.8)
  ),

  intent.goal(
    compare.atLeast(
      attribute.ratio(
        parameter.ref("target"),
        "health"
      ),
      parameter.ref("minimumRatio")
    )
  )
);
```

### **Intent Instance**

특정 주체와 대상, 실행 맥락을 가진 실제 의도입니다.

```typescript
intent.instance("recover-player-001",
  intent.ref(recoverHealth),

  intent.subject(
    entity.ref("healer")
  ),

  intent.arguments(
    argument("target", entity.ref("player")),
    argument("minimumRatio", 0.9)
  ),

  intent.context(
    world.ref("battle-01")
  )
);
```

이렇게 하면 동일한 의도 정의를 NPC, 플레이어, AI 에이전트, 테스트 월드에서 재사용할 수 있습니다.

## **12. Intent의 데이터 모델**

초기 IR 계약은 다음과 같은 형태를 고려할 수 있습니다.

```typescript
type IntentDefinition = {
  id: DefinitionId;
  version: number;

  parameters: ParameterSchema[];

  goal: Expression<boolean>;

  constraints?: Expression<boolean>[];

  preferences?: PreferenceDefinition[];

  allowedCapabilities?: CapabilitySelector[];

  evaluation?: EvaluationDefinition;

  metadata?: SemanticMetadata;
};
```

```typescript
type IntentInstance = {
  id: IntentInstanceId;

  definition: DefinitionRef;
  subject: SubjectRef;

  arguments: ArgumentMap;
  context: ContextRef;

  status: IntentStatus;

  revision: number;

  parent?: IntentInstanceRef;
  plan?: PlanRef;

  createdAt: Timestamp;
  updatedAt: Timestamp;
};
```

실제 함수 표현식은 기존 Everlight IR을 재사용하는 것이 원칙입니다.

Intent 전용 비교 연산, 수학 연산, 조건식, 논리 연산을 별도로 만들지 않습니다.

## **13. Goal — 목표 표현**

목표는 여러 형태를 가질 수 있습니다.

| 목표 유형    | 설명        | 예시           |
| -------- | --------- | ------------ |
| Achieve  | 특정 상태에 도달 | 체력 80% 이상    |
| Maintain | 특정 상태를 유지 | FPS 60 이상 유지 |
| Avoid    | 특정 상태를 방지 | 플레이어 사망 방지   |
| Maximize | 특정 값을 최대화 | 보상 최대화       |
| Minimize | 특정 값을 최소화 | 이동 비용 최소화    |
| Complete | 특정 작업 완료  | 도시 건설 완료     |
| Observe  | 특정 상태 파악  | 월드의 병목 발견    |

### **상태 달성**

```typescript
goal.achieve(
  compare.atLeast(
    attribute.value("player", "health"),
    80
  )
);
```

### **상태 유지**

```typescript
goal.maintain(
  compare.atMost(
    metric.value("render.frameTime"),
    16.67
  )
);
```

### **최적화**

```typescript
goal.minimize(
  metric.value("simulation.executionTime")
);
```

### **복합 목표**

```typescript
goal.all(
  goal.achieve(
    entity.exists("city")
  ),

  goal.maintain(
    terrain.preservationRatio(0.9)
  ),

  goal.minimize(
    metric.value("render.drawCalls")
  )
);
```

목표 합성에는 기존 `all`, `any`, `and`, `or`와 같은 논리 연산을 활용합니다. `goal.all`과 같은 별도 함수가 실제로 필요한지는 기존 IR의 표현력에 따라 결정합니다.

## **14. Constraint와 Preference**

의도를 실행할 때 반드시 지켜야 하는 조건과 가능하면 충족하려는 조건은 구분해야 합니다.

| 구분 | Constraint  | Preference  |
| -- | ----------- | ----------- |
| 성격 | 강제 조건       | 선호 조건       |
| 위반 | 실행 불허 또는 실패 | 허용 가능       |
| 평가 | 충족 여부       | 점수 또는 우선순위  |
| 예시 | 최대 100개 엔티티 | 가능하면 50개 이하 |

```typescript
intent.define("build-city",
  goal.achieve(
    entity.exists("city")
  ),

  constraints(
    compare.atMost(
      world.entityCount(),
      10000
    ),

    terrain.preserve("protected-area")
  ),

  preferences(
    preference.minimize(
      metric.value("render.drawCalls")
    ),

    preference.maximize(
      environment.greenAreaRatio()
    )
  )
);
```

### **14.1 제약의 평가 시점**

제약은 실행 전 한 번만 평가하는 것이 아닙니다.

| 시점               | 검증 대상                 |
| ---------------- | --------------------- |
| Declaration      | 타입, 참조, 구조 유효성        |
| Planning         | 실행 계획의 목표 및 제약 충족 가능성 |
| Before Execution | 현재 상태에서 실행 가능 여부      |
| During Execution | 실행 중 불변 조건 위반 여부      |
| After Execution  | 결과 상태의 제약 충족 여부       |

예를 들어 AI가 생성할 엔티티 수의 상한을 선언했다면 계획 단계에서 예상 수량을 검증하고, 실행 단계에서는 실제 수량이 상한을 초과하지 않도록 제어해야 합니다.

단순히 Constraint를 선언하는 것만으로 안전성이 보장되는 것은 아닙니다. 해당 제약을 강제할 수 있는 실행 경계가 존재해야 합니다.

## **15. Intent의 합성**

Intent 자체도 합성할 수 있어야 합니다.

### **순차적 의도**

```typescript
intent.sequence(
  intent.ref("analyze-terrain"),
  intent.ref("build-road-network"),
  intent.ref("construct-buildings")
);
```

### **병렬 의도**

```typescript
intent.parallel(
  intent.ref("generate-vegetation"),
  intent.ref("generate-architecture"),
  intent.ref("configure-lighting")
);
```

### **조건부 의도**

```typescript
when(
  compare.below(
    attribute.ratio("player", "health"),
    0.3
  ),

  intent.ref("recover-health")
);
```

### **대안적 의도**

```typescript
intent.any(
  intent.ref("recover-health"),
  intent.ref("escape-combat")
);
```

여기서 중요한 것은 기존 함수 합성 모델과의 관계입니다.

`sequence`, `parallel`, `when`이 이미 엔진에서 범용 합성 연산으로 존재한다면 Intent를 위해 동일한 연산을 다시 구현할 필요가 없습니다.

Intent의 상태와 결과를 기존 실행 모델이 소비할 수 있도록 타입 계약을 정의하는 편이 적합합니다.

## **16. Intent 생명주기**

대표적인 상태 전이. 취소, 실패, 만료는 허용된 여러 실행 상태에서 발생할 수 있음.

| 상태         | 의미            |
| ---------- | ------------- |
| Declared   | 의도가 생성됨       |
| Validated  | 선언 및 권한 검증 완료 |
| Planned    | 실행 계획 생성 완료   |
| Executing  | 계획 실행 중       |
| Suspended  | 실행 일시 중단      |
| Evaluating | 목표 충족 여부 평가   |
| Replanning | 기존 계획을 재수립    |
| Satisfied  | 목표 충족         |
| Failed     | 목표 달성 실패      |
| Cancelled  | 주체에 의해 취소     |
| Expired    | 유효 기간 초과      |

지속적으로 상태를 유지하는 `Maintain` 유형은 한 번 목표를 충족했다고 종료되지 않을 수 있습니다. 이런 유형에는 별도의 활성 상태와 종료 조건이 필요합니다.

## **17. Intent와 실행 결과의 관계**

다음 세 가지 성공은 구분되어야 합니다.

| 구분                  | 의미          |
| ------------------- | ----------- |
| Action Success      | 개별 함수 실행 성공 |
| Plan Success        | 실행 계획 완료    |
| Intent Satisfaction | 실제 목표 달성    |

예를 들어 회복 마법이 정상적으로 실행되었더라도 적의 공격으로 체력이 다시 감소했다면 Intent는 충족되지 않을 수 있습니다.

```typescript
evaluation.define(
  evaluation.observe(
    attribute.value("player", "health")
  ),

  evaluation.satisfiedWhen(
    compare.atLeast(
      attribute.value("player", "health"),
      80
    )
  )
);
```

이 구분은 AI 에이전트의 작업 검증에서도 중요합니다.

코드 생성 성공, 빌드 성공, 실제 요구사항 충족은 서로 다른 결과입니다.

# **Part V. Planning & Execution**

## **18. 의도와 계획의 분리**

Intent가 일급 시민이 된다고 해서 엔진이 모든 의도를 자동으로 해결할 수 있어야 하는 것은 아닙니다.

Intent는 무엇을 원하는지 표현하고, Planner는 그것을 어떻게 달성할지 결정합니다.

Planner 자체도 교체 가능한 독립적인 역량이어야 합니다.

**Intent**

Goal + Constraints + Context

Explicit Plan

Rule-based Planner

GOAP Planner

Constraint Solver

AI Planner

External Planner

**Common Plan Contract**

기존 함수 합성 및 실행 IR

**Validation → Runtime**

| Planner           | 활용 사례             |
| ----------------- | ----------------- |
| Explicit          | 개발자가 실행 방법을 직접 선언 |
| Rule-based        | 정해진 정책 기반 행동      |
| GOAP              | NPC의 목표 기반 행동     |
| Behavior Tree     | 조건과 행동에 따른 계획 선택  |
| Constraint Solver | 레이아웃, 자원 배치, 최적화  |
| AI Planner        | 복합적인 창작 및 문제 해결   |
| External Planner  | 외부 시스템과의 연동       |

모든 Planner가 모든 종류의 Intent를 처리할 필요는 없습니다. 각 Planner는 자신이 지원하는 목표 및 제약 유형을 선언할 수 있어야 합니다.

## **19. Plan Contract**

```typescript
type Plan = {
  id: PlanId;

  intent?: IntentInstanceRef;

  operations: OperationIR;

  assumptions: Expression<boolean>[];

  requiredCapabilities: CapabilityRef[];

  requiredAuthorities: AuthorityRef[];

  expectedEffects: EffectDescriptor[];

  evaluation?: EvaluationDefinition;
};
```

계획에는 실행 방법뿐 아니라 계획이 유효하다고 판단한 전제 조건이 포함되어야 합니다.

예를 들어 AI가 특정 위치에 건물을 생성하려는 계획을 세웠지만 실행 직전에 다른 에이전트가 그 위치를 변경했다면 기존 계획은 무효화될 수 있습니다.

이 경우 계획을 그대로 실행하지 않고 재검증하거나 재계획해야 합니다.

## **20. Preview와 Simulation**

Everlight의 멀티 월드 개념은 의도 기반 아키텍처에서 중요한 역할을 할 수 있습니다.

**Intent — 새로운 도시 건설**

World A

고밀도 도시

World B

저밀도 도시

World C

혼합형 도시

**Evaluation & Selection**

성능 · 비용 · 제약 · 목표 충족도

**Apply to Target World**

동일한 의도를 여러 독립 월드에서 서로 다른 계획으로 실행하고 결과를 비교할 수 있습니다.

```typescript
experiment.define("city-design",
  experiment.intent(
    intent.ref("build-city")
  ),

  experiment.variants(
    plan.ref("high-density"),
    plan.ref("low-density"),
    plan.ref("mixed-density")
  ),

  experiment.evaluate(
    metric.ref("render.frameTime"),
    metric.ref("world.entityCount"),
    metric.ref("environment.greenArea")
  )
);
```

이 구조는 창작뿐 아니라 성능 최적화, 게임 밸런싱, 강화학습, NPC 행동 비교에도 활용할 수 있습니다.

다만 멀티 월드가 존재한다고 해서 자동으로 안전한 시뮬레이션이 가능한 것은 아닙니다. 외부 네트워크 요청, 파일 변경, 데이터베이스 변경 등의 효과는 별도의 격리 정책이나 Mock Adapter가 필요합니다.

## **21. Multi-rate Execution과의 결합**

모든 Intent와 Observation을 동일한 주기로 평가할 필요는 없습니다.

| 시스템         | 예시 실행 주기        |
| ----------- | --------------- |
| 렌더링         | 매 프레임           |
| UI 애니메이션    | 매 프레임           |
| 물리 시뮬레이션    | 고정 60Hz         |
| NPC 목표 평가   | 5\~10Hz         |
| AI 작업 계획 평가 | 이벤트 또는 수초 단위    |
| 월드 최적화      | 일정 주기 또는 임계값 도달 |
| 백엔드 상태 조정   | 이벤트 또는 비동기 작업   |

이전의 Multi-rate Execution 설계와 연결하면 Intent는 실행 주기를 소유하는 별도의 스케줄러를 만들 필요가 없습니다.

```typescript
intent.instance("maintain-performance",
  intent.ref("frame-budget"),

  evaluation.schedule(
    clock.every(time.seconds(1))
  )
);
```

```typescript
intent.instance("protect-player",
  intent.ref("survival"),

  evaluation.schedule(
    event.on("gameplay.damageReceived")
  )
);
```

Intent의 목표 평가와 실제 실행 주기는 독립적으로 선언할 수 있어야 합니다.

# **Part VI. Representation & UI Architecture**

## **22. 표현 시스템의 재정의**

표현 시스템은 의미, 상태, 의도, 결과를 특정 매체로 투영하는 기능입니다.

따라서 UI는 독립적인 데이터 저장소나 도메인 로직을 소유하기보다 기존 시스템의 상태를 관측하고 표현하며, 의미적 행동을 전달하는 역할을 수행합니다.

**Semantic Source**

Player Health · 25%

Screen UI

25%

World UI

Audio / Haptic

위험 상태 피드백

Agent / Structured Data

{\
&#x20; "healthRatio": 0.25,\
&#x20; "status": "critical"\
}

동일한 정보를 여러 매체에서 표현할 수 있지만, 표현 방식이 반드시 자동으로 일대일 변환되어야 하는 것은 아닙니다.

의미적 계약은 공유하되 각 매체에 적합한 표현을 독립적으로 선언할 수 있어야 합니다.

## **23. UI의 전체 역량 지도**

| 영역          | 원자적 역량             | 복합 활용               |
| ----------- | ------------------ | ------------------- |
| Geometry    | 점, 선, 경로, 곡면, 메시   | 위젯, 그래프, 공간 패널      |
| Layout      | 정렬, 제약, 크기, 간격     | Grid, Flex, Docking |
| Transform   | 위치, 회전, 크기, 좌표 변환  | World UI, Billboard |
| Style       | 색상, 타이포그래피, 토큰     | 디자인 시스템             |
| Material    | 표면, 셰이더, 텍스처       | 홀로그램, 발광 UI         |
| Motion      | 보간, 스프링, 타임라인      | 전환 및 상태 애니메이션       |
| Reactive    | 구독, 파생 값, 변경 전파    | 데이터 바인딩             |
| Input       | 키보드, 포인터, 터치, 게임패드 | 멀티 디바이스             |
| Interaction | 선택, 드래그, 포커스, 제스처  | 에디터, 인벤토리           |
| Visibility  | 가림, 거리, 우선순위       | 대규모 월드 마커           |
| Compositing | 레이어, 마스크, 블렌딩      | 복합 화면 효과            |
| Semantics   | 역할, 의미, 상태         | 접근성, AI 이해          |
| Feedback    | 시각, 소리, 햅틱         | 다중 감각 인터페이스         |
| Intent      | 목표, 계획, 상태         | AI 협업 인터페이스         |

이 중 대부분은 UI 전용 기능이 아니라 기존 엔진의 범용 역량이어야 합니다.

## **24. 공간 독립적 표현**

UI 요소가 어디에 존재하는지 선언할 수 있어야 합니다.

```typescript
representation.define("health-indicator",
  representation.source(
    observation.ref("player-health")
  ),

  space.screen(),

  layout.anchor("bottom-left"),

  ui.progress()
);
```

```typescript
representation.define("world-health-indicator",
  representation.source(
    observation.ref("player-health")
  ),

  space.world(),

  transform.follow(
    entity.ref("player")
  ),

  transform.offset(0, 2, 0),

  transform.faceCamera(),

  ui.progress()
);
```

```typescript
representation.define("armor-health-indicator",
  representation.source(
    observation.ref("player-health")
  ),

  space.local(
    entity.ref("player-armor")
  ),

  geometry.mesh("health-display"),

  material.emissive(
    binding.value()
  )
);
```

이 선언에서 중요한 것은 `space`가 UI의 종류를 결정하는 상속 구조가 아니라, 합성 가능한 공간적 속성이라는 점입니다.

Screen-space, World-space, Local-space, Viewport-space는 각각 다른 좌표계와 변환 규칙을 가지며, 렌더링과 히트 테스트는 해당 규칙을 존중해야 합니다.

## **25. Interaction — 입력과 행동의 분리**

전통적인 UI에서는 클릭 이벤트에 도메인 함수를 직접 연결합니다.

```typescript
button.onClick(() => inventory.usePotion());
```

이 방식도 단순한 작업에는 허용되어야 합니다.

다만 의미적 인터페이스에서는 입력 장치와 행동을 분리할 수 있어야 합니다.

```typescript
interaction.define("use-health-potion",
  interaction.action("activate"),

  interaction.bind(
    input.pointer.primary(),
    input.keyboard.key("H"),
    input.gamepad.button("X")
  ),

  interaction.invoke(
    capability.ref("inventory.useHealthPotion")
  )
);
```

AI 에이전트는 마우스를 가상으로 클릭할 필요 없이 동일한 Capability를 호출할 수 있습니다.

```typescript
agent.invoke(
  capability.ref("inventory.useHealthPotion")
);
```

목표 기반 행동이 필요한 경우에는 Capability 대신 Intent를 제출할 수도 있습니다.

```typescript
interaction.submit(
  intent.ref("recover-health")
);
```

여기서 세 가지 상호작용 방식이 자연스럽게 공존합니다.

| 수준     | 표현           |
| ------ | ------------ |
| Input  | 버튼을 누른다.     |
| Action | 회복 물약을 사용한다. |
| Intent | 체력을 회복하고 싶다. |

높은 수준의 표현이 항상 더 좋은 것은 아닙니다. 정확한 실행 방법을 원하는 경우 Action이 적합하고, 실행 방법을 위임하려는 경우 Intent가 적합합니다.

## **26. 기본 위젯과 사용자 정의 위젯의 동등성**

Button, Slider, Input, Panel, Tree, Graph 등 기본 위젯은 반드시 제공할 가치가 있습니다.

그러나 이들은 엔진 내부에서만 사용할 수 있는 특별한 기능으로 구현하기보다 공개된 원자적 역량을 합성하여 구현하는 것이 바람직합니다.

```typescript
const button = compose(
  geometry.rectangle(),

  style.rounded(8),

  interaction.hitTest(),

  interaction.focusable(),

  semantic.role("button"),

  motion.transition(
    time.milliseconds(150)
  )
);
```

사용자는 기본 버튼을 그대로 사용하거나, 필요한 요소를 확장하고 교체할 수 있습니다.

```typescript
const holographicButton = compose(
  button,

  material.holographic(),

  effect.scanline(),

  motion.spring(),

  audio.feedback("activate")
);
```

이렇게 하면 엔진 기본 UI와 사용자 정의 UI 사이에 인위적인 표현력의 격차가 발생하지 않습니다.

# **Part VII. Human & AI Collaboration**

## **27. AI의 의도를 관측 가능한 대상으로 만들기**

AI 에이전트가 수행하는 작업은 단순한 채팅 메시지나 진행률로만 표현될 필요가 없습니다.

AI가 명시적으로 제출한 Intent, Plan, Target, Constraint, Expected Effect를 엔진의 데이터로 관리할 수 있습니다.

```typescript
intent.instance("agent-city-task",
  intent.subject(
    agent.ref("world-builder")
  ),

  intent.goal(
    world.contains("coastal-city")
  ),

  intent.target(
    world.region("coast")
  ),

  constraints(
    terrain.preserve("mountain-area"),
    budget.entities(10000)
  )
);
```

에디터는 이 Intent를 다양한 형태로 표현합니다.

**World Builder**

해안 도시 건설 · 개념 인터페이스

검토 대기

예상 엔티티

## **8,420**

자원 상한

## **10,000**

계획 단계

## **4**

계획

지형 분석

도로 및 건축물 배치 계획

시뮬레이션 월드에서 검증

승인 후 대상 월드에 적용

수치와 상태는 실제 실행 결과가 아닌 설계 예시입니다.

이러한 인터페이스는 AI가 별도로 작성한 화면이 아니라, AI가 제출한 구조화된 의도를 에디터가 표현한 결과입니다.

AI의 비공개 내부 사고 과정은 요구하지 않습니다. 외부로 명시한 목표, 계획, 근거, 실행 상태, 결과만으로 충분합니다.

## **28. 인간과 AI의 양방향 편집**

인간이 캔버스에서 건설 예정 영역을 드래그하여 변경하면 해당 변경은 Intent의 구조화된 데이터에 반영됩니다.

AI는 화면을 다시 해석하는 대신 수정된 Intent를 직접 조회합니다.

**Human**

공간에서 영역 수정

**AI Agent**

IR에서 목표 수정

**Shared Intent State**

Revision · Goal · Target · Constraint

**Revalidation / Replanning**

이 구조는 기존 Progressive JSON 편집 방향과도 자연스럽게 연결됩니다.

```json
[
  {
    "op": "replace",
    "path": "/arguments/targetRegion",
    "value": "east-coast"
  },
  {
    "op": "replace",
    "path": "/arguments/entityBudget",
    "value": 8000
  }
]
```

단, Patch 적용에는 현재 Revision에 대한 검증이 필요합니다. 오래된 Intent를 기반으로 한 수정이 최신 인간의 변경을 덮어쓰지 않도록 해야 합니다.

## **29. AI가 생성하는 인터페이스**

AI 에이전트는 결과물을 생성하는 것뿐 아니라 자신의 작업에 적합한 인터페이스를 선언할 수도 있습니다.

예를 들어 성능 최적화 에이전트는 다음 정보를 표현할 수 있습니다.

```typescript
interface.define("performance-experiment",
  representation.source(
    experiment.ref("render-optimization")
  ),

  layout.grid(2),

  representation.children(
    chart.line(
      metric.ref("render.frameTime")
    ),

    chart.bar(
      metric.ref("render.drawCalls")
    ),

    ui.table(
      observation.ref("experiment-results")
    ),

    ui.action(
      capability.ref("experiment.applyBestPlan")
    )
  )
);
```

동일한 인터페이스 선언을 에디터 캔버스에서 열거나, 구조화된 형태로 CLI에서 조회할 수 있습니다.

이 방향은 Everlight의 에디터를 고정된 패널의 집합이 아닌 **작업에 따라 동적으로 구성 가능한 창작 환경**으로 발전시킵니다.

## **30. AI와 인간의 권한 모델**

AI와 인간이 동일한 의미 공간을 공유한다고 해서 동일한 권한을 가져야 하는 것은 아닙니다.

| 권한       | 의미            |
| -------- | ------------- |
| Observe  | 상태 관측         |
| Discover | 기능 탐색         |
| Propose  | 의도 및 계획 제안    |
| Modify   | 기존 선언 변경      |
| Simulate | 격리 환경에서 실행    |
| Approve  | 실행 승인         |
| Execute  | 실제 상태 변경      |
| Cancel   | 실행 중단         |
| Delegate | 권한 범위 내 작업 위임 |

```typescript
authority.define("world-builder-agent",
  authority.allow(
    capability.query("world.*")
  ),

  authority.allow(
    intent.propose()
  ),

  authority.allow(
    world.simulate()
  ),

  authority.requireApproval(
    effect.write("production-world")
  )
);
```

권한 검증은 UI가 아닌 실제 Capability 및 Runtime 실행 경계에서 수행해야 합니다.

AI가 선언한 계획이나 인터페이스가 스스로 권한을 부여할 수 있어서는 안 됩니다.

## **31. 의도 충돌과 동시성**

여러 주체가 동일한 월드에서 작업한다면 Intent 간 충돌이 발생할 수 있습니다.

| 충돌 유형              | 사례                               |
| ------------------ | -------------------------------- |
| Goal Conflict      | 한 에이전트는 건물을 생성하고 다른 에이전트는 제거하려 함 |
| Resource Conflict  | 두 계획이 동일한 자원 예산을 소비              |
| Spatial Conflict   | 동일한 월드 영역을 수정                    |
| Temporal Conflict  | 같은 시간에 양립할 수 없는 작업 수행            |
| Authority Conflict | 승인되지 않은 대상 변경                    |
| Revision Conflict  | 오래된 상태를 기반으로 계획 실행               |

초기에는 복잡한 자동 충돌 해결 시스템보다 다음과 같은 기반이 우선입니다.

```typescript
effect.write(
  world.region("coast")
);
```

```typescript
plan.requires(
  revision.equals("coast", 42)
);
```

Capability와 Plan의 Read Set, Write Set, 대상 Revision을 이용하여 충돌 가능성을 분석합니다.

분석할 수 없는 동적 부수 효과는 보수적으로 취급해야 합니다.

충돌 해결 정책은 Reject, Queue, Replan, Merge, Manual Approval 등으로 확장할 수 있지만, 모든 충돌을 자동으로 병합하는 것은 목표로 삼지 않습니다.

# **Part VIII. 범용 도메인 활용**

## **32. Gameplay AI 및 NPC**

Intent는 게임 내부 AI에서도 활용할 수 있습니다.

```typescript
intent.define("npc-survive",
  intent.target(
    entity.self()
  ),

  goal.maintain(
    compare.above(
      attribute.ratio("health"),
      0
    )
  ),

  preferences(
    preference.minimize(
      attribute.damageReceived()
    ),

    preference.minimize(
      resource.consumption()
    )
  )
);
```

NPC는 현재 상태와 사용 가능한 Capability에 따라 행동 계획을 선택합니다.

**Intent — 생존**

**회복**

물약 및 회복 마법

**도주**

안전한 위치로 이동

**방어**

방패 및 보호막

**반격**

위협 요소 제거

현재 상태와 제약에 따라 Planner가 행동 선택

기존 GAS와의 관계도 명확합니다.

| 시스템       | 책임                     |
| --------- | ---------------------- |
| Attribute | 현재 상태                  |
| Tag       | 의미적 상태 분류              |
| Ability   | 수행 가능한 행동              |
| Effect    | 행동에 따른 상태 변화           |
| Intent    | 달성하려는 목표               |
| Planner   | 사용할 Ability 및 행동 순서 선택 |

Intent는 GAS를 대체하지 않습니다. GAS가 제공하는 역량을 목표 중심으로 활용할 수 있는 상위 의미 계층입니다.

## **33. UI의 의도적 표현**

UI 자체도 목표를 가질 수 있습니다.

예를 들어 플레이어에게 위험 상태를 전달한다는 목표입니다.

```typescript
intent.define("communicate-danger",
  intent.subject(
    system.ref("interface")
  ),

  intent.target(
    player.local()
  ),

  goal.achieve(
    interface.notificationDelivered("danger")
  ),

  constraints(
    accessibility.respectPreferences(),
    interface.avoidObstruction()
  )
);
```

표현 정책은 현재 환경에 따라 선택할 수 있습니다.

| 환경                  | 표현 정책       |
| ------------------- | ----------- |
| 일반 플레이              | 화면 경고 및 효과음 |
| VR                  | 공간 경고 및 햅틱  |
| 화면 효과 감소 설정         | 정적인 아이콘     |
| 청각 접근성 설정           | 시각적 경고 강화   |
| AI 플레이어             | 구조화된 위험 이벤트 |
| Headless Simulation | 상태 및 이벤트 기록 |

여기서 엔진이 확인할 수 있는 것은 경고가 전달되었다는 사실입니다. 사용자가 실제로 위험을 인지하고 이해했는지는 별도의 사용자 반응이나 검증 수단이 없는 한 단정할 수 없습니다.

## **34. 카메라 시스템**

카메라의 목표 역시 구체적인 이동 방법과 분리할 수 있습니다.

```typescript
intent.define("frame-combat",
  goal.maintain(
    camera.contains(
      entity.tagged("combat-target")
    )
  ),

  constraints(
    camera.avoidCollision(),
    camera.distanceBetween(3, 20)
  ),

  preferences(
    preference.minimize(
      camera.angularVelocity()
    )
  )
);
```

카메라의 실제 위치, 회전, 이동 경로는 카메라 제어 시스템이나 최적화 Solver가 결정할 수 있습니다.

이러한 구조는 일반 게임 카메라뿐 아니라 AI 기반 시네마틱 연출에도 적용할 수 있습니다.

## **35. 렌더링 및 성능 최적화**

```typescript
intent.define("maintain-render-budget",
  goal.maintain(
    compare.atMost(
      metric.value("gpu.frameTime"),
      16.67
    )
  ),

  constraints(
    rendering.minimumQuality("medium")
  ),

  preferences(
    preference.maximize(
      rendering.visualQuality()
    )
  )
);
```

이 의도를 달성하기 위해 렌더링 시스템은 다음과 같은 기존 Capability를 활용할 수 있습니다.

| Capability         | 가능한 효과               |
| ------------------ | -------------------- |
| Resolution Scaling | 내부 렌더링 해상도 변경        |
| LOD Adjustment     | 지오메트리 복잡도 변경         |
| Shadow Quality     | 그림자 연산량 조절           |
| Update Frequency   | 일부 렌더링 시스템의 갱신 주기 조절 |
| Visibility Culling | 불필요한 렌더링 제거          |
| Streaming Budget   | 리소스 로딩 예산 조절         |

이 경우에는 범용 AI Planner보다 결정론적인 피드백 제어기나 정책 기반 Planner가 적합할 가능성이 높습니다.

Intent는 목표를 표현하는 공통 모델이며, 실제 최적화 알고리즘을 강제하지 않습니다.

## **36. 선언형 백엔드 서버**

최근 구상한 Everlight의 선언형 백엔드 서버에서도 동일한 모델을 활용할 수 있습니다.

```typescript
intent.define("claim-quest-reward",
  intent.parameter("user", type.userRef()),
  intent.parameter("quest", type.questRef()),

  goal.achieve(
    quest.rewardClaimed(
      parameter.ref("user"),
      parameter.ref("quest")
    )
  ),

  constraints(
    quest.isCompleted(),
    quest.isRewardUnclaimed(),
    authority.isAuthenticated()
  )
);
```

실제 실행은 서버 권위 Capability가 담당합니다.

```typescript
capability.define("quest.claimReward",
  capability.effects(
    effect.write("quest.progress"),
    effect.write("inventory.items")
  ),

  transaction(
    quest.validateCompletion(),
    quest.markRewardClaimed(),
    inventory.grantReward()
  )
);
```

클라이언트는 원하는 행동이나 의도를 전달하지만, 권한과 제약 검증 및 상태 변경은 서버가 수행합니다.

Intent는 데이터베이스 트랜잭션, 멱등성, 동시성 제어를 대체하지 않습니다.

## **37. 테스트 및 검증 시스템**

테스트의 목적 자체도 Intent와 유사한 구조를 가집니다.

```typescript
intent.define("verify-combat-balance",
  goal.achieve(
    compare.between(
      metric.value("combat.winRate"),
      0.45,
      0.55
    )
  ),

  constraints(
    experiment.minimumSamples(10000)
  )
);
```

멀티 월드에서 다양한 전투 시뮬레이션을 수행하고 결과를 평가할 수 있습니다.

| 개념          | 테스트 시스템에서의 역할 |
| ----------- | ------------- |
| Intent      | 검증하려는 목적      |
| Plan        | 테스트 시나리오      |
| Constraint  | 실험 조건         |
| Observation | 측정 데이터        |
| Evaluation  | 성공 조건         |
| Outcome     | 테스트 결과        |

이 구조는 테스트 실행과 실험 자동화, AI 기반 반복 최적화 사이의 공통 기반이 될 수 있습니다.

단, 통계적 목표를 검증할 때는 표본 수뿐 아니라 신뢰구간, 독립성, 실험 조건의 통제도 고려해야 합니다.

# **Part IX. IR 및 기술적 구현**

## **38. 기존 IR의 확장**

새로운 Intent 전용 언어나 UI 전용 실행 언어를 별도로 만드는 것은 권장하지 않습니다.

기존 IR 위에 의미적 노드와 참조 관계를 추가하는 방향이 적합합니다.

IR의 논리적 구성

**Definition IR**

타입, 엔티티, 컴포넌트

**Operation IR**

함수, 조건, 합성, 연산

**Semantic IR**

의미, 역할, 관계

**Capability IR**

기능 계약, 효과

**Intent IR**

목표, 제약, 선호

**Representation IR**

표현, 공간, 상호작용

**Shared IR Foundation**

Identity · Type · Reference · Expression · Effect

이 분류는 서로 다른 IR 파일 형식이나 컴파일러를 반드시 만들어야 한다는 의미가 아닙니다.

하나의 공통 IR 안에서 노드의 책임과 의미를 구분하는 논리적 모델입니다.

### **38.1 구조화된 Intent IR 예시**

```json
{
  "kind": "intent.definition",
  "id": "gameplay.recover-health",
  "version": 1,
  "parameters": [
    {
      "name": "target",
      "type": "entity.ref"
    }
  ],
  "goal": {
    "kind": "goal.achieve",
    "expression": {
      "op": "compare.atLeast",
      "args": [
        {
          "op": "attribute.ratio",
          "args": [
            { "parameter": "target" },
            "health"
          ]
        },
        0.8
      ]
    }
  },
  "constraints": [],
  "preferences": []
}
```

이 IR은 TypeScript DSL에서 생성할 수도 있고, 에디터에서 직접 편집하거나, AI 에이전트가 구조화된 데이터로 생성할 수도 있습니다.

## **39. 식별 체계**

Intent, Capability, Observation, Representation은 기존의 공통 식별 체계를 사용해야 합니다.

| 식별자            | 역할          |
| -------------- | ----------- |
| DefinitionId   | 재사용 가능한 정의  |
| InstanceId     | 실제 런타임 인스턴스 |
| WorldId        | 소유 및 실행 월드  |
| SubjectRef     | 행동 주체 참조    |
| TargetRef      | 대상 참조       |
| CapabilityRef  | 기능 참조       |
| PlanRef        | 실행 계획 참조    |
| ObservationRef | 관측 정의 참조    |
| Revision       | 변경 버전       |

이전의 Definition과 Instance 분리 및 Branded Type 설계 방향을 그대로 유지하는 것이 적합합니다.

```typescript
type IntentDefinitionId =
  Brand<string, "IntentDefinitionId">;

type IntentInstanceId =
  Brand<string, "IntentInstanceId">;
```

특히 멀티 월드에서는 동일한 이름의 대상이 서로 다른 월드에 존재할 수 있으므로 참조의 해석 범위가 명확해야 합니다.

## **40. 효과 분석**

Intent와 Plan을 안전하게 활용하기 위해서는 함수의 부수 효과를 분석할 수 있어야 합니다.

| Effect   | 의미          |
| -------- | ----------- |
| Pure     | 외부 상태 변경 없음 |
| Read     | 상태 읽기       |
| Write    | 상태 변경       |
| Create   | 인스턴스 생성     |
| Delete   | 인스턴스 제거     |
| Emit     | 이벤트 발생      |
| External | 외부 시스템 호출   |
| Allocate | 자원 할당       |
| Unknown  | 정적으로 분석 불가능 |

효과 분석은 다음 기능의 기반이 됩니다.

- 실행 전 변경 범위 미리보기
- 병렬 실행 가능성 분석
- Intent 간 충돌 검출
- 권한 검증
- 시뮬레이션 격리
- 실행 이력 및 관측성
- 변경 취소 및 보상 가능성 판단

효과 정보가 없는 사용자 정의 함수를 금지할 필요는 없습니다. 다만 `Unknown`으로 분류하고 자동 병렬 실행, 안전한 시뮬레이션, 자동 승인 등의 최적화를 제한하는 것이 적합합니다.

## **41. 런타임 저장 및 영속성**

모든 Intent를 데이터베이스에 영속화할 필요는 없습니다.

| 유형          | 권장 저장 방식         |
| ----------- | ---------------- |
| 순간적인 UI 행동  | 별도 Intent 저장 불필요 |
| NPC의 단기 목표  | 월드 메모리           |
| 지속적인 NPC 목표 | 월드 상태 또는 스냅샷     |
| AI 에이전트 작업  | 작업 상태 및 실행 이력    |
| 에디터 변경 계획   | 프로젝트 데이터         |
| 백엔드 장기 작업   | 영속 저장소           |
| 테스트 및 실험    | 실험 결과 저장소        |

저장 방식은 Intent의 생명주기와 도메인 요구에 따라 선택할 수 있어야 합니다.

## **42. 오류 및 실패 모델**

Intent 실패는 단순한 Exception 하나로 표현하기 어렵습니다.

```typescript
type IntentFailure =
  | { kind: "invalid-declaration" }
  | { kind: "unresolved-reference" }
  | { kind: "authority-denied" }
  | { kind: "unsatisfiable-goal" }
  | { kind: "constraint-violation" }
  | { kind: "planner-unavailable" }
  | { kind: "plan-conflict" }
  | { kind: "execution-failed" }
  | { kind: "evaluation-failed" }
  | { kind: "budget-exhausted" }
  | { kind: "expired" };
```

각 실패 유형에 따라 복구 정책을 선택할 수 있습니다.

| 실패                  | 대응           |
| ------------------- | ------------ |
| Invalid Declaration | 선언 수정        |
| Authority Denied    | 권한 요청 또는 중단  |
| Unsatisfiable Goal  | 목표 또는 제약 재검토 |
| Plan Conflict       | 재검증 및 재계획    |
| Execution Failed    | 재시도 또는 보상    |
| Evaluation Failed   | 관측 정보 보강     |
| Budget Exhausted    | 종료 또는 예산 재설정 |

실패가 발생했다고 해서 자동으로 무한 재시도하거나 권한을 확대해서는 안 됩니다.

# **Part X. CLI, MCP, Editor 통합**

## **43. CLI 설계**

기존에 고민했던 Verb-first CLI 방향을 유지한다면 다음과 같은 인터페이스를 고려할 수 있습니다.

```bash
# 시스템이 가진 의미 조회
everlight get semantics
everlight describe semantic gameplay.health

# 사용 가능한 역량 조회
everlight get capabilities
everlight describe capability gameplay.heal

# 의도 조회
everlight get intents
everlight describe intent recover-player-001

# 실행 계획 생성 및 검증
everlight plan intent recover-player-001
everlight validate plan plan-001

# 실행 전 변경 확인
everlight preview plan plan-001

# 실행 및 상태 관측
everlight execute plan plan-001
everlight watch intent recover-player-001

# 실행 중단
everlight cancel intent recover-player-001
```

이 명령어는 예시이며 기존 CLI의 실제 명령 체계와 일치하도록 조정해야 합니다.

CLI는 별도의 도메인 구현을 가지지 않고 공통 Capability와 Observation을 소비합니다.

## **44. MCP 및 AI Agent 인터페이스**

AI가 사용할 기능은 가능한 한 공통 계약에서 파생되어야 합니다.

| 기능                    | AI가 얻는 정보      |
| --------------------- | -------------- |
| Discover Capabilities | 사용 가능한 기능      |
| Describe Capability   | 입력, 출력, 효과, 제약 |
| Query State           | 현재 상태          |
| Submit Intent         | 구조화된 목표 제출     |
| Propose Plan          | 실행 계획 제안       |
| Validate Plan         | 실행 가능성 및 권한    |
| Preview Effects       | 변경 예정 범위       |
| Execute Plan          | 승인된 계획 실행      |
| Observe Intent        | 진행 및 결과        |
| Cancel Intent         | 작업 중단          |

모든 엔진 함수를 MCP Tool로 개별 등록하여 수천 개의 도구를 AI에게 노출하는 구조는 피하는 것이 좋습니다.

기존 Capability Discovery를 기반으로 필요한 기능을 단계적으로 탐색하고 사용할 수 있도록 구성합니다.

## **45. 공간형 에디터와의 결합**

기존 Everlight의 화이트보드 기반 에디터는 다음과 같은 객체를 동일한 공간에서 표현할 수 있습니다.

Everlight Workspace — 개념 레이아웃월드, 의도, 실행 계획, 관측 데이터가 캔버스 위에서 독립적인 표현 객체로 존재합니다.

이 에디터에서는 AI 에이전트가 작업에 필요한 패널을 선언하고, 인간이 이를 배치하거나 수정할 수 있습니다.

동일한 기반을 게임 에디터, 디버깅 도구, 데이터 분석 도구, 범용 작업 환경으로 확장할 수 있다는 점에서 Workanything의 방향성과도 연결됩니다.

# **Part XI. 관측성 및 성능**

## **46. Intent Observability**

기존 OpenTelemetry 및 Prometheus 개념의 관측성 시스템을 Intent에도 적용할 수 있습니다.

| 관측 대상          | 예시 메트릭           |
| -------------- | ---------------- |
| Intent         | 생성, 성공, 실패, 취소 수 |
| Planning       | 계획 생성 시간         |
| Validation     | 검증 시간 및 실패 유형    |
| Execution      | 실행 시간 및 비용       |
| Evaluation     | 목표 평가 시간         |
| Replanning     | 재계획 횟수           |
| Conflict       | 충돌 발생 횟수         |
| Representation | 상태 표현 갱신 시간      |
| Interaction    | 입력에서 실행까지 지연     |

```typescript
metric.counter("intent.created");
metric.counter("intent.satisfied");
metric.counter("intent.failed");
metric.counter("intent.replanned");

metric.histogram("intent.planning.duration");
metric.histogram("intent.execution.duration");
metric.histogram("intent.evaluation.duration");
```

Trace에는 Intent와 Plan, 실제 Capability 실행의 관계를 연결할 수 있습니다.

Intent Execution Trace — 예시의도에서 개별 함수 실행까지 추적 가능한 구조. 시간은 가상 데이터입니다.

고유 Intent ID나 Entity ID를 Prometheus 스타일의 메트릭 Label로 무제한 사용해서는 안 됩니다. 높은 Cardinality가 발생하는 정보는 Trace 또는 구조화된 실행 이력에 저장하는 것이 적합합니다.

## **47. 성능 설계 원칙**

의미와 의도 계층을 추가하면서 기존 런타임의 성능을 저하시켜서는 안 됩니다.

| 설계                     | 목적                  |
| ---------------------- | ------------------- |
| Compile-time Analysis  | 정적 분석 가능한 정보 사전 계산  |
| Lazy Evaluation        | 필요한 관측 및 표현만 계산     |
| Incremental Evaluation | 변경된 의존성만 재평가        |
| Event-driven Update    | 불필요한 Polling 제거     |
| Multi-rate Scheduling  | 시스템별 실행 주기 분리       |
| Plan Caching           | 재사용 가능한 계획 캐싱       |
| Indexed Discovery      | Capability 검색 비용 절감 |
| Optional Metadata      | 불필요한 의미 데이터 로딩 방지   |
| Direct Execution       | 단순 함수의 Intent 계층 우회 |
| Bounded Planning       | 계획 탐색 비용 제한         |

특히 프레임마다 실행되는 렌더링과 물리 연산은 Intent를 통과할 이유가 없습니다.

Intent는 목표 수준의 제어에 활용하고, 실제 고빈도 연산은 기존 Runtime이 직접 처리합니다.

## **48. 규모에 따른 표현 최적화**

대규모 월드에서는 모든 상태와 의도를 동일한 수준으로 표현할 필요가 없습니다.

| 규모       | 표현 전략          |
| -------- | -------------- |
| 단일 엔티티   | 상세 상태 및 상호작용   |
| 수십 개 엔티티 | 개별 상태 요약       |
| 수천 개 엔티티 | 가시성 기반 표시      |
| 수만 개 엔티티 | 공간적 집계 및 LOD   |
| 대규모 에이전트 | 목표 유형별 그룹화     |
| 장기 실행 작업 | 요약 및 변경 이벤트 중심 |

UI에서도 렌더링 LOD와 유사한 **Semantic LOD** 개념을 적용할 수 있습니다.

**원거리**

집계 정보

**중거리**

그룹별 상태

**근거리**

상세 의미 및 의도

이 개념은 월드 UI, 에디터의 공간형 캔버스, AI 에이전트 작업 관측에 공통적으로 적용할 수 있습니다.

# **Part XII. 구현 로드맵**

## **49. 구현 우선순위**

전체 제안의 범위가 넓기 때문에 모든 기능을 동시에 구현하는 것은 권장하지 않습니다.

특히 범용 Planner, 공간형 UI, 자동 인터페이스 생성, AI 협업 기능을 한 번에 개발하면 핵심 추상화의 적합성을 검증하기 어렵습니다.

P0

**Semantic Foundation**

공통 의미, 기능 계약, 관측, 의도 선언

P1

**Intent Execution**

명시적 계획, 검증, 실행, 목표 평가

P2

**Representation**

의미 기반 UI, CLI, MCP 표현

P3

**Human–AI Collaboration**

공유 의도, Progressive Editing, 권한

P4

**Planning & Simulation**

교체 가능한 Planner, 멀티 월드 실험

P5

**Advanced Interface**

공간형·다중 감각·절차적 인터페이스

## **50. 단계별 구현 범위**

| 단계 | 구현 대상                   | 완료 기준                  |
| -- | ----------------------- | ---------------------- |
| P0 | Semantic Metadata       | 기존 컴포넌트와 함수의 의미 조회 가능  |
| P0 | Capability Contract     | 입력, 출력, 효과 및 권한 탐색 가능  |
| P0 | Observation             | 상태 조회 및 반응형 구독         |
| P0 | Intent Definition       | 목표 및 제약의 IR 선언         |
| P0 | Intent Instance         | 독립적인 식별 및 생명주기         |
| P1 | Explicit Plan           | 직접 선언한 계획과 Intent 연결   |
| P1 | Validation              | 타입, 참조, 권한, 제약 검증      |
| P1 | Evaluation              | 목표 달성 여부 독립 평가         |
| P1 | Execution Trace         | Intent에서 실제 함수 실행까지 추적 |
| P2 | Semantic Representation | 동일한 상태를 다양한 매체로 표현     |
| P2 | Interaction Binding     | 입력과 Capability의 분리     |
| P2 | CLI / MCP               | 동일한 계약을 기반으로 기능 사용     |
| P3 | Intent Editor           | 인간이 의도와 계획을 조회 및 수정    |
| P3 | Revision Control        | 동시 변경 충돌 검증            |
| P3 | Approval Policy         | 실행 승인 및 권한 경계          |
| P4 | Planner Contract        | 계획 생성 방식 교체 가능         |
| P4 | Simulation              | 독립 월드에서 계획 검증          |
| P4 | Experiment              | 여러 계획의 결과 비교           |
| P5 | Spatial Interface       | 공간 기반 표현과 상호작용         |
| P5 | Multimodal Interface    | 시각, 청각, 햅틱 합성          |
| P5 | Dynamic Workspace       | 작업에 따른 인터페이스 선언        |

단계는 절대적인 구현 순서가 아니라 의존성과 위험도를 고려한 제안입니다. 기존 엔진에 이미 구현된 기능은 재사용하고 중복 작업을 제거해야 합니다.

## **51. 첫 번째 마일스톤 — One Thing**

지금 당장 하나의 핵심 작업에 집중한다면 다음을 제안합니다.

**Intent를 기존 IR에서 선언하고, 명시적인 Plan으로 실행한 뒤, 목표 충족 여부를 독립적으로 평가할 수 있도록 만드는 것.**

```typescript
const recover = intent.define("recover",
  goal.achieve(
    compare.atLeast(
      attribute.value("player", "health"),
      80
    )
  )
);

const recoveryPlan = plan.define("recover-plan",
  attribute.add("player", "health", 30)
);

runtime.define(
  intent.instance("recover-player",
    intent.ref(recover),
    plan.ref(recoveryPlan)
  )
);
```

이 작은 사례를 통해 다음의 핵심 설계가 검증됩니다.

| 검증 대상       | 성공 조건                   |
| ----------- | ----------------------- |
| Intent      | 실행 방법 없이 목표를 선언할 수 있다.  |
| Plan        | 기존 함수 합성을 그대로 사용할 수 있다. |
| Runtime     | 명시된 계획을 실행할 수 있다.       |
| Evaluation  | 실행 성공과 목표 달성을 구분한다.     |
| Observation | 의도 및 실행 상태를 조회할 수 있다.   |
| IR          | 직렬화 및 구조화된 편집이 가능하다.    |

여기까지는 AI Planner도, 새로운 UI 프레임워크도 필요하지 않습니다.

이 최소 수직 구현이 안정적으로 동작하면 나머지 시스템을 자연스럽게 확장할 수 있습니다.

# **Part XIII. 평가 및 벤치마킹**

## **52. 아키텍처 성공 판단 기준**

단순히 제공하는 함수 수나 UI 위젯 수로 성공을 평가해서는 안 됩니다.

| 평가 영역           | 핵심 질문                          |
| --------------- | ------------------------------ |
| Expressiveness  | 새로운 형태의 의도와 인터페이스를 표현할 수 있는가?  |
| Simplicity      | 단순한 요구가 여전히 단순한가?              |
| Composability   | 기존 기능의 합성으로 새로운 기능을 구현하는가?     |
| Independence    | 표현과 실행 시스템을 독립적으로 교체할 수 있는가?   |
| Discoverability | AI가 코드 전체를 읽지 않고 기능을 찾을 수 있는가? |
| Observability   | 의도에서 결과까지 추적할 수 있는가?           |
| Verifiability   | 목표 달성 여부를 독립적으로 검증할 수 있는가?     |
| Safety          | 권한과 제약을 실제 실행 경계에서 강제하는가?      |
| Performance     | 기존 런타임 성능을 유지하는가?              |
| Extensibility   | 사용자 정의 기능이 기본 기능과 동등한가?        |

## **53. 기능 벤치마크 시나리오**

| ID  | 시나리오                           | 검증 영역                |
| --- | ------------------------------ | -------------------- |
| B01 | 동일한 체력을 화면, 월드, CLI에서 표현       | 표현 독립성               |
| B02 | 버튼, 게임패드, AI가 동일 Capability 실행 | 주체 독립성               |
| B03 | 하나의 Intent를 두 가지 Plan으로 실행     | 실행 독립성               |
| B04 | 함수 실행은 성공했으나 목표 미충족            | 독립적 평가               |
| B05 | AI의 의도를 인간이 에디터에서 수정           | 양방향 협업               |
| B06 | 승인되지 않은 월드 변경 차단               | 권한 검증                |
| B07 | 동일 영역을 수정하는 두 계획 감지            | 충돌 분석                |
| B08 | 복수 월드에서 계획 비교                  | 시뮬레이션                |
| B09 | UI 없이 Headless Intent 실행       | 시스템 독립성              |
| B10 | Intent 없이 일반 UI 실행             | 선택적 복잡성              |
| B11 | 사용자 정의 위젯을 공개 API만으로 구현        | 확장 동등성               |
| B12 | 외부 효과가 격리 월드에서 차단됨             | 효과 격리                |
| B13 | 실행 중 Intent 변경 및 재계획           | 생명주기                 |
| B14 | AI가 의미 조회만으로 적합한 기능 탐색         | Capability Discovery |

## **54. 정량적 성능 목표**

아래 수치는 현재 측정 결과가 아니라 초기 검증을 위한 잠정 목표입니다. 실제 기준은 기존 엔진의 Baseline을 측정한 뒤 조정해야 합니다.

| 지표                    | 초기 목표                  |
| --------------------- | ---------------------- |
| Intent 미사용 시 런타임 오버헤드 | 1% 이내                  |
| 기존 직접 함수 호출 성능        | 기존 대비 유의미한 저하 없음       |
| Capability 검색         | 10,000개 기준 p95 20ms 이내 |
| Intent 선언 및 검증        | 단순 의도 기준 p95 1ms 이내    |
| 구조화된 IR 왕복 변환         | 지원 노드 의미 보존 100%       |
| 선언된 권한 위반 실행          | 0건                     |
| 필수 제약 위반 승인           | 0건                     |
| 정적 Effect 분석의 미분류 효과  | Unknown으로 명시           |
| 동일 의미의 표현 추가          | 도메인 로직 수정 없이 가능        |
| 사용자 정의 위젯             | 공개 기능만으로 구현 가능         |

AI 기반 Planner의 실행 시간은 모델, 작업 복잡도, 외부 환경에 따라 달라지므로 일반적인 Runtime 연산과 동일한 성능 기준으로 평가하지 않습니다.

## **55. AI Native 창작 생산성 벤치마크**

이 아키텍처는 결국 AI가 높은 품질의 결과물을 더 빠르고 안정적으로 만들어낼 수 있도록 하기 위한 것입니다.

따라서 기존 Everlight와 새로운 Interface & Intent Architecture를 동일한 작업으로 비교해야 합니다.

비교 실험 설계

**Baseline**

기존 코드 및 API 중심 작업

코드 탐색

구현

실행 및 수정

**Proposed**

의미 및 의도 기반 작업

Capability 조회

Intent 및 Plan

검증 및 실행

공통 측정 항목

작업 완료 시간

토큰 사용량

도구 호출 수

첫 실행 성공률

수정 반복 횟수

최종 결과 품질

인간 개입 횟수

요구사항 충족률

동일한 모델, 동일한 요구사항, 동일한 작업 예산과 실행 환경을 사용하고 여러 차례 반복 측정해야 합니다.

목표는 단순히 토큰 사용량을 줄이는 것이 아니라 **동일한 비용에서 더 높은 품질과 표현력을 확보하는 것**입니다.

# **Part XIV. 위험 요소 및 설계 제한**

## **56. 예상되는 위험**

| 위험            | 대응 방안                       |
| ------------- | --------------------------- |
| 과도한 추상화       | 최소 수직 구현부터 검증               |
| Intent 사용 강제  | 직접 실행 경로 유지                 |
| 메타데이터 유지보수 증가 | 기존 IR에서 자동 추출               |
| 거대한 중앙 실행 시스템 | 독립 시스템과 명시적 의존성 유지          |
| AI 계획의 불확실성   | 구조 검증 및 효과 검증               |
| 목표의 모호성       | 평가 가능한 목표와 명시적 제약           |
| 자동 재계획 무한 반복  | 시간, 비용, 횟수 예산               |
| UI와 도메인 결합    | Observation 및 Capability 분리 |
| 멀티 월드 자원 소비   | 격리, 예산, 선택적 시뮬레이션           |
| 의도 충돌         | Revision 및 Effect 기반 검증     |
| 의미 체계의 과도한 확장 | 도메인별 확장과 최소 공통 계약           |
| 기존 시스템 중복 구현  | 기존 합성 및 실행 모델 우선 재사용        |

## **57. 명시적인 비목표**

이번 제안이 다음을 의미하지는 않습니다.

- 모든 시스템을 AI 에이전트로 구현하는 것.
- 모든 함수 호출을 Intent로 변환하는 것.
- 모든 UI를 자동 생성하는 것.
- 모든 의도를 자동으로 해결하는 범용 Planner를 만드는 것.
- 기존 렌더링, GAS, ECS, 입력 시스템을 대체하는 것.
- GUI, CLI, MCP의 표현 방식을 강제로 동일하게 만드는 것.
- 모든 시스템을 중앙 런타임에 종속시키는 것.
- 자연어로 선언한 모든 목표의 충족을 보장하는 것.

이러한 비목표를 명시해야 기존 Everlight의 단순성과 독립성을 유지할 수 있습니다.

## **58. 아키텍처 대안 비교**

| 평가 기준      | 전통적 UI 중심 | 범용 Intent 중심 | 제안하는 선택적 의미·의도 계층 |
| ---------- | --------- | ------------ | ----------------- |
| 초기 구현 비용   | 낮음        | 매우 높음        | 중간                |
| 단순 작업의 편의성 | 높음        | 낮아질 수 있음     | 높음                |
| AI의 구조적 이해 | 제한적       | 높음           | 높음                |
| 표현 독립성     | 제한적       | 높음           | 높음                |
| 기존 엔진 호환성  | 높음        | 낮아질 수 있음     | 높음                |
| 실행 제어      | 직접적       | 간접적          | 선택 가능             |
| 성능 예측 가능성  | 높음        | Planner에 의존  | 직접 실행 시 높음        |
| 확장성        | 위젯 구조에 의존 | 목표 표현력에 의존   | 기존 합성과 의미 모델에 기반  |

Everlight에는 모든 것을 Intent 중심으로 재구성하는 방식보다, 기존 엔진 위에 **선택적으로 사용할 수 있는 의미 및 의도 계층을 추가하는 방식**이 적합하다고 판단합니다.

# **Part XV. 최종 설계 방향**

## **59. Everlight의 핵심 철학 재정립**

Declarative

**무엇이 존재해야 하는지 선언한다.**

Composable

**독립적인 역량을 자연스럽게 합성한다.**

Semantic

**존재하는 것과 행동하는 것의 의미를 표현한다.**

Intent-aware

**무엇을 이루고자 하는지 선언한다.**

Discoverable

**가능한 역량과 의미를 탐색한다.**

Observable

**상태, 의도, 실행, 결과를 관측한다.**

Representation-independent

**의미를 원하는 매체와 공간에 표현한다.**

Actor-independent

**인간, AI, 시스템이 공통된 의미를 소비한다.**

Verifiable

**실행과 목표 달성 여부를 독립적으로 검증한다.**

## **60. 궁극적인 큰 그림**

**Human**

**AI**

**System**

**Shared Semantic Space**

State · Meaning · Capability · Observation

**Intent**

무엇을 원하는가

**Representation**

어떻게 인지하는가

**Composable IR**

Declaration · Expression · Plan · Effect

Gameplay

Rendering

Physics

Backend

Simulation

Editor

# **Everlight**

Declarative & Composable Creative Runtime

이 큰 그림에서 UI는 더 이상 별개의 시각적 기능에 머무르지 않습니다.

의미를 표현하는 수단이고, 의도를 전달하는 수단이며, 인간과 AI가 공동으로 시스템을 조작하는 접점입니다.

Intent 또한 AI 전용 기능이 아니라 게임플레이, 렌더링, 시뮬레이션, 백엔드, 테스트, 에디터가 선택적으로 활용할 수 있는 범용적인 의미 모델이 됩니다.

## **최종 결론**

이번 제안에서 가장 가치 있는 변화는 새로운 UI 기능이나 Planner를 추가하는 것이 아닙니다.

엔진이 다루는 대상 자체를 확장하는 것입니다.

| 기존 설계 대상 | 확장된 설계 대상    |
| -------- | ------------ |
| 데이터      | 데이터와 의미      |
| 함수       | 함수와 역량       |
| 상태       | 상태와 관측       |
| 실행       | 실행과 의도       |
| 결과       | 결과와 목표 충족 여부 |
| UI       | 의미와 의도의 표현   |
| 사용자      | 인간, AI, 시스템  |
| 에디터      | 공동 창작 환경     |

기존 Everlight의 핵심 철학은 유지합니다.

> 수천 개의 기능을 가진 엔진보다, 수천 개의 기능을 자연스럽게 만들어낼 수 있는 엔진.

그리고 이번 제안을 통해 세 가지 원칙을 추가할 것을 권장합니다.

> 의미는 표현 수단에 종속되지 않는다.
>
> 의도는 실행 방법에 종속되지 않는다.
>
> 인간과 AI는 동일한 의미 공간에서 각자의 방식으로 창작하고 상호작용할 수 있어야 한다.

실제 구현에 앞서 기존 horizon의 IR, Capability Discovery, 반응형 컨텍스트, 실행 계획, Effect 분석 구조를 검토해야 합니다. 이번 제안에서는 해당 코드의 현재 구현 상태를 확인하지 않았으며, API 명칭과 패키지 책임, 성능 목표는 설계상의 가설로 제시했습니다.

가장 먼저 검증할 것은 새로운 시스템의 규모가 아니라 **기존 엔진의 최소한의 확장만으로 의도를 일급 시민으로 만들 수 있는가**입니다.

그것이 가능하다면 Everlight의 기존 아키텍처가 가진 범용성과 합성 가능성을 입증하는 중요한 사례가 될 것입니다.