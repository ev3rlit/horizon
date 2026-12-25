import { surfaceAt } from '../../packages/engine/src/rocks'
import type { Ground } from '../../packages/engine/src/adaptive'
import type { World } from '../../packages/engine/src/world'

export type Channel = {
  width: number
  height: number
  pitch: number
  x: number
  z: number
  dx: number
  dz: number
  level: number
}
export type Obstacle = {
  position: Float32Array
  index: Uint16Array | Uint32Array
  matrix: number[]
  scan?: boolean
}
export type RiverInput = { channel: Channel; ground: Ground; obstacles: Obstacle[] }

export function channelGrid(world: World): Channel | undefined {
  const site = world.terrain.elevation,
    course = site?.alpine?.bench?.course
  if (!world.water || !course || !site?.focus) return
  const a = (course.heading * Math.PI) / 180,
    dx = Math.sin(a),
    dz = -Math.cos(a)
  // Cell axes are downstream and right-bank. The grid is anchored in
  // absolute survey coordinates. Render-origin shifts never move it.
  return {
    width: 896,
    height: 224,
    pitch: course.width / 56,
    dx,
    dz,
    x: site.focus[0] - dz * site.channelOffset,
    z: site.focus[1] + dx * site.channelOffset,
    level: world.water.level,
  }
}

// Orthographic rasterization of the upper and lower envelopes of a solid.
// Keep these per object: a floating rock above another submerged one must
// not seal the column. An open, grounded outcrop uses the terrain as floor.
export function waterSections(input: RiverInput) {
  const { channel: g, ground, obstacles } = input
  const { width: w, height: h, pitch, x, z, dx, dz, level } = g
  const n = w * h
  const depth = new Float32Array(n),
    solid = new Uint8Array(n)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = (i + 0.5 - w / 2) * pitch,
        b = (j + 0.5 - h / 2) * pitch
      const u = x + dx * a - dz * b,
        v = z + dz * a + dx * b
      if (Math.max(Math.abs(u), Math.abs(v)) <= 16000)
        depth[j * w + i] = Math.max(0, level - surfaceAt(ground, u, v))
    }
  const low = new Float32Array(n).fill(Infinity),
    high = new Float32Array(n).fill(-Infinity)
  const touched: number[] = []
  let scanCells = 0,
    rockCells = 0
  const max = obstacles.reduce((largest, o) => Math.max(largest, o.position.length), 0)
  const vertices = new Float64Array(max)
  for (const { position: p, index, matrix: m, scan } of obstacles) {
    for (let i = 0; i < p.length; i += 3) {
      const u = p[i],
        v = p[i + 1],
        t = p[i + 2]
      const px = m[0] * u + m[4] * v + m[8] * t + m[12] - x
      const pz = m[2] * u + m[6] * v + m[10] * t + m[14] - z
      vertices[i] = (dx * px + dz * pz) / pitch + w * 0.5 - 0.5
      vertices[i + 1] = (-dz * px + dx * pz) / pitch + h * 0.5 - 0.5
      vertices[i + 2] = m[1] * u + m[5] * v + m[9] * t + m[13] - level
    }
    for (let i = 0; i < index.length; i += 3) {
      const a = 3 * index[i],
        b = 3 * index[i + 1],
        c = 3 * index[i + 2]
      const ax = vertices[a],
        ay = vertices[a + 1]
      const bx = vertices[b],
        by = vertices[b + 1],
        cx = vertices[c],
        cy = vertices[c + 1]
      const left = Math.max(0, Math.ceil(Math.min(ax, bx, cx)))
      const right = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx)))
      if (left > right) continue
      const top = Math.max(0, Math.ceil(Math.min(ay, by, cy)))
      const bottom = Math.min(h - 1, Math.floor(Math.max(ay, by, cy)))
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
      if (Math.abs(det) < 1e-12) continue
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++) {
          const k = y * w + x
          if (!depth[k]) continue
          const s = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / det
          const t = ((y - ay) * (bx - ax) - (x - ax) * (by - ay)) / det
          if (s < -1e-8 || t < -1e-8 || s + t > 1 + 1e-8) continue
          const y0 = vertices[a + 2] * (1 - s - t) + s * vertices[b + 2] + t * vertices[c + 2]
          if (high[k] === -Infinity) touched.push(k)
          low[k] = Math.min(low[k], y0)
          high[k] = Math.max(high[k], y0)
        }
    }
    for (const i of touched) {
      if (low[i] <= 0 || scan) {
        if (high[i] >= 0) {
          solid[i] = 1
          if (scan) scanCells++
          else rockCells++
        }
        depth[i] = Math.max(0, Math.min(depth[i], -high[i]))
      }
      high[i] = -Infinity
      low[i] = Infinity
    }
    touched.length = 0
  }
  return { depth, solid, scanCells, rockCells }
}

