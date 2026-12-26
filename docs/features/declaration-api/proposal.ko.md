# Everlight Engine — 선언형·함수 합성 기반 공개 API 리팩토링 제안서

**Package-oriented, Declaration-first, Composition-driven Architecture**

> 이 문서는 제안 당시의 23개 장을 순서대로 정리한다. 예시의 이름, 타입과 실행 정책에는 검토 중인 내용이 포함된다. 현재 작동하는 코드는 [공개 API 가이드](README.md), 조사한 이름은 [공개 API 분류표](public-api.json), 확인한 수치와 한계는 [측정과 검증](measurements.ko.md)에서 확인한다. 최상위 설계 기준은 저장소의 [설계 헌법](../../../rules/constitution/README.md)이다.

## 1. 제안 배경

Everlight는 사람이 작성한 코드, 에디터에서 연결한 구성과 AI가 수정한 데이터를 같은 규칙으로 해석하는 게임 엔진을 지향한다. 멀티 월드에는 이미 데이터로 작성한 정의가 있다. 다만 호스트가 각 인스턴스의 생성과 활성화 순서를 책임진다.

```ts
const plan = compileWorlds(definition)
const live = plan.create()
const room = live.instantiate('room', 'A')
live.start(room)
live.pause(room)
live.close()
```

여기서 `live.start(room)`을 `world.start(live, room)`으로 바꿔도 실행 순서를 정하는 주체는 그대로다. 작성자는 어느 방이 어떤 규칙을 쓰고 어느 속도로 움직이며 어디로 이벤트를 보내는지 기술할 수 있어야 한다. 엔진은 이 관계를 검증한 뒤 초기화 순서와 실행 계획을 결정한다.

첫 적용 대상은 멀티 월드다. 같은 규약을 엔진 전반에 적용할 수 있는지 확인하기 위해 기존 스키마, 공개 경로, 실행 비용과 사용 중인 게임도 함께 조사한다.

## 2. 리팩토링 목표

| 목표 | 판단 기준 |
| --- | --- |
| Package-oriented | 가져온 이름만으로 도메인의 책임과 기능을 찾을 수 있다. |
| Declaration-first | 실행할 자원을 열기 전에 전체 구성을 검토할 수 있다. |
| Composition-first | 기본 조각과 합성 결과를 같은 자리에 다시 넣을 수 있다. |
| Data-first | 게임의 의미를 구조화된 값으로 전달할 수 있다. |
| Runtime-independent | 호스트, 장치와 실행 세션이 없어도 선언을 만들 수 있다. |
| Serializable | JSON으로 저장하고 복원해도 의미가 보존된다. |
| Analyzable | 타입, 참조, 순서와 접근 충돌을 가능한 한 실행 전에 찾는다. |
| Incremental | 변경한 부분과 그 의존성만 다시 준비할 수 있다. |
| AI-native | AI가 스키마를 찾고 참조를 따라가며 국소 변경과 진단을 처리할 수 있다. |
| Interface-neutral | TypeScript, 파일, CLI, MCP와 에디터가 같은 문서를 해석한다. |

## 3. 목표 사용자 경험

### 3.1. 기본 월드 선언

```ts
import { runtime, world, entity, component, clock } from 'everlight-engine'

const project = runtime.define(
  world.define('room',
    entity.define('player', component.position(0, 0, 0), component.health(100)),
  ),
  world.instance('A', 'room', clock.fixed(60), world.running()),
  world.instance('B', 'room', clock.fixed(30), world.paused()),
)
const session = await runtime.run(project)
```

`room`은 재사용하는 정의다. A와 B는 같은 정의에서 출발하고 시계와 게임 상태를 각각 소유한다. 함수가 받은 조각을 합성하는 동안에는 월드나 플레이어가 생성되지 않는다.

### 3.2. 멀티 월드 및 씬 구성

```ts
const project = runtime.define(
  scene.define('village',
    entity.define('merchant', component.position(10, 0, 5), component.health(100)),
  ),
  scene.define('forest',
    entity.define('wolf', component.position(20, 0, 15), component.health(50)),
  ),
  world.define('overworld',
    scene.place('village', 'town'),
    scene.place('forest', 'north-forest'),
  ),
  world.define('dungeon', entity.define('boss', component.health(10000))),
  world.instance('main', 'overworld', clock.fixed(60), world.running()),
  world.instance('dungeon-01', 'dungeon', clock.fixed(30), world.running()),
)
```

씬 정의를 여러 월드에서 재사용할 수 있다. 배치는 자신을 포함하는 월드 안에서 식별한다. 각 배치의 초기화, 시계 할당과 연결은 컴파일러가 해석한 참조에 따른다.

