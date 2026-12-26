import { attempt, type Result } from '../engine'
import { failAt, type Origin } from './fault'
import { close, open, tokenize, type Token } from './lexer'
import type * as S from './syntax'

const keywords = new Set(
  (
    'alias break case const const_assert continue continuing default diagnostic discard else enable ' +
    'false fn for if let loop override requires return struct switch true var while'
  ).split(' '),
)
/** Words that WGSL keeps for later. A browser rejects them, so the author should know early. */
const reserved = new Set(
  (
    'NULL Self abstract active alignas alignof as asm asm_fragment async attribute auto await become ' +
    'cast catch class co_await co_return co_yield coherent column_major common compile ' +
    'compile_fragment concept const_cast consteval constexpr constinit crate debugger decltype ' +
    'delete demote demote_to_helper do dynamic_cast enum explicit export extends extern external ' +
    'fallthrough filter final finally friend from fxgroup get goto groupshared highp impl implements ' +
    'import inline instanceof interface layout lowp macro macro_rules match mediump meta mod module ' +
    'move mut mutable namespace new nil noexcept noinline nointerpolation non_coherent noncoherent ' +
    'noperspective null nullptr of operator package packoffset pass patch pixelfragment precise ' +
    'precision premerge priv protected pub public readonly ref regardless register reinterpret_cast ' +
    'require resource restrict self set shared sizeof smooth snorm static static_assert static_cast ' +
    'std subroutine super target template this thread_local throw trait try type typedef typeid ' +
    'typename typeof union unless unorm unsafe unsized use using varying virtual volatile wgsl where ' +
    'with writeonly yield'
  ).split(' '),
)
const assignments = ['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']
const relational = ['<', '<=', '>', '>=', '==', '!=']

