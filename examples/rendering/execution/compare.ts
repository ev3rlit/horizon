import assert from 'node:assert/strict'
import { battle, advance, skyFrames, tape, take } from './battle'

const end = tape.final
const clocks = Array.from({ length: 100 }, (_, i) => (i + 1) * 1000)
const modes = [
  'headless',
  'sky',
  'single',
  'reverse',
  '24',
  '60',
  '144',
  'gap',
  'fallback',
  'pause',
] as const
type Mode = (typeof modes)[number]

function verifyTime() {
  for (const targets of [[100000], clocks, [8332, 8333, 10000, 16666, 16667, 38000, 100000]]) {
    const match = battle('east')
    let last = 0
    const instants: number[][] = []
    const close = match.subscribe(({ state: s }) =>
      instants.push([s.physics, s.combat, s.ai, s.contacts, s.attacks, s.x]),
    )
    for (const [i, through] of targets.entries()) {
      const report = advance(match, i + 1, last, through)
      if (through === 100000) {
        assert.deepEqual(
          report.notices.at(-1)?.turn.map((j) => j.work),
          ['integrate', 'resolve', 'think'],
        )
        assert.deepEqual(instants.at(-1), [12, 6, 1, 2, 1, 22])
        assert.equal(advance(match, i + 1, last, through).notices.length, 0)
      }
      last = through
    }
    assert.deepEqual(instants.slice(0, 3), [
      [1, 0, 0, 0, 0, 1],
      [2, 1, 0, 2, 1, 2],
      [3, 1, 0, 2, 1, 4],
    ])
    close()
    match.dispose()
  }
  const match = battle('east', true)
  let terminal = 0
  match.subscribe((c) => {
    if (c.stopped) terminal++
  })
  assert.equal(advance(match, 1, 0, 100000).stopped, true)
  const { physics, combat, ai } = match.read().state
  assert.deepEqual([physics, combat, ai, terminal], [4, 2, 0, 1])
  match.dispose()
  const replay = battle('east')
  advance(replay, 1, 0, 10000)
  take(replay.setPaused(true))
  const saved = JSON.parse(JSON.stringify(take(replay.snapshot())))
  const restored = battle('east', false, saved)
  assert.equal(take(restored.nextDue('sim')), null)
  take(restored.setPaused(false))
  assert.equal(take(restored.nextDue('sim'))! - 10000, 6667)
  take(replay.setPaused(false))
  for (const world of [replay, restored]) advance(world, 2, 10000, 100000)
  assert.deepEqual(restored.read().state, replay.read().state)
  replay.dispose()
  restored.dispose()
}

function frames(mode: Mode) {
  if (mode === 'headless' || mode === 'gap') return [0, end]
  if (mode === 'pause') return [0, 10000, 10000, 10000, 100000, end]
  if (mode === '24' || mode === '60' || mode === '144')
    return Array.from({ length: Number(mode) / 2 + 1 }, (_, i) => Math.round((i * 1e6) / Number(mode)))
  return skyFrames
}
async function run(mode: Mode, baseline?: unknown[][]) {
  const east = battle('east'),
    west = battle('west')
  const worlds = [east, west]
  const states = worlds.map((w) => {
    const history: ReturnType<typeof w.read>[] = []
    w.subscribe((commit) => history.push(commit))
    return history
  })
  const draws = []
  if (mode !== 'headless') {
    const { sky } = await import('./sky')
    for (const w of worlds)
      draws.push(await sky(w, mode === 'single' || w === west ? 1 : 2, mode !== 'fallback'))
  }
  let last = 0,
    shown = 0
  for (const [seq, through] of frames(mode).entries()) {
    const paused = mode === 'pause' && (seq === 2 || seq === 3)
    if (mode === 'pause' && seq === 2) for (const world of worlds) take(world.setPaused(true))
    if (mode === 'pause' && seq === 4)
      for (const world of worlds) {
        take(world.setPaused(false))
        assert.equal(take(world.nextDue('sim'))! - last, 6667)
      }
    if (!paused) for (const world of worlds) advance(world, seq, last, through)
    const time = through / 1e6 + (mode === 'pause' && seq >= 2 ? Math.min(1, (seq - 1) / 2) : 0)
    for (const d of draws)
      await d.draw(seq, through, time, seq === 0 ? 0 : time - shown, mode === 'reverse')
    if (paused) assert.equal(east.read().tick, 1)
    last = through
    shown = time
  }
  const result = draws.map((d) => d.finish())
  if (frames(mode) === skyFrames)
    for (const r of result) {
      assert.deepEqual(r.completed, [1, 1, 1, 1, 5, 5])
      assert.deepEqual(r.trace, [0, 1, 2, 3, 0, 1])
    }
  assert.ok(Math.abs(east.read().state.drift - 1.5) < 1e-10)
  assert.ok(Math.abs(west.read().state.drift + 0.5) < 1e-10)
  assert.deepEqual(
    worlds.map((w) => take(w.snapshot()).state),
    [east.read().state, west.read().state],
  )
  assert.deepEqual(
    worlds.map((w) => w.read().state.slippery),
    [true, false],
  )
  assert.deepEqual(
    states.map((s) => s.length),
    [60, 60],
  )
  // Check the complete tape against closed forms, even if every mode shares a bug.
  // Run outside subscribe so an assertion cannot be converted to an observer warning.
  for (const [index, history] of states.entries()) {
    const east = index === 0
    let revision = 0
    for (const [i, commit] of history.entries()) {
      const n = i + 1
      const at = Math.floor((n * 25000 + 1) / 3)
      const { drift, ...state } = commit.state
      const wet = east && n >= 2
      assert.deepEqual([commit.tick, commit.at, commit.stopped], [n, at, false])
      assert.deepEqual(state, {
        at,
        physics: n,
        combat: Math.floor(n / 2),
        ai: Math.floor(n / 12),
        contacts: n >= 2 ? 2 : 0,
        attacks: n >= 2 ? 1 : 0,
        slippery: wet,
        speed: wet ? 2 : 1,
        x: wet ? 2 * n - 2 : n,
        wind: east ? (n >= 30 ? 4 : 2) : -1,
      })
      const displacement = east ? 2 * at + 2 * Math.max(0, at - 250000) : -at
      assert.ok(Math.abs(drift - displacement / 1e6) < 1e-10)
      const paths = [['physics', 'pose']]
      if (n <= 2) paths.push(['physics', 'contact'])
      if (n % 2 === 0) paths.push(['combat', 'state'])
      assert.deepEqual(
        commit.outputs,
        paths.map((path) => ({
          scope: { id: east ? 'east' : 'west', generation: 1 },
          source: ['battle', ...path],
          at,
          clock: 'sim',
          revision: ++revision,
        })),
      )
    }
  }
  for (const world of worlds) world.dispose()
  if (baseline) assert.deepEqual(states, baseline, mode + ' changed the committed history')
  console.log(
    mode,
    'PASS',
    JSON.stringify({
      frames: result.length ? frames(mode).length : 0,
      evaluations: result.map((r) => r.evaluations),
      ...(frames(mode) === skyFrames && { completed: result[0].completed }),
    }),
  )
  return states
}

const selected = process.argv[2] ?? 'all'
if (selected !== 'all' && !modes.some((m) => m === selected))
  throw Error('Choose all or ' + modes.join(', '))
verifyTime()
console.log('100ms, early stop, pause, restore PASS', JSON.stringify(tape))
const baseline = await run('headless')
for (const mode of modes)
  if (mode !== 'headless' && (mode === selected || selected === 'all')) await run(mode, baseline)
