# 멀티 월드 시뮬레이션 검토 재현

[설계 제안서](multi-world-reinforcement-learning.md) · [P0~P5 개발 계획](simulation-development.ko.md) · [Execution의 확정 규칙](../execution/contract.ko.md)

2026-12-26에 Node.js 24.18.0과 설치된 저장소 의존성으로 확인했다. 아래 명령은 각각 **저장소 루트**에서 실행한다. 소스를 직접 읽으므로 별도 빌드와 학습기가 필요 없다. 두 번째 실험은 개발 중인 Execution 코드가 포함된 작업 트리에서 실행했다. 배포판의 지원 범위는 [멀티 월드 공개 API](api.ko.md)를 따른다.

| 대조 실험 | 관측값 | 검증 범위 |
| --- | --- | --- |
| 생존한 쪽만 공격 가능, 양쪽 체력과 피해량 1 | 청팀 선입력 (1, 0), 적팀 선입력 (0, 1), 공동 판정 (0, 0) | 두 상태에 독립적으로 쓰는 합성 규칙과 원본 격리 |
| 4틱에 종료, 6틱에 추가 적중 | 12틱 일괄 진행은 사건 2건, 매 틱 확인은 4틱에서 사건 1건 | 기존 `step`의 동작 |
| GAS 등록 후 12틱 진행 | 실행 성공, 기존 저장 시 `world.unsupported` | 기본 속성 한 개를 가진 프로세서 |
| 10 Hz 채점, 물리 4틱째 승리 | 33,333 µs, 물리 4회, 판정 2회, 주기 채점 0회, 확정 사건 점수 102 | 첫 기한 전 종료 |
| 10 Hz 채점, 물리 12틱째 승리 | 100,000 µs, 물리 12회, 판정 6회, 주기 채점 0회, 확정 사건 점수 106 | 기한과 같은 시각에 먼저 종료 |
| 같은 12틱 동안 승패 없음 | 물리 12회, 판정 6회, 주기 채점 1회, 확정 사건 점수 6 | 정상 구간 |
| 100,000 µs까지 진행한 뒤 행동 제출 | 100,000 µs 입력 거절, 108,333 µs 입력 한 번 소비 | 닫힌 시각과 다음 틱 구별 |

## 1. 기존 WorldRuntime에서 순서, 종료, GAS 저장을 확인한다

앞의 세 결과를 고정한 시험이다. `parallel`의 두 효과가 같은 시작 상태를 읽는지 확인한다. 실제 GAS 전투의 동시 판정이나 CPU 병렬 처리량은 이 시험으로 검증할 수 없다. P1에서 GAS 저장 지원을 추가하면 기존 형식의 거부와 새 지원 형식의 성공을 구분해 검사한다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  game, entity, component, event, when, increment, guard, above, ref, parallel,
  emit, at, microseconds,
} from './packages/engine/src/composition/index.ts'
import { compileWorlds } from './packages/engine/src/worlds/index.ts'
import { AbilityRuntime, gameplay } from './packages/engine/src/gameplay/index.ts'

function openGame(game, options) {
  return compileWorlds({
    version: 1, definitions: [{ id: 'arena', game, clock: { source: 'manual', mode: 'fixed', hz: 120 } }],
  }, options).create()
}

test('동시 공격 판정과 순차 입력의 결과를 비교하고 원본이 보존되는지 확인한다', () => {
  const blue = guard(above(ref('blueHp'), 0), increment('redHp', -1))
  const red = guard(above(ref('redHp'), 0), increment('blueHp', -1))
  const live = openGame(game(entity('Duel', component('blueHp', 1), component('redHp', 1),
    when(event('blue'), blue), when(event('red'), red),
    when(event('both'), parallel(blue, red)))))
  try {
    const base = live.instantiate('arena', 'base', 71)
    live.start(base)
    const saved = live.snapshot(base)
    const hp = h => ['blueHp', 'redHp'].map(k => live.read(h, ref('Duel', k)))
    for (const [id, inputs, expected] of [
      ['firstBlue', ['blue', 'red'], [1, 0]],
      ['firstRed', ['red', 'blue'], [0, 1]],
      ['together', ['both'], [0, 0]],
    ]) {
      const branch = live.fork(saved, id)
      for (const input of inputs) live.post(branch, input)
      live.step(branch)
      assert.deepEqual(hp(branch), expected)
    }
    assert.deepEqual(live.snapshot(base), saved)
  } finally {
    live.close()
  }
})

