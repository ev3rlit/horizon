// Verification after selection. A periodic declaration does not guarantee a
// visible row in the final image. Read the same empty-phase statistics back
// from the sealed grids and report misses separately from the EMSS grade.
import assert from 'node:assert/strict'
import { stats } from './review.mjs'
import { registration } from './register.mjs'
import { ids, original } from './prior.mjs'

const eq = assert.deepEqual
const reliable = (row) => row.cycles >= 2 && row.fundamental > 0.035 && row.contrast >= 8
const distance = (a, b) =>
  (Math.abs(Math.atan2(Math.sin(2 * (b - a)), Math.cos(2 * (b - a)))) * 90) / Math.PI
export function inspectPattern(source, actual) {
  const a = source[source.axis],
    b = actual[actual.axis]
  const onAxis = source.axis === actual.axis && reliable(b)
  const marked = source.coherence >= 0.105 && actual.coherence >= 0.105
  const degrees = marked ? distance(source.angle, actual.angle) : null
  return {
    degrees,
    aligned: marked && degrees <= 15,
    onAxis,
    intervalError:
      onAxis && source.heightM && actual.heightM ? Math.abs(actual.heightM / source.heightM - 1) : null,
    rows: onAxis && a.cycles === b.cycles,
    columns:
      onAxis &&
      reliable(source.cross) &&
      reliable(actual.cross) &&
      source.cross.cycles === actual.cross.cycles,
  }
}
export function patterns(item) {
  return item.samples.map((s) => inspectPattern(item.source, s.value))
}
// Restrict the course diagnostic to the same 223 reliable source profiles,
// even if the selected declaration doesn't regenerate the original spacing.
export function patternCard(item, info) {
  if (!info.layout) return
  eq(item.id, info.id)
  const planned = registration(info.layout, info.input, original.get(item.id))
  const values = patterns(item)
  const r = item.source
  const card = {}
  if (planned?.courses) {
    const profiles = [r, ...item.samples.map((s) => s.value)]
    card.courses = profiles.map((s) =>
      reliable(s[s.axis]) ? { axis: s.axis, cycles: s[s.axis].cycles, pitchM: s.heightM } : null,
    )
    card.counts = values.map((v) => v.rows)
  }
  if (r.coherence >= 0.105) card.degrees = values.map((v) => v.degrees)
  return card
}
function switchCount(rows, test) {
  const gained = [],
    lost = []
  let before = 0,
    after = 0
  for (const { id, values } of rows) {
    const [a, b] = values.map(test)
    if (a) ++before
    if (b) ++after
    if (a && !b) lost.push(id)
    if (!a && b) gained.push(id)
  }
  return { n: rows.length, before, after, gained, lost }
}
function courseReport(rows) {
  const parallel = rows.filter((r) => r.values.every((v) => v.intervalError != null))
  const orthogonal = rows.filter((r) => reliable(r.source.cross))
  return {
    sameAxis: switchCount(rows, (v) => v.onAxis),
    exact: switchCount(rows, (v) => v.rows),
    withinFivePercent: switchCount(rows, (v) => v.intervalError != null && v.intervalError <= 0.05),
    bothCounts: switchCount(orthogonal, (v) => v.rows && v.columns),
    pairedIntervalError: [0, 1].map((i) => stats(parallel.map((r) => r.values[i].intervalError))),
  }
}
export function auditGeometry({ patterns: rows, features, high, chosen, events }, observer) {
  eq(
    rows.map((v) => v.id),
    ids,
  )
  eq(
    new Set(
      events
        .filter((e) => e.status === 'checked' && e.stage === 'final/geometry')
        .flatMap((e) => e.subjects),
    ),
    new Set(ids),
  )
  const all = []
  for (const [i, row] of rows.entries()) {
    const { id, source, samples } = row
    const grade = high[i]
    eq([row.observer, row.transfer, samples.length], [observer, 'checked', 2], id)
    for (const name of [
      'id',
      'sourceHash',
      'basisHash',
      'revision',
      'script',
      'browser',
      'family',
      'width',
      'height',
      'extentM',
      'metric',
    ])
      eq(row[name], grade[name], id + ' ' + name)
    for (const [j, sample] of samples.entries()) {
      for (const k of ['key', 'digest', 'side', 'backend', 'raw']) eq(sample[k], grade.samples[j][k], id)
    }
    if (samples[0].raw === samples[1].raw) eq(samples[0].value, samples[1].value, id)
    const info = features.get(id)
    if (!info.layout) continue
    const { roles, id: _, sourceHash, basisHash, ...measured } = info.layout
    eq(measured, source, id)
    const planned = registration(info.layout, info.input, original.get(id))
    const selected = chosen.get(id).params.registration
    if (selected) eq(selected, planned, id)
    all.push({ id, source, planned, selected, values: patterns(row) })
  }
  eq(all.length, 608)
  const courses = all.filter((r) => r.planned?.courses)
  const slanted = all.filter((r) => r.planned && !r.planned.courses)
  eq([courses.length, slanted.length], [223, 51])
  const directions = all.filter((r) => r.source.coherence >= 0.105)
  const known = directions.filter((r) => r.values.every((v) => v.degrees !== null))
  return {
    observer,
    checked: rows.length,
    affected: all.length,
    courses: courseReport(courses),
    adopted: courseReport(courses.filter((r) => r.selected?.courses)),
    oriented: switchCount(slanted, (v) => v.aligned),
    directional: switchCount(directions, (v) => v.aligned),
    pairedAngleErrorDeg: [0, 1].map((i) => stats(known.map((r) => r.values[i].degrees))),
  }
}
