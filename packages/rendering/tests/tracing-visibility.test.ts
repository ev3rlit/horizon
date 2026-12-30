import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import { physicalMaterial, freezeFrame } from '../src/offline'
import { surface } from '../src/features/material/surface'
import { field } from '../src/features/material/field'
import { render } from '../src/render'
import { dataOf, linkFrame } from '../src/offline/frame'
import { prepareGeometry } from '../src/offline/geometry'
import type { Vec3 } from '../src/offline/types'
import { kernel } from '../src/tracing/kernel'
import { primaryShader } from '../src/tracing/kernel/primary'
import { primaryDraws } from '../src/tracing/primary'
import { createPacker } from '../src/tracing/packing'
import { issue, mergeDraws, reservoirBytes, samplingIssue } from '../src/tracing/reservoir'

function planes(lens = false, partial = false) {
  const mask = physicalMaterial(
    'grid',
    surface.of({ color: [0.2, 0.35, 0.4], alpha: field.coordinate('x') }),
    { doubleSided: true },
  )
  const document = render.define('visible', mask)
  const indices: number[] = [],
    positions: number[] = [],
    normals: number[] = []
  for (let i = 0; i < 16; i++) {
    const x = 15 - i
    positions.push(x, 0, 0, x + 1, 0, 0, x, 1, 0)
    indices.push(i * 3, i * 3 + 1, i * 3 + 2)
    normals.push(0, 0, 1, 0, 0, 1, 0, 0, 1)
  }
  const frame = freezeFrame(
    {
      document,
      camera: { position: [0, 0, 4], rotation: [0, 0, 0, 1], fov: 0.95, near: 0.1, aperture: 2 },
      world: {
        id: 'target',
        revision: 0,
        lights: [],
        textures: [],
        environment: {},
        surfaces: [{ id: 'mat', program: 'grid', ...(!partial && { alphaCutoff: 0.5 }) }],
        meshes: [
          {
            id: 'tiles',
            positions: new Float32Array(positions),
            normals: new Float32Array(normals),
            indices: new Uint32Array(indices),
          },
        ],
        instances: Array.from({ length: 12 }, (_, i) => ({
          id: 'pane' + i,
          mesh: 'tiles',
          surface: 'mat',
          position: [11 - i, 0, 0] as const,
        })),
      },
    },
    {
      size: [1920, 1080],
      time: 0,
      frame: 0,
      ...(lens && { lens: { sensorHeightM: 0.024, focusM: 4 } }),
    },
  )
  return frame
}
function packed(lens = false, partial = false) {
  return createPacker().pack(planes(lens, partial))
}
test('hybrid draws preserve original face and instance order after both BVH permutations', () => {
  const p = packed()
  const { indices, draws } = primaryDraws(p)
  assert.equal(indices.length, 16 * 6)
  assert.equal(draws.length, 12)
  for (let i = 0; i < draws.length; i++) {
    const draw = draws[i]
    assert.equal(draw.count, 16 * 6)
    assert.equal(draw.first, 0)
    assert.equal(p.scene[draw.row * 4 + 12], i)
  }
  for (let i = 0; i < 16; i++) {
    const start = indices[i * 6]
    assert.equal(p.geometry[start + 3], i)
    assert.deepEqual(
      [...indices.slice(i * 6, i * 6 + 6)],
      [start, start + 1, start + 2, start + 2, start + 1, start + 3],
    )
  }
})
test('raster uses the actual camera sample and cutout. Reject lens, stochastic coverage and unsupported backends', () => {
  const p = packed(),
    options = { hybrid: true }
  const raster = primaryShader(p)
  assert.match(raster, /cameraRay\(pixel,fmix\(fmix\(address\)\),false\)/)
  assert.match(raster, /!passes\(h,footprint\(ray,h.geometric,hit.t,true\)\)/)
  assert.match(raster, /hit.t>=ray.lo && hit.t<ray.hi/)
  assert.match(kernel('webgpu', p, false, options), /primaryAt\(pixel,ray\)/)
  assert.throws(() => kernel('webgl2', p, false, options), EngineFault)
  assert.throws(() => kernel('webgpu', p, true, options), EngineFault)
  for (const invalid of [packed(true), packed(false, true)]) {
    assert.throws(() => primaryShader(invalid), EngineFault)
    assert.throws(() => kernel('webgpu', invalid, false, options), EngineFault)
    assert.doesNotThrow(() => kernel('webgpu', invalid))
  }
})
test('the eight visibility and DI/GI variants bind only their own state, with current-scene visibility and identity gates', () => {
  const p = packed()
  for (let mask = 0; mask < 8; mask++) {
    const options = { hybrid: !!(mask & 1), reuseDirect: !!(mask & 2), reuseIndirect: !!(mask & 4) }
    const s = kernel('webgpu', p, false, options)
    assert.equal(s.includes('@binding(4)'), options.hybrid)
    assert.equal(s.includes('@binding(5)'), !!(mask & 6))
    assert.equal(s.includes('@binding(6)'), !!(mask & 6))
    assert.equal(s.includes('@binding(8)'), !!(mask & 6))
    assert.doesNotMatch(s, /@binding\(7\)|atomicAdd|workgroupBarrier/)
    const measured = kernel('webgpu', p, false, { ...options, measureRays: true })
    assert.match(measured, /@binding\(7\)/)
    assert.match(measured, /workgroupBarrier\(\);/)
    assert.match(measured, /atomicAdd/)
    assert.ok(measured.includes(options.hybrid ? 'tally(3u);' : 'tally(0u);'))
    assert.match(measured, /tally\(1u\);/)
    assert.match(measured, /tally\(2u\);/)
    assert.equal(s.includes('combine(slot,4u'), options.reuseDirect)
    assert.equal(s.includes('combine(slot,8u'), options.reuseIndirect)
    assert.equal(
      s.includes('illuminate(h.position,g,n,m,ray.dir,width,priorSpread'),
      options.reuseDirect,
    )
    assert.equal(
      s.includes('path(pixel,old.address,primaryAddress,batch.z,true)'),
      options.reuseIndirect,
    )
    assert.equal(
      s.includes('areaPdf=prev*abs(dot(h.geometric,ray.dir))/sq(hit.t)'),
      options.reuseIndirect,
    )
    assert.equal(
      reservoirBytes(options),
      (options.reuseDirect ? 32 : 0) + (options.reuseIndirect ? 32 : 0),
    )
    if (mask & 6) {
      assert.match(s, /old.owner==receiver.owner/)
      assert.match(s, /previousCamera:PreviousCamera/)
      assert.match(s, /receiver.expected-old.depth/)
      assert.match(s, /receiver.offset/)
      assert.match(s, /samplePosition>=size/)
      assert.match(s, /normals>=0.95/)
      assert.match(s, /other.connection==\(old.population>>8u\)/)
      assert.match(s, /if\(batch.y!=1u \|\| batch.x!=0u\)/)
    }
    if ((mask & 6) === 6) assert.match(s, /ordinal\+u32\(size.x\*size.y\)/)
  }
})
const proposal = (estimate: number, address: number, q = 0.25) => ({ address, proposal: q, estimate })
test('weighted selection re-evaluates proposal area, normalized energy, and bounded population independently', () => {
  const old = mergeDraws(proposal(4, 3), undefined, undefined, 0)!.record
  let hits = 0
  for (let i = 0; i < 1000; i++) {
    const result = mergeDraws(proposal(2, 8), old, proposal(6, 3, 0.125), (i + 0.5) / 1000)!
    assert.equal(result.estimate, 4)
    assert.equal(result.probability, 0.75)
    assert.equal(result.record.sum, 8)
    if (result.record.address === 3) hits++
  }
  assert.equal(hits, 750)
  let history = old
  for (let i = 0; i < 40; i++) {
    const result = mergeDraws(proposal(4, 3), history, proposal(4, 3), 0.7)!
    assert.equal(result.estimate, 4)
    assert.equal(result.record.count, Math.min(i + 2, 8))
    history = result.record
  }
})
test('occluded and extinguished reproposals leave zero energy, invalid PDFs and addresses cannot enter the reservoir', () => {
  const previous = mergeDraws(proposal(10, 5), undefined, undefined, 0)!.record
  for (const invalid of [
    proposal(0, 5),
    proposal(10, 9),
    proposal(4, 5, 0),
    proposal(NaN, 5),
    proposal(1, 5, Infinity),
    undefined,
  ]) {
    const dark = mergeDraws(proposal(0, 7), previous, invalid, 0)!
    assert.equal(dark.estimate, 0)
    assert.equal(dark.record.sum, 0)
    assert.equal(dark.record.count, 1)
    assert.equal(mergeDraws(proposal(10, 6), dark.record, undefined, 0.5)!.estimate, 5)
  }
  assert.equal(mergeDraws(proposal(1, 7, 0), undefined, undefined, 0), undefined)
})

