// 02 design experiment only. Run from the repository root with node --import tsx.
// Evaluate isolated, clamped strips through the current engine. Never replace the car.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { wingSource, sheet } from '../../../../../examples/procedural-modeling/rally/fender.ts'
import {
  offsetSurface,
  surfaceNetworkSchema,
  surfaceNetworkSolid,
  surfaceOffsetSchema,
} from '../../../../../packages/engine/src/modeling/index.ts'
import { differential } from '../../../../../packages/engine/src/modeling/surface-differential.ts'

const sub = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]))
const controlLimitMm = 3960 / 3000 / 2 // half of one drawing pixel
const rounded = (n) => Number(n.toFixed(6))

// Exact restriction of each cubic to [i/k, (i+1)/k] by de Casteljau's recursion.
// This particular fixture has longitudinal station spans 16 or 8, independent of texture mapping.
function split(net, k) {
  const raw = { id: net.id, points: {}, patches: [], seams: [] }
  for (const patch of net.patches)
    for (let i = 0; i < k; i++) {
      const index = raw.patches.length,
        id = patch.id + 'S' + i
      const [u, v, s, t] = patch.uv
      const grid = patch.net.map((row, j) =>
        row.map((_, c) => {
          let p = row.map((key) => net.points[key])
          for (let step = 0; step < 3; step++) {
            const f = (i + Number(step < c)) / k
            p = p.slice(1).map((right, m) => right.map((x, d) => p[m][d] * (1 - f) + x * f))
          }
          const key = 'r' + j + 'c' + (index * 3 + c)
          if (raw.points[key]) assert.ok(sub(raw.points[key], p[0]) < 1e-12)
          raw.points[key] = p[0]
          return key
        }),
      )
      if (index)
        raw.seams.push({
          id: 'join' + index,
          a: [raw.patches.at(-1).id, 'u1'],
          b: [id, 'u0'],
          reverse: false,
          continuity: 'G2',
        })
      raw.patches.push({
        ...patch,
        id,
        net: grid,
        uv: [u + ((s - u) * i) / k, v, u + ((s - u) * (i + 1)) / k, t],
        segments: [patch.segments[0] / k, patch.segments[1]],
      })
    }
  return raw
}

function clamped(raw, crown = false) {
  const fit = structuredClone(raw)
  const patches = fit.patches,
    n = patches.length
  const h = patches.map((p) => p.segments[0])
  assert.equal(
    h.reduce((a, b) => a + b, 0),
    64,
  )
  for (let row = 0; row < 4; row++) {
    const p = [patches[0].net[row][0], ...patches.flatMap((x) => x.net[row].slice(1))].map(
      (key) => fit.points[key],
    )
    for (let axis = 0; axis < 3; axis++) {
      // Unknowns are one third of the derivative with respect to the station.
      const q = (i) => p[3 * i][axis]
      const solve = () => {
        const factor = Array(n + 1).fill(0),
          d = Array(n + 1).fill(0)
        d[0] = (p[1][axis] - q(0)) / h[0]
        d[n] = (q(n) - p[3 * n - 1][axis]) / h[n - 1]
        for (let i = 1; i < n; i++) {
          const l = 1 / h[i - 1],
            r = 1 / h[i],
            pivot = 2 * (l + r) - l * factor[i - 1]
          assert.ok(pivot > 0)
          factor[i] = r / pivot
          d[i] = ((q(i + 1) - q(i)) * r * r + (q(i) - q(i - 1)) * l * l - l * d[i - 1]) / pivot
        }
        for (let i = n - 1; i > 0; i--) {
          d[i] -= factor[i] * d[i + 1]
        }
        return d
      }
      let d = solve()
      if (crown && axis === 0 && row < 2) {
        let mid = 0,
          span = 0
        while (span < 32) span += h[mid++]
        assert.equal(span, 32)
        // The midpoint is a fixed width extremum. Use the linear response to
        // equal and opposite 1 mm offsets of its two neighbouring stations.
        const before = p[3 * (mid - 1)],
          after = p[3 * (mid + 1)]
        const a = before[0],
          b = after[0]
        before[0] = a + 0.001
        after[0] = b - 0.001
        const gain = solve()[mid] - d[mid]
        assert.ok(Math.abs(gain) > 1e-12)
        const delta = (-0.001 * d[mid]) / gain
        before[0] = a + delta
        after[0] = b - delta
        d = solve()
        assert.ok(Math.abs(d[mid]) < 1e-12)
      }
      for (let i = 1; i < n; i++) {
        p[3 * i - 1][axis] = q(i) - h[i - 1] * d[i]
        p[3 * i + 1][axis] = q(i) + h[i] * d[i]
      }
    }
  }
  return fit
}

