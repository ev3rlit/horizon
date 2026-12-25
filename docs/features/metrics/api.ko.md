# 메트릭 공개 API

[실행 예제](../../../examples/metrics/headless.mjs) · [반응형 컨텍스트 API](../reactive-context/api.ko.md)

게임의 확정된 사건을 시간별로 세려면 `everlight-engine/metrics`를 사용한다. 현재 인벤토리처럼 원본 행만으로 답할 수 있는 질문은 `rows.derive`로 계산한다. 표시 문구나 여러 화면의 합계는 [반응형 컨텍스트](../reactive-context/api.ko.md)에서 만든다.

저장소에서 `npm run sample:metrics`를 실행하면 퀘스트 수락, 보상 수령, 롤백, 레드닷, 전투와 실행 시간 측정을 한 번에 검증한다. 아래 TypeScript 블록은 각각 독립적이다. 패키지를 설치한 프로젝트에서 한 블록을 `example.mts`로 저장하고 Node.js 24로 `node example.mts`를 실행한다.

## 1. 같은 처치 수에서 두 진행도 구하기

`compileMetrics`가 선언을 복사하고 검증한다. `plan.create(owner)`로 만든 세션마다 저장 공간과 시계가 독립적이다. `scope`는 소유 범위의 종류이며 `owner`는 그 범위 안의 식별자다. 무기를 바꿔도 진행도가 이어지도록 조회할 때는 지역과 몬스터만 지정한다.

```ts
import assert from 'node:assert/strict'
import {
  compileMetrics, counter, increment, mark, type MetricProgram,
} from 'everlight-engine/metrics'

const kills = counter('combat.kills', { labels: ['monster', 'region', 'weapon'] })
const forest = { monster: 'goblin', region: 'forest' }
const program = {
  version: 1, clock: 'simulation', scope: 'player', instruments: [kills],
  views: [
    { id: 'total', metric: kills.id, op: 'sum', labels: forest },
    { id: 'quest', metric: kills.id, op: 'increase', labels: forest, since: 'accepted' },
  ],
  alerts: [{ id: 'done', view: 'quest', when: 'atLeast', threshold: 30, once: true }],
} satisfies MetricProgram
const plan = compileMetrics(program)
const player = plan.create('Ranger')
const hunt = (weapon: string, n: number) => increment(kills, { ...forest, weapon }, n)

assert.equal(player.read('quest'), null)
player.commit(0, [hunt('sword', 18), mark('accepted', 1), hunt('bow', 12)])
assert.equal(player.baseline('quest')?.total, 18)
assert.deepEqual(player.values, { total: 30, quest: 12 })

const restored = plan.restore(JSON.parse(JSON.stringify(player.snapshot())))
const events: string[] = []
restored.observe(update => events.push(...update.events.map(e => e.id)))
restored.commit(1_000_000, [hunt('bow', 18)])
restored.commit(2_000_000, [hunt('bow', 1)])
assert.deepEqual(events, ['done'])
assert.equal(restored.lastEvent('done')?.generation, 1)
assert.equal(restored.lastEvent('done')?.value, 30)
restored.commit(3_000_000, [mark('accepted', 2)])
assert.equal(restored.read('quest'), 0)
player.dispose()
restored.dispose()
```

### 기록 단위

| 선언과 쓰기 | 한 레이블 조합에 남는 값 |
| --- | --- |
| `counter`와 `increment(metric, labels, amount)` | 0 이상의 안전한 정수 증분을 합산한다. 생략한 증분은 1이다. 합계가 안전한 정수 범위를 넘으면 거부한다. |
| `gauge`와 `setGauge(metric, value, labels)` | 마지막으로 확정된 값이다. |
| `histogram`과 `observe(metric, value, labels)` | 마지막 값, 개수, 합계, 최소·최대, 구간별 건수다. 상한은 엄격히 증가해야 한다. 상한이 10·20이면 각 표본은 10 이하, 10 초과 20 이하, 20 초과 중 한 칸에만 들어간다. |
| `summary`와 `observe(metric, value, labels)` | 마지막 값과 개수, 합계, 최소·최대를 남긴다. 구간 분위수는 별도로 보존한 원본 표본에서 구한다. |

