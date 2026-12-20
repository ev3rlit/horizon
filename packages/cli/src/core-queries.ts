// Distinguish entity queries from the game-data catalog's query schema.
export {
  catalog,
  count,
  query as namedQuery,
  querySchema as namedQuerySchema,
  refine,
  relation,
  relationType,
  relationTypeSchema,
} from '../../../src/engine/composition/index.js'
