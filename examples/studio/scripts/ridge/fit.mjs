// Portable per-photo search. Image coordinates use a virtual 960 × 400
// gate and upper left origin. Yaw points north at zero, positive east.
const radian = Math.PI / 180
const period = 2 * Math.PI
const range = (v, a, b) => Math.max(a, Math.min(b, v))
const focal = (fov) => 200 / Math.tan(fov * radian * 0.5)
export function unpackRidge(encoded) {
  const raw = atob(encoded)
  const n = raw.length / 2
  if (n !== 8192) throw Error('윤곽 표본 수가 다릅니다.')
  const values = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const angle = ((raw.charCodeAt(i * 2) | (raw.charCodeAt(i * 2 + 1) << 8)) << 16) >> 16
    values[i] = Math.tan(angle / 20000)
  }
  return values
}

export function gate(w, h, bias = 0.5) {
  const scale = Math.min(w / 960, h / 400)
  return { x: (w - scale * 960) * bias, y: (h - scale * 400) * bias, scale }
}

function sample(line, angle) {
  const phase = angle * (line.length / period)
  const index = Math.floor(phase),
    t = phase - index
  const a = line[index & (line.length - 1)],
    b = line[(index + 1) & (line.length - 1)]
  return a + (b - a) * t
}

// Inverse-project each mark through the lens. Compare the marked ray
// with the true silhouette at the same azimuth after reprojection. The
// residual can be diagonal: pitch makes verticals converge.
export function scoreRidge(line, marks, { yaw, pitch, fov }, residuals) {
  const f = focal(fov)
  const c = Math.cos(pitch * radian),
    s = Math.sin(pitch * radian)
  let sum = 0
  for (let i = 0; i < marks.length; i++) {
    const u = marks[i][0] - 480,
      v = 200 - marks[i][1]
    const z = f * c - v * s
    if (z <= 0) return Infinity
    const angle = yaw * radian + Math.atan2(u, z)
    const y = sample(line, angle) * Math.sqrt(z * z + u * u)
    const depth = y * s + z * c
    if (depth <= 1e-6) return Infinity
    const dx = (f * u) / depth - u,
      dy = v - (f * (y * c - z * s)) / depth
    if (residuals) residuals.push([dx, dy])
    sum += dx * dx + dy * dy
  }
  return Math.sqrt(sum / marks.length)
}

function refine(line, marks, seed, limits) {
  let best = seed
  let error = scoreRidge(line, marks, best)
  let scale = 1
  for (let pass = 0; pass < 42 && scale >= 1 / 1024; pass++) {
    const old = best
    for (const [dy, dp, df] of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
      [1, 0, 1],
      [1, 0, -1],
      [-1, 0, 1],
      [-1, 0, -1],
      [0, 1, 1],
      [0, 1, -1],
      [0, -1, 1],
      [0, -1, -1],
    ]) {
      const trial = {
        yaw: old.yaw + dy * scale,
        pitch: range(old.pitch + dp * scale, -35, 35),
        fov: range(old.fov + df * scale * 2, limits[0], limits[1]),
      }
      const rms = scoreRidge(line, marks, trial)
      if (rms < error) {
        best = trial
        error = rms
      }
    }
    if (best === old) scale /= 2
  }
  return { yaw: ((best.yaw % 360) + 360) % 360, pitch: best.pitch, fov: best.fov, error }
}