// Only connected reaches touching both ends carry through-flow. One-sided
// backwaters and closed ponds have no fixed pressure drop. Keep a dry
// guard row on the banks to simplify the five-point stencil.
function connected(w: number, h: number, depth: Float32Array) {
  const seen = new Uint8Array(depth.length)
  const queue = new Int32Array(depth.length)
  for (let row = 1; row < h - 1; row++) {
    const root = row * w
    if (seen[root] || depth[root] <= 0.025) continue
    let next = 0,
      tail = 1,
      exit = false
    queue[0] = root
    seen[root] = 1
    function visit(i: number) {
      if (!seen[i] && depth[i] > 0.025) {
        seen[i] = 1
        queue[tail++] = i
      }
    }
    while (next < tail) {
      const i = queue[next++]
      if (i % w) visit(i - 1)
      if (i % w < w - 1) visit(i + 1)
      else exit = true
      if (i >= 2 * w) visit(i - w)
      if (i < (h - 2) * w) visit(i + w)
    }
    if (exit) for (let j = 0; j < tail; j++) seen[queue[j]] = 2
  }
  return seen
}

// Steady depth-weighted potential flow, not a time integration of the
// free surface. Harmonic face conductance makes the normal flux vanish
// at impermeable boundaries and gives both cells the same face flux.
export function solveFlow(grid: Pick<Channel, 'width' | 'height'>, depth: Float32Array) {
  const { width: w, height: h } = grid,
    n = w * h
  const wet = connected(w, h, depth)
  const make = () => new Float64Array(n)
  const conductance = make(),
    east = make(),
    south = make(),
    head = make()
  const cells: number[] = []
  for (let i = 0; i < n; i++) {
    if (wet[i] !== 2) continue
    conductance[i] = depth[i] * Math.sqrt(depth[i])
    head[i] = i % w
    if (i % w !== 0 && i % w !== w - 1) cells.push(i)
  }
  function edge(a: number, b: number) {
    return a && b ? (2 * a * b) / (a + b) : 0
  }
  for (let i = 0; i < n; i++)
    if (conductance[i]) {
      if (i % w !== w - 1) east[i] = edge(conductance[i], conductance[i + 1])
      south[i] = edge(conductance[i], conductance[i + w])
    }
  const diag = make(),
    inv = make(),
    r = make(),
    d = make(),
    temp = make(),
    z = make()
  let norm = 0
  // Modified incomplete Cholesky preconditioner. Keep fixed head cells
  // out of the solve and use the straight channel as the initial guess.
  for (const i of cells) {
    const l = east[i - 1],
      t = south[i - w]
    const a = (diag[i] = l + t + east[i] + south[i])
    const pivot =
      a - l * (l + 0.97 * south[i - 1]) * inv[i - 1] - t * (t + 0.97 * east[i - w]) * inv[i - w]
    inv[i] = 1 / (pivot > 0.25 * a ? pivot : a)
    r[i] = east[i] - l
    norm += r[i] * r[i]
  }
  function precondition() {
    for (let j = 0; j < cells.length; j++) {
      const i = cells[j]
      z[i] = (r[i] + east[i - 1] * z[i - 1] + south[i - w] * z[i - w]) * inv[i]
    }
    let dot = 0
    for (let j = cells.length - 1; j >= 0; j--) {
      const i = cells[j]
      z[i] += inv[i] * (east[i] * z[i + 1] + south[i] * z[i + w])
      dot += z[i] * r[i]
    }
    return dot
  }
  let iterations = 0,
    previous = 0
  const initial = norm
  while (norm > Math.max(1e-18, initial * 1e-13) && iterations < 640) {
    const rz = precondition()
    const beta = iterations ? rz / previous : 0
    for (let j = 0; j < cells.length; j++) {
      const i = cells[j]
      d[i] = z[i] + beta * d[i]
    }
    let denominator = 0
    for (let j = 0; j < cells.length; j++) {
      const i = cells[j]
      temp[i] =
        diag[i] * d[i] -
        east[i - 1] * d[i - 1] -
        east[i] * d[i + 1] -
        south[i - w] * d[i - w] -
        south[i] * d[i + w]
      denominator += d[i] * temp[i]
    }
    const alpha = rz / denominator
    norm = 0
    for (let j = 0; j < cells.length; j++) {
      const i = cells[j]
      head[i] += alpha * d[i]
      r[i] -= alpha * temp[i]
      norm += r[i] * r[i]
    }
    previous = rz
    iterations++
  }
  const u = new Float32Array(n),
    v = new Float32Array(n)
  let volume = 0,
    flux = 0
  for (let i = 0; i < n; i++)
    if (wet[i] === 2) {
      east[i] *= head[i + 1] - head[i]
      south[i] *= head[i + w] - head[i]
      volume += depth[i]
      flux += east[i]
    }
  const scale = flux > 0 ? (volume * (w - 1)) / (w * flux) : 0
  for (let i = 0; i < n; i++)
    if (wet[i] === 2) {
      const q = scale / depth[i]
      u[i] = (i % w === 0 ? east[i] : i % w === w - 1 ? east[i - 1] : (east[i] + east[i - 1]) * 0.5) * q
      v[i] = (south[i] + south[i - w]) * 0.5 * q
    }
  const residual = initial ? Math.sqrt(norm / initial) : 0
  if (!Number.isFinite(residual)) throw Error('Nonfinite river flow')
  return { u, v, east, south, wet, iterations, residual, cells: cells.length }
}

