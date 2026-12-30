// Untimed three-way differential verification of every public tick. A shared
// stock/batch declaration needs only one original P0 series. No wall times.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { conditions } from './conditions.mjs'
import { meters, meterProject, dist } from './fixtures.mjs'
import { digest, equal } from './common.mjs'
import { readCondition } from './verify.mjs'
import { campaigns } from './campaign.mjs'

const [stage, ...filter] = process.argv.slice(2)
if (existsSync(join(dist, 'active.lock'))) throw Error('Do not compete with measurements')
const m = await meters(stage)
function compare(a, b, label) {
  if (!isDeepStrictEqual(a, b)) equal(a, b, label)
}
function endpoint(cfg, project, which) {
  const compile = which === 'P0' ? m.legacy : m.compileWorlds
  const world = compile(
    project,
    which === 'explicit' ? { optimizations: { batchBroadcast: true } } : {},
  ).create()
  const h = world.instantiate('line', 'Line')
  world.start(h)
  const target = cfg.exclude === 'target' ? world.entity(h, 'Meter0') : undefined
  const log = cfg.exclude === 'record' ? world.record(h) : undefined
  let game
  return {
    step() {
      if (target) world.post(h, 'sample', 1, target)
      else world.post(h, 'sample', 1)
      const receipt = world.step(h)
      const inspected = world.inspect(h)
      const { simulation, ...saved } = world.snapshot(h)
      const { game: ir, ...state } = simulation
      if (!game) game = ir
      else assert.equal(ir, game)
      return { receipt, inspected, saved, state }
    },
    finish() {
      const record = log?.finish()
      const stats = which === 'P0' ? undefined : world.profile(h).broadcasts
      return { record, stats }
    },
    close: () => world.close(),
  }
}
function verifyRows(inspected, cfg, tick) {
  const { values, steps, pending } = inspected
  assert.equal(steps, tick)
  assert.equal(pending, 0)
  for (let i = 0; i < cfg.n; i++) {
    const prefix = 'Meter' + i + '.'
    if (!cfg.adds) {
      assert.equal(values[prefix + 'x'], i + 2 * tick)
      assert.equal(values[prefix + 'fuel'], 10000 - tick)
      assert.equal(values[prefix + 'score'], i + 10000 + tick)
    } else {
      const delta =
        cfg.exclude === 'target' && i !== 0
          ? 0
          : cfg.exclude === 'division'
            ? 1.5
            : cfg.exclude === 'effects'
              ? 2
              : cfg.adds
      const reading = cfg.exclude === 'dependency' ? tick + Number(i > 0) : i + tick * delta
      assert.equal(values[prefix + 'reading'], reading)
      assert.equal(values[prefix + 'double'], 2 * reading)
    }
  }
}
const evidence = []
const all = conditions('meter', 'node')
for (const cfg of all) {
  if (cfg.kind === 'batch') continue
  if (filter.length && !filter.includes(cfg.id)) continue
  const project = meterProject(m, cfg)
  const lanes = ['P0', 'stock', ...(cfg.adds ? ['explicit'] : [])].map((k) => endpoint(cfg, project, k))
  const count = cfg.warm + cfg.count
  let final
  try {
    for (let tick = 1; tick <= count; tick++) {
      const reference = lanes[0].step()
      verifyRows(reference.inspected, cfg, tick)
      for (let i = 1; i < lanes.length; i++)
        compare(reference, lanes[i].step(), cfg.id + '/' + i + '/' + tick)
      final = reference
    }
    const [{ record }, stock, explicit] = lanes.map((l) => l.finish())
    compare(record, stock.record, 'stock recording')
    assert.equal(stock.stats.scalar, count)
    if (explicit) {
      compare(record, explicit.record, 'explicit recording')
      assert.equal(explicit.stats.batch, cfg.exclude ? 0 : count)
      assert.equal(explicit.stats.scalar, cfg.exclude ? count : 0)
    }
    const { steps, values } = final.inspected
    const hash = await digest({ steps, values, state: final.state })
    const ids = [cfg.id]
    if (cfg.kind === 'stock' && cfg.adds) ids.push(cfg.id.replace('stock', 'batch'))
    for (const id of ids)
      for (const host of ['node', 'web']) {
        const doc = readCondition('A', host, id).report
        assert.equal(hash, doc.pairs[0].A.hash, 'timed vs untimed ' + id)
      }
    evidence.push({
      ids,
      hash,
      steps,
      rows: cfg.n * count,
      lanes: lanes.length,
      recorded: record?.replay.inputs.length,
    })
    console.log(stage, cfg.id, count, lanes.length, hash.slice(0, 10))
  } finally {
    for (const lane of lanes) lane.close()
  }
}
if (!filter.length) {
  assert.equal(evidence.length, 15)
  const dir = join(import.meta.dirname, 'diagnostics')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, stage + '-meter.json')
  const text = JSON.stringify({ stage, source: campaigns[stage].source, evidence }, null, 2) + '\n'
  if (existsSync(path)) assert.equal(readFileSync(path, 'utf8'), text)
  else writeFileSync(path, text, { flag: 'wx' })
}
