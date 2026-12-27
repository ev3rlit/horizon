// Reconstruct the four overlapping windows and the exclusive completion
// intervals in groups.ko.md without using the 04 interval/event sweep.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { quantiles } from './clock.mjs'
import { inventory } from './audit.mjs'

function area(name) {
  const [feature, operation] = name.split('.')
  if (['geometry', 'road', 'toneMapping', 'present'].includes(feature)) return 0
  if (feature === 'terrain') return operation.startsWith('shadow') ? 3 : 1
  if (feature === 'resolve' || feature === 'temporal') return 2
  if (['lighting', 'sky', 'cloud', 'atmosphere', 'volume', 'shadow'].includes(feature)) return 3
  throw Error('Unexpected pass ' + name)
}

export function partition(labels, { gpu, passes }) {
  const spans = passes.filter((p) => p.length === 3).map(([id, a, b]) => [area(labels[id]), a, b])
  const edges = [...new Set(spans.flatMap(([, a, b]) => [a, b]))].sort((a, b) => a - b)
  const active = [0, 0, 0, 0],
    completed = [0, 0, 0, 0, 0]
  let total = 0,
    pending = 0
  for (let i = 1; i < edges.length; i++) {
    const left = edges[i - 1],
      right = edges[i],
      step = right - left
    const owners = new Set(),
      done = new Set()
    for (const [group, start, end] of spans) {
      if (start <= left && end >= right) owners.add(group)
      if (end === right) done.add(group)
    }
    if (owners.size) {
      total += step
      pending += step
      for (const k of owners) active[k] += step
    }
    if (done.size) {
      // Equal finishing times in different areas remain unassigned.
      completed[done.size === 1 ? done.values().next().value : 4] += pending
      pending = 0
    }
  }
  assert.equal(
    total,
    completed.reduce((a, b) => a + b),
  )
  assert(total > 0 && Math.round(gpu * 1e6) === total)
  return [...active, total, ...completed].map((ns) => ns / 1e6)
}

export function areas(file) {
  const { labels, runs, api } = JSON.parse(gunzipSync(readFileSync(file)))
  assert.equal(api, 'webgpu')
  assert.equal(runs.length, 5)
  const runsByArea = runs.map(({ data }) => {
    const samples = data.measures.slice(60).map(({ timing }) => partition(labels, timing))
    assert.equal(samples.length, 240)
    return samples[0].map((_, i) => quantiles(samples.map((row) => row[i])))
  })
  return runsByArea[0].map((_, i) =>
    ['p50', 'p95'].map((q) => quantiles(runsByArea.map((r) => r[i][q])).p50),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const key of inventory().filter((k) => k.startsWith('webgpu-') && !k.includes('.controls'))) {
    const name = key + '.json.gz'
    const stats = areas('docs/features/graphics/v1/measurements/' + name)
    console.log(
      name,
      ...stats.slice(0, 5).map((v) => v.map((n) => n.toFixed(3)).join('/')),
      'steps',
      ...stats.slice(5).map((v) => v.map((n) => n.toFixed(3)).join('/')),
    )
  }
}
