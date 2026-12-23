# **Functional Declarative Game Engine**

### **엔진의 비전, 철학 및 궁극적인 목표**

## **1. 비전 (Vision)**

**게임을 구현하는 엔진이 아니라, 게임을 표현하는 언어를 만든다.**

게임 개발자가 개별 시스템의 구현 방법에 집중하는 것이 아니라, 자신이 만들고자 하는 세계와 그 세계의 동작 원리를 선언하고 합성하는 데 집중할 수 있도록 한다.

게임 로직, 렌더링, 물리, UI, 에셋, 애니메이션, AI, 오디오, 네트워크 등 게임 엔진의 모든 영역을 선언형 프로그래밍과 함수 합성이라는 일관된 철학으로 통합한다.

개발 생산성과 표현력을 극대화하면서도, 데이터 지향적 실행 구조를 통해 높은 런타임 성능을 추구한다.

### **1.1. 표현의 자유 선언 (Declaration of Expressive Freedom)**

우리는 게임 엔진을 만들지만, 게임 엔진이라는 개념에 스스로를 가두지 않는다.

우리는 세계의 형태를 규정하지 않는다. 세계를 구성하고, 연결하고, 변화시킬 수 있는 수단을 제공한다.

기존의 관습과 도메인의 경계, 현실의 법칙은 표현의 한계가 되어서는 안 된다.

우리는 설계자가 예상하지 못한 합성과 활용을 허용하며, 새로운 가능성을 사전에 제한하지 않는다.

우리는 범용성을 위해 복잡성을 추구하지 않는다. 단순한 원리와 독립적인 요소의 합성을 통해 풍부한 표현력을 추구한다.

**게임은 우리의 출발점이지, 가능성의 경계가 아니다.**

## **2. 핵심 패러다임 (Core Paradigms)**

**Functional Composition + Declarative Programming + Data-Driven Design + Data-Oriented Design + ECS + Reactive Programming + Event-Driven Architecture + Effect System + Relational Modeling + Graph-Based Execution + Rule-Based Programming + Constraint-Based Programming + Schema-Driven Development + Compiler Optimization + AI-Native Architecture**

특정 프로그래밍 패러다임에 종속되지 않되, 선언형 프로그래밍과 함수 합성을 모든 설계의 근본 원리로 삼는다.

객체지향은 선택 사항이며, 합성은 필수 사항이다.

## **3. 근본 철학 (Fundamental Philosophy)**

### **3.1. Everything is Declarative**

모든 엔진 기능은 선언적으로 표현할 수 있어야 한다.

개발자는 무엇이 존재해야 하는지, 어떤 규칙이 적용되어야 하는지, 어떤 사건에 어떻게 반응해야 하는지를 정의한다.

구체적인 실행 방법과 최적화는 엔진의 책임이다.

### **3.2. Everything is Composable**

모든 기능은 다른 기능과 합성할 수 있어야 한다.

같은 도메인의 기능을 조합하고, 그 결과를 더 큰 기능으로 확장하고, 서로 다른 도메인을 연결할 때 모두 같은 합성 원리를 적용한다.

기본 기능과 복합 기능 사이에 사용 방식의 차이가 없어야 하며, 합성의 결과는 다시 합성 가능한 기능이 되어야 한다.

```
const Humanoid = () => compose(
    transform(),
    health(100),
    locomotion(),
    animation(),
);

const Soldier = () => compose(
    Humanoid(),
    combat(),
    equipment(),
    navigation(),
);

const EliteSoldier = () => compose(
    Soldier(),
    armor(200),
    regeneration(),
    advancedCombat(),
);
```

상속이 아닌 합성을 통해 복잡성과 표현력을 확장한다.

### **3.3. Everything as Data**

게임의 설정과 콘텐츠뿐만 아니라 게임의 동작, 규칙, 관계, 표현, 시스템 자체를 데이터로 표현한다.

데이터는 단순한 매개변수가 아니라 실행 가능한 의미를 가진 선언이다.

### **3.4. Code as Data**

게임 로직 자체를 분석하고 변환할 수 있는 데이터 구조로 표현한다.

이를 통해 게임의 구조를 직렬화하고, 시각화하고, 검증하고, 최적화하고, 동적으로 변경할 수 있도록 한다.

### **3.5. Domain First, Implementation Second**

구현 방법보다 도메인의 본질을 먼저 이해한다.

**어떤 기능을 선언형으로 표현하기 어렵다면, 선언형 프로그래밍을 포기하기 전에 해당 도메인에 대한 이해와 추상화가 충분한지 재검토한다.**

필요하다면 기능을 더 근본적인 개념으로 분해하고, 새로운 Primitive와 Combinator를 정의한다.

선언하기 어렵다는 사실을 단순한 구현상의 장애물이 아니라 엔진의 표현력을 발전시키기 위한 연구 과제로 받아들인다.

### **3.6. Object is Optional. Composition is Fundamental.**

객체지향 프로그래밍에 종속되지 않는다.

클래스, 상속, 객체의 생명주기를 게임 세계의 근본적인 표현 방식으로 강제하지 않는다.

데이터, 관계, 규칙, 이벤트, 효과, 시간, 함수를 독립적인 일급 개념으로 취급한다.

### **3.7. Declarative by Design, Data-Oriented by Execution**

개발 인터페이스는 선언형이고, 실행 환경은 데이터 지향적이어야 한다.

함수 합성과 선언형 프로그래밍의 생산성을 확보하면서도 메모리 배치, 캐시 지역성, 병렬 처리, SIMD, GPU 연산을 적극적으로 최적화한다.

