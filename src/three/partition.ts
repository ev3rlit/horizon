import type { Vec3 } from '../../packages/engine/src/world'

// Split once at generation time. Frustum culling is then performed on
// tight groups in each pass, including the virtual reflection camera.
export function partition<T extends { center: Vec3 }>(rows: T[], limit: number): T[][] {
  if (!rows.length) return []
  if (!Number.isInteger(limit) || limit <= 0) throw new RangeError('배치 크기는 양의 정수여야 합니다.')
  if (rows.length <= limit) return [rows]
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (const {
    center: [x, , z],
  } of rows) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    z0 = Math.min(z0, z)
    z1 = Math.max(z1, z)
  }
  const axis = x1 - x0 > z1 - z0 ? 0 : 2
  const sorted = rows.toSorted((a, b) => a.center[axis] - b.center[axis])
  const mid = sorted.length >> 1
  return [...partition(sorted.slice(0, mid), limit), ...partition(sorted.slice(mid), limit)]
}
