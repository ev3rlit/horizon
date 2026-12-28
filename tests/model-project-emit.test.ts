import test from 'node:test'
import assert from 'node:assert/strict'
import { linkEmit } from '../packages/engine/src/modeling/project-emit.js'
import { ProjectOutput, projectElement } from '../packages/engine/src/modeling/project-output.js'
import { projectDigest, readModelProjectSync } from '../packages/engine/src/modeling/project-source.js'
import { attempt } from '../packages/engine/src/result.js'
import { value, problem } from './support/operation.js'

const mm = (value: number) => ({ value, unit: 'mm' })
const m = (value: number) => ({ value, unit: 'm' })
const rad = (value: number) => ({ value, unit: 'rad' })
const op = (op: string, ...args: unknown[]) => ({ op, args })
const xyz = (...args: unknown[]) => op('vector.vec3', ...args)
const xyzMm = (...args: number[]) => xyz(...args.map(mm))
const gauge = { id: 'width', label: 'Width', min: 10, max: 90, step: 2, default: 30, type: 'length.mm' }
const { id, ...control } = gauge
function fixture(prototype: unknown, functions?: Record<string, unknown>) {
  const text = JSON.stringify({ kind: 'modeling.module', version: 1, id: 'parts', functions })
  const root = {
    kind: 'modeling.project',
    version: 1,
    id: 'wheel',
    library: 'workshop@4',
    seed: 7,
    lock: {
      vocabulary: 'modeling.standard@1',
      definitions: 'everlight.modeling/4',
      modules: functions ? { 'parts.json': projectDigest(text) } : {},
    },
    inputs: { [id]: control },
    values: { width: 30 },
    imports: functions ? { parts: 'parts.json' } : {},
    finishes: { paint: { binding: 'paint', version: 1 } },
    groups: [
      {
        id: 'tread',
        title: 'Tread',
        prototype,
        sites: [{ site: ['self'], position: [0, 0, 0], unit: 'm' }],
      },
    ],
  }
  const source = value(
    readModelProjectSync({
      entry: 'main.json',
      files: [
        { path: 'main.json', text: JSON.stringify(root) },
        ...(functions ? [{ path: 'parts.json', text }] : []),
      ],
    }),
  )
  const plan = linkEmit(source, prototype, ['groups', 0, 'prototype'])
  return {
    inputs: plan.inputs,
    run(preview = false) {
      let samples = 0,
        rows = 0
      const out = new ProjectOutput(preview, (cost) => {
        samples += cost.samples ?? 0
      })
      plan.run({ width: 30 }, out, (cost) => {
        rows += cost.rows
      })
      return { samples, rows, mesh: out.bake('tread').get('paint')! }
    },
  }
}

test('functions bind units and select previews, preserving row keys and declaration order', () => {
  const once = {
    inputs: { role: 'string', span: 'length.mm' },
    returns: 'prototype',
    let: { size: xyz({ input: 'span' }, mm(18), mm(3)) },
    result: { emit: [{ id: 'lug', role: { input: 'role' }, make: { box: { size: { ref: 'size' } } } }] },
  }
  const part = {
    id: 'part',
    include: { call: 'parts.block', with: { role: 'paint', span: { input: 'width' } } },
  }
  const rows = op('collection.range', 0, { quality: { preview: 1, detail: 3 } })
  const each = { id: 'around', each: rows, as: 'i', key: [{ local: 'i' }], emit: [part] }
  const plan = fixture({ emit: [each] }, { block: once })
  assert.deepEqual(plan.inputs, ['width'])
  const preview = plan.run(true),
    detail = plan.run()
  assert.equal(preview.rows, 1)
  assert.equal(detail.rows, 3)
  assert.equal(detail.mesh.faces.length, 36)
  assert.ok(Math.abs(Math.max(...detail.mesh.positions) - 0.015) < 1e-8)
  assert.deepEqual(projectElement(detail.mesh, 13), {
    key: ['around', '[1]', 'part', '["parts.json","block"]', 'lug'],
    triangle: 1,
  })
  assert.equal(
    problem(attempt(() => fixture({ emit: [{ ...each, key: ['same'] }] }, { block: once }).run())).code,
    'model.duplicateKey',
  )
})

test('sheet expressions see the halo and preserve winding and display UV when flipped', () => {
  const u = { local: 'u' },
    v = { local: 'v' }
  const x = op('math.multiply', m(1), u)
  const point = xyz(x, op('math.multiply', m(1), v), op('math.multiply', x, u))
  const surface = (flipU: boolean) =>
    fixture({
      emit: [{ id: 'skin', role: 'paint', make: { sheet: { columns: 2, rows: 2, point, flipU } } }],
    }).run()
  const regular = surface(false),
    reversed = surface(true)
  assert.equal(regular.samples, 25)
  assert.deepEqual([...regular.mesh.normals.slice(0, 3)], [0, 0, -1])
  assert.deepEqual(regular.mesh.uvs, reversed.mesh.uvs)
  assert.deepEqual([...reversed.mesh.normals.slice(6, 9)], [0, -0, 1])
})
test('metric profile and geometry outputs preserve order and reject stale roles and invalid units', () => {
  const profile = [
    [0, 0],
    [50, 0],
    [50, 50],
    [0, 50],
  ].map((pair) => pair.map(mm))
  const make = [
    { extrude: { profile, depth: mm(30), bevel: mm(1), crease: rad(0.65) } },
    { revolve: { profile, segments: 16, closed: true, crease: rad(0.6) } },
    { tube: { path: { list: [xyzMm(0, 0, 0), xyzMm(1, 0, 10)] }, radius: mm(1), segments: 6 } },
    { geometry: op('geometry.box', xyz(m(1), m(1), m(1))) },
  ]
  const emit = make.map((m, i) => ({ id: 'p' + i, role: 'paint', make: m }))
  const out = fixture({ emit }).run()
  assert.equal(projectElement(out.mesh, out.mesh.faces.length - 1)?.key[0], 'p3')
  const bad = (make: unknown, role = 'paint') =>
    problem(attempt(() => fixture({ emit: [{ id: 'x', role, make }] }).run())).code
  assert.equal(bad({ box: { size: xyz(rad(1), rad(1), rad(1)) } }), 'model.project.unit')
  assert.equal(bad(make[0], 'missing'), 'model.project.reference')
  assert.equal(bad({ eval: 'body' }), 'model.project.external')
})