- 쓰기는 선언한 레이블을 모두 제공한다. 값은 비어 있지 않은 문자열이다. 조회에서 생략한 차원은 모두 포함한다. 고유 플레이어나 월드 핸들은 레이블에 넣지 않는다.
- `series(id)`는 레이블별 현재 행, `history(id)`는 시간순 원본 표본이다. 카운터의 이력에는 매번 늘어난 양이 들어간다. 두 결과 모두 `rows.where`, `rows.groupBy` 등 [기존 집계](../../../packages/engine/src/composition/aggregation.ts)의 입력으로 쓸 수 있다.
- `maxSeries`는 계측기별 레이블 조합 수로 기본 1,024개다. `retention` 기본값 0은 이력을 저장하지 않으므로 `history`를 호출하면 오류가 난다. 보존 기간을 지정하면 `maxSamples` 기본 16,384개가 모든 레이블에 공통으로 적용된다. 기존 표본을 먼저 만료시킨 뒤 한도를 검사한다. 공간이 부족하면 쓰기 묶음 전체를 거부한다.
- `mark(name, generation)`은 순서상 앞선 쓰기까지 포함한 누적값을 저장한다. 같은 이름을 공유하는 모든 `since` 질의가 갱신된다. 세대 번호는 1부터 시작할 수 있는 양의 정수이며 재수락할 때 이전보다 커야 한다. 수락 전에는 `null`, 수락 직후에는 0이다.

## 2. 게임 출력과 화면 연결

게임 규칙이 출력한 수치와 메트릭 쓰기를 `metricProcessor().declare`로 연결한다. `compileGame`에 직접 붙일 때는 같은 등록을 `{ processors: [book] }`으로 전달한다. `compileWorlds`는 저장된 선언으로 표준 수집기를 다시 구성하므로 워커에서도 같은 입력을 재생한다.

```ts
import assert from 'node:assert/strict'
import { at, emit, entity, game, seconds, when } from 'everlight-engine/composition'
import { compileContexts } from 'everlight-engine/context'
import { bindMetricContext, counter, metricProcessor } from 'everlight-engine/metrics'
import { compileWorlds } from 'everlight-engine/worlds'

const book = metricProcessor()
const combat = game(
  entity('Mage',
    when(at(seconds(10)), emit('hit', 100)),
    when(at(seconds(12)), emit('hit', 50)),
  ),
  book.declare({
    owner: 'arena',
    program: {
      version: 1, clock: 'simulation', scope: 'world',
      instruments: [counter('damage', { retention: 5 })],
      views: [{ id: 'dps', metric: 'damage', op: 'rate', window: 5 }],
      recordings: [{ view: 'dps', retention: 30 }],
    },
    collectors: [{ output: 'hit', write: { kind: 'increment', metric: 'damage', value: 'output' } }],
  }),
)
const runtime = compileWorlds({
  version: 1, definitions: [{ id: 'combat', game: combat, clock: { hz: 10 } }],
}).create()
const world = runtime.instantiate('combat', 'A')
const reader = runtime.metrics(world)
const screens = compileContexts({
  version: 1, inputs: [{ id: 'hud.dps', type: 'number', default: 0, persistence: 'transient' }],
}).create()
const hud = screens.open({ id: 'hud', kind: 'screen' })
const connection = bindMetricContext(reader, hud, [{ view: 'dps', key: 'hud.dps' }])

runtime.start(world)
runtime.advance(14.9)
runtime.pause(world)
runtime.advance(60)
assert.equal(hud.read('hud.dps'), 30)
assert.equal(reader.nextTick, 15_000_000)
runtime.resume(world)
runtime.advance(0.1)
assert.equal(hud.read('hud.dps'), 10)
runtime.advance(2)
assert.equal(hud.read('hud.dps'), 0)
assert.deepEqual(reader.recording('dps').map(p => p.value), [0, 20, 30, 10, 0])
connection.dispose()
screens.dispose()
runtime.close()
```