선언형 추상화가 런타임 오버헤드로 이어지지 않도록 컴파일 및 실행 계획 단계에서 최대한 제거한다.

### **3.8. 교차 도메인 합성 (Cross-Domain Composition)**

**입력과 출력의 의미가 호환되면 도메인 경계를 넘어 기능을 합성할 수 있어야 한다.**

각 도메인은 다른 도메인의 내부 구현이나 자신의 기능이 쓰일 곳을 미리 알 필요가 없다. 각 기능은 입력과 출력의 의미를 공통 타입과 스키마로 공개한다. 게임 개발자는 이들을 연결하는 규칙을 함수 합성으로 선언한다.

같은 숫자로 표현되는 값도 의미가 다르면 직접 연결할 수 없다. 단위, 범위, 좌표계, 시간 기준을 맞추는 변환은 명시적으로 선언하고, 변환 자체도 다시 합성할 수 있어야 한다.

예를 들어 음악이 커질수록 중력이 강해지는 세계를 생각해 보자. 오디오는 정규화한 진폭을 제공하고, 물리는 중력 가속도의 크기를 입력받는다. 게임은 매 물리 틱에 진폭을 읽어 0~1을 2~20 m/s²로 선형 변환하는 규칙을 다음과 같이 표현할 수 있다.

```ts
const gravityFrom = (intensity: Signal<Normalized>): Signal<Acceleration> =>
    remap(atPhysicsTick(intensity), range(0, 1), accelerationRange(2, 20))

bind(gravityMagnitude(), gravityFrom(audioAmplitude()))
```

플레이어의 긴장도도 `Signal<Normalized>`로 제공한다면 `gravityFrom(playerTension())`으로 같은 규칙을 재사용할 수 있다. 물리 시스템을 수정하지 않고도 플레이어가 긴장할수록 몸이 무거워지는 세계를 만들 수 있다.

**합성 자체가 창작의 수단이다 (Composition as a Creative Medium).** 개발자는 각 기능의 설계자가 예상하지 못한 게임 규칙을 발견할 수 있어야 한다.

여러 규칙이 상호작용하면 창발적 행동이 나타날 수 있다. 가령 가뭄으로 수확량이 줄고 식량 가격이 오르면서 주민들이 다른 지역으로 이주할 수 있다. 이때 각 규칙이 어떤 상태를 읽고 어떤 사건이나 효과를 통해 다음 규칙에 영향을 주는지 추적할 수 있어야 한다.

### **3.9. Built-in by Composition**

**엔진의 기본 제공 기능도 합성의 결과다.**

엔진이 기본으로 제공하는 고수준 기능은 사용자가 접근할 수 있는 기본 요소와 합성 연산을 통해 구성하는 것을 원칙으로 한다.

사용자는 기본 제공 기능의 선언을 열람하고, 분석하고, 복제하고, 수정하고, 확장하여 새로운 기능을 만들 수 있어야 한다.

기본 제공 기능은 그 자체로 재사용 가능한 라이브러리이자 엔진의 사용 방법을 보여주는 실행 가능한 예제가 되어야 한다.

기본 요소의 내부 구현은 실행 환경과 하드웨어의 특성에 따라 독립적으로 최적화할 수 있다.

### **3.10. Extension Parity**

**엔진 개발자와 사용자는 동일한 확장 체계를 사용한다.**

엔진 개발자, 게임 개발자, 외부 패키지 개발자는 동일한 선언 규격, 타입 시스템, 합성 연산, 검증 및 확장 체계를 사용한다.

엔진의 기본 제공 기능을 구현하는 과정에서 새로운 합성 능력이 필요하다면, 이를 사용자가 재사용할 수 있는 공통 기본 요소와 합성 연산으로 발전시킨다.

기능의 제공 주체에 따라 선언과 합성의 표현력이 달라지지 않아야 한다. 실행 권한과 리소스 접근의 차이는 명시적인 권한 및 제약으로 관리한다.

### **3.11. Composable Tooling**

**게임을 제작하는 도구 역시 선언하고 합성할 수 있어야 한다.**

에디터, 캔버스, 패널, 인스펙터, 그래프, 타임라인, 디버거, 프로파일러 및 자동화 도구에도 게임 세계를 구성하는 것과 동일한 선언형 설계와 함수 합성 원칙을 적용한다.

사용자는 게임의 구성 요소뿐만 아니라 자신의 제작 환경과 작업 방식도 선언하고 합성할 수 있어야 한다.

엔진이 기본으로 제공하는 제작 환경은 사용자가 직접 정의하는 제작 환경과 동일한 데이터 규격 및 합성 체계로 구성한다.

합성한 제작 도구와 작업 환경은 독립적인 기능으로 저장하고, 공유하고, 확장하고, 다시 합성할 수 있어야 한다.

제작 환경의 선언과 게임 실행 선언은 명확히 구분하며, 양쪽의 상호작용은 명시적인 관계와 효과를 통해 이루어진다.

### **3.12. Inspectable and Editable Composition**

**합성한 기능은 그 구성을 탐색하고 다시 편집할 수 있어야 한다.**

고수준의 합성 기능은 필요에 따라 내부 구성 요소, 관계, 의존성, 제약 및 효과를 탐색할 수 있어야 한다.

사용자는 합성된 기능을 그대로 사용하거나, 일부 구성 요소를 추가·제거·교체하거나, 필요한 추상화 수준까지 전개하여 새로운 기능을 구성할 수 있어야 한다.

합성 과정에서 각 구성 요소의 출처와 변경 관계를 추적할 수 있어야 하며, 기존 선언을 보존하면서 새로운 선언을 파생할 수 있어야 한다.

