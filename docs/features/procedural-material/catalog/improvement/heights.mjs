// Preserve the 16-bit linear height bands until after physical-area filtering.
import { PNG } from 'pngjs'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { rows } from '../audit.mjs'

const [root, part, count, ...filter] = process.argv.slice(2)
const hash = (v, algo = 'sha256') => createHash(algo).update(v).digest('hex')
const size = 128
let ready = 0,
  missing = 0
for (const [i, row] of rows.entries()) {
  const id = row.asset_id
  if (i % Number(count) !== Number(part) || (filter.length && !filter.includes(id))) continue
  const ref = join(root, 'reference', id),
    dir = join(root, 'grid', id)
  if (!existsSync(join(ref, 'files.json'))) {
    missing++
    continue
  }
  const asset = JSON.parse(readFileSync(join(ref, 'files.json'))).Displacement?.['1k']?.png
  if (!asset) continue
  if (!existsSync(join(ref, 'height.png'))) {
    missing++
    continue
  }
  const input = readFileSync(join(ref, 'height.png'))
  assert.equal(hash(input, 'md5'), asset.md5)
  assert.equal(input.length, asset.size)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'height.f32'),
    sha256 = hash(input)
  const nodes = JSON.parse(readFileSync(join(root, 'authoring', id + '.json'))).nodes
  const encoding = nodes.find((n) => n.type === 'DISPLACEMENT')?.Height?.space ?? 'unassigned'
  if (existsSync(file) && existsSync(file + '.json')) {
    const old = JSON.parse(readFileSync(file + '.json'))
    if (
      (old.encoding === encoding || (!old.encoding && encoding !== 'sRGB')) &&
      old.sha256 === sha256 &&
      old.output === hash(readFileSync(file))
    ) {
      ready++
      continue
    }
  }
  assert.ok(input.readUInt32BE(16) * input.readUInt32BE(20) <= 4096 ** 2)
  const { data, width, height, depth } = PNG.sync.read(input, { skipRescale: true })
  assert.ok(depth === 16 || depth === 8)
  const value = new Float32Array(size * size)
  const levels = 2 ** depth - 1
  const linear =
    encoding === 'sRGB'
      ? Float64Array.from({ length: levels + 1 }, (_, i) => {
          const x = i / levels
          return (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4) * levels
        })
      : null
  const dx = width / size,
    dy = height / size
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let sum = 0
      const u = i * dx,
        v = j * dy
      for (let y = Math.floor(v); y < v + dy; y++) {
        const b = Math.min(y + 1, v + dy) - Math.max(y, v)
        for (let x = Math.floor(u); x < u + dx; x++) {
          const a = Math.min(x + 1, u + dx) - Math.max(x, u)
          const p = 4 * (y * width + x)
          sum +=
            a * b * (linear?.[data[p]] ?? data[p]) * 0.2126 +
            a * b * (linear?.[data[p + 1]] ?? data[p + 1]) * 0.7152 +
            a * b * (linear?.[data[p + 2]] ?? data[p + 2]) * 0.0722
        }
      }
      value[j * size + i] = sum / (dx * dy * (2 ** depth - 1))
    }
  const out = Buffer.from(value.buffer)
  writeFileSync(file, out)
  writeFileSync(
    file + '.json',
    JSON.stringify({
      id,
      key: 'Displacement',
      encoding,
      revision: row.files_hash,
      url: asset.url,
      bytes: input.length,
      sha256,
      width,
      height,
      depth,
      output: hash(out),
    }) + '\n',
  )
  if (++ready % 50 === 0) console.log(ready, id)
}
console.log({ ready, missing })
if (missing) process.exitCode = 1
