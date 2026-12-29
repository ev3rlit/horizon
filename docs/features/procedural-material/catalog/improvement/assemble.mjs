import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { rows } from '../audit.mjs'
import { read } from './reference.mjs'
const [root, dir] = process.argv.slice(2)
const ablation = [],
  adjustments = []
for (const { asset_id: id } of rows) {
  const evaluated = read(join(root, 'score', 'structure', id + '.json'))
  const raw = read(join(root, 'structure', id + '.json'))
  const solved = read(join(root, 'solve', id + '.json'))
  assert.equal(evaluated.id, id)
  assert.equal(evaluated.raw, raw.sha256)
  assert.equal(solved.key, raw.key)
  const { warnings, ...fit } = evaluated.fit
  assert.ok(!warnings.length)
  adjustments.push({ id, adjustment: { ...solved.adjustment, fit } })
  ablation.push({
    id,
    structure: evaluated.generated,
    unadjusted: evaluated.measurement.scores,
    C0: evaluated.profiles.C0,
    reflectanceOnly: evaluated.profiles.C1,
  })
}
const save = (name, list) =>
  writeFileSync(join(dir, name + '.jsonl'), list.map((x) => JSON.stringify(x) + '\n').join(''))
save('adjustments', adjustments)
save('ablation', ablation)
console.log({ count: adjustments.length, flat: adjustments.filter((x) => !x.adjustment.gain).length })
