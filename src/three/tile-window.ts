// Stable integer tile addresses. Movement inside the cached rectangle
// never visits the terrain sampler. On a cut, reuse the same bounded pool.
export function tileWindow<T>(
  span: number,
  radius: number,
  allocate: () => T,
  bind: (tile: T, x: number, z: number) => void,
  retire?: (tile: T) => void,
) {
  const active = new Map<number, T>(),
    pool: T[] = []
  // Derive the radix from the working domain. Half-metre shoot tiles
  // need more than 14 bits per axis at the edge of an alpine survey.
  const half = Math.ceil(16000 / span),
    stride = 2 * half
  const extent = Math.ceil(radius / span)
  const side = extent * 2 + 1
  // Retain at most two old windows of CPU samples. No GPU buffer grows.
  // Reserve by tile address. The caller invalidates obsolete upload offsets
  // before retirement, while immutable heights and habitat remain reusable.
  const reserve = new Map<number, T>()
  const inactive = retire ? 2 * side * side : 0
  let lastX = Infinity,
    lastZ = Infinity
  const wanted = new Set<number>()
  // Iterate in world order, not insertion order. A step back across a
  // boundary must restore the exact same instance stream and draw order.
  const ordered: T[] = []
  return {
    capacity: side * side,
    gather(x: number, z: number, reach = radius) {
      const i = Math.floor(x / span),
        j = Math.floor(z / span),
        r = Math.ceil(reach / span)
      if (r > extent) throw Error('식생 타일 반경이 준비된 범위를 넘었습니다.')
      const signature = i * (extent + 1) + r
      if (lastX !== signature || lastZ !== j) {
        lastX = signature
        lastZ = j
        wanted.clear()
        for (let b = j - r; b <= j + r; b++)
          for (let a = i - r; a <= i + r; a++) {
            if (
              a * span >= 16000 ||
              b * span >= 16000 ||
              (a + 1) * span <= -16000 ||
              (b + 1) * span <= -16000
            )
              continue
            const dx = Math.max(0, Math.abs(i - a) - 1),
              dz = Math.max(0, Math.abs(j - b) - 1)
            if (dx * dx + dz * dz < r * r) wanted.add((a + half) * stride + b + half)
          }
        for (const [key, t] of active)
          if (!wanted.has(key)) {
            active.delete(key)
            if (retire) {
              retire(t)
              reserve.set(key, t)
            } else pool.push(t)
          }
        // Rescue all requested addresses before reusing any evicted storage.
        if (reserve.size)
          for (const key of wanted) {
            const tile = reserve.get(key)
            if (tile !== undefined) {
              reserve.delete(key)
              active.set(key, tile)
            }
          }
        if (reserve.size > inactive)
          for (const [key, t] of reserve) {
            reserve.delete(key)
            pool.push(t)
            if (reserve.size <= inactive) break
          }
        ordered.length = 0
        for (const key of wanted) {
          let t = active.get(key)
          if (t === undefined) {
            t = pool.pop() ?? allocate()
            bind(t, Math.floor(key / stride) - half, (key % stride) - half)
            active.set(key, t)
          }
          ordered.push(t)
        }
      }
      return ordered as readonly T[]
    },
    clear() {
      reserve.clear()
      ordered.length = 0
      active.clear()
      pool.length = 0
      wanted.clear()
      lastX = lastZ = Infinity
    },
  }
}
