// 02: exercise existing main seams only, with a CPU recording device.
import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3, Triangle } from 'three'
import { buildCar } from '../../../../../examples/procedural-modeling/rally/car.ts'
import { base, matrix } from '../../../../../examples/procedural-modeling/rally/parts.ts'
import { camera } from '../../../../../examples/procedural-modeling/rally/camera.ts'
import { studio, documentFor } from '../../../../../examples/procedural-modeling/rally/scene.ts'
import {
  openEditor,
  profiles,
  projectSource,
} from '../../../../../examples/procedural-modeling/rally/editing.ts'
import {
  modelSurfaceAddress,
  repickModelFace,
  resolveModelSurface,
} from '../../../../../packages/engine/src/modeling/index.ts'
import {
  render,
  feature,
  module as shaderModule,
  pass,
  texture,
  extent,
  lifetime,
  read,
  write,
  sampler,
  wgsl,
} from '../../../../../packages/rendering/src/index.ts'
import { createRecordingDevice } from '../../../../../packages/rendering/src/backend.ts'
import { createRenderer, sceneHost } from '../../../../../packages/rendering/src/host/index.ts'
import {
  defineMaterial,
  skyBackground,
  reflectionProbes,
  shadowHost,
  probeHost,
  temporalResolve,
  toneMapping,
  colorGrading,
  ambientOcclusion,
} from '../../../../../packages/rendering/src/features/index.ts'
import {
  field,
  shading,
  surface,
} from '../../../../../packages/rendering/src/features/material/index.ts'

const car = buildCar(),
  artifact = car.artifact(),
  make = studio()
const world = make(artifact, base, 'studio')
const next = make(car.artifact({ ...base, revision: 1 }), base, 'studio')
const item = (id) => artifact.instances.find((i) => i.id === id)

test('one prototype has two finishes and selection owners', () => {
  const a = item('FrontMedallion'),
    b = item('RearCollar-1')
  assert.equal(a.mesh, b.mesh)
  assert.deepEqual([a.material, b.material], ['chrome', 'alloy'])
  const [x, y] = [a, b].map((i) => world.instances.find((row) => row.id === i.id))
  assert.equal(x.mesh, y.mesh)
  assert.notEqual(x.surface, y.surface)
  const values = [x, y].map((i) => world.surfaces.find((row) => row.id === i.surface))
  assert.notEqual(values[0].roughness, values[1].roughness)
})
test('an assembly hit needs the declared source placement, even with a chart', () => {
  const d = openEditor(projectSource(base), profiles())
  try {
    const model = d.read().model
    const f = item('LeftFrontFender')
    const mesh = f.mesh
    const triangle = new Triangle(
      ...Array.from(mesh.indices.slice(0, 3), (i) =>
        new Vector3().fromArray(mesh.positions, 3 * i).applyMatrix4(matrix(f.matrix)),
      ),
    )
    const n = triangle.getNormal(new Vector3())
    const ray = {
      revision: artifact.revision,
      instance: f.id,
      origin: triangle.getMidpoint(new Vector3()).addScaledVector(n, 0.0005).toArray(),
      direction: n.negate().toArray(),
    }
    const stale = repickModelFace(artifact, { ...ray, revision: artifact.revision + 1 })
    assert.equal(stale.error.code, 'model.staleDisplay')
    const hit = repickModelFace(artifact, ray)
    assert.ok(hit.ok && hit.value.surface)
    assert.equal(hit.value.part, 'LeftFrontFender')
    assert.equal(hit.value.surface.source, 'flare')
    assert.equal(modelSurfaceAddress(model, hit.value).error.code, 'model.selectionOwner')
    // A test fixture for this exact car revision. Product code must validate the whole join first.
    const mapped = modelSurfaceAddress(model, { ...hit.value, part: 'left' })
    assert.ok(mapped.ok)
    assert.ok(resolveModelSurface(model, mapped.value).ok)
    const wrong = resolveModelSurface(model, { ...mapped.value, placements: [['notThisPlacement']] })
    assert.equal(wrong.error.code, 'model.selectionOwner')
    assert.equal(item('LeftLightCover').mesh.charts, undefined)
  } finally {
    d.dispose()
  }
})

test('the current studio keeps mesh references but rebuilds equal look entries', () => {
  for (const key of ['meshes', 'lights', 'surfaces']) {
    assert.equal(world[key].length, next[key].length)
    assert.ok(world[key].length > 0)
    for (const [i, a] of world[key].entries()) {
      const b = next[key][i]
      if (key === 'meshes') assert.equal(a, b)
      else {
        assert.notEqual(a, b)
        assert.deepEqual(a, b)
      }
    }
  }
})

