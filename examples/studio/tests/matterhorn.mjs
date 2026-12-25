// Fixed-camera ablations for world 09. All variants are cloned from the same
// checked-in world. Rendering, playback timings and movie readback run separately.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { pipeline } from 'node:stream/promises'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { onLandscape } from './landscape-host.mjs'
import { compare, measureRGB } from '../../../tests/pixels.mjs'

const args = process.argv.slice(2)
const gl = args.includes('--gl')
const mode = args.find((arg) => arg !== '--gl')?.slice(2) ?? 'matrix'
const dir = 'artifacts/matterhorn/' + (gl ? 'webgl2/' : 'webgpu/') + mode
const world = JSON.parse(await readFile('examples/studio/worlds/09-matterhorn.json'))
const views = ['bank', 'overlook']
const [width, height] = ['hero', 'film', 'bench-hd'].includes(mode)
  ? [1920, 1080]
  : mode === 'storyboard'
    ? [960, 540]
    : [1200, 500]
const variants = {
  matrix: ['A', 'B', 'C', 'D'],
  checks: ['A-clay', 'D-clay', 'A-low', 'D-low'],
  final: ['D-full', 'D-full-low'],
  shore: ['D-full-low', 'D-full-bank-low', 'D-full-gravel-low'],
  hero: ['D-full-low'],
  motion: ['A', 'D', 'D-full-low'],
  storyboard: ['D-full-low'],
  film: ['D-full-low'],
  bench: ['A', 'D', 'D-full', 'D-full-low'],
  'bench-hd': ['D-full-low'],
}
assert.ok(variants[mode], 'Expected --' + Object.keys(variants).join(', --'))
await mkdir(dir, { recursive: true })

function variant(label) {
  const w = structuredClone(world)
  const alpine = w.terrain.elevation.alpine
  const passes = w.render.passes
  if ('AC'.includes(label[0])) delete alpine.moraines
  passes.cloudOcclusion = 'CD'.includes(label[0])
  if (!label.includes('full')) {
    w.terrain.cover = alpine.turfDepth = 0
    delete w.meadows
    delete alpine.woodland
    delete passes.grassColonies
    for (const key of [
      'grassBlades',
      'grassClumps',
      'grassStands',
      'grassFringe',
      'grassSubstrate',
      'grassCanopy',
      'turfRelief',
      'turfFibres',
      'turfTrace',
      'turfShoots',
      'turfShadows',
    ])
      passes[key] = false
  }
  if (label.endsWith('clay')) passes.alpineClay = true
  if (label.includes('bank') || label.includes('gravel')) passes.layeredMaterials = true
  if (label.includes('gravel')) passes.gravelRelief = true
  passes.compactAlpine = label.endsWith('low')
  if (label === 'D-full-low') assert.deepEqual(w, world)
  return w
}

const json = (name, object) =>
  writeFile(dir + '/' + name + '.json', JSON.stringify(object, null, 2) + '\n')
const save = (name, bytes) => writeFile(dir + '/' + name + '.png', bytes)
const linear = Array.from({ length: 256 }, (_, i) =>
  i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
)
function srgb(x) {
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055))
}

// Use the actual display result for these two diagnostics only. Average
// fractional source pixels in linear light to keep narrow ridges legible.
function thumbnail(src) {
  const w = 320,
    h = Math.round((w * src.height) / src.width)
  const dst = new PNG({ width: w, height: h })
  const sx = src.width / w,
    sy = src.height / h
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const rgb = [0, 0, 0]
      const left = x * sx,
        top = y * sy,
        right = (x + 1) * sx,
        bottom = (y + 1) * sy
      for (let j = Math.floor(top); j < bottom; j++)
        for (let i = Math.floor(left); i < right; i++) {
          const a =
            (Math.min(i + 1, right) - Math.max(i, left)) * (Math.min(j + 1, bottom) - Math.max(j, top))
          for (let c = 0; c < 3; c++) rgb[c] += linear[src.data[4 * (j * src.width + i) + c]] * a
        }
      dst.data.set([...rgb.map((v) => srgb(v / (sx * sy))), 255], 4 * (y * w + x))
    }
  return PNG.sync.write(dst)
}

function grayscale(src) {
  const p = src.data
  for (let i = 0; i < p.length; i += 4) {
    const value = srgb(0.2126 * linear[p[i]] + 0.7152 * linear[p[i + 1]] + 0.0722 * linear[p[i + 2]])
    p[i] = p[i + 1] = p[i + 2] = value
  }
  return PNG.sync.write(src)
}

const fps = 24
const seconds = world.camera.at(-1).at
const count = seconds * fps

