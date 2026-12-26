# Everlight 선언형 테스트 프레임워크 제안서

[피처 개요](README.md) · [현재 구현과 개발 순서](development.ko.md) · [설계 헌법](../../../rules/constitution/README.md)

> **문서 상태** — 전달받은 제안서의 16개 장과 코드 예제를 유지하고, 실행 화면과 단계별 결과를 표로 정리했다. 함수명, 패키지 경계와 CLI 문법은 제안이다. 예시의 성공·실패 기록과 성능 수치는 설명용 가상 데이터다.

Everlight처럼 함수 합성과 선언형 구조를 핵심으로 하는 엔진이라면, 테스트 프레임워크 역시 별도의 명령형 테스트 코드를 작성하는 방식보다는 **게임의 동작을 선언하는 것과 동일한 방식으로 테스트를 선언할 수 있는 구조**가 좋겠습니다.

특히 엔진이 함수의 의존성, 입력, 출력, 상태 변경, 부수 효과를 파악할 수 있도록 설계한다면 기존 테스트 프레임워크보다 더 풍부한 검증 환경을 제공할 수 있습니다.

## 1. 테스트 프레임워크의 핵심 철학

테스트를 엔진 외부의 검증 도구가 아니라 엔진 자체의 실행 모델 중 하나로 취급하는 것입니다.

게임 실행, 테스트 실행, 시뮬레이션 실행이 동일한 선언과 실행 그래프를 공유합니다. 다만 실행 환경과 외부 의존성, 관측 방식이 달라지는 것입니다.

[멀티 월드 런타임](../multi-world-runtime/README.md), [반응형 컨텍스트](../reactive-context/README.md), [Prometheus 방식의 메트릭 시스템](../metrics/proposal.ko.md)도 이 구조에 자연스럽게 결합할 수 있습니다.

## 2. 지원해야 하는 테스트 유형

| 테스트                  | 검증 대상              |
| -------------------- | ------------------ |
| Unit Test            | 원자 함수의 입력과 출력      |
| Composition Test     | 합성된 함수의 동작         |
| Component Test       | 컴포넌트의 상태 및 제약 조건   |
| System Test          | ECS 시스템의 상태 변경     |
| Integration Test     | 여러 시스템 간 상호작용      |
| Scenario Test        | 게임 플레이 시나리오        |
| Property Test        | 임의의 입력에 대한 불변 조건   |
| Contract Test        | 시스템 간 인터페이스 계약     |
| Simulation Test      | 장시간 및 대규모 가상 실행    |
| Determinism Test     | 동일 조건에서 동일한 결과 보장  |
| Replay Test          | 기록된 입력 및 사건 재현     |
| Regression Test      | 기존 동작의 변경 여부       |
| Performance Test     | 실행 시간, 처리량, 자원 사용량 |
| Visual Test          | 렌더링 및 UI 결과        |
| Fault Injection Test | 장애 상황에서의 동작        |

이 중 Everlight의 정체성과 가장 잘 맞는 것은 **Composition, Property, Scenario, Simulation, Determinism Test**라고 생각합니다.

## 3. 선언형 테스트 API

아래 코드는 TypeScript 기반의 가상 API 설계입니다.

### 3.1. 단위 테스트

순수 함수라면 별도의 월드나 런타임조차 필요하지 않습니다.

```ts
test("damage calculation",
    given({
        attack: 100,
        defense: 30
    }),

    execute(calculateDamage),

    expect(
        equal(result(), 70)
    )
)
```

테이블 기반 테스트도 기본적으로 지원합니다.

```ts
test.each([
    { attack: 100, defense: 30, expected: 70 },
    { attack: 50,  defense: 50, expected: 0 },
    { attack: 10,  defense: 50, expected: 0 }
])(
    "damage calculation",
    execute(calculateDamage),
    expect(equal(result(), input("expected")))
)
```

### 3.2. 함수 합성 테스트

개별 함수뿐 아니라 합성된 실행 그래프 자체를 검증합니다.

```ts
const damagePipeline = compose(
    calculateBaseDamage,
    applyCriticalDamage,
    applyResistance,
    clampDamage
)

test("damage pipeline",
    given({
        attack: 100,
        criticalMultiplier: 2,
        resistance: 0.25
    }),

    execute(damagePipeline),

    expect(
        equal(result(), 150)
    )
)
```

다음은 최종 결과가 기대값 150과 달리 160으로 나온 실패 보고서 예시입니다. 위 테스트에 중간 결과에 대한 계약까지 추가한 경우를 가정합니다.

