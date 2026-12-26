/** Runs experiments of the sky, cloud and fog tests and compares what they show. */
import { fileURLToPath } from 'node:url'
import { unpack, type Picture } from '../../tools/images'
import type { Backend, Scope } from './atmosphere.entry'
import type { Settings } from './atmosphere.experiments'
import { withGpuPage } from './harness'

export type { Backend } from './atmosphere.entry'
export { savePicture, type Picture } from '../../tools/images'
export const backends = ['webgpu', 'webgl2'] as const
export const artifact = (name: string) =>
  fileURLToPath(new URL(`../../../../artifacts/rendering/p2/${name}.png`, import.meta.url))

export type Shots = Readonly<{
  picture(frame: number, id: string): Picture
  timings: readonly Readonly<Record<string, number | null>>[]
}>
/** Runs several experiments in one page. */
export const runAll = (
  runs: readonly (readonly [backend: Backend, name: string, settings?: Settings])[],
): Promise<Shots[]> =>
  withGpuPage(
    fileURLToPath(new URL('./atmosphere.entry.ts', import.meta.url)),
    async (page) => {
      const found: Shots[] = []
      for (const [backend, name, settings = {}] of runs) {
        const { shots, timings } = await page.evaluate(
          ([b, n, s]) => (globalThis as unknown as Scope).sky(b, n, s),
          [backend, name, settings] as const,
        )
        found.push({
          timings,
          picture(frame, id) {
            const shot = shots[`${frame} ${id}`]
            if (!shot) throw new Error(`Nobody took ${id} in frame ${frame}`)
            return unpack(shot)
          },
        })
      }
      return found
    },
    { gpu: 'profile' },
  )
export const texel = ({ data, width, channels }: Picture, x: number, y: number): number[] => [
  ...data.subarray((y * width + x) * channels, (y * width + x) * channels + channels),
]
const luminances = ({ data, channels, width, height }: Picture) =>
  Float64Array.from({ length: width * height }, (_, i) => {
    const k = i * channels
    return 0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2]
  })
/** How far two pictures are apart, as shares of the mean luminance of the first: on average, and for
 * all but the worst thousandth of the pixels. */
export function apart(a: Picture, b: Picture): Readonly<{ mean: number; most: number; worst: number }> {
  const [p, q] = [luminances(a), luminances(b)]
  const level = p.reduce((sum, value) => sum + value, 0) / p.length
  const gaps = p.map((value, i) => Math.abs(value - q[i]) / level).sort()
  if (gaps.some((gap) => !Number.isFinite(gap)))
    throw new Error('A picture has values that are no numbers')
  return {
    mean: gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length,
    most: gaps[Math.floor(gaps.length * 0.999)],
    worst: gaps[gaps.length - 1],
  }
}
