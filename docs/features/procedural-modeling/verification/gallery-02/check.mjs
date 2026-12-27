// Run at the repository root. Count the actual GLB nodes and indices independently
// of the gallery's GLB reader, and reopen the editable files with the official CLI.
import { readFileSync as read } from 'node:fs'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { join } from 'node:path'
const root = process.argv[2]
if (!root) throw Error('Expected the new gallery output directory')
const labels = ['car', 'robot', 'interior', 'tree', 'fox'].flatMap((id) => [id, id + '-edited'])
const json = (path) => JSON.parse(read(join(root, path), 'utf8'))
const changes = json('changes.json')
const baseline = (name) => JSON.parse(read(new URL(name, import.meta.url), 'utf8'))
const html = read(root + '/index.html', 'utf8')
const views = [...html.matchAll(/<img [^>]*src="data:image\/png;base64,([^"]+)"/g)].map((m) => m[1])
const links = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1])
const rows = json('summary.json')
assert.deepEqual(
  rows.map((r) => r.label),
  labels,
)
assert.deepEqual(changes, baseline('changes.json'))
assert.deepEqual(rows, baseline('summary.json'))
assert.equal(rows.length, 10)
assert.equal(views.length, 10)
assert.equal(links.length, 10)
for (const id of ['before', 'after', 'both']) {
  assert.ok(html.includes('for="' + id + '"'))
  assert.ok(html.includes('id="' + id + '"'))
  assert.ok(html.includes('#' + id + ':checked~nav'))
}
for (const [i, { label, placements, meshes, triangles, bytes, losses, recipe }] of rows.entries()) {
  const path = label + '/' + label,
    base = root + '/' + path
  assert.equal(links[i], path + '.glb')
  assert.equal(views[i], read(base + '.png').toString('base64'))
  assert.deepEqual(JSON.parse(read(base + '.recipe.json')), recipe)
  const doc = JSON.parse(read(base + '.glb.json'))
  assert.equal(doc.losses.length, losses)
  assert.deepEqual(
    doc.losses.map((l) => l.item),
    [
      'calls',
      'history',
      'selection',
      'polygons',
      'corners',
      ...(recipe.model === 'fox' ? ['sculpt', 'sculpt'] : []),
    ],
  )
  const buf = read(base + '.glb')
  assert.equal(buf.toString('ascii', 0, 4), 'glTF')
  assert.equal(buf.readUInt32LE(4), 2)
  assert.equal(buf.readUInt32LE(8), bytes)
  assert.equal(buf.length, bytes)
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + buf.readUInt32LE(12)))
  assert.equal(gltf.nodes.length, placements)
  assert.equal(gltf.meshes.length, meshes)
  assert.equal(
    gltf.nodes
      .flatMap((n) => gltf.meshes[n.mesh].primitives)
      .reduce((sum, p) => sum + gltf.accessors[p.indices].count / 3, 0),
    triangles,
  )
  const response = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'packages/cli/src/main.ts',
        'inspect',
        'model',
        '--file',
        base + '.source.json',
        '--assets',
        base + '.assets.json',
        '--json',
      ],
      { encoding: 'utf8' },
    ),
  )
  assert.ok(response.ok)
  const m = response.value.model
  assert.equal(m.instances, placements)
  assert.equal(m.prototypes, meshes)
  assert.ok(m.parts.every((p) => p.volume > 0))
  console.log(label, m.instances, m.prototypes, triangles)
}

for (const { id, retained } of changes.pairs) {
  const input = (suffix, ext) => json(id + suffix + '/' + id + suffix + '.' + ext + '.json')
  const shapes = input('', 'assets').shapes
  assert.deepEqual(input('', 'assets'), input('-edited', 'assets'))
  assert.equal(Object.keys(shapes).length, retained)
  function placements(suffix) {
    return new Map(
      input(suffix, 'source')
        .program.compose.filter((step) => step.use === 'part.place@1')
        .map(({ options }) => [options.id, options]),
    )
  }
  const a = placements(''),
    b = placements('-edited')
  let moved = 0
  for (const [key, value] of a) {
    assert.ok(b.has(key))
    if (JSON.stringify(value) !== JSON.stringify(b.get(key))) moved++
  }
  console.log(id, { retained, changedPlacements: moved, added: b.size - a.size })
}
