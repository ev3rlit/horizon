import { readFileSync } from 'node:fs'
import type { footprint } from './benchmark'
import type { Comparison } from './measure'
import type { winterPlates } from './level/plates'

export type Plate = { id: string; name: string; note: string; bytes: Buffer }

export function viewer(
  reference: Buffer,
  plates: Plate[],
  result: Comparison,
  geometry: ReturnType<typeof footprint>,
  light?: ReturnType<typeof winterPlates>['light'],
) {
  const data = (b: Buffer) => 'data:image/png;base64,' + b.toString('base64')
  const content = {
    reference: data(reference),
    plates: plates.map(({ bytes, ...meta }) => ({ ...meta, src: data(bytes) })),
    result,
    geometry,
    light,
  }
  return readFileSync(new URL('viewer.html', import.meta.url), 'utf8').replace('{{DATA}}', () =>
    JSON.stringify(content).replaceAll('<', '\\u003c'),
  )
}
