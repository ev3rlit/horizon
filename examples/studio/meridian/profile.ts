// Only created on the QA route. Read back completed frames without stalling the renderer.
export function profiler(device: GPUDevice, passes: number) {
  const count = passes * 2
  const bytes = count * 8
  const querySet = device.createQuerySet({ type: 'timestamp', count })
  const resolve = device.createBuffer({
    size: bytes,
    usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
  })
  const staging = device.createBuffer({
    size: bytes,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  })
  let busy = false
  const samples: number[][] = []
  return {
    stamps(i: number) {
      return busy
        ? undefined
        : { querySet, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 }
    },
    collect(cmd: GPUCommandEncoder) {
      if (busy) return
      cmd.resolveQuerySet(querySet, 0, count, resolve, 0)
      cmd.copyBufferToBuffer(resolve, 0, staging, 0, bytes)
    },
    read() {
      if (busy) return
      busy = true
      staging.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(staging.getMappedRange())
        // Individual hardware intervals may overlap. Measure the full span separately.
        const intervals = Array.from({ length: passes }, (_, i) => Number(t[2 * i + 1] - t[2 * i]) / 1e6)
        samples.push([...intervals, Number(t[count - 1] - t[0]) / 1e6])
        staging.unmap()
        if (samples.length > 240) samples.shift()
        busy = false
      })
    },
    samples,
  }
}
declare const GPUBufferUsage: Record<'QUERY_RESOLVE' | 'COPY_SRC' | 'COPY_DST' | 'MAP_READ', number>
declare const GPUMapMode: { READ: number }
