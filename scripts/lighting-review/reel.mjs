// Real animation at the engine's 24 Hz. Each take is an editable world.
import { parseWorld, serializeWorld, cameraAt, surfaceAt, fps } from 'astra-engine/core'
import { compileExample } from '../../examples/compile.mjs'
import { scarpChart, scarpSites, talusFan } from '../../dist/core/scarps.js'
import { cliffTop } from '../../dist/core/view-obstacles.js'
import { checkTools, encode } from '../sequence/encode.mjs'
import { withStage } from '../sequence/stage.mjs'
import { fingerprint, json, sha, number } from '../sequence/store.mjs'
import { gateClearance } from '../megascans/gate.mjs'
import { PNG } from 'pngjs'
import { resolve, join } from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { collections, highlands } from './plan.mjs'

const survey = process.argv.includes('--survey'),
  proof = process.argv.includes('--proof')
const directory = resolve(
  process.env.REEL ?? (highlands ? 'artifacts/highland-reel' : 'artifacts/light-reel'),
)
const gate = proof ? [960, 400] : [1920, 800]
// The prefix selects a world. Offsets translate a real camera on both
// sides of the authored shot, in metres. The middle frame is its bookmark.
const takes = highlands
  ? [
      ['06-outcrop', 4, [0.58, -0.15, 0.93], [-0.58, 0.15, -0.93], [-1.48, 2.3, 5.1]],
      ['06-trailbed', 3, [0.31, -0.07, 0.36], [-0.31, 0.07, -0.36], [-0.56, 0.24, -0.77]],
      ['03-outcrop', 4, [-0.88, 0.035, -0.66], [0.88, -0.035, 0.66], [3.84, -1.2, 2.27]],
      ['03-strand', 3, [-0.37, 0.044, -0.28], [0.37, -0.044, 0.28], [0.61, -0.15, 0.41]],
      ['04-outcrop', 4, [2.15, -0.16, -0.53], [-2.15, 0.16, 0.53], [-8.2, 1.83, 2.5]],
      ['04-strand', 3, [0.47, -0.108, -0.02], [-0.47, 0.108, 0.02], [-1.12, 0.38, 0.05]],
      ['00-outcrop', 4, [-1.64, -0.22, 1.76], [1.64, 0.22, -1.76], [2.45, 1.17, -5.4]],
      ['01-outcrop', 4, [-0.88, -0.31, -0.85], [0.88, 0.31, 0.85], [8.13, 4.06, 1.86]],
      ['02-outcrop', 4, [-0.86, 0.09, 0.51], [0.86, -0.09, -0.51], [6.1, -1.7, 1.76]],
      ['05-talus', 3, [0.13, -0.048, 0.32], [-0.13, 0.048, -0.32], [-0.23, 0.02, -0.47]],
      ['05-snowfield', 3, [-0.95, 0.41, 0.48], [0.95, -0.41, -0.48], [1.53, -0.91, -0.43]],
      ['05-outcrop', 4, [0.71, -0.11, 0.14], [-0.71, 0.11, -0.14], [-3.9, 3.6, -0.64]],
    ]
  : [
      // Bookmark, seconds, camera offsets in metres, aim drift and optional sun.
      ['scarp', 5, [-2.35, 0.12, -0.85], [2.82, 0.65, 1.26], [0.93, 0.42, 0.4]],
      ['gravel', 3.5, [0.069, 0.022, -0.019], [-0.086, 0.006, 0.013], [-0.12, 0, 0.04], 73],
      ['bedding', 4.5, [-0.7, 0.2, -3.9], [1.9, 2.63, 4.5], [1.88, 1.2, 1.7]],
      ['gate', 4.5, [0.52, 0.1, 1.9], [-1.78, 1.6, -6.4], [6.8, 2.5, -1.4]],
      ['crest', 4, [0, 0.5, 0], [6.7, 10.3, 18.6], [22, 5, 43]],
      ['screeField', 5.5, [-1.21, 0.4, 0.7], [3.6, 1.83, -2.45], [9, 2, -3.7]],
    ]
const { cliff } = JSON.parse(await readFile('assets/desert/local-scans/pack.json', 'utf8'))
const volcanic = highlands
  ? JSON.parse(await readFile('assets/highlands/local-scans/pack.json', 'utf8')).faces
  : undefined
function outcropTop(doc, terrain, sites) {
  if (!sites.length) return () => -Infinity
  const face = doc.terrain.ledges?.face
  const model = face && face !== 'sandstone' ? volcanic[face] : cliff
  const block = (name) => Uint8Array.from(Buffer.from(model[name], 'base64')).buffer
  const p = new Float32Array(block('p'))
  const rim = model.rim ? new Uint8Array(block('rim')) : undefined
  return cliffTop(terrain, sites, rim ? scarpChart(p) : p, new Uint32Array(block('index')), rim)
}
const sources = new Map()
async function source(group) {
  if (!sources.has(group.file)) {
    const raw = await readFile('worlds/' + group.file + '.json', 'utf8')
    const doc = parseWorld(raw)
    const { terrain, rocks } = await compileExample(doc)
    const sites = scarpSites(doc, terrain)
    const debris = talusFan(doc, terrain, sites)
    const top = outcropTop(doc, terrain, sites)
    sources.set(group.file, { doc, terrain, top, rocks: rocks.concat(debris) })
  }
  return sources.get(group.file)
}
function metrics(data, previous) {
  let value = 0,
    second = 0,
    delta = 0
  const n = data.length / 4
  for (let i = 0; i < data.length; i += 4) {
    const y = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722
    value += y
    second += y * y
    if (previous) delta += Math.abs(data[i + 1] - previous[i + 1])
  }
  return { mean: value / n, sigma: Math.sqrt(second / n - (value / n) ** 2), step: delta / n }
}
const sequence = [],
  hashes = []
