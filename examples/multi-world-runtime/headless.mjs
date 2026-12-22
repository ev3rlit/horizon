import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { compileWorlds, diffWorlds, evaluateWorlds } from 'everlight-engine/worlds'
import { nodeWorldPool } from 'everlight-engine/worlds/node'

const source = parse(await readFile(new URL('./project.yaml', import.meta.url), 'utf8'))
const plan = compileWorlds(source)
const runtime = plan.create()
const pool = nodeWorldPool(2)
const report = { seed: 71, outputs: [] }
try {
  const game = runtime.instantiate('battle', 'game', report.seed)
  const preview = runtime.instantiate('preview', 'preview', report.seed)
  const ui = runtime.instantiate('menu', 'ui', report.seed)
  const roles = { battle: game, preview, menu: ui }
  for (const edge of plan.ir.routes) runtime.connect(edge.id, roles[edge.from], roles[edge.to])
  runtime.subscribe(game, ({ output }) => report.outputs.push(output))
  for (const world of runtime.list()) runtime.start(world)
  const advance = (frames) => {
    for (let i = 0; i < frames; i++) assert.deepEqual(runtime.advance(1 / 60), [])
  }
  advance(120)
  runtime.pause(game)
  const paused = runtime.snapshot(game)
  runtime.post(ui, 'choose', 2)
  advance(60)
  assert.equal(runtime.inspect(preview).values['Knight.helm'], 2)
  assert.deepEqual(runtime.snapshot(game), paused)
  report.time = { game: runtime.inspect(game).time, preview: runtime.inspect(preview).time }
  runtime.post(preview, 'confirm')
  advance(6)
  assert.equal(runtime.inspect(game).pending, 1)

  // Carry a request across a JSON boundary into a completely new owner.
  const pending = JSON.parse(JSON.stringify(runtime.snapshot(game)))
  const independent = plan.create()
  try {
    const replica = independent.restore(pending, 'restored')
    independent.resume(replica)
    runtime.resume(game)
    advance(120)
    for (let i = 0; i < 120; i++) independent.advance(1 / 60)
    runtime.pause(game)
    independent.pause(replica)
    assert.deepEqual(diffWorlds(runtime.snapshot(game), independent.snapshot(replica)).changes, [])
    assert.equal(report.outputs.filter((o) => o.name === 'equipped').length, 1)
  } finally {
    independent.close()
  }

  const saved = runtime.snapshot(game)
  const moves = ['attack', 'defend'].map((id) => ({
    id,
    replay: { steps: 60, inputs: [{ step: 0, event: id }] },
  }))
  const serial = await evaluateWorlds(plan, saved, moves)
  const parallel = await evaluateWorlds(plan, saved, moves, { pool })
  assert.deepEqual(parallel.results, serial.results)
  assert.deepEqual(runtime.snapshot(game), saved)
  report.moves = parallel.results.map(({ inspection: { values } }, i) => ({
    action: moves[i].id,
    thread: parallel.runs[i].thread,
    hp: values['Knight.hp'],
    foe: values['Knight.foe'],
  }))
  assert.notEqual(report.moves[0].hp, report.moves[1].hp)

  const record = runtime.record(game)
  runtime.post(game, 'defend')
  runtime.step(game, 60)
  const { initial, replay, requests } = record.finish()
  const result = runtime.replay(initial, replay)
  assert.deepEqual(result.requests, requests)
  assert.deepEqual(result.snapshot.simulation, runtime.snapshot(game).simulation)
  report.replay = replay
} finally {
  runtime.close()
  await pool.close()
}
report.final = runtime.stats()
assert.ok(Object.values(report.final).every((n) => n === 0))
assert.equal(pool.inspect().length, 0)
console.log(JSON.stringify(report, null, 2))
