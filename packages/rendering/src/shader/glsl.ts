import { textureArguments } from './builtins'
import type { CheckedFunction, Global, Local } from './check'
import { adapt, zero, type Constant } from './constant'
import { ioOf, type IoField } from './entry'
import { fail, failAt, type Origin, type Path } from './fault'
import { helpers } from './glslhelpers'
import { memberName, namer, prefix } from './glslnames'
import { elementLayout, shapeOf } from './layout'
import type { Linked, Stage } from './link'
import { bindingOf, boundIn, isResource, texturePairs, type Bindings } from './resources'
import {
  concrete,
  elementOf,
  i32,
  isAbstract,
  isFloat,
  same,
  scalar,
  show,
  u32,
  type StructType,
  type Type,
} from './semantics'
import { writer } from './source'
import type * as S from './syntax'
import { glsl, type Binding, type CombinedSampler, type LinkedProgram, type Source } from './types'
import type { BufferField, ValueType } from '../ir/types'
import { viewFields } from './view'

type TextureBinding = Extract<Binding, { kind: 'texture' }>
/** Text and how tightly its outermost operator binds. */
type Printed = Readonly<{ text: string; level: number }>

const level = { primary: 16, unary: 15, choice: 3 }
const precedence: Readonly<Record<S.BinaryOperator, number>> = {
  '*': 14,
  '/': 14,
  '%': 14,
  '+': 13,
  '-': 13,
  '<<': 12,
  '>>': 12,
  '<': 11,
  '>': 11,
  '<=': 11,
  '>=': 11,
  '==': 10,
  '!=': 10,
  '&': 9,
  '^': 8,
  '|': 7,
  '&&': 6,
  '||': 4,
}
const vectorComparison: Readonly<Partial<Record<S.BinaryOperator, string>>> = {
  '<': 'lessThan',
  '>': 'greaterThan',
  '<=': 'lessThanEqual',
  '>=': 'greaterThanEqual',
  '==': 'equal',
  '!=': 'notEqual',
}
/** Functions with the same meaning and another name. */
const renamed: Readonly<Record<string, string>> = {
  atan2: 'atan',
  dpdx: 'dFdx',
  dpdxCoarse: 'dFdx',
  dpdxFine: 'dFdx',
  dpdy: 'dFdy',
  dpdyCoarse: 'dFdy',
  dpdyFine: 'dFdy',
  faceForward: 'faceforward',
  fwidthCoarse: 'fwidth',
  fwidthFine: 'fwidth',
  inverseSqrt: 'inversesqrt',
  pack2x16float: 'packHalf2x16',
  pack2x16snorm: 'packSnorm2x16',
  pack2x16unorm: 'packUnorm2x16',
  round: 'roundEven',
  unpack2x16float: 'unpackHalf2x16',
  unpack2x16snorm: 'unpackSnorm2x16',
  unpack2x16unorm: 'unpackUnorm2x16',
}
const unchanged = new Set(
  (
    'abs acos acosh asin asinh atan atanh ceil cos cosh cross degrees determinant distance exp exp2 floor ' +
    'fract fwidth length log log2 max min mix normalize pow radians reflect refract sign sin sinh sqrt ' +
    'step tan tanh transpose trunc'
  ).split(' '),
)

const largest = (2 - 2 ** -23) * 2 ** 127
/** Writes a number so that reading it gives the same bits. */
export function numberText(value: number, of: string): string {
  if (of === 'bool') return String(Boolean(value))
  if (of === 'u32') return `${value}u`
  if (of === 'i32') return value === -2147483648 ? '(-2147483647 - 1)' : String(value)
  if (Object.is(value, -0)) return '-0.0'
  let text = String(value)
  for (let digits = 1; digits <= 9; digits++) {
    const short = value.toPrecision(digits)
    // The largest float is shorter when rounded up, but compilers warn about the overflow.
    if (Math.fround(Number(short)) === value && Math.abs(Number(short)) <= largest) {
      text = String(Number(short))
      break
    }
  }
  return /[.e]/.test(text) ? text : `${text}.0`
}

/** Prints a vertex and a fragment shader in GLSL ES 3.00. Buffers are textures there too,
 * so one stage may use `units` textures and buffers together. */
export function printGlsl(
  linked: Linked,
  units: number,
  path: Path,
): NonNullable<LinkedProgram['glsl']> {
  const samplers = combine(linked)
  const vertex = printStage(linked, 'vertex', samplers, path)
  const fragment = linked.entries.some(({ stage }) => stage === 'fragment')
    ? printStage(linked, 'fragment', samplers, path)
    : emptyFragment()
  for (const [stage, { code }] of Object.entries({ vertex, fragment })) {
    const used = samplers.list.filter(({ uniform }) => code.includes(` ${uniform};\n`)).length
    if (used > units)
      fail(
        'limit',
        path,
        `The ${stage} shader needs ${used} texture units, and this device has ${units}`,
        {
          stage,
          what: 'texture units',
          used,
          limit: units,
        },
      )
  }
  return { vertex, fragment, samplers: samplers.list }
}
function emptyFragment(): Source {
  const out = writer()
  out.add('#version 300 es\nprecision highp float;\nvoid main() {}')
  return out.finish()
}

type Combined = Readonly<{
  list: readonly CombinedSampler[]
  find(texture: string, sampler: string | null): string
}>

/** GLSL joins a texture with its sampler. A fetch by texel ignores the sampler, so it
 * shares one that exists already: every combination takes one of 16 units. */
function combine({ checked, entries, bindings }: Linked): Combined {
  const pairs = entries.flatMap(({ name }) => texturePairs(checked, name))
  const list = new Map<string, CombinedSampler>()
  const names = namer()
  const partner = (texture: string) =>
    pairs.find(
      (pair) => pair.texture === texture && pair.sampler !== null && !pair.compare && !pair.gather,
    )?.sampler ?? null
  const find = (texture: string, given: string | null) => {
    const sampler = given ?? partner(texture)
    const key = `${texture} ${sampler}`
    let found = list.get(key)
    if (!found) {
      const uniform = `${prefix}map_${names.make(sampler ? `${texture}_${sampler}` : texture)}`
      list.set(key, (found = { uniform, texture, sampler }))
    }
    return found.uniform
  }
  for (const pair of pairs) find(pair.texture, pair.gather ? null : pair.sampler)
  for (const item of bindings) if (item.kind === 'buffer') find(item.name, null)
  return { list: [...list.values()], find }
}

/** Something read from a binding, which GLSL cannot treat as a variable. */
type Place =
  | Readonly<{ kind: 'block'; name: string }>
  | Readonly<{ kind: 'buffer'; name: string }>
  | Readonly<{ kind: 'element'; name: string; index: string }>
  | Readonly<{ kind: 'field'; name: string; index: string; field: BufferField }>
