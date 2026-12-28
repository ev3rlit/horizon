import { extent, type Land } from './land'
import { meadow, mulchLayer } from './planting'
import { lift, toSurvey, valley, mapStretch, grade } from './watershed'
import { area, batch } from './ribbons'
import type { ReceiverVolume } from './receivers'
import type { Pose } from './camera'

// The projection of a mulched patch can miss the eye but still cover the
// light. Keep those roots in the same buffer after the colour prefix.
// This is an enclosure of the entire shape, independent of wind phase.
const width = mulchLayer.step * batch
const half = width * 0.5
// Longest dry strand (.163 × 1.19 m) and lateral bow fit inside
// .21 m. Green leaves are shorter even at maximum wind strength.
export const drift = 0.245
const radius = half + drift
const reach = mulchLayer.to + 0.016
function envelope(values: Float16Array, x: number, z: number, span: number) {
  const u = Math.ceil(x + span),
    v = Math.ceil(z + span)
  let high = -Infinity,
    low = Infinity,
    cover = 0
  for (let j = Math.floor(z - span); j <= v; j++)
    for (let i = Math.floor(x - span); i <= u; i++) {
      const k = (((i + extent / 2) & (extent - 1)) + ((j + extent / 2) & (extent - 1)) * extent) * 4
      high = Math.max(high, values[k])
      low = Math.min(low, values[k])
      cover = Math.max(cover, values[k + 3])
    }
  return { low, high, cover }
}
export const groundBounds = (land: Land) => {
  if (land.data.length !== extent * extent * 4) return null
  const values = new Float16Array(land.data.buffer, land.data.byteOffset, land.data.length)
  return (x: number, z: number, span: number) => {
    const r = span + 0.022
    if (Math.max(Math.abs(x), Math.abs(z)) + r <= valley) return envelope(values, x, z, r)
    const { u, v } = toSurvey(x, z)
    const { low, high, cover } = envelope(values, u, v, r * mapStretch)
    const y = lift(x, z),
      padding = r * grade + 0.008
    return { low: low + y - padding, high: high + y + padding, cover }
  }
}
export function bedDraw(
  land: Land,
  pose: Pose,
  source: { data: Float32Array; cast: number },
  receives?: ReceiverVolume,
) {
  const bounds = groundBounds(land)
  const { data, cast } = source
  const total = (data.length / 4) * area
  if (!bounds || cast !== total || Math.max(Math.abs(pose.x), Math.abs(pose.z)) > 32760)
    return { ...source, visible: total }
  const eye = land.height(pose.x, pose.z) + pose.height
  const sa = Math.sin(pose.yaw),
    ca = Math.cos(pose.yaw),
    cp = Math.cos(pose.pitch),
    sp = Math.sin(pose.pitch)
  const ty = Math.tan(meadow.fov / 2),
    tx = (ty * 16) / 9
  const alongPad = radius * (Math.abs(sa) + Math.abs(ca))
  const visible: number[] = [],
    shadow: number[] = []
  for (let i = 0; i < data.length; i += 4) {
    const gx = data[i],
      gz = data[i + 1]
    const x = gx * mulchLayer.step + half,
      z = gz * mulchLayer.step + half
    const dx = x - pose.x,
      dz = z - pose.z
    const { low, high } = bounds(x, z, radius)
    const distX = Math.max(0, Math.abs(dx) - half)
    const distZ = Math.max(0, Math.abs(dz) - half)
    const distY = Math.max(0, eye - high - 0.09, low - eye - 0.09)
    if (distX * distX + distY * distY + distZ * distZ > reach * reach) continue
    // Include leaf fold, raised green tip, relief noise and filtering error.
    const y0 = low - eye - 0.12,
      y1 = high - eye + 0.22
    const center = (y0 + y1) / 2,
      pad = (y1 - y0) / 2
    const forward = dx * sa + dz * ca
    const distance = forward * cp + center * sp
    const depth = distance + Math.abs(cp) * alongPad + Math.abs(sp) * pad
    const inside =
      depth > 0 &&
      Math.abs(dx * ca - dz * sa) <= tx * depth + alongPad &&
      Math.abs(center * cp - forward * sp) <= ty * depth + Math.abs(sp) * alongPad + Math.abs(cp) * pad
    if (!inside && receives && !receives(dx, center, dz, Math.hypot(radius, radius, pad))) continue
    ;(inside ? visible : shadow).push(gx, gz, 0, 0)
  }
  const rows = new Float32Array(visible.length + shadow.length)
  rows.set(visible)
  rows.set(shadow, visible.length)
  return { data: rows, cast: (rows.length / 4) * area, visible: (visible.length / 4) * area }
}
