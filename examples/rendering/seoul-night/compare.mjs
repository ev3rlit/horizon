// Compare native, unscaled screenshots with the original survey. This runs
// offline and never supplies image data to the renderer.
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'

const reference = new URL(
  '../../../docs/features/virtualized-radiance/references/seoul-panorama.png',
  import.meta.url,
)
const areas = {
  ridge: [0, 0, 1634, 240],
  west: [0, 320, 520, 680],
  east: [1375, 320, 1634, 680],
  avenue: [1240, 480, 1375, 675],
  lattice: [1094, 417, 1210, 635],
  lowerWest: [405, 707, 612, 909],
  foreground: [0, 900, 1634, 962],
}

function profile(path) {
  const { width, height, data } = PNG.sync.read(readFileSync(path))
  if (path === reference ? width !== 1634 || height !== 962 : width !== 1920 || height !== 1080)
    throw Error('Expected the original survey or a 1920 by 1080 native capture')
  // Retain the height-based framing of the first comparison, including
  // fractional edge pixels, for direct comparisons with earlier measurements.
  const scale = height / 962
  const pad = (width - scale * 1634) / 2
  return Object.fromEntries(
    Object.entries(areas).map(([name, [x0, y0, x1, y1]]) => {
      const values = []
      let bright = 0
      for (let y = Math.floor(y0 * scale); y < y1 * scale; y++) {
        for (let x = Math.floor(x0 * scale + pad); x < x1 * scale + pad; x++) {
          const i = 4 * (y * width + x)
          const value = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
          values.push(value)
          if (value >= 160) bright++
        }
      }
      values.sort((a, b) => a - b)
      return [
        name,
        {
          median: +values[values.length >> 1].toFixed(1),
          brightPercent: +((100 * bright) / values.length).toFixed(1),
        },
      ]
    }),
  )
}

const files = process.argv.slice(2)
if (!files.length) throw Error('Pass one or more 1920 by 1080 scene PNGs')
console.log(JSON.stringify({ reference: profile(reference), captures: files.map(profile) }, null, 2))
