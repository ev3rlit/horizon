import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cells, gradientOf, random } from '../../../../packages/rendering/tests/material-reference'
import { referenceCells } from './gravel-reference'

// Inputs to cells_find before selection. Keep each measured footprint from
// WebGPU: the second cell size becomes visible in the first window at 720p.
const observations = [
  {
    frame: 0,
    xy: [113, 148],
    seed: 300 as const,
    place: [-1.092362403869629, -0.7620294094085693, 6.244572162628174],
    width: 0.052557673305273056,
    first: [-17, -12, 95],
    second: [-17, -13, 96],
  },
  {
    frame: 6,
    xy: [263, 140],
    seed: 300 as const,
    place: [4.149884223937988, -0.5544304847717285, 5.231103420257568],
    width: 0.052560534328222275,
    first: [63, -9, 80],
    second: [64, -9, 80],
  },
  {
    frame: 0,
    xy: [454, 594],
    seed: 310 as const,
    place: [-1.0846045017242432, -0.7626218795776367, 6.252612590789795],
    width: 0.013147716410458088,
    first: [-53, -37, 300],
    second: [-53, -36, 300],
  },
  {
    frame: 6,
    xy: [1581, 843],
    seed: 300 as const,
    place: [4.150338172912598, -0.5552966594696045, 5.236316204071045],
    width: 0.012411832809448242,
    turn: [
      [1.3782259225845337, -0.2554335296154022, -0.15632733702659607],
      [0, 1, 0],
      [0.3782259523868561, -0.2554335296154022, 0.8436726331710815],
    ],
    first: [63, -9, 80],
    second: [64, -9, 80],
  },
]
function near(actual: number, expected: number) {
  assert(Math.abs(actual - expected) <= 1e-5, actual + ' vs ' + expected)
}

for (const { frame, xy, seed, place, width, turn, first, second } of observations) {
  test(
    'Visible ground at ' + xy.join(',') + ' frame ' + frame + ' matches the 125-cell reference',
    () => {
      const point = {
        place,
        width,
        seed: 0,
        size: [1024, 1024, 1024],
        cell: [0, 0, 0],
        turn: turn ?? [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ],
      }
      const spacing = seed === 300 ? 0.065 : 0.0208
      const actual = referenceCells(point, seed)
      assert.deepEqual(actual.id, first)
      assert.deepEqual(actual.second, second)
      const p = place.map((v) => Math.fround(v * Math.round(1024 / spacing)) / 1024)
      const expected = cells(p, seed, 0.85)
      for (const [id, observed, distance] of [
        [first, actual.nearest, expected.distance],
        [second, actual.next, expected.distance + 2 * expected.edge],
      ] as const) {
        const jitter = random(id, seed)
        const vector = p.map((v, i) => v - id[i] - 0.5 - (jitter[i] - 0.5) * 0.85)
        vector.forEach((v, i) => near(observed[i], v))
        near(Math.hypot(...vector), distance)
        near(observed[3], distance)
      }
      const t = Math.max(0, Math.min(1, (width / spacing - 0.3) / 0.6))
      const shown = 1 - t * t * (3 - 2 * t)
      near(actual.shown, shown)
      near(actual.edge, shown * expected.edge + (1 - shown) * 0.0987)
      const gradient = gradientOf((q) => cells(q, seed, 0.85).edge, p)
      actual.gradient.forEach((value, i) => {
        const transformed = gradient.reduce((v, delta, j) => v + point.turn[j][i] * delta, 0)
        near(value, (transformed * shown) / spacing)
      })
    },
  )
}
