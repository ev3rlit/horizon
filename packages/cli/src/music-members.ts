import { z } from 'zod'
import { musicRouteSchema, musicStemSchema, type MusicPlan } from './core-audio.js'
import { passThrough, readFile } from './contracts.js'
import { activeMember, sourceSpan } from './declaration-edits.js'
import { source } from './input.js'
import { prepareMusic } from './music-plan.js'
import { reject, unwrap } from './protocol.js'
import { operation, type IdentifierQuery } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })

export async function scoreNames({ env, file, scope }: IdentifierQuery) {
  if (!file || file === '-') return []
  const { plan } = await prepareMusic(env, { file })
  const stems = plan.stems.map((s) => s.id)
  const routes = plan.routes.map((s) => s.id)
  if (scope === 'stem') return stems
  if (scope === 'route') return routes
  return scope ? [] : [...new Set([...stems, ...routes])]
}

function members(scope: 'stem' | 'route', schema: z.ZodType) {
  const active = (plan: MusicPlan) => (scope === 'stem' ? plan.stems : plan.routes)
  function address(plan: MusicPlan, id: string) {
    const entry = active(plan).find((item) => item.id === id)
    if (!entry)
      reject('music.' + scope + '.missing', ['resource', 'id'], '활성 악보에서 ID를 찾을 수 없습니다.', {
        id,
        scope,
      })
    return entry.source
  }
  return {
    identifiers: (query: IdentifierQuery) => scoreNames({ ...query, scope }),
    operations: [
      operation({
        ...readFile,
        verb: 'get',
        summary: 'List the effective ' + scope + ' declarations in playback order',
        args: subject,
        result: z.array(schema),
        async run({ env }, args) {
          const { plan } = await prepareMusic(env, args)
          return active(plan).map((row) => activeMember(schema, plan.ir, row.source))
        },
      }),
      operation({
        ...readFile,
        verb: 'export',
        id: 'required',
        summary: 'Extract one reusable ' + scope + ' from the linked score',
        args: subject,
        result: schema,
        async run({ env, command }, args) {
          const { plan } = await prepareMusic(env, args)
          return activeMember(schema, plan.ir, address(plan, command.resource.id!))
        },
      }),
      operation({
        ...readFile,
        verb: 'resolve',
        id: 'required',
        summary: 'Locate the surviving ' + scope + ' declaration in the score text',
        args: subject,
        result: sourceSpan,
        async run({ env, command }, args) {
          const { doc, plan } = await prepareMusic(env, args)
          return unwrap(doc.span(address(plan, command.resource.id!)))
        },
      }),
    ],
  }
}
export const stemAccess = members('stem', musicStemSchema)
export const routeAccess = members('route', musicRouteSchema)
