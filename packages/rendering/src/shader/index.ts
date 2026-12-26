/** @module Shader programs: links WGSL modules into the program of a pass and prints it as
 * WGSL or GLSL ES 3.00, with the layout of everything it binds. */
export { linkProgram, linkProgramResult, type Target } from './link'
export { parseShader, parseShaderResult } from './parser'
export { closure, fillers, similar, withMaterial, type Closure, type Library } from './closure'
export { hashText } from './hash'
export {
  elementLayout,
  packUniforms,
  shapeOf,
  uniformLayout,
  viewLayout,
  type PackValue,
  type Shape,
} from './layout'
export { cellSize, viewFields } from './view'
export {
  glsl,
  type Binding,
  type CombinedSampler,
  type Layout,
  type LayoutField,
  type LinkedProgram,
  type ProgramLibrary,
  type Source,
  type SourceLine,
} from './types'
