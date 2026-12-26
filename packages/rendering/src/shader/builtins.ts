import {
  bool,
  concrete,
  convertible,
  elementOf,
  f32,
  i32,
  isFloat,
  isInteger,
  isNumeric,
  nothing,
  scalar,
  show,
  u32,
  unify,
  vector,
  withElement,
  type ScalarName,
  type StructType,
  type TextureShape,
  type Type,
} from './semantics'

/** The types a builtin function converts its arguments to, and what it returns. */
export type Overload = Readonly<{ params: readonly Type[]; result: Type }>
type Rule = (args: readonly Type[]) => Overload | undefined

/** The type all arguments convert to: equal shapes, one scalar. */
export function common(types: readonly Type[]): Type | undefined {
  let result = types[0]
  for (const type of types.slice(1)) {
    const a = elementOf(result)
    const b = elementOf(type)
    const of = a && b && unify(a, b)
    if (!of) return undefined
    const joined = withElement(result, of)
    if (!convertible(type, joined)) return undefined
    result = joined
  }
  return result
}

const plain = (type: Type) => type.kind === 'scalar' || type.kind === 'vector'

/** All `count` arguments and the result have one type. */
const alike =
  (count: number, accept: (of: ScalarName) => boolean, shape: (type: Type) => boolean = plain): Rule =>
  (args) => {
    let type = args.length === count ? common(args) : undefined
    if (!type || !shape(type)) return undefined
    // Whole numbers become floats when the function only knows floats.
    if (!accept(elementOf(type)!) && elementOf(type) === 'abstractInt' && accept('abstractFloat'))
      type = withElement(type, 'abstractFloat')
    return accept(elementOf(type)!) ? { params: args.map(() => type), result: type } : undefined
  }
const float = (count: number) => alike(count, isFloat)
const numeric = (count: number) => alike(count, isNumeric)
/** Functions of bits know no abstract integers: `countOneBits(7)` is i32. */
const integer = (count: number): Rule => {
  const rule = alike(count, isInteger)
  return (args) => {
    const type = rule(args) && concrete(common(args)!)
    return type && { params: args.map(() => type), result: type }
  }
}
const vectors = (count: number, size?: number) =>
  alike(count, isFloat, (type) => type.kind === 'vector' && (!size || type.size === size))
/** Like another rule, but returns the scalar of its type. */
const reduced =
  (rule: Rule): Rule =>
  (args) => {
    const found = rule(args)
    return found && { params: found.params, result: scalar(elementOf(found.result)!) }
  }
/** Exactly these parameters. */
const exact =
  (params: readonly Type[], result: Type): Rule =>
  (args) =>
    args.length === params.length && args.every((arg, i) => convertible(arg, params[i]))
      ? { params, result }
      : undefined

const vec2f = vector(2, 'f32')
const vec4f = vector(4, 'f32')

