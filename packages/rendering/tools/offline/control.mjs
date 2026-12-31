/** Test adapter for the compact source vocabulary in fixtures/02/control.json.
 * Resolve the actual scene, material graph, camera, sample plan, checkpoint and job.
 * This module never loads a mutation table. Preserve lower-level failures alongside
 * the pointer of the source reference which produced a runtime binding. */
import { render } from '@everlight/rendering'
import { fields, declareField } from '@everlight/rendering/features'
import { surface, field, point, materialSource, materialPrimitives } from '@everlight/rendering/material'
import {
  bindHeight,
  physicalMaterial,
  freezeFrame,
  rest,
  rayVisibility,
  pathIntegral,
  pathSamples,
  linearFilm,
  prepareTrace,
  renderFilm,
} from '@everlight/rendering/offline'
import { checkJob } from '@everlight/cinematic-production'
import { fieldNode } from '../../src/features/material/node.ts'
import { textureSampler } from '../../src/offline/texture.ts'
import { keyOf } from '../../src/offline/frame.ts'
import { fail } from '../../src/ir/fault.ts'
import { digest } from './metrics.mjs'

const paint = materialSource({
  functions: { ...materialPrimitives, 'paint@1': materialPrimitives['surface@1'] },
})
const outputRoles = {
  visibility: ['ray@1', rayVisibility],
  transport: ['surface.mis@1', pathIntegral],
  samples: [undefined, pathSamples],
  film: ['linear@1', linearFilm],
}
const angle = [0, 0, 0, 1]
const normal = [0, 0, 1]
const sources = {
  corners: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
  center: Float32Array.of(0.5, 0.5, 0),
}
const paintData = {
  'original-valid-asset': Uint8Array.of(220, 155, 118, 255),
  'other-valid-asset': Uint8Array.of(32, 113, 175, 255),
}
const at = (reason, path, needs, raw) =>
  fail(reason, path, 'Failed to link source dependency', { needs, raw })
function issue(e) {
  if (!e?.data?.code?.startsWith('render.')) throw e
  return { reason: e.data.code.slice(7), path: e.data.path, needs: e.data.context?.needs }
}
function unit(value, expected, path, needs) {
  if (value.unit !== expected)
    at('type.unit', [...path, 'unit'], needs, { expected, received: value.unit })
}
function rolePolicy(output) {
  const features = []
  for (const [name, [use, make]] of Object.entries(outputRoles)) {
    const path = ['output', name],
      opts = output[name]
    if (!opts) at('policy.missing', path, 'registered.' + name)
    if (opts.use !== use) at('policy.unknown', [...path, 'use'], 'registered.' + name, { use: opts.use })
    features.push(make(use ? {} : opts))
  }
  return render.define('control.output', features)
}
function resident(name, g) {
  const path = ['geometry', name, 'pages']
  const values = []
  for (const [i, page] of Object.keys(sources).entries()) {
    const section = sources[g.pages[i]]
    if (!section || g.pages[i] !== page) at('geometry.page', [...path, i], 'page.resident', { page })
    values.push(...section)
  }
  const indices = Uint32Array.of(0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4)
  if (g.triangles !== indices.length / 3) at('geometry.page', path, 'page.resident')
  return {
    id: name,
    positions: Float32Array.from(values),
    indices,
    normals: Float32Array.from(Array.from({ length: 5 }, () => normal).flat()),
    uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1, 0.5, 0.5),
  }
}

function makeProgram(c, name, g, asset) {
  const id = g.surface
  const value = c.materials[id]
  const sourcePath = ['materials', id],
    symbol = c.bindings[id].function
  const textures = asset
    ? [{ id: value.asset, width: 1, height: 1, encoding: 'color', pixels: asset }]
    : []
  let color
  try {
    color = textureSampler({ textures }, { id, program: id, textures: { baseColor: value.asset } })(
      [0.5, 0.5],
      0,
    ).base.slice(0, 3)
  } catch (e) {
    const raw = issue(e)
    at(raw.reason, ['assets', value.asset, 'bytes'], 'asset.bytes', raw)
  }
  const constant = value.roughness.use === 'constant@1'
  if (!constant && value.roughness.use !== 'screen.ddx@1')
    at('op.unsupported', [...sourcePath, 'roughness', 'use'], 'hit.surface')
  const options = { color, roughness: constant ? value.roughness.value : 1 }
  // Validate the requested material constructor and its independent binding via the source registry.
  function resolve(use, path, code, needs) {
    const r = paint.resolve({
      id,
      body: { version: 1, compose: [{ use, options: { as: 'surface', ...options } }] },
      out: { ref: 'surface' },
    })
    if (!r.ok) at(code, path, needs, { code: r.error.code, path: r.error.path, use })
    return r.value.surface
  }
  resolve(value.use, [...sourcePath, 'use'], 'op.unsupported', 'hit.surface')
  const base = resolve(symbol, ['bindings', id, 'function'], 'source.unknown', 'source.definition')
  const roughness = constant
    ? field.constant(value.roughness.value)
    : fieldNode('field_constant(dpdx(input.position.x))', [], { uses: ['field.values'], derives: true })
  const metal = field.slot(value.slot)
  const references = new Map([
    [name + '.rest.loss', field.multiply(rest.edgeDistance(), 2)],
    [name + '.finalPosition.y', field.coordinate('y', point.world())],
  ])
  const loss = references.get(g.height.ref)
  if (!loss) at('geometry.bounds', ['geometry', name, 'height', 'ref'], 'height.conservative')
  const coat = surface.displace(surface.with(base, { roughness, metallic: metal }), field.invert(loss), {
    gain: 0,
    amplitudeM: 0.002,
    datumM: -0.002,
  })
  return { textures, program: physicalMaterial(id, coat, { doubleSided: true }) }
}

