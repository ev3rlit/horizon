import type { SourcePath, World } from './core.js'
import { located, relocateProjection, type Diagnose, type SourceDocument } from './input.js'
import { mapSources, remapSource } from './locations.js'

export type RecipeFiles = {
  project?: SourceDocument
  base?: SourceDocument
  added?: readonly SourceDocument[]
}
type Site = { input: SourceDocument; path: SourcePath; ancestor?: boolean } | undefined
type Game = NonNullable<World['simulation']>['game']
type Section = 'entities' | 'systems' | 'inputs' | 'bindings'

function at(input: SourceDocument | undefined, ...path: SourcePath): Site {
  return input && { input, path }
}
function child(site: Site, ...path: SourcePath): Site {
  return site?.ancestor ? site : site && at(site.input, ...site.path, ...path)
}
export function within<T>(site: Site, read: () => T): T {
  if (!site) return read()
  const { diagnose } = site.input
  return located(
    site.path.length ? remapSource(diagnose, diagnose, (path) => [...site.path, ...path]) : diagnose,
    read,
  )
}

/** Record where each already-lowered section came from. The engine still
 * expands each feature once and decides which assemblies are valid. None
 * of these positions are serialized into a project, world or snapshot. */
export function recipeLocations(count: number, files: RecipeFiles) {
  const { project, base, added = [] } = files
  const original = count - added.length
  const roots: Record<Section, Site[]> = { entities: [], systems: [], inputs: [], bindings: [] }
  const template = base ? at(base) : at(project, 'base')
  const part = (index: number) =>
    index < original ? at(project, 'parts', index) : at(added[index - original])
  function append(section: Section, items: readonly unknown[] | undefined, site: Site) {
    if (!items) return
    for (let i = 0; i < items.length; i++) roots[section].push(child(site, i))
  }
  function game(value: Game, site: Site) {
    append('entities', value.entities, child(site, 'entities'))
    append('systems', value.systems, child(site, 'systems'))
  }
  function trace(site: Site): SourceDocument['trace'] {
    const start = { entities: roots.entities.length, systems: roots.systems.length }
    return (section, index, path, project) => {
      const position = start[section] + index
      if (site) {
        const target = [...site.path, ...path]
        const local = project && ((p: SourcePath) => project([section, index, ...p.slice(2)]))
        site.input.trace(section, position, target, relocateProjection(local, path, target))
      }
      roots[section][position] = at(site?.input, section, position)
    }
  }
  function locate(path: SourcePath): Site {
    if (path[0] === 'parts' && typeof path[1] === 'number') return child(part(path[1]), ...path.slice(2))
    const simulation = path[0] === 'simulation' ? path.slice(1) : path
    const [group, index, ...rest] = simulation[0] === 'game' ? simulation.slice(1) : simulation
    if (
      (group === 'entities' || group === 'systems' || group === 'inputs' || group === 'bindings') &&
      typeof index === 'number'
    )
      return child(roots[group][index], ...rest)
    if (path[0] === 'simulation') return project ? at(project, 'parts') : undefined
    return undefined
  }
  const main = project ?? added[0] ?? base
  const diagnose: Diagnose = main
    ? mapSources(main.diagnose, (path) => {
        const site = locate(path)
        return site && { diagnose: site.input.diagnose, path: site.path, ancestor: site.ancestor }
      })
    : () => []
  return {
    part,
    diagnose,
    trace,
    game,
    template(score: World['simulation']) {
      const site = child(template, 'simulation')
      if (!score) return
      game(score.game, child(site, 'game'))
      append('bindings', score.bindings, child(site, 'bindings'))
      append('inputs', score.inputs, child(site, 'inputs'))
    },
    replay: (site: Site, inputs: readonly unknown[]) => append('inputs', inputs, site),
    binding: (site: Site) => roots.bindings.push(site),
    single: (site: Site, group: 'entities' | 'systems') => roots[group].push(site),
    scenario(site: Site, ir: { game: Game; inputs: readonly unknown[] }) {
      // A separate scenario can carry expansion traces relative to its own
      // root. An embedded one is already the portable scenario IR.
      game(ir.game, site?.path.length ? child(site, 'game') : site)
      const doc = site?.input.value
      if (site && !site.path.length && doc && typeof doc === 'object' && 'compose' in doc) {
        // The scenario compiler may expand catalog rows and sort scheduled
        // inputs. Its entity trace cannot identify the original input index.
        const schedule = { input: site.input, path: ['inputs'], ancestor: true }
        for (const _ of ir.inputs) roots.inputs.push(schedule)
      } else append('inputs', ir.inputs, child(site, 'inputs'))
    },
    domain(site: Site, ir: { game: Game; bindings: readonly unknown[] }) {
      game(ir.game, child(site, 'game'))
      append('bindings', ir.bindings, child(site, 'bindings'))
    },
  }
}
