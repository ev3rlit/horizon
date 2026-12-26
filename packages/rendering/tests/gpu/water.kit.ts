/** Runs the experiments of the water tests in one page. */
import { fileURLToPath } from 'node:url'
import { unpack, type Picture } from '../../tools/images'
import { withGpuPage } from './harness'
import type { Backend, Scope } from './water.entry'
import type { Settings } from './water.experiments'

export type { Backend } from './water.entry'
export const backends = ['webgpu', 'webgl2'] as const
export type Shots = Readonly<{ picture(frame: number, id: string): Picture }>
export type Run = readonly [backend: Backend, name: string, settings?: Settings]
export const runAll = <const R extends Readonly<Record<string, Run>>>(runs: R) =>
  withGpuPage(
    fileURLToPath(new URL('./water.entry.ts', import.meta.url)),
    async (page) => {
      const found: Record<string, Shots> = {}
      for (const [key, [backend, name, settings = {}]] of Object.entries(runs)) {
        const { shots } = await page
          .evaluate(([b, n, s]) => (globalThis as unknown as Scope).water(b, n, s), [
            backend,
            name,
            settings,
          ] as const)
          .catch((cause: unknown) => {
            throw new Error(`The experiment ${key} failed`, { cause })
          })
        found[key] = {
          picture(frame, id) {
            const shot = shots[`${frame} ${id}`]
            if (!shot) throw new Error(`Nobody took ${id} in frame ${frame} of ${key}`)
            return unpack(shot)
          },
        }
      }
      return found as Readonly<Record<keyof R, Shots>>
    },
    { gpu: 'profile' },
  )
export const texel = ({ data, width, channels }: Picture, x: number, y: number): number[] => [
  ...data.subarray((y * width + x) * channels, (y * width + x) * channels + channels),
]