## 4. 목표 아키텍처

| 단계 | 입력과 결과 |
| --- | --- |
| 저작 인터페이스 | TypeScript DSL, JSON·YAML, 캔버스, CLI, MCP와 AI가 선언을 만든다. |
| 선언과 합성 | 도메인 조각을 묶고 충돌을 확인하며 참조를 구성한다. |
| 공통 선언 IR | 버전이 있는 데이터로 정규화한다. |
| 검증·분석·컴파일 | 구조, 타입, 참조, 의존성과 외부 효과를 검사한다. |
| 실행 계획 | 스케줄, 자원과 실행 조건을 결정한다. |
| 조정 및 실행 | 현재 상태와 목표 상태를 비교하고 일회성 연산과 상태 전이를 처리한다. |
| 런타임 코어 | 월드, ECS, 스케줄러, 렌더러, 물리, 네트워크, 에셋, 컨텍스트와 메트릭이 실제 상태를 소유한다. |

TypeScript 함수는 공통 선언을 만드는 저작 언어다. 다른 인터페이스도 동일한 스키마로 같은 결과를 만들어 실행 계획을 얻을 수 있어야 한다.

## 5. 공개 API 설계 원칙

### 5.1. 패키지 중심

패키지는 도메인의 타입, 생성 함수와 연산을 제공한다. 선택한 월드나 전역 실행 상태를 모듈에 보관하지 않는다. 패키지 이름에서 드러나는 뜻은 함수 이름에서 생략한다. 예를 들어 `world.define`, `entity.define`, `runtime.compile`, `snapshot.capture`를 쓴다.

### 5.2. 선언 우선

`entity.define('player', component.health(100))`는 최초 생성 시의 구성을 기술한다. 선언만으로 라이브 월드의 값이 바뀌지 않는다.

### 5.3. 합성 우선

```ts
const character = compose(
  component.health(100), component.movementSpeed(5), component.position(0, 0, 0),
)
const player = entity.define('player', character, tag.add('player'))
const enemy = entity.define('enemy', character, override(component.health(200)), tag.add('enemy'))
```

도메인에 필요한 의미를 기존 연산으로 표현하는 방법부터 찾는다. 반복해 쓰는 조합에 편의 이름을 붙여도 그 구성을 펼쳐 일부를 교체하고 다시 합성할 수 있어야 한다.

### 5.4. 데이터 우선

예컨대 위치는 `{ "kind": "component", "type": "position", "value": { "x": 10, "y": 20, "z": 30 } }`처럼 표현할 수 있다. 이런 값은 실행 전에 저장, 복원, 분석, 검증, 비교, 패치, 시각화와 자동 편집에 쓸 수 있다. 실제 인코딩은 기존 컴포넌트와 배치 값의 스키마를 먼저 검토한다.

### 5.5. 런타임 독립성

브라우저, Node.js, CLI와 테스트 환경에서 같은 입력은 같은 의미를 가져야 한다. 선언을 만들 때 현재 시간, GPU, 파일이나 호스트의 전역 객체를 암묵적으로 읽지 않는다.

### 5.6. 명시적 실행 경계

`runtime.define`은 문서를 만들고 `runtime.compile`은 실행 계획을 준비한다. `runtime.run`이 세션을 소유한다. 파일 읽기, 네트워크 연결과 GPU 자원 할당은 각각 명시적인 호스트 경계에서 수행한다. 컴파일 이후의 구현에서는 클래스, 루프와 특수화된 메모리 배치를 사용할 수 있다.

## 6. 선언의 유형 분류

| 유형 | 의미 | 예 |
| --- | --- | --- |
| Definition | 재사용할 구조 | 월드, 엔티티, 컴포넌트 |
| Instance | 정의를 실체화할 자리 | 월드 인스턴스, 씬 배치 |
| Desired State | 유지할 목표 | 실행 상태, 클록 |
| Relation | 선언 사이의 관계 | 참조, 연결, 의존성 |
| Behavior | 조건이 충족될 때의 동작 | 전투, AI, 퀘스트 |
| Operation | 한 번 수행할 요청 | 공격, 저장, 10틱 진행 |
| Query | 읽기 전용 요청 | 엔티티, 메트릭 |
| Resource | 외부 자원 요구 | 텍스처, 메시, 전송 수단 |
| Policy | 관리·실행 기준 | 스케줄링, 재시도, 권한 |

### 6.1. 지속적 상태

`world.instance('A', 'room', clock.fixed(60), world.running())`은 조정기가 관리할 목표를 정한다. 목표가 같으면 반복 적용으로 틱이나 효과가 추가되지 않는다.

### 6.2. 일회성 연산

