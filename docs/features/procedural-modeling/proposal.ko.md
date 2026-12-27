# **Everlight — Declarative Procedural Modeling System**

선언형·함수 합성 기반 3D 모델링 및 프로시저럴 에셋 생성 시스템 설계 제안서

| 항목     | 내용                                          |
| ------ | ------------------------------------------- |
| 대상     | Everlight Engine                            |
| 제안 기능  | Declarative Procedural Modeling             |
| 핵심 철학  | 선언형, 함수 합성, 데이터 드리븐                         |
| 실행 기반  | IR, Lazy Operation, Execution Plan          |
| 주요 기술  | TypeScript, WebGPU, CPU Geometry Processing |
| 주요 사용자 | AI Agent, 게임 개발자, 테크니컬 아티스트                 |
| 설계 목표  | 고품질 3D 에셋의 생성·수정·재사용·최적화                    |
| 제안 범위  | 모델링, 지오메트리, 재질, 디테일, 에셋 생성 및 편집             |

## **1. 제안 배경**

Everlight가 지향하는 것은 AI가 게임을 빠르게 구현할 수 있는 엔진을 넘어, AI가 높은 시각적 완성도를 가진 게임을 제작하면서 기술적 제약에 의해 창작을 중단하지 않아도 되는 환경입니다.

현재 AI를 활용한 게임 개발에서는 다음과 같은 문제가 반복적으로 발생합니다.

- 게임 로직은 빠르게 구현되지만 시각적 에셋 제작에 많은 시간이 소요됩니다.
- 기본 Primitive를 조합하는 방식으로는 모델의 디테일을 확보하기 어렵습니다.
- 모델링을 위해 외부 DCC 도구를 반복적으로 사용해야 합니다.
- 생성된 모델의 제작 의도와 구조를 AI가 다시 파악하기 어렵습니다.
- 기존 모델을 수정하거나 변형하는 비용이 새로 생성하는 비용보다 커지기도 합니다.
- 모델의 품질을 높이기 위한 반복적인 작업을 체계적으로 자동화하기 어렵습니다.

특히 Three.js를 이용한 AI 게임 제작에서 발생하는 시각적 한계는 다음과 같이 구분할 수 있습니다.

| 영역            | 문제                   |
| ------------- | -------------------- |
| Geometry      | 단순한 Primitive 중심의 형태 |
| Topology      | 정교한 면·모서리 단위 편집 부족   |
| Composition   | 구조적인 부품 합성 부족        |
| Surface       | 표면의 미세한 디테일 부족       |
| Material      | 단순한 색상과 재질 표현        |
| Variation     | 반복되는 동일한 형태          |
| Art Direction | 일관된 시각적 디자인 규칙 부족    |
| Rendering     | 광원, 반사, 그림자, 후처리 품질  |

Three.js에서도 충분히 복잡한 모델을 생성하거나 렌더링할 수 있습니다. 다만 AI가 그러한 모델을 쉽게 제작할 수 있도록 지원하는 고수준 모델링 연산과 제작 체계가 기본적으로 제공되는 것은 아닙니다.

Everlight에서는 이 문제를 **모델링을 위한 합성 가능한 연산 체계**를 제공함으로써 해결하고자 합니다.

## **2. 핵심 비전**

> 3D 모델을 직접 정의하는 것을 넘어, 3D 모델이 만들어지는 방법을 정의한다.

기존의 모델 데이터가 생성 결과를 중심으로 구성된다면, Everlight는 생성 규칙과 의미를 중심으로 구성합니다.

**결과 중심 모델**

Vertex · Index · Normal · UV

생성된 결과가 중심

**선언 중심 모델**

Definition · Operation · Parameter

생성 방법과 의미가 중심

선언 중심 모델은 다음과 같은 질문에 답할 수 있어야 합니다.

| 질문                            | 지원 역량                  |
| ----------------------------- | ---------------------- |
| 이 모델은 어떻게 만들어졌는가?             | 생성 이력 및 IR             |
| 이 부분은 어떤 의미인가?                | Semantic Attribute     |
| 우주선의 길이를 늘릴 수 있는가?            | Parameter              |
| 장갑판만 수정할 수 있는가?               | Semantic Selection     |
| 비슷하지만 다른 모델을 생성할 수 있는가?       | Seed 및 Variation       |
| 디테일 수준을 변경할 수 있는가?            | Detail Policy          |
| 특정 부분만 다시 생성할 수 있는가?          | Incremental Evaluation |
| 다른 게임에서도 사용할 수 있는가?           | Reusable Definition    |
| AI가 사용 가능한 모델링 기능을 조회할 수 있는가? | Capability Discovery   |

최종 Mesh는 이러한 선언을 실행하여 얻는 결과물이며, 선언 자체가 원본 데이터가 됩니다.

단, 외부에서 가져온 Mesh나 직접 편집한 Mesh도 독립적인 원본 에셋으로 사용할 수 있어야 합니다.

## **3. 설계 원칙**

### **3.1 선언과 실행의 분리**

모델링 함수를 호출하는 즉시 지오메트리를 생성하지 않습니다.

```typescript
const plan = pipe(
  geometry.box(10, 4, 6),
  geometry.bevel(0.2),
  geometry.subdivide(2)
);
```

위 코드는 모델 생성 계획을 표현합니다.

실제 실행은 명시적인 실행 경계에서 발생합니다.

```typescript
const result = await geometry.evaluate(plan);
```

이러한 구조를 통해 실행 전에 다음과 같은 처리가 가능해집니다.

- 타입 및 파라미터 검증
- 의존성 분석
- 연산 최적화
- 예상 비용 분석
- 캐시 조회
- 병렬 실행 계획 수립
- 실행 환경 선택

### **3.2 원자성과 합성 가능성**

엔진이 모든 종류의 모델링 기능을 직접 구현할 필요는 없습니다.

예를 들어 계단을 만드는 기능은 다음과 같이 구성할 수 있습니다.

```typescript
const staircase = pipe(
  geometry.box(2, 0.2, 0.4),

  geometry.repeat(
    20,
    transform.translate(0, 0.2, 0.4)
  )
);
```

계단을 만들기 위한 전용 네이티브 기능 없이도 기본 연산을 합성하여 표현할 수 있습니다.

### **3.3 비파괴적 모델링**

원본 선언은 유지하고 변형 결과를 별도로 생성합니다.

```typescript
const base = geometry.box(10, 10, 10);

const rounded = pipe(
  base,
  geometry.bevel(0.5)
);

const damaged = pipe(
  rounded,
  geometry.displace(
    field.noise({ scale: 0.2 })
  )
);
```

`base`, `rounded`, `damaged`는 각각 독립적으로 재사용할 수 있습니다.

논리적인 불변성을 보장하되, 내부 실행기에서는 Copy-on-Write, Buffer Pool, 메모리 재사용 등의 최적화를 허용합니다.

### **3.4 특정 표현 방식에 종속되지 않는다**

동일한 모델링 선언은 다양한 형태로 표현할 수 있어야 합니다.

최근 Everlight 에디터에서 논의했던 Projection, Shared Selection, Semantic Navigation 등의 역량을 모델링 환경에도 그대로 활용할 수 있습니다.

### **3.5 기존 실행 모델을 재사용한다**

모델링 전용으로 새로운 범용 함수 합성 시스템을 만들지 않습니다.

기존 Everlight의 IR, Operation, Execution Plan, Collection, Reactive Context를 재사용하는 것을 기본 원칙으로 합니다.

모델링 시스템은 이러한 기반 위에서 지오메트리 관련 타입, 연산 및 실행 커널을 제공하는 도메인이 됩니다.

## **4. 참고 기술 및 수용할 핵심 개념**