/** Reads WGSL into a syntax tree. `origin` names the module in errors. */
export function parseShader(code: string, origin: Origin): S.Unit {
  const tokens = tokenize(code, origin)
  let index = 0
  const peek = (offset = 0): Token => tokens[Math.min(index + offset, tokens.length - 1)]
  const next = (): Token => tokens[Math.min(index++, tokens.length - 1)]
  const is = (text: string) => peek().text === text && peek().kind !== 'end'
  const skip = (text: string) => is(text) && (index++, true)
  const stop = (token: Token, message: string): never => failAt('syntax', origin, token.at, message)
  const shown = (token: Token) =>
    token.kind === 'end'
      ? 'the end'
      : `\`${token.text === open ? '<' : token.text === close ? '>' : token.text}\``
  const expect = (text: string): Token =>
    is(text)
      ? next()
      : stop(peek(), `Expected \`${text === close ? '>' : text}\` but found ${shown(peek())}`)
  const from = (start: S.Span): S.Span => ({ ...start, end: tokens[index - 1].at.end })
  const identifier = (what: string): string => {
    const token = next()
    if (token.kind !== 'name' || keywords.has(token.text))
      stop(token, `Expected the name of ${what} but found ${shown(token)}`)
    if (reserved.has(token.text) || token.text === '_')
      stop(token, `${token.text} is a reserved word in WGSL`)
    return token.text
  }

  // ------------------------------------------------------------ expressions

  const list = (end: string): S.Expression[] => {
    const items: S.Expression[] = []
    while (!is(end)) {
      items.push(expression())
      if (!skip(',')) break
    }
    expect(end)
    return items
  }
  const templated = (what: string): S.Name => {
    const at = peek().at
    const name = identifier(what)
    const template = skip(open) ? list(close) : undefined
    return { kind: 'name', at: from(at), name, ...(template && { template }) }
  }
  const typeName = () => templated('a type')

  const primary = (): S.Expression => {
    const token = peek()
    if (token.kind === 'number') {
      next()
      return { kind: 'literal', at: token.at, ...token.number! }
    }
    if (is('true') || is('false')) {
      next()
      return { kind: 'literal', at: token.at, value: token.text === 'true', type: 'bool' }
    }
    if (skip('(')) {
      const inner = expression()
      expect(')')
      // The span keeps the parentheses, so that text can be replaced as a whole.
      return { ...inner, at: from(token.at) }
    }
    if (token.kind !== 'name' || keywords.has(token.text))
      return stop(token, `Expected an expression but found ${shown(token)}`)
    const callee = templated('a value')
    if (!skip('(')) return callee
    return { kind: 'call', callee, args: list(')'), at: from(token.at) }
  }
  const postfix = (): S.Expression => {
    const start = peek().at
    let object = primary()
    for (;;)
      if (skip('[')) {
        const inner = expression()
        expect(']')
        object = { kind: 'index', object, index: inner, at: from(start) }
      } else if (skip('.')) {
        const token = next()
        if (token.kind !== 'name') stop(token, `Expected a member but found ${shown(token)}`)
        object = { kind: 'member', object, name: token.text, at: from(start) }
      } else return object
  }
  const unary = (): S.Expression => {
    const token = peek()
    // `--x` is one token but means two negations.
    if (skip('--')) {
      const operand: S.Expression = { kind: 'unary', op: '-', operand: unary(), at: from(token.at) }
      return { kind: 'unary', op: '-', operand, at: from(token.at) }
    }
    if (['-', '!', '~', '*', '&'].some(skip))
      return { kind: 'unary', op: token.text as S.Unary['op'], operand: unary(), at: from(token.at) }
    return postfix()
  }
  const join = (left: S.Expression, op: string, right: S.Expression): S.Binary => ({
    kind: 'binary',
    op: op as S.BinaryOperator,
    left,
    right,
    at: { ...left.at, end: right.at.end },
  })
  const chain = (first: S.Expression, ops: readonly string[], operand: () => S.Expression) => {
    let left = first
    while (peek().kind === 'symbol' && ops.includes(peek().text))
      left = join(left, next().text, operand())
    return left
  }
  const product = (first: S.Expression) => chain(first, ['*', '/', '%'], unary)
  const shift = (first: S.Expression) => {
    if (is('<<') || is('>>')) return join(first, next().text, unary())
    return chain(product(first), ['+', '-'], () => product(unary()))
  }
  const comparison = (first: S.Expression) => {
    const left = shift(first)
    return peek().kind === 'symbol' && relational.includes(peek().text)
      ? join(left, next().text, shift(unary()))
      : left
  }
  const expression = (): S.Expression => {
    const first = unary()
    let left: S.Expression
    const bit = ['&', '|', '^'].find(is)
    if (bit) left = chain(first, [bit], unary)
    else {
      left = comparison(first)
      const logic = ['&&', '||'].find(is)
      if (logic) left = chain(left, [logic], () => comparison(unary()))
    }
    const rest = peek()
    if (
      rest.kind === 'symbol' &&
      [...relational, '&', '|', '^', '<<', '>>', '&&', '||'].includes(rest.text)
    )
      stop(rest, `WGSL needs parentheses to mix ${rest.text} with the operator before it`)
    return left
  }

  // ------------------------------------------------------------ statements

  const attributes = (): S.Attribute[] => {
    const found: S.Attribute[] = []
    while (is('@')) {
      const at = next().at
      const token = next()
      if (token.kind !== 'name') stop(token, `Expected an attribute but found ${shown(token)}`)
      const args = skip('(') ? list(')') : []
      found.push({ name: token.text, args, at: from(at) })
    }
    return found
  }
  const block = (): S.Block => {
    const start = expect('{').at
    const body: S.Statement[] = []
    while (!is('}')) {
      if (peek().kind === 'end') stop(peek(), 'A block is not closed')
      if (skip(';')) continue
      body.push(statement())
    }
    next()
    return { kind: 'block', at: from(start), body }
  }
  const local = (): S.Local => {
    const token = next()
    const form = token.text as S.Local['form']
    if (is(open) || is('<')) {
      next()
      if (!is('function')) stop(peek(), 'Only `var<function>` may stand inside a function')
      next()
      expect(close)
    }
    const name = identifier(form === 'var' ? 'a variable' : 'a value')
    const type = skip(':') ? typeName() : undefined
    const init = skip('=') ? expression() : undefined
    if (!init && form !== 'var') stop(token, `${name} needs a value`)
    if (!init && !type) stop(token, `${name} needs a type or a value`)
    return {
      kind: 'local',
      form,
      name,
      at: from(token.at),
      ...(type && { type }),
      ...(init && { init }),
    }
  }
  /** Assignments, steps and calls: what may stand in the head of a `for` as well. */
  const simple = (): S.Statement => {
    const start = peek().at
    if (is('_')) {
      next()
      expect('=')
      const value = expression()
      return { kind: 'assign', target: null, value, at: from(start) }
    }
    const target = unary()
    const token = peek()
    if (skip('++') || skip('--'))
      return { kind: 'step', target, by: token.text === '++' ? 1 : -1, at: from(start) }
    if (assignments.includes(token.text)) {
      next()
      const op = token.text.slice(0, -1) as S.BinaryOperator | ''
      const value = expression()
      return { kind: 'assign', target, value, ...(op && { op }), at: from(start) }
    }
    if (target.kind !== 'call') return stop(token, `Expected a statement but found ${shown(token)}`)
    return { kind: 'call', call: target, at: from(start) }
  }
  const branch = (): S.If => {
    const start = expect('if').at
    const test = expression()
    const then = block()
    const otherwise = skip('else') ? (is('if') ? branch() : block()) : undefined
    return { kind: 'if', test, then, ...(otherwise && { else: otherwise }), at: from(start) }
  }
  const choice = (): S.Switch => {
    const start = expect('switch').at
    const value = expression()
    expect('{')
    const cases: S.SwitchCase[] = []
    while (!skip('}')) {
      const token = next()
      const selectors: (S.Expression | 'default')[] = []
      if (token.text === 'default') selectors.push('default')
      else if (token.text === 'case')
        do {
          if (is(':') || is('{')) break
          selectors.push(skip('default') ? 'default' : expression())
        } while (skip(','))
      else stop(token, `Expected \`case\` or \`default\` but found ${shown(token)}`)
      skip(':')
      cases.push({ selectors, body: block(), at: from(token.at) })
    }
    if (cases.filter((item) => item.selectors.includes('default')).length !== 1)
      failAt('syntax', origin, start, 'A switch needs exactly one default')
    return { kind: 'switch', value, cases, at: from(start) }
  }
  const loop = (): S.Loop => {
    const start = expect('loop').at
    const open = expect('{').at
    const body: S.Statement[] = []
    let continuing: S.Block | undefined
    let until: S.Expression | undefined
    while (!is('}')) {
      if (peek().kind === 'end') stop(peek(), 'A loop is not closed')
      if (skip(';')) continue
      if (!is('continuing')) {
        body.push(statement())
        continue
      }
      next()
      const at = expect('{').at
      const tail: S.Statement[] = []
      while (!is('}')) {
        if (peek().kind === 'end') stop(peek(), 'A continuing block is not closed')
        if (skip(';')) continue
        if (is('break') && peek(1).text === 'if') {
          index += 2
          until = expression()
          expect(';')
          break
        }
        tail.push(statement())
      }
      expect('}')
      continuing = { kind: 'block', body: tail, at: from(at) }
      break
    }
    expect('}')
    return {
      kind: 'loop',
      body: { kind: 'block', body, at: from(open) },
      ...(continuing && { continuing }),
      ...(until && { until }),
      at: from(start),
    }
  }
  const forLoop = (): S.For => {
    const start = expect('for').at
    expect('(')
    const init = is(';') ? undefined : is('var') || is('let') || is('const') ? local() : simple()
    expect(';')
    const test = is(';') ? undefined : expression()
    expect(';')
    const update = is(')') ? undefined : simple()
    expect(')')
    const body = block()
    return {
      kind: 'for',
      body,
      ...(init && { init }),
      ...(test && { test }),
      ...(update && { update }),
      at: from(start),
    }
  }
  const statement = (): S.Statement => {
    const marks = attributes()
    for (const mark of marks)
      if (mark.name !== 'diagnostic')
        failAt('syntax', origin, mark.at, `@${mark.name} does not belong to a statement`)
    const token = peek()
    switch (token.text) {
      case '{':
        return block()
      case 'if':
        return branch()
      case 'switch':
        return choice()
      case 'loop':
        return loop()
      case 'for':
        return forLoop()
      case 'while': {
        next()
        const test = expression()
        return { kind: 'while', test, body: block(), at: from(token.at) }
      }
    }
    let result: S.Statement
    if (token.text === 'var' || token.text === 'let' || token.text === 'const') result = local()
    else if (token.text === 'const_assert') result = assertion()
    else if (token.text === 'return') {
      next()
      const value = is(';') ? undefined : expression()
      result = { kind: 'return', at: from(token.at), ...(value && { value }) }
    } else if (token.text === 'break' || token.text === 'continue' || token.text === 'discard') {
      next()
      if (is('if')) stop(peek(), '`break if` may only end a continuing block')
      result = { kind: token.text, at: token.at }
    } else result = simple()
    expect(';')
    return result
  }
  const assertion = (): S.Assertion => {
    const start = expect('const_assert').at
    return { kind: 'assert', test: expression(), at: from(start) }
  }

  // ------------------------------------------------------------ declarations

  const field = (what: string): S.Field => {
    const marks = attributes()
    const at = peek().at
    const name = identifier(what)
    expect(':')
    return { name, attributes: marks, type: typeName(), at: from(at) }
  }
  const declaration = (): S.Declaration => {
    const start = peek().at
    const marks = attributes()
    const token = next()
    const plain = () => {
      if (marks.length) failAt('syntax', origin, marks[0].at, `@${marks[0].name} does not belong here`)
    }
    if (token.text === 'struct') {
      plain()
      const name = identifier('a struct')
      expect('{')
      const fields: S.Field[] = []
      while (!is('}')) {
        fields.push(field('a field'))
        if (!skip(',')) break
      }
      expect('}')
      if (!fields.length) stop(token, `The struct ${name} has no fields`)
      return { kind: 'struct', name, fields, at: from(start) }
    }
    if (token.text === 'alias') {
      plain()
      const name = identifier('a type')
      expect('=')
      const type = typeName()
      expect(';')
      return { kind: 'alias', name, type, at: from(start) }
    }
    if (token.text === 'const') {
      plain()
      const name = identifier('a constant')
      const type = skip(':') ? typeName() : undefined
      expect('=')
      const init = expression()
      expect(';')
      return { kind: 'const', name, init, ...(type && { type }), at: from(start) }
    }
    if (token.text === 'var') {
      const words = skip(open) || skip('<') ? list(close) : []
      const [space, access] = words.map((item) =>
        item.kind === 'name'
          ? item.name
          : failAt('syntax', origin, item.at, 'Expected an address space'),
      )
      const name = identifier('a variable')
      const type = skip(':') ? typeName() : undefined
      const init = skip('=') ? expression() : undefined
      expect(';')
      return {
        kind: 'var',
        name,
        attributes: marks,
        space: space ?? 'handle',
        ...(access && { access }),
        ...(type && { type }),
        ...(init && { init }),
        at: from(start),
      }
    }
    if (token.text === 'fn') {
      const name = identifier('a function')
      expect('(')
      const params: S.Field[] = []
      while (!is(')')) {
        params.push(field('a parameter'))
        if (!skip(',')) break
      }
      expect(')')
      const resultAttributes = skip('->') ? attributes() : undefined
      const result = resultAttributes && typeName()
      const body = block()
      return {
        kind: 'function',
        name,
        attributes: marks,
        params,
        ...(result && { result }),
        resultAttributes: resultAttributes ?? [],
        body,
        at: from(start),
      }
    }
    if (token.text === 'override')
      return stop(token, '`override` is not supported. Use a `const` or a uniform')
    if (['enable', 'requires', 'diagnostic'].includes(token.text))
      return stop(token, `The linker writes \`${token.text}\` itself. Declare \`needs\` instead`)
    return stop(token, `Expected a declaration but found ${shown(token)}`)
  }

  const declarations: S.Declaration[] = []
  const assertions: S.Assertion[] = []
  while (peek().kind !== 'end')
    if (skip(';')) continue
    else if (is('const_assert')) {
      assertions.push(assertion())
      expect(';')
    } else declarations.push(declaration())
  return { code, declarations, assertions }
}

/** Like `parseShader`, but returns a syntax error instead of throwing it. */
export const parseShaderResult = (code: string, origin: Origin): Result<S.Unit> =>
  attempt(() => parseShader(code, origin), 'compile', 'render.syntax')
