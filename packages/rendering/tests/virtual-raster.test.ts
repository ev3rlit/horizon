import assert from 'node:assert/strict'
import test from 'node:test'
import { cullingModules } from '../src/features/common/culling'
import { virtualRaster } from '../src/features/geometry/raster'
import { buffer, compilePlan, feature, input, pass, read, render } from '../src/index'
import { sceneData } from '../src/scene/layout'
import { linkProgram } from '../src/shader'
import { webgpu } from './graph-fixtures'

function rasterPlan() {
  const document = render.define(
    'virtual-raster',
    sceneData(),
    feature(
      'raster',
      { category: 'test', description: 'Visibility for a supplied virtual cut.' },
      ...cullingModules,
      buffer('geometry.virtual.active', {
        struct: 'GeometryCut',
        fields: { state: 'u32' },
        count: input('scene.instances.capacity'),
        lifetime: { kind: 'external', scope: 'world' },
      }),
      ...virtualRaster(),
      pass.host('probe', {
        operation: 'probe',
        reads: [read('geometry.virtual.visibility', { as: 'visibility' })],
        effect: true,
      }),
    ),
  )
  return compilePlan(document, webgpu)
}

test('a compact dispatch drives both raster passes and resolves only after the depth election', () => {
  const plan = rasterPlan()
  const phase = (id: string) => plan.passes.find((p) => p.pass.id === 'geometry.virtual.' + id)!
  const classify = phase('classify')
  const depth = phase('depth')
  const owner = phase('owner')
  for (const item of [depth, owner]) {
    assert.equal(item.pass.type, 'compute')
    assert.deepEqual(item.pass.workgroups, { indirect: 'geometry.virtual.dispatch' })
    assert.ok(item.after.includes(phase('prepare').pass.id))
  }
  assert.ok(owner.after.includes(depth.pass.id))
  assert.ok(plan.passes.find((p) => p.pass.id === 'probe')!.after.includes(owner.pass.id))
  const visibility = (item: typeof depth) =>
    item.writes.find((w) => w.write.resource === 'geometry.virtual.visibility')!.write
  assert.ok(phase('prepare').after.includes(classify.pass.id))
  assert.equal(visibility(phase('prepare')).clear, undefined)
  assert.equal(visibility(depth).mode, 'modify')
  assert.equal(visibility(owner).mode, 'modify')
  assert.ok(plan.passes.some((p) => p.pass.id === 'geometry.virtual.readRaster'))
})

test('the WGSL linker makes only the field being elected atomic in each phase', () => {
  const plan = rasterPlan()
  const source = (id: string) => {
    const planned = plan.passes.find((p) => p.pass.id === 'geometry.virtual.' + id)!
    return linkProgram(planned, 0, plan, 'wgsl').wgsl!.source.code
  }
  assert.match(source('classify'), /x: atomic<u32>/)
  assert.match(source('classify'), /marked: atomic<u32>/)
  assert.match(source('prepare'), /VirtualTileDraw/)
  assert.match(source('depth'), /depthBits: atomic<u32>,\s+owner: u32/)
  assert.match(source('owner'), /depthBits: u32,\s+owner: atomic<u32>/)
})

test('the material resolve links its indirect draw to the compact tile table', async () => {
  const { drawn } = await import('./gpu/geometry.world')
  const { standardMaterial } = await import('../src/features/material')
  const plan = compilePlan(
    drawn({ virtual: true, virtualRaster: true, occlusion: true }, standardMaterial()),
    webgpu,
  )
  const resolve = plan.passes.find((p) => p.pass.id === 'geometry.virtual.resolve')!
  assert.ok(resolve.pass.type === 'raster')
  assert.deepEqual(resolve.pass.draw, {
    kind: 'indirectVertices',
    args: 'geometry.virtual.tileDraw',
    count: 1,
  })
  const source = linkProgram(resolve, 0, plan, 'wgsl').wgsl!.source.code
  assert.match(source, /virtual_tiles\[index\].tile/)
  assert.match(source, /TileVertex/)
})

