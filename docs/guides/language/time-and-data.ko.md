# 게임 시간과 게임 데이터

롬스달렌의 날씨는 촬영 시작 2초 뒤에 바뀌기 시작해 16초 동안 이어집니다. [날씨 수치](../../../works/data/source/fronts.csv), [작품별 연결](../../../works/data/source/works.yaml), [공통 효과](../../../works/data/source/cycles.json)를 따로 편집할 수 있습니다. Go가 이 파일들을 읽어 관계를 확인하고 [카탈로그](../../../works/data/catalog.json)를 만듭니다. 작품은 `weatherFor('08-romsdalen')`을 호출해 해당 날씨를 [게임 규칙](composition.ko.md)과 합칩니다.

## 1. 규칙에 시각 넣기

다음 예제는 서울 오전 8시를 게임의 시작으로 삼습니다. 현실에서 1초가 지날 때 게임에서는 한 시간이 지납니다. 오전 10시 30분에 하늘이 열리고 1.5초 뒤 원래 상태로 돌아옵니다. 아래 예제는 모두 Core 패키지를 설치한 Node.js 24에서 실행할 수 있습니다.

```js
import assert from 'node:assert/strict'
import {
  instant, inZone, shift, clock, rate, compileClock, duration, TimeOnly,
} from 'everlight-engine/time'
import {
  game, entity, component, when, at, boost, ref, compileGame,
} from 'everlight-engine/composition'

const dawn = instant('2026-12-19T08:00:00+09:00', inZone('Asia/Seoul'))
const spec = clock(dawn, rate('1h', '1s'))
const sky = compileClock(JSON.parse(JSON.stringify(spec)))
const start = sky.elapsedAt(instant(dawn, shift('2h30m')))
assert.equal(start, 2.5)
assert.equal(sky.timeAt(start).Format(TimeOnly), '10:30:00')

const scene = game(entity('Sky',
  component('opening', 0),
  when(at(start), boost('opening', 1, duration('1s', '500ms'))),
))
const run = compileGame(scene).create()
run.advanceTo(start)
assert.equal(run.read(ref('Sky', 'opening')), 1)
run.advanceTo(4)
assert.equal(run.read(ref('Sky', 'opening')), 0)
```

- `instant(source, ...steps)`는 RFC 3339 시각 또는 다른 시각 선언에 연산을 덧붙입니다. `inZone`, `calendar({ days: 1 })`, `shift('24h')`, `roundTo`, `truncateTo`를 순서대로 적용합니다. 일광절약시간이 시작되는 지역에서는 다음 날 같은 시각까지 23시간만 걸릴 수 있습니다.
- `resolveTime`은 Go 호환 `Time`을, `format`은 Go 레이아웃 문자열을, `difference(end, start)`는 부호 있는 `Duration`을 돌려줍니다. 시계 선언에서는 기기 설정에 의존하는 `Local`을 제외합니다. UTC 또는 이름이 지정된 IANA 시간대를 사용하세요.
- `span('1s', '-1ns')`의 값은 999,999,999 ns입니다. `duration(...parts)`은 합산한 뒤 게임 스케줄러가 표현할 수 있는 정수 마이크로초인지 검사합니다. `seconds`, `minutes`, `hours`, `milliseconds`, `microseconds`와 함께 `when`, `every`, `after`, `wait`, `boost`, `cue`에서 씁니다. 게임 입력 범위는 0부터 86,400초까지이며 반복 주기와 효과 지속 시간의 최솟값은 1 ms입니다.
- `rate(game, elapsed)`는 두 양의 기간으로 배율을 나타냅니다. `timeAt`은 절대 경과 시간을 기준으로 계산하고 `elapsedAt`은 목표보다 이르지 않은 첫 마이크로초를 선택합니다. `compileClock`은 외부 시계나 타이머를 읽지 않습니다. `ir`을 저장하면 같은 원점과 배율을 복원할 수 있습니다.
- `rate('8765h49m12s')`는 1초에 그레고리력 평균 1년이 흐르는 고정 배율입니다. 400초는 정확히 146,097일입니다. 특정 날짜의 1년 뒤를 구할 때는 `calendar({ years: 1 })`을 씁니다. 배율 시계는 수백 년도 이동할 수 있습니다. `difference`는 Go의 `Time.Sub`처럼 약 292년을 넘는 차이를 부호 있는 64비트 기간의 최댓값 또는 최솟값으로 제한합니다.
- 호스트에서 실제 시간과 대기가 필요하면 `Now`, `Parse`, `ParseInLocation`, `Date`, `Unix`, `LoadLocation`, `ParseDuration`, `Sleep`, `After`, `NewTimer`, `NewTicker`, `ScaledClock`을 사용합니다. `everlight-engine/time/clock-driver`에 `NewClockDriver`와 `RateAccumulator`도 있습니다. 타이머를 끝낼 때 `Stop()`을 호출하세요. 재현이 필요한 게임 규칙에는 시뮬레이션의 `wait`와 `after`를 사용합니다.
- 원본은 Everfense `packages/time`의 TypeScript 구현입니다. `Time`은 Temporal 범위의 시점, `Duration`은 부호 있는 64비트 나노초입니다. 정수 나노초 API는 `bigint`를 반환합니다. 시간대는 Go 1.26.3의 `zoneinfo.zip`에서 가져온 IANA tzdata 2025c를 사용합니다. `everlight-engine/composition`의 기간 연산은 시간대 표를 불러오지 않습니다.

