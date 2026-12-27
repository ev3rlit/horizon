import assert from 'node:assert/strict'
import { quat, transform, type Vec3, type Quat } from 'everlight-engine/spatial'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'

export const x: Vec3 = [1, 0, 0],
  y: Vec3 = [0, 1, 0],
  z: Vec3 = [0, 0, 1],
  zero: Vec3 = [0, 0, 0],
  ones: Vec3 = [1, 1, 1],
  bad: Vec3 = [NaN, 0, 0],
  negX: Vec3 = [-1, 0, 0],
  xy: Vec3 = [1, 1, 0]
export const unit = quat.identity(),
  invalid: Quat = [0, 0, 0, 0],
  quarter = quat.fromAxisAngle(z, Math.PI / 2),
  half: Quat = [0, 0, 1, 0]
export const identity = transform.identity(),
  tx = transform.translation(x),
  turn = transform.rotation(quarter),
  flat = transform.scale([1, 0, 1]),
  plane = { normal: x, offset: 0 }
export function near(a: number, b: number, epsilon = 1e-7) {
  assert.ok(Math.abs(a - b) <= epsilon, JSON.stringify({ a, b, epsilon }))
}
export function vector(a: readonly number[], b: readonly number[]) {
  assert.equal(a.length, b.length)
  a.forEach((v, i) => near(v, b[i]))
}
export const keys = ['root', 'mid', 'tip'] as const
export const root = skeleton.joint('root', null)
export const mid = skeleton.joint('mid', 'root', { translation: x })
export const tip = skeleton.joint('tip', 'mid', { translation: x })
export const body = skeleton.define('Body', [root, mid, tip])
export const solo = skeleton.define('Body', [root])
export const other = skeleton.scale(2, body)
export const mirror = { root: 'root', mid: 'mid', tip: 'tip' }
export const base = pose.rest(body),
  otherBase = pose.rest(other)
export const raised = pose.set('mid', { ...base.locals.mid, rotation: quarter }, base)
export const placed = pose.forward(base)
export const total = (reason: string) => ({ total: reason })
