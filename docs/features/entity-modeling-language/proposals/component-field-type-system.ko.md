# Everlight Component · Field · Type System 설계안

## 1. 설계 철학

**게임 세계의 모든 상태와 구조는 선언할 수 있고, 선언의 모든 구성 요소는 다시 합성할 수 있어야 한다.**

동일한 합성 원리를 게임플레이, 물리, 렌더링, 애니메이션, AI, 오디오, UI, 네트워크 등 모든 도메인에 적용한다.

컴포넌트의 논리적 구조는 도메인의 의미를 표현하며, 컴파일러와 런타임이 효율적인 데이터 배치와 실행 방법을 결정한다.

아래 API는 이를 위한 설계안이다.

---

## 2. 핵심 개념

| 개념 | 정의 |
|---|---|
| **Entity** | 세계에 존재하는 식별 가능한 개체 |
| **Component** | 엔티티에 합성되는 독립적인 의미와 상태의 단위 |
| **Field** | 구조화된 데이터 안에서 이름을 가진 값의 선언 |
| **Type** | 값의 구조, 의미, 유효한 연산을 정의하는 선언 |
| **Initializer** | 상태의 초기값을 결정하는 선언 |
| **Constraint** | 상태가 만족해야 하는 조건 |
| **System** | 상태와 관계를 대상으로 실행하는 동작의 선언 |
| **Composition** | 이러한 요소들을 결합하는 공통 연산 |

```mermaid
flowchart TD
    E[Entity] --> C[Component]
    C --> T[Type]
    C --> F[Field]
    C --> K[Constraint]
    F --> T
    F --> I[Initializer]
    F --> K
    T --> P[Primitive]
    T --> S[Struct]
    T --> U[Union]
    T --> A[Collection]
    S --> F
    U --> T
    A --> T
```

---

# 3. Type System

타입은 데이터의 구조와 의미를 선언하는 독립적인 합성 단위다.

### 3.1 원시 타입

```typescript
boolean()
integer()
number()
string()
```

### 3.2 의미적 타입

원시 타입에 단위와 제약을 합성하여 도메인 고유의 타입을 정의할 수 있다.

```typescript
const Length = defineType('Length',
    number(),
    meters()
)

const Mass = defineType('Mass',
    number(),
    kilograms(),
    positive()
)
```

길이와 질량은 서로 다른 의미를 갖는다. 컴파일러는 호환되지 않는 연산과 연결을 검증한다.

### 3.3 구조화된 타입

```typescript
const Vector3 = defineType('Vector3',
    struct(
        field('x', number()),
        field('y', number()),
        field('z', number())
    )
)
```

타입 내부에서도 동일한 필드 선언과 합성 원리를 사용한다.

### 3.4 복합 타입

```typescript
array(Vector3)
map(string(), number())
set(EntityRef)
optional(Vector3)

enumeration('idle', 'walking', 'running')

union(
    variant('sphere', Sphere),
    variant('box', Box),
    variant('capsule', Capsule)
)
```

### 3.5 타입의 종류

| 종류 | 활용 |
|---|---|
| Primitive | 숫자, 문자열, 불리언 |
| Semantic | 길이, 질량, 시간, 온도 |
| Struct | 벡터, 색상, 변환 |
| Enum | 이동 상태, 재질 종류 |
| Union | 충돌 형상, AI 상태 |
| Array / Set / Map | 인벤토리, 개체군 |
| Reference | 엔티티, 에셋, 리소스 |
| Optional | 값의 존재 여부 |

모든 타입은 정의하고, 합성하고, 재사용하고, 확장할 수 있어야 한다.

---

# 4. Field

Field는 이름을 가진 데이터의 선언이다.

```typescript
field(id, ...parts)
```

각 속성은 필요한 경우 자유롭게 합성한다.

```typescript
field('name',
    string(),
    immutable()
)
```

```typescript
field('health',
    number(),
    min(0),
    defaultValue(100)
)
```

```typescript
field('temperature',
    number(),
    celsius(),
    replicated()
)
```

초기화, 제약, 관측, 복제 등은 독립적인 선언이다. 각 속성의 의미가 독립적이라면 합성 순서에 의존하지 않는다.

### 초기화 역시 합성한다

```typescript
field('health',
    number(),
    initialize(
        multiply(ref('vitality'), 10)
    )
)
```

초기화의 원천도 다양하게 표현할 수 있다.

- 상수
- 계산식
- 생성 시 전달받는 값
- 시드 기반 난수
- 다른 필드의 상태
- 외부 데이터
- 저장된 상태

초기값이 선언되지 않은 필드는 생성 시점에 값을 공급받거나, 명시적으로 선택 가능한 상태로 정의할 수 있다.

---

# 5. Component

Component는 엔티티에 부여할 수 있는 독립적인 도메인 의미와 상태의 합성 단위다.

```typescript
component(id, ...parts)
```

## 5.1 단일 값 컴포넌트

```typescript
component('Name', string())

component('Alive', boolean())

component('Temperature', TemperatureType)
```

## 5.2 다중 필드 컴포넌트

```typescript
component('Health',
    field('current', number()),
    field('maximum', number()),
    field('regeneration', number())
)
```

## 5.3 복합 객체 컴포넌트

