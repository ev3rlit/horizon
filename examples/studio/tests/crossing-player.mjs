// Each original viewpoint of the 120 s flight, plus the excluded end key,
// evaluated by the packaged app using the exported world.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { number, sha, json } from '../scripts/sequence/store.mjs'
import { parseWorld } from 'everlight-engine/core'
import { packagedBookmark } from './packaged-bookmark.mjs'
const input = process.env.INPUT ?? 'artifacts/flight'
const arrival = process.env.ARRIVAL ?? 'artifacts/arrival'
const dir = join(process.env.OUT ?? 'artifacts/crossing', 'player')
const path = resolve(process.argv[2] ?? 'docs/references/worlds/crossing-detail.json')
const file = await readFile(path, 'utf8')
const world = parseWorld(file)
const read = async (dir) => JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'))
const sequence = await read(input),
  final = await read(arrival)
assert.equal(sequence.world, sha(file))
assert.equal(final.world, sequence.world)
assert.equal(final.engine, sequence.engine)
assert.deepEqual(final.host, sequence.host)
assert.equal(sequence.settings.end, final.settings.start)
assert.equal(final.count, 1)
const { width, height, end } = sequence.settings
const report = { world: sha(file), width, height, checks: [] }
process.env.EVERLIGHT_EXECUTABLE ??= JSON.parse(await readFile('artifacts/desktop.json', 'utf8')).binary
await mkdir(dir, { recursive: true })
for (const stop of world.bookmarks) {
  const { frame } = stop
  const name = number(frame) + '.png'
  const original = await readFile(join(frame === end ? arrival : input, 'frames', name))
  await packagedBookmark({ world, path, sequence, stop, original, dir, report })
}
assert.equal(report.checks.length, 7)
assert.equal(report.checks.at(-1).frame, end)
await writeFile(join(dir, 'results.json'), json(report))
