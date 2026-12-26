/** What a reader of the index needs. Building it requires the TypeScript
 * compiler, so compile.ts is imported only by build steps. */
export { indexSchema, SCHEMA_VERSION, type ApiIndex } from './schema.js'
export { apiDescribe, apiFind, apiKinds, apiList, apiOverview } from './api.js'
export { guideDescribe, guideFind, guideOverview } from './guide.js'
export { describe, find, list, moduleNamed, modulePaths, modulesLike, overview } from './query.js'
