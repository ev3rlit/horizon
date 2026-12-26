# Everlight 선언형 공개 API

[리팩토링 제안서](proposal.ko.md) · [공개 API 분류표](public-api.json) · [측정과 검증](measurements.ko.md) · [멀티 월드 실행 예제](../../../examples/multi-world-runtime/headless.mjs)

멀티 월드 프로젝트는 **재사용할 정의**, **인스턴스별 목표 상태**, **이벤트 연결**을 담은 버전 1 문서다. TypeScript로 만든 문서와 파일에서 읽은 문서는 같은 스키마, 링커, 스케줄러를 통과한다. 별도로 전달한 연산은 한 번 실행하고, 조회는 현재 상태를 읽는다.

## 두 개의 방을 실행하기

Node.js 24에서 저장소 루트의 `npm run build:core`를 먼저 실행한다. 아래 코드는 설치한 엔진에서도 실행할 수 있다.

```js
import { runtime, world, entity, component, clock, snapshot, sequence } from 'everlight-engine'

const project = runtime.define(
  world.define('room',
    entity.define('player', component.position(0, 0, 0), component.health(100)),
  ),
  world.instance('A', 'room', clock.fixed(60), world.running()),
  world.instance('B', 'room', clock.fixed(30), world.paused()),
)
const plan = runtime.compile(runtime.parse(runtime.serialize(project)))
const b = world.ref('B')
const session = runtime.run(plan)
try {
  runtime.execute(session, runtime.advance(1))
  runtime.execute(session, sequence(world.step(b, 10), snapshot.capture(b, 'turn')))
  const { revision } = runtime.apply(session, world.configure(b, world.running()))
  console.log(revision, runtime.query(session, world.inspect(b)).steps)
} finally {
  runtime.close(session)
}
```

결과는 `1 10`이다. 첫 1초 동안 A는 60틱 진행하고 B는 멈춰 있다. B에 보낸 10틱과 저장 요청은 한 번만 처리한다. 실행 상태를 바꾸어도 지나간 시간이나 과거 요청이 B에 다시 적용되지 않는다.

`runtime.run(project)`도 가능하다. 현재 세션 생성과 상태 변경은 동기식이다. 세션이 자체 타이머를 만들지 않으므로 호스트가 경과 시간을 전달한다. `runtime.advance(seconds)`의 기본 시간원은 `virtual`이다. `clock.fixed(60, 'realtime')`에는 `runtime.advance(seconds, 'realtime')`을 사용하고, `clock.manual()`에는 `world.step`을 사용한다. 가상·실시간 월드에서는 일시정지된 동안에만 수동 진행을 허용한다. `clock.scale`은 시간원과 주기를 그대로 두고 배율을 덮어쓴다.

## 패키지와 소유권

`import { world } from 'everlight-engine'`과 `import * as world from 'everlight-engine/world'`의 `define`은 같은 함수다. 아래 도메인도 루트와 개별 경로를 제공한다. 기존 `/composition`과 `/core` 호출자는 계속 기존 계약을 쓸 수 있다.

| 경계 | 사용법과 소유권 |
| --- | --- |
| `runtime` | `define`으로 프로젝트를 합성한다. `from`은 기존 `WorldProject`와 인스턴스들을 묶는다. 기존 연결 양끝에는 각각 하나의 인스턴스가 필요하다. 후보가 여러 개면 `event.route`로 명시한다. |
| `world`, `scene` | `define`으로 재사용할 구조를 만든다. `scene.place('village', 'town')`은 하나의 월드 안에서 배치 ID를 갖는다. `world.instance('A', 'room')`은 런타임 범위의 ID를 갖는다. `world.derive`는 클록·실행 정책을 파생한다. |
| `entity`, `component`, `tag` | 숫자, 파생값, 구조체와 엔티티별 값을 합성한다. `component.position`은 공용 xyz 타입과 배치별 값을 묶는다. `entity.derive`는 원본을 보존한다. `tag.define('stunned')`은 초깃값이 거짓인 0·1 컴포넌트를 만든다. |
| `system`, `event`, `ability`, `attribute` | 기존 Game의 규칙·조건·효과로 변환한다. `ability.grant`는 이름이 있는 이벤트 규칙을 부여한다. `ability.activate`는 해당 이벤트를 보낼 연산을 만든다. 태스크와 네이티브 구현을 쓰는 기존 `/gameplay`도 유지한다. |
| `clock`, `random` | 인스턴스의 시간원·모드·주기·배율과 초기 시드를 지정한다. 명시하지 않은 클록 필드는 정의에서 상속하며 상태와 시드의 기본값은 `running`과 0이다. |
| `snapshot`, `query` | `capture`, `restore`, `forget`은 연산이다. `read`, `world.inspect`, `world.graph`, `world.profile`, `world.trace`, `world.metrics`, `query.declaration`, `query.observe`, `query.stats`는 조회다. |
| `field`, `units` | `field.space`로 좌표계와 길이 단위를 정하고 `field.point`로 그 공간의 점을 만든다. 기존 이벤트 필드는 `event.field`와 `field(...)`로 선언할 수 있다. |
| `testing` | `given`, `when`, `expect`로 최종 수치를 검증한다. 기존 계산, 녹화 기반 월드 테스트와 같은 스위트 및 보고서 형식을 쓴다. |
| 호스트 어댑터 | `runtime.host(session)`은 뷰·구독·녹화에, `runtime.core(plan)`은 기존 워커에, `runtime.manage(session)`은 세대 기반 관리 명령에 사용한다. 종료는 소유 세션에서 한 번 관리한다. |