`world.step(world.ref('A'), 10)`은 명시적으로 실행할 때마다 10틱을 요청한다. 목표 문서를 다시 읽거나 복원할 때 지난 요청을 재실행하지 않는다.

### 6.3. 동작 규칙

```ts
const behavior = when(
  event.received('damage'),
  sequence(
    attribute.subtract('health', event.value('amount')),
    when(attribute.atMost('health', 0), event.emit('death')),
  ),
)
```

규칙은 스케줄러가 조건에 따라 평가한다. 조회는 상태와 진단을 읽는다. 조정기, 일회성 실행기, 스케줄러와 조회기는 같은 선언 체계를 사용하고 서로 다른 실행 계약을 갖는다.

## 7. Canonical Declaration IR 설계

### 7.1. 기본 구조

공통 문서에는 종류와 스키마 버전이 있다. 이름이 있는 조각은 안정적인 ID를 갖는다. TypeScript 타입은 `kind`, 필요한 경우 `op`까지 판별하는 합집합으로 구성한다. 재사용하는 하위 문법은 상위 문서의 버전을 따를 수 있다. 정의, 인스턴스, 씬, 엔티티, 컴포넌트, 시스템, 동작, 관계와 연산은 각각 유효한 위치와 입력이 다르다.

### 7.2. TypeScript와 JSON의 동등성

3.1절의 방과 A를 파일로 작성한 예다.

```json
{
  "kind": "runtime",
  "version": 1,
  "definitions": [
    {
      "kind": "world",
      "id": "room",
      "entities": [
        {
          "kind": "entity",
          "id": "player",
          "components": { "position": { "x": 0, "y": 0, "z": 0 }, "health": 100 }
        }
      ]
    }
  ],
  "instances": [
    {
      "kind": "world.instance",
      "id": "A",
      "definition": "room",
      "clock": { "mode": "fixed", "hz": 60 },
      "state": "running"
    }
  ]
}
```

개발자는 `Array.from`이나 반복문으로 서로 다른 시드를 가진 마을 100개를 생성할 수 있다. 각 인스턴스에 ID, 정의, 시간원과 시드를 담아 최종 선언을 직렬화한다. 반복문을 실행할 TypeScript 환경은 복원에 필요하지 않다.

### 7.3. 왕복 변환

정규화 결과와 실행 의미를 보존한다. 주석, 변수명, 함수 추출 구조, 편집기 레이아웃과 서식이 필요하면 소스 매핑 및 별도의 저작 메타데이터에 남긴다.

### 7.4. IR 요구사항

명시적인 종류와 버전, 마이그레이션, 안정적인 ID, 결정론적 정규화, 불변 데이터, 확장 등록, 선언 경로가 있는 진단, JSON 호환성, 콘텐츠 지문, 참조 그래프와 생성 경로 추적을 설계에 포함한다. 지문이 같을 때 실제 동등성도 별도로 확인한다.

## 8. 패키지 아키텍처

### 8.1. 논리적 경계

| 영역 | 책임 |
| --- | --- |
| `declaration` | 스키마, 정규화, 검증, 참조, 직렬화 |
| `composition` | 구조, 조건, 논리, 수학, 실행과 시간의 합성 |
| `compiler` | 의존성, 분석, 최적화, 실행 계획 |
| `runtime` | 실행기, 조정기, 스케줄러, 생명주기 |
| 도메인 | 해당 영역의 타입, 저작 조각, 합성 규칙과 분석 |
| `editor`, `cli`, `mcp` | 입력과 표시, 권한, 진단 위치, 실행 계약 연결 |

초기에는 하나의 엔진 배포본 안에 모듈 경계를 둔다. 의존성과 배포 주기가 실제로 달라질 때 패키지를 분리한다.

### 8.2. 책임별 공개 API 후보

아래 함수는 이름을 선택할 때의 예시다. 실제 도입 전에는 기존 조합으로 표현할 수 있는지 확인한다.

| 도메인 | 역할을 드러내는 이름 |
| --- | --- |
| `runtime` | define, compile, run, apply, execute, query |
| `world` | define, instance, ref, derive, running, paused |
| `scene` | define, place, ref, unload |
| `entity` | define, ref, spawn, destroy |
| `component` | define, value, ref, attach, detach |
| `system` | define, before, after, phase |
| `event` | define, emit, received, route, value |
| `context` | define, ref, override, scope |
| `clock` | fixed, variable, manual, scale |
| `snapshot` | capture, restore, fork, diff |
| `query` | select, where, orderBy, limit |
| `resource`, `asset` | define, ref, group, preload |
| `view` | define, camera, target, viewport |
| `render` | pipeline, pass, material, mesh |
| `physics` | body, collider, gravity, constraint |
| `animation` | clip, blend, transition, state |
| `audio` | source, listener, mixer, play |
| `input` | action, binding, axis |
| `ui` | layout, panel, text, button, bind |
| `ability` | define, grant, activate, revoke |
| `attribute` | define, value, add, subtract, clamp |
| `tag` | define, add, remove, has |
| `network` | transport, protocol, endpoint, send |
| `localization` | define, text, locale, fallback |
| `metrics` | counter, gauge, histogram, observe |
| `testing` | define, given, simulate, expect |

