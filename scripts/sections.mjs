// Pair each packaged Player capture with its exact world and the geometry
// sampled along the same bearing. JPEG is only the contact print.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { hash, width, height, views } from './sections/views.mjs'
import { survey, steps } from './sections/terrain.mjs'
const base = process.env.INPUT ?? 'artifacts'
const kit = process.env.KIT ?? 'artifacts/Everlight-Terrain'
const movie = process.env.MOTION ?? 'artifacts/motion'
const out = process.env.OUT ?? 'artifacts/sections'
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const run = JSON.parse(await readFile(join(out, 'desktop.json'), 'utf8'))
const list = await views(base, kit, movie)
assert.equal(run.shots.length, list.length)
assert.deepEqual([run.width, run.height], [width, height])
const rows = []
const profiles = await survey(list)
const results = { version, archive: run.archive, steps, shots: [] }
const encode = (filename) =>
  execFileSync('ffmpeg', [
    '-loglevel',
    'error',
    '-i',
    filename,
    '-vf',
    'scale=out_color_matrix=bt601:in_range=pc:out_range=pc,format=yuvj444p',
    '-q:v',
    '3',
    '-frames:v',
    '1',
    '-c:v',
    'mjpeg',
    '-f',
    'image2pipe',
    'pipe:1',
  ])
for (const [i, { info, source }] of list.entries()) {
  const entered = run.shots[i]
  const { png, sigma, device, ...actual } = entered
  assert.deepEqual(actual, JSON.parse(JSON.stringify(info)))
  assert.equal(await readFile(join(out, 'worlds', info.file), 'utf8'), source)
  const path = join(out, info.id + '.png')
  assert.equal(hash(await readFile(path)), png)
  const preview = encode(path)
  const profile = profiles[i]
  const summary = profile.intervals.map(({ range, samples }) => {
    const hidden = samples.filter((p) => p[2] !== null).length
    const visible = samples.filter((p) => p[2] === null && p[1] !== null).length
    return { range, count: samples.length, hidden, visible }
  })
  assert.ok(
    summary.some((row) => row.visible > 0),
    info.id,
  )
  results.shots.push({
    id: info.id,
    world: info.sha256,
    png,
    preview: hash(preview),
    geometry: hash(JSON.stringify(profile)),
    clearance: profile.clearance,
    summary,
  })
  rows.push({ info, source, ...profile, preview: preview.toString('base64') })
}
const part = (filename) => readFile(new URL('sections/' + filename, import.meta.url), 'utf8')
const [template, script, style] = await Promise.all(['index.html', 'panel.js', 'panel.css'].map(part))
const notice = await readFile(join(kit, 'NOTICE.txt'), 'utf8')
assert.ok(!/<\/script/i.test(script))
const html = template
  .replace('/*STYLE*/', () => style)
  .replace('/*SCRIPT*/', () => script)
  .replace('/*DATA*/', () =>
    JSON.stringify({ version, width, height, steps, rows, notice }).replaceAll('<', '\\u003c'),
  )
results.html = hash(html)
const filename = 'everlight-sections.ko.html'
await writeFile(join(out, filename), html)
await writeFile(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
console.log(filename, Buffer.byteLength(html), 'bytes ·', rows.length, 'terrain sections')
