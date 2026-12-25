import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { studies, variants } from './studies.mjs'

const out = process.env.OUT ?? 'artifacts/study'
await mkdir(out, { recursive: true })
const text = (p) => readFile(p, 'utf8')
const load = async (p) => JSON.parse(await text(p))
const digest = (b) => createHash('sha256').update(b).digest('hex')
const { version } = await load('package.json')
const results = await load(out + '/results.json')
const { photos } = await load('docs/references/terrain.json')
const entries = []
async function embedded(path, format, hash) {
  const bytes = await readFile(path)
  assert.equal(digest(bytes), hash, path + ' SHA-256 mismatch')
  return 'data:image/' + format + ';base64,' + bytes.toString('base64')
}
for (const study of studies) {
  const record = results.results.find((r) => r.id === study.id)
  const ref = photos.find((p) => p.serial === study.reference)
  const src = await text('examples/studio/worlds/' + study.world + '.json')
  assert.equal(record.source, digest(src), 'Re-render the edited source ' + study.world)
  const { frame, a, b, left, right } = variants(src, study)
  assert.equal(frame, record.frame)
  assert.deepEqual(
    [a, b].map((doc) => digest(JSON.stringify(doc))),
    record.documents,
    'Re-render the edited pair ' + study.id,
  )
  const photo = await embedded(
    'examples/studio/assets/references/' + ref.serial + '.jpg',
    'jpeg',
    ref.sha256,
  )
  const pair = await Promise.all(
    ['a', 'b'].map((side, i) =>
      embedded(out + '/' + study.id + '-' + side + '.png', 'png', record.png[i]),
    ),
  )
  entries.push({
    ...study,
    frame,
    ref,
    photo,
    pair,
    documents: [a, b],
    left,
    right,
    fov: record.pose.fov,
  })
}
const notices = await Promise.all(
  ['examples/studio/worlds/relief/NOTICE.txt', 'examples/studio/assets/tundra/NOTICE.txt'].map(text),
)
const payload = {
  version,
  entries,
  notices: notices.join('\n'),
  size: results.width + ' × ' + results.height,
  backend: results.device.api + (results.device.software ? ' · 소프트웨어' : ''),
}
const css = await source('study.css'),
  app = await source('study.js')
const html = (await text('examples/studio/scripts/study/index.html'))
  .replace('/*STYLES*/', () => css)
  .replace('/*APP*/', () => app)
  .replace('/*DATA*/', () => JSON.stringify(payload).replaceAll('<', '\\u003c'))
async function source(name) {
  return text('examples/studio/scripts/study/' + name)
}
await writeFile(out + '/everlight-terrain-study.ko.html', html)
console.log('Built', entries.length, 'studies in', Buffer.byteLength(html), 'bytes')
