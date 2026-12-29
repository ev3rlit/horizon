import { z } from 'zod'
import { freeze, sameData } from '../declarations.js'
import type { Part, Domain, Revision, Command, Base } from './types.js'
import {
  checkGroup,
  entry,
  fail,
  limits,
  policy,
  split,
  take,
  leaves,
  nameSchema,
  type Entry,
  type Unit,
  type Policy,
} from './partition.js'

const controls = z.strictObject({ kind: z.enum(['next', 'pause', 'resume', 'stop', 'cut', 'end']) })
const commands = z.union([
  controls,
  z.strictObject({
    kind: z.literal('append'),
    section: nameSchema,
    items: z.array(z.unknown()),
    more: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal('revise'),
    edits: z
      .array(z.strictObject({ key: z.string(), beforeDigest: z.string(), item: z.unknown() }))
      .min(1),
  }),
  z.strictObject({
    kind: z.literal('replan'),
    partition: z.unknown(),
    cutAfterKey: z.string().optional(),
  }),
])
export function parse<T extends Part>(cmd: Command<T>) {
  return commands.parse(cmd) as Command<T>
}
export type Queue<T extends Part> = {
  p: Policy
  ready: Unit<T>[][]
  tail: Unit<T>[]
  row: number
  section?: string
  seen: Set<string>
  open: boolean
  revisions: Revision<T>[]
  overrides: Map<string, Entry<T>>
  extraBytes: number
}
export function pending<T extends Part>(q: Queue<T>) {
  return leaves([...q.ready.flat(), ...q.tail])
}
export const current = <T extends Part>(q: Queue<T>, e: Entry<T>) => q.overrides.get(e.key) ?? e
export function effective<T extends Part>(q: Queue<T>, group: Unit<T>[]) {
  return leaves(group).map((e) => current(q, e).item)
}
function revise<T extends Part>(q: Queue<T>, cmd: Revision<T>, domain: Domain<T>, base: Base) {
  if (!domain.revise) fail('boundary', ['revise'])
  const available = new Map(leaves(q.ready[0] ?? q.tail).map((e) => [e.key, e]))
  const edits: Revision<T>['edits'][number][] = []
  const overrides = new Map(q.overrides)
  for (const [i, edit] of cmd.edits.entries()) {
    const path = ['edits', i],
      initial = available.get(edit.key)
    if (!initial) fail('boundary', [...path, 'key'])
    available.delete(edit.key)
    const previous = current(q, initial)
    if (previous.digest !== edit.beforeDigest) fail('stale', [...path, 'beforeDigest'])
    const replacement = entry(domain, edit.item, [], [...path, 'item'])
    if (previous.item.id !== replacement.item.id) fail('boundary', [...path, 'item', 'id'])
    if (sameData(previous.item, replacement.item)) continue
    overrides.set(edit.key, { ...replacement, key: edit.key })
    edits.push({ ...edit, item: replacement.item })
    q.extraBytes += replacement.bytes
  }
  if (!edits.length) return false
  const max = base.revision === null ? 64 : 63
  if (q.revisions.length >= max) fail('limit', ['edits'], { max })
  q.overrides = overrides
  q.revisions = [...q.revisions, freeze({ kind: 'revise' as const, edits })]
  return true
}

/** Plan only the unsealed tail. Even a non-associative custom expression is run
 * once per sealed region, never against a shorter, already consumed suffix. */
export function update<T extends Part>(q: Queue<T>, cmd: Command<T>, domain: Domain<T>, base: Base) {
  const previous = q.ready[0] ?? q.tail
  let tail = q.tail
  switch (cmd.kind) {
    case 'append': {
      if (
        !q.open ||
        (q.section !== undefined && q.section !== cmd.section) ||
        (!cmd.items.length && (!q.section || cmd.more))
      )
        fail('input', ['section'])
      const seen = new Set(q.seen)
      limits(seen.size + cmd.items.length, 0)
      const row = q.row
      const added = cmd.items.map((raw, i) => {
        const e = entry(domain, raw, [row, cmd.section], ['sections', row, 'items', q.seen.size + i])
        if (seen.has(e.key)) fail('input', [...e.path, 'id'], { duplicate: e.item.id })
        seen.add(e.key)
        return { row, leaves: [e] }
      })
      tail = [...tail, ...added]
      q.section = cmd.more ? cmd.section : undefined
      q.seen = cmd.more ? seen : new Set()
      if (!cmd.more) q.row++
      break
    }
    case 'cut':
    case 'end':
      if (!q.open || q.section) fail('boundary', ['section'])
      if (cmd.kind === 'end') q.open = false
      if (tail.length) tail = [...tail.slice(0, -1), { ...tail.at(-1)!, cut: true }]
      else if (cmd.kind === 'cut' && q.ready.length) {
        const last = q.ready.at(-1)!
        q.ready = [...q.ready.slice(0, -1), [...last.slice(0, -1), { ...last.at(-1)!, cut: true }]]
      }
      break
    case 'replan': {
      q.p = policy(cmd.partition)
      tail = [...q.ready.flat(), ...q.tail]
      q.ready = []
      if (cmd.cutAfterKey !== undefined) {
        const index = tail.findIndex((u) => u.leaves.at(-1)!.key === cmd.cutAfterKey)
        if (index < 0) fail('boundary', ['cutAfterKey'])
        tail[index] = { ...tail[index], cut: true }
      }
      break
    }
    case 'revise':
      if (!revise(q, cmd, domain, base)) return false
      break
    default:
      return true
  }
  const entries = leaves([...q.ready.flat(), ...tail])
  if (domain.validateSequence) take(domain.validateSequence(entries.map((e) => current(q, e).item)))
  const changes = q.revisions.reduce((n, rev) => n + rev.edits.length, 0)
  limits(
    entries.length + changes,
    entries.reduce((s, e) => s + e.bytes, q.extraBytes),
  )
  if (cmd.kind !== 'revise') {
    const more = q.section !== undefined && tail.at(-1)?.row === q.row
    const { ready, tail: rest } = split(q.p, tail, !q.open, more)
    for (const group of ready) checkGroup(domain, group)
    q.ready = [...q.ready, ...ready]
    q.tail = rest
  }
  if (q.revisions.length) {
    const first = q.ready[0] ?? q.tail
    if (domain.validate && cmd.kind === 'revise') take(domain.validate(effective(q, first)))
    const keys = new Set(leaves(first).map((e) => e.key))
    if ([...q.overrides.keys()].some((k) => !keys.has(k))) fail('boundary', ['revisions'])
    if (
      cmd.kind === 'replan' &&
      previous.length &&
      !sameData(
        leaves(previous).map((e) => e.key),
        [...keys],
      )
    )
      fail('boundary', ['replan'])
  }
  return true
}
