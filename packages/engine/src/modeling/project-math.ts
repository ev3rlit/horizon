import { recordNumbers } from '../composition/record-plan.js'
import { add, cross, sub, mul } from '../geometry/affine.js'
import { EngineFault, issue } from '../result.js'

function reject(code: string): never {
  throw new EngineFault(issue('model.project.' + code, { phase: 'runtime', kind: 'rejection' }))
}
const finite = (x: number) => (Number.isFinite(x) ? x : reject('type'))
const list = (v: unknown) => (Array.isArray(v) ? v : reject('type'))
const xyz = (p: number[]) =>
  Array.isArray(p) &&
  p.length === 3 &&
  Number.isFinite(p[0]) &&
  Number.isFinite(p[1]) &&
  Number.isFinite(p[2])
    ? p
    : reject('type')
const index = (i: number) => (Number.isSafeInteger(i) ? i : reject('type'))
const unary = (fn: (x: number) => number) => (x: number) => finite(fn(finite(x)))
const binary = (fn: (...args: any[]) => unknown) => (x: number, y: number) => finite(fn(x, y) as number)
export function projectName(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    /^[A-Za-z_]\w{0,63}$/.test(key) &&
    !['constructor', 'prototype', '__proto__'].includes(key)
  )
}
function owner(source: unknown, key: string | number) {
  if (!source || typeof source !== 'object' || !Object.hasOwn(source, key)) return reject('reference')
  return source
}
export const projectLookup = (source: unknown, key: string | number) => {
  const obj = owner(source, key)
  if (typeof key === 'string') {
    if (!projectName(key)) return reject('reference')
  } else index(key)
  return Reflect.get(obj, key)
}

/** Only the declaration is static. Check the receiver and own-property constraint every time. */
export function projectField(key: unknown) {
  if (projectName(key)) return (source: unknown) => Reflect.get(owner(source, key), key)
}

/** Prebind the pure operators that occur in high-frequency prototype samples. Use the
 * existing record arithmetic and affine kernels directly. Keep IEEE signed zero in intermediate
 * values and the original order of normalization and angular arguments. */
export function projectMath(): Map<string, (...args: any[]) => any> {
  const f: Record<string, (...args: any[]) => any> = {
    '+': binary(recordNumbers.add),
    '-': binary(recordNumbers.sub),
    '*': binary(recordNumbers.mul),
    '/': binary(recordNumbers.div),
    '%': binary(recordNumbers.mod),
    min: recordNumbers.min,
    max: recordNumbers.max,
    round: recordNumbers.round,
    neg: (x) => -finite(x),
    sin: unary(Math.sin),
    cos: unary(Math.cos),
    tan: unary(Math.tan),
    sqrt: unary(Math.sqrt),
    abs: unary(Math.abs),
    exp: unary(Math.exp),
    atan2: (y, x) => Math.atan2(finite(y), finite(x)),
    '**': (x, y) => finite(finite(x) ** finite(y)),
    hypot: (...x: number[]) => finite(Math.hypot(...x.map(finite))),
    sub: (a, b) => xyz(sub(xyz(a), xyz(b))),
    cross: (a, b) => xyz(cross(xyz(a), xyz(b))),
    addScaledVector: (a, b, t) => xyz(add(xyz(a), mul(xyz(b), finite(t)))),
    normalize: (a) => {
      const [x, y, z] = xyz(a)
      return mul(a, finite(1 / Math.sqrt(x * x + y * y + z * z)))
    },
    toArray: xyz,
    '==': (x, y) => x === y,
    '<': (x, y) => finite(x) < finite(y),
    '>': (x, y) => finite(x) > finite(y),
    '>=': (x, y) => finite(x) >= finite(y),
    '<=': (x, y) => finite(x) <= finite(y),
    not: (x) => !x,
    get: projectLookup,
    at: (xs, i) => list(xs).at(index(i)),
    slice: (xs, i) => list(xs).slice(index(i)),
    reverse: (xs) => list(xs).slice().reverse(),
  }
  return new Map(Object.entries(f))
}
