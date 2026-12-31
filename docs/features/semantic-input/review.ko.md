# Semantic Input 코드 대조와 재현

2026-12-31 · [제안서](proposal.ko.md) · [초안](original.ko.txt) · [함수별 분류](#inventory) · [시험 계획](acceptance.ko.md)

검토 기준은 `main`의 `3d8fe0cf`에서 시작한 **로컬 작업 사본**과 Node.js 22.16.0이다. 미커밋 변경이 있는 상태였다. 특히 `query.rows`, Metrics와 Game Rules의 직접 합성, Execution 묶음 저장 등은 현재 파일 기준이다. 이 커밋만 체크아웃한 상태나 외부 배포본에서 같은 결과가 나온다고 가정하지 않는다.

<a id="findings"></a>

## 1. 설계에서 먼저 고칠 점

| 우선 | 발견한 차이와 근거 | 제안 및 판정 방법 |
| --- | --- | --- |
| P0 | 점프 요청 (`examples/the-proving-ground/viewport.ts#L285`)은 다음 읽기까지 `once.jump = true`로 합쳐진다. [기린 대회전](../../../examples/giraffe-spin/main.js#L87)은 Space에 직접 반응한다. 양쪽 다 게임별 선택이다. | 원시 사건과 현재 값의 두 보기를 둔다. 두 번 눌러 네 번 전이한 경우와 한 번 눌러 두 번 전이한 경우를 한 프레임 안에서도 구별한다. |
| P0 | [게임 사건 값](../../../packages/engine/src/composition/schema.ts#L34)은 숫자 또는 숫자 레코드다. [재생 배열](../../../packages/engine/src/composition/schema.ts#L554)은 최대 4,096개, 시각은 0~86,400초, 비감소 순이다. | 장시간의 장치 이력과 복합 Action은 별도 버전으로 보존한다. 게임 명령 변환기는 불리언을 0/1로 바꾸는 등 허용한 변환만 수행한다. |
| P0 | [질의 투영](../../../packages/engine/src/declaration/query.ts#L20)은 선언된 질의의 보이는 엔티티와 지정 열을 가리킨다. 게임 측 원본 연결 (`packages/engine/src/metrics/expression-read.ts#L53`)이 필요하다. `UI.Window`는 자동 생성된 표가 아니며 점을 포함해 단일 [id](../../../packages/engine/src/identifier.ts)로도 쓸 수 없다. | 등록된 조회와 호스트가 넘긴 허용된 표를 구별한다. ECS에 같은 탑승 플래그를 추가하지 않고 원본 관계를 읽는다. 연결 누락·빈 목록·권한 철회를 구분한다. |
| P0 | [Operation 세션](../../../packages/engine/src/operation/session.ts#L90)은 변경을 발행하는 독립 표를 한 번에 하나만 받는다. [linkedTables](../../../packages/engine/src/operation/linked-tables.ts)는 공통 소유자가 있는 실험 코드다. [월드별 계산](../../../packages/engine/src/worlds/operation.ts#L25)은 확정 틱 단위로 결과를 재사용한다. | 별개의 변경 통지를 바로 합치면 같은 시각의 중간 상태가 노출된다. 입력 경계가 조정한 읽기 묶음 또는 같은 확정본의 스냅샷으로 평가한다. 세션 아래에서 기존 한 표 증분 경로를 살린다. |
| P0 | [독립 실행의 Stamp](../../../packages/engine/src/execution/types.ts#L46)는 출처·시계·시각·판본을 갖는다. [예약된 입력](../../../packages/engine/src/worlds/execution-inputs.ts#L25)에서 본문과 식별자의 연결은 호스트 책임이다. | Stamp만 저장하면 같은 시각에 어느 채널이 바뀌었는지 복원할 수 없다. 사건 본문, 전달 순번과 커서의 확정·복원을 한 경계로 묶는다. |
| P0 | [GAS 입력 상태](../../../packages/engine/src/gameplay/abilities/runtime.ts#L5007)는 태그별 보유 여부를 관리한다. [기존 시험](../../../tests/gameplay/abilities.test.ts#L389)은 같은 태그의 재눌림과 단발·유지의 해제 차이를 보인다. | 두 장치를 각각 같은 태그로 전달하면 첫 해제에서 끝날 수 있다. 매핑별 기여를 먼저 합친다. `started`와 실제 발동을 구분한다. GAS가 취소를 거절해도 입력 쪽 보유는 정리한다. |
| P0 | [화면 라우팅](../../../packages/game-ui/src/canvas.ts#L330)은 일부 키를 먼저 소비하고 게임패드 한 개를 찾아 전달한다. [월드 패널](../../../packages/game-ui/src/world-input.ts)은 표시본·대상·권한을 재확인한다. | 한 물리 사건에 최종 전달자가 둘이면 중복 제출된다. 기존 UI가 수집을 맡는 동안에는 소비 결과를 인계한다. 전환 뒤 동일 화면의 직접 수집과 라우터 발행을 동시에 켜지 않는다. |
| P1 | [월드 런타임](../../../packages/engine/src/worlds/runtime.ts#L70)은 실제 핸들 동일성을 확인한다. [로컬 Live 대상 목록](../../../packages/engine/src/live/schema.ts#L8)에 입력 소유자는 없다. | 직렬화한 ID와 세대는 주소로 사용한다. 호스트가 현재 허용된 실제 핸들로 다시 연결한다. 세대가 바뀌면 옛 주입·캡처·관측을 무효화한다. |
| P1 | [CLI action](../../../packages/cli/src/action-discovery.ts#L93)은 도메인 명령 또는 피어에게 공개한 행동이다. [UI 제출](../../../packages/engine/src/ui/observation.ts#L132)은 현재 공개 대상과 허용값을 다시 검사한다. | `input-action`은 해석 결과를 설명한다. 게임 명령 조회·승인과 독립된 자원으로 둔다. `Jump`가 발행돼도 거부될 수 있음을 추적한다. |

### 초안의 코드 예시를 읽을 때

- **7.3과 21.3**에서 키 목록은 발췌본이다. 뒤에서 쓰는 `Key.ShiftLeft`가 앞의 객체에 없고 `scaleByInput`과 차량·인벤토리 매핑도 별도 정의가 필요하다. 키 목록은 장치 명세에서 파생하고, 방향 변환은 아래 실험처럼 조건 선택과 벡터 연산으로 표현할 수 있다.
- **8.2와 10**의 수치 예는 서로 다른 단계다. 스틱 0.8을 가공한 뒤 합산하는 경우와 합산 직전의 0.8을 주는 경우는 결과가 다르다. 인수 시험은 합산 직전 값을 고정한다.
- **12와 21.4**의 인벤토리 예에서 우선순위만으로 모든 하위 입력이 차단되는지는 알 수 없다. 개정안에서는 일치한 채널만 소비하는 경우와 모달이 전체 범위를 차단하는 경우를 구분했다.
- **13.1과 21.2**는 타입 인자와 옵션 객체 표기를 섞어 쓴다. 개정안은 집계 정책까지 보이도록 한 형식을 사용한다. **16.2**의 필수 `worldId`는 월드 밖 실행에도 쓸 수 있도록 실행 범위와 선택적 월드 주소로 나눴다.
- **21.6**은 전체 예시에서 Jump만 뽑아 Common에 놓은 별도의 최소 문서다. 동일성 검증은 같은 매핑과 정책을 가진 선언끼리 수행한다. 편집 대상의 정체성을 유지하려면 배열 위치에 의존하지 않는 ID도 필요하다.

<a id="probe"></a>

## 2. 무엇을 실제로 실행했나

### 공개 목록과 소스의 구분

저장소 루트에서 아래 CLI를 조회했다. CLI는 프로젝트의 `dist/core/api.json` 형식 3, 색인 해시 앞자리 `e4d2a05832e0`를 선택했다. 아래 Node 실험은 `tsx`와 [경로 매핑](../../../tsconfig.json)을 통해 현재 소스를 읽었다. 색인을 다시 빌드하거나 배포 패키지를 교체하지 않았다.

```sh
node --import tsx packages/cli/src/main.ts find guide 'semantic input' --limit 3
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get api --module composition --json
node --import tsx packages/cli/src/main.ts find api keyboard --limit 12
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/operation#compile,everlight-engine/gameplay#bindHost,everlight-engine/operation#collection.some' --json
node --import tsx packages/cli/src/main.ts find example --api 'everlight-engine/query#rows' --read-only
node --import tsx packages/cli/src/main.ts get capability --read-only --json
node --import tsx packages/cli/src/main.ts get resource --read-only --json
```

- `keyboard` 검색 결과는 0건이었다. `query.rows`의 예제는 `metrics/threat`였다. 검색 결과 수만으로 구현 유무를 판정하지 않았다. [공개 경로](../../../package.json), [소스](../../../packages/engine/src/public.ts), 아래의 실제 소비자와 시험을 함께 확인했다.
- 플러그인을 추가하지 않은 `get capability`는 `traveller`, `crosswind`, `meridian`, `polarRelay`, `deformationLab`, `playhead`, `audioMeter`, `verticalBody`를 반환했다. 이 목록은 [선택한 조합의 기능](../../../packages/cli/src/discovery.ts#L45)이다. [API 색인](../../../packages/capability/src/api.ts), [스키마 집합](../../../packages/engine/src/schemas/index.ts), 현재 접속한 장치의 능력과 역할이 다르다.
- 기존 `get resource`에는 `action`, `api`, `capability`, `schema` 등이 있다. 입력 전용 자원은 이 조회에서 확인되지 않았다. `@everlight/semantic-input`, `@everlight/input-device`, `@everlight/query` 등 초안의 import 묶음은 이 작업 사본의 공개 호출 예로 쓰지 않는다.

### 같은 질의의 두 연결 방식

한 차량의 운전자 슬롯을 0 → 1 → 2 → 1로 바꾼다. 시각을 진행시키지 않는다. `metrics.define`은 **이미 존재하는 연결을 시험하기 위한 관찰점**이다. 모든 활성 조건을 이름 있는 메트릭으로 등록할 필요는 없다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { component, entity, metrics, operation, query } from 'everlight-engine'
import * as composition from 'everlight-engine/composition'

const occupied = operation.collection.some(
  query.rows('VehicleOccupancy', { driver: 'Driver' }),
  operation.compare.equals(operation.field('driver'), 1)
)
const standalone = operation.compile(occupied)
assert.equal(standalone.ok, false)
assert.match(standalone.error.message, /Unknown name queryRows/)
const status = metrics.measurementProcessor('Status')
const game = composition.game(
  entity.define('Player', component.define('Energy', 10)),
  entity.define('Car', component.define('Driver', 0),
    composition.when(composition.event('board'),
      composition.set('Driver', composition.payload()))),
  query.select('VehicleOccupancy', ['Driver']),
  metrics.define('isDriving', occupied, { subject: 'Player', program: 'Status' })
)
const plan = composition.compileGame(game, { processors: [status] })
const run = plan.create()
try {
  const reader = run.processor(status)
  const sample = () => [run.tick, reader.current.sequence, reader.read('isDriving')]
  const observations = [sample()]
  for (const slot of [1, 2, 1]) {
    run.send('board', slot)
    observations.push(sample())
  }
  assert.deepEqual(observations, [[0,0,false],[0,1,true],[0,2,false],[0,3,true]])
  console.log(standalone.error.code, observations)
} finally {
  run.dispose()
}
JS
```

단독 컴파일 결과는 `operation.failed`와 `Unknown name queryRows`였다. 게임에 연결한 결과는 다음과 같다.

| 시각(틱) | 측정 확정 순번 | 운전자 슬롯 | 슬롯 1이 운전하는가 |
| --- | --- | --- | --- |
| 0 | 0 | 0 | 거짓 |
| 0 | 1 | 1 | 참 |
| 0 | 2 | 2 | 거짓 |
| 0 | 3 | 1 | 참 |

게임에 연결하는 방법과 시간만으로 캐시하면 놓칠 변화를 검증했다. 이 실험은 모든 엔진에서 측정 순번을 공통 판본으로 사용해도 된다는 뜻이 아니다. 각 원본을 어떤 판본으로 묶을지는 입력 호스트가 명시해야 한다.

### 벡터 합성, 보존 가능한 게임 값과 시계

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import * as composition from 'everlight-engine/composition'
import * as signals from 'everlight-engine/signals'

const channels = { w: z.boolean(), x: z.number() }
const { w, x } = operation.inputs(channels)
const combined = operation.vector.vec2(x, operation.logic.choose(w, 1, 0))
const move = operation.vector.scale(combined,
  operation.math.divide(1, operation.math.maximum(1, operation.vector.length(combined))))
const plan = operation.compile(move, { inputs: channels })
assert.equal(plan.ok, true)
const read = inputs => {
  const result = operation.execute(plan.value, { inputs })
  assert.equal(result.ok, true)
  return result.value
}
const [a, b] = read({ w: true, x: 0.8 })
assert.ok(Math.abs(a - 0.62469504755) < 1e-10 && Math.abs(b - 0.78086880944) < 1e-10)
assert.deepEqual(read({ w: false, x: 0 }), [0, 0])
assert.deepEqual(read({ w: false, x: 0.24 }), [0.24, 0])
const accepted = [true, 'jump', [0, 1], { x: 0, y: 1 }, 1].map(value =>
  composition.replaySchema.safeParse([{ at: 0, event: 'Jump', value }]).success)
assert.deepEqual(accepted, [false, false, false, true, true])
assert.throws(() => signals.waveform.smooth({ at: 0, input: 0, output: 0 }, 0, 1, 0.1),
  /signal.clock/)
console.log([a, b], accepted)
JS
```

결과는 `[0.6246950475544243, 0.7808688094430303]`과 `[false, false, false, true, true]`였다. 직전 표본과 시각이 같은 평활화는 `signal.clock`으로 거절됐다. 같은 시각의 버튼 전이는 모두 처리하되, 증가하는 시각을 요구하는 필터의 표본 경계는 별도로 정해야 한다. 수치 변환과 스키마 검사만 수행한 코드다. 실제 장치 수집과 Action 실행을 검증하지는 않았다.

### 기존 회귀 시험

```sh
node --import tsx --test --test-reporter=tap \
  tests/operation-execution.test.ts tests/context-evaluation.test.ts \
  tests/metric-expressions.test.ts tests/gameplay/abilities.test.ts \
  tests/ui-renderer.test.tsx tests/v3-surface.test.ts tests/execution-clock.test.ts \
  tests/multi-world-execution-inputs.test.ts tests/multi-world-hosted-input.test.ts \
  tests/composition-command-input.test.ts
```

10개 파일, 124개 통과, 실패·취소·건너뜀 0개. 범위는 기존 계산·의존성·질의 연결, 능력 입력, UI 이벤트·표면, 시계와 월드 큐, 명령 값이다. 새 입력 피처의 인수 결과로 합산하지 않는다. 전체 빌드, 타입 검사, 실제 브라우저·장치·XR·햅틱, 에디터 조작, 성능과 배포본은 이 검토에서 검증하지 않았다.

<a id="inventory"></a>

## 3. 초안의 함수와 역할을 어디에 둘 것인가

왼쪽은 **초안의 검색어**다. 오른쪽에 현재 소유자와 부족한 의미를 표시한다. 한 역할에 대한 주된 작업을 다음과 같이 분류했다. 이름이 같은 함수를 모두 새로 내보내자는 뜻은 아니다. 소스 대조에 근거한 설계 판정이고 실행으로 확인한 범위는 2절에 한정한다.

초안에서 소문자로 시작해 여는 괄호가 붙은 함수명을 추출하고 중복을 제거한 196개 이름을 아래 표의 첫 열과 대조했다. 같은 이름은 한 번 세었다. 이는 검토 범위의 확인이며 함수별 구현이나 컴파일 성공 건수가 아니다.

| 기호 | 초안의 분류 | 판정 기준 |
| --- | --- | --- |
| E | Existing | 해당 역할을 현재 경로가 제공한다. |
| R | Reusable | 기존 연산 또는 연결의 합성으로 제안한 의미를 표현할 수 있다. |
| X | Extension Required | 기존 소유자에 입력용 자료형·연결·동작을 추가한다. |
| N | New Development | 검토한 공개 경로에서 대응 계약을 찾지 못했다. 새 도메인 책임으로 제안한다. |
| F | Refactoring Required | 기존 호출 또는 소유권을 옮겨 중복 수집·실행을 제거한다. |

### 출처, 값과 선언 · 초안 5~8, 13

| 초안 용어 | 분류 | 현재 근거와 제안 |
| --- | --- | --- |
| device, channel, adapter, source | N | 장치 종류·채널 방향과 실행 중 연결의 버전 계약을 만든다. [기존 플러그인](../../../packages/engine/src/plugins/schema.ts)은 기능 선언과 권한 메타데이터를 참고할 수 있다. |
| keyboard, mouse, pointer, gamepad, touch | X | [브라우저 UI](../../../packages/game-ui/src/canvas.ts)와 [공간 패널](../../../packages/game-ui/src/world-input.ts)의 수집 사례를 호스트 어댑터로 연결한다. 공유 장치 분할·복수 패드와 접촉별 수명은 추가한다. |
| keyboardCharacter, textInput, sensor, xr | N | 논리 키와 조합문자, 센서 좌표와 추적 상실을 공통 채널 명세로 만든다. |
| virtual, synthetic, recorded, inject | N | 비물리 출처의 수명과 원시·의미 주입을 분리한다. [Scenario](../../../packages/engine/src/scenario.ts)는 이미 해석된 게임 사건을 예약한다. |
| Key, LogicalKey, MouseButton, MouseAxis, GamepadButton, GamepadAxis, TouchChannel, PointerButton, SensorChannel, XRButton, XRAxis, HapticChannel | N | 입력·출력 명세로부터 리터럴과 검증기, 도구·문서용 목록을 파생한다. `LeftStick` 같은 복합 축에는 차원과 좌표계를 명시한다. |
| connected, available, owner, lastActive, deviceOf, channelOf, sources | N | 실행 중 연결·사용 가능 여부·소유권·마지막 유효 조작과 원인 목록을 권한별로 조회한다. 스틱 잡음만으로 조작 안내가 바뀌지 않도록 한다. |
| value, previous, delta, timestamp, duration | X | [세션값과 이전 값](../../../packages/engine/src/operation/session.ts), [시계](../../../packages/engine/src/chrono/ticks.ts)를 활용한다. 동일한 최종값으로 돌아온 두 사건, 기여 시작 시각과 단위별 변화량을 보존한다. |
| boolean, scalar, string, enum, struct, array, reference, optional | X | [기존 값 스키마](../../../packages/engine/src/composition/schema.ts#L352)와 [구조체 선언](../../../packages/engine/src/composition/properties.ts)을 출발점으로 채널·Action의 중립값, 참조 수명, 직렬화 규칙을 검증한다. |
| vector2, vector3, quaternion, transform | X | [벡터](../../../packages/engine/src/operation/vector.ts)와 [공간 변환](../../../packages/engine/src/operation/transform.ts)을 재사용한다. 차원·좌표계·회전 정규화 등 채널 스키마를 추가한다. |
| semanticInput, action, actions, mapping, context, contexts, bind, rebind, unbind | N | 매핑 주소, 소유자, 참조와 순서를 가진 입력 도메인 문서가 필요하다. [ui.input](../../../packages/engine/src/ui/flow.ts#L113)은 UI 흐름의 명명된 입력이다. |
| compose, extend, override, remove, patch, diff | X | [선언 합성](../../../packages/engine/src/composition/dsl.ts), [점진적 편집](../../../packages/engine/src/progressive/types.ts)의 준비·확정·폐기를 쓴다. 입력 ID별 편집·충돌·상태 호환성은 추가한다. |

### 변환과 집계 · 초안 8~10, 21

이 절에서 `operation`은 [everlight-engine/operation](../../../packages/engine/src/operation/index.ts) 공개 경로다. `collection`은 그 안의 연산이다. [everlight-engine/collections](../../../packages/engine/src/collections.ts)의 배열·맵 스키마와 구분한다.

| 초안 용어 | 분류 | 현재 근거와 제안 |
| --- | --- | --- |
| pipe, combine | R | [operation.pipe](../../../packages/engine/src/result.ts)는 값부터 받는다. `operation.fields`와 `operation.list`로 구조를 만들고 [lambda와 partial](../../../packages/engine/src/composition/functional.ts)로 재사용한다. 매개변수 없는 `pipe(f,g)`를 현재의 입력 변환기로 간주하지 않는다. |
| scale, negate, clamp, remap, lerp, blend | E | [operation.math](../../../packages/engine/src/operation/math.ts)의 `multiply, negate, clampTo, mapRange, interpolate, blend`와 벡터의 `scale, lerp`가 해당 값을 계산한다. |
| invert, deadZone, responseCurve, quantize, threshold | R | 범위 양끝 합에서 빼기, 절댓값·부호·범위 변환, 거듭제곱·곡선, 반올림, 비교를 조합한다. 폭 0과 음수 거듭제곱의 정의역을 검사한다. |
| vec2, vec3, magnitude, normalize, project | E | `operation.vector`의 `vec2, vec3, length, normalize, project`가 대응한다. 영벡터 정규화 조건을 확인한다. 투영은 비영 방향 축 기준이다. |
| swizzle, clampMagnitude, rotate, scaleByInput | R | 성분 조회와 재구성, 길이 제한, 회전 행렬과 방향 변환, `operation.logic.choose`와 벡터 배율로 합성한다. 평면 투영은 법선 방향 성분을 뺀다. |
| smooth, integrate, differentiate | X | [signals.waveform](../../../packages/engine/src/signals/waveform.ts)의 `smooth, integrate, derivative`는 명시적 기억과 증가하는 초 단위 시각을 받는다. 패턴 상태 슬롯, 동일 시각 표본의 처리와 복원 연결이 필요하다. |
| all, any, none, not, xor, equal, above, below, between, atLeast, atMost | R | [operation.logic](../../../packages/engine/src/operation/logic.ts)의 `and, or, not, xor`와 [operation.compare](../../../packages/engine/src/operation/compare.ts)의 `equals` 및 범위 비교를 조합한다. 행 판정은 `operation.collection.some`과 `every`를 쓴다. |
| when, unless, otherwise | R | 순수 분기는 `operation.logic.choose`로 표현한다. [게임 규칙](../../../packages/engine/src/composition/dsl.ts)에서 조건부 효과를 합성한다. 입력 평가 안에서 게임 효과를 실행하지 않는다. |
| sum, average, min, max, first, filter, reduce, count | E | [operation.collection](../../../packages/engine/src/operation/collection.ts)에 `sum, avg, min, max, first, filter, reduce, count`가 있다. 수치 합계가 임의 벡터 합산을 보장하지 않는다. 벡터는 성분별 합계나 초기값이 있는 축약을 쓴다. |
| maxBy, minBy, last, latest, weighted, maxMagnitude | R | 비교 키와 안정된 동률 키를 정렬하고 첫 행을 고르거나 축약한다. 마지막 선언 순서와 최신 사건 순서는 다르다. 가중 합·평균은 분모 0의 의미를 지정한다. |

### 사건과 시한 · 초안 9, 11~14

| 초안 용어 | 분류 | 현재 근거와 제안 |
| --- | --- | --- |
| down, up, pressed, released, changed, entered, exited, crossed, risingEdge, fallingEdge | R | 이전·현재 표본이 모두 주어지면 비교와 논리식으로 표현된다. [게임 변화 트리거](../../../packages/engine/src/composition/dsl.ts)와 입력 표본의 수명은 다르다. 표본 보존은 다음 행의 작업이다. |
| toggle, hold, tap, pulse, debounce, throttle, buffer, delay, once, until, during, every, repeat | X | [Execution의 사건·주기](../../../packages/engine/src/execution/types.ts), [시간 연산](../../../packages/engine/src/chrono/sampling.ts)을 활용한다. 순서 있는 기억, 무입력 시한, 취소·소비와 보존 창을 연결한다. 파형의 펄스와 반복 발동은 구분한다. |
| doubleTap, multiTap, sequence, within, simultaneous | X | 순차 기억과 시간 창을 연결한 뒤 합성한다. [게임 효과의 순차 실행](../../../packages/engine/src/composition/dsl.ts)이 관측 사건의 부분 일치를 보존해 주지는 않는다. |
| seconds, ticks | X | [초·시간 단위](../../../packages/engine/src/chrono/units.ts)와 정수 마이크로초 변환은 있다. 틱 횟수는 해당 시계와 묶고 다른 시계로 넘기는 규칙을 추가한다. |
| started, ongoing, triggered, completed, canceled, state, active | N | 매핑별 상태와 집계된 Action의 사건·상태를 구분한다. Context 활성 조회와 Action 활성 조회는 서로 다른 참조를 받는다. |
| query, field, exists, select, where, isEmpty | R | [query.select와 query.rows](../../../packages/engine/src/declaration/query.ts), `operation.field`, 필터·투영·존재·개수 비교를 쓴다. `query.select`는 ECS 질의 선언이다. 열 투영은 `operation.collection.project`다. |
| observe, derive, hasTag, attribute, metric | X | [반응형 그래프](../../../packages/engine/src/context/graph.ts), [태그](../../../packages/engine/src/declaration/tag.ts), [GAS 읽기 포트](../../../packages/engine/src/gameplay/record-ports.ts)와 [Metrics](../../../packages/engine/src/metrics/index.ts)를 허용된 판본으로 연결한다. 일반 태그와 GAS의 계층 태그를 구분한다. |
| currentWorld, currentPlayer, runtimeMode, scope | X | [월드 핸들](../../../packages/engine/src/worlds/instance.ts)과 [주체별 연결](../../../packages/engine/src/interface/connection.ts)을 명시적으로 주입한다. 전역 현재 플레이어나 필수 월드를 만들지 않는다. |
| priority, consume, propagate, exclusive, fallback, conflicts, resolve | N | 채널별 소비, 조합·배타·대체 매핑과 소유권 전환을 정의한다. [UI 레이어](../../../packages/engine/src/ui/navigation.ts)의 규칙은 UI 쪽 판정을 담당한다. |
| capture, releaseCapture, focus, focused, focusedElement, navigate, confirm | X | [Screen](../../../packages/engine/src/ui/index.ts)과 UI의 대상·해제 규칙을 유지하고 전달 결과, 취소와 포커스 판본을 입력 경계에 연결한다. |
| activateAbility, cancelAbility | R | [ability.activate](../../../packages/engine/src/declaration/ability.ts)는 이름 있는 이벤트를 보낸다. [GAS의 tryActivate](../../../packages/engine/src/gameplay/abilities/runtime.ts#L4497)는 부여 핸들로 요청하고 [cancel](../../../packages/engine/src/gameplay/abilities/runtime.ts#L5335)은 활성화 핸들로 취소한다. 결과는 능력 소유자가 결정한다. |
| setComponent, updateComponent, applyMovement, applyLook, withinDistance, nearest, interact | R | [게임 효과](../../../packages/engine/src/composition/dsl.ts), 거리 계산·필터·정렬과 게임별 소비자를 조합한다. 충돌·이동·카메라·상호작용의 구체적 규칙은 게임의 몫이다. |
| 직접 키 검사와 패드 폴링의 중복 | F | [화면](../../../packages/game-ui/src/canvas.ts), [기린의 조작](../../../examples/giraffe-spin/main.js), 점프·시점 입력 (`examples/the-proving-ground/viewport.ts`)을 인계 시험 대상으로 삼는다. 기존 소비자를 한 번에 전부 교체할 필요는 없다. |

### 계획·실행과 도구 · 초안 11.8, 15~20, 24

| 초안의 함수·시스템 역량 | 분류 | 현재 근거와 남은 일 |
| --- | --- | --- |
| serialize, deserialize, validate | X | [선언 읽기·쓰기](../../../packages/engine/src/authoring.ts), [정규 Operation 문서](../../../packages/engine/src/operation/normal.ts), [스키마 집합](../../../packages/engine/src/schemas/index.ts)에 입력 문서와 버전 검사를 연결한다. |
| plan, optimize, execute, dependencies, evaluate | E | 순수 식은 `operation.compile`로 계획을 얻고 `plan.explain`으로 검사한다. `plan.open`은 독립 세션을 시작하며 초기 결과를 만든다. `operation.execute`는 한 번 읽고 세션을 해제한다. [계획 정의](../../../packages/engine/src/operation/plan.ts) |
| 지연 평가, 상수 접기, 공통 부분식 제거, 단락, 증분·일괄·병렬 평가 | X | [기존 최적화](../../../packages/engine/src/operation/optimizer.ts)와 [실행 정책](../../../packages/engine/src/execution/policy-host.ts)을 이용한다. 상태·시한이 있는 노드의 공유 금지, 사용 불가 매핑 제거, 계획 캐시·부분 재계획은 입력에서 검증한다. |
| invalidate, schedule, 의존 추적·순환 검출·질의 캐시·다중 주기 | X | [컴파일 시 순환 검사](../../../packages/engine/src/context/compile.ts#L189), [실제 읽기 추적](../../../packages/engine/src/context/graph.ts), [실행 시계](../../../packages/engine/src/execution/types.ts)를 이용한다. 조건별 더티 전파, 히스테리시스, 포커스와 권한 변경, 일관된 판본이 필요하다. |
| snapshot, restore, 결정적 순서와 시드 | X | [Execution 묶음](../../../packages/engine/src/execution/bundle.ts), [월드 기록](../../../packages/engine/src/worlds/replay.ts)과 `operation.math.keyedRandom`을 활용한다. 입력 상태와 큐를 공통 시점에 저장하는 참여자를 추가한다. |
| 런타임 교체, 점진적 IR, 미리보기, 프로필 | X | [점진적 문서 바인딩](../../../packages/engine/src/progressive/types.ts#L41), [Live 편집](../../../packages/engine/src/live/schema.ts), [저장](../../../packages/engine/src/persistence/index.ts)을 이용한다. 입력용 프로필 병합·마이그레이션, 새 계획 설치·기존 계획 유지와 이력 검증이 필요하다. |
| 장치 할당, 공유 키보드, 사용자별 Context, 월드 방송·격리 | X | [WorldRuntime](../../../packages/engine/src/worlds/runtime.ts)과 [World Operation](../../../packages/engine/src/worlds/operation.ts)을 활용한다. 같은 선언의 플레이어별 기여·장치 세대·소유권·방송 수신 범위는 입력의 책임이다. |
| 큐·링 버퍼, 멀티레이트, 유실·압력·순번 | X | [월드 예약 큐](../../../packages/engine/src/worlds/execution-inputs.ts)와 [호스트 전달](../../../packages/engine/src/worlds/capture.ts)은 내부 경로다. 입력 본문·취소용 여유·보존 창·병합 가능성·구독 커서를 추가한다. |
| 가상 주입과 권한, 자동 시나리오 | X | [연결 정책](../../../packages/engine/src/interface/connection.ts), [허용된 Live 명령](../../../packages/engine/src/live/worlds.ts)과 [테스트](../../../packages/engine/src/testing/index.ts)를 사용한다. Raw와 Semantic의 서로 다른 허용 범위를 검사한다. |
| Raw·Semantic 기록, 구간 탐색과 배속 | N | 기존 능력 재생 (`packages/engine/src/game-rules/ability-replay.ts`)은 게임 요청을 검증한다. 장치와 해석을 비교하는 이력 및 이미 해석한 결과를 소비하는 이력을 따로 정의한다. |
| 제스처, 사용자 장치, 센서·XR와 햅틱 출력 | N | 궤적·시간·거리 계산은 공통 연산에 둔다. 장치 수명과 피드백 지원 탐색, 라우팅·혼합·종료는 별도 어댑터가 맡는다. |
| 로컬 계측과 추적 | X | [Metrics 계측기](../../../packages/engine/src/metrics/schema.ts)와 [Context 관측](../../../packages/engine/src/context/runtime.ts#L344)을 재사용한다. 현재 의존성 조회에 과거의 패턴 평가·소비·반응 이력을 추가한다. |
| OpenTelemetry, Prometheus 호환 내보내기 | N | 검토한 엔진·CLI·에디터에서 입력용 내보내기를 확인하지 못했다. 로컬에서 비식별 결과와 호환 형식을 검증한다. |
| 에디터·CLI·Skill | X | [공개 패널](../../../packages/editor/PANELS.ko.md), [CLI 자원](../../../packages/cli/src/registry.ts)과 [API 색인](../../../packages/capability/src/catalog.ts)에 입력 편집·관측·검증을 연결한다. [도구별 인수 범위](acceptance.ko.md#tools)를 따른다. |
| 전송 독립적 외부 연결 | N | 위의 장치 어댑터와 권한 경계만 공개한다. 기존 Live·Hosting과 별개로 원격 서버나 스트리밍을 개발하는 일은 후속 범위다. |

## 4. 헌법에 따른 설계 검토

**최소 반례는 한 번의 평가 사이에 눌렀다가 떼는 조작이다.** 시작과 끝이 모두 거짓이면 최종값을 구독하는 것만으로는 무입력과 구분할 수 없다. 누른 뒤 새 표본이 없으면 200 ms가 되는 순간도 알 수 없다. 이 두 반례가 남기는 요구는 순서 있는 사건 보존과 명시적 시한이다. 입력 전용으로 모든 수학·논리·시간 함수를 복제할 근거는 없다.

[헌법 5.1과 15.1](../../../rules/constitution/README.md)에 따라 새 기본 연산을 결정하기 전에 기존 Execution의 사건 구간과 시한, 이전 상태를 받는 연산, 집계·조건 합성으로 먼저 재현한다. 그래도 표현할 수 없다면 다음 일곱 기준으로 빠진 의미만 검토한다.

| 기준 | 순서가 보존된 시간 창의 검토안 |
| --- | --- |
| 원자성 | 지정한 경계 사이에 관측한 사건을 순서대로 읽는 일만 맡긴다. |
| 독립성 | 키보드나 플레이어를 몰라도 접촉 이력과 센서 변화에 쓸 수 있다. |
| 합성 가능성 | 결과를 기존 집계·조건·순서 패턴의 입력으로 쓴다. |
| 직교성 | 창의 범위, 소비자 커서, 보존 정책과 게임 실행 여부를 따로 선언한다. |
| 비중복성 | 기존 `windowOf`와 본문 보관으로 충분하면 새 기본 연산을 추가하지 않는다. |
| 예측 가능성 | 열린 시작·닫힌 끝, 동일 시각 순번, 빈 창과 누락을 명세한다. |
| 분석 가능성 | 원본·시계·보존량·시한과 커서 갱신 효과를 계획과 추적에 표시한다. |

[헌법 14장](../../../rules/constitution/README.md) 검증에는 세 가지 교체를 포함한다. 장치를 바꿔 게임 규칙이 유지되는지, 같은 탭 패턴을 접촉 사건에 연결할 수 있는지, 월드 밖에서 기록한 선언을 다른 세션에 열어도 기억이 섞이지 않는지 확인한다. 이 비교와 실기 검증은 앞으로 수행할 인수 시험이다.