```typescript
component('Transform',
    field('position', Vector3),
    field('rotation', Quaternion),
    field('scale', Vector3)
)
```

## 5.4 컬렉션 컴포넌트

```typescript
component('Inventory',
    field('items', array(ItemStack)),
    field('capacity', integer())
)
```

## 5.5 태그 컴포넌트

```typescript
component('PlayerControlled')
component('Destructible')
component('Invincible')
```

컴포넌트의 존재 자체가 세계의 의미를 표현할 수도 있다.

## 5.6 컴포넌트 단위의 제약

제약은 개별 필드와 컴포넌트 전체에 적용할 수 있다.

```typescript
component('Health',
    field('current', number(), min(0)),
    field('maximum', number(), positive()),

    constraint(
        atMost(
            ref('current'),
            ref('maximum')
        )
    )
)
```

제약이 위반되었을 때 변경을 거부하거나 값을 보정하는 정책도 명시적으로 합성한다.

---

# 6. 합성의 재귀성

**모든 계층에서 동일한 합성 원리를 사용한다.**

```typescript
const NonNegative = compose(
    number(),
    min(0)
)

const Resource = compose(
    field('current', NonNegative),
    field('maximum', NonNegative)
)

const Health = component('Health',
    Resource,
    field('regeneration', NonNegative)
)

const Mana = component('Mana',
    Resource
)
```

이를 다시 엔티티에 합성할 수 있다.

```typescript
const Humanoid = compose(
    Transform,
    Health,
    Mana,
    Collider,
    Animator
)

const Soldier = entity('Soldier',
    Humanoid,
    Equipment,
    Combat,
    Navigation
)
```

합성된 정의는 다시 탐색하고, 일부를 교체하고, 제거하고, 확장하고, 저장할 수 있어야 한다.

이때 중복된 타입이나 필드 정의에는 명시적인 충돌 해결 규칙을 적용한다.

---

# 7. 모든 엔진 도메인에 적용

## Physics

```typescript
component('Collider',
    field('shape', Shape),
    field('material', PhysicsMaterial),
    field('isTrigger', boolean()),
    field('layer', CollisionLayer)
)
```

## Rendering

```typescript
component('Light',
    field('color', Color),
    field('intensity', LuminousIntensity),
    field('shape', LightShape),
    field('shadow', ShadowSettings)
)
```

## Audio

```typescript
component('AudioSource',
    field('clip', assetRef(AudioClip)),
    field('volume', Normalized),
    field('attenuation', AttenuationCurve)
)
```

## AI

```typescript
component('Agent',
    field('perception', Perception),
    field('goals', array(Goal)),
    field('behavior', Behavior),
    field('memory', AgentMemory)
)
```

## Gameplay

```typescript
component('Skill',
    field('cost', ResourceCost),
    field('cooldown', Duration),
    field('target', TargetSelector),
    field('effect', Effect)
)
```

모든 도메인은 자신만의 의미와 타입을 정의하지만 동일한 선언 구조와 합성 연산을 사용한다.

---

# 8. 컴파일러와 런타임

선언된 논리적 구조를 보존하면서 실행 환경에 적합한 데이터 구조로 변환한다.

```mermaid
flowchart TD
    A["Domain Types & Components"] --> B["Composition"]
    B --> C["Game IR"]
    C --> D["Semantic Compiler"]
    D --> V["타입·참조·제약·의존성 검증"]
    V --> O["Game Optimizer"]
    O --> P["Physical Execution Plan"]
    P --> JS["JavaScript"]
    P --> WASM["WASM"]
    P --> N["Native / Bevy"]
    P --> GPU["GPU Compute"]
```

예를 들어 `Position`은 논리적으로 하나의 구조화된 컴포넌트다.

컴파일러는 실행 특성에 따라 이를 다음과 같이 배치할 수 있다.

```text
SoA
 ├─ x: [x₁, x₂, x₃, ...]
 ├─ y: [y₁, y₂, y₃, ...]
 └─ z: [z₁, z₂, z₃, ...]
```

다른 타입은 Chunk, 문자열 테이블, 리소스 핸들, GPU Buffer 등으로 표현할 수 있다.

이 방식은 풍부한 도메인 표현력과 높은 캐시 지역성을 동시에 추구할 수 있게 한다.

---

## 9. 핵심 설계 원칙

1. **Component는 도메인 의미의 단위다.**
2. **Field는 이름을 가진 데이터 선언의 단위다.**
3. **Type은 값의 구조와 의미를 정의한다.**
4. 초기화와 제약은 독립적으로 합성한다.
5. 원시 타입부터 복합 도메인 기능까지 동일한 합성 원리를 적용한다.
6. 모든 합성 결과는 다시 합성할 수 있어야 한다.
7. 논리적 데이터 구조와 물리적 메모리 배치는 독립적으로 발전할 수 있어야 한다.
8. 모든 엔진 도메인은 동일한 타입 시스템, 검증 체계, 확장 체계를 공유한다.

**이 설계가 발전하면 Everlight의 Type System 자체가 게임 개발에 필요한 도메인 지식을 축적하는 기반이 됩니다.** SDK나 런타임을 확장할 때도 그동안 정의한 타입과 컴포넌트를 지속적으로 재사용할 수 있습니다.