컴파일 및 실행 최적화 과정에서도 원래 선언과 실행 결과 사이의 대응 관계를 추적할 수 있도록 한다.

### **3.13. 게임 또한 컴포넌트다 (Game as a Component)**

**독립적으로 실행할 수 있는 완성된 게임도 다른 게임의 구성 요소로 사용할 수 있어야 한다.**

이 절에서 컴포넌트는 합성 가능한 구성 단위를 넓게 가리키며, ECS에서 데이터를 구성하는 컴포넌트도 여기에 포함된다. 수식 하나부터 규칙, 능력, 시스템, 완성된 게임까지 같은 합성 원칙을 적용한다.

게임은 외부와 주고받는 입력과 출력, 공유할 상태, 이벤트와 효과의 의미를 타입과 스키마로 공개한다. 각 게임의 역할과 연결 규칙, 필요한 의미 변환은 게임을 조합하는 사람이 선언한다. 원작자는 자신의 게임이 어디에 어떤 용도로 쓰일지 미리 알 필요가 없다.

예를 들어 핀볼 게임에서 공이 범퍼에 부딪히면 충돌 이벤트가 발생한다. 전투 게임에서는 이 이벤트가 발생할 때마다 적에게 번개가 떨어지도록 연결할 수 있다. 음악 게임에서는 같은 이벤트의 충돌 세기를 음량으로 변환할 수 있다. 두 경우 모두 핀볼의 내부 구현을 변경할 필요가 없으며, 핀볼은 여전히 독립적으로 플레이할 수 있어야 한다.

같은 원리로 농장 경영 게임은 도시의 식량 생산을, 전략 게임은 캐릭터의 의사결정을, 생태계 시뮬레이션은 무기의 성장을 맡을 수 있다. 이렇게 만든 게임도 다시 독립적으로 실행하고 다른 게임의 일부로 합성할 수 있어야 한다.

> **Every game is a building block for another game.**
>
> 모든 게임은 또 다른 게임을 만드는 기본 요소가 된다.

## **4. 게임 세계에 대한 정의 (World Model)**

게임 세계를 단순히 객체들의 집합으로 바라보지 않는다.

세계는 데이터, 관계, 규칙과 그 변화를 선언하고 실행할 수 있는 환경이다. 개발자는 세계를 구성하는 데 필요한 요소를 선택하고 그 의미를 합성한다.

# **World**

**Data**

세계의 상태

**Relations**

세계의 관계

**Rules**

동작 원리

**Events**

발생한 사건

**Effects**

세계의 변화

**Time**

변화의 흐름

**Space**

공간과 위치

**Constraints**

세계의 제약

**Composition**

모든 요소의 결합

**World = Composition(Data, Relations, Rules, Events, Effects, Time, Space, Constraints, …)**

캐릭터, 건물, 무기, UI, 환경, 게임 시스템은 모두 이러한 기본 요소들의 합성 결과다.

위 구성 요소는 세계의 목적과 의미에 따라 선택한다. 공간 정보나 렌더링이 없는 세계, 독자적인 차원과 좌표계를 가진 세계, 사건에 따라 시간과 상태가 변화하는 세계도 표현할 수 있어야 한다.

엔티티는 독립적으로 식별하고 모델링할 수 있는 존재를 표현한다. 문명, 기억, 생태계, 물리 법칙과 같은 추상적인 개념도 엔티티로 표현할 수 있다. Transform은 필요한 엔티티에 합성하는 공간 도메인의 컴포넌트다.

컴포넌트의 타입과 스키마는 개별 엔티티와 독립적으로 정의하고 재사용할 수 있어야 한다. 관계는 의미와 제약을 선언하여 계층, 네트워크 등 필요한 형태의 그래프를 구성할 수 있어야 한다.

물리 법칙을 포함하여 세계 내부에 적용되는 규칙은 개발자가 선언하고 합성하며 교체하거나 확장할 수 있어야 한다. 기억이 지형으로 변환되거나 엔티티 간의 관계가 공간의 거리를 결정하는 세계도 필요한 기본 요소와 연산이 있다면 엔진의 핵심 구조 변경 없이 합성으로 표현할 수 있어야 한다.

새로운 세계의 규칙도 타입, 의미, 제약, 의존성과 효과에 대한 공통 검증 체계를 따른다. 규칙이 충돌하거나 효과의 실행 순서가 불명확할 때에는 그 원인을 분석하고 검증할 수 있어야 한다. 실행 환경의 성능과 리소스 한계는 선언된 세계를 실행할 수 있는 조건으로 다룬다.

## **5. 엔진의 기본 구성 원리**

| 개념          | 정의                           |
| ----------- | ---------------------------- |
| Primitive   | 의미적으로 더 작은 단위로 분해하지 않는 기본 기능 |
| Combinator  | 기능과 선언을 조합하는 연산              |
| Composition | 여러 기능의 합성으로 만들어진 새로운 기능      |
| Node        | 선언을 표현하는 공통 구조               |
| Expression  | 값과 계산에 대한 선언                 |
| Predicate   | 조건과 논리에 대한 선언                |
| Function    | 입력으로부터 결과를 정의하는 합성 가능한 연산 |
| Type        | 값과 연산의 의미 및 호환 조건에 대한 규격 |
| Component   | 독립적으로 정의하고 합성할 수 있는 데이터 단위 |
| Entity      | 독립적인 식별과 모델링이 가능한 존재       |
| Effect      | 상태 변경과 부수 효과에 대한 선언          |
| Result      | 연산의 성공 값 또는 실패 정보를 담는 데이터 |
| Error       | 실패의 종류와 원인, 발생 위치를 나타내는 데이터 |
| Signal      | 시간에 따라 변화하는 반응형 값            |
| Field       | 공간의 각 위치에 대응하는 값에 대한 선언     |
| Event       | 세계에서 발생한 사건                  |
| Relation    | 엔티티 및 데이터 간의 관계              |
| Rule        | 세계의 동작과 변화 조건에 대한 선언         |
| Query       | 선언된 조건에 따라 데이터와 관계를 조회하는 연산 |
| Graph       | 요소의 관계와 의존성을 연결 구조로 표현한 모델 |
| Constraint  | 유지되어야 하는 조건과 제약              |
| Schema      | 선언의 구조와 타입에 대한 명세            |
| IR          | 분석 및 최적화 가능한 중간 표현           |
| Compiler    | 선언을 효율적인 실행 구조로 변환           |
| Runtime     | 컴파일된 게임 세계를 실제로 실행           |

