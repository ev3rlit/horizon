import type { ComponentType } from 'react'
import type { Editor } from '../model/editor'
import type { World } from '../../../engine/src/world'
import { declarationSource } from '../../../engine/src/authoring'
import { EngineFault } from '../../../engine/src/result'

export type Presentation = {
  View: ComponentType<{ editor: Editor }>
  validate: (world: World) => void
  dispose: () => void
}
export type GameSource = { text: string; path: string }

// Project files are inert data. Only statically registered adapters can be instantiated.
export async function presentation(game?: GameSource): Promise<Presentation | undefined> {
  if (!game) return
  const source = declarationSource(
    game.text,
    /\.json$/i.test(game.path) ? 'json' : 'yaml',
    game.path,
  ).read()
  if (!source.ok) throw new EngineFault(source.error)
  const data = source.value
  if (data && typeof data === 'object' && 'kind' in data && data.kind === 'everlight.motion-assembly') {
    const adapter = await import('../../../../examples/motion-deformation/src/editor')
    return adapter.present(data)
  }
}
