# Everlight · 함수 합성으로 게임 만들기

**선언을 만드는 일과 실행하는 일을 분리합니다.** `boost`는 어떤 값을 얼마나 오래 바꿀지 기술합니다. `compileGame`은 참조를 풀고 실행 순서를 정합니다. `create`가 만든 각 실행 인스턴스가 자기 시계와 상태, 난수를 소유합니다. 같은 선언으로 미리 보기, 게임 플레이, 자동 검사를 따로 실행할 수 있습니다.

## 1. 첫 규칙

Core 패키지를 설치한 프로젝트에서 아래 코드를 `play.mjs`로 저장하고 `node play.mjs`로 실행하세요. 대시를 쓰면 2초 동안 이동 속도가 3에서 4.5로 바뀝니다. 가끔 발생하는 효과음 요청은 호스트가 받습니다.

```js
import {
  game, entity, component, compose, when, event, boost, chance,
  P, seconds, emit, compileGame, ref,
} from 'everlight-engine/composition'

const dash = () => compose(
  component('speed', 3),
  when(
    event('dash'),
    boost('speed', 1.5, seconds(2)),
    chance(P(0.25), emit('footfall')),
  ),
)

const scout = entity('Scout', dash())
const plan = compileGame(game(scout))
const sounds = []
const run = plan.create({ seed: 17, onEmit: sound => sounds.push(sound) })
const speed = run.reader(ref('Scout', 'speed'))

run.send('dash')
console.log(speed())
run.advanceTo(2)
console.log(speed())
```

`compose(a, compose(b, c))`와 `compose(compose(a, b), c)`는 순서가 같습니다. `empty()`는 아무 선언도 추가하지 않습니다. 컴포넌트와 월드 섹션의 교체는 `override(component('speed', 4))`처럼 표시합니다. 같은 ID를 두 번 선언하거나 없는 값을 교체하면 오류입니다. `game`끼리 합성해도 같은 원칙을 따릅니다.

## 2. 작품을 고치는 두 가지 경로

저장소에서 `npm --prefix examples/studio run dev`를 실행하고 월드를 엽니다. **I → 합성 → 최대 변화로 이동**을 누른 뒤 **시뮬레이션 적용**을 껐다 켜면 같은 카메라 위치에서 원래 빛과 달라진 빛을 비교할 수 있습니다. 채널을 누르면 그 값을 만드는 신호와 곡선이 보입니다. **연결된 규칙**에서 시작 시각, 발동 확률, 변화량, 대기와 효과 시간을 조절할 수 있습니다.

**구름 걷기 추가**로 현재 프레임에 사건을 넣습니다. 구름이 먼저 걷히고 1.5초 뒤부터 빛이 따라옵니다. 구름은 3초 뒤 가장 적어지고 두 효과 모두 6초 뒤 끝납니다. 저장한 JSON에는 수정한 규칙, 강도와 입력이 함께 남습니다.

프로젝트에서 11개 작품의 원본은 `examples/studio/works/00-rime.ts`부터 `examples/studio/works/10-brimvik.ts`까지입니다. 공통 날씨를 만드는 `works/weather.ts`의 `passingFront`는 다음 흐름을 한 번에 선언합니다.

- 작품별 시작 시각에 구름이 들어오거나 걷힙니다. `boost`의 `pulse` 곡선을 쓰므로 변화량은 처음과 끝에 0입니다.
- 같은 강도에서 구름량, 대기 밀도, 블룸 또는 노출을 계산합니다. 각 작품은 연결할 항목과 변화량을 선택합니다.
- 이후 정해진 간격마다 65% 확률로 약한 구름이 한 번 더 지나갑니다. 카메라를 이동해도 날씨가 다시 추첨되지 않습니다.

```sh
npm --prefix examples/studio run worlds:check
npm --prefix examples/studio run worlds:compose
npm --prefix examples/studio run dev
```

[시간과 게임 데이터 가이드](time-and-data.ko.md)의 `works/data/` 아래에서 수치와 시간, 공통 주기를 편집합니다. `weatherFor('08-romsdalen')`은 작품의 두 관계를 따라 전선과 효과 주기를 찾아 합성합니다. `worlds:check`는 Go로 카탈로그를 대조한 뒤 선언을 컴파일해 배포용 `examples/studio/worlds/*.json`과 비교합니다. `worlds:compose`는 차이가 있는 출력 파일을 다시 씁니다. **Studio에서 내려받은 JSON을 보관하거나 변경을 원본에 옮긴 후** 재생성하세요. Studio가 임의의 TypeScript 코드를 역으로 수정하지는 않습니다. 배포용 JSON은 그대로 열고 고칠 수 있습니다. 기존 v1 문서는 `simulation`이 없어도 동작합니다.

