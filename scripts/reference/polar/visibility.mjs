// Build world-space bounds once from the actual WebGL inputs. No second
// scene payload and no per-frame uploads. Bounds are CPU-only.
function instanceBounds(dictionary, vertices, origins, attributes, stride, scale) {
  function vector(code) {
    const i = (code & 4095) * 3
    return [0, 1, 2].map((c) => {
      const v = dictionary[i + (code & 4096 ? 2 - c : c)]
      return code & (8192 << c) ? -v : v
    })
  }
  const points = []
  for (let j = 0; j < vertices.length; j += stride) {
    points.push(
      stride === 3 ? [0, 1, 2].map((k) => (vertices[j + k] - 32768) / scale) : vector(vertices[j]),
    )
  }
  const result = new Float32Array(origins.length * 2)
  for (let i = 0; i < origins.length / 3; i++) {
    const u = vector(attributes[4 * i])
    const v = vector(attributes[4 * i + 1])
    const w = vector(attributes[4 * i + 2])
    for (let c = 0; c < 3; c++) {
      let lo = Infinity,
        hi = -Infinity
      for (const p of points) {
        const t = p[0] * u[c] + p[1] * v[c] + p[2] * w[c]
        lo = Math.min(lo, t)
        hi = Math.max(hi, t)
      }
      result[6 * i + c] = origins[3 * i + c] + (lo + hi) / 2
      // Include the rounding of the float32 camera transform in this scene.
      result[6 * i + c + 3] = (hi - lo) / 2 + 0.001
    }
  }
  return result
}

// Each clip plane faces inwards. Discard a box only if its furthest
// point along one of the plane normals lies outside that plane.
function frustum(axes, eye, fx, fy, near, far) {
  const planes = []
  function plane(axis, scale, depth, offset = 0) {
    const x = axes[axis] * scale + axes[6] * depth
    const y = axes[axis + 1] * scale + axes[7] * depth
    const z = axes[axis + 2] * scale + axes[8] * depth
    const d = offset - (eye[0] * x + eye[1] * y + eye[2] * z)
    planes.push([x, y, z, d, Math.abs(x), Math.abs(y), Math.abs(z)])
  }
  plane(0, fx, 1)
  plane(0, -fx, 1)
  plane(3, fy, 1)
  plane(3, -fy, 1)
  plane(0, 0, 1, -near)
  plane(0, 0, -1, far)
  return (bounds, i) => {
    const k = 6 * i
    for (const p of planes) {
      const centre = p[0] * bounds[k] + p[1] * bounds[k + 1] + p[2] * bounds[k + 2] + p[3]
      const radius = p[4] * bounds[k + 3] + p[5] * bounds[k + 4] + p[6] * bounds[k + 5]
      if (centre + radius < 0) return false
    }
    return true
  }
}

// Keep the original draw order, including coplanar faces. A visible batch
// needs one span. Spend the remaining calls skipping the largest invisible
// gaps by triangle cost. At most one call per original mesh on average.
function visibleSpans(draws, visible) {
  const spans = [],
    gaps = []
  for (const batch of draws) {
    let first = -1,
      end = 0
    for (let i = 0; i < batch.instances; i++) {
      if (!visible(batch.bounds, i)) continue
      if (first < 0) first = i
      else if (i > end) gaps.push({ batch, start: end, end: i, cost: (i - end) * batch.triangles })
      end = i + 1
    }
    if (first >= 0) spans.push({ batch, first, end })
  }
  gaps.sort((a, b) => b.cost - a.cost)
  for (const gap of gaps) {
    if (spans.length === draws.length || gap.cost < 128) break
    const at = spans.findIndex((s) => s.batch === gap.batch && s.first < gap.start && s.end > gap.end)
    const span = spans[at]
    spans.splice(at, 0, { batch: span.batch, first: span.first, end: gap.start })
    span.first = gap.end
  }
  return spans
}
