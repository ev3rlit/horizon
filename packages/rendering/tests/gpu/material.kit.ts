import { fileURLToPath } from 'node:url'
import { unpack, type Picture } from '../../tools/images'
import { openSession } from '../../tools/session'
import type { Captured } from '../../tools/session.page'

/** Draws a scene of this folder and reads some of its textures back. */
export async function captureScene(name: string, backend: 'webgpu' | 'webgl2', ids: readonly string[]) {
  const file = fileURLToPath(new URL(`./${name}.scene.ts`, import.meta.url))
  const session = await openSession(file, { backend, frames: 2, retain: true })
  try {
    const pictures: Record<string, Picture> = {}
    for (const id of ids) {
      const { summary, base64 } = (await session.ask({ ask: 'capture', id })) as Captured
      pictures[id] = unpack({ ...summary, base64 })
    }
    return pictures
  } finally {
    await session.close()
  }
}
