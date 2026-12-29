import { deriveTangents, type Mesh } from '@everlight/rendering/host'

// The same cheek frame as portrait.eye, in eye radii. The upper lid travels
// farther than the lower lid. They meet a little below the centre of the iris.
const crease = (u: number) => -0.19 + 0.17 * u * u + 0.035 * u
const slope = (u: number) => 0.34 * u + 0.035
const along = 0.74,
  out = 0.673
const basis = along * along + out * out

export function bindEyelids(mesh: Mesh, neckLength: number, eyeSize: number) {
  if (!/^eyes_(brow|line|iris|eye|pupil|glint)$/.test(mesh.id)) return
  const radius = eyeSize / 1000
  const centre = (1699 + neckLength - 565) / 1000
  const { positions: p, normals: n, uvs } = mesh
  const skin = mesh.id === 'eyes_brow',
    rim = mesh.id === 'eyes_line'
  const size = radius * basis
  const tangent = mesh.tangents ?? deriveTangents(mesh)
  const coords = new Float32Array(p.length)
  const lashes = new Uint8Array(p.length / 3)
  // Each eye has one rim sheet followed by three tubes. Read their UV starts
  // so the same attachment points work at preview and full tessellation.
  let patch = -1
  for (let i = 0, t = 0; i < p.length; i += 3, t += 2) {
    const x = Math.abs(p[i]) - 0.137,
      z = p[i + 2] + 0.714
    coords[i] = (along * x + out * z) / size
    coords[i + 1] = (p[i + 1] - centre) / radius
    coords[i + 2] = (out * x - along * z) / size
    if (rim && uvs && uvs[t] === 0 && uvs[t + 1] === 0) patch++
    if (patch >= 0) lashes[i / 3] = patch % 4
  }
  return (blink: number): Mesh => {
    if (blink <= 0) return mesh
    const b = Math.min(1, blink)
    const positions = p.slice()
    const normals = skin || rim ? n.slice() : n
    const tangents = skin || rim ? tangent.slice() : tangent
    // Withdraw the glossy layers under the advancing skin. The iris stays
    // round, and the catchlights disappear behind the upper lid.
    const retreat = 0.12 * b + (mesh.id === 'eyes_glint' ? 0.32 * b * b : 0)
    for (let i = 0; i < p.length; i += 3) {
      const side = Math.sign(p[i])
      const u = coords[i],
        v = coords[i + 1],
        d = coords[i + 2]
      let dy = 0,
        depth = -retreat
      // Differential of the lid motion in cheek coordinates (u, v, depth).
      let vu = 0,
        vv = 1,
        du = 0,
        dv = 0,
        dd = 1
      if (skin) {
        const y = v - b * crease(u)
        const t = Math.min(1, Math.max(0, (b + 0.74 * Math.abs(y) + 0.24 * u * u - 0.58) / 0.42))
        const height = 0.38 * Math.min(1, 3 * b)
        const cap = 1 - (u / 1.49) ** 2 - (v / 1.41) ** 2
        const rise = height * t * t * (3 - 2 * t)
        const edge = (height * cap * 6 * t * (1 - t)) / 0.42
        depth = rise * cap
        dv = (-2 * rise * v) / 1.41 ** 2 + edge * 0.74 * Math.sign(y)
        du = (-2 * rise * u) / 1.49 ** 2 + edge * (0.48 * u - 0.74 * Math.sign(y) * b * slope(u))
      } else if (rim) {
        const lash = lashes[i / 3]
        if (lash) {
          const root = 0.48 + (lash - 1) * 0.16
          const lift = 1.25 - root
          dy = b * (crease(root) - lift - 0.96 * (u - root))
          depth = b * (0.46 - 0.19 * root * root)
          vu = -0.96 * b
        } else {
          dy = b * (crease(u) - 0.944 * v)
          depth = b * (0.55 - 0.2 * u * u - 0.76 * d - 0.25 * (1 - b) * (1 - v * v))
          vu = b * slope(u)
          vv -= 0.944 * b
          du = -0.4 * u * b
          dv = 0.5 * b * (1 - b) * v
          dd -= 0.76 * b
        }
      }
      positions[i] += side * out * depth * radius
      positions[i + 1] += dy * radius
      positions[i + 2] -= along * depth * radius
      if (normals === n) continue
      // Inverse transpose of the triangular differential preserves the fold.
      const nd = (side * out * n[i] - along * n[i + 2]) / dd
      const nv = (n[i + 1] - dv * nd) / vv
      const nu = side * along * n[i] + out * n[i + 2] - vu * nv - du * nd
      const nx = side * (along * nu + out * nd),
        ny = nv * basis,
        nz = out * nu - along * nd
      const length = Math.hypot(nx, ny, nz)
      normals[i] = nx / length
      normals[i + 1] = ny / length
      normals[i + 2] = nz / length

      // Carry the existing tangent along the same fold without rebuilding the UV frame.
      const j = (i / 3) * 4
      const tu = (side * along * tangent[j] + out * tangent[j + 2]) / basis
      const tv = vu * tu + vv * tangent[j + 1]
      const td =
        du * tu + dv * tangent[j + 1] + (dd * (side * out * tangent[j] - along * tangent[j + 2])) / basis
      const tx = side * (along * tu + out * td),
        tz = out * tu - along * td
      const scale = Math.hypot(tx, tv, tz)
      tangents[j] = tx / scale
      tangents[j + 1] = tv / scale
      tangents[j + 2] = tz / scale
    }
    return { ...mesh, positions, normals, tangents, upload: 'immediate' }
  }
}
