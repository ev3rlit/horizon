// Reproduce the fixed-budget comparison using the exact external documents
// that a user can open in Studio. Evaluate elevations and projected
// foreground ridges directly on the CPU, independently of the renderer.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  parseWorld,
  decodeElevation,
  hash,
  heightAt,
  terrainMesh,
  terrainProbe,
  surfaceAt,
  surveyCamera,
} from 'everlight-engine/core'
import { scoutWorld } from '../scripts/viewpoints.mjs'
import { foreground } from './site-profile.mjs'
const out = process.env.OUT ?? 'artifacts/detail-sites'
await mkdir(out, { recursive: true })
const count = 12288
const spacing = 0.125
const options = { height: '28', ceiling: '820', sites: '256', frame: '0', count: '6', detail: true }
const results = []
for (const file of ['03-krossa', '04-stokksnes', '05-landmannalaugar']) {
  const input = await readFile('examples/studio/worlds/' + file + '.json', 'utf8')
  const original = parseWorld(input)
  const { json, marks } = await scoutWorld(input, options)
  const focused = parseWorld(json)
  const sites = focused.terrain.elevation.detailSites
  assert.equal(sites.length, 6)
  assert.deepEqual(
    sites,
    marks.map(({ eye: [x, , z] }) => [x, z]),
  )
  assert.deepEqual(focused.terrain.elevation.focus, original.terrain.elevation.focus)
  assert.deepEqual(focused.camera, original.camera)
  assert.deepEqual(focused.bookmarks.slice(0, -marks.length), original.bookmarks)
  await writeFile(join(out, file + '-detail.json'), json)
  const { id, focus } = focused.terrain.elevation
  const cells = focused.render.terrainCells
  const height = (w) => terrainMesh(w, cells, grid)
  const grid = await decodeElevation(
    id,
    await readFile('examples/studio/worlds/relief/' + id + '.r16.gz'),
  )
  const before = height(original),
    after = height(focused)
  const triangles = [before, after].map((m) => m.indices.length / 3)
  assert.ok(triangles.every((n) => n <= 1.05 * 2 * cells * cells))
  const level = original.water?.level ?? -Infinity
  const report = surveyCamera(focused, after)
  assert.ok(!report.submerged && !report.outside && !report.noDirection)
  const anchors = sites.map(([x, z], i) => {
    const a = terrainProbe(before, x, z),
      b = terrainProbe(after, x, z)
    const clearance = marks[i].eye[1] - b.bed
    assert.ok(Math.abs(clearance - Number(options.height)) < 1e-6)
    assert.ok(b.span <= 1 && b.span < a.span)
    assert.ok(b.bed >= level && marks[i].eye[1] <= Number(options.ceiling))
    return { id: marks[i].id, x, z, before: a.span, after: b.span, dY: b.bed - a.bed, clearance }
  })
  const error = []
  function measure(target, centers, pairs) {
    for (const [a, b] of pairs) {
      const sum = [0, 0]
      let n = 0
      // A uniform area distribution within each annulus. Alternate centres
      // before filtering to the dry part of the reference height field.
      for (let i = 0; i < count; i++) {
        const [cx, cz] = centers[i % centers.length]
        const theta = hash(i, a, 14) * 2 * Math.PI
        const r = Math.sqrt(a * a + hash(i, a, 37) * (b * b - a * a))
        const x = cx + r * Math.sin(theta),
          z = cz + r * Math.cos(theta)
        if (Math.max(Math.abs(x), Math.abs(z)) > 16000) continue
        const y = heightAt(original, x, z, spacing, grid)
        if (y <= level) continue
        sum[0] += (surfaceAt(before, x, z) - y) ** 2
        sum[1] += (surfaceAt(after, x, z) - y) ** 2
        n++
      }
      assert.ok(n > 0)
      const [from, to] = sum.map((s) => Math.sqrt(s / n))
      error.push({ target, range: [a, b], n, from, to })
    }
  }
  measure(
    'focus',
    [focus],
    [
      [0, 40],
      [40, 300],
      [1400, 4800],
      [8500, 14500],
    ],
  )
  measure('sites', sites, [
    [0, 20],
    [20, 80],
    [80, 300],
    [300, 1400],
    [1400, 4800],
  ])
  const near = error[4]
  assert.ok(near.to < 0.1 * near.from)
  const middle = error[2]
  assert.ok(middle.to < 1.08 * middle.from)
  const skyline = foreground(focused, grid, after, marks, Number(options.height))
  assert.equal(skyline.n, marks.length * skyline.columns)
  // Limit the aggregate error to 1% of frame height. Individual sites
  // can be considerably worse, so keep their full statistics too.
  assert.ok(skyline.rms < skyline.height * 0.01)
  assert.ok(skyline.max > 0, 'The test must include a visible foreground ridge')
  console.log(
    id,
    triangles,
    'sites RMS',
    near.from.toFixed(3),
    '→',
    near.to.toFixed(3),
    'm · primary RMS',
    middle.from.toFixed(3),
    '→',
    middle.to.toFixed(3),
    'm · near ridge RMS',
    skyline.rms.toFixed(3),
    'px',
  )
  results.push({
    id,
    sha256: createHash('sha256').update(json).digest('hex'),
    cells,
    triangles,
    anchors,
    report,
    error,
    skyline,
  })
}
await writeFile(
  join(out, 'results.json'),
  JSON.stringify({ options, count, spacing, results }, null, 2) + '\n',
)
