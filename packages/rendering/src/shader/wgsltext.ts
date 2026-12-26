import type { Global } from './check'
import type { Linked } from './link'
import { show, type Type } from './semantics'
import type * as S from './syntax'

type Edit = Readonly<{ at: Readonly<{ start: number; end: number }>; text: string }>

/** Returns what prints a declaration of the program as WGSL. Author text is copied, except for
 * `valid_` and `mix_`, which become the uniforms they mean, and for results that need memory.
 *
 * Metal loses components of a result that a function hands back in registers, when it does not
 * inline the function and one caller holds several of its results: on an M1 every third program
 * with large functions computed wrong numbers, with fast and with safe math. Scalars, vec2 and vec3
 * are safe. Any other result of a function that runs more than once goes through a pointer, which
 * is right in every program tried. A small function around the old one is not enough, because Metal
 * may inline the inner one and call the outer one. */
export function wgslText(linked: Linked): (global: Global) => string {
  const { checked, generated, globals } = linked
  const inMemory = resultsInMemory(linked)
  const cache = new Map<object, boolean>()
  /** Whether any call below a node satisfies a test, which must not change between calls. */
  const callsWhere = (test: (call: S.Call) => boolean, known?: Map<object, boolean>) => {
    const visit = (value: unknown): boolean => {
      if (!value || typeof value !== 'object') return false
      if (Array.isArray(value)) return value.some(visit)
      const before = known?.get(value)
      if (before !== undefined) return before
      const node = value as S.Call
      const found =
        (node.kind === 'call' && node.callee && test(node)) || Object.values(value).some(visit)
      known?.set(value, found)
      return found
    }
    return visit
  }
  const lifts = callsWhere(({ callee }) => inMemory.has(callee.name), cache)
  const changing = new Map<string, boolean>()
  const changes = (name: string): boolean => {
    const known = changing.get(name)
    if (known !== undefined) return known
    const target = checked.functions.get(name)
    const found = !!target && (target.writes || target.calls.some(({ callee }) => changes(callee)))
    changing.set(name, found)
    return found
  }
  const hasEffects = callsWhere(({ callee: { name } }) => name.startsWith('atomic') || changes(name))

  return ({ declaration, code }) => {
    /** The text of a part of the declaration with some of it replaced. */
    const splice = (at: Edit['at'], edits: readonly Edit[]): string => {
      let text = ''
      let from = at.start
      for (const edit of [...edits].sort((a, b) => a.at.start - b.at.start)) {
        text += code.slice(from, edit.at.start) + edit.text
        from = edit.at.end
      }
      return text + code.slice(from, at.end)
    }
    const uniformNames = (value: unknown): Edit[] => {
      if (Array.isArray(value)) return value.flatMap(uniformNames)
      if (!value || typeof value !== 'object') return []
      const node = value as S.Name
      const symbol = node.kind === 'name' ? checked.symbols.get(node) : undefined
      const uniform = symbol?.kind === 'global' ? generated.get(symbol.global.name)?.uniform : undefined
      return [
        ...(uniform ? [{ at: node.at, text: uniform.text }] : []),
        ...Object.values(value).flatMap(uniformNames),
      ]
    }
    const direct = inMemory.has(declaration.name)
    if (declaration.kind !== 'function' || !(direct || lifts(declaration.body)))
      return splice(declaration.at, uniformNames(declaration))

    const words = new Set(code.slice(declaration.at.start, declaration.at.end).match(/[\w\p{L}]+/gu))
    let count = 0
    const fresh = (base: string): string => {
      const name = `${base}_${++count}`
      return words.has(name) || globals.has(name) ? fresh(base) : name
    }
    const target = direct ? fresh('result') : ''

    /** Statements that have to run before the one being printed. */
    let before: string[] = []
    /** The effects of the statement being printed keep their place among its other parts. */
    let ordered = false
    const apart = <T>(run: () => T): { made: T; first: string } => {
      const outer = before
      before = []
      const made = run()
      const first = before.map((line) => `${line} `).join('')
      before = outer
      return { made, first }
    }
    const keep = (text: string, base = 'kept'): string => {
      const name = fresh(base)
      before.push(`let ${name} = ${text};`)
      return name
    }
    const constantOrPointer = (item: S.Expression) =>
      checked.types.get(item)?.kind === 'pointer' || checked.evaluate(item) !== undefined

    /** Parts in the order they run. One that stands before a lifted call is evaluated before it. */
    function parts(items: readonly S.Expression[]): Edit[] {
      return items.map((item, i) => {
        const text = expression(item)
        const early = ordered && items.slice(i + 1).some(lifts) && !constantOrPointer(item)
        return { at: item.at, text: early ? keep(text) : text }
      })
    }
    function expression(item: S.Expression): string {
      if (!lifts(item)) return splice(item.at, uniformNames(item))
      switch (item.kind) {
        case 'call': {
          const edits = parts(item.args)
          if (!inMemory.has(item.callee.name)) return splice(item.at, edits)
          const name = fresh('made')
          const open = code.indexOf('(', item.callee.at.end)
          const into = { start: open + 1, end: open + 1 }
          const call = splice({ start: item.callee.at.start, end: closing(item, open) }, [
            { at: into, text: `&${name}${item.args.length ? ', ' : ''}` },
            ...edits,
          ])
          before.push(`var ${name}: ${show(checked.types.get(item)!)};`, `${call};`)
          return name
        }
        case 'binary': {
          const { op, left, right } = item
          if ((op !== '&&' && op !== '||') || !lifts(right)) return splice(item.at, parts([left, right]))
          // The right side only runs when the left one does not settle the answer.
          const name = fresh('test')
          before.push(`var ${name}: bool = ${expression(left)};`)
          const { made, first } = apart(() => expression(right))
          before.push(`if ${op === '&&' ? '' : '!'}${name} { ${first}${name} = ${made}; }`)
          return name
        }
        case 'unary':
          return splice(item.at, parts([item.operand]))
        case 'member':
          return splice(item.at, parts([item.object]))
        case 'index':
          return splice(item.at, parts([item.object, item.index]))
        default:
          return splice(item.at, [])
      }
    }
    /** Where a call ends. Its own span also holds the parentheses that stand around it. */
    function closing(call: S.Call, open: number): number {
      if (call.at.start === call.callee.at.start) return call.at.end
      const last = call.args.at(-1)
      return code.indexOf(')', last ? last.at.end : open) + 1
    }
    /** A place to assign to, whose indices are settled before the value is computed. */
    function placeText(item: S.Expression): string {
      if (item.kind === 'member' || item.kind === 'unary') {
        const inner = item.kind === 'member' ? item.object : item.operand
        return splice(item.at, [{ at: inner.at, text: placeText(inner) }])
      }
      if (item.kind !== 'index') return expression(item)
      const object = placeText(item.object)
      const index = expression(item.index)
      const settled = constantOrPointer(item.index) ? index : keep(index)
      return splice(item.at, [
        { at: item.object.at, text: object },
        { at: item.index.at, text: settled },
      ])
    }
    function assign(item: S.Assign): string {
      if (!item.target) return splice(item.at, parts([item.value]))
      if (!ordered || !lifts(item.value))
        return splice(item.at, [...parts([item.target]), ...parts([item.value])])
      const place = placeText(item.target)
      if (!item.op) return `${place} = ${expression(item.value)}`
      const old = keep(place)
      return `${place} = ${old} ${item.op} (${expression(item.value)})`
    }

    /** A statement without a semicolon, for a block or the head of a `for`. */
    function simple(item: S.Statement): string {
      switch (item.kind) {
        case 'local':
          return splice(item.at, item.init ? parts([item.init]) : [])
        case 'assign':
          return assign(item)
        case 'step':
          return splice(item.at, parts([item.target]))
        case 'call':
          return inMemory.has(item.call.callee.name)
            ? `_ = ${expression(item.call)}`
            : expression(item.call)
        default:
          return splice(item.at, uniformNames(item))
      }
    }
    const block = ({ at, body }: S.Block): string =>
      splice(
        at,
        body.map((item) => ({ at: item.at, text: statement(item) })),
      )
    function statement(item: S.Statement): string {
      const outer = ordered
      ordered = 'body' in item || 'then' in item || 'cases' in item ? outer : hasEffects(item)
      const { made, first } = apart(() => compound(item))
      ordered = outer
      const text = first + made
      // Lines keep their numbers, which errors of the browser refer to.
      const lost = lines(code.slice(item.at.start, item.at.end)) - lines(text)
      return text + '\n'.repeat(Math.max(0, lost))
    }
    /** A part of a compound statement and what has to run before it. */
    const head = <T>(item: unknown, run: () => T) => {
      ordered = hasEffects(item)
      return apart(run)
    }
    function compound(item: S.Statement): string {
      switch (item.kind) {
        case 'block':
          return block(item)
        case 'if': {
          const { made, first } = head(item.test, () => expression(item.test))
          const edits = [
            { at: item.test.at, text: made },
            { at: item.then.at, text: block(item.then) },
            ...(item.else ? [{ at: item.else.at, text: statement(item.else) }] : []),
          ]
          return braced(first, splice(item.at, edits))
        }
        case 'switch': {
          const { made, first } = head(item.value, () => expression(item.value))
          const bodies = item.cases.map(({ body }) => ({ at: body.at, text: block(body) }))
          return braced(first, splice(item.at, [{ at: item.value.at, text: made }, ...bodies]))
        }
        case 'loop': {
          const { body, continuing, until } = item
          const edits = body.body.map((inner) => ({ at: inner.at, text: statement(inner) }))
          for (const inner of continuing?.body ?? [])
            edits.push({ at: inner.at, text: statement(inner) })
          if (until) {
            const { made, first } = head(until, () => expression(until))
            const start = code.lastIndexOf('break', until.at.start)
            edits.push({ at: { ...until.at, start, end: start }, text: first })
            edits.push({ at: until.at, text: made })
          }
          return splice(item.at, edits)
        }
        case 'while': {
          if (!lifts(item.test)) return splice(item.at, bodyEdits(item))
          return `loop { ${leave(item.test)}${block(item.body)} }`
        }
        case 'for': {
          const { init, test, update } = item
          const start = head(init, () => (init ? simple(init) : ''))
          if (!lifts(test) && !lifts(update)) {
            const edits = init ? [{ at: init.at, text: start.made }] : []
            return braced(start.first, splice(item.at, [...edits, ...bodyEdits(item)]))
          }
          const next = head(update, () => (update ? simple(update) : ''))
          const tail = update ? ` continuing { ${next.first}${next.made}; }` : ''
          const loop = `loop { ${test ? leave(test) : ''}${block(item.body)}${tail} }`
          return `{ ${start.first}${init ? `${start.made}; ` : ''}${loop} }`
        }
        case 'return': {
          if (direct) return `*${target} = ${expression(item.value!)}; return`
          return splice(item.at, item.value ? parts([item.value]) : [])
        }
        default:
          return simple(item)
      }
    }
    const bodyEdits = (item: S.While | S.For): Edit[] => [
      ...uniformNames(item.kind === 'while' ? item.test : [item.test, item.update]),
      { at: item.body.at, text: block(item.body) },
    ]
    const braced = (first: string, text: string) => (first ? `{ ${first}${text} }` : text)
    const leave = (test: S.Expression): string => {
      const { made, first } = head(test, () => expression(test))
      return `${first}if !(${made}) { break; } `
    }

    const edits: Edit[] = [{ at: declaration.body.at, text: block(declaration.body) }]
    if (direct) {
      const open = code.indexOf('(', declaration.at.start) + 1
      const type = show(checked.functions.get(declaration.name)!.result)
      const more = declaration.params.length ? ', ' : ''
      edits.push({
        at: { start: open, end: open },
        text: `${target}: ptr<function, ${type}>${more}`,
      })
      const result = declaration.result!.at
      edits.push({ at: { start: code.lastIndexOf('->', result.start), end: result.end }, text: '' })
    }
    return splice(declaration.at, edits)
  }
}

