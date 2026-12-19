// Project the highest foreground sample along each azimuth. The eye is
// tied to the high-resolution function, not either candidate mesh. This
// keeps the error due to moving the camera out of the shape comparison.
import { heightAt, surfaceAt } from 'everlight-engine/core'

export function foreground(world, grid, mesh, marks, clearance = 28) {
  const level = world.water?.level ?? -Infinity
  const fine = (x, z) => Math.max(level, heightAt(world, x, z, 0.125, grid))
  const coarse = (x, z) => Math.max(level, surfaceAt(mesh, x, z))
  const width = 1440,
    height = 600,
    columns = 240
  const radii = { first: 2, last: 64, step: 0.25 }
  const errors = []
  const summary = (values) => {
    values.sort((a, b) => a - b)
    const n = values.length
    const rms = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / n)
    return { n, rms, p95: values[Math.ceil(n * 0.95) - 1], max: values[n - 1] }
  }
  const sites = marks.map(({ id, eye: [x, y, z], target, fov }) => {
    const base = fine(x, z) + clearance
    const yaw = Math.atan2(target[0] - x, target[2] - z)
    const pitch = Math.atan2(target[1] - y, Math.hypot(target[0] - x, target[2] - z))
    const half = (fov * Math.PI) / 360
    const focal = height / (2 * Math.tan(half))
    const local = []
    for (let i = 0; i < columns; i++) {
      const angle = Math.atan((((i + 0.5) * width) / columns - width / 2) / focal)
      const dx = Math.sin(yaw + angle),
        dz = Math.cos(yaw + angle)
      let a = -Infinity,
        b = -Infinity
      for (let r = radii.first; r <= radii.last; r += radii.step) {
        const u = x + r * dx,
          v = z + r * dz
        a = Math.max(a, (fine(u, v) - base) / r)
        b = Math.max(b, (coarse(u, v) - base) / r)
      }
      const project = (slope) => {
        const elevation = Math.atan(slope / Math.cos(angle)) - pitch
        return focal * Math.tan(Math.max(-half, Math.min(half, elevation)))
      }
      const error = Math.abs(project(a) - project(b))
      local.push(error)
      errors.push(error)
    }
    return { id, x, z, base, fov, yaw, pitch, ...summary(local) }
  })
  return { width, height, columns, radii, sites, ...summary(errors) }
}