기존 루트의 `world(...)`, `entity(...)` 등은 기존 호출 형식도 받는다. `world.define`은 게임 월드, `scene.define`은 게임 씬을 만든다. 패키지 자체에는 실행 중인 월드나 현재 선택을 두지 않는다. 달력과 저작 도구 등은 필요할 때 `everlight-engine/time`, `everlight-engine/authoring` 같은 전용 경로에서 가져온다. 노드 워커, 브라우저 워커와 저장소 어댑터도 실행 환경에 맞는 하위 경로를 사용한다.

기존 `metrics.metricProcessor('Combat').declare(…)`의 결과를 `world.define`에 함께 넣으면 `runtime.query(session, world.metrics(world.ref('A'), 'Combat'))`으로 소유자, 현재 시각, 다음 갱신 시각과 뷰별 집계값을 읽는다. 수집기 이름을 생략하면 `Metrics`를 사용한다. 조회 결과에 구독 함수나 실제 월드 핸들을 담지 않는다. 복원된 월드에서 수집한 값은 원본과 독립적으로 바뀐다.

## 합성과 이벤트

```js
import {
  runtime, world, scene, entity, component, clock, event, attribute, ability, tag,
  compose, override, when, and, not, sequence, parallel,
} from 'everlight-engine'

const body = compose(component.health(100), component.mana(15), tag.define('stunned'))
const attack = ability.define('attack',
  when(and(attribute.atLeast('mana', 10), not(tag.has('stunned'))),
    sequence(attribute.subtract('mana', 10), parallel(event.emit('swing'), event.emit('hit', 20))),
  ),
)
const player = entity.define('player', body, ability.grant(attack))
const wolf = entity.define('wolf', body, override(component.health(50)),
  when(event.received('damage'), attribute.subtract('health', event.value())),
)
const left = world.ref('hero')
const right = world.ref('enemy')
const project = runtime.define(
  scene.define('market', entity.define('merchant', component.health(80))),
  world.define('castle', player, scene.place('market', 'town')),
  world.define('forest', wolf),
  world.instance(left.id, 'castle', clock.manual()),
  world.instance(right.id, 'forest', clock.manual()),
  event.route('attack', event.from(left, 'hit'), event.to(right, 'damage', { target: 'wolf' })),
)
const turn = sequence(ability.activate(left, 'attack', 'player'), world.step(left), world.step(right))
const session = runtime.run(project)
try {
  runtime.execute(session, turn)
  console.log(runtime.query(session, world.inspect(right)).values['wolf.health'])
} finally {
  runtime.close(session)
}
```

결과는 30이다. 최초 실행 전에 엔티티, 이벤트, 배치, 연결 양끝과 입력 계약을 검사한다. 모든 인스턴스를 ID 순서로 만들고 연결을 등록한 뒤 0시점 규칙을 시작한다. 한 월드가 내보낸 출력은 경계를 지나 수신 월드의 입력 큐에 들어간다. 양방향 연결도 한 호출 안에서 무한 재귀하지 않는다. 단일 숫자 출력을 하나의 명명된 필드로 보낼 때는 `event.to(right, 'damage', { field: 'amount' })`처럼 대상 필드를 지정한다.