`world(name, ...parts)`는 `seed`, `terrain`, `water`, `atmosphere`, `architecture`, `camera(shot(seconds(0), …), …)`, `rendering` 같은 정적 섹션과 게임 로직, `bind`, `cue`, `simulation({ intensity: 0.7 })`을 한 월드로 합칩니다. `Runtime.load`와 `update`는 월드 객체 또는 JSON 문자열을 받습니다. `game(...)`은 렌더러 없이도 실행할 수 있는 로직 단위이며 월드의 일부로도 쓸 수 있습니다.

### 완성한 작품에서 규칙 하나 바꾸기

롬스달렌의 카메라와 다른 날씨 규칙을 유지하면서 구름 걷기를 즉시 발동하는 버전을 만들 수 있습니다. 아래 예제는 Core 패키지에 포함된 월드를 읽습니다.

```js
import assert from 'node:assert/strict'
import source from 'everlight-engine/worlds/08-romsdalen.json' with { type: 'json' }
import { defineWorld, evaluate } from 'everlight-engine/core'
import {
  world, entity, override, rule, when, event, boost, seconds, cue,
} from 'everlight-engine/composition'

const valley = defineWorld(source)
const sky = valley.simulation.game.entities.find(e => e.id === 'ValleyOpening')
const opening = rule('sunbreak',
  when(event('sunbreak', '구름 걷기'), boost('opening', 1, seconds(2))))
const quickSky = entity(sky.id, sky, override(opening))
const moment = cue(seconds(3), 'sunbreak')
const quick = world('Early light', valley, override(quickSky), moment)
const original = world('Original light', valley, moment)

assert.ok(evaluate(quick, 3).environment.clouds < evaluate(original, 3).environment.clouds)
assert.deepEqual(evaluate(quick, 10), evaluate(original, 10))
console.log(quick.name)
```

- `entity('Guide', scout, override(component('speed', 4)))`는 기존 엔티티의 컴포넌트, 관계와 규칙을 복사합니다. 지역 참조는 새 엔티티를 따르고 명시한 대상 ID는 유지합니다. `game`에서는 엔티티나 시스템을, `world`에서는 월드 섹션과 게임 안의 엔티티나 시스템을 교체할 수 있습니다. 같은 ID를 교체하면 선언 순서가 유지됩니다.
- `rule('sunbreak', when(...))`의 이름은 엔티티나 시스템 안에서 고유합니다. 같은 시드에서 다른 규칙을 앞에 추가해도 이름을 준 규칙은 같은 난수열을 유지합니다. 이름이 없는 규칙은 기존 문서와 같이 순서 번호를 사용합니다. 이름을 새로 붙이거나 바꾸면 난수열도 달라질 수 있습니다.

## 3. 상태와 관계, 시스템

[두 기사와 다리](../../features/entity-modeling-language/examples/character/README.md)에서는 `entity('Rowan', Elite, values(Health, { current: 120 }))`으로 공유 체력의 일부만 바꿉니다. `game`에 직접 넣은 엔티티만 배치합니다. 같은 선언을 `run.edit(spawn(Rowan))`으로 생성할 수도 있습니다. 같은 ID가 이미 있으면 거부합니다.

- `ref('Health', ['current'])`는 규칙이 적용되는 행의 필드이고 `ref('Rowan', 'Health', 'current')`는 특정 개체의 필드입니다. `plan.sourceOf`로 정의와 입력 위치를 확인하고 `plan.withInitial`로 새 계획을 만듭니다. 실행 중인 값은 바뀌지 않습니다.
- `run.read`는 수치를 읽습니다. `run.value`는 문자열·불리언·컬렉션 등 저장 필드도 읽습니다. `run.select('Living')`은 조건에 맞는 개체 ID를 정렬해 반환하고, `run.rows`는 선언한 관계까지 포함합니다.
- [아이템 이전](../../features/entity-modeling-language/examples/inventory/README.md)은 소유 관계와 입력을 같은 변경으로 확정합니다. 선언한 수치 타입의 범위나 구조체 제약을 어기면 변경을 거부합니다. 아래의 `bounds`는 쓰기 값을 범위 안으로 보정합니다.

