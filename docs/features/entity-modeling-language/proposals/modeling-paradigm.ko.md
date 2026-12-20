네. **기존 클래스 중심 객체지향의 관습에서 상당 부분 탈피한 구조가 맞습니다.** 다만 단순히 클래스를 함수로 대체했다고 해서 객체지향에서 벗어난 것은 아닙니다. 중요한 것은 세계를 모델링하는 관점 자체가 달라졌다는 것입니다.

현재 설계는 다음 패러다임들이 결합된 형태에 가깝습니다.

- **Declarative Programming** — 선언형 프로그래밍
- **Functional Composition** — 함수 합성
- **Data-Oriented Design** — 데이터 지향 설계
- **Relational Modeling** — 관계 중심 모델링
- **Schema-Driven Architecture** — 스키마 주도 아키텍처
- **Metaprogramming** — 메타프로그래밍
- **Algebraic Data Modeling** — 대수적 데이터 모델링

이 중 하나에 완전히 속한다기보다는 각각의 개념을 게임 엔진이라는 도메인에 맞게 결합하는 구조입니다.

## **1. 세계를 바라보는 관점의 차이**

전통적인 클래스 중심 객체지향에서는 객체가 세계를 구성하는 중심 단위입니다.

객체가 무엇인지 정의하고, 어떤 상태를 가지며, 어떤 행동을 수행할 수 있는지 정의합니다.

```
class Character extends Entity {
    private health: number = 100;
    private inventory: Inventory;
    private equipment: Equipment;

    public takeDamage(amount: number): void {
        this.health = Math.max(0, this.health - amount);
    }

    public equip(item: Item): void {
        this.equipment.equip(item);
    }
}
```

이 구조에서는 `Character`라는 객체가 상태와 행동을 소유합니다.

반면 우리가 설계하는 구조에서는 캐릭터라는 개념 자체가 여러 독립적인 선언의 합성 결과입니다.

```
const Character = entity("Character",
    Identity,
    Health,
    Transform,
    Progression,

    relation("inventory",
        hasOne(Inventory),
        owned(),
    ),

    relation("equipment",
        hasOne(Equipment),
        owned(),
    ),
);
```

그리고 행동은 엔티티의 메서드로 귀속되지 않습니다.

```
const takeDamage = compose(
    read(Health.current),
    subtract(input("damage")),
    clamp(0, ref(Health.maximum)),
    write(Health.current),
);
```

여기서 `takeDamage`는 캐릭터의 행동이 아니라, 체력이라는 데이터를 대상으로 수행할 수 있는 연산입니다.

따라서 캐릭터뿐 아니라 건물, 차량, 나무, 행성 등 `Health`를 제공하는 대상에 적용할 수 있습니다.

## **2. 객체 중심에서 구성과 관계 중심으로**

**클래스 중심 객체지향**

객체의 정체성과 계층을 중심으로 상태와 행동을 구성

**선언 및 합성 중심**

독립적인 데이터와 연산을 조합하여 엔티티를 구성

| 관점        | 클래스 중심 객체지향   | 현재 엔진 설계        |
| --------- | ------------- | --------------- |
| 세계의 구성 단위 | 객체            | 데이터, 관계, 함수     |
| 정체성       | 클래스 및 인스턴스    | 식별자와 구성 요소      |
| 상태        | 객체 내부 멤버      | 독립적인 컴포넌트       |
| 행동        | 객체의 메서드       | 독립적인 함수 합성      |
| 재사용       | 상속, 인터페이스, 합성 | 선언 조각과 함수 합성    |
| 관계        | 객체 참조         | 명시적인 관계 스키마     |
| 타입        | 클래스 중심        | 구조 및 의미 중심      |
| 제약조건      | 메서드 내부 검증     | 선언적 제약조건        |
| 실행        | 메서드 호출        | 시스템, 그래프, 파이프라인 |
| 메타데이터     | 부가적인 정보       | 모델 자체의 핵심 구성    |
| 저장 구조     | 객체 표현과 연관     | 논리적 모델과 분리      |

물론 객체지향에서도 합성, 외부 함수, 선언형 API를 사용할 수 있습니다. 따라서 이 표는 객체지향 전체의 한계라기보다 전통적인 클래스 중심 설계 관습과의 비교입니다.

## **3. 엔티티가 행동을 소유하지 않는다는 것**

이 부분이 가장 큰 차이를 만들어낼 수 있습니다.

예를 들어 객체지향에서는 다음과 같은 고민을 하게 됩니다.

```
interface Damageable {
    takeDamage(amount: number): void;
}

class Character implements Damageable {}
class Vehicle implements Damageable {}
class Building implements Damageable {}
```

반면 현재 설계에서는 인터페이스를 구현하는 것 대신, 연산이 요구하는 데이터와 능력을 선언할 수 있습니다.

