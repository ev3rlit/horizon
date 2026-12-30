import type { Mesh, Vec3 } from '@everlight/rendering/host'
import { earFlex } from './temples'

function ramp(t: number) {
  const u = Math.max(0, Math.min(1, t))
  return u * u * (3 - 2 * u)
}

// Local metres relative to the poll height. The same profile acts on the
// underlying face, its down and the features already posed by the eyelids.
function profile(x: number, y: number, z: number): Vec3 {
  const bridge = ramp((-z - 0.704) / 0.227)
  const cheek = ramp((-z - 0.592) / 0.194)
  const crown = ramp((y - 0.021) / 0.18)
  return [
    x * (1 - 0.14 * cheek + 0.016 * bridge),
    y - 0.077 * bridge - 0.022 * crown,
    z - 0.044 * bridge,
  ]
}

function adultShape(id: string, maturity: number, hornLength: number) {
  if (id.startsWith('eyes_')) {
    // Contract the whole lid/iris assembly in its own oblique cheek plane.
    // The lash line rises slightly towards the outside corner.
    return (x: number, y: number, z: number) => {
      const dx = Math.abs(x) - 0.137,
        dz = z + 0.714
      const u = 0.74 * dx + 0.673 * dz,
        d = 0.673 * dx - 0.74 * dz
      const along = 0.71 * u + 0.005,
        out = 0.69 * d - 0.001
      return profile(
        Math.sign(x) * (0.137 + 0.74 * along + 0.673 * out),
        0.029 + 0.595 * (y - 0.024) - 0.02 * u,
        -0.714 + 0.673 * along - 0.74 * out,
      )
    }
  }
  if (id.startsWith('ears_'))
    return (x: number, y: number, z: number, flex: number): Vec3 => {
      const [a, b, c] = profile(x, y, z)
      const d = (Math.abs(x) - 0.163) * flex
      return [a, b - 0.25 * d, c + 0.13 * d]
    }
  if (id.startsWith('ossicones_')) {
    const tip = id.startsWith('ossicones_tuft')
    return (x: number, y: number, z: number): Vec3 => {
      // Carry the scalp displacement through the first rings. Above
      // the socket the shaft and tuft grow independently of the face.
      const lift = tip ? 1 : ramp((y - 0.182) / 0.039)
      const [a, b, c] = profile(x, y, z)
      // Tuck the end into the smaller adult tuft without a hard lip.
      const radius = tip ? 0.88 : 1.16 - 0.44 * ramp((y - 0.22) / 0.027)
      const h = tip ? 0.26 + (y - 0.255) * 0.65 : y
      const splay = 0.135 * (h - 0.12)
      const height = y + maturity * (b - y + (h - b) * lift)
      const outward = Math.sign(x) * (0.076 + (Math.abs(x) - 0.076) * radius + splay)
      return [
        x + maturity * (a - x + (outward - a) * lift),
        height + (height - 0.125) * (hornLength - 1) * lift,
        z + maturity * (c - z + (-0.563 + (z + 0.563) * radius + splay - c) * lift),
      ]
    }
  }
  if (id === 'head_velvet' || id.startsWith('nose_')) {
    return (x: number, y: number, z: number) => {
      // The nostrils and the lip share a material and a mesh, separated
      // by a clear gap in rest height. Keep both seated on the nose pad.
      if (id === 'nose_nose') {
        if (y > -0.11) {
          const dx = Math.abs(x) - 0.054
          x += Math.sign(x) * 0.48 * dx
          y += 0.36 * (y + 0.074) + 0.18 * dx
          z += 0.14 * dx - 0.001
        } else {
          y -= 0.01 * (x / 0.078) ** 2
          z += 0.004 * (x / 0.078) ** 2
        }
      }
      return profile(x, y, z - 0.265 * (z + 0.931) * (1 - ramp((z + 0.89) / 0.06)))
    }
  }
  return profile
}

// Differentiate the shape in local space. Transform the tangent with the
// Jacobian and the normal with its cofactor, including at the curved bridge.
export function matureFace(mesh: Mesh, maturity: number, pollY: number, hornLength = 1): Mesh {
  const horns = mesh.id.startsWith('ossicones_')
  if (!maturity && (!horns || hornLength === 1)) return mesh
  const weight = horns ? 1 : maturity
  const shape = adultShape(mesh.id, maturity, hornLength)
  const positions = mesh.positions.slice(),
    normals = mesh.normals.slice(),
    tangents = mesh.tangents?.slice()
  const write = (v: Float32Array, i: number, x: number, y: number, z: number) => {
    const length = Math.sqrt(x * x + y * y + z * z) || 1
    v[i] = x / length
    v[i + 1] = y / length
    v[i + 2] = z / length
  }
  const h = 0.00001,
    k = weight / h,
    rest = 1 - weight
  for (let i = 0, j = 0; i < positions.length; i += 3, j += 4) {
    const x = positions[i],
      y = positions[i + 1] - pollY,
      z = positions[i + 2]
    const flex = earFlex(mesh, i / 3)
    const p = shape(x, y, z, flex)
    positions[i] += weight * (p[0] - x)
    positions[i + 1] += weight * (p[1] - y)
    positions[i + 2] += weight * (p[2] - z)
    const u = shape(x + h, y, z, flex),
      v = shape(x, y + h, z, flex),
      w = shape(x, y, z + h, flex)
    const a = rest + k * (u[0] - p[0]),
      b = k * (u[1] - p[1]),
      c = k * (u[2] - p[2])
    const d = k * (v[0] - p[0]),
      e = rest + k * (v[1] - p[1]),
      f = k * (v[2] - p[2])
    const g = k * (w[0] - p[0]),
      l = k * (w[1] - p[1]),
      m = rest + k * (w[2] - p[2])
    const nx = normals[i],
      ny = normals[i + 1],
      nz = normals[i + 2]
    write(
      normals,
      i,
      (e * m - f * l) * nx + (l * c - m * b) * ny + (b * f - c * e) * nz,
      (f * g - d * m) * nx + (m * a - g * c) * ny + (c * d - a * f) * nz,
      (d * l - e * g) * nx + (g * b - l * a) * ny + (a * e - b * d) * nz,
    )
    if (tangents) {
      const tx = tangents[j],
        ty = tangents[j + 1],
        tz = tangents[j + 2]
      write(tangents, j, a * tx + d * ty + g * tz, b * tx + e * ty + l * tz, c * tx + f * ty + m * tz)
    }
  }
  return { ...mesh, positions, normals, tangents, upload: 'immediate' }
}
