import { musicRouteSchema, musicStemSchema } from './core-audio.js'
import { memberAccess } from './member-access.js'
import { prepareMusic } from './music-plan.js'
import type { IdentifierQuery } from './registry.js'

export async function scoreNames({ env, file, scope }: IdentifierQuery) {
  if (!file || file === '-') return []
  const { plan } = await prepareMusic(env, { file })
  const stems = plan.stems.map((s) => s.id)
  const routes = plan.routes.map((s) => s.id)
  if (scope === 'stem') return stems
  if (scope === 'route') return routes
  return scope ? [] : [...new Set([...stems, ...routes])]
}

const score = { domain: 'music', document: 'score', prepare: prepareMusic }
export const stemAccess = memberAccess({
  ...score,
  scope: 'stem',
  schema: musicStemSchema,
  active: (plan) => plan.stems,
})
export const routeAccess = memberAccess({
  ...score,
  scope: 'route',
  schema: musicRouteSchema,
  active: (plan) => plan.routes,
})
