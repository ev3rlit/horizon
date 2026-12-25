import { z } from 'zod'
import { attempt, type Result, type SourcePath } from '../../result.js'
import { change, damage, type onComplete } from './builders.js'
import {
  checked,
  contribution,
  identify,
  identifier,
  problem,
  read,
  readAbility,
  readEffect,
  stepKind,
  stepSchema,
  type Ability,
  type Contribution,
  type Effect,
  type EffectEdit,
  type Immutable,
  type Parts,
  type Recipe,
  type Step,
} from './model.js'

const count = z.strictObject({ kind: z.literal('repeatCount'), count: z.int().min(1).max(512) })
const label = z.strictObject({ kind: z.literal('label'), label: identifier })
const byKind = z.strictObject({ kind: z.literal('step'), step: stepKind })
const selector = z.discriminatedUnion('kind', [count, label, byKind])
const scale = z.strictObject({ kind: z.literal('multiply'), factor: z.number().positive() })
const replacement = z.strictObject({ kind: z.literal('replace'), match: selector, value: stepSchema })
const countReplacement = z.strictObject({ kind: z.literal('replaceCount'), match: count, value: count })
const modification = z.strictObject({ kind: z.literal('modify'), match: selector, operation: scale })
const removal = z.strictObject({ kind: z.literal('remove'), match: selector })
const addition = z.strictObject({
  kind: z.literal('append'),
  to: z.enum(['steps', 'onComplete']),
  steps: z.array(stepSchema).min(1),
})
export const editSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('name'), value: z.string().trim().min(1) }),
  countReplacement,
  replacement,
  modification,
  removal,
  addition,
])
export type Selector = Readonly<z.infer<typeof selector>>
export type Edit = Immutable<z.infer<typeof editSchema>>
type EditOf<K extends Edit['kind']> = Extract<Edit, { kind: K }>
type Count = Readonly<z.infer<typeof count>>
type Scale = Readonly<z.infer<typeof scale>>
type SelectorInput = Selector | typeof damage | typeof change

export const repeatCount = (value: number): Count =>
  checked(count, { kind: 'repeatCount', count: value })
export const byLabel = (value: string): Readonly<z.infer<typeof label>> =>
  checked(label, { kind: 'label', label: value })
export const byStep = (kind: Step['kind']): Readonly<z.infer<typeof byKind>> =>
  checked(byKind, { kind: 'step', step: kind })
export const multiply = (factor: number): Scale => checked(scale, { kind: 'multiply', factor })
export const readEdit = (input: unknown): Edit => checked(editSchema, input)

// Function references are conveniences only at this boundary. No callback
// or function name is recorded, invoked, or needed to replay the edits.
function select(input: SelectorInput) {
  if (input === damage) return byStep('damage')
  if (input === change) return byStep('change')
  return checked(selector, input)
}
export function replace(match: Count, value: Count): EditOf<'replaceCount'>
export function replace(match: SelectorInput, value: Step): EditOf<'replace'>
export function replace(input: SelectorInput, value: Count | Step): Edit {
  const match = select(input)
  return value.kind === 'repeatCount'
    ? checked(countReplacement, { kind: 'replaceCount', match, value })
    : checked(replacement, { kind: 'replace', match, value })
}
export const modify = (match: SelectorInput, operation: Scale): EditOf<'modify'> =>
  checked(modification, { kind: 'modify', match: select(match), operation })
export const remove = (match: SelectorInput): EditOf<'remove'> =>
  checked(removal, { kind: 'remove', match: select(match) })
export const append = (action: Step | ReturnType<typeof onComplete>): EditOf<'append'> =>
  action.kind === 'onComplete'
    ? checked(addition, { kind: 'append', to: 'onComplete', steps: action.steps })
    : checked(addition, { kind: 'append', to: 'steps', steps: [action] })

function matches(step: Step, match: Selector) {
  switch (match.kind) {
    case 'label':
      return step.kind === 'named' && step.label === match.label
    case 'step':
      return step.kind === match.step
    case 'repeatCount':
      return step.kind === 'repeat' && step.count === match.count
  }
}
type Transformation = Extract<Edit, { match: Selector }>
function apply(
  step: Step,
  edit: Transformation,
  path: SourcePath,
  paths: SourcePath[],
): Step | undefined {
  switch (edit.kind) {
    case 'remove':
      paths.push(path)
      return
    case 'replace':
      paths.push(path)
      return edit.value
    case 'replaceCount':
      if (step.kind !== 'repeat') problem('InvalidSelection', path, 'Expected a repeat')
      paths.push([...path, 'count'])
      return { ...step, count: edit.value.count }
    case 'modify': {
      const k = edit.operation.factor
      if (step.kind === 'damage') {
        paths.push([...path, 'amount'])
        return { ...step, amount: step.amount * k }
      }
      if (step.kind === 'change') {
        paths.push([...path, 'delta'])
        return { ...step, delta: step.delta * k }
      }
      problem('InvalidSelection', path, 'Multiply selects a damage or change step')
    }
  }
}

