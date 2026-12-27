/**
 * Run a seeded headless arena with swappable controllers and portable decision checkpoints.
 * @module
 */
export {
  Simulation,
  SimulationError,
  ended,
  type Config,
  type Frame,
  type Save,
  type Token,
  type Joint,
  type Seat,
  type View,
} from './driver.js'
export { initialize, type Initialization } from './init.js'
export {
  ARENA_SPACE,
  arenaSpace,
  deviceInput,
  intent,
  decodeAction,
  encodeView,
  rule,
  score,
  type Controller,
  type Outcome,
} from './space.js'
export type { ArenaConfig, ArenaEvent, Intent, JointAction } from './arena.js'
