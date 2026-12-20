// Evaluate a disc's clearance against the actual placement records, independent
// of the controller projection and sweep. Coordinates are deck metres (x,-Z).
import assert from 'node:assert/strict'

const eps = 1e-9
const radius = 0.26
const clamp = (n, a, b) => Math.max(a, Math.min(b, n))
const close = (a, b) => assert.ok(Math.abs(a - b) < eps, `${a} and ${b}`)

function bounds({ p, u, v, w }) {
  const extent = (axis) => {
    const corners = []
    for (const i of [-0.5, 0.5])
      for (const j of [-0.5, 0.5])
        for (const k of [-0.5, 0.5]) corners.push(p[axis] + i * u[axis] + j * v[axis] + k * w[axis])
    return [Math.min(...corners), Math.max(...corners)]
  }
  const [lo, hi] = extent(1)
  if (lo > 1.83 || hi < 0.18) return
  const [left, right] = extent(0)
  const [near, far] = extent(2)
  return { left, right, start: -far, end: -near }
}

function toBox({ x, z }, { left, right, start, end }) {
  return Math.hypot(x - clamp(x, left, right), z - clamp(z, start, end))
}

function toRails({ x, z }, { left, right, start, end }) {
  return Math.min(x - left, right - x, z - start, end - z)
}

// Split at each side's supporting line. On each interval the two signed
// gaps to the box are affine, so the squared distance is a quadratic.
// Check its constrained minimum, including crossings and tangencies.
function clearance(a, b, box) {
  const { left, right, start, end } = box
  const x = b.x - a.x,
    z = b.z - a.z
  const cuts = [0, 1]
  for (const t of [(left - a.x) / x, (right - a.x) / x, (start - a.z) / z, (end - a.z) / z])
    if (t > 0 && t < 1) cuts.push(t)
  cuts.sort((x, y) => x - y)
  let nearest = Infinity
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1],
      hi = cuts[i],
      mid = (lo + hi) / 2
    const sx = a.x + mid * x,
      sz = a.z + mid * z
    const gx = sx - clamp(sx, left, right),
      gz = sz - clamp(sz, start, end)
    if (gx === 0 && gz === 0) return 0
    const vx = gx === 0 ? 0 : x,
      vz = gz === 0 ? 0 : z
    const speed = vx * vx + vz * vz
    const t = speed ? clamp(mid - (vx * gx + vz * gz) / speed, lo, hi) : mid
    nearest = Math.min(nearest, toBox({ x: a.x + t * x, z: a.z + t * z }, box))
  }
  return nearest
}

export function survey(instances, deck) {
  const rails = { left: deck.x + 0.065, right: deck.x + deck.width - 0.067, start: deck.d, end: 46.43 }
  const boxes = new Map()
  for (const [i, item] of instances.entries()) {
    if (['Shell', 'Cornice'].includes(item.name)) continue
    const box = bounds(item)
    if (
      box &&
      box.left <= rails.right &&
      box.right >= rails.left &&
      box.end >= rails.start &&
      box.start <= rails.end
    )
      boxes.set(item.name + '_' + i, box)
  }
  assert.equal(boxes.size, 128)
  let segments = 0,
    pairs = 0,
    contacts = 0,
    min = Infinity
  const touched = new Set()
  function check(d, id) {
    assert.ok(d >= radius - eps, `${id} is only ${d} m away on segment ${segments}`)
    min = Math.min(min, d)
    pairs++
  }
  return {
    ids: ['Rails', ...boxes.keys()],
    open(point) {
      if (toRails(point, rails) < radius - eps) return false
      for (const box of boxes.values()) if (toBox(point, box) < radius - eps) return false
      return true
    },
    checkPath(origin, movement) {
      let previous = origin,
        length = 0
      for (const { from, to, distance, hit } of movement.legs) {
        assert.deepEqual(from, previous)
        const measured = Math.hypot(to.x - from.x, to.z - from.z)
        close(measured, distance)
        length += measured
        previous = to
        segments++
        check(Math.min(toRails(from, rails), toRails(to, rails)), 'Rails')
        for (const [id, box] of boxes) check(clearance(from, to, box), id)
        if (!hit) continue
        assert.deepEqual(hit.position, to)
        for (const { id, point, normal } of hit.contacts) {
          contacts++
          touched.add(id)
          close(Math.hypot(...normal), 1)
          close(point.x + radius * normal[0], to.x)
          close(point.z + radius * normal[1], to.z)
          if (id === 'Rails') {
            close(toRails(point, rails), 0)
            close(toRails(to, rails), radius)
          } else {
            const box = boxes.get(id)
            assert.ok(box, id)
            close(toBox(point, box), 0)
            close(toBox(to, box), radius)
          }
        }
      }
      assert.deepEqual(previous, movement.position)
      close(length, movement.distance)
      return length
    },
    report() {
      return {
        radius,
        segments,
        pairs,
        contacts,
        touched: touched.size,
        minimumClearance: min,
        tolerance: eps,
      }
    },
  }
}
