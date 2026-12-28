// Separate entry point. No sample or authoring application is linked into the player.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  readModelProjectSync,
  packModelProject,
  projectDigest,
  setProjectValues,
} from '../../../../../packages/engine/src/modeling/project-source.ts'
import {
  compileModelProject,
  type ProjectEvaluation,
} from '../../../../../packages/engine/src/modeling/project-plan.ts'
import { EngineFault, type Result } from '../../../../../packages/engine/src/result.ts'
import { receipt } from './receipt.mts'
function read<T>(value: Result<T>): T {
  if (!value.ok) throw new EngineFault(value.error)
  return value.value
}
const [file, evidence, output] = process.argv.slice(2)
const original = statSync(file).isDirectory()
const source = read(
  readModelProjectSync(
    original
      ? {
          entry: 'project.yaml',
          files: readdirSync(file)
            .reverse()
            .map((path) => ({ path, text: readFileSync(join(file, path), 'utf8') })),
        }
      : { packageText: readFileSync(file, 'utf8') },
  ),
)
assert.equal(read(packModelProject(source)), readFileSync(original ? 'talus.model.json' : file, 'utf8'))
const plan = read(compileModelProject(source))
if (evidence === 'modules') {
  const root = source.files.find((f) => f.path === source.entry)!
  let rootText = root.text
  const files = source.files.map((f) => {
    const text =
      f.path === 'tyre.json'
        ? f.text.replace(/"stationCount":\s*56/, '"stationCount":48')
        : f.path === 'cab.json'
          ? f.text.replace('["choose","$back",4,21]', '["choose","$back",4,23]')
          : f.text
    if (f.path === 'tyre.json' || f.path === 'cab.json') {
      assert.notEqual(text, f.text)
      rootText = rootText.replace(projectDigest(f.text), projectDigest(text))
    }
    return { ...f, text }
  })
  files.find((f) => f.path === source.entry)!.text = rootText
  const next = read(readModelProjectSync({ entry: source.entry, files }))
  const updated = read(compileModelProject(next))
  const before = read(plan.evaluate(source.root.values, false)),
    after = read(updated.evaluate(source.root.values, false))
  const mesh = (p: ProjectEvaluation, name: string) => p.artifact.meshes.find((m) => m.id === name)!
  assert.equal(
    mesh(before, 'wheel_tread').indices.length - mesh(after, 'wheel_tread').indices.length,
    56 * 36,
  )
  for (const name of ['wiper_rubber', 'canopy_glass'])
    assert.notDeepEqual(mesh(before, name).positions, mesh(after, name).positions)
  for (const name of ['frame_liner', 'wheel_alloy'])
    assert.deepEqual(mesh(before, name).positions, mesh(after, name).positions)
  const glass = (p: ProjectEvaluation) => mesh(p, 'canopy_glass').positions
  const offset = 17 * 3 + 1
  const a = 0.08,
    band = 0.145
  const delta = (1 - a - a / (2 / band - 1)) * 2
  assert.ok(Math.abs(1000 * (glass(after)[offset] - glass(before)[offset]) - delta) < 0.0002)
  const back = (34 + 1) * (16 + 1) * 3
  assert.deepEqual(glass(before).slice(back), glass(after).slice(back))
  writeFileSync(output, read(packModelProject(next)), { flag: 'wx' })
  console.log(receipt(after).sha256)
} else if (output) {
  const values = { ...source.root.values, bedLength: 1930, crown: 52 }
  const next = read(setProjectValues(source, values))
  const frame = read(plan.evaluate(values, false))
  writeFileSync(output, read(packModelProject(next)), { flag: 'wx' })
  console.log(receipt(frame).sha256)
} else if (evidence?.endsWith('.jsonl')) {
  const lines = readFileSync(evidence, 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(lines.length, 78)
  let prior: ProjectEvaluation | undefined
  for (const [index, { values, preview, sha256 }] of lines.entries()) {
    prior = read(plan.evaluate(values, preview, prior))
    assert.equal(receipt(prior).sha256, sha256, 'sweep case ' + index)
    if (index % 10 === 0) console.log('compared', index + 1)
  }
  console.log('78/78 byte-exact against independent 6493ad43 sweep')
} else if (evidence) {
  const frames = JSON.parse(readFileSync(evidence, 'utf8')).frames
  assert.equal(frames.length, 6)
  for (const { name, preview, all, frontDoor, wiper, wheel } of frames) {
    const preset = Object.values(plan.presets).find((p) => p.label === name)!
    const p = read(plan.evaluate(preset.values, preview))
    assert.equal(new Set([...p.parts.values()].map((b) => b.id)).size, 26)
    assert.equal(new Set(p.artifact.instances.map((i) => i.material)).size, 21)
    assert.equal(
      p.artifact.meshes.filter((m) => p.artifact.instances.filter((i) => i.mesh === m).length > 1)
        .length,
      59,
    )
    assert.deepEqual(receipt(p), all)
    for (const [id, ref] of Object.entries({ frontDoor, wiper, wheel }))
      assert.deepEqual(receipt(p, id), ref)
    console.log(name, preview ? 'preview' : 'detail', all.sha256)
    if (original && !preview && name === '더블캡') {
      // Deliberately corrupt three attributes without changing array sizes or draw order.
      const mesh = p.artifact.meshes.find((m) => m.id === 'wheel_tread')!
      for (const data of [mesh.normals, mesh.uvs!, mesh.indices]) {
        const first = data[0]
        const i = data.findIndex((n) => n !== first)
        assert.ok(i > 0)
        data[0] = data[i]
        data[i] = first
        assert.notEqual(receipt(p, 'wheel').sha256, wheel.sha256)
        data[i] = data[0]
        data[0] = first
      }
      assert.deepEqual(receipt(p), all)
    }
  }
} else console.log(receipt(read(plan.evaluate(source.root.values, false))).sha256)