[Game Algebra와 오류 처리](algebra.ko.md)에서 순수한 기본 연산 등록, 순차 실행의 확정 범위, 오류 코드에 따른 복구와 원자적 실행을 다룹니다.

```ts
const rider = (name: string, mount: string) => entity(
  name,
  relation('mount', mount),
  component('stamina', 90, bounds(0, 100)),
  derive('pace', multiply(related('mount', 'speed'), ref('stamina'))),
)
const trail = game(
  entity('Mare', component('speed', 0.05)),
  rider('Scout', 'Mare'),
  system('Fatigue', matching('stamina', 'pace'),
    when(every(seconds(1)), increment('stamina', -2))),
)
```

- `ref('stamina')`는 현재 엔티티, `ref('Mare', 'speed')`는 지정한 엔티티를 가리킵니다. `related('mount', 'speed')`는 각 행의 이름 붙은 관계를 통해 연결합니다. 선언 순서보다 뒤에 있는 대상도 참조할 수 있습니다.
- `matching`은 지정한 컴포넌트를 모두 가진 행에만 규칙을 연결합니다. 빈 결과, 없는 관계와 참조, 파생 값에 대한 쓰기, 계산 순환을 컴파일할 때 거부합니다.
- `bounds(min, max)`는 초기값을 검사하고 쓰기 시 기본값과 보정된 표시값을 각각 범위 안에 유지합니다. `increment`는 기본값을 바꾸며, 일시적인 `boost`가 끝난 뒤에도 그 변경은 남습니다.
- `when(below(ref('stamina'), 20), emit('rest'))`는 거짓에서 참으로 바뀔 때 한 번 실행합니다. 초기화 시 이미 참인 조건에는 발동하지 않습니다. `and`, `or`, `not`, `between`, `atLeast`를 조합할 수 있습니다. `between`은 양 끝을 포함합니다.
- `when(every(seconds(1)), guard(above(ref('wave'), 0), …))`처럼 연속 신호의 판정 시각을 명시하세요. `sine`이나 펄스를 직접 관찰하는 경계 규칙은 화면 주사율에 따라 결과가 바뀔 수 있어 거부합니다.

Meridian은 `works/meridian.ts`에서 일조 방향과 보행 압력, 접촉 시간, 재질별 발소리를 정합니다. Polar Relay는 `works/polar-walk.ts`에서 밟는 지면과의 관계, 남은 눈과 다짐 정도에 따른 속도와 시점 흔들림을 정합니다. 두 작품은 `works/footsteps.ts`의 발걸음 시스템을 공유합니다. 실제 지면 찍기와 음향 출력은 `emit`을 받아 호스트가 수행합니다.

지형 변형 실험실에서는 `works/contacts.ts`가 `db.expand(rows('brushes'), tool.declaration)`로 도구를 엔티티로 만듭니다. `divide(payload(), ref('speed'))`는 이동 거리를 속도로 나눠 접촉 시간을 계산합니다. 분모가 0이면 해당 선언의 경로와 함께 오류가 발생합니다.

## 4. 실행과 재현

| 선언 | 의미 |
| --- | --- |
| `seconds(2)`, `minutes(1)` | 초 단위로 직렬화합니다. 시계는 마이크로초 단위의 정수로 비교합니다. |
| `P(0.3)`, `percent(30)` | 같은 확률입니다. 각 규칙이 시드와 규칙 ID에서 출발하는 독립적인 난수열을 가집니다. |
| `event('hit')`, `payload()` | `send('hit', 12, 'Scout')`로 특정 대상에 숫자를 보냅니다. 대상 생략 시 같은 이벤트를 받는 모든 행에 전달합니다. |
| `at(t)`, `every(dt)` | 시작 시각 기준입니다. 반복의 첫 실행은 `dt`입니다. 같은 시각이면 선언 순서로 처리합니다. |
| `boost('speed', 2, seconds(3))` | 3초간 2를 더합니다. 여러 효과는 합산하고 각각 만료합니다. 네 번째 인수 `'pulse'`는 코사인 곡선으로 절반 지점에서 최대가 됩니다. |
| `sequence(a, wait(duration('350ms')), b)` | 먼저 a를 반영하고 350 ms 뒤 b를 실행합니다. 기다리는 동안 다른 규칙이 진행됩니다. |
| `parallel(a, b)` | 같은 시각에 시작합니다. 다음 단계는 두 갈래의 대기가 모두 끝난 뒤 실행됩니다. `boost`는 보정을 등록하는 즉시 다음 단계로 넘어갑니다. |
| `after(seconds(1.5), a, b)` | 1.5초 기다린 뒤 a와 b를 함께 실행합니다. 지연된 효과도 처음 받은 `payload()`를 읽습니다. |
| `emit('sound', value)` | 호스트에 출력합니다. 자동으로 입력 큐에 다시 들어가지 않습니다. |
| `cue(seconds(2), 'sunbreak')` | 시각이 정해진 입력입니다. 같은 시각이면 만료와 파생 값 갱신, 예약 규칙, 대기에서 깨어난 단계, 기록된 입력 순서로 처리합니다. |

