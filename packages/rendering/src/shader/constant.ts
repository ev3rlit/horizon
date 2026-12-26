import { elementOf, isFloat, type ScalarName, type Type } from './semantics'
import type { BinaryOperator } from './syntax'

/** The value of a constant expression. Vectors, matrices and arrays are nested lists, and a
 * struct is the list of its fields. */
export type Constant = number | boolean | readonly Constant[]

const list = (value: Constant): value is readonly Constant[] => typeof value === 'object'

/** Applies a function to every scalar. Scalars are repeated to match a list. */
export function each(
  apply: (...values: number[]) => number | boolean | undefined,
  ...values: Constant[]
): Constant | undefined {
  const length = values.find(list)?.length
  if (length === undefined) return apply(...values.map(Number))
  const result: Constant[] = []
  for (let i = 0; i < length; i++) {
    const item = each(apply, ...values.map((value) => (list(value) ? value[i] : value)))
    if (item === undefined) return undefined
    result.push(item)
  }
  return result
}

/** Rounds a number to what a scalar can hold; undefined when it does not fit. */
export function fit(value: number, of: ScalarName): number | undefined {
  if (of === 'f32' || of === 'f16') {
    const rounded = of === 'f32' ? Math.fround(value) : Math.f16round(value)
    return Number.isFinite(rounded) ? rounded : undefined
  }
  if (of === 'abstractFloat') return Number.isFinite(value) ? value : undefined
  if (!Number.isSafeInteger(value)) return undefined
  if (of === 'i32') return value >= -2147483648 && value <= 2147483647 ? value : undefined
  if (of === 'u32') return value >= 0 && value <= 4294967295 ? value : undefined
  return value
}

/** Explicit conversion such as `u32(x)`: floats are clamped, integers keep their bits. */
export function convert(value: Constant, from: ScalarName, to: ScalarName): Constant | undefined {
  if (to === 'bool') return each((x) => x !== 0, value)
  if (isFloat(to)) return each((x) => fit(x, to), value)
  if (isFloat(from)) {
    const [low, high] = to === 'u32' ? [0, 4294967040] : [-2147483648, 2147483520]
    return each((x) => Math.trunc(Math.min(Math.max(x, low), high)) + 0, value)
  }
  if (from === 'abstractInt') return each((x) => fit(x, to), value)
  return each((x) => (to === 'u32' ? x >>> 0 : x | 0), value)
}

/** Reads the bits of a number as another type. */
export function reinterpret(value: Constant, from: ScalarName, to: ScalarName): Constant | undefined {
  const bits = new DataView(new ArrayBuffer(4))
  return each((x) => {
    if (from === 'f32') bits.setFloat32(0, x)
    else bits.setUint32(0, x)
    if (to === 'f32') return fit(bits.getFloat32(0), to)
    return to === 'i32' ? bits.getInt32(0) : bits.getUint32(0)
  }, value)
}

/** Implicit conversion of a whole value; undefined when a number does not fit. */
export function adapt(value: Constant, to: Type): Constant | undefined {
  if (to.kind === 'array') {
    const items = (value as readonly Constant[]).map((item) => adapt(item, to.of))
    return items.includes(undefined) ? undefined : (items as Constant[])
  }
  if (to.kind === 'struct') {
    const fields = to.fields.map(({ type }, i) => adapt((value as readonly Constant[])[i], type))
    return fields.includes(undefined) ? undefined : (fields as Constant[])
  }
  const of = elementOf(to)
  if (!of) return undefined
  return of === 'bool' ? value : each((x) => fit(x, of), value)
}

const wrap = (value: number, of: ScalarName) =>
  of === 'u32' ? value >>> 0 : of === 'i32' ? value | 0 : fit(value, of)

/** A constant shift may not lose bits or change the sign. At run time both are allowed. */
function shiftLeft(x: number, y: number, of: ScalarName): number | undefined {
  return y < 32 ? fit(x * 2 ** y, of) : undefined
}

