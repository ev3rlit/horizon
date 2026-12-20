게임에서 ORM 수준의 모델링 표현력을 검증하려면 단순한 `Transform`, `Health`보다는 **캐릭터, 장비, 인벤토리, 길드, 스킬, 퀘스트**처럼 다양한 관계와 생명주기를 가지는 도메인이 적합합니다.

특히 캐릭터와 장비를 중심으로 모델링하면 구조체, 배열, 참조, 일대일·일대다·다대다 관계, 소유권, 역참조, 파생 데이터, 복합 제약조건까지 대부분의 표현력을 검증할 수 있습니다.

여기서는 TypeScript 기반의 가상 DSL을 사용하겠습니다. ORM의 표현력을 가져오되, 관계형 데이터베이스에 종속되지 않는 게임 엔진의 메타데이터 모델을 전제로 합니다.

## **1. 게임 도메인 관계 모델**

| 엔티티       | 관계             | 검증할 표현력     |
| --------- | -------------- | ----------- |
| Player    | Character      | 일대다, 소유권    |
| Character | Inventory      | 일대일, 생명주기   |
| Character | Guild          | 다대일, 선택적 관계 |
| Character | Skill          | 다대다, 관계 데이터 |
| Character | Quest          | 다대다, 진행 상태  |
| Inventory | Item           | 일대다, 배타적 소유 |
| Equipment | Item           | 장착 슬롯, 유일성  |
| Item      | ItemDefinition | 정적 리소스 참조   |

## **2. Character 엔티티 모델링**

컴포넌트와 엔티티를 구분하되, 양쪽 모두 선언적 합성으로 구성합니다.

