// Eight 32-bit words per node. The fourth and eighth lanes are read as
// integers in both JS and WGSL. Face indices are reordered in place.
// A leaf has a nonzero count. Otherwise its children are i+1 and right.
// Vertex/face stride is four. The spare lane carries a material or source ID.
export function buildTree(vertices: Float32Array, faces: Uint32Array, leafSize = 4) {
  if (!Number.isInteger(leafSize) || leafSize < 1 || leafSize > 16)
    throw RangeError('잘못된 리프 크기입니다.')
  const count = faces.length / 4
  if (!count || !Number.isInteger(count) || vertices.length % 4)
    throw RangeError('삼각형 배열을 확인하세요.')
  const centers = new Float32Array(3 * count)
  for (let i = 0; i < count; i++) {
    const a = faces[4 * i] * 4,
      b = faces[4 * i + 1] * 4,
      c = faces[4 * i + 2] * 4
    if (Math.max(a, b, c) >= vertices.length) throw RangeError('삼각형의 정점 번호를 확인하세요.')
    for (let k = 0; k < 3; k++)
      centers[3 * i + k] = (vertices[a + k] + vertices[b + k] + vertices[c + k]) / 3
  }
  // Grow from a typical allocation instead of reserving the worst-case
  // tree for every shot.
  let nodes = new Float32Array(8 * Math.max(32, Math.ceil(count * 0.76)))
  let words = new Uint32Array(nodes.buffer)
  let used = 0,
    depth = 0
  function swap(i: number, j: number) {
    for (let k = 0; k < 4; k++) {
      const v = faces[4 * i + k]
      faces[4 * i + k] = faces[4 * j + k]
      faces[4 * j + k] = v
    }
    for (let k = 0; k < 3; k++) {
      const v = centers[3 * i + k]
      centers[3 * i + k] = centers[3 * j + k]
      centers[3 * j + k] = v
    }
  }
  // A midpoint split alone strands the dense centimetre-scale gravel
  // at the bottom of a tree that also spans 80 km. Restore balance by
  // partitioning around the median. Equal values still make progress.
  function median(first: number, end: number, axis: number) {
    const middle = first + ((end - first) >> 1)
    let lo = first,
      hi = end - 1
    while (lo < hi) {
      const pivot = centers[3 * ((lo + hi) >> 1) + axis]
      let a = lo,
        b = hi
      while (a <= b) {
        while (centers[3 * a + axis] < pivot) a++
        while (centers[3 * b + axis] > pivot) b--
        if (a <= b) {
          swap(a, b)
          a++
          b--
        }
      }
      if (middle <= b) hi = b
      else if (middle >= a) lo = a
      else break
    }
    return middle
  }
  function emit(first: number, end: number, level: number): number {
    const index = used++,
      offset = 8 * index
    if (offset === nodes.length) {
      const larger = new Float32Array(nodes.length * 2)
      larger.set(nodes)
      nodes = larger
      words = new Uint32Array(nodes.buffer)
    }
    depth = Math.max(depth, level)
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity
    let a = Infinity,
      b = Infinity,
      c = Infinity,
      p = -Infinity,
      q = -Infinity,
      r = -Infinity
    for (let i = first; i < end; i++) {
      const x = centers[3 * i],
        y = centers[3 * i + 1],
        z = centers[3 * i + 2]
      a = Math.min(a, x)
      b = Math.min(b, y)
      c = Math.min(c, z)
      p = Math.max(p, x)
      q = Math.max(q, y)
      r = Math.max(r, z)
      for (let k = 0; k < 3; k++) {
        const t = faces[i * 4 + k] * 4
        x0 = Math.min(x0, vertices[t])
        x1 = Math.max(x1, vertices[t])
        y0 = Math.min(y0, vertices[t + 1])
        y1 = Math.max(y1, vertices[t + 1])
        z0 = Math.min(z0, vertices[t + 2])
        z1 = Math.max(z1, vertices[t + 2])
      }
    }
    nodes[offset] = x0
    nodes[offset + 1] = y0
    nodes[offset + 2] = z0
    nodes[offset + 4] = x1
    nodes[offset + 5] = y1
    nodes[offset + 6] = z1
    const n = end - first
    if (n <= leafSize || level >= 31) {
      words[offset + 3] = first
      words[offset + 7] = n
      return index
    }
    const axis = p - a >= q - b && p - a >= r - c ? 0 : q - b >= r - c ? 1 : 2
    const middle = (axis === 0 ? p + a : axis === 1 ? q + b : r + c) * 0.5
    let left = first,
      right = end - 1
    while (left <= right) {
      if (centers[left * 3 + axis] < middle) left++
      else swap(left, right--)
    }
    const largerChild = Math.max(left - first, end - left)
    if (largerChild > n * 0.785 || largerChild > leafSize * 2 ** (30 - level))
      left = median(first, end, axis)
    emit(first, left, level + 1)
    const rightIndex = emit(left, end, level + 1)
    words[offset + 3] = rightIndex
    return index
  }
  emit(0, count, 0)
  return { vertices, faces, nodes: nodes.slice(0, 8 * used), depth }
}

