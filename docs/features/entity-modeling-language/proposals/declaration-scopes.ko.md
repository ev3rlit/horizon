엔티티와 컴포넌트를 선언하는 함수들을 **선언 범위(Scope)** 기준으로 분류하는 것이 좋겠습니다.

모든 선언 함수는 독립적인 선언 조각을 반환하며, 상위 선언 함수가 이를 합성하는 구조를 전제로 합니다. 필드 순서나 속성의 선언 순서는 의미에 영향을 주지 않습니다.

## **1. 핵심 선언 함수 — Core**

| 함수             | 역할            |
| -------------- | ------------- |
| `entity()`     | 엔티티 스키마 선언    |
| `component()`  | 컴포넌트 스키마 선언   |
| `field()`      | 필드 선언         |
| `relation()`   | 관계 선언         |
| `fragment()`   | 재사용 가능한 선언 조각 |
| `type()`       | 사용자 정의 타입     |
| `computed()`   | 파생 필드 선언      |
| `constraint()` | 복합 제약조건 선언    |
| `index()`      | 인덱스 선언        |
| `annotation()` | 사용자 정의 메타데이터  |

이 함수들이 전체 모델링 체계의 중심입니다.

## **2. 데이터 타입 — Types**

### **원시 타입**

| 함수                                               | 역할        |
| ------------------------------------------------ | --------- |
| `bool()`                                         | 논리값       |
| `int8()` / `int16()` / `int32()` / `int64()`     | 부호 있는 정수  |
| `uint8()` / `uint16()` / `uint32()` / `uint64()` | 부호 없는 정수  |
| `float16()` / `float32()` / `float64()`          | 부동소수점     |
| `string()`                                       | 문자열       |
| `bytes()`                                        | 바이너리 데이터  |
| `decimal()`                                      | 고정 정밀도 수치 |
| `uuid()`                                         | 범용 고유 식별자 |

### **구조 및 컬렉션 타입**

| 함수           | 역할               |
| ------------ | ---------------- |
| `struct()`   | 명시적인 필드로 구성된 구조체 |
| `object()`   | 객체 형태의 데이터       |
| `record()`   | 키 기반 레코드         |
| `tuple()`    | 위치 기반 고정 구조      |
| `array()`    | 배열               |
| `list()`     | 가변 길이 리스트        |
| `set()`      | 중복 없는 집합         |
| `map()`      | 키·값 컬렉션          |
| `buffer()`   | 연속적인 데이터 버퍼      |
| `tensor()`   | 다차원 데이터          |
| `optional()` | 값의 부재 허용         |
| `nullable()` | null 허용          |
| `union()`    | 여러 타입 중 하나       |
| `variant()`  | 식별 가능한 선택 타입     |
| `caseOf()`   | Variant의 개별 유형   |
| `enumOf()`   | 열거형              |
| `flags()`    | 비트 플래그           |
| `literal()`  | 특정 값으로 제한된 타입    |

### **수학 및 공간 타입**

| 함수                             | 역할    |
| ------------------------------ | ----- |
| `vec2()` / `vec3()` / `vec4()` | 벡터    |
| `mat2()` / `mat3()` / `mat4()` | 행렬    |
| `quaternion()`                 | 회전 표현 |
| `color()`                      | 색상    |
| `bounds()`                     | 공간 경계 |
| `ray()`                        | 광선    |
| `plane()`                      | 평면    |
| `sphere()`                     | 구체    |
| `curve()`                      | 곡선    |
| `gradient()`                   | 그라데이션 |
| `interval()`                   | 구간    |
| `duration()`                   | 시간 길이 |
| `timestamp()`                  | 시점    |

수학 및 공간 타입은 핵심 타입 시스템의 확장 패키지로 제공해도 됩니다.

## **3. 참조 타입 — References**

| 함수               | 역할            |
| ---------------- | ------------- |
| `entityRef()`    | 엔티티 참조        |
| `componentRef()` | 컴포넌트 참조       |
| `fieldRef()`     | 필드 참조         |
| `relationRef()`  | 관계 참조         |
| `schemaRef()`    | 스키마 참조        |
| `typeRef()`      | 타입 참조         |
| `assetRef()`     | 에셋 참조         |
| `resourceRef()`  | 런타임 리소스 참조    |
| `functionRef()`  | 함수 참조         |
| `graphRef()`     | 그래프 참조        |
| `eventRef()`     | 이벤트 참조        |
| `externalRef()`  | 외부 시스템 참조     |
| `self()`         | 현재 선언 대상 참조   |
| `ref()`          | 선언 범위 내 심볼 참조 |

