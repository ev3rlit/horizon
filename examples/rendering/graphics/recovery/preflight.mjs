// Preserve the two GL stepping stones. No timing or adoption decision at
// these sizes. Independently check the rays before using a recorded mask.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { inputHash, sha } from '../verify/records.mjs'
import { checkRays, surface } from '../verify/surface.mjs'
import { readFrame } from '../verify/rgb.mjs'
import { identity, readers, schedules } from './road.mjs'

const root = 'artifacts/graphics-v1-04/'
const archive = 'docs/features/graphics/v1/measurements/'
const file = archive + 'recovery/preflight.json.gz'
const pack = (path) => gunzipSync(readFileSync(path + '.json.gz'))
const open = (key) => JSON.parse(pack(archive + 'recovery/' + key))
const dir = (v, h, m) => root + 'staged/' + v + '/webgl2/' + h + '/' + m + '/capture.json'
const sizes = [90, 180]
const slots = Object.entries(schedules[720]).flatMap(([m, vs]) => ['baseline', ...vs].map((v) => [m, v]))
function collect() {
  return sizes.map((h) => ({
    mask: pack(root + 'input/' + h).toString('utf8'),
    sessions: slots.map(([m, v]) => JSON.parse(readFileSync(dir(v, h, m)))),
  }))
}
export async function preflight(data = open('preflight'), local = false) {
  const tape = readFileSync(archive + 'input.json')
  assert.equal(sha(tape), inputHash)
  const input = JSON.parse(tape)
  const check = identity(open('qualification').webgl2.field)
  const out = {},
    time = new Map()
  const controls = slots.map(([m, v]) => open('webgl2-720-' + m + '-' + v).capture)
  const signature = (data) =>
    data.pixels.map(({ seq, cycles, light, cascades }) => [seq, cycles, light, cascades])
  assert.equal(data.length, sizes.length)
  for (const [k, h] of sizes.entries()) {
    const spec = input.files.find((f) => f.height === h)
    const { mask, sessions } = data[k]
    assert.equal(sha(mask), spec.hash)
    const fixed = JSON.parse(mask)
    checkRays(input, spec, fixed)
    assert.equal(sessions.length, slots.length)
    let count = 0,
      contacts = 0,
      max = 0
    for (const [i, s] of sessions.entries()) {
      const [m, v] = slots[i]
      const control = controls[i]
      check(s, spec, m, v, 'capture')
      assert.deepEqual(s.build, control.build)
      assert.notEqual(s.id, control.id)
      const key = m + '-' + v
      const at = Date.parse(s.started)
      assert(at > (time.get(key) ?? 0) && at < Date.parse(control.started), 'size order ' + key)
      time.set(key, at)
      assert.equal(s.data.light, control.data.light)
      assert.deepEqual(s.data.rates, control.data.rates)
      assert.deepEqual(signature(s.data), signature(control.data))
      const result = surface(s.data, sessions[0].data.pixels, fixed)
      for (const row of s.data.pixels) {
        readers(row, v === 'prefix' || v === 'coveredSky')
        if (local)
          await readFrame(dir(v, h, m) + '.frames/' + row.seq + '.gz', (h * h * 16) / 3, row.digest)
      }
      count += result.count
      contacts += result.contacts
      max = Math.max(max, result.max)
    }
    out[h] = { sessions: sessions.length, frames: sessions.length * 240, count, contacts, max }
  }
  return out
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive')
  const local = archive || process.argv.includes('--local')
  const rows = local ? collect() : open('preflight')
  const result = await preflight(rows, local)
  if (archive) writeFileSync(file, gzipSync(JSON.stringify(rows), { level: 9 }), { flag: 'wx' })
  if (local) assert.deepEqual(rows, open('preflight'))
  console.log(JSON.stringify(result, null, 2))
}
