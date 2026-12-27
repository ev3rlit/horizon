/** @module View-local world panels, stable marker projection and displayed input. */
import {
  add,
  cross,
  dot,
  geometry,
  mul,
  sub,
  type Geometry,
  type Vector,
} from 'everlight-engine/geometry'
import { projectMarker } from 'everlight-engine/ui'
import type { UIFrame } from './frame.js'

export type Pixel = Readonly<{ x: number; y: number }>
export type Viewport = Readonly<{ left: number; top: number; width: number; height: number }>
export type FrameStamp = Readonly<{ run: string; generation: number; view: string; frame: number }>
export type SurfaceView = FrameStamp &
  Readonly<{
    /** Column-major world-to-clip matrices, right handed, reversed depth in [0,1]. */
    stable: Vector
    sampled: Vector
    eye: Vector
    viewport: Viewport
    renderExtent: readonly [number, number]
  }>
export type DepthField = FrameStamp &
  Readonly<{
    width: number
    height: number
    /** Row-major, origin at the top left. Non-finite or out-of-range depth is missing. */
    values: Float32Array
  }>
export type WorldPanel = Readonly<{ origin: Vector; right: Vector; down: Vector; mesh: Geometry }>
export type WorldLayer = Readonly<{ view: SurfaceView; panel: WorldPanel; depth: DepthField }>
export type Ray = Readonly<{ origin: Vector; direction: Vector }>
export const depthAllowance = 1e-5
/** Evaluate the same reversed-Z predicate used for painting and picking. */
export function depthAllows(target: number, scene: number | undefined) {
  return (
    scene !== undefined &&
    scene >= 0 &&
    scene <= 1 &&
    target >= 0 &&
    target <= 1 &&
    target + depthAllowance >= scene
  )
}
/** Compare all view-local identity fields before accepting a deferred sample. */
export function sameFrame(a: FrameStamp, b: FrameStamp) {
  return a.run === b.run && a.generation === b.generation && a.view === b.view && a.frame === b.frame
}
/** Select depth from the same view, frame and internal extent. */
export function coherent(view: SurfaceView, depth: DepthField | undefined): depth is DepthField {
  return (
    !!depth &&
    sameFrame(view, depth) &&
    depth.width === view.renderExtent[0] &&
    depth.height === view.renderExtent[1] &&
    Number.isSafeInteger(depth.width) &&
    Number.isSafeInteger(depth.height) &&
    depth.width > 0 &&
    depth.height > 0 &&
    depth.values.length === depth.width * depth.height
  )
}
/** Build a finite plane from its top-left corner and two full-length axes. */
export function worldPanel(origin: Vector, right: Vector, down: Vector): WorldPanel {
  const area = cross(right, down)
  if (!Number.isFinite(dot(area, area)) || dot(area, area) <= 1e-20) throw Error('ui.surface.singular')
  const mesh = geometry.create({
    key: 'panel',
    positions: [origin, add(origin, right), add(add(origin, right), down), add(origin, down)],
    corners: [0, 1, 2, 0, 2, 3],
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
      [1, 1],
      [0, 1],
    ],
  })
  return Object.freeze({
    origin: mesh.positions[0],
    right: Object.freeze([...right]),
    down: Object.freeze([...down]),
    mesh,
  })
}
/** Resolve the world-space position of a normalized panel coordinate. */
export function panelPoint(panel: WorldPanel, u: number, v: number) {
  return add(add(panel.origin, mul(panel.right, u)), mul(panel.down, v))
}
/** Front winding is right cross down. */
export function facesEye(panel: WorldPanel, eye: Vector) {
  return dot(cross(panel.right, panel.down), sub(eye, panel.origin)) > 0
}
/** Transform a point without discarding perspective W. */
export function clipPoint(matrix: Vector, p: Vector): [number, number, number, number] {
  const at = (k: number) =>
    matrix[k] * p[0] + matrix[k + 4] * p[1] + matrix[k + 8] * p[2] + matrix[k + 12]
  return [at(0), at(1), at(2), at(3)]
}
/** Map a fragment to the corresponding depth texel, never the CSS pixel index. */
export function depthAt(view: SurfaceView, depth: DepthField | undefined, position: Vector) {
  if (!coherent(view, depth)) return
  const clip = clipPoint(view.sampled, position)
  const pixel = projectMarker(clip, { left: 0, top: 0, width: depth.width, height: depth.height })
  if (!pixel || pixel.x >= depth.width || pixel.y >= depth.height || clip[2] < 0) return
  const x = Math.floor(pixel.x),
    y = Math.floor(pixel.y),
    target = clip[2] / clip[3]
  const scene = depth.values[x + y * depth.width]
  return { x, y, target, scene, visible: depthAllows(target, scene) }
}
/** Project with the stable camera while sampling scene depth with the jittered camera. */
export function marker(view: SurfaceView, position: Vector, depth: DepthField | undefined) {
  const stable = clipPoint(view.stable, position)
  if (stable[2] < 0) return
  const point = projectMarker(stable, view.viewport)
  const v = view.viewport
  if (
    !point ||
    point.x >= v.left + v.width ||
    point.y >= v.top + v.height ||
    !depthAt(view, depth, position)?.visible
  )
    return
  return point
}
const inside = ({ x, y }: Pixel, left: number, top: number, w: number, h: number) =>
  x >= left && x < left + w && y >= top && y < top + h
