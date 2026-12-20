// Independent observer. Only engine semantics and original on-disk bytes are inputs.
import { readFile } from 'node:fs/promises'
import { parseDocument, isMap } from 'yaml'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../../src/engine/world.ts'
import { compileGame } from '../../../../src/engine/composition/simulation.ts'
import { ref } from '../../../../src/engine/composition/dsl.ts'
const [path, owner, field, event, other] = process.argv.slice(2)
const text = await readFile(path, 'utf8')
const yaml = /\.ya?ml$/.test(path)
const doc = yaml ? parseDocument(text) : undefined
if (doc) {
  assert.ok(isMap(doc.contents) && !doc.contents.flow)
  assert.deepEqual(doc.errors, [])
}
const world = defineWorld(doc ? doc.toJS() : JSON.parse(text))
const plan = compileGame(world.simulation.game)
const sim = plan.create()
const value = () => sim.read(ref(owner, field))
const initial = value()
sim.send(event, 1, owner)
const after = value()
const restart = plan.create().read(ref(owner, field))
const untouched = other ? sim.read(ref(other, field)) : undefined
assert.deepEqual([initial, after, restart], [100, 80, 100])
if (other) assert.equal(untouched, 100)
console.log(
  JSON.stringify({
    pid: process.pid,
    format: yaml ? 'YAML' : 'JSON',
    path,
    owner,
    field,
    event,
    initial,
    after,
    restart,
    untouched,
    world,
  }),
)
