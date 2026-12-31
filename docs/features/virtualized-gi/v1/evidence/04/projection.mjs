// Source, cut and shader-independent geometry audit. No GPU or playback warm-up.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { cuts } from '../../../../../../packages/rendering/src/offline/geometry/displace.ts'
import * as lighting from '@everlight/rendering/lighting'
import { surveyLighting } from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import { rasterBindings } from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as obs from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
const [label, ids = 'tower-fhd,basin-fhd'] = process.argv.slice(2)
const out = join(import.meta.dirname, 'projection', label)
mkdirSync(out, { recursive: true })
for (const id of ids.split(',')) {
  const policy = surveyLighting(),
    p = lighting.projector()
  const start = performance.now()
  const frame = obs.playback(obs.view(id))('cold', 0)
  const ready = performance.now()
  const result = p.project(frame, policy.direct, rasterBindings(frame))
  const done = performance.now()
  const second = p.project(frame, policy.virtual, rasterBindings(frame))
  const end = performance.now()
  assert.equal(result.scene.world.meshes, second.scene.world.meshes)
  const meshes = []
  for (const m of result.scene.world.meshes) {
    const cut = cuts.get(m)
    const digest = createHash('sha256')
    for (const a of [
      m.positions,
      m.normals,
      m.uvs,
      m.colors,
      m.indices,
      cut?.parents,
      cut?.positions,
      cut?.normals,
    ]) {
      if (a)
        digest.update(
          ArrayBuffer.isView(a)
            ? new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
            : JSON.stringify(a),
        )
    }
    meshes.push({
      id: m.id,
      vertices: m.positions.length / 3,
      faces: m.indices.length / 3,
      borders: cut?.borders.length,
      nativeVertices: cut?.source.positions.length / 3 || undefined,
      digest: digest.digest('hex'),
    })
  }
  const data = {
    id,
    source: frame.sourceKey,
    camera: frame.viewKey,
    size: frame.size,
    buildMs: ready - start,
    cutMs: done - ready,
    policyMs: end - done,
    meshes,
  }
  console.log(
    id,
    data.cutMs,
    meshes
      .filter((m) => m.borders !== undefined)
      .map(({ id, vertices, borders }) => [id, vertices, borders]),
  )
  writeFileSync(join(out, id + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  p.dispose()
}