- 같은 단일 컴포넌트나 ID를 두 번 선언하면 오류가 난다. 기존 요소를 바꿀 때 `override`를 쓴다. 존재하지 않는 요소를 덮어쓰는 것도 오류다.
- `sequence`와 `parallel`은 게임 효과끼리 또는 런타임 연산끼리 합성한다. 두 계층을 한 목록에 혼합하면 거부한다.
- `runtime.analyze(plan, operation)`은 초기 문서에서 개별 연산의 경로와 읽기·쓰기 대상을 계산한다. 실행 전에는 실제 핸들, 입력 큐, 배치와 슬롯으로 재검사한다. 읽기끼리는 공유할 수 있다. 한쪽이 쓰는 월드나 슬롯에 다른 쪽이 접근하면 `parallel`을 거부한다. 월드 간 출력 경로도 고려한다.
- 호스트가 등록한 처리기는 선언에 ID·버전·매개변수로 남는다. `runtime.compile(project, { processors })`에서 구현을 주입한다. 미등록 ID와 버전 불일치는 링크할 때 거부한다. 월드나 배치된 씬의 외부 처리기 또는 사용자 연산 레지스트리가 개입하는 단계에는 `host/*` 쓰기 권한이 필요하다고 보수적으로 판정한다. 이 단계와 다른 단계가 포함된 병렬 그룹은 거부한다. 실행 순서를 지정하려면 `sequence`로 합성한다.
- `parallel`은 논리적 독립성을 표현한다. 현재 연산 실행기는 검증한 순서로 실행한다. 별도 워커 풀을 사용하는 기존 `evaluateWorlds`가 CPU 병렬 평가 경로다.
- 순차 프로그램의 정적으로 검출할 수 있는 오류는 첫 동작 전에 거부한다. 실행 도중 게임 코드가 실패하면 앞선 동작은 남을 수 있고 오류의 `context.completed`로 완료 수를 알 수 있다. 스케줄러가 개별 월드의 실패를 모은 경우 `runtime.advance` 결과와 `runtime.observe`의 진단도 확인한다.

## 문서와 실행 경계

[저작 예제](../../../examples/multi-world-runtime/room.runtime.json)와 [연산·변경·조회 예제](../../../examples/multi-world-runtime/room.requests.json)를 함께 제공한다.

| 입력 | 결과 |
| --- | --- |
| `runtime.define(...parts)` | 런타임 없이 구성한 동결 데이터. 다른 프로젝트 조각과 다시 합성할 수 있다. |
| `runtime.normalize(input)` | `kind: "runtime"`, `version: 1`과 기본값을 채운 IR. 숫자·xyz 컴포넌트의 축약형은 기존 Game 문법으로 변환한다. `instances` 배열은 정렬된 ID 사전으로 바뀐다. 사전 키와 항목의 `id`가 같아야 한다. |
| `runtime.serialize(input)`, `runtime.parse(text)` | 정규화된 JSON을 저장하고 복원한다. 함수, 접근자, 순환 참조, 비유한 수, 호스트 인스턴스를 거부한다. 주석·변수명·함수 추출 방식은 보관하지 않는다. |
| `runtime.validate(input)`, `runtime.compile(input)` | 전자는 `Result`로 유효성 및 링크 오류를 반환한다. 후자는 오류를 던지거나 `{ ir, dependencies, hash }`를 반환한다. 참조 간선은 씬 배치, 정의 선택과 이벤트 양끝을 기록한다. |
| `runtime.diff(a, b)`, `runtime.explain(input, id?)` | 정규화된 문서 차이와 경로를 구하거나 정의·인스턴스·규칙과 의존성을 설명한다. `snapshot.diff`는 월드 상태 차이를 비교한다. |
| `runtime.run(projectOrPlan)` | 월드 생명주기를 소유하는 세션을 연다. 연결된 실행 코드는 프로세스 안에만 있다. 실행 계획을 다른 프로세스로 보낼 때는 `plan.ir`을 전달해 다시 컴파일한다. |
| `runtime.apply`, `runtime.execute`, `runtime.query` | 각각 관리 필드 변경, 일회성 실행, 읽기 전용 관측이다. `runtime.describe`는 문서와 리비전, `runtime.observe`는 실행 상태와 진단을 반환한다. |
| `runtime.dispatch(session, request)`, `runtime.simulate(input, requests)` | 공통 요청의 `verb`는 `apply`, `execute`, `query`, `observe`다. `dispatch`는 `Result`를 반환한다. `simulate`는 격리된 세션에서 순서대로 실행한 뒤 항상 닫는다. |

