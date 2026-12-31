import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import * as device from '@everlight/rendering/device'
import * as host from '@everlight/rendering/host'
import * as integration from '@everlight/rendering/integration'
import * as features from '@everlight/rendering/features'
import * as lighting from '../../../../../../../packages/rendering/tests/gpu/lighting.world.ts'
import * as room from '../../../../../../../packages/rendering/tests/gpu/lighting-room.world.ts'
const white = {
  id: 'white',
  program: 'standard',
  roughness: 1,
  metallic: 0,
  baseColor: [0.5, 0.5, 0.5, 1],
}
const world = { ...room.roomWorld([white], room.walls(Array(5).fill('white'))), lights: [lighting.sun] }
const camera = { position: [0, 1.5, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1, iso: 100 }

const probes = (irradiance, bounces) => features.reflectionProbes({ faces: 1, bounces, irradiance })

function uniforms(command) {
  const bindings = command.batches?.[0]?.bindings ?? command.bindings
  return Object.assign({}, ...bindings.map((b) => b.values ?? {}))
}

// The counters are recorded calls for a group of two views. They do not measure GPU time.
async function record(compute, irradiance, bounces, cycleBudget) {
  const base = lighting.lit('baseline', lighting.testSky, probes(true, bounces))
  const control = render.define('control', base, render.override(probes(false, bounces)))
  const document = irradiance ? base : control
  const recorder = device.createRecordingDevice({ compute })
  const renderer = host.createRenderer({
    device: recorder,
    modules: [host.sceneHost(), features.probeHost()],
  })
  const group = integration.createDisplayGroup()
  const size = [1920, 1080]
  const rows = []
  try {
    const view = (id) => renderer.view({ id, document, camera, world, size, cycleBudget })
    const views = [await view('left'), await view('right')]
    const plan = views[0].plan
    const fills = plan.modules.map((m) => m.fills)
    assert.equal(fills.includes('probe.irradiance'), irradiance)
    assert.ok(fills.includes('environment.probes'))
    const altered = { ...world, revision: 2, lights: [{ ...lighting.sun, illuminance: 12345 }] }
    for (let seq = 0; seq <= 14; seq++) {
      // Change the sun half way through a six-face capture. The world is shared by id.
      if (seq === 3) await views[0].update({ world: altered })
      if (seq === 13) await views[0].update({ camera: { ...camera, iso: 200 } })
      if (seq === 14)
        await views[0].update({
          world: { ...altered, revision: 3, surfaces: [{ ...white, roughness: 0.5 }] },
        })
      group.render({ seq, time: seq / 60, delta: 1 / 60, views })
      const reports = views.map((v) => v.inspect())
      for (const v of views) assert.equal(v.plan, plan)
      for (const report of reports) {
        assert.deepEqual(report.renderSize, size)
        assert.deepEqual(report.outputSize, size)
      }
      const { commands } = recorder
      const work = commands.filter((c) => c.kind === 'raster' || c.kind === 'compute')
      const find = (prefix) => work.filter((w) => w.label.startsWith(prefix))
      const captures = find('probes.face')
      const sky = reports.map(
        (r) => r.execution.cycles.find((c) => c.id === 'lighting.environment').reason,
      )
      const ready = find('lighting.ambient').map((c) => uniforms(c).probes_centers[3])
      const face = captures.map((c) => Number(c.label.at(-1)))
      const sun = captures.map((c) => uniforms(c).sun_illuminance[0])
      const writes = commands.filter((c) => c.kind === 'writeBuffer' && c.buffer.startsWith('scene.'))
      const bytes = writes.reduce((sum, c) => sum + c.bytes, 0)
      const made = commands.filter((c) => c.kind === 'createPipeline').length
      if (seq === 0) {
        for (const name of ['probes.maps', 'probes.harmonics'])
          assert.equal(
            commands.filter((c) => c.kind === 'createTexture' && c.texture.startsWith(name + '#'))
              .length,
            2,
          )
        assert.equal(writes.filter((c) => c.buffer.startsWith('scene.vertices#')).length, 1)
      } else assert.equal(made, 0)
      rows.push([
        seq,
        sky[0],
        find('lighting.sky').length,
        face[0] ?? null,
        face.length,
        sun[0] ?? null,
        find('probes.harmonics').length,
        ready[0],
        find('probes.').length,
        work.length,
        made,
        bytes,
      ])
      assert.equal(sky[0], sky[1])
      assert.deepEqual(ready, seq < 6 ? [0, 0] : [1, 1])
      const active = seq < bounces * 6 || seq === 14
      const side = seq === 14 ? 0 : seq % 6
      assert.deepEqual(face, active ? [side, side] : [])
      const lux = seq < 3 ? 90000 : 12345
      assert.deepEqual(sun, active ? [lux, lux] : [])
      recorder.clear()
    }
    return { compute, irradiance, bounces, cycleBudget: cycleBudget ?? 'default', rows }
  } finally {
    renderer.dispose()
    assert.deepEqual(recorder.live, [])
    recorder.dispose()
  }
}

const columns = [
  'seq',
  'skyCycle',
  'skyCommands',
  'face',
  'faceCommands',
  'sunR',
  'probeSHCommands',
  'ready',
  'allProbeCommands',
  'allRasterAndCompute',
  'newPipelines',
  'sceneBufferWriteBytes',
]
console.log(JSON.stringify({ columns }))
for (const compute of [true, false]) {
  const main = await record(compute, true, 1, 0)
  const control = await record(compute, false, 1, 0)
  assert.deepEqual(main.rows, control.rows)
  for (const test of [main, control, await record(compute, true, 2, undefined)])
    console.log(JSON.stringify(test))
}
