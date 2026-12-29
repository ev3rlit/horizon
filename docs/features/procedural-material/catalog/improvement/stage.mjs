// Browser entry compiled twice against the frozen and current worktrees. No readbacks
// inside a timed interval. Input is at a fixed 60 Hz, not scaled by actual frame time.
import { createRenderer, sceneHost, lookAt, planeMesh, axisRotation } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import {
  surface,
  layer,
  field,
  point,
  defineMaterial,
  createMaterialPageHost,
  createMaterialGraph,
  planMaterial,
} from '@everlight/rendering/material'
import { studio } from './examples/rendering/materials/studio'
import { paint } from './examples/rendering/materials/paint'
import { concrete } from './examples/rendering/materials/concrete'
import { catalogEntries, catalogHost, openCatalogEntry } from './examples/rendering/materials/catalog'

const size = [1920, 1080]
const clock = () => performance.now()
const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
const camera = (turn = 0, far = 0) => {
  const a = 1.13 * turn,
    d = 2.06 - 0.9 * turn + far * 3.2
  const position = [d * Math.sin(a), 0.12, d * Math.cos(a)]
  return {
    position,
    rotation: lookAt(position, [0, 0, 0]),
    fov: 0.65,
    near: 0.05,
    aperture: 11,
    shutter: 1 / 125,
    iso: 100,
  }
}
const selection = (id) => {
  const found = catalogEntries.filter((e) => e.id.includes('oak')).find((e) => e.id === id)
  if (!found) throw Error('catalog search ' + id)
  const file = openCatalogEntry(id)
  const state = createMaterialGraph({ ...catalogHost, source: file }).read()
  if (!state.valid) throw Error(JSON.stringify(state.issues))
  return { id, file, plan: state.plan, extentM: found.extentM }
}

function panels(backend, work, device) {
  let turn = 0,
    far = 0,
    rain = 0,
    wear = 0.24
  const chips = work === 'wear'
  const brush = field.smooth(
    field.add(field.coordinate('x'), field.multiply(field.coordinate('y'), 0.32)),
    0.09,
    0.27,
  )
  const atlas = chips
    ? createMaterialPageHost('wear.pages', {
        surface: surface.of({ roughness: brush }),
        extentM: [1.15, 1.15],
        interior: 64,
        border: 4,
        coarsest: 3,
        budgetBytes: 64 * 1024 * 1024,
        maxPages: 12,
        maxNewPages: 1,
        mipFilter: 'footprint',
        projection: () => ({
          uv: far ? [0, 0, 1, 1] : turn > 0.1 ? [0.25, 0.25, 0.75, 0.75] : [0, 0, 1, 1],
          pixels: far ? [96, 96] : [955, 946],
        }),
      })
    : null
  const extras = atlas ? [atlas.feature] : []
  const controls = {
    id: 'study.controls',
    inputs: { 'study.rain': () => rain, 'study.abrasion': () => wear },
  }
  const weather = field.input('study.rain'),
    amount = field.input('study.abrasion')
  const patch = atlas ? field.multiply(surface.roughness(atlas.surface), amount) : amount
  const finish = (base, i) =>
    surface.wet(
      surface.layers(
        base,
        layer(
          surface.of({
            color: i ? [0.53, 0.49, 0.4] : [0.29, 0.27, 0.23],
            roughness: i ? 0.26 : 0.93,
            metallic: i ? 0.94 : 0,
          }),
          patch,
          { softness: 0.64, follow: 0.94, rise: 0.0002 },
        ),
      ),
      weather,
    )
  const left = 'study.left',
    right = 'study.right'
  let swap = false,
    opened = [],
    stats = [],
    compiled = 0
  const selected = work === 'oak'
  let base
  if (selected) {
    const open = (id, i) => {
      const start = clock()
      const item = selection(id)
      const ms = clock() - start
      const bytes = new TextEncoder().encode(JSON.stringify(item.file)).length
      opened.push({ id, ms, bytes })
      const plan = planMaterial('coupon' + i, item.plan.surface, {
        mode: 'auto',
        capabilities: device.capabilities,
        extentM: item.extentM,
        width: 512,
        height: 512,
        samples: 4,
        visiblePixels: 955 * 946,
        frames: 600,
        budgetBytes: 32 * 1024 * 1024,
      })
      if (plan.feature) extras.push(plan.feature)
      stats.push({
        id,
        selected: plan.selected,
        bytes: plan.candidates.find((c) => c.mode === plan.selected).bytes,
      })
      return plan.surface
    }
    base = [open('black_oak_veneer', 0), open('grey_oak_veneer_02', 1)]
  } else base = [concrete(), paint()]
  const document = studio(
    'study.' + work,
    ...extras,
    defineMaterial(left, finish(base[0], 0)),
    defineMaterial(right, finish(base[1], 1)),
  )
  const world = {
    id: 'study',
    revision: 1,
    meshes: [planeMesh('patch', { width: 1.15, depth: 1.15 })],
    textures: [],
    surfaces: [
      { id: left, program: left },
      { id: right, program: right, color: [0.46, 0.12, 0.042, 1] },
    ],
    instances: [left, right].map((id, i) => ({
      id: 'patch' + i,
      surface: id,
      mesh: 'patch',
      position: [i ? 0.58 : -0.58, 0, 0],
      rotation: axisRotation([1, 0, 0], Math.PI / 2),
    })),
    lights: [
      {
        kind: 'directional',
        id: 'key',
        direction: [0.68, -0.55, -0.49],
        color: [1, 0.97, 0.92],
        illuminance: 60000,
      },
    ],
    environment: {},
  }
  const setup = { world, camera: camera(), document }
  return {
    setup,
    modules: [sceneHost(), ...(atlas ? [atlas.host] : []), controls],
    output: 'scene.resolved',
    info: { atlasBytes: atlas?.bytes ?? 0, atlasCapacity: atlas?.capacity ?? 0, opened, stats },
    async change(view, i) {
      if (i >= 120 && i < 360) {
        turn = Math.sin((Math.PI * (i - 120)) / 239)
        await view.update({ camera: camera(turn) })
      }
      if (i >= 360 && i < 480) {
        rain = (i - 360) / 119
        if ((i - 360) % 4 === 0) {
          const edit = (i - 360) / 4
          wear = 0.16 + ((edit * 17) % 53) / 100
          if (selected) {
            const next = selection(swap ? 'black_oak_veneer' : 'grey_oak_veneer_02')
            swap = !swap
            await view.update({
              world: {
                ...world,
                revision: ++compiled + 1,
                instances: world.instances.map((instance, j) => ({
                  ...instance,
                  surface: (j === 0) !== swap ? left : right,
                })),
              },
            })
            return { wear, id: next.id, steps: next.plan.steps.length }
          }
          return { wear, rain }
        }
      }
      if (i === 480 || i === 540) {
        far = i === 480 ? 1 : 0
        await view.update({ camera: camera(0, far) })
      }
    },
  }
}

