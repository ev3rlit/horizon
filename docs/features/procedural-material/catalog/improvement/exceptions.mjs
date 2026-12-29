import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const { byId, layouts } = JSON.parse(read('../channels.json'))
const records = read('source.jsonl').trim().split('\n').map(JSON.parse)
assert.equal(records.length, 878)
assert.deepEqual(records.map((r) => r.id).sort(), Object.keys(byId).sort())
const headers = [
  'id',
  'layout',
  'absent',
  'glTF.color',
  'Blender.color',
  'colorFile',
  'extentM',
  'heightScaleM',
  'heightZero',
  'normalStrength',
  'metallic',
  'AO.median',
  'arm.R.min,median,max',
  'evidence',
]
const rows = [headers],
  height = [['id', 'extentM', 'role', 'authoring', 'packedData', 'profile']]
for (const r of records) {
  const layout = byId[r.id],
    fields = layouts[layout]
  const absent = ['Diffuse', 'Displacement', 'nor_gl', 'Rough', 'AO'].filter((k) => !(k in fields))
  const role = r.physical ? 'authored-scale' : r.pins.Displacement ? 'disabled-or-zero' : 'no-image'
  if (!r.physical)
    height.push([
      r.id,
      r.extentM.join('x'),
      role,
      r.pins.blend[0],
      r.pins.Displacement?.[0] ?? '-',
      'unresolved',
    ])
  if (!absent.length) continue
  assert.equal(r.colorKey, r.glColor)
  assert.equal(r.colorKey, r.blendColor)
  for (const key of ['gltf', 'blend', 'mtlx', r.colorKey, 'nor_gl', 'Rough', 'arm'])
    assert.match(r.pins[key][0], /^[0-9a-f]{64}$/)
  if (absent.includes('AO')) {
    assert.equal(r.glAO, null)
    assert.equal(r.ao, null)
    assert.ok(!r.pins.AO)
  }
  if (absent.includes('Displacement')) {
    assert.equal(r.physical, false)
    assert.ok(!r.pins.Displacement)
  }
  assert.equal(r.negative, 0)
  const h = r.binding.height
  rows.push([
    r.id,
    layout,
    absent.join(','),
    r.glColor,
    r.blendColor,
    r.pins[r.colorKey][2],
    r.extentM.join('x'),
    h?.scaleM ?? role,
    h?.zero ?? '-',
    r.binding.normal,
    r.binding.metal,
    r.ao?.[1] ?? 'unbound',
    r.packed[0].range.join(','),
    r.revision,
  ])
}
assert.equal(rows.length - 1, 12)
assert.equal(height.length - 1, 17)
for (const [file, data] of [
  ['exceptions', rows],
  ['unscaled', height],
]) {
  const text = data.map((r) => r.join('\t')).join('\n') + '\n'
  const name = file + '.tsv'
  if (process.argv.includes('--check')) assert.equal(text, read(name))
  else writeFileSync(new URL(name, import.meta.url), text)
}
console.log({ exceptional: rows.length - 1, unscaled: height.length - 1 })
