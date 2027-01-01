import { open, identity, scene, full, transmissionPlane, compare } from './browser.entry.mjs'
import { probeDevice } from './device-probe.mjs'
import { fixture, cases, n } from './delta.mjs'
const check = (condition, label) => {
  if (!condition) throw Error(label)
}
globalThis.deltaGPU = async (api) => {
  const device = await open(api)
  let s
  try {
    const adapter = identity(device),
      probe = probeDevice(device)
    const f = fixture(),
      samples = []
    const writes = []
    const recording = Object.create(probe.device, {
      writeBuffer: {
        value(handle, offset, data) {
          writes.push({ id: handle.description.label, offset, bytes: data.byteLength })
          probe.device.writeBuffer(handle, offset, data)
        },
      },
    })
    s = await scene(recording, true)
    // Count density writes at the device as well as the engine's submission metrics.
    let tick = 0
    for (const test of cases) {
      if (test.kind === 'evicted') s.drop()
      const { input, changed } = f.change(test)
      const frame = f.advance(input)
      try {
        frame.data = frame.medium.sampled()
        writes.length = 0
        const before = { ...probe.stats }
        const stats = await s.draw(frame, ++tick, full)
        const observed = probe.stats.uploaded - before.uploaded
        const bytes = stats.metrics['render.sampled.densityBytes'] ?? 0
        const commands = stats.metrics['render.sampled.densityWrites'] ?? 0
        const submitted = writes.filter((w) => w.id.includes('sampled.density'))
        check(
          submitted.length === commands && submitted.reduce((s, w) => s + w.bytes, 0) === bytes,
          'device writes ' + JSON.stringify({ commands, bytes, writes: writes.slice(0, 8) }),
        )
        const captured = transmissionPlane(await s.view.capture('sampled.transmission'))
        const error = compare(captured, f.image(captured.width, captured.height))
        const work = frame.medium.work()
        check(probe.stats.presents - before.presents === 1, 'presentation count')
        check(observed >= bytes && bytes <= n * 4 && commands <= 64, 'transfer bounds')
        check(changed === frame.grid.work.cells && changed === work.evaluated, 'delta count')
        if (changed === 0) check(bytes === 0 && commands === 0, 'no-op upload')
        if (changed === n) check(bytes === 4 * n && commands === 1, 'missing dense/re-entry upload')
        if (test.kind === 'cluster' && test.percent === 1)
          check(bytes === Math.ceil(changed / 4) * 16 && commands === 1, 'partial upload')
        if (test.kind === 'edge') check(bytes > 0 && bytes < n * 4, 'moving edge was not incremental')
        samples.push({ ...test, changed, bytes, observed, commands, error, submitted })
      } finally {
        frame.release()
      }
    }
    return { api, adapter, samples, peak: probe.stats.peak }
  } finally {
    s?.close()
    device.dispose()
  }
}