- 수집기는 `output` 이름과 선택한 `entity`를 실제 규칙의 출력 목록과 대조한다. 같은 출력에 여러 쓰기를 선언하면 배열 순서로 실행한다. `increment`의 기본 증분은 1이다. 출력의 수치를 더하려면 `value: 'output'`을 명시한다. `set`과 `observe`의 값, `mark`의 `generation`은 기본적으로 출력 수치를 사용한다.
- `atomic` 안에서 기록을 거부하면 해당 블록의 ECS 쓰기도 취소한다. `sequence`에서 이미 성공한 앞 단계는 유지된다. 한 번의 출력 전달에 속한 표본과 같은 시점의 만료를 함께 판정한다. 같은 틱에 별도로 실행한 두 `send`는 각각 확정된다.
- `simulation.processor(book)`과 `runtime.metrics(handle, name)`은 읽기 전용이다. 기본 이름은 `Metrics`다. 여러 플레이어를 한 게임에 넣을 때는 서로 다른 프로세서 이름과 소유자, 출력 엔티티를 지정한다. `samples: [{ view: 'dps', component: 'power', empty: 0 }]`를 추가하면 `simulation.readSample(ref('Metrics', 'power'))`로도 읽을 수 있다.
- `runtime.metrics`에는 해당 런타임이 발급한 월드 또는 장면 배치 핸들을 넘긴다. 복사한 핸들, 교체된 세대, 격리된 예측 월드의 실시간 구독은 거부한다. 예측 결과는 `replay`와 `evaluateWorlds`의 저장본으로 비교한다. 외부 코드로 등록한 프로세서는 기존 월드 저장 제약을 따른다.
- `subscribe(view, fn)`은 값이 바뀔 때 `(현재값, 이전값)`을 전달한다. `observe(fn)`은 `tick`, `changed`, `previous`, `values`, `events`를 묶어 전달한다. 두 구독 모두 초기값은 직접 읽는다. 반환된 함수를 호출하면 구독이 끝난다.
- `bindMetricContext`는 처음 연결할 때 현재 값을 읽고 변경된 묶음마다 `scope.apply`를 한 번 호출한다. 대상은 단위가 맞는 `frame` 시점의 `transient` 입력이다. 숫자 입력에 미정 값이 올 수 있으면 `empty`를 지정한다. `null`을 그대로 표시하려면 단위 없는 `json` 입력을 쓴다. `profile`과 `tick` 입력은 거부한다.
- 화면을 닫거나 원본을 폐기하면 연결도 해제된다. `connection.dispose()`로 먼저 끊을 수도 있다. 월드 교체나 롤백 뒤에는 새 읽기 객체에 다시 연결한다. 표시값을 월드 저장본에 복제하지 않도록 이 예제는 화면용 컨텍스트를 따로 연다.

## 3. 시간 구간, 통계와 파생값

설정의 `retention`, `window`, `offset`, `cooldown`은 **초** 단위다. 세션의 `tick`과 `nextTick`은 **정수 마이크로초**다. 시각은 뒤로 갈 수 없다. `simulation`은 게임의 시계를 따르고 `wall`은 호스트가 단조 증가하는 시각을 공급한다. `wall` 세션은 게임 프로세서로 연결하거나 게임 저장본으로 내보낼 수 없다.