test('기존 step(12)는 게임의 종료 출력을 자동으로 해석하지 않는다', () => {
  const live = openGame(game(entity('Battle', component('hp', 1),
    when(at(microseconds(33333)), increment('hp', -1), emit('Ended')),
    when(at(microseconds(50000)), emit('LateHit')))))
  try {
    for (const id of ['all', 'firstEnd']) {
      const h = live.instantiate('arena', id, 71)
      const outputs = []
      live.subscribe(h, ({ output }) => outputs.push(output.name))
      live.start(h)
      if (id === 'all') live.step(h, 12)
      else for (let i = 0; i < 12 && !outputs.includes('Ended'); i++) live.step(h)
      assert.equal(live.inspect(h).steps, id === 'all' ? 12 : 4)
      assert.deepEqual(outputs, id === 'all' ? ['Ended', 'LateHit'] : ['Ended'])
    }
  } finally {
    live.close()
  }
})

test('GAS 월드는 진행할 수 있고 기존 composition-v1 저장은 거부된다', () => {
  const stats = { schemaVersion: 1, kind: 'AttributeSet', id: 'Stats',
    data: { attributes: [{ id: 'Health', base: 100, min: 0 }] } }
  const content = gameplay({ definitions: [stats],
    actors: [{ id: 'Fighter', attributes: ['Stats'] }], random: 'simulation' })
  const live = openGame(content, { processors: [AbilityRuntime.processor()] })
  try {
    const h = live.instantiate('arena', 'match', 71)
    live.start(h)
    live.step(h, 12)
    assert.equal(live.inspect(h).steps, 12)
    assert.throws(() => live.snapshot(h), /world.unsupported/)
  } finally {
    live.close()
  }
})
JS
```

## 2. Execution에서 종료 직전의 사건을 채점한다

판정마다 적중 1점, 승리에 100점을 주는 검사용 규칙이다. 설계 제안서 6장의 피해량 기반 보상과 단위가 다르다. `score` 작업의 **호출 횟수**와 실행이 확정한 출력에서 **직접 합산한 점수**를 따로 검사한다. 두 시각만 진행한 뒤 같은 요청을 재개하고 마지막 통지를 두 번 전달한다. 아래 평가자는 한 월드의 한 결정만 다룬다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { frequency } from './packages/engine/src/composition/index.ts'
import { compileExecution } from './packages/engine/src/execution/index.ts'
import { openExecutionWorld } from './packages/engine/src/worlds/index.ts'

function get(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
const unit = (id, hz, reads = {}) => ({ kind: 'unit', id, clock: 'sim', when: frequency(hz), work: id, reads })
const work = (writes, inputs = {}, outputs = {}) => ({ inputs, outputs, writes, effects: [], executor: 'cpu' })
const pilot = { id: 'pilot', generation: 1 }
const tap = (at, revision) => ({ scope: pilot, source: ['tap'], clock: 'sim', at, revision })
const plan = get(compileExecution({
  version: 1, sources: { tap: { clock: 'sim', contract: 'event' } }, maps: {},
  root: { kind: 'group', id: 'arena', pause: 'inherit', inputs: { tap: { port: 'tap' } },
    outputs: {}, children: [
      unit('physics', 120),
      unit('combat', 60, { buttons: { mode: 'windowOf', from: { port: 'tap' } } }),
      unit('score', 10, { hits: { mode: 'windowOf', from: { child: 'combat', port: 'hit' } } }),
    ] },
}, {
  work: {
    physics: work(['physics']),
    combat: work(['combat', 'attacks'], { buttons: 'event' }, { hit: 'event', win: 'event' }),
    score: work(['score'], { hits: 'event' }),
  },
  contracts: { event: 'event' },
}))

function battle(endsAt) {
  return get(openExecutionWorld(plan, {
    scope: { id: 'duel', generation: 1 },
    state: { physics: 0, combat: 0, score: 0, attacks: 0 },
    sources: { tap: { scope: pilot, source: ['tap'] } },
    work: {
      physics: s => ({ state: { ...s, physics: s.physics + 1 } }),
      // 판정마다 1점짜리 적중 하나를 만들고 지정한 판정에서 승리를 확정한다.
      combat: (s, job) => ({
        state: { ...s, combat: s.combat + 1, attacks: s.attacks + job.reads.buttons.length },
        ...(s.combat + 1 === endsAt ? { outputs: ['hit', 'win'], stop: true } : { outputs: ['hit'] }),
      }),
      score: s => ({ state: { ...s, score: s.score + 1 } }),
    },
  }))
}

// 한 월드의 한 결정에 한정한 검증용 평가자. 실제 피해량을 쓰려면
// 각 Stamp에 대응하는 확정 사건의 값도 월드에서 제공해야 한다.
function scoreDecision() {
  const seen = new Set()
  let points = 0
  return report => {
    for (const notice of report.notices) {
      assert.equal(notice.receipt.status, 'committed')
      for (const stamp of notice.outputs) {
        const key = JSON.stringify([stamp.scope, stamp.source, stamp.clock, stamp.revision])
        if (seen.has(key)) continue
        seen.add(key)
        const port = stamp.source.at(-1)
        if (port === 'hit') points += 1
        if (port === 'win') points += 100
      }
    }
    if (report.pending.length || report.waiting.length) return undefined
    return points
  }
}

for (const [end, ticks, atUs, calls, total] of [
  [2, 4, 33333, 0, 102],
  [6, 12, 100000, 0, 106],
  [Infinity, 12, 100000, 1, 6],
]) {
  test('Execution에서 ' + (end === Infinity ? '일반 진행' : ticks + '틱째 승리') +
    ' 시 주기 채점과 확정 사건 채점을 비교한다', () => {
    const w = battle(end)
    try {
      const score = scoreDecision()
      const request = { clock: 'sim', seq: 1, through: 100000, inputs: [tap(8333, 1)] }
      const partial = get(w.advance({ ...request, maxTurns: 2 }))
      assert.equal(score(partial), undefined)
      const final = get(w.advance(request))
      assert.equal(final.stopped, end !== Infinity)
      const c = w.read()
      assert.equal(c.at, atUs)
      assert.deepEqual(c.state, { physics: ticks, combat: ticks / 2, score: calls, attacks: 1 })
      assert.equal(score(final), total)
      assert.equal(score(final), total)
    } finally {
      w.dispose()
    }
  })
}

test('마지막 관측 시각에 소급한 입력은 거부되고 다음 물리 틱 입력은 한 번 소비된다', () => {
  const w = battle(Infinity)
  try {
    get(w.advance({ clock: 'sim', seq: 1, through: 100000, inputs: [tap(8333, 1)] }))
    const boundary = w.read()
    const next = { clock: 'sim', seq: 2, through: 200000 }
    const late = w.advance({ ...next, inputs: [tap(100000, 2)] })
    assert.equal(late.ok, false)
    assert.equal(late.error.code, 'execution.lateInput')
    assert.deepEqual(w.read(), boundary)
    const report = get(w.advance({ ...next, inputs: [tap(108333, 2)] }))
    const consumers = report.notices.flatMap(n => n.turn)
      .filter(job => job.work === 'combat' && job.reads.buttons.length)
    assert.deepEqual(consumers.map(job => job.ticket.at), [116667])
    assert.equal(w.read().state.attacks, 2)
  } finally {
    w.dispose()
  }
})
JS
```

## 3. 함께 실행하는 회귀 시험

첫 검토에서는 당시의 회귀 시험 55개와 위 7개가 통과했다. 문서 작성 중 실행 스케줄러 등을 포함한 아래 11개 파일을 다시 실행했을 때는 회귀 시험 70개가 통과했다. 위 두 명령의 3개·4개도 따로 통과했다. 두 시점의 회귀 시험에는 같은 사례가 포함되므로 합산하지 않는다.

이 결과가 확인하는 범위는 현재 실행 경로와 작은 전투 규칙까지다. 지속형 풀, 외부 정책 학습, ONNX 추론과 대규모 처리량은 [단계별 계획](simulation-development.ko.md)에서 별도로 검증한다.

```sh
node --import tsx --test \
  tests/multi-world-clock.test.ts tests/multi-world-example.test.ts \
  tests/multi-world-snapshot.test.ts tests/multi-world-fork.test.ts \
  tests/multi-world-workers.test.ts tests/multi-world-messages.test.ts \
  tests/metrics-worlds.test.ts tests/gameplay/checkpoint.test.ts \
  tests/execution-clock.test.ts tests/multi-world-execution.test.ts \
  tests/multi-world-execution-scheduler.test.ts
```
