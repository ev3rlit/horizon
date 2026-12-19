import { sourceSchema, type Scenario } from '../scenario.js'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type SourcePath } from '../result.js'
import { editSchema, type Edit, type Slot, type Intent, type Scalar } from './schema.js'
type Item = Edit['edits'][number]
function problem(code: string, path: SourcePath): never {
  throw new EngineFault(issue(code, { kind: 'rejection', phase: 'validation', path }))
}
function options(source: Scenario, call: number, path: SourcePath) {
  const item = source.compose[call]
  if (
    !item ||
    !('options' in item) ||
    !item.options ||
    typeof item.options !== 'object' ||
    Array.isArray(item.options)
  )
    problem('intent.target', [...path, 'call'])
  return item.options
}
function read(source: Scenario, call: number, name: string, path: SourcePath): Slot {
  const record = options(source, call, path)
  if (!Object.hasOwn(record, name)) return { exists: false }
  const value = record[name]
  if ((value !== null && typeof value === 'object') || (typeof value === 'string' && value.length > 512))
    problem('intent.target', [...path, 'option'])
  return { exists: true, value: value as Scalar }
}
function same(a: Slot, b: Slot) {
  return a.exists ? b.exists && a.value === b.value : !b.exists
}
function unique() {
  const history = new Set<string>()
  return (call: number, key: string, path: SourcePath) => {
    const id = call + '.' + key
    if (history.has(id)) problem('intent.duplicate', [...path, 'option'])
    history.add(id)
  }
}
/** All guards are checked against one source before the detached copy is
 * edited. Missing properties are distinct from explicitly authored nulls. */
export function editScenario(input: unknown, change: unknown) {
  return attempt(
    () => {
      checkTree(input)
      checkTree(change)
      const source = sourceSchema.parse(input)
      const { edits } = editSchema.parse(change)
      const check = unique()
      for (const [i, { call, use, option, from }] of edits.entries()) {
        const path = ['edits', i]
        check(call, option, path)
        if (source.compose[call]?.use !== use || !same(read(source, call, option, path), from))
          problem('intent.conflict', path)
      }
      for (const { call, option, to } of edits) {
        const record = options(source, call, [])
        if (to.exists) record[option] = to.value
        else delete record[option]
      }
      return freeze(source)
    },
    'validation',
    'intent.edit',
  )
}
const change = (edits: Item[]): Edit => ({ kind: 'scenario.edit', version: 1, edits })
export const inverse = (edit: Edit) =>
  change(edit.edits.map(({ from, to, ...target }) => ({ ...target, from: to, to: from })))

/** Increasing edit distance, then source and candidate order. Enumerate
 * lazily so large search spaces cannot allocate a Cartesian product. */
export function* changes(spec: Intent): Generator<Edit> {
  const check = unique()
  const choices = spec.choices
    .map(({ call, option, values }, i) => {
      const path = ['choices', i]
      check(call, option, path)
      const from = read(spec.source, call, option, path),
        use = spec.source.compose[call].use
      return [...new Set(values)]
        .filter((value) => !from.exists || value !== from.value)
        .map((value): Item => ({ call, option, use, from, to: { exists: true, value } }))
    })
    .filter((items) => items.length)
  const selected: Item[] = []
  function* pick(start: number, remaining: number): Generator<Edit> {
    if (!remaining) {
      yield change([...selected])
      return
    }
    for (let i = start; i <= choices.length - remaining; i++) {
      for (const edit of choices[i]) {
        selected.push(edit)
        yield* pick(i + 1, remaining - 1)
        selected.pop()
      }
    }
  }
  for (let n = 0; n <= choices.length; n++) yield* pick(0, n)
}