모든 기능은 가능한 한 작고 독립적이며 재사용 가능해야 한다.

복잡한 기능은 작은 기능들의 합성을 통해 만들어지며, 만들어진 복합 기능 역시 새로운 기본 어휘처럼 사용할 수 있어야 한다.

## **6. 공통 게임 언어 (Game Algebra)**

엔진의 모든 도메인이 공통으로 사용하는 기본 어휘와 연산 체계를 구축한다.

여러 도메인에서 같은 의미를 갖는 연산은 공통으로 정의한다. 예를 들어 지형의 높이와 대기의 온도는 모두 공간 필드(`Field<Space, T>`)로 표현할 수 있다. 같은 `sample` 연산으로 각 필드의 좌표계에 맞는 위치에서 값을 읽되, 결과에는 각각 높이와 온도의 타입과 단위가 보존되어야 한다.

**오류 처리는 엔진이 필수로 제공하는 공통 합성 연산이다.** 실패의 원인과 맥락을 데이터로 표현하고, 실패의 전파와 복구를 함수로 합성한다. 복구를 적용한 선언도 같은 규칙으로 다시 합성할 수 있어야 한다. 실패했을 때 어떤 상태 변경이 확정되고 어떤 효과가 외부로 전달되는지 명시한다.

| 분류     | 대표 함수                                                |
| ------ | ---------------------------------------------------- |
| 합성     | `compose`, `combine`, `extend`, `override`, `remove` |
| 함수형    | `pipe`, `map`, `flatMap`, `curry`, `partial`         |
| 조건     | `when`, `unless`, `otherwise`, `match`               |
| 논리     | `and`, `or`, `not`, `xor`, `all`, `any`, `none`      |
| 비교     | `above`, `below`, `between`, `equal`, `atLeast`      |
| 확률     | `chance`, `random`, `weighted`, `choose`, `roll`     |
| 시간     | `seconds`, `minutes`, `frames`, `ticks`              |
| 시간 제어  | `delay`, `wait`, `every`, `until`, `during`, `once`  |
| 실행     | `sequence`, `parallel`, `repeat`, `race`, `cancel`   |
| 결과와 실패 | `ok`, `err`, `ensure`, `reject`, `fail`              |
| 오류 처리  | `matchError`, `onError`, `recover`, `fallback`       |
| 복구와 정리 | `atomic`, `retry`, `timeout`, `using`, `finalize`     |
| 수학     | `add`, `multiply`, `divide`, `clamp`, `lerp`, `remap` |
| 변화     | `increase`, `decrease`, `boost`, `set`, `reset`      |
| 단위     | `meters`, `kg`, `degrees`, `celsius`, `percent`      |
| 공간     | `within`, `near`, `inside`, `outside`, `toward`      |
| 대상     | `self`, `target`, `source`, `owner`, `nearest`       |
| 집합     | `filter`, `select`, `exclude`, `sort`, `each`        |
| 관계     | `relation`, `relatedTo`, `connect`, `disconnect`     |
| 상태     | `state`, `enter`, `exit`, `transition`, `toggle`     |
| 이벤트    | `on`, `emit`, `listen`, `consume`                    |
| 효과     | `apply`, `stack`, `refresh`, `expire`, `dispel`      |
| 반응형    | `bind`, `watch`, `derive`, `observe`, `onChange`     |
| 보간     | `easeIn`, `easeOut`, `smoothstep`, `spring`          |
| 절차적 생성 | `noise`, `scatter`, `distribute`, `sample`, `seed`   |
| 기하학    | `union`, `intersection`, `difference`, `extrude`     |
| 제약     | `requires`, `provides`, `excludes`, `dependsOn`      |
| 리소스    | `load`, `acquire`, `release`, `cache`                |
| 생명주기   | `create`, `activate`, `deactivate`, `destroy`        |
| 영속성    | `persist`, `snapshot`, `restore`, `replicate`        |
| 검증     | `validate`, `guard`, `assert`, `invariant`           |
| 관측     | `trace`, `measure`, `profile`, `inspect`             |

이러한 공통 연산을 기반으로 모든 도메인 라이브러리를 발전시킨다.

단순히 함수의 개수를 늘리는 것이 아니라, 각 함수의 의미와 타입, 합성 규칙을 명확하게 정의한다.

## **7. 모든 엔진 영역에 대한 선언형 적용**