JSON 원문은 `runtime.parse(text)`로 읽는다. JSON과 YAML 두 형식을 모두 다루는 저작 도구는 `everlight-engine/authoring`의 `declarationReader(runtime.compile)`을 만들어 `.json(text)` 또는 `.yaml(text)`로 바로 컴파일할 수 있다. 원문에서 중복 키를 거부한다. 이미 `JSON.parse`를 거친 객체에는 이전 키가 남아 있지 않으므로 그 이후에는 중복 여부를 알 수 없다.

정규화는 구조와 인스턴스 참조를 검사한다. 게임 내부의 모든 정적 참조를 확인하려면 `validate` 또는 `compile`을 사용한다. `hash`는 컴파일 문서를 식별하는 비보안용 32비트 지문이다. 동등성이나 동시 변경을 지문 하나로 판정하지 않는다. 직렬화와 해시에서는 중첩 JSON 객체의 키 순서를 통일한다. 배열에 담긴 컴포넌트·필드·연산의 순서는 보존한다. 축약형 컴포넌트 객체는 입력 순서대로 Game 컴포넌트 배열로 전개된다.

[기존 스키마 레지스트리](../../../packages/engine/src/schemas/index.ts)에 [프로젝트](../../schemas/runtime.schema.json), [재사용 능력](../../schemas/runtimeAbility.schema.json), [변경](../../schemas/runtimeChange.schema.json), [연산](../../schemas/runtimeOperation.schema.json), [조회](../../schemas/runtimeQuery.schema.json), [공통 요청](../../schemas/runtimeRequest.schema.json)을 등록했다. 구조를 기술하는 JSON Schema와 실제 참조를 검사하는 컴파일러를 함께 사용한다. 이 버전은 알 수 없는 버전을 거부한다.

## 실행 중 편집하기

리비전 0에서 B를 시작하려면 다음 내용을 `runtime.apply(session, change)`로 전달한다.

```json
{
  "baseRevision": 0,
  "patch": [
    { "op": "test", "path": "/instances/B/state", "value": "paused" },
    { "op": "replace", "path": "/instances/B/state", "value": "running" },
    { "op": "replace", "path": "/instances/B/clock/hz", "value": 60 }
  ]
}
```

이 계약은 JSON Patch의 `test`와 `replace`를 지원한다. 경로는 `/instances/{id}/state`, `/instances/{id}/clock` 및 그 아래의 `source`, `mode`, `hz`, `scale`로 한정한다. 클록 전체 교체에서는 생략한 필드에 스키마 기본값을 적용한다. 현재 값 중 일부를 유지하려면 개별 필드 경로나 `world.configure`를 쓴다.

1. 리비전이 같을 때만 임시 문서에 연산을 순서대로 적용한다. `test`는 앞선 교체 결과까지 본다.
2. 변경한 인스턴스별 정책과 원래 세대, 녹화 여부를 확인한다. 검사 중 게임 틱이나 외부 콜백을 실행하지 않는다.
3. 전부 성공하면 한 경계에서 실제 상태와 문서를 갱신하고 `{ revision, updated }`를 반환한다. 변경되지 않은 인스턴스, 정의 및 게임 실행 계획은 재사용한다. 인스턴스 사전의 얕은 복사 비용은 전체 ID 수에 비례한다.
4. 리비전은 문서가 달라질 때 한 번 증가한다. `runtime.revision` 오류에서는 최신 문서를 다시 읽고 편집 의도를 확인한다. 자동 병합하지 않는다.

| 관리 범위 | 정책 |
| --- | --- |
| 초기값 | 컴포넌트 초기값과 시드는 실체화할 때 적용한다. 플레이어의 현재 체력, 위치와 난수 진행 상태는 시뮬레이션이 소유한다. |
| 목표 상태 | 원래 선언한 인스턴스의 `running`, `paused`와 클록을 관리한다. `apply`가 명시적으로 지정한 인스턴스만 조정한다. 일회성 `pause`는 다음 프레임에 자동 취소되지 않는다. 문서와 같은 목표를 다시 보내면 실제 상태만 복구할 수 있다. |
| 시간 연속성 | 주기 변경 시 현재 틱과 시각을 기준점으로 저장한다. 이미 진행한 수동·자동 시간원 간 전환, 녹화 중 클록 변경은 거부한다. |
| 구조와 수명 | 정의·스키마·라우트·시드 변경은 이 패치 범위에 없다. 구조 변경은 새 계획을 명시적으로 준비한다. 호스트가 원래 세대를 폐기하거나 교체한 뒤 같은 이름의 다른 실행에 패치를 보내도 변경되지 않는다. |

