import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cost, distribution, quality, type Capture, type Cost } from './stats'
import type { Mask } from './masks'
import { route } from './route'

test('submission p95 excludes warmup, does not fabricate missing samples and detects duplicate identities', () => {
  const rows: Cost[] = Array.from({ length: 300 }, (_, seq) => {
    const cycles = [8, 8, 8, 2].map((hz) => {
      const done = Math.ceil((Math.floor((seq * hz) / 60) * 60) / hz)
      return [done, done, 0] as const
    })
    return {
      seq,
      bytes: 500,
      patches: 4,
      cascades: 0,
      cycles,
      light: [],
      shadowReads: [],
      center: 0,
      revision: 1,
      weather: 1,
      z: 0,
      prepareMs: 1,
      submitMs: 2,
      idleMs: 500,
      requestMs: 501,
      interval: 510,
      timing: {
        gpu: seq < 60 ? 490 : seq - 59,
        missing: null,
        passes: [],
        submissions: [seq + 1],
        upload: 512,
      },
    }
  })
  assert.equal(cost(rows).gpu?.p95, 228)
  assert.ok(cost(rows).pass)
  for (let i = 0; i < 7; i++) {
    rows[100 + i].timing!.gpu = null
    rows[100 + i].timing!.missing = 'expired'
  }
  const altered = cost(rows)
  assert.equal(altered.pass, false)
  assert.deepEqual(altered.halves, [113, 120])
  assert.deepEqual(altered.missing, { expired: 7 })
  rows[250].timing!.submissions = [250]
  assert.throws(() => cost(rows), /Invalid measurement/)
  assert.throws(() => distribution([]), /absent/)
  assert.throws(() => distribution([NaN, 0]), /Invalid/)
})

test('the two stationary periods are independent and all three reveal ages are compared at their own time', () => {
  const masks: Mask[] = [],
    base: Capture[] = [],
    rows: Capture[] = []
  for (let seq = route.warm; seq < 300; seq++) {
    const held = seq < 120 || seq >= 240
    const mean = seq >= 240 ? 40 : 10
    const age = seq % 3
    masks.push({ seq, edges: [[1, 'box', 0.03]], still: held ? [0] : [], reveals: [[2, 'post', age]] })
    const frame = { seq, cycles: [], light: [], shadowReads: [], bytes: 10, cascades: 0, patches: 1 }
    base.push({
      ...frame,
      values: { edges: [1], still: held ? [mean] : [], reveals: [seq], layers: [] },
    })
    rows.push({
      ...frame,
      values: {
        edges: [2],
        still: held ? [mean + (seq % 2 ? 2 : -2)] : [],
        reveals: [seq + age],
        layers: [],
      },
    })
  }
  const result = quality(rows, base, masks)
  assert.equal(result.deviation, 2)
  assert.deepEqual(
    result.byAge.map((d) => d.p95),
    [0, 1, 2],
  )
  assert.equal(result.revealed.p95, 2)
  assert.equal(result.edges.p95, 1)
  rows[104].values.reveals = []
  assert.throws(() => quality(rows, base, masks), /Different samples/)
})
