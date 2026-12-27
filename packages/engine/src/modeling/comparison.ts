import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { scopeSchema, stampSchema } from '../execution/schema.js'
import type { Scope, Stamp } from '../execution/types.js'
import { attempt, type Result, type SourcePath } from '../result.js'
import { validateSolid } from './quality.js'
import { determinant } from './compile.js'
import type { Solid, SolidPart } from './solid.js'
import { checked, fail } from './source.js'
import { faceArea, faceNormal, solidVolume, vertexKey } from './topology.js'

export type ModelInputCut = Readonly<{
  scope: Scope
  baseRevision: number
  request: number
  stamps: readonly Stamp[]
  definition: string
  assets: readonly Readonly<{ id: string; version: string }>[]
  seed: number
  quality: string
  precision: string
}>
export type ModelInputs<T = unknown> = Readonly<{ cut: ModelInputCut; values: T }>
const label = z.string().min(1)
const cutSchema = z.strictObject({
  scope: scopeSchema,
  baseRevision: z.int().nonnegative(),
  request: z.int().nonnegative(),
  stamps: z.array(stampSchema).min(1),
  definition: label,
  assets: z.array(z.strictObject({ id: label, version: label })),
  seed: z.int(),
  quality: label,
  precision: label,
})

/** Read a producer-authorized, complete same-clock snapshot. Missing whole inputs defer comparison. */
export function readModelInputs<T>(
  request: ModelInputCut,
  snapshot?: ModelInputs<T>,
): Result<ModelInputs<T> | undefined> {
  return attempt(
    () => {
      checkTree(request)
      const cut = cutSchema.parse(request)
      const first = cut.stamps[0]
      const paths = new Set<string>()
      for (const [i, stamp] of cut.stamps.entries()) {
        const path = JSON.stringify(stamp.source)
        if (
          paths.has(path) ||
          !sameData(stamp.scope, cut.scope) ||
          stamp.clock !== first.clock ||
          stamp.at !== first.at
        )
          fail('inputCut', ['stamps', i])
        paths.add(path)
      }
      if (new Set(cut.assets.map((asset) => asset.id)).size !== cut.assets.length)
        fail('duplicateKey', ['assets'])
      if (!snapshot) return undefined
      checkTree(snapshot)
      if (!sameData(cut, snapshot.cut)) fail('inputCut', ['cut'])
      for (const stamp of cut.stamps) {
        let row: unknown = snapshot.values
        for (const field of stamp.source) {
          if (!row || typeof row !== 'object' || !Object.hasOwn(row, field)) return undefined
          row = Reflect.get(row, field)
        }
      }
      return freeze({ cut, values: structuredClone(snapshot.values) })
    },
    'validation',
    'model.readInputs',
  )
}

const tolerance = { m: 1e-5, m2: 1e-4, m3: 1e-4, rad: 1e-6, normalized: 1e-5 }
export type ModelFact = Readonly<
  { path: readonly (string | number)[] } & (
    { unit: 'exact'; value: unknown } | { unit: keyof typeof tolerance; value: readonly number[] }
  )
>
export type ModelObservation = Readonly<{
  input: ModelInputs
  facts: readonly ModelFact[]
  parts: readonly Readonly<{ id: string; shape: number; facts: readonly ModelFact[] }>[]
  shapes: readonly (readonly ModelFact[])[]
}>
export type ModelComparison =
  | { status: 'deferred'; reason: 'missing' | 'input' }
  | { status: 'match' }
  | {
      status: 'different'
      path: SourcePath
      unit: ModelFact['unit']
      tolerance: number
      expected: unknown
      actual: unknown
    }

function geometry(solid: Solid, usage: 'surface' | 'solid' = 'solid'): ModelFact[] {
  validateSolid(solid, usage)
  const { vertices, faces } = solid
  return [
    { path: ['vertexKeys'], unit: 'exact', value: vertices.map((_, i) => vertexKey(solid, i)) },
    { path: ['vertices'], unit: 'm', value: vertices.flat() },
    ...faces.flatMap((face, i): ModelFact[] => [
      {
        path: ['faces', i],
        unit: 'exact',
        value: [face.key, face.vertices, face.parents ?? [], face.role ?? null, face.material ?? null],
      },
      ...(face.cornerNormals
        ? [
            {
              path: ['faces', i, 'cornerNormals'],
              unit: 'normalized' as const,
              value: face.cornerNormals.flat(),
            },
          ]
        : []),
      ...(face.chart
        ? [{ path: ['faces', i, 'chart'], unit: 'exact' as const, value: face.chart }]
        : []),
      { path: ['faces', i, 'uv'], unit: 'normalized', value: face.uv.flat() },
      { path: ['faces', i, 'normal'], unit: 'normalized', value: faceNormal(solid, face) },
      { path: ['faces', i, 'area'], unit: 'm2', value: [faceArea(solid, face)] },
    ]),
    usage === 'surface'
      ? { path: ['volume'], unit: 'exact', value: null }
      : { path: ['volume'], unit: 'm3', value: [solidVolume(solid)] },
  ]
}

function checkFacts(facts: readonly ModelFact[]) {
  checkTree(facts)
  if (!Array.isArray(facts)) fail('observation', ['facts'])
  for (const [i, fact] of facts.entries()) {
    if (
      !Array.isArray(fact.path) ||
      !fact.path.length ||
      !fact.path.every((x: unknown) => typeof x === 'string' || Number.isSafeInteger(x)) ||
      !Object.hasOwn(fact, 'value')
    )
      fail('observation', ['facts', i])
    if (
      fact.unit !== 'exact' &&
      (!Object.hasOwn(tolerance, fact.unit) ||
        !Array.isArray(fact.value) ||
        !fact.value.every(Number.isFinite))
    )
      fail('observation', ['facts', i, 'value'])
  }
}