패치의 원자성은 단일 `apply` 요청의 보장이다. 여러 요청으로 된 프로그램이나 임의의 외부 부수 효과 전체에 롤백을 제공하지 않는다.

## 복제와 실험

```js
import { runtime, world, clock, snapshot, sequence, parallel, random } from 'everlight-engine'

const project = runtime.define(
  world.define('village', clock.manual()),
  world.instance('original', 'village', random.seed(71)),
)
const baseline = snapshot.ref('baseline')
const experiment = sequence(
  snapshot.capture(world.ref('original'), baseline.id),
  parallel(...Array.from({ length: 100 }, (_, i) =>
    snapshot.restore(baseline, world.instance('village-' + i, 'village', random.seed(i))),
  )),
)
const plan = runtime.compile(project)
const session = runtime.run(plan)
try {
  runtime.execute(session, experiment)
  console.log(runtime.observe(session).worlds.length)
} finally {
  runtime.close(session)
}
```

원본을 포함하여 101개다. 복원 시 시드를 생략하면 루트와 모든 씬의 소비된 난수 스트림을 보존한다. `random.seed(0)`을 포함해 시드를 명시하면 이후 난수만 새 시드로 시작한다. 복원된 분기는 일회성 실행이 소유한다. 새 ID를 사용하며 기존 관리 인스턴스와 필드를 공유하지 않는다. 저장할 슬롯은 세션당 64개까지 유지하고 `snapshot.forget` 또는 `runtime.close`로 해제한다. 슬롯 없이 캡처한 결과와 직렬화한 체크포인트도 사용할 수 있다.

저장소 `examples/multi-world-runtime/` 아래의 Village Lab(`lab/laboratory.ts`)은 대조군에서 난수 스트림을 그대로 두고 첫 선택에 쓰는 입력만 변경한다. Battle(`main.ts`)과 Portals(`portals/main.ts`)는 기존 YAML을 `runtime.from`으로 읽는다. 장비 연결의 명시적 해제·재연결, 카메라와 렌더링, 실험용 마을 AI의 입력 생산은 호스트가 담당한다.

## 테스트를 데이터로 공유하기

```js
import { runtime, world, entity, component, clock, random, event, attribute, sequence, when, equals, testing } from 'everlight-engine'

const target = world.ref('A')
const project = runtime.define(
  world.define('battle', entity.define('player',
    component.health(100),
    when(event.received('damage'), attribute.subtract('health', event.value())),
  )),
  world.instance('A', 'battle', clock.manual(), random.seed(42)),
)
const damage = testing.define('damage',
  testing.given(project, target),
  testing.when(sequence(event.post(target, 'damage', 20), world.step(target))),
  testing.expect(equals(attribute.ref('player.health'), 80)),
)
const report = testing.runTests(testing.suite(damage))
console.log(report.passed, report.cases[0].trace[0].values['player.health'])
```

[같은 테스트의 YAML](../../../examples/multi-world-runtime/damage.tests.yaml)은 `kind: "runtime.test"`를 쓴다. 전용 픽스처에서 실행하고 처음 선언한 대상 월드의 최종 숫자 필드를 관측한다. 타깃에는 실시간 세대를 넣지 않는다. 단위, 필드, 연산 접근과 참조는 테스트 컴파일 단계에서 확인한다. 테스트가 도중에 취소되거나 실패해도 소유 세션을 닫는다. 시간 순서에 따른 모든 입력과 이벤트의 검증은 기존 `testing.worldTest`를 사용할 수 있다.

## CLI, MCP, 에디터

### 파일과 세션

저장소 루트에서 빌드한 CLI로 아래 명령을 실행한다. 설치한 CLI의 명령 이름은 `everlight`다.