| 영역    | 선언 및 합성 대상           |
| ----- | -------------------- |
| 게임 로직 | 조건, 규칙, 실행 흐름, 상태 변화 |
| 전투    | 피해, 속성, 스킬, 버프, 디버프  |
| UI    | 레이아웃, 스타일, 상태, 상호작용  |
| 렌더링   | 빛, 형상, 가시성, 렌더 패스    |
| 셰이더   | 수학 연산, 공간 필드, 셰이딩 모델 |
| 머티리얼  | PBR 속성, 텍스처, 표면 생성   |
| 에셋    | 메시, 모델링, 리깅, 절차적 생성  |
| 물리    | 힘, 운동, 충돌, 제약, 파괴    |
| 애니메이션 | 자세, 시간, 보간, 블렌딩, IK  |
| AI    | 인지, 목표, 판단, 행동, 계획   |
| 오디오   | 신호, 공간 음향, 믹싱, 효과    |
| 지형    | 높이 필드, 침식, 변형, 스트리밍  |
| 환경    | 날씨, 대기, 계절, 시간, 바람   |
| 생태계   | 성장, 번식, 개체군, 상호작용    |
| 네트워크  | 권한, 복제, 예측, 일관성      |
| 시네마틱  | 카메라, 시간축, 연출, 이벤트    |
| 경제    | 생산, 소비, 교환, 자원       |
| 입력    | 장치, 의도, 매핑, 제스처      |
| 저장    | 영속성, 스냅샷, 복원         |
| 에디터   | 편집기, 인스펙터, 그래프, 타임라인 |
| 최적화   | 실행 정책, 리소스 예산, 품질 제약 |
| 테스트   | 시나리오, 기대 상태, 불변식     |
| 디버깅   | 실행 추적, 상태 관측, 성능 분석  |

**어떠한 엔진 도메인도 선언형과 함수 합성이라는 설계 철학의 예외로 취급하지 않는다.**

## **8. 통합 엔진 아키텍처**

AUTHORING INTERFACES

TypeScript

YAML

JSON

Visual Editor

Custom DSL

AI Agent

**Functional Composition Layer**

Primitive · Combinator · Composition · Type System

## **Unified Game IR**

직렬화 및 분석 가능한 게임의 의미 표현

Entity Graph

Relation Graph

Effect Graph

Reactive Graph

Render Graph

Asset Graph

Event Graph

Behavior Graph

Resource Graph

**Semantic Compiler**

타입 검증 · 참조 해석 · 의존성 분석 · 의미 검증

**Game Optimizer**

메모리 배치 · 연산 최적화 · 병렬화 · 코드 생성

**Physical Execution Plan**

실제 시스템 실행 및 리소스 사용 계획

**Data-Oriented Runtime**

ECS · SoA · Chunk · Scheduler · Memory Management

**CPU**

JavaScript / WASM

**Multicore**

Workers / SIMD

**GPU**

WebGPU / WGSL

TypeScript를 기본 개발 언어로 사용하되, 엔진의 의미 체계는 TypeScript 자체에 종속되지 않는다.

다양한 표현 형식은 공통 IR로 변환되며 동일한 검증, 최적화, 실행 체계를 공유한다.

### **8.1. 핵심 계층의 도메인 독립성 (Domain-Agnostic Core)**

핵심 모델링과 합성 계층은 타입, 스키마, 엔티티, 컴포넌트, 관계, 규칙, 함수, 효과, 질의와 제약의 의미 및 합성 원리를 제공한다. 컴파일러와 런타임은 선언된 의미와 의존성을 바탕으로 검증하고 저장하며 실행을 계획한다.

렌더링, 물리, 오디오, 애니메이션, 게임 플레이와 같은 도메인은 이 공통 기반 위에서 자신의 타입, 기본 요소, 규칙과 실행 방법을 제공한다. 핵심 계층은 구체적인 도메인 패키지에 의존하지 않으며, 새 도메인은 동일한 확장 체계를 통해 추가할 수 있어야 한다.

실행 시점 역시 선언의 의미에 따라 결정한다. 프레임, 시간, 이벤트, 조건, 데이터 변화와 의존성에 따른 실행을 각각 표현할 수 있어야 한다. 내부 데이터 구조와 실행 방법은 각 도메인의 의미와 성능 요구에 맞게 선택할 수 있어야 한다.

게임 개발에 필요한 기능을 깊이 있게 발전시키면서, 같은 핵심 표현 체계를 시뮬레이션, 디지털 트윈, 절차적 생성, 인터랙티브 아트 및 시각화에도 활용할 수 있도록 한다.

**핵심 개념의 범용성은 실제 도메인 요구를 해결하는 과정에서 발전시킨다.** 실제 합성에 필요한 추상화와 연산을 도입하고, 각 도메인의 의미 및 효율적인 실행 방법을 보존한다. 외부의 검증된 기술도 명시적인 타입, 의존성 및 효과를 통해 활용할 수 있다.

## **9. 궁극적인 게임 개발 경험**

게임 개발자는 구현 절차가 아니라 게임의 구성과 의도를 표현한다.

```
export default game(
    world(
        terrain(
            mountains(),
            hydraulicErosion(),
            dynamicDeformation(),
        ),

        atmosphere(
            physicalScattering(),
            volumetricClouds(),
        ),

        weather(),
        dayNightCycle(),
        vegetation(),
    ),

    player(
        humanoid(),
        firstPersonCamera(),
        locomotion(),
        health(100),
        inventory(),
        combat(),
    ),

    rules(
        when(
            playerDied(),
            respawnAfter(seconds(5)),
        ),
    ),

    ui(
        healthBar(),
        inventoryScreen(),
        crosshair(),
    ),
);
```

각 함수는 독립적으로 구현된 거대한 특수 기능일 필요가 없다. 더 작은 기능과 연산의 합성으로 구성될 수 있다.

## **10. 완전한 데이터 기반 게임 개발**

