import { z } from 'zod'
import {
  compileMusicResult,
  crossfade,
  musicParts,
  musicResult,
  musicRouteSchema,
  musicSchema,
  musicStemSchema,
  onOutput,
  removeRoute,
  removeStem,
  replaceRoute,
  stem,
  type MusicPart,
} from './core-audio.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { editChoice, editParts, orderedOrigins, orderedParts } from './ordered-parts.js'
import { stemAccess, routeAccess } from './music-members.js'
import { elapsed } from './program.js'
import { inputFile, reject, text, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const id = musicSchema.shape.id
const operand = inputFile('A stem, route, edit, nested score or ordered list (- for stdin)')
export const scoreParts = orderedParts(musicParts.element, musicParts)

function compile(name: string, prefix: MusicPart[], additions: MusicPart[]) {
  const declaration = unwrap(musicResult(name, prefix, additions))
  return unwrap(compileMusicResult(declaration)).ir
}

export const scoreRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Create an adaptive score with at least one active stem',
    args: z.strictObject({ with: operand, passThrough }),
    result: musicSchema,
    async run({ command, env }, args) {
      const doc = await readOperand(env, args.with, 'with')
      const parts = scoreParts.read(doc)
      return located(orderedOrigins('parts', doc, parts.length, true), () =>
        compile(command.resource.id!, [], parts),
      )
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Extend a score, replace a route or remove an active route or stem by name',
    args: z.strictObject({
      ...source,
      passThrough,
      with: operand.optional(),
      replace: inputFile('A route with an existing output name (- for stdin)').optional(),
      remove: id.optional(),
      scope: z.enum(['stem', 'route']).optional(),
    }),
    conditions: [
      ...editChoice,
      { when: 'remove', then: { require: ['scope'] }, otherwise: { exclude: ['scope'] } },
    ],
    result: musicSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      const base = doc.interpret(musicSchema.parse)
      return editParts<MusicPart, typeof base>(
        files,
        args,
        doc,
        base.parts.length,
        {
          read: scoreParts.read,
          field: 'route',
          replace: (extra) => replaceRoute(extra.interpret(musicRouteSchema.parse)),
          remove: args.scope === 'stem' ? removeStem : removeRoute,
        },
        (items) => compile(base.id, base.parts, items),
      )
    },
  }),
]

export const musicStems: Resource = {
  kind: 'music-stem',
  aliases: ['music-stems'],
  summary: 'A named source playing on the shared music timeline',
  identifier: id,
  schemas: { 'music-stem': musicStemSchema },
  identifiers: stemAccess.identifiers,
  operations: [
    ...stemAccess.operations,
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Name one stem without loading audio samples',
      args: z.strictObject({ passThrough }),
      result: musicStemSchema,
      run: ({ command }) => stem(command.resource.id!),
    }),
  ],
}
export const musicRoutes: Resource = {
  kind: 'music-route',
  aliases: ['music-routes'],
  summary: 'An output name bound to a target stem, optionally limited to one sender',
  identifier: id,
  schemas: { 'music-route': musicRouteSchema },
  identifiers: routeAccess.identifiers,
  operations: [
    ...routeAccess.operations,
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Crossfade to a stem when a committed output arrives',
      args: z.strictObject({
        target: id,
        duration: text.describe('Fade in seconds or a whole-microsecond duration'),
        entity: id.optional(),
        passThrough,
      }),
      result: musicRouteSchema,
      run({ command }, args) {
        const path = ['arguments', 'duration']
        const fade = crossfade(args.target, elapsed(args.duration, undefined, path))
        const entry = onOutput(command.resource.id!, fade, args.entity)
        // Let the public compiler check the fade's exact tick representation.
        // Its actual target is resolved again when the consuming score is built.
        const shape = unwrap(musicResult('Route', stem(args.target), entry))
        const checked = compileMusicResult(shape)
        if (!checked.ok)
          reject(
            checked.error.code,
            path,
            '전환 시간은 정수 마이크로초여야 합니다.',
            { value: args.duration },
            checked.error,
          )
        return entry
      },
    }),
  ],
}
