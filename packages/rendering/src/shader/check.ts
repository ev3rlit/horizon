import { common, isBuiltin, isRuntimeOnly, resolveBuiltin } from './builtins'
import * as constant from './constant'
import type { Constant } from './constant'
import { failAt, type Origin, type Place } from './fault'
import {
  bool,
  concrete,
  convertible,
  elementOf,
  i32,
  isAbstract,
  isFloat,
  isInteger,
  isNumeric,
  nothing,
  numericType,
  same,
  scalar,
  show,
  textureName,
  unify,
  vector,
  withElement,
  type ScalarName,
  type StructType,
  type Type,
} from './semantics'
import type * as S from './syntax'

/** A declaration at module scope and the unit it comes from. */
export type Global = Readonly<{
  name: string
  /** Id of the module, slot or pass, or null when the linker wrote it. */
  unit: string | null
  origin: Origin
  /** The text `declaration.at` counts in. */
  code: string
  declaration: S.Declaration
  /** Set for `valid_<as>` and `mix_<as>`, which stand for a field of the uniforms. They
   * are never printed: `text` takes the place of the name. */
  uniform?: Readonly<{ field: string; text: string }>
}>
export type Local = Readonly<{
  kind: 'local'
  form: S.Local['form'] | 'param'
  name: string
  type: Type
  init?: S.Expression
}>
export type Symbol = Local | Readonly<{ kind: 'global'; global: Global; type: Type }>

export type CheckedFunction = Readonly<{
  global: Global
  declaration: S.Function
  params: readonly Local[]
  result: Type
  /** Calls of other functions of the program. */
  calls: readonly Readonly<{ call: S.Call; callee: string }>[]
  builtins: readonly Readonly<{ call: S.Call; name: string }>[]
  discard?: Place
  /** Changes something besides its own variables. */
  writes: boolean
}>

/** Everything known about the declarations that a program can reach. */
export type Checked = Readonly<{
  types: ReadonlyMap<S.Expression, Type>
  /** The type an abstract number turns into where it is used. */
  expected: ReadonlyMap<S.Expression, Type>
  symbols: ReadonlyMap<S.Name, Symbol>
  locals: ReadonlyMap<S.Local, Local>
  /** Calls that build a value, with its type. */
  constructions: ReadonlyMap<S.Call, Type>
  functions: ReadonlyMap<string, CheckedFunction>
  structs: ReadonlyMap<string, StructType>
  /** Reachable declarations. Each one follows everything it needs. */
  order: readonly Global[]
  /** Names that each reachable declaration refers to. */
  uses: ReadonlyMap<string, ReadonlySet<string>>
  /** Fields read from the variable `u`, by the declaration that reads them. */
  uniforms: ReadonlyMap<string, ReadonlySet<string>>
  typeOf(name: string): Type
  evaluate(expression: S.Expression): Constant | undefined
}>

export type Scope = Readonly<{
  find(name: string): Global | undefined
  /** Stops with an error when `unit` does not declare that it uses `global`. */
  permit(unit: string, global: Global, at: Place): void
  permitUniform(unit: string, field: string, origin: Origin, at: Place): void
}>

type Context = {
  readonly global: Global
  readonly uses: Set<string>
  readonly uniforms: Set<string>
  scopes: Map<string, Local>[]
  result: Type
  loops: number
  breakable: number
  calls: { call: S.Call; callee: string }[]
  builtins: { call: S.Call; name: string }[]
  discard?: Place
  writes: boolean
}

const swizzle = /^(?:[xyzw]{1,4}|[rgba]{1,4})$/
export const swizzleIndex = (letter: string) => 'xyzwrgba'.indexOf(letter) % 4

/** Infers the types of everything that `entries` can reach, and stops at the first mistake.
 * Declarations nobody calls are not looked at, so they cost nothing and bind nothing. */
