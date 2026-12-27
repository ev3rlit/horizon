// Keep the wire protocol on the public result, source and identifier contracts.
// Importing the full authoring registry here would initialize unrelated domains
// in every short-lived, authenticated Interface process.
export {
  asIssue,
  EngineFault,
  issue,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../../engine/src/result.js'
export {
  declarationSource,
  declarationWriter,
  diagnosticPage,
  sourceSpanSchema,
  type Diagnostic,
} from '../../engine/src/authoring.js'
export { referenceSiteSchema, signalKeySchema } from '../../engine/src/composition/index.js'
