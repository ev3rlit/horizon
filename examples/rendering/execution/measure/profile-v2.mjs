// Attribute V8 samples by source location. Recursive frames count once on each stack.
// Only diagnose hot paths here. These runs never enter the paired percentiles.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function profile(file) {
  const { nodes, samples } = JSON.parse(readFileSync(file))
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const parent = new Map()
  for (const node of nodes) for (const child of node.children ?? []) parent.set(child, node.id)
  const data = new Map()
  const continued = { samples: 0, session: 0, progress: 0, checkTree: 0, accept: 0 }
  let inEngine = 0
  for (let id of samples) {
    const seen = new Set()
    let self = true,
      engine = false
    while (id !== undefined) {
      const { functionName, url, lineNumber } = byId.get(id).callFrame
      const source = url.replace(/^.*\/(packages|examples|node_modules)\//, '$1/')
      if (source.startsWith('packages/engine/src/')) engine = true
      const key = (functionName || '<anonymous>') + (source ? ' ' + source + ':' + (lineNumber + 1) : '')
      if (!seen.has(key)) {
        const record = data.get(key) ?? { key, self: 0, inclusive: 0 }
        if (self) record.self++
        record.inclusive++
        data.set(key, record)
        seen.add(key)
      }
      self = false
      id = parent.get(id)
    }
    if (engine) inEngine++
    const has = (file, fn) =>
      [...seen].some((name) => name.startsWith(fn + ' packages/engine/src/' + file + '.ts:'))
    if (has('worlds/execution-turn', 'run') && !has('worlds/execution-turn', 'closeInterval')) {
      continued.samples++
      if (has('execution/session', 'advance')) continued.session++
      if (has('execution/lane', 'progress')) continued.progress++
      else if (has('declarations', 'checkTree')) continued.checkTree++
      if (has('execution/lane', 'accept')) continued.accept++
    }
  }
  assert(inEngine > 0, 'No engine frames, check V8 main thread profile')
  const ranks = (name) => [...data.values()].sort((a, b) => b[name] - a[name]).slice(0, 40)
  return {
    samples: samples.length,
    inEngine,
    continued,
    self: ranks('self'),
    inclusive: ranks('inclusive'),
  }
}
const root = process.argv[2]
const modes = process.argv[3] ? [process.argv[3]] : ['realtime', 'cpu']
const reports = modes.map((mode) => [mode, profile(join(root, mode + '.cpuprofile'))])
console.log(JSON.stringify(Object.fromEntries(reports), null, 2))