function probe(pixels) {
  const { width, height, channels, data } = pixels
  const values = []
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 16; x++) {
      const offset =
        (Math.floor((height * (y + 0.5)) / 12) * width + Math.floor((width * (x + 0.5)) / 16)) * channels
      values.push(...data.slice(offset, offset + channels))
    }
  if (!values.every(Number.isFinite) || new Set(values).size < 4) throw Error('invalid image')
  return { width, height, channels, format: data.constructor.name, values }
}

globalThis.benchmark = async ({ backend, work, short }) => {
  const started = clock()
  const canvas = document.createElement('canvas')
  canvas.width = size[0]
  canvas.height = size[1]
  document.body.style.margin = '0'
  document.body.replaceChildren(canvas)
  const observations = new Map()
  const onTiming = ({ frame, gpu, missing, passes }) =>
    observations.set(frame, { gpu, missing, passes: passes.length })
  const options = { canvas, timing: true, onTiming }
  const device = await (backend === 'webgpu' ? createWebGPUDevice(options) : createWebGL2Device(options))
  const installed = clock()
  let renderer
  try {
    const scene = await prepare(backend, work, device)
    const { setup, modules, info, change, output } = scene
    renderer = createRenderer({ device, modules })
    const view = await renderer.view({ id: 'materials', ...setup, size, retain: true })
    const built = clock()
    const submit = (i) => view.render({ time: (120 + i) / 60, delta: 1 / 60 })
    submit(-120)
    await device.idle()
    const first = clock()
    const before = probe(await view.capture(output))
    // A capture takes its own submission. Time a consecutive range with no copies.
    const warm = short ? 8 : 120,
      count = short ? 48 : 600
    let sequence = 0
    const begin = device.begin.bind(device)
    device.begin = (id) => {
      sequence = id
      return begin(id)
    }
    for (let i = 1; i < warm; i++) {
      await frame()
      submit(-120 + i)
    }
    let prev = await frame()
    const frames = [],
      edits = []
    for (let n = 0; n < count; n++) {
      const i = short ? [0, 120, 299, 360, 480, 540][Math.floor(n / 8)] + (n % 8) : n
      const start = clock()
      const edit = await change(view, i)
      submit(i)
      const submitted = clock()
      const id = sequence
      const metrics = view.inspect().metrics
      const now = await frame()
      const interval = now - prev
      frames.push({
        id,
        interval,
        cpu: submitted - start,
        pages: metrics['render.material.pages.resident'],
        generated: metrics['render.material.pages.generated'],
        evicted: metrics['render.material.pages.evicted'],
        deferred: metrics['render.material.pages.deferred'],
      })
      if (edit) edits.push({ i, ...edit, cpu: submitted - start, tick: clock() - start })
      prev = now
    }
    await device.idle()
    for (let n = 0; n < 10 && !observations.has(sequence); n++) {
      device.timing()
      await frame()
    }
    if (!sequence || new Set(frames.map((f) => f.id)).size !== count)
      throw Error('missing or duplicated submission')
    const after = probe(await view.capture(output))
    if (before.values.every((v, i) => after.values[i] === v))
      throw Error('edits left the image unchanged')
    for (const f of frames)
      Object.assign(f, observations.get(f.id) ?? { gpu: null, missing: 'unreported' })
    const supports = device.capabilities.supports
    return {
      backend,
      work,
      short,
      size,
      warm,
      count,
      info,
      supports,
      execution: view.inspect().execution.submitted,
      startup: { device: installed - started, build: built - installed, submit: first - built },
      before,
      after,
      frames,
      edits,
    }
  } finally {
    renderer?.dispose()
    device.dispose()
  }
}
async function prepare(backend, work, device) {
  return ['pane', 'bottle', 'skin'].includes(work) ? optical(work) : panels(backend, work, device)
}

