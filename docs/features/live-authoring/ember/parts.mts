// EMBER film. Single-group variation of the Live Canvas example.
// Run from this Everlight worktree with the existing SESSION supplied by live:moto.
// ember() { node --import tsx docs/features/live-authoring/ember/parts.mts "$SESSION" "$@"; }
import assert from 'node:assert/strict'
import { author, millimetres } from '../../../../examples/procedural-modeling/author.mts'
import {
  motorcycleProject,
  extendMotorcycle,
  type Stage,
} from '../../../../examples/procedural-modeling/motorcycle/design.ts'
import { projectDigest, type ProjectSource } from 'everlight-engine/authoring'
const phases = ['wheels', 'frame', 'engine', 'body', 'finish'] as const
const plan = phases.map((phase) => ({
  phase,
  ids: JSON.parse(motorcycleProject(phase).files[0].text).groups.map(
    (g: { id: string }) => g.id,
  ) as string[],
}))
const ids = plan.at(-1)!.ids
// Generate the same source as the five-stage author while revealing one more group.
function trim(files: { path: string; text: string }[], count: number) {
  const [entry, module] = files
  const root = JSON.parse(entry.text),
    parts = JSON.parse(module.text)
  assert.deepEqual(
    root.groups.slice(0, count).map((g: { id: string }) => g.id),
    ids.slice(0, count),
  )
  const tail = root.groups.splice(count)
  for (const { id } of tail) delete parts.functions[id]
  module.text = JSON.stringify(parts)
  const hash = projectDigest(module.text)
  if (count <= plan[0].ids.length) {
    root.lock.modules[module.path] = hash
    entry.text = JSON.stringify(root, null, 2)
  } else {
    // Keep existing source bytes and every edit. Only shorten the freshly generated suffix.
    const previous = root.lock.modules[module.path]
    const suffix = ',' + JSON.stringify(tail).slice(1, -1)
    if (tail.length) {
      assert.equal(entry.text.split(suffix).length, 2)
      entry.text = entry.text.replace(suffix, '')
    }
    entry.text = entry.text.replace(previous, hash)
  }
}
if (process.argv[3] === 'add') {
  const id = process.argv[4]
  if (!ids.includes(id)) throw Error('Unknown group')
  process.argv.splice(3, 2, '+' + id)
}
await author<string>({
  id: 'ember',
  stages: ids.map((id) => '+' + id),
  open(key) {
    assert.equal(key, '+' + ids[0])
    const source = motorcycleProject('wheels')
    trim(source.files, 1)
    return source
  },
  extend(source: ProjectSource, key: string) {
    const index = source.root.groups.length
    assert.equal(key, '+' + ids[index])
    const stage: Stage = plan.find((s) => s.ids.includes(key.slice(1)))!.phase
    const extra = extendMotorcycle(source, stage)
    trim(extra.changes, index + 1)
    return extra
  },
  adjustments: {
    saddle: (amount) => ({ saddleHeight: millimetres(amount) }),
    lamp: (amount) => ({ lampHeight: millimetres(amount) }),
  },
})
