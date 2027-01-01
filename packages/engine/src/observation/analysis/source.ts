import { conversion, unitSchema } from '../../units/catalog.js'
import { digest, snapshot } from '../../cinematic/data.js'
import { EngineFault, issue } from '../../result.js'
import * as observation from '../index.js'
import { readWindow, type Box, type Window } from './windows.js'

export function reject(code: string, ...path: (string | number)[]): never {
  throw new EngineFault(
    issue('analysis.' + code, { path, kind: code === 'cancelled' ? 'cancelled' : 'rejection' }),
  )
}
export type XY = readonly [number, number]
export type Region = readonly [XY, XY]
export type GridInput = {
  width: number
  height: number
  values: ArrayLike<number>
  unit: string
  quantity: string
  role: string
  validity?: ArrayLike<number>
  weights?: ArrayLike<number>
  origin?: XY
  step?: XY
  frame?: string
  axes?: readonly [string, string]
  sample?: 'center' | 'node'
  boundary?: 'valid' | 'repeat' | 'clamp'
  datum?: string
  encoding?: string
  measure?: string
  axisUnit?: string
  precision?: 'f32' | 'f64'
  evidence?: 'measured' | 'estimated' | 'derived'
  stamp?: Partial<Stamp>
  commit?: string
}
export type Stamp = {
  owner: string
  scope: string
  generation: number
  revision: number
  originRevision: number
  clock: string
  at: number
  commit: string
  content: string
  lineage?: string
}
export type Access = {
  grant?: observation.Grant
  field?: string
  latest?: () => number
  onRead?: (region: Box) => void
  onRelease?: () => void
}
export type Lease = {
  read: (region: Box, halo?: number) => Window
  check: () => void
  release: () => void
}
function identity(a: Float32Array | Float64Array | Uint8Array) {
  return digest(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
}
/** Own a detached grid. Only explicit, short-lived leases can read its cells. */
export function grid(data: GridInput, access: Access = {}) {
  const {
    width: w,
    height: h,
    quantity,
    role,
    unit,
    origin = [0, 0],
    step = [1, 1],
    frame = 'local',
    axes = ['x', 'y'],
    sample = 'center',
    boundary = 'valid',
    datum = 'local',
    encoding = 'linear',
    measure = 'area',
    axisUnit = 'm',
    precision = 'f64',
    evidence = 'measured',
  } = data
  const n = w * h
  if (
    ![w, h, n].every((i) => Number.isSafeInteger(i) && i > 0) ||
    [data.values, data.validity, data.weights].some((a) => a !== undefined && a.length !== n) ||
    origin.length !== 2 ||
    step.length !== 2 ||
    axes.length !== 2 ||
    axes[0] === axes[1] ||
    !origin.every(Number.isFinite) ||
    !step.every((x) => Number.isFinite(x) && x > 0) ||
    ![unit, quantity, role, datum, frame, measure, axisUnit, encoding, ...axes].every(
      (x) => typeof x === 'string' && x.trim(),
    ) ||
    !['center', 'node'].includes(sample) ||
    !['valid', 'clamp', 'repeat'].includes(boundary) ||
    !['f32', 'f64'].includes(precision) ||
    !['estimated', 'measured', 'derived'].includes(evidence)
  )
    reject('invalidGrid')
  const values = precision === 'f32' ? Float32Array.from(data.values) : Float64Array.from(data.values)
  const validity = new Uint8Array(n)
  const weights = data.weights ? Float64Array.from(data.weights) : undefined
  for (let i = 0; i < n; i++) {
    const flag = data.validity?.[i] ?? 1,
      weight = weights?.[i] ?? 1
    if (
      !Number.isInteger(flag) ||
      flag < 0 ||
      flag > 3 ||
      !Number.isFinite(weight) ||
      weight < 0 ||
      (!Number.isFinite(values[i]) && flag === 1)
    )
      reject('invalidGrid', i)
    validity[i] = weight === 0 ? 0 : flag
    if (validity[i] !== 1) values[i] = 0
  }
  const context = snapshot({
    shape: [w, h],
    origin,
    step,
    axes,
    frame,
    sample,
    boundary,
    axisUnit,
    measure,
  })
  const channel = snapshot({ quantity, unit, role, datum, encoding, evidence, precision })
  const stamp = snapshot({
    owner: 'static',
    scope: 'static',
    generation: 0,
    originRevision: 0,
    revision: 0,
    clock: 'static',
    at: 0,
    commit: data.commit ?? 'static',
    ...data.stamp,
    content: digest([
      context,
      channel,
      identity(values),
      identity(validity),
      weights ? identity(weights) : null,
    ]),
  })
  if (
    ![stamp.at, stamp.revision, stamp.generation, stamp.originRevision].every(
      (i) => Number.isSafeInteger(i) && i >= 0,
    ) ||
    (stamp.lineage !== undefined && (typeof stamp.lineage !== 'string' || !stamp.lineage.trim())) ||
    ![stamp.owner, stamp.scope, stamp.clock, stamp.commit].every(
      (x) => typeof x === 'string' && x.trim(),
    )
  )
    reject('invalidStamp')
  const full: Box = [
    [0, 0],
    [w, h],
  ]
  const raw: Window = {
    grid: context,
    owned: full,
    read: full,
    values,
    validity,
    ...(weights ? { weights } : {}),
  }
  const { grant, field = role, latest, onRead, onRelease } = access
  const guard = () => {
    if (
      grant &&
      (!observation.authorized(grant) ||
        !grant.fields.includes(field) ||
        grant.scope !== stamp.scope ||
        grant.generation !== stamp.generation ||
        stamp.at < grant.span[0] ||
        stamp.at >= grant.span[1])
    )
      reject('authority', field)
    if (latest && latest() !== stamp.revision) reject('revisionConflict', field)
  }
  function pin(): Lease {
    guard()
    const receipt = grant
      ? observation.pin(
          {
            source: 'live',
            scope: stamp.scope,
            generation: stamp.generation,
            revision: stamp.revision,
            at: stamp.at,
            committedThrough: stamp.at,
            fields: [field],
            values: { [field]: stamp.content },
          },
          grant,
        )
      : undefined
    if (receipt && !receipt.ok) reject('authority', field)
    let closed = false
    const token = receipt?.value
    function check() {
      if (closed || (token && !observation.valid(token))) reject('authority', field)
      guard()
    }
    return {
      check,
      read(region, halo = 0) {
        check()
        onRead?.(region)
        check()
        return readWindow(raw, region, halo)
      },
      release() {
        if (!closed) {
          closed = true
          token?.release()
          onRelease?.()
        }
      },
    }
  }
  return Object.freeze({ context, channel, stamp, guard, pin, weighted: !!weights })
}
export type Source = ReturnType<typeof grid>
/** Explicitly change calibrated channel units. The conversion becomes part of the evidence. */
export function convert(data: GridInput, unit: string, scale?: number, offset?: number): GridInput {
  const conversionRule = conversion(unitSchema.parse(data.unit), unitSchema.parse(unit), ['unit'])
  const factor = conversionRule.divide ? 1 / conversionRule.scale : conversionRule.scale
  if (
    (scale !== undefined && scale !== factor) ||
    (offset !== undefined && offset !== conversionRule.offset)
  )
    reject('incompatible', 'scale')
  return {
    ...data,
    unit,
    values: Float64Array.from(data.values, conversionRule.apply),
    evidence: 'derived',
    encoding: [data.encoding ?? 'linear', data.unit, unit, factor, conversionRule.offset].join(':'),
  }
}
