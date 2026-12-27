/** Construction primitives shared by the pressure rig, twist lathe and gripper. */
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export type Pt = [number, number, number]
export const Y = new T.Vector3(0, 1, 0)
export const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
export const rad = Math.PI / 180
export const paint = (color: number, metalness = 0.15, roughness = 0.38) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })
export const palette = () => ({
  enamel: paint(0x167570, 0.32),
  dark: paint(0x183638, 0.45),
  brass: paint(0xd2964d, 0.55),
  rim: paint(0xd9e2d7, 0.42),
  rubber: paint(0x152329, 0, 0.85),
  ivory: paint(0xffedc7),
  orange: paint(0xe9692a, 0.2),
  ink: new T.MeshBasicMaterial({ color: 0x8efbed, depthTest: false, depthWrite: false }),
  mark: new T.MeshBasicMaterial({ color: 0xffb834, depthTest: false, depthWrite: false }),
})
export type Palette = ReturnType<typeof palette>
export function mount<T extends T3>(p: T3, child: T, at: Pt = [0, 0, 0]) {
  p.add(child)
  child.position.set(...at)
  return child
}
type T3 = T.Object3D
export function mesh(
  root: T3,
  geo: T.BufferGeometry,
  material: T.Material,
  name: string,
  at: Pt,
  control?: string,
) {
  const m = mount(root, new T.Mesh(geo, material), at)
  m.name = name
  if (control) m.userData.control = control
  m.castShadow = m.receiveShadow = material.depthTest
  if (!material.depthTest) m.renderOrder = 10
  return m
}
export const box = (p: T3, m: T.Material, d: Pt, a: Pt, name: string, key?: string) =>
  mesh(p, new RoundedBoxGeometry(...d, 2, Math.min(0.045, Math.min(...d) * 0.26)), m, name, a, key)
export const cyl = (p: T3, m: T.Material, r: number, h: number, a: Pt, name: string, key?: string) =>
  mesh(p, new T.CylinderGeometry(r, r, h, 32), m, name, a, key)
export const disc = (p: T3, m: T.Material, r: number, h: number, a: Pt, name: string, key?: string) => {
  const d = cyl(p, m, r, h, a, name, key)
  d.rotation.x = Math.PI / 2
  return d
}
export const dot = (p: T3, m: T.Material, r: number, a: Pt, name: string, key?: string) =>
  mesh(p, new T.SphereGeometry(r, 20, 14), m, name, a, key)
export const hoop = (p: T3, m: T.Material, r: number, a: Pt, name: string, key?: string, wire = 0.013) =>
  mesh(p, new T.TorusGeometry(r, wire, 10, 48), m, name, a, key)
export const line = (p: T3, m: T.Material, r: number, a: T.Vector3, b: T.Vector3, name: string) =>
  between(cyl(p, m, r, 1, [0, 0, 0], name), a, b)
export function between<T extends T3>(item: T, a: T.Vector3, b: T.Vector3) {
  const d = b.clone().sub(a)
  item.position.lerpVectors(a, b, 0.5)
  item.scale.y = d.length()
  if (item.scale.y > 0) item.quaternion.setFromUnitVectors(Y, d.normalize())
  return item
}
export function stand(root: T.Group, p: Palette, w = 3.8) {
  box(root, p.dark, [w, 0.14, 1.53], [0, 0.075, 0], '주철 베이스')
  box(root, p.enamel, [w - 0.07, 0.075, 1.47], [0, 0.165, 0], '받침')
  box(root, p.brass, [w - 0.24, 0.026, 0.015], [0, 0.1, 0.764], '황동 테두리')
  for (const s of [-1, 1])
    for (const z of [-0.56, 0.56])
      cyl(root, p.rim, 0.036, 0.016, [s * (w / 2 - 0.16), 0.208, z], '체결 볼트')
}
export function overlay(root: T.Group, p: Palette, radius: number, height: number) {
  const axis = cyl(root, p.ink, 0.013, height, [0, 0, 0], '회전축')
  const point = dot(root, p.mark, 0.035, [radius, 0, 0], '선택한 중앙점')
  const loop = hoop(root, p.mark, radius, [0, 0, 0], '기준 단면', undefined, 0.006)
  loop.rotation.x = Math.PI / 2
  // Indicators must not steal a subsequent ray hit from the underlying geometry.
  axis.raycast = point.raycast = loop.raycast = () => {}
  return { axis, point, loop }
}

/** Pick a source vertex on the hit triangle by distance in world space, including
 * the nonuniform display scale of the elbow and thigh. */
export function pickIndex(hit: T.Intersection) {
  const { face, object, point } = hit
  if (!face || !(object instanceof T.Mesh)) return
  const pos = object.geometry.getAttribute('position')
  const v = V()
  let nearest = Infinity,
    index = face.a
  for (const i of [face.a, face.b, face.c]) {
    const distance = v
      .fromBufferAttribute(pos, i)
      .applyMatrix4(object.matrixWorld)
      .distanceToSquared(point)
    if (distance < nearest) {
      nearest = distance
      index = i
    }
  }
  return index
}
