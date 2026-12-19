// Lens recovery on independently projected marks, with known location.
// Does not use scoreRidge or ridgePath to generate the observations.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWorld } from 'everlight-engine/core'
import { sha, json } from '../scripts/sequence/store.mjs'
import {
  unpackRidge,
  findRidges,
  makeRidgeWorld,
  scoreRidge,
  alternateLens,
} from '../scripts/ridge/fit.mjs'
const out = process.env.OUT ?? 'artifacts/ridge'
const html = await readFile(join(out, 'everlight-ridge.ko.html'), 'utf8')
const tag = '<script id="data" type="application/json">'
const start = html.indexOf(tag)
assert.notEqual(start, -1)
const data = JSON.parse(html.slice(start + tag.length, html.indexOf('</script>', start)))
const audit = { guide: sha(html), profiles: 0, omitted: [], observations: [], sources: 0 }
const degree = Math.PI / 180
const eyeAngle = (a) => Math.atan2(Math.sin(a * degree), Math.cos(a * degree)) / degree
const anchors = data.sites.flatMap(({ points, site, world }) =>
  points.map((p) => ({ ...p, site, world, line: unpackRidge(p.packed) })),
)
const median = (a) => a.slice().sort((a, b) => a - b)[Math.floor(a.length / 2)]
assert.equal(anchors.length, 113)
for (const [i, item] of anchors.entries()) {
  const { site, line } = item
  audit.profiles++
  assert.ok(line.every(Number.isFinite))
  assert.ok(item.clearance > 0.25)
  // Synthetic elevations come directly from the stored angular samples.
  const yaw = (327 + 37 * i) % 360,
    pitch = ((i % 5) - 1) * 3,
    fov = 34.7 + (i % 10) * 3
  const f = 200 / Math.tan((fov * degree) / 2)
  const c = Math.cos(pitch * degree),
    s = Math.sin(pitch * degree)
  const all = []
  for (let j = -1820; j < 1820; j += 11) {
    const k = Math.round((line.length * yaw) / 360) + j
    const angle = ((k / line.length) * 360 - yaw) * degree
    const z = Math.cos(angle)
    const y = line[(k + line.length) % line.length]
    const depth = z * c + y * s
    const px = 480 + (f * Math.sin(angle)) / depth
    const py = 200 - (f * (y * c - z * s)) / depth
    if (depth > 0 && px > 10 && px < 950 && py > 4 && py < 396) all.push([px, py])
  }
  if (all.length < 21) {
    audit.omitted.push({ i, site, marks: all.length })
    continue
  }
  const pins = Array.from({ length: 21 }, (_, k) => all[Math.round((k * (all.length - 1)) / 20)])
  assert.ok(scoreRidge(line, pins, { yaw, pitch, fov }) < 1e-6)
  const fit = findRidges([item], pins)[0]
  const observations = {
    i,
    site,
    yaw,
    pitch,
    fov,
    rms: fit.error,
    yawError: Math.abs(eyeAngle(fit.yaw - yaw)),
    pitchError: Math.abs(pitch - fit.pitch),
    fovError: Math.abs(fov - fit.fov),
  }
  const other = alternateLens(line, pins, fit)
  observations.another = other?.error ?? null
  if (other) {
    assert.ok(Math.abs(Math.abs(other.fov - fit.fov) - 5) < 1e-7)
    assert.ok(other.error <= 1 + fit.error)
  }
  if (i === 62) assert.ok(other)
  audit.observations.push(observations)
  const sample = makeRidgeWorld(item.world, fit)
  const clean = parseWorld(json(sample))
  assert.equal(clean.bookmarks[0].reference, undefined)
  const [a, b, d] = clean.bookmarks[0].target.map((v, k) => v - item.eye[k])
  assert.ok(Math.abs(eyeAngle(Math.atan2(a, -d) / degree - fit.yaw)) < 1e-9)
  assert.ok(Math.abs(Math.atan2(b, Math.hypot(a, d)) / degree - fit.pitch) < 1e-9)
  for (const { serial } of data.photos) {
    const photo = makeRidgeWorld(item.world, fit, serial)
    assert.equal(parseWorld(json(photo)).bookmarks[0].reference, serial)
    audit.sources++
  }
}
for (const field of ['rms', 'yawError', 'pitchError', 'fovError']) {
  const values = audit.observations.map((r) => r[field])
  console.log(field, median(values), Math.max(...values))
}
audit.belowOne = audit.observations.filter((r) => r.rms < 1).length
console.log(
  audit.belowOne,
  'of',
  audit.observations.length,
  'below 1px, omitted',
  audit.omitted.length,
  'bookmarks',
  audit.sources,
)
assert.ok(audit.belowOne >= 105)
assert.throws(() => unpackRidge(''))
assert.throws(() => findRidges(anchors, []))
assert.throws(() => findRidges(anchors, Array(6).fill([0, NaN])))
assert.throws(() => findRidges(anchors, Array(6).fill([30, 10]), [40, 10]))
await writeFile(join(out, 'roundtrip.json'), json(audit))
