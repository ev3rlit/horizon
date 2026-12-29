// Summarize the four controls on each actual sampling grid. Keep enough
// evidence to rebuild the selection without a GPU, as well as the raw pins.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { read, hash } from '../improvement/reference.mjs'
import * as maps from './prior.mjs'
import { records, checkLedger } from './ledger.mjs'
import { screenColor } from './swatch.mjs'
import { recipes, compact, choose, baseline, judge } from './decision.mjs'

export function capture(folder, id, stage, charges) {
  const getPath = (name) => join(folder, stage, name, id + '.json')
  if (!existsSync(getPath('large')) || !existsSync(getPath('small'))) return null
  const high = read(getPath('large')),
    low = read(getPath('small'))
  if (high.transfer !== 'checked') return null
  const old = maps.original.get(id)
  for (const key of ['sourceHash', 'basisHash', 'width', 'height', 'extentM', 'browser', 'script', 'id'])
    assert.deepEqual(high[key], old[key], id + ' ' + key)
  assert.equal(low.original, maps.summary.get(id).raw)
  assert.equal(high.samples.length, 4)
  assert.equal(low.samples.length, 4)
  assert.equal(high.differences.length, 4)
  const cross = high.differences.some((r) =>
    r.drift.some((x) => r.changes !== 'color' || ![4, 6].includes(x.lane)),
  )
  const unstable = high.differences.some((r) => r.drift.length > 0)
  const [pair, paint, relief, off] = low.samples
  const from = maps.parentTrial(folder, stage, id)
  if (stage === 'p7') assert.deepEqual(off.planes.slice(1), low.contourBase.slice(1), id)
  else if (from) {
    const parent = read(join(folder, from, 'small', id + '.json')).samples[0]
    assert.deepEqual(off.planes, parent.planes, id)
    const parentHigh = read(join(folder, from, 'large', id + '.json')).samples[0]
    assert.equal(high.samples[3].raw, parentHigh.raw, id)
    assert.equal(off.serial, parent.serial, id)
  } else assert.deepEqual(off.planes, low.before, id)
  assert.deepEqual(paint.planes, [pair.planes[0], ...off.planes.slice(1)])
  assert.deepEqual(relief.planes, [off.planes[0], ...pair.planes.slice(1)])
  assert.equal(pair.planes[1], off.planes[1])
  const items = high.samples.map((row, i) => {
    const recipe = recipes[i]
    const { serial, version, steps, key, digest, params } = read(getPath(recipe))
    const charge = charges[serial - 1]
    const small = low.samples[i]
    assert.deepEqual(
      [charge.id, charge.key, charge.base, charge.version, charge.params],
      [id, key, old.samples[1].key, version, params],
    )
    assert.deepEqual(
      [row.side, small.recipe, row.serial, small.serial, row.key, small.key, row.digest, small.digest],
      [recipe, recipe, serial, serial, key, key, digest, digest],
    )
    assert.equal(row.backend, 'webgpu')
    assert.equal(row.coverage, high.samples[3].coverage)
    if (!cross) {
      // The pigment is the same for the paired and pigment controls.
      assert.equal(row.planes[0], high.samples[i < 2 ? 0 : 2].planes[0], id)
      assert.deepEqual(row.planes.slice(2), high.samples[i % 2].planes.slice(2), id)
    }
    const frequencies = row.matchedBaseline ? maps.spectra.get(id).samples[1] : row.frequencies
    return {
      stage,
      recipe,
      serial,
      steps,
      key,
      digest,
      raw: row.raw,
      cross,
      unstable,
      large: compact(row, frequencies),
      small: compact(small),
      raw128: maps.keyOf(small.planes),
    }
  })
  return {
    stage,
    observer: high.observer,
    low: hash(readFileSync(getPath('small'))),
    high: hash(readFileSync(getPath('large'))),
    differences: high.differences.map((d) => d.drift),
    items,
  }
}
export function swatchCheck({ id, tests }, observe) {
  const base = baseline(id, maps)
  const items = tests.flatMap((t) => t.items)
  return screenColor(id, (skipped) => choose(base, items, skipped), observe)
}
export function selection(record, charges) {
  const { id, tests, swatches } = record
  const confirmed = swatches && swatchCheck(record, (_item, i) => swatches[i])
  if (confirmed) assert.deepEqual(confirmed.attempts, swatches, id)
  const winner =
    confirmed?.row ??
    choose(
      baseline(id, maps),
      tests.flatMap((t) => t.items),
    )
  const { serial, stage, recipe, digest, key } = winner
  const { params } = charges[serial - 1]
  return { id, stage, recipe, serial, digest, key, params }
}
export function table(folder, stages, strict = false) {
  const queue = records(join(folder, 'submissions.jsonl'))
  checkLedger(queue)
  const data = [],
    selected = [],
    rejections = []
  for (const id of maps.ids) {
    const expected = stages.filter(
      (s) =>
        !(s === 't7' || s === 'r6' || s === 'j6' || s.startsWith('n')) ||
        existsSync(join(folder, s, 'neutral', id + '.json')),
    )
    const tests = expected.map((s) => capture(folder, id, s, queue)).filter(Boolean)
    if (!tests.length || tests[0].stage !== 'p4') continue
    if (strict) assert.equal(tests.length, expected.length, id)
    const record = { id, tests }
    const base = baseline(id, maps)
    const pick = selection(record, queue)
    for (const t of tests)
      for (const row of t.items.slice(0, 3)) rejections.push(...judge(base, row).reasons)
    selected.push(pick)
    data.push(record)
  }
  if (strict) assert.equal(data.length, 608)
  return { data, selected, rejections, queue }
}
export function vetted(folder, stages) {
  const evidence = table(folder, stages, true)
  const { data, queue } = evidence
  evidence.selected = data.map((record) => {
    const { attempts } = swatchCheck(record, ({ serial }) =>
      read(join(folder, 'checks-24', serial + '.json')),
    )
    record.swatches = attempts
    return selection(record, queue)
  })
  return evidence
}
export const tally = (arr) =>
  Object.fromEntries([...Map.groupBy(arr, (v) => v)].map(([k, rows]) => [k, rows.length]))
export function describe(data, selected, rejections) {
  const items = selected.map(
    ({ stage, recipe }, i) =>
      data[i].tests.find((t) => t.stage === stage).items[recipes.indexOf(recipe)],
  )
  const old = selected.map((r) => baseline(r.id, maps))
  const change = items.map((item, i) => judge(old[i], item))
  const summary = (rows, k) => tally(rows.map((r) => r[k].status))
  return {
    seen: data.length,
    strategy: tally(selected.map((r) => r.stage + '/' + r.recipe)),
    native: [summary(old, 'large'), summary(items, 'large')],
    coarse: [summary(old, 'small'), summary(items, 'small')],
    gained: tally(change.flatMap((x) => x.native.gained)),
    lower: items.filter((item, i) => item.small.emss < old[i].small.emss).length,
    rejections: tally(rejections),
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [folder, action, ...stages] = process.argv.slice(2)
  assert.ok(['preview', 'preview-vetted'].includes(action) && stages[0] === 'p4')
  const { data, selected, rejections } = (action === 'preview' ? table : vetted)(folder, stages)
  console.log(JSON.stringify(describe(data, selected, rejections)))
}