type LoopState = Readonly<{ next: (() => void) | null }>

function printStage(linked: Linked, stage: Stage, samplers: Combined, path: Path): Source {
  const { checked, globals, bindings } = linked
  const declarations: string[] = []
  const interfaces = new Map<string, string>()
  const helperCode = new Map<string, string>()
  const functionCode = writer()
  const structNames = new Map<string, string>()
  const globalNames = new Map<string, string>()
  const instances = new Map<string, string>()
  const names = namer()
  // Author names come first, so that they stay as written wherever GLSL allows it.
  for (const { name, declaration, unit, uniform } of checked.order)
    if (!uniform && (unit !== null || declaration.kind !== 'var') && declaration.kind !== 'alias')
      globalNames.set(name, names.make(name))

  // ------------------------------------------------------------ types

  function typeName(type: Type): string {
    switch (type.kind) {
      case 'scalar':
        return ({ f32: 'float', i32: 'int', u32: 'uint', bool: 'bool' } as Record<string, string>)[
          type.of
        ]
      case 'vector':
        return `${({ f32: '', i32: 'i', u32: 'u', bool: 'b' } as Record<string, string>)[type.of]}vec${type.size}`
      case 'matrix':
        return type.columns === type.rows ? `mat${type.columns}` : `mat${type.columns}x${type.rows}`
      case 'array':
        if (type.of.kind === 'array') unsupported('arrays of arrays. Put the inner array in a struct')
        return `${typeName(type.of)}[${type.count}]`
      case 'struct':
        return structName(type)
      case 'void':
        return 'void'
      default:
        return unsupported(`${show(type)} here`)
    }
  }
  let origin: Origin = { id: linked.pass.id, path }
  let place: S.Span = { line: 1, column: 1, start: 0, end: 0 }
  const unsupported = (what: string, at = place): never =>
    failAt('glslUnsupported', origin, at, `GLSL ES 3.00 has no ${what}`)

  function structName(type: StructType): string {
    const known = structNames.get(type.name)
    if (known) return known
    const fields = type.fields.map(({ name, type: of }) => `  ${typeName(of)} ${memberName(name)};`)
    const name = globalNames.get(type.name) ?? prefix + type.name.replace(/^_+/, '')
    structNames.set(type.name, name)
    declarations.push(`struct ${name} {\n${fields.join('\n')}\n};`)
    return name
  }

  // ------------------------------------------------------------ values

  const valueType = (expression: S.Expression): Type =>
    concrete(checked.expected.get(expression) ?? checked.types.get(expression)!)

  function literal(value: Constant, type: Type): Printed {
    if (type.kind === 'scalar') {
      const text = numberText(Number(value), type.of)
      return { text, level: text.startsWith('-') ? level.unary : level.primary }
    }
    const items = value as readonly Constant[]
    if (type.kind === 'struct') {
      const fields = type.fields.map((field, i) => literal(items[i], field.type).text)
      return { text: `${typeName(type)}(${fields.join(', ')})`, level: level.primary }
    }
    const of =
      type.kind === 'array'
        ? type.of
        : type.kind === 'matrix'
          ? ({ kind: 'vector', size: type.rows, of: type.of } as const)
          : scalar(elementOf(type)!)
    const parts = items.map((item) => literal(item, of).text)
    const splat = type.kind === 'vector' && parts.every((part) => part === parts[0])
    const list = splat ? parts[0] : parts.join(', ')
    return { text: `${typeName(type)}(${list})`, level: level.primary }
  }
  const zeroText = (type: Type): string => {
    const value = zero(type)
    return value === undefined ? unsupported(`value for ${show(type)}`) : literal(value, type).text
  }

  const helper = helpers({
    never: stage === 'vertex' ? 'gl_VertexID < 0' : 'gl_FragCoord.x < 0.0',
    typeName,
    define(name, key, code) {
      const id = `${name}(${key})`
      if (!helperCode.has(id)) {
        // Written first, because it may define others that have to stand before it.
        const text = code()
        helperCode.set(id, text)
      }
      return prefix + name
    },
  })

  const constants = new Set<string>()
  function globalValue(global: Global): string {
    const { declaration, name } = global
    const text = globalNames.get(name)!
    if (constants.has(name) || (declaration.kind !== 'const' && declaration.kind !== 'var')) return text
    constants.add(name)
    const type = checked.typeOf(name)
    const outer = [origin, place] as const
    origin = global.origin
    place = declaration.at
    // The value is written out, because GLSL calls no function of ours in an initialiser.
    const init = declaration.init
      ? literal(adapt(checked.evaluate(declaration.init)!, type)!, type).text
      : zeroText(type)
    const qualifier = declaration.kind === 'const' && !matrixInStruct(type) ? 'const ' : ''
    declarations.push(`${qualifier}${typeName(type)} ${text} = ${init};`)
    ;[origin, place] = outer
    return text
  }

  // ------------------------------------------------------------ one function

  type State = {
    readonly checked: CheckedFunction
    readonly bound: Bindings
    readonly names: ReturnType<typeof namer>
    readonly locals: Map<Local, string>
    readonly places: Map<Local, Place>
    readonly lines: { text: string; at: number }[]
    readonly loops: LoopState[]
    depth: number
  }
  let state: State

  /** Prints a function for one set of bindings, together with everything it calls. */
  function instance(name: string, bound: Bindings): string {
    const key = [name, ...bound.values()].join(' ')
    const known = instances.get(key)
    if (known) return known
    const found = checked.functions.get(name)!
    const base = globalNames.get(name)!
    const text = bound.size ? names.make([base, ...bound.values()].join('_')) : base
    instances.set(key, text)
    const outer = [state, origin, place] as const
    origin = found.global.origin
    place = found.declaration.at
    state = {
      checked: found,
      bound,
      names: namer(names.used),
      locals: new Map(),
      places: new Map(),
      lines: [],
      loops: [],
      depth: 0,
    }
    const params = found.params.flatMap((param) => {
      if (isResource(param.type)) return []
      const pointed = param.type.kind === 'pointer' ? param.type.to : null
      const local = state.names.make(param.name)
      state.locals.set(param, local)
      return [`${pointed ? 'inout ' : ''}${typeName(pointed ?? param.type)} ${local}`]
    })
    line(`${typeName(found.result)} ${text}(${params.join(', ')}) {`)
    inside(() => found.declaration.body.body.forEach(statement))
    line('}')
    const { lines } = state
    const skip = origin.skip ?? 0
    const from = found.global.unit
    for (const { text: code, at } of lines)
      functionCode.add(code, from === null ? null : { origin: from, line: Math.max(1, at - skip) })
    ;[state, origin, place] = outer
    return text
  }
  const line = (text: string) =>
    state.lines.push({ text: '  '.repeat(state.depth) + text, at: place.line })
  const inside = (run: () => void) => {
    state.depth++
    run()
    state.depth--
  }

  // ------------------------------------------------------------ expressions

  const primary = (text: string): Printed => ({ text, level: level.primary })
  const wrap = (item: Printed, minimum: number) => (item.level < minimum ? `(${item.text})` : item.text)
  /** Prints an expression as an operand of something that binds with `minimum`. */
  const operand = (expression: S.Expression, minimum: number) => wrap(print(expression), minimum)
  const text = (expression: S.Expression, type?: Type) => print(expression, type).text

  function print(expression: S.Expression, target?: Type): Printed {
    const outer = place
    place = expression.at
    const result = printNew(expression, target)
    place = outer
    return result
  }
  /** Names of places that were found by a statement of their own. */
  const stored = new Map<S.Expression, string>()
  function printNew(expression: S.Expression, target?: Type): Printed {
    const known = stored.get(expression)
    if (known !== undefined) return primary(known)
    const type = checked.types.get(expression)!
    if (isAbstract(type) || (expression.kind !== 'name' && elementOf(type))) {
      const value = checked.evaluate(expression)
      const wanted = isAbstract(type)
        ? concrete(target ?? checked.expected.get(expression) ?? type)
        : type
      const fitted = value === undefined ? undefined : adapt(value, wanted)
      if (fitted !== undefined) return literal(fitted, wanted)
      if (isAbstract(type))
        failAt(
          'constant',
          origin,
          expression.at,
          `This constant does not fit in ${show(wanted)} or cannot be computed. Give it a type`,
        )
    }
    const bound = placeOf(expression)
    if (bound) return readPlace(bound, expression)
    switch (expression.kind) {
      case 'literal':
        return primary(String(expression.value))
      case 'name':
        return printName(expression)
      case 'member': {
        const object = placeOf(expression.object)
        if (object?.kind === 'block') return primary(blockMember(object.name, expression.name))
        return primary(`${operand(expression.object, level.primary)}.${memberOf(expression)}`)
      }
      case 'index': {
        const object = placeOf(expression.object)
        const inner = object?.kind === 'field' ? memoryType(object.field.type).kind : undefined
        if (object?.kind === 'field' && (inner === 'array' || inner === 'matrix')) {
          const read = readField(object.name, object.field, inner === 'array' ? 'at' : 'column')
          return primary(`${read}(${object.index}, ${indexText(expression.index)})`)
        }
        return primary(`${operand(expression.object, level.primary)}[${text(expression.index)}]`)
      }
      case 'unary':
        return printUnary(expression)
      case 'binary':
        return printBinary(expression.op, expression.left, expression.right)
      case 'call':
        return printCall(expression)
    }
  }
  const pointed = (type: Type): Type => (type.kind === 'pointer' ? type.to : type)
  const memberOf = ({ object, name }: S.Member) =>
    pointed(checked.types.get(object)!).kind === 'struct' ? memberName(name) : name

  function printName(name: S.Name): Printed {
    const symbol = checked.symbols.get(name)!
    if (symbol.kind === 'global') {
      const { uniform } = symbol.global
      // Generated read metadata can be the only reference to u in a raster stage.
      // Register the same block as an explicit member access, including bool conversion.
      if (uniform)
        return primary(uniform.text.replace(`u.${uniform.field}`, blockMember('u', uniform.field)))
      return primary(globalValue(symbol.global))
    }
    return primary(state.locals.get(symbol)!)
  }

  function printUnary({ op, operand: inner }: S.Unary): Printed {
    // Pointers become `inout` parameters or the variable itself.
    if (op === '*' || op === '&') return print(inner)
    if (op === '!' && valueType(inner).kind === 'vector') return primary(`not(${text(inner)})`)
    const value = print(inner)
    // Two signs in a row would read as a decrement.
    const body = value.text.startsWith(op) ? `(${value.text})` : wrap(value, level.unary)
    return { text: op + body, level: level.unary }
  }

  /** A constant divisor or shift needs no protection when it is harmless. */
  const harmless = (expression: S.Expression, accept: (value: number) => boolean): boolean => {
    const value = checked.evaluate(expression)
    return value !== undefined && ([value].flat(2) as number[]).every(accept)
  }
  /** Repeats a scalar when the other side is a vector. */
  const widen = (expression: S.Expression, type: Type) => {
    const code = text(expression)
    return same(valueType(expression), type) ? code : `${typeName(type)}(${code})`
  }

  function printBinary(op: S.BinaryOperator, left: S.Expression, right: S.Expression): Printed {
    const a = valueType(left)
    const b = valueType(right)
    const of = elementOf(a)!
    const wide = a.kind === 'vector' ? a : b
    const byHelper = (name: string) => primary(`${name}(${widen(left, wide)}, ${widen(right, wide)})`)
    if (a.kind === 'vector' && b.kind === 'vector' && vectorComparison[op])
      return primary(`${vectorComparison[op]}(${text(left)}, ${text(right)})`)
    if ((op === '&' || op === '|') && of === 'bool')
      return primary(`${op === '&' ? helper.both(a) : helper.either(a)}(${text(left)}, ${text(right)})`)
    if (op === '/' && !isFloat(of) && !harmless(right, (value) => value > 0))
      return byHelper(helper.divide(wide))
    if (op === '%' && (of !== 'u32' || !harmless(right, (value) => value > 0)))
      return byHelper(helper.remainder(wide))
    const own = precedence[op]
    if ((op === '<<' || op === '>>') && !harmless(right, (value) => value < 32))
      return {
        text: `${operand(left, own)} ${op} (${operand(right, precedence['&'] + 1)} & 31u)`,
        level: own,
      }
    return { text: `${operand(left, own)} ${op} ${operand(right, own + 1)}`, level: own }
  }

  // ------------------------------------------------------------ bindings

  const bindingNamed = (name: string): Binding | undefined =>
    bindings.find((item) => ('name' in item ? item.name === name : item.kind === blockKind[name]))

  /** Follows an expression to the binding it reads, if it reads one. */
  function placeOf(expression: S.Expression): Place | undefined {
    if (expression.kind === 'name') {
      const symbol = checked.symbols.get(expression)
      if (!symbol) return undefined
      if (symbol.kind === 'local' && state?.places.has(symbol)) return state.places.get(symbol)
      const name = symbol.kind === 'local' ? state?.bound.get(symbol) : symbol.global.name
      if (symbol.kind === 'global' && symbol.global.unit !== null) return undefined
      const binding = name === undefined ? undefined : bindingNamed(name)
      if (name === undefined || !binding) return undefined
      if (binding.kind === 'buffer') return { kind: 'buffer', name }
      return blockKind[name] ? { kind: 'block', name } : undefined
    }
    if (expression.kind === 'unary' && (expression.op === '*' || expression.op === '&'))
      return placeOf(expression.operand)
    if (expression.kind === 'index') {
      const object = placeOf(expression.object)
      return object?.kind === 'buffer'
        ? { kind: 'element', name: object.name, index: indexText(expression.index) }
        : undefined
    }
    if (expression.kind === 'member') {
      const object = placeOf(expression.object)
      if (object?.kind !== 'element') return undefined
      const field = bufferFields(object.name).find(({ name }) => name === expression.name)!
      return { ...object, kind: 'field', field }
    }
    return undefined
  }
  const indexText = (expression: S.Expression): string => {
    const value = checked.evaluate(expression)
    if (typeof value === 'number') return `${value}u`
    return same(valueType(expression), u32) ? text(expression) : `uint(${text(expression)})`
  }

  function readPlace(stored: Place, expression: S.Expression): Printed {
    if (stored.kind === 'block') return blockValue(stored.name)
    if (stored.kind === 'buffer') return unsupported('value for a whole buffer', expression.at)
    if (stored.kind === 'element') return primary(`${readElement(stored.name)}(${stored.index})`)
    return primary(`${readField(stored.name, stored.field)}(${stored.index})`)
  }

  function blockValue(name: string): Printed {
    if (name === 'draw') {
      const type = structName(checked.structs.get('Draw')!)
      blockMember('draw', 'index')
      return primary(`${type}(${glsl.drawIndex})`)
    }
    const type = checked.structs.get(name === 'view' ? 'View' : 'Uniforms')!
    const parts = type.fields.map((field) => blockMember(name, field.name))
    return primary(`${structName(type)}(${parts.join(', ')})`)
  }
  function blockMember(name: string, field: string): string {
    if (name === 'draw') {
      interfaces.set('draw', `uniform highp uint ${glsl.drawIndex};`)
      return glsl.drawIndex
    }
    if (!interfaces.has(name)) {
      const fields: readonly (readonly [string, ValueType])[] =
        name === 'view'
          ? viewFields.map(([key, type]) => [key, type] as const)
          : linked.uniforms.map(({ name: key, type }) => [key, type] as const)
      const body = fields.map(
        ([key, type]) => `  highp ${typeName(memoryType(type))} ${memberName(key)};`,
      )
      const block = name === 'view' ? glsl.viewBlock : glsl.uniformsBlock
      interfaces.set(name, `layout(std140) uniform ${block} {\n${body.join('\n')}\n} ${name};`)
    }
    return `${name}.${memberName(field)}`
  }

  const bufferFields = (name: string): readonly BufferField[] => {
    const type = checked.typeOf(name)
    const struct = type.kind === 'array' && type.of.kind === 'struct' ? type.of : undefined
    return struct!.fields.map((field) => ({ name: field.name, type: valueTypeName(field.type) }))
  }
  /** Defines a reader for one field: it fetches the words and gives them their type. */
  function readField(name: string, field: BufferField, part?: 'column' | 'at'): string {
    const layout = elementLayout(bufferFields(name))
    const words = layout.size / 4
    const { offset } = layout.fields.find((item) => item.name === field.name)!
    const shape = shapeOf(field.type)
    const whole = memoryType(field.type)
    const matrix: Type = whole.kind === 'array' ? whole.of : whole
    const result: Type =
      part === 'at'
        ? matrix
        : part === 'column'
          ? { kind: 'vector', size: shape.rows, of: 'f32' }
          : whole
    const perItem = matrix.kind === 'matrix' ? matrix.columns : 1
    const base = `read_${name}_${field.name}${part ? `_${part}` : ''}`
    return helperNamed(base, () => {
      const fetch = fetchWords(name, words)
      const wide = shape.rows > 1
      const convert = {
        f32: 'uintBitsToFloat',
        i32: wide ? `ivec${shape.rows}` : 'int',
        u32: '',
      }[shape.scalar]
      const step = shape.stride / 4
      const column = (index: number, repeat: number) =>
        `${convert}(${fetch(offset / 4 + index * step, shape.rows, repeat)})`
      const build = (type: Type, parts: readonly string[]): string => {
        if (parts.length === 1 && type.kind !== 'array') return parts[0]
        const inner = type.kind === 'array' && type.of.kind === 'matrix' ? type.of : undefined
        const items = inner
          ? Array.from({ length: parts.length / inner.columns }, (_, k) =>
              build(inner, parts.slice(k * inner.columns, (k + 1) * inner.columns)),
            )
          : parts
        return `${typeName(type)}(${items.join(', ')})`
      }
      const count = part === 'column' ? 1 : part === 'at' ? perItem : shape.columns
      const repeat = part === 'column' ? step : part === 'at' ? step * perItem : 0
      const value = build(
        result,
        Array.from({ length: count }, (_, k) => column(k, repeat)),
      )
      const params = part ? 'uint i, uint n' : 'uint i'
      return (id) => `${typeName(result)} ${id}(${params}) {\n  return ${value};\n}`
    })
  }
  function readElement(name: string): string {
    const type = checked.typeOf(name)
    const struct = (type.kind === 'array' ? type.of : type) as StructType
    return helperNamed(`read_${name}`, () => {
      const parts = bufferFields(name).map((field) => `${readField(name, field)}(i)`)
      return (id) =>
        `${typeName(struct)} ${id}(uint i) {\n  return ${typeName(struct)}(${parts.join(', ')});\n}`
    })
  }
  const helperIds = new Map<string, string>()
  const helperNames = namer()
  /** Like `define`, for names made from author names, which could meet each other. */
  function helperNamed(base: string, prepare: () => (id: string) => string): string {
    const known = helperIds.get(base)
    if (known) return known
    const id = prefix + helperNames.make(base)
    helperIds.set(base, id)
    helperCode.set(base, prepare()(id))
    return id
  }
  /** Returns code that fetches `count` words of element `i`, starting at word `start`. With
   * `repeat`, element `n` of an array or column `n` of a matrix, that many words apart. */
  function fetchWords(name: string, words: number) {
    const uniform = useSampler(name, null)
    const texel = helperNamed(`texel_${name}`, () => (id) => {
      const at = `ivec2(int(t % ${glsl.bufferRow}u), int(t / ${glsl.bufferRow}u))`
      return `uvec4 ${id}(uint t) {\n  return texelFetch(${uniform}, ${at}, 0);\n}`
    })
    // Fields never cross a texel when elements are whole texels. Arrays and matrices are
    // aligned to texels, so elements that hold one always are.
    if (words % 4 === 0)
      return (start: number, count: number, repeat: number) => {
        const terms = [`i * ${words / 4}u`, `${start >> 2}u`, ...(repeat ? [`n * ${repeat / 4}u`] : [])]
        return `${texel}(${terms.join(' + ')}).${'xyzw'.slice(start & 3, (start & 3) + count)}`
      }
    const word = helperNamed(`word_${name}`, () => (id) => {
      return `uint ${id}(uint w) {\n  return ${texel}(w >> 2u)[w & 3u];\n}`
    })
    return (start: number, count: number) => {
      const parts = Array.from({ length: count }, (_, k) => `${word}(i * ${words}u + ${start + k}u)`)
      return count === 1 ? parts[0] : `uvec${count}(${parts.join(', ')})`
    }
  }

  // ------------------------------------------------------------ textures

  function useSampler(texture: string, sampler: string | null, compare = false): string {
    const uniform = samplers.find(texture, sampler)
    const binding = bindingNamed(texture)
    if (!interfaces.has(uniform)) {
      const type = binding?.kind === 'texture' ? samplerType(binding, compare) : 'usampler2D'
      interfaces.set(uniform, `uniform highp ${type} ${uniform};`)
    }
    return uniform
  }

  function printTexture(call: S.Call, name: string): Printed {
    const { args } = call
    const places = textureArguments(name, args.length, checked.types.get(args[0]))!
    const texture = bindingOf(args[places.texture], checked, state.bound, origin)
    const binding = bindingNamed(texture)
    if (binding?.kind !== 'texture') return unsupported('storage textures', call.at)
    const samplerName =
      places.sampler === null ? null : bindingOf(args[places.sampler], checked, state.bound, origin)
    const compare = name.includes('Compare')
    const { shape } = binding
    const depth = binding.sample === 'depth' || binding.sample === 'compare'
    const array = shape === '2d-array'
    const volume = shape === '3d'
    if (name === 'textureNumLevels')
      return failAt(
        'glslUnsupported',
        origin,
        call.at,
        'GLSL ES 3.00 cannot count mip levels. Pass the number as a uniform',
      )
    if (name === 'textureDimensions' || name === 'textureNumLayers') {
      const uniform = useSampler(texture, null)
      const mip = args[places.texture + 1]
      const size = `textureSize(${uniform}, ${mip ? integer(mip) : '0'})`
      if (name === 'textureNumLayers') return primary(`uint(${size}.z)`)
      return primary(volume ? `uvec3(${size})` : `uvec2(${size}${array ? '.xy' : ''})`)
    }
    const first = (value: string) => primary(depth ? `${value}.x` : value)
    if (name === 'textureLoad') {
      const uniform = useSampler(texture, null)
      const rest = args.slice(places.texture + 1)
      const at = `ivec${volume ? 3 : 2}(${text(rest[0])})`
      const spot = array ? `ivec3(${at}, ${integer(rest[1])})` : at
      return first(`texelFetch(${uniform}, ${spot}, ${integer(rest[array ? 2 : 1])})`)
    }

    const rest = args.slice(places.sampler! + 1)
    const uv = text(rest.shift()!)
    const layer = array ? integer(rest.shift()!) : null
    const offsets = shape === 'cube' ? 0 : name === 'textureSampleGrad' ? 3 : 1
    const plain: Readonly<Record<string, number>> = {
      textureSample: 0,
      textureGather: 0,
      textureSampleBaseClampToEdge: 0,
    }
    const values = plain[name] ?? (name === 'textureSampleGrad' ? 2 : 1)
    const extra = rest.slice(0, values)
    const offset = offsets && rest[values] ? text(rest[values]) : null
    if (rest[values] && !checked.evaluate(rest[values]))
      failAt('type', origin, rest[values].at, 'The offset must be a constant')
    if (name === 'textureGather' || name === 'textureGatherCompare') {
      const uniform = useSampler(texture, null)
      const channel = places.texture === 1 ? integer(args[0]) : '0'
      const wrapMode = samplerOf(samplerName!)
      const gather = printGather(
        uniform,
        wrapMode.address ?? 'clamp',
        array,
        compare ? wrapMode.compare : undefined,
      )
      const list = [compare ? text(extra[0]) : channel, uv, layer ?? '0', offset ?? 'ivec2(0)']
      return primary(`${gather}(${list.join(', ')})`)
    }
    const uniform = useSampler(texture, samplerName, compare)
    const suffix = offset ? 'Offset' : ''
    const tail = (...parts: string[]) => [...parts, ...(offset ? [offset] : [])].join(', ')
    if (compare) {
      const reference = text(extra[0])
      const at =
        shape === '2d'
          ? `vec3(${uv}, ${reference})`
          : array
            ? `vec4(${uv}, float(${layer}), ${reference})`
            : `vec4(${uv}, ${reference})`
      const zeros = shape === 'cube' ? 'vec3(0.0)' : 'vec2(0.0)'
      if (name === 'textureSampleCompare') {
        if (array && offset) unsupported('offset for a comparison in an array', call.at)
        return primary(`texture${suffix}(${uniform}, ${tail(at)})`)
      }
      // Only the plain 2D form takes a level; zero gradients choose level 0 for the others.
      return primary(
        shape === '2d'
          ? `textureLod${suffix}(${uniform}, ${tail(at, '0.0')})`
          : `textureGrad${suffix}(${uniform}, ${tail(at, zeros, zeros)})`,
      )
    }
    const at = array ? `vec3(${uv}, float(${layer}))` : uv
    switch (name) {
      case 'textureSample':
        return first(`texture${suffix}(${uniform}, ${tail(at)})`)
      case 'textureSampleBias':
        return first(
          `texture${suffix}(${uniform}, ${[at, ...(offset ? [offset] : []), text(extra[0])].join(', ')})`,
        )
      case 'textureSampleGrad':
        return first(`textureGrad${suffix}(${uniform}, ${tail(at, text(extra[0]), text(extra[1]))})`)
      case 'textureSampleBaseClampToEdge': {
        const clamped = helperNamed(`inside_${uniform.slice(prefix.length)}`, () => (id) => {
          const half = `0.5 / vec2(textureSize(${uniform}, 0))`
          return `vec2 ${id}(vec2 uv) {\n  vec2 h = ${half};\n  return clamp(uv, h, 1.0 - h);\n}`
        })
        return first(`textureLod(${uniform}, ${clamped}(${uv}), 0.0)`)
      }
      default: {
        const mip = depth ? `float(${text(extra[0])})` : text(extra[0])
        return first(`textureLod${suffix}(${uniform}, ${tail(at, mip)})`)
      }
    }
  }
  const integer = (expression: S.Expression): string =>
    same(valueType(expression), i32) ? text(expression) : `int(${text(expression)})`
  const samplerOf = (name: string) => {
    const binding = bindingNamed(name)
    return binding?.kind === 'sampler' ? binding.sampler : {}
  }

  /** Four texel fetches in the order of WGSL: lower left, lower right, upper right, upper
   * left. `compare` replaces the component by a test against a reference depth. */
  function printGather(uniform: string, address: string, array: boolean, compare?: string): string {
    const base = ['gather', uniform.slice(prefix.length), address, ...(compare ? [compare] : [])].join(
      '_',
    )
    return helperNamed(base.replace('-', '_'), () => (id) => {
      const wrapped: Readonly<Record<string, (p: string) => string>> = {
        clamp: (p) => `clamp(${p}, ivec2(0), s - 1)`,
        repeat: (p) => `${p} - s * ivec2(floor((vec2(${p}) + 0.5) / vec2(s)))`,
        mirror: (p) =>
          `min(${p} - 2 * s * ivec2(floor((vec2(${p}) + 0.5) / vec2(2 * s))), 2 * s - 1 - (${p} - 2 * s * ivec2(floor((vec2(${p}) + 0.5) / vec2(2 * s)))))`,
      }
      const wrap = wrapped[address]
      const pick = (x: string, y: string) => {
        const texel = `texelFetch(${uniform}, ${array ? `ivec3(${x}.x, ${y}.y, layer)` : `ivec2(${x}.x, ${y}.y)`}, 0)`
        return compare ? `(c ${comparisons[compare]} ${texel}.x ? 1.0 : 0.0)` : `${texel}[c]`
      }
      const binding = bindings.find(
        (item) => 'name' in item && uniform === samplers.find(item.name, null),
      )
      const unsigned = binding?.kind === 'texture' && binding.sample === 'uint'
      return [
        `${unsigned ? 'uvec4' : 'vec4'} ${id}(${compare ? 'float' : 'int'} c, vec2 uv, int layer, ivec2 offset) {`,
        `  ivec2 s = textureSize(${uniform}, 0).xy;`,
        '  ivec2 p = ivec2(floor(uv * vec2(s) - 0.5)) + offset;',
        '  ivec2 q = p + 1;',
        `  p = ${wrap('p')};`,
        `  q = ${wrap('q')};`,
        `  return ${unsigned ? 'uvec4' : 'vec4'}(${pick('p', 'q')}, ${pick('q', 'q')}, ${pick('q', 'p')}, ${pick('p', 'p')});`,
        '}',
      ].join('\n')
    })
  }

  // ------------------------------------------------------------ calls

  function printCall(call: S.Call): Printed {
    const { callee, args } = call
    const { name } = callee
    const made = checked.constructions.get(call)
    if (made) return primary(printConstruction(call, made))
    const target = checked.functions.get(name)
    if (target && globals.has(name)) {
      const text = instance(name, boundIn(call, target.params, checked, state.bound, origin))
      const values = args.flatMap((arg, i) => {
        const { type } = target.params[i]
        return isResource(type) ? [] : [print(arg, type).text]
      })
      return primary(`${text}(${values.join(', ')})`)
    }
    if (name === 'bitcast') return printBitcast(args[0], checked.types.get(call)!)
    if (name.startsWith('texture')) return printTexture(call, name)
    return printBuiltin(call, name)
  }

  function printConstruction({ args }: S.Call, type: Type): string {
    if (!args.length) return zeroText(type)
    const name = typeName(type)
    const only = args.length === 1 ? args[0] : undefined
    if (only && elementOf(type)) {
      const from = valueType(only)
      if (same(from, type)) return text(only)
      const to = elementOf(type)!
      if (isFloat(elementOf(from)!) && (to === 'i32' || to === 'u32')) {
        const value = `${to === 'u32' ? helper.toUint(from) : helper.toInt(from)}(${text(only)})`
        return from.kind === type.kind ? value : `${name}(${value})`
      }
    }
    return `${name}(${args.map((arg) => text(arg)).join(', ')})`
  }

  function printBitcast(value: S.Expression, to: Type): Printed {
    const from = valueType(value)
    const [a, b] = [elementOf(from)!, elementOf(to)!]
    if (a === b) return print(value)
    const code = text(value)
    if (a === 'f32') return primary(`${b === 'i32' ? 'floatBitsToInt' : 'floatBitsToUint'}(${code})`)
    if (b === 'f32') return primary(`${a === 'i32' ? 'intBitsToFloat' : 'uintBitsToFloat'}(${code})`)
    return primary(`${typeName(to)}(${code})`)
  }

  /** Whether evaluating an expression changes anything, now or in a function it calls. */
  function isPure(value: unknown): boolean {
    if (Array.isArray(value)) return value.every(isPure)
    if (!value || typeof value !== 'object') return true
    const node = value as S.Call
    if (node.kind === 'call' && globals.has(node.callee.name) && changes(node.callee.name)) return false
    return Object.values(value).every(isPure)
  }
  const changes = (name: string): boolean => {
    const target = checked.functions.get(name)
    return !!target && (target.writes || target.calls.some(({ callee }) => changes(callee)))
  }

  function printBuiltin(call: S.Call, name: string): Printed {
    const { args } = call
    const result = checked.types.get(call)!
    const type = args.length ? valueType(args[0]) : result
    const values = args.map((arg) => text(arg))
    const list = values.join(', ')
    const same = (code: string) => primary(`${code}(${list})`)
    if (renamed[name]) return same(renamed[name])
    if (name === 'abs' && elementOf(type) === 'u32') return print(args[0])
    if (unchanged.has(name)) return same(name)
    if (/^(un)?pack|^dot4/.test(name)) return same(helper.pack(name))
    switch (name) {
      case 'any':
      case 'all':
        return type.kind === 'vector' ? same(name) : print(args[0])
      case 'clamp':
        return primary(`min(max(${values[0]}, ${values[1]}), ${values[2]})`)
      case 'saturate':
        return primary(`clamp(${values[0]}, 0.0, 1.0)`)
      case 'fma': {
        const [a, b, c] = args
        const sum = precedence['+']
        const product = `${operand(a, precedence['*'])} * ${operand(b, precedence['*'] + 1)}`
        return { text: `${product} + ${operand(c, sum + 1)}`, level: sum }
      }
      case 'select': {
        const test = valueType(args[2])
        // Only one side of a choice is evaluated, which must not be noticeable.
        if (test.kind === 'scalar' && args.every(isPure)) {
          const [no, yes, choose] = args.map((arg) => operand(arg, level.choice + 1))
          return { text: `${choose} ? ${yes} : ${no}`, level: level.choice }
        }
        return same(helper.select(type, test))
      }
      case 'dot':
        return same(isFloat(elementOf(type)!) ? 'dot' : helper.dot(type))
      case 'smoothstep':
        return same(helper.smoothstep(type))
      case 'countOneBits':
        return same(helper.countOneBits(type))
      case 'reverseBits':
        return same(helper.reverseBits(type))
      case 'firstLeadingBit':
        return same(helper.leadingBit(type))
      case 'firstTrailingBit':
        return same(helper.trailingBit(type))
      case 'countLeadingZeros':
        return same(helper.leadingZeros(type))
      case 'countTrailingZeros':
        return same(helper.trailingZeros(type))
      case 'extractBits':
        return same(helper.extractBits(type))
      case 'insertBits':
        return same(helper.insertBits(type))
      case 'ldexp':
        return same(helper.ldexp(type))
      case 'modf':
        return same(helper.modf(type, result))
      case 'frexp':
        return same(helper.frexp(type, result))
      case 'quantizeToF16':
        return same(helper.quantize(type))
      default:
        return unsupported(name, call.at)
    }
  }

  // ------------------------------------------------------------ statements

  /** Declares a variable that keeps the present value of an index. */
  function keep(index: S.Expression, type: Type): string {
    const code = same(type, u32) ? indexText(index) : integer(index)
    if (checked.evaluate(index) !== undefined) return code
    const name = state.names.make('at')
    line(`${typeName(type)} ${name} = ${code};`)
    return name
  }
  /** Prints what a pointer points at. Later changes of an index must not move it. */
  function pointee(expression: S.Expression): string {
    if (expression.kind === 'unary') return pointee(expression.operand)
    if (expression.kind === 'index')
      return `${pointee(expression.object)}[${keep(expression.index, i32)}]`
    if (expression.kind === 'member') return `${pointee(expression.object)}.${memberOf(expression)}`
    return text(expression)
  }
  function declarePointer(entry: Local, init: S.Expression) {
    const target = init.kind === 'unary' ? init.operand : init
    if (placeOf(target)) {
      const fixed = (expression: S.Expression): Place => {
        if (expression.kind === 'unary') return fixed(expression.operand)
        const known = placeOf(expression)!
        if (known.kind === 'element' && expression.kind === 'index')
          return { ...known, index: keep(expression.index, u32) }
        if (known.kind === 'field' && expression.kind === 'member') {
          const element = fixed(expression.object)
          return { ...known, index: (element as typeof known).index }
        }
        return known
      }
      state.places.set(entry, fixed(target))
    } else state.locals.set(entry, pointee(target))
  }

  /** \`head\` is true in the head of a loop, which has no room for more lines. */
  function printAssign({ target, op, value }: S.Assign, head: boolean): string {
    if (!target) return text(value)
    if (!op) return `${text(target)} = ${text(value, checked.types.get(target))}`
    const direct =
      op === '+' ||
      op === '-' ||
      op === '*' ||
      (op === '/' && isFloat(elementOf(valueType(target))!)) ||
      ((op === '&' || op === '|' || op === '^') && elementOf(valueType(target)) !== 'bool')
    if (direct) return `${text(target)} ${op}= ${text(value)}`
    if (!isPure(target)) {
      if (head) unsupported(`${op}= in the head of a loop on a place that a function with effects finds`)
      // The place is named twice below, but the function that finds it must run once.
      stored.set(target, pointee(target))
    }
    return `${text(target)} = ${printBinary(op, target, value).text}`
  }

  /** Assignments, steps and calls, which a \`for\` holds without a semicolon. */
  function printSimple(item: S.Statement, head = false): string {
    if (item.kind === 'assign') return printAssign(item, head)
    if (item.kind === 'step') return `${text(item.target)}${item.by === 1 ? '++' : '--'}`
    if (item.kind === 'call') return text(item.call)
    return unsupported(`${item.kind} in the head of a loop`, item.at)
  }

  function block({ body }: S.Block) {
    inside(() => body.forEach(statement))
  }
  function statement(item: S.Statement): void {
    const outer = place
    place = item.at
    printStatement(item)
    place = outer
  }
  function printStatement(item: S.Statement) {
    switch (item.kind) {
      case 'block':
        line('{')
        block(item)
        return line('}')
      case 'local': {
        const entry = checked.locals.get(item)!
        // A constant without a type is written out where it is used.
        if (item.form === 'const' && isAbstract(entry.type)) return
        if (entry.type.kind === 'pointer') return declarePointer(entry, item.init!)
        const value = item.init ? text(item.init, entry.type) : zeroText(entry.type)
        const name = state.names.make(item.name)
        state.locals.set(entry, name)
        const fixed =
          item.form !== 'var' &&
          item.init &&
          checked.evaluate(item.init) !== undefined &&
          !matrixInStruct(entry.type)
        return line(`${fixed ? 'const ' : ''}${typeName(entry.type)} ${name} = ${value};`)
      }
      case 'assign':
      case 'step':
      case 'call':
        return line(`${printSimple(item)};`)
      case 'if':
        return printIf(item)
      case 'switch':
        line(`switch (${text(item.value)}) {`)
        inside(() => {
          for (const { selectors, body, at } of item.cases) {
            place = at
            for (const selector of selectors)
              line(selector === 'default' ? 'default:' : `case ${text(selector)}:`)
            line('{')
            block(body)
            inside(() => line('break;'))
            line('}')
          }
        })
        return line('}')
      case 'while':
        line(`while (${text(item.test)}) {`)
        loop(null, item.body)
        return line('}')
      case 'for': {
        // The first part may need more lines than a head has room for.
        line('{')
        inside(() => {
          if (item.init) statement(item.init)
          const test = item.test ? text(item.test) : ''
          const update = item.update ? printSimple(item.update, true) : ''
          line(`for (; ${test}; ${update}) {`)
          loop(null, item.body)
          line('}')
        })
        return line('}')
      }
      case 'loop': {
        const { continuing, until } = item
        const running = until ? state.names.make('running') : null
        if (running) line(`bool ${running} = true;`)
        const next =
          continuing || until
            ? () => {
                continuing?.body.forEach(statement)
                if (until) line(`${running} = !(${text(until)});`)
              }
            : null
        line(`for (; ${running ?? ''};) {`)
        loop(next, item.body)
        if (next) inside(next)
        return line('}')
      }
      case 'return':
        return line(item.value ? `return ${text(item.value, state.checked.result)};` : 'return;')
      case 'break':
        return line('break;')
      case 'continue': {
        const next = state.loops.at(-1)?.next
        if (!next) return line('continue;')
        line('{')
        inside(() => {
          next()
          line('continue;')
        })
        return line('}')
      }
      case 'discard':
        return line('discard;')
      case 'assert':
        return
    }
  }
  function loop(next: (() => void) | null, body: S.Block) {
    state.loops.push({ next })
    block(body)
    state.loops.pop()
  }
  function printIf(item: S.If) {
    line(`if (${text(item.test)}) {`)
    block(item.then)
    let rest = item.else
    while (rest?.kind === 'if') {
      line(`} else if (${text(rest.test)}) {`)
      block(rest.then)
      rest = rest.else
    }
    if (rest) {
      line('} else {')
      block(rest)
    }
    line('}')
  }

  // ------------------------------------------------------------ entry point

  function printEntry(): string[] {
    const io = ioOf(linked, stage)
    const { params, result } = checked.functions.get(stage)!
    const body: string[] = []
    const input = (field: IoField): string => {
      if (field.location !== undefined) {
        const name =
          stage === 'vertex' ? `${prefix}in_${field.location}` : `${prefix}v_${field.location}`
        const head =
          stage === 'vertex' ? `layout(location = ${field.location}) in ` : `${interpolation(field)}in `
        interfaces.set(name, `${head}${typeName(field.type)} ${name};`)
        return name
      }
      const value = inputs[stage as 'vertex'][field.builtin!]
      return (
        value ??
        failAt('glslUnsupported', field.origin, field.at, `GLSL ES 3.00 has no builtin ${field.builtin}`)
      )
    }
    const args = params.map((param, i) => {
      const fields = io.inputs.filter((field) => field.param === i)
      if (param.type.kind !== 'struct') return input(fields[0])
      return `${typeName(param.type)}(${fields.map(input).join(', ')})`
    })
    const call = `${instance(stage, new Map())}(${args.join(', ')})`
    body.push(result.kind === 'void' ? `${call};` : `${typeName(result)} result = ${call};`)
    for (const field of io.outputs) {
      const value = field.field === undefined ? 'result' : `result.${memberName(field.field)}`
      if (field.location !== undefined) {
        const varying = stage === 'vertex'
        const name = varying ? `${prefix}v_${field.location}` : `${prefix}out_${field.location}`
        const head = varying
          ? `${interpolation(field)}out `
          : `layout(location = ${field.location}) out highp `
        interfaces.set(name, `${head}${typeName(field.type)} ${name};`)
        body.push(`${name} = ${value};`)
      } else if (stage === 'vertex' && field.builtin === 'position') {
        if (field.invariant) interfaces.set('invariant', 'invariant gl_Position;')
        body.push(
          `vec4 position = ${value};`,
          '#if DEPTH_ZERO_TO_ONE',
          'gl_Position = vec4(position.x, -position.y, position.z, position.w);',
          '#else',
          'gl_Position = vec4(position.x, -position.y, 2.0 * position.z - position.w, position.w);',
          '#endif',
        )
      } else if (stage === 'fragment' && field.builtin === 'frag_depth')
        body.push(`gl_FragDepth = ${value};`)
      else
        failAt('glslUnsupported', field.origin, field.at, `GLSL ES 3.00 has no builtin ${field.builtin}`)
    }
    // Without a size the points of WebGPU, which are one pixel, are undefined in GL.
    if (stage === 'vertex' && linked.pass.type === 'raster' && linked.pass.topology === 'points')
      body.push('gl_PointSize = 1.0;')
    return body
  }
  function interpolation({ interpolate, type, at, origin: from }: IoField): string {
    if (/^flat/.test(interpolate)) return 'flat '
    const of = elementOf(type)
    if (of !== 'f32') return failAt('type', from, at, `${show(type)} needs @interpolate(flat)`)
    if (interpolate === 'perspective,centroid') return 'centroid '
    if (interpolate === '' || interpolate === 'perspective' || interpolate === 'perspective,center')
      return ''
    return failAt('glslUnsupported', from, at, `GLSL ES 3.00 has no @interpolate(${interpolate})`)
  }

  const main = printEntry()
  const out = writer()
  out.add('#version 300 es')
  if (stage === 'vertex') out.add(glsl.depthRemap)
  out.add('precision highp float;\nprecision highp int;')
  for (const code of [...declarations, ...interfaces.values(), ...helperCode.values()]) out.add(code)
  const { code, lines } = functionCode.finish()
  const start = code.slice(0, -1).split('\n')
  if (lines.length) start.forEach((item, i) => out.add(item, lines[i]))
  out.add(
    `void main() {\n${main.map((item) => (item.startsWith('#') ? item : `  ${item}`)).join('\n')}\n}`,
  )
  return out.finish()
}

