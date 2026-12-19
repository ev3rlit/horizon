import { reviewer } from '../engine/review'
import { openCatalogs } from '../engine/game-data'
import { gamePlugins } from '../../works/plugins'
import { gameFeatures } from '../../works/library'
import catalog from '../../works/data/catalog.json' with { type: 'json' }

export type { Review, ReviewRequest } from '../engine/review'
export const reviewSource = reviewer({
  features: gameFeatures,
  registry: gamePlugins,
  data: openCatalogs(catalog, 1),
}).preview