| 합성 단계 | 기대값 | 관측값 | 판정 |
| --- | ---: | ---: | --- |
| `calculateBaseDamage` | 100 | 100 | 일치 |
| `applyCriticalDamage` | 200 | 200 | 일치 |
| `applyResistance` | 150 | 160 | 최초 불일치 |
| `clampDamage` | 150 | 160 | 최종 불일치 |

치명타 피해 200에 저항 25%를 적용하면 150이 됩니다. 중간 계약이 있으면 처음으로 기대값을 벗어난 단계를 표시할 수 있습니다. 최종 결과만 검증했다면 중간 값은 관측 기록으로 남기고 원인 판정은 보류합니다.

## 4. 월드 기반 테스트

Everlight가 여러 월드를 동시에 실행할 수 있다면 테스트마다 독립적인 월드를 생성하는 구조가 좋습니다.

```ts
test("player receives damage",

    world(
        entity("player",
            health(100),
            defense(20)
        ),

        entity("enemy",
            attack(50)
        ),

        systems(combatSystem)
    ),

    execute(
        attack("enemy", "player")
    ),

    expect(
        component("player", Health),
        equal(70)
    )
)
```

테스트 러너가 각 실행을 예약하고 결과를 수집합니다. 전투, 인벤토리, 퀘스트, 물리 월드는 각각 다음 자원을 독립적으로 관리합니다.

| 격리 대상 | 다른 테스트에 영향을 주지 않아야 하는 동작 |
| --- | --- |
| 엔티티 레지스트리 | 같은 ID의 엔티티 생성과 제거 |
| 컨텍스트와 시계 | 의존성 교체, 시간 진행과 일시정지 |
| 이벤트 버스 | 사건 발행, 대기열 처리와 구독 해제 |
| 난수 시드와 스트림 | 초기화와 난수 소비 |

파일, 저장소 등 외부 자원까지 독립적으로 사용할 수 있는 테스트는 병렬로 실행할 수 있습니다.

이 구조에서는 테스트를 위해 실제 게임 월드를 오염시키거나 전역 싱글턴을 초기화할 필요가 줄어듭니다.

월드 생성, 복제, 스냅샷, 초기화, 제거 등의 기능은 테스트 전용 기능이 아니라 엔진 코어의 기능으로 제공하는 것이 좋습니다.

## 5. 통합 테스트와 시나리오 테스트

게임은 여러 시스템이 서로 영향을 주기 때문에 시나리오 기반 테스트가 특히 중요합니다.

예를 들어 몬스터를 처치하면 경험치를 획득하고, 레벨이 상승하며, 퀘스트가 완료되고, 레드닷이 활성화되는 상황입니다.

```ts
scenario("monster kill progression",

    given(
        player({
            level: 1,
            experience: 90
        }),

        monster({
            health: 100,
            experienceReward: 20
        }),

        quest({
            target: "monster",
            required: 1
        })
    ),

    when(
        attack("player", "monster", 100)
    ),

    then(
        all(
            isDead("monster"),
            hasLevel("player", 2),
            isQuestCompleted(),
            isRedDotActive("quest.reward")
        )
    )
)
```

시스템별로 사건과 상태를 관측한 실행 예시입니다. 이 예에서는 경험치 100에 레벨이 오릅니다.

| 시스템 | 확인할 사건 또는 상태 | 결과 |
| --- | --- | --- |
| Combat | 몬스터 처치 | 통과 |
| Reward | 경험치 20 지급 | 통과 |
| Progression | 레벨 1 → 2 | 통과 |
| Quest | 퀘스트 완료 | 통과 |
| Notification | 보상 알림 활성화 | 통과 |

여기서 `given`, `when`, `then` 역시 특수 문법이 아니라 합성 가능한 함수로 제공하면 됩니다.

## 6. 가상 시간 시스템

게임 엔진의 테스트에서 가장 중요한 기능 중 하나입니다.

쿨다운, 버프 지속시간, 퀘스트 제한시간, 애니메이션, 시즌 종료 등을 테스트하기 위해 실제 시간을 기다리는 것은 비효율적입니다.

```ts
scenario("buff expiration",

    given(
        player(),
        buff("attackBoost", duration(seconds(10)))
    ),

    then(
        hasBuff("player", "attackBoost")
    ),

    advance(seconds(9)),

    then(
        hasBuff("player", "attackBoost")
    ),

    advance(seconds(1)),

    then(
        not(hasBuff("player", "attackBoost"))
    )
)
```

가상 시계 패널에서 초기화하거나 1초, 5초씩 진행할 수 있습니다. 시작 시 공격력이 150인 예에서 다음 세 시점을 비교합니다.