const document = render.define(
  'contractStudy',
  documentFor('studio'),
  render.remove('coat', 'material'),
  defineMaterial(
    'coat',
    surface.with(surface.standard(), { shading: shading.clearCoat(field.extra(0), field.extra(1)) }),
    { doubleSided: true },
  ),
  ambientOcclusion(),
  reflectionProbes({ count: 1, size: 64, faces: 2, bounces: 2 }),
  render.remove('resolve.bilinear', 'feature'),
  temporalResolve(),
  render.remove('toneMapping.simple', 'feature'),
  colorGrading(),
  toneMapping(),
)
const probes = [{ id: 'studio', position: [3, 1.4, 2.8], minimum: [-5, 0, -5], maximum: [5, 4, 5] }]
for (const compute of [false, true])
  for (const replace of [false, true]) {
    test('probe work with identical look, compute=' + compute + ' replace=' + replace, async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules: [sceneHost(), shadowHost(), probeHost()] })
      try {
        const view = await renderer.view({
          id: 'rally',
          document,
          world: { ...world, probes },
          camera: camera('Bfront'),
          size: [320, 180],
          jitter: true,
        })
        const faces = []
        try {
          for (let i = 0; i < 9; i++) {
            if (i)
              await view.update({ world: { ...(replace && i % 2 ? next : world), revision: i, probes } })
            view.render({ time: i / 60, delta: 1 / 60 })
            faces.push(view.inspect().metrics['render.probes.faces'] ?? 0)
          }
          assert.deepEqual(faces, replace ? [2, 2, 2, 2, 2, 2, 2, 2, 2] : [2, 2, 2, 2, 2, 2, 0, 0, 0])
        } finally {
          view.dispose()
        }
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    })
  }

// A tiny dummy resource proves the upload and graph edges, not HDR conversion or pixels.
const withInput = render.define(
  'externalLightStudy',
  document,
  render.remove('garage.sky', 'feature'),
  render.remove('sky.background', 'feature'),
  skyBackground({ sun: false }),
  feature(
    'study.sky',
    { category: 'sky', description: 'External light input probe.' },
    texture('study.radiance', {
      description: 'Two test texels.',
      format: 'rgba16float',
      size: extent.fixed(2, 1),
      lifetime: lifetime.external(),
    }),
    pass.host('study.upload', {
      operation: 'study.upload',
      description: 'Supply test data.',
      writes: [write('study.radiance', { mode: 'modify' })],
    }),
    shaderModule('study.sky', {
      description: 'Read one of two texels by direction.',
      fills: 'sky.radiance',
      reads: [read('study.radiance', { as: 'study_sky' })],
      samplers: { study_sample: sampler() },
      code: wgsl`
    fn sky_radiance(d:vec3f,roughness:f32)->vec3f{
      return textureSampleLevel(study_sky,study_sample,vec2f(select(0.25,0.75,d.x>0.0),0.5),0.0).rgb;
    }`,
    }),
  ),
)
for (const compute of [false, true])
  test('external linear texture on sky.radiance, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    let writes = 0
    const host = {
      id: 'study.sky',
      operations: {
        'study.upload': (ctx) => {
          const state = ctx.state('view', () => ({ generation: null }))
          const next = ctx.generation('study.radiance')
          if (state.generation === next) return
          ctx.writeTexture(
            'study.radiance',
            { x: 0, y: 0, layer: 0, width: 2, height: 1 },
            new Uint16Array([0, 0, 0, 15360, 15360, 15360, 15360, 15360]),
          )
          state.generation = next
          writes++
        },
      },
    }
    const renderer = createRenderer({ device, modules: [sceneHost(), shadowHost(), probeHost(), host] })
    try {
      const view = await renderer.view({
        id: 'rally',
        document: withInput,
        world: { ...world, probes },
        camera: camera('Bfront'),
        size: [320, 180],
        jitter: true,
      })
      try {
        for (let i = 0; i < 2; i++) {
          view.render({ time: i / 60, delta: 1 / 60 })
          const ran = view
            .inspect()
            .passes.filter((x) => x.state === 'ran')
            .map((x) => x.pass)
          assert.ok(ran.includes('sky.background'))
          assert.equal(ran.includes('lighting.sky'), i === 0)
        }
        assert.equal(writes, 1)
      } finally {
        view.dispose()
      }
    } finally {
      renderer.dispose()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  })