import {
  render,
  f32,
  input,
  feature,
  pass,
  read,
  write,
  texture,
  extent,
  lifetime,
} from '@everlight/rendering'
import {
  frame as presentation,
  present,
  simpleToneMap,
  rasterFeature,
  fieldHost,
} from '@everlight/rendering/features'
import { sceneData } from '@everlight/rendering/host'
import {
  materialTransferSampler,
  materialTransferMaps,
  materialTransferPixel,
  materialTransferPass,
  diffuseMaterialLight,
  bakeMaterial,
} from '@everlight/rendering/material'
import { catalogVariants } from './examples/rendering/materials/catalog'

// A camera-dependent optical chart. Trace a finite 3-state, 5-view light field
// once, including the spatial redistribution in skin, then resolve it at screen
// resolution. This times the actual projection path, not per-pixel ray tracing.
function optical(work) {
  const start = clock()
  const w = 24,
    h = 16
  const states = work === 'skin' ? ['balanced', 'dark', 'wet'] : catalogVariants(work)
  const span = work === 'bottle' ? 0.013 : work === 'skin' ? 0.012 : 0.06
  const poses = [0, 0.12, 0.24, 0.36, 0.48]
  const cells = []
  let reassigned = 0,
    peakReassignment = 0
  for (const state of states) {
    const source = openCatalogEntry(work, state)
    const graph = createMaterialGraph({ ...catalogHost, source }).read()
    if (!graph.valid) throw Error('optical graph ' + work)
    const tile = bakeMaterial(graph.plan.surface, {
      extentM: [span, (span * h) / w],
      width: w,
      height: h,
    })
    const at = materialTransferSampler(source.catalog.optics, tile)
    for (const t of poses) {
      const rays = Array.from({ length: w * h }, (_, i) => {
        const x = (((i % w) + 0.5) / w - 0.5) * span,
          y = ((0.5 - (Math.floor(i / w) + 0.5) / h) * span * h) / w
        return {
          x,
          y,
          ...at(i, { originM: [x - 0.25 * t, y, 0.25], direction: [t, 0, -1], incident: [1, 1, 1] }),
        }
      })
      const light = [0.0018, 0.00088, 0.00048].map((radius, c) =>
        diffuseMaterialLight(
          rays.map((r) => ({
            island: work,
            positionM: [r.x, r.y, 0],
            normal: r.normal,
            areaM2: (span / w) ** 2,
            incoming: r.paths[c].scattered,
          })),
          radius,
        ),
      )
      for (const [i, r] of rays.entries()) {
        // The slab/sphere entry normal and the screen normal need not coincide. Assign
        // escaped energy to a planar backdrop or to the environment by intersection,
        // keeping all recorded paths and all unescaped components untouched.
        const projected = r.paths.map((path) => {
          const through = path.exits.reduce((sum, e) => {
            const t = (-0.08 - e.atM[2]) / e.direction[2]
            return sum + (t > 0 && Number.isFinite(t) ? e.weight : 0)
          }, 0)
          const d = path.transmitted - through
          if (Math.abs(d) > 1e-6) reassigned++
          peakReassignment = Math.max(peakReassignment, Math.abs(d))
          if (path.reflected + d < -1e-8) throw Error('escape exceeds the light budget')
          return { ...path, reflected: Math.max(0, path.reflected + d), transmitted: through }
        })
        cells.push(
          materialTransferPixel(projected, {
            backgroundZM: -0.08,
            pixelM: span / size[0],
            incidentXYM: [r.x + t * 0.08, r.y],
            roughness: r.roughness,
            coverage: r.coverage,
            reflection: [0.42, 0.61, 0.73],
            diffusion: light.map((l) => l[i]),
          }),
        )
      }
    }
  }
  const rows = h * poses.length * states.length
  const maps = materialTransferMaps(w, rows, cells)
  const paths = ['glass.red', 'glass.green', 'glass.blue', 'glass.radiance']
  const keys = paths.map((s) => s + '.source')
  const rasters = Object.fromEntries(keys.map((k, i) => [k, maps[i]]))
  const background = 'glass.background',
    result = 'glass.projection'
  const make = (id) =>
    texture(id, { format: 'rgba16float', size: extent.output(), lifetime: lifetime.frame() })
  const image = feature(
    'optics.case',
    { category: 'test', description: 'Projected spectral transport at native screen resolution.' },
    ...[background, result, ...paths].map(make),
    pass.image('glass.showChart', {
      reads: keys.map((k, i) => read(k, { as: 'grid' + i })),
      writes: paths.map((k, i) => write(k, { as: 'plane' + i })),
      uniforms: { offset: f32(input('study.pose')) },
      program: `fn kernel(id:vec3u)->Out {
     let uv=(vec2f(id.xy)+.5)/vec2f(u.target_size.xy);
     let xy=vec2i(uv*vec2f(${w}.0,${h}.0))+vec2i(0,i32(u.offset)*${h});
     return Out(textureLoad(grid0,xy,0),textureLoad(grid1,xy,0),textureLoad(grid2,xy,0),textureLoad(grid3,xy,0));
   }`,
    }),
    pass.image('glass.sky', {
      writes: [write(background, { as: 'lines' })],
      uniforms: { angle: f32(input('study.angle')) },
      program: `fn kernel(id:vec3u)->Out{
      let uv=(vec2f(id.xy)+.5)/vec2f(u.target_size.xy);
      let k=.5+.5*cos(72.*uv.x+13.*uv.y+u.angle);
      return Out(vec4f(k,uv.y,1.-k,1.));
    }`,
    }),
    materialTransferPass('glass.resolve', {
      channels: paths.slice(0, 3),
      light: paths[3],
      background,
      output: result,
    }),
    pass.image('glass.display', {
      reads: [read(result, { as: 'image' })],
      writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
      program: 'fn kernel(id:vec3u)->Out{return Out(textureLoad(image,vec2i(id.xy),0));}',
    }),
  )
  let selected = 0,
    angle = 0
  const setup = {
    document: render.define(
      'study.' + work,
      sceneData({ textureSize: 4 }),
      presentation(),
      ...keys.map((id) => rasterFeature(id, { size: [w, rows], channels: 4 })),
      image,
      simpleToneMap(),
      present(),
    ),
    world: {
      id: 'study',
      revision: 1,
      meshes: [],
      textures: [],
      surfaces: [],
      instances: [],
      lights: [],
      environment: {},
    },
    camera: camera(),
  }
  const controls = {
    id: 'study.pose',
    inputs: { 'study.pose': () => selected, 'study.angle': () => angle },
  }
  return {
    setup,
    modules: [sceneHost(), fieldHost({ rasters }), controls],
    output: result,
    info: {
      states,
      poses,
      reassigned,
      peakReassignment,
      atlasBytes: 0,
      projectionBytes: cells.length * 64,
      cells: cells.length,
      traceAndBuildMs: clock() - start,
    },
    change(view, i) {
      if (i >= 120 && i < 360) {
        angle = (6.28 * (i - 120)) / 240
        selected = Math.round(4 * Math.sin((Math.PI * (i - 120)) / 239))
      }
      if (i >= 360 && i < 480 && (i - 360) % 4 === 0) {
        const j = (i - 360) / 4
        const state = (j + 1) % 3
        selected = state * poses.length + ((j + 1) % poses.length)
        return { state: states[state], pose: selected % poses.length }
      }
      if (i === 480 || i === 540) selected = i === 480 ? 0 : poses.length * 2 + 2
    },
  }
}