// Carry a short wake in both possible current directions. Dry terrain
// ends a wake. Only solid waterline sections can initiate one.
export function wakeField(
  grid: Pick<Channel, 'width' | 'height' | 'pitch'>,
  solid: Uint8Array,
  wet: Uint8Array,
  sign: 1 | -1,
) {
  const { width: w, height: h, pitch } = grid
  const wake = new Float32Array(w * h)
  const fade = Math.exp(-pitch / 1.65)
  for (let y = 1; y < h - 1; y++)
    for (let j = 0; j < w; j++) {
      const x = sign === 1 ? j : w - 1 - j,
        i = y * w + x
      if (solid[i]) wake[i] = 1
    }
  for (let j = 1; j < w; j++)
    for (let y = 1; y < h - 1; y++) {
      const x = sign === 1 ? j : w - 1 - j,
        i = y * w + x,
        k = i - sign
      if (wet[i] === 2) wake[i] = fade * (wake[k] * 0.68 + 0.16 * (wake[k - w] + wake[k + w]))
    }
  return wake
}

export function bakeFlow(input: RiverInput) {
  const { depth, solid, scanCells, rockCells } = waterSections(input)
  const { u, v, wet, cells, iterations, residual } = solveFlow(input.channel, depth)
  const forward = wakeField(input.channel, solid, wet, 1),
    reverse = wakeField(input.channel, solid, wet, -1)
  const bytes = new Uint8Array(depth.length * 4)
  for (let i = 0; i < depth.length; i++) {
    const s = 42 / Math.max(1, Math.hypot(u[i], v[i]) / 3)
    bytes[4 * i] = Math.round(128 + u[i] * s)
    bytes[4 * i + 1] = Math.round(128 + v[i] * s)
    bytes[4 * i + 2] = Math.round(255 * forward[i])
    bytes[4 * i + 3] = Math.round(255 * reverse[i])
  }
  return { bytes, stats: { cells, scanCells, rockCells, iterations, residual } }
}
