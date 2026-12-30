import { recompose } from './recompose.mjs'
// Paired edits. All instrument readings use original linear layers, before exposure or bloom.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { render } from '@everlight/rendering'
import { axisRotation } from '@everlight/rendering/host'
import { surface } from '@everlight/rendering/material'
import { physicalMaterial, freezeFrame, captureFrame } from '@everlight/rendering/offline'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { seeds, spp, read, digest, mean, zones, paired } from './metrics.mjs'
const [dir, ...steps] = process.argv.slice(2)
mkdirSync(dir, { recursive: true })
const shapes = zones('detail')
const y = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const engine = nativeExecutor({ workers: 8 })
const results = {}
const source = { x: 0, z: 8, y: 5, fov: 0.000125 }
function testFrame(lit, covered) {
  const { scene, options } = captureFrame(scanFrame(1, { seam: lit ? 6500 : 0 }))
  const w = scene.world,
    lamp = w.instances.find((i) => i.surface === 'seam')
  if (covered) {
    // A non-emitting shutter on each side of the original thin luminous strip.
    // It uses the backing finish of the strip and casts real shadow rays.
    const piece = physicalMaterial(
      'shutter',
      surface.of({
        color: [0.24, 0.21, 0.18],
        metallic: 1,
        roughness: 0.34,
      }),
      { doubleSided: true },
    )
    scene.document = render.define('covered', scene.document, piece)
    w.surfaces.push({ id: piece.id, program: piece.id })
    for (const d of [-0.0005, 0.0005])
      w.instances.push({ ...lamp, id: d < 0 ? 'rear' : 'front', surface: piece.id, position: [0, 0, d] })
  }
  const camera = {
    ...scene.camera,
    position: [source.x, source.y, source.z],
    rotation: axisRotation([1, 0, 0], -Math.PI / 2),
    near: 0.001,
    fov: source.fov,
  }
  return freezeFrame({ ...scene, camera }, { ...options, size: [16, 16] })
}

async function measure(label, make, areas) {
  const target = join(dir, label + '.json')
  if (steps.length && !steps.includes(label)) {
    results[label] = JSON.parse(readFileSync(target))
    return
  }
  const frame = process.env.EVERLIGHT_REOPEN === '1' ? recompose(make()) : make()
  const rows = []
  let center
  for (const seed of seeds) {
    const plan = engine.prepare(frame, scanPolicy(256, seed))
    try {
      if (!center && areas.receiver) {
        const { depth, instance, normal } = await plan.center()
        assert(
          instance.every((i) => i === 0),
          'The detector must measure the actual dune.',
        )
        center = {
          maxWidthM: Math.max(...depth) * source.fov,
          instances: [...new Set(instance)],
          position: [source.x, source.y - mean(depth), source.z],
          normal: Array.from(normal.subarray(0, 3)),
        }
      }
      const pixels = Uint32Array.from(Object.values(areas).flat())
      const { paths, rays, values } = plan.read(pixels, 0, 256)
      assert.equal(paths, 256 * pixels.length)
      for (const count of spp) {
        let offset = 0
        const zones = {}
        for (const [id, indices] of Object.entries(areas)) {
          const a = new Float64Array(9)
          for (let i = 0; i < indices.length; i++, offset++)
            for (let k = 0; k < count; k++) {
              for (let c = 0; c < 9; c++) a[c] += values[(offset * 256 + k) * 9 + c]
            }
          const channels = Array.from(a, (x) => x / (indices.length * count))
          const [emission, direct, indirect] = [0, 3, 6].map((i) => y(...channels.slice(i, i + 3)))
          zones[id] = { channels, emission, direct, indirect, Y: emission + direct + indirect }
        }
        rows.push({
          seed,
          count,
          key: plan.key,
          zones,
          ...(count === 256 && { paths, rays, samples: digest(values) }),
        })
      }
    } finally {
      plan.release()
    }
  }
  const data = {
    frame,
    areas: Object.fromEntries(Object.entries(areas).map(([id, p]) => [id, p.length])),
    center,
    rows,
  }
  writeFileSync(target, JSON.stringify(data, null, 2) + '\n')
  results[label] = data
  console.log(label, center ?? '', rows[2].zones.receiver?.Y)
}

function contrast(a, b, zone, layer, relative = false) {
  const value = (name, seed) =>
    results[name].rows.find((r) => r.seed === seed && r.count === 256).zones[zone][layer]
  const differences = seeds.map((seed) => {
    const x = value(a, seed),
      y = value(b, seed)
    assert(Number.isFinite(x) && Number.isFinite(y))
    if (relative) assert(x > 0)
    return (x - y) / (relative ? x : 1)
  })
  return { ...paired(differences), differences }
}

try {
  const instrument = { receiver: Array.from({ length: 256 }, (_, i) => i) }
  for (const [label, lit, covered] of [
    ['open', true, false],
    ['off', false, false],
    ['shut', true, true],
    ['both', false, true],
  ])
    await measure(label, () => testFrame(lit, covered), instrument)
  const effects = {}
  for (const trial of ['off', 'shut']) {
    const direct = contrast('open', trial, 'receiver', 'direct', true)
    const indirect = contrast('open', trial, 'receiver', 'indirect')
    console.log(trial, direct.lower, direct.upper, indirect.lower, indirect.upper)
    effects[trial] = {
      direct,
      indirect,
      pass: indirect.lower > 0 && direct.lower >= -0.01 && direct.upper <= 0.01,
    }
  }
  const leakage = contrast('shut', 'both', 'receiver', 'indirect')
  const blocks = { left: shapes.left, right: shapes.right }
  for (const sun of [1, -1])
    await measure(
      sun === 1 ? 'east' : 'west',
      () => scanFrame(1, { detail: true, sunSide: sun }),
      blocks,
    )
  const left = contrast('east', 'west', 'left', 'Y'),
    right = contrast('east', 'west', 'right', 'Y')
  const sun = {
    left,
    right,
    pass: (left.lower > 0 && right.upper < 0) || (right.lower > 0 && left.upper < 0),
  }
  console.log('sun', left.lower, left.upper, right.lower, right.upper)
  const result = {
    source,
    effects,
    leakage,
    sun,
    pass: sun.pass && effects.off.pass && effects.shut.pass,
  }
  writeFileSync(join(dir, 'effects.json'), JSON.stringify(result, null, 2) + '\n')
  if (!result.pass) process.exitCode = 1
} finally {
  engine.close()
}