test('all 256 eight-draw binary light histories retain black samples in the average', () => {
  let total = 0
  for (let bits = 0; bits < 256; bits++) {
    let energy = 0,
      output: ReturnType<typeof mergeDraws>
    for (let k = 0; k < 8; k++) {
      const fresh = proposal((bits >> k) & 1, k + 1)
      energy += fresh.estimate
      const old = output?.record
      const replay = old?.sum ? proposal(1, old.address) : undefined
      output = mergeDraws(fresh, old, replay, 0.68)
      assert.equal(output?.estimate, energy / (k + 1))
    }
    total += output!.estimate
  }
  assert.equal(total / 256, 0.5)
})

// A separate 2D edge-equation oracle. This fixture has one coplanar layer,
// untranslated axes and a cut at world X=0.5; no transport or shader helpers
// are used to reconstruct the winning triangle from the raster draw list.
test('packed raster ownership matches f64 BVH hit IDs, barycentrics and depth across jittered cutout edges', () => {
  const frame = planes(),
    input = dataOf(frame),
    link = linkFrame(frame)
  const reference = prepareGeometry(input.scene.world, link.geometry)
  const p = createPacker().pack(frame)
  const { scene, geometry } = p
  const { draws, indices } = primaryDraws(p)
  const [w, h] = frame.size
  const step = p.sceneHead[19],
    cameraDistance = 4
  function raster(px: number, py: number) {
    const x = (px - w / 2) * step * cameraDistance,
      y = (h / 2 - py) * step * cameraDistance
    if (x < 0.5) return undefined
    for (const { first, count, row } of draws) {
      const q = row * 4
      for (let j = first; j < first + count; j += 6) {
        const face = indices[j]
        const a = geometry[face] * 4,
          b = geometry[face + 1] * 4,
          c = geometry[face + 2] * 4
        const ax = geometry[a],
          ay = geometry[a + 1]
        const dx = x - scene[q] - ax,
          dy = y - scene[q + 1] - ay
        const bx = geometry[b] - ax,
          by = geometry[b + 1] - ay,
          cx = geometry[c] - ax,
          cy = geometry[c + 1] - ay
        const det = bx * cy - by * cx
        const u = (dx * cy - dy * cx) / det,
          v = (dy * bx - dx * by) / det
        if (Math.min(1 - u - v, u, v) < 0) continue
        return {
          instance: scene[q + 12],
          triangle: geometry[face + 3],
          weights: [1 - u - v, u, v],
          depth: Math.hypot(x, y, cameraDistance),
        }
      }
    }
  }
  let hits = 0,
    holes = 0
  for (const off of [-0.99, -0.03, 0.03, 0.99]) {
    for (const targetX of [0.5, 0.75, 1, 1.75, 2, 2.75, 3]) {
      const px = w / 2 + targetX / (step * cameraDistance) + off
      const py = h / 2 - 0.25 / (step * cameraDistance)
      const ray: Vec3 = [(px - w / 2) * step, (h / 2 - py) * step, -1]
      const length = Math.hypot(...ray)
      const observed = reference.intersect(
        [0, 0, cameraDistance],
        [ray[0] / length, ray[1] / length, -1 / length],
        0.1 * length,
        Infinity,
      )
      const actual = raster(px, py)
      if (!observed || link.shade(observed, 0).alpha < 0.5) {
        holes++
        assert.equal(actual, undefined)
        continue
      }
      hits++
      assert.ok(actual)
      assert.equal(actual.instance, observed.instance)
      assert.equal(actual.triangle, observed.triangle)
      assert.ok(Math.abs(actual.depth - observed.t) < 1e-9)
      assert.deepEqual(observed.normal, [0, 0, 1])
      assert.ok(observed.barycentric)
      observed.barycentric.forEach((value, i) => assert.ok(Math.abs(value - actual.weights[i]) < 1e-9))
    }
  }
  assert.ok(hits > 0 && holes > 0)
})