function candidate(end, mm, k, locked = false) {
  const [network, edit] = wingSource(end, mm).program.compose
  const source = offsetSurface(
    surfaceNetworkSchema.parse(network.options),
    surfaceOffsetSchema.parse(edit.options),
  )
  const original = split(source, k),
    fit = clamped(original, locked)
  const peak = 1000 * Math.max(...Object.values(fit.points).map((p) => -p[0]))
  const controlMm =
    1000 * Math.max(...Object.keys(fit.points).map((key) => sub(fit.points[key], original.points[key])))
  let sampledMm = 0
  for (const [i, patch] of fit.patches.entries()) {
    const before = differential(source.points, source.patches[Math.floor(i / k)], Math.floor(i / k))
    const divided = differential(original.points, patch, i)
    const after = differential(fit.points, patch, i)
    for (let x = 0; x <= 32; x++)
      for (let y = 0; y <= 32; y++) {
        const u = x / 32,
          v = y / 32,
          p = before(((i % k) + u) / k, v).position
        assert.ok(sub(p, divided(u, v).position) < 1e-12)
        sampledMm = Math.max(sampledMm, 1000 * sub(p, after(u, v).position))
      }
  }
  assert.ok(sampledMm <= controlMm + 1e-9)
  const mesh = surfaceNetworkSolid(fit)
  const faces = mesh.faces.length
  const halfWidth = 1000 * Math.max(...mesh.vertices.map((p) => -p[0]))
  const envelope = [peak, halfWidth].every((x) => Math.abs(x - 920 - mm) < 1e-7)
  const preview = surfaceNetworkSolid(fit, true).faces.length
  const pass = envelope && controlMm <= controlLimitMm && faces === 2048 && preview === 512
  return {
    fit,
    result: {
      end,
      mm,
      k,
      patches: fit.patches.length,
      joins: fit.seams.length,
      faces,
      preview,
      locked,
      halfWidth: rounded(halfWidth),
      hullHalfWidth: rounded(peak),
      controlMm: rounded(controlMm),
      sampledMm: rounded(sampledMm),
      pass,
    },
  }
}

const rows = []
for (const k of [1, 2, 4, 8]) {
  const group = [
    [1, 0],
    [1, 12],
    [-1, 0],
  ].map(([end, mm]) => candidate(end, mm, k))
  rows.push(...group.map((c) => c.result))
  assert.ok(group.every((c) => !c.result.pass))
}
{
  const constrained = [
    [1, 0, 4],
    [1, 12, 4],
    [1, 0, 8],
    [1, 6, 8],
    [1, 12, 8],
    [-1, 0, 4],
  ].map(([end, mm, k]) => candidate(end, mm, k, true))
  rows.push(...constrained.map((c) => c.result))
  assert.deepEqual(
    constrained.map((x) => x.result.pass),
    [false, false, true, true, true, true],
  )
  // Prove the new front shape can still be edited using the existing scalar weight and delta.
  const [, , base, middle, wide, rear] = constrained.map((c) => c.fit)
  const weights = {}
  for (const [key, p] of Object.entries(base.points)) {
    const q = wide.points[key],
      w = (p[0] - q[0]) / 0.012
    assert.ok(Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 1e-12)
    assert.ok(w >= -1e-12 && w <= 1 + 1e-12)
    weights[key] = Math.min(1, Math.max(0, w))
  }
  for (const [end, mm] of [
    [1, 0],
    [1, 6],
    [1, 12],
    [-1, 0],
  ]) {
    const doc = wingSource(end, mm)
    const [n, e] = doc.program.compose
    n.options = { ...(end === 1 ? base : rear), id: n.options.id }
    e.options.weights = end === 1 ? weights : { [Object.keys(rear.points)[0]]: 0 }
    if (mm === 0 && process.argv[2]) {
      const name = end === 1 ? 'front' : 'rear'
      writeFileSync(process.argv[2] + '/' + name + '.source.json', JSON.stringify(doc) + '\n', {
        flag: 'wx',
      })
    }
    const moved = offsetSurface(n.options, e.options)
    if (end === 1) {
      const expected = mm === 0 ? base : mm === 12 ? wide : middle
      for (const [key, p] of Object.entries(expected.points))
        assert.ok(sub(p, moved.points[key]) < 1e-12)
    }
    for (const preview of [false, true]) {
      const artifact = sheet(doc, preview)
      assert.equal(artifact.instances.length, 2)
      for (const item of artifact.instances) {
        assert.equal(item.mesh.indices.length / 3, preview ? 512 : 2048)
        assert.equal(item.mesh.charts?.length, item.mesh.indices.length / 3)
        assert.ok(item.mesh.charts.every(Boolean))
        const distance = -Math.min(...item.mesh.positions.filter((_, i) => i % 3 === 0))
        const expected = 0.92 + (item.part === 'left' ? mm / 1000 : 0)
        assert.ok(Math.abs(distance - expected) < 1e-7)
      }
    }
  }
}
console.log(JSON.stringify({ controlLimitMm, gridPerPatch: 33, rows }, null, 2))
