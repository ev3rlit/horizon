import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { digest, read } from './metrics.mjs'
import { dataOf, linkFrame } from '../../src/offline/frame.ts'
import { displaceWorld } from '@everlight/rendering/offline'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
const [dir, id, dest] = process.argv.slice(2)
const { channelAbsolute } = read('criteria').geometry
const geometry = []
const reports = []
for (const [i, name] of ['structure', 'desert'].entries()) {
  const readings = ['webgpu', 'webgl2'].map((api) =>
    JSON.parse(readFileSync(join(dir, [api, name, 'coat', id, 'json'].join('.')))),
  )
  for (const r of readings) {
    assert(!r.failure && !r.errors.length)
    assert.deepEqual(r.coat.points, readings[0].coat.points)
    const [initial, z, edit, back] = r.coat.rows
    assert.deepEqual(initial, back)
    assert.notDeepEqual(initial.gpu, edit.gpu)
    assert.equal(z.name, 'gradient')
    for (const side of ['cpu', 'gpu'])
      assert.deepEqual(
        z[side].map((a) => a[3]),
        [0.25, 0.5, 0.75],
      )
    const peak = [0, 0, 0, 0, 0]
    for (const [j, row] of r.coat.rows.entries()) {
      for (const [k, p] of row.gpu.entries()) {
        assert(p.every(Number.isFinite) && p[7] === 1 && Math.abs(p[5] - 0.0005) < 1e-9)
        assert(Math.abs(p[6] - r.coat.points[k][3]) < 1e-7)
        for (let c = 0; c < 5; c++) {
          const values = readings.flatMap((v) => [v.coat.rows[j].cpu[k][c], v.coat.rows[j].gpu[k][c]])
          peak[c] = Math.max(peak[c], Math.max(...values) - Math.min(...values))
        }
      }
    }
    console.log(name, r.api, peak)
    reports.push({ ...r, peak })
    assert(peak.every((v) => v <= channelAbsolute))
  }
  const rows = []
  for (const [j, dust] of read('shots').edits.dust.entries()) {
    const f = scanFrame(i, { dust })
    const { scene } = dataOf(f),
      link = linkFrame(f)
    const world = displaceWorld(scene.world, link.geometry)
    const meshes = world.meshes.map((m) => [
      m.id,
      digest(m.positions),
      digest(m.normals),
      digest(m.indices),
    ])
    const cut = digest(JSON.stringify([meshes, world.instances]))
    for (const r of readings) {
      const row = r.coat.rows[[0, 2, 3][j]]
      assert.equal(f.sourceKey, row.source)
      const input = world.surfaces.find((s) => s.id === row.name)
      for (const [k, [x, y, z, edgeM]] of r.coat.points.entries()) {
        const p = [x, y, z]
        const s = link.shade(
          {
            surface: input,
            position: p,
            rest: p,
            edgeM,
            normal: r.coat.normal ?? [0, 1, 0],
            uv: [0, 0],
          },
          0.0005,
        )
        const channels = [...s.base, s.roughness, s.metallic]
        assert(channels.every((v, i) => Math.abs(v - row.cpu[k][i]) < 1e-12))
      }
    }
    rows.push({ frame: f, dust, cut })
  }
  assert.deepEqual(rows[0], rows[2])
  assert.equal(rows[0].cut, rows[1].cut)
  assert.notEqual(rows[0].frame.viewKey, rows[1].frame.viewKey)
  console.log(name, rows[0].cut)
  geometry.push({ name, rows })
}
writeFileSync(dest, JSON.stringify({ channelAbsolute, geometry, reports }) + '\n')
