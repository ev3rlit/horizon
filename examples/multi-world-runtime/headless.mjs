import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { runtime, world, event, snapshot, random, sequence } from 'everlight-engine'
import { diffWorlds, evaluateWorlds } from 'everlight-engine/worlds'
import { nodeWorldPool } from 'everlight-engine/worlds/node'

const source = parse(await readFile(new URL('./project.yaml', import.meta.url), 'utf8'))
const report = { seed: 71, outputs: [] }
const game = world.ref('game'),
  preview = world.ref('preview'),
  ui = world.ref('ui')
const project = runtime.from(
  source,
  world.instance(game.id, 'battle', random.seed(report.seed)),
  world.instance(preview.id, 'preview', random.seed(report.seed)),
  world.instance(ui.id, 'menu', random.seed(report.seed)),
)
const plan = runtime.compile(project)
const session = runtime.run(plan, {
  onOutput: (message) => {
    if (message.world.id === game.id) report.outputs.push(message.output)
  },
})
const live = runtime.host(session)
const pool = nodeWorldPool(2)
const inspect = (target) => runtime.query(session, world.inspect(target))
const capture = (target) => runtime.execute(session, snapshot.capture(target))
try {
  const advance = (frames) => {
    for (let i = 0; i < frames; i++)
      assert.deepEqual(runtime.execute(session, runtime.advance(1 / 60)), [])
  }
  advance(120)
  runtime.apply(session, world.configure(game, world.paused()))
  const paused = capture(game)
  runtime.execute(session, event.post(ui, 'choose', 2))
  advance(60)
  assert.equal(inspect(preview).values['Knight.helm'], 2)
  assert.deepEqual(capture(game), paused)
  report.time = { game: inspect(game).time, preview: inspect(preview).time }
  runtime.execute(session, event.post(preview, 'confirm'))
  advance(6)
  assert.equal(inspect(game).pending, 1)

  // Carry a request across a JSON boundary into a completely new owner.
  const pending = JSON.parse(JSON.stringify(capture(game)))
  const independent = runtime.run({ ...project, instances: [], routes: [] })
  try {
    const replica = world.ref('restored')
    runtime.execute(
      independent,
      snapshot.restore(pending, world.instance(replica.id, 'battle', world.running())),
    )
    runtime.apply(session, world.configure(game, world.running()))
    advance(120)
    for (let i = 0; i < 120; i++) runtime.execute(independent, runtime.advance(1 / 60))
    runtime.apply(session, world.configure(game, world.paused()))
    runtime.execute(independent, world.pause(replica))
    assert.deepEqual(
      diffWorlds(capture(game), runtime.execute(independent, snapshot.capture(replica))).changes,
      [],
    )
    assert.equal(report.outputs.filter((o) => o.name === 'equipped').length, 1)
  } finally {
    runtime.close(independent)
  }

  const saved = capture(game)
  const moves = ['attack', 'defend'].map((id) => ({
    id,
    replay: { steps: 60, inputs: [{ step: 0, event: id }] },
  }))
  const serial = await evaluateWorlds(runtime.core(plan), saved, moves)
  const parallel = await evaluateWorlds(runtime.core(plan), saved, moves, { pool })
  assert.deepEqual(parallel.results, serial.results)
  assert.deepEqual(capture(game), saved)
  report.moves = parallel.results.map(({ inspection: { values } }, i) => ({
    action: moves[i].id,
    thread: parallel.runs[i].thread,
    hp: values['Knight.hp'],
    foe: values['Knight.foe'],
  }))
  assert.notEqual(report.moves[0].hp, report.moves[1].hp)

  const record = live.record(inspect(game).handle)
  runtime.execute(session, sequence(event.post(game, 'defend'), world.step(game, 60)))
  const { initial, replay, requests } = record.finish()
  const result = live.replay(initial, replay)
  assert.deepEqual(result.requests, requests)
  assert.deepEqual(result.snapshot.simulation, capture(game).simulation)
  report.replay = replay
} finally {
  runtime.close(session)
  await pool.close()
}
report.final = live.stats()
assert.ok(Object.values(report.final).every((n) => n === 0))
assert.equal(pool.inspect().length, 0)
console.log(JSON.stringify(report, null, 2))