export function findRidges(anchors, marks, limits = [16, 80]) {
  if (
    !Array.isArray(marks) ||
    marks.length < 5 ||
    marks.length > 48 ||
    marks.some(
      (m) =>
        m.length !== 2 || !m.every(Number.isFinite) || m[0] < 0 || m[0] > 960 || m[1] < 0 || m[1] > 400,
    )
  )
    throw new RangeError('화면 안에 5~48점을 찍으세요.')
  if (!limits.every(Number.isFinite) || limits[0] < 10 || limits[1] > 90 || limits[0] > limits[1])
    throw new RangeError('렌즈 범위를 확인하세요.')
  const coarse = []
  const n = 8192
  const span = limits[1] - limits[0]
  const count = Math.ceil(span / 4)
  for (let k = 0; k <= count; k++) {
    const fov = limits[0] + (k * span) / (count || 1),
      f = focal(fov)
    const offset = new Int32Array(marks.length)
    const norm = new Float64Array(marks.length)
    const elev = new Float64Array(marks.length)
    for (let i = 0; i < marks.length; i++) {
      const a = (marks[i][0] - 480) / f
      offset[i] = Math.round((Math.atan(a) * n) / period)
      norm[i] = Math.sqrt(1 + a * a)
      elev[i] = Math.atan((200 - marks[i][1]) / f)
    }
    coarse.push({ fov, f, offset, norm, elev })
  }
  const ranked = []
  for (const item of anchors) {
    const { line } = item
    const seeds = []
    for (const { fov, f, offset, norm, elev } of coarse) {
      // At small pitch each ray has an almost fixed azimuth offset.
      // Profile height with its mean removed gives a coarse objective.
      // Recover the omitted pitch and refine against perspective below.
      let best = Infinity,
        index = 0,
        pitch = 0
      for (let j = 0; j < n; j += 16) {
        let s = 0,
          q = 0
        for (let k = 0; k < marks.length; k++) {
          const h = line[(j + offset[k]) & (n - 1)] * norm[k] - elev[k]
          s += h
          q += h * h
        }
        const energy = q - (s * s) / marks.length
        if (energy < best) {
          best = energy
          index = j
          pitch = s / marks.length
        }
      }
      seeds.push({
        yaw: (360 * index) / n,
        pitch: range(Math.atan(pitch) / radian, -35, 35),
        fov,
        cost: best * f * f,
      })
    }
    seeds.sort((a, b) => a.cost - b.cost)
    const trials = seeds.slice(0, 4).map((seed) => refine(line, marks, seed, limits))
    trials.sort((a, b) => a.error - b.error)
    if (Number.isFinite(trials[0].error)) ranked.push({ ...trials[0], item })
  }
  return ranked.sort((a, b) => a.error - b.error)
}

export function ridgePath(line, { yaw, pitch, fov }) {
  const f = focal(fov)
  const c = Math.cos(pitch * radian),
    s = Math.sin(pitch * radian)
  const n = line.length,
    centre = Math.round((yaw * n) / 360)
  let path = '',
    drawing = false
  for (let k = centre - n / 4; k <= centre + n / 4; k++) {
    const theta = (k * period) / n - yaw * radian
    const y = line[k & (n - 1)],
      z = Math.cos(theta)
    const depth = z * c + y * s
    const x = 480 + (f * Math.sin(theta)) / depth,
      v = 200 - (f * (y * c - z * s)) / depth
    if (depth <= 0 || x < -20 || x > 980 || v < -1000 || v > 1400) {
      drawing = false
      continue
    }
    path += (drawing ? 'L' : 'M') + x.toFixed(2) + ' ' + v.toFixed(2)
    drawing = true
  }
  return path
}

export function makeRidgeWorld(source, match, reference) {
  const {
    yaw,
    pitch,
    fov,
    item: { eye, frame },
  } = match
  const theta = yaw * radian,
    p = pitch * radian
  const r = 2000 * Math.cos(p)
  const target = [
    eye[0] + r * Math.sin(theta),
    eye[1] + 2000 * Math.sin(p),
    eye[2] - r * Math.cos(theta),
  ]
  const mark = {
    id: 'ridge',
    label: reference ? '능선 · ' + reference.toUpperCase() : '능선 맞추기',
    ...(reference ? { reference } : {}),
    frame,
    eye: [...eye],
    target,
    fov,
  }
  return {
    ...source,
    bookmarks: [mark, ...source.bookmarks.filter((b) => b.id !== 'ridge').slice(0, 63)],
  }
}

// A silhouette can be an excellent fit yet admit very different lenses.
// At the same eye, rotate to compensate for a five-degree lens change.
// A similar residual is evidence of ambiguity. Failure to find a second
// pose with this local test is never evidence that the pose is unique.
export function alternateLens(line, marks, pose) {
  const choices = []
  for (const delta of [-5, 5]) {
    const fov = pose.fov + delta
    if (fov < 10 || fov > 90) continue
    const alt = refine(line, marks, { yaw: pose.yaw, pitch: pose.pitch, fov }, [fov, fov])
    if (Number.isFinite(alt.error)) choices.push(alt)
  }
  const best = choices.sort((a, b) => a.error - b.error)[0]
  const error = scoreRidge(line, marks, pose)
  if (best && Number.isFinite(error) && best.error <= error + 1) return best
}
