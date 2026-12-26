import type { Mask } from './masks'

type Worst = { seq: number; x: number; y: number; channel: 'r' | 'g' | 'b' }
function histogram(width: number) {
  const bins = new Uint32Array(511)
  let max = 0,
    n = 0,
    sum = 0,
    worst: Worst | null = null
  return {
    add(error: number, seq: number, i: number) {
      n++
      sum += error
      bins[error]++
      if (error > max) {
        max = error
        const p = Math.floor(i / 3)
        worst = {
          seq,
          x: p % width,
          y: Math.floor(p / width),
          channel: (['r', 'g', 'b'] as const)[i % 3],
        }
      }
    },
    exact(count: number) {
      n += count
      bins[0] += count
    },
    result() {
      if (!n) throw Error('Empty RGB region')
      const rank = Math.ceil(n * 0.99)
      let p99 = 0,
        cum = 0
      for (; p99 <= 510; p99++) {
        cum += bins[p99]
        if (cum >= rank) break
      }
      return { n, mean: sum / n, p99, max, worst }
    },
  }
}

/** Colour errors are signed until after temporal differencing. A null pair denotes two
 * equal RGB digests at this instant, which can still have nonzero temporal error. */
export function compareRgb(width: number, height: number) {
  const length = width * height * 3
  const previous = new Int16Array(length)
  const all = histogram(width),
    held = histogram(width),
    moving = histogram(width)
  const edges = histogram(width),
    reveals = histogram(width),
    plane = histogram(width)
  let seq = 60
  let wasEqual = true
  return {
    frame(mask: Mask, buffers: readonly [Uint8Array, Uint8Array] | null) {
      if (mask.seq !== seq) throw Error('Changed sequence ' + mask.seq)
      if (buffers?.some((rgb) => rgb.length !== length)) throw Error('Different colour dimensions')
      const motion = seq >= 120 && seq < 240
      const group = motion ? moving : held
      if (!buffers && wasEqual) {
        all.exact(length)
        group.exact(length)
      } else {
        const a = buffers?.[0],
          b = buffers?.[1]
        for (let i = 0; i < length; i++) {
          const error = b && a ? b[i] - a[i] : 0
          all.add(Math.abs(error), seq, i)
          group.add(Math.abs(motion ? error - previous[i] : error), seq, i)
          previous[i] = error
        }
      }
      function local(h: typeof all, pixel: number) {
        if (pixel < 0 || pixel >= width * height) throw Error('Invalid local mask')
        for (let i = pixel * 3; i < pixel * 3 + 3; i++) h.add(Math.abs(previous[i]), seq, i)
      }
      for (const [pixel] of mask.edges) local(edges, pixel)
      for (const [pixel] of mask.reveals) local(reveals, pixel)
      for (const pixel of mask.still) local(plane, pixel)
      wasEqual = !buffers
      seq++
    },
    finish() {
      if (seq !== 300) throw Error('Incomplete colour sequence')
      const absolute = all.result(),
        still = held.result(),
        travel = moving.result()
      const pass =
        still.mean <= 0.25 && travel.mean <= 0.25 && [absolute, still, travel].every((v) => v.p99 <= 1)
      return {
        pass,
        absolute,
        still,
        travel,
        edges: edges.result(),
        reveals: reveals.result(),
        plane: plane.result(),
      }
    },
  }
}
