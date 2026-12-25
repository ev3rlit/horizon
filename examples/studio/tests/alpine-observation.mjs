// Run inside the browser. A static sun and wind isolate camera movement.
// Each pair straddles an exact fade endpoint, not a different point in time.
export function observeCuts(renderer, rows, width = 320, height = 180) {
  const n = width * height
  function read(key) {
    const pixels = renderer.patch(key, width, height)
    let y = 0,
      y2 = 0,
      chroma = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i],
        g = pixels[i + 1],
        b = pixels[i + 2]
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      if (pixels[i + 3] !== 255) throw Error('non-opaque patch')
      y += l
      y2 += l * l
      chroma += g - (r + b) * 0.5
    }
    return {
      pixels,
      mean: y / n,
      sigma: Math.sqrt(Math.max(0, y2 / n - (y / n) ** 2)),
      greenExcess: chroma / n,
    }
  }
  function diff(a, b) {
    const bins = new Uint32Array(256)
    let channels = 0
    for (let i = 0; i < a.length; i += 4)
      for (let j = i; j < i + 3; j++) {
        const d = Math.abs(a[j] - b[j])
        bins[d]++
        channels += d
      }
    let q = 0,
      partial = bins[0]
    while (partial < 0.99 * 3 * n && q < 255) partial += bins[++q]
    return { mean: channels / (n * 3), p99: q }
  }
  return rows.map(({ name, distance, frames }) => {
    const first = read(frames[0])
    const middle = read(frames[1])
    const last = read(frames[2])
    const { mean, sigma, greenExcess } = middle
    return {
      name,
      distance,
      mean,
      sigma,
      greenExcess,
      deltaY: last.mean - first.mean,
      deltaGreen: last.greenExcess - first.greenExcess,
      before: diff(first.pixels, middle.pixels),
      after: diff(middle.pixels, last.pixels),
    }
  })
}