참조는 특정 메모리 주소가 아니라 논리적인 식별자를 기반으로 표현하는 것이 좋겠습니다.

## **4. 초기화 — Initialization**

| 함수                 | 역할          |
| ------------------ | ----------- |
| `defaultValue()`   | 기본값         |
| `defaultFactory()` | 초기값 생성 함수   |
| `generated()`      | 자동 생성 정책    |
| `autoIncrement()`  | 순차적인 식별자 생성 |
| `initialize()`     | 초기화 연산 선언   |
| `required()`       | 값의 존재 요구    |

```
field("id",
    uuid(),
    generated(),
    immutable(),
);

field("health",
    float32(),
    defaultValue(100),
);
```

## **5. 제약조건 — Constraints**

### **수치 제약**

| 함수              | 역할        |
| --------------- | --------- |
| `min()`         | 최솟값       |
| `max()`         | 최댓값       |
| `range()`       | 허용 범위     |
| `greaterThan()` | 초과        |
| `lessThan()`    | 미만        |
| `equalTo()`     | 특정 값과 동일  |
| `notEqualTo()`  | 특정 값 제외   |
| `multipleOf()`  | 배수 제약     |
| `finite()`      | 유한한 수만 허용 |
| `precision()`   | 수치 정밀도    |

### **문자열 및 컬렉션 제약**

| 함수               | 역할           |
| ---------------- | ------------ |
| `length()`       | 고정 길이        |
| `minLength()`    | 최소 길이        |
| `maxLength()`    | 최대 길이        |
| `pattern()`      | 문자열 패턴       |
| `oneOf()`        | 허용 값 집합      |
| `noneOf()`       | 금지 값 집합      |
| `unique()`       | 유일성          |
| `uniqueBy()`     | 특정 필드 기준 유일성 |
| `uniqueValues()` | 컬렉션 값의 유일성   |
| `nonEmpty()`     | 빈 값 금지       |
| `sorted()`       | 정렬 상태 요구     |
| `validate()`     | 사용자 정의 검증    |

### **복합 제약**

| 함수               | 역할            |
| ---------------- | ------------- |
| `constraint()`   | 제약조건 선언       |
| `allOf()`        | 모든 조건 만족      |
| `anyOf()`        | 하나 이상의 조건 만족  |
| `exactlyOneOf()` | 정확히 하나의 조건 만족 |
| `not()`          | 조건 부정         |
| `implies()`      | 조건부 제약        |
| `forEach()`      | 모든 원소에 제약 적용  |
| `when()`         | 조건에 따른 제약     |
| `errorMessage()` | 검증 실패 메시지     |

```
component("Health",

    field("current",
        float32(),
        defaultValue(100),
        range(0, ref("maximum")),
    ),

    field("maximum",
        float32(),
        defaultValue(100),
        greaterThan(0),
    ),
);
```

## **6. 관계 — Relations**

이 부분은 기존 ORM의 풍부한 표현력을 적극적으로 활용할 수 있습니다.

### **관계 구조**

| 함수                 | 역할        |
| ------------------ | --------- |
| `from()`           | 관계의 출발 대상 |
| `to()`             | 관계의 도착 대상 |
| `hasOne()`         | 단일 대상 관계  |
| `hasMany()`        | 복수 대상 관계  |
| `belongsTo()`      | 소속 관계     |
| `manyToMany()`     | 다대다 관계    |
| `through()`        | 중간 관계 모델  |
| `inverse()`        | 역방향 관계    |
| `cardinality()`    | 관계의 카디널리티 |
| `minCardinality()` | 최소 연결 수   |
| `maxCardinality()` | 최대 연결 수   |

### **관계 특성**

