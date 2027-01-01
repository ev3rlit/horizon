// Standalone transfer control, outside Everlight. No engine performance is inferred.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage()
  await page.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Transfer probe</title>' }),
  )
  await page.goto('https://localhost/')
  const result = await page.evaluate(async () => {
    if (!navigator.gpu) return { unavailable: 'WebGPU' }
    const adapter = await navigator.gpu.requestAdapter()
    if (!adapter) return { unavailable: 'adapter' }
    const info = adapter.info
    const device = await adapter.requestDevice()
    const failure = []
    device.onuncapturederror = (e) => failure.push(e.error.message)
    device.pushErrorScope('validation')
    // One invocation per input element. Sum a deterministic binary mask, one partial per workgroup.
    const module = device.createShaderModule({
      code: `
    @group(0) @binding(0) var<storage, read> mask: array<u32>;
    @group(0) @binding(1) var<storage, read_write> counts: array<u32>;
    var<workgroup> part: array<u32, 256>;
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) g:vec3u,
      @builtin(local_invocation_index) i:u32, @builtin(workgroup_id) block:vec3u) {
      part[i] = mask[g.x]; workgroupBarrier();
      for (var step=128u; step>0u; step=step/2u) {
        if (i<step) {part[i]+=part[i+step];}
        workgroupBarrier();
      }
      if(i==0u) {counts[block.x]=part[0];}
    }`,
    })
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto',
      compute: { module, entryPoint: 'main' },
    })
    const data = []
    for (const side of [256, 1024]) {
      const n = side * side
      const src = Uint32Array.from({ length: n }, (_, i) => (i % 4 === 0 ? 1 : 0))
      const B = GPUBufferUsage
      const buffer = (size, usage) => device.createBuffer({ size, usage })
      const input = buffer(src.byteLength, B.STORAGE | B.COPY_DST | B.COPY_SRC)
      const reduced = buffer(src.byteLength / 256, B.STORAGE | B.COPY_SRC)
      const staging = buffer(src.byteLength, B.MAP_READ | B.COPY_DST)
      const group = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [input, reduced].map((buffer, binding) => ({ binding, resource: { buffer } })),
      })
      const rounds = []
      for (let r = -3; r < 15; r++) {
        src[0] = (r + 4) % 2
        const expected = n / 4 - 1 + src[0]
        const t = performance.now()
        device.queue.writeBuffer(input, 0, src)
        await device.queue.onSubmittedWorkDone()
        const t1 = performance.now()
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, group)
        pass.dispatchWorkgroups(n / 256)
        pass.end()
        device.queue.submit([encoder.finish()])
        await device.queue.onSubmittedWorkDone()
        const t2 = performance.now()
        async function read(from) {
          const start = performance.now()
          const cmd = device.createCommandEncoder()
          cmd.copyBufferToBuffer(from, 0, staging, 0, from.size)
          device.queue.submit([cmd.finish()])
          await staging.mapAsync(GPUMapMode.READ, 0, from.size)
          const copy = new Uint32Array(staging.getMappedRange(0, from.size)).slice()
          staging.unmap()
          const ms = performance.now() - start
          if (copy.reduce((a, b) => a + b, 0) !== expected) throw Error('count differs')
          return ms
        }
        const reducedMs = await read(reduced)
        const fullMs = await read(input)
        if (r >= 0) rounds.push([t1 - t, t2 - t1, reducedMs, fullMs].map((v) => Number(v.toFixed(4))))
      }
      const medianMs = [0, 1, 2, 3].map((i) => rounds.map((x) => x[i]).sort((a, b) => a - b)[7])
      data.push({ side, bytes: input.size, partialBytes: reduced.size, medianMs, rounds })
      input.destroy()
      reduced.destroy()
      staging.destroy()
    }
    const err = await device.popErrorScope()
    if (err) failure.push(err.message)
    device.destroy()
    return {
      vendor: info.vendor,
      architecture: info.architecture,
      description: info.description,
      fallback: info.isFallbackAdapter,
      columns: ['write+wait', 'compute+wait', 'partial copy+map+slice', 'full copy+map+slice'],
      failure,
      data,
    }
  })
  console.log(JSON.stringify({ chrome: browser.version(), ...result }, null, 2))
  assert.deepEqual(result.failure, [])
} finally {
  await browser.close()
}