### 8.3. 두 가지 가져오기 방식

```ts
import { world, entity, component, runtime } from 'everlight-engine'
```

```ts
import * as world from 'everlight-engine/world'
import * as entity from 'everlight-engine/entity'
import * as component from 'everlight-engine/component'
import * as runtime from 'everlight-engine/runtime'
```

같은 도메인 함수를 제공하고 타입과 실행 의미가 일치해야 한다. 배포 검증에는 소스 트리 밖에서 두 방식으로 사용하는 사례를 넣는다.

## 9. 함수 명명 규약

| 이름 | 약속 |
| --- | --- |
| `define`, `instance`, `ref` | 재사용할 구조, 실체화 요청, 식별자 참조를 생성한다. |
| `derive`, `compose`, `override`, `place` | 파생, 합성, 명시적 대체, 배치를 기술한다. |
| `normalize`, `validate`, `compile` | 표현을 통일하고 허용 여부를 검사하며 계획을 만든다. |
| `run`, `apply`, `execute`, `query` | 세션 시작, 목표 조정, 일회성 실행, 상태 읽기를 담당한다. |

`world.pause`와 `world.dispose` 같은 저작 함수도 연산 데이터를 반환한다. `runtime.execute(session, world.dispose(world.ref('A')))`에서 명시적으로 실행한다. 같은 함수가 인자 모양에 따라 선언 생성과 즉시 실행을 오가면 호출부에서 효과를 파악하기 어렵다.

## 10. 함수 합성 시스템

### 10.1. 구조 합성

```ts
const movable = compose(
  component.position(0, 0, 0), component.velocity(0, 0, 0), component.movementSpeed(5),
)
const damageable = compose(component.health(100), component.defense(10))
const character = compose(movable, damageable)
const player = entity.define('player', character, tag.add('player'))
```

### 10.2. 정의 파생

```ts
const normalEnemy = entity.define('enemy', character)
const eliteEnemy = entity.derive(
  'elite-enemy', normalEnemy,
  override(component.health(500), component.defense(50)),
)
```

원본의 체력과 방어력은 보존한다. `character`에 체력이 들어 있으므로 같은 값을 다시 선언하지 않는다.

### 10.3. 동작 합성

```ts
const attack = sequence(
  animation.play('attack'),
  delay(seconds(0.2)),
  parallel(
    attribute.subtract('target.health', 10),
    audio.play('hit'),
    event.emit('damage-applied'),
  ),
)
```

### 10.4. 조건 합성

```ts
const canAttack = and(
  attribute.above('health', 0),
  not(tag.has('stunned')),
  not(tag.has('silenced')),
  attribute.atLeast('mana', 10),
)
const attackBehavior = when(canAttack, attack)
```

### 10.5. 충돌 정책

서로 다른 컴포넌트를 합성한다. 단일 컴포넌트 중복, 같은 범위의 중복 ID와 타입 불일치는 거부한다. 기존 값을 의도적으로 대체할 때 `override`를 붙인다. 컬렉션에는 해당 스키마의 병합 규칙을 적용한다. 순환 관계는 종류별로 판단한다. 예를 들어 한 경계 뒤에 전달하는 양방향 이벤트와 초기값을 계산하려고 서로를 즉시 읽는 순환은 실행 조건이 다르다.

## 11. 참조 및 관계 중심 설계

`entity.ref('player')`는 `{ "kind": "ref", "target": "entity", "id": "player" }`처럼 해석할 수 있다. 능력의 시전자와 대상을 공개된 ID로 묶을 수 있다. 이 참조의 수명은 실행 중 생성하고 폐기하는 엔티티 핸들의 수명과 분리한다.

컴파일러는 참조가 나타난 경로와 가리키는 대상을 기록한다. 의존성 분석, 에디터의 연결선, 삭제 영향 확인, 부분 컴파일, 병렬 후보 판단, 오류 추적과 AI의 프로젝트 탐색에서 이 정보를 재사용한다. 동일한 ID를 재사용한 라이브 객체는 세대도 확인한다.

## 12. 멀티 월드 리팩토링 상세 설계

### 12.1. 기존 API와 목표 API

