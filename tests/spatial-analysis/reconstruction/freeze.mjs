// Final decisions from 401. No comparison data is read by this entry point.
import assert from 'node:assert/strict'
import { dir, validate, save, read, log, events, file, sha } from './common.mjs'
const plan = validate(),
  history = events()
assert.ok(!history.some((x) => x.event === 'freeze'))
const choices = [
  [9, 'Preserve B height exactly. Reduce sand roughness variance after transfer.'],
  [8, 'Retain particle ranking while improving height range and lightness–roughness coupling.'],
  [9, 'Keep 13-cell grooves. Restrict wood grain to the faces, limiting variation in groove depth.'],
  [
    10,
    'Separate horizontal and vertical grout widths. Attenuate excess shift gain and improve lag error.',
  ],
  [10, 'Use fine displacement to break oversized components. Reduce excess luminance deviation.'],
  [8, 'Align anisotropy and grain scale to improve orientation distribution.'],
]
const selections = plan.runs.map(({ id }, i) => {
  const [seq, reason] = choices[i]
  const rows = history.filter((e) => e.id === id && e.event === 'observed')
  assert.equal(rows.length, history.filter((e) => e.id === id && e.event === 'reserve').length)
  assert.ok(rows.length <= plan.perMaterial)
  const sha256 = sha(file(i, seq))
  assert.equal(rows.find((e) => e.seq === seq).sha, sha256)
  const { data } = read(file(i, seq))
  assert.equal(data.structure.status, 'pass')
  assert.ok(data.complete)
  return { id, seq, reason, sha256 }
})
save(dir + '/selection.json', selections)
log('freeze', {
  sha: sha(dir + '/selection.json'),
  total: history.filter((e) => e.event === 'reserve').length,
})
