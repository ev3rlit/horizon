// Keep the same observations and compiler. Change the input document and registry order only.
import {
  verifyVisibility,
  verifyLighting,
} from '../../../../examples/rendering/demos/reference/offline-measure.ts'
import { recompose } from './recompose.mjs'

await (process.argv.includes('--visibility') ? verifyVisibility : verifyLighting)(recompose)
