import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { attempt, type Result, type SourcePath } from '../result.js'
import type { Declaration } from '../operation/index.js'
import type { Domain, Part, Plan, Recipe, Section } from './types.js'
import {
  checkGroup,
  entry,
  fail,
  leaves,
  limits,
  nameSchema,
  policy,
  sections,
  split,
  take,
  type Unit,
} from './partition.js'
import { openRun } from './run.js'

const header = z.strictObject({
  kind: z.literal('progressive'),
  version: z.literal(1),
  sections: z.array(z.unknown()),
  partition: z.strictObject({
    kind: z.literal('operation'),
    version: z.literal(1),
    value: z.unknown(),
    views: z.record(z.string(), z.unknown()),
  }),
})
const section = { id: nameSchema, cutAfter: z.literal(true).optional() }
const sectionSchema = z.union([
  z.strictObject({ ...section, items: z.array(z.unknown()) }),
  z.strictObject({ ...section, child: z.unknown() }),
])

/** Preserve the author's stage order. Use a Section array directly for explicit cuts. */
export function assembly<T extends Part>(
  parts: Record<string, readonly T[] | Recipe<T>>,
): readonly Section<T>[] {
  checkTree(parts)
  return freeze(
    Object.entries(structuredClone(parts)).map(([id, value]): Section<T> => {
      if (!nameSchema.safeParse(id).success || (String(Number(id)) === id && Number.isInteger(+id)))
        fail('input', [id])
      return 'kind' in value ? { id, child: value } : { id, items: value }
    }),
  )
}
/** Author a serializable recipe. Its partition is a normal Operation document. */
export function progressive<T extends Part>(
  source: readonly Section<T>[],
  expr: Declaration<string[][]> = sections,
): Recipe<T> {
  checkTree(source)
  if (!Array.isArray(source)) fail('input', ['sections'])
  return freeze({
    kind: 'progressive' as const,
    version: 1 as const,
    sections: structuredClone(source),
    partition: policy(expr).document,
  })
}

/** Validate a saved recipe and compile reusable, independently openable execution plans. */
export function compileProgressive<T extends Part>(input: unknown, domain: Domain<T>): Result<Plan<T>> {
  return attempt(
    () => {
      checkTree(input)
      let count = 0,
        bytes = 0
      function visit(raw: unknown, prefix: (number | string)[], path: SourcePath, depth: number) {
        if (depth > 16) fail('limit', path, { maxDepth: 16 })
        const data = header.parse(raw)
        const p = policy(data.partition as Declaration<string[][]>)
        const rows: Unit<T>[] = []
        const stages = new Set<string>()
        const normalized: Section<T>[] = []
        for (const [row, part] of data.sections.entries()) {
          const s = sectionSchema.parse(part)
          const at = [...path, 'sections', row]
          if (stages.has(s.id)) fail('input', [...at, 'id'], { duplicate: s.id })
          stages.add(s.id)
          const root = [...prefix, row, s.id]
          const cut = s.cutAfter ? { cutAfter: true as const } : {}
          if ('items' in s) {
            const seen = new Set<string>()
            const items = s.items.map((value, i) => {
              const leaf = entry(domain, value, root, [...at, 'items', i])
              if (seen.has(leaf.key)) fail('input', [...leaf.path, 'id'], { duplicate: leaf.item.id })
              seen.add(leaf.key)
              limits(++count, (bytes += leaf.bytes))
              rows.push({ row, leaves: [leaf] })
              return leaf.item
            })
            normalized.push({ id: s.id, items, ...cut })
          } else {
            const nested: { document: Recipe<T>; groups: Unit<T>[][] } = visit(
              s.child,
              root,
              [...at, 'child'],
              depth + 1,
            )
            normalized.push({ id: s.id, child: nested.document, ...cut })
            for (const group of nested.groups)
              rows.push({ row, leaves: leaves(group), cut: group.at(-1)?.cut })
          }
          if (s.cutAfter && rows.length) rows.at(-1)!.cut = true
        }
        const groups = split(p, rows, true, false).ready
        if (!rows.length) {
          const empty = p.calculate([])
          if (
            !Array.isArray(empty) ||
            !(
              empty.length === 0 ||
              (empty.length === 1 && Array.isArray(empty[0]) && empty[0].length === 0)
            )
          )
            fail('partition', [...path, 'partition'])
        }
        const document: Recipe<T> = freeze({
          kind: 'progressive',
          version: 1,
          sections: normalized,
          partition: p.document,
        })
        return { p, document, rows, groups }
      }
      const { p, document, rows, groups } = visit(structuredClone(input), [], [], 1)
      if (domain.validateSequence) take(domain.validateSequence(leaves(rows).map((e) => e.item)))
      for (const group of groups) checkGroup(domain, group)
      const explain = () =>
        freeze({
          domain: domain.id,
          reads: [...(domain.reads ?? [])],
          writes: [...(domain.writes ?? [])],
          effects: [...(domain.effects ?? [])],
          policy: p.name,
          ...(p.size ? { size: p.size } : {}),
          ...(domain.maxBatch === undefined ? {} : { maxBatch: domain.maxBatch }),
          openBoundary:
            p.name === 'sealed'
              ? ('cut' as const)
              : p.name === 'sections'
                ? ('section' as const)
                : p.size === 1
                  ? ('input' as const)
                  : ('chunk' as const),
          origins: leaves(rows).map(({ key, path }) => ({ key, path })),
          groups: groups.map((group) => leaves(group).map((e) => e.key)),
          boundaries: rows.filter((row) => row.cut).map((row) => row.leaves.at(-1)!.key),
        })
      const plan: Plan<T> = {
        document,
        explain,
        open: (binding, options = { input: 'finite' }) =>
          attempt(() => openRun(domain, binding, options, p, rows, document.sections.length, groups)),
      }
      return Object.freeze(plan)
    },
    'compile',
    'progressive.input',
  )
}
