import { printImageGrid } from './image-grid'
import { hashText } from '../../shader/hash'
import { compact, freeze } from '../../ir/data'
import { fail } from '../../ir/fault'
import type { Id, Uniform } from '../../ir/types'

/** What a node gives. Each kind is one type in the shader. */
export type NodeKind =
  'field' | 'color' | 'slope' | 'point' | 'mapping' | 'cells' | 'tiles' | 'stripes' | 'surface'

/** One step of a material as plain data: a WGSL expression over other steps. `$0` is the first of
 * `args`; `input` and `pixel` are the `SurfaceInput` and the width of a pixel in metres. */
export type Node<K extends NodeKind = NodeKind> = Readonly<{
  operation?: Pick<import('../../ir/types').SurfaceGraph['steps'][number], 'op' | 'params'>
  kind: 'materialNode'
  gives: K
  code: string
  /** Typed execution identity recorded before shader lowering. */
  op?: string
  literals?: readonly number[]
  input?: string
  args: readonly Node[]
  /** Modules and slots that the expression calls. */
  uses?: readonly Id[]
  uniforms?: Readonly<Record<string, Uniform>>
  /** Takes screen derivatives, so it has to run for every pixel and before any branch. */
  derives?: boolean
  /** Makes light, cuts holes, or stands for the surface below a layer. */
  role?: 'emits' | 'cuts' | 'below'
}>
export type Field = Node<'field'>
export type Color = Node<'color'>
export type Slope = Node<'slope'>
export type Point = Node<'point'>
export type Mapping = Node<'mapping'>
export type Surface = Node<'surface'>
/** A number is a field that is the same everywhere. */
export type FieldLike = Field | number
/** Linear red, green and blue. */
export type ColorLike = Color | readonly [number, number, number]

export function node<K extends NodeKind>(
  gives: K,
  code: string,
  args: readonly Node[] = [],
  more: Partial<
    Pick<Node, 'uses' | 'uniforms' | 'derives' | 'role' | 'operation' | 'op' | 'literals' | 'input'>
  > = {},
): Node<K> {
  return freeze(compact({ kind: 'materialNode' as const, gives, code, args, ...more }))
}

/** Prints a number as an f32 literal. */
export function literal(value: number, name = 'value'): string {
  if (!Number.isFinite(value))
    fail('parameter', [name], `${name} must be a finite number`, { value: String(value) }, 'validation')
  const text = String(Math.fround(value) === 0 ? 0 : Number(value.toPrecision(9)))
  return /[.e]/.test(text) ? text : `${text}.0`
}
/** Checks a number that is built into the shader. */
export function within(value: number, name: string, low: number, high: number): number {
  if (!(value >= low && value <= high))
    fail(
      'parameter',
      [name],
      `${name} must lie between ${low} and ${high}`,
      { value: String(value), minimum: low, maximum: high },
      'validation',
    )
  return value
}
export function whole(value: number, name: string, low: number, high: number): number {
  if (!Number.isInteger(within(value, name, low, high)))
    fail('parameter', [name], `${name} must be a whole number`, { value }, 'validation')
  return value
}
export const vector = (values: readonly number[], name: string): string =>
  `vec${values.length}f(${values.map((value) => literal(value, name)).join(', ')})`

export const fieldNode = (code: string, args: readonly Node[] = [], more?: Parameters<typeof node>[3]) =>
  node('field', code, args, more)
export const toField = (value: FieldLike, name?: string): Field =>
  typeof value === 'number'
    ? fieldNode(`field_constant(${literal(value, name)})`, [], { op: 'constant', literals: [value] })
    : value
export const toColor = (value: ColorLike): Color =>
  Array.isArray(value)
    ? node('color', vector(value, 'color'), [], { op: 'rgb', literals: [...value] })
    : (value as Color)

/** Puts `replacement` where a graph refers to the surface below. Shared steps stay shared. */
export function lay<K extends NodeKind>(graph: Node<K>, replacement: Surface): Node<K> {
  const done = new Map<Node, Node>()
  const visit = (item: Node): Node => {
    if (item.role === 'below') return replacement
    const known = done.get(item)
    if (known) return known
    const args = item.args.map(visit)
    const made = args.some((arg, i) => arg !== item.args[i]) ? freeze({ ...item, args }) : item
    done.set(item, made)
    return made
  }
  return visit(graph) as Node<K>
}

/** All steps of a graph, each once, with those it depends on first. */
export function steps(graph: Node): Node[] {
  const seen = new Set<Node>()
  const order: Node[] = []
  const visit = (item: Node) => {
    if (seen.has(item)) return
    seen.add(item)
    item.args.forEach(visit)
    order.push(item)
  }
  visit(graph)
  return order
}

/** `code` of a cover: `$0` below, `$1` top, `$2` share, then its numbers. Its top is evaluated
 * only where the share is above 0. */
export const coverCall = /^matter_cover\(input, \$0, \$1, \$2, (.*)\)$/

/** Retain the exact expression DAG. Only an integer hash prefix may be shared
 * between corners. Warp, pixel footprint, interpolation and gradients stay local. */
