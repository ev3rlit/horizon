// Diagnostic adapter only. Uses the unmodified worktree renderer and scene factories.
import { createRenderer } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import * as offline from '@everlight/rendering/offline'
import { scans } from '../../../../../../../examples/rendering/spatial-scan/scans'
import { bindings, defaults } from '../../../../../../../examples/rendering/spatial-scan/render'
import { scanFrame } from '../../../../../../../examples/rendering/spatial-scan/offline'

const clock = () => performance.now()
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
globalThis.trial = async ({ api, size, shot, detail, mode, frames }) => {
  const canvas = document.querySelector('canvas')
  ;[canvas.width, canvas.height] = size
  const scan = scans[shot]
  const signal = { ...defaults, sunSide: 1 }
  const physical = mode === 'preview'
  const before = clock()
  const times = []
  const create = api === 'webgpu' ? createWebGPUDevice : createWebGL2Device
  const device = await create({ canvas, onTiming: (t) => times.push(t) })
  if (device.capabilities.backend !== api) throw Error('backend mismatch')
  const renderer = createRenderer({ device, ...(!physical && { modules: bindings(signal) }) })
  const run = (globalThis.run = {
    before,
    deviceReady: clock(),
    segments: [],
    support: device.capabilities.supports,
  })
  let view
  const camera = (t) => ({
    ...scan.camera(size[0] / size[1], 0, 0, 1, Math.sin((Math.PI * t) / 12), detail),
    ...(physical && { aperture: 2, iso: 120, shutter: 1 / 32 }),
  })
  try {
    const field = shot === 0 ? 'gain' : detail ? 'seam' : 'sunSide'
    const editable = physical || field === 'gain'
    run.field = field
    run.editable = editable
    for (const name of editable ? ['cold', 'revisit', 'edit', 'undo'] : ['cold', 'revisit']) {
      const edit = name === 'edit'
      const start = clock()
      const segment = { name, start, rows: [] }
      run.segments.push(segment)
      if (!view || (physical && ['edit', 'undo'].includes(name))) {
        let content
        if (physical) {
          const changes = edit ? { [field]: field === 'sunSide' ? -1 : 0 } : {}
          const frame = scanFrame(shot, { size, detail, frame: 0, time: 0, ...changes })
          segment.frozen = clock()
          const result = await offline.output(frame, offline.realtime())
          segment.sourceKey = result.sourceKey
          content = result.scene
          if (!equal(content.camera, camera(0))) throw Error('camera mismatch')
        } else content = { size, camera: camera(0), document: scan.document, world: scan.world(false) }
        segment.inputReady = clock()
        if (!view) view = await renderer.view({ id: 'survey', ...content })
        else await view.update(content)
      }
      signal.gain = edit && field === 'gain' ? 0 : 1
      segment.ready = clock()
      const pending = []
      const firstSubmission = 1 + run.segments.slice(0, -1).reduce((n, s) => n + s.rows.length, 0)
      segment.firstSubmission = firstSubmission
      for (let i = 0; i < frames; i++) {
        if (clock() - before > 76000) {
          segment.incomplete = true
          break
        }
        if (pending.length >= 2) await pending.shift()
        const t = i / 60,
          begin = clock()
        signal.phase = t / 12
        if (i || !segment.inputReady) await view.update({ camera: camera(t) })
        const moved = clock()
        view.render({ time: t, delta: i ? 1 / 60 : 0, cut: i === 0 && name !== 'cold' })
        const row = [i, begin, moved, clock()]
        segment.rows.push(row)
        // Fence observations, not presentation timestamps. No pixel readback in this loop.
        pending.push(device.idle().then(() => row.push(clock())))
        if (i === 0) {
          const report = view.inspect()
          const { renderSize, outputSize, passes, resources, metrics } = report
          if (![renderSize, outputSize, [canvas.width, canvas.height]].every((v) => equal(v, size)))
            throw Error('grid mismatch')
          segment.grid = { renderSize, outputSize }
          segment.metrics = metrics
          if (name === 'cold') {
            run.passes = passes.map((p) => [p.pass, p.state])
            run.resources = resources.map((r) => [r.id, r.size, r.format])
          }
        }
      }
      await Promise.all(pending)
      segment.end = clock()
      if (segment.incomplete) break
    }
    for (const s of run.segments) {
      const observations = times.filter(
        (t) => t.frame >= s.firstSubmission && t.frame < s.firstSubmission + s.rows.length,
      )
      s.timerCount = observations.length
      s.timings = observations.map((t) => [t.frame, t.gpu, t.missing ?? null])
      s.timerExample = observations.find((t) => t.gpu != null)
    }
    return run
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
