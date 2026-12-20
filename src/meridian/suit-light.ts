// Accessibility of the pressure garment in its rest pose. For each pair of
// opposing directions, project the suit once and keep BOTH depth extrema.
// This captures occlusion between the recorder, webbing and cloth even
// when the nearby occluder is behind the visible surface in the camera.
export function suitOcclusion(points: number[], faces: number[], first: number, firstIndex: number) {
  const size = 592,
    texelsPerMetre = 264,
    directions = 13
  const start = first / 7,
    n = points.length / 7 - start
  const x = new Float32Array(n),
    y = new Float32Array(n),
    z = new Float32Array(n)
  const front = new Float32Array(size * size)
  const back = new Float32Array(size * size)
  const obscured = new Float32Array(n)
  const weight = new Float32Array(n)
  // A conservative sphere about the suit's centre must fit inside each
  // projection, including the pixel rounding used below.
  const radius = (size * 0.5 - 1) / texelsPerMetre
  for (let k = first; k < points.length; k += 7) {
    const d2 = points[k] ** 2 + (points[k + 1] - 0.934) ** 2 + points[k + 2] ** 2
    if (d2 > radius * radius) throw Error('Suit outside the light sampling volume')
  }

  for (let pass = 0; pass < directions; pass++) {
    const theta = pass * 2.399963229728653
    const dy = (pass + 0.5) / directions
    const r = Math.sqrt(1 - dy * dy)
    const u = Math.cos(theta),
      v = Math.sin(theta)
    const dx = r * u,
      dz = r * v
    front.fill(-2)
    back.fill(2)
    for (let i = 0, k = first; i < n; i++, k += 7) {
      const a = points[k],
        b = points[k + 1] - 0.934,
        c = points[k + 2]
      x[i] = size * 0.5 + texelsPerMetre * (c * u - a * v)
      y[i] = size * 0.5 + texelsPerMetre * (dy * (a * u + c * v) - b * r)
      z[i] = dx * a + dy * b + dz * c
    }
    // Pixel centres are integers. A tight triangle box avoids traversing the
    // large empty areas between limbs and beyond the silhouette.
    for (let f = firstIndex; f < faces.length; f += 3) {
      const a = faces[f] - start,
        b = faces[f + 1] - start,
        c = faces[f + 2] - start
      const ax = x[a],
        ay = y[a],
        bx = x[b],
        by = y[b],
        cx = x[c],
        cy = y[c]
      const u0 = Math.ceil(Math.min(ax, bx, cx)),
        u1 = Math.floor(Math.max(ax, bx, cx))
      const v0 = Math.ceil(Math.min(ay, by, cy)),
        v1 = Math.floor(Math.max(ay, by, cy))
      if (u0 > u1 || v0 > v1) continue
      const ux = bx - ax,
        uy = by - ay,
        vx = cx - ax,
        vy = cy - ay
      const determinant = ux * vy - uy * vx
      if (Math.abs(determinant) < 1e-5) continue
      const du = vy / determinant,
        dv = -uy / determinant
      for (let j = v0; j <= v1; j++) {
        let s = ((u0 - ax) * vy - (j - ay) * vx) / determinant
        let t = ((j - ay) * ux - (u0 - ax) * uy) / determinant
        for (let i = u0; i <= u1; i++, s += du, t += dv) {
          if (s < 0 || t < 0 || s + t > 1) continue
          const depth = z[a] + s * (z[b] - z[a]) + t * (z[c] - z[a])
          const addr = j * size + i
          if (depth > front[addr]) front[addr] = depth
          if (depth < back[addr]) back[addr] = depth
        }
      }
    }
    for (let i = 0, k = first; i < n; i++, k += 7) {
      const dot = points[k + 3] * dx + points[k + 4] * dy + points[k + 5] * dz
      const j = Math.round(y[i]) * size + Math.round(x[i])
      const dzHit = dot >= 0 ? front[j] - z[i] : z[i] - back[j]
      const cosine = Math.abs(dot)
      // Project separation onto the normal so grazes do not darken folds
      // from the garment's own depth slope.
      const gap = dzHit * cosine
      if (gap > 0.0028)
        obscured[i] += (cosine * Math.min(1, (gap - 0.0028) / 0.0047)) / (1 + dzHit * 1.79)
      weight[i] += cosine
    }
  }
  // Reserve the fractional half of the material ID for the interpolated
  // obstruction. Integer garment IDs, poses and interleaved stride survive.
  for (let i = 0, k = first + 6; i < n; i++, k += 7) points[k] += (0.5 * obscured[i]) / weight[i]
}
