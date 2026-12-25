import { openCatalogs } from '../packages/engine/src/game-data'
import { featuresFor } from './features'
import catalog from './data/catalog.json' with { type: 'json' }

export { traveller, crosswind, featuresFor } from './features'
export const gameFeatures = featuresFor(openCatalogs(catalog, 1))
