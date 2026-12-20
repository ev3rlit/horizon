import { z } from 'zod'
import { bundleSchema, compileGameResult, gameSchema } from './core.js'
import { catalog } from './core-queries.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source } from './input.js'
import { inspect, view } from './members.js'
import { author } from './program.js'
import { reject, unwrap } from './protocol.js'
import { operation } from './registry.js'

// These use the same bundle as validate/query catalog. The game linker owns
// index construction, asset key checks and the boundary between rows and entities.
export const catalogRecipes = [
  operation({
    ...readFile,
    verb: 'compile',
    summary: 'Link a static catalog as a reusable game fragment with no placements',
    args: z.strictObject({ ...source, passThrough }),
    result: gameSchema,
    async run({ env }, args) {
      const doc = await readSource(env, args)
      return doc.interpret((value) => unwrap(compileGameResult(catalog(bundleSchema.parse(value)))).ir)
    },
  }),
  operation({
    ...view,
    verb: 'export',
    summary: 'Return the static catalog from a game or session, including unreferenced rows',
    args: z.strictObject({ ...author, passThrough }),
    result: bundleSchema,
    async run(call, args) {
      const { plan } = await inspect(call, args)
      const data = plan.ir.catalog
      if (!data) reject('catalog.missing', ['catalog'], '이 게임에는 정적 카탈로그가 없습니다.')
      return data
    },
  }),
]