/** Applies an operator to values that already have the type `of`. */
export function operate(
  op: BinaryOperator,
  a: Constant,
  b: Constant,
  of: ScalarName,
): Constant | undefined {
  const real = isFloat(of)
  const small = of === 'i32' || of === 'u32'
  const run = (f: (x: number, y: number) => number | boolean | undefined) => each(f, a, b)
  switch (op) {
    case '+':
      return run((x, y) => wrap(x + y, of))
    case '-':
      return run((x, y) => wrap(x - y, of))
    case '*':
      return run((x, y) => (small ? wrap(Math.imul(x, y), of) : fit(x * y, of)))
    case '/':
      return run((x, y) => (real ? fit(x / y, of) : y ? wrap(Math.trunc(x / y), of) : undefined))
    case '%':
      return run((x, y) => (y ? wrap((x % y) + 0, of) : undefined))
    case '==':
      return run((x, y) => x === y)
    case '!=':
      return run((x, y) => x !== y)
    case '<':
      return run((x, y) => x < y)
    case '<=':
      return run((x, y) => x <= y)
    case '>':
      return run((x, y) => x > y)
    case '>=':
      return run((x, y) => x >= y)
    case '&&':
      return run((x, y) => !!x && !!y)
    case '||':
      return run((x, y) => !!x || !!y)
    case '&':
    case '|':
    case '^': {
      if (of === 'bool') return run((x, y) => (op === '&' ? !!x && !!y : !!x || !!y))
      return run((x, y) => {
        const [p, q] = [BigInt(x), BigInt(y)]
        return wrap(Number(op === '&' ? p & q : op === '|' ? p | q : p ^ q), of)
      })
    }
    case '<<':
      return run((x, y) => (small ? shiftLeft(x, y, of) : fit(x * 2 ** y, of)))
    case '>>':
      return run((x, y) =>
        small && y >= 32 ? undefined : of === 'u32' ? x >>> y : Math.floor(x / 2 ** y),
      )
  }
}

