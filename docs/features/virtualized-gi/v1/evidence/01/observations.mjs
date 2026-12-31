// node --import tsx docs/features/virtualized-gi/v1/evidence/01/observations.mjs [artifacts/hybrid-lighting/04]
// CPU only. The optional archive argument also checks the native layers and retained motion channels.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as lighting from '@everlight/rendering/lighting'
import * as offline from '@everlight/rendering/offline'
import * as film from '@everlight/rendering/offline/node'
import * as tracing from '@everlight/rendering/tracing'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as survey from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import * as metrics from '../../../../../../packages/rendering/src/lighting/metrics.ts'

const archive = process.argv[2]
const json = (file) => JSON.parse(readFileSync(file))
const load = (file) =>
  json(new URL('../../../../rendering/precomputed-lighting/' + file, import.meta.url))
const pins = load('fixtures/02/observations.json')
const stills = load('evidence/04/b0/films.json')
const motion = load('evidence/04/b0/moving-films.json')
const { seeds, segments } = observations
const indices = [0, 1, 2, 119, 359, 719]
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
assert.deepEqual(seeds, [1306, 1879])
assert.deepEqual(segments, ['cold', 'revisit', 'edit', 'undo'])
assert.deepEqual(
  observations.views.map((v) => v.id),
  pins.views.map((v) => v.id),
)
const report = {
  archive: archive ? 'still-publications-and-motion-packed-mask' : 'receipts-only',
  still: { phases: ['cold'], paths: 0 },
  motion: { phases: ['cold', 'edit'], indices, paths: 0 },
  sequence: ['A.cold', 'B.cold', 'B.revisit', 'B.edit', 'B.undo', 'A.undo'],
  views: [],
}

function checkReference(v, play) {
  const still = stills.find((r) => r.id === v.id)
  const moving = motion.views.find((r) => r.id === v.id)
  const pixels = v.size[0] * v.size[1]
  const paths = pixels * 256
  const countHash = sha(new Uint32Array(pixels).fill(256))
  for (const s of segments) {
    const pair = observations.reference(v, s)
    assert.deepEqual(
      pair.map((p) => p.seed),
      seeds,
    )
    for (const ref of pair) {
      const policy = tracing.readPolicy(ref.document)
      assert.deepEqual([policy.spp, policy.seed, ref.spp, ref.frame], [256, ref.seed, 256, play(s)])
    }
  }
  assert.deepEqual(still.frame, play('cold'))
  assert.notDeepEqual(still.frame, play('edit'))
  assert.deepEqual(
    still.inputs,
    seeds.map((seed) => ({ seed, spp: 256, paths })),
  )
  metrics.verifySamples(still.records, seeds)
  assert.notEqual(still.records[0].key, still.records[1].key)
  for (const r of still.records) {
    assert.equal(r.paths, paths)
    assert.equal(r.newPaths + r.reusedPaths, paths)
    if (archive) {
      const folder = join(archive, 'reference', v.id, 'cold', 'still')
      assert.equal(sha(readFileSync(join(folder, 'pair.json'))), still.sha256)
      const m = film.verifyFilm(join(folder, String(r.seed)))
      assert.deepEqual([m.width, m.height, m.key, m.publication], [...v.size, r.key, r.publication])
      assert.equal(m.files.find((f) => f.name === 'counts').digest, countHash)
    }
    report.still.paths += paths
  }
  assert.equal(moving.spp, 256)
  assert.deepEqual(moving.seeds, seeds)
  assert.equal(moving.observations.length, 2 * indices.length * seeds.length)
  for (const i of indices) {
    const original = play('cold', i)
    assert.deepEqual(original, play('revisit', i))
    assert.deepEqual(original, play('undo', i))
    assert.notDeepEqual(original, play('edit', i))
    for (const phase of report.motion.phases) {
      const frame = play(phase, i)
      const rows = moving.observations.filter((r) => r.phase === phase && r.index === i)
      assert.deepEqual(
        rows.map((r) => r.seed),
        seeds,
      )
      assert.notEqual(rows[0].key, rows[1].key)
      const records = []
      for (const r of rows) {
        assert.deepEqual([r.frame, r.paths, r.sha256.counts], [frame, paths, countHash])
        if (archive) {
          const path = join(archive, 'motion-' + moving.solver, v.id, phase, String(i), String(r.seed))
          const raw = readFileSync(path + '.json')
          assert.equal(sha(raw), r.record)
          const { errors, measurement: m } = JSON.parse(raw)
          assert.deepEqual(errors, [])
          assert.deepEqual(
            [m.key, m.frame, m.spp, m.newPaths + m.reusedPaths],
            [r.key, frame, 256, paths],
          )
          for (const [ext, stride, digest] of [
            ['.f32', 8, r.sha256.packed],
            ['.u8', 1, r.sha256.mask],
          ]) {
            const data = readFileSync(path + ext)
            assert.equal(data.length, pixels * stride)
            assert.equal(sha(data), digest)
          }
          records.push(m)
        }
        report.motion.paths += paths
      }
      if (archive) metrics.verifySamples(records, seeds)
    }
  }
  return { pathsPerSeed: paths, motionSolver: moving.solver, countHash }
}