```
const Identity = component("Identity",

    field("id",
        uuid(),
        primaryKey(),
        generated(),
        immutable(),
    ),

    field("name",
        string(),
        minLength(2),
        maxLength(24),
        indexed(),
    ),
);
```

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

    computed("ratio",
        divide(ref("current"), ref("maximum")),
    ),

    computed("isDead",
        equal(ref("current"), 0),
    ),
);
```

```
const Progression = component("Progression",

    field("level",
        uint(),
        defaultValue(1),
        range(1, 100),
        indexed(),
    ),

    field("experience",
        uint64(),
        defaultValue(0),
    ),

    field("attributes",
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

이 컴포넌트들을 합성하여 엔티티를 구성합니다.

```
const Character = entity("Character",

    Identity,
    Health,
    Progression,
    Transform,

    relation("owner",
        belongsTo("Player"),
        inverse("characters"),
        required(),
        onDelete(cascade()),
    ),

    relation("inventory",
        hasOne("Inventory"),
        inverse("character"),
        owned(),
        required(),
    ),

    relation("equipment",
        hasOne("Equipment"),
        inverse("character"),
        owned(),
        required(),
    ),

    relation("guild",
        belongsTo("Guild"),
        inverse("members"),
        optional(),
        onDelete(detach()),
    ),

    relation("skills",
        manyToMany("Skill"),
        through("CharacterSkill"),
    ),

    relation("quests",
        manyToMany("Quest"),
        through("CharacterQuest"),
    ),

    persistent(),
    replicated(),
    inspectable(),
);
```

이것만으로도 일반적인 ECS보다 상당히 풍부한 모델링이 가능해집니다.

## **3. 관계 자체가 데이터를 가지는 엔티티**

게임에서는 단순히 두 엔티티가 연결되어 있다는 사실보다 **어떤 상태로 연결되어 있는가**가 더 중요한 경우가 많습니다.

캐릭터와 스킬의 관계가 대표적인 사례입니다.

관계가 독립적인 상태와 제약조건을 가지는 구조

```
const CharacterSkill = entity("CharacterSkill",

    relation("character",
        belongsTo("Character"),
        required(),
        onDelete(cascade()),
    ),

    relation("skill",
        belongsTo("Skill"),
        required(),
    ),

    field("level",
        uint(),
        defaultValue(1),
        range(1, 10),
    ),

    field("proficiency",
        float(),
        defaultValue(0),
        range(0, 1),
    ),

    field("learnedAt",
        timestamp(),
        defaultFactory(now()),
        immutable(),
    ),

    unique("character", "skill"),

    persistent(),
    replicated(),
);
```

동일한 스킬이라도 캐릭터마다 레벨과 숙련도가 다릅니다.

이 구조를 일반화하면 길드 가입 관계, 퀘스트 진행 관계, 진영 평판, 캐릭터 간 호감도, 거래 관계 등도 모두 동일한 방식으로 표현할 수 있습니다.

## **4. 인벤토리와 아이템 모델링**

이 도메인에서는 참조, 배열, 소유권, 유일성, 정적 데이터와 동적 데이터의 분리를 검증할 수 있습니다.

```
const Item = entity("Item",

    field("id",
        uuid(),
        primaryKey(),
        generated(),
    ),

    field("definition",
        assetRef("ItemDefinition"),
        required(),
        immutable(),
    ),

    field("quantity",
        uint(),
        defaultValue(1),
        min(1),
    ),

    field("durability",
        float(),
        defaultValue(1),
        range(0, 1),
    ),

    field("modifiers",
        array(
            struct(
                field("attribute",
                    enumRef("AttributeType"),
                ),

                field("operation",
                    enumOf("add", "multiply"),
                ),

                field("value",
                    float(),
                ),
            ),
        ),

        defaultValue([]),
        maxLength(8),
    ),

    relation("inventory",
        belongsTo("Inventory"),
        inverse("items"),
        optional(),
    ),

    persistent(),
);
```

```
const Inventory = entity("Inventory",

    relation("character",
        belongsTo("Character"),
        inverse("inventory"),
        required(),
        unique(),
    ),

    relation("items",
        hasMany("Item"),
        inverse("inventory"),
        owned(),
    ),

    field("capacity",
        uint(),
        defaultValue(100),
        range(1, 1000),
    ),

    computed("usedSlots",
        count(ref("items")),
    ),

    computed("remainingSlots",
        subtract(
            ref("capacity"),
            ref("usedSlots"),
        ),
    ),

    constraint(
        lessThanOrEqual(
            ref("usedSlots"),
            ref("capacity"),
        ),
    ),

    persistent(),
);
```

`usedSlots`와 `remainingSlots`는 실제로 저장하지 않아도 됩니다. 관계의 상태를 기반으로 계산되는 파생 데이터이기 때문입니다.

## **5. 장비 슬롯 모델링**

장비 시스템에서는 일반적인 ORM보다 게임 특화 제약조건이 필요합니다.

```
const Equipment = entity("Equipment",

    relation("character",
        belongsTo("Character"),
        required(),
        unique(),
    ),

    field("slots",
        map(
            enumOf(
                "head",
                "chest",
                "legs",
                "feet",
                "mainHand",
                "offHand",
            ),

            entityRef("Item"),
        ),

        defaultValue({}),
        uniqueValues(),
    ),

    constraint(
        all(
            ref("slots"),
            matchesEquipmentSlot(),
        ),
    ),

    constraint(
        all(
            ref("slots"),
            ownedBy(ref("character")),
        ),
    ),

    persistent(),
    replicated(),
);
```

여기서는 장착된 아이템이 캐릭터의 인벤토리에 계속 소속되고, 장비 슬롯은 해당 아이템을 참조하는 구조를 가정했습니다.

이렇게 하면 다음과 같은 게임 규칙도 메타데이터로 표현할 수 있습니다.

- 무기는 무기 슬롯에만 장착할 수 있다.
- 동일한 아이템을 여러 슬롯에 장착할 수 없다.
- 자신이 소유한 아이템만 장착할 수 있다.
- 양손 무기를 장착하면 보조 무기 슬롯은 비어 있어야 한다.
- 장착된 아이템을 제거하면 장착 참조도 해제해야 한다.

마지막 두 규칙은 별도의 컴포넌트 수준 제약과 참조 생명주기 정책으로 추가할 수 있습니다.

## **6. 최종적으로 생성되는 ORM 메타데이터**

지금까지의 선언 코드가 개발자가 작성하는 Source Schema라면, 엔진 내부에서는 이를 정규화된 메타데이터로 변환해야 합니다.

예를 들어 `Character` 엔티티를 컴파일한 결과는 다음과 같은 형태가 될 수 있습니다.

```
const CharacterMetadata: EntityMetadata = {
    kind: "entity",
    id: "game.Character",
    name: "Character",
    version: 1,

    components: {
        Identity: {
            schema: "game.Identity",
            required: true,
        },
        Health: {
            schema: "game.Health",
            required: true,
        },
        Progression: {
            schema: "game.Progression",
            required: true,
        },
        Transform: {
            schema: "engine.Transform",
            required: true,
        },
    },

    fields: {
        "Identity.id": {
            type: {
                kind: "primitive",
                name: "uuid",
            },

            primaryKey: true,
            generated: true,
            immutable: true,
        },

        "Health.current": {
            type: {
                kind: "primitive",
                name: "float32",
            },

            default: {
                kind: "literal",
                value: 100,
            },

            constraints: [
                {
                    kind: "gte",
                    operand: {
                        kind: "literal",
                        value: 0,
                    },
                },
                {
                    kind: "lte",
                    operand: {
                        kind: "fieldRef",
                        path: "Health.maximum",
                    },
                },
            ],
        },

        "Health.maximum": {
            type: {
                kind: "primitive",
                name: "float32",
            },

            default: {
                kind: "literal",
                value: 100,
            },

            constraints: [
                {
                    kind: "gt",
                    operand: {
                        kind: "literal",
                        value: 0,
                    },
                },
            ],
        },
    },

    relations: {
        owner: {
            kind: "belongsTo",
            target: "game.Player",
            inverse: "characters",

            cardinality: {
                min: 1,
                max: 1,
            },

            onTargetDelete: "cascade",
        },

        inventory: {
            kind: "hasOne",
            target: "game.Inventory",
            inverse: "character",

            cardinality: {
                min: 1,
                max: 1,
            },

            ownership: "owned",
        },

        guild: {
            kind: "belongsTo",
            target: "game.Guild",
            inverse: "members",

            cardinality: {
                min: 0,
                max: 1,
            },

            onTargetDelete: "detach",
        },

        skills: {
            kind: "manyToMany",
            target: "game.Skill",
            through: "game.CharacterSkill",

            cardinality: {
                min: 0,
                max: null,
            },
        },
    },

    computed: {
        "Health.ratio": {
            type: "float32",

            expression: {
                op: "divide",
                args: [
                    {
                        ref: "Health.current",
                    },
                    {
                        ref: "Health.maximum",
                    },
                ],
            },

            dependencies: [
                "Health.current",
                "Health.maximum",
            ],

            stored: false,
        },
    },

    indexes: {
        primary: {
            fields: ["Identity.id"],
            unique: true,
        },

        byName: {
            fields: ["Identity.name"],
            unique: false,
        },

        byLevel: {
            fields: ["Progression.level"],
            unique: false,
        },
    },

    policies: {
        persistence: {
            enabled: true,
        },

        replication: {
            enabled: true,
        },

        editor: {
            inspectable: true,
        },
    },
};
```

가독성을 위해 일부 필드와 관계는 생략한 메타데이터입니다.

중요한 것은 선언 함수들이 실행된 이후에는 함수의 호출 순서가 아니라 **정규화된 데이터 모델 자체가 남는다**는 것입니다.

이 메타데이터는 JSON으로 직렬화할 수도 있고, 에디터에서 직접 편집할 수도 있으며, 다른 프로그래밍 언어에서도 읽을 수 있습니다.

## **7. 메타데이터의 최상위 타입 구조**

궁극적으로 엔티티 메타데이터는 다음과 같은 구조를 가질 수 있겠습니다.

```
interface EntityMetadata {
    kind: "entity";

    id: SchemaId;
    name: string;
    version: number;

    components: Record<string, ComponentMetadata>;
    fields: Record<string, FieldMetadata>;
    relations: Record<string, RelationMetadata>;
    computed: Record<string, ComputedMetadata>;

    indexes: Record<string, IndexMetadata>;
    constraints: ConstraintMetadata[];

    policies: EntityPolicyMetadata;
    annotations: Record<string, unknown>;
}
```

필드 역시 독립적인 메타데이터 모델입니다.

```
interface FieldMetadata {
    id: FieldId;
    name: string;

    type: TypeMetadata;

    default?: DefaultMetadata;
    constraints: ConstraintMetadata[];

    semantic?: SemanticMetadata;
    storage?: StorageMetadata;
    replication?: ReplicationMetadata;
    editor?: EditorMetadata;

    annotations: Record<string, unknown>;
}
```

타입은 재귀적으로 구성할 수 있습니다.

```
type TypeMetadata =
    | PrimitiveType
    | StructType
    | ArrayType
    | TupleType
    | MapType
    | SetType
    | EnumType
    | VariantType
    | OptionalType
    | EntityReferenceType
    | ComponentReferenceType
    | FieldReferenceType
    | AssetReferenceType
    | FunctionReferenceType
    | GraphReferenceType
    | SemanticType;
```

이렇게 하면 새로운 타입을 추가하더라도 엔티티와 필드의 기본 선언 체계를 변경할 필요가 없습니다.

## **8. 일반 ORM보다 확장된 메타데이터**

일반적인 ORM과 비교하면 우리가 만들려는 엔진의 메타데이터는 다음과 같은 차이가 있습니다.

| 메타데이터      | 일반 ORM | 게임 엔진 |
| ---------- | ------ | ----- |
| 필드 타입      | 지원     | 지원    |
| 기본값        | 지원     | 지원    |
| 중첩 구조      | 지원 가능  | 지원    |
| 제약조건       | 지원     | 지원    |
| 관계         | 지원     | 지원    |
| 인덱스        | 지원     | 지원    |
| 복합키        | 지원     | 지원    |
| 생명주기       | 지원     | 지원    |
| 공간적 관계     | 제한적    | 지원    |
| 물리적 단위     | 제한적    | 지원    |
| GPU 메모리 정책 | —      | 지원    |
| ECS 저장 정책  | —      | 지원    |
| 네트워크 복제    | —      | 지원    |
| 에디터 표현     | 제한적    | 지원    |
| 실시간 파생 데이터 | 제한적    | 지원    |
| 함수 그래프 참조  | —      | 지원    |
| 애니메이션 바인딩  | —      | 지원    |
| 시간에 따른 변화  | 제한적    | 지원    |

ORM이라는 개념을 데이터베이스에 한정하지 않고, 게임 세계를 구성하는 데이터의 범용 모델링 체계로 확장하는 것입니다.

## **9. 메타데이터를 활용한 쿼리**

이 정도의 메타데이터를 확보했다면 Ent처럼 풍부한 쿼리 API도 생성할 수 있습니다.

```
query(Character,
    where("Health.current", greaterThan(0)),
    where("Progression.level", greaterThanOrEqual(50)),

    hasRelation("guild"),

    include("equipment"),
    include("inventory.items"),

    orderBy("Progression.level", descending()),

    limit(100),
);
```

공간적인 조건도 추가할 수 있습니다.

```
query(Character,

    withinSphere(
        ref("Transform.position"),
        vec3(100, 0, 200),
        radius(50),
    ),

    where("Health.isDead", equal(false)),

    hasRelation("equipment",
        where("slots.mainHand", exists()),
    ),
);
```

이러한 쿼리는 반드시 SQL로 변환될 필요가 없습니다.

엔진은 조건에 따라 ECS Archetype 검색, 관계 인덱스 검색, 공간 인덱스 검색, 메모리 필터링 등을 조합할 수 있습니다.

## **10. 게임 특화 관계의 확장**

개인적으로는 ORM의 `hasOne`, `hasMany`, `belongsTo`, `manyToMany`에서 끝내지 않고 게임에서 발생하는 다양한 관계를 표현할 수 있도록 확장하는 것이 좋겠습니다.

| 관계           | 게임 활용 사례       |
| ------------ | -------------- |
| Ownership    | 아이템 소유권        |
| Membership   | 길드, 파티, 진영     |
| Hierarchy    | 부모·자식 엔티티      |
| Attachment   | 무기, 차량, 탑승자    |
| Dependency   | 건물의 전력 공급      |
| Targeting    | 공격 대상, 추적 대상   |
| Binding      | 애니메이션, 셰이더 연결  |
| Spatial      | 공간 포함, 영역 소속   |
| Connectivity | 도로, 전력망, 파이프   |
| Constraint   | 물리 조인트         |
| Association  | 퀘스트, 스킬 습득     |
| Observation  | 감지, 시야, 관찰 대상  |
| Influence    | 중력장, 버프, 환경 효과 |
| Authority    | 네트워크 제어 권한     |

이것들을 전부 별도의 하드코딩된 관계 타입으로 구현할 필요는 없습니다. 기본 관계 모델에 의미와 정책을 합성하는 방식이 더 적합합니다.

```
relation("passengers",

    hasMany("Character"),

    semantic("attachment"),

    inverse("vehicle"),

    maxCardinality(4),

    onDelete(detach()),

    spatialBinding(
        ref("vehicle.seatTransforms"),
    ),
);
```

## **11. 게임적으로 더 흥미로운 모델링 사례**

캐릭터 외에도 다음 도메인들이 엔진의 표현력을 검증하기 좋습니다.

[Haynes Millennium Falcon Owners' Workshop Manual](https://images.openai.com/static-rsc-4/u5jWlFLILUjnXIUdNLKBRJ3chgkbk6xgvaseGjj9bslElkaASd3RqaSBk3V_nR5nhmjQSIbAbBrJjw4GZ9VAaTxqytOiI32XLfnq1CUsnMyLp_mms7KWpTAXtIuxM54NWhrX4QJyufXI2QMLRO35f702N1zkKY5MhuCUHcNThN4?purpose=inline)

**우주 함선**

함선, 원자로, 엔진, 격실, 승무원, 무장, 전력망의 관계. 소유권뿐 아니라 의존성 및 자원 흐름을 표현할 수 있습니다.

[Steam Community :: shapez](https://images.openai.com/static-rsc-4/wqVsFsBwITVU9_ztCWhEEMTderEQaaqmpif1tW-9r40BzAqtkO7iKnDkA_cIu7STNWXSWg_WQKhUpFQ-AAkwvwdt0SmD8yoNDWZMgz0O26xq1DEBCDYZAIhw-xpwh0-0UWGPSHJ8rB0Vo4lJudT8jBdTYjYtkI0A7ZC1kBM3J10?purpose=inline)

**공장 및 생산 시스템**

생산 시설, 자원, 컨베이어, 저장소, 전력 공급망. 방향성 관계와 순환 그래프를 검증하기 좋습니다.

[Cadbull Blog - CAD Drawings, AutoCAD Blocks & Architecture Resources](https://images.openai.com/static-rsc-4/zRZbFUyldaXm6ihK8eI6NZVkvsXQ3epaiMREh0dxJBA3zndBHXyKU2Dq88LkaDpqnEjg3iJKxSM7gTB6X5pnyu8c43HUs0JuK8oKBmwoW5B1LA0ZTdmCJeqZ1bqTrZ215l7gKSib8EqhPgr8Y-6mBBeHyGUhsgKhqN8bgAkCXC4?purpose=inline)

**파괴 가능한 건축물**

기둥, 벽체, 바닥, 연결부, 하중 전달 관계. 구조적 의존성과 연쇄적인 상태 변화를 표현할 수 있습니다.

[Eco - PC - Buy it at Nuuvem](https://images.openai.com/static-rsc-4/y2e_KFwvLg54UMLolIroiWLOBOSZUZm6I6p8wSLk3U9zh7hj1jDsPESQLQ2giymZ2q85npcr7ltqlNi-CHR15jQpXWZIGRAnsSfOwstlFzT5pTvjsZla96hpEkmp9vCQylBw-XYkZ_ALWKalKzW7M12iu-1KJoExS4RW9ugcm6k?purpose=inline)

**행성 및 생태계**

대기, 지형, 수자원, 기후, 생물군계. 공간적 관계, 시간적 변화, 물리량의 합성을 검증할 수 있습니다.

특히 우주 함선은 일반적인 ORM에서는 표현하기 어려운 게임 특화 관계를 상당히 많이 포함하고 있습니다.

## **12. 궁극적인 아키텍처**

Type

Field

Constraint

Relation

Expression

Policy

**Component Schema**

재사용 가능한 의미적 데이터 단위

**Entity Schema**

컴포넌트와 관계의 합성

**World Schema**

엔티티와 관계로 구성된 세계의 정의

**Schema Compiler**

정규화 · 검증 · 의존성 분석 · 메타데이터 생성

ECS

Query Engine

Persistence

Editor

Networking

CLI

Rendering

Validation

Reflection

다만 설계 단계에서 반드시 구분해야 할 것이 있습니다.

메타데이터로 제약조건을 선언할 수 있다는 것과 런타임에서 그 제약조건을 항상 보장할 수 있다는 것은 다릅니다. 여러 엔티티에 걸친 제약조건을 보장하려면 원자적 변경, 트랜잭션, 변경 전파, 검증 시점 등의 실행 정책이 추가로 필요합니다. 또한 위 API는 현재 엔진의 실제 소스코드를 검토한 결과가 아닌 개념 설계입니다.

제가 지향하고 싶은 것은 ORM보다 범위가 넓은 **Entity Modeling Language(EML)** 입니다.

ORM이 객체와 관계형 데이터베이스 사이의 매핑을 담당한다면, EML은 선언된 게임 세계와 다양한 런타임 표현 사이의 매핑을 담당합니다.

- 필드는 데이터의 의미적 단위
- 컴포넌트는 필드와 정책의 합성
- 엔티티는 컴포넌트와 관계의 합성
- 월드는 엔티티와 관계의 합성

모든 계층에서 동일한 합성 철학을 유지하는 것입니다.

결국 ECS도 이 모델을 실행하기 위한 하나의 저장 및 실행 전략으로 볼 수 있습니다. **ECS가 게임 세계의 표현력을 결정하는 것이 아니라, 선언된 게임 세계가 어떤 ECS 구조를 필요로 하는지 결정하는 방향**입니다.