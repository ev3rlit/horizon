/** What WGSL types mean, independent of how they are written. */

export type ScalarName = 'bool' | 'i32' | 'u32' | 'f32' | 'f16' | 'abstractInt' | 'abstractFloat'
export type Scalar = Readonly<{ kind: 'scalar'; of: ScalarName }>
export type Vector = Readonly<{ kind: 'vector'; size: number; of: ScalarName }>
export type Matrix = Readonly<{ kind: 'matrix'; columns: number; rows: number; of: ScalarName }>
export type ArrayType = Readonly<{ kind: 'array'; of: Type; count: number | null }>
export type StructType = Readonly<{
  kind: 'struct'
  name: string
  fields: readonly Readonly<{ name: string; type: Type }>[]
}>
export type Pointer = Readonly<{ kind: 'pointer'; space: string; to: Type; access?: string }>
export type TextureShape = '1d' | '2d' | '2d-array' | '3d' | 'cube' | 'cube-array'
export type TextureType = Readonly<{
  kind: 'texture'
  shape: TextureShape
  of: 'f32' | 'i32' | 'u32' | 'depth'
}>
export type StorageTexture = Readonly<{
  kind: 'storageTexture'
  shape: TextureShape
  format: string
  of: 'f32' | 'i32' | 'u32'
  access: string
}>
export type Type =
  | Scalar
  | Vector
  | Matrix
  | ArrayType
  | StructType
  | Pointer
  | TextureType
  | StorageTexture
  | Readonly<{ kind: 'atomic'; of: 'i32' | 'u32' }>
  | Readonly<{ kind: 'sampler'; compare: boolean }>
  | Readonly<{ kind: 'void' }>

export const scalar = (of: ScalarName): Scalar => ({ kind: 'scalar', of })
export const vector = (size: number, of: ScalarName): Vector => ({ kind: 'vector', size, of })
export const bool = scalar('bool')
export const f32 = scalar('f32')
export const i32 = scalar('i32')
export const u32 = scalar('u32')
export const nothing: Type = { kind: 'void' }

/** Writes a type as WGSL does. Equal text means equal type. */
export function show(type: Type): string {
  switch (type.kind) {
    case 'scalar':
      return type.of
    case 'vector':
      return `vec${type.size}<${type.of}>`
    case 'matrix':
      return `mat${type.columns}x${type.rows}<${type.of}>`
    case 'array':
      return `array<${show(type.of)}${type.count === null ? '' : `, ${type.count}`}>`
    case 'struct':
      return type.name
    case 'atomic':
      return `atomic<${type.of}>`
    case 'pointer':
      return `ptr<${type.space}, ${show(type.to)}${type.access ? `, ${type.access}` : ''}>`
    case 'texture': {
      const shape = type.shape.replace('-', '_')
      return type.of === 'depth' ? `texture_depth_${shape}` : `texture_${shape}<${type.of}>`
    }
    case 'storageTexture':
      return `texture_storage_${type.shape.replace('-', '_')}<${type.format}, ${type.access}>`
    case 'sampler':
      return type.compare ? 'sampler_comparison' : 'sampler'
    case 'void':
      return 'nothing'
  }
}
export const same = (a: Type, b: Type): boolean => a === b || show(a) === show(b)

export const isFloat = (of: ScalarName) => of === 'f32' || of === 'f16' || of === 'abstractFloat'
export const isInteger = (of: ScalarName) => of === 'i32' || of === 'u32' || of === 'abstractInt'
export const isNumeric = (of: ScalarName) => of !== 'bool'
const abstract = (of: ScalarName) => of === 'abstractInt' || of === 'abstractFloat'

/** The scalar inside a scalar, vector or matrix. */
export const elementOf = (type: Type): ScalarName | undefined =>
  type.kind === 'scalar' || type.kind === 'vector' || type.kind === 'matrix' ? type.of : undefined

/** The same shape with another scalar. */
export function withElement<T extends Type>(type: T, of: ScalarName): T {
  return type.kind === 'scalar' || type.kind === 'vector' || type.kind === 'matrix'
    ? { ...type, of }
    : type
}

export function isAbstract(type: Type): boolean {
  if (type.kind === 'array') return isAbstract(type.of)
  const element = elementOf(type)
  return element !== undefined && abstract(element)
}

/** The type an abstract number takes when nothing else decides it. */
export function concrete(type: Type): Type {
  if (type.kind === 'array') return isAbstract(type) ? { ...type, of: concrete(type.of) } : type
  const element = elementOf(type)
  if (element === 'abstractInt') return withElement(type, 'i32')
  return element === 'abstractFloat' ? withElement(type, 'f32') : type
}

const conversions: Readonly<Partial<Record<ScalarName, readonly ScalarName[]>>> = {
  abstractInt: ['abstractFloat', 'i32', 'u32', 'f32', 'f16'],
  abstractFloat: ['f32', 'f16'],
}

/** Whether WGSL converts a value of one type to the other by itself. */
export function convertible(from: Type, to: Type): boolean {
  if (same(from, to)) return true
  if (from.kind === 'array' && to.kind === 'array')
    return from.count === to.count && convertible(from.of, to.of)
  const a = elementOf(from)
  const b = elementOf(to)
  if (!a || !b || !conversions[a]?.includes(b)) return false
  return same(withElement(from, b), to)
}

/** The scalar both sides convert to, or undefined. */
export function unify(a: ScalarName, b: ScalarName): ScalarName | undefined {
  if (a === b || conversions[b]?.includes(a)) return a
  return conversions[a]?.includes(b) ? b : undefined
}

const vectorName = /^vec([234])([fiuh]?)$/
const matrixName = /^mat([234])x([234])([fh]?)$/
const suffixes: Readonly<Record<string, ScalarName>> = { f: 'f32', i: 'i32', u: 'u32', h: 'f16' }

/** Reads `vec3`, `vec3f`, `mat4x4f` and scalars. `of` is missing when the name leaves it out. */
export function numericType(
  name: string,
):
  | Scalar
  | (Omit<Vector, 'of'> & { of?: ScalarName })
  | (Omit<Matrix, 'of'> & { of?: ScalarName })
  | undefined {
  if (name === 'bool' || name === 'i32' || name === 'u32' || name === 'f32' || name === 'f16')
    return scalar(name)
  const vec = vectorName.exec(name)
  if (vec) return { kind: 'vector', size: Number(vec[1]), of: suffixes[vec[2]] }
  const mat = matrixName.exec(name)
  if (mat) return { kind: 'matrix', columns: Number(mat[1]), rows: Number(mat[2]), of: suffixes[mat[3]] }
  return undefined
}

const textures: Readonly<Record<string, TextureShape>> = {
  '1d': '1d',
  '2d': '2d',
  '2d_array': '2d-array',
  '3d': '3d',
  cube: 'cube',
  cube_array: 'cube-array',
}
/** Reads the name of a texture type without its template arguments. */
export function textureName(
  name: string,
): Readonly<{ shape: TextureShape; group: 'sampled' | 'depth' | 'storage' }> | undefined {
  const match = /^texture_(depth_|storage_)?(\w+)$/.exec(name)
  const shape = match && textures[match[2]]
  if (!shape) return undefined
  return { shape, group: match[1] === 'depth_' ? 'depth' : match[1] ? 'storage' : 'sampled' }
}