[Building Generator from Image | Houdini Beginner Tutorial - Education - od|forum](https://images.openai.com/static-rsc-4/bc18ncH8cPsznL1UBPvP0eNK5Hoz-CGljsMRBIgnD3opY-_6WfJujnsxgQAIK1iEzWRfitucumYoLVe3Kgq2DZ-kdlWl7FA_xo6IX0s8_D3nVxY6T6bq6wCfovI1wvGhdoLlc_Vj4gMuy8oehxfu6T5EE5WCYeMcf3rSKdaYY_s?purpose=inline)

**Houdini**

Geometry Operator, Attribute, Group, Procedural Pipeline, 비파괴적 생성 그래프.

[Spaceship Generator | Procedural Geometry Nodes - Superhive (formerly Blender Market)](https://images.openai.com/static-rsc-4/qTIWWw7zwK9OMTjyiWlW8kkwRRwec2EIWXRbQBJwrVzeFOiRdIAvZZ_k0f4UcUQAd_ABzxLWg8bxmVZlfQzxvYiUfJiy9kHOIkw8G0XaN5BP0M4Gzft1M-rNaRPcK4iNkwJB8dWRVL7bN5o7uBAWLnKwIYeb9j00_4dKmoeAg20?purpose=inline)

**Blender Geometry Nodes**

Field, Instance, Domain, Geometry Processing, 재사용 가능한 노드 그룹.

[10 - machine design - fabacademy portfolio of edwin dertien](https://images.openai.com/static-rsc-4/KfWKV-oY6gZtjwJaxHqADq-jfGXipjW2--QuZ9Y1Cqe8tWKiAnqDp-TeOvBz0LIIQAveugc2m3JSoan5RZYeoCYAxEaHKTVlTN4uN5jGwXlztPigJTsGdprNXxbQmNdC-TudQiibYzottY5FvDdi7ceiXwpj08KASe9m6Pn18ik?purpose=inline)

**OpenSCAD**

코드 기반 모델링, 파라메트릭 설계, CSG, 재현 가능한 모델 생성.

[Substance Designer10.1.0の新機能 – Born Digital サポート](https://images.openai.com/static-rsc-4/RlVUFwRuSg8KVb_dgSqYUBjXmlrrgR4NaFzsuT1k0i2TQ34-i4OMBKW3LzsCoqN2VYouvBTK-cjXrqZPEMvGN24ZqVdy9FmaD9zbVXv58cDHUj7MYseK1AzO0QkGpSWLxG9yU50NbMqu5t2TpJ0Q_hMuz9gPOYhX9aT6458Q6Aw?purpose=inline)

**Substance 3D Designer**

프로시저럴 텍스처, 재질 합성, 표면 디테일, 파라메트릭 재질.

[Creature Head - ZBrushCentral](https://images.openai.com/static-rsc-4/9-q3hSG7OP3nemvU5g92AbGI4HvffoCW8HwtqkAu3ZNl5kNtFjaBkJlLEBhZjYSVa1dQsCor1ufz3P4ihrKQkWWal3LbvY9Fl5dNqSK52atU1cocy3hFejD9SNM0AAXNAZgAooigHIcO29KUeczXTj40HqZNhH08qoALL26y_GA?purpose=inline)

**ZBrush**

다중 해상도 모델링, 유기체 형상, 고밀도 표면 디테일.

[In this Grasshopper tutorial, you will learn how to design a parametric wave facade with controllable attractors at the top and the bottom.  Tutorial + Example 👇 https://lnkd.in/dpAUG8Dz | Parametric House](https://images.openai.com/static-rsc-4/n5BJGOU4R93AYJIQvWRUkkhth4KPltV5buXuZxs4o844CF3vA_VTmFFRtv5tcXJkyT0VLRlYWT5-Q46PwzU0ATYQMeu7LullMhteIQnAXCQrDJbCaqYl7rCwrlEU-djHaK-ccqSMF_KVNd162gz83uyXZBdbAcPD7osZXyx0r10?purpose=inline)

**Grasshopper**

관계 기반 파라메트릭 설계, 제약 조건, 반복 가능한 구조 생성.

이들 도구의 전체 기능을 재현하는 것이 목표는 아닙니다. 각 도구가 가진 핵심적인 계산 모델을 Everlight의 공통 선언 및 합성 체계에 수용하는 것이 목표입니다.

## **5. 전체 시스템 아키텍처**

시스템은 크게 여섯 가지 책임으로 분리합니다.

| 계층           | 책임                     |
| ------------ | ---------------------- |
| Declaration  | 모델의 생성 방법과 의미 정의       |
| IR           | 선언의 구조화 및 직렬화          |
| Planning     | 의존성 분석 및 실행 계획         |
| Kernel       | 실제 지오메트리·재질 계산         |
| Asset        | 생성 결과의 관리 및 재사용        |
| Presentation | 렌더링, 에디터, CLI, 외부 내보내기 |

각 계층은 독립적으로 발전할 수 있어야 하며, 특정 에디터나 렌더러의 존재를 실행 조건으로 요구하지 않아야 합니다.

## **6. 지오메트리 데이터 모델**

모든 지오메트리를 Triangle Mesh 하나로 표현하는 방식은 지양해야 합니다.

모델링 과정에서 필요한 표현과 렌더링 과정에서 필요한 표현은 서로 다르기 때문입니다.

### **6.1 Geometry Representation**

| 표현            | 주요 용도                  |
| ------------- | ---------------------- |
| Point Cloud   | 분포, 샘플링, 인스턴스 배치       |
| Curve         | 배관, 케이블, 도로, 윤곽선       |
| Polygon Mesh  | 일반적인 모델링 및 Topology 편집 |
| Triangle Mesh | 렌더링 및 충돌 처리            |
| Surface       | 파라메트릭 곡면               |
| Volume        | 공간 밀도, 연기, 부피 연산       |
| SDF           | 거리장 기반 형상 및 Boolean    |
| Instance Set  | 대규모 반복 배치              |
| Geometry Set  | 서로 다른 지오메트리의 복합 표현     |

```typescript
type Geometry =
  | PointCloud
  | Curve
  | PolygonMesh
  | TriangleMesh
  | Surface
  | Volume
  | SignedDistanceField
  | InstanceSet
  | GeometrySet;
```

이는 개념적인 타입 정의입니다. 실제 구현에서는 기존 엔진의 타입 및 IR 규칙을 따릅니다.

### **6.2 Polygon Mesh와 Render Mesh 분리**

**Modeling Mesh**

Polygon, Edge, Face 중심의 편집

**Render Mesh**

GPU 친화적인 Triangle 및 Buffer

모델링 Mesh는 다음과 같은 정보를 표현할 수 있어야 합니다.

```typescript
interface PolygonMesh {
  vertices: VertexBuffer;
  edges: EdgeBuffer;
  faces: FaceBuffer;
  corners: CornerBuffer;

  attributes: AttributeSet;
  topology: Topology;
}
```

렌더링 단계에서는 이를 GPU에 적합한 데이터로 변환합니다.

```typescript
interface RenderMesh {
  positions: Float32Array;
  normals: Float32Array;
  tangents: Float32Array;
  indices: Uint32Array;
  uvs: Float32Array;

  materialGroups: MaterialGroup[];
  bounds: Bounds;
}
```

이렇게 하면 렌더링을 위해 삼각형으로 분할된 내부 구조에 모델링 연산이 종속되는 문제를 방지할 수 있습니다.

### **6.3 Topology 표현**

초기에는 Half-Edge 또는 이에 준하는 인접 관계 자료구조를 검토하는 것이 좋습니다.

필요한 조회 역량은 다음과 같습니다.

| 조회                  | 활용              |
| ------------------- | --------------- |
| Vertex → Edge       | 정점 주변 구조        |
| Vertex → Face       | Normal 및 변형     |
| Edge → Face         | Bevel, Boundary |
| Face → Edge         | Inset, Extrude  |
| Face → Face         | 영역 확장 및 연결성     |
| Connected Component | 분리된 부품 탐색       |
| Boundary Loop       | 구멍 탐색 및 채우기     |

실제 저장 구조는 벤치마크를 통해 결정하되, 연산 API가 특정 Topology 구현에 직접 종속되지 않도록 합니다.

## **7. 모델링의 핵심 추상화**

모델링 시스템을 구성하는 핵심 개념은 다음과 같습니다.

| 추상화        | 의미                |
| ---------- | ----------------- |
| Geometry   | 생성 및 변형 대상        |
| Operation  | 지오메트리 연산 선언       |
| Selection  | 연산 적용 대상          |
| Attribute  | 요소가 가진 데이터        |
| Field      | 위치나 요소에 따라 평가되는 값 |
| Parameter  | 외부에서 조절 가능한 입력    |
| Reference  | 다른 선언 및 요소 참조     |
| Constraint | 만족해야 하는 조건        |
| Instance   | 원본의 재사용 가능한 배치    |
| Definition | 재사용 가능한 모델 생성 규칙  |

이 중에서도 **Selection, Attribute, Field**가 디테일 생성에 특히 중요합니다.

단순한 Mesh 생성 기능만으로는 복잡한 모델을 만들기 어렵지만, 지오메트리의 특정 부분을 선택하고 그 부분의 특성에 따라 다른 연산을 적용할 수 있다면 표현력이 크게 증가합니다.

## **8. Selection System**

Selection은 모델링 연산의 적용 대상을 선언합니다.

### **8.1 선택 도메인**

| Domain    | 대상           |
| --------- | ------------ |
| Point     | 점            |
| Vertex    | 정점           |
| Edge      | 모서리          |
| Face      | 면            |
| Corner    | 면 내부의 정점 참조  |
| Curve     | 곡선           |
| Instance  | 인스턴스         |
| Component | 연결된 지오메트리    |
| Part      | 의미적으로 정의된 부품 |

### **8.2 선택 조건**

```typescript
selection.faces(
  predicate.and(
    normal.facing(direction.up()),
    area.greaterThan(2)
  )
);
```

```typescript
selection.edges(
  predicate.or(
    edge.isBoundary(),
    edge.angleGreaterThan(45)
  )
);
```

선택 역시 즉시 계산되는 값이 아니라 평가 가능한 선언입니다.

### **8.3 선택 연산**

| 분류 | 연산                                 |
| -- | ---------------------------------- |
| 기본 | all, none, byId, byIndex           |
| 조건 | where, byAttribute, byNormal       |
| 공간 | within, near, inside, outside      |
| 관계 | adjacent, connected, boundary      |
| 집합 | union, intersect, subtract, invert |
| 확장 | grow, shrink, flood                |
| 의미 | byTag, byRole, byPart              |

### **8.4 선택을 통한 디테일 생성**

```typescript
const model = pipe(
  geometry.box(10, 4, 6),

  geometry.edit(
    selection.faces(
      normal.facing(direction.up())
    ),

    pipe(
      geometry.inset(0.2),
      geometry.extrude(0.5)
    )
  )
);
```

이 구조를 통해 AI는 정점의 위치를 직접 계산하지 않고도 원하는 부분에 모델링 연산을 적용할 수 있습니다.

### **8.5 Semantic Selection**

단순한 Index 기반 참조는 지오메트리가 재생성될 때 깨질 수 있습니다.

따라서 의미 기반 선택을 지원해야 합니다.

```typescript
selection.faces(
  attribute.equals('role', 'armor')
);
```

```typescript
selection.parts(
  attribute.equals('role', 'engine')
);
```

이러한 선택은 우주선의 크기나 세부 구조가 변경되더라도 해당 의미가 유지되는 한 재사용할 수 있습니다.

## **9. Attribute System**

Attribute는 지오메트리 요소에 부여되는 데이터입니다.

Houdini와 Blender Geometry Nodes가 강력한 이유 중 하나도 지오메트리를 단순한 형상이 아니라 속성을 가진 데이터 집합으로 다룰 수 있다는 점입니다.

### **9.1 Attribute Domain**

```typescript
attribute.define(
  'temperature',
  domain.face(),
  type.float(),
  attribute.default(0)
);
```

```typescript
attribute.define(
  'structural-role',
  domain.face(),
  type.string()
);
```

### **9.2 기본 제공 속성**

| 속성         | 의미           |
| ---------- | ------------ |
| position   | 공간 위치        |
| normal     | 표면 방향        |
| tangent    | 접선 방향        |
| uv         | 텍스처 좌표       |
| color      | 요소 색상        |
| material   | 재질 참조        |
| area       | 면의 넓이        |
| curvature  | 표면 곡률        |
| density    | 분포 밀도        |
| weight     | 연산 적용 가중치    |
| role       | 의미적 역할       |
| seed       | 결정적 랜덤 생성 기준 |
| provenance | 생성 출처        |

### **9.3 사용자 정의 속성**

```typescript
const hull = pipe(
  geometry.box(100, 20, 40),

  attribute.set(
    'structural-role',
    'armor'
  ),

  attribute.set(
    'detail-density',
    field.noise({
      scale: 0.1,
      seed: 42
    })
  )
);
```

사용자 정의 속성은 엔진이 미리 알지 못하는 새로운 모델링 개념을 표현할 수 있게 합니다.

예를 들어 `damage`, `wetness`, `age`, `temperature`, `structural-strength` 등을 정의하고 모델링, 재질, 게임플레이에서 함께 사용할 수 있습니다.

### **9.4 Attribute 전파 정책**

Topology가 변경되면 기존 속성이 어떻게 유지되는지 명확히 정의해야 합니다.

| 연산        | 기본 전파 정책 예시        |
| --------- | ------------------ |
| Subdivide | 보간                 |
| Extrude   | 원본 속성 상속           |
| Merge     | 속성 스키마 병합          |
| Boolean   | 출처별 속성 유지          |
| Remesh    | 공간 기반 재샘플링         |
| Instance  | 원본 속성 및 인스턴스 속성 분리 |

모든 속성에 동일한 보간 정책을 적용해서는 안 됩니다. 숫자는 보간할 수 있지만 식별자나 의미적 태그는 별도의 정책이 필요합니다.

## **10. Field System**

Field는 공간이나 지오메트리 요소에 따라 값이 달라지는 계산 가능한 함수입니다.

수학적으로는 다음과 같이 표현할 수 있습니다.

\\[ f(p,a,c)\rightarrow v \\]

- \\(p\\): 공간 위치
- \\(a\\): 지오메트리 속성
- \\(c\\): 평가 컨텍스트
- \\(v\\): 평가 결과

Gradient

Noise

Distance

### **10.1 기본 Field 연산**

| 분류           | 함수                                     |
| ------------ | -------------------------------------- |
| Constant     | constant                               |
| Spatial      | position, distance, height             |
| Direction    | normal, direction, dot                 |
| Noise        | perlin, simplex, voronoi, fbm          |
| Geometry     | curvature, ambientOcclusion, proximity |
| Attribute    | read, sample                           |
| Mathematical | add, multiply, clamp, remap            |
| Logical      | and, or, compare                       |
| Time         | time, oscillation                      |
| Texture      | sampleTexture                          |

기존 수학 및 논리 함수로 표현 가능한 연산은 Field 전용 함수로 중복 구현하지 않는 것이 좋습니다.

### **10.2 Field 합성**

```typescript
const damage = math.multiply(
  field.noise({
    scale: 0.5,
    seed: 42
  }),

  field.curvature()
);
```

```typescript
const damagedHull = pipe(
  hull,

  geometry.displace(
    math.multiply(damage, 0.03)
  )
);
```

### **10.3 Field의 활용 범위**

동일한 Field를 여러 도메인에서 재사용할 수 있습니다.

```typescript
const wear = field.noise({
  scale: 0.8,
  seed: 100
});
```

| 적용 대상      | 결과           |
| ---------- | ------------ |
| Geometry   | 표면 변형        |
| Material   | 마모된 도색       |
| Scatter    | 부품 배치 밀도     |
| Particle   | 입자 발생 위치     |
| Terrain    | 지형 높이        |
| Vegetation | 식생 분포        |
| Gameplay   | 특정 영역의 효과 강도 |

Field는 모델링 전용 개념을 넘어 Everlight 전체에서 활용할 수 있는 범용 계산 추상화가 될 수 있습니다.

## **11. 모델링 원자 연산 체계**

### **11.1 Primitive Generation**

| 함수        | 역할     |
| --------- | ------ |
| point     | 단일 점   |
| line      | 선분     |
| polyline  | 연속 선분  |
| circle    | 원형 곡선  |
| rectangle | 사각형 곡선 |
| polygon   | 다각형    |
| plane     | 평면     |
| grid      | 격자     |
| box       | 직육면체   |
| sphere    | 구체     |
| cylinder  | 원기둥    |
| cone      | 원뿔     |
| capsule   | 캡슐     |
| torus     | 토러스    |

### **11.2 Transform**

| 함수        | 역할             |
| --------- | -------------- |
| translate | 위치 이동          |
| rotate    | 회전             |
| scale     | 크기 변경          |
| mirror    | 대칭             |
| align     | 기준 정렬          |
| pivot     | 변환 기준 설정       |
| transform | 복합 변환          |
| project   | 다른 공간이나 표면에 투영 |

### **11.3 Topology Editing**

| 함수          | 역할               |
| ----------- | ---------------- |
| subdivide   | 면 및 모서리 분할       |
| triangulate | 삼각형 변환           |
| weld        | 인접 정점 결합         |
| dissolve    | 요소 제거 및 주변 구조 유지 |
| split       | 지오메트리 분리         |
| delete      | 선택 요소 제거         |
| fill        | 경계 내부 채우기        |
| bridge      | 경계 연결            |
| merge       | 지오메트리 결합         |
| remesh      | Topology 재구성     |
| reverse     | 면 방향 반전          |

### **11.4 Shape Modeling**

[Workshop 3: Polygon Editing and Extrusion / Batch Rendering – Computer Animation & Storytelling](https://images.openai.com/static-rsc-4/MCh_wku9a9MuOmEabB3X_sWwWoQLtxzr_Cn-ntcdkRzQMMEWr5aQzg3DAYTYwVrEAUnPGto3iv_CUN0ibKZsdp3pQ_-LdE1xg7j6A947U6bMMbh1Ubl42ISjg-KCDBMDC5NT73dAbLQFdnCy6xO8RPzj9OgQmQ5Jcwplr7m_rek?purpose=inline)

**Extrude**

면 또는 윤곽 확장

[Bevel и его применение в Blender 3D / Хабр](https://images.openai.com/static-rsc-4/x9mdSD8Q7ttrOX79QcodH-z622U4e3_8A3KnAmj6g16uHUHfNeEWfsgkEC3WHdNv9A87kUU2M20CJgFywzQ9r2MlRuph5M8X_9sgijR8Q9zIUYlf2Ofia2c6-cBHHoOFSGc6n61YAinlPyh26NNWcJqABMSIsMZvZac40c0Pb0E?purpose=inline)

**Bevel**

모서리 디테일

[面の差し込み機能の詳細説明 - hanaco部の日常生活](https://images.openai.com/static-rsc-4/JkWZHm48RpI9a28YJFSY9JE87M90G66P9K61PV-IgSrwStQ7d9fhfavs2UaoejG8vqqdKhoxyr-M2oeWmhZc5kC7vFAZIFYCistF2oTvnuvOfhoIexCFVCem6AWTHrlTdkahmMnurs46QDzjeiYPTq7a5vuEjxikZlbkp8rDRIE?purpose=inline)

**Inset**

면 내부 영역 생성

[Siemens Digital Industries Software Community](https://images.openai.com/static-rsc-4/GJ55tM730xXaQTk3T_qhSOItKOBo8bmSyLHnAkj0VFBFpSovJ0iU7OI4ULNCOitB6rCqDc3b5yVBTgIeKEI9V29zIW8AscMz1vTXazCowBHoQ6D8eQUuM3qLBXnqpuDfxbmBNnlkCEToqGSs5WBfspg4p1zd5EJwZrXFJHLOCwo?purpose=inline)

**Sweep**

경로를 따른 형상

[Reverse engineering an organic Body - Modeling Questions - Shapr3D Community](https://images.openai.com/static-rsc-4/-98JmZR7jbxmY8bz1CJ-z2ibD5XcLBXFfK8guyaERezA53FZKdl9_f0XEbKA0pltOBdpJE1a2QuBDESrwlbg_t05EdzpwWQF53Qi6AZfVmW4Z6wqMHs4SE3ZgfrCgll3J4Couk4FnWCabCGKWImrf_82uQfKI5orHRH6J3hwZj0?purpose=inline)

**Loft**

단면 사이 형상 연결

[Modeling Algorithms - Open CASCADE Technology Documentation](https://images.openai.com/static-rsc-4/Voq1Qt3_abBzMJIqq1GQOxc2lFAE54uXm5j986AqxiQ-MzbzlM_ONeKSaCjSmZ4CwLBBJOiUOcjdol2gS1bk_2X5-HedaA86bYrQGzxzq4nJ8rPSzshOciA7W0lQaa6KlHT8qE9C8HKTKPx0hglZIWmKKVksDrI-OZ0Ev3I1Iao?purpose=inline)

**Revolve**

회전을 통한 형상 생성

추가적으로 `shell`, `offset`, `thicken`, `cut`, `slice`, `clip` 등을 제공합니다.

### **11.5 Boolean Operations**

Boolean 연산의 2D 개념도. 실제 모델링에서는 3D Solid에 적용합니다.

```typescript
const vent = geometry.subtract(
  geometry.box(4, 1, 2),

  geometry.repeat(
    geometry.box(0.1, 2, 1.8),
    12,
    transform.translate(0.3, 0, 0)
  )
);
```

Boolean 연산은 하드서피스 모델링에서 핵심적인 역할을 하지만, 수치 정밀도와 Topology 안정성 측면에서 구현 난도가 높습니다.

초기부터 자체 Boolean Kernel 구현을 강제하지 않고 검증된 외부 Geometry Kernel을 어댑터로 활용하는 방안을 허용해야 합니다.

### **11.6 Deformation**

| 함수       | 역할          |
| -------- | ----------- |
| bend     | 휘어짐         |
| twist    | 비틀림         |
| taper    | 점진적 축소      |
| stretch  | 늘어남         |
| inflate  | 팽창          |
| displace | Field 기반 변위 |
| smooth   | 표면 평활화      |
| relax    | 정점 분포 완화    |
| warp     | 공간 변형       |
| lattice  | 격자 기반 변형    |
| morph    | 형상 사이 보간    |

```typescript
const organicStructure = pipe(
  geometry.cylinder(2, 20),
  geometry.subdivide(5),

  geometry.bend(
    angle.degrees(45)
  ),

  geometry.twist(
    angle.degrees(90)
  ),

  geometry.displace(
    field.noise({ scale: 0.2 })
  )
);
```

## **12. Distribution 및 Instancing**

복잡한 3D 모델의 디테일은 모든 요소를 개별적으로 모델링해서 만들어지는 것이 아닙니다.

작은 단위의 부품을 규칙에 따라 반복하고 배치하는 것이 핵심입니다.

Grid

Scatter

Along Curve

### **12.1 분포 연산**

| 함수           | 역할          |
| ------------ | ----------- |
| grid         | 규칙적인 격자 분포  |
| random       | 랜덤 분포       |
| poissonDisk  | 최소 거리 기반 분포 |
| alongCurve   | 곡선 기반 분포    |
| onSurface    | 표면 기반 분포    |
| insideVolume | 부피 내부 분포    |
| radial       | 방사형 분포      |
| weighted     | 가중치 기반 분포   |
| clustered    | 군집 분포       |
| stratified   | 층화 분포       |

### **12.2 배치와 지오메트리 생성 분리**

분포 연산은 직접 모델을 복제하기보다는 Point Set 또는 Placement Set을 생성하는 것이 좋습니다.

```typescript
const placements = distribution.onSurface(
  hull,

  distribution.poissonDisk({
    minDistance: 1.5,
    seed: 42
  })
);
```

```typescript
const details = instance.on(
  mechanicalPart,
  placements
);
```

배치 정보에는 다음과 같은 속성을 포함할 수 있습니다.

```typescript
interface Placement {
  position: Vec3;
  rotation: Quaternion;
  scale: Vec3;

  normal?: Vec3;
  seed?: number;
  attributes: AttributeSet;
}
```

### **12.3 기존 Collection 연산 재사용**

기존 Everlight에서 논의한 lazy Collection Operation을 활용하여 배치 데이터를 가공할 수 있습니다.

```typescript
const placements = pipe(
  distribution.onSurface(hull),

  collection.filter(
    placement.hasTag('detail-zone')
  ),

  collection.map(
    placement.alignToNormal()
  ),

  collection.map(
    placement.randomScale(0.8, 1.2)
  )
);
```

모델링 시스템이 독립적인 `filter`, `map`, `reduce` 체계를 다시 구현할 필요는 없습니다.

### **12.4 Instance Realization**

인스턴스는 기본적으로 원본 지오메트리를 공유합니다.

```typescript
const repeated = instance.on(
  bolt,
  placements
);
```

개별 Topology 편집이 필요한 시점에만 실제 지오메트리로 변환합니다.

```typescript
const editable = pipe(
  repeated,
  instance.realize(),
  geometry.merge()
);
```

이러한 방식은 수만 개의 볼트, 장갑판, 창문, 기계 부품을 가진 모델을 효율적으로 생성하는 데 중요합니다.

## **13. Curve 및 Profile 기반 모델링**

복잡한 구조물을 만들기 위해서는 Mesh뿐만 아니라 Curve를 일급 데이터로 취급해야 합니다.

특히 배관, 케이블, 도로, 철도, 건축물, 기계 부품은 Curve와 Profile의 합성으로 효율적으로 표현할 수 있습니다.

[Mega Refinery 3d model | Best Of 3d Models](https://images.openai.com/static-rsc-4/rYMj0lY9xPqsxzienWuZvjxg7lcJ7iqtZndIVZxTr330mv2IgHx1SrJA3L3NOTtRxVAoVTOo0oAx0lHd3br7G2szbKxoXHdPWpdeL5nqKLF4D9sRKAleorCTKjWCBqmiKXiL_PiMwHR1tQY9Wmir7HguyN-NYkWGuzMM7r9xKDY?purpose=inline)

**배관 시스템**

[25个独特的科幻风格的电线电缆3D模型_下载页面_直线网_专业的设计学习交流平台](https://images.openai.com/static-rsc-4/UJK91ii0VwiJuFIZpIOxYuwNuN4nqHESp5jn8frvtyeCDzp06_GUcop1TLTbz46eGG2KipQ0Onq1KTA9lsvlUXqF3Fbs_j89Swb5BWWwqazjfErPfdBTw4-P3KPmQh1bi2YGZ0UCZ4K8T51YolJ-i3hZ-KLFjusRcVQmBJ2I1a4?purpose=inline)

**케이블 시스템**

[Cosine Shade Pavilion | JuneLee Architecture](https://images.openai.com/static-rsc-4/5PVaS-Qmtv7ujHAZ-62Ve_phaPOJ2_ScoqP2V3YCDUBYZGj7Bl9VO1cr_rAavy-b3sfbyWxGPis2uj56oVPUriqkT9ynRs6HcaCcfTlh9qJDO5hvKxFGdoRQ5T7ryu8_RgwZNF8nGxdRwraNwV8GJwcwedJLmOT3WY0zx3XV8-E?purpose=inline)

**건축 구조물**

### **13.1 Curve 연산**

| 분류  | 함수                                  |
| --- | ----------------------------------- |
| 생성  | line, polyline, bezier, spline, arc |
| 변형  | smooth, offset, reverse, trim       |
| 분할  | resample, subdivide, split          |
| 조회  | length, tangent, normal, sample     |
| 합성  | join, connect, blend                |
| 형상화 | sweep, loft, revolve, extrude       |

### **13.2 Profile 정의**

```typescript
const pipeProfile = profile.define(
  'industrial-pipe',

  geometry.subtract(
    curve.circle(0.2),
    curve.circle(0.17)
  )
);
```

위 예시에서 `subtract`는 폐곡선으로부터 생성된 평면 영역에 대한 Boolean 연산으로 해석됩니다.

### **13.3 경로를 통한 모델 생성**

```typescript
const pipeline = geometry.sweep(
  pipeProfile,

  curve.spline([
    vec3(0, 0, 0),
    vec3(5, 0, 0),
    vec3(5, 3, 0),
    vec3(10, 3, 0)
  ])
);
```

### **13.4 경로에 부품 합성**

```typescript
const industrialPipeline = model.define(
  'industrial-pipeline',

  model.part(
    'pipe',
    pipeline
  ),

  model.part(
    'supports',

    instance.on(
      pipeSupport,

      distribution.alongCurve(
        pipePath,
        distribution.interval(2)
      )
    )
  )
);
```

이렇게 하면 배관의 경로만 변경해도 배관 자체와 지지대의 위치를 함께 갱신할 수 있습니다.

## **14. Parametric Modeling**

모델의 생성 규칙은 고정된 상수가 아니라 외부에서 조절 가능한 Parameter를 가질 수 있어야 합니다.

### **14.1 Parameter 정의**

```typescript
const hullLength = parameter.float(
  'length',

  parameter.default(120),
  parameter.range(20, 500),
  parameter.unit('meter')
);

const hullWidth = parameter.float(
  'width',

  parameter.default(40),
  parameter.range(5, 100)
);
```

### **14.2 Parameter 기반 모델**

```typescript
const spaceshipHull = model.define(
  'spaceship.hull',

  model.parameters(
    hullLength,
    hullWidth
  ),

  model.geometry(
    pipe(
      geometry.box(
        hullLength,
        math.multiply(hullWidth, 0.4),
        hullWidth
      ),

      geometry.bevel(
        math.multiply(hullWidth, 0.02)
      )
    )
  )
);
```

### **14.3 파라메트릭 모델링 예시**

아래는 파라미터를 변경하여 동일한 생성 규칙으로 서로 다른 구조를 만드는 개념적인 예시입니다.

**Parametric Hull Preview**

&#x20;초기화

Hull Length

120 m

Hull Width

40 m

Armor Panels

12

Bevel

3

spaceship.hull({\
&#x20; length: 120, width: 40,\
&#x20; panels: 12, bevel: 3\
})

파라미터 기반 생성의 개념 시뮬레이션이며, 실제 Everlight 모델링 커널을 실행하는 것은 아닙니다.

### **14.4 Parameter의 메타데이터**

| 메타데이터       | 역할           |
| ----------- | ------------ |
| Type        | 타입 검증        |
| Default     | 기본값          |
| Range       | 허용 범위        |
| Unit        | 단위           |
| Step        | 편집 간격        |
| Description | 의미 설명        |
| Category    | 에디터 분류       |
| Dependency  | 다른 파라미터와의 관계 |
| Constraint  | 유효성 조건       |

이러한 메타데이터는 AI의 API 조회, CLI 입력 검증, 에디터의 자동 Inspector 생성에도 활용할 수 있습니다.

## **15. Constraint System**

모델의 생성 규칙을 선언하는 것뿐만 아니라 모델이 만족해야 하는 조건도 선언할 수 있어야 합니다.

예를 들어 건축물을 생성할 때 기둥이 바닥과 연결되어야 하고, 기계 부품이 다른 부품을 관통하지 않아야 합니다.

### **15.1 제약 조건 유형**

| 분류          | 제약               |
| ----------- | ---------------- |
| Dimensional | 길이, 넓이, 높이       |
| Spatial     | 위치, 거리, 포함 관계    |
| Geometric   | 평행, 수직, 접선       |
| Structural  | 연결성, 지지 관계       |
| Assembly    | 부품 결합 조건         |
| Collision   | 중첩 금지            |
| Budget      | 폴리곤, 메모리, 인스턴스 수 |
| Semantic    | 특정 역할의 부품 존재     |

```typescript
model.constraints(
  constraint.greaterThan(
    hullLength,
    hullWidth
  ),

  constraint.noIntersection(
    part.ref('engine'),
    part.ref('cockpit')
  ),

  constraint.maxTriangles(100_000)
);
```

### **15.2 검증과 자동 해결 분리**

제약 조건이 있다고 해서 초기부터 복잡한 Constraint Solver를 구현할 필요는 없습니다.

| 단계 | 지원 범위         |
| -- | ------------- |
| P0 | 제약 조건 선언 및 검증 |
| P1 | 위반 요소와 원인 조회  |
| P2 | 단순한 자동 위치 보정  |
| P3 | 다중 제약 조건 최적화  |

초기에는 AI가 검증 결과를 읽고 선언을 수정할 수 있도록 하는 것만으로도 충분한 가치가 있습니다.

## **16. Semantic Modeling 및 Assembly**

복잡한 모델을 단일 Mesh로 취급하면 AI와 개발자가 모델의 구조를 이해하기 어렵습니다.

우주선은 단순한 Mesh가 아니라 선체, 엔진, 장갑판, 센서, 방열판 등의 의미적인 부품으로 구성되어야 합니다.

의미적으로 식별 가능한 부품 단위의 모델 구성

### **16.1 Part 정의**

```typescript
const spaceship = model.define(
  'capital-ship',

  model.part('hull', hull),
  model.part('armor', armor),
  model.part('engine', engine),
  model.part('sensor', sensor),
  model.part('radiator', radiator)
);
```

### **16.2 Anchor 및 Socket**

부품 간 연결을 절대 좌표에 의존하지 않도록 합니다.

```typescript
const hull = model.define(
  'hull',

  model.geometry(hullGeometry),

  model.anchor(
    'engine-mount',

    anchor.position(
      bounds.backCenter()
    ),

    anchor.direction(
      direction.backward()
    )
  )
);
```

```typescript
const spaceship = model.define(
  'spaceship',

  model.part('hull', hull),

  model.part(
    'engine',
    engine,

    assembly.attach(
      anchor.ref('engine.mount'),
      anchor.ref('hull.engine-mount')
    )
  )
);
```

선체의 길이가 변경되더라도 엔진은 변경된 Anchor를 기준으로 다시 배치됩니다.

### **16.3 의미 기반 관계**

| 관계          | 역할      |
| ----------- | ------- |
| contains    | 부품 포함   |
| attachedTo  | 부품 결합   |
| alignedWith | 정렬 관계   |
| connectedTo | 연결 관계   |
| supportedBy | 지지 관계   |
| covers      | 외장 및 덮개 |
| derivedFrom | 생성 출처   |
| dependsOn   | 생성 의존성  |

이러한 관계는 모델링뿐만 아니라 게임플레이, 파괴 시스템, 애니메이션, 에디터 탐색에서도 활용할 수 있습니다.

예를 들어 엔진 부품을 파괴하면 해당 부품과 연결된 기능이 비활성화되도록 게임 로직을 합성할 수 있습니다.

## **17. Detail Generation System**

이 제안에서 가장 중요한 부분입니다.

단순히 모델링 함수가 많아지는 것만으로는 Three.js에서 경험했던 디테일 부족 문제를 해결하기 어렵습니다.

**디테일을 체계적으로 생성하는 규칙과 계층이 필요합니다.**

### **17.1 디테일의 계층적 구성**

[ANV - MOBULA LIGHT CARRIER  – KOBRA FLEETWORKS](https://images.openai.com/static-rsc-4/Wp1d-P32td4Uux-Hcbka9ni670TryzzFxklGPFejwP57McLAEbiMSI3I9fRgR4ULxvwzEO_vtiaPfi_h41KwqlfGhch0bml0yfr23A00QkMmDlqdFq42fK_uARS0y6oaQ6IyQVXk1LUTzpRRoRkPdQzMf6_bDEOti0laqeTN3_U?purpose=inline)

**Primary Form — 기본 형태**

전체 실루엣, 크기, 비율, 구조적 방향성.

[Sci Fi Spaceship  :: Behance](https://images.openai.com/static-rsc-4/oGPtGoCWjnmPNkRik8MA_DxqZRVkzXMj79gUFraYloz-E1ZCG9lvoWJEBgXVYQn_ecLKtuai_rfKQdLefp5qFi3HDgJO-sKByezyrjT2DLF6L7-msVS881i6IDZdy7meReZ6V6aLTOKedHDiyOi8r0vfhMP8VBgD--tbT9We1Fk?purpose=inline)

**Secondary Form — 구조적 디테일**

장갑판, 엔진, 외장 모듈, 돌출 구조물.

[Презентация Профориентация в МГТУ им. Носова на специальности: Горное Дело, Наземные транспортно технологические Комплексы, Эксплуатация железных дорог — скачать презентацию онлайн, шаблон и слайды бесплатно](https://images.openai.com/static-rsc-4/7pqJrzUIK0YFPYtXB3JqgY6-6yBI3-xhhsjP3tjAGH5yoKzaE9eAAOBXnoGv6hnSrV_PU7pU0MlxxqicMizjzD-deVLo7T6YonRD7E01g0GICfOBJIRJLiwZLdR_uDY7S6a2jVEL6FRPfEpFTjNbO1oQeOhF315wLyD8toRIroc?purpose=inline)

**Tertiary Form — 기계적 디테일**

볼트, 통풍구, 배관, 홈, 패널 경계.

[NMIXX ”Fe3O4: FORWARD“ Our new ship project: MMU :: Behance](https://images.openai.com/static-rsc-4/AGPvO6VTh04eiIrY7OOcBvHVf9nKHjzUji4SfBYDZmlp8kkOnDVZolljO176S1oXIkmGaQ4XKnoxLgnk5wquzhMLECIj0ARTQlXNdkZvZ6R6Rc7sQOE3gW0QjVGcXE22B0M44fdn_kSOxRDI6FquevX8z4wQ_0qiIeen-gtgfEc?purpose=inline)

**Micro Detail — 표면 디테일**

마모, 스크래치, 오염, 미세 요철, 재질 변화.

이 계층은 렌더링 LOD와 관련은 있지만 동일한 개념은 아닙니다.

디테일 계층은 모델을 어떻게 구성하는지에 관한 것이고, LOD는 해당 모델을 어느 수준으로 표현할지에 관한 것입니다.

### **17.2 Detail Layer**

```typescript
const spaceship = model.define(
  'capital-ship',

  detail.layer(
    'primary',
    hull
  ),

  detail.layer(
    'secondary',
    armorModules,
    engineModules
  ),

  detail.layer(
    'tertiary',
    vents,
    bolts,
    cables
  ),

  detail.layer(
    'micro',
    surfaceWear,
    surfaceScratches
  )
);
```

Detail Layer는 특정 지오메트리나 재질 연산을 묶는 의미적 단위입니다.

독립적인 실행 시스템을 추가하는 것이 아니라 기존 모델 선언에 분류 및 평가 정책을 부여합니다.

### **17.3 Detail Rule**

디테일의 생성 위치와 조건을 선언합니다.

```typescript
const armorDetails = detail.rule(
  'armor-mechanical-detail',

  detail.target(
    selection.faces(
      attribute.equals('role', 'armor')
    )
  ),

  detail.distribution(
    distribution.poissonDisk({
      minDistance: 0.5
    })
  ),

  detail.source(
    random.weighted(
      weight(vent, 0.4),
      weight(bolt, 0.3),
      weight(panel, 0.3)
    )
  )
);
```

### **17.4 디테일 생성에 필요한 최소 연산**

| 기능           | 구성 방식                            |
| ------------ | -------------------------------- |
| Panelization | 면 선택 + 분할 + Inset                |
| Panel Line   | 경계 추출 + Sweep 또는 Boolean         |
| Greeble      | 표면 분포 + 부품 인스턴싱                  |
| Bolt         | Primitive + Bevel + Boolean      |
| Vent         | 반복 + Boolean                     |
| Cable        | Curve + Sweep                    |
| Rib          | Profile + Repeat                 |
| Engraving    | Curve + Boolean 또는 Height Field  |
| Damage       | Field + Deformation              |
| Edge Wear    | Curvature Field + Material Blend |

여기서 `Greeble`이나 `Panelization`을 반드시 네이티브 원자 연산으로 구현할 필요는 없습니다.

기본 연산으로 구현할 수 있다면 재사용 가능한 모델링 레시피로 제공하는 것이 좋습니다.

## **18. Detail Grammar — 디자인 규칙의 선언**

디테일을 무작위로 많이 배치하는 것과 높은 시각적 완성도를 가진 모델을 만드는 것은 다릅니다.

무분별한 디테일은 오히려 모델의 가독성과 디자인 일관성을 떨어뜨립니다.

따라서 AI가 모델을 생성할 때 사용할 수 있는 디자인 문법을 제공하는 것을 제안합니다.

### **18.1 디자인 규칙**

| 규칙                   | 역할          |
| -------------------- | ----------- |
| Hierarchy            | 형태의 중요도 구분  |
| Rhythm               | 반복과 변화      |
| Symmetry             | 대칭 구조       |
| Asymmetry            | 의도적인 비대칭    |
| Density              | 디테일 밀도      |
| Negative Space       | 비어 있는 영역 유지 |
| Alignment            | 시각적 정렬      |
| Proportion           | 요소 간 비율     |
| Contrast             | 크기 및 재질 대비  |
| Functional Placement | 기능에 맞는 배치   |

### **18.2 동일한 모델의 디테일 밀도**

[Trimaxion Drone Ship Scale Model 3D model 3D printable | CGTrader](https://images.openai.com/static-rsc-4/1xgJtQ4Tt_a3G-nndPUT1edwUb6h2GRNy005IMNMFNotxHwd3Zes9GYQKWUz4iHu4HtFEvm6l5MZaMS-kdmv9XKhi8_idSi1FOhEp2dwbujBILzn-rsWj3zE4N3XfY9lqiMy-tDfiIwzXZvH89woZQc3DC5VoFVpwiVTyk1Fk6I?purpose=inline)

**Sparse**

큰 면과 실루엣 중심

["sci-fi spaceship in the style of EVE-..." | Gallery | Stablecog](https://images.openai.com/static-rsc-4/2PN56bK7HU6F-8EqwFGvFtqDJMJLWTaFBC6qZRsJJm7i-rjYmkChW8HrBMTS4pYxupYe-DfPK1eFjcfYhUZjH7PweJ9-d54MZ2XxIQbE9WvdyCWU4Bkn3yUqYbkgzoenYkFWhAr_dCyomoSNwLrHFUNmnkxHVsQ9OBsCWRdJpsU?purpose=inline)

**Balanced**

구조적 디테일 중심

[Greeble Pack](https://images.openai.com/static-rsc-4/kiWLPJSTw-_s5Qky6ZXIw6MLNSgWycZ8AN7jiwwbWFoBguYgIVb2k0OWFOpq197htEiH-DUzZCdOWrBYkZVB8mUGHsItVw33Q-6bpm_p6kemH_jaJmmfKa4jhJgO6Iy0luBuJX7nUZBnW4vfMOr8Y-wLAkTStDJ8EHTbzgxRlYk?purpose=inline)

**Dense**

고밀도 기계적 디테일

### **18.3 디자인 정책 선언**

```typescript
const cleanSciFi = style.define(
  'clean-sci-fi',

  style.palette(
    color.hex('#E8E9E5'),
    color.hex('#252A30'),
    color.hex('#6B8DAA')
  ),

  style.detailDensity(0.35),
  style.symmetry(axis.x()),
  style.edgeTreatment('beveled'),
  style.surfaceTreatment('painted-metal')
);
```

```typescript
const spaceship = model.define(
  'capital-ship',

  model.style(cleanSciFi),

  model.part('hull', hull),
  model.part('armor', armor),
  model.part('engine', engine)
);
```

Style Definition은 그 자체로 고품질 모델을 보장하지 않습니다. 실제 생성 규칙이 Style의 속성을 읽고 적절한 모델링 연산과 재질을 선택하도록 구성되어야 합니다.

장기적으로는 프로젝트 전체에 동일한 Style Definition을 적용하여 건축물, 차량, 소품의 아트 디렉션을 일관되게 유지할 수 있습니다.

## **19. Procedural Material System**

지오메트리만으로는 고품질 모델링을 완성할 수 없습니다.

특히 AAA 수준의 시각적 디테일을 목표로 한다면 재질과 표면 생성 시스템을 모델링과 함께 발전시켜야 합니다.

### **19.1 Material 구성 요소**

| 속성                | 역할        |
| ----------------- | --------- |
| Base Color        | 기본 표면 색상  |
| Metallic          | 금속성       |
| Roughness         | 표면 거칠기    |
| Normal            | 미세한 표면 방향 |
| Height            | 표면 높이     |
| Displacement      | 실제 형상 변위  |
| Ambient Occlusion | 국소적인 차폐   |
| Emissive          | 발광        |
| Opacity           | 투명도       |
| Transmission      | 빛의 투과     |
| Clearcoat         | 추가 코팅층    |
| Anisotropy        | 방향성 반사    |

### **19.2 재질을 함수 합성으로 정의**

```typescript
const exposedMetal = material.define(
  'exposed-metal',

  material.baseColor('#858B91'),
  material.metallic(1.0),
  material.roughness(0.35)
);
```

```typescript
const whitePaint = material.define(
  'white-paint',

  material.baseColor('#E8E9E5'),
  material.metallic(0.0),
  material.roughness(0.4)
);
```

```typescript
const wornMetal = material.blend(
  whitePaint,
  exposedMetal,

  math.clamp(
    math.multiply(
      field.curvature(),
      field.noise({ scale: 2 })
    ),
    0,
    1
  )
);
```

이 예시는 곡률과 Noise를 활용해 도색이 벗겨진 금속 표면을 표현합니다.

### **19.3 Material Layering**

재질을 물리적·의미적 표면 계층으로 구성

```typescript
const industrialSurface = material.layer(
  material.base(exposedMetal),

  material.coating(
    whitePaint,
    field.constant(1)
  ),

  material.coating(
    exposedMetal,
    wearMask
  ),

  material.coating(
    dustMaterial,
    dustMask
  )
);
```

### **19.4 Procedural Texture**

| 분류         | 연산                                     |
| ---------- | -------------------------------------- |
| Pattern    | checker, brick, stripe, tile           |
| Noise      | perlin, voronoi, fbm                   |
| Transform  | scale, rotate, warp                    |
| Blend      | mix, multiply, add, overlay            |
| Mask       | threshold, gradient, curvature         |
| Filter     | blur, sharpen, dilate, erode           |
| Conversion | heightToNormal, colorToMask            |
| Output     | baseColor, normal, roughness, metallic |

가능한 한 기존 Field 및 수학 연산을 재사용하고, Texture 전용 연산은 이미지 공간에서 필요한 기능으로 제한합니다.

## **20. Geometry Detail과 Surface Detail의 분리**

모든 디테일을 실제 지오메트리로 생성하면 폴리곤 수와 렌더링 비용이 급격하게 증가합니다.

반대로 모든 디테일을 텍스처로 표현하면 가까운 거리에서 입체감과 실루엣이 부족해집니다.

따라서 디테일을 적절한 표현 방식으로 변환하는 체계가 필요합니다.

| 디테일       | 권장 표현                      |
| --------- | -------------------------- |
| 전체 실루엣    | Geometry                   |
| 대형 장갑판    | Geometry                   |
| 돌출된 기계 부품 | Geometry 또는 Instance       |
| 중형 볼트     | Instance 또는 Geometry       |
| 작은 볼트     | Normal Map 또는 Instance     |
| 패널 경계     | Geometry, Height 또는 Normal |
| 표면 요철     | Normal 또는 Displacement     |
| 스크래치      | Material / Texture         |
| 오염        | Material / Texture         |
| 문자 및 마킹   | Decal                      |

[Rectangular white plate texture with rivets](https://images.openai.com/static-rsc-4/X0aExKSVYGtAy9jJRqVJKOuNKqG2-rQUOE1jL4HJrhLIb3WWxPNmM-eI02WWF0BQ5Tq_rz0Zm8zaJ0bp8KGMEtesiTmgKwQeHfDO09g3xCsyhe9Ge9EtpAeGpYmL1q7E3-4XMfdAHKFHbL6f557GE-1c3xpyi7-GOWa0shN5OsB7xyOHEIlNoCvh_dAAULJH?purpose=inline)

**Geometry**

[Normal Map Generator Gallery: Real-World Examples](https://images.openai.com/static-rsc-4/jRqqM1-RHDI6TAeBxeffuZKh1ZSkrxoFENgjfQWRsOVCqeP9nyWtt8T-PjkNx24J9-1kMRnZjRKJBXOccO_ADZhH789wrJ2ECTmRDKdrhLoQ3IPGkkwxvSHpcezjJrEqFHS7XkhGg-uvix3J6WYEPJljVWlvjAU4FutHL-l6H-0?purpose=inline)

**Normal Map**

[Easy Sci-fi (Displacement Maps) :: Behance](https://images.openai.com/static-rsc-4/Q4WeUDeVDOiVkvuW0bTwvCRZRM0zP3nQl-iDo8yU9l127EUDoAnSeW1BhqR3Flg-8fn_DCS0bv8LucaeZn87VeQ53VMSr4R_BRWtTDcj180_8ntnH5uTTwVPBX1QsO_TnzUAWcIxY1yQ6mEnj8z6nQilScAJxq0bEPM-ItmJ6Bk?purpose=inline)

**Height Map**

### **20.1 Detail Representation Policy**

```typescript
detail.policy(
  detail.geometry(
    detail.projectedSizeGreaterThan(8)
  ),

  detail.normalMap(
    detail.projectedSizeBetween(1, 8)
  ),

  detail.omit(
    detail.projectedSizeLessThan(1)
  )
);
```

여기서 크기는 화면에 투영된 픽셀 크기를 의미합니다.

이러한 정책을 지원하려면 미리 생성된 표현별 에셋, Baking 결과, 런타임 LOD 선택 체계가 함께 필요합니다.

초기에는 빌드 시점에 명시적으로 표현 방식을 선택하고, 이후 카메라 거리 및 화면 크기에 따른 자동 전환으로 확장하는 것이 현실적입니다.

## **21. UV 및 Baking System**

프로시저럴 모델링을 실제 게임 에셋으로 활용하려면 UV와 Baking이 필요합니다.

### **21.1 UV 연산**

| 함수           | 역할           |
| ------------ | ------------ |
| planar       | 평면 투영        |
| box          | 박스 투영        |
| cylindrical  | 원통 투영        |
| spherical    | 구면 투영        |
| unwrap       | UV 전개        |
| pack         | UV Island 배치 |
| seam         | UV 경계 정의     |
| normalize    | UV 크기 정규화    |
| texelDensity | 텍셀 밀도 조정     |

### **21.2 Baking**

```typescript
const bakedAsset = asset.bake(
  highDetailModel,

  bake.target(lowDetailModel),

  bake.outputs(
    bake.normal(),
    bake.ambientOcclusion(),
    bake.curvature(),
    bake.height(),
    bake.baseColor()
  ),

  bake.resolution(2048)
);
```

### **21.3 고해상도 모델과 게임용 모델**

[Reactor 3D Models for Free Download - Meshy](https://images.openai.com/static-rsc-4/xoHbh6wBkzSsbVlfznkrrGNrCjVb-v8lILiHVDRQox-EOinyPIp3VRUcE_QrNdGarnqV1dY0zD8T2DQ1Zhh_idfHKOq-S896Sukw3AWkueAE4i89NPPVTLBg7axy8VuLQacM8MQfyQt5WZCTxPPlJ03x4ITs7XmRdUQjxgy4d1g?purpose=inline)

**High-poly Source**

모든 구조적 디테일 포함

[3D model Sci-Fi Industrial Crate Collection Game Ready PBR Textures VR / AR / low-poly rigged | CGTrader](https://images.openai.com/static-rsc-4/INWuyXN3Ab36dfsLPR7DUeU0qs10yZ0LrkI_jJq6sh0O1hiM9Jz3oyO29YmwE0PB5DrG2bCbI8TzyKep1SUWIlh-7zACJhGvYt_j7rlpia3sN8Nr4x-5ARmn77bq5X8F0rx6eJqRmUDZdAbtXz0PcAdeMUN9iK1KRgKR0VkCOAs?purpose=inline)

**Game-ready Asset**

최적화된 Mesh 및 Baking 결과

Geometry Simplification + Texture Baking

원본 선언에서 고해상도 모델과 최적화된 모델을 함께 생성할 수 있다면 에셋 제작 및 최적화 과정을 하나의 파이프라인으로 통합할 수 있습니다.

## **22. SDF 및 Volume Modeling**

Polygon Mesh만으로는 부드러운 Boolean, 유기체 형상, 자연환경, 복잡한 표면 결합을 구현하기 어려운 경우가 있습니다.

이러한 영역에서는 SDF(Signed Distance Field)를 지원하는 것이 유용합니다.

### **22.1 SDF 개념**

\\[ d(p) \begin{cases} <0 & \text{Inside}\\\ =0 & \text{Surface}\\\ >0 & \text{Outside} \end{cases} \\]

### **22.2 SDF 연산**

| 함수             | 역할         |
| -------------- | ---------- |
| sphere         | 구체 거리장     |
| box            | 박스 거리장     |
| capsule        | 캡슐 거리장     |
| torus          | 토러스 거리장    |
| union          | 거리장 결합     |
| subtract       | 거리장 차집합    |
| intersect      | 거리장 교집합    |
| smoothUnion    | 부드러운 결합    |
| smoothSubtract | 부드러운 제거    |
| offset         | 표면 확장 및 축소 |
| repeat         | 공간 반복      |
| displace       | 거리장 변형     |

```typescript
const rock = pipe(
  sdf.smoothUnion(
    sdf.sphere(2),
    sdf.box(2, 3, 1)
  ),

  sdf.displace(
    field.noise({
      scale: 0.5,
      amplitude: 0.2
    })
  ),

  geometry.fromSDF({
    resolution: 128
  })
);
```

### **22.3 Geometry Representation 변환**

표현 방식 간 변환. 일부 변환은 근사 및 정보 손실을 수반합니다.

변환 연산을 명시적으로 제공하면 모델의 특정 부분에는 Mesh를 사용하고, 다른 부분에는 SDF를 사용하는 복합 모델링이 가능합니다.

## **23. Reusable Modeling Recipe**

원자적 모델링 연산만 제공하면 AI는 매번 복잡한 연산 조합을 다시 작성해야 합니다.

따라서 반복적으로 사용되는 모델링 패턴을 재사용 가능한 선언으로 제공해야 합니다.

### **23.1 Recipe와 원자 연산의 차이**

| 구분    | 원자 연산           | Recipe                |
| ----- | --------------- | --------------------- |
| 목적    | 최소 계산 단위        | 특정 제작 패턴              |
| 구현    | Geometry Kernel | 기존 함수 합성              |
| 예시    | bevel, extrude  | armorPanel, staircase |
| 확장 주체 | 엔진 개발자          | 사용자 및 AI              |
| 조회    | API Registry    | Definition Registry   |

### **23.2 Recipe 예시**

```typescript
const armorPanel = recipe.define(
  'armor-panel',

  recipe.parameters(
    parameter.float('width', 4),
    parameter.float('height', 2),
    parameter.float('thickness', 0.2),
    parameter.float('bevel', 0.05)
  ),

  recipe.output(
    pipe(
      geometry.box(
        parameter.ref('width'),
        parameter.ref('thickness'),
        parameter.ref('height')
      ),

      geometry.bevel(
        parameter.ref('bevel')
      )
    )
  )
);
```

사용하는 측에서는 일반 모델링 연산과 유사하게 합성합니다.

```typescript
const armor = recipe.use(
  'armor-panel',

  parameter.values({
    width: 6,
    height: 3,
    thickness: 0.4
  })
);
```

### **23.3 기본 제공 Recipe Library**

| 분류             | Recipe 예시                              |
| -------------- | -------------------------------------- |
| Mechanical     | bolt, nut, gear, bearing, hinge        |
| Industrial     | vent, pipe, valve, cable, radiator     |
| Architecture   | wall, window, door, stair, column      |
| Sci-Fi         | armorPanel, thruster, sensor, bulkhead |
| Nature         | rock, branch, leaf, root               |
| Furniture      | table, chair, shelf, cabinet           |
| Infrastructure | road, rail, bridge, tunnel             |

이러한 Recipe는 엔진 코어의 네이티브 기능으로 계속 추가할 필요가 없습니다.

프로젝트, 사용자, AI가 새로운 Recipe를 생성하고 등록할 수 있어야 합니다.

**엔진의 모델링 역량이 코드베이스의 크기뿐만 아니라 재사용 가능한 생성 지식의 축적에 따라 발전하는 구조입니다.**

## **24. Modeling IR**

모델링 선언은 TypeScript 함수 호출에만 존재해서는 안 됩니다.

기존 Everlight의 방향과 마찬가지로 구조화된 IR로 변환할 수 있어야 합니다.

### **24.1 IR의 논리적 구조**

```typescript
interface ModelingOperationIR {
  id: OperationId;
  operation: OperationReference;

  inputs: ValueReference[];
  parameters: ParameterValueMap;

  outputType: TypeReference;

  metadata?: {
    label?: string;
    tags?: string[];
    provenance?: SourceReference;
  };
}
```

별도의 독립적인 IR 형식을 강제하기보다 기존 공통 Operation IR을 확장하거나 재사용합니다.

### **24.2 JSON 표현 예시**

```json
{
  "id": "spaceship.hull",
  "type": "model.definition",
  "parameters": {
    "length": 120,
    "width": 40,
    "height": 18
  },
  "operations": [
    {
      "id": "base",
      "operation": "geometry.box",
      "parameters": {
        "x": { "parameter": "length" },
        "y": { "parameter": "height" },
        "z": { "parameter": "width" }
      }
    },
    {
      "id": "bevel",
      "operation": "geometry.bevel",
      "inputs": [
        { "operation": "base" }
      ],
      "parameters": {
        "amount": 0.8
      }
    }
  ],
  "output": {
    "operation": "bevel"
  }
}
```

### **24.3 Progressive Editing**

AI는 모델 전체를 다시 작성하지 않고 필요한 부분만 수정할 수 있어야 합니다.

```json
[
  {
    "op": "replace",
    "path": "/parameters/length",
    "value": 180
  }
]
```

이 변경을 적용하면 실행기는 다음을 판단합니다.

- 어떤 Parameter가 변경되었는가?
- 어떤 Operation이 영향을 받는가?
- 어떤 기존 결과를 재사용할 수 있는가?
- 어떤 GPU Resource를 갱신해야 하는가?

이는 기존 Progressive JSON 및 반응형 실행 구조를 그대로 활용할 수 있는 영역입니다.

## **25. Geometry Execution Plan**

모델링 선언은 선형적인 파이프라인뿐만 아니라 분기와 병합을 포함하는 의존성 그래프로 컴파일될 수 있어야 합니다.

Hull, Engine, Armor 생성은 의존성이 허용하는 범위에서 독립적으로 실행할 수 있습니다.

### **25.1 실행 단계**

| 단계          | 처리                 |
| ----------- | ------------------ |
| Resolve     | 참조 및 Definition 해석 |
| Validate    | 타입, 입력, 제약 검증      |
| Normalize   | 연산 표현 정규화          |
| Analyze     | 의존성과 부수 효과 분석      |
| Optimize    | 중복 연산 및 불필요한 변환 제거 |
| Schedule    | 실행 순서 및 실행 환경 결정   |
| Evaluate    | 실제 Geometry 계산     |
| Materialize | 최종 에셋 생성           |
| Publish     | 에셋 및 관측 정보 제공      |

### **25.2 실행 최적화**

다음과 같은 연산 최적화를 검토할 수 있습니다.

```typescript
pipe(
  geometry.translate(1, 0, 0),
  geometry.translate(2, 0, 0),
  geometry.translate(3, 0, 0)
);
```

위 선언은 의미 보존이 가능한 경우 다음과 같이 최적화할 수 있습니다.

```typescript
geometry.translate(6, 0, 0);
```

추가 최적화 대상은 다음과 같습니다.

| 최적화                        | 효과              |
| -------------------------- | --------------- |
| Transform Fusion           | 변환 연산 통합        |
| Common Subexpression       | 동일한 생성 결과 재사용   |
| Dead Operation Elimination | 사용하지 않는 결과 제거   |
| Lazy Materialization       | 불필요한 Mesh 생성 방지 |
| Instance Preservation      | 복제 메모리 절감       |
| Constant Folding           | 고정 계산 사전 처리     |
| Field Fusion               | 여러 Field 계산 통합  |
| Buffer Reuse               | 메모리 할당 감소       |

Topology를 변경하는 연산은 순서에 따라 결과가 달라질 수 있으므로 일반적인 수학 연산처럼 자유롭게 재배치해서는 안 됩니다.

## **26. Incremental Evaluation 및 Caching**

AI가 모델을 반복적으로 수정하는 환경에서는 전체 모델을 매번 재생성하는 비용이 커질 수 있습니다.

### **26.1 변경 영향 범위 분석**

**Incremental Evaluation 시뮬레이션**

선체 변경엔진 변경재질 변경

재평가

기존 결과 재사용

독립적인 부품과 재질을 가정한 실행 계획 예시입니다. 실제 재평가 범위는 선언된 의존성에 따라 결정됩니다.

### **26.2 Cache Key**

캐시 식별자는 다음 정보를 기반으로 구성합니다.

\\[ K=H(O,V,P,I,C) \\]

| 요소 | 의미                    |
| -- | --------------------- |
| O  | Operation 식별자         |
| V  | Operation 구현 버전       |
| P  | 정규화된 Parameter        |
| I  | 입력 데이터의 식별자 또는 Hash   |
| C  | 실행 결과에 영향을 주는 Context |

실행 Context에는 Seed, 품질 정책, 정밀도, 외부 에셋 버전 등이 포함될 수 있습니다.

### **26.3 캐시 계층**

| 계층                 | 대상                   |
| ------------------ | -------------------- |
| Operation Cache    | 개별 연산 결과             |
| Geometry Cache     | 생성된 지오메트리            |
| Texture Cache      | 생성된 텍스처              |
| Asset Cache        | 완성된 에셋               |
| GPU Resource Cache | GPU Buffer 및 Texture |

캐시는 기본적으로 실행 최적화 수단이며 모델의 원본 상태를 대체하지 않습니다.

### **26.4 결정적 생성**

```typescript
model.seed(42);
```

동일한 선언, 입력, Seed 및 호환되는 실행 환경에서는 동일하거나 허용 오차 범위 내에서 동등한 결과를 생성해야 합니다.

CPU와 GPU, 서로 다른 플랫폼 간 부동소수점 계산은 비트 단위로 일치하지 않을 수 있으므로 결정성의 수준을 구분하는 것이 좋습니다.

| 수준         | 의미              |
| ---------- | --------------- |
| Structural | 동일한 부품과 구조      |
| Numerical  | 허용 오차 내 동일한 값   |
| Bitwise    | 완전히 동일한 바이너리 결과 |

## **27. CPU 및 GPU Execution**

Everlight는 WebGPU를 기반으로 하고 있으므로 모델링 연산 역시 GPU를 활용할 수 있습니다.

다만 모든 모델링 연산을 GPU로 실행하는 것이 좋은 것은 아닙니다.

### **27.1 실행 환경 분류**

| 연산                    | 초기 권장 실행 환경 |
| --------------------- | ----------- |
| Primitive Generation  | CPU         |
| Topology Editing      | CPU / WASM  |
| Boolean               | CPU / WASM  |
| Mesh Repair           | CPU / WASM  |
| Constraint Validation | CPU         |
| Vertex Transformation | GPU 또는 CPU  |
| Field Evaluation      | GPU 또는 CPU  |
| Noise Generation      | GPU         |
| Texture Generation    | GPU         |
| Scatter               | GPU 또는 CPU  |
| SDF Sampling          | GPU         |
| Mesh Simplification   | CPU / WASM  |
| Baking                | GPU         |

### **27.2 Execution Backend**

```typescript
interface ModelingBackend {
  capabilities: CapabilitySet;

  evaluate(
    operation: OperationIR,
    inputs: ResolvedInputs,
    context: ExecutionContext
  ): Promise<EvaluationResult>;
}
```

특정 연산이 어느 실행 환경에서 수행되는지는 모델의 의미와 분리합니다.

```typescript
execution.policy(
  execution.preferGPU(),
  execution.allowCPUFallback()
);
```

CPU와 GPU를 오가는 데이터 전송 비용도 실행 계획에서 고려해야 합니다.

### **27.3 병렬 처리**

독립적인 부품 생성, Texture 생성, Field 평가 등은 별도의 복잡한 사용자 코드 없이도 병렬 실행이 가능해야 합니다.

다만 실행기가 다음 조건을 확인할 수 있어야 합니다.

- 입력과 출력의 의존성
- 공유 데이터의 변경 여부
- 메모리 사용량
- CPU Worker 및 GPU Queue 가용성
- 외부 리소스 접근 여부

병렬화는 모델링 API의 의미가 아니라 실행 계획의 최적화에 속합니다.

## **28. Runtime Modeling과 Offline Modeling**

모델링 시스템이 반드시 에디터에만 존재해야 하는 것은 아닙니다.

게임 실행 중에도 모델링 선언을 평가할 수 있다면 새로운 게임플레이 영역으로 확장됩니다.

| 실행 유형                 | 활용            |
| --------------------- | ------------- |
| Editor Evaluation     | 모델 제작 및 편집    |
| Build Evaluation      | 게임 에셋 사전 생성   |
| Runtime Evaluation    | 게임 중 동적 모델 생성 |
| Streaming Evaluation  | 필요한 영역만 생성    |
| Background Evaluation | 비동기 고품질 모델 생성 |
| Headless Evaluation   | 서버 및 자동화 환경   |

### **28.1 Runtime 활용 사례**

[Steam Community :: Astrometica](https://images.openai.com/static-rsc-4/-wuj-AtCciNt1JQDkO10e3wKBcW2hw5ta3WWi6B86Kn7Bofhd0XLmAlHAhiAbeQIXnJOxaL6rvqlpvBVERx4-6HT-UD2g9MMu5TN7J4XYMHZVL_HjLtxoq2Pr66_7FJ4c8IzM69NIyhMzjAEziafU5C9ZtSa4yCf21iGfi3sLWk?purpose=inline)

**건설 게임**

플레이어가 선언한 구조물 생성

[ASCENDANT on Steam](https://images.openai.com/static-rsc-4/RkSgmJaV-poCiGD6C9cDHcGGM_yeIy7p9rTkYBJn1gvFoTh59dczaEPfCckK74MT_ymVAUz9ANyUPMpY7rywVUv5CF1i9IHaTAp5yzt_PUpz8ow97wR6u0vTfCnPEa1XqZgHQ2qZbYa0vjsDcUJFOT3ynnay4rk6kYaQmbZ-aus?purpose=inline)

**장비 커스터마이징**

부품 및 파라미터에 따른 모델 변화

[How long will it take for humans to colonize another planet? | Education](https://images.openai.com/static-rsc-4/qeOKZvKiU2JXV1gilr0g7q1a0QbqKMwZg6U0xFQlB9X_x3pI7irK89w55CMZAfJ-N4nqMxX0-KmjJob1VpTdSwwDtvhBB5qpy3ksmABTsjJh0SP5stjqOV3FGQk8wTjOzOAEV2bi4H-P0x2Al61Svig5bRtFjPF1eFpoqZShj4w?purpose=inline)

**프로시저럴 월드**

공간과 Seed 기반 환경 생성

[Crater Generator | BlendAtlas](https://images.openai.com/static-rsc-4/9SGmUNkmzsD3PXWXycDTQ6azqJW_PSXyjnWjITnC58M1mVgCfw283__d1URm7Kwlmf1LPv4cgfc64WaCoM1sL8HA5plINlHTjoES_OK0wkgXp6K4X9EKrdjMIU0dsh2NhgLUpa3E3zOuI7sNHuASab-UC20aIuW2NVVcMj2hXuc?purpose=inline)

**환경 변형**

게임 상태에 따른 지오메트리 갱신

### **28.2 Multi-Rate Execution 활용**

모델링 계산이 반드시 매 프레임 실행되어야 하는 것은 아닙니다.

기존에 논의한 Multi-Rate Execution을 활용할 수 있습니다.

| 작업              | 실행 정책 예시        |
| --------------- | --------------- |
| 단순 Transform    | 매 프레임           |
| 파라미터 편집 Preview | 변경 시, 제한된 갱신 빈도 |
| 동적 Mesh 변형      | 필요에 따른 주기적 실행   |
| 복잡한 Boolean     | 이벤트 기반 비동기 실행   |
| Texture 생성      | 변경 시 또는 백그라운드   |
| 고품질 Baking      | 오프라인 또는 유휴 시간   |

예를 들어 플레이어가 건축물을 수정하는 동안에는 간단한 Preview를 보여주고, 수정이 완료되면 고품질 모델을 생성할 수 있습니다.

## **29. Multi-World 활용**

기존 Everlight의 Multi-World 개념을 활용하면 모델링 작업과 실제 게임 실행을 분리할 수 있습니다.

모델링 전용 World에서는 에셋을 생성하고, Preview World에서는 조명이나 거리별 품질을 확인하며, Game World에서는 검증된 버전의 에셋을 사용합니다.

다만 Geometry Kernel 자체는 World의 존재를 요구하지 않아야 합니다. Multi-World는 모델링 결과를 활용하고 검증하는 환경으로 사용합니다.

## **30. Editor Integration**

모델링 기능을 위한 별도의 전통적인 DCC 에디터를 처음부터 만들 필요는 없습니다.

기존 Everlight의 공간형 캔버스 및 Projection 기반 에디터를 활용하는 방향이 적합합니다.

Everlight 공간형 캔버스에 모델링 Projection을 배치한 개념 설계

### **30.1 제공할 Projection**

| Projection          | 역할                |
| ------------------- | ----------------- |
| 3D Viewport         | 모델 공간 표현          |
| Operation Graph     | 생성 연산 관계          |
| Declaration View    | TypeScript 및 JSON |
| Parameter Inspector | 입력값 편집            |
| Attribute Table     | 지오메트리 속성 조회       |
| Topology View       | 정점·모서리·면 구조       |
| Material Graph      | 재질 생성 관계          |
| UV View             | UV Island 편집      |
| Assembly View       | 부품 및 결합 관계        |
| Dependency View     | 변경 영향 범위          |
| Profiling View      | 생성 비용 및 병목        |
| History View        | 모델 변경 이력          |

### **30.2 Shared Selection**

3D Viewport에서 장갑판을 선택하면 다음 상태가 함께 갱신됩니다.

- 해당 Part의 Inspector
- 장갑판을 생성한 Operation
- 장갑판에 적용된 Material
- 관련 Parameter
- 원본 선언의 위치
- 해당 부품의 생성 비용

### **30.3 Semantic Zoom**

Model

전체 우주선 및 구조적 실루엣

Assembly

선체, 엔진, 장갑판의 관계

Part

개별 장갑판의 생성 규칙

Operation

Box, Bevel, Inset 등의 연산

Element

Face, Edge, Vertex 및 Attribute

단순히 카메라를 확대하는 것이 아니라 사용자가 다루는 의미적 추상화 수준이 변화하는 구조입니다.

### **30.4 Editable Projection**

3D Viewport에서 직접 면을 이동하거나 크기를 변경했을 때도 가능한 경우 원본 선언에 반영해야 합니다.

다만 생성된 Mesh의 모든 변경을 원본 Parameter로 역변환하는 것은 일반적으로 불가능합니다.

따라서 다음 정책을 구분합니다.

| 편집 유형                | 처리                                |
| -------------------- | --------------------------------- |
| Parameter로 표현 가능     | 기존 Parameter 수정                   |
| 기존 Operation으로 표현 가능 | Operation 수정                      |
| 새로운 연산 필요            | Operation 추가                      |
| 직접 Mesh 편집           | Mesh Edit Delta 또는 별도 Mesh Source |
| 역변환 불가능              | 명시적 Bake 후 편집                     |

이 정책은 비파괴적 모델링을 유지하면서도 직접 모델링 작업을 제한하지 않도록 하기 위한 것입니다.

## **31. AI Native Modeling**

이 시스템의 가장 큰 차별점은 AI가 모델링 결과뿐만 아니라 모델링의 생성 과정을 이해하고 수정할 수 있다는 것입니다.

### **31.1 AI가 조회할 수 있어야 하는 정보**

| 정보                  | 목적        |
| ------------------- | --------- |
| Operation Signature | 연산 사용법    |
| Input / Output Type | 합성 가능 여부  |
| Parameter Schema    | 유효한 입력값   |
| Selection Domain    | 적용 가능한 요소 |
| Attribute Effects   | 속성 변경 여부  |
| Topology Effects    | 구조 변경 여부  |
| Execution Cost      | 예상 생성 비용  |
| Determinism         | 재현 가능성    |
| Examples            | 사용 예시     |
| Recipes             | 기존 제작 지식  |

### **31.2 API Discovery 예시**

CLI 명령은 기존 verb-first 방향을 고려하여 다음과 같이 구성할 수 있습니다.

```bash
everlight find operation --domain geometry
everlight find operation --effect topology
everlight describe operation geometry.bevel
everlight find recipe --tag sci-fi
everlight describe recipe armor-panel
```

기존 API Documentation Registry가 모델링 연산도 동일하게 조회할 수 있어야 합니다.

### **31.3 AI 제작 워크플로우**

1

**Understand**

사용자 요구사항 및 아트 디렉션 분석

2

**Discover**

사용 가능한 Operation 및 Recipe 조회

3

**Compose**

모델 생성 선언 작성

4

**Evaluate**

Geometry 및 Material 생성

5

**Inspect**

렌더링 결과, 구조, 품질, 비용 확인

6

**Refine**

Parameter 및 Operation 부분 수정

7

**Validate**

제약, 품질 및 성능 검증

품질 목표에 도달할 때까지 Inspect → Refine → Evaluate 반복

### **31.4 AI에게 제공할 진단 정보**

```json
{
  "model": "capital-ship",
  "status": "warning",
  "diagnostics": [
    {
      "code": "NON_MANIFOLD_EDGE",
      "part": "hull",
      "operation": "boolean-12",
      "count": 14
    },
    {
      "code": "DETAIL_BUDGET_EXCEEDED",
      "part": "armor",
      "actualTriangles": 420000,
      "targetTriangles": 200000
    }
  ]
}
```

AI는 이러한 구조화된 진단 결과를 기반으로 문제가 발생한 부분을 찾아 수정할 수 있습니다.

### **31.5 Visual Feedback**

정량적 진단만으로는 미적 품질을 판단하기 어렵습니다.

따라서 AI가 다음 결과를 조회할 수 있어야 합니다.

| 결과                  | 목적          |
| ------------------- | ----------- |
| Turntable Render    | 전체 형태 평가    |
| Orthographic Render | 비율 및 구조 평가  |
| Close-up Render     | 세부 디테일 평가   |
| Wireframe           | Topology 확인 |
| Normal View         | 표면 방향 검사    |
| Material View       | 재질 구성 확인    |
| LOD Comparison      | 거리별 품질 비교   |
| Silhouette View     | 실루엣 평가      |

이를 통해 AI는 모델을 생성하고 끝내는 것이 아니라 시각적으로 평가하고 개선하는 반복적인 제작 작업을 수행할 수 있습니다.

## **32. CLI 및 Headless Modeling**

모델링 기능은 에디터 없이도 사용할 수 있어야 합니다.

```bash
# 모델 선언 검증
everlight validate model capital-ship

# 모델 생성
everlight evaluate model capital-ship

# 파라미터 변경
everlight patch model capital-ship \
  --parameter length=180

# 생성 결과 검사
everlight inspect model capital-ship

# 특정 부품 검사
everlight inspect model capital-ship \
  --part armor

# 실행 계획 조회
everlight explain model capital-ship

# 생성 비용 측정
everlight profile model capital-ship

# 미리보기 렌더링
everlight render model capital-ship \
  --view turntable

# 에셋 내보내기
everlight export model capital-ship \
  --format glb
```

위 명령은 제안된 인터페이스이며 현재 구현된 CLI 명령을 의미하지 않습니다.

Headless 환경에서는 WebGPU를 사용할 수 없는 경우를 고려해 CPU Backend를 통한 모델 생성과 검증을 지원하는 것이 좋습니다. 렌더링은 사용 가능한 그래픽 Backend가 있는 환경에서 수행합니다.

## **33. Asset Pipeline 및 외부 도구 연동**

Everlight 내부 모델링을 지원한다고 해서 외부 도구의 사용을 제한해서는 안 됩니다.

### **33.1 지원 포맷**

| 포맷         | 용도                   | 우선순위 |
| ---------- | -------------------- | ---- |
| glTF / GLB | 게임용 3D 에셋            | P0   |
| OBJ        | 기본 Mesh 교환           | P1   |
| STL        | Solid 및 제작용 형상       | P2   |
| PLY        | Point Cloud 및 Mesh   | P2   |
| USD        | 복잡한 Scene 및 제작 파이프라인 | P3   |
| FBX        | 기존 DCC 및 애니메이션 에셋    | 검토   |

### **33.2 외부 에셋 합성**

```typescript
const importedEngine = asset.import(
  'assets/engine.glb'
);
```

```typescript
const spaceship = model.define(
  'capital-ship',

  model.part(
    'hull',
    proceduralHull
  ),

  model.part(
    'engine',
    importedEngine
  )
);
```

외부 에셋도 동일한 Assembly, Transform, Attribute, Material 체계에서 활용할 수 있어야 합니다.

### **33.3 외부 Geometry Kernel 연동**

| 기술            | 검토 목적                   |
| ------------- | ----------------------- |
| Manifold      | 안정적인 Solid Boolean      |
| Open CASCADE  | CAD 및 정밀 곡면 모델링         |
| CGAL          | 고급 계산 지오메트리             |
| meshoptimizer | Mesh 최적화 및 단순화          |
| xatlas        | UV Atlas 생성             |
| Blender       | 외부 모델링 및 Baking Backend |

모든 라이브러리를 도입하는 것이 아니라 필요한 연산에 따라 선택합니다. WASM 호환성, 라이선스, 바이너리 크기, 성능 및 유지보수 비용을 검토해야 합니다.

### **33.4 Source Asset과 Evaluated Asset**

```typescript
interface SourceAsset {
  id: AssetId;
  definition: ModelDefinitionIR;
  version: Version;
}
```

```typescript
interface EvaluatedAsset {
  source: AssetReference;
  sourceHash: string;

  meshes: MeshReference[];
  materials: MaterialReference[];
  textures: TextureReference[];

  bounds: Bounds;
  metadata: AssetMetadata;
}
```

Source Asset은 제작의 원본이고 Evaluated Asset은 실행 및 배포를 위한 결과입니다.

이러한 구분을 통해 게임 배포 시 모델링 시스템 전체를 포함하지 않고 사전 생성된 에셋만 배포할 수도 있습니다.

## **34. Geometry Quality 및 자동 검증**

AI가 생성한 모델은 시각적으로 정상처럼 보여도 내부적으로 문제가 존재할 수 있습니다.

따라서 자동 검증 기능이 필수적입니다.

### **34.1 Geometry Validation**

| 검사                  | 목적                |
| ------------------- | ----------------- |
| Invalid Vertex      | NaN 및 Infinity 탐지 |
| Degenerate Face     | 면적이 없는 면 탐지       |
| Duplicate Vertex    | 중복 정점 탐지          |
| Duplicate Face      | 중복 면 탐지           |
| Non-manifold Edge   | 비정상 Topology 탐지   |
| Self Intersection   | 자체 교차 탐지          |
| Inconsistent Normal | 면 방향 불일치          |
| Open Boundary       | 열린 경계 탐지          |
| UV Overlap          | 의도하지 않은 UV 중첩     |
| Invalid Index       | 잘못된 정점 참조         |
| Material Reference  | 유효하지 않은 재질 참조     |
| Budget Violation    | 에셋 비용 초과          |

모든 열린 Mesh가 잘못된 모델인 것은 아닙니다. Plane이나 천과 같은 모델은 열린 경계가 정상입니다.

따라서 검증 규칙은 모델의 의미 및 사용 목적에 따라 선택할 수 있어야 합니다.

### **34.2 Validation Profile**

```typescript
validation.profile(
  'solid-mechanical-part',

  validation.finiteVertices(),
  validation.manifold(),
  validation.closedSurface(),
  validation.noSelfIntersection()
);
```

```typescript
validation.profile(
  'game-environment-prop',

  validation.finiteVertices(),
  validation.validUV(),
  validation.validMaterials(),
  validation.triangleBudget(50_000)
);
```

### **34.3 자동 복구**

```typescript
const repaired = pipe(
  geometrySource,

  geometry.weld({
    tolerance: 0.0001
  }),

  geometry.removeDegenerateFaces(),
  geometry.recalculateNormals()
);
```

자동 복구 역시 원본 선언을 조용히 변경하는 방식이 아니라 명시적인 Operation으로 표현해야 합니다.

## **35. Geometry Optimization 및 LOD**

고품질 모델을 생성하는 능력과 고품질 모델을 효율적으로 렌더링하는 능력은 함께 발전해야 합니다.

### **35.1 최적화 역량**

| 기능                     | 역할                     |
| ---------------------- | ---------------------- |
| Simplification         | 폴리곤 수 감소               |
| Decimation             | 불필요한 정점 제거             |
| Vertex Welding         | 중복 정점 통합               |
| Index Optimization     | GPU Vertex Cache 효율 개선 |
| Mesh Reordering        | 메모리 접근 효율 개선           |
| Meshlet Generation     | GPU 기반 Culling 단위 생성   |
| Instancing             | 반복 부품 공유               |
| Material Consolidation | 재질 및 Draw Call 최적화     |
| Texture Atlas          | 텍스처 통합                 |
| Collision Proxy        | 단순화된 충돌 형상 생성          |

### **35.2 Procedural LOD**

[sci fi Machine Parts - Cyberpunk design - PBR  3D Model Pack | CGTrader](https://images.openai.com/static-rsc-4/bq76UTl6dV1Q7jKCs-_G9VyHRh07CtqUX8RQSAjCdvmExpfvOaIGL8EXS2IkgYIrYEc7OLS_6O8EX9AkEe3OUx9oEU84Za1aScoXkJ5iByCrRUGw1-SoySKcx-biH7KY_KX4ohB-Xc8k3A09nxHDok3eg9Dt9K9KUCL7J-VNun8?purpose=inline)

**LOD 0**

전체 디테일

[Sci-Fi Power Generator - Low Poly - Game Ready - PBR 3D - TurboSquid 1796817](https://images.openai.com/static-rsc-4/qY8i1CJ0RZq1WHa6SIVcASSzjg6R5NS65T1Y4FJC1ct-CLv6IAbhFXYpro-WhoNp6woepNyrLLFkVrEXF8cgELAqfVWGoEayRVOsY_vBmDsf3V4dG46LXjsBJ1NVSD0Vg2YSYE9LOMERIH81cK6zG_JB10rMNkiwpHJ4z5csvPM?purpose=inline)

**LOD 1**

구조적 디테일 유지

[engine_r - Download Free 3D model by lazier6666 \[e6dcbc0\] - Sketchfab](https://images.openai.com/static-rsc-4/Bv60ASfO9WQVz6AXoHddimo1MG-VwHeZw0qy51NzfrAN1PEVK1il2j5xUxDk5iMbs5j2xEbB-LVUTrg2lYh1Zs5prCzjjWH33oLsuiJEsFQWwfKNkRJb8WyBH3jSpfQIYeb-z_1kt7o2Tm4wG57ukH0DMGvIpfTklPj-IYpvH88?purpose=inline)

**LOD 2**

실루엣 중심

일반적인 Mesh Simplification뿐만 아니라 원본 생성 규칙을 이용한 LOD를 지원할 수 있습니다.

```typescript
const spaceship = model.define(
  'capital-ship',

  model.geometry(
    spaceshipGeometry
  ),

  model.lod(
    lod.level(0,
      detail.include('primary'),
      detail.include('secondary'),
      detail.include('tertiary')
    ),

    lod.level(1,
      detail.include('primary'),
      detail.include('secondary')
    ),

    lod.level(2,
      detail.include('primary')
    )
  )
);
```

이는 이미 생성된 Mesh를 단순화하는 것과 달리 생성 단계에서 불필요한 디테일 자체를 제외할 수 있다는 장점이 있습니다.

두 방식을 함께 사용할 수 있어야 합니다.

### **35.3 에셋 비용 정책**

**Instancing 비용 비교**

반복 부품 수

1,000개

부품당 Triangle

2,000

Mesh 개별 복제

# **2,000,000**

저장되는 Triangle

원본 Mesh 공유

# **2,000**

저장되는 원본 Triangle

개별 복제Instancing

지오메트리 저장량 비교입니다. 인스턴스별 변환 데이터는 별도로 필요하며, 실제 렌더링되는 Triangle 수가 같은 비율로 감소하는 것은 아닙니다.

## **36. Observability 및 Profiling**

기존 Everlight에서 논의한 관측성 시스템을 모델링에도 적용해야 합니다.

별도의 모델링 전용 모니터링 서버를 요구하지 않고, 엔진 에디터와 CLI에서 직접 확인할 수 있도록 합니다.

### **36.1 Metrics**

| Metric                       | 의미        |
| ---------------------------- | --------- |
| modeling.operation.duration  | 연산별 실행 시간 |
| modeling.evaluation.duration | 전체 생성 시간  |
| modeling.cache.hit           | 캐시 적중     |
| modeling.cache.miss          | 캐시 미적중    |
| modeling.geometry.vertices   | 정점 수      |
| modeling.geometry.triangles  | 삼각형 수     |
| modeling.geometry.instances  | 인스턴스 수    |
| modeling.memory.cpu          | CPU 메모리   |
| modeling.memory.gpu          | GPU 메모리   |
| modeling.texture.bytes       | 텍스처 크기    |
| modeling.validation.errors   | 검증 오류 수   |

### **36.2 Trace**

**Model Evaluation Trace**

예시 데이터 · 전체 생성 시간 280ms

Compile

20ms

Hull Geometry

70ms

Armor Geometry

110ms

Engine Geometry

50ms

Material

140ms

Assembly

40ms

Optimization

70ms

GPU Upload

40ms

070140210280ms

이러한 정보는 AI가 생성 시간이 오래 걸리는 Operation을 발견하고 대체 연산을 검토하는 데 활용할 수 있습니다.

OpenTelemetry 연동은 선택적인 Exporter로 제공하고, 기본 관측 기능은 외부 서버 없이 동작하도록 합니다.

## **37. 테스트 프레임워크**

모델링은 선언형 테스트와도 잘 결합될 수 있습니다.

### **37.1 Geometry Unit Test**

```typescript
test.define(
  'box has six faces',

  test.input(
    geometry.box(1, 1, 1)
  ),

  test.expect(
    geometry.faceCount(),
    equals(6)
  )
);
```

### **37.2 Invariant Test**

```typescript
test.define(
  'bevel preserves valid solid',

  test.input(
    pipe(
      geometry.box(10, 10, 10),
      geometry.bevel(0.5)
    )
  ),

  test.expect(
    geometry.isManifold(),
    equals(true)
  ),

  test.expect(
    geometry.isClosed(),
    equals(true)
  )
);
```

### **37.3 Property-based Testing**

다양한 크기와 Parameter를 입력하여 모델링 연산의 안정성을 검증합니다.

```typescript
test.property(
  'valid hull parameters produce valid mesh',

  test.generate(
    parameter.range('length', 10, 500),
    parameter.range('width', 5, 100)
  ),

  test.evaluate(spaceshipHull),

  test.expect(
    geometry.hasFiniteVertices(),
    equals(true)
  )
);
```

### **37.4 Visual Regression**

| 테스트                    | 목적           |
| ---------------------- | ------------ |
| Geometry Snapshot      | 생성 결과 변경 탐지  |
| Render Snapshot        | 시각적 결과 변경 탐지 |
| Silhouette Comparison  | 전체 형태 유지 확인  |
| Material Comparison    | 재질 변화 탐지     |
| LOD Comparison         | 최적화 품질 검증    |
| Determinism Test       | 동일 입력의 재현성   |
| Performance Regression | 생성 비용 증가 탐지  |

정확한 픽셀 일치가 어려운 환경에서는 허용 오차나 지각적 이미지 비교 방식을 사용할 수 있습니다.

## **38. 고급 모델링 확장**

초기에는 하드서피스 및 환경 모델링에 집중하되, 이후 유기체와 캐릭터 제작으로 확장할 수 있어야 합니다.

### **38.1 Organic Modeling**

[Sharp_Rock_Formation, Alen Vejzovic on ArtStation at https://www.artstation.com/artwork/KaV5Nx | Drawing rocks, Rock textures, Rock photography](https://images.openai.com/static-rsc-4/_sJ_nJ_XrKKVNWIcc7RlpFsh51_719zZmn7P6ZAgyrWyVM7zn5NdejilHb_JK_mrl3eaOWV37Dl2kvt30aaIULOllK2BzyNuWv-aadZJMkqtKkBFw5ZDQGMwX7AEmliiauL6C-4IPuGHJ0PA7HB0zsE-D10Uo_ms5l3hZpPyyNU?purpose=inline)

**암석 및 자연물**

[Old Twisted Oak Tree 3D Model - TurboSquid 1549631](https://images.openai.com/static-rsc-4/NLD3KSXEp_4EPbgazj6H0KvUMHnty2XFDVQ4W0KgJ0M7wCAIqCVNtLd-A4rPNlKCTwN8A4aTXTTdRi-BjLFQ6FKPGCmax5Y3Ry4bzpg9QaXyiqA_XGNVZwpwPIfqhPlHcgBrAHD1wYofJ6Gk1byMcoB_Sm4pxtE81-dTiUBb518?purpose=inline)

**식생 및 유기 구조**

[#zbrush #scorn #scorngame #artstation #3dart #3dsculpting #zbrushsculpt #zbrushart | Marko Miladinovic](https://images.openai.com/static-rsc-4/2LrV4TQxQxyLcN4xHq6Szhs8gpq_IHJ4Z7iSwsF_L9jXPUs4ieqv1Jdb_5X6dbVelQUNVeLyd90wPP-o-7cRBdCf_I2-di9lW5slHYmXw9WXuexS419v6ZmhKywq0CJUKTaer3k6uqwifkGt8zh8foXaUlXA72G_nVyPD7MrsjI?purpose=inline)

**생물체**

필요한 추가 역량은 다음과 같습니다.

| 기능                    | 역할               |
| --------------------- | ---------------- |
| Multi-resolution Mesh | 해상도별 형상 편집       |
| Sculpt Operation      | 표면 조형            |
| Brush Field           | 공간 기반 변형         |
| Dynamic Topology      | 국소적인 Topology 변경 |
| Retopology            | 애니메이션에 적합한 구조 생성 |
| Skeleton              | 골격 정의            |
| Skinning              | 골격과 Mesh 결합      |
| Morph Target          | 표정 및 형태 변형       |
| Hair / Fur            | 털 및 머리카락         |
| Cloth Surface         | 의복 및 천           |

### **38.2 Character Parametric Modeling**

```typescript
const character = model.define(
  'character',

  model.parameters(
    parameter.float('height', 1.7),
    parameter.float('headRatio', 0.14),
    parameter.float('shoulderWidth', 0.4)
  ),

  model.part('body', bodyDefinition),
  model.part('head', headDefinition),
  model.part('hair', hairDefinition),

  model.skeleton(
    humanoidSkeleton
  )
);
```

다만 고품질 캐릭터 제작은 하드서피스 모델링보다 훨씬 복잡한 문제입니다.

해부학적 구조, 얼굴 Topology, Rigging, Skin Weight, 표정, 헤어, 의복 등의 추가 기술이 필요합니다. 원자적 모델링 연산만으로 이러한 품질이 자동으로 달성되지는 않습니다.

초기에는 외부 Blender 에셋과의 합성을 적극적으로 활용하는 것이 좋습니다.

## **39. 통합 사용 예시 — 고품질 SF 우주선**

지금까지 제안한 역량을 종합하여 하나의 우주선을 생성하는 사례입니다.

[Nave espacial futurista, ilustração de ficção científica](https://images.openai.com/static-rsc-4/9UqMDQw-F986DGIC0Wg54tG7x6j6nIRzXL-ULlWj5JNslCaGDaYyDTH05Je3h3fMr94odMk6XDv2-RvXiXdx1GgCbgbHfzEUIeLJFLYYpjzyG2xJKJc0JpK9bo4w6bQKO_NlEQ0TbFHsIm5KFBYJaSZ6H89BX9Wuo39uvbIBFZs?purpose=inline)

[Design spaceship, sci fi illustration and sci fi art by Stylishcbride | Fiverr](https://images.openai.com/static-rsc-4/7HNJozGG7NtN4RLGW7eDcuN6aXMYGja-Xj2lp0hwvDRd3h5Vqh_B-rXs50NtHgwxNq2z4TusiP4yON1rXO4U8iJWxS5HM8uOCZo-0AVCaF83CwNeLg-bjzkElywEEUw5lg_CKXt-cFEaE7nKUokVjjtVGeWZlXetOvH0I_6QGjI?purpose=inline)

[Download wallpaper Star Wars, design, Destroyer, rear view, section rendering in resolution 1920x1408](https://images.openai.com/static-rsc-4/PL__rGdlFfdHZqLrv0lH4oKtOVap02j_QbcQv8QtGomLutUUSrvY6RlBh3XB1qoMIa1ukwQZK0Z0trmXVoS45OU08otAyg5LNohDx25ejKJUYg-eR7paNFrXLTedwsgidq7U4K5kEgWQk36BFH4cVHVWplyl5pyvfRk0mzKdatk?purpose=inline)

17

목표는 멀리서 보면 미니멀하고 단순한 거대 구조물이지만, 가까이 접근할수록 정교한 구조적·기계적 디테일이 드러나는 모델입니다.

### **39.1 기본 형태**

```typescript
const hull = model.define(
  'capital-ship.hull',

  model.parameters(
    parameter.float('length', 240),
    parameter.float('width', 60),
    parameter.float('height', 32)
  ),

  model.geometry(
    pipe(
      geometry.box(
        parameter.ref('length'),
        parameter.ref('height'),
        parameter.ref('width')
      ),

      geometry.bevel(1.2),

      attribute.set(
        'role',
        'primary-hull'
      )
    )
  )
);
```

### **39.2 장갑판 생성**

```typescript
const armorPanel = recipe.define(
  'capital-ship.armor-panel',

  recipe.output(
    pipe(
      geometry.box(8, 0.4, 4),
      geometry.bevel(0.08),

      geometry.edit(
        selection.faces(
          normal.facing(direction.up())
        ),

        geometry.inset(0.12)
      )
    )
  )
);
```

### **39.3 장갑판 배치**

```typescript
const armor = instance.on(
  armorPanel,

  pipe(
    distribution.onSurface(
      hull,

      selection.faces(
        attribute.equals(
          'role',
          'primary-hull'
        )
      )
    ),

    distribution.grid(8, 4),

    collection.map(
      placement.alignToNormal()
    )
  )
);
```

### **39.4 기계적 디테일**

```typescript
const mechanicalDetails = detail.rule(
  'mechanical-details',

  detail.target(
    selection.byTag('detail-zone')
  ),

  detail.source(
    random.weighted(
      weight(recipe.ref('vent'), 0.4),
      weight(recipe.ref('radiator'), 0.3),
      weight(recipe.ref('bolt'), 0.3)
    )
  ),

  detail.distribution(
    distribution.poissonDisk({
      minDistance: 0.8,
      seed: 42
    })
  )
);
```

### **39.5 표면 재질**

```typescript
const hullMaterial = material.layer(
  material.base(
    material.ref('exposed-metal')
  ),

  material.coating(
    material.ref('white-paint'),
    field.constant(1)
  ),

  material.coating(
    material.ref('exposed-metal'),
    field.multiply(
      field.curvature(),
      field.noise({ scale: 0.8 })
    )
  ),

  material.coating(
    material.ref('industrial-dust'),
    field.noise({ scale: 0.15 })
  )
);
```

### **39.6 최종 모델 합성**

```typescript
const capitalShip = model.define(
  'capital-ship',

  model.seed(42),
  model.style(cleanSciFi),

  model.part('hull', hull),
  model.part('armor', armor),
  model.part('engine', engineAssembly),
  model.part('radiator', radiatorAssembly),

  detail.layer(
    'tertiary',
    mechanicalDetails
  ),

  model.material(
    selection.byRole('primary-hull'),
    hullMaterial
  ),

  model.constraints(
    constraint.noIntersection(
      part.ref('engine'),
      part.ref('cockpit')
    )
  ),

  model.optimization(
    optimization.preserveInstances(),
    optimization.generateLOD(),
    optimization.generateCollision()
  )
);
```

### **39.7 게임 엔티티로 활용**

```typescript
const spaceshipEntity = entity.define(
  'capital-ship',

  component.transform(),

  component.mesh(
    model.ref('capital-ship')
  ),

  component.health(100_000),

  component.physics(
    collision.fromModel(
      model.ref('capital-ship')
    )
  )
);
```

모델링 결과가 별도의 제작 도구에서 끝나는 것이 아니라 기존 Entity, Component, Physics, Gameplay 시스템과 직접 합성됩니다.

이 예제의 API는 설계 의도를 전달하기 위한 의사 코드입니다. 실제 구현에서는 Operation의 입력 타입, Parameter Reference, Selection Context 및 기존 엔진의 함수 합성 규약을 일관되게 정리해야 합니다.

## **40. 구현 로드맵**

초기부터 Houdini, Blender, Substance Designer 수준의 모든 기능을 구현하려고 하면 개발 범위가 지나치게 커질 수 있습니다.

따라서 각 단계에서 실제 게임 에셋을 제작할 수 있는 능력을 확보하는 방향으로 진행합니다.

**P0**

**Modeling Foundation**

공통 IR, Geometry, Attribute, Selection, 기본 연산

완료 목표: 기본 모델 및 재사용 가능한 선언 생성

**P1**

**Hard Surface Modeling**

Extrude, Inset, Bevel, Boolean, Curve, Instance

완료 목표: 정교한 기계 및 건축 에셋 생성

**P2**

**Procedural Detail & Material**

Field, Detail Rule, Recipe, Material, UV, Baking

완료 목표: 고밀도 디테일 및 게임용 재질 생성

**P3**

**Production Asset Pipeline**

Incremental Evaluation, LOD, 최적화, Editor, AI Feedback

완료 목표: 실제 게임 제작에 활용 가능한 파이프라인

**P4**

**Advanced Modeling**

SDF, Volume, Organic, Sculpt, Rigging

완료 목표: 자연환경 및 캐릭터 제작으로 확장

### **40.1 P0 — Modeling Foundation**

| 작업            | 완료 조건                 |
| ------------- | --------------------- |
| 공통 IR 연동      | 모델링 선언 직렬화 가능         |
| Geometry Type | Mesh 및 기본 Geometry 표현 |
| Primitive     | 기본 형상 생성              |
| Transform     | 위치, 회전, 크기 변환         |
| Attribute     | 사용자 정의 속성 지원          |
| Selection     | 면, 모서리, 정점 선택         |
| Evaluation    | 선언과 실행 분리             |
| Validation    | 기본 Geometry 검증        |
| Renderer 연동   | 생성 결과를 기존 렌더러에서 표시    |
| API Discovery | AI가 모델링 연산 조회 가능      |

P0 완료 시 기본적인 모델을 선언하고 합성하며 게임에 배치할 수 있어야 합니다.

### **40.2 P1 — Hard Surface Modeling**

| 작업            | 완료 조건             |
| ------------- | ----------------- |
| Extrude       | 선택 영역 확장          |
| Inset         | 면 내부 구조 생성        |
| Bevel         | 모서리 디테일 생성        |
| Boolean       | 안정적인 Solid 연산     |
| Curve / Sweep | 배관 및 케이블 생성       |
| Distribution  | 규칙 및 랜덤 배치        |
| Instance      | 대규모 부품 재사용        |
| Parameter     | 크기 및 구조 조절        |
| Assembly      | Anchor 기반 부품 결합   |
| Recipe        | 사용자 정의 모델링 연산 재사용 |

P1 완료 시 SF 건축물, 기계 부품, 차량, 우주선 등을 외부 모델링 도구에 전적으로 의존하지 않고 제작할 수 있어야 합니다.

### **40.3 P2 — Procedural Detail & Material**

| 작업                 | 완료 조건          |
| ------------------ | -------------- |
| Field              | 공간 및 속성 기반 계산  |
| Detail Rule        | 계층적 디테일 생성     |
| Style Definition   | 프로젝트 디자인 규칙 공유 |
| Material Layer     | 복합 재질 합성       |
| Procedural Texture | 표면 디테일 생성      |
| UV                 | 기본 UV 생성 및 배치  |
| Baking             | 고해상도 디테일 전환    |
| Variation          | Seed 기반 모델 변형  |
| Visual Validation  | 모델 렌더링 결과 조회   |

### **40.4 P3 — Production Asset Pipeline**

| 작업                     | 완료 조건            |
| ---------------------- | ---------------- |
| Incremental Evaluation | 변경 부분만 재평가       |
| Cache                  | 생성 결과 재사용        |
| GPU Execution          | 적합한 연산의 GPU 가속   |
| LOD                    | 거리별 최적화 에셋 생성    |
| Export                 | GLB 등 외부 에셋 출력   |
| Editor Projection      | 모델링 선언과 3D 표현 연결 |
| CLI                    | Headless 제작 및 검사 |
| Profiling              | 연산별 비용 분석        |
| AI Feedback            | 생성·검사·수정 반복 가능   |

Incremental Evaluation의 기반이 되는 안정적인 Operation 식별자와 의존성 정보는 P0부터 고려해야 합니다. 고도화된 캐싱과 부분 실행을 P3에서 완성한다는 의미입니다.

## **41. 성공 판단 및 벤치마킹**

기능 개수만으로 모델링 시스템의 성공을 평가해서는 안 됩니다.

실제로 AI가 얼마나 높은 품질의 에셋을 얼마나 효율적으로 제작할 수 있는지를 평가해야 합니다.

### **41.1 핵심 평가 축**

| 평가 축               | 측정 항목              |
| ------------------ | ------------------ |
| Expressiveness     | 선언으로 표현 가능한 모델의 범위 |
| Composability      | 기존 연산의 재사용 비율      |
| Visual Quality     | 형태, 디테일, 재질 완성도    |
| AI Usability       | AI의 생성 및 수정 성공률    |
| Editability        | 부분 변경의 난이도         |
| Performance        | 생성 시간 및 메모리        |
| Runtime Efficiency | 렌더링 비용             |
| Reliability        | Geometry 오류 발생률    |
| Reproducibility    | 동일 선언의 재현성         |
| Portability        | 외부 도구 및 게임 활용 가능성  |

### **41.2 Benchmark Asset Suite**

[Sci-Fi Box Futuristic 3D model | CGTrader](https://images.openai.com/static-rsc-4/17PvQx5mbEj8ZYcgFGgr8sfTZJkKQhCkRHhzbHHaO9sfiwoLFipIa2woAeZb2FqZf5H7Pc_uS1iv-dZoswB5OoHsMe8hjFJi3jeD0Cq5UeK5-pNa7q--FlvmXJXT5nfewSqfmjpBB-tgkID9VFuVSuES_yJ2nNKy_svJjHzaMFs?purpose=inline)

**B01 — Industrial Crate**

Bevel, Boolean, 패널, 재질, 마모 표현.

난이도 1 · 기본 하드서피스

[Gas turbine engine model, high detail - Finished Projects - Blender Artists Community](https://images.openai.com/static-rsc-4/477Gk04jqSBxJnq8kr-uipRftqOSVWMDl2tWeULPqnpPyK8p0L9JGErld-lx5salQeffVLT0oKMQ3z3_eyPZlcoj3azBMCaJn8HvWNwjvX8mEDKAF5YO-OKelJCKGC5wDKbtpoTBurOA7r-zeD7LhuSvf7MZ6D5aWV6hWN56H1k?purpose=inline)

**B02 — Mechanical Engine**

회전 형상, 반복 부품, 배관, Assembly.

난이도 2 · 기계 구조

[Futuristic corridor SCIFI](https://images.openai.com/static-rsc-4/7CUJ5AloJubEwB59Y7nhV22_QP9HoCgXZ5YINahX7A9aRW-rJkECujscb2q-DkGBl2nhk_2W5W79giDJO6tbyJ0vs60XZkzhO1vIt_aAvpLESQbLK8jVnLHGl6-CPCPWmwcBmFh2RZFbQ1uLR2QJpbgLe-mHGpRM976oR5UnCHAxIW77VXOx0n1eodTZ5IWU?purpose=inline)

**B03 — Sci-Fi Corridor**

모듈화, 반복, 조명, 재질, 공간 구성.

난이도 3 · 환경 에셋

[100+ AI Brutalist Architecture AI Generated Images - starryai](https://images.openai.com/static-rsc-4/VcE_UK2PTV9NnE9Vs-EnpMGA9BPAt1PwqTU2VOdzuti7hlR8cb1h7UZK7XczHQoQF2OrvC9B9Y5kJ1n7417zyfFsIiXIoU0F29tpb47Z6e5W-BdZ5MEDV_ub8Y35k91dD7JzzclZHqhFxEe-xi7l_mjEkazOFTxF16XgXqhlCuI?purpose=inline)

**B04 — Megastructure**

대규모 반복, 파라메트릭 구조, 인스턴싱, LOD.

난이도 4 · 대규모 구조물

[Steam Community :: Battlefleet Gothic: Armada 2](https://images.openai.com/static-rsc-4/N3xoR8IZomUGK2ovlWqTUTm0auRmJATiLGBkB6R57LlUQclMjTzBD8Wz_HCX4R3-6BcVbmsfSrQB0sZ-ysosPm4g1RA69sJ6ysiJmsm8mp_v3Og_pTZxi75tDvY12RST2Re8bVphOJx9SWFQDdNbRO5fjac-J8Yv7XKCM5nked0?purpose=inline)

**B05 — Capital Ship**

전체 시스템 합성, 다중 디테일 계층, 아트 디렉션.

난이도 5 · 통합 모델링

### **41.3 비교 실험**

동일한 AI 모델과 동일한 제작 요구사항을 사용하여 다음 환경을 비교합니다.

| 실험군 | 제작 환경                          |
| --- | ------------------------------ |
| A   | Three.js 기본 Geometry 중심        |
| B   | Blender Python 기반 모델링          |
| C   | Everlight 원자 연산 중심             |
| D   | Everlight + Recipe Library     |
| E   | Everlight + AI Visual Feedback |

AI 모델, 토큰 예산, 실행 시간, 렌더링 환경, 평가 기준을 가능한 한 통제합니다.

이를 통해 렌더러의 품질 차이와 모델링 제작 체계의 차이를 구분하여 평가할 수 있습니다.

### **41.4 초기 목표 지표**

| 지표               | 제안 목표                |
| ---------------- | -------------------- |
| Benchmark 생성 성공률 | 90% 이상               |
| 선언 직렬화 및 복원      | 지원 범위 내 100%         |
| 기본 Geometry 유효성  | 정상 입력 테스트 통과 100%    |
| 동일 Seed 구조 재현성   | 100%                 |
| Recipe 재사용       | 반복 부품의 중복 정의 최소화     |
| Parameter 변경     | 전체 선언 재작성 없이 수정      |
| 단순 Preview 갱신    | 기준 장비에서 p95 100ms 이내 |
| AI 생성 시간         | 기준 환경 대비 50% 감소 목표   |
| 시각적 품질           | 동일 요구사항의 비교 평가에서 개선  |

수치는 실제 측정 결과가 아니라 초기 목표안입니다. 하드웨어, 모델 복잡도, 평가 범위를 정의한 후 현실적인 기준으로 조정해야 합니다.

### **41.5 시각적 품질 평가표**

**모델링 품질 평가 도구**

초기화

가중 종합 점수

# **60 / 100**

실루엣 및 비율 (15%)

3/5

구조적 디테일 (20%)

3/5

기계적 디테일 (15%)

3/5

표면 및 재질 (15%)

3/5

디자인 일관성 (15%)

3/5

근접 시각 품질 (10%)

3/5

게임 에셋 활용성 (10%)

3/5

1: 미흡 · 2: 개선 필요 · 3: 기본 충족 · 4: 높은 완성도 · 5: 목표 품질 충족. 가중치는 초기 제안이며 실제 비교 실험 전에 고정합니다.

## **42. 주요 기술적 위험 및 대응**

| 위험                   | 심각도   | 대응                                |
| -------------------- | ----- | --------------------------------- |
| Boolean 수치 불안정       | 매우 높음 | 검증된 Kernel 활용                     |
| Topology 변경 시 참조 손실  | 매우 높음 | Semantic Selection 및 Provenance   |
| 디테일 증가에 따른 메모리 폭증    | 높음    | Instance, Budget, Lazy Evaluation |
| 무분별한 API 증가          | 높음    | 원자 연산과 Recipe 분리                  |
| CPU/GPU 전송 비용        | 높음    | 실행 계획 및 데이터 상주 정책                 |
| 비결정적 결과              | 높음    | Seed 및 결정성 계약                     |
| UV 및 Baking 구현 복잡도   | 높음    | 외부 라이브러리 활용                       |
| 과도한 디테일로 인한 미적 품질 저하 | 높음    | Style 및 Detail Grammar            |
| 직접 편집의 선언 역변환 실패     | 높음    | Edit Delta 및 명시적 Bake             |
| 고품질 캐릭터 제작 범위 확대     | 높음    | 하드서피스 우선                          |
| 에디터 개발 범위 확대         | 중간    | 기존 Projection 체계 재사용              |
| 외부 라이브러리 종속성         | 중간    | Backend Adapter 및 라이선스 검토         |

특히 주의해야 하는 것은 모델링 기능을 추가하는 과정에서 Everlight 내부에 또 하나의 독립적인 엔진을 만들어버리는 것입니다.

기존 Operation, IR, Collection, Field에 해당하는 범용 계산, Reactive Context, Asset Registry 등으로 해결할 수 있는 부분은 재사용해야 합니다.

## **43. 핵심 역량 우선순위**

전체 제안에서 가장 중요한 역량을 다시 압축하면 다음과 같습니다.

| 핵심 역량                   | 역할            | 우선순위   |
| ----------------------- | ------------- | ------ |
| Geometry Representation | 다양한 지오메트리 표현  | P0     |
| Geometry Operation      | 형상 생성 및 변형    | P0     |
| Modeling IR             | 생성 규칙 구조화     | P0     |
| Topology                | 요소 간 연결 관계    | P0     |
| Selection               | 연산 적용 대상 정의   | P0     |
| Attribute               | 지오메트리 데이터 표현  | P0     |
| Field                   | 위치 및 속성 기반 계산 | P1     |
| Parametric Modeling     | 모델 생성 입력 정의   | P1     |
| Assembly                | 의미적 부품 합성     | P1     |
| Distribution            | 구조적 반복 및 배치   | P1     |
| Instancing              | 지오메트리 재사용     | P1     |
| Recipe                  | 모델링 지식 재사용    | P1     |
| Detail Grammar          | 체계적인 디테일 생성   | P2     |
| Procedural Material     | 고품질 표면 생성     | P2     |
| Baking                  | 디테일 표현 변환     | P2     |
| Incremental Evaluation  | 부분 재생성        | P2\~P3 |
| Modeling Projection     | 다양한 모델 편집 표현  | P3     |
| AI Visual Feedback      | 시각적 반복 개선     | P3     |
| Geometry Optimization   | 게임용 에셋 최적화    | P3     |
| SDF / Volume            | 고급 형상 생성      | P4     |
| Organic Modeling        | 유기체 제작        | P4     |

## **44. 제1원리 관점에서 가장 먼저 구현할 것**

이 시스템을 구현할 때 가장 먼저 집중해야 할 것은 Primitive의 개수를 늘리는 것이 아닙니다.

**속성을 가진 지오메트리의 특정 요소를 선택하고, 해당 요소에 연산을 합성할 수 있는 구조를 만드는 것입니다.**

이를 표현하면 다음과 같습니다.

\\[ G\_{n+1}=O(G_n,S,A,P) \\]

| 요소             | 의미            |
| -------------- | ------------- |
| \\(G_n\\)      | 현재 지오메트리      |
| \\(S\\)        | 선택된 요소        |
| \\(A\\)        | 요소의 속성        |
| \\(P\\)        | 연산의 파라미터      |
| \\(O\\)        | 합성 가능한 모델링 연산 |
| \\(G\_{n+1}\\) | 새로운 지오메트리     |

이 기본 구조가 안정적으로 동작한다면 이후 Field, Detail Rule, Recipe, Assembly, Material 등으로 자연스럽게 확장할 수 있습니다.

첫 번째 마일스톤은 다음 정도의 선언을 완성하는 것입니다.

```typescript
const model = pipe(
  geometry.box(10, 4, 6),

  geometry.bevel(0.2),

  geometry.edit(
    selection.faces(
      normal.facing(direction.up())
    ),

    pipe(
      geometry.inset(0.2),
      geometry.extrude(0.5)
    )
  ),

  attribute.set(
    'role',
    'mechanical-part'
  )
);
```

이 선언이 직렬화되고, 실행되고, 렌더링되고, 검증되고, AI에 의해 부분적으로 수정될 수 있다면 모델링 시스템의 핵심 기반이 완성된 것입니다.

## **45. 최종적으로 도달할 수 있는 모습**

[Halo Infinite Level Re-Created In Unreal Engine 5 | Pure Xbox](https://images.openai.com/static-rsc-4/-tuy3E3O4Hh-GU3KwDyQtm4YNklCiUuHtZrdEqWqS8o0v1nDouqaXWsOsaaXrGn8oxHrbG8qiNL7kQTafaC1gPGBBT24u1XGX3Kw-t-xGSYwxfaXDxecN8wpaIRdUbB0uDYqPnH6Et_9ZOyPJgZ1yms6fpld1xeE0zRdljR4QE4?purpose=inline)

[purexbox.com](https://www.purexbox.com/news/2022/05/halo-infinite-level-re-created-in-unreal-engine-5?utm_source=chatgpt.com)

[Sci-fi design wallpaper » buy online | A.S. Création](https://images.openai.com/static-rsc-4/wRJYkgDwOUzl55d21GouJKRHmCNlf3N7pZIFb4LHyS2MjEplu5BS-yiYX6w50jTwwijAZ3POSci9SOeci8uCfL_2Y_xZd9XvyZiAcRiGPN5LtfiLhYqSKAI0rieeI9aq6XF1fjzut2IHPjvz7hbk2c-umgEHDNCwHZbTMN_ykTk?purpose=inline)

[Draw mecha robot armor character concept for you by Basiong | Fiverr](https://images.openai.com/static-rsc-4/ZdCWNV1vPKIKRlBYWefnFD3l6sRclUKiIGrP6JCJH9mOV70kYGVt96_x_MlXPVxITLm2p8bHd1rA7qzPcN6b7nI4eO-T-EYweBXJRO8R99uNqkxj5xoa9Ts5sTlMleFpv3RMKlUio-7BgUD7ulKd0jPi7HXHz0kFuvtllfR2kRw?purpose=inline)

[Paquete de más de 130 fondos y escenas de ciencia ficción futuristas, arte digital, alto nivel de detalle, espacio, ciberpunk, mundos alienígenas, juegos de rol - Etsy México](https://images.openai.com/static-rsc-4/ARelHGK-NzPPmDH--PewUukUcmCN7VG9o6cDAaS3lFW4i_TxKX4n1td5zFHM82Hbx0PF0fhjCSOGAJgReg5TJWPnTEO-75nHx_aWKtstiVpCXiQr2y6FEXfO-FqVdGtrOLUWm74pTDwZq3fs4Kp9zR9hBeL0co0yu-OFw18nCBs?purpose=inline)

[Футуристический город с высокими зданиями](https://images.openai.com/static-rsc-4/yvBUIF39rhU3yTMNDm6xaQIwoK8hv7kO-dnNfUI-ppGwv3LdAUHPlXe7E8790K_xU9f1U6zkOiC7A2j444tjsOu2G9-TYgoDDAjphgQfkBgi8bK5C143SA3LWO7jM79_Sc8UR31YWIuac-ao5sZ6OCL2n2YK_2rtDhDz52sBt0A?purpose=inline)

장기적인 시각적 품질 목표를 설명하기 위한 참고 이미지입니다. Everlight의 실제 렌더링 결과는 아닙니다.

Everlight가 이러한 모델링 역량을 확보하면 기존 게임 엔진의 활용 범위를 넘어설 수 있습니다.

| 활용 영역    | 제공 가치             |
| -------- | ----------------- |
| 게임 제작    | 게임 로직과 에셋의 통합 생성  |
| 건축 시각화   | 파라메트릭 건축물 및 도시    |
| 시네마틱     | 고품질 환경과 구조물 제작    |
| 산업 시뮬레이션 | 기계 및 시설의 구조적 모델링  |
| 디지털 트윈   | 의미 기반 공간 표현       |
| 프로시저럴 월드 | 대규모 환경 자동 생성      |
| 강화학습     | 다양한 학습 환경 및 형상 생성 |
| AI 창작    | 선언과 시각적 피드백 기반 제작 |

기존 Everlight의 범용적인 선언 및 합성 구조를 고려하면, 모델링 시스템 역시 게임에만 종속될 필요는 없습니다.

## **46. 최종 제안**

Everlight의 모델링 시스템은 다음 다섯 가지 핵심 기반을 중심으로 발전시키는 것을 제안합니다.

## **01**

**Geometry as Data**

지오메트리를 속성과 의미를 가진 데이터로 다룬다.

## **02**

**Modeling as Composition**

모델링을 원자적 연산의 합성으로 표현한다.

## **03**

**Asset as Declaration**

에셋의 생성 방법과 파라미터를 원본으로 유지한다.

## **04**

**Detail as Rules**

디테일을 반복 가능한 구조적·시각적 규칙으로 생성한다.

## **05**

**Creation as Iteration**

AI가 생성하고 관측하고 검증하며 반복적으로 개선한다.

기존에 정립했던 Everlight의 철학을 모델링에도 동일하게 적용할 수 있습니다.

> 수천 개의 모델링 기능을 가진 엔진보다, 수천 종류의 모델을 만들어내는 방법을 자연스럽게 선언할 수 있는 엔진.

궁극적으로 Everlight에서 게임을 제작한다는 것은 게임 로직을 작성하는 것뿐만 아니라 게임의 시각적 세계가 만들어지는 규칙까지 함께 작성하는 것을 의미하게 됩니다.

게임플레이, 모델링, 재질, 애니메이션, 월드 생성, UI, 테스트, 관측성이 서로 단절된 도구가 아니라 동일한 선언과 합성의 원리로 연결되는 것입니다.

이것이 Everlight가 단순한 AI 친화적 게임 엔진에서 **AI 네이티브 창작 엔진**으로 발전하기 위한 중요한 기반이라고 판단합니다.

**설계 범위 및 검토 사항**

본 제안서는 현재 Horizon 코드베이스를 직접 조사한 구현 명세가 아니라, 기존에 논의한 Everlight의 설계 철학과 아키텍처를 기반으로 작성한 신규 기능 제안서입니다. API 명칭, 타입 구조, 실행 Backend 및 우선순위는 제안 사항입니다.

하드서피스와 환경 에셋을 캐릭터 모델링보다 우선하도록 결정했으며, 복잡한 Geometry Kernel은 자체 구현을 강제하지 않는 방향을 선택했습니다. 실제 구현에 앞서 기존 IR, Collection, Asset, Renderer, Operation Registry와의 중복 여부를 확인해야 합니다.

&#x20;Horizon 피쳐 폴더에 모델링 설계 제안서 저장