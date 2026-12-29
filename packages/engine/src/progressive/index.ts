/** Compose ordered declarations, feed changes and observe validated progress independently of a world.
 * @module
 */
export type * from './types.js'
export { assembly, progressive, compileProgressive } from './plan.js'
export { sections, ids, partitionFor } from './partition.js'

export { bindFold, advance } from './fold.js'