| 기존 호출 | 목표 표현 |
| --- | --- |
| `compileWorlds(project)`, `plan.create()` | `runtime.compile(project)`, `runtime.run(plan)` |
| `live.instantiate(...)` | `world.instance(...)` |
| `live.start(handle)`, `live.pause(handle)` | 목표 상태 `world.running()`, `world.paused()` 또는 한 번 수행할 연산 |
| `live.step(handle, 10)` | `world.step(ref, 10)` |
| `live.connect(...)`, `live.place(...)` | `event.route(...)`, `scene.place(...)` |
| `live.snapshot(handle)`, `live.restore(...)` | `snapshot.capture(ref)`, `snapshot.restore(...)` |
| `live.inspect(handle)` | `world.inspect(ref)` 조회 선언 |

### 12.2. 정의와 인스턴스 분리

전투 월드에는 플레이어의 체력, 미리보기에는 장비의 회전, 메뉴에는 선택 값을 둔다. `battle`의 `game` 인스턴스는 60Hz, `preview`의 `equipment-preview`는 30Hz, `menu`의 `equipment-menu`는 60Hz로 구성한다. 각 정의는 다른 게임에서 재사용할 수 있다.

### 12.3. 월드 간 연결

```ts
const equipmentRoute = event.route(
  'equipment-request',
  event.from(world.ref('equipment-menu'), 'equip-request'),
  event.to(world.ref('game'), 'equip'),
)
```

컴파일러는 양끝의 인스턴스와 이벤트 입출력 계약을 검증한다. 런타임은 모든 인스턴스를 준비하고 연결을 구체화한 다음 0시점 이벤트를 처리한다.

### 12.4. 실행 중 목표 상태 변경

```ts
const game = world.ref('game')
await runtime.apply(session, world.configure(game, world.paused()))
await runtime.apply(session, world.configure(game, world.running()))
```

### 12.5. 일회성 연산 합성

```ts
await runtime.execute(session, sequence(
  world.pause(game),
  world.step(game, 10),
  snapshot.capture(game, 'checkpoint'),
))
```

순서가 의미를 갖는 연산 프로그램이다. 실행할 때만 틱이 증가하고 체크포인트가 기록된다.

### 12.6. 월드 복제와 실험

```ts
const experiment = sequence(
  snapshot.capture(world.ref('original'), 'baseline'),
  parallel(...Array.from({ length: 100 }, (_, i) =>
    snapshot.restore(
      snapshot.ref('baseline'),
      world.instance('village-' + i, 'village', random.seed(i)),
    ),
  )),
)
await runtime.execute(session, experiment)
```

같은 난수 진행 상태를 보존하는 대조군과 새로운 시드로 분기하는 실험군을 구분한다. `parallel`은 논리적으로 독립된 분기를 뜻한다. 실제 워커 실행은 의존성, 자원 충돌과 실행 정책을 함께 검토한다.

## 13. Progressive JSON 및 실시간 선언 변경

### 13.1. 부분 변경

사람이 작성하는 인스턴스 배열은 정규화할 때 ID 사전으로 바꿀 수 있다. 새 월드를 추가한 뒤에도 `/instances/B/state`는 계속 B를 가리킨다.

### 13.2. 반영 순서

1. 패치를 현재 리비전의 복사본에 적용한다.
2. 후보의 스키마, 타입과 참조를 검증한다.
3. 변경 의존성을 찾아 영향을 받는 계획만 다시 준비한다.
4. 현재 상태와 목표를 비교하고 적용할 변경을 계산한다.
5. 안전한 경계에서 확정하고 결과, 진단 및 관측값을 반환한다.

### 13.3. 종류별 정책 후보

| 변경 | 적용 원칙 |
| --- | --- |
| 실행 상태, 클록 | 조정 경계에서 적용하고 경과 시각을 유지한다. |
| 컴포넌트 초기값 | 새 인스턴스에 적용하거나 명시적인 이동 절차를 요청한다. |
| UI 레이아웃, 재질 파라미터 | 해당 부분이나 GPU 파라미터를 갱신한다. |
| 시스템 실행 순서, 이벤트 라우트 | 관련 스케줄이나 연결 그래프를 다시 계산한다. |
| 컴포넌트 스키마, 물리 구조 | 상태 마이그레이션이나 안전한 자원 재구성을 준비한다. |
| 월드 정의 삭제 | 남아 있는 참조와 활성 인스턴스를 검사한다. |

보존이나 재생성의 의미가 결정되지 않은 변경은 거부한다.

### 13.4. 동시 편집

```json
{
  "baseRevision": 42,
  "patch": [{ "op": "replace", "path": "/instances/B/state", "value": "running" }]
}
```

