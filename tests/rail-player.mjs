// Check three independent restarts per ground path. The low-resolution
// sequence includes the terminal key intentionally (end=193, stride=96).
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { number, sha, json, fingerprint } from '../scripts/sequence/store.mjs'
import { packagedBookmark } from './packaged-bookmark.mjs'

const inputs = process.env.RAIL ?? 'artifacts/rail'
const pilot = process.env.PILOTS ?? 'artifacts/rail-pilot'
const out = process.env.OUT ?? 'artifacts/rail-player'
const read = (path) => readFile(path, 'utf8').then(JSON.parse)
const { results } = await read(join(inputs, 'results.json'))
const engine = await fingerprint()
assert.equal(results.length, 6)
process.env.EVERLIGHT_EXECUTABLE ??= (await read('artifacts/desktop.json')).binary
const views = []
let archive
for (const { name, world: hash, source, input, photos } of results) {
  const path = resolve(inputs, name + '.json')
  const f = await readFile(path, 'utf8')
  const world = parseWorld(f)
  assert.equal(sha(f), hash)
  assert.equal(sha(await readFile(input)), source)
  assert.deepEqual(
    world.bookmarks.map((m) => m.reference),
    photos,
  )
  assert.deepEqual(
    world.bookmarks.map((m) => m.frame),
    [0, 96, 192],
  )
  const checkpoints = join(pilot, name)
  const sequence = await read(join(checkpoints, 'results.json'))
  assert.equal(engine, sequence.engine)
  assert.equal(sequence.world, hash)
  assert.equal(sha(await readFile(join(checkpoints, 'world.json'))), hash)
  const { width, height, start, end, stride, fps } = sequence.settings
  assert.deepEqual(
    [width, height, start, end, stride, fps, sequence.count],
    [1152, 480, 0, 193, 96, 24, 3],
  )
  const dir = join(out, name)
  await mkdir(dir, { recursive: true })
  const report = { name, world: hash, width, height, checks: [] }
  const digest = createHash('sha256')
  for (const stop of world.bookmarks) {
    const original = await readFile(join(checkpoints, 'frames', number(stop.frame) + '.png'))
    digest.update(sha(original))
    await packagedBookmark({ world, path, sequence, stop, original, dir, report })
    archive ??= report.archive
    assert.equal(report.archive, archive)
  }
  assert.equal(digest.digest('hex'), sequence.sequenceHash)
  views.push(report)
  console.log(name, 'verified')
}
await writeFile(join(out, 'results.json'), json({ engine, archive, views }))
