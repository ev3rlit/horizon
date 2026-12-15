declare const GPUBufferUsage: Readonly<
  Record<'QUERY_RESOLVE' | 'COPY_SRC' | 'COPY_DST' | 'MAP_READ' | 'STORAGE', number>
>
declare const GPUMapMode: { readonly READ: number }

// A missing pass end on Metal can appear as zero. Convert only the
// difference to Number so a long-running device does not lose precision.
export function elapsedMilliseconds(start: bigint, end: bigint) {
  return start > 0n && end > start ? Number(end - start) / 1e6 : null
}

// Nested render passes overlap. Summing their durations can exceed the
// entire frame, especially when a shadow pass has no visible casters.
// Place two timestamps on the same queue as the scene. Each small dispatch
// touches a shared word so neither marker is an empty pass. The timestamps
// exclude both markers and the readback. Idle gaps between submits count.
export function queueTimer(device: GPUDevice) {
  const querySet = device.createQuerySet({ type: 'timestamp', count: 2 })
  const resolved = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  })
  const result = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  })
  const word = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE })
  const module = device.createShaderModule({
    code: `@group(0) @binding(0) var<storage, read_write> marker: u32;
           @compute @workgroup_size(1) fn main() { marker += 1u; }`,
  })
  const pipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  })
  const group = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: word } }],
  })
  function marker(end: boolean) {
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass({
      timestampWrites: end
        ? { querySet, beginningOfPassWriteIndex: 1 }
        : { querySet, endOfPassWriteIndex: 0 },
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.dispatchWorkgroups(1)
    pass.end()
    if (end) {
      encoder.resolveQuerySet(querySet, 0, 2, resolved, 0)
      encoder.copyBufferToBuffer(resolved, 0, result, 0, 16)
    }
    return encoder.finish()
  }
  return {
    async sample(draw: () => void) {
      const start = marker(false)
      const end = marker(true)
      device.queue.submit([start])
      draw()
      device.queue.submit([end])
      await result.mapAsync(GPUMapMode.READ)
      try {
        const [a, b] = new BigUint64Array(result.getMappedRange())
        return elapsedMilliseconds(a, b)
      } finally {
        result.unmap()
      }
    },
    dispose() {
      querySet.destroy()
      word.destroy()
      resolved.destroy()
      result.destroy()
    },
  }
}
