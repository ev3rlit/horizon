import { tipReceipts } from './commands'
import { displayTrace, type TimingObservation } from '@everlight/rendering/device'
import type { ViewReport } from '@everlight/rendering/host'
import { timeline } from '../demos/profile'
import type { Pose } from './camera'

type Reading = {
  now: number
  started: number
  selectionMs: number
  cut: boolean
  time: number
  paused: boolean
  wind: boolean
  view: number
  pose: Pose
  candidates: number
  crowns: number
  casters: number
  report: ViewReport
}
const el = (id: string) => document.getElementById(id)!
const digits = new Intl.NumberFormat('en-US')
const ms = (value: number | null) => (value == null ? '—' : value.toFixed(2) + ' ms')

// The renderer binds each asynchronous receipt to the submission that made it.
// A later frame can never borrow the previous GPU reading.
export function profile(record: boolean) {
  const commands = tipReceipts()
  const trace = displayTrace()
  const stats = timeline()
  let last = -Infinity
  const panel = el('profiler')
  const graph = el('curve')
  const status = document.body.dataset
  function measure(r: Reading) {
    const { now, started, report, cut } = r
    const { frame, submission, renderSize, metrics } = report
    const cost =
      submission === undefined ? undefined : trace.accept(frame, [{ submission, view: report.id }])
    const cpu = performance.now() - started
    if (record) {
      // The observer keeps the same cost object until its GPU query resolves.
      const { pose, time, candidates, crowns, view, wind, paused } = r
      const detail = {
        now,
        cpu,
        selectionMs: r.selectionMs,
        allocatedBytes: metrics['render.resource.allocated.bytes'],
        uploadedBytes: metrics['render.streaming.upload.bytes'],
        cut,
        frame,
        submission,
        time,
        view,
        wind,
        paused,
        pose: { ...pose },
        renderSize,
        candidates,
        crowns,
        casters: r.casters,
        cost,
        draws: metrics['render.draw.calls'],
        directTriangles: metrics['render.geometry.triangles'],
        triangles: metrics['render.draw.uncounted'] ? null : metrics['render.geometry.triangles'],
        tips: null,
      }
      if (detail.triangles === null) commands.expect(detail)
      document.dispatchEvent(new CustomEvent('everlight:meadow-frame', { detail }))
    }
    if (cut || document.hidden) {
      stats.reset()
      last = -Infinity
    }
    stats.record({ now, cpu, wait: 0, cost, report })
    if (now - last < 280) return
    const { samples, summary } = stats.read()
    if (!summary) return
    last = now
    status.gpu = summary.gpu == null ? '' : summary.gpu.toFixed(4)
    status.size = renderSize.join('x')
    const newest = samples.at(-1)!
    el('fps').textContent = summary.fps.toFixed(1)
    el('interval').textContent = 'P95  ' + summary.p95.toFixed(1) + ' ms'
    el('cpu').textContent = ms(summary.cpu)
    el('gpu').textContent = ms(summary.gpu)
    el('instances').textContent = digits.format(r.candidates)
    el('crowns').textContent = digits.format(r.crowns)
    el('draws').textContent = digits.format(newest.draws)
    el('receipt').textContent = summary.gpuSamples + ' / ' + samples.length
    panel.dataset.samples = String(samples.length)
    const horizon = Math.max(33.33, summary.p95 * 1.2)
    graph.setAttribute(
      'd',
      samples
        .map(
          ({ ms }, i) =>
            (i === 0 ? 'M' : 'L') +
            (i + 120 - samples.length) +
            ' ' +
            Math.max(0, 31 - (30 * ms) / horizon).toFixed(2),
        )
        .join(' '),
    )
    el('target').setAttribute('d', 'M0 ' + (31 - (30 * 1000) / 60 / horizon).toFixed(2) + 'h120')
  }
  function observe(receipt: TimingObservation) {
    trace.observe(receipt)
    if (record) document.dispatchEvent(new CustomEvent('everlight:meadow-timing', { detail: receipt }))
  }
  return {
    measure,
    observe,
    onReadback: commands.accept,
    close: () => {
      commands.clear()
      trace.close()
    },
  }
}
