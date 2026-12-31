// Every row is the shipping receive() with a single native packet and the same fixed price.
// No costs or results enter the runtime. These pixel counts are geometric ceilings, not GPU contributions.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { receive } from '../../../../../../packages/rendering/src/lighting/receivers.ts'
import * as lighting from '@everlight/rendering/lighting'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import { fixture, hash } from '../03/collect.mjs'
import { film } from './film.mjs'
import { config, centreRows, estimate } from './study.mjs'
const [label, source = 'V0diag'] = process.argv.slice(2)
for (const id of ['tower-fhd', 'basin-fhd']) {
  const input = readFileSync(
    join(import.meta.dirname, 'lab', source, 'webgpu-' + id + '-V-controls.json.gz'),
  )
  const raw = JSON.parse(gunzipSync(input))
  const v = fixture.views.find((s) => s.id === id)
  const frame = obs.playback(obs.view(id))('cold')
  assert.equal(frame.viewKey, raw.data.frame.viewKey)
  assert.equal(raw.data.packets.length, 32)
  const rig = lighting.projector()
  try {
    const {
      scene: { camera, world },
    } = rig.project(frame, surveyLighting().virtual, rasterBindings(frame))
    const cloud = centreRows(frame, camera, film(v, 1306))
    const output = raw.data.packets.map((hits, index) => {
      const t = performance.now()
      const chosen = receive(world, hits, {
        ...config,
        priority: 'uncovered',
        placement: 'surface',
        scope: world.id,
      })
      const ms = performance.now() - t
      const x = estimate(chosen, cloud)
      const footprint = estimate(chosen.slice(0, 1), cloud)
      return {
        index,
        hits: hits.length,
        observed: hits.reduce((s, h) => s + h.area, 0),
        ms,
        level: chosen.map((c) => c.level),
        winner: footprint.high,
        n: chosen.length,
        high: x.high,
        weight: x.weight,
        positive: x.positive,
        visible: cloud.visible,
        signature: hash(JSON.stringify(x.addresses)),
      }
    })
    console.log(id, output.map((r) => r.high).join(','), output.map((r) => r.winner).join(','))
    writeFileSync(
      join(import.meta.dirname, 'study', label, id + '-sweep.json'),
      JSON.stringify({ source, digest: hash(input), viewKey: frame.viewKey, output }, null, 2) + '\n',
      { flag: 'wx' },
    )
  } finally {
    rig.dispose()
  }
}
