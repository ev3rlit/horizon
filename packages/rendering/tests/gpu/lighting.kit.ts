import { fileURLToPath } from 'node:url'
import { difference, unpack, type Picture } from '../../tools/images'
import { openSession } from '../../tools/session'
import type { Captured, CaptureRequest } from '../../tools/session.page'

export type Backend = 'webgpu' | 'webgl2'
export const backends = ['webgpu', 'webgl2'] as const
const path = (name: string) => fileURLToPath(new URL(`./${name}.scene.ts`, import.meta.url))
export const artifact = (name: string) =>
  fileURLToPath(new URL(`../../../../artifacts/rendering/p1/${name}.png`, import.meta.url))

/** Draws a scene of this folder and returns textures of it, or the finished `frame`. */
export async function capture(
  name: string,
  backend: Backend,
  wanted: readonly (string | CaptureRequest)[],
  frames = 3,
): Promise<Picture[]> {
  const session = await openSession(path(name), { backend, frames, retain: true })
  try {
    const pictures: Picture[] = []
    for (const what of wanted) {
      const request = typeof what === 'string' ? { id: what } : what
      const { summary, base64 } = (await session.ask({ ask: 'capture', ...request })) as Captured
      if (summary.notFinite) throw new Error(`${request.id} has ${summary.notFinite} broken values`)
      pictures.push(unpack({ ...summary, base64 }))
    }
    return pictures
  } finally {
    await session.close()
  }
}
export const texel = ({ data, width, channels }: Picture, x: number, y: number): number[] => [
  ...data.subarray((y * width + x) * channels, (y * width + x) * channels + channels),
]
export { difference, savePicture, type Picture } from '../../tools/images'
/** Fails unless two pictures of the display are equal but for rounding. */
export function assertAlike(a: Picture, b: Picture, limits = { mean: 0.1, p99: 1 }): void {
  const found = difference(a, b)
  if (!(found.mean <= limits.mean && found.p99 <= limits.p99))
    throw new Error(`The pictures differ: ${JSON.stringify(found)}`)
}