`const effects = run.send('step', 1)`은 그 입력으로 **즉시** 발생한 출력의 읽기 전용 배열을 돌려줍니다. `onEmit`을 함께 등록하면 그 출력과 이후 시간 진행 중의 출력도 관찰합니다. 지연된 출력은 다음 `send`의 반환값에 섞이지 않습니다. 같은 효과를 두 번 적용하지 않도록 실제 출력 장치에는 한 경로만 연결하세요.

한 단계의 계산은 실행 직전의 같은 상태를 읽습니다. 쓰기를 선언 순서로 반영하고 파생 값을 안정화한 뒤 다음 단계를 실행합니다. 엔티티 규칙이 시스템 규칙보다 먼저 등록됩니다. `subscribe`는 한 입력이나 같은 시각의 일괄 처리에서 최종값이 달라진 경우만 알립니다. `onChange`에서는 중간 쓰기도 추적합니다. 호스트 콜백 안에서 같은 인스턴스로 재진입할 수 없습니다.

`advanceTo`는 절대 시각이며 앞으로만 이동합니다. 되감으려면 같은 계획에 시드와 입력을 넣어 새로 실행합니다. `timeline`은 되감기를 자동 처리합니다. 캡처, Studio 곡선, 라이브 재생의 시계를 분리합니다. `inspect()`는 현재값, 원인, 활성 보정, 다음 예약 시각을 제공합니다. `onDecision`은 조건의 참·거짓과 확률 판정의 실제 표본을 보여 줍니다.

## 5. 사람과 도구가 공유하는 입력

저장소에서 아래 명령을 실행하면 표준 출력으로 JSON을 얻습니다. 문제가 있으면 `ok: false`와 `issues[].path`를 반환하고 종료 코드는 1입니다. `--replay`는 내장 입력 목록 전체를 교체합니다. Core를 설치한 프로젝트에서는 `npm run -s game:inspect --`를 `npm exec -- everlight-inspect`로 바꾸고 프로젝트의 입력 파일을 지정합니다.

```sh
npm run -s game:inspect -- --catalog
npm run -s game:inspect -- --schema=game
npm run -s game:inspect -- works/expedition.compose.yaml --ir
npm run -s game:inspect -- works/expedition.yaml --replay=works/expedition.replay.json --at=5.5 --trace
npm run -s game:inspect -- examples/studio/worlds/08-romsdalen.json --at=5 --replay=works/sunbreak.replay.json --trace
npm run -s game:inspect -- meridian --at=7.5
npm run -s game:inspect -- polar-relay
npm run -s game:inspect -- works/deformation.compose.yaml --replay=works/deformation.replay.json --trace
```

Core 패키지에 들어 있는 예제를 작업 폴더에서 바로 재생할 수도 있습니다.

```sh
npm exec -- everlight-inspect node_modules/everlight-engine/works/expedition.compose.yaml --replay=node_modules/everlight-engine/works/expedition.replay.json --at=5.5 --trace
```

`declarationReader`에 해석 함수를 넘기면 같은 코드를 JSON과 YAML에 적용합니다. `compileGame`, `compileClock`, `openCatalogs`, `defineWorld` 또는 직접 만든 라이브러리의 `expand`를 쓸 수 있습니다. 두 형식 모두 중복 키를 거부합니다. YAML에서는 별칭과 사용자 태그도 허용하지 않습니다.

```js
import { declarationReader, declarationWriter } from 'everlight-engine/authoring'
import { compileGame } from 'everlight-engine/composition'
const read = declarationReader(compileGame)
const plan = read.yaml('version: 1\nentities: [{kind: entity, id: Scout, components: [], rules: []}]\nsystems: []')
const encode = declarationWriter('yaml')
const encoded = encode(plan.ir)
if (!encoded.ok) throw Error(encoded.error.code)
const copy = read.yaml(encoded.value)
console.log(copy.ir.entities[0].id)
```

