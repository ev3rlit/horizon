import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compileModelProject } from '../packages/engine/src/modeling/project-plan'
import { sampleProfile, type SampleRun } from '../packages/engine/src/modeling/project-sampling'
import {
  projectDigest,
  readModelProjectSync,
  type ProjectLimits,
} from '../packages/engine/src/modeling/project-source'
import { problem, value } from './support/operation'

// A reusable rail sampled across rows, including the 1-cell normal halo.
function patch(compose: unknown, limits: Partial<ProjectLimits> = {}) {
  const text = JSON.stringify({
    kind: 'modeling.module',
    version: 1,
    id: 'rails',
    functions: { form: { inputs: {}, returns: 'expression', result: { compose } } },
  })
  const main = JSON.stringify({
    kind: 'modeling.project',
    version: 1,
    id: 'wall',
    seed: 1,
    library: 'workshop@4',
    inputs: { height: { type: 'length.mm', label: 'Height', min: 1, max: 10, default: 1, step: 1 } },
    values: { height: 1 },
    finishes: { coat: { binding: 'coat', version: 1 } },
    imports: { rails: './rails.json' },
    lock: {
      vocabulary: 'modeling.standard@1',
      definitions: 'everlight.modeling/4',
      modules: { 'rails.json': projectDigest(text) },
    },
    groups: [
      {
        id: 'edge',
        title: 'Edge',
        prototype: { call: 'rails.form', with: {} },
        sites: [{ site: ['a'], unit: 'mm', position: [0, 0, 0] }],
      },
    ],
  })
  const source = value(
    readModelProjectSync(
      {
        entry: 'main.json',
        files: [
          { path: 'main.json', text: main },
          { path: 'rails.json', text },
        ],
      },
      limits,
    ),
  )
  const plan = value(compileModelProject(source))
  return plan.evaluate(plan.defaults, false)
}
const sheet = (z: unknown, grid = 2) => [
  'make',
  'sheetRaw',
  'coat',
  grid,
  grid,
  ['fn', ['u', 'v'], ['list', ['*', 1000, '$u'], ['*', 1000, '$v'], z]],
]
const rail = (body: unknown, output: unknown) => ['let', [['profile', ['fn', ['s'], body]]], output]
const point = (s: unknown) => ['call', '$profile', s]
const head = (s: unknown) => ['get', point(s), 0]

test('two patch closures retain different captures and allocate distinct tuple results on every call', () => {
  const body = [
    'each',
    'lift',
    ['list', 10, 20],
    rail(
      ['list', '$lift', '$s', 0],
      sheet(['choose', ['==', point('$u'), point('$u')], -100, head('$u')]),
    ),
  ]
  const m = value(patch(body)).artifact.meshes[0]
  const heights = [...m.positions].filter((_, i) => i % 3 === 2)
  assert.deepEqual(
    heights.map((n) => Math.round(n * 1000)),
    [...Array(9).fill(10), ...Array(9).fill(20)],
  )
})

test('profile samples distinguish positive and negative zero at the branch cut', () => {
  const body = rail(['list', ['atan2', '$s', -1], 0, 0], sheet(['-', head(0), head(['neg', 0])]))
  const m = value(patch(body)).artifact.meshes[0]
  assert.ok(Math.abs(m.positions[2] * 1000 - 2 * Math.PI) < 1e-6)
})

test('repeated sheet samples charge every dynamic row even when every tuple is identical', () => {
  const profile = ['let', [['unused', ['range', 0, 2]]], ['list', 4, 0, 0]]
  const body = rail(profile, sheet(head(0)))
  assert.equal(value(patch(body, { rows: 50 })).artifact.meshes.length, 1)
  assert.equal(problem(patch(body, { rows: 49 })).code, 'model.project.limit')
})

test('repeated samples retain output effects and fail before exceeding the output budget', () => {
  const pad = ['make', 'pad', 'coat', ['list', 0, 0, 0], ['list', 10, 10, 10]]
  const body = rail(['let', [['emit', pad]], ['list', 4, 0, 0]], sheet(head(0)))
  assert.equal(value(patch(body, { outputs: 26 })).artifact.meshes.length, 1)
  assert.equal(problem(patch(body, { outputs: 25 })).code, 'model.project.limit')
})

test('the logical call budget includes repeated tuples and nested calls at different depths', () => {
  const profile = ['list', '$s', 0, 0]
  const grid = rail(profile, sheet(head('$u'), 48))
  // One outer call, then 51 x 51 point applications and as many rail calls.
  assert.equal(value(patch(grid, { totalNodes: 434 })).artifact.meshes.length, 1)
  assert.equal(problem(patch(grid, { totalNodes: 433 })).code, 'model.project.limit')
  const deeper = rail(profile, sheet(['+', head(1), ['call', ['fn', [], head(1)]]]))
  assert.equal(value(patch(deeper, { callDepth: 4 })).artifact.meshes.length, 1)
  assert.equal(problem(patch(deeper, { callDepth: 3 })).code, 'model.project.limit')
})

test('local profile reuse stops at each sheet boundary and retains logical steps at capacity', () => {
  const run: SampleRun = { depth: 2, steps: 0 }
  const grid = () => ({ remaining: 1, effects: 0, profiles: new Map() })
  let executed = 0
  const f = sampleProfile(
    run,
    (u: number, strip: number) => {
      executed++
      run.steps += 3
      return [u, strip, 1]
    },
    60,
  )
  run.grid = grid()
  const a = f(1, 2),
    b = f(1, 2)
  assert.notEqual(a, b)
  assert.deepEqual(a, b)
  assert.deepEqual([executed, run.steps], [1, 6])
  f(1, 3)
  f(1, 3)
  assert.equal(executed, 3)
  run.grid = grid()
  f(1, 2)
  assert.equal(executed, 4)
  run.grid = undefined
  f(1, 2)
  assert.deepEqual([executed, run.steps], [5, 18])
})
