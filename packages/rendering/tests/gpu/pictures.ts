/** Puts crops of several pictures side by side, enlarged, for people to compare. */
import { unpack } from '../../tools/images'

type Picture = ReturnType<typeof unpack>
export function sheet(
  pictures: readonly Picture[],
  [left, top, width, height]: readonly [number, number, number, number],
  zoom: number,
): Picture {
  const gap = 4
  const columns = Math.min(pictures.length, Math.max(1, Math.floor(1600 / (width * zoom))))
  const rows = Math.ceil(pictures.length / columns)
  const [w, h] = [columns * (width * zoom + gap) - gap, rows * (height * zoom + gap) - gap]
  const data = new Float32Array(w * h * 3).fill(1)
  pictures.forEach((item, n) => {
    const x0 = (n % columns) * (width * zoom + gap)
    const y0 = Math.floor(n / columns) * (height * zoom + gap)
    for (let y = 0; y < height * zoom; y++)
      for (let x = 0; x < width * zoom; x++) {
        const from =
          ((top + Math.floor(y / zoom)) * item.width + left + Math.floor(x / zoom)) * item.channels
        for (let c = 0; c < 3; c++) data[((y0 + y) * w + x0 + x) * 3 + c] = item.data[from + c]
      }
  })
  return { ...pictures[0], width: w, height: h, channels: 3, data }
}