const clamp = (x: number, low: number, high: number) => Math.min(Math.max(x, low), high)
const roundEven = (x: number) => {
  const down = Math.floor(x)
  const rest = x - down
  return rest < 0.5 || (rest === 0.5 && down % 2 === 0) ? down : down + 1
}
const functions: Readonly<Record<string, (...values: number[]) => number>> = {
  acos: Math.acos,
  acosh: Math.acosh,
  asin: Math.asin,
  asinh: Math.asinh,
  atan: Math.atan,
  atan2: Math.atan2,
  atanh: Math.atanh,
  ceil: Math.ceil,
  clamp,
  cos: Math.cos,
  cosh: Math.cosh,
  degrees: (x) => (x * 180) / Math.PI,
  exp: Math.exp,
  exp2: (x) => 2 ** x,
  floor: Math.floor,
  fma: (a, b, c) => a * b + c,
  fract: (x) => x - Math.floor(x),
  inverseSqrt: (x) => 1 / Math.sqrt(x),
  log: Math.log,
  log2: Math.log2,
  max: Math.max,
  min: Math.min,
  mix: (a, b, t) => a * (1 - t) + b * t,
  pow: Math.pow,
  radians: (x) => (x * Math.PI) / 180,
  round: roundEven,
  saturate: (x) => clamp(x, 0, 1),
  sign: Math.sign,
  sin: Math.sin,
  sinh: Math.sinh,
  smoothstep: (low, high, x) => {
    const t = clamp((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)
  },
  sqrt: Math.sqrt,
  step: (edge, x) => (edge <= x ? 1 : 0),
  tan: Math.tan,
  tanh: Math.tanh,
  trunc: Math.trunc,
}

/** The number of times a bit pattern can be shifted right before nothing is left. */
const width = (x: number) => 32 - Math.clz32(x)
/** Functions of the 32 bits of an integer. They take and return them without a sign. */
const bitwise: Readonly<Record<string, (x: number) => number>> = {
  countLeadingZeros: Math.clz32,
  countOneBits: (x) => x.toString(2).replaceAll('0', '').length,
  countTrailingZeros: (x) => (x ? width(x & -x) - 1 : 32),
  firstTrailingBit: (x) => width(x & -x) - 1,
  reverseBits: (x) => Number.parseInt([...x.toString(2).padStart(32, '0')].reverse().join(''), 2),
}
/** How each kind of packing stores one number, from the lowest bits upwards. */
const scales: Readonly<Record<string, readonly [bits: number, scale: number]>> = {
  '4x8unorm': [8, 255],
  '4x8snorm': [8, 127],
  '4xU8': [8, 1],
  '4xI8': [8, 1],
  '4xU8Clamp': [8, 1],
  '4xI8Clamp': [8, 1],
  '2x16unorm': [16, 65535],
  '2x16snorm': [16, 32767],
  '2x16float': [16, 1],
}
const half = new DataView(new ArrayBuffer(2))
function pack(kind: string, values: readonly number[]): number | undefined {
  const [bits, scale] = scales[kind]
  const parts = values.map((value) => {
    if (kind === '2x16float') {
      half.setFloat16(0, value)
      return Number.isFinite(half.getFloat16(0)) ? half.getUint16(0) : undefined
    }
    if (kind.endsWith('norm'))
      return Math.floor(0.5 + scale * clamp(value, kind.endsWith('unorm') ? 0 : -1, 1))
    if (kind === '4xU8Clamp') return Math.min(value, 255)
    return kind === '4xI8Clamp' ? clamp(value, -128, 127) : value
  })
  if (parts.includes(undefined)) return undefined
  const mask = 2 ** bits - 1
  return parts.reduce<number>((all, part, i) => all + ((part! & mask) >>> 0) * 2 ** (bits * i), 0)
}
function unpack(kind: string, word: number): readonly number[] {
  const [bits, scale] = scales[kind]
  return Array.from({ length: 32 / bits }, (_, i) => {
    const part = (word >>> (bits * i)) & (2 ** bits - 1)
    if (kind === '2x16float') {
      half.setUint16(0, part)
      return half.getFloat16(0)
    }
    if (kind.endsWith('unorm') || kind === '4xU8') return part / scale
    const signed = (part << (32 - bits)) >> (32 - bits)
    return Math.max(signed / scale, kind === '4xI8' ? -128 : -1)
  })
}

const splitExponent = (x: number): readonly [fraction: number, exponent: number] => {
  if (!x) return [x, 0]
  let exponent = Math.floor(Math.log2(Math.abs(x))) + 1
  // The logarithm is rounded, so next to a power of two it may be one off.
  if (Math.abs(x / 2 ** exponent) >= 1) exponent++
  if (Math.abs(x / 2 ** exponent) < 0.5) exponent--
  return [x / 2 ** exponent, exponent]
}

type Matrix = readonly (readonly number[])[]
const transpose = (matrix: Matrix) => matrix[0].map((_, i) => matrix.map((column) => column[i]))
const determinant = (matrix: Matrix): number =>
  matrix.length === 1
    ? matrix[0][0]
    : matrix.reduce((sum, [first], i) => {
        const rest = matrix.filter((_, k) => k !== i).map((column) => column.slice(1))
        return sum + (i % 2 ? -1 : 1) * first * determinant(rest)
      }, 0)
/** Multiplies a matrix with a vector or another matrix. At least one side is a matrix. */
export function multiply(a: Constant, b: Constant, of: ScalarName): Constant | undefined {
  const [left, right] = [a as Matrix, b as Matrix]
  const apply = (vector: readonly number[]) => transpose(left).map((row) => dot(row, vector))
  const product = !list(left[0])
    ? right.map((column) => dot(a, column))
    : list(right[0])
      ? right.map(apply)
      : apply(b as readonly number[])
  return each((x) => fit(x, of), product)
}
const numbers = (value: Constant) => (list(value) ? value : [value]) as readonly number[]
const dot = (a: Constant, b: Constant) => numbers(a).reduce((sum, x, i) => sum + x * numbers(b)[i], 0)

/** Runs a builtin function on constants, or returns undefined if that is not supported. */
export function call(name: string, args: readonly Constant[], result: Type): Constant | undefined {
  const [a, b, c, d] = args
  if (name === 'modf')
    return [each(Math.trunc, a)!].flatMap((whole) => [operate('-', a, whole, 'f32')!, whole])
  if (name === 'frexp') return [0, 1].map((part) => each((x) => splitExponent(x)[part], a)!)
  const of = elementOf(result)
  if (!of) return undefined
  const finish = (value: Constant | undefined) =>
    value === undefined || of === 'bool' ? value : each((x) => fit(x, of), value)
  if (Object.hasOwn(functions, name)) return finish(each(functions[name], ...args))
  const bits = (apply: (...words: number[]) => number, ...values: Constant[]) =>
    each((...words) => wrap(apply(...words.map((word) => word >>> 0)), of), ...values)
  const range = name === 'extractBits' ? [b, c] : name === 'insertBits' ? [c, d] : []
  if (range.length && (range[0] as number) + (range[1] as number) > 32) return undefined
  if (Object.hasOwn(bitwise, name)) return bits(bitwise[name], a)
  if (name.startsWith('pack')) return pack(name.slice(4), numbers(a))
  if (name.startsWith('unpack')) return finish(unpack(name.slice(6), a as number))
  switch (name) {
    // The smallest i32 has no positive counterpart and stays as it is.
    case 'abs':
      return each((x) => (of === 'i32' ? Math.abs(x) | 0 : Math.abs(x)), a)
    case 'firstLeadingBit':
      return bits((x) => width(of === 'i32' && x >>> 31 ? ~x : x) - 1, a)
    case 'extractBits':
      return each(
        (x, offset, count) => {
          if (!count) return 0
          const top = x << (32 - count - offset)
          return of === 'i32' ? top >> (32 - count) : top >>> (32 - count)
        },
        a,
        b,
        c,
      )
    case 'insertBits':
      return bits(
        (x, bits, offset, count) => {
          const mask = count ? (2 ** count - 1) * 2 ** offset : 0
          return (x & ~mask) | ((bits << offset) & mask)
        },
        a,
        b,
        c,
        d,
      )
    case 'dot4U8Packed':
      return dot(unpack('4xU8', a as number), unpack('4xU8', b as number))
    case 'dot4I8Packed':
      return dot(unpack('4xI8', a as number), unpack('4xI8', b as number))
    case 'ldexp':
      return finish(each((x, power) => x * 2 ** power, a, b))
    case 'quantizeToF16':
      return each((x) => fit(x, 'f16'), a)
    case 'reflect':
      return finish(each((x, n) => x - 2 * dot(b, a) * n, a, b))
    case 'refract': {
      const cosine = dot(b, a)
      const rest = 1 - (c as number) ** 2 * (1 - cosine ** 2)
      if (rest < 0) return each(() => 0, a)
      const along = (c as number) * cosine + Math.sqrt(rest)
      return finish(each((x, n) => (c as number) * x - along * n, a, b))
    }
    case 'faceForward':
      return each((x) => (dot(b, c) < 0 ? x : -x), a)
    case 'transpose':
      return transpose(a as Matrix)
    case 'determinant':
      return finish(determinant(a as Matrix))
    case 'select':
      return list(c) && list(a) && list(b) ? c.map((test, i) => (test ? b[i] : a[i])) : c ? b : a
    case 'all':
      return numbers(a).every(Boolean)
    case 'any':
      return numbers(a).some(Boolean)
    case 'dot':
      return finish(dot(a, b))
    case 'length':
      return finish(Math.sqrt(dot(a, a)))
    case 'distance':
      return finish(Math.sqrt(numbers(a).reduce((sum, x, i) => sum + (x - numbers(b)[i]) ** 2, 0)))
    case 'normalize':
      return finish(each((x) => x / Math.sqrt(dot(a, a)), a))
    case 'cross': {
      const [p, q] = [numbers(a), numbers(b)]
      return finish([p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]])
    }
  }
  return undefined
}

/** The value of `T()`. */
export function zero(type: Type): Constant | undefined {
  if (type.kind === 'scalar') return type.of === 'bool' ? false : 0
  if (type.kind === 'vector') return Array<Constant>(type.size).fill(type.of === 'bool' ? false : 0)
  if (type.kind === 'matrix')
    return Array<Constant>(type.columns).fill(Array<Constant>(type.rows).fill(0))
  if (type.kind === 'struct') {
    const fields = type.fields.map((field) => zero(field.type))
    return fields.includes(undefined) ? undefined : (fields as Constant[])
  }
  if (type.kind !== 'array' || type.count === null) return undefined
  const item = zero(type.of)
  return item === undefined ? undefined : Array<Constant>(type.count).fill(item)
}