```ts
import assert from 'node:assert/strict'
import { call, read } from 'everlight-engine/context'
import { compileMetrics, gauge, histogram, observe, setGauge } from 'everlight-engine/metrics'

const frame = histogram('frame', { unit: 'ms', buckets: [8, 16, 33], retention: 10 })
const telemetry = compileMetrics({
  version: 1, scope: 'engine', clock: 'wall',
  instruments: [frame, gauge('queued'), gauge('workers')],
  views: [
    { id: 'p99', metric: 'frame', op: 'quantile', quantile: 0.99, window: 10 },
    { id: 'jobs', metric: 'queued', op: 'max' },
    { id: 'capacity', metric: 'workers', op: 'max' },
  ],
  derived: [{
    id: 'load', whenPositive: 'capacity', value: call('per', read('jobs'), read('capacity')),
  }],
}).create('editor')

telemetry.commit(0, [observe(frame, 8), observe(frame, 16), setGauge('queued', 12), setGauge('workers', 0)])
assert.equal(telemetry.read('load'), null)
telemetry.commit(1_000, [observe(frame, 25), setGauge('workers', 3)])
assert.equal(telemetry.read('load'), 4)
assert.equal(telemetry.read('p99'), 25)
telemetry.advanceToTick(10_001_000)
assert.equal(telemetry.read('p99'), null)
telemetry.dispose()
```

`window`를 지정하면 현재 틱 `t`에서 **(t − offset − window, t − offset]** 구간의 쓰기를 읽는다. `retention`은 `window + offset` 이상이어야 한다. `window`를 생략하면 카운터와 게이지의 레이블별 현재 행을 읽는다. 히스토그램과 요약의 통계 질의에는 `window`가 필요하다.

| 연산 | 구하는 값 | 입력이 없을 때 |
| --- | --- | --- |
| `sum`, `count` | 선택된 값의 합, 선택된 행 또는 표본의 수 | 0 |
| `min`, `max`, `avg` | 최소, 최대, 산술평균 | `null` |
| `increase` | 카운터의 구간 증분 합 또는 `since` 기준값 이후의 증가량 | 구간은 0, 수락 전은 `null` |
| `rate` | 카운터 구간 증분 합을 설정한 초 수로 나눈 값 | 0 |
| `delta` | 모든 레이블을 지정한 한 게이지의 구간 마지막 값에서 첫 값을 뺀 값 | `null`, 한 표본이면 0 |
| `quantile` | 0~1의 `quantile`과 표본 수를 곱해 올림한 순위의 값, 최소 순위 1 | `null` |
| `variance`, `stddev` | 모집단 분산과 그 제곱근 | `null` |

`derived`는 컨텍스트의 수식과 단위 검사를 재사용한다. `whenPositive`가 가리키는 값이 없거나 0 이하이면 결과는 `null`이다. 순환 참조, 알 수 없는 키, 표현할 수 없는 단위 조합은 거부한다. `viewUnit(plan.ir, key)`로 결과 단위를 확인한다.

`commit(tick, writes)`는 지정한 시점의 최종값을 한 번 계산한다. 중간 시점의 변화나 알림도 필요하면 `advanceToTick(tick, writes)`로 이동한다. 도착 전에 만나는 각 예약을 차례로 확정하며 도착 시각의 만료는 전달한 쓰기와 합친다. 도착 시각에 실패해도 이미 처리한 이전 시각은 유지된다. 게임 프로세서는 시뮬레이션의 예약 기능을 사용한다.

`recordings`에 등록한 질의와 파생값은 초기값과 이후 변경점만 보관한다. `recording(view)`는 `{ tick, value }` 배열을 반환한다. `null`은 관측 공백이다. 보존 시간이나 `maxSamples` 한도에 도달하면 오래된 변경점부터 비운다. 기본 한도는 질의당 4,096개다. 이 차트 기록은 원본 이력과 독립적이며 게임 판정의 입력으로 쓰지 않는다.

## 4. 확정, 알림과 복원