function bind(c) {
  const policy = rolePolicy(c.output)
  const [[name, g]] = Object.entries(c.geometry)
  const material = c.materials[g.surface]
  const asset = paintData[c.assets[material.asset].bytes]
  const { textures, program } = makeProgram(c, name, g, asset)
  const gPath = ['geometry', name, 'height']
  const features = Object.entries(c.fields).map(([key, f]) => {
    unit(f.args.reach, 'm', ['fields', key, 'args', 'reach'], 'length.m')
    return declareField(
      key,
      fields.multiply(fields.input(f.input), fields.divide(fields.distance(0, 0), f.args.reach.value)),
      { slot: true, space: 'world', unit: '1', range: [0, 1], version: f.version },
    )
  })
  const lights = Object.entries(c.lights).map(([id, l]) => {
    unit(l, 'lx', ['lights', id], 'illuminance.lx')
    return {
      kind: 'directional',
      id,
      illuminance: l.illuminance,
      direction: [0, 0, -1],
      color: [1, 1, 1],
    }
  })
  const frame = freezeFrame(
    {
      size: [1, 1],
      camera: { position: [0.5, 0.5, 1], rotation: angle, near: 0.001, fov: 0.4 },
      document: render.define('panel', features, program),
      world: {
        id: 'test',
        revision: 1,
        meshes: [resident(name, g)],
        instances: [
          {
            id: name,
            position: [0, 0, 0],
            mesh: name,
            surface: g.surface,
          },
        ],
        surfaces: [{ id: g.surface, program: g.surface }],
        lights,
        environment: c.inputs,
        textures,
      },
    },
    {
      time: 0,
      maxTriangles: c.budget.triangles,
      heights: [bindHeight(g.surface, { bounds: g.height.rangeM, maxEdgeM: 1, widthM: 0.0005 })],
    },
  )
  const job = checkJob({
    schema: 'cinematic.job.1',
    source: frame.sourceKey,
    destination: 'control',
    scene: 'panel',
    view: 'left',
    api: 'cpu',
    revision: '1',
    width: 1,
    height: 1,
    frameRange: [0, 1],
    samples: c.job.samples,
    cuts: [],
  })
  if (!job.ok)
    at(job.error.code, ['job', 'samples'], 'shutter', { code: job.error.code, path: job.error.path })
  let trace
  try {
    trace = prepareTrace(frame, policy)
  } catch (e) {
    const r = issue(e)
    switch (r.reason) {
      case 'frame.input':
        at(r.reason, r.path, 'input.number', r)
        break
      case 'op.version':
        at(r.reason, [...r.path, 'version'], 'field@1', r)
        break
      case 'filter.unsupported':
        at(r.reason, ['materials', g.surface, 'roughness', 'use'], 'hit.filter', r)
        break
      case 'geometry.cycle':
        at(r.reason, [...gPath, 'ref'], 'rest.position', r)
        break
      case 'geometry.bounds':
        at(r.reason, [...gPath, 'rangeM'], 'height.conservative', r)
        break
      case 'budget.triangles':
        at(r.reason, ['budget', 'triangles'], 'geometry.budget', r)
        break
      default:
        throw e
    }
  }
  const dependencies = [
    { name: 'seed', path: ['output', 'samples', 'seed'], value: c.output.samples.seed },
    { name: 'asset', path: ['assets', material.asset, 'bytes'], value: digest(asset) },
    { name: 'build', path: ['runtime', 'precision'], value: c.runtime.precision },
  ]
  return { frame, trace, dependencies, key: keyOf('job', { trace: trace.key, dependencies }) }
}
export function snapshot(config) {
  const c = structuredClone(config)
  const { frame, trace, dependencies, key } = bind(c)
  return {
    frame,
    key,
    dependencies,
    triangles: trace.triangles,
    async run(view, store, resumeFrom, spp = c.output.samples.spp) {
      const active = c.views[view],
        epoch = active.generation
      let commits = 0
      try {
        const film = await renderFilm(trace.integrator, {
          key,
          width: 1,
          height: 1,
          spp,
          checkpoint: store,
          resume: !!resumeFrom,
          authorize: () => active.status === 'running' && active.generation === epoch,
          onProgress() {
            commits++
            if (commits === active.cancelAfter) active.generation++
          },
        })
        return { film, commits }
      } catch (e) {
        const r = issue(e)
        if (r.reason === 'resume.key' && resumeFrom) {
          const changed = dependencies.find((d, i) => resumeFrom.dependencies[i].value !== d.value)
          if (changed) at(r.reason, changed.path, changed.name + '.same', r)
        }
        if (r.reason === 'job.cancelled') at(r.reason, ['views', view], r.needs, { ...r, commits })
        throw e
      }
    },
  }
}