| 함수              | 역할                |
| --------------- | ----------------- |
| `directed()`    | 방향성 관계            |
| `undirected()`  | 무방향 관계            |
| `symmetric()`   | 대칭 관계             |
| `transitive()`  | 추이적 관계            |
| `acyclic()`     | 순환 관계 금지          |
| `exclusive()`   | 배타적 관계            |
| `ordered()`     | 순서를 가지는 관계        |
| `polymorphic()` | 다양한 대상 타입 허용      |
| `targetHas()`   | 대상의 필수 컴포넌트 지정    |
| `sourceHas()`   | 출발 대상의 필수 컴포넌트 지정 |

### **소유권 및 생명주기**

| 함수                 | 역할               |
| ------------------ | ---------------- |
| `owned()`          | 소유 관계            |
| `shared()`         | 공유 관계            |
| `weak()`           | 약한 참조            |
| `strong()`         | 강한 참조            |
| `onSourceDelete()` | 출발 대상 삭제 정책      |
| `onTargetDelete()` | 도착 대상 삭제 정책      |
| `cascade()`        | 연쇄 삭제            |
| `detach()`         | 관계 해제            |
| `restrict()`       | 삭제 제한            |
| `setNull()`        | 참조 초기화           |
| `orphanRemoval()`  | 소유 관계가 사라진 대상 제거 |

```
relation("passengers",

    hasMany(Character),

    inverse("vehicle"),
    maxCardinality(4),

    semantic("transportation"),

    onSourceDelete(detach()),
);
```

## **7. 식별 및 인덱스 — Identity & Indexing**

| 함수                | 역할              |
| ----------------- | --------------- |
| `primaryKey()`    | 기본 식별키          |
| `compositeKey()`  | 복합 식별키          |
| `identity()`      | 논리적 정체성         |
| `namespace()`     | 이름 공간           |
| `stableId()`      | 변경되지 않는 스키마 식별자 |
| `indexed()`       | 필드 인덱스          |
| `index()`         | 단일 또는 복합 인덱스    |
| `uniqueIndex()`   | 유일 인덱스          |
| `hashIndex()`     | 해시 인덱스          |
| `rangeIndex()`    | 범위 검색 인덱스       |
| `spatialIndex()`  | 공간 검색 인덱스       |
| `relationIndex()` | 관계 검색 인덱스       |

```
entity("GuildMember",

    field("guild", entityRef(Guild)),
    field("character", entityRef(Character)),

    field("joinedAt",
        timestamp(),
        defaultFactory(now()),
    ),

    compositeKey("guild", "character"),

    index("byGuild", ref("guild")),
);
```

인덱스는 반드시 데이터베이스 인덱스를 의미하지 않습니다. ECS 검색, 공간 검색, 관계 탐색에도 활용할 수 있습니다.

## **8. 변경 및 접근 정책 — Mutability & Access**

| 함수               | 역할           |
| ---------------- | ------------ |
| `mutable()`      | 변경 가능        |
| `immutable()`    | 초기화 이후 변경 금지 |
| `readonly()`     | 외부 읽기 전용     |
| `writeOnce()`    | 한 번만 기록 가능   |
| `readable()`     | 읽기 허용 정책     |
| `writable()`     | 쓰기 허용 정책     |
| `access()`       | 접근 정책        |
| `atomic()`       | 원자적 접근 정책    |
| `observable()`   | 변경 관찰        |
| `tracked()`      | 변경 이력 추적     |
| `dirtyTracked()` | 변경 여부 추적     |

## **9. 파생 데이터 및 연결 — Derivation & Binding**

| 함수               | 역할             |
| ---------------- | -------------- |
| `computed()`     | 파생 필드          |
| `expression()`   | 계산 표현식         |
| `binding()`      | 값 연결           |
| `dependsOn()`    | 의존성 명시         |
| `cached()`       | 계산 결과 캐싱       |
| `lazy()`         | 지연 평가          |
| `eager()`        | 즉시 평가          |
| `reactive()`     | 의존 데이터 변경 시 갱신 |
| `materialized()` | 파생 결과를 실제 저장   |
| `invalidateOn()` | 캐시 무효화 조건      |

```
component("Health",

    field("current", float32(), defaultValue(100)),
    field("maximum", float32(), defaultValue(100), greaterThan(0)),

    computed("ratio",
        divide(ref("current"), ref("maximum")),
        cached(),
    ),

    computed("isDead",
        lessThanOrEqual(ref("current"), 0),
    ),
);
```

## **10. 의미 및 메타데이터 — Semantics**

