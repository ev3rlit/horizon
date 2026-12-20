import { reviewer, type ReviewRequest } from '../engine/review'
import { openCatalogs } from '../engine/game-data'
import { gamePlugins } from '../../works/plugins'
import { gameFeatures } from '../../works/library'
import catalog from '../../works/data/catalog.json' with { type: 'json' }

export type { Review, ReviewRequest } from '../engine/review'
const engine = reviewer({
  features: gameFeatures,
  registry: gamePlugins,
  data: openCatalogs(catalog, 1),
})
export const reviewSource = (request: ReviewRequest) =>
  engine.preview({ ...request, traceConstraints: true })
