// Deterministic join. Measurements remain in the offline development tree. The catalog
// compiler accepts only the small, non-spatial parameters returned by recipe().
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { read, lines } from './reference.mjs'
import { fixed } from './structure.mjs'
import { rows } from '../audit.mjs'
import { targets } from '../design.mjs'
const [root, out] = process.argv.slice(2)
const previous = new Map(lines('../normal-observations.jsonl').map((x) => [x.id, x]))
const goals = new Map(targets.map((t) => [t[0], t]))
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const angle = (x) => Math.tan((x * Math.PI) / 180)
function recipe(r, p) {
  const [, , , , main, secondary, , metric] = goals.get(r.id)
  const s = p.shape
  const width = Math.min(...r.extentM)
  const grain = s.sizeM?.[1]
  const pitch = s.pitchM.filter(Boolean)
  const period = pitch.length ? Math.min(...pitch) : null
  const direction = s.axis
  const theta = p.reference.angleDeg?.[2] ?? previous.get(r.id).angleDeg[2]
  const length =
    p.reference.heightM && s.span > 0 ? s.span / Math.max(0.001, angle(theta)) : width * 0.04
  const old = p.morph.span / Math.max(0.001, angle(p.generated.angleDeg?.[2] ?? 0))
  // If a motif is too steep for its height band, add a broad undulation. Otherwise
  // add a shallow, finer field. The coefficients are solved from the two basis fields.
  const wavelength =
    length > old && p.reference.heightM
      ? clamp(length * 6, width * 0.08, width * 0.9)
      : clamp(length * 0.58, width * 0.019, width * 0.15)
  return {
    id: r.id,
    sourceColor: r.colorKey,
    measure: {
      pitchM: metric === 'pitch' && period ? fixed(period) : null,
      grainM: grain && grain >= width / 90 ? fixed(grain) : null,
      orientation: direction === null ? null : fixed(direction),
      axis: fixed(s.coherence),
      area: fixed(s.area),
      wavelenM: fixed(Math.max(0.00001, wavelength)),
      cloudM: fixed(clamp(length * 2.1, width * 0.024, width * 0.6)),
      metal: fixed(p.reference.metallic),
      occlusion: fixed(p.reference.ao),
      roughDelta: fixed(s.finishDelta),
      ...(metric === 'network' && s.largest !== null && { connectivity: s.largest }),
      ...(main === 'joint' &&
        metric === 'pitch' &&
        s.rowShift !== null && { stagger: Math.abs(s.rowShift) }),
    },
  }
}
const inputs = [],
  records = [],
  base = []
for (const row of rows) {
  const path = join(root, 'score', 'A', row.asset_id)
  const r = read(path + '.source'),
    p = read(path + '.json')
  assert.equal(r.id, row.asset_id)
  assert.equal(p.id, r.id)
  assert.equal(r.revision, row.files_hash)
  assert.ok(r.glColor === r.colorKey || r.blendColor === r.colorKey)
  assert.equal(r.binding.metal === 0, !r.pins.Metal, r.id)
  inputs.push(r)
  records.push(recipe(r, p))
  const { reference, generated, shape, morph, lobe, measurement, profiles } = p
  base.push({ id: r.id, reference, generated, shape, morph, lobe, measurement, B: profiles.B })
}
const save = (name, rows) =>
  writeFileSync(join(out, name + '.jsonl'), rows.map((x) => JSON.stringify(x) + '\n').join(''))
save('source', inputs)
save('parameters', records)
save('before/bands', base)
console.log({
  total: records.length,
  meter: inputs.filter((x) => x.physical).length,
  complete: base.filter((x) => x.measurement.emss !== null).length,
})
