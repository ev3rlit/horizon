import { canonical } from './canonical.mjs'
// Exclusive reservations cannot retain both owners on the same four slots.
// Measure each owner alone on the root and record the handoff separately.
// Concurrent mode uses the actual end of the slower owner on each round.
import { asWorldPool } from 'everlight-engine/worlds'
import { openVillages, referenceVillages, confirm } from './world.mjs'
import { fieldsProbe } from './fields.mjs'
import { openTerrain, expectedTerrain } from './execution.mjs'
import { terrainAdapter, terrainExecution } from 'rendering/features/field/execution.ts'
import { createExecutionHost } from 'everlight-engine/execution'
import { now, us, check, equal, pair, take, digest, memory } from './common.mjs'
import { transport } from './transport.mjs'

async function testBusy(root, n) {
  const host = take(createExecutionHost([terrainAdapter]))
  const input = terrainExecution(
    Array.from({ length: 4 }, (_, id) => ({
      scope: { id: 'terrain' + id, generation: 1 },
      config: { id, n },
    })),
  )
  for (const workers of [2, 4]) {
    const result = await host.openExecutionBatch(input, {
      mode: 'parallel',
      placement: 'sessions',
      pool: root,
      workers,
    })
    check(!result.ok && result.error.code === 'execution.workerBusy', 'Execution reservation')
  }
  const fallback = take(await host.openExecutionBatch(input, { mode: 'auto', pool: root }))
  try {
    equal('serial', fallback.execution().selected, 'auto')
  } finally {
    await fallback.close()
  }
  equal(4, root.inspect().used, 'world still occupies four')
}
async function testReverse(root) {
  const pool = asWorldPool(root)
  try {
    let code
    try {
      pool.reserve()()
    } catch (e) {
      code = e.data?.code
    }
    equal('world.workerBusy', code, 'world reservation')
  } finally {
    await pool.close()
  }
  equal(4, root.inspect().used, 'batch still occupies four')
}
// Reproduce both reservation layouts outside all timed pairs. Observe every
// step, not only the compact summaries published during normal operation.
async function audit(cfg, villages, terrain) {
  const traces = []
  const counts = []
  for (const width of [4, 2]) {
    const port = transport(4)
    const probe = fieldsProbe()
    port.verify(true)
    probe.verify(true)
    let lab, batch
    const open = () => openTerrain({ ...cfg, kind: 'sessions', workers: width }, 'B', port, probe)
    const worlds = villages.observed
    const checkWorld = (r, i) => {
      confirm(r, villages, i + 1, 12)
      equal(worlds[i], r.shown, 'joint/village/' + width + '/' + (87 + i))
    }
    try {
      lab = await openVillages({ ...cfg, n: 12, kind: 'resident' }, 'B', port, width)
      if (width === 4) {
        await testBusy(port.root, cfg.n)
        port.reset()
        for (let i = 0; i < worlds.length; i++) {
          const start = now()
          const r = await lab.advance(i + 1, 'all')
          traces.push(port.sweep(start, now()).packets)
          checkWorld(r, i)
        }
        await lab.close()
        lab = undefined
      }
      batch = await open()
      if (width === 4) await testReverse(port.root)
      equal(port.root.inspect().used, 4, 'audit occupied')
      port.reset()
      for (let i = 0; i < worlds.length; i++) {
        const start = now()
        const [v, report] = await Promise.all([lab?.advance(i + 1, 'all'), batch.advance(i + 1)])
        traces.push(port.sweep(start, now()).packets)
        if (lab) checkWorld(v, i)
        equal(terrain.history[i], report, 'joint/execution/' + width + '/' + (i + 1))
      }
      equal(terrain.saved, await batch.save(), 'joint/checkpoint/' + width)
      const checked = port.info().verified + probe.take()
      check(checked >= worlds.length * 8, 'joint grid audit')
      counts.push(checked)
    } finally {
      await batch?.close()
      await lab?.close()
      await port.close()
    }
  }
  return { traces, proof: { grids: counts, worlds: 2 * 12 * villages.observed.length } }
}
export async function setup(cfg) {
  const { n, warm, count } = cfg
  const rounds = warm + count
  const terrain = expectedTerrain(n, 4, rounds)
  const villages = referenceVillages(12, rounds, rounds)
  const { traces, proof } = await audit(cfg, villages, terrain)
  villages.observed.length = 0
  const oracle = await digest({ terrain, villages })
  async function arm(side) {
    const port = transport(4)
    const both = side === 'B'
    const size = both ? 2 : 4
    const start = now()
    const elapsed = [],
      world = [],
      execution = [],
      timing = [],
      terrainTiming = []
    const history = [],
      ticks = [],
      summaries = []
    let lab,
      batch,
      worldFinal,
      worldTime,
      executionTime,
      handoff = 0,
      firstWorld,
      firstExecution,
      peak = memory()
    function verifyWorld(result, seq) {
      confirm(result, villages, seq, 12)
      ticks.push(result.rows[0].steps)
    }
    function verifyBatch(result) {
      history.push(result)
      summaries.push(result.rows.map((r) => r.outputs[0]))
    }
    try {
      lab = await openVillages({ ...cfg, n: 12, kind: 'resident' }, 'B', port, size)
      const worldPlacement = lab.placement
      const worldReady = now()
      if (!both) {
        await testBusy(port.root, n)
        port.reset()
        for (let seq = 1; seq <= rounds; seq++) {
          const t = now()
          const r = await lab.advance(seq)
          const end = now()
          const slice = port.sweep(t, end)
          if (seq === 1) firstWorld = us(end - t)
          if (seq > warm) {
            world.push(us(end - t))
            timing.push(slice)
          }
          verifyWorld(r, seq)
        }
        worldFinal = await lab.details()
        worldTime = now()
        await lab.close()
        lab = undefined
        equal(0, port.root.inspect().used, 'world released')
      }
      const open = now()
      batch = await openTerrain({ ...cfg, kind: 'sessions', workers: size }, 'B', port)
      const ready = now()
      if (!both) {
        handoff = us(ready - worldTime)
        await testReverse(port.root)
      }
      equal(4, port.root.inspect().used, 'root full')
      port.reset()
      for (let seq = 1; seq <= rounds; seq++) {
        const begin = now()
        let worldEnd, batchEnd
        const a = both
          ? lab.advance(seq).then((result) => {
              worldEnd = now()
              return result
            })
          : undefined
        const b = batch.advance(seq).then((result) => {
          batchEnd = now()
          return result
        })
        const [v, r] = await Promise.all([a, b])
        const end = now()
        const trace = port.sweep(begin, end)
        if (seq === 1) {
          if (both) firstWorld = us(worldEnd - begin)
          firstExecution = us(batchEnd - begin)
        }
        if (seq > warm) {
          execution.push(us(batchEnd - begin))
          if (both) {
            world.push(us(worldEnd - begin))
            timing.push(trace)
            elapsed.push(us(end - begin))
          } else {
            terrainTiming.push(trace)
            elapsed.push(world[seq - warm - 1] + us(end - begin))
          }
        }
        if (both) verifyWorld(v, seq)
        verifyBatch(r)
        if ((seq & 15) === 0) peak = Math.max(peak, memory() ?? 0)
      }
      if (both) worldFinal = await lab.details()
      const saved = await batch.save()
      equal(villages.final, worldFinal, 'joint world')
      equal(terrain, { history, saved }, 'joint terrain')
      const closing = now()
      await batch.close()
      batch = undefined
      if (both) {
        equal(2, port.root.inspect().used, 'remaining world view')
        await lab.close()
        lab = undefined
      }
      const stopped = await port.close()
      return {
        final: canonical({ history, saved, worldFinal }),
        data: {
          proof,
          elapsed,
          world,
          execution,
          timing,
          terrainTiming,
          handoff,
          oracle,
          worldPlacement,
          worldOpen: us(worldReady - start),
          batchOpen: us(ready - open),
          firstWorld,
          firstExecution,
          comparison: both ? 'shared-2+2' : 'sum-of-independent-windows',
          ticks,
          summaries,
          stopped,
          peak,
          close: us(now() - closing),
        },
      }
    } finally {
      await batch?.close()
      await lab?.close()
      await port.close()
    }
  }
  return async (order) => ({ ...(await pair(cfg, order, arm)), audit: traces })
}
