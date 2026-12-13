import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { parseWorld, surfaceAt, trailGuide } from 'astra-engine/core'
import { compileExample } from '../../examples/compile.mjs'
import { chart, relief } from '../../src/studio/topography.ts'

export const ids = ['06-skye', '07-wadi-rum']
export const directory = process.env.OUT ?? 'artifacts/trailbook'
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const read = (path) => readFile(path, 'utf8')
export const json = async (path) => JSON.parse(await read(path))
export const write = (name, value) =>
  writeFile(join(directory, name), JSON.stringify(value, null, 2) + '\n')
export const size = { width: 1920, height: 800 }
export const fileName = (id, mark, scale) => [id, mark, scale * 100].join('-')
export const stops = 29
// Keep two survey pairs lossless for direct replay in packaged hosts.
export const lossless = (mark, scales) => scales.length > 1 || /^(trail|return)-8$/.test(mark.id)
const steps = (n, fn) => Array.from({ length: n }, (_, i) => fn(i, i / (n - 1)))

// Mirror Studio's square relief map. The trail and camera share one
// map projection, with north up and positions in physical metres.
async function plan(id, w, guide, bed) {
  const range = (a) => [Math.min(...a), Math.max(...a)]
  const [x0, x1] = range(guide.points.map((p) => p[0]))
  const [z0, z1] = range(guide.points.map((p) => p[1]))
  const span = Math.ceil((Math.max(x1 - x0, z1 - z0) * 1.28) / 100) * 100
  const frame = chart((x0 + x1) / 2, (z0 + z1) / 2, span)
  const n = 512
  const rgba = new Uint8ClampedArray(4 * n * n)
  for (const _ of relief({ bed, level: w.water?.level }, frame, n, rgba)) {
    /* consume all rows */
  }
  const bytes = PNG.sync.write({ width: n, height: n, data: Buffer.from(rgba) })
  const image = id + '-map.png'
  await writeFile(join(directory, image), bytes)
  const profile = steps(401, (_, t) => {
    const xz = guide.point(guide.length * t)
    return [...xz.map((x) => +x.toFixed(3)), +bed(...xz).toFixed(3)]
  })
  return {
    image,
    sha256: hash(bytes),
    left: frame.left,
    top: frame.top,
    span,
    length: guide.length,
    profile,
  }
}

export async function region(id) {
  assert.ok(ids.includes(id))
  const source = await read('worlds/' + id + '.json')
  const w = parseWorld(source)
  const { terrain } = await compileExample(w)
  const bed = (x, z) => surfaceAt(terrain, x, z)
  const guide = trailGuide(w.terrain.elevation.trail)
  const map = await plan(id, w, guide, bed)
  const station = (s, reverse) => {
    const m = (guide.length * s) / (stops - 1)
    return {
      id: (reverse ? 'return' : 'trail') + '-' + s,
      label: (reverse ? '돌아오는 길' : '가는 길') + ' · ' + Math.round(m) + ' m',
      frame: 0,
      ...guide.pose(m, bed, { reverse }),
    }
  }
  const views = []
  const add = (mark, kind, scales) => {
    const {
      eye: [x, y, z],
    } = mark
    assert.ok(y > bed(x, z), id + ' ' + mark.id)
    views.push({ mark, kind, clearance: y - bed(x, z), scales })
  }
  for (const [i, mark] of w.bookmarks.entries()) {
    add(mark, 'bookmark', [0, 1, 3, 6].includes(i) ? [0.75, 0.5, 1] : [0.75])
  }
  for (const reverse of [false, true])
    for (let s = 0; s < stops; s++) add(station(s, reverse), reverse ? 'back' : 'walk', [0.5])
  assert.equal(new Set(views.map((v) => v.mark.id)).size, views.length)
  return { id, source: hash(source), map, views }
}

if (process.argv.includes('--make-plan')) {
  await mkdir(directory, { recursive: true })
  const regions = []
  for (const id of ids) {
    const item = await region(id)
    regions.push(item)
    console.log(id, item.views.length, 'cameras', Math.round(item.map.length), 'm')
  }
  await write('plan.json', { size, stops, regions })
}
