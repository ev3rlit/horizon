import { checkPosition, rasterize, type SurfaceContact } from './contact.js'
import { checkedMaterial, type MaterialName, type SurfaceMaterial } from './material.js'

export interface FieldOptions {
  material: MaterialName | SurfaceMaterial
  /** World-space distance between adjacent grid samples, in metres. */
  cellSize?: number
  /** Maximum resident 32 × 32 tiles. Oldest modifications are evicted first. */
  maxTiles?: number
  /** Optional undeformed height, in metres. Never stored or modified. */
  baseHeight?: (x: number, z: number) => number
}

export interface SurfaceSample {
  height: number
  displacement: number
  /** Signed plastic and elastic contributions, in metres. */
  plastic: number
  elastic: number
  /** Material raised around the footprint, in metres. */
  rim: number
  compaction: number
  normal: [number, number, number]
}

/** @internal */
export const side = 32
/** @internal */
export const tileBytes = side * side * 16
/** @internal */
export interface Tile {
  x: number
  z: number
  version: number
  /** Double-precision origin for the cell timestamps. */
  epoch: number
  time: number
  data: Float32Array<ArrayBuffer>
}

// Reserve an extra bit for the footprint and GPU halo at the grid boundary.
// The combined key is still exact in a JS number, including negative tiles.
const key = (tx: number, tz: number) => tz * 2 ** 26 + tx
const index = (x: number, z: number) => ((z & (side - 1)) * side + (x & (side - 1))) * 4
const packed = (load: number) => -Math.expm1(-load)

/** Sparse world-space contact history. Advancing time never steps the whole grid. */
export class DeformationField {
  readonly material: Readonly<SurfaceMaterial>
  readonly cellSize: number
  readonly maxTiles: number
  private readonly base: (x: number, z: number) => number
  private readonly pages = new Map<number, Tile>()
  private readonly lifetime: number
  private clock = 0
  private revision = 0
  private evictions = 0

  constructor({ material, cellSize = 0.01, maxTiles = 512, baseHeight = () => 0 }: FieldOptions) {
    this.material = checkedMaterial(material)
    if (!Number.isFinite(cellSize) || cellSize <= 0 || !Number.isSafeInteger(maxTiles) || maxTiles < 1)
      throw new RangeError('Invalid grid size or tile budget')
    if (typeof baseHeight !== 'function') throw new RangeError('Expected a base height function')
    this.cellSize = cellSize
    this.maxTiles = maxTiles
    this.base = baseHeight
    this.lifetime = 24 * Math.max(this.material.recovery, this.material.rebound)
  }

  get time() {
    return this.clock
  }
  get stats() {
    return { tiles: this.pages.size, bytes: this.pages.size * tileBytes, evictions: this.evictions }
  }

  /** @internal Shared with the GPU uploader. No per-frame snapshot allocation. */
  get version() {
    return this.revision
  }
  /** @internal */
  tile(tx: number, tz: number) {
    return this.pages.get(key(tx, tz))
  }

  clear() {
    this.pages.clear()
    this.evictions = 0
    this.revision++
  }

  advance(seconds: number) {
    if (seconds < 0 || !Number.isFinite(this.clock + seconds))
      throw new RangeError('Time must advance by a finite, non-negative amount')
    this.clock += seconds
    // Insertion order is last modification order, so idle work is constant.
    while (this.pages.size) {
      const tile = this.pages.values().next().value!
      if (this.clock - tile.time < this.lifetime) break
      this.pages.delete(key(tile.x, tile.z))
      this.revision++
    }
  }

  private writable(x: number, z: number, version: number) {
    const tx = Math.floor(x / side),
      tz = Math.floor(z / side)
    const id = key(tx, tz)
    let page = this.pages.get(id)
    if (page?.version === version) return page
    if (page) {
      this.pages.delete(id)
      // Keep new stamps precise in long-lived worlds. Only rebase a tile
      // as part of a write, so recovery never dirties the GPU cache.
      const elapsed = this.clock - page.epoch
      if (elapsed >= 1024) {
        for (let i = 3; i < page.data.length; i += 4) page.data[i] -= elapsed
        page.epoch = this.clock
      }
    } else {
      let data: Float32Array<ArrayBuffer>
      if (this.pages.size === this.maxTiles) {
        const oldest = this.pages.values().next().value!
        this.pages.delete(key(oldest.x, oldest.z))
        this.evictions++
        data = oldest.data.fill(0)
      } else data = new Float32Array(side * side * 4)
      page = { x: tx, z: tz, version, epoch: this.clock, time: this.clock, data }
    }
    page.time = this.clock
    page.version = version
    this.pages.set(id, page)
    this.revision = version
    return page
  }

