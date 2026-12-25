// Match three independent exports by the bytes of their input world.
// Use this after field-reference and the two --reference desktop runs.
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { compare } from '../../../tests/pixels.mjs'

const ref = process.env.FIELD_REFERENCE ?? 'artifacts/field-reference'
const light = process.env.REFERENCE_LIGHT ?? 'artifacts/reference-light'
const photos = process.env.REFERENCE_PHOTO ?? 'artifacts/reference-photo'
const hash = (data) => createHash('sha256').update(data).digest('hex')
const json = (folder) => readFile(join(folder, 'results.json'), 'utf8').then(JSON.parse)
const { device, browser, shots, archive } = await json(ref)
const desktop = await json(light)
const field = await json(photos)
assert.match(desktop.archive, /^[a-f0-9]{64}$/)
assert.equal(desktop.archive, archive)
const report = { asar: desktop.archive, browser, api: device.api, frames: [] }
for (const photo of field) assert.equal(photo.archive, report.asar)
const names = ['cloudbreak', 'cloudbreak-side', 'rainline', 'cottongrass']
assert.deepEqual(
  shots.map((s) => s.name),
  names,
)
for (const { name, world, frame, reference } of shots) {
  const photo = field.find((item) => item.swatch.saved === world)
  const sun = desktop.files.find((item) => item.world === world && item.name === name)
  assert.ok(Boolean(photo) !== Boolean(sun))
  const record = photo ? photo.shots[0] : sun
  assert.equal(photo ? record.frame : desktop.frame, frame)
  assert.equal(frame, 0)
  const dir = photo ? join(photos, name) : light
  const input = photo
    ? join(dir, 'saved.json')
    : join(name === 'cloudbreak' ? 'docs/references/worlds' : dir, name + '.json')
  assert.equal(hash(await readFile(input)), world)
  const a = await readFile(join(dir, photo ? 'field-studio.png' : name + '.png'))
  const b = await readFile(join(dir, photo ? 'field-player.png' : name + '-player.png'))
  const c = await readFile(join(ref, name + '.png'))
  assert.deepEqual([hash(a), hash(b), hash(c)], [record.studio, record.player, reference])
  const playerDifference = compare(a, b)
  const browserDifference = compare(a, c)
  const { width, height } = playerDifference
  assert.deepEqual([width, height], [2592, 1080])
  report.frames.push({
    name,
    world,
    frame,
    studio: hash(a),
    player: hash(b),
    reference,
    playerDifference,
    browserDifference,
  })
  console.log(name, width, height, playerDifference.max, browserDifference.max)
}
await writeFile(join(ref, 'desktop.json'), JSON.stringify(report, null, 2) + '\n')
