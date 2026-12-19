// Experimental, renderer-independent index selection for Everlight's fixed RTIN.
// Positions, normals, material attributes, collision and water remain immutable.
// A selection is valid anywhere inside a sphere, with arbitrary camera rotation.
export function lens(width, height, low, high = low) {
  if (
    ![width, height, low, high].every(Number.isFinite) ||
    !(width > 0 && height > 0 && low > 0 && low <= high && high < 180)
  )
    throw new RangeError('화면 크기나 수직 화각 범위를 확인하세요.')
  const f = (angle) => (0.5 * height) / Math.tan((angle * Math.PI) / 360)
  const r = Math.hypot(width, height) * 0.5
  return {
    // Maximum operator norm of the perspective numerator, in pixels.
    scale: Math.hypot(f(low), r),
    // Minimum z / distance over the visible cone.
    cosine: f(high) / Math.hypot(f(high), r),
  }
}

function distanceSquared(p, box, offset) {
  let d = 0
  for (let k = 0; k < 3; k++) {
    const delta = Math.max(0, box[offset + k] - p[k], p[k] - box[offset + 3 + k])
    d += delta * delta
  }
  return d
}

export function makeSelector(terrain) {
  const { positions, indices, branches, surround } = terrain
  if (!branches || !indices || branches.length !== 2 * (indices.length / 3) - 1)
    throw new Error('적응형 이진 삼각형 지형이 필요합니다.')
  const n = positions.length / 3
  const nodes = indices.length / 3 - 2
  const render = surround?.indices ?? indices
  const outer = render.subarray(indices.length)
  const faces = new Uint32Array(nodes * 4) // c, a, b, split vertex
  const child = new Int32Array(nodes * 2) // negative values are ~originalIndex
  const end = new Uint32Array(nodes)
  const parents = new Uint32Array(n * 2) // 1 + split vertex of required parent
  const bounds = new Float32Array(nodes * 6)
  const error = new Float64Array(nodes)
  const active = new Uint8Array(n)
  const pinned = new Uint8Array(n)
  const scratch = new Uint32Array(render.length)

  let used = 0
  function id(branch, lane) {
    return branch < 0 ? indices[~branch + lane] : faces[4 * branch + lane]
  }
  function bind(k, parent) {
    if (k < 0) return
    const p = faces[4 * k + 3] * 2
    if (!parents[p]) parents[p] = parent + 1
    else if (!parents[p + 1]) parents[p + 1] = parent + 1
    else throw new Error('한 변에 세 개 이상의 삼각형이 붙었습니다.')
  }

  function visit(slot) {
    const right = branches[slot]
    if (right < 0) return right
    if (right <= slot + 1 || right >= branches.length || used >= nodes)
      throw new Error('이진 지형 트리를 읽을 수 없습니다.')
    const k = used++
    const lo = visit(slot + 1)
    const hi = visit(right)
    child[k * 2] = lo
    child[k * 2 + 1] = hi
    end[k] = used
    // Inverse of build(m,c,a), build(m,b,c) in engine/adaptive.ts.
    const c = id(lo, 1),
      a = id(lo, 2),
      b = id(hi, 1),
      m = id(lo, 0)
    if (m !== id(hi, 0) || c !== id(hi, 2)) throw new Error('자식 삼각형의 공통 변이 다릅니다.')
    const base = 4 * k
    faces[base] = c
    faces[base + 1] = a
    faces[base + 2] = b
    faces[base + 3] = m
    bind(lo, m)
    bind(hi, m)
    const x = positions[3 * c],
      y = positions[3 * c + 1],
      z = positions[3 * c + 2]
    const ax = positions[3 * a] - x,
      ay = positions[3 * a + 1] - y,
      az = positions[3 * a + 2] - z
    const bx = positions[3 * b] - x,
      by = positions[3 * b + 1] - y,
      bz = positions[3 * b + 2] - z
    const det = ax * bz - az * bx
    if (!Number.isFinite(det) || det === 0) throw new Error('지형 삼각형의 면적이 0입니다.')
    const gx = (ay * bz - az * by) / det,
      gz = (ax * by - ay * bx) / det
    // Both surfaces are linear inside every full-resolution triangle.
    // The exact extremum of |delta y| is attained at an original vertex.
    let e = 0
    let ymin = Math.min(y, y + ay, y + by),
      ymax = Math.max(y, y + ay, y + by)
    for (let i = k; i < used; i++) {
      const v = faces[4 * i + 3] * 3
      const rise = positions[v + 1]
      const delta = rise - y - gx * (positions[v] - x) - gz * (positions[v + 2] - z)
      e = Math.max(e, Math.abs(delta))
      ymin = Math.min(ymin, rise)
      ymax = Math.max(ymax, rise)
    }
    // Make pruning monotone. A forced neighbour can expose a child whose
    // own plane is a worse approximation than that of its parent.
    error[k] = Math.max(e, lo < 0 ? 0 : error[lo], hi < 0 ? 0 : error[hi])
    const j = 6 * k
    bounds[j] = x + Math.min(0, ax, bx)
    bounds[j + 1] = ymin
    bounds[j + 2] = z + Math.min(0, az, bz)
    bounds[j + 3] = x + Math.max(0, ax, bx)
    bounds[j + 4] = ymax
    bounds[j + 5] = z + Math.max(0, az, bz)
    return k
  }
  const roots = [visit(1), visit(branches[0])]
  if (used !== nodes) throw new Error('지형 트리의 길이가 맞지 않습니다.')

  function request(set, m) {
    if (set[m]) return
    set[m] = 1
    // The two sides of a diamond share m. Request both parents, not
    // only the parent of the face that happened to exceed the threshold.
    const a = parents[m * 2],
      b = parents[m * 2 + 1]
    if (a) request(set, a - 1)
    if (b) request(set, b - 1)
  }
  // Retain every central boundary vertex even if the outer rings are off.
  // With an attached surround, the unmodified strip needs all these edges.
  for (let k = 0; k < nodes; k++) {
    const m = faces[4 * k + 3]
    if (parents[2 * m] && !parents[2 * m + 1]) request(pinned, m)
  }
  const bytes = [faces, child, end, parents, bounds, error, active, pinned, scratch].reduce(
    (s, a) => s + a.byteLength,
    0,
  )

  // Draw into a single reusable buffer. The returned span is valid until
  // the next selection. Copy it only when retaining multiple viewpoints.
  function select(options, inspect) {
    // OR the split masks. One static index can serve a whole track.
    const spans = Array.isArray(options) ? options : [options]
    if (!spans.length) throw new RangeError('시점이 하나 이상 필요합니다.')
    active.set(pinned)
    let visited = 0,
      full = false
    for (const { eye, radius = 0, pixels, projection, keep = 0 } of spans) {
      if (
        eye?.length !== 3 ||
        !eye.every(Number.isFinite) ||
        ![pixels, radius, keep, projection?.scale, projection?.cosine].every(Number.isFinite) ||
        pixels < 0 ||
        radius < 0 ||
        keep < 0 ||
        projection.scale <= 0 ||
        projection.cosine <= 0 ||
        projection.cosine > 1
      )
        throw new RangeError('카메라와 지형 허용 오차를 확인하세요.')
      if (pixels === 0) full = true
      if (full) continue
      // For a visible point in either surface its depth is at least
      // (distance to box - radius) * cosine. The other endpoint is within E.
      const multiplier = (1 + projection.scale / pixels) / projection.cosine
      for (let i = 0; i < nodes;) {
        const r = radius + Math.max(keep, error[i] * multiplier)
        visited++
        if (distanceSquared(eye, bounds, i * 6) <= r * r) {
          request(active, faces[4 * i + 3])
          i++
        } else i = end[i]
      }
    }
    if (full) return { indices: render, central: indices.length / 3, visited, collapsed: 0, full: true }
    let cursor = 0,
      collapsed = 0
    function emit(k) {
      if (k < 0) {
        const i = ~k
        scratch[cursor++] = indices[i]
        scratch[cursor++] = indices[i + 1]
        scratch[cursor++] = indices[i + 2]
        return
      }
      const j = k * 4
      if (active[faces[j + 3]]) {
        emit(child[2 * k])
        emit(child[2 * k + 1])
        return
      }
      if (inspect) {
        let bound = 0
        for (const { eye, radius = 0, projection } of spans) {
          const z = (Math.sqrt(distanceSquared(eye, bounds, 6 * k)) - radius) * projection.cosine
          bound = Math.max(bound, (projection.scale * error[k]) / (z - error[k]))
        }
        inspect(k, cursor, error[k], bound)
      }
      scratch[cursor++] = faces[j]
      scratch[cursor++] = faces[j + 1]
      scratch[cursor++] = faces[j + 2]
      collapsed++
    }
    emit(roots[0])
    emit(roots[1])
    const central = cursor / 3
    scratch.set(outer, cursor)
    return {
      indices: scratch.subarray(0, cursor + outer.length),
      central,
      visited,
      collapsed,
      full: central === indices.length / 3,
    }
  }
  return { select, bytes, nodes, vertices: n, outer: outer.length / 3 }
}