이 영역은 엔진의 도메인 독립성을 확보하는 데 중요합니다.

| 함수                  | 역할            |
| ------------------- | ------------- |
| `semantic()`        | 데이터 또는 관계의 의미 |
| `unit()`            | 측정 단위         |
| `dimension()`       | 물리량의 차원       |
| `coordinateSpace()` | 좌표계           |
| `referenceFrame()`  | 기준 좌표계        |
| `tag()`             | 분류 태그         |
| `category()`        | 범주            |
| `description()`     | 설명            |
| `label()`           | 표시 이름         |
| `annotation()`      | 사용자 정의 메타데이터  |
| `extension()`       | 외부 확장 메타데이터   |

```
field("velocity",
    vec3(),
    semantic("velocity"),
    unit("m/s"),
    coordinateSpace("world"),
    defaultValue([0, 0, 0]),
);
```

`velocity`를 단순한 벡터가 아니라 의미와 단위를 가지는 데이터로 표현할 수 있습니다.

## **11. 저장 및 직렬화 — Persistence**

| 함수               | 역할         |
| ---------------- | ---------- |
| `persistent()`   | 영속 저장 대상   |
| `transient()`    | 일시적 데이터    |
| `serializable()` | 직렬화 허용     |
| `serializeAs()`  | 직렬화 표현 지정  |
| `codec()`        | 인코딩·디코딩 정책 |
| `versioned()`    | 버전 관리      |
| `version()`      | 스키마 버전     |
| `alias()`        | 대체 식별자     |
| `deprecated()`   | 사용 중단 예정   |
| `migrate()`      | 스키마 마이그레이션 |
| `snapshot()`     | 스냅샷 대상     |
| `compressed()`   | 압축 정책      |

## **12. 메모리 및 저장 구조 — Storage**

이 함수들은 필수 선언이 아닌 최적화 힌트 또는 명시적인 레이아웃 계약으로 제공하는 것이 좋습니다.

| 함수                | 역할           |
| ----------------- | ------------ |
| `storage()`       | 저장 방식 지정     |
| `inline()`        | 인라인 저장       |
| `indirect()`      | 간접 저장        |
| `packed()`        | 밀집 메모리 레이아웃  |
| `aligned()`       | 메모리 정렬       |
| `hot()`           | 빈번한 접근 데이터   |
| `cold()`          | 낮은 접근 빈도 데이터 |
| `columnar()`      | 열 기반 저장      |
| `rowBased()`      | 행 기반 저장      |
| `sparse()`        | 희소 저장        |
| `chunked()`       | 청크 기반 저장     |
| `sharedStorage()` | 공유 데이터 저장    |
| `gpuResident()`   | GPU 상주 데이터   |
| `cpuResident()`   | CPU 상주 데이터   |

## **13. 네트워크 — Replication**

| 함수                  | 역할           |
| ------------------- | ------------ |
| `replicated()`      | 복제 대상        |
| `authority()`       | 상태 변경 권한     |
| `reliable()`        | 신뢰성 있는 전송 정책 |
| `unreliable()`      | 비신뢰성 전송 허용   |
| `quantized()`       | 양자화          |
| `deltaEncoded()`    | 변경분 인코딩      |
| `replicationRate()` | 복제 빈도        |
| `interestManaged()` | 관심 영역 기반 복제  |
| `predicted()`       | 클라이언트 예측     |
| `reconciled()`      | 상태 재조정       |
| `interpolated()`    | 상태 보간        |

## **14. 에디터 표현 — Editor**

이전의 캔버스 기반 에디터에서도 공통적으로 활용할 수 있는 메타데이터입니다.

| 함수               | 역할           |
| ---------------- | ------------ |
| `inspectable()`  | 인스펙터 노출      |
| `editable()`     | 편집 가능        |
| `hidden()`       | 표시하지 않음      |
| `group()`        | 필드 그룹        |
| `displayOrder()` | UI 표시 순서     |
| `widget()`       | 사용자 정의 편집 위젯 |
| `slider()`       | 슬라이더         |
| `colorPicker()`  | 색상 선택        |
| `assetPicker()`  | 에셋 선택        |
| `entityPicker()` | 엔티티 선택       |
| `multiline()`    | 다중 행 입력      |
| `step()`         | 편집 단위        |
| `tooltip()`      | 도움말          |
| `visibleWhen()`  | 조건부 표시       |
| `editableWhen()` | 조건부 편집       |
| `preview()`      | 미리보기         |
| `icon()`         | 아이콘          |
| `port()`         | 그래프 연결 포트    |

