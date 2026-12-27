/**
 * Extract an editable definition from a validated game UI or editor row projection.
 * @module
 */
import { z } from 'zod'
import { freeze, checkTree } from '../declarations.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, issue, type SourcePath } from '../result.js'
import { inputs, math } from '../operation/index.js'
import {
  declarations as ui,
  type Part,
  type Definition,
  type Origin,
  type Ports,
  type Fields,
} from './definition.js'
import { readUI, type UINode } from './schema.js'

const rowSchema = z.array(
  z.object({
    item: z.object({
      id,
      kind: z.enum([
        'progress',
        'number',
        'text',
        'toggle',
        'select',
        'slider',
        'button',
        'value',
        'row',
        'column',
      ]),
      label: z.string().min(1),
      parent: id.optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().positive().optional(),
      options: z.array(z.string()).optional(),
      binding: z.unknown().optional(),
    }),
    source: z.array(z.union([z.string(), z.int().nonnegative()])),
  }),
)
const { amount } = inputs({ amount: z.number() })
function gauge(key: string, name: string, current: unknown, min: number, max: number) {
  return ui.control(key, {
    role: 'meter',
    name,
    min,
    max,
    value: ui.compute(math.clampTo(amount, { min, max }), { amount: current }),
  })
}
function unsupported(path: SourcePath): never {
  throw new EngineFault(issue('ui.unsupported', { phase: 'validation', kind: 'rejection', path }))
}

/** Read legacy game files with readUI first. For editor assets pass rowsOf(declarePanel(...)).rows.
 * A new host must bind the listed inputs and authorize every proposed change. */
export function migrateUI(input: unknown, source: 'game' | 'editor', name: string) {
  return attempt(
    () => {
      checkTree(input)
      const ports: Ports = {},
        outputs: Ports = {},
        bindings: Fields = {}
      const origins: Origin[] = []
      const identity = { kind: 'widget', id: name, version: 1 } as const
      function at(path: SourcePath, use: string[]) {
        origins.push({ document: identity, path, use: ['body', ...use] })
      }
      function bind(key: string, type: string, reference: unknown) {
        ports[key] = { type }
        if (reference !== undefined) bindings[key] = structuredClone(reference)
        return ui.input(key)
      }
      function propose(key: string, reference: unknown) {
        outputs[key] = { type: 'record' }
        if (reference !== undefined) bindings[key] = structuredClone(reference)
        return ui.emit(key)
      }
      function game(node: UINode, path: SourcePath, parent: string[]): Part {
        const key = node.id ?? 'anonymous-' + path.filter((x) => typeof x === 'number').join('-')
        const use = [...parent, key]
        at(path, use)
        if (node.kind === 'progress') {
          const value = typeof node.value === 'number' ? node.value : bind(key, 'number', node.value)
          return gauge(key, node.label, value, 0, node.max ?? 1)
        }
        if (node.kind === 'text')
          return ui.text(
            key,
            typeof node.value === 'string' ? node.value : bind(key, 'value', node.value),
            {
              ...(node.format && { format: node.format }),
            },
          )
        if (node.kind === 'icon') {
          if (node.rotation) unsupported([...path, 'rotation'])
          return ui.icon(key, { icon: node.path })
        }
        const children = node.children.map((child, i) => game(child, [...path, 'children', i], use))
        if (node.kind === 'button')
          return ui.control(key, {
            role: 'button',
            name: node.label,
            children,
            disabled: !!node.disabled,
            outputs: { activate: propose(key, node.command) },
          })
        const { kind, id, children: _, ...layout } = node
        return ui.group(key, children, { layout })
      }
      function editor() {
        const rows = rowSchema.parse(input)
        const group = new Map(rows.map(({ item }) => [item.id, item]))
        if (group.size !== rows.length) unsupported(['parts'])
        let count = 0
        function visit(parent: string | undefined, owners: string[]): Part[] {
          return rows
            .filter(({ item }) => item.parent === parent)
            .map(({ item, source: path }) => {
              const { kind, id: key, label: name, binding } = item
              const use = [...owners, key]
              at(path, use)
              count++
              if (kind === 'column' || kind === 'row')
                return ui.group(key, visit(key, use), {
                  layout: ui.distribute(kind === 'row' ? 'inline' : 'block'),
                })
              if (kind === 'button')
                return ui.control(key, {
                  role: 'button',
                  name,
                  outputs: { activate: propose(key, binding) },
                })
              if (kind === 'value') return ui.text(key, bind(key, 'value', binding), { name })
              const current = bind(
                key,
                kind === 'toggle' ? 'boolean' : ['text', 'select'].includes(kind) ? 'string' : 'number',
                binding,
              )
              if (kind === 'progress') {
                const min = item.min ?? 0,
                  max = item.max ?? 100
                if (max <= min) unsupported(path)
                return gauge(key, name, current, min, max)
              }
              const roles = {
                text: 'textbox',
                toggle: 'switch',
                number: 'spinbutton',
                slider: 'slider',
                select: 'combobox',
              }
              return ui.control(key, {
                role: roles[kind],
                name,
                value: current,
                outputs: { commit: propose(key, binding) },
                ...(item.min !== undefined && { min: item.min }),
                ...(item.max !== undefined && { max: item.max }),
                ...(item.step !== undefined && { step: item.step }),
                ...(item.options && { choices: item.options }),
              })
            })
        }
        const result = visit(undefined, [])
        if (count !== rows.length) unsupported(['parts'])
        return result
      }
      const children =
        source === 'editor'
          ? editor()
          : source === 'game'
            ? readUI(input).map((p, i) => game(p, [i], []))
            : unsupported([])
      const definition: Definition = ui.define({
        ...identity,
        inputs: ports,
        outputs,
        body: ui.group('body', children),
      })
      const compiled = ui.compile(definition)
      if (!compiled.ok) throw new EngineFault(compiled.error)
      return freeze({
        definition: compiled.value.source,
        origins,
        bindings,
        original: structuredClone(input),
      })
    },
    'validation',
    'ui.migration',
  )
}