/** Each replacement addresses one attribute, including a nested period.
 * Signed changes, damage and caller values all share this address space. */
function revise(base: Effect, id: string | undefined, edits: readonly unknown[]) {
  const changes = checked(z.array(contribution).min(1), edits, ['edits'])
  const paths: SourcePath[] = []
  const attribute = (value: Contribution) => (value.kind === 'damage' ? 'Health' : value.attribute)
  const replacements = new Map(changes.map((c) => [attribute(c), c]))
  const locations = new Map<string, SourcePath | null>()
  const replace = (old: Contribution, path: SourcePath) => {
    const key = attribute(old)
    locations.set(key, locations.has(key) ? null : path)
    return replacements.get(key) ?? old
  }
  const parts = base.parts.map((part, i) => {
    if (part.kind === 'every')
      return {
        ...part,
        changes: part.changes.map((old, j) => replace(old, ['parts', i, 'changes', j])),
      }
    if (part.kind === 'change' || part.kind === 'damage' || part.kind === 'callerChange')
      return replace(part, ['parts', i])
    return part
  })
  for (const [index, next] of changes.entries()) {
    const key = attribute(next),
      path = locations.get(key)
    if (path === undefined) problem('UnknownSelection', ['edits', index], 'No change to ' + key)
    if (path === null) problem('AmbiguousSelection', ['edits', index], 'More than one change to ' + key)
    paths.push(path)
  }
  return identify(id, readEffect, { ...base, parts, origin: { from: base.id, paths } })
}

/** Select in source space, before loop expansion. An applied effect is a
 * separate definition, never an implicit part of the selection. */
function derive(source: Recipe, [first, ...restEdits]: Parts<Edit | EffectEdit>): Recipe {
  const id = typeof first === 'string' ? first : undefined
  const edits = typeof first === 'string' ? restEdits : [first, ...restEdits]
  const base = read(source)
  if (id === base.id)
    problem(
      base.kind === 'effect' ? 'DuplicateEffect' : 'DuplicateAbility',
      ['id'],
      'A derivative must have a distinct identity',
    )
  if (base.kind === 'effect') return revise(base, id, edits)
  const changes = checked(z.array(editSchema).min(1), edits, ['edits'])
  const paths: SourcePath[] = []
  let steps = base.steps,
    completion = base.onComplete ?? [],
    name = base.name
  for (const [index, edit] of changes.entries()) {
    if (edit.kind === 'name') {
      name = edit.value
      paths.push(['name'])
      continue
    }
    if (edit.kind === 'append') {
      if (edit.to === 'steps') {
        paths.push(['steps', steps.length])
        steps = [...steps, ...edit.steps]
      } else {
        paths.push(['onComplete', completion.length])
        completion = [...completion, ...edit.steps]
      }
      continue
    }
    let found = false
    const at = ['edits', index, 'match']
    const visitList = (list: readonly Step[], path: SourcePath): Step[] =>
      list.flatMap((item, i) => visit(item, [...path, i]) ?? [])
    const visit = (step: Step, path: SourcePath): Step | undefined => {
      const selected = matches(step, edit.match)
      if (selected) {
        if (found)
          problem('AmbiguousSelection', at, 'More than one source step matches. Select a unique label.')
        found = true
      }
      // Visit the old subtree even for replacements. A second match
      // inside it is ambiguous too. Never visit replacement data.
      if (step.kind === 'named') {
        const child = visit(step.step, [...path, 'step'])
        if (selected && edit.match.kind === 'label' && edit.kind !== 'remove') {
          const next = apply(step.step, edit, [...path, 'step'], paths)
          return next && { ...step, step: next }
        }
        if (!selected) return child && { ...step, step: child }
      } else if ('steps' in step) {
        const children = visitList(step.steps, [...path, 'steps'])
        if (!selected) return { ...step, steps: children }
      }
      return selected ? apply(step, edit, path, paths) : step
    }
    steps = visitList(steps, ['steps'])
    completion = visitList(completion, ['onComplete'])
    if (!found) problem('UnknownSelection', at, 'No source step matches this edit')
  }
  const { onComplete: _, ...rest } = base
  return identify(id, readAbility, {
    ...rest,
    ...(name && { name }),
    steps,
    ...(completion.length && { onComplete: completion }),
    origin: { from: base.id, paths },
  })
}
export function compose(source: Effect, ...edits: Parts<EffectEdit>): Effect
export function compose(source: Ability, ...edits: Parts<Edit>): Ability
export function compose(source: Recipe, ...edits: Parts<Edit | EffectEdit>) {
  return derive(source, edits)
}
export function composeResult(source: Effect, ...edits: Parts<EffectEdit>): Result<Effect>
export function composeResult(source: Ability, ...edits: Parts<Edit>): Result<Ability>
export function composeResult(source: Recipe, ...edits: Parts<Edit | EffectEdit>) {
  return attempt(() => derive(source, edits), 'compile', 'spells.invalid')
}
