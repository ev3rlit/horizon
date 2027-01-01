import { z } from 'zod'
import { resolveRevision, type FieldTile, type observation } from '../engine'
import { fail } from '../ir/fault'
import type { Vec3 } from '../scene/types'
import { count } from './voxel-grid'
import * as voxel from './voxel'

const cell = z.int().nonnegative()
const span = z.int().positive()
const schema = z.strictObject({
  start: z.tuple([cell, cell, cell]),
  size: z.tuple([span, span, span]),
  band: z.string().trim().min(1),
  coefficient: z.number().nonnegative().optional(),
})
/** X-fast cell window. Supply m²/kg for a mass density and omit it for extinction. */
export type MediumWindow = Readonly<{ start: Vec3; size: Vec3; band: string; coefficient?: number }>
type Work = Readonly<{ full: boolean; evaluated: number; copiedBytes: number; allocatedBytes: number }>
type Storage = { block: voxel.Block; readers: number; columns?: Float64Array }
type Projected = { identity: object; parent?: object; storage: Storage; work: Work }
type Cached = { token: object; condition: string; value: Projected }

// Detached display frames carry only opaque ancestry. Never infer compatibility
// from a revision number, a serialized descriptor or a caller-supplied flag.
const lineage = new WeakMap<voxel.Block, { identity: object; parent?: object }>()
export function ancestry(block: voxel.Block) {
  return lineage.get(block)
}

export class TileMedium {
  private result?: Projected
  constructor(
    readonly band: string,
    private readonly project: () => Projected,
  ) {}
  acquire(band: string) {
    if (band !== this.band) fail('representationConditions', ['band'], 'Incorrect optical band.')
    if (!this.result) {
      this.result = this.project()
      this.result.storage.readers++
    }
    return this.result.storage.block
  }
  columns(n: number) {
    return (this.result!.storage.columns ??= new Float64Array(n).fill(-1))
  }
  work() {
    return this.result!.work
  }
  detach(copy: voxel.Block) {
    const { identity, parent } = this.result!
    lineage.set(copy, { identity, parent })
  }
  release() {
    if (this.result) this.result.storage.readers--
    this.result = undefined
  }
}

function invalid(): never {
  fail(
    'representationConditions',
    ['medium'],
    'Supply a permitted cell window with consistent units and band.',
  )
}

/** Keep at most one private working set per prepared evaluator. The cache has
 * no reference to an observation, grant, source page or earlier working set. */
export function projector(key: string, band: string) {
  let last: Cached | undefined
  function bind(read: observation.Observation, input: MediumWindow) {
    const parsed = schema.safeParse(input)
    if (!parsed.success || parsed.data.band !== band) invalid()
    const { start, size, coefficient } = parsed.data
    const condition = JSON.stringify([
      read.source,
      read.producerClock,
      read.frameOfReference,
      read.originRevision,
      start,
      size,
      coefficient,
    ])
    return new TileMedium(band, () => {
      const entry = resolveRevision(read, key)
      if (!entry?.tiles) invalid()
      const { spec, work } = entry.tiles
      const { side, cellM, counts, unit } = spec
      if (
        (unit === 'kg/m^3' ? coefficient === undefined : unit !== '1/m' || coefficient !== undefined) ||
        size.some((v, i) => v > side * counts[i] - start[i])
      )
        invalid()
      const scale = coefficient ?? 1
      const origin: Vec3 = [
        spec.origin[0] + start[0] * cellM,
        spec.origin[1] + start[1] * cellM,
        spec.origin[2] + start[2] * cellM,
      ]
      const n = count({ origin, size, cellM })
      const prev = last?.condition === condition ? last : undefined
      const same = prev && prev.token === entry.token
      const base = prev && (same || prev.token === entry.parent) ? prev.value : undefined
      const full = !base
      const cells = entry.pages
      const [nx, ny, nz] = size
      let storage: Storage | undefined
      let copiedBytes = 0,
        allocatedBytes = 0,
        evaluated = 0
      const allocate = () => {
        if (base && base.storage.readers === 0) {
          // A failed or interrupted update must not leave a partially written predecessor.
          last = undefined
          return base.storage
        }
        const b = base?.storage.block
        const states = b ? b.states.slice() : new Uint8Array(n)
        const density = b ? b.density.slice() : new Float32Array(n)
        const columns = base?.storage.columns?.slice()
        allocatedBytes = n * 5 + (columns?.byteLength ?? 0)
        if (b) copiedBytes = allocatedBytes
        return { readers: 0, block: { origin, size, cellM, states, density, hasDensity: true }, columns }
      }
      if (full) storage = allocate()
      const write = (src: number, dst: number) => {
        const value = src * scale
        if (src < 0 || !Number.isFinite(Math.fround(value)) || (value > 0 && Math.fround(value) === 0))
          fail('voxelValue', [dst], 'Invalid extinction coefficient.')
        const out = (storage ??= allocate())
        out.block.states[dst] = value > 0 ? voxel.occupied : voxel.empty
        out.block.density[dst] = value
        if (out.columns) out.columns[Math.floor(dst / nx)] = -1
        evaluated++
      }
      function apply(page: FieldTile, delta: 'all' | readonly number[]) {
        const { index, values } = page
        const x = index[0] * side - start[0],
          y = index[1] * side - start[1],
          z = index[2] * side - start[2]
        if (x >= nx || y >= ny || z >= nz || x + side <= 0 || y + side <= 0 || z + side <= 0) return
        if (delta === 'all') {
          const endX = Math.min(side, nx - x),
            endY = Math.min(side, ny - y),
            endZ = Math.min(side, nz - z)
          for (let k = Math.max(0, -z); k < endZ; k++)
            for (let j = Math.max(0, -y); j < endY; j++) {
              const dst = x + nx * (y + j + ny * (z + k)),
                src = side * (j + side * k)
              for (let i = Math.max(0, -x); i < endX; i++) write(values[src + i], dst + i)
            }
        } else
          for (const i of delta) {
            const a = x + (i % side),
              b = y + (Math.floor(i / side) % side),
              c = z + Math.floor(i / (side * side))
            if (a >= 0 && b >= 0 && c >= 0 && a < nx && b < ny && c < nz)
              write(values[i], a + nx * (b + ny * c))
          }
      }
      if (full) {
        const [a, b, c] = start
        for (let z = Math.floor(c / side); z < Math.ceil((c + nz) / side); z++)
          for (let y = Math.floor(b / side); y < Math.ceil((b + ny) / side); y++)
            for (let x = Math.floor(a / side); x < Math.ceil((a + nx) / side); x++) {
              const tile = cells.get([x, y, z].join(','))
              if (tile) apply(tile, 'all')
              else if (spec.missing !== 'zero') invalid()
            }
      } else if (!same) {
        for (const change of work.changed) apply(cells.get(change.key)!, change.cells)
      }
      const value: Projected = {
        identity: Object.freeze({}),
        parent: base?.identity,
        storage: storage ?? base!.storage,
        work: Object.freeze({ full, evaluated, copiedBytes, allocatedBytes }),
      }
      last = { token: entry.token, condition, value }
      return value
    })
  }
  return {
    bind,
    clear() {
      last = undefined
    },
  }
}