사용자, AI와 CLI가 같은 문서를 바꿀 수 있다. 리비전 차이가 있으면 먼저 충돌을 알린다. 안전한 병합 조건이 확정되기 전에는 새 값으로 덮어쓰지 않는다.

## 14. Reconciliation 시스템

B의 문서는 실행 중을 요구하고 실제 B가 일시정지 상태라면 재개 전이를 준비한다. 현재 세대와 변경 가능 여부를 확인한 뒤 경계에서 한 번 적용한다. 조정이 필요 없는 인스턴스의 시간과 상태를 보존한다.

### 14.1. 상태의 소유자

| 대상 | 소유자 |
| --- | --- |
| 목표 상태 | 선언 문서 |
| 실제 상태 | 런타임 시뮬레이션 |
| 관측 상태 | 조회 및 관측 시스템 |
| 실행 계획 | 컴파일러 |
| 조정 계획 | 조정기 |

### 14.2. 필드 관리 정책

| 정책 | 의미 |
| --- | --- |
| Initial | 최초 생성 시 적용한다. |
| Managed | 정해진 조정 경계에서 목표와 실행값을 맞춘다. |
| Runtime-owned | 게임이 진행되면서 값이 달라진다. |
| Immutable | 생성 이후 변경을 허용하지 않는다. |
| Migratable | 지정된 마이그레이션을 거쳐 변경한다. |

초기 체력이 100인 플레이어가 피해를 입어 80이 됐다면 시계 배율을 변경한 뒤에도 체력은 80이어야 한다. 같은 원칙을 물리 위치, 전투 결과, 진행 중인 타이머와 난수 스트림에 적용한다.

## 15. CLI, MCP, Editor 통합

### 15.1. 공통 계약

검증(`validate`), 컴파일(`compile`), 목표 반영(`apply`), 연산 실행(`execute`), 조회(`query`), 차이(`diff`), 설명(`explain`), 관측(`observe`)의 의미를 공유한다. 각 도구는 입력 장치와 전송 수단, 권한과 표시 방식의 차이를 맡는다.

### 15.2. CLI 후보

```sh
everlight validate project --file game.json
everlight compile project --file game.json
everlight run project --file game.json
everlight apply declaration --file patch.json
everlight execute operation --file operation.json
everlight query world --id A --json
everlight explain declaration --id player
```

동사를 먼저 적는다. 예를 들어 `everlight pause world A` 같은 편의 명령은 `world.pause` 연산과 같은 데이터로 변환하고 기존 실행 경계에 보낸다. 긴 수명의 세션을 다룰 때는 해당 세션을 명시한다.

### 15.3. MCP 후보

`everlight.get_schema`로 지원 문법을 탐색한다. `everlight.validate`, `everlight.compile`, `everlight.apply`, `everlight.execute`, `everlight.query`, `everlight.diff`, `everlight.explain`과 `everlight.observe`가 공통 문서를 다룬다. 도메인별 새 기능을 추가할 때 스키마와 레지스트리에서 발견되도록 한다. 사용 빈도가 높거나 오류가 잦은 복잡한 기능에는 편의 도구를 검토한다.

### 15.4. 캔버스 에디터

월드 정의, 인스턴스와 인스펙터를 독립적인 캔버스 객체로 둔다. 사용자와 AI가 같은 연결을 편집하면 선언 문서와 리비전으로 동기화한다. 패널 위치, 확대 비율, 탭, 선택과 임시 초안은 작업 공간이 보관한다. 편집기 레이아웃만 옮겼을 때 게임의 해시와 리비전이 바뀌지 않아야 한다.

## 16. 자동 병렬 처리 및 실행 분석

```ts
const movement = system.define('movement',
  access.read('velocity'), access.write('position'), movementBehavior,
)
const questTracking = system.define('quest-tracking',
  access.read('quest-state'), access.write('quest-progress'), questBehavior,
)
const update = parallel(
  system.ref('movement'), system.ref('animation'), system.ref('quest-tracking'),
)
```

| 같은 범위에 대한 접근 | 기본 정책 |
| --- | --- |
| 읽기와 읽기 | 동시에 평가할 수 있다. |
| 읽기와 쓰기 | 순서를 두거나 읽을 시점의 스냅샷을 지정한다. |
| 쓰기와 쓰기 | 직렬화하거나 명시적인 병합 규칙을 적용한다. |
| 독립적인 월드 | 이벤트 연결과 공유 자원도 확인한 뒤 후보로 삼는다. |
| 외부 효과 | 효과별 실행 정책을 따른다. |
| 알려지지 않은 접근 | 안전한 독립성을 확인할 때까지 보수적으로 실행한다. |

논리적인 동시성과 CPU 코어에서 실제로 수행하는 병렬 계산을 구분한다. 워커 전송, 동기화와 메모리 비용까지 측정한 뒤 실행 정책을 정한다.