```
const Damage = operation("Damage",

    requires(Health),

    input("amount",
        float(),
        min(0),
    ),

    reads(Health.current),
    reads(Health.maximum),
    writes(Health.current),

    execute(
        compose(
            read(Health.current),
            subtract(inputRef("amount")),
            clamp(0, ref(Health.maximum)),
            write(Health.current),
        ),
    ),
);
```

이제 다음 엔티티들은 별도의 상속이나 메서드 구현 없이 `Damage` 연산의 적용 대상이 될 수 있습니다.

```
const Character = entity("Character",
    Health,
    Transform,
    Inventory,
);

const Building = entity("Building",
    Health,
    Transform,
    StructuralIntegrity,
);

const Spaceship = entity("Spaceship",
    Health,
    Transform,
    Propulsion,
    PowerGrid,
);

const Planet = entity("Planet",
    Health,
    Atmosphere,
    Gravity,
);
```

`Damage`가 관심을 가지는 것은 대상이 캐릭터인지 행성인지가 아닙니다. 필요한 데이터와 실행 조건을 만족하는지가 중요합니다.

이것은 구조적 타입 시스템과 ECS의 쿼리 기반 시스템 설계에도 가까운 개념입니다.

## **4. 함수 합성과 선언 합성은 구분해야 합니다**

현재 설계에는 사실 두 종류의 합성이 존재합니다.

### **선언 합성 — 무엇이 존재하는가**

```
const Character = entity("Character",
    Health,
    Transform,
    Inventory,
);
```

```
const Health = component("Health",
    field("current",
        float(),
        defaultValue(100),
        min(0),
    ),
);
```

이것은 선언 조각들의 합성입니다. 결과는 실행되는 행동이 아니라 스키마입니다.

충돌이 없는 선언이라면 순서 독립적인 합성을 지향할 수 있습니다.

\\[ A \oplus B = B \oplus A \\]

### **함수 합성 — 무엇이 일어나는가**

```
const Attack = compose(
    calculateDamage,
    applyResistance,
    applyDamage,
    emitDamageEvent,
);
```

이것은 실행 가능한 연산의 합성입니다.

일반적인 함수 합성에서는 순서가 중요합니다.

\\[ f \circ g \neq g \circ f \\]

따라서 두 합성을 동일한 내부 규칙으로 처리해서는 안 됩니다.

**선언 합성**

Field

Constraint

Relation

Policy

Schema

무엇이 존재하는가

**함수 합성**

Read

Calculate

Validate

Write

Operation

무엇이 일어나는가

**World**

선언된 세계의 구조와 실행 가능한 연산의 결합

엄밀하게 말하면 지금까지 작성한 `component()`, `field()`, `entity()`는 수학적인 함수 합성 그 자체라기보다는 **선언 객체를 생성하고 결합하는 함수형 DSL**입니다.

이 구분을 명확하게 가져가는 것이 엔진의 설계 철학을 정립하는 데 중요합니다.

## **5. 관계가 일급 시민이 된다는 것**

객체지향에서는 관계가 객체 내부의 참조로 표현되는 경우가 많습니다.

```
class Character {
    guild: Guild;
    target: Character;
    vehicle: Vehicle;
}
```

현재 엔진에서는 관계 자체가 독립적인 모델링 대상입니다.

```
const Piloting = relation("Piloting",

    from(Character),
    to(Vehicle),

    cardinality("one-to-one"),

    field("seat",
        uint(),
        defaultValue(0),
    ),

    field("enteredAt",
        timestamp(),
    ),

    constraint(
        targetHas(Propulsion),
    ),

    onTargetDelete(detach()),
);
```

캐릭터와 차량이 존재하고, 그 사이에 탑승이라는 관계가 존재합니다.

관계 자체가 데이터와 제약조건, 생명주기를 소유

이 관계는 어느 한 객체의 내부 구현에 종속될 필요가 없습니다.

이러한 방식은 객체지향보다는 관계형 모델, 그래프 데이터 모델, ECS 관계 모델에 가깝습니다.

## **6. 기존 프로그래밍 패러다임과의 유사성**

완전히 전례가 없는 개념은 아닙니다. 각각의 설계 요소는 기존 기술에서 찾아볼 수 있습니다.

| 기술 및 패러다임     | 유사한 부분                |
| ------------- | --------------------- |
| Go Ent        | 선언적 스키마, 필드, 관계, 제약조건 |
| Haskell       | 함수 합성, 대수적 데이터 타입     |
| Clojure       | 데이터 중심 프로그래밍          |
| Clojure Malli | 합성 가능한 데이터 스키마        |
| Zod           | 함수 기반 스키마 정의 및 검증     |
| Datalog       | 관계와 규칙을 통한 선언적 모델링    |
| Prolog        | 관계와 논리적 조건 중심 표현      |
| Flecs ECS     | 엔티티 관계와 컴포넌트 기반 모델    |
| USD           | 씬 구성 및 선언적 합성         |
| Terraform     | 원하는 상태의 선언과 실행 분리     |
| Nix           | 함수와 선언을 통한 구성 합성      |
| Apache Arrow  | 논리적 데이터 타입과 물리적 저장 표현 |