const rules: Record<string, Rule> = {
  mix: (args) => {
    const [a, b, t] = args
    if (args.length !== 3 || t.kind !== 'scalar' || a.kind !== 'vector') return float(3)(args)
    const found = float(3)([a, b, withElement(a, t.of)])
    return found && { ...found, params: [found.result, found.result, scalar(elementOf(found.result)!)] }
  },
  refract: (args) => {
    if (args.length !== 3 || args[2].kind !== 'scalar') return undefined
    const found = vectors(3)([args[0], args[1], withElement(args[0], args[2].of)])
    return found && { ...found, params: [found.result, found.result, scalar(elementOf(found.result)!)] }
  },
  length: reduced(float(1)),
  distance: reduced(float(2)),
  dot: reduced(alike(2, isNumeric, (type) => type.kind === 'vector')),
  determinant: ([matrix, ...rest]) =>
    matrix?.kind === 'matrix' && matrix.rows === matrix.columns && !rest.length
      ? { params: [matrix], result: scalar(matrix.of) }
      : undefined,
  transpose: ([matrix, ...rest]) =>
    matrix?.kind === 'matrix' && !rest.length
      ? { params: [matrix], result: { ...matrix, rows: matrix.columns, columns: matrix.rows } }
      : undefined,
  select: (args) => {
    const [a, b, test] = args
    const type = args.length === 3 ? common([a, b]) : undefined
    if (!type || !plain(type) || elementOf(test) !== 'bool') return undefined
    if (test.kind === 'vector' && !(type.kind === 'vector' && type.size === test.size)) return undefined
    return { params: [type, type, test], result: type }
  },
  extractBits: (args) => {
    const found = args.length === 3 ? integer(1)(args.slice(0, 1)) : undefined
    return found && counts(args.slice(1)) ? { ...found, params: [found.result, u32, u32] } : undefined
  },
  insertBits: (args) => {
    const found = args.length === 4 ? integer(2)(args.slice(0, 2)) : undefined
    return found && counts(args.slice(2))
      ? { ...found, params: [found.result, found.result, u32, u32] }
      : undefined
  },
  ldexp: (args) => {
    const [value, exponent] = args
    const found = args.length === 2 ? float(1)([value]) : undefined
    if (!found) return undefined
    const power = withElement(found.result, 'i32')
    return convertible(exponent, power) ? { ...found, params: [found.result, power] } : undefined
  },
  modf: ([value, ...rest]) => {
    const found = value && !rest.length ? float(1)([value]) : undefined
    const type = found && concrete(found.result)
    return type && { params: [type], result: pair('modf', type, { fract: type, whole: type }) }
  },
  frexp: ([value, ...rest]) => {
    const found = value && !rest.length ? float(1)([value]) : undefined
    const type = found && concrete(found.result)
    return (
      type && {
        params: [type],
        result: pair('frexp', type, { fract: type, exp: withElement(type, 'i32') }),
      }
    )
  },
  pack4x8snorm: exact([vec4f], u32),
  pack4x8unorm: exact([vec4f], u32),
  pack4xI8: exact([vector(4, 'i32')], u32),
  pack4xU8: exact([vector(4, 'u32')], u32),
  pack4xI8Clamp: exact([vector(4, 'i32')], u32),
  pack4xU8Clamp: exact([vector(4, 'u32')], u32),
  pack2x16snorm: exact([vec2f], u32),
  pack2x16unorm: exact([vec2f], u32),
  pack2x16float: exact([vec2f], u32),
  unpack4x8snorm: exact([u32], vec4f),
  unpack4x8unorm: exact([u32], vec4f),
  unpack4xI8: exact([u32], vector(4, 'i32')),
  unpack4xU8: exact([u32], vector(4, 'u32')),
  unpack2x16snorm: exact([u32], vec2f),
  unpack2x16unorm: exact([u32], vec2f),
  unpack2x16float: exact([u32], vec2f),
  dot4U8Packed: exact([u32, u32], u32),
  dot4I8Packed: exact([u32, u32], i32),
  arrayLength: ([pointer, ...rest]) =>
    pointer?.kind === 'pointer' && pointer.to.kind === 'array' && !rest.length
      ? { params: [pointer], result: u32 }
      : undefined,
  workgroupUniformLoad: ([pointer, ...rest]) =>
    pointer?.kind === 'pointer' && pointer.space === 'workgroup' && !rest.length
      ? {
          params: [pointer],
          result: pointer.to.kind === 'atomic' ? scalar(pointer.to.of) : pointer.to,
        }
      : undefined,
  workgroupBarrier: exact([], nothing),
  storageBarrier: exact([], nothing),
  textureBarrier: exact([], nothing),
  subgroupElect: exact([], bool),
  subgroupBallot: exact([bool], vector(4, 'u32')),
}
const counts = (args: readonly Type[]) => args.every((arg) => convertible(arg, u32))
const define = (names: string, rule: Rule) => {
  for (const name of names.split(' ')) rules[name] = rule
}
define('any all', ([value, ...rest]) =>
  value && plain(value) && elementOf(value) === 'bool' && !rest.length
    ? { params: [value], result: bool }
    : undefined,
)
define(
  'acos acosh asin asinh atan atanh ceil cos cosh degrees exp exp2 floor fract inverseSqrt log log2 ' +
    'quantizeToF16 radians round saturate sin sinh sqrt tan tanh trunc ' +
    'dpdx dpdxCoarse dpdxFine dpdy dpdyCoarse dpdyFine fwidth fwidthCoarse fwidthFine',
  float(1),
)
define('atan2 pow step', float(2))
define('fma smoothstep', float(3))
define('normalize', vectors(1))
define('reflect', vectors(2))
define('faceForward', vectors(3))
define('cross', vectors(2, 3))
define('abs', numeric(1))
define(
  'sign',
  alike(1, (of) => isNumeric(of) && of !== 'u32'),
)
define('min max', numeric(2))
define('clamp', numeric(3))
define(
  'countLeadingZeros countOneBits countTrailingZeros firstLeadingBit firstTrailingBit reverseBits',
  integer(1),
)
define(
  'subgroupAdd subgroupMul subgroupMin subgroupMax subgroupExclusiveAdd subgroupInclusiveAdd',
  numeric(1),
)
define('subgroupAnd subgroupOr subgroupXor', integer(1))
define('subgroupBroadcastFirst', numeric(1))
define('subgroupAll subgroupAny', exact([bool], bool))
define('subgroupBroadcast subgroupShuffle subgroupShuffleXor', (args) => {
  const found = args.length === 2 ? numeric(1)(args.slice(0, 1)) : undefined
  return found && counts(args.slice(1)) ? { ...found, params: [found.result, u32] } : undefined
})
const atomic = (count: number, result: (of: 'i32' | 'u32') => Type): Rule => {
  return (args) => {
    const [pointer, ...values] = args
    if (pointer?.kind !== 'pointer' || pointer.to.kind !== 'atomic' || values.length !== count)
      return undefined
    const type = scalar(pointer.to.of)
    if (!values.every((value) => convertible(value, type))) return undefined
    return { params: [pointer, ...values.map(() => type)], result: result(pointer.to.of) }
  }
}
define('atomicLoad', atomic(0, scalar))
define(
  'atomicStore',
  atomic(1, () => nothing),
)
define(
  'atomicAdd atomicSub atomicMax atomicMin atomicAnd atomicOr atomicXor atomicExchange',
  atomic(1, scalar),
)
define(
  'atomicCompareExchangeWeak',
  atomic(2, (of) =>
    pair('atomic_compare_exchange', scalar(of), { old_value: scalar(of), exchanged: bool }),
  ),
)

