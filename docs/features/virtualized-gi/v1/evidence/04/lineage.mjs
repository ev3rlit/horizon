// Quantify original face correspondence independently of the production chart identifier.
// Never submit a computed address or a reference pixel to the renderer.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  cuts,
  factors,
  times,
  vertex,
} from '../../../../../../packages/rendering/src/offline/geometry/displace.ts'
import {
  normalize,
  cross,
  add,
  normalizeQuaternion,
  rotate,
  dot,
  subtract,
} from '../../../../../../packages/rendering/src/scene/math.ts'
import { receiverGeometry } from '../../../../../../packages/rendering/src/lighting/receivers-geometry.ts'
import { observeReceivers } from '../../../../../../packages/rendering/src/lighting/receivers-source.ts'
import * as lighting from '@everlight/rendering/lighting'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { hash } from '../03/collect.mjs'
import { config } from './study.mjs'

const [label, source = 'V0diag'] = process.argv.slice(2)
const out = join(import.meta.dirname, 'study', label)
mkdirSync(out, { recursive: true })
for (const id of ['tower-fhd', 'basin-fhd']) {
  const rig = lighting.projector()
  try {
    const native = readFileSync(
      join(import.meta.dirname, 'lab', source, 'webgpu-' + id + '-V-controls.json.gz'),
    )
    const { data, errors } = JSON.parse(gunzipSync(native))
    assert.deepEqual(errors, [])
    const frame = obs.playback(obs.view(id))('cold')
    assert.equal(frame.viewKey, data.frame.viewKey)
    const {
      scene: { world },
    } = rig.project(frame, surveyLighting().virtual, rasterBindings(frame))
    const { models } = receiverGeometry(world)
    const all = new Map()
    for (const packet of data.packets) {
      const group = observeReceivers(world, packet, {
        ...config,
        scope: world.id,
        priority: 'uncovered',
        placement: 'surface',
      })
      for (const r of group) {
        const m = models[r.hit.instance],
          c = cuts.get(m.mesh),
          name = m.instance.id
        if (!all.has(name))
          all.set(name, {
            name,
            mesh: m.mesh.id,
            original: c?.source.id ?? null,
            hits: 0,
            area: 0,
            addresses: new Set(),
            parents: new Set(),
            possible: 0,
            strict: 0,
            within5mm: 0,
            within5deg: 0,
            peakDistanceM: 0,
            peakDeviationDeg: 0,
          })
        const a = all.get(name)
        a.area += r.hit.area
        a.hits++
        a.addresses.add(r.patch)
        if (!c) continue
        const t = c.source.indices,
          f = c.parents[r.face] * 3
        const point = (i) =>
          add(
            m.instance.position,
            rotate(
              normalizeQuaternion(m.instance.rotation ?? [0, 0, 0, 1]),
              times(factors(m.instance), vertex(c.source.positions, i)),
            ),
          )
        const base = point(t[f]),
          n = normalize(cross(subtract(point(t[f + 1]), base), subtract(point(t[f + 2]), base)))
        const drift = Math.max(
          ...[0, 1, 2].map((x) =>
            Math.abs(dot(n, subtract(m.point(m.mesh.indices[r.face * 3 + x]), base))),
          ),
        )
        const angle = (Math.acos(Math.min(1, Math.abs(dot(n, m.normal(r.face))))) * 180) / Math.PI
        a.peakDistanceM = Math.max(a.peakDistanceM, drift)
        a.peakDeviationDeg = Math.max(a.peakDeviationDeg, angle)
        if (drift <= 0.005 && angle <= 5) {
          a.parents.add(f / 3)
          a.possible += r.hit.area
          if (drift <= 0.0025 && angle <= 2.5) a.strict += r.hit.area
        }
        if (drift <= 0.005) a.within5mm += r.hit.area
        if (angle <= 5) a.within5deg += r.hit.area
      }
    }
    const items = [...all.values()]
      .map((v) => ({ ...v, parents: v.parents.size, addresses: v.addresses.size }))
      .sort((a, b) => b.area - a.area)
    const result = {
      id,
      source,
      viewKey: frame.viewKey,
      digest: hash(native),
      packets: data.packets.length,
      instances: items.length,
      total: items.reduce((x, y) => x + y.area, 0),
      bySource: items.filter((x) => x.original),
      largest: items.slice(0, 10),
    }
    writeFileSync(join(out, id + '-lineage.json'), JSON.stringify(result, null, 2) + '\n', {
      flag: 'wx',
    })
    console.log(
      id,
      result.total,
      result.bySource.map((x) => [x.area, x.addresses, x.parents, x.possible]),
    )
  } finally {
    rig.dispose()
  }
}
