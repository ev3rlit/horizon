import { elementOf, isFloat, scalar, u32, vector, withElement, type Type } from './semantics'

/** What a helper needs from the printer: names of types and other helpers. */
export type HelperHost = Readonly<{
  typeName(type: Type): string
  /** Adds a function once and returns its name. GLSL picks the overload by argument type. */
  define(name: string, key: string, code: () => string): string
  /** A condition that is always false, which no compiler can know. */
  never: string
}>

const components = 'xyzw'
const sizeOf = (type: Type) => (type.kind === 'vector' ? type.size : 0)
const spread = (type: Type, item: (component: string) => string, name: string) =>
  sizeOf(type)
    ? `${name}(${[...components.slice(0, sizeOf(type))].map((c) => item(`.${c}`)).join(', ')})`
    : item('')

/** Functions of WGSL that GLSL ES 3.00 lacks or leaves undefined for some inputs. */
export function helpers(host: HelperHost) {
  const { typeName, define, never } = host

  /** `body` maps the names of its parameters to an expression for the result. */
  const simple = (
    name: string,
    params: readonly Type[],
    result: Type,
    body: (...names: string[]) => string,
  ) => {
    const names = params.map((_, i) => 'abcdef'[i])
    const list = params.map((type, i) => `${typeName(type)} ${names[i]}`).join(', ')
    return define(name, list, () => `${typeName(result)} g_${name}(${list}) {\n  ${body(...names)}\n}`)
  }
  /** Defines a function for one number and applies it to every component of a vector. */
  const componentwise = (
    name: string,
    params: readonly Type[],
    result: Type,
    /** Parameters that stay one number for the whole vector. */
    shared: readonly number[],
    body: (...names: string[]) => string,
  ) => {
    const one = (type: Type) => scalar(elementOf(type)!)
    const single = simple(name, params.map(one), one(result), body)
    if (!sizeOf(result)) return single
    return simple(
      name,
      params,
      result,
      (...names) =>
        `return ${spread(
          result,
          (c) =>
            `${single}(${names.map((item, i) => (shared.includes(i) ? item : item + c)).join(', ')})`,
          typeName(result),
        )};`,
    )
  }
  const unsigned = (type: Type) => elementOf(type) === 'u32'
  const uints = (type: Type) => withElement(type, 'u32')

  /** Runs a function on u32 for i32 as well, by looking at the same bits. */
  const onBits = (name: string, type: Type, body: (x: string) => string): string => {
    const work = componentwise(name, [uints(type)], uints(type), [], body)
    if (unsigned(type)) return work
    return simple(
      name,
      [type],
      type,
      (x) => `return ${typeName(type)}(${work}(${typeName(uints(type))}(${x})));`,
    )
  }

  /** Metal divides a constant just below 2^32, such as `u32(-3)`, into random numbers. */
  const hidden = (a: string) => `(${a} ^ uint(${never}))`

  const helper = {
    /** x / 0 is x, and x % 0 is 0. GLSL leaves both open. */
    divide: (type: Type) =>
      componentwise('divide', [type, type], type, [], (a, b) =>
        unsigned(type)
          ? `return ${b} == 0u ? ${a} : ${hidden(a)} / ${b};`
          : `return ${b} == 0 || (${b} == -1 && ${a} == (-2147483647 - 1)) ? ${a} : ${a} / ${b};`,
      ),
    /** The sign follows the left side, as in WGSL. GLSL `mod` follows the right side, and
     * its integer remainder is undefined for negative numbers. */
    remainder: (type: Type) =>
      isFloat(elementOf(type)!)
        ? simple('remainder', [type, type], type, (a, b) => `return ${a} - ${b} * trunc(${a} / ${b});`)
        : componentwise('remainder', [type, type], type, [], (a, b) =>
            unsigned(type)
              ? `return ${b} == 0u ? 0u : ${hidden(a)} % ${b};`
              : `return ${b} == 0 || ${b} == -1 ? 0 : ${a} - ${b} * (${a} / ${b});`,
          ),
    /** Floats outside the range of integers are clamped to it. */
    toUint: (type: Type) =>
      simple(
        'to_uint',
        [type],
        uints(type),
        (a) => `return ${typeName(uints(type))}(clamp(${a}, 0.0, 4294967040.0));`,
      ),
    toInt: (type: Type) => {
      const result = withElement(type, 'i32')
      return simple(
        'to_int',
        [type],
        result,
        (a) => `return ${typeName(result)}(clamp(${a}, -2147483648.0, 2147483520.0));`,
      )
    },
    both: (type: Type) =>
      componentwise('both', [type, type], type, [], (a, b) => `return ${a} && ${b};`),
    either: (type: Type) =>
      componentwise('either', [type, type], type, [], (a, b) => `return ${a} || ${b};`),
    select: (type: Type, test: Type) =>
      componentwise(
        'select',
        [type, type, test],
        type,
        sizeOf(test) ? [] : [2],
        (a, b, c) => `return ${c} ? ${b} : ${a};`,
      ),
    smoothstep: (type: Type) =>
      simple('smoothstep', [type, type, type], type, (a, b, c) => {
        return `${typeName(type)} t = clamp((${c} - ${a}) / (${b} - ${a}), 0.0, 1.0);\n  return t * t * (3.0 - 2.0 * t);`
      }),
    dot: (type: Type) =>
      simple('dot', [type, type], scalar(elementOf(type)!), (a, b) => {
        const parts = [...components.slice(0, sizeOf(type))].map((c) => `${a}.${c} * ${b}.${c}`)
        return `return ${parts.join(' + ')};`
      }),

    countOneBits: (type: Type) =>
      onBits('count_one_bits', type, (x) =>
        [
          `${x} -= (${x} >> 1u) & 0x55555555u;`,
          `${x} = (${x} & 0x33333333u) + ((${x} >> 2u) & 0x33333333u);`,
          `return (((${x} + (${x} >> 4u)) & 0x0f0f0f0fu) * 0x01010101u) >> 24u;`,
        ].join('\n  '),
      ),
    reverseBits: (type: Type) =>
      onBits('reverse_bits', type, (x) =>
        [
          ...[
            [1, '0x55555555u'],
            [2, '0x33333333u'],
            [4, '0x0f0f0f0fu'],
            [8, '0x00ff00ffu'],
          ].map(([n, mask]) => `${x} = ((${x} >> ${n}u) & ${mask}) | ((${x} & ${mask}) << ${n}u);`),
          `return (${x} >> 16u) | (${x} << 16u);`,
        ].join('\n  '),
      ),
    /** Position of the highest set bit, or all ones for 0. */
    leadingBit: (type: Type) => {
      const work = componentwise('leading_bit', [uints(type)], uints(type), [], (x) =>
        [
          `if (${x} == 0u) return 0xffffffffu;`,
          'uint n = 0u;',
          ...[16, 8, 4, 2, 1].map((n) => `if ((${x} >> ${n}u) != 0u) { ${x} >>= ${n}u; n += ${n}u; }`),
          'return n;',
        ].join('\n  '),
      )
      if (unsigned(type)) return work
      // For a negative number the highest bit that differs from the sign.
      const wide = typeName(uints(type))
      return simple(
        'leading_bit',
        [type],
        type,
        (x) => `return ${typeName(type)}(${work}(${wide}(${x} ^ (${x} >> 31))));`,
      )
    },
    trailingBit: (type: Type) => {
      const count = helper.countOneBits(u32)
      return onBits(
        'trailing_bit',
        type,
        (x) => `return ${x} == 0u ? 0xffffffffu : ${count}((${x} & (~${x} + 1u)) - 1u);`,
      )
    },
    leadingZeros: (type: Type) => {
      const find = helper.leadingBit(u32)
      return onBits('leading_zeros', type, (x) => `return ${x} == 0u ? 32u : 31u - ${find}(${x});`)
    },
    trailingZeros: (type: Type) => {
      const find = helper.trailingBit(u32)
      return onBits('trailing_zeros', type, (x) => `return ${x} == 0u ? 32u : ${find}(${x});`)
    },
    extractBits: (type: Type) =>
      componentwise('extract_bits', [type, u32, u32], type, [1, 2], (e, offset, count) =>
        [
          `uint o = min(${offset}, 32u);`,
          `uint n = min(${count}, 32u - o);`,
          `if (n == 0u) return ${unsigned(type) ? '0u' : '0'};`,
          `return (${e} << (32u - n - o)) >> (32u - n);`,
        ].join('\n  '),
      ),
    insertBits: (type: Type) =>
      componentwise('insert_bits', [type, type, u32, u32], type, [2, 3], (e, bits, offset, count) => {
        const one = unsigned(type) ? 'uint' : 'int'
        return [
          `uint o = min(${offset}, 32u);`,
          `uint n = min(${count}, 32u - o);`,
          `if (n == 0u) return ${e};`,
          'uint mask = (n == 32u ? 0xffffffffu : (1u << n) - 1u) << o;',
          `return ${one}((uint(${e}) & ~mask) | ((uint(${bits}) << o) & mask));`,
        ].join('\n  ')
      }),

    ldexp: (type: Type) => {
      const power = withElement(type, 'i32')
      return componentwise('ldexp', [type, power], type, [], (a, b) =>
        [
          // Two steps reach every exponent without leaving the range of floats in between.
          `int e = clamp(${b}, -252, 254);`,
          'int h = e / 2;',
          `return ${a} * intBitsToFloat((h + 127) << 23) * intBitsToFloat((e - h + 127) << 23);`,
        ].join('\n  '),
      )
    },
    modf: (type: Type, result: Type) =>
      simple('modf', [type], result, (a) => {
        return `${typeName(type)} whole = trunc(${a});\n  return ${typeName(result)}(${a} - whole, whole);`
      }),
    frexp: (type: Type, result: Type) => {
      const power = withElement(type, 'i32')
      const exponent = componentwise('frexp_exponent', [type], power, [], (a) => {
        return `return ${a} == 0.0 ? 0 : ((floatBitsToInt(${a}) >> 23) & 255) - 126;`
      })
      const fraction = componentwise('frexp_fraction', [type], type, [], (a) => {
        return `return ${a} == 0.0 ? 0.0 : intBitsToFloat((floatBitsToInt(${a}) & ~(255 << 23)) | (126 << 23));`
      })
      return simple(
        'frexp',
        [type],
        result,
        (a) => `return ${typeName(result)}(${fraction}(${a}), ${exponent}(${a}));`,
      )
    },
    quantize: (type: Type) =>
      componentwise(
        'quantize',
        [type],
        type,
        [],
        (a) => `return unpackHalf2x16(packHalf2x16(vec2(${a}, 0.0))).x;`,
      ),

    pack(name: string): string {
      const [vec4f, vec4i, vec4u] = [vector(4, 'f32'), vector(4, 'i32'), vector(4, 'u32')]
      const join = 'return (v.x & 255u) | ((v.y & 255u) << 8u) | ((v.z & 255u) << 16u) | (v.w << 24u);'
      const bytes = (from: Type, value: (a: string) => string) =>
        simple(name, [from], u32, (a) => `uvec4 v = uvec4(${value(a)});\n  ${join}`)
      const open = (to: Type, value: (bytes: string) => string) =>
        simple(name, [u32], to, (a) => {
          const parts = unsignedBytes(name)
            ? `uvec4(${a}, ${a} >> 8u, ${a} >> 16u, ${a} >> 24u) & 255u`
            : `ivec4(uvec4(${a} << 24u, ${a} << 16u, ${a} << 8u, ${a})) >> 24`
          return `return ${value(`(${parts})`)};`
        })
      switch (name) {
        case 'pack4x8unorm':
          return bytes(vec4f, (a) => `floor(0.5 + 255.0 * clamp(${a}, 0.0, 1.0))`)
        case 'pack4x8snorm':
          return bytes(vec4f, (a) => `ivec4(floor(0.5 + 127.0 * clamp(${a}, -1.0, 1.0)))`)
        case 'pack4xU8':
          return bytes(vec4u, (a) => a)
        case 'pack4xI8':
          return bytes(vec4i, (a) => a)
        case 'pack4xU8Clamp':
          return bytes(vec4u, (a) => `min(${a}, 255u)`)
        case 'pack4xI8Clamp':
          return bytes(vec4i, (a) => `clamp(${a}, -128, 127)`)
        case 'unpack4x8unorm':
          return open(vec4f, (v) => `vec4(${v}) / 255.0`)
        case 'unpack4x8snorm':
          return open(vec4f, (v) => `max(vec4(${v}) / 127.0, -1.0)`)
        case 'unpack4xU8':
          return open(vec4u, (v) => v)
        case 'unpack4xI8':
          return open(vec4i, (v) => v)
        default: {
          const [type, result] = name === 'dot4U8Packed' ? [vec4u, u32] : [vec4i, scalar('i32')]
          const part = helper.pack(name === 'dot4U8Packed' ? 'unpack4xU8' : 'unpack4xI8')
          const product = helper.dot(type)
          return simple(
            name,
            [u32, u32],
            result,
            (a, b) => `return ${product}(${part}(${a}), ${part}(${b}));`,
          )
        }
      }
    },
  }
  return helper
}
const unsignedBytes = (name: string) => name === 'unpack4x8unorm' || name === 'unpack4xU8'

export type Helpers = ReturnType<typeof helpers>