async function movie(page, label, reference, film) {
  const quality = film
    ? [
        '-vf',
        'scale=out_color_matrix=bt709:out_range=tv',
        '-colorspace',
        'bt709',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-force_key_frames',
        film.cuts.join(','),
      ]
    : []
  const encoder = spawn(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-vcodec',
      film ? 'png' : 'mjpeg',
      '-i',
      'pipe:0',
      '-an',
      '-c:v',
      'libx264',
      '-crf',
      film ? '15' : '16',
      '-preset',
      film ? 'fast' : 'veryfast',
      ...quality,
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      dir + '/' + (film ? 'Matterhorn' : label) + '.mp4',
    ],
    { stdio: ['pipe', 'ignore', 'inherit'] },
  )
  const records = []
  async function* frames() {
    for (let i = 0; i < count; i++) {
      const { image, pose, seconds, clearance, stats } = await page.evaluate(
        ([k, jpeg]) => go.snapshot(k, jpeg),
        [film ? film.take(world, i) : i, !film],
      )
      assert.ok(Math.abs(seconds - i / fps) < 1e-6)
      assert.ok(clearance > 1.5 && stats.triangles > 0, 'obstruction at ' + i)
      if (reference) {
        assert.deepEqual(pose, reference[i].pose)
        assert.ok(Math.abs(clearance - reference[i].clearance) < 0.01)
      }
      records.push({ pose, clearance, triangles: stats.triangles, calls: stats.calls })
      if (i % 120 === 0) console.log(label, i, clearance.toFixed(3))
      const frame = Buffer.from(image, 'base64')
      if (!film && [0, 198, 450, count - 1].includes(i))
        await writeFile(dir + '/' + label + '-' + i + '.jpg', frame)
      yield frame
    }
  }
  const [[code]] = await Promise.all([once(encoder, 'close'), pipeline(frames(), encoder.stdin)])
  assert.equal(code, 0)
  return records
}

function stats(run) {
  const n = run.records.length
  const ms = run.records.map((row) => row[0]).sort((a, b) => a - b)
  return {
    frames: n,
    fps: (1000 * n) / run.wall,
    medianMs: ms[Math.floor(0.5 * n)],
    p95Ms: ms[Math.ceil(0.95 * n) - 1],
    over50: ms.filter((v) => v > 50).length,
  }
}

