import { err, ok, type EngineIssue, type Result } from '../engine'
import { characterGeometry } from '../features/geometry/character'
import type { Renderer, RenderView, ViewOptions } from '../host/types'
import type { Document, Feature } from '../ir/types'
import { asFault } from '../ir/fault'

export type CharacterViewOptions = Omit<ViewOptions, 'document'> & {
  geometry?: Parameters<typeof characterGeometry>[0]
  /** Compose the entire document with the supplied replacement for geometry(). */
  document: (geometry: Feature) => Document
}
export type CharacterView = {
  view: RenderView
  path: 'cpu' | 'vertex'
  rejected: readonly EngineIssue[]
}

/** Prepare a complete render view for a deformed world and report the selected path.
 * Automatic selection retries on the CPU only for capacity or feature limits. */
export async function openCharacterView(
  renderer: Renderer,
  options: CharacterViewOptions,
): Promise<Result<CharacterView>> {
  const { document, geometry, ...rest } = options
  const requested = rest.world.deformations?.path ?? 'auto'
  const candidates = requested === 'auto' ? (['vertex', 'cpu'] as const) : [requested]
  const rejected: EngineIssue[] = []
  for (const path of candidates) {
    try {
      const view = await renderer.view({
        ...rest,
        document: document(characterGeometry(geometry, path)),
      })
      return ok({ view, path, rejected })
    } catch (error) {
      const cause = asFault(error, 'characterView').data
      rejected.push(cause)
      if (
        requested !== 'auto' ||
        !['render.limit', 'render.unsupported', 'animation.capacity'].includes(cause.code)
      )
        return err(cause)
    }
  }
  const last = rejected.at(-1)!
  return err({
    ...last,
    context: {
      ...last.context,
      attempts: rejected.map(({ code, path, context }, i) => ({
        implementation: candidates[i],
        code,
        path,
        context,
      })),
    },
  })
}