## 17. 외부 코드와 플러그인 확장

```ts
const combat = extension.define('custom-combat',
  extension.operation({
    id: 'calculate-damage',
    version: 1,
    input: damageInputSchema,
    output: damageOutputSchema,
    effects: ['pure'],
  }),
)
const damage = operation.call('custom-combat.calculate-damage', {
  attack: attribute.ref('attack'),
  defense: attribute.ref('defense'),
})
```

호스트 레지스트리가 실제 구현을 가진다. 게임 문서에는 선택한 기능을 식별하는 이름과 버전, 옵션, 인자를 둔다. 입력과 출력 타입, 지원 환경, 접근 범위, 부수 효과, 스냅샷 호환성, 결정론, 병렬 안전성과 권한을 확인한다. 근거가 없는 순수성이나 안전성을 가정하지 않는다. 표준 구현과 사용자 확장은 가능한 한 같은 검증·합성 계약을 따른다.

## 18. 테스트 프레임워크 통합

```ts
const testCase = testing.define(
  'player receives damage',
  testing.given(world.instance('test-world', 'battle', clock.manual(), random.seed(42))),
  testing.when(sequence(
    event.post('damage', { amount: 20 }),
    world.step(world.ref('test-world'), 1),
  )),
  testing.expect(equal(attribute.ref('player.health'), 80)),
)
```

조건, 입력 연산과 기대값을 데이터로 저장해 SDK, CLI, 에디터와 AI가 같은 사례를 실행할 수 있게 한다. 각 사례에는 독립된 세션과 소유 자원 회수 절차가 필요하다.

| 검증 | 비교할 대상 |
| --- | --- |
| 선언 단위, 스키마 | 반환 데이터, 필수 값, 허용하는 타입과 잘못된 경로 |
| 합성, 왕복 변환 | 충돌과 재정의, 저장 전후의 의미 |
| 컴파일, 결정론 | 참조와 의존성, 동일한 입력·시드의 반복 결과 |
| 실행, 조정, 패치 | 실제 상태, 변경 범위와 실패 시 원본 보존 |
| 통합, 인터페이스 동등성 | 월드 간 이벤트, 시스템, 서로 다른 도구의 결과와 진단 |
| 성능, 수명 | 컴파일·실행 비용, 종료 및 실패 후 소유 자원 |

이전 런타임과 새 경계에 같은 입력을 제공하는 차등 테스트를 둔다. 결과의 합계뿐 아니라 개별 월드의 값, 시간, 입력 큐와 저장 상태까지 대조한다.

## 19. 단계별 리팩토링 계획

현재 멀티 월드 런타임을 재사용한다. 호환 경로를 제거하기 전에 호출자, 게임 예제와 배포본을 전환하고 비교한다.

| 단계 | 결과와 완료 조건 |
| --- | --- |
| 0. 설계 규약 | 공개 API를 전수 조사한다. 순수 생성, 객체 기반 저작, 즉시 실행, 조회, 내부 클래스, 중복과 직렬화 불가 경계를 분류하고 목표 책임을 기록한다. |
| 1. 공통 모델 | 기존 스키마를 재사용한다. 대표 선언을 JSON으로 왕복하고 같은 실행 의미를 확인한다. |
| 2. 도메인 DSL | runtime, world, entity, component, scene, clock, event부터 런타임 없이 합성한다. |
| 3. 데모 | Battle의 장비·미리보기 연결, Portals의 월드·클록·이동 관계, Village Lab의 복제 실험을 옮긴다. 결과를 유지하면서 호스트의 초기화 호출 수를 측정한다. |
| 4. 점진적 변경 | 상태와 클록부터 패치, 리비전, 영향 분석, 계획 재사용과 원자적 조정을 검증한다. |
| 5. 인터페이스 | CLI, MCP와 에디터가 공통 모델과 실행 계약을 사용한다. |
| 6. 엔진 전체 | ECS, 렌더링, 물리, 애니메이션, 어빌리티, 네트워크, 로컬라이징과 관측성의 상태·효과별로 전환한다. |
| 7. 호환성과 최적화 | 사용처 전환을 확인한 뒤 중복 경로를 제거한다. 실행 계획에는 TypedArray, ECS 저장소와 GPU 버퍼 등 적합한 자료구조를 쓴다. |

## 20. 완료 기준 및 품질 지표

다음은 검증할 목표다. 측정 대상과 분모는 [실측 기록](measurements.ko.md)에 따로 밝힌다.