| 누적 시각 | 진행량 | 버프 잔여 시간 | 기대 상태 |
| --- | --- | --- | --- |
| 0초 | 초기화 | 10초 | 활성 |
| 9초 | +9초 | 1초 | 활성 |
| 10초 | +1초 | 0초 | 만료 |

가상 시간은 테스트뿐만 아니라 리플레이, 게임 배속, 에디터 타임라인, 장시간 시뮬레이션에서도 활용할 수 있습니다.

```ts
advance(seconds(10))
advance(minutes(30))
advance(days(365))

tick(1000)
step()
pause()
resume()
```

단, 물리 시뮬레이션처럼 시간에 따른 중간 상태가 중요한 시스템은 시간을 단순히 건너뛰는 것과 고정 틱을 반복 실행하는 것을 구분해야 합니다.

## 7. Property-based Testing

개인적으로 선언형 엔진에서 상당히 중요한 기능이라고 봅니다.

특정 입력과 결과를 검증하는 것이 아니라 어떤 입력이 들어와도 반드시 만족해야 하는 조건을 선언하는 방식입니다.

```ts
property("health invariant",

    generate({
        health: integer(0, 10000),
        damage: integer(0, 100000)
    }),

    execute(applyDamage),

    invariant(
        all(
            atLeast(result(), 0),
            atMost(result(), input("health"))
        )
    ),

    samples(10000)
)
```

게임 시스템에는 이러한 불변 조건이 상당히 많습니다.

| 시스템  | 불변 조건                     |
| ---- | ------------------------- |
| 체력   | 0 이상, 최대 체력 이하            |
| 인벤토리 | 아이템 수량은 음수가 될 수 없음        |
| 재화   | 허용되지 않은 음수 잔액 금지          |
| 거래   | 거래 전후 재화 총량 보존            |
| 랭킹   | 정렬 규칙 및 순위 일관성            |
| 퀘스트  | 완료 조건 충족 전 보상 수령 불가       |
| 장비   | 동일 슬롯 중복 장착 불가            |
| ECS  | 제거된 엔티티에 대한 유효하지 않은 참조 방지 |

여기에 실패한 입력을 최소 크기의 재현 사례로 축소하는 Shrinking 기능까지 제공하면 AI가 테스트 실패를 분석하고 수정하기에도 유리합니다.

## 8. 결정론적 실행과 리플레이

테스트 재현성을 위해 시간, 난수, 입력, 외부 의존성을 통제할 수 있어야 합니다.

```ts
scenario("deterministic combat",

    context(
        seed(12345),
        fixedDelta(seconds(1 / 60)),
        virtualClock()
    ),

    given(battleWorld),

    execute(
        repeat(1000, combatTick())
    ),

    expect(
        deterministic()
    )
)
```

같은 초기 상태에서 두 번 실행한 보고서 예시입니다.

| 실행 | 초기 상태 | 시드 | 실행 길이 | 최종 상태 해시 |
| --- | --- | ---: | ---: | --- |
| A | S₀ | 12345 | 1,000틱 | `a82f91` |
| B | S₀ | 12345 | 1,000틱 | `a82f91` |

이 표에서는 최종 상태의 해시가 일치합니다. 같은 결과에 이르는 과정도 검증하려면 각 관측 시점의 상태와 사건 순서를 함께 비교합니다.

테스트가 실패하면 다음 정보를 저장합니다.

- 초기 월드 스냅샷
- Random Seed
- 입력 이벤트
- 컨텍스트 변경 이력
- 시스템 실행 순서
- 상태 변경 이력
- 실패한 Assertion
- 엔진 및 에셋 버전

이 정보를 통해 실패한 테스트를 에디터에서 실제 게임처럼 재생할 수 있습니다.

다만 고정된 Seed만으로 결정론이 보장되지는 않습니다. 병렬 시스템의 실행 순서, 부동소수점 연산, 외부 I/O 등에 대해서도 별도의 실행 정책이 필요합니다.

## 9. 메트릭 기반 테스트

앞서 논의한 프로메테우스 개념의 범용 관측성 시스템을 도입한다면 테스트 프레임워크에서도 동일한 메트릭을 사용할 수 있습니다.

```ts
test("large scale combat",

    given(
        spawn(10000, monster)
    ),

    execute(
        simulate(seconds(60))
    ),

    expect(
        all(
            metric("entity.count").equal(10000),
            metric("system.combat.errors").equal(0),
            metric("frame.time").p95().below(ms(16.67)),
            metric("memory.used").below(mb(512))
        )
    )
)
```

