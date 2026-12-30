import { render } from '@everlight/rendering'
import { lightGroups, pathTrace } from '@everlight/rendering/offline'

/** Spend most shadow rays on analytical lights even when a scene has thousands of luminous marks. */
export const scanPolicy = (spp = 16, seed = 1306) =>
  render.define('scan.output', pathTrace(spp, seed), lightGroups({ sky: 1, lights: 6, emitters: 1 }))
