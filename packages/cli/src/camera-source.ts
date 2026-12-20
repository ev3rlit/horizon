import { z } from 'zod'
import { defineWorld } from './core.js'
import { cameraConditions, cameraFields } from './camera-frame.js'
import { passThrough } from './contracts.js'
import { readSource, source, type Source } from './input.js'
import { text, type Environment } from './protocol.js'
import { type IdentifierQuery } from './registry.js'
import { worldPath } from './world.js'

export const input = z.strictObject({
  ...source,
  world: text.describe('World path or ID under worlds/').optional(),
  passThrough,
})
export const conditions = [{ when: 'world', then: { exclude: ['file', 'stdin', 'inputFormat'] } }]
export const selector = input.extend(cameraFields)
export const selection = [...conditions, ...cameraConditions]

export async function cameraSource(env: Environment, args: Source & { world?: string }) {
  const doc = await readSource(env, args.world ? { file: worldPath(args) } : args)
  return { doc, world: doc.interpret(defineWorld) }
}

export async function open(env: Environment, args: Source & { world?: string }) {
  return (await cameraSource(env, args)).world
}

export async function bookmarkNames({ file, world, env }: IdentifierQuery) {
  if ((!file && !world) || file === '-') return []
  return (await open(env, { file, world })).bookmarks?.map(({ id }) => id) ?? []
}