`declarationWriter('json')`과 `declarationWriter('yaml')`은 선언을 받아 `Result<string>`을 반환하는 함수입니다. `flatMap(encode)`로 앞 단계의 실패를 보존할 수 있습니다. 같은 수식 객체를 여러 곳에 써도 각 위치에 내용을 풀어 씁니다. 따라서 별칭을 허용하지 않는 읽기 함수로 다시 열고 각 위치를 따로 진단할 수 있습니다. 출력할 때 서식과 주석은 보존하지 않습니다.

깊이 64, 펼친 값 25만 개를 검사합니다. 게임의 `entities` 배열에서는 각 엔티티에 값 25만 개를 따로 적용합니다. UTF-8 출력은 기본 4 MiB이며 큰 로컬 파일은 `declarationWriter('json', { maxBytes: 64 * 1024 * 1024 })`처럼 바이트 예산을 지정하세요. 순환 참조는 `declaration.cycle`, 중간이 비어 있는 배열과 함수·접근자·유한하지 않은 수 등은 `declaration.value`, 한도 초과는 `declaration.limit`으로 위치를 알려 줍니다. 선언 자체의 의미는 `compileGameResult` 등 해당 도메인 컴파일러로 검사하세요.

다음 선언은 두 가지 함수를 이름으로 선택합니다.

```yaml
version: 1
compose:
  - use: traveller
    options: { id: Scout, heat: 60, pace: 4 }
  - use: crosswind
    options: { interval: 2, cooling: 10 }
```

`works/library.ts`의 `defineFeature(schema, expand)`는 일반 함수처럼 호출할 수 있습니다. `library({ traveller, crosswind })`에 등록하면 같은 옵션 스키마를 `catalog()`로 공개하고 `expand(data)`로 위 선언을 풀 수 있습니다. 등록할 함수와 모듈은 호스트가 선택합니다. CLI는 외부 JSON이나 YAML에서 임의의 스크립트를 불러오지 않습니다.

위 입력은 `works/expedition.yaml`의 전체 실행 선언과 같습니다. 2.5초에 피난처에 들어가면 보온이 20 올라갑니다. 5.5초에 효과가 끝나면 체온 40, 이동 속도 3.2가 되고 `cold`가 한 번 출력됩니다. 도구는 카탈로그로 입력을 만들고, `--ir`로 확장한 뒤, 오류 경로를 수정하고, 같은 시드와 입력으로 상태와 판정을 대조할 수 있습니다.

구조 스키마는 `everlight-engine/schemas/game.json`, `everlight-engine/schemas/world.json`, `everlight-engine/schemas/replay.json`으로 배포합니다. `npm run schema`로 다시 생성합니다. 참조, 순환, 관계, 시간 순서 등 문서 전체에 걸친 검사는 `compileGame`과 `defineWorld`에서 완료합니다.

## 6. 실행 구조와 범위

