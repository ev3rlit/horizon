import { periodicCell } from './periodic.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'

/** A physical face occurs once, including a seam across periodic or fine/coarse cells.
 * Positive speed is outward from "from". Closed faces carry no flux. */
export type FluxFace = Readonly<
  {
    id: string
    from: number
    areaM2: number
    velocityMps: number
  } & (
    | { to: number; boundary?: 'interior' | 'periodic' }
    | { to: 'outside'; boundary: 'closed' }
    | { to: 'outside'; boundary: 'open'; outsideKgM3: number; outsidePerKg?: readonly number[] }
  )
>

export type TransportInput = Readonly<{
  volumesM3: readonly number[]
  massesKg: readonly number[]
  faces: readonly FluxFace[]
  seconds: number
  /** Additional cell totals, e.g. constituent masses, signed momentum or energy.
   * All move with the same upstream fraction as mass. */
  carried?: readonly (readonly number[])[]
}>

export type TransportResult = Readonly<{
  massesKg: readonly number[]
  carried: readonly (readonly number[])[]
  inflowKg: number
  outflowKg: number
  carriedIn: readonly number[]
  carriedOut: readonly number[]
  substeps: number
}>

function reject(code: string, ...path: (number | string)[]): never {
  throw new EngineFault(issue(code, { kind: 'rejection', path }))
}
const finite = Number.isFinite
const total = (column: readonly number[]) => column.reduce((sum, x) => sum + x, 0)

/** Conservative first-order finite volume advection on an oriented face list.
 * Substeps read only prior cell totals. A rejection leaves the input intact. */
export function upwind(input: TransportInput): Result<TransportResult> {
  return attempt(
    () => {
      const { volumesM3, massesKg, faces, seconds, carried = [] } = input
      const n = massesKg.length
      const cell = (i: number) => Number.isInteger(i) && i >= 0 && i < n
      if (!finite(seconds) || seconds < 0) reject('field.schema', 'seconds')
      if (!n || volumesM3.length !== n) reject('field.support', 'volumesM3')
      for (let j = 0; j < carried.length; j++)
        if (carried[j].length !== n) reject('field.support', 'carried', j)
      for (let i = 0; i < n; i++) {
        if (!(volumesM3[i] > 0) || !finite(volumesM3[i])) reject('field.support', 'volumesM3', i)
        if (!finite(massesKg[i]) || massesKg[i] < 0) reject('field.balance', 'massesKg', i)
        for (let j = 0; j < carried.length; j++)
          if (!finite(carried[j][i]) || (massesKg[i] === 0 && carried[j][i] !== 0))
            reject('field.balance', 'carried', j, i)
      }
      const seen = new Set<string>()
      const outgoing = new Float64Array(n)
      const flux: { from: number; to: number; fraction: number; inlet?: number[] }[] = []
      let max = 0
      for (const [i, face] of faces.entries()) {
        const { from, to, velocityMps, areaM2, id } = face
        if (typeof id !== 'string' || !id || seen.has(id)) reject('field.overlap', 'faces', i, 'id')
        seen.add(id)
        if (!cell(from) || !finite(velocityMps) || !finite(areaM2) || !(areaM2 > 0))
          reject('field.support', 'faces', i)
        const volume = seconds * areaM2 * Math.abs(velocityMps)
        if (!finite(volume)) reject('field.cfl', 'faces', i)
        if (to === 'outside') {
          if (face.boundary === 'closed') continue
          if (face.boundary !== 'open' || !finite(face.outsideKgM3) || face.outsideKgM3 < 0)
            reject('field.support', 'faces', i)
          if (velocityMps < 0) {
            const ratios = face.outsidePerKg ?? []
            if (ratios.length !== carried.length || !ratios.every(finite))
              reject('field.support', 'faces', i, 'outsidePerKg')
            const mass = volume * face.outsideKgM3
            flux.push({ from: -1, to: from, fraction: 0, inlet: [mass, ...ratios.map((r) => r * mass)] })
            continue
          }
        } else if (
          !cell(to) ||
          to === from ||
          ![undefined, 'periodic', 'interior'].includes(face.boundary)
        ) {
          reject('field.support', 'faces', i)
        }
        const next = to === 'outside' ? -1 : to
        const a = velocityMps < 0 ? next : from
        const b = velocityMps < 0 ? from : next
        const fraction = volume / volumesM3[a]
        outgoing[a] += fraction
        max = Math.max(max, outgoing[a])
        flux.push({ from: a, to: b, fraction })
      }
      const steps = Math.max(1, Math.ceil(max))
      if (steps > 16) reject('field.cfl', 'faces')
      const initial = [massesKg, ...carried]
      const inflow = initial.map(() => 0)
      const outflow = initial.map(() => 0)
      let current = initial.map((col) => [...col])
      for (let t = 0; t < steps; ++t) {
        const next = current.map((col) => col.map((amount, i) => amount * (1 - outgoing[i] / steps)))
        for (const face of flux) {
          for (let j = 0; j < current.length; ++j) {
            const moved = face.inlet
              ? face.inlet[j] / steps
              : current[j][face.from] * (face.fraction / steps)
            if (face.inlet) inflow[j] += moved
            if (face.to < 0) outflow[j] += moved
            else next[j][face.to] += moved
          }
        }
        for (const [j, column] of next.entries()) {
          const error = total(column) + outflow[j] - inflow[j] - total(initial[j])
          const scale = total(initial[j].map(Math.abs)) + Math.abs(inflow[j]) + Math.abs(outflow[j])
          if (!finite(error) || !finite(scale) || Math.abs(error) > 1e-9 * Math.max(1, scale))
            reject('field.balance', 'totals', j)
        }
        if (next[0].some((m) => m < 0)) reject('field.balance', 'massesKg')
        current = next
      }
      return {
        massesKg: current[0],
        carried: current.slice(1),
        inflowKg: inflow[0],
        outflowKg: outflow[0],
        carriedIn: inflow.slice(1),
        carriedOut: outflow.slice(1),
        substeps: steps,
      }
    },
    'runtime',
    'field.schema',
  )
}

/** One bounded upwind step on uniform periodic X rows with X varying fastest.
 * A provided output is scratch space and must be disjoint from source. */
export function periodicX(
  masses: Float64Array,
  width: number,
  courant: number,
  output?: Float64Array,
): Result<Float64Array> {
  return attempt(
    () => {
      if (!Number.isSafeInteger(width) || width < 1 || !masses.length || masses.length % width)
        reject('field.support', 'width')
      if (!finite(courant) || Math.abs(courant) > 1) reject('field.cfl', 'courant')
      const target = output ?? new Float64Array(masses.length)
      if (
        target.length !== masses.length ||
        (target.buffer === masses.buffer &&
          target.byteOffset < masses.byteOffset + masses.byteLength &&
          masses.byteOffset < target.byteOffset + target.byteLength)
      )
        reject('field.overlap', 'output')
      const fraction = Math.abs(courant)
      for (let start = 0; start < masses.length; start += width) {
        const end = start + width
        for (let i = start; i < end; i++) {
          if (!(masses[i] >= 0) || !finite(masses[i])) reject('field.balance', 'massesKg', i)
          const neighbor = courant < 0 ? (i + 1 < end ? i + 1 : start) : i > start ? i - 1 : end - 1
          target[i] = periodicCell(masses[i], masses[neighbor], fraction)
          if (!finite(target[i])) reject('field.balance', 'output', i)
        }
      }
      return target
    },
    'runtime',
    'field.schema',
  )
}