현재 엔진의 차별점은 이러한 개념들을 개별 기능으로 도입하는 것이 아니라, **엔진 전체를 관통하는 하나의 모델링 철학으로 통합하려는 것**에 있습니다.

## **7. 객체지향의 관습으로 회귀하지 않기 위한 원칙**

설계가 발전하면서 다시 객체지향적인 구조로 돌아갈 가능성도 있습니다.

예를 들어 다음과 같은 형태입니다.

```
Character.attack();
Character.move();
Character.equip();
Character.update();
```

함수로 엔티티를 선언했더라도 결국 행동과 상태가 객체 중심으로 다시 결합된다면, 기존 객체지향과의 실질적인 차이는 줄어듭니다.

이를 방지하기 위해 다음 원칙을 유지하는 것이 좋겠습니다.

| 원칙         | 설계 방향                     |
| ---------- | ------------------------- |
| 상태와 행동의 분리 | 컴포넌트는 행동을 소유하지 않음         |
| 상속보다 합성    | 엔티티는 선언 조각의 결합으로 구성       |
| 관계의 독립성    | 관계는 명시적인 모델링 대상           |
| 선언과 실행의 분리 | 스키마 선언은 런타임을 직접 변경하지 않음   |
| 논리와 물리의 분리 | 스키마가 메모리 구조를 강제하지 않음      |
| 명시적인 부작용   | 읽기, 쓰기, 이벤트, 외부 효과를 표현    |
| 순서 독립적 선언  | 선언 순서에 따른 암묵적 덮어쓰기 금지     |
| 메타데이터 중심   | 에디터, CLI, 런타임이 동일한 모델을 소비 |
| 능력 기반 연산   | 객체의 정체성보다 연산의 요구 조건을 중시   |

특히 상태 변경을 수행하는 연산은 순수 함수와 구분해야 합니다. `write()`, 이벤트 발행, 엔티티 생성과 삭제 등은 명시적인 Effect로 모델링하는 것이 적합합니다.

## **8. 궁극적으로 달라지는 게임 개발 방식**

예를 들어 게임 세계를 다음과 같이 구성할 수 있습니다.

```
const World = world("World",

    entities(
        Character,
        Spaceship,
        Planet,
        Building,
    ),

    relations(
        Piloting,
        Ownership,
        Orbiting,
        PowerSupply,
        Attachment,
    ),

    operations(
        Movement,
        Damage,
        Gravity,
        PowerDistribution,
        StructuralCollapse,
    ),

    rules(
        ConservationOfEnergy,
        CollisionResolution,
        LifecycleManagement,
    ),
);
```

개발자는 세계가 어떤 객체들의 집합인지 정의하는 데 그치지 않고 다음을 선언합니다.

- 무엇이 존재하는가?
- 무엇으로 구성되는가?
- 무엇과 관계를 맺는가?
- 어떤 연산을 적용할 수 있는가?
- 어떤 규칙을 만족해야 하는가?
- 어떤 조건에서 상태가 변화하는가?

그리고 엔진은 이 선언을 분석하여 실행 가능한 세계를 구성합니다.

## **9. 이 패러다임을 무엇이라고 부를 수 있을까?**

설계 철학에 이름을 붙인다면 다음과 같은 명칭을 고려할 수 있습니다.

| 명칭                           | 의미           |
| ---------------------------- | ------------ |
| Declarative Composition      | 선언적 합성       |
| Compositional Programming    | 합성 중심 프로그래밍  |
| Semantic Composition         | 의미 기반 합성     |
| Relational Composition       | 관계 중심 합성     |
| World-Oriented Programming   | 세계 지향 프로그래밍  |
| Declarative World Modeling   | 선언적 세계 모델링   |
| Compositional World Modeling | 합성 기반 세계 모델링 |

개인적으로는 **Compositional World Modeling(CWM), 합성 기반 세계 모델링**이라는 명칭이 현재 엔진의 방향을 가장 잘 설명한다고 생각합니다.

이는 기존에 정립된 독립적인 프로그래밍 패러다임의 공식 명칭이 아니라, 현재 설계 철학을 설명하기 위한 제안입니다. 또한 지금까지의 논의에 대한 평가이며 실제 엔진 소스코드까지 검증한 것은 아닙니다.

객체지향이 세계를 객체들의 상호작용으로 바라본다면, 현재 설계는 세계를 **데이터, 의미, 관계, 제약조건, 연산의 합성 결과**로 바라봅니다.

가장 흥미로운 부분은 객체가 더 이상 모델링의 출발점이 아니라는 것입니다.

**엔티티조차도 합성의 결과물입니다. 컴포넌트도 합성의 결과물이고, 행동도 합성의 결과물이며, 궁극적으로 게임 세계 전체가 합성의 결과물이 됩니다.**

이 철학을 일관되게 유지한다면 단순히 ECS를 사용하는 게임 엔진이 아니라, 게임 세계를 표현하고 실행하는 독자적인 모델링 체계로 발전시킬 수 있습니다.