- 수치 컴포넌트를 컴포넌트별로 이어 붙인 `Float64Array`에 저장합니다. 실행 계획이 참조를 슬롯 번호로 바꾸고, 질의에 해당하는 행과 위상 순서를 미리 결정합니다. 변경된 입력과 연결된 계산만 다시 평가합니다. 예약 작업은 시간과 선언 순서를 기준으로 최소 힙에서 꺼냅니다.
- `plan.ir`와 `plan.graph`는 읽기 전용 스냅샷입니다. 그래프는 컬럼 배치, 관계, 제약, 읽기·쓰기, 출력과 원본 경로를 노출합니다. 지형, 바위, 식생, 건축물, 노이즈 생성도 같은 위상 정렬을 사용합니다.
- 월드의 `bind`는 구름량, 대기 밀도, 태양 방위각·고도, 블룸, 노출에 변화량을 더합니다. 결과는 엔진의 허용 범위로 제한됩니다. 지형을 다시 생성하지 않고 기본 조명 설정을 유지합니다. 블룸 기본값 0은 해당 패스를 끈다는 뜻입니다. 날씨에 양수 보정이 있어도 꺼진 블룸은 다시 켜지지 않습니다.
- 현재 실행 계획은 정적인 엔티티 구성과 이름 붙은 단일 대상 관계, 숫자 입력을 지원합니다. 렌더러와 접촉 계산, GPU 버퍼, 오디오 장치의 구현은 실행 어댑터에 남습니다. 호스트 함수나 실행 중인 GPU 자원이 JSON으로 저장되지는 않습니다.
- 한 게임 선언의 엔티티 수에는 고정 상한이 없습니다. 구조 변경 후와 저장·복원 시에도 같은 원칙을 적용합니다. 실제 수용량은 가용 메모리와 규칙·관계의 전개 비용에 따라 달라집니다. [단일 게임 10만 개 검증](../../records/semantic-kernel.ko.md#단일-게임의-엔티티-수)을 참고하세요. 한 게임은 최대 256개 시스템, 한 리플레이는 4,096개 입력을 지원합니다. 한 번의 시간 이동은 타이머 실행 100,000회, 활성 보정은 16,384개로 제한됩니다. 시간 간격은 최소 1 ms입니다. 이 값들은 입력 한도이며 성능 측정치는 아닙니다.

## 검증

```sh
npm run check
npm --prefix examples/studio run worlds:check
npm run test:composition
npm --prefix examples/studio run test:composition:studio
npm --prefix examples/studio run test:composition:worlds
npm --prefix examples/studio run test:frame-pipeline
npm run test:time
npm run test:time:browser
npm run test:game-data
npm run test:consumer
npm run bench:composition
```

`test:composition`은 선언의 합성 법칙, 단위, 관계와 제약, 순환, 시각 경계, 난수 재현, JSON·YAML 동치, 실제 월드와 보행 어댑터를 검사합니다. Studio 검사는 실제 브라우저에서 내보낸 프레임과 저장한 문서를 사용합니다. `test:composition:worlds`는 11개 작품을 각각 열고 `artifacts/composition/index.html`에 비교 갤러리를 만듭니다. 시스템 Chrome을 사용하려면 `CHROMIUM_PATH`를 지정하세요. `test:consumer`는 별도 디렉터리에 tarball을 설치하고 이 문서의 JavaScript 예제와 타입, 스키마, 두 CLI를 검사합니다.

`test:frame-pipeline`은 WebGPU와 WebGL2로 블룸을 껐을 때의 패스, 출력, 자원 복구를 확인합니다. `bench:composition`은 관측소를 64개, 1,024개, 4,096개로 늘려 가며 대상이 지정된 입력 8,192건의 처리 시간을 측정합니다. 이벤트별로 전체 구독자와 대상별 구독자를 미리 구분합니다. 한 번 예열한 뒤 다섯 번의 측정값과 중앙값을 내고 매회 모든 관측소의 파생 값을 대조합니다. 컴파일 시간은 따로 기록하며 렌더링과 입출력 시간은 제외합니다.

## 실행 계획과 상태 변화의 원인 조회하기

같은 `createGameCompiler()`를 유지하면 다음 `compile`에서 변경된 부분과 재사용한 부분을 `report`로 확인할 수 있다. `plan.explain`은 실행 전에 내린 판단을, `sim.explainCause`는 실제로 확정한 값의 근거를 보여 준다.

```js
import { component, createGameCompiler, entity, event, game, increment, ref, when } from 'everlight-engine/composition'

const source = game(entity('Pilot', component('Health', 100),
  when(event('wound'), increment('Health', -15))))
const compiler = createGameCompiler()
const { plan } = compiler.compile(source, {
  telemetry: { level: 'detail', sampleEvery: 1, capacity: 256 },
})
const explanation = plan.explain({ topic: 'plan' })
if (!explanation.ok) throw Error(explanation.error.code)
const sim = plan.create()
for (let i = 0; i < 3; i++) sim.send('wound')
const cause = sim.explainCause(ref('Pilot', 'Health'))
if (!cause.ok) throw Error(cause.error.code)
console.log(cause.value.value)
sim.dispose()
```

`sim.telemetry()`의 집계와 인과 기록은 [공통 스키마](schemas.ko.md)로 읽는다. `coverage`와 `omitted`를 함께 보고 기록이 없는 부분은 추측하지 않는다. `timeline`에서 정확한 정수 시각까지 재생할 때는 `tryPlayToTick`을 사용한다. `publisher`에 연결한 외부 수신자가 실패하면 확정된 상태가 남으므로 동일 입력을 다시 보내지 않는다. 전달 키와 수신자의 중복 처리 계약에 따라 미전달 건만 재시도한다.