```sh
npm run build:core
npm --prefix packages/cli run build
CLI=artifacts/cli/dist/everlight.mjs
DIR=examples/multi-world-runtime
node "$CLI" get schema runtime --json
node "$CLI" validate project --file "$DIR/room.runtime.json" --json
node "$CLI" compile project --file "$DIR/room.runtime.json" --json
node "$CLI" explain runtime player --file "$DIR/room.runtime.json" --json
node "$CLI" diff runtime --file "$DIR/room.runtime.json" --against "$DIR/room.runtime.json" --json
node "$CLI" run runtime --file "$DIR/room.runtime.json" --program "$DIR/room.requests.json" --json
node "$CLI" run test damage --file "$DIR/damage.tests.yaml" --json
```

`validate`, `compile`, `run`은 `runtime` 또는 `project`에 사용할 수 있다. `--program`은 `run runtime`에 전달한다. `analyze runtime --file project.json --operation turn.json`은 초기 실행 상태를 기준으로 한 개의 연산 또는 합성 프로그램을 분석한다. 런타임 입력이 잘못되면 파일 이름과 선언 경로가 진단에 포함된다.

`apply`, `execute`, `query`, `observe`에 쓰는 장기 세션은 CLI의 `guides/live-world.ko.md`를 따른다. CLI의 `--read-only`는 라이브 제어를 차단한다. 호스트가 `execute`를 허용하면 격리된 파일 시뮬레이션을 실행할 수 있다. 패치에는 `baseRevision`을, 실행 중인 월드를 직접 가리키는 참조에는 `generation`을 쓴다.

### 로컬 MCP 서버

빌드 후 `node scripts/runtime-mcp.mjs`로 시작한다. 배포본의 명령 이름은 `everlight-mcp`다. [MCP 초기화](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)와 [표준 입출력 전송](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)을 사용한다. 현재 구현은 프로토콜 `2025-11-25`의 초기화, ping, 도구 목록 및 호출을 지원한다. 한 줄에 하나의 JSON-RPC 메시지를 전달한다.

| 도구 이름 앞에 `everlight.`을 붙인다 | 전달할 인자 |
| --- | --- |
| `get_schema` | `{ id }`. 설치된 레지스트리의 스키마 ID는 도구 인자의 열거형에서 읽는다. |
| `validate`, `compile`, `run` | `{ project }`. 파일 경로 대신 선언을 직접 전달한다. |
| `analyze`, `explain`, `diff` | 각각 `{ project, operation }`, `{ project, id? }`, `{ before, after }` |
| `apply`, `execute`, `query` | 각각 `{ change }`, `{ operation }`, `{ query }` |
| `observe`, `close` | `{}` |
| `run_tests` | `{ suite, id? }`. 실행 중인 세션을 보존하고 별도 테스트 세션을 사용한다. |

표준 입출력 연결마다 자신의 세션 하나를 소유한다. `run`을 반복하려면 먼저 `close`한다. 연결을 닫으면 자원을 반납한다. 반환하는 `structuredContent`와 텍스트 JSON은 같은 `Result`다. `run_tests`에서 기대값 실패는 보고서의 `passed: false`로 확인한다. `--read-only`로 시작하면 문서 조회·검증·컴파일·분석·설명·비교 도구만 등록한다. 이 서버와 다른 프로세스의 에디터가 세션을 자동 공유하지 않는다.

### 에디터

`npm run demo:world-runtime`으로 데모와 연결된 에디터를 연다. **검사기 → 상태 → 실행 선언**에서 목표 상태와 초당 틱 수를 같이 변경할 수 있다. CLI가 먼저 문서를 수정하면 이전 초안은 남고 적용이 비활성화된다. **최신 값**으로 최신 리비전을 가져와 다시 편집한다. 일회성 일시정지·틱 진행은 별도 제어에서 실행한다. 패널 배치, 카메라와 선택은 실행 문서 밖에서 관리한다.

## 기존 API의 전환 기준

[분류표](public-api.json)는 루트와 하위 패키지의 공개 경로, 배포용 데이터·실행 파일을 포함한다. 각 모듈의 내보낸 이름과 호출 가능한 공개 멤버를 기록했다. 예를 들어 `WorldRuntime.inspect`는 `analyze`, `WorldRuntime.pause`는 `execute`, `world.pause`는 `declare`다. 분류는 앞으로 유지할 책임이다. 기존 호출의 실행 의미는 그대로 유지한다.

