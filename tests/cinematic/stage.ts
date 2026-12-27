/** A small articulated calibration rig. All moving geometry and sockets share a single 60 Hz sample. */
import { portrait, rowWorld } from '../../packages/rendering/tests/gpu/camera.world'
import { toRenderCamera, type Pose } from '../../packages/engine/src/camera/index.js'
import type { Instance, RenderWorld, ViewCamera } from '../../packages/rendering/src/host'
const base = rowWorld()
const fixed = base.instances.filter((i) => i.id !== 'red' && !i.id.startsWith('rod'))
export function cameraFor(pose: Pose): ViewCamera {
  const { aperture, shutter, iso, focus } = portrait
  return { ...toRenderCamera(pose), aperture, shutter, iso, focus }
}
export function worldAt(tick: number): RenderWorld {
  const x = 0.25 * Math.sin((tick * Math.PI) / 360)
  const swing = Math.sin((tick * Math.PI) / 36) * 0.2
  const hinge = (Math.min(1, Math.max(0, (tick - 4800) / 480)) * Math.PI) / 2
  const parts: Instance[] = [
    { id: 'red', mesh: 'ball', surface: 'red', position: [x, 1.55, 0], scale: [0.54, 0.54, 0.54] },
    { id: 'chest', mesh: 'box', surface: 'pale', position: [x, 1, 0], scale: [0.46, 0.59, 0.31] },
    {
      id: 'cart',
      mesh: 'box',
      surface: 'blue',
      position: [x + 0.6, 0.18, 0],
      scale: [1.62, 0.36, 0.65],
    },
    {
      id: 'panel',
      mesh: 'box',
      surface: 'dark',
      position: [-1.2 + 0.7 * Math.cos(hinge), 1.1, 1 - 0.7 * Math.sin(hinge)],
      scale: [1.4, 2.2, 0.07],
      rotation: [0, Math.sin(hinge / 2), 0, Math.cos(hinge / 2)],
    },
  ]
  for (const sign of [-1, 1]) {
    const a = sign * swing
    parts.push({
      id: sign === 1 ? 'right' : 'left',
      mesh: 'box',
      surface: 'dark',
      position: [x + sign * 0.33, 0.94, 0],
      scale: [0.16, 0.48, 0.16],
      rotation: [Math.sin(a), 0, 0, Math.cos(a)],
    })
  }
  return { ...base, revision: 1 + tick, instances: [...fixed, ...parts] }
}