TypeScript뿐만 아니라 YAML과 JSON만으로도 게임을 제작할 수 있도록 한다.

```
game:
  name: Adventure

imports:
  - "@engine/core"
  - "@engine/rendering"
  - "@engine/physics"
  - "@engine/ui"
  - "@community/adventure"

world:
  compose:
    - terrain:
        biome: alpine
    - atmosphere
    - dynamicWeather
    - dayNightCycle

player:
  compose:
    - humanoid
    - firstPersonCamera
    - locomotion
    - health: 100
    - inventory
    - combat

ui:
  compose:
    - healthBar
    - crosshair
    - inventoryScreen
```

기존 데이터 기반 엔진처럼 데이터가 코드의 매개변수만 결정하는 것이 아니라, 데이터 자체가 게임의 동작과 시스템을 정의한다.

궁극적으로 YAML이나 JSON을 통해 새로운 함수, 게임 규칙, 컴포넌트, 시스템, 패키지까지 정의할 수 있도록 한다.

이는 설정 기반 개발을 넘어 **게임 전체를 데이터로 표현하는 개발 체계**를 목표로 한다.

## **11. 패키지 생태계 (Package Ecosystem)**

엔진의 모든 기능은 독립적이고 합성 가능한 라이브러리와 패키지로 제공한다.

```
@engine/
├── core
├── algebra
├── composition
├── expressions
├── schema
├── effects
├── reactive
├── events
├── relations
├── temporal
├── compiler
├── runtime
├── ecs
├── mathematics
├── geometry
├── rendering
├── shaders
├── materials
├── assets
├── physics
├── animation
├── terrain
├── atmosphere
├── vegetation
├── audio
├── gameplay
├── combat
├── abilities
├── inventory
├── ai
├── networking
├── ui
├── cinematic
├── serialization
├── editor
├── testing
└── devtools
```

엔진 개발자와 게임 개발자, 외부 패키지 개발자가 동일한 합성 규격을 사용한다.

새로운 기능은 특정 게임에만 존재하는 코드가 아니라, 다른 게임에서도 활용할 수 있는 패키지로 발전시킨다.

엔진의 기본 제공 패키지는 사용자가 새로운 패키지를 제작할 때 사용하는 것과 동일한 공개 확장 규격을 사용한다.

패키지는 기본 요소, 합성 연산, 합성된 기능, 스키마, 제작 도구, 작업 환경 및 프리셋을 함께 제공할 수 있다.

패키지가 제공하는 합성 결과는 다른 패키지와 사용자가 다시 합성하고 확장할 수 있어야 한다.

새로운 패키지의 추가는 기존 엔진의 표현력과 합성 가능성을 확장해야 한다.

## **12. 데이터 지향 실행과 성능 목표**

선언형 프로그래밍을 성능 최적화의 장애물이 아니라 최적화의 기반으로 활용한다.

선언을 통해 엔진이 데이터 접근 범위, 연산의 의미, 의존성, 부수 효과를 분석할 수 있도록 한다.

| 최적화 영역 | 추구하는 기술                                 |
| ------ | --------------------------------------- |
| 메모리    | SoA, AoSoA, Chunk Allocation            |
| 캐시     | Cache Locality, Hot/Cold Data Splitting |
| ECS    | Archetype Storage, Query Compilation    |
| CPU    | SIMD, Loop Fusion, Batch Processing     |
| 병렬화    | Dependency Graph, Job Scheduling        |
| GPU    | Compute Shader, GPU-Driven Rendering    |
| 컴파일    | Constant Folding, Dead Code Elimination |
| 리소스    | Resource Aliasing, Lifetime Analysis    |
| 이벤트    | Typed Event Buffer, Event Batching      |
| 반응형    | Dirty Tracking, Incremental Computation |
| 메모리 관리 | Arena Allocation, Pooling, GC 최소화       |
| 실행 환경  | JavaScript, WASM, WebGPU                |
| 최적화 정책 | Hardware-Aware Execution Planning       |

런타임에서는 불필요한 선언 객체, 중첩 함수 호출, 동적 디스패치, 객체 할당을 최소화한다.

개발자는 높은 수준의 추상화를 사용하지만, 하드웨어는 가능한 한 효율적인 데이터와 연산을 처리하도록 한다.

**개발 생산성과 실행 성능을 동시에 극대화하는 것이 목표다.**

## **13. AI-Native Game Development**

AI를 단순히 소스 코드를 작성하는 도구로 바라보지 않는다.

AI가 엔진의 타입, 스키마, 기능, 합성 규칙을 이해하고 게임 세계를 직접 구성할 수 있도록 설계한다.

**Human Intent**

개발자의 상상력과 게임에 대한 의도

**AI Composition**

기존 기능 탐색 및 선언형 게임 구성

**Semantic Validation**

타입, 규칙, 의존성 검증

**Game Compilation**

최적화 및 실행 구조 생성

**Runtime Evaluation**

게임 실행, 테스트, 성능 및 품질 측정

**Knowledge Accumulation**

새로운 기능과 패키지 축적

반복적인 개선과 표현력 확장

AI가 새로운 게임을 만들 때마다 모든 시스템을 처음부터 구현하는 것이 아니라, 이미 검증된 기능을 조합하도록 한다.

부족한 기능이 발견되면 새로운 Primitive, Combinator, Composition을 개발하여 엔진 생태계에 축적한다.

AI의 작업 결과가 개별 게임에만 남는 것이 아니라 엔진 전체의 표현력 향상으로 이어지도록 한다.

## **14. 엔진의 설계 헌법 (Design Constitution)**

