import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const proof = JSON.parse(readFileSync(new URL('stone-plane.json', import.meta.url)))

// Recover the metric length of the actual U and V edges. World-axis projected
// bounding boxes lose an entire dimension when a swatch stands upright.
export function planeExtent(source) {
  assert.equal(source.meters, 1)
  const plane = source.objects.find((o) => o.name === 'Plane')
  assert.deepEqual(plane.materials, [source.id])
  assert.equal(plane.faces.length, 1)
  const face = plane.faces[0]
  assert.equal(face.length, 4)
  const mapping = source.nodes.filter((n) => n.material === source.id && n.type === 'MAPPING')
  assert.equal(mapping.length, 1)
  assert.deepEqual(mapping[0].Scale, [1, 1, 1])
  assert.deepEqual(mapping[0].Rotation, [0, 0, 0])
  const [a, b, c, d] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].map(([u, v]) => {
    const p = face.find((f) => f.uv[0] === u && f.uv[1] === v)?.point
    assert.ok(p?.length === 3 && p.every(Number.isFinite))
    return p
  })
  const minus = (p, q) => p.map((x, i) => x - q[i])
  const u = minus(b, a),
    v = minus(d, a)
  const lengths = [Math.hypot(...u), Math.hypot(...v)]
  assert.ok(lengths.every((x) => x > 1e-6))
  assert.ok(Math.abs(u.reduce((s, x, i) => s + x * v[i], 0)) < 1e-6 * lengths[0] * lengths[1])
  assert.ok(Math.hypot(...minus(minus(c, d), u)) < 1e-6)
  return lengths.map((x) => Number(x.toFixed(6)))
}

export function extentOf(row) {
  const raw = [+row.width_mm / 1000, +row.height_mm / 1000]
  if (raw.every((x) => Number.isFinite(x) && x >= 1e-6)) return raw
  if (proof.id !== row.asset_id || row.files_hash !== 'e4734edef64ca1ac0bd4ee20fa7297da3db9df0f')
    return null
  assert.equal(proof.sha256, 'f907449278f42a218a02ec6ad9a5f5c77e36ee04865d49e1c0e95a838b94c2f2')
  const measured = planeExtent(proof)
  assert.equal(measured[1], raw[1])
  return measured
}
