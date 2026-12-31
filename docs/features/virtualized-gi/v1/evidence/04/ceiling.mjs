// Necessary, intentionally optimistic tests on the centre rays of the independent film.
// A row is tied to one instance. Its supported points lie in a ball of radius sqrt(2)*s + 5 mm.
// In a grid wider than the diameter it touches at most two bins on any axis.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture } from '../03/collect.mjs'
import { film } from './film.mjs'
import { rotate } from '../../../../../../packages/rendering/src/scene/math.ts'
import * as lighting from '@everlight/rendering/lighting'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
function upper(view) {
  const reference = film(view, 1306)
  const instance = reference.read('instance', Int32Array)
  const depth = reference.read('depth')
  const frame = obs.playback(obs.view(view.id))('cold')
  const rig = lighting.projector()
  try {
    const {
      scene: { camera, world },
    } = rig.project(frame, surveyLighting().virtual, rasterBindings(frame))
    const [w, h] = view.size
    const pitch = (2 * Math.tan(camera.fov / 2)) / h
    const f = rotate(camera.rotation, [0, 0, -1]),
      right = rotate(camera.rotation, [pitch, 0, 0]),
      down = rotate(camera.rotation, [0, -pitch, 0])
    const population = new Map()
    const add = (map, key) => map.set(key, 1 + (map.get(key) ?? 0))
    let den = 0
    const fits = []
    for (const step of [2, 4, 8]) {
      const width = 2 * Math.SQRT2 * step + 0.04
      const grid = Array.from({ length: 4 }, () => new Map())
      for (let i = 0; i < instance.length; i++) {
        const id = instance[i]
        if (id < 0) continue
        assert(world.instances[id] && depth[i] > 0 && Number.isFinite(depth[i]), 'original first hit')
        if (step === 2) {
          den++
          add(population, id)
        }
        const u = (i % w) + 0.5 - w / 2,
          v = Math.floor(i / w) + 0.5 - h / 2
        const x = f[0] + u * right[0] + v * down[0],
          y = f[1] + u * right[1] + v * down[1],
          z = f[2] + u * right[2] + v * down[2]
        const k = depth[i] / Math.hypot(x, y, z)
        const bx = Math.floor((camera.position[0] + x * k) / width),
          by = Math.floor((camera.position[1] + y * k) / width),
          bz = Math.floor((camera.position[2] + z * k) / width)
        const sx = id + ',' + bx,
          sy = id + ',' + by,
          sz = id + ',' + bz
        add(grid[0], sx)
        add(grid[1], sy)
        add(grid[2], sz)
        add(grid[3], sx + ',' + bz)
      }
      const caps = grid.map((g, k) =>
        [...g.values()]
          .sort((a, b) => b - a)
          .slice(0, k === 3 ? 64 : 32)
          .reduce((a, b) => a + b, 0),
      )
      fits.push({ step, width, caps, min: Math.min(...caps) })
    }
    const ranked = [...population].sort((a, b) => b[1] - a[1])
    const top = ranked
      .slice(0, 16)
      .map(([i, hits]) => ({ instance: i, id: world.instances[i].id, hits }))
    const maxByInstance = top.reduce((a, b) => a + b.hits, 0)
    let needed = 0,
      hits = 0
    for (const [, n] of ranked) {
      if (hits >= 0.9 * den) break
      hits += n
      needed++
    }
    const upper = Math.min(maxByInstance, fits.at(-1).min)
    return {
      id: view.id,
      size: view.size,
      key: reference.key,
      den,
      instances: ranked.length,
      top,
      maxByInstance,
      instancesFor90: needed,
      fits,
      upper,
      ratio: upper / den,
    }
  } finally {
    rig.dispose()
  }
}
const bound = fixture.views.map((v) => {
  const d = upper(v)
  console.log(v.id, d.instances, d.instancesFor90, d.maxByInstance / d.den, d.ratio)
  return d
})
writeFileSync(join(import.meta.dirname, 'ceiling.json'), JSON.stringify(bound, null, 2) + '\n')
