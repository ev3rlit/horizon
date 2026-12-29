import type { Capability } from '../ir/types'
import { tokenize } from './lexer'
import type { Linked } from './link'
import { writer } from './source'
import type { LinkedProgram } from './types'
import { wgslText } from './wgsltext'

/** Prints a program as WGSL. Lines stay where the author wrote them. */
export function printWgsl(linked: Linked): NonNullable<LinkedProgram['wgsl']> {
  const { checked, generated, bindings, entries, uniforms } = linked
  const out = writer()
  const textOf = wgslText(linked)
  const enabled = extensionsOf(linked).map(({ name }) => `enable ${name};`)
  if (enabled.length) out.add(enabled.join('\n'))
  for (const global of checked.order) {
    if (global.uniform) continue
    const item = generated.get(global.name)
    if (item && global.unit === null) {
      const index = bindings.findIndex((binding) =>
        'name' in binding ? binding.name === item.name : binding.kind === item.binding?.kind,
      )
      const attributes = item.binding ? `@group(0) @binding(${index}) ` : ''
      const code =
        item.name === 'Uniforms'
          ? `struct Uniforms {\n${uniforms.map(({ name, type }) => `  ${name}: ${type},\n`).join('')}}`
          : global.declaration.kind === 'function'
            ? textOf(global)
            : item.code
      out.add(attributes + code)
    } else {
      const { origin, declaration } = global
      out.copy(textOf(global), origin.id, declaration.at.line - (origin.skip ?? 0))
    }
  }
  return {
    source: out.finish(),
    entries: Object.fromEntries(entries.map(({ stage, name }) => [stage, name])),
  }
}

/** The language extensions that a program uses, with the capability a device needs for each. */
export function extensionsOf(linked: Linked): { name: string; needs: Capability }[] {
  const { functions } = linked.checked
  const grouped = [...functions.values()].some(({ builtins }) =>
    builtins.some(({ name }) => name.startsWith('subgroup')),
  )
  return [
    ...(usesHalf(linked) ? [{ name: 'f16', needs: 'shaderF16' as const }] : []),
    ...(grouped ? [{ name: 'subgroups', needs: 'subgroups' as const }] : []),
  ]
}

const usesHalf = ({ checked }: Linked): boolean =>
  checked.order.some(({ unit, code, origin, declaration: { at } }) => {
    if (unit === null) return false
    const source = code.slice(at.start, at.end)
    if (!/f16|h\b/.test(source)) return false
    // A generated identifier may end in "5h". Only a numeric token can have a half suffix.
    return tokenize(source, origin).some(
      (t) =>
        t.number?.type === 'f16' ||
        (t.kind === 'name' && /^(?:f16|vec[234]h|mat[234]x[234]h)$/.test(t.text)),
    )
  })