function pair(name: string, type: Type, fields: Readonly<Record<string, Type>>): StructType {
  const suffix = show(type).replace(/<(\w+)>/, '_$1')
  return {
    kind: 'struct',
    name: `__${name}_result_${suffix}`,
    fields: Object.entries(fields).map(([field, of]) => ({ name: field, type: of })),
  }
}

// ---------------------------------------------------------------- textures

/** Numbers in a coordinate, without the layer of an array. */
export const dimensions: Readonly<Record<TextureShape, number>> = {
  '1d': 1,
  '2d': 2,
  '2d-array': 2,
  '3d': 3,
  cube: 3,
  'cube-array': 3,
}
const isArray = (shape: TextureShape) => shape.endsWith('array')
const coordinate = (shape: TextureShape, of: ScalarName) =>
  dimensions[shape] === 1 ? scalar(of) : vector(dimensions[shape], of)

/** What stands between the texture and the end of a call, in order. */
type Part =
  'sampler' | 'compare' | 'uv' | 'texel' | 'level' | 'texelLevel' | 'float' | 'gradient' | 'offset'

const textureCalls: Readonly<Record<string, readonly Part[]>> = {
  textureSample: ['sampler', 'uv', 'offset'],
  textureSampleBias: ['sampler', 'uv', 'float', 'offset'],
  textureSampleLevel: ['sampler', 'uv', 'level', 'offset'],
  textureSampleGrad: ['sampler', 'uv', 'gradient', 'gradient', 'offset'],
  textureSampleCompare: ['compare', 'uv', 'float', 'offset'],
  textureSampleCompareLevel: ['compare', 'uv', 'float', 'offset'],
  textureSampleBaseClampToEdge: ['sampler', 'uv'],
  textureGather: ['sampler', 'uv', 'offset'],
  textureGatherCompare: ['compare', 'uv', 'float', 'offset'],
}

/** An integer parameter keeps the kind of integer it is given. */
const integerLike = (given: Type | undefined, wanted: Type): Type | undefined => {
  if (!given) return undefined
  const type = concrete(given)
  const of = elementOf(type)
  return of && isInteger(of) && show(type) === show(withElement(wanted, of)) ? type : undefined
}

