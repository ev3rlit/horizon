import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { hash, read } from '../improvement/reference.mjs'
import { edits, size, span, planes } from './axes.mjs'

export const batchLength = 32
export const devices = ['webgpu', 'webgl2']
export const script = hash(
  Buffer.concat(['axes-client', 'axes'].map((s) => readFileSync(new URL(s + '.mjs', import.meta.url)))),
)
export const editInput = ({ id, key, serial, revision, depth }) => ({ id, key, serial, revision, depth })
export const file = (root, device, batch) => join(root, 'axes', device + '-' + batch + '.json')
export const sheets = (root) =>
  devices.flatMap((api) => Array.from({ length: 608 / batchLength }, (_, n) => read(file(root, api, n))))
const eq = assert.deepEqual
const digest = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
const finite = (n, hi) => Number.isSafeInteger(n) && n >= 0 && n <= hi
const required = { luma: ['color'], normal: ['normal', 'height'], zero: [] }
const outputs = ['color', 'normal', 'orm', 'height']
export function inspectStroke(job, expected) {
  const { entry, runs, differences } = job
  const { id } = expected
  eq(entry, expected)
  eq(runs.length, 7)
  eq(differences.length, edits.length)
  for (const { pixels, rangeM } of runs) {
    assert.ok(pixels.length === 4 && pixels.every(digest), id)
    assert.ok(rangeM.length === 2 && rangeM.every(Number.isFinite) && rangeM[0] <= rangeM[1], id)
  }
  const issues = []
  for (const [i, { a, b, axis }] of edits.entries()) {
    const channels = differences[i]
    eq(Object.keys(channels), Object.keys(planes))
    const touched = new Set()
    const moved = runs[a].rangeM.some((v, k) => v !== runs[b].rangeM[k])
    if (moved && axis !== 'normal') issues.push({ id, i, key: 'rangeM', moved })
    for (const [key, [field, , count]] of Object.entries(planes)) {
      const [pixels, max, sum] = channels[key]
      assert.ok(finite(pixels, size ** 2) && finite(max, 255) && finite(sum, pixels * max * count))
      assert.ok(sum >= pixels && sum >= max && (pixels === 0) === (max === 0), id)
      if (pixels) touched.add(field)
      if (required[axis].includes(key)) {
        if (!pixels && (key !== 'height' || !moved)) issues.push({ id, i, key, silent: true })
      } else if (pixels && !(axis === 'normal' && key === 'displayRoughness')) {
        issues.push({ id, i, key, pixels, max, sum })
      }
    }
    for (const [n, field] of outputs.entries())
      eq(touched.has(field), runs[a].pixels[n] !== runs[b].pixels[n], id + ' ' + field)
  }
  return issues
}
export function checkSheet(row, api, index, entries) {
  eq([row.script, row.api, row.index, row.size, row.span], [script, api, index, size, span])
  assert.ok(row.browser && row.device && digest(row.build) && Number.isFinite(Date.parse(row.started)))
  eq([row.jobs.length, entries.length], [batchLength, batchLength])
  return row.jobs.flatMap((job, j) => inspectStroke(job, entries[j]))
}
export function auditEdits({ axes, edits: cpu, sheets: inspection }) {
  const count = 608 / batchLength
  eq(axes.length, count * devices.length)
  eq(cpu.length, 608)
  const { browser, device, driver, build } = axes[0]
  const identity = [browser, device, driver]
  eq(identity, [inspection[0].browser, inspection[0].device, inspection[0].driver])
  const all = cpu.map(editInput)
  const summary = {}
  for (const [d, api] of devices.entries()) {
    const frames = axes.slice(d * count, (d + 1) * count)
    const issues = []
    const work = edits.map(({ a, b, axis }) => ({ a, b, axis, minPixels: size ** 2, maxPixels: 0 }))
    for (const [i, row] of frames.entries()) {
      eq([row.browser, row.device, row.driver, row.build], [...identity, build])
      issues.push(...checkSheet(row, api, i, all.slice(i * batchLength, (i + 1) * batchLength)))
      for (const item of row.jobs) {
        for (const [k, run] of work.entries()) {
          const pixels = item.differences[k][required[run.axis][0]]?.[0] ?? 0
          run.minPixels = Math.min(run.minPixels, pixels)
          run.maxPixels = Math.max(run.maxPixels, pixels)
        }
      }
    }
    const affected = (rows) => new Set(rows.map((r) => r.id)).size
    summary[api] = {
      readings: cpu.length * edits.length,
      exact: cpu.length - affected(issues),
      silent: affected(issues.filter((v) => v.silent)),
      cross: affected(issues.filter((v) => !v.silent)),
      work,
      issues,
    }
  }
  return { browser, device, driver, build, script, size, span, ...summary }
}
