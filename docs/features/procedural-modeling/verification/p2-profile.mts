// Run in an isolated Node 24 process. V8 counts calls inside the existing renderer and
// model evaluator. No GPU, timing estimate or changes to the evaluator are needed.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Session } from 'node:inspector/promises'
import { corridor } from '../../../../examples/procedural-modeling/corridor.ts'
import { cpuSamples } from '../../../../examples/procedural-modeling/p2-probes.ts'
import { openP2Reader } from '../../../../examples/procedural-modeling/p2-reader.ts'
import { p2Scene } from '../../../../examples/procedural-modeling/p2-scene.ts'
import { pickModelFace } from '../../../../packages/engine/src/modeling/index.ts'
import { createRecordingDevice } from '../../../../packages/rendering/src/backend.ts'
import { serializeDocument } from '../../../../packages/rendering/src/index.ts'

const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const session = new Session()
const names = ['basePart', 'placePart', 'boxSolid', 'materializeModel']
async function profile(label: string, run: () => Promise<object>) {
  await session.post('Profiler.takePreciseCoverage')
  const output = await run()
  const { result } = await session.post('Profiler.takePreciseCoverage')
  const functions = result
    .filter((s) => s.url.includes('/packages/engine/src/modeling/'))
    .flatMap((s) => s.functions)
  const calls = Object.fromEntries(
    names.map((name) => {
      const hits = functions.filter((f) => f.functionName === name)
      assert.equal(hits.length, 1, 'Missing or ambiguous counter: ' + name)
      return [name, hits[0].ranges[0].count]
    }),
  )
  assert.equal(calls.materializeModel, 4)
  console.log(JSON.stringify({ label, calls, output }))
}

async function cpu(budget: 'low' | 'high') {
  const frames = []
  for (const seed of [42, 43])
    for (const pose of [0, 1] as const) {
      const c = corridor({ seed, pose, budget })
      const { world, document, camera } = p2Scene(c.artifact, {
        subject: 'corridor',
        seed,
        pose,
        sites: c.sites,
      })
      const samples = cpuSamples(c.artifact, seed, pose)
      const picks = samples.map((row) => pickModelFace(c.artifact, row))
      assert.ok(picks.every((p) => p.ok))
      frames.push({
        seed,
        pose,
        draws: c.artifact.instances.length,
        source: digest(c.source),
        geometry: digest([c.parts, c.artifact, c.collision]),
        shading: digest([world, serializeDocument(document), camera]),
        selection: digest([c.sites, picks]),
        samples: digest(samples),
      })
    }
  return { frames }
}

async function record(compute: boolean) {
  const runs = []
  for (const seed of [42, 43] as const) {
    const device = createRecordingDevice({ compute })
    try {
      const reader = await openP2Reader(device, seed)
      try {
        const frames = [await reader.draw(0), await reader.draw(1)]
        // This device never runs a shader. Missing depth must remain a failure.
        assert.ok(
          frames.every((f) => f.rows.length === 32 && f.rows.every((r) => r.issues.includes('depth'))),
        )
        runs.push({
          seed,
          inputs: digest(reader.inputs),
          readback: digest(frames),
          commands: digest(device.commands),
          writes: device.commands.reduce(
            (total, c) => total + (c.kind === 'writeTexture' || c.kind === 'writeBuffer' ? c.bytes : 0),
            0,
          ),
        })
      } finally {
        reader.dispose()
        assert.equal(device.live.length, 0)
      }
    } finally {
      device.dispose()
    }
  }
  return { runs }
}

session.connect()
try {
  await session.post('Profiler.enable')
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false })
  for (const budget of ['high', 'low'] as const) await profile('cpu-' + budget, () => cpu(budget))
  await profile('record-glsl', () => record(false))
  await profile('record-wgsl', () => record(true))
  await session.post('Profiler.stopPreciseCoverage')
} finally {
  session.disconnect()
}
