// A second replay, never included in frame timings. Measure whole V8 isolates,
// including live modules and transient garbage, rather than guessing object sizes.
import assert from 'node:assert/strict'
import { writeSync } from 'node:fs'
import { getHeapStatistics } from 'node:v8'
import { setEnvironmentData } from 'node:worker_threads'

export function createMeter() {
  const workers = new Float64Array(new SharedArrayBuffer(6 * 8))
  setEnvironmentData('field-residency', workers)
  const report = {}
  let active
  function read(phase) {
    if (!active) return
    const { used_heap_size: js, external_memory: external } = getHeapStatistics()
    active.js = Math.max(active.js, js)
    active.external = Math.max(active.external, external)
    active.cuts[phase] = Math.max(active.cuts[phase] ?? 0, js + external)
  }
  return {
    read,
    begin(path) {
      global.gc()
      active = report[path] = { js: 0, external: 0, cuts: {} }
      writeSync(1, 'VF-BEGIN-' + path + '\n')
      read('open')
    },
    boundary() {
      // Reclaim unreachable generations. V8 reports total_size_before *before*
      // both automatic collections and this forced collection at each edit.
      global.gc()
    },
    end() {
      read('close')
      global.gc()
      writeSync(1, 'VF-END\n')
      active = undefined
    },
    report() {
      report.worker.lanes = Array.from({ length: 2 }, (_, i) => ({
        js: workers[i * 3],
        external: workers[i * 3 + 1],
        calls: workers[i * 3 + 2],
      }))
      for (const lane of report.worker.lanes) assert.equal(lane.calls, 240)
      return report
    },
  }
}

// Include peaks within a phase, e.g. a large graph that dies before pin returns.
// Count the largest N isolate peaks, so an active loader cannot displace a
// larger measured isolate. Include all in-flight packet bytes again as margin.
export function residency(trace, replay) {
  const result = {}
  for (const path of ['cpu', 'worker']) {
    const section = trace.split('VF-BEGIN-' + path + '\n')[1]?.split('VF-END\n')[0]
    assert.ok(section)
    const high = new Map()
    for (const [, id, bytes] of section.matchAll(/\[\d+:(0x[0-9a-f]+)\].*?total_size_before=(\d+)/g)) {
      high.set(id, Math.max(high.get(id) ?? 0, Number(bytes)))
    }
    const info = replay.residency[path]
    const lanes = [info, ...(info.lanes ?? [])]
    assert.ok(high.size >= lanes.length, 'Missing V8 GC data for ' + path)
    const gcPeaks = [...high.values()].sort((a, b) => b - a).slice(0, lanes.length)
    const sampled = lanes.map((x) => x.js).sort((a, b) => b - a)
    const js = gcPeaks.reduce((sum, n, i) => sum + Math.max(n, sampled[i]), 0)
    const external = lanes.reduce((sum, lane) => sum + lane.external, 0)
    const transit = replay[path].transferBytes.max
    result[path] = {
      ...info,
      gcPeaks,
      heapBytes: js,
      externalBytes: external,
      transit,
      bytes: js + external + transit,
    }
  }
  return result
}
