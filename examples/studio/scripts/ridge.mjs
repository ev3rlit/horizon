import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { parseArgs } from 'node:util'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { sites, captureSite } from './ridge/terrain.mjs'
import { unpackRidge, findRidges, scoreRidge, makeRidgeWorld, gate } from './ridge/fit.mjs'
import { sha, json, fingerprint } from './sequence/store.mjs'

const { values } = parseArgs({ options: { renders: { type: 'boolean' } } })
const home = process.env.OUT ?? 'artifacts/ridge'
await mkdir(home, { recursive: true })
const text = (path) => readFile(path, 'utf8')
const load = (name) =>
  text(join('examples/studio/scripts/ridge', name)).then((s) => s.replaceAll('\r\n', '\n'))
const { groups, photos } = JSON.parse(await text('docs/references/terrain.json'))
assert.equal(photos.length, 156)
const guides = JSON.parse(await load('guides.json'))
const hash = await fingerprint()
const report = { engine: hash, sites: [], photos: photos.length, guides: [], captures: !!values.renders }
const records = []
const anchors = []
const regions = ['Krossá', 'Stokksnes', 'Landmannalaugar']
for (const [i, site] of sites.entries()) {
  const data = await captureSite(site)
  const { points, digest } = data
  records.push({ ...data, region: regions[i] })
  const packed = sha(json(points))
  report.sites.push({ site, digest, count: points.length, profiles: packed })
  console.log(site, points.length, packed)
  for (const p of points) anchors.push({ ...p, site, line: unpackRidge(p.packed) })
}
for (const item of photos) {
  assert.match(item.serial, /^[a-z]+-\d\d$/)
  assert.match(item.file, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
  assert.match(item.licenseURL, /^https:\/\/creativecommons\.org\/licenses\/by(-sa)?\//)
  const bytes = await readFile('examples/studio/assets/references/' + item.serial + '.jpg')
  assert.equal(sha(bytes), item.sha256)
  item.image = 'data:image/jpeg;base64,' + bytes.toString('base64')
}
const tested = values.renders ? JSON.parse(await text(join(home, 'desktop.json'))) : null
if (tested) assert.equal(tested.engine, hash)
for (const g of guides) {
  const { x, y, scale } = gate(g.width, g.height, g.bias)
  const pins = g.samples.map(([u, v]) => [(u - x) / scale, (v - y) / scale])
  const search = pins.filter((p, i) => i % 2 === 0)
  const check = pins.filter((p, i) => i % 2 === 1)
  const ranked = findRidges(anchors, search)
  const ref = ranked.find((o) => o.item.site === g.site)
  const record = records.find((o) => o.site === g.site)
  const result = makeRidgeWorld(record.world, ref, g.ref)
  assert.equal(parseWorld(json(result)).bookmarks[0].reference, g.ref)
  const {
    yaw,
    pitch,
    fov,
    error,
    item: { label, line, site },
  } = ref
  const pose = { site, label, yaw, pitch, fov }
  const summary = {
    ref: g.ref,
    ...pose,
    count: search.length,
    rmse: error,
    withheld: check.length,
    unseen: scoreRidge(line, check, ref),
    world: sha(json(result)),
    first: ranked[0].item.site,
    firstError: ranked[0].error,
    rank: ranked.indexOf(ref) + 1,
  }
  console.log(
    g.ref,
    summary.first,
    summary.rank,
    label,
    summary.rmse.toFixed(2),
    summary.unseen.toFixed(2),
  )
  if (tested) {
    const entry = tested.views.find((o) => o.ref === g.ref)
    const png = await readFile(join(home, 'desktop', g.ref, 'player.png'))
    assert.equal(entry.player, sha(png))
    const stop = result.bookmarks[0]
    for (const field of ['id', 'frame', 'reference']) assert.equal(stop[field], entry.stop[field])
    for (const [i, v] of [...stop.eye, ...stop.target, stop.fov].entries())
      assert.ok(Math.abs(v - [...entry.stop.eye, ...entry.stop.target, entry.stop.fov][i]) < 1e-7)
    const image = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        'pipe:0',
        '-vf',
        'scale=1920:800:flags=lanczos:out_color_matrix=bt601:in_range=pc:out_range=pc,format=yuvj444p',
        '-q:v',
        '2',
        '-frames:v',
        '1',
        '-threads',
        '1',
        '-c:v',
        'mjpeg',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { input: png, maxBuffer: 8 * 1024 ** 2 },
    )
    g.capture = { ...pose, image: 'data:image/jpeg;base64,' + image.toString('base64') }
    summary.render = entry.player
  }
  report.guides.push(summary)
}
const notices = (
  await Promise.all(
    ['examples/studio/worlds/relief/NOTICE.txt', 'examples/studio/assets/tundra/NOTICE.txt'].map(text),
  )
).join('\n')
const data = { sites: records, groups, photos, guides, notices }
const script = (await load('fit.mjs')).replace(/^export /gm, '') + '\n' + (await load('page.js'))
const style = await load('page.css')
const policy = 'sha256-' + createHash('sha256').update(script).digest('base64')
const html = (await load('page.html'))
  .replace('RIDGE_HASH', policy)
  .replace('/*STYLE*/', () => style)
  .replace(/\s*\/\*CODE\*\/\s*/, () => script)
  .replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
report.html = sha(html)
report.bytes = Buffer.byteLength(html)
await writeFile(join(home, 'everlight-ridge.ko.html'), html)
await writeFile(join(home, 'results.json'), json(report))
console.log('Local skyline fitter', report.html, report.bytes)
