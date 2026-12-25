/** What a reader of the index needs. Building it requires the TypeScript
 * compiler, so compile.ts is imported only by build steps. */
export { indexSchema, SCHEMA_VERSION, type FunctionIndex } from './schema.js'
export { describe, find, list, modulePaths, overview } from './query.js'
