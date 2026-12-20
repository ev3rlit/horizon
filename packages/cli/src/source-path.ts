import { z } from 'zod'
import { sourceSpanSchema, type SourcePath } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { documentSource, readDeclarationText, source } from './input.js'
import { reject, unwrap } from './protocol.js'
import { operation } from './registry.js'

export const sourcePath = sourceSpanSchema.shape.source.meta({
  description: 'Exact JSON array of object keys and zero-based list indices, e.g. ["entities",0,"id"]',
  examples: [['entities', 0, 'id']],
})

export function selection(input: Awaited<ReturnType<typeof readDeclarationText>>, path: SourcePath) {
  const doc = documentSource(input.text, input.name, input.format)
  return doc.interpret((root) => {
    const span = unwrap(doc.span(path))
    // A YAML sequence lookup may accept a numeric string as an index. The
    // command wire format distinguishes these from actual numeric steps.
    let value: unknown = root
    for (const part of path) {
      if (
        value === null ||
        typeof value !== 'object' ||
        Array.isArray(value) !== (typeof part === 'number') ||
        !Object.hasOwn(value, part)
      )
        reject('source.missing', path, '원문의 배열 번호와 객체 키를 확인하세요.')
      value = (value as Record<string | number, unknown>)[part]
    }
    return { span, value }
  })
}

export const sourceSelections = [
  operation({
    ...readFile,
    verb: 'inspect',
    summary: 'Read the exact spelling and source range of a selected declaration',
    args: z.strictObject({ ...source, path: sourcePath }),
    result: sourceSpanSchema.extend({ text: z.string() }),
    async run({ env }, args) {
      const input = await readDeclarationText(env, args)
      const { span } = selection(input, args.path)
      return { ...span, text: input.text.slice(span.start.offset, span.end.offset) }
    },
  }),
  operation({
    ...readFile,
    verb: 'export',
    summary: 'Extract a parsed declaration fragment at its exact authored path',
    args: z.strictObject({ ...source, path: sourcePath, passThrough }),
    result: z.json(),
    async run({ env }, args) {
      return selection(await readDeclarationText(env, args), args.path).value
    },
  }),
]