export function check(entries: readonly string[], scope: Scope): Checked {
  const types = new Map<S.Expression, Type>()
  const expected = new Map<S.Expression, Type>()
  const constants = new Set<S.Expression>()
  const values = new Map<S.Expression, Constant | undefined>()
  const symbols = new Map<S.Name, Symbol>()
  const locals = new Map<S.Local, Local>()
  const constructions = new Map<S.Call, Type>()
  const functions = new Map<string, CheckedFunction>()
  const structs = new Map<string, StructType>()
  const globalTypes = new Map<string, Type>()
  const order: Global[] = []
  const uses = new Map<string, ReadonlySet<string>>()
  const uniforms = new Map<string, ReadonlySet<string>>()
  const active: string[] = []
  const done = new Set<string>()
  let context: Context

  const stop = (at: Place, message: string, reason = 'type', extra = {}): never =>
    failAt(reason, context.global.origin, at, message, extra)

  // ------------------------------------------------------------ declarations

  function visit(global: Global, at?: Place) {
    if (done.has(global.name)) return
    if (active.includes(global.name)) {
      const cycle = [...active.slice(active.indexOf(global.name)), global.name]
      const message = `WGSL has no recursion: ${cycle.join(' -> ')}`
      if (at) stop(at, message, 'recursion', { cycle })
      failAt('recursion', global.origin, global.declaration.at, message, { cycle })
    }
    active.push(global.name)
    const outer = context
    context = {
      global,
      uses: new Set(),
      uniforms: new Set(),
      scopes: [],
      result: nothing,
      loops: 0,
      breakable: 0,
      calls: [],
      builtins: [],
      writes: false,
    }
    const { declaration } = global
    let calls: { call: S.Call; callee: string }[] = []
    switch (declaration.kind) {
      case 'struct':
        structType(declaration)
        break
      case 'alias':
        globalTypes.set(global.name, typeOfName(declaration.type))
        break
      case 'const':
      case 'var':
        globalTypes.set(global.name, variable(declaration))
        break
      case 'function':
        calls = checkFunction(declaration)
    }
    for (const { call, callee } of calls) visit(scope.find(callee)!, call.at)
    uses.set(global.name, context.uses)
    uniforms.set(global.name, context.uniforms)
    context = outer
    active.pop()
    done.add(global.name)
    order.push(global)
  }

  /** Finds a name at module scope and remembers that the current declaration needs it. */
  function reach(name: string, at: Place): Global | undefined {
    const global = scope.find(name)
    if (!global) return undefined
    if (context.global.unit !== null) scope.permit(context.global.unit, global, at)
    if (global.uniform) {
      context.uniforms.add(global.uniform.field)
      context.uses.add('u')
      visit(scope.find('u')!)
    }
    context.uses.add(name)
    // Functions follow after the body, because only a call can be recursive.
    if (global.declaration.kind !== 'function') visit(global, at)
    return global
  }

  /** Devices report a constant that overflows in their own words, some of them only when the
   * pipeline is made, so its value is computed here. */
  function fixed(init: S.Expression, name: string) {
    if (!constants.has(init)) stop(init.at, `${name} needs a constant expression`)
    if (evaluate(init) === undefined)
      stop(init.at, `${name} has no value: it does not fit in ${show(types.get(init)!)}`, 'constant')
  }

  function variable(declaration: S.Constant | S.Variable): Type {
    const type = declaration.type && typeOfName(declaration.type)
    if (declaration.init) {
      const given = infer(declaration.init)
      fixed(declaration.init, declaration.name)
      if (type) convertTo(declaration.init, type)
      else if (declaration.kind === 'var') want(declaration.init, concrete(given))
      return type ?? (declaration.kind === 'var' ? concrete(given) : given)
    }
    return type ?? stop(declaration.at, `${declaration.name} needs a type or a value`)
  }

  /** Numbers in attributes may be constants of the program. */
  function readAttributes(attributes: readonly S.Attribute[]) {
    for (const { name, args, at } of attributes) {
      if (!['location', 'workgroup_size', 'align', 'size'].includes(name)) continue
      if (!args.length) stop(at, `@${name} needs a number`)
      for (const arg of args) {
        infer(arg)
        if (typeof evaluate(arg) !== 'number') stop(arg.at, `@${name} needs a constant number`)
      }
    }
  }

  function structType(declaration: S.Struct): StructType {
    const names = new Set<string>()
    const fields = declaration.fields.map((field) => {
      if (names.has(field.name)) stop(field.at, `The field ${field.name} is declared twice`)
      names.add(field.name)
      readAttributes(field.attributes)
      return { name: field.name, type: typeOfName(field.type) }
    })
    const type: StructType = { kind: 'struct', name: declaration.name, fields }
    structs.set(declaration.name, type)
    return type
  }

  // ------------------------------------------------------------ types

  function typeOfName(name: S.Name): Type {
    const type = readType(name)
    return type ?? stop(name.at, `Unknown type ${name.name}`, 'unknownName', { name: name.name })
  }
  function readType(name: S.Name): Type | undefined {
    const template = name.template ?? []
    const argument = (i: number): S.Name => {
      const item = template[i]
      return item?.kind === 'name' ? item : stop(name.at, `${name.name} needs a type between < and >`)
    }
    const only = (count: number) => {
      if (template.length !== count) stop(name.at, `${name.name} takes ${count} template arguments`)
    }
    const global = scope.find(name.name)
    if (global) {
      const { kind } = global.declaration
      if (kind !== 'struct' && kind !== 'alias') return undefined
      reach(name.name, name.at)
      only(0)
      return structs.get(name.name) ?? globalTypes.get(name.name)
    }
    const element = (i: number): ScalarName => {
      const type = typeOfName(argument(i))
      return type.kind === 'scalar' ? type.of : stop(name.at, `${show(type)} is not a scalar`)
    }
    const numeric = numericType(name.name)
    if (numeric) {
      if (numeric.of) only(0)
      else only(1)
      return { ...numeric, of: numeric.of ?? element(0) } as Type
    }
    switch (name.name) {
      case 'array': {
        if (template.length !== 1 && template.length !== 2) only(2)
        const of = typeOfName(argument(0))
        if (template.length === 1) return { kind: 'array', of, count: null }
        infer(template[1])
        const count = evaluate(template[1])
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 1)
          return stop(template[1].at, 'The length of an array must be a constant above 0')
        return { kind: 'array', of, count }
      }
      case 'atomic': {
        only(1)
        const of = element(0)
        return of === 'i32' || of === 'u32'
          ? { kind: 'atomic', of }
          : stop(name.at, 'Atomics are i32 or u32')
      }
      case 'ptr': {
        if (template.length !== 2 && template.length !== 3) only(2)
        const access = template.length === 3 ? argument(2).name : undefined
        return pointer(argument(0).name, typeOfName(argument(1)), access)
      }
      case 'sampler':
      case 'sampler_comparison':
        only(0)
        return { kind: 'sampler', compare: name.name !== 'sampler' }
    }
    const texture = textureName(name.name)
    if (!texture) return undefined
    if (texture.group === 'depth') {
      only(0)
      return { kind: 'texture', shape: texture.shape, of: 'depth' }
    }
    if (texture.group === 'sampled') {
      only(1)
      return { kind: 'texture', shape: texture.shape, of: element(0) as 'f32' }
    }
    only(2)
    const format = argument(0).name
    const of = format.endsWith('uint') ? 'u32' : format.endsWith('sint') ? 'i32' : 'f32'
    return { kind: 'storageTexture', shape: texture.shape, format, of, access: argument(1).name }
  }
  /** Leaves the default access out, so that equal pointer types look equal. */
  const pointer = (space: string, to: Type, access?: string): Type => ({
    kind: 'pointer',
    space,
    to,
    ...(space === 'storage' && access && access !== 'read' && { access }),
  })

  // ------------------------------------------------------------ expressions

  /** Notes what an abstract expression has to become. */
  function want(expression: S.Expression, type: Type) {
    if (isAbstract(types.get(expression)!)) expected.set(expression, type)
  }
  function convertTo(expression: S.Expression, type: Type, what = 'This') {
    const given = types.get(expression)!
    if (!convertible(given, type))
      stop(expression.at, `${what} is ${show(given)}, not ${show(type)}`, 'type', {
        given: show(given),
        expected: show(type),
      })
    want(expression, type)
    if (constants.has(expression) && isAbstract(given) && !isAbstract(type)) {
      const value = evaluate(expression)
      if (value !== undefined && constant.adapt(value, type) === undefined)
        stop(expression.at, `${JSON.stringify(value)} does not fit in ${show(type)}`)
    }
  }

  function infer(expression: S.Expression): Type {
    const known = types.get(expression)
    if (known) return known
    let type = inferNew(expression)
    if (isAbstract(type) && !constants.has(expression)) type = concrete(type)
    types.set(expression, type)
    return type
  }
  const constantIf = (expression: S.Expression, ...parts: S.Expression[]) => {
    if (parts.every((part) => constants.has(part))) constants.add(expression)
  }
  const local = (name: string): Local | undefined => {
    for (let i = context.scopes.length - 1; i >= 0; i--) {
      const found = context.scopes[i].get(name)
      if (found) return found
    }
    return undefined
  }

  function inferNew(expression: S.Expression): Type {
    switch (expression.kind) {
      case 'literal':
        constants.add(expression)
        return scalar(expression.type)
      case 'name':
        return inferName(expression)
      case 'call':
        return inferCall(expression)
      case 'unary':
        return inferUnary(expression)
      case 'binary':
        return inferBinary(expression)
      case 'index':
        return inferIndex(expression)
      case 'member':
        return inferMember(expression)
    }
  }

  function inferName(name: S.Name): Type {
    const symbol = resolve(name)
    if (!symbol) {
      const what =
        isBuiltin(name.name) || numericType(name.name) ? 'cannot be used as a value' : 'is not declared'
      return stop(name.at, `${name.name} ${what}`, 'unknownName', { name: name.name })
    }
    if (symbol.kind === 'global' && isUniforms(symbol)) context.uniforms.add('*')
    const fixed =
      symbol.kind === 'local' ? symbol.form === 'const' : symbol.global.declaration.kind === 'const'
    if (fixed) constants.add(name)
    return symbol.type
  }
  const isUniforms = (symbol: Symbol) =>
    symbol.kind === 'global' && symbol.global.unit === null && symbol.global.name === 'u'

  function resolve(name: S.Name): Symbol | undefined {
    const known = symbols.get(name)
    if (known) return known
    let symbol: Symbol | undefined = local(name.name)
    if (!symbol) {
      const global = reach(name.name, name.at)
      if (!global) return undefined
      const { kind } = global.declaration
      if (kind !== 'const' && kind !== 'var')
        return stop(name.at, `${name.name} is a ${kind} and cannot be used as a value`)
      symbol = { kind: 'global', global, type: globalTypes.get(name.name)! }
    }
    symbols.set(name, symbol)
    return symbol
  }

  function inferUnary(expression: S.Unary): Type {
    const { op, operand } = expression
    const type = infer(operand)
    const of = elementOf(type)
    if (op === '&') {
      const root = rootOf(operand)
      if (!root || root.space === 'handle') return stop(expression.at, 'Only a variable has an address')
      if (operand.kind === 'member' && operand.name.length > 0 && parentIsVector(operand))
        return stop(expression.at, 'A component of a vector has no address')
      return pointer(root.space, type, root.access)
    }
    if (op === '*')
      return type.kind === 'pointer' ? type.to : stop(expression.at, `${show(type)} is not a pointer`)
    constantIf(expression, operand)
    const fits =
      op === '!'
        ? of === 'bool' && type.kind !== 'matrix'
        : op === '~'
          ? of !== undefined && isInteger(of) && type.kind !== 'matrix'
          : of !== undefined && isNumeric(of) && of !== 'u32'
    return fits ? type : stop(expression.at, `The operator ${op} does not work on ${show(type)}`)
  }
  const parentIsVector = (member: S.Member) => valueOf(types.get(member.object)!).kind === 'vector'
  /** A pointer reads as what it points at, as WGSL allows for members and elements. */
  const valueOf = (type: Type): Type => (type.kind === 'pointer' ? type.to : type)

  function inferBinary(expression: S.Binary): Type {
    const { op, left, right } = expression
    const a = infer(left)
    const b = infer(right)
    constantIf(expression, left, right)
    const wrong = () =>
      stop(expression.at, `The operator ${op} does not work on ${show(a)} and ${show(b)}`, 'type', {
        left: show(a),
        right: show(b),
      })
    const [p, q] = [elementOf(a), elementOf(b)]
    if (!p || !q) return wrong()
    if (op === '&&' || op === '||') return same(a, bool) && same(b, bool) ? bool : wrong()
    if (op === '<<' || op === '>>') {
      if (!isInteger(p) || !isInteger(q) || a.kind === 'matrix' || q === 'i32') return wrong()
      if (!same(withElement(a, 'u32'), withElement(b, 'u32'))) return wrong()
      want(right, withElement(b, 'u32'))
      if (some(right, (bits) => bits >= 32))
        stop(right.at, 'A shift must be smaller than the 32 bits of the number', 'constant')
      const result = constants.has(expression) ? a : concrete(a)
      want(left, result)
      return result
    }
    const of = unify(p, q)
    if (!of) return wrong()
    want(left, withElement(a, of))
    want(right, withElement(b, of))
    if (a.kind === 'matrix' || b.kind === 'matrix') {
      const product = matrixProduct(op, a, b, of)
      return product ?? wrong()
    }
    const wide = a.kind === 'vector' ? a : b
    const equalShape = a.kind === b.kind && (a.kind !== 'vector' || a.size === (b as typeof a).size)
    if (['==', '!=', '<', '<=', '>', '>='].includes(op)) {
      if (!equalShape || (of === 'bool' && op !== '==' && op !== '!=')) return wrong()
      return withElement(a, 'bool')
    }
    if (op === '&' || op === '|' || op === '^')
      return equalShape && (isInteger(of) || (of === 'bool' && op !== '^'))
        ? withElement(a, of)
        : wrong()
    if (!isNumeric(of) || (!equalShape && a.kind === b.kind)) return wrong()
    if ((op === '/' || op === '%') && isInteger(of) && some(right, (divisor) => divisor === 0))
      stop(right.at, 'An integer cannot be divided by zero', 'constant')
    return withElement(wide, of)
  }
  /** WebGPU rejects some constant operands that GLSL accepts, so both reject them here. */
  const some = (expression: S.Expression, test: (value: number) => boolean): boolean => {
    const value = constants.has(expression) ? evaluate(expression) : undefined
    return value !== undefined && ([value].flat(2) as number[]).some(test)
  }
  function matrixProduct(op: string, a: Type, b: Type, of: ScalarName): Type | undefined {
    if (of !== 'f32' && of !== 'f16' && of !== 'abstractFloat') return undefined
    if (op === '+' || op === '-')
      return same(withElement(a, of), withElement(b, of)) ? withElement(a, of) : undefined
    if (op !== '*') return undefined
    if (a.kind === 'scalar') return withElement(b, of)
    if (b.kind === 'scalar') return withElement(a, of)
    if (a.kind === 'matrix' && b.kind === 'vector')
      return a.columns === b.size ? vector(a.rows, of) : undefined
    if (a.kind === 'vector' && b.kind === 'matrix')
      return b.rows === a.size ? vector(b.columns, of) : undefined
    if (a.kind === 'matrix' && b.kind === 'matrix' && a.columns === b.rows)
      return { kind: 'matrix', columns: b.columns, rows: a.rows, of }
    return undefined
  }

  function inferIndex(expression: S.Index): Type {
    const { object, index } = expression
    const type = valueOf(infer(object))
    const at = infer(index)
    if (at.kind !== 'scalar' || !isInteger(at.of))
      return stop(index.at, `An index must be i32 or u32, not ${show(at)}`)
    convertTo(index, at.of === 'abstractInt' ? i32 : at)
    constantIf(expression, object, index)
    const count =
      type.kind === 'array'
        ? type.count
        : type.kind === 'vector'
          ? type.size
          : type.kind === 'matrix'
            ? type.columns
            : stop(expression.at, `${show(type)} has no elements`)
    const place = constants.has(index) ? evaluate(index) : undefined
    if (typeof place === 'number' && (place < 0 || (count !== null && place >= count)))
      stop(index.at, `The index ${place} is outside ${show(type)}`)
    if (!constants.has(expression)) want(object, concrete(type))
    if (type.kind === 'array') return type.of
    const of = elementOf(type)!
    return type.kind === 'matrix' ? vector(type.rows, of) : scalar(of)
  }

  function inferMember(expression: S.Member): Type {
    const { object, name } = expression
    if (object.kind === 'name' && !local(object.name)) {
      const symbol = scope.find(object.name)?.declaration.kind === 'var' ? resolve(object) : undefined
      if (symbol && isUniforms(symbol)) {
        types.set(object, symbol.type)
        if (context.global.unit !== null)
          scope.permitUniform(context.global.unit, name, context.global.origin, expression.at)
        context.uniforms.add(name)
      }
    }
    const type = valueOf(infer(object))
    constantIf(expression, object)
    if (type.kind === 'struct') {
      const field = type.fields.find((item) => item.name === name)
      return (
        field?.type ??
        stop(expression.at, `${type.name} has no field ${name}`, 'unknownName', {
          name,
          fields: type.fields.map((item) => item.name),
        })
      )
    }
    if (type.kind !== 'vector') return stop(expression.at, `${show(type)} has no member ${name}`)
    if (!swizzle.test(name) || [...name].some((letter) => swizzleIndex(letter) >= type.size))
      return stop(expression.at, `${show(type)} has no component ${name}`)
    return name.length === 1 ? scalar(type.of) : vector(name.length, type.of)
  }

  // ------------------------------------------------------------ calls

  function inferCall(expression: S.Call): Type {
    const { callee, args } = expression
    const { name } = callee
    if (local(name)) return stop(callee.at, `${name} is not a function`)
    const given = args.map(infer)
    const global = scope.find(name)
    if (global?.declaration.kind === 'function') return inferFunctionCall(expression, global, given)
    if (global && global.declaration.kind !== 'struct' && global.declaration.kind !== 'alias')
      return stop(callee.at, `${name} is not a function`)
    if (global || numericType(name) || name === 'array') return construct(expression, given)
    if (name === 'bitcast') {
      const to = callee.template?.[0]
      if (to?.kind !== 'name' || callee.template?.length !== 1 || args.length !== 1)
        return stop(expression.at, 'bitcast<T>(value) takes one type and one value')
      const type = typeOfName(to)
      want(args[0], concrete(given[0]))
      const [a, b] = [elementOf(concrete(given[0])), elementOf(type)]
      const fits =
        a &&
        b &&
        a !== 'bool' &&
        b !== 'bool' &&
        a !== 'f16' &&
        b !== 'f16' &&
        same(withElement(concrete(given[0]), b), type) &&
        type.kind !== 'matrix'
      if (!fits) stop(expression.at, `${show(given[0])} cannot be read as ${show(type)}`)
      constantIf(expression, args[0])
      return type
    }
    if (!isBuiltin(name)) return stop(callee.at, `${name} is not declared`, 'unknownName', { name })
    const overload = resolveBuiltin(name, given)
    if (!overload)
      return stop(expression.at, `${name} does not take (${given.map(show).join(', ')})`, 'type', {
        given: given.map(show),
      })
    context.builtins.push({ call: expression, name })
    if (name.startsWith('atomic') || name === 'textureStore') context.writes = true
    if (!isRuntimeOnly(name)) constantIf(expression, ...args)
    // At run time abstract numbers settle on a concrete type first.
    const settle = constants.has(expression) ? (type: Type) => type : concrete
    args.forEach((arg, i) => want(arg, settle(overload.params[i])))
    return overload.result
  }

  function inferFunctionCall(expression: S.Call, global: Global, given: readonly Type[]): Type {
    const { callee, args } = expression
    const declaration = global.declaration as S.Function
    if (context.global.unit !== null) scope.permit(context.global.unit, global, callee.at)
    context.uses.add(global.name)
    context.calls.push({ call: expression, callee: global.name })
    if (declaration.params.length !== args.length)
      stop(
        expression.at,
        `${global.name} takes ${declaration.params.length} arguments, not ${args.length}`,
      )
    const signature = signatureOf(global)
    args.forEach((arg, i) => {
      convertTo(arg, signature.params[i], `The argument ${declaration.params[i].name} of ${global.name}`)
      const type = given[i]
      if (type.kind === 'pointer' && type.space !== 'function') context.writes = true
    })
    return signature.result
  }

  const signatures = new Map<string, { params: Type[]; result: Type }>()
  function signatureOf(global: Global) {
    const known = signatures.get(global.name)
    if (known) return known
    const declaration = global.declaration as S.Function
    const outer = context
    // The names in a signature belong to the unit that declares it.
    context = { ...outer, global, uses: new Set(), scopes: [] }
    const signature = {
      params: declaration.params.map((param) => typeOfName(param.type)),
      result: declaration.result ? typeOfName(declaration.result) : nothing,
    }
    context = outer
    signatures.set(global.name, signature)
    return signature
  }

  function construct(expression: S.Call, given: readonly Type[]): Type {
    const { callee, args } = expression
    constantIf(expression, ...args)
    const count = args.length
    const wrong = (type: string): never =>
      stop(expression.at, `${type} cannot be made from (${given.map(show).join(', ')})`, 'type', {
        given: given.map(show),
      })
    const finish = (type: Type) => {
      constructions.set(expression, type)
      return type
    }
    const numeric = scope.find(callee.name) ? undefined : numericType(callee.name)
    let type: Type
    if (numeric && !numeric.of && !callee.template) {
      // `vec3(1, 2, x)` takes the scalar all its arguments agree on.
      if (!count) return stop(expression.at, `${callee.name}() needs an element type`)
      let of: ScalarName | undefined = numeric.kind === 'matrix' ? 'abstractFloat' : 'abstractInt'
      let first = true
      for (const item of given) {
        const next = elementOf(item)
        of = next && (first && numeric.kind !== 'matrix' ? next : of && unify(of, next))
        first = false
      }
      type = of ? ({ ...numeric, of } as Type) : wrong(callee.name)
    } else if (callee.name === 'array' && !callee.template) {
      const of = count
        ? (common(given) ?? (given.every((item) => same(item, given[0])) ? given[0] : undefined))
        : undefined
      type = of ? { kind: 'array', of, count } : wrong('array')
      if (!constants.has(expression)) type = concrete(type)
    } else type = typeOfName(callee)
    if (!count) return type.kind === 'array' && type.count === null ? wrong(show(type)) : finish(type)

    const all = (item: Type, amount: number) => {
      if (count !== amount) wrong(show(type))
      args.forEach((arg) => convertTo(arg, item))
      return finish(type)
    }
    if (type.kind === 'array') return type.count === null ? wrong(show(type)) : all(type.of, type.count)
    if (type.kind === 'struct') {
      if (count !== type.fields.length)
        stop(expression.at, `${type.name} has ${type.fields.length} fields, not ${count}`)
      const { fields } = type
      args.forEach((arg, i) => convertTo(arg, fields[i].type, `The field ${fields[i].name}`))
      return finish(type)
    }
    const [first] = given
    const from = elementOf(first)
    if (!from) return wrong(show(type))
    /** An explicit conversion: a number without a type takes the one it is converted to. */
    const cast = (to: ScalarName) => {
      if (from === 'abstractInt') convertTo(args[0], withElement(first, to === 'bool' ? 'i32' : to))
      else want(args[0], withElement(first, isFloat(to) ? to : 'f32'))
      return finish(type)
    }
    if (type.kind === 'scalar')
      return count === 1 && first.kind === 'scalar' ? cast(type.of) : wrong(show(type))
    if (type.kind === 'vector') {
      if (count === 1 && first.kind === 'vector')
        return first.size === type.size ? cast(type.of) : wrong(show(type))
      const { of } = type
      const item = scalar(of)
      if (count === 1) return convertible(first, item) ? all(item, 1) : wrong(show(type))
      let size = 0
      given.forEach((part, i) => {
        if (part.kind !== 'scalar' && part.kind !== 'vector') wrong(show(type))
        size += part.kind === 'vector' ? part.size : 1
        if (!convertible(part, withElement(part, of))) wrong(show(type))
        convertTo(args[i], withElement(part, of))
      })
      return size === type.size ? finish(type) : wrong(show(type))
    }
    if (type.kind === 'matrix') {
      if (count === 1 && first.kind === 'matrix')
        return first.columns === type.columns && first.rows === type.rows
          ? cast(type.of)
          : wrong(show(type))
      return first.kind === 'vector'
        ? all(vector(type.rows, type.of), type.columns)
        : all(scalar(type.of), type.columns * type.rows)
    }
    return wrong(show(type))
  }

  // ------------------------------------------------------------ constants

  function evaluate(expression: S.Expression): Constant | undefined {
    if (!constants.has(expression)) return undefined
    if (values.has(expression)) return values.get(expression)
    const value = evaluateNew(expression)
    values.set(expression, value)
    return value
  }
  function evaluateNew(expression: S.Expression): Constant | undefined {
    const type = types.get(expression)!
    const of = elementOf(type)
    const converted = (part: S.Expression, to: Type) => {
      const value = evaluate(part)
      return value === undefined || same(types.get(part)!, to) ? value : constant.adapt(value, to)
    }
    switch (expression.kind) {
      case 'literal':
        return typeof expression.value === 'number' && of
          ? constant.fit(expression.value, of)
          : expression.value
      case 'name': {
        const symbol = symbols.get(expression)!
        const init =
          symbol.kind === 'local' ? symbol.init : (symbol.global.declaration as S.Constant).init
        return init && converted(init, symbol.type)
      }
      case 'unary': {
        const value = evaluate(expression.operand)
        if (value === undefined || !of) return undefined
        if (expression.op === '-') return constant.each((x) => (of === 'i32' ? -x | 0 : -x + 0), value)
        if (expression.op === '!') return constant.each((x) => !x, value)
        return constant.each((x) => (of === 'u32' ? ~x >>> 0 : -x - 1), value)
      }
      case 'binary': {
        const { op, left, right } = expression
        const [a, b] = [types.get(left)!, types.get(right)!]
        const shift = op === '<<' || op === '>>'
        const joined = shift ? elementOf(a)! : unify(elementOf(a)!, elementOf(b)!)!
        const [x, y] = [
          converted(left, withElement(a, joined)),
          converted(right, shift ? b : withElement(b, joined)),
        ]
        if (x === undefined || y === undefined) return undefined
        const matrices = a.kind === 'matrix' || b.kind === 'matrix'
        return op === '*' && matrices && a.kind !== 'scalar' && b.kind !== 'scalar'
          ? constant.multiply(x, y, joined)
          : constant.operate(op, x, y, joined)
      }
      case 'index': {
        const [object, index] = [evaluate(expression.object), evaluate(expression.index)]
        return typeof object === 'object' && typeof index === 'number' ? object[index] : undefined
      }
      case 'member': {
        const object = evaluate(expression.object)
        if (typeof object !== 'object') return undefined
        const from = types.get(expression.object)!
        if (from.kind === 'struct')
          return object[from.fields.findIndex(({ name }) => name === expression.name)]
        const picked = [...expression.name].map((letter) => object[swizzleIndex(letter)])
        return picked.length === 1 ? picked[0] : picked
      }
      case 'call':
        return evaluateCall(expression, type)
    }
  }
  function evaluateCall(expression: S.Call, type: Type): Constant | undefined {
    const { callee, args } = expression
    const parts: Constant[] = []
    for (const arg of args) {
      const value = evaluate(arg)
      if (value === undefined) return undefined
      parts.push(value)
    }
    if (!constructions.has(expression)) {
      if (callee.name === 'bitcast') {
        const from = concrete(types.get(args[0])!)
        const value = constant.adapt(parts[0], from)
        return value === undefined
          ? undefined
          : constant.reinterpret(value, elementOf(from)!, elementOf(type)!)
      }
      const { params } = resolveBuiltin(
        callee.name,
        args.map((arg) => types.get(arg)!),
      )!
      const settled = parts.map((part, i) => constant.adapt(part, params[i]))
      return settled.includes(undefined)
        ? undefined
        : constant.call(callee.name, settled as Constant[], type)
    }
    if (!parts.length) return constant.zero(type)
    if (type.kind === 'struct') return constant.adapt(parts, type)
    if (type.kind === 'array') {
      const items = parts.map((part) => constant.adapt(part, type.of))
      return items.includes(undefined) ? undefined : (items as Constant[])
    }
    const of = elementOf(type)
    if (!of) return undefined
    const flat = args.flatMap((arg, i) => {
      const value = constant.convert(parts[i], elementOf(types.get(arg)!)!, of)
      return value === undefined ? [undefined] : ([value].flat(2) as Constant[])
    })
    if (flat.includes(undefined)) return undefined
    const numbers = flat as Constant[]
    if (type.kind === 'scalar') return numbers[0]
    if (type.kind === 'vector') return numbers.length === 1 ? Array(type.size).fill(numbers[0]) : numbers
    if (type.kind !== 'matrix') return undefined
    const { columns, rows } = type
    return Array.from({ length: columns }, (_, i) => numbers.slice(i * rows, (i + 1) * rows))
  }

  // ------------------------------------------------------------ statements

  type Root = Readonly<{ space: string; access?: string; mutable: boolean; name: string }>
  /** The variable an expression reads from or writes to. */
  function rootOf(expression: S.Expression): Root | undefined {
    if (expression.kind === 'index' || expression.kind === 'member') return rootOf(expression.object)
    const pointed =
      expression.kind === 'unary' && expression.op === '*' ? expression.operand : expression
    const type = types.get(pointed)
    if (type?.kind === 'pointer') {
      const mutable = type.space !== 'uniform' && (type.space !== 'storage' || !!type.access)
      return {
        space: type.space,
        mutable,
        name: 'the pointer',
        ...(type.access && { access: type.access }),
      }
    }
    if (expression.kind !== 'name') return undefined
    const symbol = symbols.get(expression)
    if (symbol?.kind === 'local')
      return symbol.form === 'var' ? { space: 'function', mutable: true, name: symbol.name } : undefined
    if (symbol?.kind !== 'global' || symbol.global.declaration.kind !== 'var') return undefined
    const { space, access, name } = symbol.global.declaration
    const mutable =
      space === 'private' || space === 'workgroup' || (space === 'storage' && access === 'read_write')
    return { space, mutable, name, ...(space === 'storage' && access && { access }) }
  }

  const declare = (name: string, entry: Local, at: Place) => {
    const top = context.scopes.at(-1)!
    if (top.has(name)) stop(at, `${name} is declared twice`, 'nameConflict', { name })
    top.set(name, entry)
  }
  const scoped = (run: () => void) => {
    context.scopes.push(new Map())
    run()
    context.scopes.pop()
  }
  const test = (expression: S.Expression) => {
    const type = infer(expression)
    if (!same(type, bool)) stop(expression.at, `A condition must be bool, not ${show(type)}`)
  }

  function assignable(target: S.Expression): Type {
    const type = infer(target)
    const root = rootOf(target)
    if (!root?.mutable) {
      const name = target.kind === 'name' ? target.name : 'This'
      stop(target.at, `${name} cannot be changed. Declare it with \`var\``, 'immutable', { name })
    }
    if (target.kind === 'member' && target.name.length > 1 && parentIsVector(target))
      stop(target.at, 'WGSL cannot assign to several components at once. Build the whole vector')
    if (root!.space !== 'function') context.writes = true
    return type
  }

  function statement(item: S.Statement): void {
    switch (item.kind) {
      case 'block':
        return scoped(() => item.body.forEach(statement))
      case 'local': {
        const type = item.type && typeOfName(item.type)
        const given = item.init && infer(item.init)
        if (item.form === 'const') fixed(item.init!, item.name)
        if (item.init && type) convertTo(item.init, type)
        const settled = type ?? (item.form === 'const' ? given! : concrete(given!))
        if (item.init && !type) want(item.init, settled)
        if (settled.kind === 'void') stop(item.at, `${item.name} gets no value`)
        if (settled.kind === 'texture' || settled.kind === 'sampler')
          stop(item.at, 'Pass textures and samplers to functions instead of storing them')
        const entry: Local = {
          kind: 'local',
          form: item.form,
          name: item.name,
          type: settled,
          ...(item.init && { init: item.init }),
        }
        locals.set(item, entry)
        return declare(item.name, entry, item.at)
      }
      case 'assign': {
        const value = infer(item.value)
        if (!item.target) return want(item.value, concrete(value))
        const type = assignable(item.target)
        if (!item.op) return convertTo(item.value, type)
        // `a += b` means `a = a + b`, so it follows the same rules.
        const whole = {
          kind: 'binary',
          op: item.op,
          left: item.target,
          right: item.value,
          at: item.at,
        } as const
        const result = inferBinary(whole)
        if (!same(result, type)) stop(item.at, `${show(result)} cannot be stored in ${show(type)}`)
        return
      }
      case 'step': {
        const type = assignable(item.target)
        if (type.kind !== 'scalar' || !isInteger(type.of)) stop(item.at, `${show(type)} has no ++ or --`)
        return
      }
      case 'call':
        infer(item.call)
        return
      case 'if':
        test(item.test)
        statement(item.then)
        if (item.else) statement(item.else)
        return
      case 'switch': {
        const type = infer(item.value)
        if (type.kind !== 'scalar' || !isInteger(type.of))
          stop(item.value.at, 'A switch needs i32 or u32')
        const settled = concrete(type)
        want(item.value, settled)
        const seen = new Set<unknown>()
        for (const { selectors, body } of item.cases) {
          for (const selector of selectors) {
            if (selector === 'default') continue
            infer(selector)
            convertTo(selector, settled, 'The case')
            const value = evaluate(selector)
            if (typeof value !== 'number') stop(selector.at, 'A case must be a constant')
            if (seen.has(value)) stop(selector.at, `The case ${value} appears twice`)
            seen.add(value)
          }
          context.breakable++
          statement(body)
          context.breakable--
        }
        return
      }
      case 'loop':
        return repeat(() => {
          context.scopes.push(new Map())
          item.body.body.forEach(statement)
          if (item.continuing)
            scoped(() => {
              item.continuing!.body.forEach(statement)
              if (item.until) test(item.until)
            })
          context.scopes.pop()
        })
      case 'while':
        test(item.test)
        return repeat(() => statement(item.body))
      case 'for':
        return scoped(() => {
          if (item.init) statement(item.init)
          if (item.test) test(item.test)
          if (item.update) statement(item.update)
          repeat(() => statement(item.body))
        })
      case 'return': {
        const { result } = context
        if (!item.value) {
          if (result.kind !== 'void') stop(item.at, `Expected a value of type ${show(result)}`)
          return
        }
        infer(item.value)
        if (result.kind === 'void') stop(item.at, 'This function returns nothing')
        return convertTo(item.value, result, 'The returned value')
      }
      case 'break':
        if (!context.breakable) stop(item.at, 'There is nothing to break out of')
        return
      case 'continue':
        if (!context.loops) stop(item.at, 'There is no loop to continue')
        return
      case 'discard':
        context.discard ??= item.at
        return
      case 'assert':
        return assertion(item)
    }
  }
  const repeat = (body: () => void) => {
    context.loops++
    context.breakable++
    body()
    context.loops--
    context.breakable--
  }
  function assertion(item: S.Assertion) {
    test(item.test)
    const value = evaluate(item.test)
    if (value !== true)
      stop(item.at, value === false ? 'This assertion is false' : 'This is not a constant', 'assertion')
  }

  /** Whether control never reaches the end of a list of statements. */
  function ends(body: readonly S.Statement[]): boolean {
    return body.some((item) => {
      switch (item.kind) {
        case 'return':
          return true
        case 'block':
          return ends(item.body)
        case 'if':
          return (
            !!item.else &&
            ends(item.then.body) &&
            ends(item.else.kind === 'if' ? [item.else] : item.else.body)
          )
        case 'switch':
          return item.cases.every(({ body }) => ends(body.body) && !breaks(body.body))
        case 'loop':
          return !item.until && !breaks(item.body.body)
        case 'for':
          return !item.test && !breaks(item.body.body)
        default:
          return false
      }
    })
  }
  /** Whether a `break` leaves the statement that holds this body. */
  function breaks(body: readonly S.Statement[]): boolean {
    return body.some((item) => {
      if (item.kind === 'break') return true
      if (item.kind === 'block') return breaks(item.body)
      if (item.kind === 'if') return breaks(item.then.body) || (!!item.else && breaks([item.else]))
      return false
    })
  }

  function checkFunction(declaration: S.Function) {
    const { global } = context
    const { params: paramTypes, result } = signatureOf(global)
    // The signature may have been read for a caller, so its types are noted here as well.
    declaration.params.forEach((param) => typeOfName(param.type))
    if (declaration.result) typeOfName(declaration.result)
    readAttributes(declaration.attributes)
    readAttributes(declaration.resultAttributes)
    context.result = result
    const top = new Map<string, Local>()
    context.scopes = [top]
    const params = declaration.params.map((param, i): Local => {
      const entry: Local = { kind: 'local', form: 'param', name: param.name, type: paramTypes[i] }
      declare(param.name, entry, param.at)
      readAttributes(param.attributes)
      return entry
    })
    declaration.body.body.forEach(statement)
    if (result.kind !== 'void' && !ends(declaration.body.body))
      stop(declaration.at, `${declaration.name} does not return a value on every path`)
    functions.set(global.name, {
      global,
      declaration,
      params,
      result,
      calls: context.calls,
      builtins: context.builtins,
      writes: context.writes || paramTypes.some((type) => type.kind === 'pointer'),
      ...(context.discard && { discard: context.discard }),
    })
    return context.calls
  }

  for (const name of entries) visit(scope.find(name)!)
  return {
    types,
    expected,
    symbols,
    locals,
    constructions,
    functions,
    structs,
    order,
    uses,
    uniforms,
    typeOf: (name) => globalTypes.get(name) ?? structs.get(name)!,
    evaluate,
  }
}
