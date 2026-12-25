import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { join } from 'node:path'

const out = process.env.OUT ?? 'artifacts/locations'
const text = (file) => readFile(file, 'utf8')
const { entries, device } = JSON.parse(await text(join(out, 'results.json')))
const { version } = JSON.parse(await text('package.json'))
// Only the repository catalogue supplies paths and URLs. World documents
// can link a serial, never provide a location to fetch or an HTML string.
const { photos, groups } = JSON.parse(await text('docs/references/terrain.json'))
for (const photo of photos) {
  assert.match(photo.serial, /^[a-z]+-\d\d$/)
  assert.match(photo.file, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
  assert.match(photo.licenseURL, /^https:\/\/creativecommons\.org\/licenses\//)
  const bytes = await readFile(join('examples/studio/assets/references', photo.serial + '.jpg'))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), photo.sha256)
  photo.image = 'data:image/jpeg;base64,' + bytes.toString('base64')
}
async function embed({ name, sha256 }) {
  assert.match(name, /^\d+-(?:map\.png|\d+\.jpg)$/)
  const b = await readFile(join(out, name))
  assert.equal(createHash('sha256').update(b).digest('hex'), sha256)
  return 'data:image/' + (name.endsWith('png') ? 'png' : 'jpeg') + ';base64,' + b.toString('base64')
}
for (const entry of entries) {
  entry.map = await embed(entry.map)
  for (const shot of entry.shots) shot.preview = await embed(shot.preview)
}
const notices = await Promise.all(
  ['examples/studio/worlds/relief/NOTICE.txt', 'examples/studio/assets/tundra/NOTICE.txt'].map(text),
)
const doc = {
  entries,
  photos,
  groups,
  version,
  notices: notices.join('\n'),
  device: device.api + (device.software ? ' · 소프트웨어' : ''),
}
const css = await text('examples/studio/scripts/locations/sheet.css')
const app = await text('examples/studio/scripts/locations/sheet.js')
const html = (await text('examples/studio/scripts/locations/index.html'))
  .replace('/*CSS*/', () => css)
  .replace('/*APP*/', () => app)
  .replace('/*DATA*/', () => JSON.stringify(doc).replaceAll('<', '\\u003c'))
await writeFile(join(out, 'everlight-locations.ko.html'), html)
console.log(
  'Saved',
  entries.length,
  'worlds',
  entries.flatMap((e) => e.shots).length,
  'bookmarks',
  Buffer.byteLength(html),
  'bytes',
)
