import { modelSourceSchema, type ModelSource } from 'everlight-engine/modeling'
import armor from './armor.source.json' with { type: 'json' }

// P2 analysis fixture. Retain the eight P1 calls and expose only the requested floor modules.
export function corridorSource(first = 0, end = 8): ModelSource {
  const source = modelSourceSchema.parse(armor)
  source.id = 'corridor'
  source.outputs = []
  for (let i = first; i < end; i++) {
    const id = 'm' + i
    source.program.compose.push({
      use: 'part.place@1',
      options: { id, input: 'plate', position: [10 * i + 5, 0, 3] },
    })
    source.outputs.push(id)
  }
  return source
}