### 성능 보고서 예시

아래 수치는 가상 데이터입니다. 60초는 게임 안에서 진행한 시간이며 프레임 처리 시간은 실행 환경에서 측정합니다.

| 지표 | 예시 관측값 | 기대 조건 |
| --- | ---: | ---: |
| 엔티티 수 | 10,000 | 10,000 |
| 전투 시스템 오류 | 0건 | 0건 |
| 프레임 시간 p95 | 12.4 ms | 16.67 ms 미만 |
| 메모리 사용량 | 284 MB | 512 MB 미만 |

시스템별 실행 시간 예시는 물리 4.2 ms, 전투 2.8 ms, 렌더링 2.1 ms, 애니메이션 1.4 ms, AI 0.9 ms입니다.

성능 테스트만을 위한 별도의 계측 코드를 작성하지 않고 게임에서 사용하는 관측 시스템을 그대로 활용하는 것입니다.

성능 기준은 하드웨어, 실행 환경, 워밍업 조건을 명시해야 유효한 비교가 가능합니다.

## 10. 선언형 의존성 대체 및 장애 주입

기존 객체지향 테스트 프레임워크는 Mock 객체를 만들어 의존성을 대체하는 경우가 많습니다.

Everlight에서는 실행 컨텍스트에 의존성 대체를 선언하는 방식이 더 자연스럽습니다.

```ts
test("purchase failure",

    context(
        replace(PaymentService,
            returns(error("Unavailable"))
        )
    ),

    execute(
        purchase("item.sword")
    ),

    expect(
        all(
            failed(),
            inventoryUnchanged(),
            currencyUnchanged()
        )
    )
)
```

장애 주입도 함수 합성으로 표현할 수 있습니다.

```ts
fault(
    target(Network),
    delay(ms(500)),
    drop(chance(0.05))
)
```

```ts
fault(
    target(Storage),
    failEvery(10)
)
```

이를 활용하면 네트워크 장애, 저장 실패, 비동기 작업 지연, 이벤트 중복 전달 등의 상황도 테스트할 수 있습니다.

## 11. 공간형 캔버스 에디터와의 결합

테스트 러너를 별도의 고정된 에디터 페이지로 제공할 필요도 없습니다.

[공간형 캔버스](../composable-canvas/README.md)에서 테스트 관련 기능을 독립적인 캔버스 오브젝트로 제공하면 됩니다.

Everlight — Combat Test Workspace

테스트 탐색기, 실행 그래프, 월드 상태, 메트릭을 하나의 캔버스에 배치하는 구성 예시

궁극적으로 제공할 캔버스 오브젝트는 다음과 같습니다.

| 오브젝트                | 역할               |
| ------------------- | ---------------- |
| Test Explorer       | 테스트 탐색 및 실행      |
| Test Composer       | 선언형 테스트 작성       |
| Execution Graph     | 함수 합성 실행 경로      |
| World Inspector     | 테스트 월드 상태 조회     |
| State Diff          | 실행 전후 상태 비교      |
| Event Timeline      | 이벤트 발생 순서        |
| Assertion Inspector | 검증 실패 원인 분석      |
| Metrics Panel       | 성능 및 시스템 지표      |
| Replay Viewport     | 실패 시나리오 재생       |
| Coverage Map        | 함수 및 실행 그래프 커버리지 |
| Dependency Graph    | 시스템 의존성 조회       |

## 12. CLI 지원

에디터와 CLI, AI가 동일한 테스트 실행 인터페이스를 사용해야 합니다.

[Verb-First CLI](../verb-first-cli/README.md) 구조를 적용한다면 다음과 같습니다.

```sh
everlight run test
everlight run test combat
everlight run test --parallel 8

everlight run scenario monster-kill
everlight run simulation --ticks 100000
everlight run property --samples 10000

everlight list tests
everlight inspect test combat
everlight inspect failure latest

everlight replay test combat --seed 12345

everlight export test-report --format json
everlight export coverage --format lcov
```

CI/CD 연동을 위해 JSON, JUnit XML, LCOV 등의 표준 결과 형식도 지원하면 좋겠습니다.

## 13. 엔진이 제공할 핵심 원자 함수

함수의 수를 무작정 늘리기보다는 기존 엔진의 함수들을 재사용하면서 테스트에만 필요한 최소한의 원자 함수를 추가하는 것이 좋습니다.

