// A local measure of summit-to-saddle relief. Flood an eight-connected
// window from high to low. When two islands meet, the lower summit is
// paired with that saddle. Discard the highest summit and components
// already open at the window edge. Heights and thresholds are in metres.
// This is a clipped-window diagnostic, not a global prominence catalogue.
export function prominence(side, heights) {
  if (
    !Number.isInteger(side) ||
    side < 3 ||
    heights.length !== side ** 2 ||
    !heights.every(Number.isFinite)
  )
    throw new RangeError('표고 표본을 확인하세요.')
  const count = side * side
  // Highest level at which this summit can reach the window edge. A level
  // saddle and a level boundary can appear in either raster order. Exclude
  // the island only if it had a way out strictly ABOVE its merge saddle.
  const edge = new Float64Array(count).fill(-Infinity)
  const island = new Int32Array(count).fill(-1)
  const order = Uint32Array.from({ length: count }, (_, i) => i)
  order.sort((a, b) => heights[b] - heights[a] || a - b)
  const peaks = []
  const root = (i) => {
    while (island[i] !== i) {
      island[i] = island[island[i]]
      i = island[i]
    }
    return i
  }
  for (const i of order) {
    const x = i % side,
      z = Math.floor(i / side)
    island[i] = i
    if (x === 0 || z === 0 || x === side - 1 || z === side - 1) edge[i] = heights[i]
    for (let v = Math.max(0, z - 1); v <= Math.min(side - 1, z + 1); v++)
      for (let u = Math.max(0, x - 1); u <= Math.min(side - 1, x + 1); u++) {
        const k = u + v * side
        if (island[k] === -1) continue
        let a = root(i),
          b = root(k)
        if (a === b) continue
        if (heights[a] < heights[b] || (heights[a] === heights[b] && a > b)) [a, b] = [b, a]
        const relief = heights[b] - heights[i]
        if (relief > 0 && edge[b] <= heights[i]) peaks.push(relief)
        island[b] = a
        edge[a] = Math.max(edge[a], Math.min(heights[i], edge[b]))
      }
  }
  return peaks.sort((a, b) => b - a)
}
