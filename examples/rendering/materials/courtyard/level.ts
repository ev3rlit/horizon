/** Dimensions in metres. A pose carries its own framing, not an animation. */
export type Pose = { x: number; z: number; yaw: number; pitch: number }
export const views: Record<string, Pose> = {
  안뜰: { x: 2.65, z: 4.85, yaw: -0.302, pitch: 0.025 },
  벽돌: { x: -2.25, z: -4.05, yaw: 0.3, pitch: -0.04 },
  '나무 상자': { x: 3.04, z: -1.6, yaw: 0.85, pitch: -0.35 },
  철문: { x: 0.42, z: -3.65, yaw: -0.24, pitch: -0.12 },
  석재: { x: -0.6, z: 2.9, yaw: 0.13, pitch: -0.82 },
  천막: { x: -4.12, z: -1.05, yaw: -0.18, pitch: 0.34 },
  '화단 흙': { x: 5.25, z: -1.1, yaw: Math.PI / 2, pitch: -0.86 },
  토분: { x: 3.14, z: -3.95, yaw: 0, pitch: -0.912 },
  귤나무: { x: 0.79, z: 2.34, yaw: Math.atan2(-2.43 - 0.79, 2.34 - 6.04), pitch: 0.012 },
  '잎과 열매': { x: -2.46, z: 4.05, yaw: Math.PI, pitch: 0.67 },
}
export type Block = [x: number, z: number, halfWidth: number, halfDepth: number]
export const bounds = { x: 7.5, near: -6, far: 7 }
export const stops = Object.keys(views)
export function stopForKey(key: string | null) {
  return key && /^[0-9]$/.test(key) ? stops[(Number(key) + 9) % 10] : stops[0]
}
export const closeups: Record<string, Pose> = {
  문고리: { x: 0.38, z: -5.05, yaw: -0.218, pitch: -0.451 },
  랜턴: { x: 1.73, z: -4.55, yaw: 0.373, pitch: 0.172 },
}
export function stopForLink(key: string | null) {
  return key === 'handle' ? '문고리' : key === 'lantern' ? '랜턴' : stopForKey(key)
}
export const start = (name = stops[0]) => ({ ...(views[name] ?? closeups[name]) })
export const eyeHeight = 1.58
export function turn(p: Pose, x: number, y: number) {
  p.yaw += x
  p.pitch = Math.max(-1.35, Math.min(1.25, p.pitch + y))
}
/** Resolve one axis at a time so the visitor slides along a plinth instead of sticking to it. */
export function walk(
  p: Pose,
  blocks: Block[],
  forward: number,
  right: number,
  dt: number,
  fast = false,
) {
  const speed =
    ((fast ? 4.7 : 2.55) * Math.min(0.1, Math.max(dt, 0))) / Math.max(1, Math.hypot(forward, right))
  const dx = (Math.sin(p.yaw) * forward + Math.cos(p.yaw) * right) * speed
  const dz = (-Math.cos(p.yaw) * forward + Math.sin(p.yaw) * right) * speed
  const r = 0.29
  const free = (x: number, z: number) =>
    Math.abs(x) < bounds.x - r &&
    z > bounds.near + r &&
    z < bounds.far - r &&
    !blocks.some(([cx, cz, w, d]) => Math.abs(x - cx) < w + r && Math.abs(z - cz) < d + r)
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12))
  for (let i = 0; i < steps; i++) {
    if (free(p.x + dx / steps, p.z)) p.x += dx / steps
    if (free(p.x, p.z + dz / steps)) p.z += dz / steps
  }
}
export function approach(value: number, target: number, seconds: number) {
  const k = target > value ? 0.64 : 0.33
  return value + Math.sign(target - value) * Math.min(Math.abs(target - value), k * seconds)
}
