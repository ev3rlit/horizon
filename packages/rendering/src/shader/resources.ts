import { textureArguments } from './builtins'
import type { Checked, Local } from './check'
import { failAt, type Origin } from './fault'
import type { Type } from './semantics'
import type * as S from './syntax'

/** What the textures, samplers and buffers passed to a function are bound to. */
export type Bindings = ReadonlyMap<Local, string>

/** Whether a parameter stands for a binding and not for a value. */
export const isResource = (type: Type): boolean =>
  type.kind === 'texture' ||
  type.kind === 'storageTexture' ||
  type.kind === 'sampler' ||
  (type.kind === 'pointer' && (type.space === 'storage' || type.space === 'uniform'))

/** Names the binding that an argument refers to. */
export function bindingOf(
  expression: S.Expression,
  checked: Checked,
  bound: Bindings,
  origin: Origin,
): string {
  const target = expression.kind === 'unary' && expression.op === '&' ? expression.operand : expression
  const symbol = target.kind === 'name' ? checked.symbols.get(target) : undefined
  const name = symbol?.kind === 'global' ? symbol.global.name : symbol && bound.get(symbol)
  return (
    name ??
    failAt(
      'indirectBinding',
      origin,
      expression.at,
      'Pass a whole binding, not a part of it or a variable',
    )
  )
}

/** The bindings a call hands to the function it calls. */
export function boundIn(
  call: S.Call,
  params: readonly Local[],
  checked: Checked,
  bound: Bindings,
  origin: Origin,
): Bindings {
  const inner = new Map<Local, string>()
  params.forEach((param, i) => {
    if (isResource(param.type)) inner.set(param, bindingOf(call.args[i], checked, bound, origin))
  })
  return inner
}

export type TexturePair = Readonly<{
  texture: string
  sampler: string | null
  compare: boolean
  /** GLSL ES 3.00 has no gather, so it fetches the four texels itself. */
  gather: boolean
  call: S.Call
  origin: Origin
}>

/** Follows calls from an entry point and lists every texture with the sampler it meets. */
export function texturePairs(checked: Checked, entry: string): readonly TexturePair[] {
  const pairs: TexturePair[] = []
  const seen = new Set<string>()
  const visit = (name: string, bound: Bindings) => {
    const key = [name, ...bound.values()].join(' ')
    if (seen.has(key)) return
    seen.add(key)
    const { global, builtins, calls } = checked.functions.get(name)!
    for (const { call, name: builtin } of builtins) {
      const first = call.args[0] && checked.types.get(call.args[0])
      const places = textureArguments(builtin, call.args.length, first)
      if (!places) continue
      pairs.push({
        texture: bindingOf(call.args[places.texture], checked, bound, global.origin),
        sampler:
          places.sampler === null
            ? null
            : bindingOf(call.args[places.sampler], checked, bound, global.origin),
        compare: builtin.includes('Compare'),
        gather: builtin.startsWith('textureGather'),
        call,
        origin: global.origin,
      })
    }
    for (const { call, callee } of calls) {
      const { params } = checked.functions.get(callee)!
      visit(callee, boundIn(call, params, checked, bound, global.origin))
    }
  }
  visit(entry, new Map())
  return pairs
}
