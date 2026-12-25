import { reviewer, type ReviewRequest } from '../packages/engine/src/review'
import { openCatalogs } from '../packages/engine/src/game-data'
import { gamePlugins } from './plugins'
import { gameFeatures } from './library'
import catalog from './data/catalog.json' with { type: 'json' }

export type { Review, ReviewRequest } from '../packages/engine/src/review'
const engine = reviewer({
  features: gameFeatures,
  registry: gamePlugins,
  data: openCatalogs(catalog, 1),
})
export const reviewSource = (request: ReviewRequest) =>
  engine.preview({ ...request, traceConstraints: true })
