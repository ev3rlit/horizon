// Join recorded times to the deterministic settlement history for the two
// village sizes. Reconstruct state only, never start a runtime or a timer.
import assert from 'node:assert/strict'
import { initial, decide } from '../../../../../examples/multi-world-runtime/lab/settlement.ts'
import { digest } from '../common.mjs'
import { canonical } from '../canonical.mjs'
import { median } from './metrics.mjs'

const entries = (v) => [v.store, ...v.people, ...v.patches, ...v.plots, ...v.traffic]
export async function counts(owners) {
  const template = initial()
  for (let tick = 1; tick <= 86; tick++) decide(template, tick, [])
  const final = owners.map(({ world: { id, generation } }, i) => {
    assert.equal(id, 'Village' + (i + 1))
    assert.equal(generation, i + 2)
    return { id, generation, tick: 86, state: structuredClone(template), log: [] }
  })
  const rows = [],
    history = []
  for (let i = 0; i < 120; i++) {
    const events = [],
      tick = 87 + i
    let active = 0,
      changed = 0
    for (const row of final) {
      const { id, state, log } = row
      const before = entries(structuredClone(state))
      if (!i) state.store.key = Number(id.slice(7))
      const decisions = []
      active += state.people.filter((p) => p.until <= tick).length
      decide(state, tick, decisions)
      changed += entries(state).filter((v, j) =>
        Object.keys(v).some((key) => v[key] !== before[j][key]),
      ).length
      log.push(...decisions)
      events.push(...decisions.map((decision) => ({ id, decision })))
      row.tick = tick
    }
    history.push(events)
    if (i >= 20) rows.push({ round: i - 19, tick, changed, active, decisions: events.length })
  }
  return {
    sync: await digest(canonical(final)),
    oracle: await digest({ history, final, observed: [] }),
    rows,
  }
}
export async function villageTable(records) {
  const lookup = new Map(),
    groups = new Map()
  for (const { slot, cfg, pair } of records) {
    if (!['worldProfile', 'worldAuto', 'sync'].includes(cfg.kind) || slot.role !== 'AB') continue
    if (cfg.kind !== 'sync' && !lookup.has(cfg.n))
      lookup.set(cfg.n, await counts(pair.A.placement.owners))
    if (!groups.has(cfg.id)) groups.set(cfg.id, [])
    groups.get(cfg.id).push({ cfg, pair })
  }
  const result = []
  for (const [id, list] of groups) {
    const { cfg } = list[0],
      input = lookup.get(cfg.n)
    assert(input, 'need matching village size')
    for (const { pair } of list)
      for (const label of 'AB') {
        if (cfg.kind === 'sync') assert.equal(pair[label].hash, input.sync)
        else assert.equal(pair[label].oracle, input.oracle)
      }
    for (const [i, counts] of input.rows.entries()) {
      const values = (label) => list.map(({ pair }) => pair[label].elapsed[i])
      const a = values('A'),
        b = values('B')
      result.push({
        id,
        ...counts,
        pairs: list.length,
        a_median_us: median(a),
        b_median_us: median(b),
        paired_delta_us: median(b.map((x, j) => x - a[j])),
        checkpoint: cfg.kind !== 'sync' && [21, 85].includes(i + 1) ? 1 : 0,
      })
    }
  }
  return result
}
