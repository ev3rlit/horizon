import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { parseWorld } from 'everlight-engine/core'

const out = process.env.OUT ?? 'artifacts/panorama'
const dir = 'examples/studio/scripts/panorama/'
const read = (path) => readFile(path, 'utf8')
const { size, shots, device } = JSON.parse(await read(join(out, 'capture.json')))
const { results } = JSON.parse(await read(join(out, 'results.json')))
const { photos, groups } = JSON.parse(await read('docs/references/terrain.json'))
const { version } = JSON.parse(await read('package.json'))
async function image(path, digest) {
  const bytes = await readFile(path)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
  return 'data:image/jpeg;base64,' + bytes.toString('base64')
}
const stops = []
for (const [i, entry] of results.entries()) {
  const { mark, number } = shots[i]
  const world = parseWorld(JSON.stringify(shots[i].world))
  assert.deepEqual(
    world.bookmarks.find((b) => b.id === mark.id),
    mark,
  )
  assert.match(number, /^\d{2}$/)
  assert.equal(entry.number, number)
  assert.equal(entry.id, mark.id)
  assert.equal(entry.world, world.name)
  assert.equal(entry.direct, shots[i].files[0].sha256)
  const source = photos.find((p) => p.serial === mark.reference)
  let photo
  if (source) {
    assert.match(source.serial, /^[a-z]+-\d\d$/)
    assert.match(source.file, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
    assert.match(source.licenseURL, /^https:\/\/creativecommons\.org\/licenses\//)
    const group = groups.find((g) => source.serial.startsWith(g.key + '-'))
    photo = {
      ...source,
      group,
      image: await image(
        join('examples/studio/assets/references', source.serial + '.jpg'),
        source.sha256,
      ),
    }
  }
  stops.push({
    world,
    mark,
    number,
    photo,
    thumb: await image(join(out, number + '-thumb.jpg'), entry.thumbnail),
    sphere: await image(join(out, number + '.jpg'), entry.panorama),
  })
}
const info = await Promise.all(
  ['examples/studio/worlds/relief/NOTICE.txt', 'examples/studio/assets/tundra/NOTICE.txt'].map(read),
)
const assets = {
  version,
  stops,
  size,
  device: device.api + (device.software ? ' · 소프트웨어' : ''),
  notices: info.join('\n'),
}
// Bundle the same FlyCamera math used for manual engine poses, with no
// runtime network imports, script URLs or dynamic evaluation.
const built = await build({
  configFile: false,
  logLevel: 'error',
  build: {
    target: 'es2022',
    write: false,
    lib: { entry: dir + 'viewer.mjs', name: 'Everlight', formats: ['iife'] },
  },
})
const chunks = built.flatMap((b) => b.output)
assert.equal(chunks.length, 1)
const js = chunks[0].code
assert.ok(!/<\/script/i.test(js))
const css = await read(dir + 'viewer.css')
const html = (await read(dir + 'index.html'))
  .replace('/*CSS*/', () => css)
  .replace('/*APP*/', () => js)
  .replace('/*DATA*/', () => JSON.stringify(assets).replaceAll('<', '\\u003c'))
await writeFile(join(out, 'everlight-panorama.ko.html'), html)
console.log(
  'Saved',
  stops.length,
  'spherical views',
  4 * size,
  '×',
  2 * size,
  Buffer.byteLength(html),
  'bytes',
)