| 항목 | 목표 |
| --- | --- |
| 핵심 선언 직렬화 및 왕복 의미 보존 | 각각 100% |
| 선언 생성 중 실행 상태 변경 | 0건 |
| DSL과 JSON의 실행 결과 불일치 | 0건 |
| 기존 멀티 월드 데모 회귀 | 0건 |
| 유효하지 않은 선언의 부분 커밋 | 0건 |
| 실행 전 참조 오류 검출 | 지원되는 정적 참조 전체 |
| 변경 영향 범위 | 변경한 노드와 재사용한 계획을 측정하고 불필요한 재구성을 줄인다. |
| 호스트 관리 코드 | 같은 동작에 필요한 직접 관리 호출을 줄인다. |
| 컴파일 및 실행 비용 | 같은 입력과 실행 조건에서 기준값을 측정한 뒤 허용 범위를 판단한다. |

## 21. 예상 위험과 대응

| 위험 | 대응 |
| --- | --- |
| 계층이 복잡해지거나 패키지가 지나치게 늘어남 | 기존 스키마와 작은 합성 연산을 재사용하고 모듈과 배포 경계를 구분한다. |
| 엔진 동작을 중복 구현함 | 기존 런타임을 호출하는 어댑터부터 만들고 같은 입력으로 결과를 비교한다. |
| 타입 추론이 약해지거나 도구마다 의미가 달라짐 | 도메인별 판별 합집합, 공통 IR과 왕복 테스트를 사용한다. |
| 조정기가 게임의 결과를 덮어씀 | 초기값, 관리 필드와 시뮬레이션이 소유하는 값을 분리한다. |
| 점진적 편집 도중 일부만 적용됨 | 리비전과 후보 전체를 확인하고 안전한 경계에서 확정한다. |
| 병렬 실행에서 결과가 달라짐 | 접근 범위, 의존 순서와 병합 규칙을 확인한다. |
| 확장 효과를 알 수 없음 | 등록된 구현의 입력, 출력, 효과, 권한, 결정론과 지원 환경을 확인한다. |
| 선언 처리 비용이 반복적으로 발생함 | 준비한 계획을 재사용하고 실행 자료구조를 측정해 개선한다. |
| AI가 잘못된 선언을 전달함 | 스키마, 진단 경로, 권한과 실행 한도를 같은 경계에서 검증한다. |

## 22. 최종적으로 지향하는 사용자 코드

아래 예시는 도메인을 가로지르는 조합을 검토하기 위한 목표 문법이다. 현재 배포본에서 실행하는 전투와 라우트 예제는 [합성과 이벤트](README.md#합성과-이벤트)에 있다.

```ts
import {
  runtime, world, scene, entity, component, system, event, clock,
  ability, attribute, tag, compose, sequence, parallel, when, and, not,
} from 'everlight-engine'

const character = compose(
  component.position(0, 0, 0), component.health(100), component.mana(50),
)
const attack = ability.define('attack',
  when(
    and(
      attribute.above('health', 0),
      attribute.atLeast('mana', 10),
      not(tag.has('stunned')),
    ),
    sequence(
      attribute.subtract('mana', 10),
      parallel(
        event.emit('attack-animation'),
        event.emit('attack-sound'),
        event.emit('damage', { amount: 20 }),
      ),
    ),
  ),
)
const player = entity.define('player', character, ability.grant(attack))
const village = scene.define('village', player)
const overworld = world.define('overworld',
  scene.place('village', 'town'),
  system.define('combat', event.received('attack'), ability.activate('attack')),
)
const project = runtime.define(
  village, overworld,
  world.instance('main', 'overworld', clock.fixed(60), world.running()),
  world.instance('simulation', 'overworld', clock.manual(), world.paused()),
)
await runtime.run(project)
```

이 문법을 구체화하려면 태그의 초기 상태, 이벤트 입력·출력의 타입, 능력이 실행될 엔티티, 월드 시스템과 배치된 씬의 관계가 명확해야 한다. 실행 중의 실제 핸들을 저작 문서에 저장하지 않는다.

## 23. 결론

사람과 AI가 구조, 관계, 상태와 동작을 선언하면 엔진은 선언의 의미를 검증하고 실행 계획을 구성한다. TypeScript는 선언을 작성하고 JSON은 전달한다. 에디터는 같은 선언을 보여 주고 고치며 CLI와 MCP도 같은 변경을 적용한다. 실행 경계는 인터페이스가 바뀌어도 유지된다.

제안 시점에는 멀티 월드 구현과 Everlight 설계 방향을 바탕으로 목표를 제시했다. 세부 스키마, 패키지, 조정기와 함수 시그니처는 설계 후보였다. 이후 확인한 구현 범위와 남은 전환은 [현재 적용 범위](README.md#현재-적용-범위와-남은-전환)에 기록한다.
