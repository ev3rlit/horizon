import assert from 'node:assert/strict'
import { test } from 'node:test'
import { read } from '../improvement/reference.mjs'
import { checkRound, summarize } from './interaction.mjs'

test('retain the three separate p95 values from the existing roughness benchmark', () => {
  const record = read(new URL('../improvement/sphere-webgpu.json', import.meta.url))
  const values = summarize(record, { api: 'webgpu', id: 'concrete_wall_005', micro: false })
  assert.deepEqual(
    Object.values(values).map((v) => Number(v.toFixed(1))),
    [16.7, 67.6, 499.9],
  )
  const altered = structuredClone(record)
  altered.observations[1].summary.complete = 1
  assert.throws(() => summarize(altered, { api: 'webgpu', id: 'concrete_wall_005', micro: false }))
})

test('a detail latency reading requires one input change, a new display and a complete 2K round', () => {
  const initial = [0, 7, 0, 11]
  let values = initial
  const edits = Array.from({ length: 30 }, (_, i) => {
    const index = [0, 2, 1, 3][i % 4]
    const wanted = (i + 1) / 40
    values = values.with(index, wanted)
    return {
      index,
      wanted,
      values,
      beforeRevision: 2 * i + 1,
      afterRevision: 2 * i + 3,
      backend: 'webgl2',
      firstSize: 48,
      first: 40,
      complete: 300 + i,
    }
  })
  const round = {
    labels: ['밝기 잔무늬 강도', '밝기 잔무늬 간격', '법선 요철 깊이', '법선 요철 간격'],
    initial,
    edits,
    frames: Array(600).fill(16),
    firstLoad: 100,
    summary: { frame: 16, first: 40, complete: 328 },
  }
  const check = (v) => checkRound(v, 'webgl2', true)
  assert.deepEqual(check(round), round.summary)
  for (const alter of [
    (v) => v.edits[10].values[2]++,
    (v) => v.edits[5].beforeRevision++,
    (v) => (v.edits[6].afterRevision = v.edits[6].beforeRevision),
    (v) => (v.edits[0].firstSize = 0),
    (v) => (v.edits[3].backend = 'cpu'),
    (v) => v.edits.pop(),
    (v) => v.frames.shift(),
  ]) {
    const changed = structuredClone(round)
    alter(changed)
    assert.throws(() => check(changed))
  }
})