/** Resolve the frontmost clipped control. Disabled controls block hit-through. */
export function hitFrame(frame: UIFrame, point: Pixel) {
  if (!inside(point, 0, 0, frame.width, frame.height)) return
  const modal = frame.items.findLast((i) => i.role === 'dialog')?.key
  for (let i = frame.items.length - 1; i >= 0; i--) {
    const item = frame.items[i]
    if (
      (modal && item.key !== modal && item.modal !== modal) ||
      !item.action ||
      !inside(point, item.x, item.y, item.width, item.height) ||
      (item.clip && !inside(point, ...item.clip))
    )
      continue
    return item.disabled ? undefined : item
  }
}
/** Raycast the visible front face and use corner UVs to recover the logical control. */
export function hitPanel(frame: UIFrame, layer: WorldLayer, ray: Ray) {
  const { mesh } = layer.panel
  if (
    !facesEye(layer.panel, layer.view.eye) ||
    !ray.direction.every(Number.isFinite) ||
    !ray.origin.every(Number.isFinite) ||
    ray.direction.length !== 3 ||
    ray.origin.length !== 3 ||
    Math.hypot(...ray.direction) <= 1e-12
  )
    return
  const hit = geometry.raycast(ray.origin, ray.direction, mesh)
  if (
    !hit ||
    dot(hit.normal, ray.direction) >= 0 ||
    !depthAt(layer.view, layer.depth, hit.position)?.visible
  )
    return
  const uv = (axis: number) =>
    hit.cornerKeys.reduce(
      (sum, key, i) => sum + hit.anchor.bary[i] * mesh.uv![mesh.cornerKeys.indexOf(key)][axis],
      0,
    )
  const point = { x: uv(0) * frame.width, y: uv(1) * frame.height }
  const item = hitFrame(frame, point)
  if (item) return { item, point }
}
export type DisplayRecord = FrameStamp &
  Readonly<{
    submission: number
    inputStamp: number
    sourceRevision: number
    layoutRevision: number
    scale: number
    outputExtent: readonly [number, number]
  }>
/** Accept only a host-confirmed submission. A newer request cannot change an earlier hit. */
export function displayInput() {
  let displayed: DisplayRecord | undefined
  let epoch = 0
  const pending = new Map<number, { display: DisplayRecord; epoch: number }>()
  function invalidate() {
    epoch++
    pending.clear()
    displayed = undefined
  }
  return {
    get current() {
      return displayed
    },
    invalidate,
    confirm(record: DisplayRecord) {
      if (
        displayed &&
        (record.run !== displayed.run ||
          record.view !== displayed.view ||
          record.generation !== displayed.generation ||
          record.frame <= displayed.frame ||
          record.submission <= displayed.submission)
      )
        return false
      if (
        !record.run ||
        !record.view ||
        ![
          record.frame,
          record.inputStamp,
          record.generation,
          record.sourceRevision,
          record.layoutRevision,
          record.submission,
        ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
        record.submission <= 0 ||
        !Number.isFinite(record.scale) ||
        record.scale <= 0 ||
        !record.outputExtent.every((n) => Number.isSafeInteger(n) && n > 0)
      )
        return false
      invalidate()
      displayed = Object.freeze({
        ...record,
        outputExtent: Object.freeze([...record.outputExtent] as [number, number]),
      })
      return true
    },
    begin(input: number, frame: FrameStamp) {
      if (!displayed || !sameFrame(displayed, frame) || pending.has(input)) return
      const token = { display: displayed, epoch }
      pending.set(input, token)
      return (check: () => boolean) => {
        if (pending.get(input) !== token || token.epoch !== epoch || displayed !== token.display)
          return false
        pending.delete(input)
        const accepted = check()
        return accepted && token.epoch === epoch && displayed === token.display
      }
    },
    cancel(input: number) {
      pending.delete(input)
    },
  }
}
