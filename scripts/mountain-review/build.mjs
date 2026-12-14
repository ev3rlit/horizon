// Single-file offline review. Verify that measurements, editable worlds,
// diagnostic images and source fingerprint all describe the same run.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { sha, fingerprint } from '../sequence/store.mjs'

const dir = process.env.OUT ?? 'artifacts/mountain-study'
const read = (path) => readFile(dir + '/' + path)
const manifest = JSON.parse(await read('shots.json'))
const measurements = await read('measurements.json')
assert.equal(sha(measurements), manifest.measurements)
assert.equal(await fingerprint(), manifest.engine)
const report = JSON.parse(measurements)
const raw = await readFile(report.file)
assert.equal(sha(raw), report.documentSha256)
const doc = JSON.parse(raw)
const worlds = {},
  images = {},
  maps = {}
for (const row of report.results) {
  const data = await read('worlds/' + row.name + '.json')
  assert.equal(sha(data), row.worldSha256)
  worlds[row.name] = data.toString()
}
for (const [key, hash] of Object.entries(manifest.shots)) {
  const image = await read('images/' + key + '.jpg')
  assert.equal(sha(image), hash)
  images[key] = 'data:image/jpeg;base64,' + image.toString('base64')
}
for (const [file, hash] of Object.entries(report.figures)) {
  const image = await read('plates/' + file)
  assert.equal(sha(image), hash)
  maps[file] = 'data:image/png;base64,' + image.toString('base64')
}
const csv = await readFile('docs/references/black-check.csv')
assert.equal(sha(csv), report.checkSha256)
const body = {
  worlds,
  images,
  maps,
  manifest,
  report,
  csv: csv.toString(),
  labels: Object.fromEntries(doc.bookmarks.map((b) => [b.id, b.label])),
}
const template = await readFile(new URL('sheet.html', import.meta.url), 'utf8')
const code = await readFile(new URL('sheet.js', import.meta.url), 'utf8')
const html = template
  .replace('/*REVIEW_CODE*/', () => code)
  .replace('<!--MEASUREMENTS-->', () => JSON.stringify(body).replaceAll('<', '\\u003c'))
await writeFile(dir + '/index.html', html)
console.log(dir + '/index.html', Buffer.byteLength(html), 'bytes')
