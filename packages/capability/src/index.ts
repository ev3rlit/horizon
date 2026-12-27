/** What a reader of the index needs. Building it requires the TypeScript
 * compiler, so compile.ts is imported only by build steps. */
export { indexSchema, SCHEMA_VERSION, type ApiIndex } from './schema.js'
export { apiDescribe, apiFind, apiKinds, apiList, apiOverview } from './api.js'
export { guideDescribe, guideFind, guideOverview } from './guide.js'
export { describe, find, list, moduleNamed, modulePaths, modulesLike, overview } from './query.js'
export * from './check.js'
export { canonical, compareKeys } from './canonical.js'
export {
  atSchema,
  targetSchema,
  guardSchema,
  siteSchema,
  routeSchema,
  sectionLinksSchema,
  type CurrentIndex,
  type At,
  type Catalog,
  type Site,
  type Route,
  type Entry,
  type SectionLinks,
} from './schema.js'
export * from './example-query.js'
