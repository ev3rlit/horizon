import assert from 'node:assert/strict'
import {
  compareMaterial,
  type MaterialVote,
  type MaterialObservation,
} from '@everlight/rendering/material'
import { materialFixture, fullSet } from './material.js'
import { captures } from './reference.mjs'

export const mockVotes: MaterialVote[] = Array.from({ length: 24 }, (_, i) => ({
  reviewer: 'mock-' + i,
  choice: i < 12 ? 'generated' : 'reference',
  still: true,
  motion: true,
}))

export function checker(reversed = false) {
  const map = Float32Array.from({ length: 32 * 32 * 3 }, (_, i) =>
    Number(Math.floor(i / 3) % 32 >= 16 !== reversed),
  )
  return { width: 32, height: 32, diffuse: map, directional: map, hdri: map }
}

function inspect(input: MaterialObservation, shape: 'plane' | 'sphere') {
  const full = fullSet(input)
  return { ...full, captures: captures(full, shape, input.coverage) }
}

export function neutralShift() {
  const { reference, candidate, edit } = materialFixture()
  const offset = edit([
    {
      op: 'add',
      use: 'displace@1',
      as: 'shift',
      options: {
        from: { ref: 'material', port: 'value' },
        amount: 0.5,
        amplitudeM: 0,
        gain: 1,
        datumM: -0.001336,
      },
    },
    { op: 'output', as: 'shift' },
  ])
  for (const key of ['normal', 'roughness', 'metallic', 'color'] as const)
    assert.deepEqual(candidate.samples[key], offset.samples[key])
  assert.notDeepEqual(candidate.samples.heightM, offset.samples.heightM)
  return (shape: 'plane' | 'sphere') => {
    const target = inspect(reference, shape),
      a = inspect(candidate, shape),
      b = inspect(offset, shape)
    const before = compareMaterial(target, a),
      after = compareMaterial(target, b)
    assert.ok(before.emss !== null && after.emss !== null && before.emss < after.emss)
    assert.ok(before.diagnostics.heightQ !== undefined && after.diagnostics.heightQ !== undefined)
    assert.ok(before.diagnostics.heightQ > after.diagnostics.heightQ)
    let visited = 0,
      changed = 0
    assert.deepEqual(a.captures.mask, b.captures.mask)
    for (const lamp of ['diffuse', 'directional', 'hdri'] as const) {
      const map = a.captures[lamp]
      assert.ok(map.some((v) => v > 0))
      for (let i = 0; i < a.captures.mask.length; i++)
        if (a.captures.mask[i]) {
          visited++
          if ([0, 1, 2].some((c) => map[3 * i + c] !== b.captures[lamp][3 * i + c])) changed++
        }
    }
    return { before, after, visited, changed, base: a.captures, shift: b.captures }
  }
}
