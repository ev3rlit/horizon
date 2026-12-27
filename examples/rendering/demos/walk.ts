import { lookAt, rotate } from '@everlight/rendering/host'
import type { Demo, Frame, Input, Vec3 } from './spec'

type View = Pick<Frame, 'eye' | 'target' | 'fov'>
const { atan2, cos, sin, hypot, min, max } = Math

/** Cast from the displayed camera, including its zoom and the actual canvas aspect. */
export function pointerRay(pointer: NonNullable<Input['pointer']>, fallback: View) {
  const { eye, target, fov = 0.83 } = pointer.camera ?? fallback
  const k = Math.tan(fov / 2)
  const direction = rotate(lookAt(eye, target), [
    (2 * pointer.x - 1) * k * (pointer.aspect ?? 16 / 9),
    (1 - 2 * pointer.y) * k,
    -1,
  ])
  return { eye, direction }
}

/** Express a shot in the gallery convention, yaw zero along -Z. */
export function angles(eye: Vec3, target: Vec3) {
  const dx = target[0] - eye[0],
    dy = target[1] - eye[1],
    dz = target[2] - eye[2]
  return { yaw: atan2(dx, -dz), pitch: atan2(dy, hypot(dx, dz)) }
}

/** Resolve camera-relative input. Walkers ignore pitch and cannot fly. */
export function motion(input: Input, speed: number, fly = false) {
  const { keys, dt, look } = input
  const axis = (positive: string, negative: string) => +keys.has(positive) - +keys.has(negative)
  const yaw = (look?.[0] ?? 0) + dt * 1.18 * axis('ArrowRight', 'ArrowLeft')
  const pitch = (look?.[1] ?? 0) + dt * axis('ArrowUp', 'ArrowDown')
  const across = axis('KeyD', 'KeyA')
  const forward = axis('KeyW', 'KeyS')
  const lift = fly ? axis('KeyE', 'KeyQ') : 0
  const length = hypot(across, forward, lift)
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight')
  const stride = (speed * dt * (sprint ? 2.5 : 1)) / max(1, length)
  return {
    moving: length > 0,
    turning: !!(yaw || pitch),
    turn(from: ReturnType<typeof angles>) {
      return { yaw: from.yaw + yaw, pitch: max(-1.55, min(1.55, from.pitch + pitch)) }
    },
    move({ yaw, pitch }: ReturnType<typeof angles>): Vec3 {
      const ahead = fly ? forward * cos(pitch) : forward
      return [
        stride * (cos(yaw) * across + sin(yaw) * ahead),
        stride * (lift + (fly ? forward * sin(pitch) : 0)),
        stride * (sin(yaw) * across - cos(yaw) * ahead),
      ]
    },
  }
}

/** Keep the target clear of the eye even when looking straight down a slope. */
export function aim(eye: Vec3, { yaw, pitch }: ReturnType<typeof angles>): Vec3 {
  return [eye[0] + sin(yaw) * cos(pitch), eye[1] + sin(pitch), eye[2] - cos(yaw) * cos(pitch)]
}

// Before taking control of the camera these pairs drive the original demo.
const actorKeys: Record<number, string[]> = {
  1: ['KeyW', 'KeyS'],
  3: ['KeyA', 'KeyD'],
  9: ['KeyA', 'KeyD'],
}
const cameraActions = new Set(['돌아보기', '근접·전체', '접합부 확대', '발 확대', '카메라 이동'])

/** Run the original scene every tick and take over its view only on manual input. */
export function explore(demo: Demo): (input: Input) => Frame {
  const step = demo.create()
  const reserved = actorKeys[demo.id] ?? []
  const flightKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE'].filter(
    (key) => !reserved.includes(key),
  )
  let free: View | undefined
  let displayed: View | undefined
  let zoom = 0
  return (input) => {
    if (input.pointer && displayed)
      input = { ...input, pointer: { ...input.pointer, camera: displayed } }
    const reset = input.keys.has('KeyK')
    const control = demo.navigation ? undefined : motion(input, 2.7, true)
    const flying =
      control && !reset && (free || control.turning || flightKeys.some((key) => input.keys.has(key)))
    if (flying && reserved.some((key) => input.keys.has(key))) {
      const keys = new Set(input.keys)
      for (const key of reserved) keys.delete(key)
      input = { ...input, keys }
    }
    let frame = step(input)
    if (reset || (frame.cut && !demo.navigation) || cameraActions.has(input.action ?? '')) {
      free = undefined
      zoom = 0
    } else if (flying && control) {
      if (!free || control.turning || control.moving) {
        const { eye, target } = free ?? displayed ?? frame
        const facing = control.turn(angles(eye, target))
        const [dx, dy, dz] = control.move(facing)
        const next: Vec3 = [eye[0] + dx, max(0.15, eye[1] + dy), eye[2] + dz]
        free = { eye: next, target: aim(next, facing) }
      }
      frame = { ...frame, ...free }
    }
    zoom = max(-0.7, min(1.7, zoom + (input.zoom ?? 0)))
    if (zoom) {
      const source = frame.scene?.camera.fov ?? frame.fov ?? 0.83
      const fov = max(0.15, min(1.55, 2 * Math.atan(Math.tan(source / 2) * Math.exp(-zoom))))
      const scene = frame.scene
      frame = {
        ...frame,
        fov,
        ...(scene ? { scene: { ...scene, camera: { ...scene.camera, fov } } } : {}),
      }
    }
    displayed = { eye: frame.eye, target: frame.target, fov: frame.fov }
    return frame
  }
}