/** Capture editable solids and ordered project observations, storing each shared prototype once.
 * Use exact facts for selections, versions, provenance and diagnostics. */
export function observeModel(
  input: ModelInputs,
  parts: readonly SolidPart[],
  facts: readonly ModelFact[],
): Result<ModelObservation> {
  return attempt(
    () => {
      const snapshot = checked(readModelInputs(input.cut, input)) ?? fail('inputMissing', ['values'])
      checkFacts(facts)
      const shapes: ModelFact[][] = []
      const indices = new Map<Solid, number>()
      const ids = new Set<string>()
      const rows = parts.map((part, i) => {
        const { id, solid, matrix, color, role } = part
        if (!id || ids.has(id)) fail('duplicateId', ['parts', i, 'id'])
        ids.add(id)
        const det = determinant(matrix)
        if (matrix.length !== 12 || !det || !Number.isFinite(det))
          fail('transform', ['parts', i, 'matrix'])
        let shape = indices.get(solid)
        if (shape === undefined) {
          shape = shapes.length
          const data = geometry(solid, part.deformation?.usage)
          checkFacts(data)
          shapes.push(data)
          indices.set(solid, shape)
        }
        const facts: ModelFact[] = [
          {
            path: ['attributes'],
            unit: 'exact',
            value: [color, role ?? null, 'placements' in part ? part.placements : []],
          },
          { path: ['linear'], unit: 'normalized', value: matrix.slice(0, 9) },
          { path: ['translation'], unit: 'm', value: matrix.slice(9) },
        ]
        checkFacts(facts)
        return { id, shape, facts }
      })
      return freeze({ input: snapshot, ...structuredClone({ facts, parts: rows, shapes }) })
    },
    'validation',
    'model.observe',
  )
}

function difference(
  path: SourcePath,
  expected: unknown,
  actual: unknown,
  unit: ModelFact['unit'] = 'exact',
): ModelComparison {
  return {
    status: 'different',
    path,
    unit,
    tolerance: unit === 'exact' ? 0 : tolerance[unit],
    expected,
    actual,
  }
}
function compareFacts(path: SourcePath, left: readonly ModelFact[], right: readonly ModelFact[]) {
  if (left.length !== right.length) return difference([...path, 'length'], left.length, right.length)
  for (const [i, a] of left.entries()) {
    const b = right[i]
    if (!sameData(a.path, b.path)) return difference([...path, i, 'path'], a.path, b.path)
    if (a.unit !== b.unit) return difference([...path, ...a.path, 'unit'], a.unit, b.unit)
    if (a.unit === 'exact' || b.unit === 'exact') {
      if (!sameData(a.value, b.value)) return difference([...path, ...a.path], a.value, b.value)
      continue
    }
    if (a.value.length !== b.value.length)
      return difference([...path, ...a.path, 'length'], a.value.length, b.value.length)
    for (const [k, x] of a.value.entries()) {
      const y = b.value[k]
      if (Math.abs(x - y) > tolerance[a.unit]) return difference([...path, ...a.path, k], x, y, a.unit)
    }
  }
}

/** Compare two observations in source order. A missing or different input can never certify a candidate. */
export function compareModelEvaluations(
  full: ModelObservation | undefined,
  candidate: ModelObservation | undefined,
): Result<ModelComparison> {
  return attempt<ModelComparison>(
    () => {
      if (!full || !candidate) return { status: 'deferred', reason: 'missing' }
      for (const report of [full, candidate]) {
        checkTree(report.input)
        if (!checked(readModelInputs(report.input.cut, report.input)))
          return { status: 'deferred', reason: 'missing' }
      }
      if (!sameData(full.input, candidate.input)) return { status: 'deferred', reason: 'input' }
      for (const report of [full, candidate]) {
        checkFacts(report.facts)
        for (const shape of report.shapes) checkFacts(shape)
        const ids = new Set<string>()
        for (const [i, part] of report.parts.entries()) {
          if (
            !part.id ||
            ids.has(part.id) ||
            !Number.isSafeInteger(part.shape) ||
            !report.shapes[part.shape]
          )
            fail('observation', ['parts', i])
          ids.add(part.id)
          checkFacts(part.facts)
        }
      }
      const first = compareFacts(['facts'], full.facts, candidate.facts)
      if (first) return first
      if (full.parts.length !== candidate.parts.length)
        return difference(['parts', 'length'], full.parts.length, candidate.parts.length)
      const checkedPairs = new Set<string>()
      for (const [i, a] of full.parts.entries()) {
        const b = candidate.parts[i]
        if (a.id !== b.id) return difference(['parts', i, 'id'], a.id, b.id)
        const path = ['parts', a.id]
        const found = compareFacts(path, a.facts, b.facts)
        if (found) return found
        const pair = `${a.shape}/${b.shape}`
        if (checkedPairs.has(pair)) continue
        const left = full.shapes[a.shape],
          right = candidate.shapes[b.shape]
        if (!left || !right) fail('observation', [...path, 'shape'])
        const shape = compareFacts([...path, 'solid'], left, right)
        if (shape) return shape
        checkedPairs.add(pair)
      }
      return { status: 'match' }
    },
    'validation',
    'model.compare',
  )
}