async function checkProjection(v) {
  const pin = pins.views.find((r) => r.id === v.id)
  const play = observations.playback(v)
  const policies = survey.surveyLighting()
  const session = lighting.projector()
  try {
    const frame = play('cold')
    const a01 = await offline.output(frame, offline.realtime())
    const project = (name, policy) => {
      const f = play(name),
        side = Number(name === 'edit')
      assert.deepEqual(
        [f.size, f.sourceKey, f.viewKey, f.time],
        [pin.size, pin.source[side], pin.stillView[side], 7.68],
      )
      return session.project(f, policy, scan.rasterBindings(f))
    }
    const projections = report.sequence.map((tag) => {
      const [path, phase] = tag.split('.')
      return project(phase, path === 'A' ? policies.direct : policies.hybrid)
    })
    const [a, b, revisit, edit, undo, back] = projections
    const features = (p) => p.scene.document.features
    const has = (p, id) => features(p).some((f) => f.id === id)
    assert.deepEqual([a01.sourceKey, a01.viewKey, a01.time], [a.sourceKey, a.viewKey, a.time])
    assert(has(a01, 'atmosphere') && !has(a01, 'shadow.cascaded'))
    assert(has(a, 'shadow.cascaded') && !has(a, 'lighting.volume') && has(b, 'lighting.volume'))
    for (const f of policies.direct.features)
      assert.deepEqual(
        features(a).find((r) => r.id === f.id),
        features(b).find((r) => r.id === f.id),
      )
    assert.equal(a.scene.world, b.scene.world)
    assert.equal(b.scene.world, revisit.scene.world)
    assert.equal(undo.scene.world, back.scene.world)
    for (const p of projections) {
      assert.equal(p.stats.rebuilds, 1)
      assert.equal(p.scene.world.meshes, a.scene.world.meshes)
      assert.deepEqual(p.scene.camera, a01.scene.camera)
      assert.deepEqual(p.scene.size, pin.size)
      assert.deepEqual(p.scene.document.materials, a.scene.document.materials)
    }
    assert.equal(b.scene.document, edit.scene.document)
    assert.equal(b.scene.document, undo.scene.document)
    assert(edit.stats.revision > b.stats.revision && undo.stats.revision > edit.stats.revision)
    const w = b.scene.world,
      next = edit.scene.world
    assert.deepEqual(undo.scene.world.lights, w.lights)
    assert.deepEqual(undo.scene.world.environment, w.environment)
    const changed = w.lights.filter(
      (light, i) => JSON.stringify(light) !== JSON.stringify(next.lights[i]),
    )
    if (v.field === 'sunSide') {
      assert.deepEqual(
        changed.map((p) => p.id),
        ['sun'],
      )
      assert.equal(w.lights[0].direction[0], -next.lights[0].direction[0])
    } else {
      const prefix = v.field === 'gain' ? 'scan.' : 'seam.'
      assert.equal(changed.length, 8)
      assert(changed.every((p) => p.id.startsWith(prefix) && p.candela > 0))
      assert(next.lights.filter((p) => p.id.startsWith(prefix)).every((p) => p.candela === 0))
      assert.equal(next.environment['survey.' + v.field], 0)
    }
    return {
      id: v.id,
      size: v.size,
      field: v.field,
      sourceChanged: a.sourceKey !== edit.sourceKey,
      viewChanged: a.viewKey !== edit.viewKey,
      lightsA01: a01.scene.world.lights.length,
      lightsAB: w.lights.length,
      editedLights: changed.map((p) => p.id),
      revisions: projections.map((p) => p.stats.revision),
      programCounts: projections.map((p) => p.stats.programs),
      cutBuilds: back.stats.rebuilds,
    }
  } finally {
    session.dispose()
  }
}

for (const v of observations.views) {
  console.error('checking', v.id)
  const fixture = checkReference(v, observations.playback(v))
  report.views.push({ ...(await checkProjection(v)), ...fixture })
}
assert.equal(report.motion.paths, motion.paths)
console.log(JSON.stringify(report, null, 2))