test('grazing or unrepresentable auxiliary PDF bypasses GI reuse while preserving fresh path energy', () => {
  const previous = mergeDraws(proposal(4, 3), undefined, undefined, 0)!.record
  const normal = 2 ** -126
  for (const [y, q, reason] of [
    [1, 0, issue.zeroPdf],
    [1, 2 ** -149, issue.subnormalPdf],
    [1, normal / 2, issue.subnormalPdf],
    [0.25, normal, issue.lowDensity],
    [1e-28, 1e-25, issue.lowDensity],
    [1e22, 1e22, issue.highDensity],
  ]) {
    const fresh = { ...proposal(y, 7, q), measure: 'area' as const }
    assert.equal(samplingIssue(fresh), reason)
    const result = mergeDraws(fresh, previous, proposal(4, 3), 0)!
    assert.equal(result.estimate, y)
    assert.equal(result.record.count, 0)
    assert.equal(result.probability, 0)
    assert.equal(mergeDraws(proposal(1, 9), result.record, undefined, 0)!.estimate, 1)
  }
  assert.equal(samplingIssue(proposal(0, 1, 0)), 0)
  assert.equal(samplingIssue(proposal(1, 1, normal)), 0)
  assert.equal(samplingIssue(proposal(-1, 1)), issue.radiance)
  assert.equal(samplingIssue(proposal(1, 1, -1)), issue.proposal)
  assert.equal(samplingIssue(proposal(1, 1, NaN)), issue.proposal)
  assert.equal(mergeDraws(proposal(0, 1, 0), undefined, undefined, 0)!.estimate, 0)
})
test('diagnostic kernels accumulate exact reason bits and preserve an ineligible fresh contribution', () => {
  const p = packed()
  const measured = kernel('webgpu', p, false, { measureRays: true, reuseIndirect: true })
  assert.match(measured, /atomicOr\(&counters\[lane\],n\)/)
  assert.match(measured, /tally\(select\(13u,14u,label==8u\)\)/)
  assert.match(
    measured,
    /current\[slot\]=Reservoir\(\);\s+return select\(vec3f\(0.0\),fresh.value,validRGB\(fresh.value\)\)/,
  )
  for (const reason of Object.values(issue)) assert.ok(measured.includes('issue(label,' + reason + 'u,'))
})

test('replayed area densities that span a nonrepresentable ratio retain their normalized estimate', () => {
  const tiny = 2 ** -110,
    huge = 2 ** 95
  assert.equal(Math.fround(huge / tiny), Infinity)
  assert.equal(Math.fround(tiny / huge), 0)
  for (const [origin, destination] of [
    [tiny, huge],
    [huge, tiny],
  ]) {
    const old = mergeDraws(proposal(2, 3, origin), undefined, undefined, 0)!.record
    const merged = mergeDraws(proposal(3, 5), old, proposal(7, 3, destination), 0.3)!
    assert.equal(merged.estimate, 5)
    assert.equal(merged.probability, 0.7)
    assert.equal(merged.record.address, 3)
    assert.equal(merged.record.proposal, destination)
  }
  const shader = kernel('webgpu', packed(), false, { reuseIndirect: true })
  assert.doesNotMatch(shader, /old.proposal\/other.proposal/)
  assert.match(shader, /old.density\/old.proposal/)
})
