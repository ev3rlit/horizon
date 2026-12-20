// Run the compiled library on an actual WebGPU device. Compare the public WGSL
// sampling path (including filtering, addressing and mask) with CPU queries.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const root = await mkdtemp(join(tmpdir(), 'deformation-webgpu-'))
let browser
try {
  const { outputFiles } = await build({
    stdin: {
      contents: `export * from './packages/terrain-deformation/dist/index.js'
                 export * from './packages/terrain-deformation/dist/webgpu.js'`,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'terrain',
  })
  const name = join(root, 'test.html')
  await writeFile(name, '<!doctype html><script>' + outputFiles[0].text + '</script>')
  browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  await page.goto(pathToFileURL(name).href)
  const report = await page.evaluate(async () => {
    const { DeformationField, createDeformationMap, deformationWGSL } = window.terrain
    const adapter = await navigator.gpu?.requestAdapter()
    if (!adapter) throw Error('A WebGPU device is required')
    const device = await adapter.requestDevice()
    device.onuncapturederror = (e) => console.error(e.error.message)
    device.pushErrorScope('validation')
    const module = device.createShaderModule({
      code:
        deformationWGSL(0) +
        `
      @group(0) @binding(3) var<storage, read_write> points: array<vec4f>;
      @compute @workgroup_size(64)
      fn inspect(@builtin(global_invocation_id) id: vec3u) {
        if id.x >= arrayLength(&points) { return; }
        let p = points[id.x];
        if p.z > 0. { points[id.x] = deformationAtOffset(p.xy); }
        else { points[id.x] = deformationAt(p.xy); }
      }`,
    })
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'inspect' },
    })
    const count = 193
    const input = new Float32Array(count * 4)
    const size = input.byteLength
    const probes = device.createBuffer({
      size,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
    })
    const readback = device.createBuffer({
      size,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    })
    let checks = 0
    const maxima = [0, 0, 0, 0]
    const work = []
    const check = (value, message) => {
      if (!value) throw Error(message)
    }
    for (const material of ['snow', 'mud', 'sand']) {
      const field = new DeformationField({ material, cellSize: 1 / 128 })
      const map = await createDeformationMap(device, field, 256)
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [...map.entries(), { binding: 3, resource: { buffer: probes } }],
      })
      const run = async (label, x = 0, z = 0, relative = false, offset = 0) => {
        const originX = relative ? x : 0
        const originZ = relative ? z : 0
        for (let i = 0; i < count; i++) {
          const a = i === count - 1 ? 2 : offset + ((i % 15) - 7) * 0.0195
          const b = i === count - 1 ? 0 : (Math.floor(i / 15) - 6) * 0.028
          input.set([x - originX + a, z - originZ + b, Number(relative), 0], i * 4)
        }
        input[0] = x - originX + offset
        input[1] = z - originZ
        device.queue.writeBuffer(probes, 0, input)
        const command = device.createCommandEncoder()
        const stats = map.encode(command, x, z)
        const pass = command.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, group)
        pass.dispatchWorkgroups(Math.ceil(count / 64))
        pass.end()
        command.copyBufferToBuffer(probes, 0, readback, 0, size)
        device.queue.submit([command.finish()])
        await readback.mapAsync(GPUMapMode.READ)
        const output = new Float32Array(readback.getMappedRange())
        let lowest = 0,
          highest = 0
        for (let i = 0; i < count; i++) {
          const k = i * 4
          const px = input[k] + originX,
            pz = input[k + 1] + originZ
          const p = field.sample(px, pz)
          const dx = px - x,
            dz = pz - z
          const width = map.radius * 0.18
          const t = Math.max(0, Math.min(1, (map.radius - Math.max(Math.abs(dx), Math.abs(dz))) / width))
          const mask = t * t * (3 - 2 * t)
          const slope = (p.displacement * 6 * t * (1 - t)) / width
          const expected = [
            p.displacement * mask,
            (mask * p.normal[0]) / p.normal[1] +
              (Math.abs(dx) >= Math.abs(dz) ? slope * Math.sign(dx) : 0),
            (mask * p.normal[2]) / p.normal[1] +
              (Math.abs(dx) < Math.abs(dz) ? slope * Math.sign(dz) : 0),
            p.compaction * mask,
          ]
          lowest = Math.min(lowest, output[k])
          highest = Math.max(highest, output[k])
          for (let j = 0; j < 4; j++) {
            const delta = Math.abs(output[k + j] - expected[j])
            maxima[j] = Math.max(maxima[j], delta)
            check(
              delta < [0.00028, 0.018, 0.018, 0.0022][j],
              [material, label, i, j, input[k], input[k + 1], expected[j], output[k + j], delta].join(
                ' / ',
              ),
            )
          }
          checks++
        }
        readback.unmap()
        if (material === 'snow') work.push([label, stats.uploadedTiles, stats.computedTiles])
        return { ...stats, lowest, highest }
      }
      const boot = {
        x: 0,
        z: 0,
        yaw: 0.37,
        width: 0.134,
        length: 0.305,
        normalForce: 780,
        duration: 0.21,
        brush: 'boot',
      }
      check(!(await run('pristine')).computedTiles, 'Idle frame performed simulation')
      field.apply(boot)
      const first = await run('boot')
      check(first.lowest < -0.01 && first.highest > 0.001, 'No relief')
      check(first.computedTiles < 64 && first.uploadedTiles <= 4, 'Expected sparse dispatch')
      check(!(await run('paused')).computedTiles, 'Paused simulation was dispatched')
      field.advance(0.8)
      check(!(await run('recovery')).uploadedTiles, 'Decay caused a re-upload')
      field.apply({ ...boot, x: 0.02 })
      await run('overlap')
      check((await run('teleport', -400, 720)).lowest === 0, 'Stale wrapped tile')
      await run('return')
      field.clear()
      check((await run('clear')).lowest === 0, 'Clear left a footprint')
      field.apply({
        brush: 'tire',
        x: 2.12,
        z: -0.05,
        from: { x: -0.1, z: -0.05 },
        length: 0.24,
        width: 0.19,
        normalForce: 2700,
        duration: 0.7,
      })
      await run('sweep near')
      await run('sweep wrapped', 2, 0)
      field.advance(8000)
      check((await run('expired', 2, 0)).computedTiles > 0, 'Stale halo was not cleared')
      check(!(await run('asleep', 2, 0)).computedTiles, 'Expired cells still active')
      field.apply({ ...boot, x: -16000.0032, z: 13500.0483 })
      await run('large world', -16000.0032, 13500.0483)
      field.apply({ ...boot, x: 465000.12345, z: -513000.729 })
      const far = await run('camera relative', 465000.12345, -513000.729, true)
      check(far.lowest < -0.01 && far.highest > 0.001, 'Lost far contact in local coordinates')
      const edge = map.radius * 0.91
      field.apply({ ...boot, x: edge })
      check(
        (await run('window fade', 0, 0, false, edge)).lowest < -0.005,
        'Window erased the whole transition',
      )
      field.advance(1_000_000_021.125)
      field.apply(boot)
      const late = await run('late contact')
      check(Math.abs(late.lowest - first.lowest) < 0.0001, 'A new contact started partially recovered')
      field.advance(0.375)
      const rebound = await run('late recovery')
      check(rebound.uploadedTiles === 0 && rebound.lowest > late.lowest, 'Lost subsecond recovery')
      field.advance(1024.625)
      field.apply({ ...boot, x: 0.14 })
      await run('tile time origin')
      map.destroy()
      map.destroy()
      let rejected = false
      try {
        map.encode(device.createCommandEncoder(), 0, 0)
      } catch {
        rejected = true
      }
      check(rejected, 'Destroyed map accepted work')
    }
    probes.destroy()
    readback.destroy()
    const error = await device.popErrorScope()
    if (error) throw error
    device.destroy()
    return { adapter: adapter.info.architecture, checks, maxima, work }
  })
  assert.deepEqual(errors, [])
  console.log(report)
} finally {
  await browser?.close()
  await rm(root, { recursive: true, force: true })
}
