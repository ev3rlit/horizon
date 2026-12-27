/** A fixture-specific CPU oracle. Use the closed form of the test rail and
 * a dense arc-length table, not the engine's adaptive polyline or camera solver. */
import { readFileSync } from 'node:fs'
const fixture = JSON.parse(
  readFileSync(
    new URL('../../../docs/features/cinematic-engine/fixtures/02/scene.json', import.meta.url),
  ),
)
const samples = 16384
const degrees = 180 / Math.PI
function cubic(t) {
  const a = t * (1 - t)
  return [2.55 * a * (2 * t - 1), 1.5 * a, 8 - 3 * a]
}
function distance(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}
const arc = new Float64Array(samples + 1)
for (let i = 1; i <= samples; i++)
  arc[i] = arc[i - 1] + distance(cubic((i - 1) / samples), cubic(i / samples))
function rail(t) {
  const s = t * t * (3 - 2 * t) * arc[samples]
  let left = 0,
    right = samples
  while (left + 1 < right) {
    const i = (left + right) >>> 1
    if (arc[i] < s) left = i
    else right = i
  }
  return cubic((left + (s - arc[left]) / (arc[right] - arc[left])) / samples)
}
// The reference lens has world-up and no roll. A forward-vector check alone
// would accept an upside-down camera. Derive yaw and elevation from the rail.
function rotationError(actual, [x, y, z]) {
  const yaw = Math.atan2(x, z) / 2
  const pitch = -Math.atan2(y, Math.hypot(x, z)) / 2
  const reference = [
    Math.cos(yaw) * Math.sin(pitch),
    Math.sin(yaw) * Math.cos(pitch),
    -Math.sin(yaw) * Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  ]
  if (actual.length !== 4 || Math.abs(Math.hypot(...actual) - 1) > 1e-6) return Infinity
  const dot = reference.reduce((s, v, i) => s + actual[i] * v, 0)
  return 2 * Math.acos(Math.min(1, Math.abs(dot))) * degrees
}
function deflection([x, y, z, w], [ex, ey, ez], anchor) {
  const dir = [-2 * (x * z + y * w), 2 * (x * w - y * z), 2 * (x * x + y * y) - 1]
  const target = [anchor - ex, 1 - ey, -ez]
  const cosine =
    dir.reduce((s, v, i) => s + v * target[i], 0) / (Math.hypot(...target) * Math.hypot(...dir))
  return Math.acos(Math.min(1, Math.max(-1, cosine)))
}
export function optics(rows, seek) {
  let peakPositionMm = 0,
    peakAimDeg = 0,
    peakRotationDeg = 0,
    peakFovDeg = 0,
    peakCenterPx = 0
  const issues = []
  for (const { trace, pose } of rows) {
    const { frame } = trace
    const section = fixture.sections.find((s) => frame >= s.span[0] && frame < s.span[1])
    if (
      !section ||
      section.id !== trace.section ||
      section.rig !== trace.rig ||
      trace.tick !== Math.floor((frame * 5) / 2)
    ) {
      issues.push([frame, 'section or tick'])
      continue
    }
    const committed = 0.25 * Math.sin((trace.tick * Math.PI) / 360)
    const target = seek ? 0.25 * Math.sin((frame * Math.PI) / 144) : committed
    const offset = section.id === 'tracking' ? rail((frame - 2112) / 480) : [0, 0, frame < 1080 ? 6 : 8]
    const predicted = [target + offset[0], 1 + offset[1], offset[2]]
    const error = 1000 * distance(pose.position, predicted)
    const aim = deflection(pose.rotation, pose.position, target) * degrees
    const rotation = rotationError(pose.rotation, offset)
    const fov = Math.abs(pose.lens.verticalRad - 2 * Math.atan(0.5)) * degrees
    const pixels =
      (300 * Math.tan(deflection(pose.rotation, pose.position, committed))) /
      Math.tan(pose.lens.verticalRad / 2)
    if (
      ![error, aim, rotation, fov, pixels].every(Number.isFinite) ||
      rotation > 0.01 ||
      error > 1 ||
      aim > 0.01 ||
      fov > 0.001 ||
      (pixels * 1080) / 600 > 1 ||
      pose.lens.kind !== 'perspective' ||
      pose.lens.nearM !== 0.1 ||
      pose.lens.farM !== 1000
    )
      issues.push([frame, 'pose or projection'])
    peakPositionMm = Math.max(error, peakPositionMm)
    peakAimDeg = Math.max(aim, peakAimDeg)
    peakRotationDeg = Math.max(rotation, peakRotationDeg)
    peakFovDeg = Math.max(fov, peakFovDeg)
    peakCenterPx = Math.max(pixels, peakCenterPx)
  }
  return {
    samples: rows.length,
    peakPositionMm,
    peakRotationDeg,
    peakAimDeg,
    peakFovDeg,
    peakCenterPx,
    peakCenterAt1080Px: (peakCenterPx * 1080) / 600,
    issues,
  }
}