| 원칙                           | 의미                           |
| ---------------------------- | ---------------------------- |
| Declarative First            | 모든 기능은 선언적으로 표현한다.           |
| Composition First            | 모든 기능은 합성 가능해야 한다.           |
| Expressive Freedom           | 기존 관습과 설계자가 예상한 사용 사례로 세계의 표현 가능성을 제한하지 않는다. |
| Cross-Domain Composability   | 의미가 호환되는 기능은 도메인 경계를 넘어 합성할 수 있어야 한다. |
| Domain Independence          | 합성을 위해 다른 도메인의 내부 구현에 의존하지 않는다. |
| Domain-Agnostic Core         | 핵심 표현 및 실행 체계는 구체적인 응용 도메인에 의존하지 않는다. |
| Optional Domain Models       | 공간, 시간, 물리 등 도메인 모델은 세계의 요구에 따라 선택한다. |
| Explicit World Rules         | 세계의 법칙은 선언하고 합성하며 교체하거나 확장할 수 있어야 한다. |
| Explicit Transformation      | 입력과 출력의 의미를 맞추는 변환은 함수로 명시한다. |
| Domain First                 | 도메인의 본질을 먼저 이해한다.            |
| Semantic First               | 실행 방법보다 의미를 먼저 정의한다.         |
| Data First                   | 게임 세계와 동작을 데이터로 표현한다.        |
| Type Safety                  | 잘못된 합성을 가능한 한 사전에 검출한다.      |
| Orthogonality                | 기본 요소 간 불필요한 결합을 최소화한다.      |
| Closure under Composition    | 합성 결과는 다시 합성 가능해야 한다.        |
| Game as a Component | 독립적으로 실행할 수 있는 완성된 게임도 다른 게임의 구성 요소로 사용할 수 있어야 한다. |
| Scale-independent Composition | 합성 대상의 크기와 복잡도에 관계없이 동일한 합성 원칙을 적용한다. |
| Context Independence | 구성 요소는 자신을 포함할 상위 구성이나 그 안에서 맡을 역할을 미리 알 필요가 없어야 한다. |
| Explicit Effects             | 모든 부수 효과는 명시적으로 표현한다.        |
| Explicit Dependencies        | 의존성은 분석 가능해야 한다.             |
| Unified Semantics            | 모든 표현 형식은 공통 의미 체계를 공유한다.    |
| Representation Independence  | 선언은 특정 실행 환경에 종속되지 않는다.      |
| Progressive Abstraction      | 모든 추상화 수준에서 합성을 지원한다.        |
| Extensibility by Composition | 엔진의 확장 역시 합성을 통해 이루어진다.      |
| Serializable by Design       | 공개 선언은 직렬화 가능한 구조를 지향한다.     |
| Determinism by Design        | 결정론적 실행이 필요한 영역을 명시적으로 지원한다. |
| Observable by Design         | 상태와 실행 흐름을 관측할 수 있어야 한다.     |
| Performance by Design        | 성능 최적화를 아키텍처의 일부로 취급한다.      |
| No Paradigm Exceptions       | 특정 도메인을 선언형 설계의 예외로 두지 않는다.  |
| No Unnecessary Special Cases | 특수 처리보다 재사용 가능한 원리를 탐구한다.    |
| Simplicity                   | 실제 필요에 따라 추상화를 발전시키고 단순한 요소의 합성으로 표현력을 확장한다. |
| Built-in by Composition | 기본 제공 고수준 기능도 공개된 기본 요소와 합성 연산으로 구성한다. |
| Extension Parity | 엔진 개발자와 사용자는 동일한 선언 및 확장 체계를 사용한다. |
| Composable Tooling | 게임 제작 도구와 작업 환경도 선언하고 합성할 수 있어야 한다. |
| Inspectable Composition | 합성 결과의 구성 요소, 관계, 의존성 및 출처를 탐색할 수 있어야 한다. |
| Editable Composition | 합성 결과의 일부를 추가·제거·교체하고 새로운 기능으로 재구성할 수 있어야 한다. |

## **15. 엔진의 지속적인 발전 모델**

새로운 기능을 요구받았을 때 단순히 기능을 추가하는 것으로 끝내지 않는다.

새로운 기본 요소와 합성 연산을 설계하고 리뷰할 때 다음 질문을 검토한다.

- 이 기능이 다루는 값과 규칙 중 다른 도메인에서도 같은 의미로 쓰이는 것은 무엇인가?
- 기존 기본 요소와 연산을 어떻게 재사용할 수 있는가? 새로 정의해야 하는 의미는 무엇인가?
- 핵심 개념에 공간, 프레임, 렌더링 또는 특정 게임의 관습을 암묵적으로 전제하고 있는가? 그러한 전제는 필요한 도메인의 선언과 제약으로 표현할 수 있는가?
- 기본 제공 세계 모델과 규칙을 선택·교체·확장할 수 있는가? 새로운 조합을 표현하는 데 핵심 구조의 변경이 필요한 이유는 무엇인가?
- 새로운 추상화가 해결할 구체적인 도메인 요구는 무엇인가? 기존 요소의 합성으로 더 단순하게 표현할 수 있는가?
- 어떤 입력은 그대로 연결할 수 있고, 어떤 입력은 변환이 필요하며, 어떤 연결은 거부해야 하는가?
- 이 합성의 결과를 다른 도메인에서 다시 사용하면 어떤 새로운 게임 규칙을 표현할 수 있는가?
- 독립적으로 실행되는 게임의 내부 구현을 바꾸지 않고, 공개된 선언만으로 같은 게임을 서로 다른 두 용도에 연결할 수 있는가?
- 엔진이 기본으로 제공하는 이 기능을 사용자도 동일한 합성 체계로 구성할 수 있는가?
- 이 기능을 구현하기 위해 엔진 내부에서만 사용하는 특별한 기능이 존재하는가? 이를 공통 기본 요소로 발전시킬 수 있는가?
- 사용자는 이 기능의 구성 요소와 관계를 탐색하고 필요한 부분만 교체할 수 있는가?
- 이 기능을 제작하고 편집하는 도구 역시 선언하고 합성할 수 있는가?
- 사용자가 새롭게 구성한 기능과 제작 도구를 다른 프로젝트에서 독립적으로 재사용하고 확장할 수 있는가?