여기서 `displayOrder()`는 에디터 표시 순서만 지정합니다. 필드의 논리적 순서나 메모리 레이아웃에는 영향을 주지 않습니다.

## **15. 합성 및 확장 — Composition**

| 함수              | 역할             |
| --------------- | -------------- |
| `fragment()`    | 재사용 가능한 선언 조각  |
| `merge()`       | 선언 조각 합성       |
| `include()`     | 다른 선언 포함       |
| `override()`    | 명시적인 선언 재정의    |
| `omit()`        | 특정 선언 제외       |
| `pick()`        | 필요한 선언 선택      |
| `rename()`      | 선언 이름 변경       |
| `extend()`      | 기존 선언 확장       |
| `instantiate()` | 매개변수화된 스키마 구체화 |
| `requires()`    | 필수 구성 요소       |
| `excludes()`    | 양립 불가능한 구성 요소  |

`override()`, `omit()`, `rename()` 등은 일반적인 순서 독립적 합성과 구분되는 명시적인 스키마 변환 연산으로 처리하는 것이 좋습니다.

## **16. 전체 선언 체계**

**Entity**

정체성 · 관계 · 복합 제약 · 인덱스 · 정책

**Component**

의미 · 구성 · 의존성 · 저장 정책

**Field**

Type

Default

Constraint

Semantic

Access

Storage

Replication

Editor

**Type**

Primitive · Struct · Array · Map · Variant · Reference

**Computed**

Expression · Dependency · Evaluation

**Relation**

Source · Target · Cardinality · Ownership · Lifecycle · Fields

모든 선언 범위에서 독립적인 선언 조각을 재귀적으로 합성

## **17. 패키지 분리 방향**

이 모든 함수를 하나의 핵심 패키지에 넣을 필요는 없습니다.

```
packages/
├── schema/
│   ├── core/
│   ├── types/
│   ├── composition/
│   ├── constraints/
│   ├── references/
│   ├── relations/
│   ├── identity/
│   ├── expressions/
│   └── semantics/
│
├── schema-compiler/
│
├── extensions/
│   ├── mathematics/
│   ├── spatial/
│   ├── physics/
│   ├── persistence/
│   ├── storage/
│   ├── replication/
│   ├── rendering/
│   └── editor/
│
└── runtime/
```

핵심 스키마는 렌더링, 네트워크, 에디터 등의 존재를 알지 못하도록 설계합니다. 각 확장 패키지가 자신에게 필요한 선언 함수를 등록하는 방향입니다.

## **18. 우선 구현할 최소 함수 집합**

위의 목록을 처음부터 모두 구현하는 것은 권장하지 않습니다. 표현 체계의 확장 가능성을 먼저 확보하고, 다음 정도로 시작하는 것이 적절합니다.

```
// Core
entity()
component()
field()
relation()
fragment()
computed()
constraint()

// Types
bool()
int32()
uint32()
float32()
float64()
string()
struct()
array()
map()
enumOf()
variant()
optional()

// References
ref()
entityRef()
componentRef()
assetRef()

// Initialization
defaultValue()
defaultFactory()

// Constraints
required()
min()
max()
range()
unique()
validate()

// Relations
hasOne()
hasMany()
belongsTo()
inverse()
owned()
onTargetDelete()

// Metadata
semantic()
unit()
description()
tag()
annotation()

// Composition
requires()
override()
```

이 정도만으로도 상당히 풍부한 엔티티 모델링이 가능합니다.

다만 전체 목록은 실제 구현을 검증한 API 명세가 아닌 설계 후보군입니다. 특히 `object()`와 `struct()`, `array()`와 `list()`, `optional()`과 `nullable()`처럼 의미가 유사한 함수들은 명확한 차이가 없다면 통합하거나 제거하는 것이 좋습니다.

**함수의 개수를 늘리는 것보다 소수의 일관된 합성 규칙으로 많은 표현을 만들어낼 수 있도록 하는 것이 더 중요합니다.**