  /**
   * Integrate one pressure event at the current simulation time. Its duration
   * determines impulse only. Call advance once per frame for all contacts.
   * Returns false when no cell exceeded the material's yield stress.
   */
  apply(contact: SurfaceContact): boolean {
    const m = this.material,
      cs = this.cellSize,
      version = this.revision + 1
    rasterize(contact, cs, (p) => {
      let removed = 0
      for (let j = 0; j < p.weights.length; j++) {
        const stress = (p.weights[j] * p.pressure - m.yieldPa) * (p.exposure?.[j] ?? 1)
        if (!(stress > 0)) continue
        const x = p.x + (j % p.stride),
          z = p.z + Math.floor(j / p.stride)
        const { data, epoch } = this.writable(x, z, version),
          now = this.clock - epoch,
          i = index(x, z)
        const age = Math.max(0, now - data[i + 3])
        const decay = 2 ** (-age / m.recovery)
        const plastic = data[i] * decay,
          rim = data[i + 2] * decay
        const impulse = (stress * p.duration) / m.resistance
        // Store integrated overstress, not height. Exponential saturation leaves
        // progressively less room for another step. 16 is already >99.99998%.
        data[i] = Math.min(16, plastic + impulse)
        data[i + 1] = Math.min(16, data[i + 1] * 2 ** (-age / m.rebound) + impulse)
        data[i + 2] = rim * Math.exp(-impulse)
        data[i + 3] = now
        removed += (packed(data[i]) - packed(plastic)) * m.maxDepth * m.plasticity + rim - data[i + 2]
      }
      if (removed <= 0 || !m.redistribution || !p.rimWeight) return
      // All cells have the same area. Redistribute actual new plastic volume,
      // not the requested impulse, including when a tyre crosses an old rim.
      const lift = (removed * m.redistribution) / p.rimWeight
      for (let j = 0; j < p.weights.length; j++) {
        if (!(p.weights[j] < 0)) continue
        const x = p.x + (j % p.stride),
          z = p.z + Math.floor(j / p.stride)
        const { data, epoch } = this.writable(x, z, version),
          now = this.clock - epoch,
          i = index(x, z)
        const age = Math.max(0, now - data[i + 3])
        const decay = 2 ** (-age / m.recovery)
        data[i] *= decay
        data[i + 1] *= 2 ** (-age / m.rebound)
        data[i + 2] = Math.min(m.maxDepth, data[i + 2] * decay - p.weights[j] * lift)
        data[i + 3] = now
      }
    })
    return this.revision === version
  }

  // Resolve each corner before interpolation, just like the filtered GPU map.
  private interpolate(x: number, z: number, result?: SurfaceSample) {
    const u = x / this.cellSize,
      v = z / this.cellSize
    const x0 = Math.floor(u),
      z0 = Math.floor(v),
      m = this.material
    let offset = 0
    for (let j = 0; j < 4; j++) {
      const ix = x0 + (j & 1),
        iz = z0 + (j >> 1)
      const page = this.tile(Math.floor(ix / side), Math.floor(iz / side))
      if (!page) continue
      const data = page.data,
        i = index(ix, iz)
      const weight = (1 - Math.abs(u - ix)) * (1 - Math.abs(v - iz))
      const age = Math.max(0, this.clock - page.epoch - data[i + 3])
      const decay = 2 ** (-age / m.recovery)
      const compaction = weight * packed(data[i] * decay)
      const plastic = -m.maxDepth * m.plasticity * compaction
      const elastic =
        -m.maxDepth * (1 - m.plasticity) * weight * packed(data[i + 1] * 2 ** (-age / m.rebound))
      const rim = weight * data[i + 2] * decay
      offset += plastic + elastic + rim
      if (result) {
        result.compaction += compaction
        result.plastic += plastic
        result.elastic += elastic
        result.rim += rim
      }
    }
    return offset
  }

  displacementAt(x: number, z: number) {
    checkPosition(x, z, this.cellSize)
    return this.interpolate(x, z)
  }

  heightAt(x: number, z: number) {
    return this.displacementAt(x, z) + this.base(x, z)
  }

  sample(x: number, z: number): SurfaceSample {
    const d = this.cellSize
    checkPosition(x, z, d)
    const result: SurfaceSample = {
      height: 0,
      displacement: 0,
      plastic: 0,
      elastic: 0,
      rim: 0,
      compaction: 0,
      normal: [0, 1, 0],
    }
    result.displacement = this.interpolate(x, z, result)
    result.height = this.base(x, z) + result.displacement
    const nx = this.heightAt(x - d, z) - this.heightAt(x + d, z)
    const nz = this.heightAt(x, z - d) - this.heightAt(x, z + d)
    const len = Math.hypot(nx, 2 * d, nz)
    result.normal = [nx / len, (2 * d) / len, nz / len]
    return result
  }
}
