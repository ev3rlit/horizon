import { compileModel, model, type ModelPart } from '../../src/engine/modeling'
import { modelGeometry } from '../../src/three/modeling'

// Compile once per joint or instance batch. The view owns the resulting geometry.
export function bake(parts: ModelPart) {
  return modelGeometry(compileModel(model(parts)))
}