| 분류     | API 후보                                  |
| ------ | --------------------------------------- |
| 테스트 정의 | `test`, `suite`, `scenario`, `property` |
| 실행 구조  | `given`, `when`, `then`, `execute`      |
| 검증     | `expect`, `assert`, `invariant`         |
| 환경     | `fixture`, `sandbox`, `replace`         |
| 시간     | `advance`, `tick`, `step`               |
| 생성     | `generate`, `samples`, `seed`           |
| 상태     | `snapshot`, `restore`, `diff`           |
| 관측     | `observe`, `trace`, `metric`            |
| 장애     | `fault`, `inject`                       |
| 재현     | `record`, `replay`                      |

반대로 다음 함수들은 테스트 프레임워크가 별도로 구현할 필요가 없습니다.

```ts
equal()
between()
above()
below()

all()
any()
none()
not()

sequence()
parallel()
repeat()

seconds()
minutes()
chance()
```

같은 의미의 범용 합성 함수는 엔진에서 가져와 사용합니다. 위 목록의 이름과 호출 형식은 후보입니다.

## 14. 패키지 구조 제안

```text
packages/
├── core/
├── runtime/
├── world/
├── context/
├── scheduler/
├── observability/
│
├── testing/
│   ├── definition/
│   ├── runner/
│   ├── assertion/
│   ├── fixture/
│   ├── property/
│   ├── simulation/
│   ├── replay/
│   ├── coverage/
│   ├── fault/
│   └── reporter/
│
├── editor/
│   └── objects/
│       ├── test-explorer/
│       ├── test-composer/
│       ├── state-diff/
│       └── test-timeline/
│
└── cli/
```

가상 시간, 월드 격리, 상태 스냅샷, 난수 제어, 메트릭 수집은 `testing` 패키지 내부에 종속시키지 않는 것이 중요합니다. 일반 게임 런타임에서도 활용할 수 있는 기능이기 때문입니다.

## 15. 구현 우선순위

| 단계 | 목표 | 범위 |
| --- | --- | --- |
| 01 | 기초 테스트 실행 모델 | Unit Test, Assertion, 함수 합성 검증, CLI 실행 |
| 02 | 격리된 월드 테스트 | World Fixture, Context Override, Virtual Clock, Seed |
| 03 | 게임 시나리오 검증 | Integration, Scenario, Event Assertion, State Diff |
| 04 | 자동 탐색 및 재현 | Property Testing, Shrinking, Determinism, Replay |
| 05 | 관측성과 대규모 시뮬레이션 | Performance, Metrics, Fault Injection, 병렬 실행 |
| 06 | 에디터 및 AI 통합 | 캔버스 시각화, 실패 재생, 테스트 자동 생성 |

초기에는 Vitest 같은 기존 TypeScript 테스트 러너를 활용하면서 Everlight의 선언형 테스트 실행 모델을 그 위에 구축해도 됩니다. 테스트 러너의 모든 기능을 처음부터 자체 구현할 필요는 없습니다.

## 16. 궁극적으로 지향할 방향

가장 흥미로운 것은 **게임의 명세 자체가 테스트가 될 수 있다는 점**입니다.

```ts
component("Health",
    fields({
        current: number(),
        maximum: number()
    }),

    invariant(
        between(
            field("current"),
            0,
            field("maximum")
        )
    )
)
```

이렇게 컴포넌트에 불변 조건을 선언하면 엔진은 이를 여러 용도로 활용할 수 있습니다.

- 런타임 상태 검증
- 테스트 케이스 자동 생성
- 에디터 입력값 검증
- AI의 게임 로직 생성 제약
- 시뮬레이션 중 비정상 상태 탐지
- 정적으로 분석 가능한 범위의 사전 검증

즉, 개발자가 게임 로직과 테스트 로직을 완전히 분리하여 중복 작성하는 대신, 게임의 규칙을 선언하는 것만으로도 일부 검증 체계가 함께 구축되는 것입니다.

이것은 AI Native 엔진이라는 방향성과도 잘 맞습니다. AI가 코드를 작성하고 테스트를 실행하는 수준을 넘어, 선언된 규칙을 기반으로 테스트를 생성하고 실패 사례를 탐색하며 재현할 수 있기 때문입니다.

**Everlight의 테스트 프레임워크는 단순한 테스트 러너가 아니라, 선언된 세계와 규칙을 검증하고 실험할 수 있는 실행 환경으로 발전시키는 것이 좋겠습니다.**

> 원제안은 저장소 구현을 확인하기 전에 작성됐습니다. [현재 구현과 개발 순서](development.ko.md)에 기존 실행 모델과 겹치는 부분을 별도로 정리했습니다.
