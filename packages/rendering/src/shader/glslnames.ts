import { glsl } from './types'

/** Keywords and reserved words of GLSL ES 3.00. */
const keywords =
  'const uniform layout centroid flat smooth break continue do for while switch case default if else in ' +
  'out inout float int void bool true false invariant discard return mat2 mat3 mat4 mat2x2 mat2x3 ' +
  'mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 ' +
  'uint uvec2 uvec3 uvec4 lowp mediump highp precision sampler2D sampler3D samplerCube sampler2DShadow ' +
  'samplerCubeShadow sampler2DArray sampler2DArrayShadow isampler2D isampler3D isamplerCube ' +
  'isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray struct attribute varying ' +
  'coherent volatile restrict readonly writeonly resource atomic_uint noperspective patch sample ' +
  'subroutine common partition active asm class union enum typedef template this goto inline noinline ' +
  'volatile public static extern external interface long short double half fixed unsigned superp input ' +
  'output hvec2 hvec3 hvec4 dvec2 dvec3 dvec4 fvec2 fvec3 fvec4 sampler3DRect filter image1D image2D ' +
  'image3D imageCube iimage1D iimage2D iimage3D iimageCube uimage1D uimage2D uimage3D uimageCube ' +
  'image1DArray image2DArray sampler1D sampler1DShadow sampler1DArray sampler1DArrayShadow sampler2DRect ' +
  'sampler2DRectShadow samplerBuffer sampler2DMS sampler2DMSArray sizeof cast namespace using'
/** Functions that GLSL ES 3.00 does not allow a program to define again. */
const functions =
  'radians degrees sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh pow exp log exp2 log2 sqrt ' +
  'inversesqrt abs sign floor trunc round roundEven ceil fract mod modf min max clamp mix step smoothstep ' +
  'isnan isinf floatBitsToInt floatBitsToUint intBitsToFloat uintBitsToFloat packSnorm2x16 ' +
  'unpackSnorm2x16 packUnorm2x16 unpackUnorm2x16 packHalf2x16 unpackHalf2x16 length distance dot cross ' +
  'normalize faceforward reflect refract matrixCompMult outerProduct transpose determinant inverse ' +
  'lessThan lessThanEqual greaterThan greaterThanEqual equal notEqual any all not textureSize texture ' +
  'textureProj textureLod textureOffset texelFetch texelFetchOffset textureProjOffset textureLodOffset ' +
  'textureProjLod textureProjLodOffset textureGrad textureGradOffset textureProjGrad ' +
  'textureProjGradOffset dFdx dFdy fwidth main'
const words = new Set(keywords.split(' '))
const taken = new Set([
  ...words,
  ...functions.split(' '),
  ...[glsl.viewBlock, glsl.uniformsBlock, glsl.drawIndex, 'view', 'u'],
])

/** Everything the printer declares itself starts with this, so author names never meet it. */
export const prefix = 'g_'

/** Turns a WGSL name into one GLSL accepts. The result depends on the name alone. */
export function memberName(name: string): string {
  let result = name.replace(/[^\w]/gu, (letter) => `x${letter.codePointAt(0)!.toString(16)}`)
  // Two underscores in a row and these prefixes belong to the language.
  result = result.replace(/_{2,}/g, (run) => `_${run.length}_`)
  if (/^(gl_|webgl_|_webgl_|g_)/.test(result)) result = `x${result}`
  return words.has(result) ? `${result}_` : result
}

/** Hands out names that differ from each other and from what GLSL defines. */
export function namer(...others: readonly ReadonlySet<string>[]) {
  const used = new Set<string>()
  const free = (name: string) =>
    !used.has(name) && !taken.has(name) && !others.some((set) => set.has(name))
  return {
    used: used as ReadonlySet<string>,
    make(name: string): string {
      const base = memberName(name)
      let result = base
      for (let i = 1; !free(result); i++) result = base.endsWith('_') ? `${base}${i}` : `${base}_${i}`
      used.add(result)
      return result
    },
  }
}