시간과 거리를 함께 계산할 때는 [단위가 있는 계산](units.ko.md)의 `elapsed(duration('5s'))`와 `distance(meters(100))`를 사용한다. `per`로 두 값을 합성하면 초당 미터 단위의 속도를 얻는다.

### 구간에 맞춰 일정한 횟수로 실행하기

`when(frequency(60), ...)`은 초마다 60번 실행합니다. 매번 1초를 60으로 나눠 정수 마이크로초에 가장 가까운 시각을 선택합니다. 첫 세 번은 16,667µs, 33,333µs, 50,000µs입니다. 두 시각에서 같은 거리라면 뒤쪽을 선택합니다. `frequency(60000, duration('1001s'))`처럼 기준 구간을 설정할 수도 있습니다.

```js
import assert from 'node:assert/strict'
import { compileGame, component, duration, entity, frequency, game, increment, ref, restoreGame, when }
  from 'everlight-engine/composition'

const samples = ref('Lens', 'samples')
const shutter = frequency(60000, duration('1001s'))
const plan = compileGame(game(entity('Lens', component('samples', 0),
  when(shutter, increment('samples', 1)))))
const run = plan.create()
run.advanceTo(403.015)
const resumed = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
run.dispose()
resumed.advanceTo(1000.999999)
assert.equal(resumed.read(samples), 59999)
resumed.advanceTo(1001)
assert.equal(resumed.read(samples), 60000)
resumed.dispose()
```

- `every(duration('10ms'))`은 실행 간격을 고정합니다. `every(seconds(1/60))`의 간격은 16,667µs이므로 처음 1초에 59회 실행됩니다. 초당 횟수를 맞춰야 할 때는 `frequency(60)`을 씁니다.
- `frequency`의 구간은 정수 마이크로초로 표현할 수 있어야 합니다. 더 작은 단위가 남으면 `schedule.window`, 평균 간격이 1ms보다 짧으면 `schedule.frequency`를 반환합니다. 한 번의 `advanceTo`에서 10만 건을 초과하면 `schedule.limit`으로 거부하므로 여러 번으로 나누어 진행하세요.
- 타이머는 대상이 규칙에 참여하기 시작한 시각을 기준으로 셉니다. 다른 엔티티를 편집하거나 저장을 복원해도 기준은 유지됩니다. 조건을 벗어났다가 다시 참여하면 새로 시작합니다. 같은 시각에는 선언 순서대로 타이머가 실행되고, 대기한 규칙 재개와 예약한 입력이 뒤따릅니다. 중간에 실패한 타이머의 실행은 이미 소비된 것으로 기록됩니다.

### ECS 값으로 예약 시각 바꾸기

`deadline(ref('closeAt'))`은 게임이 시작된 뒤 경과한 **정수 마이크로초**를 읽습니다. 새 시각을 쓰면 이전 예약을 교체합니다. 0, 현재 시각, 지난 시각은 예약을 해제합니다. 아래 문은 처음 3초 뒤에 닫힐 예정이었지만, 2초에 사람이 지나가서 5초에 닫힙니다.

