// The file served to reviewers contains only randomized labels, rendered views and the ballot.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomInt, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
const [root, ...cases] = process.argv.slice(2)
assert.ok(cases.length > 0 && cases.length <= 7 && cases.length === new Set(cases).size)
const dir = join(root, 'private'),
  screen = join(root, 'blind')
mkdirSync(screen, { recursive: true })
const key = join(dir, 'assignment.json')
if (!existsSync(key)) {
  for (let n = cases.length; n > 1; n--) {
    const j = randomInt(n)
    ;[cases[n - 1], cases[j]] = [cases[j], cases[n - 1]]
  }
  const ids = Object.fromEntries(cases.map((name, i) => [String.fromCharCode(65 + i), name]))
  writeFileSync(key, JSON.stringify({ id: randomBytes(8).toString('hex'), ids }), {
    flag: 'wx',
    mode: 0o600,
  })
}
const { id, ids } = JSON.parse(readFileSync(key))
assert.deepEqual(Object.values(ids).sort(), cases.toSorted())
const items = {}
for (const [label, name] of Object.entries({ ref: 'ref', ...ids })) {
  const entry = (items[label] = {})
  for (const side of [512, 1024])
    for (const kind of [
      'diffuse',
      'directional',
      'hdri',
      'oblique',
      'color',
      'normal',
      'height',
      'roughness',
    ]) {
      const code = side + '-' + kind
      const bytes = readFileSync(join(dir, 'rendered', name, code + '.webp'))
      assert.ok(bytes.length > 40 && bytes.toString('ascii', 8, 12) === 'WEBP')
      entry[code] = bytes.toString('base64')
    }
}
const template = readFileSync(new URL('./blind.html', import.meta.url), 'utf8')
const { round, reference } = JSON.parse(readFileSync(join(dir, 'frozen.json')))
const source = {
  '01': ['Volcanic Gravel Ground', 'Quixel Megascans', 'Megascans', 'vg', 'vl1oaicfw'],
  '02': ['Herringbone Parquet', 'Poly Haven', 'Poly Haven', 'hp', 'herringbone_parquet'],
  '03': ['Peeling Painted Wall', 'Poly Haven', 'Poly Haven', 'ppw', 'peeling_painted_wall'],
  '04': ['Denim Fabric', 'Poly Haven', 'Poly Haven', 'df', 'denim_fabric'],
  '05': ['Forest Leaves 02', 'Poly Haven', 'Poly Haven', 'fl02', 'forest_leaves_02'],
}[round]
assert.ok(
  source &&
    source[4] === reference.id &&
    reference.extentM.every((x) => x === reference.extentM[0] && Number.isFinite(x)) &&
    Number.isFinite(reference.heightRangeM),
)
const html = template
  .replaceAll('__SERIES__', id)
  .replaceAll('__MATERIAL__', source[0])
  .replaceAll('__SOURCE__', source[1])
  .replaceAll('__VENDOR__', source[2])
  .replaceAll('__KEY__', source[3])
  .replaceAll('__ROUND__', round)
  .replaceAll('__SIDE__', String(reference.extentM[0]))
  .replaceAll('__MM__', String(reference.heightRangeM * 500))
  .replace('__ASSETS__', JSON.stringify(items))
for (const name of cases) assert.ok(!html.includes(name))
assert.ok(!/gpt-6|astra|terra |luna |6\.2-sol|private\/|rollout/i.test(template))
writeFileSync(join(screen, 'index.html'), html)
console.log('Blind review ready', cases.length, Buffer.byteLength(html))