새로운 게임 및 기능 요구

도메인의 본질과 관계 분석

최소 단위의 개념 도출

Primitive 및 Combinator 확장

선언형 기능 합성

라이브러리 및 패키지화

엔진 전체의 표현력 향상

더 복잡한 게임 제작 가능

게임을 개발할수록 엔진이 발전하는 선순환

엔진의 기능이 증가하는 것뿐만 아니라, 새로운 기능을 표현하고 만들어낼 수 있는 능력 자체가 증가해야 한다.

개별 게임의 개발 경험이 다음 게임의 개발 비용을 낮추는 구조를 추구한다.

## **16. 궁극적인 목표 (Ultimate Goals)**

## **01**

**극단적인 개발 생산성**\
기존 대비 10배, 장기적으로 100배 수준의 생산성 향상을 연구하고 추구한다.

## **02**

**무한에 가까운 확장 가능성**\
기존 기능의 합성과 새로운 기본 연산을 통해 표현 가능한 게임의 범위를 지속적으로 확장한다.

## **03**

**완전한 선언형 게임 개발**\
게임의 모든 영역을 일관된 선언형 프로그래밍 모델로 표현한다.

## **04**

**완전한 데이터 기반 개발**\
설정뿐만 아니라 동작과 규칙, 시스템, 기능 자체를 데이터로 정의한다.

## **05**

**고성능 데이터 지향 런타임**\
캐시 지역성, 메모리 효율, 병렬화, GPU 활용을 극대화한다.

## **06**

**언어 독립적인 게임 표현**\
TypeScript, YAML, JSON, 비주얼 에디터 및 새로운 DSL이 동일한 의미 체계를 공유한다.

## **07**

**AI 중심 게임 개발 생태계**\
인간과 AI가 동일한 기능 라이브러리를 이해하고 합성하며 확장할 수 있도록 한다.

## **08**

**장르 독립적인 엔진**\
FPS, RPG, RTS, 시뮬레이션, 어드벤처 등 다양한 장르를 기능 합성으로 구성한다.

공통 모델링과 합성 체계를 게임 이외의 응용 분야에도 활용할 수 있도록 표현 가능성을 확장한다.

## **09**

**최고 수준의 시각적 표현력**\
포토리얼리즘부터 스타일라이즈드 렌더링까지 선언형 합성을 통해 구현할 수 있도록 한다.

## **10**

**지속적으로 발전하는 엔진 생태계**\
새로운 게임을 제작할 때마다 엔진의 어휘, 표현력, 기능 라이브러리가 축적되도록 한다.

## **17. 프로젝트의 정체성**

이 프로젝트는 단순한 게임 엔진에 머무르지 않는다.

**Game Engine + Game Algebra + Embedded DSL + Domain Compiler + Reactive Runtime + Simulation Framework + Package Ecosystem + AI-Native Development Platform**

게임을 표현하는 언어이자, 그 언어를 분석하고 최적화하는 컴파일러이며, 게임 세계를 실행하는 고성능 런타임이다.

게임 개발은 프로젝트의 중심 응용 분야이며, 엔진의 표현력, 생산성, 성능을 실제로 검증하는 기준이다. 그 기반은 세계의 구성 요소와 관계, 규칙을 선언하고 합성하여 새로운 형태의 세계를 구성하고 실행할 수 있도록 발전시킨다.

## **18. 최종 선언 (Manifesto)**

> 우리는 게임을 구현하는 방법이 아니라, 게임을 표현하는 방법을 재설계한다.
>
> 모든 기능은 선언할 수 있어야 한다.
>
> 모든 선언은 합성할 수 있어야 한다.
>
> 모든 합성은 새로운 기능이 될 수 있어야 한다.
>
> 모든 기능은 라이브러리가 될 수 있어야 한다.
>
> 모든 라이브러리는 엔진의 표현력을 확장해야 한다.
>
> 선언할 수 없는 기능을 만났을 때 선언형 프로그래밍을 포기하지 않는다. 그 기능의 본질을 다시 탐구하고, 그것을 표현할 수 있는 새로운 개념과 합성 원리를 발견한다.
>
> 개발자와 AI는 구현의 복잡성이 아니라 상상력과 창의력에 집중할 수 있어야 한다.
>
> 게임을 제작할수록 엔진은 발전하고, 엔진이 발전할수록 더 복잡하고 아름다운 세계를 더 적은 비용으로 표현할 수 있어야 한다.

# **Declarative by Design.**

# **Composable by Nature.**

# **Data-Driven by Definition.**

# **Data-Oriented by Execution.**

# **AI-Native by Architecture.**

**상상력을 게임 세계로 변환하는 엔진.**

위 내용은 지금까지 논의한 방향을 통합한 프로젝트의 비전 및 설계 헌법입니다. 구체적인 API, IR 규격, 컴파일러 구조, 패키지 경계는 아직 확정하지 않았으며, 생산성과 성능 수치 역시 달성 여부를 검증해야 할 장기적인 목표입니다.
