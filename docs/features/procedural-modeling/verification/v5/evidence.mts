// Verify complete real-host runs before archiving any image. With no arguments
// verify the checked-in receipts and the selected full-resolution frames.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const snapshots = ['editor-webgl2', 'editor-webgpu', 'example-webgl2', 'example-webgpu', 'file-webgl2']
const exchange = ['to-app', 'to-editor', 'reverse-app', 'reverse-editor']
const names = [...snapshots, ...exchange, 'from-app-cli', 'from-editor-cli', 'views']
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const sum = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const sha = (path: string) => 'sha256:' + sum(readFileSync(path))
const [folder, archive] = process.argv.slice(2)
if (Boolean(folder) !== Boolean(archive))
  throw Error('Pass a fresh report directory and an empty output path')
const out = archive ?? fileURLToPath(new URL('./integration', import.meta.url))
const reports = folder
  ? Object.fromEntries(names.map((n) => [n, read(join(folder, n, 'report.json'))]))
  : read(join(out, 'reports.json'))
const selected: Record<string, Buffer> = {}
function shot(dir: string, name: string, expected: string, keep: boolean) {
  if (!folder && !keep) return
  const file = dir + '-' + name + '.png'
  const bytes = readFileSync(folder ? join(folder, dir, name + '.png') : join(out, file))
  assert.equal(sum(bytes), expected, file)
  if (keep) selected[file] = bytes
}
for (const name of names) assert.equal(reports[name].phase, 'complete', name)
for (const name of [...snapshots, ...exchange]) {
  const r = reports[name]
  assert.equal(r.measure, false)
  assert.equal(r.ready.api, r.api === 'webgpu' ? 'WebGPU' : 'WebGL 2')
  assert.ok(r.ready.adapter)
  assert.deepEqual(r.build, reports[r.host + '-webgl2'].build)
  if (snapshots.includes(name)) {
    assert.equal(r.host + '-' + r.api, name)
    assert.equal(r.checks.controls, 17)
    assert.equal(r.before.state.bed, '1580')
    assert.equal(r.dragging.state.phase, 'preview')
    assert.equal(r.after.state.phase, 'settled')
    assert.equal(r.after.state.bed, '2080')
    assert.equal(r.checks.undo, 1580)
    assert.equal(r.checks.redo, 2080)
    assert.equal(r.checks.roundTrip, 1820)
    if (folder) assert.equal(sha(join(folder, name, 'talus.json')), reports['to-app'].sentValues.from)
  } else {
    const a = r.sentValues
    assert.equal(a.count + a.target, 104)
    assert.equal(a.count, r.host === 'editor' ? 48 : 56)
    assert.equal(Number(r.sent.state.bed), a.next)
  }
  for (const [key, v] of Object.entries(r) as [string, { sha256?: string }][]) {
    if (!v?.sha256) continue
    const keep =
      (name === 'editor-webgl2' && ['before', 'after'].includes(key)) ||
      (name === 'to-app' && key === 'source') ||
      (name === 'to-editor' && key === 'rear-tyre')
    shot(name, key, v.sha256, keep)
  }
}
for (const [cli, receiver] of [
  ['from-app-cli', 'to-editor'],
  ['from-editor-cli', 'reverse-app'],
]) {
  const r = reports[cli]
  assert.equal(r.to.digest, reports[receiver].sentValues.from)
  assert.equal(r.to.values.bedLength, 1910)
  if (folder) {
    assert.equal(r.to.digest, sha(join(folder, cli, 'relay.model.json')))
    assert.equal(
      r.from.digest,
      sha(
        join(
          folder,
          ...(cli === 'from-app-cli'
            ? ['to-app', 'changed.model.json']
            : ['editor-webgl2', 'talus.json']),
        ),
      ),
    )
  }
}
if (folder)
  assert.equal(
    sha(join(folder, 'reverse-app', 'changed.model.json')),
    reports['reverse-editor'].sentValues.from,
  )
const views = reports.views
assert.equal(views.resources.handles, 0)
assert.ok(Object.values(views.resources.live).every((n) => n === 0))
const expected = [
  'front',
  'rear',
  'side',
  'head',
  'tail',
  'wheel',
  'pillar',
  'wiper',
  'bed',
  'box',
  'rear-paint',
]
assert.deepEqual(
  views.frames.map((f: { data: { name: string } }) => f.data.name),
  expected,
)
for (const { data, samples, sha256 } of views.frames) {
  assert.equal(samples.length, 32)
  assert.equal(data.instances, 198)
  assert.equal(data.matte, data.name !== 'rear-paint')
  shot('views', data.name, sha256, true)
}
if (folder) {
  mkdirSync(out)
  for (const [name, b] of Object.entries(selected)) writeFileSync(join(out, name), b, { flag: 'wx' })
  writeFileSync(join(out, 'reports.json'), JSON.stringify(reports, null, 2) + '\n', { flag: 'wx' })
}
console.log(names.length, 'complete reports,', Object.keys(selected).length, 'verified archive images')
