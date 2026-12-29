// A small authoring vocabulary over workshop@4. Units are millimetres and radians.
// Every helper produces ordinary modeling.module data, including nested functions.
export type Term = number | string | boolean | Term[]
export type Point = readonly [Term, Term, Term]
export const pi = Math.PI,
  tau = pi * 2,
  origin: Point = [0, 0, 0],
  across: Point = [0, 0, -pi / 2]
export const list = (...items: Term[]): Term[] => ['list', ...items]
export const points = (path: (readonly Term[])[]) => list(...path.map((p) => list(...p)))
export const parts = (...items: Term[]): Term[] => ['parts', ...items]
export const pad = (role: string, at: Point, size: Point, r = 0, b = 0, turn: Point = origin) => [
  'make',
  'pad',
  role,
  list(...at),
  list(...size),
  r,
  b,
  list(...turn),
]
export const spin = (role: string, at: Point, profile: Term[][], n = 64, turn = across) => [
  'make',
  'spin',
  role,
  list(...at),
  points(profile),
  n,
  list(...turn),
  true,
]
export const tube = (role: string, path: Point[], r: Term, n = 12) => [
  'make',
  'tube',
  role,
  points(path),
  r,
  n,
]
export function ring(
  role: string,
  at: Point,
  outer: number,
  inner: number,
  width: number,
  n = 64,
  turn = across,
) {
  const h = width / 2
  return spin(
    role,
    at,
    [
      [inner, -h],
      [outer, -h],
      [outer, h],
      [inner, h],
    ],
    n,
    turn,
  )
}
export function circle(count: number, fn: (angle: number, index: number) => Term) {
  return parts(...Array.from({ length: count }, (_, i) => fn((tau * i) / count, i)))
}
export function radial(x: number, r: number, a: number): Point {
  return [x, r * Math.cos(a), r * Math.sin(a)]
}
export function mirrors(fn: (s: number) => Term) {
  return parts(fn(-1), fn(1))
}
export function definition(compose: Term, inputs: Record<string, string> = {}) {
  return { inputs, returns: 'prototype', result: { parameters: Object.keys(inputs), compose } }
}
export const site = (name: string, position: Point = origin, scale: Point = [1, 1, 1]) => ({
  site: [name],
  unit: 'mm',
  position: [...position],
  scale: [...scale],
})
export function group(
  id: string,
  title: string,
  compose: Term,
  sites = [site('center')],
  inputs: Record<string, string> = {},
) {
  return {
    id,
    title,
    sites,
    definition: definition(compose, inputs),
    prototype: {
      call: 'parts.' + id,
      with: Object.fromEntries(Object.keys(inputs).map((k) => [k, { input: k }])),
    },
  }
}
