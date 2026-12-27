import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { build } from 'esbuild'
import { car } from '../gallery/car'
import { openProject, project } from '../gallery/project'
import { control, controlAlignment } from './control'
import { buildCar } from './car'
import { studio } from './scene'
import { base } from './parts'
import { camera } from './camera'
import { pickPart } from './viewer'
import datum from '../../../docs/features/procedural-modeling/verification/v3/design/datum.json'

test('V1.4 browser control preserves the gallery wheelbase, all prototype buffers, addresses and placements', async () => {
  const original = openProject(project('car', car())).artifact
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('./control.ts', import.meta.url))],
    platform: 'browser',
    format: 'esm',
    target: 'es2023',
    write: false,
    bundle: true,
  })
  const module = (await import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  )) as typeof import('./control')
  const copy = module.control()
  assert.deepEqual(module.controlAlignment, {
    unit: 'm',
    ...datum.axes,
    origin: datum.origin,
    scale: 1,
    translation: [0, 0, 0],
    steering: 0,
  })
  assert.deepEqual(
    copy.instances.find((i) => i.part === 'frontLeftTire')!.matrix.slice(9),
    [-0.74, 0.326, 1.03],
  )
  assert.deepEqual(
    copy.instances.find((i) => i.part === 'rearLeftTire')!.matrix.slice(9),
    [-0.74, 0.326, -1.03],
  )
  const triangles = copy.instances.reduce((sum, i) => sum + i.mesh.indices.length / 3, 0)
  assert.deepEqual([copy.instances.length, copy.meshes.length, triangles], [133, 49, 14020])
  const reverted = {
    ...copy,
    instances: copy.instances.map((draw) => ({ ...draw, material: undefined })),
  }
  assert.ok(isDeepStrictEqual(reverted, original), 'only material roles may differ from the gallery')
})

test('V1.4 studio assigns production finishes to the old car without changing the camera or lights', () => {
  assert.equal(controlAlignment.unit, 'm')
  const before = control(),
    after = buildCar(base).artifact()
  const make = studio()
  const oldWorld = make(before, base, 'studio'),
    newWorld = make(after, base, 'studio')
  assert.deepEqual(oldWorld.lights, newWorld.lights)
  for (const [shot, part] of [
    ['Dgap', 'belt'],
    ['Dlamp', 'lampLeft'],
    ['Dtire', 'frontLeftRim'],
  ] as const) {
    const lens = camera(shot)
    assert.equal(pickPart(before, lens, 16 / 9, 0.5, 0.5), part)
    assert.ok(pickPart(after, lens, 16 / 9, 0.5, 0.5))
  }
  const finish = (world: typeof oldWorld, id: string) => {
    const item = world.surfaces.find((s) => s.id === 'paint/' + id)!
    const { id: _, ...data } = item
    return data
  }
  for (const [part, role] of [
    ['bonnet', 'body'],
    ['frontLeftArch', 'body'],
    ['frontLeftLip', 'body'],
    ['roof', 'ivory'],
    ['windscreen', 'glass'],
    ['lampLeft', 'lens'],
    ['frontLeftTire', 'rubber'],
    ['frontLeftRim', 'chrome'],
  ]) {
    const draw = before.instances.find((d) => d.part === part)!
    const production = after.instances.find((d) => d.material === role)!
    assert.equal(draw.material, role)
    assert.deepEqual(finish(oldWorld, draw.id), finish(newWorld, production.id))
  }
})