await onLandscape({ width, height, gl }, async ({ page, load, system, device, errors }) => {
  const report = {
    system,
    device,
    width,
    height,
    command: 'npm --prefix examples/studio run stills:matterhorn -- ' + args.join(' '),
    results: {},
  }
  // Inspect decoded images, including cached loads that emit no network traffic.
  await page.evaluate(() => {
    window.decoded = []
    const proto = HTMLImageElement.prototype
    const property = Object.getOwnPropertyDescriptor(proto, 'src')
    Object.defineProperty(proto, 'src', {
      ...property,
      set(value) {
        this.addEventListener(
          'load',
          () => {
            const path = new URL(this.src).pathname
            if (path.startsWith('/assets/'))
              window.decoded.push([path, this.naturalWidth, this.naturalHeight])
          },
          { once: true },
        )
        property.set.call(this, value)
      },
    })
  })
  for (const label of variants[mode]) {
    const w = variant(label)
    await json(label, w)
    const info = await load(w)
    console.log(label, info.rocks, 'rocks', info.plants, 'plants', info.trees, 'trees')
    if (label.includes('full')) assert.ok(info.plants > 0 && info.trees > 0)
    else assert.deepEqual([info.plants, info.trees], [0, 0])
    const maps = await page.evaluate(() => window.decoded.splice(0))
    const entry = (report.results[label] = { info, maps, frames: {} })
    if (mode === 'matrix' || mode === 'checks') {
      for (const name of views) {
        const { frame } = w.bookmarks.find((v) => v.id === name)
        assert.equal(frame, 198)
      }
      assert.equal(w.seed, 6284)
    }
    if (w.render.passes.compactAlpine) {
      const { layeredMaterials, gravelRelief } = w.render.passes
      // Ground lichen reuses the moss already loaded for the grass tips.
      const expected = 9 + (layeredMaterials ? 12 : 0) + (gravelRelief ? 3 : 0)
      assert.equal(new Set(maps.map((a) => a[0])).size, expected, JSON.stringify(maps))
      assert.ok(
        maps.every(
          ([path, x, y]) =>
            path.startsWith('/examples/studio/assets/alpine/compact/') && Math.max(x, y) <= 512,
        ),
      )
    }
    const snapshot = async (name, key = name) => {
      const { image, ...frame } = await page.evaluate((k) => go.snapshot(k), key)
      const bytes = Buffer.from(image, 'base64')
      await save(label + '-' + name, bytes)
      entry.frames[name] = frame
      assert.ok(frame.clearance > 0 && frame.stats.triangles > 0)
      return bytes
    }
    if (mode === 'storyboard') {
      const { take } = await import('../scripts/matterhorn-camera.mjs')
      for (const i of [0, 74, 148, 215, 216, 264, 312, 359, 360, 432, 504, 575, 576, 624, 672, 719]) {
        await snapshot(String(i), take(world, i))
      }
    } else if (mode === 'film') {
      const film = await import('../scripts/matterhorn-camera.mjs')
      entry.fps = fps
      entry.cuts = film.cuts
      entry.samples = await movie(page, label, undefined, film)
    } else if (mode === 'motion') {
      entry.fps = fps
      entry.samples = await movie(page, label, report.results.A.samples)
    } else if (mode === 'bench' || mode === 'bench-hd') {
      const frames = Array.from({ length: 60 }, (_, i) => Math.floor((i * count) / 60))
      entry.fenced = await page.evaluate((frames) => go.measure({ frames, warmup: 12 }), frames)
      entry.playback = await page.evaluate((s) => go.playback(s), seconds)
      entry.summary = { fenced: stats(entry.fenced), playback: stats(entry.playback) }
      console.log(label, entry.summary)
      entry.gpu = await page.evaluate(() => go.query([0, 99, 198, 307, 451, 550, 649, 719], true))
    } else if (mode === 'matrix') {
      for (const view of views) {
        const src = PNG.sync.read(await snapshot(view))
        await save(label + '-' + view + '-320', thumbnail(src))
        await save(label + '-' + view + '-gray', grayscale(src))
      }
    } else if (mode === 'checks') {
      const baseline = variant(label[0])
      assert.deepEqual(
        JSON.parse(await readFile(dir + '/../matrix/' + label[0] + '.json')),
        baseline,
        'Run --matrix again after changing the world',
      )
      for (const view of views) {
        const img = await snapshot(view)
        const base = await readFile(dir + '/../matrix/' + label[0] + '-' + view + '.png')
        entry.frames[view].vsOriginal = measureRGB(base, img)
      }
    } else if (mode === 'hero') {
      for (const { id: name } of w.bookmarks) await snapshot(name)
    } else if (mode === 'shore') {
      const first = await snapshot('bay')
      await snapshot('pass')
      // The bay bookmark stands in sedge. Probe the exposed bar between
      // boulders, not the grass hiding the ground underneath the viewpoint.
      const x = 4594.5,
        z = -1917.25
      const pose = { eye: [x, 1, z], target: [x - 0.19, 0, z + 0.083], fov: 58 }
      const floor = await page.evaluate((pose) => 1 - go.snapshot({ frame: 198, pose }).clearance, pose)
      pose.eye[1] = floor + 0.3
      pose.target[1] = floor
      const close = await snapshot('30cm', { frame: 198, pose })
      assert.ok(Math.abs(entry.frames['30cm'].clearance - 0.3) < 1e-6)
      entry.replay = compare(first, await snapshot('return', 'bay'))
      if (label !== 'D-full-low') {
        const prior = label.includes('gravel') ? 'D-full-bank-low' : 'D-full-low'
        const diff = measureRGB(await readFile(dir + '/' + prior + '-30cm.png'), close)
        entry.frames['30cm'].vsPrevious = diff
        assert.ok(diff.mean > 0.5, 'Missing shoreline layer at 30 cm')
      }
    } else if (mode === 'final') {
      const first = await snapshot('bank')
      const overlook = await snapshot('overlook')
      const bay = await snapshot('bay')
      const post = await snapshot('return', 'bank')
      entry.replay = compare(first, post)
      const pose = structuredClone(entry.frames.bank.pose)
      const floor = pose.eye[1] - entry.frames.bank.clearance
      pose.eye[1] = floor + 0.3
      pose.target = [pose.eye[0] - 1, floor - 0.32, pose.eye[2] + 0.42]
      pose.fov = 58
      const near = await snapshot('30cm', { frame: 198, pose })
      assert.ok(Math.abs(entry.frames['30cm'].clearance - 0.3) < 1e-6)
      if (label.endsWith('low')) {
        // Detect incorrect mip levels in growth fields. At the macro view
        // a change in a root mask can displace entire foreground blades.
        for (const [name, bytes, meanLimit, p99Limit] of [
          ['bank', first, 2.5, 28],
          ['overlook', overlook, 2.5, 28],
          ['bay', bay, 2.5, 28],
          ['30cm', near, 9, 55],
        ]) {
          entry.frames[name].vsOriginal = compare(
            await readFile(dir + '/D-full-' + name + '.png'),
            bytes,
            meanLimit,
            p99Limit,
          )
        }
      }
    }
    entry.geometry = await page.evaluate(() => go.geometryStats())
    assert.deepEqual(errors, [])
    await json('settings', report)
  }
})
