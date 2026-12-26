import { failAt, type Origin } from './fault'
import type { Literal, Span } from './syntax'

export type Token = Readonly<{
  kind: 'name' | 'number' | 'symbol' | 'end'
  text: string
  at: Span
  /** The value of a number. */
  number?: Pick<Literal, 'value' | 'type'>
}>

/** Tokens that open and close a template list, which look like comparisons otherwise. */
export const open = '<template'
export const close = 'template>'

const word = /[\p{XID_Start}_][\p{XID_Continue}]*/uy
const blank = /[\s\u200e\u200f]+|\/\/[^\n]*/y
const number =
  /0[xX](?:[\da-fA-F]+\.?[\da-fA-F]*|\.[\da-fA-F]+)[pP][+-]?\d+[fh]?|0[xX](?:[\da-fA-F]+\.[\da-fA-F]*|\.[\da-fA-F]+)|0[xX][\da-fA-F]+[iu]?|(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?[fh]?|\d+[eE][+-]?\d+[fh]?|\d+[iufh]?/y
const symbols = [
  ...['<<=', '>>=', '->', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '++', '--'],
  ...['+=', '-=', '*=', '/=', '%=', '&=', '|=', '^='],
  ...'+-*/%&|^<>=!~.,;:()[]{}@',
]

function matchAt(pattern: RegExp, code: string, at: number): string | undefined {
  pattern.lastIndex = at
  return pattern.exec(code)?.[0]
}

/** Splits WGSL into tokens. Template lists are found first, as the specification does it,
 * so that `a < b` and `vec3<f32>` never depend on what a name means. */
export function tokenize(code: string, origin: Origin): readonly Token[] {
  const lineStarts = [0]
  for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) lineStarts.push(i + 1)
  let line = 0
  const span = (start: number, end: number): Span => {
    while (line + 1 < lineStarts.length && lineStarts[line + 1] <= start) line++
    return { line: line + 1, column: start - lineStarts[line] + 1, start, end }
  }
  const skipBlank = (from: number) => {
    for (let at = from; ;) {
      const space = matchAt(blank, code, at)
      if (space) at += space.length
      else if (code.startsWith('/*', at)) at = skipComment(at)
      else return at
    }
  }
  const skipComment = (from: number) => {
    let depth = 0
    for (let at = from; at < code.length;)
      if (code.startsWith('/*', at)) ((depth += 1), (at += 2))
      else if (code.startsWith('*/', at)) {
        at += 2
        if (--depth === 0) return at
      } else at++
    return failAt('syntax', origin, span(from, code.length), 'This comment never ends')
  }

  const templates = findTemplates(code, skipBlank)
  const tokens: Token[] = []
  let at = skipBlank(0)
  while (at < code.length) {
    const digits = matchAt(number, code, at)
    const name = digits ? undefined : matchAt(word, code, at)
    const mark = templates.get(at)
    if (digits) {
      const where = span(at, at + digits.length)
      if (matchAt(word, code, at + digits.length))
        failAt('syntax', origin, where, `${digits} is followed by an unknown suffix`)
      tokens.push({ kind: 'number', text: digits, at: where, number: readNumber(digits, origin, where) })
      at += digits.length
    } else if (name) {
      const where = span(at, at + name.length)
      if (name.startsWith('__')) failAt('syntax', origin, where, `${name} starts with two underscores`)
      tokens.push({ kind: 'name', text: name, at: where })
      at += name.length
    } else if (mark) {
      tokens.push({ kind: 'symbol', text: mark, at: span(at, at + 1) })
      at++
    } else {
      const symbol = symbols.find((text) => code.startsWith(text, at))
      if (!symbol)
        failAt('syntax', origin, span(at, at + 1), `Unexpected character ${JSON.stringify(code[at])}`)
      tokens.push({ kind: 'symbol', text: symbol, at: span(at, at + symbol.length) })
      at += symbol.length
    }
    at = skipBlank(at)
  }
  tokens.push({ kind: 'end', text: 'the end', at: span(code.length, code.length) })
  return tokens
}

/** Section 3.9 of the WGSL specification, "Template Lists". */
function findTemplates(code: string, skipBlank: (at: number) => number): Map<number, string> {
  const found = new Map<number, string>()
  let pending: { at: number; depth: number }[] = []
  let depth = 0
  const clear = () => ((pending = []), (depth = 0))
  for (let at = skipBlank(0); at < code.length; at = skipBlank(at)) {
    const digits = matchAt(number, code, at)
    if (digits) {
      at += digits.length
      continue
    }
    const name = matchAt(word, code, at)
    if (name) {
      at = skipBlank(at + name.length)
      if (code[at] !== '<') continue
      if (code[at + 1] === '<' || code[at + 1] === '=') at += 2
      else pending.push({ at: at++, depth })
      continue
    }
    const character = code[at]
    const last = pending.at(-1)
    if (character === '>' && last?.depth === depth) {
      found.set(last.at, open).set(at, close)
      pending.pop()
      at++
    } else if (character === '>') at += code[at + 1] === '=' ? 2 : 1
    else if (character === '(' || character === '[') (depth++, at++)
    else if (character === ')' || character === ']') {
      pending = pending.filter((item) => item.depth < depth)
      depth = Math.max(0, depth - 1)
      at++
    } else if (character === '!') at += code[at + 1] === '=' ? 2 : 1
    else if (character === '=') {
      if (code[at + 1] === '=') at += 2
      else (clear(), at++)
    } else if (character === ';' || character === '{' || character === ':') (clear(), at++)
    else if (code.startsWith('&&', at) || code.startsWith('||', at)) {
      pending = pending.filter((item) => item.depth < depth)
      at += 2
    } else at++
  }
  return found
}

const numberTypes = { i: 'i32', u: 'u32', f: 'f32', h: 'f16' } as const
function readNumber(text: string, origin: Origin, at: Span): NonNullable<Token['number']> {
  const hex = /^0x/i.test(text)
  const real = hex ? /[.p]/i.test(text) : /[.efh]/i.test(text)
  const suffix = /[iu]$/.exec(text)?.[0] ?? (real ? /[fh]$/.exec(text)?.[0] : undefined)
  // The `f` of 0x1f is a digit; only a hexadecimal number with an exponent may end in one.
  const end = suffix && !(hex && real && !/p/i.test(text)) ? suffix : undefined
  const digits = end ? text.slice(0, -1) : text
  const value = hex && real ? hexFloat(digits) : Number(digits)
  const type = end ? numberTypes[end as keyof typeof numberTypes] : undefined
  if (!real && !type && /^0\d/.test(text)) failAt('syntax', origin, at, `${text} starts with a zero`)
  if (!Number.isFinite(value) || (type === 'f32' && !Number.isFinite(Math.fround(value))))
    failAt('syntax', origin, at, `${text} is too large`)
  if (type === 'i32' && value > 2147483647) failAt('syntax', origin, at, `${text} does not fit in i32`)
  if (type === 'u32' && value > 4294967295) failAt('syntax', origin, at, `${text} does not fit in u32`)
  if (!real && !Number.isSafeInteger(value)) failAt('syntax', origin, at, `${text} is too large`)
  return { value, type: type ?? (real ? 'abstractFloat' : 'abstractInt') }
}

function hexFloat(text: string): number {
  const [mantissa, exponent = '0'] = text.slice(2).split(/p/i)
  const [whole, fraction = ''] = mantissa.split('.')
  return parseInt(whole + fraction || '0', 16) * 2 ** (Number(exponent) - 4 * fraction.length)
}
