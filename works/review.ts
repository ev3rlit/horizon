import { reviewer, type ReviewRequest } from '../src/engine/review'
import { openCatalogs } from '../src/engine/game-data'
import { gamePlugins } from './plugins'
import { gameFeatures } from './library'
import catalog from './data/catalog.json' with { type: 'json' }

export type { Review, ReviewRequest } from '../src/engine/review'
const engine = reviewer({
  features: gameFeatures,
  registry: gamePlugins,
  data: openCatalogs(catalog, 1),
})
export const reviewSource = (request: ReviewRequest) =>
  engine.preview({ ...request, traceConstraints: true })
