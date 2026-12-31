// Verify identical demand before comparing capture positions and a frozen-bank reconstruction.
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { hash, fixture } from '../03/collect.mjs'
import { comparison } from './study.mjs'
import { receiverGeometry } from '../../../../../../packages/rendering/src/lighting/receivers-geometry.ts'
import { subtract } from '../../../../../../packages/rendering/src/scene/math.ts'
import * as lighting from '@everlight/rendering/lighting'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [label = 'V0pairs', apis = 'webgpu,webgl2', views = 'tower-fhd,basin-fhd'] = process.argv.slice(2)
const out = join(import.meta.dirname, 'reports')
mkdirSync(out, { recursive: true })
const eq = (x) => JSON.stringify(x)
function bank(d) {
  const map = new Map(d.result.cells.map(({ cell: c }) => [eq([c.patch, c.level, c.iu, c.iv]), c]))
  const result = d.fixed.keys.map((k) => map.get(eq(k)))
  assert(result.length > 0 && result.length <= 16 && result.every(Boolean))
  assert.deepEqual(
    result.map((c) => c.position),
    d.fixed.position,
  )
  return result
}
for (const api of apis.split(','))
  for (const id of views.split(',')) {
    const x = {
      label,
      api,
      id,
      methods: {},
      errors: [],
      eligibility: 'Frozen native tile packet. Fees 10 x 0.25 ms. No completion-time inference.',
    }
    const p = {}
    let original
    for (const name of ['Ordered', 'Sum', 'Grid', 'Surface']) {
      const f = join(
        import.meta.dirname,
        'lab',
        label,
        [api, id, 'V', 'pair' + name].join('-') + '.json.gz',
      )
      if (!existsSync(f)) continue
      const buf = readFileSync(f)
      const { data: d, errors, reference, bundle } = JSON.parse(gunzipSync(buf))
      if (errors.length) {
        x.errors.push({ name, errors })
        continue
      }
      assert(d.batches.length === 1 && d.packets.length === 1)
      const digest = hash(eq(d.packets[0]))
      const v = fixture.views.find((a) => a.id === id)
      assert.equal(d.frame.viewKey, v.stillView[0])
      original ??= { bundle, reference, digest, ...d.frame }
      assert.deepEqual({ bundle, reference, digest, ...d.frame }, original)
      const cells = bank(d)
      const c = d.curve.at(-1)
      assert.equal(c.visible, reference.visible)
      assert.equal(c.table, cells.length)
      const batch = d.batches[0]
      x.methods[name] = {
        sha256: hash(buf),
        solver: name === 'Surface' ? 'uncovered.surface' : 'grid.' + name.toLowerCase(),
        logical: d.fixed.logical,
        eligible: d.fixed.eligible,
        ties: d.fixed.collision,
        representatives: d.fixed.physical,
        rows: c.table,
        slotsFree: 16 - c.table,
        selected: batch.selected,
        area: batch.area,
        expectedMs: 2.5 * c.table,
        priceBasis: 'equal initial GPU budget',
        rankMs: batch.rankMs,
        issueToReceiptMs: c.done - d.rows[batch.at].from,
        admitted: d.rows.reduce((s, r) => s + (r.admitted ?? 0), 0),
        high: c.covered,
        positive: c.positive,
        visible: c.visible,
        lost: c.lost,
        indirectOn: d.split.activeSum,
        indirectOff: d.split.baselineSum,
      }
      assert.equal(x.methods[name].admitted, cells.length * 10)
      p[name] = d
    }
    if (!original && !x.errors.length) continue
    x.input = original
    if (p.Grid && p.Surface) {
      assert.deepEqual(p.Grid.fixed.keys, p.Surface.fixed.keys, 'P2 request changed')
      const a = bank(p.Grid),
        b = bank(p.Surface)
      const frame = obs.playback(obs.view(id))('cold')
      const rig = lighting.projector()
      try {
        const {
          scene: { world },
        } = rig.project(frame, surveyLighting().virtual, rasterBindings(frame))
        x.geometricControl = comparison(a, b, p.Grid.packets[0], receiverGeometry(world))
        assert.equal(x.geometricControl.collision, 0)
      } finally {
        rig.dispose()
      }
      x.shiftsM = b.map((c, i) => Math.hypot(...subtract(c.position, a[i].position)))
      x.sameBank = p.Surface.comparison
      x.sameBank.surface.mismatches = p.Surface.curve.at(-1).mismatch
      assert.equal(x.sameBank.surface.high, p.Surface.last.high)
      assert.equal(x.sameBank.pixels, p.Surface.last.valid)
      x.highlight = [x.methods.Grid.high, x.sameBank.grid.high, x.sameBank.surface.high]
    }
    console.log(
      api,
      id,
      x.highlight,
      Object.values(x.methods).map((q) => [q.rows, q.high]),
      x.errors.map((r) => r.name),
    )
    writeFileSync(join(out, label + '-' + api + '-' + id + '.json'), JSON.stringify(x, null, 2) + '\n')
  }
