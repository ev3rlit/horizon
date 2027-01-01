/** Compose reusable spatial observations over pinned, physically aligned inputs. @module */
export {
  regionSchema,
  profileSchema,
  type Profile,
  type Node,
  type Plan,
  input,
  pair,
  select,
  tails,
  compute,
  correlation,
  network,
  orientation,
  lineSupport,
  structure,
  seam,
  gradient,
  moments,
  histogram,
  spectrum,
  components,
  profile,
  contrast,
  request,
  compile,
  explain,
} from './profile.js'
export * from './source.js'
export * from './execute.js'
export { tailDocument, samples } from './tails.js'
export * as math from '../math/index.js'
export * as domains from './domains.js'
export * as windows from './windows.js'
export * from './records.js'
export * from './store.js'
export * from './scale.js'
export * as stream from './stream.js'
export * as incremental from './incremental.js'
export * as batch from './batch.js'
export * as temporal from './temporal.js'
export * as gameplay from './gameplay.js'
export * as physics from './physics.js'
export * from './schema.js'