```js
import assert from 'node:assert/strict'
import { add, compileGame, component, deadline, durationTicks, emit, entity, event,
  game, gameTick, ref, restoreGame, set, when } from 'everlight-engine/composition'

const door = entity('Door', component('closeAt', 0),
  when(event('pass'), set('closeAt', add(gameTick(), durationTicks(3)))),
  when(event('hold'), set('closeAt', 0)),
  when(deadline(ref('closeAt')), emit('close', gameTick())))
const run = compileGame(game(door)).create()
run.send('pass')
run.advanceTo(2)
run.send('pass')
assert.equal(run.nextTick, 5000000)
const queue = run.timerQueue()
assert.ok(queue.ok)
assert.deepEqual(queue.value, [{ rule: 'Door#2', due: 5000000 }])
const hits = []
const resumed = restoreGame(run.snapshot(), { onEmit: output => hits.push(output.value) })
resumed.advanceTo(6)
assert.deepEqual(hits, [5000000])
resumed.send('pass')
resumed.send('hold')
assert.equal(resumed.nextTick, null)
run.dispose()
resumed.dispose()
```

`ref('Door','closeAt')`처럼 다른 엔티티를 지정하거나 `related('door','closeAt')`으로 관계를 따라가도 됩니다. 이산 열을 조합한 파생값도 허용합니다. `gameTick()`이나 `pulse`를 직접 따라가는 열은 `schedule.continuous`로 거부합니다. 위 예처럼 입력 시점에 시계를 읽어 열에 저장하면 됩니다.

`run.timerQueue()`는 예약된 각 규칙의 다음 한 번을 실행 순서대로 나열합니다. 결과의 `due`와 `frequency`의 기점인 `origin`은 정수 마이크로초입니다. 대기 중인 `wait`, 효과 만료, 재생 입력도 포함한 가장 이른 시각은 `run.nextTick`으로 읽습니다. 목록은 읽기 전용이며 시간이 지나도 처음 읽은 값을 유지합니다. 실행을 해제한 뒤 조회하면 `runtime.disposed`를 반환합니다.

같은 시각의 타이머는 선언 순서대로 실행됩니다. 앞선 규칙이 예약 시각을 변경하면 그 열에 남아 있던 예약도 바뀝니다. 실패한 `atomic` 쓰기는 원래 예약을 유지합니다. 음수·소수·안전한 정수 범위 밖의 값은 `schedule.deadline`으로 거부되며, `plan.failurePaths()`가 쓰기에서 `trigger.tick`까지의 경로를 보여 줍니다. 이미 실행한 예약은 같은 시각에 복원해도 다시 실행되지 않습니다.

고정 타이머의 실행 횟수만으로 10만 건을 넘으면 실행 전에 `schedule.limit`을 반환합니다. 실행 중 새로 잡은 예약 때문에 한도를 초과하면 다음 타이머를 소비하기 전에 멈춥니다. 이때 오류의 `context.committed`는 `true`, `context.consumed`는 `false`입니다. `run.tick`과 `run.nextTick`을 확인한 후 같은 실행을 이어갈 수 있습니다.

## 2. 데이터 조회도 합성하기

