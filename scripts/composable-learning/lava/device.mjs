import { render } from '@everlight/rendering'
import { frame, surfaces } from '@everlight/rendering/features'
import { createRenderer, sceneData, sceneHost } from '@everlight/rendering/host'
import {
  planMaterial,
  materialSeedHost,
  materialPairBake,
  materialSpatialTile,
  restoreMaterialGraph,
  materialPrimitives,
} from '@everlight/rendering/material'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import * as a from 'everlight-engine/observation/analysis'

const host = { functions: materialPrimitives, environment: { 'room@1': '1', 'finish@1': '1' } }
const height = a.input('height', { quantity: 'height', unit: 'm' })
const rough = a.input('roughness', { quantity: 'ratio', unit: 'normalized' })
const query = a.request(a.profile({ linked: a.correlation(a.pair(height, rough)) }))
const now = () => performance.now()
const check = (ok, why) => {
  if (!ok) throw Error(why)
}
const digest = async (p) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', p)))
    .map((x) => x.toString(16).padStart(2, '0'))
    .join('')

async function openBake(device, bundle, dimensions, kind, source) {
  const start = now()

  const state = restoreMaterialGraph(bundle, host, bundle.digest).read()
  check(state.valid, 'invalid bundle')
  const restoreMs = now() - start
  const dynamic = kind !== 'static'
  const options = { ...dimensions, ...(dynamic && { seed: { input: 'lava.seed', base: source } }) }
  const pair = kind === 'pair'
  const bake = pair
    ? materialPairBake('lava', state.plan.surface, options, query)
    : planMaterial('lava', state.plan.surface, {
        ...options,
        mode: 'baked',
        compute: 'require',
        capabilities: device.capabilities,
        budgetBytes: dimensions.width * dimensions.height * 64,
        frames: 1,
        visiblePixels: dimensions.width * dimensions.height,
        precision: 'full',
        retain: true,
      })
  const document = render.define(
    'lava.bake',
    sceneData({ textureSize: 4 }),
    frame(),
    surfaces(),
    bake.feature,
  )
  let seed = source
  const renderer = createRenderer({
    device,
    modules: [sceneHost(), ...(dynamic ? [materialSeedHost(bake.seedBinding, () => seed)] : [])],
  })
  try {
    const view = await renderer.view({
      id: 'rock',
      document,
      world: {
        id: 'empty',
        revision: 1,
        meshes: [],
        textures: [],
        surfaces: [],
        instances: [],
        lights: [],
        environment: {},
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
      size: [4, 4],
      retain: true,
    })

    let frameNo = 0
    return {
      bake,
      restoreMs,
      steps: state.plan.steps.length,
      close: () => renderer.dispose(),
      async run(next) {
        seed = next
        view.render({ time: frameNo++ / 60, delta: 1 / 60 })
        await device.idle()
      },
      async capture() {
        const planes = []
        for (const id of pair ? [bake.plane] : bake.planes) planes.push((await view.capture(id)).data)
        return planes
      },
    }
  } catch (error) {
    renderer.dispose()
    throw error
  }
}

globalThis.bakeLava = async ({ doc, seeds, pair }) => {
  const device = await createWebGPUDevice()
  check(!device.gpu.adapterInfo.isFallbackAdapter, 'Software fallback')
  const session = await openBake(device, doc.bundle, doc.render, pair ? 'pair' : 'maps', 29)
  try {
    const rows = []
    for (const seed of seeds) {
      await session.run(seed)
      const planes = await session.capture()
      if (!pair)
        return {
          steps: session.steps,
          planes: planes.map((p) => new Uint8Array(p.buffer, p.byteOffset, p.byteLength).toBase64()),
        }
      rows.push({ seed, ...session.bake.decode(planes[0]) })
    }
    return rows
  } finally {
    session.close()
  }
}

globalThis.measure = async ({ docs, seeds }) => {
  const device = await createWebGPUDevice()
  const { vendor, architecture, isFallbackAdapter } = device.gpu.adapterInfo
  check(!isFallbackAdapter, 'Software fallback')
  let dispatches = 0,
    pipelines = 0,
    modules = 0
  for (const [proto, method, count] of [
    [GPUComputePassEncoder.prototype, 'dispatchWorkgroups', () => dispatches++],
    [GPUDevice.prototype, 'createComputePipeline', () => pipelines++],
    [GPUDevice.prototype, 'createComputePipelineAsync', () => pipelines++],
    [GPUDevice.prototype, 'createShaderModule', () => modules++],
  ]) {
    const fn = proto[method]
    proto[method] = function (...args) {
      count()
      return fn.apply(this, args)
    }
  }
  const grid = docs[29].render
  async function session(kind, sequence, source, dimensions = grid) {
    const start = now()
    const counts = () => ({ pipelines, modules, dispatches })
    const before = counts()
    const active = await openBake(device, docs[source].bundle, dimensions, kind, source)
    const { bake, restoreMs } = active
    const pair = kind === 'pair'
    try {
      const setupMs = now() - start
      const runs = []
      for (const next of sequence) {
        const prev = counts()
        const t = now()
        await active.run(next)
        const ready = now()
        const planes = await active.capture()
        const read = now()
        const changed = next !== runs.at(-1)?.seed
        check(
          dispatches - prev.dispatches === (changed ? (pair ? bake.stages : 1) : 0),
          'dispatches ' + JSON.stringify({ kind, seed: next, prev, now: counts() }),
        )
        if (runs.length) check(pipelines === prev.pipelines && modules === prev.modules, 'recompiled')
        const info = {
          seed: next,
          changed,
          dispatches: dispatches - prev.dispatches,
          executeMs: ready - t,
          readMs: read - ready,
          returnedBytes: planes.reduce((s, p) => s + p.byteLength, 0),
        }
        if (pair) {
          info.stats = bake.decode(planes[0])
        } else {
          const { width, height, extentM } = dimensions
          const { samples, coverage } = materialSpatialTile(
            { width, height, planes, x: 0, y: 0 },
            extentM,
            'bench',
            'valid',
          )
          const g = { width, height, weight: coverage }
          const q = a.math.pairs({ ...g, values: samples.heightM }, { ...g, values: samples.roughness })
          info.stats = {
            count: q.count,
            mass: q.mass,
            mean: [q.meanX, q.meanY],
            variance: [q.xx / q.mass, q.yy / q.mass],
            correlation: q.correlation,
            covariance: q.covariance,
          }
        }
        info.totalMs = now() - t
        info.hash = await Promise.all(planes.map(digest))
        runs.push(info)
      }
      const residentMs = []
      if (sequence.length > 1) {
        const prev = counts()
        for (const next of sequence.slice(2, -1)) {
          const time = now()
          await active.run(next)
          residentMs.push(now() - time)
        }
        check(pipelines === prev.pipelines && modules === prev.modules, 'resident recompilation')
        check(
          dispatches - prev.dispatches === residentMs.length * (pair ? bake.stages : 1),
          'resident dispatch',
        )
      }
      return {
        residentMs,
        kind,
        source,
        restoreMs,
        setupMs,
        pipelines: pipelines - before.pipelines,
        modules: modules - before.modules,
        textureBytes: pair ? bake.bytes : dimensions.width * dimensions.height * 64,
        runs,
      }
    } finally {
      active.close()
    }
  }
  const maps = await session('maps', seeds, 29)
  const pair = await session('pair', seeds, 29)
  const references = []
  for (const seed of [...new Set(seeds)]) references.push(await session('static', [seed], seed))
  const edge = { ...grid, width: 37, height: 19, samples: 4 }
  const odd = await session('maps', [29], 29, edge)
  const oddPair = await session('pair', [29], 29, edge)
  return { vendor, architecture, isFallbackAdapter, grid, maps, pair, references, odd, oddPair }
}
