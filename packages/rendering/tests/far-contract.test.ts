import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { library, defineFeature } from '../../engine/src/composition/index'
import { render, compileSource } from '../src'
import { createRecordingDevice } from '../src/backend'
import { far, farCalls, checkFrame } from '../src/features'
import lit from './gpu/geometry-lit.scene'
const options = {
  sampling: { id: 'field', seed: 4083, spatial: 'blue', temporal: 'fixed', sequence: 'rank.v1' },
  coverage: { id: 'leaves', mode: 'hashed', mip: 'area', samples: 'field' },
  appearance: {
    id: 'canopy',
    material: 'standard',
    normals: 'slopeMoments',
    micro: 'normal',
    samples: 'field',
    lighting: 'importance',
    glints: true,
  },
  group: {
    id: 'grove',
    source: 'valley.trees',
    appearance: 'canopy',
    coverage: 'leaves',
    proxy: true,
    protect: 'silhouette',
    errorPx: 0.75,
    maxCoverDelta: 0.02,
    maxLightDelta: 0.03,
  },
  voxel: { id: 'branches', group: 'grove', brick: 8, directions: 64 },
  impostor: { id: 'crowns', group: 'grove', texels: 128, layers: 2 },
  clipmap: {
    id: 'land',
    source: 'ground',
    appearance: 'canopy',
    stepM: 0.125,
    levels: 13,
    quads: 256,
    errorPx: 0.75,
  },
  frame: { cellM: 128, maxLeaf: 512, history: 'off', transition: 'step', frames: 0, samples: 'field' },
} as const
const calls = library({ ...farCalls, 'base@1': defineFeature(z.strictObject({}), () => lit.document) })
for (const compute of [true, false])
  test('T0 far composition / source / native policy ' + compute, () => {
    const dev = createRecordingDevice({ compute })
    try {
      const caps = dev.capabilities
      const compose = [
        { use: 'base@1', options: {} },
        ...Object.entries(options).map(([k, options]) => ({ use: 'far.' + k + '@1', options })),
      ]
      const input = {
        kind: 'rendering.source',
        id: 'valley',
        version: 1,
        contract: 'frame',
        program: { version: 1, compose },
      }
      const out = compileSource(JSON.stringify(input), calls, caps)
      if (!out.ok) throw Error(JSON.stringify(out.error))
      const direct = render.define(
        'valley',
        lit.document,
        far.sampling(options.sampling),
        far.coverage(options.coverage),
        far.appearance(options.appearance),
        far.group(options.group),
        far.voxel(options.voxel),
        far.impostor(options.impostor),
        far.clipmap(options.clipmap),
        far.frame(options.frame),
      )
      assert.equal(render.hash(direct), render.hash(out.value.document))
      const plan = render.compile(render.parse(render.serialize(direct)), caps)
      assert.equal(plan.far?.roles.length, 8)
      assert.equal(plan.work?.policy.resolution, 'native')
      assert.equal(plan.far?.requiredSources.length, 3)
      assert(plan.far?.uses.some((u) => u.form === 'trianglePage'))
      const fallback = render.compile(direct, caps, {
        mode: 'reference',
        resolution: 'native',
        trace: 'off',
      })
      assert(!fallback.passes.some((p) => p.pass.id === 'far.compact'))
      assert(fallback.passes.some((p) => p.pass.id === 'far.surface'))
      const tiled = () =>
        render.compile(direct, caps, {
          mode: 'forced',
          resolution: 'native',
          trace: 'off',
          force: {
            work: JSON.stringify(['far.frame', 'host', 'far.surface', 'gbuffer.albedo']),
            route: 'tiles',
          },
        })
      if (compute) assert(tiled().passes.some((p) => p.pass.id === 'far.traceBricks'))
      else assert.throws(tiled)
      assert.throws(() =>
        render.compile(
          render.define(
            'valley',
            direct,
            render.override(far.group({ ...options.group, protect: 'individual' })),
          ),
          caps,
        ),
      )
      assert.throws(() =>
        render.compile(
          render.define('valley', direct, far.voxel({ ...options.voxel, id: 'duplicate' })),
          caps,
        ),
      )
      assert.throws(() =>
        render.compile(
          render.define(
            'valley',
            direct,
            render.override(far.appearance({ ...options.appearance, material: 'unknown' })),
          ),
          caps,
        ),
      )
      assert.throws(() =>
        render.compile(
          render.define(
            'valley',
            direct,
            render.override(far.frame({ ...options.frame, history: 'local' })),
          ),
          caps,
        ),
      )
      const invalid = render.parse(render.serialize(direct))
      const detached = invalid.features.find((f) => f.id === 'far.frame')!
      const policy = invalid.features.find((f) => f.id === 'far.group.grove')!
      assert.throws(() =>
        render.compile(
          {
            ...invalid,
            features: invalid.features.map((f) =>
              f === detached ? { ...f, implementations: policy.implementations } : f,
            ),
          },
          caps,
        ),
      )
      const edited = render.define(
        'valley',
        direct,
        render.override(far.group({ ...options.group, source: 'coast.trees' })),
      )
      assert.notEqual(render.hash(direct), render.hash(edited))
      assert.equal(
        render.hash(direct),
        render.hash(render.define('valley', edited, render.override(far.group(options.group)))),
      )
      const bad = compileSource(
        {
          ...input,
          program: {
            version: 1,
            compose: [...compose, { use: 'far.remove@1', options: { role: 'coverage', id: 'leaves' } }],
          },
        },
        calls,
        caps,
      )
      assert(!bad.ok)
      assert.equal(bad.error.context.use, 'far.group@1')
      assert(
        !checkFrame(direct, caps, { mode: 'auto', trace: 'off', resolution: 'adaptive' as 'native' }).ok,
      )
      assert.throws(() => far.frame({ ...options.frame, cellM: 3 }))
      assert.throws(() => far.coverage({ ...options.coverage, unrelated: 1 } as typeof options.coverage))
    } finally {
      dev.dispose()
    }
  })