export function partitionSurface(graph: Surface) {
  const order = steps(graph)
  const lattice: number[] = [],
    perSample: number[] = [],
    derivatives: number[] = [],
    conditional: number[] = []
  const canonical = new Map<string, number>()
  const index = new Map<Node, number>()
  const common: Array<readonly [number, number]> = []
  for (const [i, item] of order.entries()) {
    if (item.derives) derivatives.push(i)
    if (coverCall.test(item.code)) conditional.push(i)
    if (item.operation?.op === 'field.fractal@1' || item.operation?.op === 'field.cells@1')
      lattice.push(i)
    else perSample.push(i)
    const identity = JSON.stringify([
      item.gives,
      item.operation,
      item.op,
      item.literals,
      item.input,
      item.role,
      item.code,
      item.uses,
      item.uniforms,
      item.derives,
      item.args.map((a) => index.get(a)),
    ])
    const first = canonical.get(identity)
    if (first !== undefined) common.push([i, first])
    else canonical.set(identity, i)
    index.set(item, first ?? i)
  }
  return { graph, order, lattice, perSample, derivatives, conditional, common }
}

/** Prints a graph as the statements of a function body that returns `finish` of its result. */
export function print(
  graph: Surface,
  output: 'surface' | 'matter' = 'surface',
  pixel = 'field_pixel(input)',
  plane: boolean | ((item: Node) => string) = false,
): Readonly<{ body: string; uses: Id[]; uniforms: Record<string, Uniform> }> {
  const lines: string[] = []
  const { order: all, derivatives, common } = partitionSurface(graph)
  const shared = new Map(common.map(([item, first]) => [all[item], all[first]]))
  const uniforms: Record<string, Uniform> = {}
  const uses = new Set<Id>()
  for (const item of all) {
    item.uses?.forEach((id) => uses.add(id))
    Object.assign(uniforms, item.uniforms)
    if (item.role === 'below')
      fail(
        'material',
        ['below'],
        'surface.below() has a meaning only in the mask or the top of a layer',
        {},
        'validation',
      )
  }
  let count = 0
  type Scope = Readonly<{ known: Map<Node, string>; texts: Map<string, string>; outer?: Scope }>
  const find = <K extends 'known' | 'texts'>(scope: Scope | undefined, map: K, key: Node | string) => {
    for (let at = scope; at; at = at.outer) {
      const found = (at[map] as Map<unknown, string>).get(key)
      if (found) return found
    }
    return undefined
  }
  const emit = (item: Node, scope: Scope, indent: string): string => {
    item = shared.get(item) ?? item
    const known = find(scope, 'known', item)
    if (known) return known
    const cover =
      item.op === 'cover'
        ? ['', item.literals!.map((v) => literal(v)).join(', ') + ', pixel']
        : item.gives === 'surface'
          ? coverCall.exec(item.code)
          : null
    const arg = (value: Node) => emit(value, scope, indent)
    let name: string
    if (cover) {
      const [below, top, share, ...rest] = item.args
      const [under, amount] = [arg(below), arg(share)]
      const numbers = rest.map(arg)
      name = `v${count++}`
      lines.push(`${indent}var ${name} = ${under};`, `${indent}if (${amount}.value > 0.0) {`)
      const inner: Scope = { known: new Map(), texts: new Map(), outer: scope }
      const over = emit(top, inner, `${indent}  `)
      const call = cover[1].replace(/\$(\d+)/g, (_, i: string) => numbers[Number(i) - 3])
      lines.push(`${indent}  ${name} = matter_cover(input, ${under}, ${over}, ${amount}, ${call});`)
      lines.push(`${indent}}`)
    } else {
      const names = item.args.map(arg)
      const expression =
        plane && (item.op === 'world' || item.op === 'object')
          ? 'bake_point(input.position,pixel)'
          : plane && item.op === 'uv'
            ? 'bake_uv(input.uv,pixel)'
            : typeof plane === 'function'
              ? plane(item)
              : item.code
      const text = expression.replace(/\$(\d+)/g, (_, i: string) => names[Number(i)])
      // The same expression over the same values is the same value.
      const key = item.op === 'imageMask' ? [item.op, names[0], ...item.literals!].join(',') : text
      const same = find(scope, 'texts', key)
      if (same) return same
      name = `v${count++}`
      if (item.op === 'imageMask')
        lines.push(
          ...printImageGrid(name, names[0], text, item.literals!, literal).map((line) => indent + line),
        )
      else lines.push(`${indent}let ${name} = ${text};`)
      scope.texts.set(key, name)
    }
    scope.known.set(item, name)
    return name
  }
  const root: Scope = { known: new Map(), texts: new Map() }
  for (const index of derivatives) emit(all[index], root, '  ')
  const result = emit(graph, root, '  ')
  return {
    body: [
      `  let pixel = ${pixel};`,
      ...lines,
      output === 'matter' ? `  return ${result};` : `  return matter_finish(input, ${result});`,
    ].join('\n'),
    uses: [...uses].sort(),
    uniforms,
  }
}

/** A short name for a uniform that takes this host input. */
export const inputName = (id: Id): string => `in_${id.replace(/\W/g, '_')}_${hashText(id).slice(0, 6)}`