`compileClock`의 원본 선언과 `openCatalogs`의 표, 조회 요청에도 [일반 데이터 검사](algebra.ko.md#원본-선언에서-오류-위치-찾기)를 적용합니다. 카탈로그에서는 각 행이 250,000개 값, 깊이 64의 한도를 별도로 가집니다. 예를 들어 두 번째 행의 `list`가 너무 길면 `attempt(() => openCatalogs(data))`의 오류는 `declaration.limit`이며 `path`는 `['rows', 1, 'list']`입니다. `attempt`는 `everlight-engine/result`에서 가져옵니다.

```js
import assert from 'node:assert/strict'
import data from 'everlight-engine/data/catalog.json' with { type: 'json' }
import { byIndex, byKey, follow, openCatalogs, rows } from 'everlight-engine/game-data'

const db = openCatalogs(data, 1)
const work = byKey('works', '08-romsdalen')
const front = follow(work, 'Front')
const row = db.one(JSON.parse(JSON.stringify(front)))
assert.equal(row.id, 'ValleyOpening')
assert.equal(row.duration, 16)
assert.equal(db.query(byIndex('works', 'cycle', 'sunbreak')).length, 11)
assert.equal(db.query(follow(rows('works'), 'Cycle')).length, 1)
assert.equal(db.one(front), db.collection('fronts').get('ValleyOpening'))
```

`openCatalogs(bundle, expectedVersion?)`는 형식 버전, 키, 인덱스와 참조 범위를 검사하고 복제한 행을 재귀적으로 고정합니다. 같은 객체를 여러 관계나 상속된 컬렉션에서 찾아도 동일한 인스턴스입니다. 플레이 중 바뀌는 값은 ECS 컴포넌트에 둡니다.

- `db.collection(name)`은 `count`, `get`, `tryGet`, `all`, `find(index, ...key)`와 순회를 제공합니다. 복합 키는 `byKey('loot', 'north', 2)`처럼 스키마 순서대로 넘깁니다. 각 원소의 타입이 키의 일부입니다.
- `db.query(query)`는 읽기 전용 배열을 반환하고 `db.one(query)`는 결과가 정확히 한 행인지 검사합니다. `follow`는 각 단계에서 처음 나타난 순서로 중복을 제거합니다. `db.related(nestedObject, 'Payment')`로 목록이나 사전 안의 값 객체가 가진 관계를 따라갈 수 있습니다.
- `db.expand(query, feature.declaration)`는 각 행을 `defineFeature`의 검증과 확장에 연결합니다. 결과가 엔티티라면 바로 `game(...)`과 합칠 수 있습니다. `db.expand(query, rowSchema)`를 사용하면 게임 도메인의 구체적인 타입을 얻습니다.
- Go 출력은 enum 이름을 보존합니다. `int64`, `uint64`, `decimal`은 크기와 관계없이 정확한 십진 문자열입니다. `BigInt(row.price)` 등으로 용도에 맞춰 변환하세요.
- 컬렉션, 필드와 맵에서 `__proto__` 키를 쓰면 Go는 기존 카탈로그를 보존하고 `BUNDLE_RESERVED_KEY`를 보고합니다. SDK도 이 키를 거부합니다. 행 하나의 중첩은 64단계까지, 값은 25만 개까지 허용합니다.
- 기존 웹 SDK의 `Catalog`와 `loadCatalogs(raw, declaration)`도 제공합니다. 원본 JSON의 단일 문자열 `id` 키와 지원되는 선언만 직접 읽는 경로입니다. 여러 입력 파일, 복합 키, 인덱스, 상속, 정밀 숫자에는 Go로 빌드한 `openCatalogs` 경로를 사용합니다.

## 3. 프로젝트에서 제작하고 검사하기

Node.js 24와 Go 1.26.3을 기준으로 합니다. 첫 Go 빌드는 `go.mod`, `go.sum`에 고정된 모듈을 내려받습니다. 런타임에서 완성된 JSON을 쓸 때는 Go나 외부 서비스가 필요하지 않습니다.

```sh
npm run -s game-data -- schema validate --config works/data/game-data.yaml --format json
npm run -s game-data -- validate --config works/data/game-data.yaml --scope data --format json
npm run data:build
npm run -s game:inspect -- works/data/catalog.json --query=works/data/romsdalen.query.yaml
npm --prefix examples/studio run worlds:compose
npm --prefix examples/studio run worlds:check
```

다른 프로젝트에서 Core tarball을 설치했다면 `npm exec -- everlight-data bundle --config game-data.yaml --output catalog.json`을 실행합니다. 경로는 명령을 실행하는 프로젝트 기준입니다. 설치 시 스크립트를 실행하지 않습니다. 데이터 출력을 만들 때만 Go 코드를 빌드합니다.

[프로젝트 설정](../../../works/data/game-data.yaml)의 `schema.declaration`은 `yaml` 또는 `json`입니다. `file` 또는 `files`에 선언을 나눠 두고 `input.include`로 데이터 파일을 선택합니다. 같은 버전의 객체를 합쳐 파일 간 참조를 검증합니다. [선언 문법](../../../tools/game-data/schemas/declaration.schema.json)은 편집기에서 사용할 수 있습니다.

| 원본 | 컬렉션 지정 |
| --- | --- |
| JSON, YAML | 문서의 `schemaVersion`과 최상위 컬렉션 이름 |
| CSV, TSV | `input.mappings[].entity`와 헤더 필드 이름 |
| XLS, XLSX | `input.mappings[].sheets`의 시트와 엔티티 연결 |
| SQLite | `input.mappings[].tables`의 테이블과 엔티티 연결 |

표 안의 목록과 객체는 JSON 문자열입니다. 빈 셀은 null로 읽습니다. `duration-seconds` 변환기는 `500ms`와 `2s` 형태를 처리합니다. `1s500ms`처럼 조합한 시간은 원본 문자열로 저장하고 작품의 `duration(...)`에서 해석합니다.

`bundle`은 검증 성공 후 임시 파일을 완성해 최종 파일을 교체합니다. 출력 내용이 같으면 다시 쓰지 않습니다. `--check`는 차이를 확인하고 `--dry-run`은 변경을 예고합니다. 종료 코드 0은 성공, 1은 검증 실패, 2는 옵션·파일·호스트 오류, 3은 산출물 불일치입니다. `--format json`의 `Diagnostics`에서 코드와 원본 경로, 행, 열을 읽습니다. 빌드 설정은 소유한 프로젝트의 신뢰할 수 있는 파일을 지정하세요.

### 같은 프로젝트를 Go SDK로 읽기

`npm run data:go`는 현재 설정의 `output.go`에 따라 `artifacts/game-data/fieldbook`에 Go 패키지를 생성합니다. `npm run data:go -- --check`로 재생성 없이 차이를 검사합니다. 실제 프로젝트에서는 `output.go`를 소비할 모듈 안의 디렉터리로 지정하고 [Go SDK](../../../tools/game-data/src/gamedata-go/README.md)를 해당 모듈에서 참조합니다. 카탈로그는 데이터와 관계를 Go 소스에 포함합니다. GORM을 사용하려면 `goBackend`를 `gorm`으로 설정하고 별도 출력 폴더를 지정하세요.

```go
db := fieldbook.NewFieldBook()
valley := db.Works().MustGet("08-romsdalen")
front := valley.Front()
for work := range db.FindWorksByCycle("sunbreak").All() {
    fmt.Println(work.Id(), work.Front().Duration())
}
fmt.Println(front.Id(), db.Brushes().MustGet("boot").Strokes().Len())
```

`npm run test:game-data`는 임시 모듈에서 실제 생성 코드를 컴파일합니다. Go와 TypeScript의 인덱스 순서, 정방향·역방향 관계, 좌표와 시간 값을 대조합니다.

### 도구의 접촉 시간과 위치 바꾸기

[도구 사양](../../../works/data/source/brushes.tsv)은 치수와 보폭을 미터, 속도를 m/s, 접촉 시간을 Go 형식으로 기록합니다. [접촉 예시](../../../works/data/source/strokes.yaml)는 좌표와 발 방향을 기록합니다. [두 선언의 관계](../../../works/data/schema/contacts.yaml)를 통해 부츠 한 행에서 순서가 정해진 세 발자국을 찾습니다. 3개 도구와 6개 접촉 예시가 11개 월드의 날씨 데이터와 같은 카탈로그를 사용합니다.

```sh
npm run data:build
npm run -s game:inspect -- works/deformation.compose.yaml --replay=works/deformation.replay.json --trace
npm --prefix examples/studio run demo:deformation
```

위 리플레이는 부츠로 450 N을 가한 다음 힘을 790 N으로 바꿉니다. 타이어가 0.44 m를 0.88 m/s로 이동하면 `tire.contactTime`은 0.5초입니다. 그 뒤 누름판을 0.1초 누릅니다. 힘과 시간은 같은 시뮬레이션에서 계산합니다. 실제 실험실은 이 결과에 위치와 접촉 형상을 더해 세 지면을 각각 변형합니다. 부츠의 `dwell`을 `150ms`로 바꾸면 부츠를 한 번 누르는 시간만 달라집니다.

## 4. 시나리오를 한 파일로 배포하기

[원정대 시나리오](../../../works/expedition.scenario.yaml)는 [대원 명단](../../../works/data/source/travellers.csv)에서 두 엔티티를 만들고 각 대원의 `Orders` 관계를 따라 [입력](../../../works/data/source/orders.yaml)을 찾습니다. 게임에서 한 시간은 실행 시간 1초입니다. 정찰병은 서울 오전 10시 30분, 짐꾼은 실행 4.5초에 대피합니다.

```sh
npm run -s game:inspect -- works/expedition.scenario.yaml --data=works/data/catalog.json --ir > expedition.json
npm run -s game:inspect -- expedition.json --at=2026-12-19T13:30:00+09:00 --trace
```

두 번째 명령은 시계, 시드, 확장한 게임과 시간순 입력을 내장한 파일만 사용합니다. 카탈로그나 사용자 기능의 구현을 다시 읽을 필요가 없습니다. 5.5초에 정찰병은 보온 효과가 끝나 속도가 3.2로 내려가며 `cold`를 한 번 출력합니다.

```js
import assert from 'node:assert/strict'
import { z } from 'zod'
import { clock, instant, rate } from 'everlight-engine/time'
import { defineFeature, library, component, entity, when, event, increment, ref } from 'everlight-engine/composition'
import { scenario, compileScenario, cueAt } from 'everlight-engine/scenario'

const station = defineFeature(z.strictObject({ id: z.string() }), ({ id }) =>
  entity(id, component('depth', 0), when(event('snow'), increment('depth', 3))))
const features = library({ station })
const dawn = instant('2026-12-19T08:00:00+09:00')
const base = scenario({ clock: clock(dawn, rate('1h')) }, features.use('station', {id: 'North'}))
const snow = scenario(base, cueAt('2026-12-19T10:30:00+09:00', 'snow'))
const built = compileScenario(snow, { features })
const offline = compileScenario(JSON.parse(JSON.stringify(built.ir)))
const run = offline.create()
run.advanceTo(offline.elapsedAt('2s500ms'))
assert.equal(run.read(ref('North', 'depth')), 3)
run.dispose()
const shift = offline.replay({ through: offline.elapsedAt('3s'), step: 1 })
if (!shift.ok) assert.fail(shift.error.code)
assert.deepEqual([...shift.value].map(f => f.tick), [0, 1000000, 2000000, 2500000, 3000000])
```

컴파일한 시나리오는 확정된 입력 기록을 재사용합니다. `offline.replay`에는 경과 초로 표현한 관측 설정만 넘깁니다. `offline.tryPrepare()`로 0초의 첫 명령을 처리하기 전 상태에서 시작할 수도 있습니다. [재생과 비교](algebra.ko.md#같은-기록을-여러-번-실행하기)에 사용 예가 있습니다.

카탈로그 조회에는 `scenario({clock, schemaVersion: 1}, features.from('station', rows('stations')), cuesFrom(follow(rows('stations'), 'Orders')))`처럼 선언하고 `compileScenario(source, {features, data})`에 연 카탈로그를 전달합니다. `features.from`은 행 전체를 옵션 스키마로 검증합니다. `cuesFrom`의 행은 `at`, `event`와 선택적인 `entity`, `value`, `id`를 받습니다. 시각은 경과 초, Go 기간 문자열, RFC 3339 또는 `instant` 선언입니다. 마이크로초 단위로 맞춘 뒤 같은 시각에서는 선언과 조회 순서를 유지합니다.

조회 결과가 비어 있거나 카탈로그 버전, 행, 시각 또는 이벤트가 잘못되면 원본 경로를 보고합니다. 최대 기능 호출 1,024건과 입력 4,096건은 펼친 후의 길이입니다. `npm run data:build`는 프로젝트의 `works/*.scenario.yaml`, `.yml`, `.json`을 새 데이터로 컴파일해 확인한 뒤 카탈로그를 교체합니다. [시나리오 스키마](../../schemas/scenario.schema.json)는 `everlight-engine/schemas/scenario.json`에서도 읽을 수 있습니다.

### 시나리오에서 음량과 중력 연결하기

`wire`는 게임을 아직 만들지 않은 단계에서 [신호 연결](signals.ko.md)을 묶습니다. `scenario`에 같은 이름의 묶음을 더하면 기존 선언 순서대로 이어집니다. `compileScenarioResult`가 카탈로그와 기능을 펼친 뒤 주소와 단위, 범위, 시계를 대조합니다. 등록할 기능은 호스트가 `library`로 정합니다. 기본 검사기에는 `audioMeter`와 `verticalBody`가 포함됩니다.

아래 예제는 시나리오 원문을 YAML로 출력합니다. 시계에서 30분이 지나면 실행 시간은 0.5초입니다. 같은 시각의 타이머가 끝난 뒤 진폭이 0.5로 바뀌므로 중력은 31번째 물리 틱부터 11 m/s²입니다. 1초가 되면 높이는 97.875 m입니다.

```js
import assert from 'node:assert/strict'
import { clock, instant, rate } from 'everlight-engine/time'
import { frequency, library, ref } from 'everlight-engine/composition'
import { audioMeter, verticalBody, compileMeter, compileMotion, domainFeatures } from 'everlight-engine/domains'
import { quantity, normalized, accelerationRange } from 'everlight-engine/units'
import { cadence, atTick, remap, bind, wireResult } from 'everlight-engine/signals'
import { scenarioResult, cueAt, compileScenarioResult } from 'everlight-engine/scenario'
import { declarationWriter } from 'everlight-engine/authoring'

const features = library(domainFeatures)
const physics = cadence('physics', frequency(60))
const input = cadence('recording', frequency(2))
const shape = { height: quantity('m', 100), gravity: quantity('m/s2', 4), accepts: accelerationRange(0, 20) }
const music = compileMeter(audioMeter('Music', input))
const rock = compileMotion(verticalBody('Rock', physics, shape))
const gravityFrom = source => remap(atTick(physics, source), normalized(), accelerationRange(2, 20))
const story = scenarioResult(
  { clock: clock(instant('2026-12-19T23:00:00Z'), rate('1h')) },
  features.use('audioMeter', { id: 'Music', clock: input }),
  features.use('verticalBody', { id: 'Rock', clock: physics, ...shape }),
  wireResult('Link', bind(rock.gravity, gravityFrom(music.amplitude))),
  cueAt('2026-12-19T23:30:00Z', 'amplitudeSample', { level: 0.5 }, 'Music'),
)
if (!story.ok) assert.fail(JSON.stringify(story.error))
const compiled = compileScenarioResult(story.value, { features })
if (!compiled.ok) assert.fail(JSON.stringify(compiled.error))
const offline = compileScenarioResult(JSON.parse(JSON.stringify(compiled.value.ir)))
if (!offline.ok) assert.fail(JSON.stringify(offline.error))
const run = offline.value.create()
run.advanceTo(1)
assert.ok(Math.abs(run.read(ref('Rock', 'height')) - 97.875) < 1e-9)
run.dispose()
const yaml = declarationWriter('yaml')(story.value)
if (!yaml.ok) assert.fail(JSON.stringify(yaml.error))
console.log(yaml.value)
```

`wireResult`와 `scenarioResult`는 앞에서 실패한 부품을 받으면 그 오류를 그대로 반환합니다. 연결 그룹 이름을 섞으면 `signal.group`, 같은 값을 두 번 쓰면 컴파일 시 `signal.writer`가 발생합니다. 원문에는 `wiring.bindings`와 기능 옵션이 남습니다. 배포용 `--ir`에는 연결 규칙이 일반 게임 규칙으로 포함되어 원래 기능 목록 없이 재생할 수 있습니다. 원음은 포함하지 않습니다.

```sh
npm exec -- everlight-inspect drop.scenario.yaml --at=1s --trace
npm exec -- everlight-inspect drop.scenario.yaml --ir > drop.json
npm exec -- everlight-inspect drop.json --verify
```

## 5. 재현과 호환 범위

```sh
npm run -s game:inspect -- works/expedition.compose.yaml --clock=works/expedition.clock.yaml --at=2026-12-19T10:30:00+09:00 --replay=works/expedition.replay.json
npm run -s game:inspect -- --schema=clock
npm run -s game:inspect -- --schema=query
npm run -s game:inspect -- --schema=bundle
npm run -s game-data -- schema json-schema
npm run test:time
npm run test:game-data
npm run test:consumer
```

[시계](../../schemas/clock.schema.json), [조회](../../schemas/query.schema.json), [출력](../../schemas/bundle.schema.json), [원본 선언](../../../tools/game-data/schemas/declaration.schema.json)은 `everlight-engine/schemas/clock.json`처럼 이름으로도 가져올 수 있습니다. JSON Schema로 구조를 확인한 뒤 실제 컴파일러로 시간대, 참조, 순서, 제약을 검증하세요.

Everfense `tools/game-data`의 Go 로더, 매퍼, 생성기, Go SDK와 GORM 보조 모듈을 유지합니다. `generate --target go --go-backend catalog` 또는 `gorm`도 원본 프로젝트 설정에서 사용할 수 있습니다. C# 어셈블리 입력과 Unity·Unreal 전용 코드의 실행에는 각 원본 호스트가 별도로 필요합니다. Everlight 패키지는 해당 에디터와 .NET 프로젝트를 포함하지 않습니다.