// From packages/rendering: EVERLIGHT_RASTER_GPU=1 node --import tsx --test tests/virtual-raster.test.ts
if (process.env.EVERLIGHT_RASTER_GPU === '1')
  test('WebGPU preserves coverage, nearest depth and ties across the compute/hardware split', async () => {
    const { withGpuPage } = await import('./gpu/harness')
    const { fileURLToPath } = await import('node:url')
    const entry = {
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      contents: `
        import * as scene from '../src/host'
        import { createWebGPUDevice } from '../src/device/webgpu'
        import { standardMaterial } from '../src/features/material'
        import * as fixture from './gpu/geometry.world'
        Object.assign(globalThis, {scene, createWebGPUDevice, standardMaterial, fixture})
      `,
    }
    const result = await withGpuPage(entry, (page) =>
      page.evaluate(async () => {
        const { scene, createWebGPUDevice, standardMaterial, fixture } = globalThis as unknown as {
          scene: typeof import('../src/host')
          createWebGPUDevice: typeof import('../src/device/webgpu').createWebGPUDevice
          standardMaterial: typeof import('../src/features/material').standardMaterial
          fixture: typeof import('./gpu/geometry.world')
        }
        const device = await createWebGPUDevice({
          canvas: document.querySelector('canvas')!,
          debug: true,
        })
        const renderer = scene.createRenderer({ device })
        try {
          // Slots 1 and 2 coincide and hide 0. The diagonal between two face triangles
          // crosses pixel centres. Slots 4 to 6 require hardware clipping or culling.
          const instances = [
            { id: 'far', position: [0, 0, -16] },
            { id: 'front', position: [0, 0, -10] },
            { id: 'tie', position: [0, 0, -10] },
            { id: 'side', position: [2, 0, -10] },
            { id: 'large', position: [-2, 0, -6] },
            { id: 'near', position: [0, 0, -0.105], scale: 0.01 },
            { id: 'outside', position: [100, 0, -16] },
          ].map((v) => ({
            ...v,
            position: v.position as [number, number, number],
            mesh: 'cube',
            surface: 'a',
          }))
          const world = fixture.rockField(0, {
            instances,
            meshes: [scene.boxMesh('cube', 1)],
            surfaces: [
              {
                id: 'a',
                program: 'standard',
                baseColor: [0.7, 0.25, 0.4, 1],
                metallic: 0,
                roughness: 0.6,
              },
            ],
            virtualGeometry: {
              meshes: [
                {
                  id: 'cube',
                  root: 'cube',
                  pages: [
                    {
                      id: 'cube',
                      center: [0, 0, 0],
                      radius: 0.87,
                      error: 0,
                      children: [],
                      bytes: 1,
                      triangles: 12,
                      hash: 1,
                    },
                  ],
                },
              ],
              placements: instances,
              rasterCandidates: new Set(instances.map((i) => i.id)),
              pixels: 1,
              epoch: 1,
              raster: true,
            },
          })
          const camera = fixture.eye([0, 0, 0], [0, 0, -1])
          const depths: Float32Array[] = []
          let counters: number[] = []
          let routes: number[] = []
          let owners: number[] = []
          let depth = 0
          let afterTurn: number[] = []
          for (const software of [true, false]) {
            const view = await renderer.view({
              id: software ? 'compute' : 'hardware',
              document: fixture.drawn(
                { virtual: true, virtualRaster: software, occlusion: false },
                standardMaterial(),
              ),
              camera,
              world: {
                ...world,
                id: software ? 'hybrid' : 'hardware',
                virtualGeometry: { ...world.virtualGeometry!, raster: software },
              },
              size: [192, 128],
              jitter: false,
              retain: true,
            })
            view.render({ time: 1, delta: 1 / 60 })
            depths.push(Float32Array.from((await view.capture('scene.depth')).data))
            if (!software) continue
            counters = Array.from((await view.capture('geometry.virtual.rasterCounts')).data)
            const route = (await view.capture('geometry.virtual.route')).data
            routes = instances.map((_, i) => route[2 * i])
            const visibility = (await view.capture('geometry.virtual.visibility')).data
            const map = (await view.capture('geometry.virtual.tiles')).data
            const used = (await view.capture('geometry.virtual.tileDraw')).data[1]
            const slot = map[4 * ((64 >> 4) * 12 + (96 >> 4)) + 1]
            depth = new Float32Array(visibility.buffer, visibility.byteOffset)[2 * slot * 256]
            owners = Array.from(visibility.slice(0, used * 256 * 2))
              .filter((v, i) => i % 2 === 1 && v > 0)
              .map((owner) => owner >>> 16)
            // Turning away produces an empty indirect dispatch. No prior owner or count may survive.
            await view.update({ camera: fixture.eye([0, 0, 0], [0, 0, 1]) })
            view.render({ time: 1 + 1 / 60, delta: 1 / 60, cut: true })
            afterTurn = Array.from((await view.capture('geometry.virtual.rasterCounts')).data)
            afterTurn.push((await view.capture('geometry.virtual.tileDraw')).data[1])
          }
          const [a, b] = depths
          return {
            counters,
            afterTurn,
            routes,
            depth,
            covered: owners.length,
            winners: [...new Set(owners)].sort(),
            mismatch: a.filter((v, i) => v > 0 !== b[i] > 0).length,
            maxGap: a.reduce((gap, v, i) => Math.max(gap, Math.abs(v - b[i])), 0),
          }
        } finally {
          renderer.dispose()
          device.dispose()
        }
      }),
    )
    assert.deepEqual(result.routes, [1, 1, 1, 1, 0, 0, 0])
    const [, , , requested, active, capacity, overflow] = result.counters
    assert.deepEqual(result.counters.slice(0, 3), [4, 48, result.covered])
    assert.ok(active > 0 && active <= capacity && active * 256 >= result.covered)
    assert.equal(requested, active)
    assert.equal(overflow, 0)
    assert.deepEqual(result.afterTurn, [0, 0, 0, 0, 0, capacity, 0, 0])
    assert.deepEqual(result.winners, [2, 3])
    assert.ok(Math.abs(result.depth - 0.1 / 9.5) < 1e-6, String(result.depth))
    assert.equal(result.mismatch, 0)
    assert.ok(result.maxGap < 1e-6, String(result.maxGap))
  })
