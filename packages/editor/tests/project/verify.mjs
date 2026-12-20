// Run in its own Node process. No renderer, IPC, serializer or saved-state input.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { isMap, parseDocument } from 'yaml'
import { defineWorld } from '../../../../src/engine/world.ts'

const yaml = 'worlds/forest.world.yaml'
const json = 'worlds/control.world.json'
const manifest = 'everlight.project.json'
const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
function decode(path, bytes) {
  if (path === json) return JSON.parse(bytes.toString())
  const doc = parseDocument(bytes.toString())
  assert.deepEqual(doc.errors, [])
  assert.deepEqual(doc.warnings, [])
  assert.ok(isMap(doc.contents) && !doc.contents.flow, 'expected a YAML block mapping')
  return doc.toJS()
}
const feature = (world, id) => {
  const found = world.architecture.features.filter((f) => f.id === id)
  assert.equal(found.length, 1, id)
  return found[0]
}
export async function inspectFiles(original, project, path) {
  assert.ok(path === yaml || path === json)
  const sibling = path === yaml ? json : yaml
  const files = {}
  let expected, actual
  for (const name of [path, sibling, manifest]) {
    const before = await readFile(join(original, name))
    const after = await readFile(join(project, name))
    files[name] = { before: hash(before), after: hash(after), identical: after.equals(before) }
    if (name === path) {
      expected = decode(name, before)
      actual = decode(name, after)
      assert.ok(!files[name].identical, 'original file must change')
    } else {
      assert.ok(files[name].identical, 'unexpected byte changes in ' + name)
      if (name === sibling) assert.deepEqual(decode(name, before), expected)
    }
  }
  for (const id of ['east-guard', 'west-guard']) assert.equal(feature(expected, id).height, 470)
  feature(expected, 'east-guard').height = 510
  assert.deepEqual(actual, expected, 'the full declaration must differ only in east-guard.height')
  assert.deepEqual(defineWorld(actual), expected)
  const heights = Object.fromEntries(
    ['east-guard', 'west-guard'].map((id) => [id, feature(actual, id).height]),
  )
  return {
    pid: process.pid,
    source: join(project, path),
    path,
    format: path === yaml ? 'YAML block mapping' : 'JSON',
    files,
    heights,
    valid: true,
    onlyChange: 'architecture.features[east-guard].height',
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await inspectFiles(...process.argv.slice(2))))
}