const textureRule =
  (name: string): Rule =>
  (args) => {
    const component = name === 'textureGather' && args[0]?.kind !== 'texture'
    const [texture, ...rest] = component ? args.slice(1) : args
    const lead: Type[] = []
    if (component) {
      const index = integerLike(args[0], i32)
      if (!index) return undefined
      lead.push(index)
    }
    if (name === 'textureDimensions' || name === 'textureNumLayers' || name === 'textureNumLevels') {
      if (texture?.kind !== 'texture' && texture?.kind !== 'storageTexture') return undefined
      const level = rest.length ? integerLike(rest[0], i32) : undefined
      if (rest.length > (name === 'textureDimensions' && texture.kind === 'texture' ? 1 : 0))
        return undefined
      if (rest.length && !level) return undefined
      if (name === 'textureNumLayers' && !isArray(texture.shape)) return undefined
      const size = texture.shape.startsWith('cube') ? 2 : dimensions[texture.shape]
      const result = name !== 'textureDimensions' || size === 1 ? u32 : vector(size, 'u32')
      return { params: level ? [texture, level] : [texture], result }
    }
    if (name === 'textureLoad' || name === 'textureStore') {
      if (texture?.kind !== 'texture' && texture?.kind !== 'storageTexture') return undefined
      if (name === 'textureStore' ? texture.kind !== 'storageTexture' : texture.shape.startsWith('cube'))
        return undefined
      const values = [...rest]
      const params: (Type | undefined)[] = [texture]
      params.push(integerLike(values.shift(), coordinate(texture.shape, 'i32')))
      if (isArray(texture.shape)) params.push(integerLike(values.shift(), i32))
      const texel: Type = texture.of === 'depth' ? f32 : vector(4, texture.of)
      if (name === 'textureStore') {
        const value = values.shift()
        params.push(value && convertible(value, texel) ? texel : undefined)
      } else if (texture.kind === 'texture') params.push(integerLike(values.shift(), i32))
      if (values.length || params.includes(undefined)) return undefined
      return { params: params as Type[], result: name === 'textureStore' ? nothing : texel }
    }

    const parts = textureCalls[name]
    if (texture?.kind !== 'texture') return undefined
    const { shape, of } = texture
    const comparing = parts[0] === 'compare'
    if (comparing ? of !== 'depth' : of !== 'depth' && of !== 'f32' && name !== 'textureGather')
      return undefined
    // A depth texture has one component, so a gather must not name one.
    if (name === 'textureGather' && component !== (of !== 'depth')) return undefined
    if (shape === '3d' && name.startsWith('textureGather')) return undefined
    if (of === 'depth' && (name === 'textureSampleBias' || name === 'textureSampleGrad'))
      return undefined
    const values = [...rest]
    const params: (Type | undefined)[] = [texture]
    const take = (type: Type) => {
      const value = values.shift()
      params.push(value && convertible(value, type) ? type : undefined)
    }
    for (const part of parts)
      if (part === 'sampler' || part === 'compare') take({ kind: 'sampler', compare: comparing })
      else if (part === 'uv') {
        take(coordinate(shape, 'f32'))
        if (isArray(shape)) params.push(integerLike(values.shift(), i32))
      } else if (part === 'level')
        if (of === 'depth') params.push(integerLike(values.shift(), i32))
        else take(f32)
      else if (part === 'float') take(f32)
      else if (part === 'gradient') take(coordinate(shape, 'f32'))
      else if (values.length && !shape.startsWith('cube')) take(coordinate(shape, 'i32'))
    if (values.length || params.includes(undefined)) return undefined
    const single = comparing || (of === 'depth' && name !== 'textureGather')
    const result = !single
      ? vector(4, of === 'depth' ? 'f32' : of)
      : name === 'textureGatherCompare'
        ? vec4f
        : f32
    return { params: [...lead, ...(params as Type[])], result }
  }
for (const name of [
  ...Object.keys(textureCalls),
  ...['textureLoad', 'textureStore', 'textureDimensions', 'textureNumLayers', 'textureNumLevels'],
])
  rules[name] = textureRule(name)

export const isBuiltin = (name: string): boolean => Object.hasOwn(rules, name) || name === 'bitcast'

/** Resolves a call of a builtin function, or returns undefined when the arguments do not fit. */
export const resolveBuiltin = (name: string, args: readonly Type[]): Overload | undefined =>
  rules[name](args)

/** Cannot be evaluated while compiling. */
export const isRuntimeOnly = (name: string): boolean =>
  /^(texture|dpd|fwidth|atomic|arrayLength|subgroup|workgroup|storageBarrier)/.test(name)

/** Needs neighbouring pixels, so it works in fragment shaders only. */
export const needsDerivatives = (name: string): boolean =>
  /^(dpd|fwidth)/.test(name) ||
  ['textureSample', 'textureSampleBias', 'textureSampleCompare'].includes(name)

/** Works in compute shaders only. */
export const needsCompute = (name: string): boolean =>
  /^(atomic|workgroup|storageBarrier|textureBarrier|textureStore)/.test(name)

/** Position of the texture and the sampler among the arguments, if the call takes them. */
export function textureArguments(name: string, args: number, first: Type | undefined) {
  if (!name.startsWith('texture') || name === 'textureBarrier' || !args) return undefined
  const texture = first?.kind === 'texture' || first?.kind === 'storageTexture' ? 0 : 1
  return { texture, sampler: textureCalls[name] ? texture + 1 : null }
}