const blockKind: Readonly<Record<string, Binding['kind']>> = {
  view: 'view',
  u: 'uniforms',
  draw: 'draw',
}
const comparisons: Readonly<Record<string, string>> = {
  less: '<',
  'less-equal': '<=',
  greater: '>',
  'greater-equal': '>=',
}
const inputs: Readonly<Record<'vertex' | 'fragment', Readonly<Record<string, string>>>> = {
  vertex: { vertex_index: 'uint(gl_VertexID)', instance_index: 'uint(gl_InstanceID)' },
  fragment: { position: 'gl_FragCoord', front_facing: 'gl_FrontFacing' },
}

/** Chrome on macOS draws nothing, or loses the GPU process, when a constant holds a struct with
 * a matrix and an element of it is picked at run time. Such constants become variables. */
function matrixInStruct(type: Type): boolean {
  if (type.kind === 'array') return matrixInStruct(type.of)
  const holds = (item: Type): boolean =>
    item.kind === 'matrix' || (item.kind === 'array' ? holds(item.of) : matrixInStruct(item))
  return type.kind === 'struct' && type.fields.some((field) => holds(field.type))
}

function samplerType({ shape, sample }: TextureBinding, compare: boolean): string {
  const base = {
    '2d': 'sampler2D',
    '2d-array': 'sampler2DArray',
    '3d': 'sampler3D',
    cube: 'samplerCube',
  }[shape]
  return `${sample === 'uint' ? 'u' : ''}${base}${compare ? 'Shadow' : ''}`
}

/** The type of a value in memory, and the short name of a type. */
function memoryType(type: ValueType): Type {
  const array = /^array<(\w+),(\d+)>$/.exec(type)
  if (array) return { kind: 'array', of: memoryType(array[1] as ValueType), count: Number(array[2]) }
  const { rows, columns, scalar: of } = shapeOf(type)
  if (columns > 1) return { kind: 'matrix', columns, rows, of }
  return rows > 1 ? { kind: 'vector', size: rows, of } : scalar(of)
}
function valueTypeName(type: Type): ValueType {
  if (type.kind === 'array') return `array<${valueTypeName(type.of)},${type.count}>` as ValueType
  if (type.kind === 'matrix') return `mat${type.columns}x${type.rows}f` as ValueType
  if (type.kind === 'vector') return `vec${type.size}${type.of[0]}` as ValueType
  return show(type) as ValueType
}
