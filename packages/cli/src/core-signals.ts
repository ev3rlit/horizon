// Public ports and their builders live in everlight-engine/signals.
// Keep the authoring adapter separate from the shared source review exports.
export {
  cadenceSchema,
  exposeResult,
  requiresPortsResult,
  wireResult,
  inlet,
  inletSchema,
  signal,
  observeSignal,
  type SignalObservation,
  portSchema,
  portUseSchema,
} from '../../../src/engine/signals/index.js'
