/**
 * Build portable UI definitions, typed references, compositions and ordered edits.
 * @module
 */
import { normalize as operation } from '../operation/normal.js'
import type { Declaration } from '../operation/index.js'
import { read, write, normalize } from './definition-codec.js'
import { compile } from './definition-compile.js'
import type {
  Definition,
  SlotContract,
  Part,
  Identity,
  Ref,
  Fields,
  Rule,
  Link,
  Placement,
  Edit,
} from './definition-types.js'

export type * from './definition-types.js'
export { evaluateOperation, validatePort } from './definition-compile.js'

type Spec = Omit<Definition, 'schema'>
type Template = Omit<Spec, 'kind'>
type UseProps = { key: string; refId: Ref; inputs?: Fields; outputs?: Fields; changes?: Edit[] }

/** Create editable data. Validation runs before serialization and again before linking. */
function define(spec: Spec): Definition {
  return {
    schema: 1,
    ...(['widget', 'tool', 'workspace', 'interaction'].includes(spec.kind) && !spec.base
      ? { inputs: {}, outputs: {} }
      : {}),
    ...spec,
  }
}
function use(
  key: string,
  ref: Ref,
  inputs: Fields = {},
  outputs: Fields = {},
  changes: Edit[] = [],
): Part {
  return { kind: 'use', key, ref, inputs, outputs, changes }
}
function Use(props: UseProps): Part {
  return use(props.key, props.refId, props.inputs, props.outputs, props.changes)
}
function accessor(field: string) {
  return (name: string, ...path: string[]) => ({ [field]: name, ...(path.length ? { path } : {}) })
}
function leaf(kind: string) {
  return (key: string, options: Fields): Part => ({ ...options, kind, key })
}
function action(port: string, args?: Fields) {
  return { port, ...(args ? { args } : {}) }
}

/** Author declarations without creating a session or dispatching any effects. */
export const declarations = Object.freeze({
  define,
  use,
  Use,
  read,
  write,
  normalize,
  compile,
  ref: (pkg: string, id: string, version: number): Ref => ({ pkg, id, version }),
  constant: (value: unknown) => ({ constant: value }),
  input: accessor('input'),
  state: accessor('state'),
  context: accessor('context'),
  item: (...path: string[]) => ({ item: path }),
  event: (...path: string[]) => ({ event: path }),
  compute: (expr: Declaration, args: Fields) => ({
    compute: operation(expr, new Set(Object.keys(args))).document,
    args,
  }),
  bind: (from: string, to: string, map?: unknown): Link => ({
    from,
    to,
    ...(map !== undefined ? { map } : {}),
  }),
  group: (key: string, children: Part[], options: Fields = {}): Part => ({
    ...options,
    kind: 'group',
    key,
    children,
  }),
  expose:
    (ports: Pick<Definition, 'inputs' | 'outputs'>, links: Link[]) =>
    (doc: Definition): Definition => ({ ...doc, ...ports, links: [...(doc.links ?? []), ...links] }),
  slot: (key: string, contract: SlotContract, content: Part): Part => ({
    kind: 'slot',
    key,
    contract,
    content,
  }),
  add: (path: string[], child: Part, before?: string): Edit => ({
    op: 'add',
    path,
    child,
    ...(before ? { before } : {}),
  }),
  remove: (path: string[]): Edit => ({ op: 'remove', path }),
  replace: (path: string[], use: Ref): Edit => ({ op: 'replace', path, use }),
  setField: (path: string[], field: string | string[], value: unknown): Edit => ({
    op: 'setField',
    path,
    field: typeof field === 'string' ? [field] : field,
    value,
  }),
  derive: (base: Ref, identity: Identity, ...changes: Edit[]): Definition => ({
    schema: 1,
    ...identity,
    base,
    changes,
  }),
  when: (key: string, test: unknown, yes: Part, no?: Part): Part => ({
    kind: 'when',
    key,
    test,
    yes,
    ...(no ? { no } : {}),
  }),
  repeat: (
    key: string,
    options: { items: unknown; keyBy: unknown; layout?: unknown },
    child: Part,
  ): Part => ({ kind: 'repeat', key, ...options, child }),
  scope:
    (values: Fields) =>
    (part: Part): Part => ({ ...part, context: { ...part.context, ...values } }),
  inherit: (name: string, path: string[] = []): Edit => ({ op: 'inherit', path, name }),
  decorate:
    (spec: Fields) =>
    (part: Part): Part => ({ ...part, decorations: [...(part.decorations ?? []), spec] }),
  place: (
    key: string,
    use: Part,
    target: string,
    options: Omit<Placement, 'key' | 'use' | 'target'> = {},
  ): Placement => ({ key, use, target, ...options }),
  distribute: (axis: 'inline' | 'block', gap = 0) => ({ kind: 'distribute', axis, gap }),
  text: (key: string, text: unknown, options: Fields = {}): Part => ({
    ...options,
    kind: 'text',
    key,
    text,
  }),
  rect: leaf('rect'),
  image: leaf('image'),
  icon: leaf('icon'),
  control: leaf('control'),
  rule: (spec: Rule): Rule => ({ ...spec }),
  emit: (port: string, args?: Fields) => ({ emit: action(port, args) }),
  request: (port: string, args?: Fields) => ({ request: action(port, args) }),
  connect: (output: string, owner: string): Link => ({ output, owner }),
  /** Compose a portable editor tool. Declare all input, output and effect ports before linking.
   * @example ui.tool({id:'amount',version:1,body:ui.text('value','42')})
   */
  tool: (spec: Template) => define({ ...spec, kind: 'tool' }),
  workspace: (spec: Template) => define({ ...spec, kind: 'workspace' }),
})