`above`는 이전 값이 기준 이하이고 새 값이 기준을 초과할 때, `atLeast`는 이전 값이 기준 미만이고 새 값이 기준 이상일 때 발생한다. 첫 유효 값은 비교 기준이 된다. `null` 이후에도 기준을 다시 잡는다. 수락 기준값이 새로 잡힌 `increase`는 같은 묶음 안에서 0부터 비교한다. `once`는 한 번만 허용하고 `cooldown`은 마지막 발생 뒤 지정한 시간 동안 재발행을 제한한다. `since` 질의에 직접 연결한 규칙은 새 세대에서 다시 시작한다.

| 상황 | 처리 방법 |
| --- | --- |
| 잘못된 선언이나 쓰기 | `compileMetricsResult`, `tryCommit`, `tryRestore`가 반환한 `ok`와 오류의 `code`, `path`를 확인한다. 확정 전 거부 시 해당 묶음의 기준값·이력·누적값을 유지한다. |
| 화면 또는 알림 실패 | `error.context.committed`가 참이면 화면 연결을 고쳐 `sync()`하거나 다시 연결한다. 처치 입력을 재전송하면 중복 집계된다. 월드 구독 오류는 `runtime.diagnostics()`에 남는다. 알림 도중 같은 세션에 쓰는 요청은 거부한다. |
| 저장과 복원 | `snapshot()`을 JSON으로 저장한다. 선언, 소유자, 시각, 만료분의 누적값, 남은 표본, 기준값, 마지막 알림과 차트 변경점을 포함한다. 구독과 예약은 저장하지 않는다. 복원 시 원본 표본에서 질의와 다음 예약을 다시 만든다. |
| 완료와 보상 | `lastEvent(id)`는 `id`, `generation`, `sequence`, `tick`, `value`를 제공한다. 권한이 있는 게임 규칙에서 현재 세대의 완료와 수령 이력을 확인한 뒤 수령을 확정한다. 화면 구독은 표시만 맡는다. |

[실행 예제](../../../examples/metrics/headless.mjs)의 `forestHunt`는 `rows.rules`에서 완료 세대를 읽고 수령 상태를 게임과 함께 저장한다. 롤백으로 완료 이전으로 돌아가면 같은 사건이 다시 발생할 수 있다. 외부 지급처는 캠페인·플레이어·퀘스트·세대의 조합을 고유 키로 사용한다. 예제의 `Map`은 한 프로세스에서만 유지된다. 실제 지급 서비스는 재시작 뒤에도 같은 키가 중복 처리되지 않도록 지급 내역과 키를 함께 영속화해야 한다. 저장본의 구조 검사는 서버의 권한 확인을 대신할 수 없다.

## 5. 검증과 배포

| 명령 | 확인하는 내용 |
| --- | --- |
| `npm run test:metrics` | 쓰기 거부와 복구, 시간 구간의 전체 재계산 대조, 구독, 퀘스트, 월드 교체와 워커 재생 |
| `npm run sample:metrics` | 설치 경로와 같은 공개 API로 보상 중복 방지, 세 화면, 전투와 실제 실행 시간 수집 |
| `npm run test:schemas` | Go 검증기로 JSON 선언과 저장본의 허용·거부 사례 검사 |
| `npm run test:consumer` | 격리 설치한 패키지에서 이 문서의 TypeScript 예제와 실행 예제 확인 |
| `npm run bench:metrics` | 같은 피해 기록을 1천·4천·1만 6천 건씩 입력하고 만료시키는 5회 측정의 중앙값 |

표준 스키마는 [선언](../../schemas/metrics.schema.json), [쓰기](../../schemas/metricWrite.schema.json), [수집기](../../schemas/metricCollector.schema.json), [화면 연결](../../schemas/metricBindings.schema.json), [저장본](../../schemas/metricSnapshot.schema.json)으로 나뉜다. 배포 파일에서는 `everlight-engine/schemas/metrics.json`과 같은 경로로 읽는다. 레이블 일치, 시간 정밀도, 순환 참조, 보존 기간처럼 여러 필드를 함께 봐야 하는 검사는 컴파일 단계에서 수행한다.
