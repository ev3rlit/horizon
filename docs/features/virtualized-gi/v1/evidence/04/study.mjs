// Replay real pixel requests without queueing GPU work. All job costs are equal (10 x 0.25 ms).
// These ceilings do not grant visibility and do not enter the production quality gate.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { receive } from '../../../../../../packages/rendering/src/lighting/receivers.ts'
import { receiverGeometry } from '../../../../../../packages/rendering/src/lighting/receivers-geometry.ts'
import { rotate, dot, subtract } from '../../../../../../packages/rendering/src/scene/math.ts'
import * as lighting from '@everlight/rendering/lighting'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { fixture, hash } from '../03/collect.mjs'
import { film } from './film.mjs'
const [label, source = 'V0diag', ids = 'tower-fhd,basin-fhd', packetIndex = '16'] = process.argv.slice(2)
const root = join(import.meta.dirname, 'study', label)
mkdirSync(root, { recursive: true })
export const config = {
  spacing: 2,
  levels: 3,
  maxErrorM: 0.005,
  limit: 16,
  scope: undefined,
  generation: 1,
  origin: 1,
  frame: 'metres',
  cost: () => 2.5,
}
const address = (c) => JSON.stringify([c.patch, c.level, c.iu, c.iv])
const nearest = (x) => Math.ceil(x - 0.5) || 0
const group = (c) => [c.instance, c.level, c.iu, c.iv, c.mask, hash(c.patch)]
const unique = (xs) => [...new Map(xs.map((x) => [x.key, x])).values()]
export function centreRows(frame, camera, film) {
  const instance = film.read('instance', Int32Array),
    depth = film.read('depth'),
    normal = film.read('normal')
  const [w, h] = frame.size
  const pitch = (2 * Math.tan(camera.fov / 2)) / h
  const f = rotate(camera.rotation, [0, 0, -1]),
    r = rotate(camera.rotation, [pitch, 0, 0]),
    d = rotate(camera.rotation, [0, -pitch, 0])
  const map = new Map(),
    point = new Float64Array(instance.length * 3)
  let visible = 0
  for (let i = 0; i < w * h; i++) {
    if (instance[i] < 0) continue
    visible++
    const u = (i % w) + 0.5 - w / 2,
      v = Math.floor(i / w) + 0.5 - h / 2
    const dx = f[0] + u * r[0] + v * d[0],
      dy = f[1] + u * r[1] + v * d[1],
      dz = f[2] + u * r[2] + v * d[2]
    const k = depth[i] / Math.hypot(dx, dy, dz)
    point[3 * i] = camera.position[0] + k * dx
    point[3 * i + 1] = camera.position[1] + k * dy
    point[3 * i + 2] = camera.position[2] + k * dz
    if (!map.has(instance[i])) map.set(instance[i], [])
    map.get(instance[i]).push(i)
  }
  return { point, map, normal, visible }
}
export function estimate(bank, cloud) {
  const { point, map, visible } = cloud
  const bitCount = bank.reduce((sum, c) => sum + c.mask.toString(2).split('1').length - 1, 0)
  const paid = new Map()
  let instance = 0,
    plane = 0,
    neighbourhood = 0,
    positive = 0,
    high = 0,
    weight = 0
  for (const c of bank) {
    if (!paid.has(c.instance)) paid.set(c.instance, [])
    paid.get(c.instance).push(c)
  }
  for (const [id, cells] of paid) {
    const ids = map.get(id) ?? []
    instance += ids.length
    for (const i of ids) {
      const p = [point[3 * i], point[3 * i + 1], point[3 * i + 2]]
      let near = false,
        on = false,
        shares = 0,
        support = 0,
        chart = null,
        ambiguous = false
      for (const c of cells) {
        const delta = subtract(p, c.anchor)
        if (Math.abs(dot(c.normal, delta)) > 0.005) continue
        on = true
        if (dot(delta, delta) > 2 * c.step * c.step) continue
        near = true
        if (chart && chart !== c.patch) {
          ambiguous = true
          break
        }
        chart = c.patch
        const d = subtract(p, c.origin),
          x = dot(d, c.u) / config.spacing,
          y = dot(d, c.v) / config.spacing
        const a = Math.floor(x),
          b = Math.floor(y),
          ratio = 2 ** c.level,
          shift = Math.floor((ratio - 1) / 2)
        for (let k = 0; k < 4; k++) {
          if (shares & (1 << k)) continue
          const s = a + (k & 1),
            t = b + (k >> 1)
          if (nearest(s / ratio) !== c.iu || nearest(t / ratio) !== c.iv) continue
          const j = s - c.iu * ratio + shift + (t - c.iv * ratio + shift) * ratio
          if ((c.mask & (1 << j)) === 0) continue
          shares |= 1 << k
          support += (k & 1 ? x - a : 1 - x + a) * (k >> 1 ? y - b : 1 - y + b)
        }
      }
      if (on) plane++
      if (near) neighbourhood++
      if (!ambiguous && support > 0) {
        positive++
        weight += support
        high += Number(support >= 0.8)
      }
    }
  }
  return {
    count: bank.length,
    addresses: bank.map(group),
    bitCount,
    visible,
    instance,
    plane,
    neighbourhood,
    positive,
    high,
    weight,
  }
}
export function comparison(grid, surface, hits, geometry) {
  const used = new Set()
  const pairs = []
  for (let k = 0; k < grid.length; k++) {
    assert.equal(address(grid[k]), address(surface[k]), 'placement changed the request')
    const key = JSON.stringify([grid[k].step, grid[k].position])
    if (used.has(key)) continue
    used.add(key)
    pairs.push(k)
  }
  const count = (bank) => {
    let positive = 0,
      high = 0,
      blocked = 0,
      behind = 0,
      eligible = 0
    for (const hit of hits) {
      let width = Infinity,
        weight = 0
      for (const i of pairs) {
        const c = bank[i]
        if (c.step > width) continue
        const delta = subtract(hit.position, c.position)
        const t = delta.reduce((p, v) => p * Math.max(0, 1 - Math.abs(v) / c.step), 1)
        if (t <= 0) continue
        eligible++
        if (dot(hit.normal, delta) > 0.02) {
          behind++
          continue
        }
        if (!geometry.visible(c.position, hit.position)) {
          blocked++
          continue
        }
        if (c.step < width) {
          weight = 0
          width = c.step
        }
        weight += t
      }
      if (weight > 0) positive += hit.area
      if (weight >= 0.8) high += hit.area
    }
    return { positive, high, behind, blocked, eligible }
  }
  return { pairs, collision: grid.length - pairs.length, grid: count(grid), surface: count(surface) }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  for (const id of ids.split(',')) {
    const file = join(import.meta.dirname, 'lab', source, 'webgpu-' + id + '-V-controls.json.gz')
    const data = readFileSync(file),
      raw = JSON.parse(gunzipSync(data))
    const v = fixture.views.find((v) => v.id === id)
    const index = Number(packetIndex)
    const hits = raw.data.packets[index]
    assert(hits.length && hits.length <= 1024)
    const frame = obs.playback(obs.view(id))('cold')
    assert.equal(frame.viewKey, raw.data.frame.viewKey)
    const rig = lighting.projector()
    try {
      const {
        scene: { camera, world },
      } = rig.project(frame, surveyLighting().virtual, rasterBindings(frame))
      const cloud = centreRows(frame, camera, film(v, 1306))
      const options = { ...config, scope: world.id }
      const geometry = receiverGeometry(world)
      const report = {
        id,
        source,
        packet: index,
        raw: hash(data),
        hits: hits.length,
        area: hits.reduce((s, h) => s + h.area, 0),
        viewKey: frame.viewKey,
        methods: {},
        qualification:
          'R centre geometry only, before normal and directional checks. No convergence or energy verdict.',
      }
      for (const priority of ['ordered', 'sum', 'uncovered']) {
        const run = (placement) => receive(world, hits, { ...options, priority, placement })
        const surface = run('surface')
        const grid = run('grid')
        assert.equal(unique(surface).length, surface.length)
        assert(surface.length <= 16 && surface.length === grid.length)
        report.methods[priority] = {
          ...estimate(surface, cloud),
          placement: comparison(grid, surface, hits, geometry),
        }
      }
      const samples = raw.data.result.cells.map((r) => r.cell)
      report.livePositions = estimate(samples, cloud)
      console.log(
        id,
        report.area,
        Object.values(report.methods).map((q) => [q.count, q.high, Math.round(q.weight)]),
        report.livePositions.high,
        raw.data.last.high,
      )
      writeFileSync(join(root, id + '-' + index + '.json'), JSON.stringify(report, null, 2) + '\n')
    } finally {
      rig.dispose()
    }
  }
