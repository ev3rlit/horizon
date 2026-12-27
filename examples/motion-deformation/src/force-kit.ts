import * as T from 'three'
import { mesh, mount, V, type Palette } from './arm-kit'
import { fabric } from './force-physics'
import type { Flow } from 'everlight-engine/field'
import type { Control } from './types'

export const trigger = (key: string, label: string, hint: string): Control => ({
  key,
  label,
  hint,
  action: true,
  min: 0,
  max: 1000000,
  step: 1,
  initial: 0,
})
export const tau = Math.PI * 2
export const radians = (degrees: number) => (degrees * Math.PI) / 180
export const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max))

/** Batch graduation marks and small parts that share a material and picking identity. */
export function repeats(
  parent: T.Object3D,
  geo: T.BufferGeometry,
  material: T.Material,
  count: number,
  name: string,
  place: (thing: T.Object3D, i: number) => void,
  key?: string,
) {
  const objects = new T.InstancedMesh(geo, material, count)
  const at = new T.Object3D()
  for (let i = 0; i < count; i++) {
    place(at, i)
    at.updateMatrix()
    objects.setMatrixAt(i, at.matrix)
  }
  objects.name = name
  objects.receiveShadow = true
  if (key) objects.userData.control = key
  return mount(parent, objects)
}

export function gauge(root: T.Object3D, p: Palette, control: string) {
  const arrow = mount(root, new T.Group())
  mesh(
    arrow,
    new T.ConeGeometry(0.08, 0.14, 18),
    p.orange,
    '힘의 방향',
    [0, -0.33, 0],
    control,
  ).rotation.z = Math.PI
  mesh(
    arrow,
    new T.CylinderGeometry(0.026, 0.026, 0.28, 12),
    p.ivory,
    '힘의 크기',
    [0, -0.14, 0],
    control,
  )
  return arrow
}

/** A woven stripe and selvage use the same moving particles as the shaded fabric. */
export function sail(width: number, height: number, control: string, small = false) {
  const state = fabric(width, height, 6, 7)
  const { cols, rows } = state
  const group = new T.Group()
  const geo = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array(state.points.length * 3), 3).setUsage(
    T.DynamicDrawUsage,
  )
  const colors = new T.BufferAttribute(new Float32Array(state.points.length * 3), 3)
  state.points.forEach((_, i) => {
    const row = Math.floor(i / (cols + 1)),
      col = i % (cols + 1)
    const color = new T.Color(
      row === rows - 1
        ? 0xffe7ad
        : small
          ? col === 0 || col === cols
            ? 0x0a5363
            : 0x13b9b0
          : col === 0 || col === cols
            ? 0xda5729
            : 0xfb8a43,
    )
    colors.setXYZ(i, color.r, color.g, color.b)
  })
  geo.setIndex(state.corners)
  geo.setAttribute('position', pos)
  geo.setAttribute('color', colors)
  const canvas = mesh(
    group,
    geo,
    new T.MeshStandardMaterial({ side: T.DoubleSide, roughness: 0.91, vertexColors: true }),
    '직물 · 가장자리',
    [0, 0, 0],
    control,
  )
  canvas.frustumCulled = false
  const lattice = mesh(
    group,
    geo,
    new T.MeshBasicMaterial({ wireframe: true, color: 0xfff3bc, transparent: true, opacity: 0.7 }),
    '직물 · 신장과 전단',
    [0, 0, 0],
    control,
  )
  lattice.frustumCulled = lattice.visible = lattice.castShadow = false
  lattice.raycast = () => {}
  function refresh() {
    state.points.forEach((q, i) => {
      if (!small) {
        pos.setXYZ(i, ...q.position)
        return
      }
      // Map the free sheet to the saddle seam. Keep the center over the back and
      // let the unsupported edges hang at either side of the rib cage.
      const [x, y, z] = q.position
      const edge = Math.min(1, Math.abs(x) / 0.39)
      const drape = 0.24 * edge ** 2
      const lift = 0.11 + y * 0.25 - z * 0.97
      const clearance = 0.055 - 0.07 * Math.max(0, -y - 0.45)
      pos.setXYZ(i, x * 0.89, Math.max(clearance, lift) - drape, 0.2 + y * 0.97 + z * 0.25)
    })
    pos.needsUpdate = true
    geo.computeVertexNormals()
    geo.computeBoundingSphere()
  }
  refresh()
  return {
    root: group,
    state,
    lattice,
    reset() {
      state.reset()
      refresh()
    },
    step(dt: number, speed: number | Flow, accel: number, pin = true) {
      if (dt <= 0) return
      state.step(speed, clamp(accel, -45, 45), pin)
      refresh()
    },
  }
}

/** Attach the centered top seam to a moving animal socket. Inputs are local m/s and m/s². */
export function createCape() {
  const panel = sail(0.78, 0.94, 'wind', true)
  const root = new T.Group()
  // The cape trails behind the shoulder, pitched away from the flank.
  panel.root.position.copy(V(0, 0.015, 0))
  root.add(panel.root)
  return {
    root,
    reset: panel.reset,
    tipDeflection: () => panel.state.points.at(-1)!.position[2],
    step(dt: number, wind: number, acceleration: number) {
      panel.step(dt, -clamp(wind, -9, 9), acceleration)
    },
  }
}
