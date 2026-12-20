네. 그 방식이 훨씬 자연스럽습니다.

**컴포넌트는 필드의 합성 결과이고, 필드는 타입·기본값·제약조건·메타데이터의 합성 결과**로 정의하는 것이 좋겠습니다.

선언의 순서 독립성을 유지하면서도, 관련된 정보는 하나의 선언 범위 안에 응집시키는 것입니다.

## **1. 필드 중심의 선언 구조**

기존에 제안했던 방식은 다음과 같습니다.

```
const Health = component("Health",
    field("current", float()),
    field("maximum", float()),

    defaultValue("current", 100),
    defaultValue("maximum", 100),

    constraint("current", min(0)),
    constraint("current", max(ref("maximum"))),
);
```

이 방식은 필드가 많아질수록 특정 필드의 전체 정의를 파악하기 어렵습니다.

다음과 같이 변경하는 것이 좋겠습니다.

```
const Health = component("Health",

    field("current",
        float(),
        defaultValue(100),
        min(0),
        max(ref("maximum")),
    ),

    field("maximum",
        float(),
        defaultValue(100),
        greaterThan(0),
    ),

    persistent(),
    replicated(),
);
```

`current`라는 필드가 무엇인지 이해하기 위해 다른 선언을 찾아볼 필요가 없습니다.

또한 필드 이름을 반복적으로 명시하지 않아도 됩니다.

## **2. 재귀적인 합성 구조**

이 원칙을 필드뿐 아니라 모든 선언 단위에 적용하면 좋겠습니다.

**Component**

**Field**

Type

Default Value

Constraints

Metadata

Storage Policy

Editor Policy

**Field**

독립적인 필드 선언 및 합성

**Relation**

관계 및 관계에 대한 제약조건 합성

**Component Policy**

컴포넌트 전체에 적용되는 정책

모든 선언 단위는 하위 선언 요소들의 합성으로 구성됩니다.

즉, 컴포넌트만 합성 가능한 것이 아니라 모든 선언 요소가 합성 가능한 구조입니다.

| 선언 단위      | 합성 대상                |
| ---------- | -------------------- |
| Component  | 필드, 관계, 정책, 제약조건     |
| Field      | 타입, 기본값, 제약조건, 메타데이터 |
| Struct     | 필드, 구조체 제약조건         |
| Array      | 원소 타입, 길이, 정렬, 중복 정책 |
| Reference  | 대상, 유효성, 생명주기 정책     |
| Relation   | 대상, 방향, 카디널리티, 관계 정책 |
| Constraint | 조건식, 오류 메시지, 검증 정책   |

## **3. 중첩 구조에서도 동일한 원칙 적용**

```
const Character = component("Character",

    field("name",
        string(),
        defaultValue("Unknown"),
        minLength(2),
        maxLength(24),
    ),

    field("stats",
        struct(
            field("strength",
                float(),
                defaultValue(10),
                min(0),
            ),

            field("agility",
                float(),
                defaultValue(10),
                min(0),
            ),

            field("intelligence",
                float(),
                defaultValue(10),
                min(0),
            ),
        ),
    ),
);
```

구조체 안의 필드도 일반 컴포넌트의 필드와 동일한 선언 체계를 사용합니다.

별도의 문법을 만들 필요가 없습니다.

## **4. 배열 자체와 배열 원소의 제약조건**

여기서 중요한 것은 제약조건이 적용되는 범위입니다.

```
const Inventory = component("Inventory",

    field("items",
        array(
            struct(
                field("item",
                    assetRef("Item"),
                    required(),
                ),

                field("quantity",
                    uint(),
                    defaultValue(1),
                    min(1),
                    max(999),
                ),
            ),

            maxLength(100),
            uniqueBy("item"),
        ),

        defaultValue([]),
        persistent(),
    ),
);
```

각각의 선언 범위가 명확합니다.

**field("items")**

필드 범위

**array()**

컬렉션 범위

**struct()**

item: AssetRef

required

quantity: uint

default: 1 · min: 1 · max: 999

maxLength(100)

uniqueBy("item")

defaultValue([])

persistent()

선언이 위치한 범위에 따라 적용 대상이 결정되는 구조입니다.

## **5. 필드 내부에서도 순서 독립성 유지**

다음 두 필드는 동일한 의미를 가져야 합니다.

```
field("current",
    float(),
    defaultValue(100),
    min(0),
    max(100),
);
```

```
field("current",
    max(100),
    min(0),
    defaultValue(100),
    float(),
);
```

타입조차 반드시 첫 번째 위치에 존재해야 할 필요는 없습니다.

물론 가독성을 위해 타입을 먼저 작성하는 컨벤션은 제공할 수 있습니다. 하지만 그것이 문법적인 제약일 필요는 없습니다.

이렇게 하려면 각각의 함수가 상태를 순차적으로 변경하는 것이 아니라 독립적인 선언 객체를 반환해야 합니다.

```
float()
// { kind: "type", type: "float" }

defaultValue(100)
// { kind: "default", value: 100 }

min(0)
// { kind: "constraint", operator: "gte", value: 0 }

max(100)
// { kind: "constraint", operator: "lte", value: 100 }
```

`field()`는 이 선언 객체들을 수집하고 합성합니다.

따라서 Ent의 메서드 체이닝 방식보다 순서 독립적인 가변 인자 합성 방식이 현재 엔진의 철학에 더 적합해 보입니다.

## **6. 필드의 속성도 재사용 가능하게 구성**

필드에 들어가는 선언 요소들의 조합을 재사용할 수도 있습니다.

