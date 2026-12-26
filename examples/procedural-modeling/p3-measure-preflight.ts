import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRecordingDevice } from '../../packages/rendering/src/backend.js'
import { assets } from '../../docs/features/procedural-modeling/verification/p3-reference.mts'
import { openInspection } from './integrated-scene.js'
import { openAssetPreview, initial, read } from './p3-assets.js'
import { openPlant } from './p4-plant.js'
import { plantReplay } from './p4-plant-replay.js'
import {
  script,
  editWork,
  paired,
  bytes,
  checkResources,
  markEdit,
  emptyTargets,
  type Targets,
  type Capture,
} from './p3-measure-cost.js'

type PlantFrame = NonNullable<Capture['pose']>

export function windWork(target: Targets, tick: number, pose: Pick<PlantFrame, 'retained' | 'calls'>) {
  const calls = pose.calls.filter((c) => c.action === 'evaluate')
  const count = (use: string) => calls.filter((c) => c.use === use).length
  const { bind, weights } = pose.retained
  assert.ok([bind, weights].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 3))
  if (tick > 0) {
    assert.equal(weights, 3)
    target.binds += Math.max(3 - bind, count('part.skin@1'))
    target.resamples += count('volume.sample@1')
    target.extractions += count('volume.surface@1')
  } else
    assert.ok(
      count('part.skin@1') === 3 && count('volume.sample@1') >= 1 && count('volume.surface@1') >= 1,
    )
}

/** One CPU pass and one pass per recording backend. Never start a browser here. */
export async function recordBaseline(dir: string, previous?: string) {
  const targets = emptyTargets()
  function save(name: string, data: unknown) {
    writeFileSync(join(dir, name + '.json'), JSON.stringify(data) + '\n', { flag: 'wx' })
  }
  function load(folder: string, name: string) {
    return JSON.parse(readFileSync(join(folder, name + '.json'), 'utf8'))
  }
  for (const { id } of assets) {
    const generate = openAssetPreview(id, 'partial')
    const state = { ...initial }
    for (const row of [undefined, ...script(id)]) {
      const tick = row?.revision ?? 0
      if (row) {
        assert.equal(state[row.field], row.before)
        Object.assign(state, { [row.field]: row.value })
      }
      const start = performance.now()
      const { report, cost, target } = read(generate(state, tick))
      const ms = performance.now() - start
      const key = id + '-' + tick
      save(key, report)
      const work = editWork(cost, report, row)
      save(key + '-cpu', { tick, target, ms, cost, work })
      if (row) {
        assert.deepEqual(target, row.expected)
        markEdit(targets, row, work, 0)
      }
      if (previous) paired(load(previous, key), report)
    }
  }
  const { model, trace } = openPlant()
  const hashes: string[] = []
  const checks = plantReplay(model, (frame) => {
    const hash = createHash('sha256')
    for (const part of frame.parts) hash.update(JSON.stringify([part.id, part.color, part.solid]))
    hashes.push(hash.digest('hex'))
  })
  const invariant = {
    hashes,
    poses: checks.map(({ pixel, hit, bounds, leafGap, fruitGap, edit }) => ({
      pixel,
      hit,
      bounds,
      leafGap,
      fruitGap,
      edit,
    })),
  }
  if (previous) assert.deepEqual(JSON.parse(JSON.stringify(invariant)), load(previous, 'plant'))
  save('plant', invariant)
  save('plant-cpu', { trace, checks })
  for (const row of checks) {
    assert.ok(row.leafGap <= 1e-5 && row.fruitGap <= 1e-5)
    assert.deepEqual(
      row.pixel,
      [
        [730, 372],
        [711, 350],
        [687, 335],
      ][row.tick],
    )
    assert.equal(row.edit, 0)
    windWork(targets, row.tick, {
      calls: row.tick ? [] : trace,
      retained: { bind: row.retainedBinds, weights: row.retainedWeights },
    })
  }

  for (const compute of [false, true])
    for (const subject of ['B04', 'B05', 'plant'] as const) {
      const prefix = (compute ? 'wgsl' : 'glsl') + '-' + subject
      const device = createRecordingDevice({ compute })
      try {
        const view = await openInspection(device, subject, 'partial')
        const rows = subject === 'plant' ? [] : script(subject)
        try {
          for (let tick = 0; tick <= (subject === 'plant' ? 2 : rows.length); tick++) {
            const { observation, ...frame } = await view.draw(tick, true)
            const { geometry } = bytes(frame)
            assert.deepEqual([frame.tick, frame.frame, frame.revision], [tick, tick, tick])
            if (subject === 'plant') {
              const { pose } = frame
              assert.ok(pose && geometry > 0)
              assert.equal(pose.sample.tick, tick)
              assert.equal(pose.edit, checks[tick].edit)
              assert.deepEqual(pose.bounds, checks[tick].bounds)
              windWork(targets, tick, pose)
            } else {
              assert.ok(observation && frame.cost)
              paired(load(dir, subject + '-' + tick), observation)
              if (tick) {
                const row = rows[tick - 1]
                assert.equal(frame.field, row.field)
                markEdit(targets, row, editWork(frame.cost, observation, row), geometry)
              }
            }
            save(prefix + '-' + tick, frame)
          }
        } finally {
          const resources = view.finish()
          save(prefix + '-release', resources)
          checkResources(resources)
          assert.deepEqual(device.live, [])
        }
      } finally {
        device.dispose()
      }
    }
  return targets
}
