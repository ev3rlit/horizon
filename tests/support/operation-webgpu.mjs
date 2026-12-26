// Isolated i32 experiment. At most 100,000 rows of at most 100 hp fit exactly in i32.
import { withGpuPage } from '../../packages/rendering/tools/gpu-page.ts'

const shader = `
@group(0) @binding(0) var<storage, read> hp: array<i32>;
@group(0) @binding(1) var<storage, read_write> total: atomic<i32>;
var<workgroup> partial: array<i32, 64>;

@compute @workgroup_size(64)
fn sum(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  var value = 0i;
  if (id.x < arrayLength(&hp)) { value = max(0i, hp[id.x]); }
  partial[lane] = value;
  for (var step = 32u; step > 0u; step >>= 1u) {
    workgroupBarrier();
    if (lane < step) { partial[lane] += partial[lane + step]; }
  }
  if (lane == 0u) { atomicAdd(&total, partial[0]); }
}
`

async function run({ size, warmup, samples, shader }) {
  const rows = Array.from({ length: size }, (_, id) => ({ id, hp: ((id * 17) % 201) - 100 }))
  const expected = rows.reduce((sum, row) => (row.hp > 0 ? sum + row.hp : sum), 0)
  const pack = () => {
    const result = new Int32Array(size)
    for (let i = 0; i < size; i++) result[i] = rows[i].hp
    return result
  }
  const packed = pack()
  const start = performance.now()
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) return { available: false, reason: 'No WebGPU adapter' }
  const { vendor, architecture, device, description, isFallbackAdapter } = adapter.info
  const gpu = await adapter.requestDevice()
  const ready = performance.now()
  try {
    gpu.pushErrorScope('validation')
    const pipeline = await gpu.createComputePipelineAsync({
      layout: 'auto',
      compute: { module: gpu.createShaderModule({ code: shader }), entryPoint: 'sum' },
    })
    const compiled = performance.now()
    const { STORAGE, COPY_DST, COPY_SRC, MAP_READ } = GPUBufferUsage
    // Even an empty input needs a valid binding. In that case we only clear and read total.
    const input = gpu.createBuffer({ size: Math.max(4, packed.byteLength), usage: STORAGE | COPY_DST })
    const output = gpu.createBuffer({ size: 4, usage: STORAGE | COPY_DST | COPY_SRC })
    const result = gpu.createBuffer({ size: 4, usage: COPY_DST | MAP_READ })
    const group = gpu.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [input, output].map((buffer, binding) => ({ binding, resource: { buffer } })),
    })
    const allocated = performance.now()
    const times = [[], []]
    for (let i = 0; i < warmup + samples; i++) {
      for (const fromRows of i % 2 ? [1, 0] : [0, 1]) {
        const before = performance.now()
        const data = fromRows ? pack() : packed
        const encoder = gpu.createCommandEncoder()
        encoder.clearBuffer(output)
        if (size) {
          gpu.queue.writeBuffer(input, 0, data)
          const pass = encoder.beginComputePass()
          pass.setPipeline(pipeline)
          pass.setBindGroup(0, group)
          pass.dispatchWorkgroups(Math.ceil(size / 64))
          pass.end()
        }
        encoder.copyBufferToBuffer(output, 0, result, 0, 4)
        gpu.queue.submit([encoder.finish()])
        await result.mapAsync(GPUMapMode.READ)
        const sum = new Int32Array(result.getMappedRange())[0]
        result.unmap()
        const elapsed = performance.now() - before
        if (sum !== expected) throw Error(`WebGPU sum ${sum}, expected ${expected} for ${size} rows`)
        if (i >= warmup) times[fromRows].push(elapsed)
      }
    }
    const error = await gpu.popErrorScope()
    if (error) throw Error(error.message)
    const [column, fromRows] = times.map((values) => {
      values.sort((a, b) => a - b)
      return { median: values[Math.ceil(samples / 2) - 1], p95: values[Math.ceil(samples * 0.95) - 1] }
    })
    const bufferBytes = input.size + output.size + result.size
    const end = performance.now()
    for (const buffer of [input, output, result]) buffer.destroy()
    gpu.destroy()
    return {
      available: true,
      adapter: { vendor, architecture, device, description, isFallbackAdapter },
      sum: expected,
      bufferBytes,
      milliseconds: {
        setup: ready - start + (allocated - compiled),
        compile: compiled - ready,
        column,
        fromRows,
        teardown: performance.now() - end,
      },
    }
  } catch (error) {
    gpu.destroy()
    throw error
  }
}

export async function measureGpu({ size, warmup, samples }) {
  if (
    ![size, warmup, samples].every(Number.isSafeInteger) ||
    size < 0 ||
    size > 100_000 ||
    warmup < 0 ||
    samples < 1
  )
    throw RangeError('Expected 0–100000 rows, nonnegative warmup and positive sample count')
  return withGpuPage({ contents: '', resolveDir: process.cwd() }, (page) =>
    page.evaluate(run, { size, warmup, samples, shader }),
  )
}
