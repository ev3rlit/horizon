// Keep the index buffer in model order. Adjacent visible spans coalesce
// even across construction groups, leaving shared shell vertices intact.
type Batch = { x: number; z: number; radius: number; first: number; count: number }
type Span = {
  batch: Batch
  first: number
  count: number
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
  operator: boolean
  deposits: boolean
}
export function visibilitySpans(
  vertices: Float32Array,
  indices: Uint32Array,
  batches: Batch[],
  walker: Batch,
) {
  const spans: Span[] = []
  for (const batch of batches) {
    // The observer moves with the camera, and casts a shadow only on foot.
    if (batch === walker) continue
    const end = batch.first + batch.count
    const chunk = 768 * 3
    for (let first = batch.first; first < end; first += chunk) {
      const limit = Math.min(first + chunk, end)
      let x0 = Infinity,
        y0 = Infinity,
        z0 = Infinity
      let x1 = -Infinity,
        y1 = -Infinity,
        z1 = -Infinity
      let salt = false,
        deposits = true,
        operator = false,
        race = false
      for (let i = first; i < limit; i++) {
        const k = 7 * indices[i]
        const x = vertices[k],
          y = vertices[k + 1],
          z = vertices[k + 2],
          m = vertices[k + 6]
        x0 = Math.min(x0, x)
        y0 = Math.min(y0, y)
        z0 = Math.min(z0, z)
        x1 = Math.max(x1, x)
        y1 = Math.max(y1, y)
        z1 = Math.max(z1, z)
        // Loose deposits can rise or sink with the contact field as well.
        salt ||= m === 98 || m === 8
        deposits &&= m === 98
        race ||= m === 9
        operator ||= m >= 100
      }
      // Bound all poses, including moving() in the shadow shader. The race
      // follows the inclined bearing for its entire revolution.
      if (race) {
        x0 = Math.min(x0, 41)
        x1 = Math.max(x1, 87)
        y0 = Math.min(y0, 26)
        y1 = Math.max(y1, 42)
        z0 = Math.min(z0, 71)
        z1 = Math.max(z1, 117)
      }
      const pad = operator ? 0.65 : 0.016
      spans.push({
        batch,
        first,
        count: limit - first,
        x: (x0 + x1) / 2,
        y: (y0 + y1) / 2,
        z: (z0 + z1) / 2,
        rx: (x1 - x0) / 2 + pad,
        ry: (y1 - y0) / 2 + (salt ? 0.83 : pad),
        rz: (z1 - z0) / 2 + pad,
        operator,
        deposits,
      })
    }
  }
  return spans
}

// Use an inward-facing plane for each frustum side. Its support point is
// the corner of the box furthest into the half space. Expand by the actual
// sub-pixel lens shift rather than ignoring camera jitter at the edges.
function cameraPlane(camera: Float32Array, axis: number, sign: number, jitter: number) {
  const tangent = camera[axis + 3] * (1 + sign * jitter)
  const x = camera[12] * tangent + sign * camera[axis]
  const y = camera[13] * tangent + sign * camera[axis + 1]
  const z = camera[14] * tangent + sign * camera[axis + 2]
  const d = camera[0] * x + camera[1] * y + camera[2] * z
  return [x, y, z, Math.abs(x), Math.abs(y), Math.abs(z), d]
}
function outside(s: Span, p: number[]) {
  return s.x * p[0] + s.y * p[1] + s.z * p[2] + s.rx * p[3] + s.ry * p[4] + s.rz * p[5] < p[6]
}

// At this distance the small salt ridges have already sunk under the
// base lattice in WGSL. Never remove a partially visible strip.
function buried(s: Span, camera: Float32Array) {
  if (!s.deposits) return false
  const x = Math.max(0, Math.abs(camera[0] - s.x) - s.rx)
  const z = Math.max(0, Math.abs(camera[2] - s.z) - s.rz)
  return x * x + z * z > 256 ** 2
}

export function submitView(
  spans: Span[],
  camera: Float32Array,
  jitter: number,
  hideOperator: boolean,
  draw: (first: number, count: number) => void,
  all = false,
) {
  const left = cameraPlane(camera, 4, 1, camera[jitter])
  const right = cameraPlane(camera, 4, -1, camera[jitter])
  const bottom = cameraPlane(camera, 8, 1, camera[jitter + 1])
  const top = cameraPlane(camera, 8, -1, camera[jitter + 1])
  let first = 0,
    count = 0,
    total = 0
  for (const s of spans) {
    // Keep a station intact where the far-field haze becomes opaque.
    const dx = s.batch.x - camera[0]
    const dz = s.batch.z - camera[2]
    if (
      (hideOperator && s.operator) ||
      dx * dx + dz * dz > (8300 + s.batch.radius) ** 2 ||
      buried(s, camera) ||
      (!all && (outside(s, left) || outside(s, right) || outside(s, bottom) || outside(s, top)))
    )
      continue
    if (first + count !== s.first) {
      if (count) draw(first, count)
      first = s.first
      count = 0
    }
    total += s.count
    count += s.count
  }
  if (count) draw(first, count)
  return total / 3
}

// Test the light's own projection. In particular an out-of-frame dish can
// shade the plain close to the viewer, even at a low sun angle.
export function submitCasters(
  spans: Span[],
  scene: Float32Array,
  light: number,
  layer: number,
  draw: (first: number, count: number) => void,
  all = false,
) {
  const u = light + 8 + layer * 4
  const cx = scene[u],
    cy = scene[u + 1],
    half = scene[u + 2] * 0.5
  const ax = scene[light],
    az = scene[light + 2]
  const bx = scene[light + 4],
    by = scene[light + 5],
    bz = scene[light + 6]
  let first = 0,
    count = 0,
    total = 0
  for (const s of spans) {
    if (buried(s, scene)) continue
    const du = Math.abs(s.x * ax + s.z * az - cx)
    if (!all && du > half + s.rx * Math.abs(ax) + s.rz * Math.abs(az)) continue
    const dv = Math.abs(s.x * bx + s.y * by + s.z * bz - cy)
    if (!all && dv > half + s.rx * Math.abs(bx) + s.ry * Math.abs(by) + s.rz * Math.abs(bz)) continue
    if (first + count !== s.first) {
      if (count) draw(first, count)
      first = s.first
      count = 0
    }
    total += s.count
    count += s.count
  }
  if (count) draw(first, count)
  return total / 3
}
