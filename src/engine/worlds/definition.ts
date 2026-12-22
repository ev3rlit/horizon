import { z } from 'zod'
import type { CompileOptions } from '../composition/algebra.js'
import { gameSchema, type Game } from '../composition/schema.js'
import { compileGame, type GamePlan } from '../composition/simulation.js'
import { freeze, walkData } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, issue, type SourcePath } from '../result.js'

export const clockSchema = z.strictObject({
  source: z.enum(['virtual', 'realtime', 'manual']).default('virtual'),
  hz: z.int().min(1).max(1_000_000).default(60),
  scale: z.number().min(0).max(1000).default(1),
})
export type ClockPolicy = z.infer<typeof clockSchema>
const game: z.ZodType<Game> = gameSchema
export const definitionSchema = z.strictObject({
  id,
  game,
  scenes: z.array(z.strictObject({ id, scene: id })).default([]),
  assets: z.array(id).default([]),
  clock: clockSchema.prefault({}),
  capacity: z.int().min(1).max(65536).default(256),
})
export const projectSchema = z.strictObject({
  version: z.literal(1),
  scenes: z.array(z.strictObject({ id, game })).default([]),
  definitions: z.array(definitionSchema).min(1),
})
export type WorldDefinition = z.input<typeof definitionSchema>
export type WorldProject = z.input<typeof projectSchema>
export type LinkedWorld = {
  readonly spec: z.output<typeof definitionSchema>
  readonly plan: GamePlan
  readonly source: SourcePath
}

export function compileError(code: string, path: SourcePath): never {
  throw new EngineFault(issue('world.' + code, { phase: 'compile', path }))
}

export function atPath<T>(path: SourcePath, fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    const problem = asIssue(error, 'compile', 'world.invalid')
    throw new EngineFault({ ...problem, path: [...path, ...problem.path] })
  }
}

export function linkWorlds(input: unknown, options?: CompileOptions) {
  walkData(input, {
    independent: (path) => path.length === 3 && path[2] === 'game',
    table: (path) => path.length === 4 && path[2] === 'game' && path[3] === 'entities',
  })
  const ir = freeze(atPath([], () => projectSchema.parse(input)))
  const scenes = new Map<string, GamePlan>()
  for (const [i, scene] of ir.scenes.entries()) {
    if (scenes.has(scene.id)) compileError('duplicate', ['scenes', i, 'id'])
    scenes.set(
      scene.id,
      atPath(['scenes', i, 'game'], () => compileGame(scene.game, options)),
    )
  }
  function scene(key: string) {
    return scenes.get(key) ?? compileError('scene', ['scenes', key])
  }
  const worlds = new Map<string, LinkedWorld>()
  for (const [i, spec] of ir.definitions.entries()) {
    const source = freeze(['definitions', i])
    if (worlds.has(spec.id)) compileError('duplicate', [...source, 'id'])
    const placements = new Set<string>()
    for (const [index, item] of spec.scenes.entries()) {
      if (!scenes.has(item.scene)) compileError('scene', [...source, 'scenes', index, 'scene'])
      if (placements.has(item.id)) compileError('duplicate', [...source, 'scenes', index, 'id'])
      placements.add(item.id)
    }
    const plan = atPath([...source, 'game'], () => compileGame(spec.game, options))
    worlds.set(spec.id, Object.freeze({ spec, plan, source }))
  }
  function definition(name: string) {
    const entry = worlds.get(name)
    if (!entry) compileError('definition', ['definitions', name])
    return entry
  }
  return Object.freeze({ ir, definition, scene })
}
export type LinkedProject = ReturnType<typeof linkWorlds>
