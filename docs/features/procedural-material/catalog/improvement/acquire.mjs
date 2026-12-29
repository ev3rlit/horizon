// Development-only inputs. No fetches during build, loading or scoring.
import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { rows } from '../audit.mjs'

const [dir, flag, ...filter] = process.argv.slice(2)
assert.ok(['--fetch', '--height', '--normal', '--mask'].includes(flag))
const run = promisify(execFile)
const digest = (bytes, kind = 'sha256') => createHash(kind).update(bytes).digest('hex')
const list = (file) =>
  readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    .trim()
    .split('\n')
const known = Map.groupBy(
  [...list('measurements.jsonl'), ...list('normal-observations.jsonl')].map((l) => JSON.parse(l)),
  (x) => x.id,
)
const exception = new Set(
  list('review-878.tsv')
    .slice(1)
    .map((l) => l.split('\t'))
    .filter((r) => r[7] !== '-')
    .map((r) => r[0]),
)
const priority = new Set([
  ...exception,
  'byzantine_stone_wall',
  'concrete_debris',
  'moon_track_02',
  'aerial_rocks_02',
  'bark_willow_02',
  'concrete_wall_009',
  'concrete_wall_005',
  'black_oak_veneer',
])
const queue = rows
  .filter((r) => !filter.length || filter.includes(r.asset_id))
  .sort((a, b) => Number(priority.has(b.asset_id)) - Number(priority.has(a.asset_id)))
let failed = 0,
  fetched = 0,
  complete = 0
async function obtain(file, url, expected) {
  const u = new URL(url)
  assert.ok(
    u.protocol === 'https:' &&
      ['api.polyhaven.com', 'dl.polyhaven.org'].includes(u.hostname) &&
      !u.port &&
      !u.username &&
      !u.password,
  )
  const cached = existsSync(file)
  const data = cached
    ? readFileSync(file)
    : (
        await run(
          'curl',
          [
            '-fsS',
            '--max-time',
            '55',
            '--max-filesize',
            '25000000',
            '--retry',
            '2',
            '--retry-delay',
            '2',
            '-A',
            'Everlight/1.0 (offline procedural material development measurements)',
            url,
          ],
          { encoding: 'buffer', maxBuffer: 26000000 },
        )
      ).stdout
  if (expected) {
    assert.equal(expected.size, data.length, url)
    assert.equal(digest(data, 'md5'), expected.md5, url)
    if (expected.sha256) assert.equal(digest(data), expected.sha256, url)
  } else JSON.parse(data)
  if (!cached) {
    const pending = file + '.' + process.pid + '.part'
    writeFileSync(pending, data)
    renameSync(pending, file)
    fetched++
    await delay(135)
  }
  return data
}
mkdirSync(dir, { recursive: true })
const all = JSON.parse(
  await obtain(join(dir, 'assets.json'), 'https://api.polyhaven.com/assets?type=textures'),
)
async function get(row) {
  const id = row.asset_id
  assert.match(id, /^[a-zA-Z0-9_-]+$/)
  assert.equal(all[id].files_hash, row.files_hash, id + ' revision differs')
  const dst = join(dir, id)
  mkdirSync(dst, { recursive: true })
  const index = JSON.parse(
    await obtain(join(dst, 'files.json'), 'https://api.polyhaven.com/files/' + id),
  )
  if (flag === '--normal' || flag === '--mask') {
    const info = index[flag === '--mask' ? 'Mask' : 'nor_gl']?.['1k']?.png
    if (!info && flag === '--mask') return
    assert.ok(info.url.startsWith('https://dl.polyhaven.org/file/ph-assets/Textures/png/1k/' + id + '/'))
    await obtain(join(dst, flag === '--mask' ? 'mask.png' : 'normal.png'), info.url, info)
    complete++
    return
  }
  if (flag === '--height') {
    const info = index.Displacement?.['1k']?.png
    if (info) {
      assert.ok(
        info.url.startsWith('https://dl.polyhaven.org/file/ph-assets/Textures/png/1k/' + id + '/'),
      )
      await obtain(join(dst, 'height.png'), info.url, info)
    }
    if (++complete % 50 === 0) console.log(id, complete, fetched, queue.length)
    return
  }
  const ledger = known.get(id)
  const keys = [
    ...ledger.map((r) => r.key),
    'arm',
    'me_arm',
    'Displacement',
    'Metal',
    'Mask',
    'mtlx',
    'AO',
    'gltf',
    ...(priority.has(id) ? ['Bump'] : []),
    'blend',
  ]
  const files = {}
  for (const key of keys) {
    const type = ['mtlx', 'gltf', 'blend'].includes(key) ? key : 'jpg'
    const info = index[key]?.['1k']?.[type]
    const pin = ledger.find((r) => r.key === key)
    if (!info) {
      assert.ok(!pin, id + '/' + key)
      continue
    }
    assert.ok(info.url.startsWith('https://dl.polyhaven.org/file/ph-assets/Textures/'))
    const bytes = await obtain(join(dst, key + '.' + type), info.url, { ...info, sha256: pin?.sha256 })
    files[key] = { url: info.url, bytes: bytes.length, sha256: digest(bytes) }
    if (id === 'byzantine_stone_wall' && key === 'gltf') {
      const bin = info.include[id + '.bin']
      if (bin) await obtain(join(dst, 'mesh.bin'), bin.url, bin)
    }
  }
  const evidence = {
    id,
    revision: row.files_hash,
    authors: all[id].authors,
    dimensions: all[id].dimensions,
    files,
  }
  const pending = join(dst, 'record.' + process.pid + '.part')
  writeFileSync(pending, JSON.stringify(evidence) + '\n')
  renameSync(pending, join(dst, 'record.json'))
  if (++complete % 25 === 0 || priority.has(id)) console.log(id, complete, fetched, queue.length)
}
async function worker() {
  while (queue.length) {
    const row = queue.shift()
    try {
      await get(row)
    } catch (e) {
      failed++
      console.error(row.asset_id, String(e).slice(0, 400))
    }
  }
}
await Promise.all(Array.from({ length: flag === '--height' ? 3 : 5 }, worker))
console.log({ complete, fetched, failed })
if (failed) process.exitCode = 1