export type Tree = ReturnType<typeof buildTree>

// CPU oracle for the offline scan projection and geometry tests. Reuse
// scratch storage across queries. Read the hit before the next query.
export function treeRay({ vertices: v, faces: f, nodes }: Tree) {
  const words = new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.length)
  const stack = new Uint32Array(32)
  const hit = { face: -1, distance: Infinity, u: 0, v: 0 }
  return (x: number, y: number, z: number, dx: number, dy: number, dz: number, limit = Infinity) => {
    const ix = 1 / (dx || 1e-30),
      iy = 1 / (dy || 1e-30),
      iz = 1 / (dz || 1e-30)
    hit.face = -1
    hit.distance = limit
    stack[0] = 0
    let top = 1
    while (top > 0) {
      const i = stack[--top],
        k = 8 * i
      const ax = (nodes[k] - x) * ix,
        bx = (nodes[k + 4] - x) * ix,
        ay = (nodes[k + 1] - y) * iy,
        by = (nodes[k + 5] - y) * iy,
        az = (nodes[k + 2] - z) * iz,
        bz = (nodes[k + 6] - z) * iz
      const near = Math.max(0, Math.min(ax, bx), Math.min(ay, by), Math.min(az, bz))
      const far = Math.min(hit.distance, Math.max(ax, bx), Math.max(ay, by), Math.max(az, bz))
      if (near > far) continue
      const start = words[k + 3],
        count = words[k + 7]
      if (!count) {
        stack[top++] = start
        stack[top++] = i + 1
        continue
      }
      for (let j = start; j < start + count; j++) {
        const a = 4 * f[j * 4],
          b = 4 * f[j * 4 + 1],
          c = 4 * f[j * 4 + 2]
        const ex = v[b] - v[a],
          ey = v[b + 1] - v[a + 1],
          ez = v[b + 2] - v[a + 2]
        const fx = v[c] - v[a],
          fy = v[c + 1] - v[a + 1],
          fz = v[c + 2] - v[a + 2]
        const hx = dy * fz - dz * fy,
          hy = dz * fx - dx * fz,
          hz = dx * fy - dy * fx
        const det = ex * hx + ey * hy + ez * hz
        if (Math.abs(det) < 1e-12) continue
        const sx = x - v[a],
          sy = y - v[a + 1],
          sz = z - v[a + 2]
        const u = (sx * hx + sy * hy + sz * hz) / det
        if (u < 0 || u > 1) continue
        const qx = sy * ez - sz * ey,
          qy = sz * ex - sx * ez,
          qz = sx * ey - sy * ex
        const w = (dx * qx + dy * qy + dz * qz) / det
        if (w < 0 || u + w > 1) continue
        const distance = (fx * qx + fy * qy + fz * qz) / det
        if (distance < 0 || distance >= hit.distance) continue
        hit.face = j
        hit.distance = distance
        hit.u = u
        hit.v = w
      }
    }
    return hit
  }
}
