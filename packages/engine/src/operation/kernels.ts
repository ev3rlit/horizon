import { geometryPorts } from './geometry.js'
import { surfacePorts } from './surface.js'
import { analysisPorts } from './analysis.js'
import { modifierPorts } from './modifier.js'
import { curvePorts } from './curve.js'
import type { Ports } from '../composition/record-plan.js'
import { vectorPorts } from './vector.js'
import { transformPorts } from './transform.js'

// Only named pure queries can be recovered from a serialized model. Other
// host functions must still be provided by the caller of compile().
export const kernelGroups = {
  vector: vectorPorts,
  transform: transformPorts,
  geometry: geometryPorts,
  surface: surfacePorts,
  analysis: analysisPorts,
  modifier: modifierPorts,
  curve: curvePorts,
}
export const kernels: Ports = Object.freeze(Object.assign({}, ...Object.values(kernelGroups)))