const lines = (text: string) => text.split('\n').length

/** Functions whose result does not fit in three components and that one run may call repeatedly. */
function resultsInMemory({ checked, entries }: Linked): ReadonlySet<string> {
  const found = new Set<string>()
  const repeated = new Set<string>()
  const seen = new Set<string>(entries.map(({ name }) => name))
  // Callers come before what they call, so a function is settled when its turn comes.
  for (const { name } of [...checked.order].reverse()) {
    const item = checked.functions.get(name)
    if (!item) continue
    if (repeated.has(name) && wide(item.result)) found.add(name)
    const looped = callsInLoops(item.declaration.body)
    for (const { call, callee } of item.calls) {
      if (repeated.has(name) || seen.has(callee) || looped.has(call)) repeated.add(callee)
      seen.add(callee)
    }
  }
  return found
}
const wide = (type: Type): boolean =>
  type.kind === 'vector' ? type.size > 3 : type.kind !== 'scalar' && type.kind !== 'void'

function callsInLoops(body: S.Block): ReadonlySet<S.Call> {
  const found = new Set<S.Call>()
  const visit = (value: unknown, inside: boolean): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) return value.forEach((item) => visit(item, inside))
    const { kind } = value as S.Statement
    if (inside && kind === 'call') found.add(value as S.Call)
    const loop = kind === 'for' || kind === 'while' || kind === 'loop'
    Object.values(value).forEach((item) => visit(item, inside || loop))
  }
  visit(body, false)
  return found
}
