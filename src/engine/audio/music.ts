import { exactTicks } from '../chrono/ticks.js'
import { expandParts, type EditStep } from '../composition/overrides.js'
import type { Seconds } from '../composition/schema.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, attempt, issue, type Result, type SourcePath } from '../result.js'
import { musicSchema, type Music, type MusicPart, type Stem, type Route } from './schema.js'

export const maxStems = 32
export type StemLayout = Readonly<{ id: string; source: SourcePath }>
export type Routing = Readonly<{
  id: string
  entity?: string
  target: number
  duration: Seconds
  source: SourcePath
}>
export type MusicPlan = Readonly<{
  ir: Music
  stems: readonly StemLayout[]
  routes: readonly Routing[]
  steps: readonly EditStep[]
}>
export function compileMusic(source: unknown): MusicPlan {
  checkTree(source)
  const ir = musicSchema.parse(source)
  const { active, steps } = expandParts<MusicPart, Stem | Route>('music', ir.parts, (part) => {
    switch (part.kind) {
      case 'music':
        return { kind: 'group', parts: part.parts }
      case 'stem':
        return { kind: 'add', item: part, scope: 'stem' }
      case 'onOutput':
        return { kind: 'add', item: part, scope: 'route' }
      case 'replaceRoute':
        return { kind: 'replace', item: part.route, field: 'route', scope: 'route' }
      case 'removeRoute':
        return { kind: 'remove', id: part.id, scope: 'route' }
      case 'removeStem':
        return { kind: 'remove', id: part.id, scope: 'stem' }
    }
  })
  const stems: StemLayout[] = []
  const slots = new Map<string, number>()
  for (const { item, source } of active.values()) {
    if (item.kind !== 'stem') continue
    if (stems.length >= maxStems)
      throw new EngineFault(
        issue('music.capacity', { phase: 'compile', path: source, context: { limit: maxStems } }),
      )
    slots.set(item.id, stems.length)
    stems.push({ id: item.id, source })
  }
  if (!stems.length) throw new EngineFault(issue('music.empty', { phase: 'compile', path: ['parts'] }))
  const routes: Routing[] = []
  for (const { item, source } of active.values()) {
    if (item.kind !== 'onOutput') continue
    const { id, entity, fade } = item
    const target = slots.get(fade.target)
    if (target === undefined)
      throw new EngineFault(
        issue('music.target', {
          phase: 'compile',
          path: [...source, 'fade', 'target'],
          context: { id: fade.target },
        }),
      )
    if (exactTicks(fade.duration) === undefined)
      throw new EngineFault(
        issue('music.precision', { phase: 'compile', path: [...source, 'fade', 'duration'] }),
      )
    routes.push({ id, ...(entity ? { entity } : {}), target, duration: fade.duration, source })
  }
  return freeze({ ir, stems, routes, steps })
}
export const compileMusicResult = (source: unknown): Result<MusicPlan> =>
  attempt(() => compileMusic(source), 'compile', 'music.invalid')
export const inspectMusic = ({ ir, stems, routes, steps }: MusicPlan) =>
  Object.freeze({ id: ir.id, stems, routes, steps })