```
const Normalized = fragment(
    float(),
    defaultValue(0),
    min(0),
    max(1),
);

const Networked = fragment(
    replicated(),
    observable(),
    dirtyTracked(),
);

const Percentage = fragment(
    float(),
    defaultValue(100),
    min(0),
    max(100),
    unit("%"),
);
```

이제 다음과 같이 사용할 수 있습니다.

```
const Material = component("Material",

    field("roughness",
        Normalized,
        defaultValue(0.5),
    ),

    field("metallic",
        Normalized,
    ),

    field("opacity",
        Percentage,
        Networked,
    ),
);
```

다만 여기서 `roughness`는 `Normalized`의 기본값 0과 기본값 0.5가 충돌합니다.

순서 독립성을 유지하려면 암묵적으로 덮어쓰지 않고, 명시적으로 재정의해야 합니다.

```
field("roughness",
    Normalized,
    override(defaultValue(0.5)),
);
```

또는 매개변수를 받는 선언 함수로 구성할 수도 있습니다.

```
const normalized = (initial = 0) => fragment(
    float(),
    defaultValue(initial),
    min(0),
    max(1),
);
```

```
const Material = component("Material",
    field("roughness", normalized(0.5)),
    field("metallic", normalized()),
    field("ambientOcclusion", normalized(1)),
);
```

개인적으로는 매개변수 기반 합성을 우선적으로 권장합니다. 재정의 충돌을 줄이면서 일반 함수의 재사용성도 그대로 활용할 수 있기 때문입니다.

## **7. 필드가 가질 수 있는 선언 속성**

궁극적으로는 다음 정도의 표현력을 제공할 수 있겠습니다.

| 분류     | 선언 함수                                      |
| ------ | ------------------------------------------ |
| 타입     | float, int, string, struct, array, variant |
| 초기값    | defaultValue, factory                      |
| 수치 제약  | min, max, range, step, precision           |
| 문자열 제약 | minLength, maxLength, pattern              |
| 컬렉션 제약 | unique, uniqueBy, maxLength, sorted        |
| 참조 제약  | required, nullable, weak, owned            |
| 변경 정책  | immutable, readonly, writeOnce             |
| 의미     | semantic, unit, tag, description           |
| 저장 정책  | persistent, transient, indexed             |
| 메모리 정책 | inline, indirect, aligned, hot, cold       |
| 네트워크   | replicated, authority, reliable, quantized |
| 반응성    | observable, dirtyTracked, reactive         |
| 에디터    | hidden, editable, slider, colorPicker      |
| 직렬화    | alias, deprecated, version                 |
| 사용자 정의 | validate, annotation, extension            |

이러한 선언 함수들도 엔진 사용자가 직접 정의하고 확장할 수 있어야 합니다.

## **8. 컴포넌트 범위의 제약조건도 필요**

모든 제약조건을 필드 내부에 넣는 것은 아닙니다.

여러 필드가 함께 만족해야 하는 조건은 컴포넌트 범위에서 선언하는 것이 적합합니다.

```
const Range = component("Range",

    field("start",
        float(),
        defaultValue(0),
    ),

    field("end",
        float(),
        defaultValue(100),
    ),

    constraint(
        lessThanOrEqual(
            ref("start"),
            ref("end"),
        ),
    ),
);
```

기준은 간단합니다.

**제약조건의 소유 범위와 선언 범위를 일치시키는 것입니다.**

개별 필드에 귀속되는 제약조건은 필드 내부에, 여러 필드의 관계에서 발생하는 제약조건은 상위 구조에 배치합니다.

## **9. 캔버스 에디터와의 연결**

이전에 구상했던 캔버스 기반 에디터에서도 이 구조는 자연스럽게 표현할 수 있습니다.

**Component Canvas**

Health

필드 노드 내부에서 타입과 제약조건을 편집하고, 필드 간 관계는 연결선으로 표현하는 개념

필드 하나가 독립적인 캔버스 오브젝트가 될 수 있고, 필요하다면 필드 내부의 선언 요소까지 확장하여 편집할 수 있습니다.

코드, 캔버스, 인스펙터, CLI는 동일한 스키마에 대한 서로 다른 표현 수단이 되는 것입니다.

## **10. 궁극적인 설계 원칙**

이번 논의를 통해 컴포넌트뿐 아니라 엔진 전체의 선언 체계에 적용할 수 있는 원칙이 정리됩니다.

- **Composition** — 모든 선언 단위는 하위 선언 요소를 합성할 수 있다.
- **Locality** — 관련된 정보는 동일한 선언 범위에 존재한다.
- **Order Independence** — 스키마 선언 순서는 의미에 영향을 주지 않는다.
- **Recursive Composition** — 합성된 결과물도 다시 합성할 수 있다.
- **Explicit Conflict Resolution** — 충돌은 암묵적으로 해결하지 않는다.
- **Extensibility** — 사용자도 새로운 선언 요소를 정의할 수 있다.
- **Declarative Purity** — 선언 함수는 런타임을 직접 변경하지 않는다.

현재 제안에서는 TypeScript 기반 DSL과 순서 독립적인 스키마 합성을 가정했습니다. 실제 엔진 코드에 대한 검증은 아직 하지 않았습니다.

결국 이 엔진에서 `component()`와 `field()`는 특별한 문법이라기보다, **서로 다른 범위의 선언 요소를 수집하고 합성하는 함수**라고 보는 것이 좋겠습니다.

이 원칙을 유지한다면 컴포넌트뿐 아니라 셰이더, 애니메이션, 렌더링 파이프라인, 물리 시스템, 게임 규칙에도 일관된 선언 체계를 적용할 수 있을 것입니다.