const [width, height] = gate
const frames = join(directory, proof ? 'proof' : 'frames')
const engine = await fingerprint()
const version = survey || proof ? undefined : checkTools()
const pipe = highlands && !proof && !survey
await mkdir(pipe ? directory : frames, { recursive: true })
let total = 0
async function renderSeries(send) {
  for (const [id, seconds, begin, end, pan, azimuth] of takes) {
    const view = highlands ? id.slice(3) : id
    const group = collections.find((g) =>
      highlands ? g.file.slice(0, 2) === id.slice(0, 2) : g.views.includes(view),
    )
    const { doc, terrain, rocks, top } = await source(group)
    const shot = doc.bookmarks.find((b) => b.id === view)
    const w = structuredClone(doc)
    delete w.bookmarks
    if (azimuth !== undefined) w.environment.azimuth = azimuth
    w.render.resolution = 1
    const key = (offset, at) => ({
      at,
      eye: offset.map((v, i) => shot.eye[i] + v),
      target: pan.map((v, i) => shot.target[i] + v * (at / seconds - 0.5)),
      fov: shot.fov,
    })
    w.camera = [key(begin, 0), key(end, seconds)]
    const raw = serializeWorld(w)
    const count = seconds * fps
    let clearance = Infinity,
      cliffGap = Infinity,
      stoneGap = Infinity
    const nearby = rocks.filter(
      ({ center: [x, , z], scale: [d] }) => Math.hypot(x - shot.eye[0], z - shot.eye[2]) < 36 + d,
    )
    const views = []
    for (let step = 0; step <= count * 4; step++) {
      const pose = cameraAt(w.camera, step / (4 * fps))
      if (highlands) views.push({ ...pose, id: id + ' · ' + step / 4 })
      const [x, y, z] = pose.eye
      clearance = Math.min(
        clearance,
        y - Math.max(surfaceAt(terrain, x, z), doc.water?.level ?? -Infinity),
      )
      cliffGap = Math.min(cliffGap, y - top(x, z))
      for (const { center, scale } of nearby) {
        const gap =
          Math.hypot(x - center[0], y - center[1], z - center[2]) -
          (highlands ? Math.max(...scale) * 0.86 + 0.1 : Math.max(...scale) * 0.62)
        stoneGap = Math.min(stoneGap, gap)
      }
    }
    const record = {
      id,
      start: total,
      count,
      clearance,
      gateClearance: highlands ? gateClearance(w, views, (x, z) => surfaceAt(terrain, x, z)) : undefined,
      cliffGap: Number.isFinite(cliffGap) ? cliffGap : null,
      stoneGap: Number.isFinite(stoneGap) ? stoneGap : null,
      doc: sha(raw),
    }
    sequence.push(record)
    console.log('Take', id, 'bed', clearance.toFixed(3), 'stone sphere', stoneGap.toFixed(3))
    await writeFile(join(directory, id + '.json'), raw)
    if (!survey) {
      assert.ok(clearance > 0.23 && cliffGap > 0.23 && stoneGap > 0.12)
      const config = { width, height, software: false, webgl: false, quality: 'preview' }
      await withStage(raw, config, 0, async (device, capture) => {
        assert.ok(!device.device.software && device.device.api === 'WebGPU')
        record.gpu = device
        const steps = proof ? [0, count / 2, count - 1] : Array.from({ length: count }, (_, i) => i)
        let minimum = Infinity,
          previous,
          maxStep = 0
        for (const t of steps) {
          const bytes = await capture(t)
          const file = proof ? id + '-' + t + '.png' : number(total + t) + '.png'
          if (send) await send(bytes)
          else await writeFile(join(frames, file), bytes)
          const png = PNG.sync.read(bytes)
          assert.equal(png.width, width)
          assert.equal(png.height, height)
          const { sigma, step } = metrics(png.data, previous)
          previous = png.data
          minimum = Math.min(minimum, sigma)
          maxStep = Math.max(maxStep, step)
          hashes.push(sha(bytes))
          if (!proof && t % 48 === 0) console.log('#' + (total + t), id, t + '/' + count)
        }
        record.minimumContrast = minimum
        record.maxGreenStep = maxStep
        assert.ok(minimum > 10)
      })
    }
    total += count
  }
  if (!proof && !survey) {
    assert.equal(new Set(hashes).size, total)
    assert.equal(engine, await fingerprint())
  }
}
if (!pipe) await renderSeries()
if (!proof && !survey) {
  const end = takes.reduce((sum, [, seconds]) => sum + seconds * fps, 0)
  const mp4 = await encode(directory, { width, height, start: 0, end, fps, stride: 1 }, version, {
    produce: pipe ? renderSeries : undefined,
    destination: join(directory, 'film.mp4'),
  })
  await writeFile(join(directory, 'report.json'), json({ engine, sequence, frames: total, hashes, mp4 }))
  console.log('Complete', total, mp4.stream, mp4.sha256)
}
