/** Local development evidence. Render a sheet directly from registered sample
 * grids and the exact light integrator used for scoring. No files from this
 * command are dependencies of the installed catalog or preview build. */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import { PNG } from 'pngjs'
import { book } from './inspection-data.mjs'
import { rows } from '../audit.mjs'
import { readCandidate, readReference, lines, hash } from './reference.mjs'
import { tileValues } from './observations.mts'
import { captures } from './light.mjs'
import {
  catalogEntries,
  openCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'

const [root, part = '0', count = '1'] = process.argv.slice(2)
const here = (file: string) => new URL(file, import.meta.url)
const read = (file: string) => readFileSync(here(file), 'utf8')
const folder = join(root, 'inspection')
mkdirSync(folder, { recursive: true })
const names = new Map(rows.map((r) => [r.asset_id, r]))
const [keys, ...body] = read('scorecard.tsv')
  .trim()
  .split('\n')
  .map((s) => s.split('\t'))
const cards = body.map((s) => Object.fromEntries(keys.map((k, i) => [k, s[i]])))
const sources = new Map(lines('source.jsonl').map((s) => [s.id, s]))
const after = new Map(lines('after.jsonl').map((s) => [s.id, s]))
const entries = new Map(catalogEntries.map((e) => [e.id, e]))
const modes = [
  'diffuse',
  'directional',
  'hdri',
  'base',
  'normal',
  'roughness',
  'heightM',
  'ao',
  'metallic',
  'alpha',
]
const N = 128,
  width = 3 * N,
  height = (modes.length + 3) * N
assert.equal(cards.length, 903)
if (['html', 'verify', 'portable'].includes(part)) {
  const template = read('inspection.html')
  const list = cards.map((c) => {
    const row = sources.get(c.id)
    assert.ok(row || c.family.startsWith('X'))
    const path = join(folder, c.id + '.png')
    if (part === 'verify') {
      const data = readFileSync(path)
      assert.equal(data.readUInt32BE(16), width)
      assert.equal(data.readUInt32BE(20), height)
      assert.equal(hash(data), readFileSync(path + '.sha256', 'utf8').trim())
    }
    return {
      ...c,
      extent: entries.get(c.id)!.extentM,
      absent: !row
        ? modes
        : [
            ...(row.negative ? ['normal', ...modes.slice(0, 3)] : []),
            ...(!row.physical ? ['heightM'] : []),
            ...(row.ao ? [] : ['ao']),
            ...(row.binding.mask ? [] : ['alpha']),
          ],
    }
  })
  const details = JSON.parse(read('native-cards.json'))
  if (part === 'verify')
    for (const d of details) {
      for (const p of [d.original, ...d.samples])
        for (const [key, value] of Object.entries(p.maps)) {
          assert.equal(
            hash(
              readFileSync(
                join(folder, 'detail', d.id + '-' + (p.side ?? 'original') + '-' + key + '.png'),
              ),
            ),
            value,
          )
        }
    }
  const model = book(folder, list, details, part === 'portable')
  const result = template
    .replace('/*DETAILS*/[]', () => JSON.stringify(model.detail))
    .replace('/*CARDS*/[]', () => JSON.stringify(model.cards).replaceAll('<', '\\u003c'))
  assert.ok(result !== template)
  writeFileSync(join(folder, part === 'portable' ? 'comparison.html' : 'index.html'), result)
  console.log({ cards: model.cards.length, native: model.detail.length, complete: part === 'verify' })
  process.exit(0)
}
const shade = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)
const sample = (v: number) => {
  if (!Number.isFinite(v)) throw Error('Nonfinite pixel')
  return Math.min(255, Math.max(0, Math.round(v * 255)))
}
let processed = 0
for (const [i, card] of cards.entries()) {
  if (i % Number(count) !== Number(part)) continue
  const { id, stage } = card
  assert.match(id, /^[a-z0-9_]+$/i)
  const path = join(folder, id + '.png')
  const original = names.has(id) ? readReference(root, names.get(id)) : null
  if (original) assert.deepEqual(JSON.parse(JSON.stringify(original.evidence)), sources.get(id))
  const extent = entries.get(id)!.extentM!
  const first = readCandidate(root, 'A', id)
  const last = readCandidate(root, stage, id)
  assert.equal(last.meta.key, hash(JSON.stringify(openCatalogEntry(id))), id)
  assert.equal(after.get(id).digest, last.meta.digest, id)
  if (original) {
    assert.equal(after.get(id).raw, last.meta.sha256, id)
    assert.equal(
      JSON.parse(readFileSync(join(root, 'score', 'A', id + '.json'), 'utf8')).raw,
      first.meta.sha256,
      id,
    )
  }
  const packets = [original, tileValues(first.tile, extent), tileValues(last.tile, extent)]
  const data = Buffer.alloc(width * height * 4)
  let span = 1e-9
  for (const p of packets)
    if (p?.set.heightM) for (const h of p.set.heightM) span = Math.max(span, Math.abs(h))
  for (const [column, packet] of packets.entries()) {
    if (!packet) continue
    const { set, alpha, ao } = packet
    const plane = captures(set, 'plane', alpha),
      sphere = captures(set, 'sphere', alpha)
    const grids = [
      plane?.diffuse,
      plane?.directional,
      plane?.hdri,
      sphere?.diffuse,
      sphere?.directional,
      sphere?.hdri,
      set.color,
      set.normal,
      set.roughness,
      set.heightM,
      ao,
      set.metallic,
      alpha,
    ]
    for (const [band, values] of grids.entries()) {
      if (!values) continue
      for (let i = 0; i < N * N; i++) {
        if (band < 6 && !(band < 3 ? plane : sphere)?.mask[i]) continue
        const offset = 4 * ((band * N + Math.floor(i / N)) * width + column * N + (i % N))
        for (let c = 0; c < 3; c++)
          data[offset + c] = sample(
            band < 7
              ? shade(values[3 * i + c])
              : band === 7
                ? 0.5 + 0.5 * values[3 * i + c]
                : band === 9
                  ? 0.5 + (0.5 * values[i]) / span
                  : values[i],
          )
        data[offset + 3] = 255
      }
    }
  }
  const bytes = PNG.sync.write(Object.assign(new PNG({ width, height }), { data }), {
    deflateLevel: 2,
    filterType: 1,
  })
  writeFileSync(path + '.part', bytes)
  renameSync(path + '.part', path)
  writeFileSync(path + '.sha256', hash(bytes) + '\n')
  if (++processed % 50 === 0) console.log(part, processed, id)
}
console.log({ part, processed })
