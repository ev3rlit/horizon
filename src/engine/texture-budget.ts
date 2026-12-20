/** GPU payload, including each mip through 1x1. Excludes host decode and driver overhead. */
export function mipBytes(width: number, height = width, channels = 4) {
  if (![width, height, channels].every((n) => Number.isSafeInteger(n) && n > 0))
    throw RangeError('Invalid texture dimensions')
  let bytes = 0
  for (;;) {
    bytes += width * height * channels
    if (!Number.isSafeInteger(bytes)) throw RangeError('Texture is too large')
    if (width === 1 && height === 1) return bytes
    width = Math.max(1, Math.floor(width / 2))
    height = Math.max(1, Math.floor(height / 2))
  }
}

export interface TextureDemand<K extends string> {
  /** Same underlying maps must have the same key across instances and views. */
  key: K
  bytes: number
  /** Positive projected importance. Current views precede speculative demand. */
  visible: number
  predicted?: number
}

/** One ledger per scene. Hold a reservation from before fetch until the last
 * binding (including a fading surface) has been released. No renderer dependency. */
export class TextureBudget<K extends string = string> {
  private held = new Map<K, number>()
  private used: number
  private peak: number
  constructor(
    readonly limit: number,
    readonly pinned = 0,
  ) {
    if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(pinned) || pinned < 0 || limit < pinned)
      throw RangeError('Insufficient texture budget for pinned maps')
    this.used = this.peak = pinned
  }
  get stats() {
    return {
      limit: this.limit,
      pinned: this.pinned,
      reserved: this.used,
      peak: this.peak,
      sets: this.held.size,
    }
  }
  release(key: K) {
    const bytes = this.held.get(key)
    if (bytes !== undefined) {
      this.used -= bytes
      this.held.delete(key)
    }
  }
  /** Selection decides what should stay. Admission also accounts for outgoing
   * allocations. Retry blocked work after releasing them, never borrow bytes. */
  plan(demands: Iterable<TextureDemand<K>>) {
    const unique = new Map<K, TextureDemand<K>>()
    for (const { key, bytes, visible, predicted = 0 } of demands) {
      const old = unique.get(key)
      if (
        !Number.isSafeInteger(bytes) ||
        bytes <= 0 ||
        (old && old.bytes !== bytes) ||
        (this.held.has(key) && this.held.get(key) !== bytes) ||
        !Number.isFinite(visible) ||
        !Number.isFinite(predicted) ||
        visible < 0 ||
        predicted < 0
      )
        throw RangeError('Invalid texture demand: ' + key)
      if (!old) unique.set(key, { key, bytes, visible, predicted })
      else {
        old.visible = Math.max(old.visible, visible)
        old.predicted = Math.max(old.predicted!, predicted)
      }
    }
    const score = (d: TextureDemand<K>) =>
      (d.visible || d.predicted!) * (this.held.has(d.key) ? 1.15 : 1)
    const order = [...unique.values()]
      .filter((d) => d.visible || d.predicted)
      .sort(
        (a, b) =>
          Number(!!b.visible) - Number(!!a.visible) || score(b) - score(a) || (a.key < b.key ? -1 : 1),
      )
    const selected = new Set<K>()
    let room = this.limit - this.pinned
    for (const { key, bytes } of order) {
      if (bytes > room) continue
      room -= bytes
      selected.add(key)
    }
    const retire = [...this.held.keys()].filter((key) => !selected.has(key))
    const admitted = new Set<K>()
    for (const key of selected) {
      const bytes = unique.get(key)!.bytes
      if (!this.held.has(key)) {
        if (bytes > this.limit - this.used) continue
        this.held.set(key, bytes)
        this.used += bytes
        this.peak = Math.max(this.peak, this.used)
      }
      admitted.add(key)
    }
    return {
      admitted,
      retire,
      waiting: selected.size - admitted.size,
      denied: order.length - selected.size,
    }
  }
}

const MiB = 2 ** 20
export type MaterialStreaming = false | { budgetMiB?: number }

/** One stage ceiling, including any existing specialized scan sub-budget. */
export function materialBudget(settings?: MaterialStreaming, scansMiB = 0) {
  if (settings === false) return
  const limit = settings?.budgetMiB ?? Math.max(384, scansMiB + 128)
  if (
    !Number.isSafeInteger(limit) ||
    !Number.isSafeInteger(scansMiB) ||
    scansMiB < 0 ||
    limit <= scansMiB ||
    (settings?.budgetMiB !== undefined && limit > 16384) ||
    scansMiB > 16384
  )
    throw RangeError('Invalid material or scan texture budget')
  return { limit: limit * MiB, scans: scansMiB * MiB, available: (limit - scansMiB) * MiB }
}

/** Screen diameter in pixels. The dead band keeps jitter from triggering IO. */
export function materialDemand(pixels: number, baseSize: number, wasHigh: boolean) {
  return pixels >= baseSize * (wasHigh ? 0.68 : 0.9) ? pixels : 0
}