| 분류 | 새 API를 추가하거나 이전할 때의 규칙 |
| --- | --- |
| `declare` | 도메인의 타입과 순수 생성 함수로 유지한다. 합성 결과를 같은 인터페이스에서 재사용할 수 있어야 한다. |
| `compile` | 문서 형태, 참조와 실행 조건을 검증하고 실행 계획이나 분석 결과를 만든다. |
| `analyze` | 읽기 전용 조회·진단·계산을 제공한다. 실행 상태 조회에는 공통 질의와 명시적 대상을 쓴다. |
| `execute` | 실제 상태 변경을 격리한다. 저작자가 쓰는 명령은 일회성 연산 또는 목표 상태 변경으로 옮긴다. |
| `host` | 기기, 파일, 네트워크, 시계, 콜백, 확장 레지스트리 및 런타임 소유 객체를 명시적 호스트 경계에 둔다. |
| `schema`, `type` | 공통 문서 형식과 정적 타입을 유지한다. |
| `alias` | 기존 재수출은 원래 도메인에서 구현한다. 중복 구현을 추가하지 않는다. |
| `asset`, `bin` | 정적 데이터·스타일과 프로세스 진입점은 소유 패키지의 배포 계약으로 검사한다. |

`npm run check:public-api`는 TypeScript 심볼, 공개 호출 멤버, 배포 경로와 분류표를 대조한다. 분류의 타당성은 사람이 검토하고 누락과 중복은 검사기가 검출한다. 새 도메인에는 저장소의 [설계 헌법](../../../rules/constitution/README.md)에 따라 먼저 원자료와 상태의 소유자, 허용하는 충돌 규칙, 실행 효과와 실패 시 보장 범위를 기록한다. 그다음 스키마를 등록하고 DSL·JSON 동등성, 부수 효과, 자원 회수와 기존 경로의 차등 테스트를 추가한다.

### 현재 적용 범위와 남은 전환

| 제안 단계 | 이 버전에서 사용할 수 있는 기능 | 경계와 남은 작업 |
| --- | --- | --- |
| 0. 설계 규약 | 패키지의 공개 경로와 타입, 값, 호출 가능한 멤버를 분류하고 누락을 검사한다. | 각 이름의 목표 책임은 코드 리뷰에서 판단한다. |
| 1. 공통 모델 | 기존 Game과 WorldProject를 재사용해 버전 1 선언을 정규화하고 JSON으로 왕복한다. | 새 버전으로 자동 변환하거나 처음 작성한 TypeScript 소스를 복원하지 않는다. |
| 2. 도메인 DSL | 월드·씬·엔티티·컴포넌트·클록·이벤트 등을 실행 전에 합성하고 참조를 검증한다. | 템플릿 안의 선언에는 기존 Game 문법을 쓴다. |
| 3. 데모 | Battle의 세 역할, Portals의 서로 다른 클록과 양방향 경로, Village Lab의 100개 분기를 선언한다. | 뷰, 워커, 세대 교체 후 재연결과 매 틱 마을 AI의 외부 입력은 호스트가 관리한다. |
| 4. 점진적 변경 | 실행 상태와 클록 변경을 한 번에 검증하고 대상 인스턴스만 조정한다. | 구조·스키마·라우트 편집은 새 계획과 별도의 상태 이전 정책이 필요하다. |
| 5. 인터페이스 | CLI와 MCP, 에디터가 같은 프로젝트와 요청 계약을 사용한다. | 에디터에서 지원하는 목표 상태 편집은 실행 상태와 주기다. 정의·연결선 전체를 편집하는 캔버스는 후속 범위다. |
| 6. 엔진 확장 | 기존 규칙과 ECS, 능력, 태그, 메트릭 수집기와 테스트를 조합한다. | 물리·렌더링·애니메이션·네트워크 등의 모듈을 루트에서 가져올 수 있다. 각 실행 모델을 모두 공통 IR로 옮기는 작업과 새 확장 ABI는 남아 있다. |
| 7. 호환성과 최적화 | 기존 공개 경로, 실행 계획과 저장소를 재사용한다. [비용과 검증 방법](measurements.ko.md)을 공개한다. | 기존 사용처의 이전, 동일한 실행 결과와 자원 수명이 확인된 경로부터 정리한다. |

기존 `/plugins` 레지스트리와 컴파일 옵션은 명시적으로 주입한다. 저작 정의에 호스트 함수를 저장하지 않는다. 임의의 네이티브 연산이나 호스트 콜백의 결정론, 스냅샷 호환성, 병렬 안전성에는 별도의 검증이 필요하다.
